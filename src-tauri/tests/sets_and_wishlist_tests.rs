use mtg_collection_manager_lib::db::Database;
use mtg_collection_manager_lib::models::{AddScryfallCardInput, AddWishlistInput};
use mtg_collection_manager_lib::scryfall::cache::ScryfallCache;
use mtg_collection_manager_lib::scryfall::models::ScryfallSet;

#[test]
fn test_migration_005_and_schema() {
    let db = Database::init_memory().expect("Failed to init in-memory database");
    let info = db.get_info().expect("Failed to get db info");
    assert_eq!(info.integrity_status, "ok");

    let conn = db.get_conn();
    let conn = conn.lock().unwrap();

    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM schema_migrations WHERE version = 5",
            [],
            |row| row.get(0),
        )
        .expect("Failed to query schema_migrations");
    assert_eq!(count, 1, "Migration 005 must be recorded");

    let tables: Vec<String> = conn
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .filter_map(Result::ok)
        .collect();

    assert!(
        tables.contains(&"scryfall_sets_cache".to_string()),
        "scryfall_sets_cache table must exist"
    );
    assert!(
        tables.contains(&"wishlist_items".to_string()),
        "wishlist_items table must exist"
    );
}

#[test]
fn test_sets_caching_and_retrieval() {
    let db = Database::init_memory().expect("Failed to init in-memory db");
    let conn_arc = db.get_conn();

    let test_sets = vec![
        ScryfallSet {
            id: "set-neo-uuid".to_string(),
            code: "neo".to_string(),
            name: "Kamigawa: Neon Dynasty".to_string(),
            set_type: "expansion".to_string(),
            released_at: Some("2022-02-18".to_string()),
            card_count: 302,
            digital: Some(false),
            foil_only: Some(false),
            nonfoil_only: Some(false),
            scryfall_uri: Some("https://scryfall.com/sets/neo".to_string()),
            icon_svg_uri: Some("https://svgs.scryfall.io/sets/neo.svg".to_string()),
            search_uri: Some("https://api.scryfall.com/cards/search?q=e%3Aneo".to_string()),
        },
        ScryfallSet {
            id: "set-one-uuid".to_string(),
            code: "one".to_string(),
            name: "Phyrexia: All Will Be One".to_string(),
            set_type: "expansion".to_string(),
            released_at: Some("2023-02-10".to_string()),
            card_count: 271,
            digital: Some(false),
            foil_only: Some(false),
            nonfoil_only: Some(false),
            scryfall_uri: Some("https://scryfall.com/sets/one".to_string()),
            icon_svg_uri: Some("https://svgs.scryfall.io/sets/one.svg".to_string()),
            search_uri: Some("https://api.scryfall.com/cards/search?q=e%3Aone".to_string()),
        },
    ];

    {
        let mut conn = conn_arc.lock().unwrap();
        ScryfallCache::save_sets_batch(&mut conn, &test_sets, 7)
            .expect("Failed to cache sets batch");
    }

    {
        let conn = conn_arc.lock().unwrap();
        let is_valid =
            ScryfallCache::is_sets_cache_valid(&conn).expect("Failed checking cache validity");
        assert!(is_valid);

        let cached = ScryfallCache::get_cached_sets(&conn).expect("Failed getting cached sets");
        assert_eq!(cached.len(), 2);
        // Ordered by released_at descending
        assert_eq!(cached[0].code, "one");
        assert_eq!(cached[1].code, "neo");
        assert_eq!(cached[0].card_count, 271);
        assert_eq!(cached[1].name, "Kamigawa: Neon Dynasty");
    }
}

#[test]
fn test_wishlist_crud_lifecycle() {
    let db = Database::init_memory().expect("Failed to init in-memory db");

    let input = AddWishlistInput {
        scryfall_id: "scry-boseiju-uuid".to_string(),
        oracle_id: Some("oracle-boseiju-uuid".to_string()),
        card_name: "Boseiju, Who Endures".to_string(),
        printed_name: Some("Boseiju, Che Progredisce".to_string()),
        set_code: "neo".to_string(),
        collector_number: "266".to_string(),
        set_name: "Kamigawa: Neon Dynasty".to_string(),
        rarity: Some("rare".to_string()),
        mana_cost: None,
        type_line: Some("Legendary Land".to_string()),
        image_url: Some("https://cards.scryfall.io/normal/boseiju.jpg".to_string()),
        image_small: Some("https://cards.scryfall.io/small/boseiju.jpg".to_string()),
        desired_quantity: 1,
        preferred_language: Some("it".to_string()),
        preferred_finish: Some("nonfoil".to_string()),
        condition_target: Some("NM".to_string()),
        estimated_price_eur: Some(3500),
        estimated_price_usd: Some(3800),
        notes: Some("For Commander Deck".to_string()),
    };

    let item = db
        .add_to_wishlist(input)
        .expect("Failed to add to wishlist");
    assert_eq!(item.card_name, "Boseiju, Who Endures");
    assert_eq!(item.desired_quantity, 1);
    assert_eq!(item.preferred_language, "it");
    assert_eq!(item.estimated_price_eur, Some(3500));

    // Adding the same printing again should increment quantity
    let duplicate_input = AddWishlistInput {
        scryfall_id: "scry-boseiju-uuid".to_string(),
        oracle_id: Some("oracle-boseiju-uuid".to_string()),
        card_name: "Boseiju, Who Endures".to_string(),
        printed_name: None,
        set_code: "neo".to_string(),
        collector_number: "266".to_string(),
        set_name: "Kamigawa: Neon Dynasty".to_string(),
        rarity: None,
        mana_cost: None,
        type_line: None,
        image_url: None,
        image_small: None,
        desired_quantity: 2,
        preferred_language: None,
        preferred_finish: None,
        condition_target: None,
        estimated_price_eur: None,
        estimated_price_usd: None,
        notes: None,
    };

    let updated_item = db
        .add_to_wishlist(duplicate_input)
        .expect("Failed to increment wishlist");
    assert_eq!(updated_item.desired_quantity, 3);
    assert_eq!(updated_item.id, item.id);

    // List wishlist
    let list = db.list_wishlist().expect("Failed to list wishlist");
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].desired_quantity, 3);

    // Update item
    let modified = db
        .update_wishlist_item(&item.id, 4, Some("Updated notes".to_string()))
        .expect("Failed to update wishlist item");
    assert_eq!(modified.desired_quantity, 4);
    assert_eq!(modified.notes.as_deref(), Some("Updated notes"));

    // Delete item
    db.delete_wishlist_item(&item.id)
        .expect("Failed to delete wishlist item");
    let after_delete = db.list_wishlist().expect("Failed to list wishlist");
    assert!(after_delete.is_empty());
}

#[test]
fn test_set_ownership_summary_exact_printing_match() {
    let db = Database::init_memory().expect("Failed to init in-memory db");

    // 1. Add NEO card 1 into inventory
    let neo_card_1 = AddScryfallCardInput {
        scryfall_id: "neo-print-1".to_string(),
        oracle_id: Some("oracle-1".to_string()),
        card_name: "Card One".to_string(),
        printed_name: None,
        set_code: "neo".to_string(),
        collector_number: "1".to_string(),
        set_name: "Kamigawa: Neon Dynasty".to_string(),
        release_date: Some("2022-02-18".to_string()),
        layout: Some("normal".to_string()),
        rarity: Some("common".to_string()),
        mana_cost: Some("{W}".to_string()),
        type_line: Some("Creature".to_string()),
        image_url: None,
        image_small: None,
        image_art_crop: None,
        card_faces: None,
        quantity: 3,
        language: "en".to_string(),
        finish: "nonfoil".to_string(),
        condition: "NM".to_string(),
        purchase_price: None,
        currency: None,
        location_id: None,
        notes: None,
        collection_ids: vec![],
    };
    db.add_card_from_scryfall(neo_card_1)
        .expect("Failed to add inventory card");

    // 2. Add another printing of the same oracle card from another set (e.g. BRO)
    let bro_card = AddScryfallCardInput {
        scryfall_id: "bro-print-1".to_string(),
        oracle_id: Some("oracle-1".to_string()),
        card_name: "Card One".to_string(),
        printed_name: None,
        set_code: "bro".to_string(),
        collector_number: "55".to_string(),
        set_name: "The Brothers' War".to_string(),
        release_date: Some("2022-11-18".to_string()),
        layout: Some("normal".to_string()),
        rarity: Some("common".to_string()),
        mana_cost: Some("{W}".to_string()),
        type_line: Some("Creature".to_string()),
        image_url: None,
        image_small: None,
        image_art_crop: None,
        card_faces: None,
        quantity: 5,
        language: "en".to_string(),
        finish: "foil".to_string(),
        condition: "NM".to_string(),
        purchase_price: None,
        currency: None,
        location_id: None,
        notes: None,
        collection_ids: vec![],
    };
    db.add_card_from_scryfall(bro_card)
        .expect("Failed to add bro inventory card");

    // 3. Add NEO card 2 into wishlist
    let wish_input = AddWishlistInput {
        scryfall_id: "neo-print-2".to_string(),
        oracle_id: Some("oracle-2".to_string()),
        card_name: "Card Two".to_string(),
        printed_name: None,
        set_code: "neo".to_string(),
        collector_number: "2".to_string(),
        set_name: "Kamigawa: Neon Dynasty".to_string(),
        rarity: Some("rare".to_string()),
        mana_cost: None,
        type_line: None,
        image_url: None,
        image_small: None,
        desired_quantity: 2,
        preferred_language: None,
        preferred_finish: None,
        condition_target: None,
        estimated_price_eur: None,
        estimated_price_usd: None,
        notes: None,
    };
    let wish_item = db
        .add_to_wishlist(wish_input)
        .expect("Failed to add wishlist item");

    // 4. Query NEO ownership summary
    let summary = db
        .get_set_ownership_summary("neo")
        .expect("Failed to get summary");
    assert_eq!(summary.set_code, "NEO");
    assert_eq!(summary.owned_unique, 1);
    assert_eq!(summary.owned_total_quantity, 3);

    // Exact printing check: neo-print-1 is owned (qty 3)
    assert_eq!(summary.owned_counts.get("neo-print-1"), Some(&3i64));

    // Strict identity check: bro-print-1 MUST NOT appear in NEO owned counts!
    assert_eq!(summary.owned_counts.get("bro-print-1"), None);

    // neo-print-2 is in wishlist
    let wish_summary = summary.wishlist_items.get("neo-print-2");
    assert!(wish_summary.is_some());
    assert_eq!(wish_summary.unwrap().desired_quantity, 2);
    assert_eq!(wish_summary.unwrap().wishlist_id, wish_item.id);

    // Any other printing is neither owned nor wanted
    assert_eq!(summary.owned_counts.get("neo-print-3"), None);
    assert_eq!(summary.wishlist_items.get("neo-print-3"), None);
}

#[test]
fn test_move_wishlist_to_inventory() {
    let db = Database::init_memory().expect("Failed to init in-memory db");

    let wish_input = AddWishlistInput {
        scryfall_id: "move-print-uuid".to_string(),
        oracle_id: Some("oracle-move".to_string()),
        card_name: "Fable of the Mirror-Breaker".to_string(),
        printed_name: None,
        set_code: "neo".to_string(),
        collector_number: "141".to_string(),
        set_name: "Kamigawa: Neon Dynasty".to_string(),
        rarity: Some("rare".to_string()),
        mana_cost: Some("{2}{R}".to_string()),
        type_line: Some("Enchantment — Saga".to_string()),
        image_url: None,
        image_small: None,
        desired_quantity: 2,
        preferred_language: Some("en".to_string()),
        preferred_finish: Some("nonfoil".to_string()),
        condition_target: Some("NM".to_string()),
        estimated_price_eur: Some(1800),
        estimated_price_usd: Some(2000),
        notes: None,
    };
    let wish_item = db
        .add_to_wishlist(wish_input)
        .expect("Failed to add to wishlist");

    // Move 1 copy into inventory
    let inv_input = AddScryfallCardInput {
        scryfall_id: "move-print-uuid".to_string(),
        oracle_id: Some("oracle-move".to_string()),
        card_name: "Fable of the Mirror-Breaker".to_string(),
        printed_name: None,
        set_code: "neo".to_string(),
        collector_number: "141".to_string(),
        set_name: "Kamigawa: Neon Dynasty".to_string(),
        release_date: None,
        layout: Some("saga".to_string()),
        rarity: Some("rare".to_string()),
        mana_cost: Some("{2}{R}".to_string()),
        type_line: Some("Enchantment — Saga".to_string()),
        image_url: None,
        image_small: None,
        image_art_crop: None,
        card_faces: None,
        quantity: 1,
        language: "en".to_string(),
        finish: "nonfoil".to_string(),
        condition: "NM".to_string(),
        purchase_price: Some(1800),
        currency: Some("EUR".to_string()),
        location_id: None,
        notes: None,
        collection_ids: vec![],
    };

    let detail = db
        .move_wishlist_to_inventory(&wish_item.id, inv_input.clone())
        .expect("Failed to move to inventory");
    assert_eq!(detail.card_name, "Fable of the Mirror-Breaker");
    assert_eq!(detail.quantity, 1);

    // Wishlist should now have 1 copy left
    let remaining_wish = db.list_wishlist().expect("Failed to list wishlist");
    assert_eq!(remaining_wish.len(), 1);
    assert_eq!(remaining_wish[0].desired_quantity, 1);

    // Move the remaining 1 copy
    db.move_wishlist_to_inventory(&wish_item.id, inv_input)
        .expect("Failed to move remaining");

    // Wishlist item should now be automatically deleted
    let final_wish = db.list_wishlist().expect("Failed to list wishlist");
    assert!(final_wish.is_empty());

    // Inventory now has 2 total copies
    let inv = db
        .get_inventory_items(None, None)
        .expect("Failed to get inventory");
    assert_eq!(inv.len(), 1);
    assert_eq!(inv[0].quantity, 2);
}
#[test]
fn legacy_wishlist_migrates_and_independent_lists_keep_their_copies() {
    use mtg_collection_manager_lib::db::{
        migrations::ALL_MIGRATIONS, schema::CREATE_MIGRATIONS_TABLE,
    };
    let file = tempfile::NamedTempFile::new().unwrap();
    {
        let conn = rusqlite::Connection::open(file.path()).unwrap();
        conn.execute_batch(CREATE_MIGRATIONS_TABLE).unwrap();
        for migration in ALL_MIGRATIONS
            .iter()
            .filter(|migration| migration.version < 11)
        {
            conn.execute_batch(migration.sql).unwrap();
            conn.execute(
                "INSERT INTO schema_migrations VALUES (?1, ?2, CURRENT_TIMESTAMP)",
                rusqlite::params![migration.version, migration.name],
            )
            .unwrap();
        }
        conn.execute_batch(
            "INSERT INTO wishlist_items (id, scryfall_id, card_name, set_code, collector_number, set_name,
                 desired_quantity, notes, created_at, updated_at)
             VALUES ('existing', 'same-print', 'Sol Ring', 'DSC', '94', 'Duskmourn Commander',
                 2, 'Legacy note', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);",
        ).unwrap();
    }
    let db = Database::init_file(file.path()).unwrap();
    let existing = db.get_wishlist_item_by_id("existing").unwrap();
    assert_eq!(existing.list_id, "default");
    assert_eq!(existing.notes.as_deref(), Some("Legacy note"));
    let other = db.save_wishlist(None, "Oloro").unwrap();
    let renamed = db.save_wishlist(Some(&other.id), "Nissa").unwrap();
    assert_eq!(renamed.name, "Nissa");
    assert!(db.save_wishlist(None, "nissa").is_err());
    let input = serde_json::from_value(serde_json::json!({
        "scryfall_id": "same-print", "card_name": "Sol Ring", "set_code": "DSC", "collector_number": "94",
        "set_name": "Duskmourn Commander", "desired_quantity": 3, "notes": "New list"
    })).unwrap();
    let item = db.add_to_wishlist_list(input, Some(&other.id)).unwrap();
    assert_ne!(item.id, existing.id);
    assert_eq!(item.list_id, other.id);
    assert_eq!(
        db.get_wishlist_item_by_id("existing")
            .unwrap()
            .desired_quantity,
        2
    );
    db.delete_wishlist(&other.id).unwrap();
    assert_eq!(db.list_wishlist().unwrap(), vec![existing]);
}
