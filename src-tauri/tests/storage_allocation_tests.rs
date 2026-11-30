use mtg_collection_manager_lib::db::Database;
use mtg_collection_manager_lib::models::{
    AddScryfallCardInput, BulkMoveInput, BulkMoveItemQuantity, CreateBoxInput, MoveCopiesInput,
};

#[test]
fn scanned_destination_allocates_only_new_copies_and_preserves_other_boxes() {
    let db = Database::init_memory().unwrap();
    let make_box = |name: &str| {
        db.create_storage_box(CreateBoxInput {
            name: name.into(),
            location_type: "Box".into(),
            description: None,
            color: None,
            max_capacity: None,
        })
        .unwrap()
    };
    let a = make_box("A");
    let b = make_box("B");
    let input: AddScryfallCardInput = serde_json::from_value(serde_json::json!({
        "scryfall_id":"destination-card", "card_name":"Destination card", "set_code":"TST", "collector_number":"1", "set_name":"Test",
        "quantity":2,"language":"it","finish":"nonfoil","condition":"NM","collection_ids":[],"location_id":a.id
    })).unwrap();
    let first = db.add_card_from_scryfall(input.clone()).unwrap();
    assert_eq!(db.get_box_contents(&a.id).unwrap()[0].allocated_quantity, 2);
    let mut next = input.clone();
    next.quantity = 3;
    next.location_id = Some(b.id.clone());
    let second = db.add_card_from_scryfall(next).unwrap();
    assert_ne!(first.id, second.id);
    assert_eq!(second.quantity, 3);
    assert_eq!(second.location_id.as_deref(), Some(b.id.as_str()));
    assert_eq!(db.get_box_contents(&a.id).unwrap()[0].allocated_quantity, 2);
    assert_eq!(db.get_box_contents(&b.id).unwrap()[0].allocated_quantity, 3);
    let merged = db.add_card_from_scryfall(input.clone()).unwrap();
    assert_eq!(merged.id, first.id);
    assert_eq!(merged.quantity, 4);
    assert_eq!(db.get_box_contents(&a.id).unwrap()[0].allocated_quantity, 4);
    let mut unassigned = input;
    unassigned.quantity = 1;
    unassigned.location_id = None;
    db.add_card_from_scryfall(unassigned).unwrap();
    assert_eq!(db.get_unassigned_cards().unwrap()[0].unassigned_quantity, 1);
    assert_eq!(db.get_box_contents(&b.id).unwrap()[0].allocated_quantity, 3);
}

#[test]
fn change_printing_preserves_entry_and_its_allocations() {
    let db = Database::init_memory().unwrap();
    let collection = db.create_collection("Deck binder", None).unwrap();
    let create_box = |name: &str| {
        db.create_storage_box(CreateBoxInput {
            name: name.into(),
            location_type: "Box".into(),
            description: None,
            color: None,
            max_capacity: None,
        })
        .unwrap()
    };
    let first_box = create_box("First box");
    let second_box = create_box("Second box");
    let mut input: AddScryfallCardInput = serde_json::from_value(serde_json::json!({
        "scryfall_id": "printing-en", "card_name": "Sol Ring", "set_code": "TST",
        "collector_number": "1", "set_name": "Test", "quantity": 3, "language": "en",
        "finish": "nonfoil", "condition": "LP", "purchase_price": 225,
        "notes": "Trade", "collection_ids": [collection.id], "location_id": first_box.id
    }))
    .unwrap();
    let original = db.add_card_from_scryfall(input.clone()).unwrap();
    db.move_copies(MoveCopiesInput {
        inventory_item_id: original.id.clone(),
        from_box_id: Some(first_box.id.clone()),
        to_box_id: Some(second_box.id.clone()),
        quantity: 1,
    })
    .unwrap();
    input.scryfall_id = "printing-it".into();
    input.language = "it".into();
    input.printed_name = Some("Anello Solare".into());
    db.change_inventory_printing(&original.id, &original.printing_id, input.clone())
        .unwrap();

    // An outdated picker must roll back any attempted changes.
    input.scryfall_id = "printing-fr".into();
    input.language = "fr".into();
    assert!(db
        .change_inventory_printing(&original.id, &original.printing_id, input)
        .is_err());
    assert_eq!(db.get_info().unwrap().printings_count, 2);
    let items = db.get_inventory_items(None, None).unwrap();
    assert_eq!(items.len(), 1);
    let changed = &items[0];
    assert_eq!(changed.id, original.id);
    assert_eq!(changed.scryfall_id.as_deref(), Some("printing-it"));
    assert_eq!(changed.printed_name.as_deref(), Some("Anello Solare"));
    assert_eq!(changed.quantity, 3);
    assert_eq!(changed.condition, "LP");
    assert_eq!(changed.purchase_price, Some(225));
    assert_eq!(changed.notes.as_deref(), Some("Trade"));
    assert_eq!(changed.collection_ids, vec![collection.id]);
    assert_eq!(
        db.get_box_contents(&first_box.id).unwrap()[0].allocated_quantity,
        2
    );
    assert_eq!(
        db.get_box_contents(&second_box.id).unwrap()[0].allocated_quantity,
        1
    );
}

#[test]
fn test_migration_006_and_schema() {
    let db = Database::init_memory().expect("Failed to init in-memory database");
    let info = db.get_info().expect("Failed to get db info");
    assert_eq!(info.schema_version, 15);
    assert_eq!(info.integrity_status, "ok");

    let conn = db.get_conn();
    let conn = conn.lock().unwrap();

    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM schema_migrations WHERE version = 6",
            [],
            |row| row.get(0),
        )
        .expect("Failed to query schema_migrations");
    assert_eq!(count, 1, "Migration 006 must be recorded");

    let tables: Vec<String> = conn
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .filter_map(Result::ok)
        .collect();

    assert!(
        tables.contains(&"storage_allocations".to_string()),
        "storage_allocations table must exist"
    );
}

#[test]
fn test_create_rename_and_delete_boxes() {
    let db = Database::init_memory().expect("Failed to init in-memory db");

    let box1 = db
        .create_storage_box(CreateBoxInput {
            name: "Scatola 1".to_string(),
            location_type: "Box".to_string(),
            description: Some("Main collection box".to_string()),
            color: Some("#4f46e5".to_string()),
            max_capacity: Some(500),
        })
        .expect("Failed to create storage box");

    assert_eq!(box1.name, "Scatola 1");
    assert_eq!(box1.location_type, "Box");
    assert_eq!(box1.max_capacity, Some(500));
    assert_eq!(box1.total_copies_count, 0);

    // Rename & update
    db.rename_storage_box(
        &box1.id,
        "Scatola 1 - Rinomata",
        "Binder",
        Some("Updated description".to_string()),
        Some("#10b981".to_string()),
        Some(600),
    )
    .expect("Failed to rename storage box");

    let boxes = db.get_storage_boxes().expect("Failed to list boxes");
    assert_eq!(boxes.len(), 1);
    assert_eq!(boxes[0].name, "Scatola 1 - Rinomata");
    assert_eq!(boxes[0].location_type, "Binder");
    assert_eq!(boxes[0].color.as_deref(), Some("#10b981"));

    // Delete empty box
    db.delete_storage_box(&box1.id, None)
        .expect("Failed to delete empty box");
    let after_del = db.get_storage_boxes().expect("Failed to list boxes");
    assert!(after_del.is_empty());
}

#[test]
fn test_distribute_copies_across_multiple_boxes() {
    let db = Database::init_memory().expect("Failed to init in-memory db");

    // Create 2 boxes
    let box1 = db
        .create_storage_box(CreateBoxInput {
            name: "Box 1".to_string(),
            location_type: "Box".to_string(),
            description: None,
            color: None,
            max_capacity: Some(400),
        })
        .expect("Create Box 1");

    let box2 = db
        .create_storage_box(CreateBoxInput {
            name: "Box 2".to_string(),
            location_type: "Deckbox".to_string(),
            description: None,
            color: None,
            max_capacity: Some(100),
        })
        .expect("Create Box 2");

    // Add card with 5 copies, initial location = None (all 5 unassigned)
    let card_input = AddScryfallCardInput {
        scryfall_id: "sol-ring-uuid".to_string(),
        oracle_id: Some("sol-ring-oracle".to_string()),
        card_name: "Sol Ring".to_string(),
        printed_name: None,
        set_code: "c21".to_string(),
        collector_number: "263".to_string(),
        set_name: "Commander 2021".to_string(),
        release_date: Some("2021-04-23".to_string()),
        layout: Some("normal".to_string()),
        rarity: Some("uncommon".to_string()),
        mana_cost: Some("{1}".to_string()),
        type_line: Some("Artifact".to_string()),
        image_url: None,
        image_small: None,
        image_art_crop: None,
        card_faces: None,
        quantity: 5,
        language: "en".to_string(),
        finish: "nonfoil".to_string(),
        condition: "NM".to_string(),
        purchase_price: None,
        currency: None,
        location_id: None,
        notes: None,
        collection_ids: vec![],
    };

    let item = db
        .add_card_from_scryfall(card_input)
        .expect("Failed to add Sol Ring");
    assert_eq!(item.quantity, 5);

    // Initial check: 5 unassigned copies
    let unassigned = db.get_unassigned_cards().expect("Get unassigned");
    assert_eq!(unassigned.len(), 1);
    assert_eq!(unassigned[0].unassigned_quantity, 5);
    assert_eq!(unassigned[0].allocated_quantity, 0);

    // Allocate 3 copies to Box 1
    db.move_copies(MoveCopiesInput {
        inventory_item_id: item.id.clone(),
        from_box_id: None,
        to_box_id: Some(box1.id.clone()),
        quantity: 3,
    })
    .expect("Allocate 3 copies to Box 1");

    // Allocate 2 copies to Box 2
    db.move_copies(MoveCopiesInput {
        inventory_item_id: item.id.clone(),
        from_box_id: None,
        to_box_id: Some(box2.id.clone()),
        quantity: 2,
    })
    .expect("Allocate 2 copies to Box 2");

    // Check Box 1 contents
    let b1_contents = db.get_box_contents(&box1.id).expect("Box 1 contents");
    assert_eq!(b1_contents.len(), 1);
    assert_eq!(b1_contents[0].allocated_quantity, 3);
    assert_eq!(b1_contents[0].total_inventory_quantity, 5);

    // Check Box 2 contents
    let b2_contents = db.get_box_contents(&box2.id).expect("Box 2 contents");
    assert_eq!(b2_contents.len(), 1);
    assert_eq!(b2_contents[0].allocated_quantity, 2);

    // Check unassigned cards: now 0 unassigned
    let unassigned_after = db.get_unassigned_cards().expect("Get unassigned");
    assert!(unassigned_after.is_empty());

    // Check total inventory quantity unchanged
    let inv = db.get_inventory_items(None, None).expect("Get inventory");
    assert_eq!(inv.len(), 1);
    assert_eq!(inv[0].quantity, 5);

    // Check box summaries
    let boxes = db.get_storage_boxes().expect("Get storage boxes");
    let b1_sum = boxes.iter().find(|b| b.id == box1.id).unwrap();
    let b2_sum = boxes.iter().find(|b| b.id == box2.id).unwrap();
    assert_eq!(b1_sum.total_copies_count, 3);
    assert_eq!(b2_sum.total_copies_count, 2);
}

#[test]
fn test_cannot_exceed_total_inventory_quantity() {
    let db = Database::init_memory().expect("Failed to init in-memory db");

    let box1 = db
        .create_storage_box(CreateBoxInput {
            name: "Box A".to_string(),
            location_type: "Box".to_string(),
            description: None,
            color: None,
            max_capacity: None,
        })
        .expect("Create Box");

    let item = db
        .add_card_from_scryfall(AddScryfallCardInput {
            scryfall_id: "card-ltd".to_string(),
            oracle_id: None,
            card_name: "Counterspell".to_string(),
            printed_name: None,
            set_code: "ema".to_string(),
            collector_number: "43".to_string(),
            set_name: "Eternal Masters".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("common".to_string()),
            mana_cost: Some("{U}{U}".to_string()),
            type_line: Some("Instant".to_string()),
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
        .expect("Add Counterspell");

    // Attempting to allocate 4 copies when only 3 are owned should fail
    let res = db.move_copies(MoveCopiesInput {
        inventory_item_id: item.id.clone(),
        from_box_id: None,
        to_box_id: Some(box1.id.clone()),
        quantity: 4,
    });
    assert!(res.is_err(), "Must prevent allocating more than owned");

    // Allocate 3 copies successfully
    db.move_copies(MoveCopiesInput {
        inventory_item_id: item.id.clone(),
        from_box_id: None,
        to_box_id: Some(box1.id.clone()),
        quantity: 3,
    })
    .expect("Allocate 3");

    // Attempting to allocate 1 more from unassigned should fail
    let res_extra = db.move_copies(MoveCopiesInput {
        inventory_item_id: item.id,
        from_box_id: None,
        to_box_id: Some(box1.id),
        quantity: 1,
    });
    assert!(
        res_extra.is_err(),
        "Must prevent allocation when 0 unassigned remain"
    );
}

#[test]
fn test_partial_movement_between_boxes() {
    let db = Database::init_memory().expect("Failed to init in-memory db");

    let box1 = db
        .create_storage_box(CreateBoxInput {
            name: "Binder 1".to_string(),
            location_type: "Binder".to_string(),
            description: None,
            color: None,
            max_capacity: None,
        })
        .expect("Create Binder 1");

    let box2 = db
        .create_storage_box(CreateBoxInput {
            name: "Box 2".to_string(),
            location_type: "Box".to_string(),
            description: None,
            color: None,
            max_capacity: None,
        })
        .expect("Create Box 2");

    let item = db
        .add_card_from_scryfall(AddScryfallCardInput {
            scryfall_id: "birds-uuid".to_string(),
            oracle_id: None,
            card_name: "Birds of Paradise".to_string(),
            printed_name: None,
            set_code: "rav".to_string(),
            collector_number: "153".to_string(),
            set_name: "Ravnica: City of Guilds".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("rare".to_string()),
            mana_cost: Some("{G}".to_string()),
            type_line: Some("Creature — Bird".to_string()),
            image_url: None,
            image_small: None,
            image_art_crop: None,
            card_faces: None,
            quantity: 5,
            language: "en".to_string(),
            finish: "nonfoil".to_string(),
            condition: "NM".to_string(),
            purchase_price: None,
            currency: None,
            location_id: None,
            notes: None,
            collection_ids: vec![],
        })
        .expect("Add Birds");

    // Initially 3 in box1, 2 in box2
    db.move_copies(MoveCopiesInput {
        inventory_item_id: item.id.clone(),
        from_box_id: None,
        to_box_id: Some(box1.id.clone()),
        quantity: 3,
    })
    .unwrap();

    db.move_copies(MoveCopiesInput {
        inventory_item_id: item.id.clone(),
        from_box_id: None,
        to_box_id: Some(box2.id.clone()),
        quantity: 2,
    })
    .unwrap();

    // Move 1 copy from box1 to box2 (partial transfer)
    db.move_copies(MoveCopiesInput {
        inventory_item_id: item.id.clone(),
        from_box_id: Some(box1.id.clone()),
        to_box_id: Some(box2.id.clone()),
        quantity: 1,
    })
    .expect("Move 1 copy from box1 to box2");

    let b1 = db.get_box_contents(&box1.id).unwrap();
    let b2 = db.get_box_contents(&box2.id).unwrap();
    assert_eq!(b1[0].allocated_quantity, 2);
    assert_eq!(b2[0].allocated_quantity, 3);

    // Move 1 copy from box2 to unassigned (de-allocate)
    db.move_copies(MoveCopiesInput {
        inventory_item_id: item.id.clone(),
        from_box_id: Some(box2.id.clone()),
        to_box_id: None,
        quantity: 1,
    })
    .expect("De-allocate 1 copy");

    let b2_after = db.get_box_contents(&box2.id).unwrap();
    assert_eq!(b2_after[0].allocated_quantity, 2);

    let unassigned = db.get_unassigned_cards().unwrap();
    assert_eq!(unassigned[0].unassigned_quantity, 1);
}

#[test]
fn test_delete_box_reallocate() {
    let db = Database::init_memory().expect("Failed to init in-memory db");

    let box_old = db
        .create_storage_box(CreateBoxInput {
            name: "Old Box".to_string(),
            location_type: "Box".to_string(),
            description: None,
            color: None,
            max_capacity: None,
        })
        .unwrap();

    let box_dest = db
        .create_storage_box(CreateBoxInput {
            name: "Destination Box".to_string(),
            location_type: "Box".to_string(),
            description: None,
            color: None,
            max_capacity: None,
        })
        .unwrap();

    let item = db
        .add_card_from_scryfall(AddScryfallCardInput {
            scryfall_id: "card-uuid-1".to_string(),
            oracle_id: None,
            card_name: "Lightning Bolt".to_string(),
            printed_name: None,
            set_code: "m11".to_string(),
            collector_number: "149".to_string(),
            set_name: "Magic 2011".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("common".to_string()),
            mana_cost: Some("{R}".to_string()),
            type_line: Some("Instant".to_string()),
            image_url: None,
            image_small: None,
            image_art_crop: None,
            card_faces: None,
            quantity: 4,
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

    // 3 in Old Box, 1 in Destination Box
    db.move_copies(MoveCopiesInput {
        inventory_item_id: item.id.clone(),
        from_box_id: None,
        to_box_id: Some(box_old.id.clone()),
        quantity: 3,
    })
    .unwrap();

    db.move_copies(MoveCopiesInput {
        inventory_item_id: item.id.clone(),
        from_box_id: None,
        to_box_id: Some(box_dest.id.clone()),
        quantity: 1,
    })
    .unwrap();

    // Delete Old Box with reallocation to Destination Box
    db.delete_storage_box(&box_old.id, Some(box_dest.id.clone()))
        .expect("Delete with reallocation");

    // Destination Box now has 4 copies
    let dest_contents = db.get_box_contents(&box_dest.id).unwrap();
    assert_eq!(dest_contents.len(), 1);
    assert_eq!(dest_contents[0].allocated_quantity, 4);

    // Old Box is gone
    let boxes = db.get_storage_boxes().unwrap();
    assert_eq!(boxes.len(), 1);
    assert_eq!(boxes[0].id, box_dest.id);
}

#[test]
fn test_delete_box_unassign() {
    let db = Database::init_memory().expect("Failed to init in-memory db");

    let box1 = db
        .create_storage_box(CreateBoxInput {
            name: "Temporary Box".to_string(),
            location_type: "Deckbox".to_string(),
            description: None,
            color: None,
            max_capacity: None,
        })
        .unwrap();

    let item = db
        .add_card_from_scryfall(AddScryfallCardInput {
            scryfall_id: "card-temp".to_string(),
            oracle_id: None,
            card_name: "Swords to Plowshares".to_string(),
            printed_name: None,
            set_code: "ima".to_string(),
            collector_number: "36".to_string(),
            set_name: "Iconic Masters".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("uncommon".to_string()),
            mana_cost: Some("{W}".to_string()),
            type_line: Some("Instant".to_string()),
            image_url: None,
            image_small: None,
            image_art_crop: None,
            card_faces: None,
            quantity: 2,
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

    db.move_copies(MoveCopiesInput {
        inventory_item_id: item.id.clone(),
        from_box_id: None,
        to_box_id: Some(box1.id.clone()),
        quantity: 2,
    })
    .unwrap();

    // Delete box without destination -> copies become unassigned
    db.delete_storage_box(&box1.id, None)
        .expect("Delete without destination");

    // Inventory card is NOT deleted
    let inv = db.get_inventory_items(None, None).unwrap();
    assert_eq!(inv.len(), 1);
    assert_eq!(inv[0].quantity, 2);

    // Cards are now unassigned
    let unassigned = db.get_unassigned_cards().unwrap();
    assert_eq!(unassigned.len(), 1);
    assert_eq!(unassigned[0].unassigned_quantity, 2);
}

#[test]
fn test_bulk_move_storage() {
    let db = Database::init_memory().expect("Failed to init in-memory db");

    let box1 = db
        .create_storage_box(CreateBoxInput {
            name: "Bulk Target Box".to_string(),
            location_type: "Box".to_string(),
            description: None,
            color: None,
            max_capacity: None,
        })
        .unwrap();

    let item1 = db
        .add_card_from_scryfall(AddScryfallCardInput {
            scryfall_id: "bulk-1".to_string(),
            oracle_id: None,
            card_name: "Forest".to_string(),
            printed_name: None,
            set_code: "neo".to_string(),
            collector_number: "291".to_string(),
            set_name: "Kamigawa: Neon Dynasty".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("common".to_string()),
            mana_cost: None,
            type_line: Some("Basic Land — Forest".to_string()),
            image_url: None,
            image_small: None,
            image_art_crop: None,
            card_faces: None,
            quantity: 10,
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
            scryfall_id: "bulk-2".to_string(),
            oracle_id: None,
            card_name: "Mountain".to_string(),
            printed_name: None,
            set_code: "neo".to_string(),
            collector_number: "289".to_string(),
            set_name: "Kamigawa: Neon Dynasty".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("common".to_string()),
            mana_cost: None,
            type_line: Some("Basic Land — Mountain".to_string()),
            image_url: None,
            image_small: None,
            image_art_crop: None,
            card_faces: None,
            quantity: 5,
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

    // Bulk allocate all unassigned copies to Box 1
    let moved_count = db
        .bulk_move_storage(BulkMoveInput {
            inventory_item_ids: vec![item1.id, item2.id],
            from_box_id: None,
            to_box_id: Some(box1.id.clone()),
            all_copies: true,
            quantity_per_card: None,
            item_quantities: None,
        })
        .expect("Bulk move storage");

    assert_eq!(moved_count, 2);

    let box_contents = db.get_box_contents(&box1.id).unwrap();
    assert_eq!(box_contents.len(), 2);
    let total_copies: i64 = box_contents.iter().map(|c| c.allocated_quantity).sum();
    assert_eq!(total_copies, 15);
}

#[test]
fn test_cannot_reduce_inventory_quantity_below_allocations() {
    let db = Database::init_memory().expect("Failed to init in-memory db");

    let box1 = db
        .create_storage_box(CreateBoxInput {
            name: "Binder 1".to_string(),
            location_type: "Binder".to_string(),
            description: None,
            color: None,
            max_capacity: None,
        })
        .unwrap();

    let item = db
        .add_card_from_scryfall(AddScryfallCardInput {
            scryfall_id: "scry-reduce-1".to_string(),
            oracle_id: None,
            card_name: "Lightning Bolt".to_string(),
            printed_name: None,
            set_code: "m11".to_string(),
            collector_number: "149".to_string(),
            set_name: "Magic 2011".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("common".to_string()),
            mana_cost: None,
            type_line: Some("Instant".to_string()),
            image_url: None,
            image_small: None,
            image_art_crop: None,
            card_faces: None,
            quantity: 5,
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

    // Allocate 3 copies to Binder 1
    db.move_copies(MoveCopiesInput {
        inventory_item_id: item.id.clone(),
        from_box_id: None,
        to_box_id: Some(box1.id.clone()),
        quantity: 3,
    })
    .expect("Allocate 3 copies");

    // Attempt to reduce quantity to 2 via absolute set: should fail with validation error explaining the constraint
    let err_absolute = db.update_inventory_quantity(&item.id, 2, true);
    assert!(
        err_absolute.is_err(),
        "Must prevent reducing inventory quantity below allocated copies"
    );
    let err_msg = err_absolute.unwrap_err().to_string();
    assert!(
        err_msg.contains("3 copies are currently allocated across physical storage boxes"),
        "Error message must specify allocated copies, got: {err_msg}"
    );
    assert!(
        err_msg.contains("Please move or unassign at least 1 allocated copies first"),
        "Error message must specify excess copies, got: {err_msg}"
    );

    // Attempt to reduce quantity by delta -4 (5 - 4 = 1 < 3 allocated): should fail
    let err_delta = db.update_inventory_quantity(&item.id, -4, false);
    assert!(
        err_delta.is_err(),
        "Must prevent delta reduction below allocations"
    );

    // Reducing to 3 (exact match with allocated) is allowed
    let valid_reduction = db.update_inventory_quantity(&item.id, 3, true);
    assert!(
        valid_reduction.is_ok(),
        "Setting quantity equal to allocated copies should succeed"
    );
    assert_eq!(valid_reduction.unwrap(), 3);
}

#[test]
fn test_bulk_move_storage_atomic_rollback() {
    let db = Database::init_memory().expect("Failed to init in-memory db");

    let box1 = db
        .create_storage_box(CreateBoxInput {
            name: "Source Box".to_string(),
            location_type: "Box".to_string(),
            description: None,
            color: None,
            max_capacity: None,
        })
        .unwrap();

    let box2 = db
        .create_storage_box(CreateBoxInput {
            name: "Dest Box".to_string(),
            location_type: "Box".to_string(),
            description: None,
            color: None,
            max_capacity: None,
        })
        .unwrap();

    let item1 = db
        .add_card_from_scryfall(AddScryfallCardInput {
            scryfall_id: "atomic-1".to_string(),
            oracle_id: None,
            card_name: "Counterspell".to_string(),
            printed_name: None,
            set_code: "mh2".to_string(),
            collector_number: "267".to_string(),
            set_name: "Modern Horizons 2".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("uncommon".to_string()),
            mana_cost: None,
            type_line: Some("Instant".to_string()),
            image_url: None,
            image_small: None,
            image_art_crop: None,
            card_faces: None,
            quantity: 10,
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
            scryfall_id: "atomic-2".to_string(),
            oracle_id: None,
            card_name: "Dark Ritual".to_string(),
            printed_name: None,
            set_code: "sta".to_string(),
            collector_number: "26".to_string(),
            set_name: "Mystical Archive".to_string(),
            release_date: None,
            layout: None,
            rarity: Some("rare".to_string()),
            mana_cost: None,
            type_line: Some("Instant".to_string()),
            image_url: None,
            image_small: None,
            image_art_crop: None,
            card_faces: None,
            quantity: 2,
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

    // Allocate 5 copies of item1 and 1 copy of item2 to box1
    db.move_copies(MoveCopiesInput {
        inventory_item_id: item1.id.clone(),
        from_box_id: None,
        to_box_id: Some(box1.id.clone()),
        quantity: 5,
    })
    .unwrap();

    db.move_copies(MoveCopiesInput {
        inventory_item_id: item2.id.clone(),
        from_box_id: None,
        to_box_id: Some(box1.id.clone()),
        quantity: 1,
    })
    .unwrap();

    // Attempt bulk move with custom item quantities:
    // item1 wants to move 3 copies (valid: 3 <= 5)
    // item2 wants to move 5 copies (INVALID: only 1 in box1)
    let bulk_result = db.bulk_move_storage(BulkMoveInput {
        inventory_item_ids: vec![item1.id.clone(), item2.id.clone()],
        from_box_id: Some(box1.id.clone()),
        to_box_id: Some(box2.id.clone()),
        all_copies: false,
        quantity_per_card: None,
        item_quantities: Some(vec![
            BulkMoveItemQuantity {
                inventory_item_id: item1.id.clone(),
                quantity: 3,
            },
            BulkMoveItemQuantity {
                inventory_item_id: item2.id.clone(),
                quantity: 5,
            },
        ]),
    });

    assert!(
        bulk_result.is_err(),
        "Bulk move must fail atomically when any item fails"
    );

    // Verify atomic rollback: item1 MUST NOT have been moved to box2
    let box1_contents = db.get_box_contents(&box1.id).unwrap();
    let box2_contents = db.get_box_contents(&box2.id).unwrap();

    let item1_in_box1 = box1_contents
        .iter()
        .find(|c| c.inventory_item_id == item1.id)
        .unwrap();
    assert_eq!(
        item1_in_box1.allocated_quantity, 5,
        "Item1 copies in box1 must remain 5 due to rollback"
    );

    let item2_in_box1 = box1_contents
        .iter()
        .find(|c| c.inventory_item_id == item2.id)
        .unwrap();
    assert_eq!(
        item2_in_box1.allocated_quantity, 1,
        "Item2 copies in box1 must remain 1 due to rollback"
    );

    assert!(
        box2_contents.is_empty(),
        "Box2 must remain empty after atomic rollback"
    );
}

#[test]
fn test_migration_006_legacy_data_backfill() {
    let mut conn = rusqlite::Connection::open_in_memory().unwrap();

    // Disable foreign keys during migration sequence as run_migrations does
    conn.execute_batch("PRAGMA foreign_keys = OFF;").unwrap();
    conn.execute_batch(mtg_collection_manager_lib::db::schema::CREATE_MIGRATIONS_TABLE)
        .unwrap();

    // Apply migrations 1 through 5 manually
    let migrations = [
        mtg_collection_manager_lib::db::schema::MIGRATION_001_INITIAL_SCHEMA,
        mtg_collection_manager_lib::db::schema::MIGRATION_002_SCRYFALL_CACHE,
        mtg_collection_manager_lib::db::schema::MIGRATION_003_IMAGE_METADATA_AND_SYNC,
        mtg_collection_manager_lib::db::schema::MIGRATION_004_MULTILINGUAL_SUPPORT,
        mtg_collection_manager_lib::db::schema::MIGRATION_005_SETS_AND_WISHLIST,
    ];

    for (idx, sql) in migrations.iter().enumerate() {
        let version = (idx + 1) as i64;
        conn.execute_batch(sql).unwrap();
        conn.execute(
            "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?1, ?2, ?3)",
            rusqlite::params![
                version,
                format!("00{version}_test"),
                chrono::Utc::now().to_rfc3339()
            ],
        )
        .unwrap();
    }

    // Insert legacy location and inventory items at schema v5
    conn.execute(
        "INSERT INTO locations (id, name, location_type, created_at, updated_at) VALUES ('loc-legacy-1', 'Legacy Box', 'Box', '2026-01-01', '2026-01-01')",
        [],
    ).unwrap();

    conn.execute(
        "INSERT INTO cards (id, name, created_at, updated_at) VALUES ('card-legacy-1', 'Legacy Card', '2026-01-01', '2026-01-01')",
        [],
    ).unwrap();

    conn.execute(
        "INSERT INTO printings (id, card_id, scryfall_id, set_code, collector_number, set_name, created_at, updated_at) VALUES ('print-legacy-1', 'card-legacy-1', 'scry-legacy-1', 'lea', '1', 'Limited Edition Alpha', '2026-01-01', '2026-01-01')",
        [],
    ).unwrap();

    conn.execute(
        "INSERT INTO inventory_items (id, printing_id, quantity, language, finish, condition, location_id, created_at, updated_at) VALUES ('inv-legacy-1', 'print-legacy-1', 4, 'en', 'nonfoil', 'NM', 'loc-legacy-1', '2026-01-01', '2026-01-01')",
        [],
    ).unwrap();

    // Now run the remaining migrations using the official run_migrations engine
    let final_version =
        mtg_collection_manager_lib::db::migrations::run_migrations(&mut conn).unwrap();
    assert_eq!(final_version, 15, "Must migrate up to schema version 15");

    // Verify storage_allocations has backfilled the legacy record
    let (alloc_inv_id, alloc_loc_id, alloc_qty): (String, String, i64) = conn
        .query_row(
            "SELECT inventory_item_id, location_id, quantity FROM storage_allocations WHERE inventory_item_id = 'inv-legacy-1'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .expect("Storage allocation must be backfilled from legacy location_id");

    assert_eq!(alloc_inv_id, "inv-legacy-1");
    assert_eq!(alloc_loc_id, "loc-legacy-1");
    assert_eq!(alloc_qty, 4);

    // Verify locations table has color and max_capacity columns
    let color: String = conn
        .query_row(
            "SELECT color FROM locations WHERE id = 'loc-legacy-1'",
            [],
            |row| row.get(0),
        )
        .expect("Color column should exist");
    assert_eq!(color, "#6366f1");
}
