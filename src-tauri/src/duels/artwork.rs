use std::sync::Arc;

use rusqlite::params;
use serde::Deserialize;
use tauri::State;

use crate::{
    db::Database,
    scryfall::{CardIdentificationService, ScryfallCard, ScryfallSearchResult},
};

use super::game::{Id, Result};

#[derive(Deserialize)]
pub struct Identity {
    set: String,
    number: String,
    name: String,
    oracle_id: Id,
}

#[tauri::command]
pub async fn duel_english_art(
    identity: Identity,
    exact: bool,
    local_only: bool,
    db: State<'_, Arc<Database>>,
    service: State<'_, Arc<CardIdentificationService>>,
) -> Result<Vec<ScryfallSearchResult>> {
    let set = identity.set.trim().to_ascii_lowercase();
    let number = identity.number.trim();
    let name = identity.name.trim();
    if set.is_empty()
        || set.len() > 12
        || !set.bytes().all(|byte| byte.is_ascii_alphanumeric())
        || number.is_empty()
        || number.len() > 32
        || number.chars().any(|ch| ch.is_control() || ch == '/')
        || name.is_empty()
        || name.len() > 300
    {
        return Err("Riferimento della carta non valido.".into());
    }
    let oracle_id = identity.oracle_id.to_string();
    let matches = |card: &ScryfallSearchResult| {
        card.oracle_id.as_deref() == Some(&oracle_id)
            && card.lang == "en"
            && (card.set_code.eq_ignore_ascii_case(&set) && card.collector_number == number)
                == exact
    };
    let cached = {
        let connection = db.get_conn();
        let connection = connection.lock().unwrap();
        let mut stmt = connection
            .prepare(
                "SELECT raw_json FROM scryfall_cache WHERE oracle_id = ?1 AND lang = 'en'
             AND ((LOWER(set_code) = ?2 AND collector_number = ?3) = ?4)
             ORDER BY released_at DESC, scryfall_id LIMIT 8",
            )
            .map_err(|_| "Cache immagini non disponibile.")?;
        let rows = stmt
            .query_map(params![oracle_id, set, number, exact], |row| {
                row.get::<_, String>(0)
            })
            .map_err(|_| "Cache immagini non disponibile.")?;
        rows.filter_map(std::result::Result::ok)
            .filter_map(|row| serde_json::from_str::<ScryfallCard>(&row).ok())
            .map(|card| card.to_search_result())
            .filter(&matches)
            .collect::<Vec<_>>()
    };
    if !cached.is_empty() || local_only {
        return Ok(cached);
    }
    let rows = if exact {
        service
            .identify_by_set_and_number_lang(&set, number, Some("en"))
            .await
            .ok()
            .map(|card| vec![card.to_search_result()])
            .unwrap_or_default()
    } else {
        let query = format!("!\"{}\" game:paper lang:en", name.replace(['"', '\\'], ""));
        service
            .search_cards_advanced(&query, 1, Some("en"), None, None, Some("prints"))
            .await
            .unwrap_or_default()
    };
    Ok(rows.into_iter().filter(matches).take(8).collect())
}
