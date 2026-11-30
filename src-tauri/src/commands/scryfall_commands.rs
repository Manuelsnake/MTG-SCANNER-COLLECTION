use std::sync::Arc;
use tauri::State;

use crate::error::AppResult;
use crate::scryfall::models::{ScryfallCard, ScryfallSearchResult};
use crate::scryfall::{
    with_scryfall_priority, with_search_token, CardIdentificationService, ScryfallCoordinator,
    ScryfallPriority, ScryfallRateLimitStatus,
};

#[tauri::command]
pub async fn get_scryfall_rate_limit_status() -> AppResult<ScryfallRateLimitStatus> {
    Ok(ScryfallCoordinator::global().status().await)
}

#[tauri::command]
pub async fn scryfall_card_details(
    id: String,
    service: State<'_, Arc<CardIdentificationService>>,
) -> AppResult<ScryfallSearchResult> {
    with_scryfall_priority(ScryfallPriority::Interactive, async {
        Ok(service.card_by_id(&id, true).await?.to_search_result())
    })
    .await
}

#[tauri::command]
pub async fn scryfall_autocomplete(
    query: String,
    service: State<'_, Arc<CardIdentificationService>>,
) -> AppResult<Vec<String>> {
    let coordinator = ScryfallCoordinator::global();
    let token = coordinator.next_search_token("autocomplete").await;
    with_scryfall_priority(
        ScryfallPriority::Interactive,
        with_search_token(token, service.autocomplete(&query)),
    )
    .await
}

#[tauri::command]
pub async fn scryfall_search(
    query: String,
    page: Option<u32>,
    lang: Option<String>,
    order: Option<String>,
    dir: Option<String>,
    unique: Option<String>,
    service: State<'_, Arc<CardIdentificationService>>,
) -> AppResult<Vec<ScryfallSearchResult>> {
    let page_num = page.unwrap_or(1);
    let fut = service.search_cards_advanced(
        &query,
        page_num,
        lang.as_deref(),
        order.as_deref(),
        dir.as_deref(),
        unique.as_deref(),
    );
    if page_num <= 1 {
        let token = ScryfallCoordinator::global()
            .next_search_token("manual_search")
            .await;
        with_scryfall_priority(
            ScryfallPriority::Interactive,
            with_search_token(token, fut),
        )
        .await
    } else {
        with_scryfall_priority(ScryfallPriority::Interactive, fut).await
    }
}

#[tauri::command]
pub async fn scryfall_get_printings(
    oracle_id: String,
    prints_search_uri: Option<String>,
    service: State<'_, Arc<CardIdentificationService>>,
) -> AppResult<Vec<ScryfallSearchResult>> {
    with_scryfall_priority(
        ScryfallPriority::Interactive,
        service.get_printings_using_uri(&oracle_id, prints_search_uri.as_deref()),
    )
    .await
}

#[tauri::command]
pub async fn scryfall_get_printings_by_name(
    card_name: String,
    service: State<'_, Arc<CardIdentificationService>>,
) -> AppResult<Vec<ScryfallSearchResult>> {
    with_scryfall_priority(
        ScryfallPriority::Interactive,
        service.get_printings_by_name(&card_name),
    )
    .await
}

#[tauri::command]
pub async fn scryfall_get_card(
    set_code: String,
    collector_number: String,
    lang: Option<String>,
    service: State<'_, Arc<CardIdentificationService>>,
) -> AppResult<ScryfallCard> {
    with_scryfall_priority(
        ScryfallPriority::Interactive,
        service.identify_by_set_and_number_lang(&set_code, &collector_number, lang.as_deref()),
    )
    .await
}
