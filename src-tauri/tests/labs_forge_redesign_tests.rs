use std::sync::atomic::AtomicBool;

use mtg_collection_manager_lib::db::Database;
use mtg_collection_manager_lib::labs::catalog::CardCatalogRepository;
use mtg_collection_manager_lib::labs::forge::{
    evaluate_forge_deck, generate_forge_proposals, suggest_forge_commanders,
    ForgeAvailabilityPolicy, ForgeBuildMode, ForgeCommanderSuggestRequest, ForgeEvaluateRequest,
    ForgeGenerateRequest,
};
use mtg_collection_manager_lib::labs::legality::{
    is_card_eligible_as_commander, DeckCheckInputCard,
};
use mtg_collection_manager_lib::labs::synergy::{
    translate_spellbook_effect_it, translate_spellbook_prerequisite_it, translate_spellbook_step_it,
};
use rusqlite::{params, Connection};
use tempfile::NamedTempFile;
use uuid::Uuid;

// Test-only SQLite fixture seeder; positional fields keep test cases concise.
#[allow(clippy::too_many_arguments)]
fn seed_card_with_price(
    conn: &Connection,
    name: &str,
    printed_name: Option<&str>,
    type_line: &str,
    mana_cost: &str,
    oracle_text: &str,
    colors: &[&str],
    color_identity: &[&str],
    cmc: f64,
    qty: i64,
    price_eur_cents: Option<i64>,
) {
    let oid = Uuid::new_v4().to_string();
    let card_id = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO cards (id, oracle_id, name, created_at, updated_at) VALUES (?1, ?2, ?3, datetime('now'), datetime('now'))",
        params![card_id, oid, name],
    )
    .unwrap();

    let printing_id = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO printings (id, card_id, printed_name, set_code, collector_number, set_name, lang, rarity, type_line, mana_cost, oracle_text, colors, color_identity, cmc, price_eur, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'tst', ?4, 'Test Set', 'en', 'uncommon', ?5, ?6, ?7, ?8, ?9, ?10, ?11, datetime('now'), datetime('now'))",
        params![
            printing_id,
            card_id,
            printed_name,
            Uuid::new_v4().to_string().chars().take(6).collect::<String>(),
            type_line,
            mana_cost,
            oracle_text,
            serde_json::to_string(colors).unwrap(),
            serde_json::to_string(color_identity).unwrap(),
            cmc,
            price_eur_cents
        ],
    )
    .unwrap();

    if qty > 0 {
        conn.execute(
            "INSERT INTO inventory_items (id, printing_id, quantity, language, finish, condition, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'en', 'nonfoil', 'NM', datetime('now'), datetime('now'))",
            params![Uuid::new_v4().to_string(), printing_id, qty],
        )
        .unwrap();
    }
}

#[test]
fn test_p0_mono_red_one_land_never_fills_land_slots_with_nonlands() {
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();

    seed_card_with_price(
        &conn,
        "Krenko, Mob Boss",
        None,
        "Legendary Creature — Goblin Warrior",
        "{2}{R}{R}",
        "{T}: Create X 1/1 red Goblin creature tokens.",
        &["R"],
        &["R"],
        4.0,
        1,
        Some(350),
    );
    seed_card_with_price(
        &conn,
        "Mountain",
        None,
        "Basic Land — Mountain",
        "",
        "({T}: Add {R}.)",
        &[],
        &["R"],
        0.0,
        1,
        Some(10),
    );
    for i in 0..98 {
        seed_card_with_price(
            &conn,
            &format!("Goblin Raider #{i}"),
            None,
            "Creature — Goblin",
            "{1}{R}",
            "Haste. Draw a card.",
            &["R"],
            &["R"],
            2.0,
            1,
            Some(50),
        );
    }

    let cancel = AtomicBool::new(false);

    // 1. With auto_complete_basic_lands = false: NEVER fill the missing 35 land slots with spells!
    let res_strict = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec!["Krenko, Mob Boss".into()],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("official-bracket-2".into()),
            target_deck_size: Some(100),
            offline_only: true,
            auto_complete_basic_lands: false,
            seed: Some(1),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();
    let p_strict = &res_strict.proposals[0];
    assert_eq!(
        p_strict.stats.land_cards, 1,
        "must keep 1 real land instead of faking 100 spells"
    );
    assert!(
        !p_strict.is_complete,
        "1-land deck must NEVER be certified complete"
    );
    assert!(
        p_strict
            .incompleteness_reasons
            .iter()
            .any(|r| r.contains("Carenza critica di terre")),
        "expected critical land shortage notice, got {:?}",
        p_strict.incompleteness_reasons
    );

    // 2. With auto_complete_basic_lands = true: injects standard Mountains to hit 35-38 lands,
    // marking extra 35+ copies explicitly as "missing_basic_standard" (NOT owned!)
    let res_auto = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec!["Krenko, Mob Boss".into()],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("official-bracket-2".into()),
            target_deck_size: Some(100),
            offline_only: true,
            auto_complete_basic_lands: true,
            seed: Some(1),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();
    let p_auto = &res_auto.proposals[0];
    assert!(p_auto.is_complete);
    assert_eq!(p_auto.stats.total_cards, 100);
    assert!(
        (35..=38).contains(&p_auto.stats.land_cards),
        "expected 35-38 lands, got {}",
        p_auto.stats.land_cards
    );
    let mtn = p_auto
        .cards
        .iter()
        .find(|c| c.name == "Mountain")
        .expect("Mountain entry");
    assert_eq!(mtn.owned_physical, 1);
    assert!(mtn.is_standard_basic_addition);
    assert_eq!(mtn.availability_status, "missing_basic_standard");
    assert_eq!(mtn.missing_quantity, i64::from(mtn.quantity) - 1);
}

#[test]
fn test_evaluate_rejects_one_land_100_card_list_as_incomplete() {
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();

    seed_card_with_price(
        &conn,
        "Krenko, Mob Boss",
        None,
        "Legendary Creature — Goblin Warrior",
        "{2}{R}{R}",
        "Create Goblin tokens.",
        &["R"],
        &["R"],
        4.0,
        1,
        None,
    );
    let mut entries = vec![
        DeckCheckInputCard {
            name: "Krenko, Mob Boss".into(),
            oracle_id: None,
            quantity: 1,
            commander: true,
            companion: false,
            sideboard: false,
        },
        DeckCheckInputCard {
            name: "Mountain".into(),
            oracle_id: None,
            quantity: 1,
            commander: false,
            companion: false,
            sideboard: false,
        },
    ];
    for i in 0..98 {
        let nm = format!("Red Burn {i}");
        seed_card_with_price(
            &conn,
            &nm,
            None,
            "Sorcery",
            "{R}",
            "Deal 1 damage.",
            &["R"],
            &["R"],
            1.0,
            1,
            None,
        );
        entries.push(DeckCheckInputCard {
            name: nm,
            oracle_id: None,
            quantity: 1,
            commander: false,
            companion: false,
            sideboard: false,
        });
    }

    let prop = evaluate_forge_deck(
        &conn,
        None,
        &ForgeEvaluateRequest {
            commanders: vec!["Krenko, Mob Boss".into()],
            entries,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(prop.stats.total_cards, 100);
    assert_eq!(prop.stats.land_cards, 1);
    assert!(!prop.is_complete);
    assert!(prop
        .incompleteness_reasons
        .iter()
        .any(|r| r.contains("Carenza critica di terre")));
}

#[test]
fn test_multilingual_italian_classification_and_printing_price_recovery() {
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();

    seed_card_with_price(
        &conn,
        "Montagna",
        Some("Montagna"),
        "Terra Base — Montagna",
        "",
        "",
        &[],
        &["R"],
        0.0,
        10,
        Some(15),
    );
    seed_card_with_price(
        &conn,
        "Angelo Comandante",
        Some("Angelo Comandante"),
        "Creatura Leggendaria — Angelo",
        "{3}{R}{W}",
        "Volare.",
        &["R", "W"],
        &["R", "W"],
        5.0,
        1,
        Some(490),
    );

    let cmd = CardCatalogRepository::resolve_local(&conn, None, None, "Angelo Comandante")
        .unwrap()
        .expect("italian commander resolved");
    assert!(is_card_eligible_as_commander(&cmd));
    assert_eq!(cmd.price_eur_cents, Some(490));

    let eval = evaluate_forge_deck(
        &conn,
        None,
        &ForgeEvaluateRequest {
            commanders: vec!["Angelo Comandante".into()],
            entries: vec![
                DeckCheckInputCard {
                    name: "Angelo Comandante".into(),
                    oracle_id: None,
                    quantity: 1,
                    commander: true,
                    companion: false,
                    sideboard: false,
                },
                DeckCheckInputCard {
                    name: "Montagna".into(),
                    oracle_id: None,
                    quantity: 10,
                    commander: false,
                    companion: false,
                    sideboard: false,
                },
            ],
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(eval.stats.land_cards, 10);
    assert_eq!(
        eval.stats
            .mana_sources_by_color
            .get("R")
            .copied()
            .unwrap_or(0),
        10
    );
}

#[test]
fn test_budget_eur_missing_only_and_owned_commanders_suggester() {
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();

    // Owned commander + 10 owned red cards (0 EUR cost!)
    seed_card_with_price(
        &conn,
        "Torbran, Thane of Red Fell",
        None,
        "Legendary Creature — Dwarf Noble",
        "{1}{R}{R}{R}",
        "If a red source deals damage, it deals that much plus 2.",
        &["R"],
        &["R"],
        4.0,
        1,
        Some(300),
    );
    for i in 0..10 {
        seed_card_with_price(
            &conn,
            &format!("Owned Red Burn {i}"),
            None,
            "Instant",
            "{R}",
            "Deal 3 damage.",
            &["R"],
            &["R"],
            1.0,
            1,
            Some(950), // Expensive, but ALREADY OWNED -> 0 EUR budget cost!
        );
    }

    // Unowned oracle-cards.db with expensive (20 EUR), unpriced (None), and cheap (0.80 EUR) cards
    let oracle_tmp = NamedTempFile::new().unwrap();
    let oconn = Connection::open(oracle_tmp.path()).unwrap();
    oconn
        .execute_batch("CREATE TABLE oracle_cards (name TEXT, oracle_id TEXT, json TEXT);")
        .unwrap();
    let insert_oracle = |name: &str, typ: &str, text: &str, eur: Option<&str>| {
        let oid = Uuid::new_v4().to_string();
        let json = serde_json::json!({
            "id": Uuid::new_v4().to_string(),
            "oracle_id": oid,
            "name": name,
            "lang": "en",
            "set": "cmm",
            "set_name": "Commander Masters",
            "collector_number": "1",
            "rarity": "rare",
            "mana_cost": "{1}{R}",
            "cmc": 2.0,
            "type_line": typ,
            "oracle_text": text,
            "colors": ["R"],
            "color_identity": ["R"],
            "games": ["paper"],
            "prices": { "eur": eur }
        })
        .to_string();
        oconn
            .execute(
                "INSERT INTO oracle_cards (name, oracle_id, json) VALUES (?1, ?2, ?3)",
                params![name, oid, json],
            )
            .unwrap();
    };

    // Unowned commander that must NOT be recommended when include_unowned_commanders == false
    insert_oracle(
        "Unowned Mega Commander",
        "Legendary Creature — Dragon",
        "Haste. Deal 5 damage.",
        Some("15.00"),
    );
    insert_oracle(
        "Expensive Staple",
        "Sorcery",
        "Deal 4 damage.",
        Some("25.00"),
    );
    insert_oracle("Unpriced Mystery Card", "Instant", "Draw two cards.", None);
    for i in 0..65 {
        insert_oracle(
            &format!("Cheap Red Option {i}"),
            "Creature — Devil",
            "Draw a card.",
            Some("0.50"),
        );
    }

    // Suggest commanders in DesignNew -> defaults to OWNED commander!
    let suggestions = suggest_forge_commanders(
        &conn,
        Some(oracle_tmp.path()),
        &ForgeCommanderSuggestRequest {
            mode: ForgeBuildMode::DesignNew,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            include_unowned_commanders: false,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(suggestions.len(), 1);
    assert_eq!(suggestions[0].name, "Torbran, Thane of Red Fell");
    assert!(suggestions[0].is_owned);

    // Build with 30 EUR budget & 5 EUR max per single missing card:
    // Owned cards cost 0 EUR; Expensive Staple (25 EUR > 5 EUR) & Unpriced Mystery Card (None) excluded!
    let cancel = AtomicBool::new(false);
    let res = generate_forge_proposals(
        &conn,
        Some(oracle_tmp.path()),
        &ForgeGenerateRequest {
            commanders: vec!["Torbran, Thane of Red Fell".into()],
            mode: ForgeBuildMode::DesignNew,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            budget_eur_cents: Some(3000),
            max_card_price_eur_cents: Some(500),
            auto_complete_basic_lands: true,
            allow_unpriced_missing_cards: false,
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();
    let p = &res.proposals[0];
    assert!(p.is_complete);
    assert!(p.stats.missing_known_cost_eur_cents <= 3000);
    assert!(p.stats.budget_compliant);
    assert!(!p.cards.iter().any(|c| c.name == "Expensive Staple"));
    assert!(!p.cards.iter().any(|c| c.name == "Unpriced Mystery Card"));
    assert!(p.cards.iter().any(|c| c.name.starts_with("Owned Red Burn")));
}

#[test]
fn test_m2_grimorio_italian_translation_and_synergy_piece_visual_metadata() {
    assert_eq!(
        translate_spellbook_effect_it("Infinite mana"),
        "Mana infinito"
    );
    assert_eq!(
        translate_spellbook_effect_it("Infinite damage"),
        "Danni infiniti agli avversari"
    );
    let pre = translate_spellbook_prerequisite_it(
        "All permanents on the battlefield and does not have summoning sickness",
    );
    assert!(pre.contains("sul campo di battaglia") && pre.contains("debolezza da evocazione"));
    let stp = translate_spellbook_step_it("Activate Sol Ring to your mana pool and untap it");
    assert!(stp.contains("Attiva") && stp.contains("STAPpa"));

    // Verify SynergyResult includes visual image_small/image_normal & original EN fields when built
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();
    let oid = Uuid::new_v4().to_string();
    let sid = Uuid::new_v4().to_string();
    let card_id = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO cards (id, oracle_id, name, created_at, updated_at) VALUES (?1, ?2, 'Basalt Monolith', datetime('now'), datetime('now'))",
        params![card_id, oid],
    ).unwrap();
    let pid = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO printings (id, card_id, scryfall_id, printed_name, set_code, collector_number, set_name, lang, rarity, type_line, mana_cost, oracle_text, colors, color_identity, cmc, image_small, image_url, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'Monolito di Basalto', '2xm', '232', 'Double Masters', 'it', 'uncommon', 'Artifact', '{3}', 'Basalt Monolith does not untap.', '[]', '[]', 3.0, 'https://img/small.jpg', 'https://img/normal.jpg', datetime('now'), datetime('now'))",
        params![pid, card_id, sid],
    ).unwrap();
    conn.execute(
        "INSERT INTO inventory_items (id, printing_id, quantity, language, finish, condition, created_at, updated_at)
         VALUES (?1, ?2, 1, 'it', 'nonfoil', 'NM', datetime('now'), datetime('now'))",
        params![Uuid::new_v4().to_string(), pid],
    ).unwrap();

    let card = CardCatalogRepository::resolve_local(&conn, None, Some(&oid), "Basalt Monolith")
        .unwrap()
        .unwrap();
    assert_eq!(card.scryfall_id.as_deref(), Some(sid.as_str()));
    assert_eq!(card.image_normal.as_deref(), Some("https://img/normal.jpg"));
    assert_eq!(card.printed_name.as_deref(), Some("Monolito di Basalto"));
}
