use chrono::{Duration, Utc};
use log::debug;
use rusqlite::{params, Connection, OptionalExtension};

use crate::error::AppResult;
use crate::scryfall::models::{ScryfallCard, ScryfallSet};

pub const DEFAULT_CACHE_TTL_DAYS: i64 = 7;

pub struct ScryfallCache;

impl ScryfallCache {
    /// Retrieve a cached card by its Scryfall UUID
    pub fn get_by_scryfall_id(
        conn: &Connection,
        scryfall_id: &str,
    ) -> AppResult<Option<ScryfallCard>> {
        let now = Utc::now().to_rfc3339();
        let raw_json: Option<String> = conn
            .query_row(
                "SELECT raw_json FROM scryfall_cache WHERE scryfall_id = ?1 AND expires_at > ?2",
                params![scryfall_id, now],
                |row| row.get(0),
            )
            .optional()?;

        if let Some(json) = raw_json {
            if let Ok(card) = serde_json::from_str::<ScryfallCard>(&json) {
                debug!("Cache HIT for Scryfall ID: {scryfall_id}");
                return Ok(Some(card));
            }
        }

        Ok(None)
    }

    pub fn get_stored_card(conn: &Connection, id: &str) -> AppResult<Option<ScryfallCard>> {
        let raw: Option<String> = conn
            .query_row(
                "SELECT raw_json FROM scryfall_cache WHERE scryfall_id = ?1",
                [id],
                |row| row.get(0),
            )
            .optional()?;
        Ok(raw.and_then(|json| serde_json::from_str(&json).ok()))
    }

    pub fn get_stored_set_page(
        conn: &Connection,
        set: &str,
        page: u32,
        language: Option<&str>,
    ) -> AppResult<Vec<ScryfallCard>> {
        let mut stmt = conn.prepare(
            "SELECT raw_json FROM (
                SELECT raw_json, collector_number, scryfall_id,
                       ROW_NUMBER() OVER (PARTITION BY collector_number, name ORDER BY (lang = 'en') DESC, scryfall_id) AS preference
                FROM scryfall_cache WHERE set_code = ?1 AND (?3 IS NULL OR lang = ?3)
             ) WHERE preference = 1
             ORDER BY CAST(collector_number AS INTEGER), collector_number, scryfall_id LIMIT 176 OFFSET ?2",
        )?;
        let rows = stmt.query_map(
            params![
                set.to_lowercase(),
                u64::from(page.saturating_sub(1)) * 175,
                language
            ],
            |row| row.get::<_, String>(0),
        )?;
        Ok(rows
            .filter_map(Result::ok)
            .filter_map(|json| serde_json::from_str(&json).ok())
            .collect())
    }

    pub fn exact_name_candidates(conn: &Connection, name: &str) -> AppResult<Vec<ScryfallCard>> {
        let mut stmt = conn.prepare(
            "SELECT raw_json FROM scryfall_cache
             WHERE name_normalized = ?1 OR printed_name_normalized = ?1
             ORDER BY released_at DESC, scryfall_id LIMIT 175",
        )?;
        let rows = stmt.query_map([name.trim().to_lowercase()], |row| row.get::<_, String>(0))?;
        Ok(rows
            .filter_map(Result::ok)
            .filter_map(|json| serde_json::from_str(&json).ok())
            .collect())
    }

    /// Retrieve a cached card by set code, collector number, and optional language
    pub fn get_by_set_number_lang(
        conn: &Connection,
        set_code: &str,
        collector_number: &str,
        lang: Option<&str>,
    ) -> AppResult<Option<ScryfallCard>> {
        let now = Utc::now().to_rfc3339();
        let s = set_code.trim().to_lowercase();
        let n = collector_number.trim();

        let raw_json: Option<String> = if let Some(l) = lang {
            let clean = l.trim().to_lowercase();
            if !clean.is_empty() && clean != "any" {
                conn.query_row(
                    "SELECT raw_json FROM scryfall_cache WHERE LOWER(set_code) = ?1 AND collector_number = ?2 AND lang = ?3 AND expires_at > ?4",
                    params![s, n, clean, now],
                    |row| row.get(0),
                ).optional()?
            } else {
                conn.query_row(
                    "SELECT raw_json FROM scryfall_cache WHERE LOWER(set_code) = ?1 AND collector_number = ?2 AND expires_at > ?3",
                    params![s, n, now],
                    |row| row.get(0),
                ).optional()?
            }
        } else {
            conn.query_row(
                "SELECT raw_json FROM scryfall_cache WHERE LOWER(set_code) = ?1 AND collector_number = ?2 AND expires_at > ?3",
                params![s, n, now],
                |row| row.get(0),
            ).optional()?
        };

        if let Some(json) = raw_json {
            if let Ok(card) = serde_json::from_str::<ScryfallCard>(&json) {
                debug!("Cache HIT for {s}/{n}");
                return Ok(Some(card));
            }
        }

        Ok(None)
    }

    /// Retrieve a cached card by set code and collector number
    pub fn get_by_set_number(
        conn: &Connection,
        set_code: &str,
        collector_number: &str,
    ) -> AppResult<Option<ScryfallCard>> {
        Self::get_by_set_number_lang(conn, set_code, collector_number, None)
    }

    /// Retrieve all cached printings for a given oracle_id
    pub fn get_printings_by_oracle_id(
        conn: &Connection,
        oracle_id: &str,
    ) -> AppResult<Vec<ScryfallCard>> {
        let now = Utc::now().to_rfc3339();
        let mut stmt = conn.prepare(
            "SELECT raw_json FROM scryfall_cache WHERE oracle_id = ?1 AND expires_at > ?2 ORDER BY released_at DESC",
        )?;

        let cards = stmt
            .query_map(params![oracle_id, now], |row| {
                let json: String = row.get(0)?;
                Ok(json)
            })?
            .filter_map(Result::ok)
            .filter_map(|json| serde_json::from_str::<ScryfallCard>(&json).ok())
            .collect();

        Ok(cards)
    }

    /// Check if all printings for an oracle_id have been synchronized into cache
    pub fn is_oracle_synced(conn: &Connection, oracle_id: &str) -> AppResult<bool> {
        let exists: Option<String> = conn
            .query_row(
                "SELECT oracle_id FROM scryfall_oracle_sync WHERE oracle_id = ?1",
                params![oracle_id],
                |row| row.get(0),
            )
            .optional()?;
        Ok(exists.is_some())
    }

    /// Mark an oracle_id as fully synchronized with the complete set of printings
    pub fn mark_oracle_synced(
        conn: &Connection,
        oracle_id: &str,
        total_printings: usize,
    ) -> AppResult<()> {
        let now = Utc::now().to_rfc3339();
        conn.execute(
            r#"
            INSERT OR REPLACE INTO scryfall_oracle_sync (oracle_id, synced_at, total_printings)
            VALUES (?1, ?2, ?3)
            "#,
            params![oracle_id, now, total_printings as i64],
        )?;
        Ok(())
    }

    /// Search cached cards by normalized name and optional language
    pub fn search_by_name(
        conn: &Connection,
        query: &str,
        lang: Option<&str>,
    ) -> AppResult<Vec<ScryfallCard>> {
        let now = Utc::now().to_rfc3339();
        let norm = query.trim().to_lowercase();
        if norm.is_empty() {
            return Ok(vec![]);
        }

        let tokens: Vec<&str> = norm
            .split(|c: char| !c.is_alphanumeric())
            .filter(|s| !s.is_empty())
            .collect();
        let pattern = if tokens.is_empty() {
            format!("%{norm}%")
        } else {
            format!("%{}%", tokens.join("%"))
        };
        let (sql, use_lang) = if let Some(l) = lang {
            let clean = l.trim().to_lowercase();
            if !clean.is_empty() && clean != "any" {
                (
                    r#"
                    SELECT raw_json FROM scryfall_cache 
                    WHERE (name_normalized LIKE ?1 OR (printed_name_normalized IS NOT NULL AND printed_name_normalized LIKE ?1))
                      AND lang = ?2
                      AND expires_at > ?3
                    GROUP BY oracle_id
                    ORDER BY name ASC
                    LIMIT 40
                    "#,
                    Some(clean),
                )
            } else {
                (
                    r#"
                    SELECT raw_json FROM scryfall_cache 
                    WHERE (name_normalized LIKE ?1 OR (printed_name_normalized IS NOT NULL AND printed_name_normalized LIKE ?1))
                      AND expires_at > ?2
                    GROUP BY oracle_id
                    ORDER BY name ASC
                    LIMIT 40
                    "#,
                    None,
                )
            }
        } else {
            (
                r#"
                SELECT raw_json FROM scryfall_cache 
                WHERE (name_normalized LIKE ?1 OR (printed_name_normalized IS NOT NULL AND printed_name_normalized LIKE ?1))
                  AND expires_at > ?2
                GROUP BY oracle_id
                ORDER BY name ASC
                LIMIT 40
                "#,
                None,
            )
        };

        let mut stmt = conn.prepare(sql)?;
        let json_strings: Vec<String> = if let Some(l) = use_lang {
            let rows = stmt.query_map(params![pattern, l, now], |row| row.get::<_, String>(0))?;
            rows.filter_map(Result::ok).collect()
        } else {
            let rows = stmt.query_map(params![pattern, now], |row| row.get::<_, String>(0))?;
            rows.filter_map(Result::ok).collect()
        };

        let cards = json_strings
            .iter()
            .filter_map(|json| serde_json::from_str::<ScryfallCard>(json).ok())
            .collect();

        Ok(cards)
    }

    /// Save a single card into the cache
    pub fn save_card(conn: &Connection, card: &ScryfallCard, ttl_days: i64) -> AppResult<()> {
        let now = Utc::now();
        let expires_at = (now + Duration::days(ttl_days)).to_rfc3339();
        let cached_at = now.to_rfc3339();

        let raw_json = serde_json::to_string(card).map_err(|e| {
            crate::error::AppError::Internal(format!("Failed to serialize ScryfallCard: {e}"))
        })?;

        let colors_json = serde_json::to_string(&card.colors.clone().unwrap_or_default())
            .unwrap_or_else(|_| "[]".to_string());
        let finishes_json =
            serde_json::to_string(&card.finishes).unwrap_or_else(|_| "[]".to_string());

        let lang_code = card.lang.as_deref().unwrap_or("en").trim().to_lowercase();
        let printed_norm = card
            .printed_name
            .as_deref()
            .map(|s| s.trim().to_lowercase());

        conn.execute(
            r#"
            INSERT OR REPLACE INTO scryfall_cache (
                scryfall_id, oracle_id, name, name_normalized, set_code, collector_number,
                set_name, released_at, rarity, mana_cost, type_line, colors,
                image_small, image_normal, image_large, image_art_crop,
                finishes, price_eur, price_eur_foil, raw_json, cached_at, expires_at,
                lang, printed_name, printed_name_normalized
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6,
                ?7, ?8, ?9, ?10, ?11, ?12,
                ?13, ?14, ?15, ?16,
                ?17, ?18, ?19, ?20, ?21, ?22,
                ?23, ?24, ?25
            )
            "#,
            params![
                card.id,
                card.oracle_id,
                card.name,
                card.name.to_lowercase(),
                card.set.to_lowercase(),
                card.collector_number,
                card.set_name,
                card.released_at,
                card.rarity,
                card.mana_cost,
                card.type_line,
                colors_json,
                card.get_image_url("small"),
                card.get_image_url("normal"),
                card.get_image_url("large"),
                card.get_image_url("art_crop"),
                finishes_json,
                card.get_eur_cents(),
                card.get_eur_foil_cents(),
                raw_json,
                cached_at,
                expires_at,
                lang_code,
                card.printed_name,
                printed_norm
            ],
        )?;

        Ok(())
    }

    /// Save a batch of cards into the cache
    pub fn save_cards_batch(
        conn: &mut Connection,
        cards: &[ScryfallCard],
        ttl_days: i64,
    ) -> AppResult<()> {
        let tx = conn.transaction()?;
        for card in cards {
            let now = Utc::now();
            let expires_at = (now + Duration::days(ttl_days)).to_rfc3339();
            let cached_at = now.to_rfc3339();

            let raw_json = serde_json::to_string(card).map_err(|e| {
                crate::error::AppError::Internal(format!("Failed to serialize ScryfallCard: {e}"))
            })?;

            let colors_json = serde_json::to_string(&card.colors.clone().unwrap_or_default())
                .unwrap_or_else(|_| "[]".to_string());
            let finishes_json =
                serde_json::to_string(&card.finishes).unwrap_or_else(|_| "[]".to_string());

            let lang_code = card.lang.as_deref().unwrap_or("en").trim().to_lowercase();
            let printed_norm = card
                .printed_name
                .as_deref()
                .map(|s| s.trim().to_lowercase());

            tx.execute(
                r#"
                INSERT OR REPLACE INTO scryfall_cache (
                    scryfall_id, oracle_id, name, name_normalized, set_code, collector_number,
                    set_name, released_at, rarity, mana_cost, type_line, colors,
                    image_small, image_normal, image_large, image_art_crop,
                    finishes, price_eur, price_eur_foil, raw_json, cached_at, expires_at,
                    lang, printed_name, printed_name_normalized
                ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6,
                    ?7, ?8, ?9, ?10, ?11, ?12,
                    ?13, ?14, ?15, ?16,
                    ?17, ?18, ?19, ?20, ?21, ?22,
                    ?23, ?24, ?25
                )
                "#,
                params![
                    card.id,
                    card.oracle_id,
                    card.name,
                    card.name.to_lowercase(),
                    card.set.to_lowercase(),
                    card.collector_number,
                    card.set_name,
                    card.released_at,
                    card.rarity,
                    card.mana_cost,
                    card.type_line,
                    colors_json,
                    card.get_image_url("small"),
                    card.get_image_url("normal"),
                    card.get_image_url("large"),
                    card.get_image_url("art_crop"),
                    finishes_json,
                    card.get_eur_cents(),
                    card.get_eur_foil_cents(),
                    raw_json,
                    cached_at,
                    expires_at,
                    lang_code,
                    card.printed_name,
                    printed_norm
                ],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Purge expired cache entries
    pub fn purge_expired(conn: &Connection) -> AppResult<usize> {
        let now = Utc::now().to_rfc3339();
        let count = conn.execute(
            "DELETE FROM scryfall_cache WHERE expires_at <= ?1",
            params![now],
        )?;
        Ok(count)
    }

    /// Save sets batch into scryfall_sets_cache
    pub fn save_sets_batch(
        conn: &mut Connection,
        sets: &[ScryfallSet],
        ttl_days: i64,
    ) -> AppResult<()> {
        let now = Utc::now();
        let cached_at = now.to_rfc3339();
        let expires_at = (now + Duration::days(ttl_days)).to_rfc3339();

        let tx = conn.transaction()?;
        for s in sets {
            tx.execute(
                r#"
                INSERT OR REPLACE INTO scryfall_sets_cache (
                    id, code, name, set_type, released_at, card_count,
                    digital, foil_only, nonfoil_only, scryfall_uri, icon_svg_uri, search_uri,
                    cached_at, expires_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
                "#,
                params![
                    s.id,
                    s.code.to_lowercase(),
                    s.name,
                    s.set_type,
                    s.released_at,
                    s.card_count,
                    s.digital.unwrap_or(false) as i32,
                    s.foil_only.unwrap_or(false) as i32,
                    s.nonfoil_only.unwrap_or(false) as i32,
                    s.scryfall_uri,
                    s.icon_svg_uri,
                    s.search_uri,
                    cached_at,
                    expires_at
                ],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Get all cached sets from SQLite, sorted by released_at descending
    pub fn get_cached_sets(conn: &Connection) -> AppResult<Vec<ScryfallSet>> {
        let mut stmt = conn.prepare(
            r#"
            SELECT id, code, name, set_type, released_at, card_count,
                   digital, foil_only, nonfoil_only, scryfall_uri, icon_svg_uri, search_uri
            FROM scryfall_sets_cache
            ORDER BY released_at DESC, name ASC
            "#,
        )?;

        let rows = stmt.query_map([], |row| {
            let digital: i32 = row.get(6)?;
            let foil_only: i32 = row.get(7)?;
            let nonfoil_only: i32 = row.get(8)?;

            Ok(ScryfallSet {
                id: row.get(0)?,
                code: row.get(1)?,
                name: row.get(2)?,
                set_type: row.get(3)?,
                released_at: row.get(4)?,
                card_count: row.get(5)?,
                digital: Some(digital != 0),
                foil_only: Some(foil_only != 0),
                nonfoil_only: Some(nonfoil_only != 0),
                scryfall_uri: row.get(9)?,
                icon_svg_uri: row.get(10)?,
                search_uri: row.get(11)?,
            })
        })?;

        let mut sets = Vec::new();
        for r in rows {
            sets.push(r?);
        }
        Ok(sets)
    }

    /// Check if sets cache exists and is not expired
    pub fn is_sets_cache_valid(conn: &Connection) -> AppResult<bool> {
        let now = Utc::now().to_rfc3339();
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM scryfall_sets_cache WHERE expires_at > ?1",
            params![now],
            |row| row.get(0),
        )?;
        Ok(count > 0)
    }
}
