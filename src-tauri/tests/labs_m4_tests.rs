use std::collections::HashMap;
use std::time::Instant;

use mtg_collection_manager_lib::db::migrations::ALL_MIGRATIONS;
use mtg_collection_manager_lib::db::schema::CREATE_MIGRATIONS_TABLE;
use mtg_collection_manager_lib::labs::catalog::CardCatalogRepository;
use mtg_collection_manager_lib::labs::scenario::{
    analyze_scenario_interactions, builtin_scenario_presets, delete_scenario, export_scenario_json,
    import_scenario_json, inspect_m5_readiness, list_scenarios, load_scenario, save_scenario,
    validate_scenario, CommanderDamageEntry, CounterEntry, ManaPoolState, ScenarioAnalysisRequest,
    ScenarioCardFace, ScenarioCardRef, ScenarioObject, ScenarioPlayerState, ScenarioStackItem,
    ScenarioV1, ScenarioValidationMetadata, ScenarioZone, StackItemKind, StackTargetRef,
    TokenCharacteristics, TurnPhase, TurnStep, NON_SIMULATED_DISCLAIMER, SCENARIO_SCHEMA_VERSION,
};
use mtg_collection_manager_lib::labs::synergy::SpellbookClient;
use rusqlite::{params, Connection};
use tempfile::NamedTempFile;
use uuid::Uuid;

fn setup_isolated_db() -> (NamedTempFile, Connection) {
    let tmp = NamedTempFile::new().expect("temp db");
    let mut conn = Connection::open(tmp.path()).expect("open temp sqlite");
    conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
    conn.execute_batch(CREATE_MIGRATIONS_TABLE).unwrap();

    for m in ALL_MIGRATIONS {
        let tx = conn.transaction().unwrap();
        tx.execute_batch(m.sql).unwrap();
        tx.execute(
            "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?1, ?2, datetime('now'))",
            params![m.version, m.name],
        )
        .unwrap();
        tx.commit().unwrap();
    }
    (tmp, conn)
}

fn seed_sample_catalog_and_inventory(conn: &Connection) -> (String, String) {
    let oid = "11111111-1111-1111-1111-111111111111";
    let sid1 = "22222222-2222-2222-2222-222222222221";
    let sid2 = "22222222-2222-2222-2222-222222222222";
    let cid = Uuid::new_v4().to_string();
    let pid = Uuid::new_v4().to_string();
    let iid = Uuid::new_v4().to_string();

    conn.execute(
        "INSERT INTO cards (id, oracle_id, name, created_at, updated_at) VALUES (?1, ?2, 'Hardened Scales', datetime('now'), datetime('now'))",
        params![cid, oid],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO printings (id, card_id, scryfall_id, set_code, collector_number, set_name, rarity, type_line, mana_cost, oracle_text, colors, color_identity, cmc, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'ktk', '133', 'Khans of Tarkir', 'rare', 'Enchantment', '{G}', 'If one or more +1/+1 counters would be put on a creature you control, that many plus one +1/+1 counters are put on it instead.', '[\"G\"]', '[\"G\"]', 1.0, datetime('now'), datetime('now'))",
        params![pid, cid, sid1],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO inventory_items (id, printing_id, quantity, language, finish, condition, created_at, updated_at)
         VALUES (?1, ?2, 2, 'en', 'nonfoil', 'NM', datetime('now'), datetime('now'))",
        params![iid, pid],
    )
    .unwrap();

    // Also add second printing in scryfall_cache
    let raw2 = serde_json::json!({
        "id": sid2,
        "oracle_id": oid,
        "name": "Hardened Scales",
        "lang": "en",
        "set": "cma",
        "set_name": "Commander Anthology",
        "collector_number": "116",
        "rarity": "rare",
        "mana_cost": "{G}",
        "type_line": "Enchantment",
        "oracle_text": "If one or more +1/+1 counters would be put on a creature you control, that many plus one +1/+1 counters are put on it instead.",
        "colors": ["G"],
        "color_identity": ["G"],
        "games": ["paper"],
        "legalities": {"commander": "legal"}
    })
    .to_string();
    conn.execute(
        "INSERT INTO scryfall_cache (scryfall_id, oracle_id, name, name_normalized, printed_name_normalized, set_code, collector_number, set_name, rarity, finishes, lang, raw_json, cached_at, expires_at)
         VALUES (?1, ?2, 'Hardened Scales', 'hardened scales', 'hardened scales', 'cma', '116', 'Commander Anthology', 'rare', '[\"nonfoil\"]', 'en', ?3, datetime('now'), datetime('now', '+30 days'))",
        params![sid2, oid, raw2],
    )
    .unwrap();

    // Seed an unrelated deck to prove M4 scenario operations never touch decks or inventory
    let deck_id = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO decks (id, name, cards_json, updated_at) VALUES (?1, 'Original Intact Deck', '{\"cards\":[],\"format\":\"commander\"}', datetime('now'))",
        params![deck_id],
    )
    .unwrap();

    (oid.to_string(), sid1.to_string())
}

fn make_player(id: &str, name: &str) -> ScenarioPlayerState {
    ScenarioPlayerState {
        id: id.to_string(),
        name: name.to_string(),
        life: 40,
        poison: 0,
        energy: 2,
        experience: 0,
        rad: 0,
        mana_pool: ManaPoolState {
            w: 1,
            u: 2,
            ..Default::default()
        },
        commanders: vec!["Krenko, Mob Boss".to_string()],
        commander_tax: HashMap::from([("primary".to_string(), 1)]),
        commander_damage_received: Vec::new(),
        library_count_override: Some(88),
        annotated_conditions: vec!["Monarch".to_string()],
    }
}

fn base_scenario(player_count: u8) -> ScenarioV1 {
    let players: Vec<ScenarioPlayerState> = (1..=player_count)
        .map(|i| make_player(&format!("p{i}"), &format!("Player {i}")))
        .collect();
    ScenarioV1 {
        id: Uuid::new_v4().to_string(),
        schema_version: SCENARIO_SCHEMA_VERSION,
        name: format!("Scenario {player_count}P"),
        description: "Test scenario".to_string(),
        format: "commander".to_string(),
        profile_id: Some("official-bracket-2".to_string()),
        is_free_configuration: false,
        player_count,
        active_player_id: "p1".to_string(),
        priority_player_id: "p2".to_string(),
        turn_number: 4,
        phase: TurnPhase::Combat,
        step: TurnStep::DeclareBlockers,
        players,
        objects: Vec::new(),
        stack: Vec::new(),
        annotations: Vec::new(),
        validation_metadata: ScenarioValidationMetadata::default(),
        created_at: "2026-11-15T00:00:00Z".to_string(),
        updated_at: "2026-11-15T00:00:00Z".to_string(),
    }
}

fn make_card_obj(
    instance_id: &str,
    name: &str,
    oracle_id: Option<&str>,
    owner: &str,
    controller: &str,
    zone: ScenarioZone,
) -> ScenarioObject {
    ScenarioObject {
        instance_id: instance_id.to_string(),
        card_ref: Some(ScenarioCardRef {
            canonical_key: format!("name:{}", name.to_lowercase()),
            oracle_id: oracle_id.map(str::to_string),
            scryfall_id: Some(format!("scry-{name}")),
            name: name.to_string(),
            set_code: Some("M21".to_string()),
            collector_number: Some("1".to_string()),
            mana_cost: Some("{1}{G}".to_string()),
            type_line: "Creature — Beast".to_string(),
            oracle_text: "When this creature enters, draw a card.".to_string(),
            color_identity: vec!["G".to_string()],
            power: Some("2".to_string()),
            toughness: Some("2".to_string()),
            loyalty: None,
            image_small: None,
            image_normal: None,
            legalities: HashMap::from([("commander".to_string(), "legal".to_string())]),
            faces: Vec::new(),
        }),
        display_name: name.to_string(),
        is_token: false,
        token_characteristics: None,
        is_copy: false,
        copy_of_instance_id: None,
        is_face_down: false,
        face_down_label: None,
        active_face_index: 0,
        owner_id: owner.to_string(),
        controller_id: controller.to_string(),
        zone,
        zone_order: 0,
        tapped: false,
        counters: Vec::new(),
        marked_damage: 0,
        power_annotation: None,
        toughness_annotation: None,
        loyalty_annotation: None,
        attached_to_instance_id: None,
        summoning_sick: false,
        notes: String::new(),
    }
}

#[test]
fn test_m4_01_multiplayer_counts_2_3_4_and_zones_save_reopen_delete() {
    let (_tmp, conn) = setup_isolated_db();
    seed_sample_catalog_and_inventory(&conn);

    for count in [2u8, 3u8, 4u8] {
        let mut s = base_scenario(count);
        // Place objects across every required zone
        s.objects.push(make_card_obj(
            "obj-lib",
            "Opt",
            None,
            "p1",
            "p1",
            ScenarioZone::Library,
        ));
        s.objects.push(make_card_obj(
            "obj-hand",
            "Brainstorm",
            None,
            "p1",
            "p1",
            ScenarioZone::Hand,
        ));
        s.objects.push(make_card_obj(
            "obj-bf",
            "Llanowar Elves",
            None,
            "p1",
            "p2",
            ScenarioZone::Battlefield,
        ));
        s.objects.push(make_card_obj(
            "obj-gy",
            "Counterspell",
            None,
            "p2",
            "p2",
            ScenarioZone::Graveyard,
        ));
        s.objects.push(make_card_obj(
            "obj-ex",
            "Swords to Plowshares",
            None,
            "p2",
            "p2",
            ScenarioZone::Exile,
        ));
        s.objects.push(make_card_obj(
            "obj-cmd",
            "Krenko, Mob Boss",
            None,
            "p1",
            "p1",
            ScenarioZone::Command,
        ));

        let rep = validate_scenario(&s);
        assert!(
            rep.is_structurally_valid,
            "{count}P should be structurally valid: {:?}",
            rep.structural_errors
        );

        let saved = save_scenario(&conn, &s).expect("save scenario");
        let loaded = load_scenario(&conn, &saved.scenario.id).expect("reload scenario");
        assert_eq!(loaded.scenario.player_count, count);
        assert_eq!(loaded.scenario.objects.len(), 6);
        assert_eq!(loaded.scenario.objects[2].owner_id, "p1");
        assert_eq!(loaded.scenario.objects[2].controller_id, "p2");

        let list = list_scenarios(&conn).unwrap();
        assert!(list.iter().any(|x| x.id == saved.scenario.id));

        delete_scenario(&conn, &saved.scenario.id).unwrap();
    }

    // Inventory & decks untouched
    let inv_qty: i64 = conn
        .query_row("SELECT SUM(quantity) FROM inventory_items", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(inv_qty, 2);
    let deck_cnt: i64 = conn
        .query_row("SELECT COUNT(*) FROM decks", [], |r| r.get(0))
        .unwrap();
    assert_eq!(deck_cnt, 1);
}

#[test]
fn test_m4_02_multiple_copies_distinct_instance_ids_and_oracle_collision_rejection() {
    let mut s = base_scenario(2);
    let shared_oracle = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    let mut c1 = make_card_obj(
        "inst-copy-1",
        "Relentless Rats",
        Some(shared_oracle),
        "p1",
        "p1",
        ScenarioZone::Battlefield,
    );
    let mut c2 = make_card_obj(
        "inst-copy-2",
        "Relentless Rats",
        Some(shared_oracle),
        "p1",
        "p1",
        ScenarioZone::Battlefield,
    );
    c1.tapped = true;
    c2.counters.push(CounterEntry {
        kind: "+1/+1".to_string(),
        amount: 2,
    });
    s.objects.push(c1);
    s.objects.push(c2);

    let rep = validate_scenario(&s);
    assert!(rep.is_structurally_valid);

    // Collision between instance_id and oracle_id must be flagged as structural error
    let c_bad = make_card_obj(
        shared_oracle,
        "Relentless Rats",
        Some(shared_oracle),
        "p1",
        "p1",
        ScenarioZone::Battlefield,
    );
    s.objects.push(c_bad);
    let rep_bad = validate_scenario(&s);
    assert!(!rep_bad.is_structurally_valid);
    assert!(rep_bad
        .structural_errors
        .iter()
        .any(|e| e.code == "OBJECT_ID_COLLIDES_ORACLE_OR_SCRYFALL"));
}

#[test]
fn test_m4_03_tokens_dfc_tapped_counters_attachments_and_structural_errors() {
    let mut s = base_scenario(2);
    let mut bear = make_card_obj(
        "inst-bear",
        "Grizzly Bears",
        None,
        "p1",
        "p1",
        ScenarioZone::Battlefield,
    );
    bear.counters.push(CounterEntry {
        kind: "+1/+1".to_string(),
        amount: 2,
    });
    bear.counters.push(CounterEntry {
        kind: "-1/-1".to_string(),
        amount: 1,
    });
    bear.tapped = true;
    bear.marked_damage = 1;

    // Aura attached to bear
    let mut aura = make_card_obj(
        "inst-aura",
        "Rancor",
        None,
        "p2",
        "p2",
        ScenarioZone::Battlefield,
    );
    if let Some(ref mut cr) = aura.card_ref {
        cr.type_line = "Enchantment — Aura".to_string();
    }
    aura.attached_to_instance_id = Some("inst-bear".to_string());

    // Token on battlefield
    let token = ScenarioObject {
        instance_id: "inst-token".to_string(),
        card_ref: None,
        display_name: "Goblin Token".to_string(),
        is_token: true,
        token_characteristics: Some(TokenCharacteristics {
            types: "Creature".to_string(),
            subtypes: "Goblin".to_string(),
            colors: vec!["R".to_string()],
            power: Some("1".to_string()),
            toughness: Some("1".to_string()),
            keywords_and_text: "Haste".to_string(),
        }),
        is_copy: false,
        copy_of_instance_id: None,
        is_face_down: false,
        face_down_label: None,
        active_face_index: 0,
        owner_id: "p1".to_string(),
        controller_id: "p1".to_string(),
        zone: ScenarioZone::Battlefield,
        zone_order: 1,
        tapped: false,
        counters: Vec::new(),
        marked_damage: 0,
        power_annotation: None,
        toughness_annotation: None,
        loyalty_annotation: None,
        attached_to_instance_id: None,
        summoning_sick: false,
        notes: String::new(),
    };

    // Double-faced card flipped to back face
    let mut dfc = make_card_obj(
        "inst-dfc",
        "Delver of Secrets // Insectile Aberration",
        None,
        "p2",
        "p2",
        ScenarioZone::Battlefield,
    );
    if let Some(ref mut cr) = dfc.card_ref {
        cr.faces = vec![
            ScenarioCardFace {
                name: "Delver of Secrets".to_string(),
                printed_name: None,
                mana_cost: Some("{U}".to_string()),
                type_line: Some("Creature — Human Wizard".to_string()),
                oracle_text: Some("At the beginning of your upkeep...".to_string()),
                colors: vec!["U".to_string()],
                image_small: None,
                image_normal: None,
                power: Some("1".to_string()),
                toughness: Some("1".to_string()),
                loyalty: None,
            },
            ScenarioCardFace {
                name: "Insectile Aberration".to_string(),
                printed_name: None,
                mana_cost: None,
                type_line: Some("Creature — Human Insect".to_string()),
                oracle_text: Some("Flying".to_string()),
                colors: vec!["U".to_string()],
                image_small: None,
                image_normal: None,
                power: Some("3".to_string()),
                toughness: Some("2".to_string()),
                loyalty: None,
            },
        ];
    }
    dfc.active_face_index = 1;

    s.objects.extend([bear, aura, token, dfc]);
    let rep = validate_scenario(&s);
    assert!(rep.is_structurally_valid);
    assert!(rep
        .regulatory_warnings
        .iter()
        .any(|w| w.code == "SBA_PLUS_MINUS_COUNTERS"));

    // Break attachment target -> structural error must trigger
    s.objects[1].attached_to_instance_id = Some("nonexistent-id".to_string());
    let rep_broken = validate_scenario(&s);
    assert!(!rep_broken.is_structurally_valid);
    assert!(rep_broken
        .structural_errors
        .iter()
        .any(|e| e.code == "ATTACHMENT_TARGET_MISSING"));
}

#[test]
fn test_m4_04_commander_damage_per_source_stack_and_free_configuration_save() {
    let (_tmp, conn) = setup_isolated_db();
    let mut s = base_scenario(3);
    s.is_free_configuration = true;
    s.step = TurnStep::Untap;
    s.players[0]
        .commander_damage_received
        .push(CommanderDamageEntry {
            source_player_id: "p2".to_string(),
            source_object_id: None,
            commander_name: "Atraxa".to_string(),
            damage: 21,
        });
    s.players[0]
        .commander_damage_received
        .push(CommanderDamageEntry {
            source_player_id: "p3".to_string(),
            source_object_id: None,
            commander_name: "Krenko".to_string(),
            damage: 14,
        });

    let spell = make_card_obj(
        "inst-bolt",
        "Lightning Bolt",
        None,
        "p2",
        "p2",
        ScenarioZone::Stack,
    );
    s.objects.push(spell);
    s.stack.push(ScenarioStackItem {
        stack_item_id: "stk-1".to_string(),
        object_instance_id: Some("inst-bolt".to_string()),
        kind: StackItemKind::Spell,
        source_name: "Lightning Bolt".to_string(),
        controller_id: "p2".to_string(),
        text: "Lightning Bolt deals 3 damage to any target.".to_string(),
        targets: vec![StackTargetRef {
            target_kind: "player".to_string(),
            target_id: Some("p1".to_string()),
            label: "Player 1".to_string(),
        }],
        notes: String::new(),
    });

    let rep = validate_scenario(&s);
    assert!(rep.is_structurally_valid);
    assert!(rep
        .regulatory_warnings
        .iter()
        .any(|w| w.code == "SBA_COMMANDER_DAMAGE_21"));
    assert!(rep
        .regulatory_warnings
        .iter()
        .any(|w| w.code == "STACK_IN_NO_PRIORITY_STEP"));
    assert!(!rep.free_configuration_notes.is_empty());

    // Must still save cleanly under Configurazione Libera!
    let saved = save_scenario(&conn, &s).expect("free configuration saves without blocking");
    assert_eq!(saved.scenario.stack.len(), 1);
}

#[test]
fn test_m4_05_json_import_export_validation_and_malformed_rejection() {
    let presets = builtin_scenario_presets();
    assert_eq!(presets.len(), 10, "All 10 didactic presets must exist");
    for p in &presets {
        let rep = validate_scenario(p);
        assert!(
            rep.is_structurally_valid,
            "Preset {} failed structural validation: {:?}",
            p.name, rep.structural_errors
        );
        assert!(p.description.contains("NON SIMULATO"));
    }

    let exported = export_scenario_json(&presets[0]).expect("export json");
    let (imported, rep) = import_scenario_json(&exported).expect("import valid json");
    assert!(rep.is_structurally_valid);
    assert_eq!(imported.name, presets[0].name);

    // Malformed JSON
    assert!(import_scenario_json("{broken").is_err());
    // Unsupported schema version
    let bad_ver = exported.replacen("\"schema_version\": 1", "\"schema_version\": 99", 1);
    assert!(import_scenario_json(&bad_ver).is_err());
    // Unsafe script marker rejection
    let unsafe_json = exported.replace("Hardened Scales", "<script>alert(1)</script>");
    assert!(import_scenario_json(&unsafe_json).is_err());
}

#[test]
fn test_m4_06_offline_printings_interaction_analysis_scale_and_m5_readiness() {
    let (_tmp, conn) = setup_isolated_db();
    let (oid, _) = seed_sample_catalog_and_inventory(&conn);

    // Offline printings lookup
    let printings = CardCatalogRepository::list_printings_offline(
        &conn,
        None,
        Some(&oid),
        "Hardened Scales",
        10,
    )
    .expect("list printings");
    assert_eq!(
        printings.len(),
        2,
        "Must find both inventory + cached printings"
    );

    // 450-object stress scenario offline analysis + M5 readiness check
    let mut large = base_scenario(4);
    large.objects.push(make_card_obj(
        "obj-scales",
        "Hardened Scales",
        Some(&oid),
        "p1",
        "p1",
        ScenarioZone::Battlefield,
    ));
    for i in 0..449 {
        let pid = format!("p{}", (i % 4) + 1);
        large.objects.push(make_card_obj(
            &format!("obj-bulk-{i}"),
            &format!("Bulk Card {i}"),
            None,
            &pid,
            &pid,
            ScenarioZone::Library,
        ));
    }

    let started = Instant::now();
    let val = validate_scenario(&large);
    assert!(val.is_structurally_valid);

    let report = analyze_scenario_interactions(
        &conn,
        None,
        &SpellbookClient::default(),
        &ScenarioAnalysisRequest {
            scenario: large.clone(),
            selected_instance_ids: vec!["obj-scales".to_string()],
            offline_only: true,
        },
    )
    .expect("analyze interactions offline");

    let elapsed_ms = started.elapsed().as_millis();
    assert!(
        elapsed_ms < 2000,
        "450-object validation+analysis took {elapsed_ms}ms"
    );
    assert_eq!(report.simulation_disclaimer, NON_SIMULATED_DISCLAIMER);
    assert_eq!(report.selected_cards.len(), 1);
    assert!(!report.selected_cards[0].replacement_clauses.is_empty());
    assert!(!report.hypotheses_to_verify.is_empty());
    assert!(!report.unsupported_limitations.is_empty());

    let m5 = inspect_m5_readiness(&large);
    assert_eq!(m5.engine_status, "not_implemented_m4_only");
    assert!(m5.ready_for_future_handoff);
    assert!(m5.disclaimer.contains("NON SIMULATO"));
}
