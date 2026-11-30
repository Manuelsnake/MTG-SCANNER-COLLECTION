use std::sync::Arc;
use tauri::State;

use crate::db::Database;
use crate::error::AppResult;
use crate::models::{
    AllocatedCardDetail, BulkMoveInput, CreateBoxInput, MoveCopiesInput, StorageBoxSummary,
    UnassignedCardDetail, UpdateBoxInput,
};

#[tauri::command]
pub fn get_storage_boxes(db: State<'_, Arc<Database>>) -> AppResult<Vec<StorageBoxSummary>> {
    db.get_storage_boxes()
}

#[tauri::command]
pub fn create_storage_box(
    input: CreateBoxInput,
    db: State<'_, Arc<Database>>,
) -> AppResult<StorageBoxSummary> {
    db.create_storage_box(input)
}

#[tauri::command]
pub fn rename_storage_box(input: UpdateBoxInput, db: State<'_, Arc<Database>>) -> AppResult<()> {
    db.rename_storage_box(
        &input.id,
        &input.name,
        &input.location_type,
        input.description,
        input.color,
        input.max_capacity,
    )
}

#[tauri::command]
pub fn set_storage_box_image(
    id: String,
    image_data_url: String,
    db: State<'_, Arc<Database>>,
) -> AppResult<String> {
    db.set_storage_box_image(&id, &image_data_url)
}

#[tauri::command]
pub fn clear_storage_box_image(id: String, db: State<'_, Arc<Database>>) -> AppResult<()> {
    db.clear_storage_box_image(&id)
}

#[tauri::command]
pub fn delete_storage_box(
    id: String,
    destination_box_id: Option<String>,
    db: State<'_, Arc<Database>>,
) -> AppResult<()> {
    db.delete_storage_box(&id, destination_box_id)
}

#[tauri::command]
pub fn get_box_contents(
    box_id: String,
    db: State<'_, Arc<Database>>,
) -> AppResult<Vec<AllocatedCardDetail>> {
    db.get_box_contents(&box_id)
}

#[tauri::command]
pub fn get_unassigned_cards(db: State<'_, Arc<Database>>) -> AppResult<Vec<UnassignedCardDetail>> {
    db.get_unassigned_cards()
}

#[tauri::command]
pub fn move_copies(input: MoveCopiesInput, db: State<'_, Arc<Database>>) -> AppResult<()> {
    db.move_copies(input)
}

#[tauri::command]
pub fn bulk_move_storage(input: BulkMoveInput, db: State<'_, Arc<Database>>) -> AppResult<u32> {
    db.bulk_move_storage(input)
}
