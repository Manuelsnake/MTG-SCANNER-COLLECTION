use std::{collections::HashMap, sync::Arc, time::Duration};

use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;

use crate::{
    db::Database,
    error::{AppError, AppResult},
    models::AddScryfallCardInput,
    scryfall::{models::ScryfallSearchResult, CardIdentificationService},
};

#[tauri::command]
pub async fn resolve_collection_card(
    id: String,
    set: String,
    number: String,
    name: String,
    lang: Option<String>,
    service: State<'_, Arc<CardIdentificationService>>,
) -> AppResult<(&'static str, Vec<ScryfallSearchResult>)> {
    if [&id, &set, &number, &name].iter().any(|s| s.len() > 300)
        || lang
            .as_ref()
            .is_some_and(|s| s.len() > 5 || !s.bytes().all(|b| b.is_ascii_lowercase()))
    {
        return Err(AppError::Validation("Dati carta non validi".into()));
    }
    service
        .collection_card_candidates(
            id.trim(),
            set.trim(),
            number.trim(),
            name.trim(),
            lang.as_deref(),
        )
        .await
}

#[tauri::command]
pub async fn save_csv_import(
    receipt: String,
    cards: Vec<AddScryfallCardInput>,
    db: State<'_, Arc<Database>>,
) -> AppResult<usize> {
    let db = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || db.import_scryfall_cards(&receipt, cards))
        .await
        .map_err(|err| AppError::Internal(err.to_string()))?
}

#[derive(Serialize, Deserialize)]
pub struct DeckEntry {
    name: String,
    oracle_id: Option<String>,
    quantity: u32,
    commander: bool,
    #[serde(flatten)]
    extra: HashMap<String, serde_json::Value>,
}

#[derive(Serialize, Deserialize)]
pub struct Deck {
    id: String,
    name: String,
    cards: Vec<DeckEntry>,
    #[serde(default)]
    format: Option<String>,
    #[serde(default)]
    cover: Option<String>,
    #[serde(default)]
    display_language: Option<String>,
}

#[tauri::command]
pub fn list_decks(db: State<'_, Arc<Database>>) -> AppResult<Vec<Deck>> {
    let db = db.get_conn();
    let conn = db.lock().unwrap();
    let mut stmt =
        conn.prepare("SELECT id, name, cards_json FROM decks ORDER BY updated_at DESC, id")?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get(0)?, row.get(1)?, row.get::<_, String>(2)?))
    })?;
    let mut decks = Vec::new();
    for row in rows {
        let (id, name, json) = row?;
        let value: serde_json::Value =
            serde_json::from_str(&json).map_err(|err| AppError::Internal(err.to_string()))?;
        let cards = serde_json::from_value(if value.is_array() {
            value.clone()
        } else {
            value["cards"].clone()
        })
        .map_err(|err| AppError::Internal(err.to_string()))?;
        let format = value
            .get("format")
            .and_then(|f| f.as_str())
            .map(str::to_owned);
        let cover = value
            .get("cover")
            .and_then(|value| value.as_str())
            .map(str::to_owned);
        let display_language = value
            .get("display_language")
            .and_then(|value| value.as_str())
            .map(str::to_owned);
        decks.push(Deck {
            id,
            name,
            cards,
            format,
            cover,
            display_language,
        });
    }
    Ok(decks)
}

#[tauri::command]
pub fn save_deck(mut deck: Deck, db: State<'_, Arc<Database>>) -> AppResult<Deck> {
    deck.name = deck.name.trim().to_owned();
    if Uuid::parse_str(&deck.id).is_err()
        || deck.name.is_empty()
        || deck.name.len() > 240
        || !valid_deck_entries(&deck.cards)
    {
        return Err(AppError::Validation(
            "Nome o contenuto del mazzo non valido".into(),
        ));
    }
    let json = serde_json::to_string(&serde_json::json!({ "cards": deck.cards, "format": deck.format, "cover": deck.cover, "display_language": deck.display_language }))
        .map_err(|err| AppError::Internal(err.to_string()))?;
    db.get_conn().lock().unwrap().execute(
        "INSERT INTO decks(id, name, cards_json, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, cards_json=excluded.cards_json, updated_at=excluded.updated_at",
        params![deck.id, deck.name, json, Utc::now().to_rfc3339()],
    )?;
    Ok(deck)
}

#[tauri::command]
pub fn delete_deck(id: String, db: State<'_, Arc<Database>>) -> AppResult<bool> {
    if Uuid::parse_str(&id).is_err() {
        return Err(AppError::Validation("ID mazzo non valido".into()));
    }
    let affected = db
        .get_conn()
        .lock()
        .unwrap()
        .execute("DELETE FROM decks WHERE id = ?1", params![id])?;
    Ok(affected > 0)
}

#[tauri::command]
pub fn deck_cached_cards(
    names: Vec<String>,
    printing_ids: Option<Vec<String>>,
    language: Option<String>,
    db: State<'_, Arc<Database>>,
) -> AppResult<Vec<ScryfallSearchResult>> {
    let printing_ids = printing_ids.unwrap_or_default();
    if names.len() > 500 || printing_ids.len() > 500 {
        return Err(AppError::Validation("Mazzo troppo grande".into()));
    }
    let db = db.get_conn();
    let conn = db.lock().unwrap();
    get_deck_cached_cards(&conn, &names, &printing_ids, language.as_deref())
}

pub fn get_deck_cached_cards(
    conn: &rusqlite::Connection,
    names: &[String],
    printing_ids: &[String],
    language: Option<&str>,
) -> AppResult<Vec<ScryfallSearchResult>> {
    let mut cards = Vec::new();
    let mut seen_scryfall_ids = std::collections::HashSet::new();

    // 1. Batch retrieval for printing_ids in chunks of 100
    for chunk in printing_ids.chunks(100) {
        let placeholders = chunk.iter().map(|_| "?").collect::<Vec<_>>().join(",");
        let sql = format!("SELECT scryfall_id, raw_json FROM scryfall_cache WHERE scryfall_id IN ({placeholders})");
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(chunk), |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        for row in rows.flatten() {
            let (id, raw_json) = row;
            if seen_scryfall_ids.insert(id) {
                if let Ok(card) =
                    serde_json::from_str::<crate::scryfall::models::ScryfallCard>(&raw_json)
                {
                    cards.push(card.to_search_result());
                }
            }
        }
    }

    // 2. Optimized retrieval for names without N*175 serde deserializations
    if !names.is_empty() {
        let req_lang = language
            .map(|l| l.trim().to_lowercase())
            .filter(|l| !l.is_empty());
        let wants_non_en_lang = req_lang.as_deref().is_some_and(|l| l != "en");

        let mut stmt_lang = if wants_non_en_lang {
            Some(conn.prepare(
                "SELECT scryfall_id, raw_json FROM scryfall_cache
                 WHERE (name_normalized = ?1 OR printed_name_normalized = ?1) AND lang = ?2
                 ORDER BY released_at DESC, scryfall_id LIMIT 1",
            )?)
        } else {
            None
        };

        let mut stmt_fallback = conn.prepare(
            "SELECT scryfall_id, raw_json FROM scryfall_cache
             WHERE (name_normalized = ?1 OR printed_name_normalized = ?1)
             ORDER BY (lang = 'en') DESC, released_at DESC, scryfall_id LIMIT 1",
        )?;

        for name in names {
            let normalized = name.trim().to_lowercase();
            if normalized.is_empty() {
                continue;
            }

            // A) If a specific non-English language is requested, find the newest matching card
            if let (Some(l), Some(stmt)) = (req_lang.as_deref(), stmt_lang.as_mut()) {
                let match_lang: Option<(String, String)> = stmt
                    .query_row(params![normalized, l], |r| Ok((r.get(0)?, r.get(1)?)))
                    .optional()?;
                if let Some((id, raw_json)) = match_lang {
                    if seen_scryfall_ids.insert(id) {
                        if let Ok(card) =
                            serde_json::from_str::<crate::scryfall::models::ScryfallCard>(&raw_json)
                        {
                            cards.push(card.to_search_result());
                        }
                    }
                }
            }

            // B) Find English (or first available if no English exists)
            let match_fallback: Option<(String, String)> = stmt_fallback
                .query_row(params![normalized], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()?;
            if let Some((id, raw_json)) = match_fallback {
                if seen_scryfall_ids.insert(id) {
                    if let Ok(card) =
                        serde_json::from_str::<crate::scryfall::models::ScryfallCard>(&raw_json)
                    {
                        cards.push(card.to_search_result());
                    }
                }
            }
        }
    }

    Ok(cards)
}

#[tauri::command]
pub async fn deck_format_cards(
    cards: Vec<DeckEntry>,
    service: State<'_, Arc<CardIdentificationService>>,
) -> AppResult<Vec<ScryfallSearchResult>> {
    if !valid_deck_entries(&cards) {
        return Err(AppError::Validation("Voci del mazzo non valide".into()));
    }
    let mut seen = std::collections::HashSet::new();
    let identifiers = cards
        .into_iter()
        .filter_map(|entry| {
            let id = entry
                .oracle_id
                .as_deref()
                .and_then(|id| Uuid::parse_str(id).ok());
            let identifier = if let Some(id) = id {
                serde_json::json!({"oracle_id": id.to_string()})
            } else if let Some(id) = entry
                .extra
                .get("scryfall_id")
                .and_then(|value| value.as_str())
                .and_then(|id| Uuid::parse_str(id).ok())
            {
                serde_json::json!({"id": id.to_string()})
            } else {
                serde_json::json!({"name": entry.name})
            };
            seen.insert(identifier.to_string()).then_some(identifier)
        })
        .collect();
    service.fetch_deck_rules(identifiers).await
}

#[tauri::command]
pub async fn deck_fetch_card(
    name: String,
    printing_id: Option<String>,
    language: Option<String>,
    service: State<'_, Arc<CardIdentificationService>>,
) -> AppResult<ScryfallSearchResult> {
    let trimmed_name = name.trim();
    if trimmed_name.is_empty() || trimmed_name.len() > 300 {
        return Err(AppError::Validation("Nome carta non valido".into()));
    }

    // 1. If printing_id is provided and valid, try fetching by printing ID
    if let Some(ref id) = printing_id {
        if Uuid::parse_str(id).is_ok() {
            match service.card_by_id(id, false).await {
                Ok(card) => return Ok(card.to_search_result()),
                Err(err @ AppError::RateLimit(_)) => return Err(err),
                Err(_) => {}
            }
        }
    }

    // 2. If non-English language requested, try localized printing first
    let lang = language.as_deref().unwrap_or("en");
    if ["it", "fr", "de", "es", "pt", "ja", "ko", "ru", "zhs", "zht"].contains(&lang)
        && lang != "en"
    {
        let query = format!("!\"{}\" game:paper", trimmed_name.replace('"', ""));
        match service.search_cards(&query, 1, Some(lang)).await {
            Ok(results) => {
                if let Some(matched) = results.into_iter().find(|card| card.lang == lang) {
                    return Ok(matched);
                }
            }
            Err(err @ AppError::RateLimit(_)) => return Err(err),
            Err(_) => {}
        }
    }

    // 3. Fallback: exact English Oracle identification
    match service.identify_by_name(trimmed_name, true).await {
        Ok(card) => return Ok(card.to_search_result()),
        Err(err @ AppError::RateLimit(_)) => return Err(err),
        Err(_) => {}
    }

    // 4. Fallback: fuzzy English Oracle identification
    match service.identify_by_name(trimmed_name, false).await {
        Ok(card) => return Ok(card.to_search_result()),
        Err(err @ AppError::RateLimit(_)) => return Err(err),
        Err(_) => {}
    }

    // 5. Fallback: general query search with game:paper
    let query = format!("\"{}\" game:paper", trimmed_name.replace('"', ""));
    match service.search_cards(&query, 1, None).await {
        Ok(results) => {
            if let Some(first) = results.into_iter().next() {
                return Ok(first);
            }
        }
        Err(err @ AppError::RateLimit(_)) => return Err(err),
        Err(_) => {}
    }

    Err(AppError::NotFound(format!(
        "Carta non trovata: {trimmed_name}"
    )))
}

fn valid_deck_entries(cards: &[DeckEntry]) -> bool {
    cards.len() <= 500
        && cards.iter().all(|c| {
            !c.name.trim().is_empty()
                && c.name.len() <= 300
                && !c.name.contains(['\r', '\n'])
                && (1..=999).contains(&c.quantity)
                && (!c.commander || c.quantity == 1)
                && c.oracle_id
                    .as_ref()
                    .is_none_or(|id| Uuid::parse_str(id).is_ok())
        })
}

#[derive(Serialize, Deserialize)]
pub struct GameChanger {
    oracle_id: Option<String>,
    name: String,
}

#[derive(Serialize)]
pub struct GameChangerList {
    cards: Vec<GameChanger>,
    fetched_at: i64,
    stale: bool,
}

#[tauri::command]
pub async fn commander_game_changers(
    service: State<'_, Arc<CardIdentificationService>>,
    db: State<'_, Arc<Database>>,
) -> AppResult<GameChangerList> {
    let db = db.get_conn();
    let stored: Option<(String, i64)> = db
        .lock()
        .unwrap()
        .query_row(
            "SELECT data_json, fetched_at FROM commander_game_changers WHERE singleton=1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let now = Utc::now().timestamp();
    let cached = stored.and_then(|(json, fetched_at)| {
        let cards: Vec<GameChanger> = serde_json::from_str(&json).ok()?;
        let stale = now.saturating_sub(fetched_at) >= 86_400;
        Some(GameChangerList {
            cards,
            fetched_at,
            stale,
        })
    });
    if let Some(list) = cached.as_ref().filter(|list| !list.stale) {
        return Ok(GameChangerList {
            cards: list
                .cards
                .iter()
                .map(|c| GameChanger {
                    name: c.name.clone(),
                    oracle_id: c.oracle_id.clone(),
                })
                .collect(),
            fetched_at: list.fetched_at,
            stale: false,
        });
    }
    let fresh = service.search_game_changers().await;
    match fresh {
        Ok(result) => {
            let cards = result
                .into_iter()
                .map(|card| GameChanger {
                    name: card.name,
                    oracle_id: card.oracle_id,
                })
                .collect::<Vec<_>>();
            let data =
                serde_json::to_string(&cards).map_err(|err| AppError::Internal(err.to_string()))?;
            db.lock().unwrap().execute(
                "INSERT INTO commander_game_changers(singleton, data_json, fetched_at) VALUES (1, ?1, ?2)
                 ON CONFLICT(singleton) DO UPDATE SET data_json=excluded.data_json, fetched_at=excluded.fetched_at",
                params![data, now],
            )?;
            Ok(GameChangerList {
                cards,
                fetched_at: now,
                stale: false,
            })
        }
        Err(error) => cached.ok_or(error),
    }
}

#[derive(Deserialize)]
struct SpellbookResponse {
    next: Option<String>,
    results: SpellbookResults,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpellbookResults {
    included: Vec<SpellbookVariant>,
    almost_included: Vec<SpellbookVariant>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpellbookVariant {
    id: String,
    uses: Vec<SpellbookUse>,
    produces: Vec<SpellbookEffect>,
    #[serde(default)]
    description: String,
    #[serde(default)]
    mana_needed: String,
    #[serde(default)]
    easy_prerequisites: String,
    #[serde(default)]
    notable_prerequisites: String,
    #[serde(default)]
    notes: String,
    #[serde(default)]
    requires: Vec<SpellbookRequirement>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpellbookUse {
    card: SpellbookNamed,
    quantity: u32,
    #[serde(default)]
    zone_locations: Vec<String>,
    #[serde(default)]
    battlefield_card_state: String,
    #[serde(default)]
    exile_card_state: String,
    #[serde(default)]
    library_card_state: String,
    #[serde(default)]
    graveyard_card_state: String,
    #[serde(default)]
    must_be_commander: bool,
}

#[derive(Deserialize)]
struct SpellbookRequirement {
    template: SpellbookNamed,
    quantity: u32,
}

#[derive(Deserialize)]
struct SpellbookNamed {
    name: String,
}

#[derive(Deserialize)]
struct SpellbookEffect {
    feature: SpellbookNamed,
}

#[derive(Serialize)]
struct ComboPiece {
    name: String,
    quantity: u32,
    missing_quantity: u32,
    zones: Vec<String>,
    battlefield_state: String,
    exile_state: String,
    library_state: String,
    graveyard_state: String,
    must_be_commander: bool,
}

#[derive(Serialize)]
pub struct ComboMatch {
    id: String,
    cards: Vec<String>,
    missing: Vec<String>,
    effects: Vec<String>,
    pieces: Vec<ComboPiece>,
    description: String,
    mana_needed: String,
    easy_prerequisites: String,
    notable_prerequisites: String,
    notes: String,
    requirements: Vec<String>,
}

#[derive(Serialize)]
pub struct ComboPage {
    included: Vec<ComboMatch>,
    almost: Vec<ComboMatch>,
    has_more: bool,
}

fn map_spellbook_variant(variant: SpellbookVariant, owned: &HashMap<String, u32>) -> ComboMatch {
    let pieces: Vec<_> = variant
        .uses
        .into_iter()
        .map(|piece| {
            let count = owned
                .get(&piece.card.name.trim().to_lowercase())
                .copied()
                .unwrap_or(0);
            ComboPiece {
                missing_quantity: piece.quantity.saturating_sub(count),
                name: piece.card.name,
                quantity: piece.quantity,
                zones: piece.zone_locations,
                battlefield_state: piece.battlefield_card_state,
                exile_state: piece.exile_card_state,
                library_state: piece.library_card_state,
                graveyard_state: piece.graveyard_card_state,
                must_be_commander: piece.must_be_commander,
            }
        })
        .collect();
    ComboMatch {
        id: variant.id,
        cards: pieces.iter().map(|piece| piece.name.clone()).collect(),
        missing: pieces
            .iter()
            .filter(|piece| piece.missing_quantity > 0)
            .map(|piece| format!("{}× {}", piece.missing_quantity, piece.name))
            .collect(),
        effects: variant
            .produces
            .into_iter()
            .map(|result| result.feature.name)
            .collect(),
        pieces,
        description: variant.description,
        mana_needed: variant.mana_needed,
        easy_prerequisites: variant.easy_prerequisites,
        notable_prerequisites: variant.notable_prerequisites,
        notes: variant.notes,
        requirements: variant
            .requires
            .into_iter()
            .map(|piece| format!("{}× {}", piece.quantity, piece.template.name))
            .collect(),
    }
}

#[tauri::command]
pub async fn commander_combos(cards: Vec<DeckEntry>, offset: u32) -> AppResult<ComboPage> {
    if cards.is_empty() || !valid_deck_entries(&cards) || offset > 10_000 {
        return Err(AppError::Validation(
            "Il mazzo è vuoto o contiene dati non validi".into(),
        ));
    }
    let entries = |commander| {
        cards
            .iter()
            .filter(|c| c.commander == commander)
            .map(|c| serde_json::json!({"card": c.name, "quantity": c.quantity}))
            .collect::<Vec<_>>()
    };
    let payload = serde_json::json!({"main": entries(false), "commanders": entries(true)});
    let client = reqwest::Client::builder()
        .user_agent("ManaTeca/0.1.0")
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|err| AppError::Network(err.to_string()))?;
    let response: SpellbookResponse = client
        .post("https://backend.commanderspellbook.com/find-my-combos")
        .query(&[("limit", 25), ("offset", offset)])
        .json(&payload)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|err| AppError::Network(format!("Commander Spellbook: {err}")))?
        .json()
        .await
        .map_err(|err| AppError::Network(format!("Commander Spellbook: {err}")))?;

    let mut owned = HashMap::<String, u32>::new();
    for card in &cards {
        *owned.entry(card.name.trim().to_lowercase()).or_default() += card.quantity;
    }
    let map = |variant| map_spellbook_variant(variant, &owned);
    Ok(ComboPage {
        included: response.results.included.into_iter().map(map).collect(),
        almost: response
            .results
            .almost_included
            .into_iter()
            .map(map)
            .collect(),
        has_more: response.next.is_some(),
    })
}

#[derive(Debug, Clone, Deserialize)]
pub struct PrintLangLookupItem {
    pub name: String,
    #[serde(default)]
    pub oracle_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PrintLangLookupOutcome {
    pub name: String,
    pub requested_lang: String,
    pub found: bool,
    pub official_print_missing: bool,
    pub card: Option<ScryfallSearchResult>,
}

#[tauri::command]
pub async fn deck_print_resolve_lang_batch(
    items: Vec<PrintLangLookupItem>,
    target_lang: String,
    db: State<'_, Arc<Database>>,
    service: State<'_, Arc<CardIdentificationService>>,
) -> AppResult<Vec<PrintLangLookupOutcome>> {
    let lang = target_lang.trim().to_lowercase();
    if lang.len() > 5 || !lang.bytes().all(|b| b.is_ascii_lowercase()) || lang.is_empty() {
        return Err(AppError::Validation("Codice lingua non valido".into()));
    }
    if items.len() > 250 {
        return Err(AppError::Validation(
            "Massimo 250 carte per risoluzione batch".into(),
        ));
    }

    let mut resolved_map: HashMap<String, ScryfallSearchResult> = HashMap::new();
    let mut missing_items: Vec<PrintLangLookupItem> = Vec::new();

    {
        let conn_arc = db.get_conn();
        let conn = conn_arc.lock().unwrap();
        for item in &items {
            let key = item.name.trim().to_lowercase();
            if key.is_empty() || resolved_map.contains_key(&key) {
                continue;
            }
            let candidates =
                crate::scryfall::cache::ScryfallCache::exact_name_candidates(&conn, &item.name)
                    .unwrap_or_default();
            if let Some(hit) = candidates.into_iter().find(|c| {
                c.lang
                    .as_deref()
                    .is_some_and(|l| l.eq_ignore_ascii_case(&lang))
            }) {
                resolved_map.insert(key, hit.to_search_result());
                continue;
            }
            missing_items.push(item.clone());
        }
    }

    // Batch query by oracle_id (up to 16 per request, honoring ScryfallCoordinator rate limits)
    let mut with_oid: Vec<PrintLangLookupItem> = Vec::new();
    let mut without_oid: Vec<PrintLangLookupItem> = Vec::new();
    for item in missing_items {
        if item
            .oracle_id
            .as_deref()
            .is_some_and(|id| Uuid::parse_str(id.trim()).is_ok())
        {
            with_oid.push(item);
        } else {
            without_oid.push(item);
        }
    }

    for chunk in with_oid.chunks(16) {
        let query_ors: Vec<String> = chunk
            .iter()
            .filter_map(|it| {
                it.oracle_id
                    .as_deref()
                    .map(|oid| format!("oracleid:{}", oid.trim()))
            })
            .collect();
        if query_ors.is_empty() {
            continue;
        }
        let q = format!("({}) game:paper lang:{}", query_ors.join(" OR "), lang);
        match service.search_cards(&q, 1, Some(&lang)).await {
            Ok(results) => {
                for card in results {
                    if card.lang.eq_ignore_ascii_case(&lang) {
                        resolved_map.insert(card.name.trim().to_lowercase(), card);
                    }
                }
            }
            Err(err @ AppError::RateLimit(_)) => return Err(err),
            Err(_) => {}
        }
    }

    for chunk in without_oid.chunks(8) {
        let query_ors: Vec<String> = chunk
            .iter()
            .map(|it| {
                let front = it.name.split(" // ").next().unwrap_or(&it.name).trim();
                format!("!\"{}\"", front.replace('"', ""))
            })
            .collect();
        if query_ors.is_empty() {
            continue;
        }
        let q = format!("({}) game:paper lang:{}", query_ors.join(" OR "), lang);
        match service.search_cards(&q, 1, Some(&lang)).await {
            Ok(results) => {
                for card in results {
                    if card.lang.eq_ignore_ascii_case(&lang) {
                        resolved_map.insert(card.name.trim().to_lowercase(), card);
                    }
                }
            }
            Err(err @ AppError::RateLimit(_)) => return Err(err),
            Err(_) => {}
        }
    }

    let out = items
        .into_iter()
        .map(|it| {
            let clean_key = it.name.trim().to_lowercase();
            let front_key = it
                .name
                .split(" // ")
                .next()
                .unwrap_or(&it.name)
                .trim()
                .to_lowercase();
            let hit = resolved_map
                .get(&clean_key)
                .or_else(|| resolved_map.get(&front_key))
                .or_else(|| {
                    resolved_map.values().find(|c| {
                        it.oracle_id.as_deref().is_some_and(|oid| {
                            c.oracle_id
                                .as_deref()
                                .is_some_and(|c_oid| c_oid.eq_ignore_ascii_case(oid))
                        })
                    })
                })
                .cloned();
            PrintLangLookupOutcome {
                name: it.name,
                requested_lang: lang.clone(),
                found: hit.is_some(),
                official_print_missing: hit.is_none(),
                card: hit,
            }
        })
        .collect();

    Ok(out)
}

#[cfg(test)]
mod combo_detail_tests {
    use super::*;

    #[test]
    fn live_spellbook_variant_keeps_steps_prerequisites_and_initial_states() {
        let variant: SpellbookVariant = serde_json::from_str(include_str!(
            "../../tests/fixtures/spellbook-nuka-manufactor-ironworks.json"
        ))
        .unwrap();
        let owned = variant
            .uses
            .iter()
            .map(|piece| (piece.card.name.to_lowercase(), 1))
            .collect();
        let result = map_spellbook_variant(variant, &owned);
        assert_eq!(result.description.lines().count(), 3);
        assert!(result
            .description
            .contains("sacrificing a Food, adding {C}{C}"));
        assert_eq!(
            result.notable_prerequisites,
            "You control at least one Food."
        );
        assert_eq!(result.pieces.len(), 3);
        assert!(result.pieces.iter().all(|piece| piece.zones == ["B"]));
        assert!(result.missing.is_empty());
        assert!(result
            .effects
            .contains(&"Infinite colorless mana".to_string()));
    }

    #[test]
    fn combo_missing_copies_are_numeric_and_details_can_be_absent() {
        let variant: SpellbookVariant = serde_json::from_value(serde_json::json!({
            "id": "example", "uses": [{"card":{"name":"Card"},"quantity":2}], "produces": []
        }))
        .unwrap();
        let result = map_spellbook_variant(variant, &HashMap::from([("card".to_string(), 1)]));
        assert_eq!(result.pieces[0].missing_quantity, 1);
        assert_eq!(result.missing, ["1× Card"]);
        assert!(result.description.is_empty());
    }
}
