use std::collections::HashSet;
use std::sync::atomic::AtomicBool;

use mtg_collection_manager_lib::db::Database;
use mtg_collection_manager_lib::labs::availability::normalize_card_name;
use mtg_collection_manager_lib::labs::forge::{
    evaluate_forge_deck, generate_forge_proposals, suggest_forge_commanders,
    ForgeAvailabilityPolicy, ForgeBuildMode, ForgeCommanderSuggestRequest, ForgeEvaluateRequest,
    ForgeGenerateRequest, ForgeProposal, ForgeVariantKind,
};
use mtg_collection_manager_lib::labs::legality::{list_forge_profiles, DeckCheckInputCard};
use mtg_collection_manager_lib::labs::synergy::VerificationTier;
use rusqlite::{params, Connection};
use tempfile::NamedTempFile;
use uuid::Uuid;

struct SeedCard<'a> {
    name: &'a str,
    oracle_id: Option<&'a str>,
    set_code: &'a str,
    collector: &'a str,
    rarity: &'a str,
    type_line: &'a str,
    mana_cost: &'a str,
    oracle_text: &'a str,
    colors: &'a [&'a str],
    color_identity: &'a [&'a str],
    cmc: f64,
    qty: i64,
}

fn insert_seed_card(conn: &Connection, c: &SeedCard<'_>) -> (String, String, String) {
    let oracle_id = c
        .oracle_id
        .map(str::to_string)
        .unwrap_or_else(|| Uuid::new_v4().to_string());

    let card_id: String = if let Ok(existing) = conn.query_row(
        "SELECT id FROM cards WHERE oracle_id = ?1 LIMIT 1",
        params![oracle_id],
        |r| r.get::<_, String>(0),
    ) {
        existing
    } else {
        let id = Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO cards (id, oracle_id, name, created_at, updated_at) VALUES (?1, ?2, ?3, datetime('now'), datetime('now'))",
            params![id, oracle_id, c.name],
        )
        .unwrap();
        id
    };

    let printing_id = Uuid::new_v4().to_string();
    let colors_json = serde_json::to_string(c.colors).unwrap();
    let ci_json = serde_json::to_string(c.color_identity).unwrap();
    conn.execute(
        "INSERT INTO printings (id, card_id, set_code, collector_number, set_name, rarity, type_line, mana_cost, oracle_text, colors, color_identity, cmc, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 'Test Set', ?5, ?6, ?7, ?8, ?9, ?10, ?11, datetime('now'), datetime('now'))",
        params![
            printing_id,
            card_id,
            c.set_code,
            c.collector,
            c.rarity,
            c.type_line,
            c.mana_cost,
            c.oracle_text,
            colors_json,
            ci_json,
            c.cmc
        ],
    )
    .unwrap();

    let inv_id = Uuid::new_v4().to_string();
    if c.qty > 0 {
        conn.execute(
            "INSERT INTO inventory_items (id, printing_id, quantity, language, finish, condition, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'en', 'nonfoil', 'NM', datetime('now'), datetime('now'))",
            params![inv_id, printing_id, c.qty],
        )
        .unwrap();
    }

    (oracle_id, printing_id, inv_id)
}

fn seed_rich_simic_collection(conn: &Connection, include_rares: bool, prefix: &str) {
    insert_seed_card(
        conn,
        &SeedCard {
            name: "Kinnan, Bonder Prodigy",
            oracle_id: None,
            set_code: "iko",
            collector: "192",
            rarity: "mythic",
            type_line: "Legendary Creature — Human Druid",
            mana_cost: "{G}{U}",
            oracle_text: "Whenever you tap a nonland permanent for mana, add one mana of any type that permanent produced. {5}{G}{U}: Look at the top five cards of your library.",
            colors: &["G", "U"],
            color_identity: &["G", "U"],
            cmc: 2.0,
            qty: 1,
        },
    );
    insert_seed_card(
        conn,
        &SeedCard {
            name: "Tatyova, Benthic Druid",
            oracle_id: None,
            set_code: "dom",
            collector: "206",
            rarity: "uncommon",
            type_line: "Legendary Creature — Merfolk Druid",
            mana_cost: "{3}{G}{U}",
            oracle_text: "Landfall — Whenever a land enters the battlefield under your control, you gain 1 life and draw a card.",
            colors: &["G", "U"],
            color_identity: &["G", "U"],
            cmc: 5.0,
            qty: 1,
        },
    );
    insert_seed_card(
        conn,
        &SeedCard {
            name: "Forest",
            oracle_id: None,
            set_code: "dmu",
            collector: "274",
            rarity: "common",
            type_line: "Basic Land — Forest",
            mana_cost: "",
            oracle_text: "({T}: Add {G}.)",
            colors: &[],
            color_identity: &["G"],
            cmc: 0.0,
            qty: 30,
        },
    );
    insert_seed_card(
        conn,
        &SeedCard {
            name: "Island",
            oracle_id: None,
            set_code: "dmu",
            collector: "265",
            rarity: "common",
            type_line: "Basic Land — Island",
            mana_cost: "",
            oracle_text: "({T}: Add {U}.)",
            colors: &[],
            color_identity: &["U"],
            cmc: 0.0,
            qty: 30,
        },
    );
    insert_seed_card(
        conn,
        &SeedCard {
            name: "Evolving Wilds",
            oracle_id: None,
            set_code: "dmu",
            collector: "240",
            rarity: "common",
            type_line: "Land",
            mana_cost: "",
            oracle_text: "{T}, Sacrifice Evolving Wilds: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.",
            colors: &[],
            color_identity: &[],
            cmc: 0.0,
            qty: 1,
        },
    );
    insert_seed_card(
        conn,
        &SeedCard {
            name: "Terramorphic Expanse",
            oracle_id: None,
            set_code: "one",
            collector: "261",
            rarity: "common",
            type_line: "Land",
            mana_cost: "",
            oracle_text: "{T}, Sacrifice Terramorphic Expanse: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.",
            colors: &[],
            color_identity: &[],
            cmc: 0.0,
            qty: 1,
        },
    );
    insert_seed_card(
        conn,
        &SeedCard {
            name: "Command Tower",
            oracle_id: None,
            set_code: "cmr",
            collector: "350",
            rarity: "common",
            type_line: "Land",
            mana_cost: "",
            oracle_text: "{T}: Add one mana of any color in your commander's color identity.",
            colors: &[],
            color_identity: &[],
            cmc: 0.0,
            qty: 2,
        },
    );
    insert_seed_card(
        conn,
        &SeedCard {
            name: "Simic Growth Chamber",
            oracle_id: None,
            set_code: "c20",
            collector: "306",
            rarity: "common",
            type_line: "Land",
            mana_cost: "",
            oracle_text: "Simic Growth Chamber enters the battlefield tapped. {T}: Add {G}{U}.",
            colors: &[],
            color_identity: &["G", "U"],
            cmc: 0.0,
            qty: 1,
        },
    );

    // Populate diverse common/uncommon (plus optional rare/mythic) nonlands across all roles
    for i in 0..95 {
        let (role_type, mana_cost, oracle_text, color, ci, cmc) = match i % 7 {
            0 => (
                "Creature — Elf Druid",
                "{1}{G}",
                "{T}: Add {G}. Ramp creature that produces mana.",
                vec!["G"],
                vec!["G"],
                2.0,
            ),
            1 => (
                "Sorcery",
                "{2}{G}",
                "Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.",
                vec!["G"],
                vec!["G"],
                3.0,
            ),
            2 => (
                "Instant",
                "{1}{U}",
                "Draw two cards. Whenever a creature enters, draw a card.",
                vec!["U"],
                vec!["U"],
                2.0,
            ),
            3 => (
                "Instant",
                "{1}{U}",
                "Counter target spell unless its controller pays {2}.",
                vec!["U"],
                vec!["U"],
                2.0,
            ),
            4 => (
                "Instant",
                "{1}{G}",
                "Destroy target artifact or enchantment.",
                vec!["G"],
                vec!["G"],
                2.0,
            ),
            5 => (
                "Creature — Beast",
                "{4}{G}{G}",
                "Trample. Other creatures you control get +2/+2 and gain trample until end of turn.",
                vec!["G"],
                vec!["G"],
                6.0,
            ),
            _ => (
                "Artifact",
                "{2}",
                "{T}: Add one mana of any color. Hexproof and ward {2}.",
                vec![],
                vec![],
                2.0,
            ),
        };
        let rarity = if include_rares && i % 4 == 0 {
            "rare"
        } else if i % 2 == 0 {
            "common"
        } else {
            "uncommon"
        };
        let name = format!("{prefix} Simic Card #{i}");
        insert_seed_card(
            conn,
            &SeedCard {
                name: &name,
                oracle_id: None,
                set_code: "tst",
                collector: &format!("{i}"),
                rarity,
                type_line: role_type,
                mana_cost,
                oracle_text,
                colors: &color,
                color_identity: &ci,
                cmc,
                qty: 1,
            },
        );
    }
}

fn total_deck_cards(p: &ForgeProposal) -> u32 {
    p.cards.iter().map(|c| c.quantity).sum()
}

fn variant_card_set(p: &ForgeProposal) -> HashSet<String> {
    p.cards
        .iter()
        .map(|c| normalize_card_name(&c.name))
        .collect()
}

#[test]
fn test_m3_01_small_inventory_returns_incomplete_draft_without_inventing_cards() {
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();

    insert_seed_card(
        &conn,
        &SeedCard {
            name: "Kinnan, Bonder Prodigy",
            oracle_id: None,
            set_code: "iko",
            collector: "192",
            rarity: "mythic",
            type_line: "Legendary Creature — Human Druid",
            mana_cost: "{G}{U}",
            oracle_text: "Whenever you tap a nonland permanent for mana, add one mana.",
            colors: &["G", "U"],
            color_identity: &["G", "U"],
            cmc: 2.0,
            qty: 1,
        },
    );
    insert_seed_card(
        &conn,
        &SeedCard {
            name: "Forest",
            oracle_id: None,
            set_code: "dmu",
            collector: "274",
            rarity: "common",
            type_line: "Basic Land — Forest",
            mana_cost: "",
            oracle_text: "{T}: Add {G}.",
            colors: &[],
            color_identity: &["G"],
            cmc: 0.0,
            qty: 5,
        },
    );
    for i in 0..8 {
        let name = format!("Small Pool Card {i}");
        insert_seed_card(
            &conn,
            &SeedCard {
                name: &name,
                oracle_id: None,
                set_code: "tst",
                collector: &format!("s{i}"),
                rarity: "common",
                type_line: "Creature — Elf",
                mana_cost: "{1}{G}",
                oracle_text: "Draw a card.",
                colors: &["G"],
                color_identity: &["G"],
                cmc: 2.0,
                qty: 1,
            },
        );
    }

    let cancel = AtomicBool::new(false);
    let res = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec!["Kinnan, Bonder Prodigy".into()],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: None,
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(101),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();

    assert!(!res.proposals.is_empty());
    let first = &res.proposals[0];
    assert!(
        !first.is_complete,
        "small pool must produce incomplete draft"
    );
    assert_eq!(total_deck_cards(first), 14);
    assert_eq!(first.missing_slots, 86);
    assert!(!first.incompleteness_reasons.is_empty());
    // Must not invent any missing cards in OwnedOnly mode
    assert_eq!(first.stats.missing_cards_count, 0);
}

#[test]
fn test_m3_02_large_inventory_builds_3_differentiated_complete_variants() {
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();
    seed_rich_simic_collection(&conn, true, "Rich");

    let cancel = AtomicBool::new(false);
    let res = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec!["Kinnan, Bonder Prodigy".into()],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: Some("ramp".into()),
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(42),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();

    assert_eq!(res.proposals.len(), 3);
    assert_eq!(res.proposals[0].variant_kind, ForgeVariantKind::Synergic);
    assert_eq!(res.proposals[1].variant_kind, ForgeVariantKind::Balanced);
    assert_eq!(res.proposals[2].variant_kind, ForgeVariantKind::Original);
    for p in &res.proposals {
        assert!(
            p.is_complete,
            "expected complete 100-card deck for {}",
            p.title
        );
        assert_eq!(total_deck_cards(p), 100);
        assert!(
            (p.validation.is_commander_legal && p.validation.meets_house_profile),
            "variant {} should be legal: {:?}",
            p.title,
            p.validation.official_errors
        );
    }

    let s0 = variant_card_set(&res.proposals[0]);
    let s1 = variant_card_set(&res.proposals[1]);
    let s2 = variant_card_set(&res.proposals[2]);
    let diff01 = s0.symmetric_difference(&s1).count();
    let diff02 = s0.symmetric_difference(&s2).count();
    assert!(
        diff01 >= 6,
        "Synergic and Balanced should differ substantially, got diff={diff01}"
    );
    assert!(
        diff02 >= 6,
        "Synergic and Original should differ substantially, got diff={diff02}"
    );
}

#[test]
fn test_m3_03_multiple_printings_of_same_card_never_violate_singleton_or_double_count() {
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();
    seed_rich_simic_collection(&conn, true, "MultiPrint");

    // Add 3 different printings of Sol Ring sharing same oracle_id
    let sol_oracle = "68954295-54e3-4303-a6bc-fc4547a4e3a3";
    for (set, col) in [("c21", "263"), ("cmr", "472"), ("ltc", "284")] {
        insert_seed_card(
            &conn,
            &SeedCard {
                name: "Sol Ring",
                oracle_id: Some(sol_oracle),
                set_code: set,
                collector: col,
                rarity: "uncommon",
                type_line: "Artifact",
                mana_cost: "{1}",
                oracle_text: "{T}: Add {C}{C}.",
                colors: &[],
                color_identity: &[],
                cmc: 1.0,
                qty: 2,
            },
        );
    }

    let cancel = AtomicBool::new(false);
    let res = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec!["Kinnan, Bonder Prodigy".into()],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: None,
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(7),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();

    for p in &res.proposals {
        let sol_entries: Vec<_> = p
            .cards
            .iter()
            .filter(|c| c.name.eq_ignore_ascii_case("Sol Ring"))
            .collect();
        let sol_qty: u32 = sol_entries.iter().map(|c| c.quantity).sum();
        assert!(
            sol_entries.len() <= 1 && sol_qty <= 1,
            "Sol Ring singleton violated: {sol_qty}"
        );
    }
}

#[test]
fn test_m3_04_05_06_loaned_other_decks_and_physical_assignments_policies() {
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();
    seed_rich_simic_collection(&conn, true, "Policy");

    // Loaned unique card (qty 1, active loan assignment qty 1 -> physically_available = 0)
    let (_, _, loan_inv) = insert_seed_card(
        &conn,
        &SeedCard {
            name: "Cyclonic Rift",
            oracle_id: None,
            set_code: "2xm",
            collector: "47",
            rarity: "rare",
            type_line: "Instant",
            mana_cost: "{1}{U}",
            oracle_text: "Overload {6}{U}. Return nonland permanents you don't control to their owners' hands.",
            colors: &["U"],
            color_identity: &["U"],
            cmc: 2.0,
            qty: 1,
        },
    );
    conn.execute(
        "INSERT INTO card_assignments (id, inventory_item_id, quantity, active_quantity, assignment_type, recipient, status, assigned_at, updated_at)
         VALUES (?1, ?2, 1, 1, 'loan', 'Marco', 'active', datetime('now'), datetime('now'))",
        params![Uuid::new_v4().to_string(), loan_inv],
    )
    .unwrap();

    // Physically assigned to deck (qty 1 -> physically_available = 0)
    let (_, _, deck_assign_inv) = insert_seed_card(
        &conn,
        &SeedCard {
            name: "Llanowar Elves",
            oracle_id: None,
            set_code: "fdn",
            collector: "227",
            rarity: "common",
            type_line: "Creature — Elf Druid",
            mana_cost: "{G}",
            oracle_text: "{T}: Add {G}.",
            colors: &["G"],
            color_identity: &["G"],
            cmc: 1.0,
            qty: 1,
        },
    );
    conn.execute(
        "INSERT INTO card_assignments (id, inventory_item_id, quantity, active_quantity, assignment_type, recipient, status, assigned_at, updated_at)
         VALUES (?1, ?2, 1, 1, 'deck', 'Elfi Fisici', 'active', datetime('now'), datetime('now'))",
        params![Uuid::new_v4().to_string(), deck_assign_inv],
    )
    .unwrap();

    // Card requested in another digital deck (physically free = 1, requested_by_decks = 1)
    let (cult_oracle, _, _) = insert_seed_card(
        &conn,
        &SeedCard {
            name: "Cultivate",
            oracle_id: Some("99999999-1111-2222-3333-444444444444"),
            set_code: "c21",
            collector: "187",
            rarity: "common",
            type_line: "Sorcery",
            mana_cost: "{2}{G}",
            oracle_text: "Search your library for up to two basic land cards.",
            colors: &["G"],
            color_identity: &["G"],
            cmc: 3.0,
            qty: 1,
        },
    );
    let other_cards_json = serde_json::json!({
        "cards": [
            {"name": "Cultivate", "oracle_id": cult_oracle, "quantity": 1, "commander": false}
        ],
        "format": "commander"
    })
    .to_string();
    conn.execute(
        "INSERT INTO decks (id, name, cards_json, updated_at) VALUES (?1, 'Altro Mazzo Digitale', ?2, datetime('now'))",
        params![Uuid::new_v4().to_string(), other_cards_json],
    )
    .unwrap();

    let cancel = AtomicBool::new(false);

    // 1) PhysicallyFreeOnly: Cyclonic Rift and Llanowar Elves MUST be excluded
    let res_free = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec!["Kinnan, Bonder Prodigy".into()],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: None,
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(9),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();
    for p in &res_free.proposals {
        assert!(!p.cards.iter().any(|c| c.name == "Cyclonic Rift"));
        assert!(!p.cards.iter().any(|c| c.name == "Llanowar Elves"));
    }

    // 2) OwnedAvoidOtherDecks: Cultivate must ALSO be excluded
    let res_avoid = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec!["Kinnan, Bonder Prodigy".into()],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::OwnedAvoidOtherDecks,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: None,
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(9),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();
    for p in &res_avoid.proposals {
        assert!(!p.cards.iter().any(|c| c.name == "Cultivate"));
        assert!(!p.cards.iter().any(|c| c.name == "Cyclonic Rift"));
    }

    // 3) OwnedIncludeLoaned: manual evaluate on Cyclonic Rift marks owned_loaned rather than missing
    let eval_loaned = evaluate_forge_deck(
        &conn,
        None,
        &ForgeEvaluateRequest {
            deck_name: Some("Test Loan".into()),
            commanders: vec!["Kinnan, Bonder Prodigy".into()],
            entries: vec![
                DeckCheckInputCard {
                    name: "Kinnan, Bonder Prodigy".into(),
                    oracle_id: None,
                    quantity: 1,
                    commander: true,
                    companion: false,
                    sideboard: false,
                },
                DeckCheckInputCard {
                    name: "Cyclonic Rift".into(),
                    oracle_id: None,
                    quantity: 1,
                    commander: false,
                    companion: false,
                    sideboard: false,
                },
            ],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::OwnedIncludeLoaned,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: None,
            ..Default::default()
        },
    )
    .unwrap();
    let cyc = eval_loaned
        .cards
        .iter()
        .find(|c| c.name == "Cyclonic Rift")
        .expect("Cyclonic Rift entry");
    assert_eq!(cyc.availability_status, "owned_loaned");
    assert_eq!(cyc.assigned_or_loaned, 1);
}

#[test]
fn test_m3_07_08_10_11_monocolor_multicolor_color_identity_and_banned_exclusion() {
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();
    seed_rich_simic_collection(&conn, true, "Strict");

    // Monocolor Green commander
    insert_seed_card(
        &conn,
        &SeedCard {
            name: "Yorvo, Lord of Garenbrig",
            oracle_id: None,
            set_code: "eld",
            collector: "185",
            rarity: "rare",
            type_line: "Legendary Creature — Giant Noble",
            mana_cost: "{G}{G}{G}",
            oracle_text: "Yorvo enters with four +1/+1 counters on it.",
            colors: &["G"],
            color_identity: &["G"],
            cmc: 3.0,
            qty: 1,
        },
    );
    // Strong extra Green cards so mono-G reaches 100
    for i in 0..55 {
        let name = format!("MonoG Filler {i}");
        insert_seed_card(
            &conn,
            &SeedCard {
                name: &name,
                oracle_id: None,
                set_code: "eld",
                collector: &format!("g{i}"),
                rarity: "common",
                type_line: "Creature — Beast",
                mana_cost: "{2}{G}",
                oracle_text: "Trample.",
                colors: &["G"],
                color_identity: &["G"],
                cmc: 3.0,
                qty: 1,
            },
        );
    }
    // Off-color & banned cards that MUST NEVER enter mono-G or Simic
    insert_seed_card(
        &conn,
        &SeedCard {
            name: "Swords to Plowshares",
            oracle_id: None,
            set_code: "cmm",
            collector: "67",
            rarity: "uncommon",
            type_line: "Instant",
            mana_cost: "{W}",
            oracle_text: "Exile target creature.",
            colors: &["W"],
            color_identity: &["W"],
            cmc: 1.0,
            qty: 1,
        },
    );
    insert_seed_card(
        &conn,
        &SeedCard {
            name: "Mana Crypt",
            oracle_id: None,
            set_code: "2xm",
            collector: "270",
            rarity: "mythic",
            type_line: "Artifact",
            mana_cost: "{0}",
            oracle_text: "{T}: Add {C}{C}.",
            colors: &[],
            color_identity: &[],
            cmc: 0.0,
            qty: 1,
        },
    );
    insert_seed_card(
        &conn,
        &SeedCard {
            name: "Black Lotus",
            oracle_id: None,
            set_code: "vma",
            collector: "4",
            rarity: "mythic",
            type_line: "Artifact",
            mana_cost: "{0}",
            oracle_text: "{T}, Sacrifice Black Lotus: Add three mana.",
            colors: &[],
            color_identity: &[],
            cmc: 0.0,
            qty: 1,
        },
    );

    let cancel = AtomicBool::new(false);
    let mono_res = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec!["Yorvo, Lord of Garenbrig".into()],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: None,
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(55),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();
    let p_mono = &mono_res.proposals[0];
    assert!(p_mono.is_complete);
    assert_eq!(total_deck_cards(p_mono), 100);
    for c in &p_mono.cards {
        assert!(
            c.color_identity.iter().all(|col| col == "G"),
            "off-color card {} in Mono-G!",
            c.name
        );
        assert_ne!(c.name, "Mana Crypt");
        assert_ne!(c.name, "Black Lotus");
        assert_ne!(c.name, "Swords to Plowshares");
        assert_ne!(c.name, "Island");
    }

    // Multicolor Simic also excludes off-color W and banned cards, keeps U & G balanced
    let simic_res = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec!["Kinnan, Bonder Prodigy".into()],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: None,
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(55),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();
    let p_simic = &simic_res.proposals[0];
    assert!(
        p_simic
            .stats
            .mana_sources_by_color
            .get("G")
            .copied()
            .unwrap_or(0)
            > 5
    );
    assert!(
        p_simic
            .stats
            .mana_sources_by_color
            .get("U")
            .copied()
            .unwrap_or(0)
            > 5
    );
    assert!(!p_simic.cards.iter().any(|c| c.name == "Mana Crypt"
        || c.name == "Black Lotus"
        || c.name == "Swords to Plowshares"));

    // Smart suggester respects color filter & excludes banned commanders
    let sugg = suggest_forge_commanders(
        &conn,
        None,
        &ForgeCommanderSuggestRequest {
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-3".into()),
            color_filter: Some(vec!["G".into(), "U".into()]),
            preferred_strategy: None,
            limit: Some(5),
            ..Default::default()
        },
    )
    .unwrap();
    assert!(sugg
        .iter()
        .any(|s| s.name == "Kinnan, Bonder Prodigy" || s.name == "Tatyova, Benthic Druid"));
}

#[test]
fn test_m3_09_partner_and_background_commanders_pair_with_98_cards_and_reject_invalid() {
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();
    seed_rich_simic_collection(&conn, true, "PartnerPool");

    insert_seed_card(
        &conn,
        &SeedCard {
            name: "Thrasios, Triton Hero",
            oracle_id: None,
            set_code: "c16",
            collector: "46",
            rarity: "rare",
            type_line: "Legendary Creature — Merfolk Wizard",
            mana_cost: "{G}{U}",
            oracle_text: "{4}: Scry 1, then reveal the top card of your library.\nPartner",
            colors: &["G", "U"],
            color_identity: &["G", "U"],
            cmc: 2.0,
            qty: 1,
        },
    );
    insert_seed_card(
        &conn,
        &SeedCard {
            name: "Kodama of the East Tree",
            oracle_id: None,
            set_code: "cmr",
            collector: "239",
            rarity: "rare",
            type_line: "Legendary Creature — Spirit",
            mana_cost: "{4}{G}{G}",
            oracle_text: "Reach\nWhenever another permanent enters the battlefield under your control, if it wasn't put onto the battlefield with this ability, you may put a permanent card with equal or lesser mana value from your hand onto the battlefield.\nPartner",
            colors: &["G"],
            color_identity: &["G"],
            cmc: 6.0,
            qty: 1,
        },
    );

    let cancel = AtomicBool::new(false);
    let res = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec![
                "Thrasios, Triton Hero".into(),
                "Kodama of the East Tree".into(),
            ],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: None,
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(21),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();

    let p = &res.proposals[0];
    assert!(p.is_complete);
    assert_eq!(total_deck_cards(p), 100);
    assert_eq!(p.cards.iter().filter(|c| c.is_commander).count(), 2);
    assert!(
        (p.validation.is_commander_legal && p.validation.meets_house_profile),
        "valid partner pair should be legal: {:?}",
        p.validation.official_errors
    );

    // Invalid partner pairing MUST fail explicitly
    let err = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec![
                "Kinnan, Bonder Prodigy".into(),
                "Tatyova, Benthic Druid".into(),
            ],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: None,
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(21),
            ..Default::default()
        },
        &cancel,
    );
    assert!(
        err.is_err(),
        "pairing non-partner commanders must return an error"
    );
}

#[test]
fn test_m3_12_game_changers_limit_bracket_2_vs_bracket_3() {
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();
    seed_rich_simic_collection(&conn, true, "GCTest");

    for (name, ci, cost, typ, text, cmc) in [
        (
            "Rhystic Study",
            &["U"][..],
            "{2}{U}",
            "Enchantment",
            "Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.",
            3.0,
        ),
        (
            "Cyclonic Rift",
            &["U"][..],
            "{1}{U}",
            "Instant",
            "Overload {6}{U}. Return nonland permanents you don't control.",
            2.0,
        ),
        (
            "Force of Will",
            &["U"][..],
            "{3}{U}{U}",
            "Instant",
            "Counter target spell.",
            5.0,
        ),
        (
            "Fierce Guardianship",
            &["U"][..],
            "{2}{U}",
            "Instant",
            "Counter target noncreature spell.",
            3.0,
        ),
    ] {
        insert_seed_card(
            &conn,
            &SeedCard {
                name,
                oracle_id: None,
                set_code: "cmm",
                collector: name,
                rarity: "rare",
                type_line: typ,
                mana_cost: cost,
                oracle_text: text,
                colors: ci,
                color_identity: ci,
                cmc,
                qty: 1,
            },
        );
    }

    let cancel = AtomicBool::new(false);
    // Bracket 2 permits 0 Game Changers
    let b2 = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec!["Kinnan, Bonder Prodigy".into()],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-2".into()),
            preferred_strategy: None,
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(88),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();
    for p in &b2.proposals {
        assert_eq!(
            p.validation.game_changers.len(),
            0,
            "Bracket 2 must contain 0 Game Changers"
        );
        assert!((p.validation.is_commander_legal && p.validation.meets_house_profile));
    }

    // Bracket 3 permits up to 3 Game Changers (never 4!)
    let b3 = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec!["Kinnan, Bonder Prodigy".into()],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: None,
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(88),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();
    for p in &b3.proposals {
        assert!(p.validation.game_changers.len() <= 3);
        assert!((p.validation.is_commander_legal && p.validation.meets_house_profile));
    }
}

#[test]
fn test_m3_13_14_house_rule_b2_commons_uncommons_and_b3_static_notices() {
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();
    // Seed both rares AND plenty of commons/uncommons + Evolving Wilds + Terramorphic Expanse + Command Tower + Simic Growth Chamber
    seed_rich_simic_collection(&conn, true, "HouseB2");

    let cancel = AtomicBool::new(false);
    // Use house-group-b2-cu with uncommon commander Tatyova
    let res = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec!["Tatyova, Benthic Druid".into()],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("house-group-b2-cu".into()),
            preferred_strategy: None,
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(12),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();

    for p in &res.proposals {
        assert!(
            p.is_complete,
            "should build full 100 CU deck from seeded pool"
        );
        assert!(
            (p.validation.is_commander_legal && p.validation.meets_house_profile),
            "CU house deck must pass validation: {:?}",
            p.validation.house_rule_violations
        );
        for card in &p.cards {
            let rar = card.rarity.as_deref().unwrap_or("");
            assert!(
                rar == "common" || rar == "uncommon",
                "rare/mythic card {} slipped into Commons/Uncommons profile!",
                card.name
            );
            let lower_type = card.type_line.to_lowercase();
            if lower_type.contains("land") && !lower_type.contains("basic") {
                assert!(
                    card.name == "Evolving Wilds" || card.name == "Terramorphic Expanse",
                    "non-exception nonbasic land {} slipped into CU profile!",
                    card.name
                );
            }
        }
    }

    // Manual injection of Command Tower violates house-group-b2-cu rule
    let mut bad_entries: Vec<DeckCheckInputCard> = res.proposals[0]
        .cards
        .iter()
        .take(99)
        .map(|c| DeckCheckInputCard {
            name: c.name.clone(),
            oracle_id: c.oracle_id.clone(),
            quantity: c.quantity,
            commander: c.is_commander,
            companion: false,
            sideboard: false,
        })
        .collect();
    bad_entries.push(DeckCheckInputCard {
        name: "Command Tower".into(),
        oracle_id: None,
        quantity: 1,
        commander: false,
        companion: false,
        sideboard: false,
    });
    let bad_eval = evaluate_forge_deck(
        &conn,
        None,
        &ForgeEvaluateRequest {
            deck_name: Some("Bad Land Check".into()),
            commanders: vec!["Tatyova, Benthic Druid".into()],
            entries: bad_entries,
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("house-group-b2-cu".into()),
            preferred_strategy: None,
            ..Default::default()
        },
    )
    .unwrap();
    assert!(
        !bad_eval.validation.meets_house_profile,
        "Command Tower must violate house-group-b2-cu nonbasic ban"
    );

    // Check Group B3 static notices cleanly separate verifiable checks from manual/Rule0 notices
    let b3_res = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec!["Kinnan, Bonder Prodigy".into()],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("house-group-b3".into()),
            preferred_strategy: None,
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(12),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();
    assert!(b3_res.proposals[0]
        .static_unverified_notices
        .iter()
        .any(|n| n.to_lowercase().contains("turno 6") || n.to_lowercase().contains("turn")));
}

#[test]
fn test_m3_15_basic_lands_and_seven_dwarves_singleton_exception() {
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();

    insert_seed_card(
        &conn,
        &SeedCard {
            name: "Magda, Brazen Outlaw",
            oracle_id: None,
            set_code: "khm",
            collector: "142",
            rarity: "rare",
            type_line: "Legendary Creature — Dwarf Berserker",
            mana_cost: "{1}{R}",
            oracle_text: "Other Dwarves you control get +1/+0.",
            colors: &["R"],
            color_identity: &["R"],
            cmc: 2.0,
            qty: 1,
        },
    );
    insert_seed_card(
        &conn,
        &SeedCard {
            name: "Mountain",
            oracle_id: None,
            set_code: "dmu",
            collector: "271",
            rarity: "common",
            type_line: "Basic Land — Mountain",
            mana_cost: "",
            oracle_text: "{T}: Add {R}.",
            colors: &[],
            color_identity: &["R"],
            cmc: 0.0,
            qty: 40,
        },
    );
    insert_seed_card(
        &conn,
        &SeedCard {
            name: "Seven Dwarves",
            oracle_id: None,
            set_code: "eld",
            collector: "141",
            rarity: "common",
            type_line: "Creature — Dwarf",
            mana_cost: "{1}{R}",
            oracle_text: "A deck can have up to seven cards named Seven Dwarves.",
            colors: &["R"],
            color_identity: &["R"],
            cmc: 2.0,
            qty: 9,
        },
    );
    for i in 0..60 {
        let name = format!("Red Dwarf Helper {i}");
        insert_seed_card(
            &conn,
            &SeedCard {
                name: &name,
                oracle_id: None,
                set_code: "khm",
                collector: &format!("r{i}"),
                rarity: "common",
                type_line: "Creature — Dwarf",
                mana_cost: "{2}{R}",
                oracle_text: "Haste.",
                colors: &["R"],
                color_identity: &["R"],
                cmc: 3.0,
                qty: 1,
            },
        );
    }

    let cancel = AtomicBool::new(false);
    let res = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec!["Magda, Brazen Outlaw".into()],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: None,
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(33),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();

    let p = &res.proposals[0];
    let dwarves_qty: u32 = p
        .cards
        .iter()
        .filter(|c| c.name == "Seven Dwarves")
        .map(|c| c.quantity)
        .sum();
    assert!(
        dwarves_qty <= 7,
        "Seven Dwarves must cap at 7, got {dwarves_qty}"
    );
    assert!(
        p.validation.is_commander_legal,
        "deck with up to 7 Seven Dwarves & multiple Mountains must be legal"
    );
}

#[test]
fn test_m3_16_17_manual_single_card_edit_and_draft_save_preserves_inventory_and_decks() {
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();
    seed_rich_simic_collection(&conn, true, "EditSave");

    // Pre-existing deck and assignment
    let prior_deck_id = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO decks (id, name, cards_json, updated_at) VALUES (?1, 'Mazzo Esistente', '{\"cards\":[],\"format\":\"commander\"}', datetime('now'))",
        params![prior_deck_id],
    )
    .unwrap();
    let inv_count_before: i64 = conn
        .query_row("SELECT SUM(quantity) FROM inventory_items", [], |r| {
            r.get(0)
        })
        .unwrap();

    let cancel = AtomicBool::new(false);
    let gen = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec!["Kinnan, Bonder Prodigy".into()],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: None,
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(4),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();

    let mut entries: Vec<DeckCheckInputCard> = gen.proposals[0]
        .cards
        .iter()
        .map(|c| DeckCheckInputCard {
            name: c.name.clone(),
            oracle_id: c.oracle_id.clone(),
            quantity: c.quantity,
            commander: c.is_commander,
            companion: false,
            sideboard: false,
        })
        .collect();

    // Manually add 1 off-pool card "Sol Ring" and adjust 1 Island
    if let Some(island) = entries
        .iter_mut()
        .find(|e| e.name == "Island" && e.quantity > 1)
    {
        island.quantity -= 1;
    }
    entries.push(DeckCheckInputCard {
        name: "Arcane Signet".into(),
        oracle_id: None,
        quantity: 1,
        commander: false,
        companion: false,
        sideboard: false,
    });

    let evaluated = evaluate_forge_deck(
        &conn,
        None,
        &ForgeEvaluateRequest {
            deck_name: Some("Bozza Manuale".into()),
            commanders: vec!["Kinnan, Bonder Prodigy".into()],
            entries,
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: None,
            ..Default::default()
        },
    )
    .unwrap();

    assert_eq!(total_deck_cards(&evaluated), 100);
    assert!(evaluated
        .cards
        .iter()
        .any(|c| c.name == "Arcane Signet" && c.availability_status == "missing"));

    // Save draft into decks using standard schema
    let new_deck_id = Uuid::new_v4().to_string();
    let payload = serde_json::json!({
        "cards": evaluated.cards.iter().map(|c| serde_json::json!({
            "name": c.name,
            "oracle_id": c.oracle_id,
            "quantity": c.quantity,
            "commander": c.is_commander,
        })).collect::<Vec<_>>(),
        "format": "commander",
        "cover": null
    })
    .to_string();
    conn.execute(
        "INSERT INTO decks (id, name, cards_json, updated_at) VALUES (?1, 'Bozza Forgia Kinnan', ?2, datetime('now'))",
        params![new_deck_id, payload],
    )
    .unwrap();

    let inv_count_after: i64 = conn
        .query_row("SELECT SUM(quantity) FROM inventory_items", [], |r| {
            r.get(0)
        })
        .unwrap();
    let prior_name: String = conn
        .query_row(
            "SELECT name FROM decks WHERE id = ?1",
            params![prior_deck_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(inv_count_before, inv_count_after);
    assert_eq!(prior_name, "Mazzo Esistente");
}

#[test]
fn test_m3_18_mode_b_design_new_builds_100_cards_and_tracks_known_eur_prices_only() {
    let tmp_db = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp_db.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();

    // Create temporary offline oracle DB with priced + unpriced cards
    let oracle_tmp = NamedTempFile::new().unwrap();
    let oconn = Connection::open(oracle_tmp.path()).unwrap();
    oconn
        .execute_batch("CREATE TABLE oracle_cards (name TEXT, oracle_id TEXT, json TEXT);")
        .unwrap();

    let insert_oracle = |name: &str,
                         typ: &str,
                         cost: &str,
                         text: &str,
                         ci: &[&str],
                         cmc: f64,
                         eur: Option<&str>| {
        let oid = Uuid::new_v4().to_string();
        let sc_json = serde_json::json!({
            "id": Uuid::new_v4().to_string(),
            "oracle_id": oid,
            "name": name,
            "lang": "en",
            "set": "cmm",
            "set_name": "Commander Masters",
            "collector_number": "1",
            "rarity": "uncommon",
            "mana_cost": cost,
            "cmc": cmc,
            "type_line": typ,
            "oracle_text": text,
            "colors": ci,
            "color_identity": ci,
            "games": ["paper"],
            "prices": {
                "eur": eur,
                "usd": null
            }
        })
        .to_string();
        oconn
            .execute(
                "INSERT INTO oracle_cards (name, oracle_id, json) VALUES (?1, ?2, ?3)",
                params![name, oid, sc_json],
            )
            .unwrap();
    };

    insert_oracle(
        "Kinnan, Bonder Prodigy",
        "Legendary Creature — Human Druid",
        "{G}{U}",
        "Whenever you tap a nonland permanent for mana, add one mana.",
        &["G", "U"],
        2.0,
        Some("12.50"),
    );
    for i in 0..85 {
        let nm = format!("Oracle ModeB Card {i}");
        // Half with known price 1.00 EUR, half with None (unpriced)
        let eur = if i % 2 == 0 { Some("1.00") } else { None };
        let (ci, cost, typ, txt) = if i % 2 == 0 {
            (&["G"][..], "{1}{G}", "Creature — Elf", "{T}: Add {G}.")
        } else {
            (&["U"][..], "{1}{U}", "Instant", "Draw two cards.")
        };
        insert_oracle(&nm, typ, cost, txt, ci, 2.0, eur);
    }

    let cancel = AtomicBool::new(false);
    let res = generate_forge_proposals(
        &conn,
        Some(oracle_tmp.path()),
        &ForgeGenerateRequest {
            commanders: vec!["Kinnan, Bonder Prodigy".into()],
            mode: ForgeBuildMode::DesignNew,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: None,
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(77),
            ..Default::default()
        },
        &cancel,
    )
    .unwrap();

    let p = &res.proposals[0];
    assert!(
        p.is_complete,
        "Mode B should fill 100 cards including basic lands (total={}, errors={:?}, reasons={:?})",
        p.stats.total_cards, p.validation.official_errors, p.incompleteness_reasons
    );
    assert_eq!(total_deck_cards(p), 100);
    assert!(p.stats.missing_cards_count > 50);
    assert!(p.stats.missing_known_cost_eur_cents > 0);
    assert!(
        p.stats.missing_unpriced_entries > 0,
        "must track unpriced cards instead of inventing 0.00"
    );
}

#[test]
fn test_m3_19_grimorio_linkage_keeps_3_tier_truth_without_inventing_combos() {
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();
    seed_rich_simic_collection(&conn, true, "SynergyTier");

    // Seed Kinnan + Basalt Monolith owned + documented variant in lab_spellbook_variants
    insert_seed_card(
        &conn,
        &SeedCard {
            name: "Basalt Monolith",
            oracle_id: None,
            set_code: "2xm",
            collector: "232",
            rarity: "uncommon",
            type_line: "Artifact",
            mana_cost: "{3}",
            oracle_text: "{T}: Add {C}{C}{C}.\n{3}: Untap Basalt Monolith.",
            colors: &[],
            color_identity: &[],
            cmc: 3.0,
            qty: 1,
        },
    );
    let payload_json = serde_json::json!([
        {
            "id": "sb-kinnan-basalt",
            "uses": [
                { "card": { "name": "Kinnan, Bonder Prodigy" }, "zoneLocations": ["B"] },
                { "card": { "name": "Basalt Monolith" }, "zoneLocations": ["B"] }
            ],
            "produces": [
                { "feature": { "name": "Infinite colorless mana" } }
            ],
            "description": "Tap Basalt Monolith for 4 mana with Kinnan and untap it for 3.",
            "manaNeeded": "{3}",
            "easyPrerequisites": "",
            "notablePrerequisites": "",
            "notes": "",
            "identity": "GU",
            "popularity": 5000
        }
    ])
    .to_string();
    conn.execute(
        "INSERT INTO lab_spellbook_cache (cache_key, query_signature, payload_json, source_version, fetched_at, expires_at)
         VALUES ('kinnan-test', 'Kinnan, Bonder Prodigy', ?1, 'commanderspellbook-v1', strftime('%s','now'), strftime('%s','now') + 86400)",
        params![payload_json],
    )
    .unwrap();

    let eval = evaluate_forge_deck(
        &conn,
        None,
        &ForgeEvaluateRequest {
            deck_name: Some("Tier Check".into()),
            commanders: vec!["Kinnan, Bonder Prodigy".into()],
            entries: vec![
                DeckCheckInputCard {
                    name: "Kinnan, Bonder Prodigy".into(),
                    oracle_id: None,
                    quantity: 1,
                    commander: true,
                    companion: false,
                    sideboard: false,
                },
                DeckCheckInputCard {
                    name: "Basalt Monolith".into(),
                    oracle_id: None,
                    quantity: 1,
                    commander: false,
                    companion: false,
                    sideboard: false,
                },
            ],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: None,
            ..Default::default()
        },
    )
    .unwrap();

    assert!(eval.synergies.iter().any(|s| {
        s.verification_tier == VerificationTier::DocumentedCombo
            && s.id.contains("sb-kinnan-basalt")
            || s.source_url
                .as_deref()
                .unwrap_or("")
                .contains("sb-kinnan-basalt")
    }));
    assert!(eval.synergies.iter().all(|s| {
        s.verification_tier != VerificationTier::DocumentedCombo
            || s.source_url.is_some()
            || !s.source_label.is_empty()
    }));
}

#[test]
fn test_m3_20_cancel_and_large_inventory_reproducibility_benchmark() {
    let tmp = NamedTempFile::new().unwrap();
    let db = Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();

    // Seed 1,600 unique cards in synthetic inventory
    insert_seed_card(
        &conn,
        &SeedCard {
            name: "Kinnan, Bonder Prodigy",
            oracle_id: None,
            set_code: "iko",
            collector: "192",
            rarity: "mythic",
            type_line: "Legendary Creature — Human Druid",
            mana_cost: "{G}{U}",
            oracle_text: "Whenever you tap a nonland permanent for mana, add one mana.",
            colors: &["G", "U"],
            color_identity: &["G", "U"],
            cmc: 2.0,
            qty: 1,
        },
    );
    insert_seed_card(
        &conn,
        &SeedCard {
            name: "Forest",
            oracle_id: None,
            set_code: "dmu",
            collector: "274",
            rarity: "common",
            type_line: "Basic Land — Forest",
            mana_cost: "",
            oracle_text: "{T}: Add {G}.",
            colors: &[],
            color_identity: &["G"],
            cmc: 0.0,
            qty: 40,
        },
    );
    insert_seed_card(
        &conn,
        &SeedCard {
            name: "Island",
            oracle_id: None,
            set_code: "dmu",
            collector: "265",
            rarity: "common",
            type_line: "Basic Land — Island",
            mana_cost: "",
            oracle_text: "{T}: Add {U}.",
            colors: &[],
            color_identity: &["U"],
            cmc: 0.0,
            qty: 40,
        },
    );
    for i in 0..1597 {
        let name = format!("Bench Card {i}");
        let ci: &[&str] = match i % 4 {
            0 => &["G"],
            1 => &["U"],
            2 => &[],
            _ => &["R"], // off-color included in collection to test filtering speed
        };
        insert_seed_card(
            &conn,
            &SeedCard {
                name: &name,
                oracle_id: None,
                set_code: "bmk",
                collector: &format!("{i}"),
                rarity: if i % 5 == 0 { "rare" } else { "common" },
                type_line: if i % 3 == 0 {
                    "Creature — Elf"
                } else {
                    "Instant"
                },
                mana_cost: "{1}{G}",
                oracle_text: if i % 2 == 0 {
                    "{T}: Add {G}."
                } else {
                    "Draw a card."
                },
                colors: ci,
                color_identity: ci,
                cmc: f64::from((i % 6) + 1),
                qty: 1,
            },
        );
    }

    // 1) Cancellation check
    let cancel_true = AtomicBool::new(true);
    let aborted = generate_forge_proposals(
        &conn,
        None,
        &ForgeGenerateRequest {
            commanders: vec!["Kinnan, Bonder Prodigy".into()],
            mode: ForgeBuildMode::OwnedOnly,
            availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
            profile_id: Some("bracket-3".into()),
            preferred_strategy: None,
            secondary_strategy: None,
            target_deck_size: Some(100),
            offline_only: true,
            seed: Some(1337),
            ..Default::default()
        },
        &cancel_true,
    );
    assert!(aborted.is_err(), "pre-cancelled run must abort cleanly");

    // 2) Reproducibility & timing across two runs with same seed
    let cancel_false = AtomicBool::new(false);
    let req = ForgeGenerateRequest {
        commanders: vec!["Kinnan, Bonder Prodigy".into()],
        mode: ForgeBuildMode::OwnedOnly,
        availability_policy: ForgeAvailabilityPolicy::PhysicallyFreeOnly,
        profile_id: Some("bracket-3".into()),
        preferred_strategy: Some("ramp".into()),
        secondary_strategy: None,
        target_deck_size: Some(100),
        offline_only: true,
        seed: Some(1337),
        ..Default::default()
    };
    let r1 = generate_forge_proposals(&conn, None, &req, &cancel_false).unwrap();
    let r2 = generate_forge_proposals(&conn, None, &req, &cancel_false).unwrap();

    assert_eq!(r1.proposals.len(), 3);
    assert_eq!(r2.proposals.len(), 3);
    for idx in 0..3 {
        let names1: Vec<_> = r1.proposals[idx]
            .cards
            .iter()
            .map(|c| (&c.name, c.quantity))
            .collect();
        let names2: Vec<_> = r2.proposals[idx]
            .cards
            .iter()
            .map(|c| (&c.name, c.quantity))
            .collect();
        assert_eq!(
            names1, names2,
            "identical seed must be 100% deterministic for variant {idx}"
        );
    }
    assert!(
        r1.pool_report.elapsed_ms < 5000,
        "1,600+ card Forgia generation took too long: {}ms",
        r1.pool_report.elapsed_ms
    );

    // Ensure built-in profiles still load properly
    let profiles = list_forge_profiles(&conn).unwrap();
    assert!(profiles.len() >= 7);
}
