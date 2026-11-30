use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct InventoryItem {
    pub id: String,
    pub printing_id: String,
    pub quantity: i64,
    pub language: String,
    pub finish: String,
    pub condition: String,
    pub acquisition_date: Option<String>,
    pub purchase_price: Option<i64>, // Integer minor units (e.g., cents: 150 = €1.50)
    pub currency: String,
    pub location_id: Option<String>,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InventoryItemDetail {
    pub id: String,
    pub printing_id: String,
    pub card_id: String,
    pub scryfall_id: Option<String>,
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
    pub image_art_crop: Option<String>,
    pub local_image_path: Option<String>,
    pub image_status: Option<String>,
    pub card_faces: Option<String>,
    pub quantity: i64,
    pub language: String,
    pub finish: String,
    pub condition: String,
    pub acquisition_date: Option<String>,
    pub purchase_price: Option<i64>,
    pub price_eur: Option<i64>,
    pub price_usd: Option<i64>,
    pub currency: String,
    pub location_id: Option<String>,
    pub location_name: Option<String>,
    pub notes: Option<String>,
    pub collection_ids: Vec<String>,
    pub cmc: Option<f64>,
    pub power: Option<String>,
    pub toughness: Option<String>,
    pub loyalty: Option<String>,
    pub colors: Vec<String>,
    pub color_identity: Vec<String>,
    pub oracle_text: Option<String>,
    pub artist: Option<String>,
    pub edhrec_rank: Option<i64>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AddManualCardInput {
    pub card_name: String,
    pub set_code: String,
    pub collector_number: String,
    pub set_name: String,
    pub quantity: i64,
    pub language: String,
    pub finish: String,
    pub condition: String,
    pub purchase_price: Option<i64>,
    pub currency: Option<String>,
    pub location_id: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AddScryfallCardInput {
    pub scryfall_id: String,
    pub oracle_id: Option<String>,
    pub card_name: String,
    pub printed_name: Option<String>,
    pub set_code: String,
    pub collector_number: String,
    pub set_name: String,
    pub release_date: Option<String>,
    pub layout: Option<String>,
    pub rarity: Option<String>,
    pub mana_cost: Option<String>,
    pub type_line: Option<String>,
    pub image_url: Option<String>,
    pub image_small: Option<String>,
    pub image_art_crop: Option<String>,
    pub card_faces: Option<serde_json::Value>,
    pub quantity: i64,
    pub language: String,
    pub finish: String,
    pub condition: String,
    pub purchase_price: Option<i64>,
    pub currency: Option<String>,
    pub location_id: Option<String>,
    pub notes: Option<String>,
    pub collection_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct InventoryFilterInput {
    pub search: Option<String>,
    pub raw_query: Option<String>,
    pub collection_id: Option<String>,
    pub types: Option<Vec<String>>,
    pub colors: Option<Vec<String>>,
    pub color_mode: Option<String>,
    pub identity: Option<Vec<String>>,
    pub identity_mode: Option<String>,
    pub rarities: Option<Vec<String>>,
    pub set_code: Option<String>,
    pub cmc_op: Option<String>,
    pub cmc_value: Option<f64>,
    pub power_op: Option<String>,
    pub power_value: Option<String>,
    pub toughness_op: Option<String>,
    pub toughness_value: Option<String>,
    pub loyalty_op: Option<String>,
    pub loyalty_value: Option<String>,
    pub price_min: Option<i64>,
    pub price_max: Option<i64>,
    pub currency: Option<String>,
    pub language: Option<String>,
    pub finish: Option<String>,
    pub condition: Option<String>,
    pub location_id: Option<String>,
    pub quantity_op: Option<String>,
    pub quantity_value: Option<i64>,
    pub oracle_text: Option<String>,
    pub artist: Option<String>,
    pub sort_field: Option<String>,
    pub sort_direction: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CardAssignment {
    pub id: String,
    pub inventory_item_id: String,
    pub quantity: i64,
    pub active_quantity: i64,
    pub assignment_type: String, // 'personal' | 'loan' | 'deck' | 'other'
    pub recipient: String,
    pub destination: Option<String>,
    pub notes: Option<String>,
    pub status: String, // 'active' | 'partially_returned' | 'returned'
    pub assigned_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CardAssignmentEvent {
    pub id: String,
    pub assignment_id: String,
    pub inventory_item_id: String,
    pub event_type: String, // 'assigned' | 'partial_return' | 'returned'
    pub quantity: i64,
    pub recipient: String,
    pub destination: Option<String>,
    pub assignment_type: String,
    pub notes: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CardAvailabilityDetail {
    pub inventory_item_id: String,
    pub printing_id: String,
    pub scryfall_id: Option<String>,
    pub card_name: String,
    pub printed_name: Option<String>,
    pub set_code: String,
    pub collector_number: String,
    pub language: String,
    pub finish: String,
    pub condition: String,
    pub location_name: Option<String>,
    pub total_quantity: i64,
    pub assigned_quantity: i64,
    pub available_quantity: i64,
    pub active_assignments: Vec<CardAssignment>,
    pub history: Vec<CardAssignmentEvent>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateAssignmentInput {
    pub inventory_item_id: String,
    pub quantity: i64,
    pub recipient: String,
    pub destination: Option<String>,
    pub assignment_type: String,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReturnAssignmentInput {
    pub assignment_id: String,
    pub quantity: i64,
    pub notes: Option<String>,
}
