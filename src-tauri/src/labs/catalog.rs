use std::collections::{HashMap, HashSet};
use std::path::Path;

use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};

use super::availability::normalize_card_name;
use crate::error::AppResult;
use crate::scryfall::models::ScryfallCard;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CatalogFace {
    pub name: String,
    pub printed_name: Option<String>,
    pub mana_cost: Option<String>,
    pub type_line: Option<String>,
    pub oracle_text: Option<String>,
    pub colors: Vec<String>,
    pub image_small: Option<String>,
    pub image_normal: Option<String>,
    #[serde(default)]
    pub power: Option<String>,
    #[serde(default)]
    pub toughness: Option<String>,
    #[serde(default)]
    pub loyalty: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CatalogCard {
    pub canonical_key: String,
    pub oracle_id: Option<String>,
    pub scryfall_id: Option<String>,
    pub name: String,
    pub printed_name: Option<String>,
    pub mana_cost: Option<String>,
    pub cmc: Option<f64>,
    pub type_line: String,
    pub oracle_text: String,
    pub colors: Vec<String>,
    pub color_identity: Vec<String>,
    pub rarity: Option<String>,
    pub set_code: Option<String>,
    pub collector_number: Option<String>,
    pub legalities: HashMap<String, String>,
    pub image_small: Option<String>,
    pub image_normal: Option<String>,
    pub edhrec_rank: Option<i64>,
    #[serde(default)]
    pub price_eur_cents: Option<i64>,
    #[serde(default)]
    pub price_updated_at: Option<String>,
    #[serde(default)]
    pub power: Option<String>,
    #[serde(default)]
    pub toughness: Option<String>,
    #[serde(default)]
    pub loyalty: Option<String>,
    pub faces: Vec<CatalogFace>,
    pub source: String,
}

fn parse_eur_cents(eur: Option<&str>) -> Option<i64> {
    let clean = eur?.trim();
    if clean.is_empty() {
        return None;
    }
    let val: f64 = clean.parse().ok()?;
    if !val.is_finite() || val < 0.0 {
        return None;
    }
    Some((val * 100.0).round() as i64)
}

impl CatalogCard {
    pub fn from_scryfall(card: &ScryfallCard, source: &str) -> Self {
        let mut type_parts = Vec::new();
        let mut text_parts = Vec::new();
        let mut faces_out = Vec::new();
        let mut colors_set: HashSet<String> = HashSet::new();

        if let Some(ref colors) = card.colors {
            for c in colors {
                colors_set.insert(c.to_uppercase());
            }
        }

        if let Some(ref faces) = card.card_faces {
            for face in faces {
                if let Some(ref t) = face.type_line {
                    if !t.trim().is_empty() {
                        type_parts.push(t.trim().to_string());
                    }
                }
                if let Some(ref txt) = face.oracle_text {
                    if !txt.trim().is_empty() {
                        text_parts.push(txt.trim().to_string());
                    }
                }
                if let Some(ref fc) = face.colors {
                    for c in fc {
                        colors_set.insert(c.to_uppercase());
                    }
                }
                faces_out.push(CatalogFace {
                    name: face.name.clone(),
                    printed_name: face.printed_name.clone(),
                    mana_cost: face.mana_cost.clone(),
                    type_line: face.type_line.clone(),
                    oracle_text: face.oracle_text.clone(),
                    colors: face.colors.clone().unwrap_or_default(),
                    image_small: face.image_uris.as_ref().and_then(|u| u.small.clone()),
                    image_normal: face.image_uris.as_ref().and_then(|u| u.normal.clone()),
                    power: face.power.clone(),
                    toughness: face.toughness.clone(),
                    loyalty: face.loyalty.clone(),
                });
            }
        }

        let type_line = card
            .type_line
            .clone()
            .filter(|t| !t.trim().is_empty())
            .unwrap_or_else(|| type_parts.join(" // "));

        let oracle_text = if let Some(ref t) = card.oracle_text {
            if !t.trim().is_empty() {
                t.clone()
            } else {
                text_parts.join("\n//\n")
            }
        } else {
            text_parts.join("\n//\n")
        };

        let mut color_identity: Vec<String> = card
            .color_identity
            .clone()
            .unwrap_or_default()
            .into_iter()
            .map(|c| c.to_uppercase())
            .collect();
        if color_identity.is_empty() && !oracle_text.is_empty() {
            color_identity =
                extract_color_identity(&oracle_text, card.mana_cost.as_deref(), &faces_out);
        }

        let mut colors: Vec<String> = colors_set.into_iter().collect();
        sort_wubrg(&mut colors);
        sort_wubrg(&mut color_identity);

        let oracle_id = card
            .oracle_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_lowercase());
        let canonical_key = oracle_id
            .as_ref()
            .map(|oid| format!("oracle:{oid}"))
            .unwrap_or_else(|| format!("name:{}", card.name.trim().to_lowercase()));

        Self {
            canonical_key,
            oracle_id,
            scryfall_id: Some(card.id.clone()),
            name: card.name.clone(),
            printed_name: card.printed_name.clone(),
            mana_cost: card.mana_cost.clone(),
            cmc: card.cmc,
            type_line,
            oracle_text,
            colors,
            color_identity,
            rarity: Some(card.rarity.clone()),
            set_code: Some(card.set.to_uppercase()),
            collector_number: Some(card.collector_number.clone()),
            legalities: card.legalities.clone().unwrap_or_default(),
            image_small: card.get_image_url("small"),
            image_normal: card.get_image_url("normal"),
            edhrec_rank: card.edhrec_rank,
            price_eur_cents: parse_eur_cents(card.prices.as_ref().and_then(|p| p.eur.as_deref())),
            price_updated_at: None,
            power: card
                .power
                .clone()
                .or_else(|| faces_out.first().and_then(|f| f.power.clone())),
            toughness: card
                .toughness
                .clone()
                .or_else(|| faces_out.first().and_then(|f| f.toughness.clone())),
            loyalty: card
                .loyalty
                .clone()
                .or_else(|| faces_out.first().and_then(|f| f.loyalty.clone())),
            faces: faces_out,
            source: source.to_string(),
        }
    }

    pub fn front_type_line(&self) -> &str {
        self.type_line
            .split(" // ")
            .next()
            .unwrap_or(&self.type_line)
    }
}

fn sort_wubrg(colors: &mut Vec<String>) {
    let order = ["W", "U", "B", "R", "G"];
    colors.sort_by_key(|c| order.iter().position(|o| o == c).unwrap_or(99));
    colors.dedup();
}

/// Computes color identity from mana costs and rules text while ignoring parenthetical reminder text (e.g. Extort `{W/B}`).
pub fn extract_color_identity(
    oracle_text: &str,
    mana_cost: Option<&str>,
    faces: &[CatalogFace],
) -> Vec<String> {
    let mut result = HashSet::new();
    let strip_reminder = |input: &str| -> String {
        let mut out = String::with_capacity(input.len());
        let mut depth = 0usize;
        for ch in input.chars() {
            match ch {
                '(' => depth += 1,
                ')' => depth = depth.saturating_sub(1),
                _ if depth == 0 => out.push(ch),
                _ => {}
            };
        }
        out
    };
    let scan_symbols = |raw: &str, out: &mut HashSet<String>| {
        let bytes = raw.as_bytes();
        let mut i = 0;
        while i < bytes.len() {
            if bytes[i] == b'{' {
                if let Some(end) = raw[i..].find('}') {
                    let sym = &raw[i + 1..i + end];
                    for color in ["W", "U", "B", "R", "G"] {
                        if sym.contains(color) {
                            out.insert(color.to_string());
                        }
                    }
                    i += end + 1;
                    continue;
                }
            }
            i += 1;
        }
    };

    if let Some(cost) = mana_cost {
        scan_symbols(cost, &mut result);
    }
    scan_symbols(&strip_reminder(oracle_text), &mut result);
    for face in faces {
        if let Some(ref cost) = face.mana_cost {
            scan_symbols(cost, &mut result);
        }
        if let Some(ref txt) = face.oracle_text {
            scan_symbols(&strip_reminder(txt), &mut result);
        }
        for c in &face.colors {
            result.insert(c.to_uppercase());
        }
    }
    let mut vec: Vec<String> = result.into_iter().collect();
    sort_wubrg(&mut vec);
    vec
}

pub struct CardCatalogRepository;

impl CardCatalogRepository {
    /// Resolve a canonical card purely from local caches (`scryfall_cache`, offline `oracle-cards.db`, and `printings` fallback).
    pub fn resolve_local(
        conn: &Connection,
        oracle_db_path: Option<&Path>,
        oracle_id: Option<&str>,
        name: &str,
    ) -> AppResult<Option<CatalogCard>> {
        // 1. Check scryfall_cache by oracle_id first
        // 1. Check scryfall_cache by oracle_id using indexed column first (fast O(log N) lookup)
        if let Some(oid) = oracle_id.map(str::trim).filter(|s| !s.is_empty()) {
            let oid_lower = oid.to_lowercase();
            let raw_hit: Option<(String, Option<String>)> = conn
                .query_row(
                    "SELECT raw_json, cached_at FROM scryfall_cache WHERE oracle_id = ?1
                     ORDER BY (lang = 'en') DESC, cached_at DESC LIMIT 1",
                    [&oid_lower],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?)),
                )
                .optional_ok()
                .ok()
                .flatten()
                .or_else(|| {
                    if oid != oid_lower {
                        conn.query_row(
                            "SELECT raw_json, cached_at FROM scryfall_cache WHERE oracle_id = ?1
                             ORDER BY (lang = 'en') DESC, cached_at DESC LIMIT 1",
                            [oid],
                            |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?)),
                        )
                        .optional_ok()
                        .ok()
                        .flatten()
                    } else {
                        None
                    }
                });
            if let Some((json, cached_at)) = raw_hit {
                if let Ok(card) = serde_json::from_str::<ScryfallCard>(&json) {
                    let mut out = CatalogCard::from_scryfall(&card, "scryfall_cache");
                    out.price_updated_at = cached_at;
                    return Ok(Some(out));
                }
            };
        }

        // 2. Check scryfall_cache by indexed normalized name columns (exact before split front-face)
        let clean_name = name.trim().to_lowercase();
        let front_name = normalize_card_name(name);
        if !clean_name.is_empty() {
            let cached_name_json = conn
                .query_row(
                    "SELECT raw_json, cached_at FROM scryfall_cache
                     WHERE name_normalized = ?1
                     ORDER BY (lang = 'en') DESC, cached_at DESC LIMIT 1",
                    [&clean_name],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?)),
                )
                .optional_ok()
                .ok()
                .flatten()
                .or_else(|| {
                    conn.query_row(
                        "SELECT raw_json, cached_at FROM scryfall_cache
                         WHERE printed_name_normalized = ?1
                         ORDER BY (lang = 'en') DESC, cached_at DESC LIMIT 1",
                        [&clean_name],
                        |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?)),
                    )
                    .optional_ok()
                    .ok()
                    .flatten()
                })
                .or_else(|| {
                    if front_name != clean_name && !front_name.is_empty() {
                        conn.query_row(
                            "SELECT raw_json, cached_at FROM scryfall_cache
                             WHERE name_normalized = ?1
                             ORDER BY (lang = 'en') DESC, cached_at DESC LIMIT 1",
                            [&front_name],
                            |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?)),
                        )
                        .optional_ok()
                        .ok()
                        .flatten()
                    } else {
                        None
                    }
                })
                .or_else(|| {
                    if !front_name.is_empty() {
                        let lo = format!("{front_name} // ");
                        let hi = format!("{front_name} // \u{10FFFF}");
                        conn.query_row(
                            "SELECT raw_json, cached_at FROM scryfall_cache
                             WHERE name_normalized >= ?1 AND name_normalized < ?2
                             ORDER BY (lang = 'en') DESC, cached_at DESC LIMIT 1",
                            params![lo, hi],
                            |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?)),
                        )
                        .optional_ok()
                        .ok()
                        .flatten()
                    } else {
                        None
                    }
                });
            if let Some((json, cached_at)) = cached_name_json {
                if let Ok(card) = serde_json::from_str::<ScryfallCard>(&json) {
                    let mut out = CatalogCard::from_scryfall(&card, "scryfall_cache");
                    out.price_updated_at = cached_at;
                    return Ok(Some(out));
                }
            };
        }

        // 3. Check offline oracle-cards.db (if available)
        if let Some(path) = oracle_db_path.filter(|p| p.is_file()) {
            if let Ok(oconn) = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY) {
                if !clean_name.is_empty() {
                    if let Ok(Some(json)) = oconn
                        .query_row(
                            "SELECT json FROM oracle_cards
                             WHERE name = ?1 COLLATE NOCASE
                                OR name = ?2 COLLATE NOCASE
                                OR name LIKE (?2 || ' // %')
                             LIMIT 1",
                            params![clean_name, front_name],
                            |row| row.get::<_, String>(0),
                        )
                        .optional_ok()
                    {
                        if let Ok(card) = serde_json::from_str::<ScryfallCard>(&json) {
                            return Ok(Some(CatalogCard::from_scryfall(&card, "oracle_bulk")));
                        }
                    }
                }
            };
        }

        // 4. Fallback to local cards + printings table (e.g. manual entries or partial offline rows)
        if !clean_name.is_empty() {
            #[allow(clippy::type_complexity)]
            let row: Option<(
                String,
                Option<String>,
                Option<String>,
                Option<String>,
                Option<String>,
                Option<f64>,
                Option<String>,
                Option<String>,
                Option<String>,
                Option<String>,
                Option<String>,
                Option<String>,
                Option<String>,
                Option<String>,
                Option<String>,
                Option<i64>,
                Option<i64>,
                Option<String>,
            )> = conn
                .query_row(
                    "SELECT c.name, c.oracle_id, p.scryfall_id, p.printed_name, p.mana_cost, p.cmc,
                            p.type_line, p.oracle_text, p.colors, p.color_identity, p.rarity,
                            p.set_code, p.collector_number, p.image_small, p.image_url, p.edhrec_rank,
                            p.price_eur, COALESCE(sc.cached_at, p.updated_at)
                     FROM cards c
                     JOIN printings p ON p.card_id = c.id
                     LEFT JOIN scryfall_cache sc ON sc.scryfall_id = p.scryfall_id
                     WHERE LOWER(c.name) = ?1 OR LOWER(COALESCE(p.printed_name, '')) = ?1
                     ORDER BY (p.lang = 'en') DESC, (p.oracle_text IS NOT NULL) DESC, (p.price_eur IS NOT NULL) DESC
                     LIMIT 1",
                    [&clean_name],
                    |r| {
                        Ok((
                            r.get(0)?,
                            r.get(1)?,
                            r.get(2)?,
                            r.get(3)?,
                            r.get(4)?,
                            r.get(5)?,
                            r.get(6)?,
                            r.get(7)?,
                            r.get(8)?,
                            r.get(9)?,
                            r.get(10)?,
                            r.get(11)?,
                            r.get(12)?,
                            r.get(13)?,
                            r.get(14)?,
                            r.get(15)?,
                            r.get(16)?,
                            r.get(17)?,
                        ))
                    },
                )
                .optional_ok()
                .unwrap_or(None);

            if let Some((
                cname,
                c_oid,
                sid,
                printed_name,
                mana_cost,
                cmc,
                type_line,
                oracle_text,
                colors_json,
                ci_json,
                rarity,
                set_code,
                collector_number,
                image_small,
                image_url,
                edhrec_rank,
                price_eur,
                price_updated_at,
            )) = row
            {
                let oid = c_oid
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_lowercase());
                let colors: Vec<String> = colors_json
                    .as_deref()
                    .and_then(|s| serde_json::from_str(s).ok())
                    .unwrap_or_default();
                let mut color_identity: Vec<String> = ci_json
                    .as_deref()
                    .and_then(|s| serde_json::from_str(s).ok())
                    .unwrap_or_default();
                let otext = oracle_text.unwrap_or_default();
                if color_identity.is_empty() {
                    color_identity = extract_color_identity(&otext, mana_cost.as_deref(), &[]);
                }
                let canonical_key = oid
                    .as_ref()
                    .map(|id| format!("oracle:{id}"))
                    .unwrap_or_else(|| format!("name:{}", cname.trim().to_lowercase()));

                return Ok(Some(CatalogCard {
                    canonical_key,
                    oracle_id: oid,
                    scryfall_id: sid,
                    name: cname,
                    printed_name,
                    mana_cost,
                    cmc,
                    type_line: type_line.unwrap_or_default(),
                    oracle_text: otext,
                    colors,
                    color_identity,
                    rarity,
                    set_code,
                    collector_number,
                    legalities: HashMap::new(),
                    image_small,
                    image_normal: image_url,
                    edhrec_rank,
                    price_eur_cents: price_eur,
                    price_updated_at,
                    power: None,
                    toughness: None,
                    loyalty: None,
                    faces: Vec::new(),
                    source: "inventory_printing".to_string(),
                }));
            };
        }

        Ok(None)
    }

    /// Load deduplicated canonical CatalogCards for all cards currently owned in `inventory_items`.
    /// Uses a single primary-key join against `scryfall_cache` before falling back to per-card local lookup.
    pub fn load_owned_catalog(
        conn: &Connection,
        oracle_db_path: Option<&Path>,
    ) -> AppResult<Vec<CatalogCard>> {
        let mut stmt = conn.prepare(
            "SELECT c.oracle_id, c.name, sc.raw_json, COALESCE(sc.cached_at, p.updated_at), p.price_eur
             FROM inventory_items i
             JOIN printings p ON p.id = i.printing_id
             JOIN cards c ON c.id = p.card_id
             LEFT JOIN scryfall_cache sc ON sc.scryfall_id = p.scryfall_id
             WHERE i.quantity > 0
             ORDER BY c.name COLLATE NOCASE, (p.lang = 'en') DESC, (sc.raw_json IS NOT NULL) DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<i64>>(4)?,
            ))
        })?;
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for row in rows {
            let (oid, name, raw_json, cached_at, printing_price_eur) = row?;
            let pre_key = oid
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|id| format!("oracle:{}", id.to_lowercase()))
                .unwrap_or_else(|| format!("name:{}", normalize_card_name(&name)));
            if seen.contains(&pre_key) {
                continue;
            }
            if let Some(json) = raw_json {
                if let Ok(sc) = serde_json::from_str::<ScryfallCard>(&json) {
                    let mut card = CatalogCard::from_scryfall(&sc, "scryfall_cache");
                    if card.price_eur_cents.is_none() {
                        card.price_eur_cents = printing_price_eur;
                    }
                    card.price_updated_at = cached_at;
                    let is_new = seen.insert(card.canonical_key.clone());
                    seen.insert(pre_key);
                    if is_new {
                        out.push(card);
                    }
                    continue;
                }
            }
            if let Some(card) = Self::resolve_local(conn, oracle_db_path, oid.as_deref(), &name)? {
                let is_new = seen.insert(card.canonical_key.clone());
                seen.insert(pre_key);
                if is_new {
                    out.push(card);
                }
            };
        }
        Ok(out)
    }

    /// Search local caches (`scryfall_cache` + `oracle-cards.db` + `cards`) without making any network requests.
    pub fn search_offline(
        conn: &Connection,
        oracle_db_path: Option<&Path>,
        query: &str,
        color_identity_max: Option<&[String]>,
        limit: usize,
    ) -> AppResult<Vec<CatalogCard>> {
        let term = query.trim().to_lowercase();
        let limit = limit.clamp(1, 120);
        let mut results: Vec<CatalogCard> = Vec::new();
        let mut seen = HashSet::new();

        let ci_allowed: Option<HashSet<String>> =
            color_identity_max.map(|list| list.iter().map(|c| c.to_uppercase()).collect());

        let matches_ci = |card: &CatalogCard| -> bool {
            match &ci_allowed {
                None => true,
                Some(allowed) => card
                    .color_identity
                    .iter()
                    .all(|c| allowed.contains(&c.to_uppercase())),
            }
        };

        // 1. Search scryfall_cache first (instant local JSON)
        {
            let sql = if term.is_empty() {
                "SELECT raw_json FROM scryfall_cache GROUP BY COALESCE(oracle_id, scryfall_id) ORDER BY cached_at DESC LIMIT ?1"
            } else {
                "SELECT raw_json FROM scryfall_cache
                 WHERE name_normalized LIKE ('%' || ?1 || '%')
                    OR COALESCE(printed_name_normalized, '') LIKE ('%' || ?1 || '%')
                 GROUP BY COALESCE(oracle_id, scryfall_id)
                 ORDER BY (name_normalized = ?1) DESC, (name_normalized LIKE (?1 || '%')) DESC, cached_at DESC
                 LIMIT ?2"
            };
            if term.is_empty() {
                let mut stmt = conn.prepare(sql)?;
                let rows = stmt.query_map([limit as i64 * 2], |r| r.get::<_, String>(0))?;
                for json in rows.flatten() {
                    if let Ok(sc) = serde_json::from_str::<ScryfallCard>(&json) {
                        if sc.is_paper() {
                            let card = CatalogCard::from_scryfall(&sc, "scryfall_cache");
                            if matches_ci(&card) && seen.insert(card.canonical_key.clone()) {
                                results.push(card);
                            }
                        }
                    }
                    if results.len() >= limit {
                        return Ok(results);
                    }
                }
            } else {
                let mut stmt = conn.prepare(sql)?;
                let rows =
                    stmt.query_map(params![term, limit as i64 * 2], |r| r.get::<_, String>(0))?;
                for json in rows.flatten() {
                    if let Ok(sc) = serde_json::from_str::<ScryfallCard>(&json) {
                        if sc.is_paper() {
                            let card = CatalogCard::from_scryfall(&sc, "scryfall_cache");
                            if matches_ci(&card) && seen.insert(card.canonical_key.clone()) {
                                results.push(card);
                            }
                        }
                    }
                    if results.len() >= limit {
                        return Ok(results);
                    }
                }
            };
        }

        // 2. Search offline oracle-cards.db if still below limit
        if results.len() < limit {
            if let Some(path) = oracle_db_path.filter(|p| p.is_file()) {
                if let Ok(oconn) =
                    Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
                {
                    let mut stmt = if term.is_empty() {
                        oconn.prepare("SELECT json FROM oracle_cards LIMIT ?1")?
                    } else {
                        oconn.prepare(
                            "SELECT json FROM oracle_cards
                             WHERE name LIKE ('%' || ?1 || '%')
                             ORDER BY (name = ?1 COLLATE NOCASE) DESC, (name LIKE (?1 || '%')) DESC
                             LIMIT ?2",
                        )?
                    };
                    let max_rows = (limit - results.len()) as i64 * 2;
                    let json_rows: Vec<String> = if term.is_empty() {
                        stmt.query_map([max_rows], |r| r.get::<_, String>(0))?
                            .flatten()
                            .collect()
                    } else {
                        stmt.query_map(params![term, max_rows], |r| r.get::<_, String>(0))?
                            .flatten()
                            .collect()
                    };
                    for json in json_rows {
                        if let Ok(sc) = serde_json::from_str::<ScryfallCard>(&json) {
                            if sc.is_paper() {
                                let card = CatalogCard::from_scryfall(&sc, "oracle_bulk");
                                if matches_ci(&card) && seen.insert(card.canonical_key.clone()) {
                                    results.push(card);
                                }
                            }
                        }
                        if results.len() >= limit {
                            break;
                        }
                    }
                }
            };
        }

        // 3. Fallback to owned cards/printings not in scryfall_cache
        if results.len() < limit {
            let owned = Self::load_owned_catalog(conn, None)?;
            for card in owned {
                let name_match = term.is_empty()
                    || card.name.to_lowercase().contains(&term)
                    || card
                        .printed_name
                        .as_deref()
                        .is_some_and(|p| p.to_lowercase().contains(&term));
                if name_match && matches_ci(&card) && seen.insert(card.canonical_key.clone()) {
                    results.push(card);
                    if results.len() >= limit {
                        break;
                    }
                }
            }
        }

        Ok(results)
    }

    /// Load an extended local catalog pool (owned + cached Scryfall + offline oracle-cards.db)
    /// filtered cleanly by color identity without touching any network API.
    pub fn load_local_catalog_pool(
        conn: &Connection,
        oracle_db_path: Option<&Path>,
        color_identity_max: Option<&[String]>,
        max_cards: usize,
    ) -> AppResult<Vec<CatalogCard>> {
        Self::load_local_catalog_pool_targeted(
            conn,
            oracle_db_path,
            color_identity_max,
            &[],
            max_cards,
        )
    }

    /// Targeted catalog loader prioritizing color-compatible lands, role staples,
    /// and strategy-relevant keywords from offline `oracle-cards.db` instead of blind table-head truncation.
    pub fn load_local_catalog_pool_targeted(
        conn: &Connection,
        oracle_db_path: Option<&Path>,
        color_identity_max: Option<&[String]>,
        strategy_keywords: &[String],
        max_cards: usize,
    ) -> AppResult<Vec<CatalogCard>> {
        let cap = max_cards.clamp(10, 2500);
        let mut results = Self::load_owned_catalog(conn, oracle_db_path)?;
        let ci_allowed: Option<HashSet<String>> =
            color_identity_max.map(|list| list.iter().map(|c| c.to_uppercase()).collect());
        let matches_ci = |card: &CatalogCard| -> bool {
            match &ci_allowed {
                None => true,
                Some(allowed) => card
                    .color_identity
                    .iter()
                    .all(|c| allowed.contains(&c.to_uppercase())),
            }
        };

        results.retain(matches_ci);
        let mut seen: HashSet<String> = results.iter().map(|c| c.canonical_key.clone()).collect();

        if results.len() < cap {
            let mut stmt = conn.prepare(
                "SELECT raw_json, cached_at FROM scryfall_cache
                 GROUP BY COALESCE(oracle_id, scryfall_id)
                 ORDER BY cached_at DESC
                 LIMIT ?1",
            )?;
            let rows = stmt.query_map([(cap * 3) as i64], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
            })?;
            for (json, cached_at) in rows.flatten() {
                if let Ok(sc) = serde_json::from_str::<ScryfallCard>(&json) {
                    if sc.is_paper() {
                        let mut card = CatalogCard::from_scryfall(&sc, "scryfall_cache");
                        card.price_updated_at = cached_at;
                        if matches_ci(&card) && seen.insert(card.canonical_key.clone()) {
                            results.push(card);
                            if results.len() >= cap {
                                return Ok(results);
                            }
                        }
                    }
                }
            }
        }

        // Also scan cached printings not yet resolved from scryfall_cache if price_eur / oracle_text is present
        if results.len() < cap {
            let mut stmt = conn.prepare(
                "SELECT c.name, c.oracle_id, p.scryfall_id, p.printed_name, p.mana_cost, p.cmc,
                        p.type_line, p.oracle_text, p.colors, p.color_identity, p.rarity,
                        p.set_code, p.collector_number, p.image_small, p.image_url, p.edhrec_rank,
                        p.price_eur, p.updated_at
                 FROM cards c
                 JOIN printings p ON p.card_id = c.id
                 WHERE p.oracle_text IS NOT NULL
                 GROUP BY COALESCE(c.oracle_id, LOWER(c.name))
                 ORDER BY (p.lang = 'en') DESC, (p.price_eur IS NOT NULL) DESC, COALESCE(p.edhrec_rank, 999999) ASC
                 LIMIT ?1",
            )?;
            if let Ok(rows) = stmt.query_map([cap as i64], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, Option<f64>>(5)?,
                    r.get::<_, Option<String>>(6)?,
                    r.get::<_, Option<String>>(7)?,
                    r.get::<_, Option<String>>(8)?,
                    r.get::<_, Option<String>>(9)?,
                    r.get::<_, Option<String>>(10)?,
                    r.get::<_, Option<String>>(11)?,
                    r.get::<_, Option<String>>(12)?,
                    r.get::<_, Option<String>>(13)?,
                    r.get::<_, Option<String>>(14)?,
                    r.get::<_, Option<i64>>(15)?,
                    r.get::<_, Option<i64>>(16)?,
                    r.get::<_, Option<String>>(17)?,
                ))
            }) {
                for row in rows.flatten() {
                    let oid = row
                        .1
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_lowercase());
                    let canonical_key = oid
                        .as_ref()
                        .map(|id| format!("oracle:{id}"))
                        .unwrap_or_else(|| format!("name:{}", row.0.trim().to_lowercase()));
                    let colors: Vec<String> = row
                        .8
                        .as_deref()
                        .and_then(|s| serde_json::from_str(s).ok())
                        .unwrap_or_default();
                    let color_identity: Vec<String> = row
                        .9
                        .as_deref()
                        .and_then(|s| serde_json::from_str(s).ok())
                        .unwrap_or_default();
                    let card = CatalogCard {
                        canonical_key,
                        oracle_id: oid,
                        scryfall_id: row.2,
                        name: row.0,
                        printed_name: row.3,
                        mana_cost: row.4,
                        cmc: row.5,
                        type_line: row.6.unwrap_or_default(),
                        oracle_text: row.7.unwrap_or_default(),
                        colors,
                        color_identity,
                        rarity: row.10,
                        set_code: row.11,
                        collector_number: row.12,
                        legalities: HashMap::new(),
                        image_small: row.13,
                        image_normal: row.14,
                        edhrec_rank: row.15,
                        price_eur_cents: row.16,
                        price_updated_at: row.17,
                        power: None,
                        toughness: None,
                        loyalty: None,
                        faces: Vec::new(),
                        source: "local_printing".to_string(),
                    };
                    if matches_ci(&card) && seen.insert(card.canonical_key.clone()) {
                        results.push(card);
                        if results.len() >= cap {
                            return Ok(results);
                        }
                    }
                }
            };
        }

        if results.len() < cap {
            if let Some(path) = oracle_db_path.filter(|p| p.is_file()) {
                if let Ok(oconn) =
                    Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
                {
                    let mut has_rich_cols = false;
                    if let Ok(mut p_stmt) = oconn.prepare("PRAGMA table_info(oracle_cards)") {
                        if let Ok(cols) = p_stmt.query_map([], |r| r.get::<_, String>(1)) {
                            let names: HashSet<String> =
                                cols.flatten().map(|s| s.to_lowercase()).collect();
                            has_rich_cols = names.contains("kind")
                                && names.contains("rules")
                                && names.contains("colors");
                        }
                    }

                    let push_oracle_sql =
                        |sql: &str,
                         bind_limit: Option<i64>,
                         results: &mut Vec<CatalogCard>,
                         seen: &mut HashSet<String>| {
                            if results.len() >= cap {
                                return;
                            }
                            if let Ok(mut stmt) = oconn.prepare(sql) {
                                let collected: Vec<String> = if let Some(lim) = bind_limit {
                                    stmt.query_map([lim], |r| r.get::<_, String>(0))
                                        .map(|rows| rows.flatten().collect())
                                        .unwrap_or_default()
                                } else {
                                    stmt.query_map([], |r| r.get::<_, String>(0))
                                        .map(|rows| rows.flatten().collect())
                                        .unwrap_or_default()
                                };
                                for json in collected {
                                    if let Ok(sc) = serde_json::from_str::<ScryfallCard>(&json) {
                                        if sc.is_paper() {
                                            let card =
                                                CatalogCard::from_scryfall(&sc, "oracle_bulk");
                                            if matches_ci(&card)
                                                && seen.insert(card.canonical_key.clone())
                                            {
                                                results.push(card);
                                                if results.len() >= cap {
                                                    break;
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        };

                    if has_rich_cols {
                        let mut ci_clauses = Vec::new();
                        if let Some(ref allowed) = ci_allowed {
                            for col in ["W", "U", "B", "R", "G"] {
                                if !allowed.contains(col) {
                                    ci_clauses
                                        .push(format!("COALESCE(colors, '') NOT LIKE '%{col}%'"));
                                }
                            }
                        }
                        let ci_where = if ci_clauses.is_empty() {
                            "1=1".to_string()
                        } else {
                            ci_clauses.join(" AND ")
                        };

                        // Pass A: Lands compatible with commander's identity
                        let land_sql = format!(
                            "SELECT json FROM oracle_cards WHERE ({ci_where}) AND LOWER(COALESCE(kind, '')) LIKE '%land%' LIMIT ?1"
                        );
                        push_oracle_sql(
                            &land_sql,
                            Some(((cap / 6).max(80)) as i64),
                            &mut results,
                            &mut seen,
                        );

                        // Pass B: Strategy-specific keywords if supplied
                        let clean_kws: Vec<String> = strategy_keywords
                            .iter()
                            .map(|k| k.trim().to_lowercase().replace('\'', "").replace('%', ""))
                            .filter(|k| k.len() >= 3 && k.len() <= 40)
                            .take(8)
                            .collect();
                        if !clean_kws.is_empty() && results.len() < cap {
                            let kw_or = clean_kws
                                .iter()
                                .map(|k| format!("(LOWER(COALESCE(rules, '')) LIKE '%{k}%' OR LOWER(COALESCE(kind, '')) LIKE '%{k}%')"))
                                .collect::<Vec<_>>()
                                .join(" OR ");
                            let strat_sql = format!(
                                "SELECT json FROM oracle_cards WHERE ({ci_where}) AND ({kw_or}) ORDER BY COALESCE(mana, 99) ASC LIMIT ?1"
                            );
                            push_oracle_sql(
                                &strat_sql,
                                Some(((cap / 2).max(250)) as i64),
                                &mut results,
                                &mut seen,
                            );
                        }

                        // Pass C: Functional Commander staples (ramp, draw, removal, wipes, tutors)
                        if results.len() < cap {
                            let staple_sql = format!(
                                "SELECT json FROM oracle_cards WHERE ({ci_where}) AND (
                                    LOWER(COALESCE(rules, '')) LIKE '%add {{%'
                                    OR LOWER(COALESCE(rules, '')) LIKE '%draw %'
                                    OR LOWER(COALESCE(rules, '')) LIKE '%destroy target%'
                                    OR LOWER(COALESCE(rules, '')) LIKE '%exile target%'
                                    OR LOWER(COALESCE(rules, '')) LIKE '%counter target%'
                                    OR LOWER(COALESCE(rules, '')) LIKE '%search your library%'
                                    OR LOWER(COALESCE(rules, '')) LIKE '%destroy all%'
                                ) ORDER BY COALESCE(mana, 99) ASC LIMIT ?1"
                            );
                            push_oracle_sql(
                                &staple_sql,
                                Some((cap.saturating_sub(results.len()) * 2).max(200) as i64),
                                &mut results,
                                &mut seen,
                            );
                        }

                        // Pass D: Broad sweep up to cap ordered by low mana curve
                        if results.len() < cap {
                            let broad_sql = format!(
                                "SELECT json FROM oracle_cards WHERE ({ci_where}) ORDER BY COALESCE(mana, 99) ASC LIMIT ?1"
                            );
                            push_oracle_sql(
                                &broad_sql,
                                Some((cap.saturating_sub(results.len()) * 2).max(200) as i64),
                                &mut results,
                                &mut seen,
                            );
                        }
                    } else {
                        push_oracle_sql(
                            "SELECT json FROM oracle_cards LIMIT ?1",
                            Some(8000),
                            &mut results,
                            &mut seen,
                        );
                    }
                }
            };
        }

        Ok(results)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CatalogPrintingOption {
    pub scryfall_id: Option<String>,
    pub oracle_id: Option<String>,
    pub name: String,
    pub printed_name: Option<String>,
    pub set_code: Option<String>,
    pub collector_number: Option<String>,
    pub lang: Option<String>,
    pub image_small: Option<String>,
    pub image_normal: Option<String>,
    pub source: String,
}

impl CardCatalogRepository {
    /// List locally cached/owned printings for a card by oracle_id or name without network access.
    pub fn list_printings_offline(
        conn: &Connection,
        oracle_db_path: Option<&Path>,
        oracle_id: Option<&str>,
        card_name: &str,
        limit: usize,
    ) -> AppResult<Vec<CatalogPrintingOption>> {
        let cap = limit.clamp(1, 50);
        let mut out: Vec<CatalogPrintingOption> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        let clean_name = card_name.trim().to_lowercase();
        let front_name = normalize_card_name(card_name);

        fn push_opt(
            out: &mut Vec<CatalogPrintingOption>,
            seen: &mut HashSet<String>,
            cap: usize,
            opt: CatalogPrintingOption,
        ) {
            let key = format!(
                "{}:{}:{}",
                opt.scryfall_id.as_deref().unwrap_or(""),
                opt.set_code.as_deref().unwrap_or("").to_uppercase(),
                opt.collector_number.as_deref().unwrap_or("")
            );
            if seen.insert(key) && out.len() < cap {
                out.push(opt);
            };
        }

        // 1. Owned printings table
        if !clean_name.is_empty() {
            let mut stmt = conn.prepare(
                "SELECT p.scryfall_id, c.oracle_id, c.name, p.printed_name, p.set_code, p.collector_number, p.lang, p.image_small, p.image_url
                 FROM cards c
                 JOIN printings p ON p.card_id = c.id
                 WHERE LOWER(c.name) = ?1 OR (?2 != '' AND LOWER(c.oracle_id) = ?2)
                 ORDER BY (p.lang = 'en') DESC, p.set_code ASC
                 LIMIT ?3",
            )?;
            let oid_clean = oracle_id.unwrap_or("").trim().to_lowercase();
            let rows = stmt.query_map(params![clean_name, oid_clean, cap as i64], |r| {
                Ok(CatalogPrintingOption {
                    scryfall_id: r.get(0)?,
                    oracle_id: r.get(1)?,
                    name: r.get(2)?,
                    printed_name: r.get(3)?,
                    set_code: r.get::<_, Option<String>>(4)?.map(|s| s.to_uppercase()),
                    collector_number: r.get(5)?,
                    lang: r.get(6)?,
                    image_small: r.get(7)?,
                    image_normal: r.get(8)?,
                    source: "inventory_printing".to_string(),
                })
            })?;
            for r in rows.flatten() {
                push_opt(&mut out, &mut seen, cap, r);
            }
        }

        // 2. Scryfall cache
        if out.len() < cap {
            let oid_clean = oracle_id.unwrap_or("").trim().to_lowercase();
            let mut stmt = conn.prepare(
                "SELECT raw_json FROM scryfall_cache
                 WHERE (?1 != '' AND LOWER(oracle_id) = ?1)
                    OR name_normalized = ?2
                    OR name_normalized = ?3
                 ORDER BY (lang = 'en') DESC, cached_at DESC
                 LIMIT ?4",
            )?;
            let rows = stmt.query_map(
                params![oid_clean, clean_name, front_name, cap as i64 * 2],
                |r| r.get::<_, String>(0),
            )?;
            for json in rows.flatten() {
                if let Ok(sc) = serde_json::from_str::<ScryfallCard>(&json) {
                    push_opt(
                        &mut out,
                        &mut seen,
                        cap,
                        CatalogPrintingOption {
                            scryfall_id: Some(sc.id.clone()),
                            oracle_id: sc.oracle_id.clone(),
                            name: sc.name.clone(),
                            printed_name: sc.printed_name.clone(),
                            set_code: Some(sc.set.to_uppercase()),
                            collector_number: Some(sc.collector_number.clone()),
                            lang: sc.lang.clone(),
                            image_small: sc.get_image_url("small"),
                            image_normal: sc.get_image_url("normal"),
                            source: "scryfall_cache".to_string(),
                        },
                    );
                }
                if out.len() >= cap {
                    break;
                }
            }
        }

        // 3. Offline oracle bulk fallback (if still empty)
        if out.is_empty() {
            if let Some(card) = Self::resolve_local(conn, oracle_db_path, oracle_id, card_name)? {
                push_opt(
                    &mut out,
                    &mut seen,
                    cap,
                    CatalogPrintingOption {
                        scryfall_id: card.scryfall_id,
                        oracle_id: card.oracle_id,
                        name: card.name,
                        printed_name: card.printed_name,
                        set_code: card.set_code,
                        collector_number: card.collector_number,
                        lang: Some("en".to_string()),
                        image_small: card.image_small,
                        image_normal: card.image_normal,
                        source: card.source,
                    },
                );
            };
        }

        Ok(out)
    }
}

trait OptionalOkExt<T> {
    fn optional_ok(self) -> Result<Option<T>, rusqlite::Error>;
}

impl<T> OptionalOkExt<T> for Result<T, rusqlite::Error> {
    fn optional_ok(self) -> Result<Option<T>, rusqlite::Error> {
        match self {
            Ok(v) => Ok(Some(v)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(e),
        }
    }
}
