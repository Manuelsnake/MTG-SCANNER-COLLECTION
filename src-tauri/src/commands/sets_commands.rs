use std::sync::Arc;
use tauri::State;

use crate::db::Database;
use crate::error::AppResult;
use crate::models::SetOwnershipSummary;
use crate::scryfall::models::{ScryfallList, ScryfallSearchResult, ScryfallSet};
use crate::scryfall::CardIdentificationService;

#[tauri::command]
pub async fn get_scryfall_sets(
    force_refresh: Option<bool>,
    service: State<'_, Arc<CardIdentificationService>>,
) -> AppResult<Vec<ScryfallSet>> {
    service.get_sets(force_refresh.unwrap_or(false)).await
}

#[tauri::command]
pub async fn get_set_cards(
    set_code: String,
    page: Option<u32>,
    language: Option<String>,
    service: State<'_, Arc<CardIdentificationService>>,
) -> AppResult<ScryfallList<ScryfallSearchResult>> {
    service
        .get_set_cards(&set_code, page.unwrap_or(1), language.as_deref())
        .await
}

#[tauri::command]
pub fn get_set_ownership_summary(
    set_code: String,
    db: State<'_, Arc<Database>>,
) -> AppResult<SetOwnershipSummary> {
    db.get_set_ownership_summary(&set_code)
}
