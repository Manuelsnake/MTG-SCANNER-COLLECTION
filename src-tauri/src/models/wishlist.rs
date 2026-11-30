use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WishlistList {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WishlistItem {
    pub id: String,
    pub list_id: String,
    pub scryfall_id: String,
    pub oracle_id: Option<String>,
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
    pub desired_quantity: i64,
    pub preferred_language: String,
    pub preferred_finish: String,
    pub condition_target: String,
    pub estimated_price_eur: Option<i64>,
    pub estimated_price_usd: Option<i64>,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AddWishlistInput {
    pub scryfall_id: String,
    pub oracle_id: Option<String>,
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
    pub desired_quantity: i64,
    pub preferred_language: Option<String>,
    pub preferred_finish: Option<String>,
    pub condition_target: Option<String>,
    pub estimated_price_eur: Option<i64>,
    pub estimated_price_usd: Option<i64>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateWishlistInput {
    pub desired_quantity: i64,
    pub preferred_language: Option<String>,
    pub preferred_finish: Option<String>,
    pub condition_target: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
pub struct SetOwnershipSummary {
    pub set_code: String,
    pub total_cards: u32,
    pub owned_unique: u32,
    pub owned_total_quantity: i64,
    /// scryfall_id -> total owned copies in inventory
    pub owned_counts: HashMap<String, i64>,
    /// scryfall_id -> WishlistSummaryItem (wishlist_id, desired_quantity)
    pub wishlist_items: HashMap<String, WishlistSummaryItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WishlistSummaryItem {
    pub wishlist_id: String,
    pub desired_quantity: i64,
}
