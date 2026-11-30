use mtg_collection_manager_lib::db::Database;
use mtg_collection_manager_lib::models::{
    AddManualCardInput, AddScryfallCardInput, CreateBoxInput, InventoryFilterInput, MoveCopiesInput,
};
use rusqlite::params;

#[test]
fn test_advanced_search_types_and_supertypes() {
    let db = Database::init_memory().expect("Failed to init in-memory db");

    // Add a Legendary Creature — Dragon
    db.add_manual_card(AddManualCardInput {
        card_name: "Dragonlord Ojutai".to_string(),
        set_code: "dtk".to_string(),
        collector_number: "219".to_string(),
        set_name: "Dragons of Tarkir".to_string(),
        quantity: 1,
        language: "en".to_string(),
        finish: "foil".to_string(),
        condition: "NM".to_string(),
        purchase_price: Some(1500),
        currency: Some("EUR".to_string()),
        location_id: None,
        notes: None,
    })
    .unwrap();

    // Update printing type line
    let conn = db.get_conn();
    let conn = conn.lock().unwrap();
    conn.execute(
        "UPDATE printings SET type_line = 'Legendary Creature — Dragon Elder', cmc = 5.0, power = '5', toughness = '6', colors = '[\"W\",\"U\"]', color_identity = '[\"W\",\"U\"]' WHERE LOWER(set_code) = 'dtk'",
        [],
    )
    .unwrap();
    drop(conn);

    // Add a normal Instant
    db.add_manual_card(AddManualCardInput {
        card_name: "Counterspell".to_string(),
        set_code: "ema".to_string(),
        collector_number: "43".to_string(),
        set_name: "Eternal Masters".to_string(),
        quantity: 2,
        language: "en".to_string(),
        finish: "nonfoil".to_string(),
        condition: "NM".to_string(),
        purchase_price: Some(150),
        currency: Some("EUR".to_string()),
        location_id: None,
        notes: None,
    })
    .unwrap();

    let conn = db.get_conn();
    let conn = conn.lock().unwrap();
    conn.execute(
        "UPDATE printings SET type_line = 'Instant', cmc = 2.0, colors = '[\"U\"]', color_identity = '[\"U\"]' WHERE LOWER(set_code) = 'ema'",
        [],
    )
    .unwrap();
    drop(conn);

    // 1. Search for creature via structured filter
    let results = db
        .search_inventory_advanced(&InventoryFilterInput {
            types: Some(vec!["creature".to_string()]),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].card_name, "Dragonlord Ojutai");

    // 2. Search for Legendary Dragon via structured filter
    let results = db
        .search_inventory_advanced(&InventoryFilterInput {
            types: Some(vec!["legendary".to_string(), "dragon".to_string()]),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].card_name, "Dragonlord Ojutai");

    // 3. Search via Scryfall query syntax in search box: `t:creature t:dragon`
    let results = db
        .search_inventory_advanced(&InventoryFilterInput {
            search: Some("t:creature t:dragon".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].card_name, "Dragonlord Ojutai");

    // 4. Instant via query syntax: `t:instant`
    let results = db
        .search_inventory_advanced(&InventoryFilterInput {
            search: Some("t:instant".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].card_name, "Counterspell");
}

#[test]
fn test_advanced_search_colors_and_color_identity() {
    let db = Database::init_memory().expect("Failed to init in-memory db");

    // 1. Mono White
    let item_w = db
        .add_card_from_scryfall(AddScryfallCardInput {
            scryfall_id: "scry-w".to_string(),
            oracle_id: None,
            card_name: "Swords to Plowshares".to_string(),
            printed_name: None,
            set_code: "a25".to_string(),
            collector_number: "35".to_string(),
            set_name: "Masters 25".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("uncommon".to_string()),
            mana_cost: Some("{W}".to_string()),
            type_line: Some("Instant".to_string()),
            image_url: None,
            image_small: None,
            image_art_crop: None,
            card_faces: None,
            quantity: 1,
            language: "en".to_string(),
            finish: "nonfoil".to_string(),
            condition: "NM".to_string(),
            purchase_price: None,
            currency: None,
            location_id: None,
            notes: None,
            collection_ids: vec![],
        })
        .unwrap();

    // 2. Azorius (W, U)
    let item_wu = db
        .add_card_from_scryfall(AddScryfallCardInput {
            scryfall_id: "scry-wu".to_string(),
            oracle_id: None,
            card_name: "Dovin's Veto".to_string(),
            printed_name: None,
            set_code: "war".to_string(),
            collector_number: "193".to_string(),
            set_name: "War of the Spark".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("uncommon".to_string()),
            mana_cost: Some("{W}{U}".to_string()),
            type_line: Some("Instant".to_string()),
            image_url: None,
            image_small: None,
            image_art_crop: None,
            card_faces: None,
            quantity: 1,
            language: "en".to_string(),
            finish: "nonfoil".to_string(),
            condition: "NM".to_string(),
            purchase_price: None,
            currency: None,
            location_id: None,
            notes: None,
            collection_ids: vec![],
        })
        .unwrap();

    // 3. Colorless Artifact
    let item_c = db
        .add_card_from_scryfall(AddScryfallCardInput {
            scryfall_id: "scry-c".to_string(),
            oracle_id: None,
            card_name: "Sol Ring".to_string(),
            printed_name: None,
            set_code: "c21".to_string(),
            collector_number: "263".to_string(),
            set_name: "Commander 2021".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("uncommon".to_string()),
            mana_cost: Some("{1}".to_string()),
            type_line: Some("Artifact".to_string()),
            image_url: None,
            image_small: None,
            image_art_crop: None,
            card_faces: None,
            quantity: 1,
            language: "en".to_string(),
            finish: "nonfoil".to_string(),
            condition: "NM".to_string(),
            purchase_price: None,
            currency: None,
            location_id: None,
            notes: None,
            collection_ids: vec![],
        })
        .unwrap();

    // Populate colors on printings
    let conn = db.get_conn();
    let conn = conn.lock().unwrap();
    conn.execute(
        "UPDATE printings SET colors = '[\"W\"]', color_identity = '[\"W\"]', cmc = 1.0 WHERE id = ?1",
        params![item_w.printing_id],
    )
    .unwrap();
    conn.execute(
        "UPDATE printings SET colors = '[\"W\",\"U\"]', color_identity = '[\"W\",\"U\"]', cmc = 2.0 WHERE id = ?1",
        params![item_wu.printing_id],
    )
    .unwrap();
    conn.execute(
        "UPDATE printings SET colors = '[]', color_identity = '[]', cmc = 1.0 WHERE id = ?1",
        params![item_c.printing_id],
    )
    .unwrap();
    drop(conn);

    // Exact color: W only
    let res = db
        .search_inventory_advanced(&InventoryFilterInput {
            colors: Some(vec!["W".to_string()]),
            color_mode: Some("exact".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res.len(), 1);
    assert_eq!(res[0].card_name, "Swords to Plowshares");

    // Exact color: W and U
    let res = db
        .search_inventory_advanced(&InventoryFilterInput {
            colors: Some(vec!["W".to_string(), "U".to_string()]),
            color_mode: Some("exact".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res.len(), 1);
    assert_eq!(res[0].card_name, "Dovin's Veto");

    // Colorless explicit
    let res = db
        .search_inventory_advanced(&InventoryFilterInput {
            color_mode: Some("colorless".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res.len(), 1);
    assert_eq!(res[0].card_name, "Sol Ring");

    // Query syntax `c:c`
    let res = db
        .search_inventory_advanced(&InventoryFilterInput {
            search: Some("c:c".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res.len(), 1);
    assert_eq!(res[0].card_name, "Sol Ring");

    // Query syntax `c:wu`
    let res = db
        .search_inventory_advanced(&InventoryFilterInput {
            search: Some("c:wu".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res.len(), 1);
    assert_eq!(res[0].card_name, "Dovin's Veto");
}

#[test]
fn test_advanced_search_numeric_operators_and_sorting() {
    let db = Database::init_memory().expect("Failed to init in-memory db");

    let item1 = db
        .add_card_from_scryfall(AddScryfallCardInput {
            scryfall_id: "num-1".to_string(),
            oracle_id: None,
            card_name: "Cheap Creature".to_string(),
            printed_name: None,
            set_code: "abc".to_string(),
            collector_number: "1".to_string(),
            set_name: "Alpha".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("common".to_string()),
            mana_cost: None,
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
        })
        .unwrap();

    let item2 = db
        .add_card_from_scryfall(AddScryfallCardInput {
            scryfall_id: "num-2-it".to_string(),
            oracle_id: None,
            card_name: "Expensive Rare".to_string(),
            printed_name: None,
            set_code: "abc".to_string(),
            collector_number: "2".to_string(),
            set_name: "Alpha".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("rare".to_string()),
            mana_cost: None,
            type_line: Some("Creature".to_string()),
            image_url: None,
            image_small: None,
            image_art_crop: None,
            card_faces: None,
            quantity: 1,
            language: "it".to_string(),
            finish: "foil".to_string(),
            condition: "NM".to_string(),
            purchase_price: None,
            currency: None,
            location_id: None,
            notes: None,
            collection_ids: vec![],
        })
        .unwrap();

    let item3 = db
        .add_card_from_scryfall(AddScryfallCardInput {
            scryfall_id: "num-3".to_string(),
            oracle_id: None,
            card_name: "Priceless Card No Price".to_string(),
            printed_name: None,
            set_code: "abc".to_string(),
            collector_number: "3".to_string(),
            set_name: "Alpha".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("mythic".to_string()),
            mana_cost: None,
            type_line: Some("Creature".to_string()),
            image_url: None,
            image_small: None,
            image_art_crop: None,
            card_faces: None,
            quantity: 1,
            language: "en".to_string(),
            finish: "nonfoil".to_string(),
            condition: "NM".to_string(),
            purchase_price: None,
            currency: None,
            location_id: None,
            notes: None,
            collection_ids: vec![],
        })
        .unwrap();

    let conn = db.get_conn();
    let conn = conn.lock().unwrap();
    // item1: cmc=2, pow=1, tou=2, price=50 cents
    conn.execute(
        "UPDATE printings SET cmc = 2.0, power = '1', toughness = '2', price_eur = 50 WHERE id = ?1",
        params![item1.printing_id],
    )
    .unwrap();
    // The stored nonfoil price must not be applied to the Italian foil copy.
    conn.execute(
        "UPDATE printings SET cmc = 6.0, power = '7', toughness = '7', price_eur = 10 WHERE id = ?1",
        params![item2.printing_id],
    )
    .unwrap();
    let market_card = serde_json::from_value(serde_json::json!({
        "id":"num-2-en", "name":"Expensive Rare", "lang":"en", "set":"abc",
        "set_name":"Alpha", "collector_number":"2", "rarity":"rare",
        "prices":{"eur":"0.10", "eur_foil":"25.00", "usd_foil":"20.00"}
    }))
    .unwrap();
    mtg_collection_manager_lib::scryfall::cache::ScryfallCache::save_card(&conn, &market_card, 7)
        .unwrap();
    // item3: cmc=4, pow=3, tou=3, price=NULL
    conn.execute(
        "UPDATE printings SET cmc = 4.0, power = '3', toughness = '3', price_eur = NULL WHERE id = ?1",
        params![item3.printing_id],
    )
    .unwrap();
    drop(conn);

    // 1. Numeric query: mv<=3
    let res = db
        .search_inventory_advanced(&InventoryFilterInput {
            search: Some("mv<=3".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res.len(), 1);
    assert_eq!(res[0].card_name, "Cheap Creature");

    // 2. Numeric query: pow>5
    let res = db
        .search_inventory_advanced(&InventoryFilterInput {
            search: Some("pow>5".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res.len(), 1);
    assert_eq!(res[0].card_name, "Expensive Rare");

    // 3. Price EUR ASC: 50 cents, 2500 cents, then NULL strictly LAST
    let res_asc = db
        .search_inventory_advanced(&InventoryFilterInput {
            sort_field: Some("price".to_string()),
            sort_direction: Some("asc".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res_asc.len(), 3);
    assert_eq!(res_asc[0].card_name, "Cheap Creature");
    assert_eq!(res_asc[1].card_name, "Expensive Rare");
    assert_eq!(res_asc[2].card_name, "Priceless Card No Price"); // NULL is last!

    // 4. Price EUR DESC: 2500 cents, 50 cents, and NULL still strictly LAST
    let res_desc = db
        .search_inventory_advanced(&InventoryFilterInput {
            sort_field: Some("price".to_string()),
            sort_direction: Some("desc".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res_desc.len(), 3);
    assert_eq!(res_desc[0].card_name, "Expensive Rare");
    assert_eq!(res_desc[0].price_eur, Some(2500));
    assert_eq!(res_desc[0].price_usd, Some(2000));
    assert_eq!(res_desc[0].purchase_price, None);
    assert_eq!(res_desc[1].card_name, "Cheap Creature");
    assert_eq!(res_desc[2].card_name, "Priceless Card No Price"); // NULL is last!
}

#[test]
fn test_advanced_search_collection_specific_filters() {
    let db = Database::init_memory().expect("Failed to init in-memory db");

    let box1 = db
        .create_storage_box(CreateBoxInput {
            name: "Binder Alpha".to_string(),
            location_type: "Binder".to_string(),
            description: None,
            color: None,
            max_capacity: None,
        })
        .unwrap();

    let item1 = db
        .add_card_from_scryfall(AddScryfallCardInput {
            scryfall_id: "col-1".to_string(),
            oracle_id: None,
            card_name: "Lightning Bolt".to_string(),
            printed_name: None,
            set_code: "m10".to_string(),
            collector_number: "146".to_string(),
            set_name: "Magic 2010".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("common".to_string()),
            mana_cost: None,
            type_line: Some("Instant".to_string()),
            image_url: None,
            image_small: None,
            image_art_crop: None,
            card_faces: None,
            quantity: 4,
            language: "it".to_string(),
            finish: "foil".to_string(),
            condition: "NM".to_string(),
            purchase_price: None,
            currency: None,
            location_id: None,
            notes: None,
            collection_ids: vec![],
        })
        .unwrap();

    let _item2 = db
        .add_card_from_scryfall(AddScryfallCardInput {
            scryfall_id: "col-2".to_string(),
            oracle_id: None,
            card_name: "Dark Ritual".to_string(),
            printed_name: None,
            set_code: "a25".to_string(),
            collector_number: "82".to_string(),
            set_name: "Masters 25".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("common".to_string()),
            mana_cost: None,
            type_line: Some("Instant".to_string()),
            image_url: None,
            image_small: None,
            image_art_crop: None,
            card_faces: None,
            quantity: 1,
            language: "en".to_string(),
            finish: "nonfoil".to_string(),
            condition: "LP".to_string(),
            purchase_price: None,
            currency: None,
            location_id: None,
            notes: None,
            collection_ids: vec![],
        })
        .unwrap();

    // Allocate 2 copies of item1 to Binder Alpha
    db.move_copies(MoveCopiesInput {
        inventory_item_id: item1.id.clone(),
        from_box_id: None,
        to_box_id: Some(box1.id.clone()),
        quantity: 2,
    })
    .unwrap();

    // 1. Filter by location = Binder Alpha (should find item1)
    let res = db
        .search_inventory_advanced(&InventoryFilterInput {
            location_id: Some(box1.id.clone()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res.len(), 1);
    assert_eq!(res[0].card_name, "Lightning Bolt");

    // 2. Filter by location = unassigned (should find item2 which is 100% unassigned)
    let res = db
        .search_inventory_advanced(&InventoryFilterInput {
            location_id: Some("unassigned".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res.len(), 1);
    assert_eq!(res[0].card_name, "Dark Ritual");

    // 3. Filter by language = it
    let res = db
        .search_inventory_advanced(&InventoryFilterInput {
            language: Some("it".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res.len(), 1);
    assert_eq!(res[0].card_name, "Lightning Bolt");

    // 4. Filter by finish = foil
    let res = db
        .search_inventory_advanced(&InventoryFilterInput {
            finish: Some("foil".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res.len(), 1);
    assert_eq!(res[0].card_name, "Lightning Bolt");

    // 5. Filter by condition = LP
    let res = db
        .search_inventory_advanced(&InventoryFilterInput {
            condition: Some("LP".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res.len(), 1);
    assert_eq!(res[0].card_name, "Dark Ritual");

    // 6. Filter by quantity > 1 (should find Lightning Bolt with qty 4)
    let res = db
        .search_inventory_advanced(&InventoryFilterInput {
            quantity_op: Some(">".to_string()),
            quantity_value: Some(1),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(res.len(), 1);
    assert_eq!(res[0].card_name, "Lightning Bolt");
    assert_eq!(res[0].quantity, 4);
}
