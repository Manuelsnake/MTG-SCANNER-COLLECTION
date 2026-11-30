use std::sync::Arc;
use tauri::State;

use crate::db::Database;
use crate::error::AppResult;
use crate::models::{
    AddManualCardInput, AddScryfallCardInput, InventoryFilterInput, InventoryItemDetail,
};

#[derive(serde::Serialize)]
pub struct InventoryPlacement {
    collections: Vec<String>,
    boxes: Vec<(String, i64)>,
    unassigned: i64,
}

#[tauri::command]
pub fn inventory_placement(
    id: String,
    db: State<'_, Arc<Database>>,
) -> AppResult<InventoryPlacement> {
    let connection = db.get_conn();
    let connection = connection.lock().unwrap();
    let quantity: i64 = connection.query_row(
        "SELECT quantity FROM inventory_items WHERE id = ?1",
        [&id],
        |row| row.get(0),
    )?;
    let mut statement = connection.prepare(
        "SELECT c.name FROM collections c JOIN collection_items ci ON ci.collection_id = c.id
         WHERE ci.inventory_item_id = ?1 ORDER BY c.name COLLATE NOCASE",
    )?;
    let collections = statement
        .query_map([&id], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    let mut statement = connection.prepare(
        "SELECT l.name, a.quantity FROM storage_allocations a JOIN locations l ON l.id = a.location_id
         WHERE a.inventory_item_id = ?1 ORDER BY l.name COLLATE NOCASE",
    )?;
    let boxes: Vec<(String, i64)> = statement
        .query_map([&id], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let unassigned = quantity - boxes.iter().map(|(_, quantity)| quantity).sum::<i64>();
    Ok(InventoryPlacement {
        collections,
        boxes,
        unassigned,
    })
}

#[tauri::command]
pub async fn refresh_inventory_prices(
    db: State<'_, Arc<Database>>,
    service: State<'_, Arc<crate::scryfall::CardIdentificationService>>,
) -> AppResult<usize> {
    let printings = {
        let connection = db.get_conn();
        let connection = connection.lock().unwrap();
        let mut statement = connection.prepare(
            "SELECT DISTINCT LOWER(p.set_code), p.collector_number FROM printings p
             JOIN inventory_items i ON i.printing_id = p.id
             WHERE LENGTH(p.set_code) BETWEEN 1 AND 12 AND LENGTH(p.collector_number) BETWEEN 1 AND 24
               AND p.set_code NOT GLOB '*[^A-Za-z0-9]*'",
        )?;
        let rows = statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    service.refresh_market_prices(printings).await
}

#[tauri::command]
pub fn add_manual_card(
    input: AddManualCardInput,
    db: State<'_, Arc<Database>>,
) -> AppResult<InventoryItemDetail> {
    db.add_manual_card(input)
}

#[tauri::command]
pub fn add_card_from_scryfall(
    input: AddScryfallCardInput,
    db: State<'_, Arc<Database>>,
) -> AppResult<InventoryItemDetail> {
    db.add_card_from_scryfall(input)
}

#[tauri::command]
pub fn change_inventory_printing(
    id: String,
    expected_printing_id: String,
    input: AddScryfallCardInput,
    db: State<'_, Arc<Database>>,
) -> AppResult<()> {
    db.change_inventory_printing(&id, &expected_printing_id, input)
}

#[tauri::command]
pub fn get_inventory_items(
    search: Option<String>,
    collection_id: Option<String>,
    db: State<'_, Arc<Database>>,
) -> AppResult<Vec<InventoryItemDetail>> {
    db.get_inventory_items(search.as_deref(), collection_id.as_deref())
}

#[tauri::command]
pub fn search_inventory_advanced(
    filter: InventoryFilterInput,
    db: State<'_, Arc<Database>>,
) -> AppResult<Vec<InventoryItemDetail>> {
    db.search_inventory_advanced(&filter)
}

#[tauri::command]
pub fn update_inventory_quantity(
    id: String,
    delta_or_set: i64,
    is_absolute: bool,
    db: State<'_, Arc<Database>>,
) -> AppResult<i64> {
    db.update_inventory_quantity(&id, delta_or_set, is_absolute)
}

#[tauri::command]
pub fn delete_inventory_item(id: String, db: State<'_, Arc<Database>>) -> AppResult<()> {
    db.delete_inventory_item(&id)
}

#[tauri::command]
pub async fn heal_inventory_images(
    db: State<'_, Arc<Database>>,
    service: State<'_, Arc<crate::scryfall::CardIdentificationService>>,
    cache: State<'_, Arc<crate::image_cache::ImageCacheManager>>,
) -> AppResult<u32> {
    // 1. Fast path: auto-heal anything already present in local SQLite scryfall_cache
    let cached_healed = db.backfill_inventory_metadata_from_cache()?;

    // 2. Identify remaining unhealed printings in inventory
    let unhealed = db.get_unhealed_printings()?;
    if unhealed.is_empty() {
        return Ok(cached_healed);
    }

    let mut newly_healed = 0;
    for (printing_id, set_code, collector_number, lang) in unhealed {
        let lang_opt = if lang.is_empty() || lang == "en" {
            None
        } else {
            Some(lang.as_str())
        };

        match service
            .identify_by_set_and_number_lang(&set_code, &collector_number, lang_opt)
            .await
        {
            Ok(card) => {
                if let Err(e) = db.update_printing_with_scryfall(&printing_id, &card) {
                    log::warn!("Failed to update printing {printing_id} during heal: {e}");
                    continue;
                }
                newly_healed += 1;

                // Pre-download image into cache
                if let Some(url) = card.get_image_url("normal") {
                    let _ = cache.download_and_cache(&card.id, &url, "normal").await;
                }
                if let Some(url) = card.get_image_url("small") {
                    let _ = cache.download_and_cache(&card.id, &url, "small").await;
                }
            }
            Err(err @ crate::error::AppError::RateLimit(_)) => {
                log::warn!("Stopping inventory image heal due to Scryfall rate limit: {err}");
                if newly_healed > 0 {
                    return Ok(cached_healed + newly_healed);
                }
                return Err(err);
            }
            Err(e) => {
                log::warn!(
                    "Could not identify card {set_code} #{collector_number} during heal: {e}"
                );
            }
        }
    }

    Ok(cached_healed + newly_healed)
}

#[tauri::command]
pub fn get_card_availability(
    inventory_item_id: String,
    db: State<'_, Arc<Database>>,
) -> AppResult<crate::models::CardAvailabilityDetail> {
    db.get_card_availability(&inventory_item_id)
}

#[tauri::command]
pub fn get_availability_by_printing(
    printing_id: String,
    db: State<'_, Arc<Database>>,
) -> AppResult<Vec<crate::models::CardAvailabilityDetail>> {
    db.get_availability_by_printing(&printing_id)
}

#[tauri::command]
pub fn get_availability_by_scryfall_id(
    scryfall_id: String,
    db: State<'_, Arc<Database>>,
) -> AppResult<Vec<crate::models::CardAvailabilityDetail>> {
    db.get_availability_by_scryfall_id(&scryfall_id)
}

#[tauri::command]
pub fn create_card_assignment(
    input: crate::models::CreateAssignmentInput,
    db: State<'_, Arc<Database>>,
) -> AppResult<crate::models::CardAvailabilityDetail> {
    db.create_card_assignment(input)
}

#[tauri::command]
pub fn return_card_assignment(
    input: crate::models::ReturnAssignmentInput,
    db: State<'_, Arc<Database>>,
) -> AppResult<crate::models::CardAvailabilityDetail> {
    db.return_card_assignment(input)
}
