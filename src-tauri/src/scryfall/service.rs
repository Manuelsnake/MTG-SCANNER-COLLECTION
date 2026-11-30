use std::sync::{Arc, Mutex};

use rusqlite::Connection;

use crate::error::{AppError, AppResult};
use crate::scryfall::cache::{ScryfallCache, DEFAULT_CACHE_TTL_DAYS};
use crate::scryfall::client::{ReqwestTransport, ScryfallClient, ScryfallTransport};
use crate::scryfall::models::{ScryfallCard, ScryfallList, ScryfallSearchResult, ScryfallSet};

pub struct CardIdentificationService<T: ScryfallTransport = ReqwestTransport> {
    client: ScryfallClient<T>,
    db_conn: Arc<Mutex<Connection>>,
}

impl CardIdentificationService<ReqwestTransport> {
    pub fn new(db_conn: Arc<Mutex<Connection>>) -> Self {
        Self {
            client: ScryfallClient::new(),
            db_conn,
        }
    }

    pub async fn refresh_market_prices(
        &self,
        printings: Vec<(String, String)>,
    ) -> AppResult<usize> {
        let mut found = 0;
        for batch in printings.chunks(75) {
            let cards = self.client.market_printings(batch).await?;
            let mut conn = self.db_conn.lock().unwrap();
            ScryfallCache::save_cards_batch(&mut conn, &cards, DEFAULT_CACHE_TTL_DAYS)?;
            found += cards.len();
        }
        Ok(found)
    }

    pub async fn fetch_deck_rules(
        &self,
        identifiers: Vec<serde_json::Value>,
    ) -> AppResult<Vec<ScryfallSearchResult>> {
        let mut cards = Vec::new();
        for batch in identifiers.chunks(75) {
            cards.extend(
                self.client
                    .card_collection(batch)
                    .await?
                    .iter()
                    .map(ScryfallCard::to_search_result),
            );
        }
        Ok(cards)
    }
}

impl<T: ScryfallTransport> CardIdentificationService<T> {
    pub fn with_transport(client: ScryfallClient<T>, db_conn: Arc<Mutex<Connection>>) -> Self {
        Self { client, db_conn }
    }

    /// Autocomplete card names
    pub async fn autocomplete(&self, query: &str) -> AppResult<Vec<String>> {
        self.client.autocomplete(query).await
    }

    pub async fn search_game_changers(&self) -> AppResult<Vec<ScryfallCard>> {
        let mut page = 1;
        let mut cards = Vec::new();
        loop {
            let result = self
                .client
                .search_cards("is:gamechanger", page, None)
                .await?;
            cards.extend(result.data);
            if !result.has_more {
                return Ok(cards);
            }
            page += 1;
        }
    }

    pub async fn card_by_id(&self, id: &str, require_legalities: bool) -> AppResult<ScryfallCard> {
        let id = uuid::Uuid::parse_str(id)
            .map_err(|_| AppError::Validation("ID Scryfall non valido".into()))?
            .to_string();
        let (fresh, stored) = {
            let conn = self.db_conn.lock().unwrap();
            (
                ScryfallCache::get_by_scryfall_id(&conn, &id)?,
                ScryfallCache::get_stored_card(&conn, &id)?,
            )
        };
        if let Some(card) = fresh
            .filter(|c| !require_legalities || (c.legalities.is_some() && !c.needs_printed_rules()))
        {
            return Ok(card);
        }
        match self.client.get_card_by_id(&id).await {
            Ok(card) => {
                let conn = self.db_conn.lock().unwrap();
                ScryfallCache::save_card(&conn, &card, DEFAULT_CACHE_TTL_DAYS)?;
                Ok(card)
            }
            Err(error) => stored.ok_or(error),
        }
    }

    pub async fn collection_card_candidates(
        &self,
        id: &str,
        set: &str,
        number: &str,
        name: &str,
        lang: Option<&str>,
    ) -> AppResult<(&'static str, Vec<ScryfallSearchResult>)> {
        let matches_language =
            |card: &ScryfallCard| lang.is_none_or(|lang| card.lang.as_deref() == Some(lang));
        let is_paper = |card: &ScryfallCard| {
            card.games
                .as_ref()
                .is_none_or(|games| games.iter().any(|game| game == "paper"))
                && card.digital != Some(true)
        };
        let mut lookup_error = None;
        if !id.is_empty() {
            match self.card_by_id(id, false).await {
                Ok(card) if is_paper(&card) && matches_language(&card) => {
                    return Ok(("id", vec![card.to_search_result()]));
                }
                Ok(_) | Err(AppError::NotFound(_) | AppError::Validation(_)) => {}
                Err(error) => lookup_error = Some(error),
            }
        }

        let set_code = if set.is_empty() {
            None
        } else if set.len() <= 7 && set.bytes().all(|byte| byte.is_ascii_alphanumeric()) {
            let known = ScryfallCache::get_cached_sets(&self.db_conn.lock().unwrap())?;
            Some(
                known
                    .into_iter()
                    .find(|entry| entry.name.eq_ignore_ascii_case(set))
                    .map_or_else(|| set.to_ascii_lowercase(), |entry| entry.code),
            )
        } else {
            self.get_sets(false)
                .await
                .unwrap_or_default()
                .into_iter()
                .find(|entry| entry.name.to_lowercase() == set.to_lowercase())
                .map(|entry| entry.code)
        };
        if let Some(set) = set_code.as_deref().filter(|_| !number.is_empty()) {
            let mut numbers = vec![number];
            if number.bytes().all(|byte| byte.is_ascii_digit()) {
                let trimmed = number.trim_start_matches('0');
                if !trimmed.is_empty() && trimmed != number {
                    numbers.push(trimmed);
                }
            }
            for number in numbers {
                match self
                    .identify_by_set_and_number_lang(set, number, lang.or(Some("en")))
                    .await
                {
                    Ok(card) if is_paper(&card) && matches_language(&card) => {
                        return Ok(("printing", vec![card.to_search_result()]));
                    }
                    Ok(_) | Err(AppError::NotFound(_)) => {}
                    Err(error) => lookup_error = Some(error),
                }
            }
        }
        if name.is_empty() {
            return lookup_error.map_or_else(|| Ok(("none", vec![])), Err);
        }

        let exact = name.replace('"', "");
        let mut query = format!("!\"{exact}\" game:paper");
        if let Some(set) = &set_code {
            query.push_str(&format!(" set:{set}"));
        }
        let mut cards = Vec::new();
        let mut source = "name";
        match self
            .client
            .search_cards_with_options(&query, 1, lang.or(Some("en")), None, None, Some("prints"))
            .await
        {
            Ok(list) => {
                let mut conn = self.db_conn.lock().unwrap();
                ScryfallCache::save_cards_batch(&mut conn, &list.data, DEFAULT_CACHE_TTL_DAYS)?;
                cards = list.data;
            }
            Err(AppError::NotFound(_)) => {}
            Err(error) => {
                lookup_error = Some(error);
                source = "cache";
                let conn = self.db_conn.lock().unwrap();
                cards = ScryfallCache::exact_name_candidates(&conn, name)?;
                cards.retain(|card| set_code.as_ref().is_none_or(|set| &card.set == set));
            }
        }
        cards.retain(|card| is_paper(card) && matches_language(card));
        if cards.is_empty() {
            return lookup_error.map_or_else(|| Ok(("none", vec![])), Err);
        }
        Ok((
            source,
            cards.iter().map(ScryfallCard::to_search_result).collect(),
        ))
    }

    /// Search cards by query syntax or name, using cache where appropriate, supporting multilingual search
    pub async fn search_cards(
        &self,
        query: &str,
        page: u32,
        lang: Option<&str>,
    ) -> AppResult<Vec<ScryfallSearchResult>> {
        self.search_cards_advanced(query, page, lang, None, None, None)
            .await
    }

    /// Search cards with full options (order, dir, unique strategy)
    pub async fn search_cards_advanced(
        &self,
        query: &str,
        page: u32,
        lang: Option<&str>,
        order: Option<&str>,
        dir: Option<&str>,
        unique: Option<&str>,
    ) -> AppResult<Vec<ScryfallSearchResult>> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(vec![]);
        }

        // Try local cache search first for simple name queries with default sorting
        let is_simple_query = !trimmed.contains(':')
            && !trimmed.contains('"')
            && !trimmed.contains('=')
            && !trimmed.contains('<')
            && !trimmed.contains('>');
        let is_default_sort = order.map(|o| o == "name").unwrap_or(true)
            && dir.map(|d| d == "auto" || d == "asc").unwrap_or(true)
            && unique.map(|u| u == "cards").unwrap_or(true);

        let use_name_cache = is_simple_query && is_default_sort && page <= 1;
        let normalized_query = trimmed.to_lowercase();
        let exact_name = |card: &ScryfallCard| {
            card.name.to_lowercase() == normalized_query
                || card
                    .printed_name
                    .as_deref()
                    .is_some_and(|name| name.to_lowercase() == normalized_query)
        };
        let cached_results = if use_name_cache {
            let conn = self.db_conn.lock().unwrap();
            let mut cached_results = ScryfallCache::search_by_name(&conn, trimmed, lang)?;
            if cached_results.iter().any(&exact_name) {
                cached_results.sort_by_key(|card| !exact_name(card));
                return Ok(cached_results
                    .iter()
                    .map(|c| c.to_search_result())
                    .collect());
            }
            cached_results
        } else {
            Vec::new()
        };

        // Fetch from Scryfall API with multilingual inclusion
        let mut cards = match self
            .client
            .search_cards_with_options(trimmed, page, lang, order, dir, unique)
            .await
        {
            Ok(response) => response.data,
            Err(error) if cached_results.is_empty() => return Err(error),
            Err(_) => Vec::new(),
        };

        // Cache fetched cards in SQLite
        if !cards.is_empty() {
            let mut conn = self.db_conn.lock().unwrap();
            let _ = ScryfallCache::save_cards_batch(&mut conn, &cards, DEFAULT_CACHE_TTL_DAYS);
        }

        if use_name_cache {
            for cached in cached_results {
                if !cards.iter().any(|card| {
                    card.id == cached.id
                        || (card.oracle_id.is_some() && card.oracle_id == cached.oracle_id)
                }) {
                    cards.push(cached);
                }
            }
            cards.sort_by_key(|card| !exact_name(card));
        }
        Ok(cards.iter().map(ScryfallCard::to_search_result).collect())
    }

    /// Retrieve all printings/editions of a specific card (given oracle_id)
    pub async fn get_printings(&self, oracle_id: &str) -> AppResult<Vec<ScryfallSearchResult>> {
        self.get_printings_using_uri(oracle_id, None).await
    }

    pub async fn get_printings_using_uri(
        &self,
        oracle_id: &str,
        prints_search_uri: Option<&str>,
    ) -> AppResult<Vec<ScryfallSearchResult>> {
        let trimmed = oracle_id.trim();
        if trimmed.is_empty() {
            return Ok(vec![]);
        }

        // 1. Check if the full set of printings was already synchronized into SQLite
        {
            let conn = self.db_conn.lock().unwrap();
            let is_synced = ScryfallCache::is_oracle_synced(&conn, trimmed)?;
            if is_synced {
                let cached_printings = ScryfallCache::get_printings_by_oracle_id(&conn, trimmed)?;
                if !cached_printings.is_empty() {
                    let mut results: Vec<ScryfallSearchResult> = cached_printings
                        .iter()
                        .map(|c| c.to_search_result())
                        .collect();
                    // Prioritize paper printings, then sort by release date descending
                    results.sort_by(|a, b| {
                        b.is_paper
                            .cmp(&a.is_paper)
                            .then_with(|| b.released_at.cmp(&a.released_at))
                    });
                    return Ok(results);
                }
            }
        }

        // 2. Fetch complete paginated printings from Scryfall API
        let printings = self
            .client
            .get_printings_using_uri(trimmed, prints_search_uri)
            .await?;

        // 3. Save to cache and record oracle synchronization
        if !printings.is_empty() {
            let mut conn = self.db_conn.lock().unwrap();
            let _ = ScryfallCache::save_cards_batch(&mut conn, &printings, DEFAULT_CACHE_TTL_DAYS);
            let _ = ScryfallCache::mark_oracle_synced(&conn, trimmed, printings.len());
        }

        let mut results: Vec<ScryfallSearchResult> =
            printings.iter().map(|c| c.to_search_result()).collect();
        results.sort_by(|a, b| {
            b.is_paper
                .cmp(&a.is_paper)
                .then_with(|| b.released_at.cmp(&a.released_at))
        });
        Ok(results)
    }

    /// Retrieve printings when oracle_id is unavailable, searching by card name
    pub async fn get_printings_by_name(
        &self,
        card_name: &str,
    ) -> AppResult<Vec<ScryfallSearchResult>> {
        let trimmed = card_name.trim();
        if trimmed.is_empty() {
            return Ok(vec![]);
        }

        let query = format!("!\"{}\"", trimmed);
        let printings = self.client.get_printings_by_query(&query).await?;

        if !printings.is_empty() {
            let mut conn = self.db_conn.lock().unwrap();
            let _ = ScryfallCache::save_cards_batch(&mut conn, &printings, DEFAULT_CACHE_TTL_DAYS);
        }

        let mut results: Vec<ScryfallSearchResult> =
            printings.iter().map(|c| c.to_search_result()).collect();
        results.sort_by(|a, b| {
            b.is_paper
                .cmp(&a.is_paper)
                .then_with(|| b.released_at.cmp(&a.released_at))
        });
        Ok(results)
    }

    /// Identify a specific card by set code, collector number, and optional language
    pub async fn identify_by_set_and_number_lang(
        &self,
        set_code: &str,
        collector_number: &str,
        lang: Option<&str>,
    ) -> AppResult<ScryfallCard> {
        // 1. Check local cache
        {
            let conn = self.db_conn.lock().unwrap();
            if let Some(card) =
                ScryfallCache::get_by_set_number_lang(&conn, set_code, collector_number, lang)?
            {
                return Ok(card);
            }
        }

        // 2. Fetch from Scryfall API
        let card = self
            .client
            .get_card_by_set_number_lang(set_code, collector_number, lang)
            .await?;

        // 3. Cache
        {
            let conn = self.db_conn.lock().unwrap();
            let _ = ScryfallCache::save_card(&conn, &card, DEFAULT_CACHE_TTL_DAYS);
        }

        Ok(card)
    }

    /// Identify a specific card by set code and collector number (defaults to English)
    pub async fn identify_by_set_and_number(
        &self,
        set_code: &str,
        collector_number: &str,
    ) -> AppResult<ScryfallCard> {
        self.identify_by_set_and_number_lang(set_code, collector_number, None)
            .await
    }

    /// Identify a card by exact or fuzzy name
    pub async fn identify_by_name(&self, name: &str, exact: bool) -> AppResult<ScryfallCard> {
        let card = if exact {
            self.client.named_exact(name).await?
        } else {
            self.client.named_fuzzy(name).await?
        };

        // Cache
        {
            let conn = self.db_conn.lock().unwrap();
            let _ = ScryfallCache::save_card(&conn, &card, DEFAULT_CACHE_TTL_DAYS);
        }

        Ok(card)
    }

    /// Retrieve all sets, utilizing SQLite cache when valid unless force_refresh is true
    pub async fn get_sets(&self, force_refresh: bool) -> AppResult<Vec<ScryfallSet>> {
        if !force_refresh {
            let conn = self.db_conn.lock().unwrap();
            if ScryfallCache::is_sets_cache_valid(&conn)? {
                let cached = ScryfallCache::get_cached_sets(&conn)?;
                if !cached.is_empty() {
                    return Ok(cached);
                }
            }
        }

        let sets = match self.client.get_sets().await {
            Ok(sets) => sets,
            Err(error) if !force_refresh => {
                let conn = self.db_conn.lock().unwrap();
                let sets = ScryfallCache::get_cached_sets(&conn)?;
                return if sets.is_empty() {
                    Err(error)
                } else {
                    Ok(sets)
                };
            }
            Err(error) => return Err(error),
        };
        if !sets.is_empty() {
            let mut conn = self.db_conn.lock().unwrap();
            let _ = ScryfallCache::save_sets_batch(&mut conn, &sets, DEFAULT_CACHE_TTL_DAYS);
        }

        Ok(sets)
    }

    /// Retrieve paginated cards for a set, saving them into the local scryfall_cache
    pub async fn get_set_cards(
        &self,
        set_code: &str,
        page: u32,
        language: Option<&str>,
    ) -> AppResult<ScryfallList<ScryfallSearchResult>> {
        if set_code.is_empty()
            || set_code.len() > 12
            || !set_code.bytes().all(|b| b.is_ascii_alphanumeric())
        {
            return Err(AppError::Validation("Codice set non valido".into()));
        }
        let response = match language {
            Some(lang @ ("it" | "en")) => {
                self.client
                    .search_cards_with_options(
                        &format!("e:{set_code}"),
                        page,
                        Some(lang),
                        Some("set"),
                        None,
                        Some("prints"),
                    )
                    .await
            }
            Some(_) => return Err(AppError::Validation("Lingua non supportata".into())),
            None => self.client.get_set_cards(set_code, page).await,
        };
        let response = match response {
            Ok(response) => response,
            Err(error) => {
                let conn = self.db_conn.lock().unwrap();
                let mut cards =
                    ScryfallCache::get_stored_set_page(&conn, set_code, page, language)?;
                if cards.is_empty()
                    && page <= 1
                    && !(language.is_some() && matches!(error, AppError::NotFound(_)))
                {
                    return Err(error);
                }
                let has_more = cards.len() > 175;
                cards.truncate(175);
                return Ok(ScryfallList {
                    object: "list".into(),
                    total_cards: None,
                    has_more,
                    next_page: None,
                    data: cards.iter().map(ScryfallCard::to_search_result).collect(),
                });
            }
        };

        if !response.data.is_empty() {
            let mut conn = self.db_conn.lock().unwrap();
            let _ =
                ScryfallCache::save_cards_batch(&mut conn, &response.data, DEFAULT_CACHE_TTL_DAYS);
        }

        Ok(ScryfallList {
            object: response.object,
            total_cards: response.total_cards,
            has_more: response.has_more,
            next_page: response.next_page,
            data: response
                .data
                .into_iter()
                .map(|c| c.to_search_result())
                .collect(),
        })
    }
}
