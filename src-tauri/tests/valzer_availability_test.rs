use mtg_collection_manager_lib::db::Database;
use mtg_collection_manager_lib::models::inventory::{CreateAssignmentInput, ReturnAssignmentInput};
use mtg_collection_manager_lib::models::AddManualCardInput;

#[test]
fn test_valzer_macabro_lifecycle_on_isolated_db() {
    // Create an isolated temporary SQLite database
    let temp_db =
        std::env::temp_dir().join(format!("valzer_isolated_test_{}.db", uuid::Uuid::new_v4()));
    let db = Database::init_file(&temp_db).expect("Init isolated db");

    // Seed the database with Valzer Macabro (6 copies)
    let card = db
        .add_manual_card(AddManualCardInput {
            card_name: "Valzer Macabro".to_string(),
            set_code: "SOI".to_string(),
            collector_number: "125".to_string(),
            set_name: "Shadows over Innistrad".to_string(),
            quantity: 6,
            language: "it".to_string(),
            finish: "nonfoil".to_string(),
            condition: "NM".to_string(),
            purchase_price: Some(50),
            currency: Some("EUR".to_string()),
            location_id: None,
            notes: None,
        })
        .expect("Seed Valzer Macabro card");

    let valzer_id = card.id;

    // 1. Initial State: 6/6 available
    let initial = db
        .get_card_availability(&valzer_id)
        .expect("Fetch initial availability");
    assert_eq!(initial.total_quantity, 6);
    assert_eq!(initial.available_quantity, 6);
    assert_eq!(initial.assigned_quantity, 0);
    assert!(initial.active_assignments.is_empty());

    // 2. Assign 2 copies (Loan to Marco)
    let loan = db
        .create_card_assignment(CreateAssignmentInput {
            inventory_item_id: valzer_id.to_string(),
            quantity: 2,
            recipient: "Marco".to_string(),
            destination: Some("Mazzo Modern Burn".to_string()),
            assignment_type: "loan".to_string(),
            notes: Some("Prestito torneo".to_string()),
        })
        .expect("Loan 2 copies");

    assert_eq!(loan.total_quantity, 6, "Total owned must NEVER change");
    assert_eq!(loan.available_quantity, 4);
    assert_eq!(loan.assigned_quantity, 2);
    assert_eq!(loan.active_assignments.len(), 1);
    let loan_id = loan.active_assignments[0].id.clone();

    // 3. Assign 1 copy (Personal to Commander deck)
    let personal = db
        .create_card_assignment(CreateAssignmentInput {
            inventory_item_id: valzer_id.to_string(),
            quantity: 1,
            recipient: "Me".to_string(),
            destination: Some("Mazzo Commander Zombie".to_string()),
            assignment_type: "personal".to_string(),
            notes: Some("Uso personale".to_string()),
        })
        .expect("Personal 1 copy");

    assert_eq!(personal.total_quantity, 6);
    assert_eq!(personal.available_quantity, 3);
    assert_eq!(personal.assigned_quantity, 3);
    assert_eq!(personal.active_assignments.len(), 2);
    let personal_id = personal
        .active_assignments
        .iter()
        .find(|a| a.assignment_type == "personal")
        .unwrap()
        .id
        .clone();

    // 4. Over-allocation check: try to assign 4 copies when only 3 available -> MUST FAIL
    let err_alloc = db.create_card_assignment(CreateAssignmentInput {
        inventory_item_id: valzer_id.to_string(),
        quantity: 4,
        recipient: "Luigi".to_string(),
        destination: None,
        assignment_type: "loan".to_string(),
        notes: None,
    });
    assert!(err_alloc.is_err(), "Over-allocation must be rejected");

    // 5. Partial return: Return 1 of Marco's 2 copies
    let partial_ret = db
        .return_card_assignment(ReturnAssignmentInput {
            assignment_id: loan_id.clone(),
            quantity: 1,
            notes: Some("Restituzione parziale di 1 copia".to_string()),
        })
        .expect("Partial return");

    assert_eq!(partial_ret.total_quantity, 6);
    assert_eq!(partial_ret.available_quantity, 4);
    assert_eq!(partial_ret.assigned_quantity, 2);

    // 6. Complete return of Marco's remaining 1 copy
    let complete_ret = db
        .return_card_assignment(ReturnAssignmentInput {
            assignment_id: loan_id.clone(),
            quantity: 1,
            notes: Some("Restituzione saldo finale".to_string()),
        })
        .expect("Complete return loan");

    assert_eq!(complete_ret.total_quantity, 6);
    assert_eq!(complete_ret.available_quantity, 5);
    assert_eq!(complete_ret.assigned_quantity, 1);

    // 7. Return personal assignment -> back to 6/6
    let full_back = db
        .return_card_assignment(ReturnAssignmentInput {
            assignment_id: personal_id,
            quantity: 1,
            notes: Some("Smontato mazzo Zombie".to_string()),
        })
        .expect("Return personal");

    assert_eq!(full_back.total_quantity, 6);
    assert_eq!(full_back.available_quantity, 6);
    assert_eq!(full_back.assigned_quantity, 0);
    assert!(full_back.active_assignments.is_empty());

    // 8. History audit: exactly 5 recorded events
    assert_eq!(full_back.history.len(), 5);

    // 9. Physical inventory integrity: inventory_items.quantity must remain exactly 6
    let items = db.get_inventory_items(None, None).expect("Get items");
    let v = items
        .iter()
        .find(|i| i.id == valzer_id)
        .expect("Find valzer");
    assert_eq!(v.quantity, 6, "Physical inventory quantity must stay 6");

    let _ = std::fs::remove_file(&temp_db);
}
