use std::collections::HashMap;

use mtg_collection_manager_lib::db::migrations::ALL_MIGRATIONS;
use mtg_collection_manager_lib::db::schema::CREATE_MIGRATIONS_TABLE;
use mtg_collection_manager_lib::labs::catalog::{CatalogCard, CatalogFace};
use mtg_collection_manager_lib::labs::legality::{
    can_pair_commanders, has_generic_partner, is_card_eligible_as_commander,
    is_officially_banned_in_commander, list_forge_profiles, DeckCheckInputCard,
    DeckValidationService,
};
use rusqlite::{params, Connection};
use uuid::Uuid;

fn setup_in_memory_db() -> Connection {
    let mut conn = Connection::open_in_memory().expect("in-memory sqlite");
    conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
    conn.execute_batch(CREATE_MIGRATIONS_TABLE).unwrap();
    for migration in ALL_MIGRATIONS {
        let tx = conn.transaction().unwrap();
        tx.execute_batch(migration.sql).unwrap();
        tx.execute(
            "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?1, ?2, datetime('now'))",
            params![migration.version, migration.name],
        )
        .unwrap();
        tx.commit().unwrap();
    }
    conn
}

// Test-only SQLite fixture seeder; positional fields keep test cases concise.
#[allow(clippy::too_many_arguments)]
fn insert_local_card(
    conn: &Connection,
    name: &str,
    type_line: &str,
    mana_cost: &str,
    oracle_text: &str,
    color_identity: &[&str],
    rarity: &str,
    cmc: f64,
) -> String {
    let card_id = Uuid::new_v4().to_string();
    let printing_id = Uuid::new_v4().to_string();
    let oracle_id = Uuid::new_v4().to_string();
    let ci_json = serde_json::to_string(color_identity).unwrap();
    let collector_num = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO cards (id, oracle_id, name, created_at, updated_at) VALUES (?1, ?2, ?3, datetime('now'), datetime('now'))",
        params![card_id, oracle_id, name],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO printings (id, card_id, set_code, collector_number, set_name, rarity, type_line, mana_cost, oracle_text, colors, color_identity, cmc, created_at, updated_at)
         VALUES (?1, ?2, 'tst', ?3, 'Test Set', ?4, ?5, ?6, ?7, ?8, ?8, ?9, datetime('now'), datetime('now'))",
        params![printing_id, card_id, collector_num, rarity, type_line, mana_cost, oracle_text, ci_json, cmc],
    )
    .unwrap();
    oracle_id
}

fn make_catalog_card(name: &str, type_line: &str, oracle_text: &str) -> CatalogCard {
    CatalogCard {
        canonical_key: format!("name:{}", name.to_lowercase()),
        oracle_id: None,
        scryfall_id: None,
        name: name.to_string(),
        printed_name: None,
        mana_cost: None,
        cmc: Some(3.0),
        type_line: type_line.to_string(),
        oracle_text: oracle_text.to_string(),
        colors: Vec::new(),
        color_identity: Vec::new(),
        rarity: Some("rare".to_string()),
        set_code: None,
        collector_number: None,
        legalities: HashMap::new(),
        image_small: None,
        image_normal: None,
        edhrec_rank: None,
        price_eur_cents: None,
        price_updated_at: None,
        power: None,
        toughness: None,
        loyalty: None,
        faces: Vec::new(),
        source: "test".to_string(),
    }
}

#[test]
fn legendary_vehicle_and_spacecraft_with_pt_are_eligible_commanders() {
    let mut vehicle = make_catalog_card("The Regalia", "Legendary Artifact — Vehicle", "Crew 2");
    assert!(!is_card_eligible_as_commander(&vehicle));
    vehicle.power = Some("4".to_string());
    vehicle.toughness = Some("4".to_string());
    assert!(is_card_eligible_as_commander(&vehicle));

    let mut spacecraft = make_catalog_card(
        "Hearthhull, the Worldseed",
        "Legendary Artifact — Spacecraft",
        "Station",
    );
    spacecraft.faces = vec![CatalogFace {
        name: "Hearthhull, the Worldseed".to_string(),
        printed_name: None,
        mana_cost: Some("{1}{B}{R}{G}".to_string()),
        type_line: Some("Legendary Artifact — Spacecraft".to_string()),
        oracle_text: Some("Station".to_string()),
        colors: vec!["B".into(), "R".into(), "G".into()],
        image_small: None,
        image_normal: None,
        power: Some("6".to_string()),
        toughness: Some("7".to_string()),
        loyalty: None,
    }];
    assert!(is_card_eligible_as_commander(&spacecraft));
}

#[test]
fn doctors_companion_requires_time_lord_doctor_without_other_partner() {
    let companion = make_catalog_card(
        "Clara Oswald",
        "Legendary Creature — Human",
        "Doctor's companion (You can have two commanders if the other is the Doctor.)",
    );
    let valid_doctor = make_catalog_card(
        "The Tenth Doctor",
        "Legendary Creature — Time Lord Doctor",
        "Timey-Wimey",
    );
    let doctor_with_partner = make_catalog_card(
        "Custom Doctor",
        "Legendary Creature — Time Lord Doctor",
        "Partner\nTimey-Wimey",
    );

    assert!(can_pair_commanders(&companion, &valid_doctor));
    assert!(!can_pair_commanders(&companion, &doctor_with_partner));
    assert!(has_generic_partner(&doctor_with_partner));
    assert!(!has_generic_partner(&valid_doctor));
    assert!(!has_generic_partner(&companion));
}

#[test]
fn offline_banlist_excludes_scheme_plane_phenomenon_vanguard_but_not_planeswalker() {
    let planeswalker = make_catalog_card(
        "Jace, the Mind Sculptor",
        "Legendary Planeswalker — Jace",
        "+2: Look at the top card of target player's library.",
    );
    assert!(is_officially_banned_in_commander(&planeswalker, false).is_none());

    for (name, type_line) in [
        ("Ignite the Cloneforge!", "Scheme"),
        ("Academy at Tolaria West", "Plane — Dominaria"),
        ("Chaotic Aether", "Phenomenon"),
        ("Urza", "Vanguard"),
    ] {
        let card = make_catalog_card(name, type_line, "");
        assert!(
            is_officially_banned_in_commander(&card, false).is_some(),
            "Expected {type_line} to be banned offline in Commander"
        );
    }
}

#[test]
fn partial_partner_resolution_does_not_emit_false_color_identity_error() {
    let conn = setup_in_memory_db();
    let tymna_oid = insert_local_card(
        &conn,
        "Tymna the Weaver",
        "Legendary Creature — Human Cleric",
        "{1}{W}{B}",
        "Lifelink\nPartner",
        &["W", "B"],
        "mythic",
        3.0,
    );
    let blue_card_oid = insert_local_card(
        &conn,
        "Counterspell",
        "Instant",
        "{U}{U}",
        "Counter target spell.",
        &["U"],
        "common",
        2.0,
    );

    let mut entries = vec![
        DeckCheckInputCard {
            name: "Tymna the Weaver".to_string(),
            oracle_id: Some(tymna_oid),
            quantity: 1,
            commander: true,
            companion: false,
            sideboard: false,
        },
        DeckCheckInputCard {
            name: "Unresolved Partner Commander".to_string(),
            oracle_id: None,
            quantity: 1,
            commander: true,
            companion: false,
            sideboard: false,
        },
        DeckCheckInputCard {
            name: "Counterspell".to_string(),
            oracle_id: Some(blue_card_oid),
            quantity: 1,
            commander: false,
            companion: false,
            sideboard: false,
        },
        DeckCheckInputCard {
            name: "Island".to_string(),
            oracle_id: None,
            quantity: 97,
            commander: false,
            companion: false,
            sideboard: false,
        },
    ];

    let report =
        DeckValidationService::validate_commander_deck(&conn, None, &entries, None).unwrap();
    assert!(
        !report.unverified.is_empty(),
        "Unresolved second commander should be reported in unverified"
    );
    assert!(
        !report
            .official_errors
            .iter()
            .any(|e| e.contains("identità di colore")),
        "Should not emit false-positive color identity error when 2nd commander is unresolved: {:?}",
        report.official_errors
    );

    // Sanity check: Yorion as companion is rejected per CR 903.5a
    let yorion_oid = insert_local_card(
        &conn,
        "Yorion, Sky Nomad",
        "Legendary Creature — Bird Serpent",
        "{3}{W/U}{W/U}",
        "Companion — Your starting deck contains at least twenty cards more than the minimum deck size.\nFlying",
        &["W", "U"],
        "rare",
        5.0,
    );
    entries.push(DeckCheckInputCard {
        name: "Yorion, Sky Nomad".to_string(),
        oracle_id: Some(yorion_oid),
        quantity: 1,
        commander: false,
        companion: true,
        sideboard: false,
    });
    let report_yorion =
        DeckValidationService::validate_commander_deck(&conn, None, &entries, None).unwrap();
    assert!(
        report_yorion
            .official_errors
            .iter()
            .any(|e| e.contains("Yorion, Sky Nomad") && e.contains("CR 903.5a")),
        "Yorion should be rejected as Companion in Commander: {:?}",
        report_yorion.official_errors
    );
}

#[test]
fn estimated_bracket_accounts_for_mld_and_extra_turns_and_preserves_house_profiles() {
    let conn = setup_in_memory_db();
    let profiles = list_forge_profiles(&conn).unwrap();
    assert!(profiles
        .iter()
        .any(|p| p.id == "house-group-b2-cu" && p.is_house_rule));
    assert!(profiles
        .iter()
        .any(|p| p.id == "house-group-b3" && p.is_house_rule));

    let cmd_oid = insert_local_card(
        &conn,
        "Isamaru, Hound of Konda",
        "Legendary Creature — Hound",
        "{W}",
        "",
        &["W"],
        "rare",
        1.0,
    );
    let mld_oid = insert_local_card(
        &conn,
        "Armageddon",
        "Sorcery",
        "{3}{W}",
        "Destroy all lands.",
        &["W"],
        "rare",
        4.0,
    );

    let entries = vec![
        DeckCheckInputCard {
            name: "Isamaru, Hound of Konda".to_string(),
            oracle_id: Some(cmd_oid),
            quantity: 1,
            commander: true,
            companion: false,
            sideboard: false,
        },
        DeckCheckInputCard {
            name: "Armageddon".to_string(),
            oracle_id: Some(mld_oid),
            quantity: 1,
            commander: false,
            companion: false,
            sideboard: false,
        },
        DeckCheckInputCard {
            name: "Plains".to_string(),
            oracle_id: None,
            quantity: 98,
            commander: false,
            companion: false,
            sideboard: false,
        },
    ];

    let report =
        DeckValidationService::validate_commander_deck(&conn, None, &entries, None).unwrap();
    assert_eq!(report.game_changers_count, 0);
    assert_eq!(report.estimated_bracket, "4–5");
}
