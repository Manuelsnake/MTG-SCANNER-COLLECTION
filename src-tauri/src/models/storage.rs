use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct StorageBoxSummary {
    pub id: String,
    pub name: String,
    pub location_type: String,
    pub description: Option<String>,
    pub color: Option<String>,
    pub max_capacity: Option<i64>,
    pub image_url: Option<String>,
    pub distinct_cards_count: i64,
    pub total_copies_count: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CreateBoxInput {
    pub name: String,
    pub location_type: String,
    pub description: Option<String>,
    pub color: Option<String>,
    pub max_capacity: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UpdateBoxInput {
    pub id: String,
    pub name: String,
    pub location_type: String,
    pub description: Option<String>,
    pub color: Option<String>,
    pub max_capacity: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct StorageAllocation {
    pub id: String,
    pub inventory_item_id: String,
    pub location_id: String,
    pub quantity: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AllocatedCardDetail {
    pub inventory_item_id: String,
    pub allocation_id: String,
    pub allocated_quantity: i64,
    pub total_inventory_quantity: i64,
    pub card_name: String,
    pub printed_name: Option<String>,
    pub set_code: String,
    pub collector_number: String,
    pub set_name: String,
    pub rarity: Option<String>,
    pub mana_cost: Option<String>,
    pub type_line: Option<String>,
    pub image_url: Option<String>,
    pub image_small: Option<String>,
    pub condition: String,
    pub finish: String,
    pub language: String,
    pub box_id: String,
    pub box_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UnassignedCardDetail {
    pub inventory_item_id: String,
    pub total_quantity: i64,
    pub allocated_quantity: i64,
    pub unassigned_quantity: i64,
    pub card_name: String,
    pub printed_name: Option<String>,
    pub set_code: String,
    pub collector_number: String,
    pub set_name: String,
    pub rarity: Option<String>,
    pub mana_cost: Option<String>,
    pub type_line: Option<String>,
    pub image_url: Option<String>,
    pub image_small: Option<String>,
    pub condition: String,
    pub finish: String,
    pub language: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MoveCopiesInput {
    pub inventory_item_id: String,
    pub from_box_id: Option<String>, // None means allocating from unassigned
    pub to_box_id: Option<String>,   // None means moving to unassigned
    pub quantity: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BulkMoveItemQuantity {
    pub inventory_item_id: String,
    pub quantity: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BulkMoveInput {
    pub inventory_item_ids: Vec<String>,
    pub from_box_id: Option<String>, // None if allocating from unassigned
    pub to_box_id: Option<String>,   // None if unassigning
    pub all_copies: bool,
    pub quantity_per_card: Option<i64>,
    pub item_quantities: Option<Vec<BulkMoveItemQuantity>>,
}
