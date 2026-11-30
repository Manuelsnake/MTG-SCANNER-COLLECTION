use std::sync::Arc;
use tauri::State;

use crate::db::Database;
use crate::error::AppResult;
use crate::models::{
    AddScryfallCardInput, AddWishlistInput, InventoryItemDetail, UpdateWishlistInput, WishlistItem,
    WishlistList,
};

#[tauri::command]
pub fn list_wishlists(db: State<'_, Arc<Database>>) -> AppResult<Vec<WishlistList>> {
    db.list_wishlists()
}

#[tauri::command]
pub fn save_wishlist(
    id: Option<String>,
    name: String,
    db: State<'_, Arc<Database>>,
) -> AppResult<WishlistList> {
    db.save_wishlist(id.as_deref(), &name)
}

#[tauri::command]
pub fn delete_wishlist(id: String, db: State<'_, Arc<Database>>) -> AppResult<()> {
    db.delete_wishlist(&id)
}

#[tauri::command]
pub fn get_wishlist(db: State<'_, Arc<Database>>) -> AppResult<Vec<WishlistItem>> {
    db.list_wishlist()
}

#[tauri::command]
pub fn add_to_wishlist(
    input: AddWishlistInput,
    list_id: Option<String>,
    db: State<'_, Arc<Database>>,
) -> AppResult<WishlistItem> {
    db.add_to_wishlist_list(input, list_id.as_deref())
}

#[tauri::command]
pub fn edit_wishlist_item(
    id: String,
    input: UpdateWishlistInput,
    db: State<'_, Arc<Database>>,
) -> AppResult<()> {
    db.edit_wishlist_item(&id, input)
}

#[tauri::command]
pub fn update_wishlist_item(
    id: String,
    quantity: i64,
    notes: Option<String>,
    db: State<'_, Arc<Database>>,
) -> AppResult<WishlistItem> {
    db.update_wishlist_item(&id, quantity, notes)
}

#[tauri::command]
pub fn delete_wishlist_item(id: String, db: State<'_, Arc<Database>>) -> AppResult<()> {
    db.delete_wishlist_item(&id)
}

#[tauri::command]
pub fn move_wishlist_to_inventory(
    wishlist_id: String,
    input: AddScryfallCardInput,
    db: State<'_, Arc<Database>>,
) -> AppResult<InventoryItemDetail> {
    db.move_wishlist_to_inventory(&wishlist_id, input)
}
