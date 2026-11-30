use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use mtg_collection_manager_lib::db::migrations::ALL_MIGRATIONS;
use mtg_collection_manager_lib::db::schema::CREATE_MIGRATIONS_TABLE;
use mtg_collection_manager_lib::db::Database;
use mtg_collection_manager_lib::labs::availability::CollectionAvailabilityService;
use mtg_collection_manager_lib::labs::catalog::CardCatalogRepository;
use mtg_collection_manager_lib::labs::legality::{
    list_forge_profiles, DeckCheckInputCard, DeckValidationService,
};
use mtg_collection_manager_lib::labs::synergy::{
    analyze_grimorio, delete_synergy_bookmark, list_synergy_bookmarks, save_synergy_bookmark,
    GrimorioMode, GrimorioRequest, InteractionKind, SaveBookmarkRequest, SpellbookClient,
    VerificationTier,
};
use mtg_collection_manager_lib::models::{AddManualCardInput, CreateAssignmentInput};
use rusqlite::{params, Connection};
use tempfile::NamedTempFile;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use uuid::Uuid;

fn build_v13_database_with_seed_data(path: &std::path::Path) -> (String, String) {
    let mut conn = Connection::open(path).expect("open v13 temp db");
    conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
    conn.execute_batch(CREATE_MIGRATIONS_TABLE).unwrap();

    for migration in ALL_MIGRATIONS.iter().filter(|m| m.version <= 13) {
        let tx = conn.transaction().unwrap();
        tx.execute_batch(migration.sql).unwrap();
        tx.execute(
            "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?1, ?2, datetime('now'))",
            params![migration.version, migration.name],
        )
        .unwrap();
        tx.commit().unwrap();
    }

    let card_id = Uuid::new_v4().to_string();
    let printing_id = Uuid::new_v4().to_string();
    let inv_id = Uuid::new_v4().to_string();
    let oracle_id = "68954295-54e3-4303-a6bc-fc4547a4e3a3";

    conn.execute(
        "INSERT INTO cards (id, oracle_id, name, created_at, updated_at) VALUES (?1, ?2, 'Sol Ring', datetime('now'), datetime('now'))",
        params![card_id, oracle_id],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO printings (id, card_id, set_code, collector_number, set_name, rarity, type_line, mana_cost, oracle_text, colors, color_identity, cmc, created_at, updated_at)
         VALUES (?1, ?2, 'c21', '263', 'Commander 2021', 'uncommon', 'Artifact', '{1}', '{T}: Add {C}{C}.', '[]', '[]', 1.0, datetime('now'), datetime('now'))",
        params![printing_id, card_id],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO inventory_items (id, printing_id, quantity, language, finish, condition, created_at, updated_at)
         VALUES (?1, ?2, 3, 'en', 'nonfoil', 'NM', datetime('now'), datetime('now'))",
        params![inv_id, printing_id],
    )
    .unwrap();

    let deck_id = Uuid::new_v4().to_string();
    let cards_json = serde_json::json!({
        "cards": [
            {"name": "Sol Ring", "oracle_id": oracle_id, "quantity": 1, "commander": false}
        ],
        "format": "commander"
    })
    .to_string();
    conn.execute(
        "INSERT INTO decks (id, name, cards_json, updated_at) VALUES (?1, 'Mazzo Test v13', ?2, datetime('now'))",
        params![deck_id, cards_json],
    )
    .unwrap();

    (inv_id, deck_id)
}

#[test]
fn test_m1_migration_v13_to_v14_preserves_data_and_rolls_back_on_error() {
    let tmp = NamedTempFile::new().expect("create temp file");
    let (inv_id, deck_id) = build_v13_database_with_seed_data(tmp.path());

    // Upgrade v13 -> v14 via Database::init_file
    let db = Database::init_file(tmp.path()).expect("upgrade v13 -> v14");
    let info = db.get_info().expect("get info");
    assert_eq!(info.schema_version, 15);
    assert_eq!(info.integrity_status, "ok");

    let profiles = {
        let binding = db.get_conn();
        let guard = binding.lock().unwrap();

        // Pre-existing v13 records must remain completely intact
        let qty: i64 = guard
            .query_row(
                "SELECT quantity FROM inventory_items WHERE id = ?1",
                params![inv_id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(qty, 3);

        let deck_name: String = guard
            .query_row(
                "SELECT name FROM decks WHERE id = ?1",
                params![deck_id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(deck_name, "Mazzo Test v13");

        list_forge_profiles(&guard).expect("list seeded forge profiles")
    };
    assert!(
        profiles.len() >= 7,
        "Expected B1..B5 + 2 house rule presets, got {}",
        profiles.len()
    );
    assert!(profiles
        .iter()
        .any(|p| p.id == "house-group-b2-cu" && p.is_house_rule));

    // Reopen must be idempotent
    drop(db);
    let db2 = Database::init_file(tmp.path()).expect("idempotent reopen");
    assert_eq!(db2.get_info().unwrap().schema_version, 15);

    // Transactional rollback check if a synthetic broken migration runs
    let binding2 = db2.get_conn();
    let mut guard2 = binding2.lock().unwrap();
    let err = {
        let tx = guard2.transaction().unwrap();
        let _ = tx.execute(
            "INSERT INTO schema_migrations (version, name, applied_at) VALUES (999, 'broken', datetime('now'))",
            [],
        );
        tx.execute_batch("CREATE TABLE valid_partial(x INT); SELECT * FROM nonexistent_table_abc;")
    };
    assert!(err.is_err());
    let has_999: i64 = guard2
        .query_row(
            "SELECT COUNT(*) FROM schema_migrations WHERE version = 999",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(has_999, 0, "Failed transaction must roll back cleanly");
}

#[test]
fn test_m1_availability_separates_owned_loaned_physical_and_digital_decks() {
    let db = Database::init_memory().expect("init memory db");

    // Insert 2 different physical printings of the same card (same name -> aggregated by canonical card)
    let first = db
        .add_manual_card(AddManualCardInput {
            card_name: "Rhystic Study".to_string(),
            set_code: "PCY".to_string(),
            collector_number: "45".to_string(),
            set_name: "Prophecy".to_string(),
            quantity: 2,
            language: "en".to_string(),
            finish: "nonfoil".to_string(),
            condition: "NM".to_string(),
            purchase_price: None,
            currency: None,
            location_id: None,
            notes: None,
        })
        .unwrap();
    db.add_manual_card(AddManualCardInput {
        card_name: "Rhystic Study".to_string(),
        set_code: "WOT".to_string(),
        collector_number: "25".to_string(),
        set_name: "Wilds of Eldraine Enchanting Tales".to_string(),
        quantity: 1,
        language: "it".to_string(),
        finish: "foil".to_string(),
        condition: "NM".to_string(),
        purchase_price: None,
        currency: None,
        location_id: None,
        notes: None,
    })
    .unwrap();

    // Loan 1 copy out of first printing
    db.create_card_assignment(CreateAssignmentInput {
        inventory_item_id: first.id.clone(),
        quantity: 1,
        recipient: "Luca".to_string(),
        destination: Some("Pod Venerdi".to_string()),
        assignment_type: "loan".to_string(),
        notes: None,
    })
    .unwrap();

    // Insert 2 digital decks requesting 1 copy each
    let deck1 = Uuid::new_v4().to_string();
    let deck2 = Uuid::new_v4().to_string();
    {
        let conn_arc = db.get_conn();
        let conn = conn_arc.lock().unwrap();
        for (did, dname) in [(&deck1, "Deck A"), (&deck2, "Deck B")] {
            let json = serde_json::json!({
                "cards": [{"name": "Rhystic Study", "quantity": 1, "commander": false}],
                "format": "commander"
            })
            .to_string();
            conn.execute(
                "INSERT INTO decks (id, name, cards_json, updated_at) VALUES (?1, ?2, ?3, datetime('now'))",
                params![did, dname, json],
            )
            .unwrap();
        }

        let snap = CollectionAvailabilityService::compute_snapshot(&conn, Some(&deck1)).unwrap();
        let rhystic = CollectionAvailabilityService::lookup_card(&snap, None, "Rhystic Study")
            .expect("Rhystic Study summary present");

        assert_eq!(
            rhystic.owned_physical, 3,
            "Must sum 2+1 printings without double count"
        );
        assert_eq!(
            rhystic.assigned_or_loaned, 1,
            "Only the active loan counts as assigned"
        );
        assert_eq!(
            rhystic.physically_available, 2,
            "Digital decks MUST NOT subtract from physically_available"
        );
        assert_eq!(
            rhystic.requested_by_decks, 2,
            "Requested in Deck A + Deck B"
        );
        assert_eq!(
            rhystic.requested_in_other_decks, 1,
            "Excluding Deck A leaves 1 request in Deck B"
        );
        assert_eq!(rhystic.printings.len(), 2);

        // Verify inventory_items untouched
        let sum_inv: i64 = conn
            .query_row("SELECT SUM(quantity) FROM inventory_items", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(sum_inv, 3);
    }
}

fn create_isolated_oracle_db(path: &std::path::Path) {
    let conn = Connection::open(path).unwrap();
    conn.execute_batch(
        "CREATE TABLE oracle_cards (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            kind TEXT NOT NULL DEFAULT '',
            rules TEXT NOT NULL DEFAULT '',
            colors TEXT NOT NULL DEFAULT '',
            mana TEXT NOT NULL DEFAULT '',
            json TEXT NOT NULL
        );",
    )
    .unwrap();

    // 1. DFC with white front and red back
    let dfc_json = serde_json::json!({
        "id": "dfc-print-1",
        "oracle_id": "11111111-1111-1111-1111-111111111111",
        "name": "Brutal Cathar // Moonrage Brute",
        "mana_cost": "{2}{W}",
        "cmc": 3.0,
        "type_line": "Creature — Human Soldier Werewolf // Creature — Werewolf",
        "colors": ["W"],
        "color_identity": ["W", "R"],
        "rarity": "rare",
        "set": "mid",
        "set_name": "Innistrad: Midnight Hunt",
        "collector_number": "7",
        "lang": "en",
        "games": ["paper"],
        "legalities": {"commander": "legal"},
        "card_faces": [
            {
                "name": "Brutal Cathar",
                "mana_cost": "{2}{W}",
                "type_line": "Creature — Human Soldier Werewolf",
                "oracle_text": "When this creature enters, exile target creature an opponent controls.",
                "colors": ["W"]
            },
            {
                "name": "Moonrage Brute",
                "type_line": "Creature — Werewolf",
                "oracle_text": "First strike",
                "colors": ["R"]
            }
        ]
    })
    .to_string();

    // 2. Crypt Ghast (Extort reminder text contains {W/B}, official identity MUST remain mono-B)
    let crypt_json = serde_json::json!({
        "id": "crypt-1",
        "oracle_id": "22222222-2222-2222-2222-222222222222",
        "name": "Crypt Ghast",
        "mana_cost": "{3}{B}",
        "cmc": 4.0,
        "type_line": "Creature — Spirit",
        "oracle_text": "Extort (Whenever you cast a spell, you may pay {W/B}. If you do, each opponent loses 1 life and you gain that much life.)",
        "colors": ["B"],
        "color_identity": ["B"],
        "rarity": "rare",
        "set": "gtc",
        "set_name": "Gatecrash",
        "collector_number": "61",
        "lang": "en",
        "games": ["paper"],
        "legalities": {"commander": "legal"}
    })
    .to_string();

    conn.execute(
        "INSERT INTO oracle_cards (id, name, json) VALUES ('1', 'Brutal Cathar // Moonrage Brute', ?1)",
        params![dfc_json],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO oracle_cards (id, name, json) VALUES ('2', 'Crypt Ghast', ?1)",
        params![crypt_json],
    )
    .unwrap();
}

#[test]
fn test_m1_catalog_offline_dfc_and_reminder_text_color_identity() {
    let db = Database::init_memory().unwrap();
    let oracle_file = NamedTempFile::new().unwrap();
    create_isolated_oracle_db(oracle_file.path());

    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();

    // Lookup DFC strictly by front face name (offline)
    let dfc = CardCatalogRepository::resolve_local(
        &conn,
        Some(oracle_file.path()),
        None,
        "brutal cathar",
    )
    .unwrap()
    .expect("Resolve DFC via offline oracle-cards.db");
    assert_eq!(dfc.faces.len(), 2);
    assert_eq!(dfc.color_identity, vec!["W".to_string(), "R".to_string()]);
    assert_eq!(dfc.source, "oracle_bulk");

    // Lookup Crypt Ghast & test color identity stripping reminder text even when Scryfall field absent
    let crypt =
        CardCatalogRepository::resolve_local(&conn, Some(oracle_file.path()), None, "Crypt Ghast")
            .unwrap()
            .expect("Resolve Crypt Ghast");
    assert_eq!(crypt.color_identity, vec!["B".to_string()]);

    let ci_computed = mtg_collection_manager_lib::labs::catalog::extract_color_identity(
        &crypt.oracle_text,
        crypt.mana_cost.as_deref(),
        &[],
    );
    assert_eq!(
        ci_computed,
        vec!["B".to_string()],
        "Extort reminder text {{W/B}} must NOT add White to color identity"
    );
}

#[test]
fn test_m1_legality_commander_rules_feb2026_lutri_partners_and_house_rules() {
    let db = Database::init_memory().unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();

    let insert_cached = |id: &str,
                         oid: &str,
                         name: &str,
                         type_line: &str,
                         oracle_text: &str,
                         ci: Vec<&str>,
                         rarity: &str| {
        let raw = serde_json::json!({
            "id": id,
            "oracle_id": oid,
            "name": name,
            "mana_cost": "{2}",
            "cmc": 2.0,
            "type_line": type_line,
            "oracle_text": oracle_text,
            "colors": ci,
            "color_identity": ci,
            "rarity": rarity,
            "set": "cmr",
            "set_name": "Commander Legends",
            "collector_number": "1",
            "lang": "en",
            "games": ["paper"],
            "legalities": {"commander": "legal"}
        })
        .to_string();
        conn.execute(
            "INSERT INTO scryfall_cache (
                scryfall_id, oracle_id, name, name_normalized, printed_name_normalized,
                set_code, collector_number, set_name, rarity, finishes, lang, raw_json, cached_at, expires_at
             ) VALUES (?1, ?2, ?3, ?4, ?4, 'cmr', '1', 'Commander Legends', ?5, '[\"nonfoil\"]', 'en', ?6, '1700000000', '2900000000')",
            params![id, oid, name, name.to_lowercase(), rarity, raw],
        )
        .unwrap();
    };

    insert_cached(
        "c-thrasios",
        "00000000-0000-0000-0000-000000000001",
        "Thrasios, Triton Hero",
        "Legendary Creature — Merfolk Wizard",
        "{4}: Scry 1, then reveal...\nPartner (You can have two commanders if both have partner.)",
        vec!["G", "U"],
        "rare",
    );
    insert_cached(
        "c-tymna",
        "00000000-0000-0000-0000-000000000002",
        "Tymna the Weaver",
        "Legendary Creature — Human Cleric",
        "Lifelink\nPartner (You can have two commanders if both have partner.)",
        vec!["W", "B"],
        "rare",
    );
    insert_cached(
        "c-lutri",
        "00000000-0000-0000-0000-000000000003",
        "Lutri, the Spellchaser",
        "Legendary Creature — Elemental Otter",
        "Companion — Each nonland card in your starting deck has a different name.",
        vec!["U", "R"],
        "rare",
    );
    insert_cached(
        "c-biorhythm",
        "00000000-0000-0000-0000-000000000004",
        "Biorhythm",
        "Sorcery",
        "Each player's life total becomes the number of creatures they control.",
        vec!["G"],
        "rare",
    );
    insert_cached(
        "c-dwarves",
        "00000000-0000-0000-0000-000000000005",
        "Seven Dwarves",
        "Creature — Dwarf",
        "A deck can have up to seven cards named Seven Dwarves.",
        vec!["R"],
        "common",
    );
    insert_cached(
        "c-evolving",
        "00000000-0000-0000-0000-000000000006",
        "Evolving Wilds",
        "Land",
        "{T}, Sacrifice Evolving Wilds: Search your library for a basic land card.",
        vec![],
        "common",
    );
    insert_cached(
        "c-rhystic",
        "00000000-0000-0000-0000-000000000007",
        "Rhystic Study",
        "Enchantment",
        "Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.",
        vec!["U"],
        "common",
    );
    insert_cached(
        "c-island",
        "00000000-0000-0000-0000-000000000008",
        "Island",
        "Basic Land — Island",
        "",
        vec![],
        "common",
    );

    // Build a legal 100-card Partner Commander deck (2 commanders + 7 Seven Dwarves would be off-color in WUBG, so test Forest/Island + Biorhythm + Rhystic Study)
    let mut entries = vec![
        DeckCheckInputCard {
            name: "Thrasios, Triton Hero".into(),
            oracle_id: None,
            quantity: 1,
            commander: true,
            companion: false,
            sideboard: false,
        },
        DeckCheckInputCard {
            name: "Tymna the Weaver".into(),
            oracle_id: None,
            quantity: 1,
            commander: true,
            companion: false,
            sideboard: false,
        },
        DeckCheckInputCard {
            name: "Biorhythm".into(),
            oracle_id: None,
            quantity: 1,
            commander: false,
            companion: false,
            sideboard: false,
        },
        DeckCheckInputCard {
            name: "Rhystic Study".into(),
            oracle_id: None,
            quantity: 1,
            commander: false,
            companion: false,
            sideboard: false,
        },
        DeckCheckInputCard {
            name: "Evolving Wilds".into(),
            oracle_id: None,
            quantity: 1,
            commander: false,
            companion: false,
            sideboard: false,
        },
        DeckCheckInputCard {
            name: "Island".into(),
            oracle_id: None,
            quantity: 95,
            commander: false,
            companion: false,
            sideboard: false,
        },
    ];

    let profiles = list_forge_profiles(&conn).unwrap();
    let house_b2 = profiles
        .iter()
        .find(|p| p.id == "house-group-b2-cu")
        .unwrap();

    let report =
        DeckValidationService::validate_commander_deck(&conn, None, &entries, Some(house_b2))
            .unwrap();
    assert!(
        report.is_commander_legal,
        "Thrasios+Tymna+Biorhythm+Rhystic Study+Island must be officially Commander-legal, errors: {:?}",
        report.official_errors
    );
    assert_eq!(report.deck_size, 100);
    assert!(
        report.game_changers.iter().any(|n| n == "Rhystic Study"),
        "Rhystic Study must trigger Game Changer warning"
    );
    assert!(
        !report.meets_house_profile,
        "Rare commanders and Game Changers must violate house-group-b2-cu without breaking official_commander_legal"
    );
    assert!(!report.house_rule_violations.is_empty());

    // Now test Lutri as Companion vs Nadu banned + Seven Dwarves copy limit
    entries.push(DeckCheckInputCard {
        name: "Lutri, the Spellchaser".into(),
        oracle_id: None,
        quantity: 1,
        commander: false,
        companion: true,
        sideboard: false,
    });
    entries.push(DeckCheckInputCard {
        name: "Seven Dwarves".into(),
        oracle_id: None,
        quantity: 8, // exceeds 7 max!
        commander: false,
        companion: false,
        sideboard: false,
    });
    let report_err =
        DeckValidationService::validate_commander_deck(&conn, None, &entries, None).unwrap();
    assert!(!report_err.is_commander_legal);
    assert!(report_err
        .official_errors
        .iter()
        .any(|e| e.to_lowercase().contains("compagno") || e.to_lowercase().contains("companion")));
    assert!(report_err
        .official_errors
        .iter()
        .any(|e| e.contains("Seven Dwarves")));
}

#[tokio::test]
async fn test_m1_spellbook_client_cache_cooldown_and_grimorio_filters_without_real_network() {
    let fixture_variant_json = include_str!("fixtures/spellbook-nuka-manufactor-ironworks.json");
    let variant_val: serde_json::Value = serde_json::from_str(fixture_variant_json).unwrap();
    let mock_body = serde_json::json!({
        "next": null,
        "results": {
            "included": [variant_val],
            "almostIncluded": []
        }
    })
    .to_string();

    let hits = Arc::new(AtomicUsize::new(0));
    let return_429 = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();

    let hits_srv = Arc::clone(&hits);
    let r429_srv = Arc::clone(&return_429);
    let body_srv = mock_body.clone();
    tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else {
                break;
            };
            hits_srv.fetch_add(1, Ordering::SeqCst);
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf).await;
            let resp = if r429_srv.load(Ordering::SeqCst) {
                "HTTP/1.1 429 Too Many Requests\r\nRetry-After: 120\r\nContent-Length: 0\r\n\r\n"
                    .to_string()
            } else {
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
                    body_srv.len(),
                    body_srv
                )
            };
            let _ = stream.write_all(resp.as_bytes()).await;
        }
    });

    let db = Database::init_memory().unwrap();
    let conn_arc = db.get_conn();

    // Insert local owned inventory: own Nuka-Cola Vending Machine and Academy Manufactor,
    // and add Mulldrifter + Ephemerate to test deterministic non-infinite ETB+Blink rule.
    let a = db
        .add_manual_card(AddManualCardInput {
            card_name: "Nuka-Cola Vending Machine".into(),
            set_code: "PIP".into(),
            collector_number: "137".into(),
            set_name: "Fallout".into(),
            quantity: 1,
            language: "en".into(),
            finish: "nonfoil".into(),
            condition: "NM".into(),
            purchase_price: None,
            currency: None,
            location_id: None,
            notes: None,
        })
        .unwrap();
    db.add_manual_card(AddManualCardInput {
        card_name: "Academy Manufactor".into(),
        set_code: "MH2".into(),
        collector_number: "219".into(),
        set_name: "Modern Horizons 2".into(),
        quantity: 1,
        language: "en".into(),
        finish: "nonfoil".into(),
        condition: "NM".into(),
        purchase_price: None,
        currency: None,
        location_id: None,
        notes: None,
    })
    .unwrap();
    // Krark-Clan Ironworks is NOT in inventory (missing third piece!)
    db.add_manual_card(AddManualCardInput {
        card_name: "Mulldrifter".into(),
        set_code: "LRW".into(),
        collector_number: "76".into(),
        set_name: "Lorwyn".into(),
        quantity: 1,
        language: "en".into(),
        finish: "nonfoil".into(),
        condition: "NM".into(),
        purchase_price: None,
        currency: None,
        location_id: None,
        notes: None,
    })
    .unwrap();
    db.add_manual_card(AddManualCardInput {
        card_name: "Ephemerate".into(),
        set_code: "MH1".into(),
        collector_number: "7".into(),
        set_name: "Modern Horizons".into(),
        quantity: 1,
        language: "en".into(),
        finish: "nonfoil".into(),
        condition: "NM".into(),
        purchase_price: None,
        currency: None,
        location_id: None,
        notes: None,
    })
    .unwrap();

    // Update Oracle texts on those printings so deterministic rules fire locally without network
    {
        let conn = conn_arc.lock().unwrap();
        conn.execute(
            "UPDATE printings SET oracle_text = 'When Mulldrifter enters the battlefield, draw two cards.', type_line = 'Creature — Elemental', color_identity = '[\"U\"]', colors = '[\"U\"]', cmc = 5.0
             WHERE id IN (SELECT p.id FROM printings p JOIN cards c ON c.id = p.card_id WHERE c.name = 'Mulldrifter')",
            [],
        )
        .unwrap();
        conn.execute(
            "UPDATE printings SET oracle_text = 'Exile target creature you control, then return it to the battlefield under its owner''s control. Rebound', type_line = 'Instant', color_identity = '[\"W\"]', colors = '[\"W\"]', cmc = 1.0
             WHERE id IN (SELECT p.id FROM printings p JOIN cards c ON c.id = p.card_id WHERE c.name = 'Ephemerate')",
            [],
        )
        .unwrap();
    }

    let client = SpellbookClient::new(&format!("http://{}", addr));

    let req = GrimorioRequest {
        mode: GrimorioMode::SelectedCards,
        deck_id: None,
        deck_name: None,
        commander_names: Vec::new(),
        card_names: vec![
            "Nuka-Cola Vending Machine".into(),
            "Academy Manufactor".into(),
            "Mulldrifter".into(),
            "Ephemerate".into(),
        ],
        query: None,
        only_owned: false,
        only_physically_available: false,
        include_documented: Some(true),
        include_deterministic: Some(true),
        include_heuristic: Some(true),
        color_identity_max: None,
        format: Some("commander".into()),
        bracket_profile_id: None,
        offline_only: false,
        limit: Some(40),
    };

    // 1. First call hits mock Spellbook & finds documented combo + deterministic synergy
    let resp1 = analyze_grimorio(&conn_arc, None, &client, &req)
        .await
        .unwrap();
    assert_eq!(resp1.telemetry.spellbook_status, "online_fresh");
    assert_eq!(hits.load(Ordering::SeqCst), 1);

    let doc = resp1
        .results
        .iter()
        .find(|r| r.verification_tier == VerificationTier::DocumentedCombo)
        .expect("Documented Spellbook combo returned");
    assert!(!doc.all_pieces_owned, "Ironworks is missing from inventory");
    assert!(doc
        .missing_piece_names
        .iter()
        .any(|m| m.contains("Krark-Clan Ironworks")));

    let det = resp1
        .results
        .iter()
        .find(|r| r.verification_tier == VerificationTier::DeterministicSynergy)
        .expect("Deterministic ETB + Blink synergy detected");
    assert_ne!(
        det.interaction_kind,
        InteractionKind::InfiniteCombo,
        "Deterministic synergy MUST NOT be falsely marked as infinite combo"
    );
    assert!(det.all_pieces_physically_available);

    // 2. Second call must hit SQLite persistent cache (ZERO extra HTTP hits!) + filter only_owned=true
    let mut req_owned = req.clone();
    req_owned.only_owned = true;
    let resp2 = analyze_grimorio(&conn_arc, None, &client, &req_owned)
        .await
        .unwrap();
    assert_eq!(resp2.telemetry.spellbook_status, "cache_hit");
    assert!(resp2.telemetry.cache_hit);
    assert_eq!(
        hits.load(Ordering::SeqCst),
        1,
        "Persistent cache MUST prevent redundant network call"
    );
    assert!(
        !resp2
            .results
            .iter()
            .any(|r| r.verification_tier == VerificationTier::DocumentedCombo),
        "only_owned=true MUST exclude documented combo missing Krark-Clan Ironworks"
    );

    // 3. Loan Mulldrifter out -> only_physically_available=true must exclude Mulldrifter+Ephemerate
    // (Use a loan on Nuka-Cola Vending Machine's item first or add an assignment on Mulldrifter)
    let _ = a;
    let mulldrifter_inv_id: String = {
        let conn = conn_arc.lock().unwrap();
        conn.query_row(
            "SELECT i.id FROM inventory_items i JOIN printings p ON p.id = i.printing_id JOIN cards c ON c.id = p.card_id WHERE c.name = 'Mulldrifter'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    };
    db.create_card_assignment(CreateAssignmentInput {
        inventory_item_id: mulldrifter_inv_id,
        quantity: 1,
        recipient: "Sorella".into(),
        destination: Some("Mazzo Azorius".into()),
        assignment_type: "loan".into(),
        notes: None,
    })
    .unwrap();

    let mut req_phys = req.clone();
    req_phys.only_physically_available = true;
    req_phys.offline_only = true;
    let resp3 = analyze_grimorio(&conn_arc, None, &client, &req_phys)
        .await
        .unwrap();
    assert!(
        !resp3
            .results
            .iter()
            .any(|r| r.verification_tier == VerificationTier::DeterministicSynergy),
        "only_physically_available=true MUST exclude Mulldrifter + Ephemerate while Mulldrifter is loaned"
    );

    // 4. Bookmark CRUD check
    {
        let conn = conn_arc.lock().unwrap();
        let saved = save_synergy_bookmark(
            &conn,
            &SaveBookmarkRequest {
                id: None,
                result: det.clone(),
                notes: Some("Ottima sinergia blink".into()),
            },
        )
        .unwrap();
        let list = list_synergy_bookmarks(&conn).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, saved.id);
        delete_synergy_bookmark(&conn, &saved.id).unwrap();
        assert!(list_synergy_bookmarks(&conn).unwrap().is_empty());
    }

    // 5. Verify 429 cooldown blocks subsequent uncached HTTP calls
    return_429.store(true, Ordering::SeqCst);
    let _ = client
        .find_my_combos(&conn_arc, &["Different Card A".into()], &[], false)
        .await;
    let hits_after_429 = hits.load(Ordering::SeqCst);
    let _ = client
        .find_my_combos(&conn_arc, &["Different Card B".into()], &[], false)
        .await;
    assert_eq!(
        hits.load(Ordering::SeqCst),
        hits_after_429,
        "HTTP 429 cooldown must block further upstream calls"
    );
}
