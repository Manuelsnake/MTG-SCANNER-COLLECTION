use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::Mutex;
use uuid::Uuid;

use super::availability::{
    normalize_card_name, AvailabilitySnapshot, CardAvailabilitySummary,
    CollectionAvailabilityService, DeckUsageRef,
};
use super::catalog::{CardCatalogRepository, CatalogCard};
use super::legality::{is_official_commander_banned, load_cached_game_changers};
use crate::error::{AppError, AppResult};

const SPELLBOOK_DEFAULT_BASE_URL: &str = "https://backend.commanderspellbook.com";
const SPELLBOOK_CACHE_TTL_SECS: i64 = 86_400; // 24h
const SPELLBOOK_MIN_INTERVAL_MS: u64 = 800;
const SPELLBOOK_DEFAULT_COOLDOWN_SECS: i64 = 120;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum VerificationTier {
    DocumentedCombo,
    DeterministicSynergy,
    MechanicalAffinity,
    HeuristicSynergy,
}

impl VerificationTier {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::DocumentedCombo => "documented_combo",
            Self::DeterministicSynergy => "deterministic_synergy",
            Self::MechanicalAffinity => "mechanical_affinity",
            Self::HeuristicSynergy => "heuristic_synergy",
        }
    }

    pub fn display_label_it(&self) -> &'static str {
        match self {
            Self::DocumentedCombo => "Combo documentata da fonte verificabile",
            Self::DeterministicSynergy => "Sinergia deterministica Oracle",
            Self::MechanicalAffinity => "Affinità meccanica diretta",
            Self::HeuristicSynergy => "Sinergia esplorativa (euristica)",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InteractionKind {
    SimpleSynergy,
    ValueEngine,
    FiniteCombo,
    InfiniteCombo,
    WinCondition,
}

impl InteractionKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::SimpleSynergy => "simple_synergy",
            Self::ValueEngine => "value_engine",
            Self::FiniteCombo => "finite_combo",
            Self::InfiniteCombo => "infinite_combo",
            Self::WinCondition => "win_condition",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum GrimorioMode {
    Collection,
    Deck,
    Commander,
    DocumentedCombos,
    SelectedCards,
    Discover,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BracketWarning {
    pub severity: String, // "banned" | "bracket" | "house_rule" | "game_changer"
    pub title: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SynergyPieceStatus {
    pub name: String,
    pub oracle_id: Option<String>,
    #[serde(default)]
    pub printed_name: Option<String>,
    #[serde(default)]
    pub scryfall_id: Option<String>,
    #[serde(default)]
    pub set_code: Option<String>,
    #[serde(default)]
    pub collector_number: Option<String>,
    #[serde(default)]
    pub image_small: Option<String>,
    #[serde(default)]
    pub image_normal: Option<String>,
    #[serde(default)]
    pub mana_cost: Option<String>,
    #[serde(default)]
    pub type_line: Option<String>,
    #[serde(default)]
    pub price_eur_cents: Option<i64>,
    pub required_quantity: u32,
    pub owned_physical: i64,
    pub assigned_or_loaned: i64,
    pub physically_available: i64,
    pub requested_by_decks: i64,
    pub requested_in_other_decks: i64,
    pub in_target_deck: bool,
    pub is_commander: bool,
    pub availability_tag: String, // "available_owned" | "owned_elsewhere" | "loaned_out" | "missing"
    pub zones: Vec<String>,
    pub battlefield_state: String,
    pub exile_state: String,
    pub library_state: String,
    pub graveyard_state: String,
    pub must_be_commander: bool,
    pub deck_usages: Vec<DeckUsageRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SynergyResult {
    pub id: String,
    pub title: String,
    pub verification_tier: VerificationTier,
    pub verification_label: String,
    pub interaction_kind: InteractionKind,
    pub source_label: String,
    pub source_url: Option<String>,
    pub cached_from_offline: bool,
    pub cards: Vec<SynergyPieceStatus>,
    pub color_identity: Vec<String>,
    pub effects: Vec<String>,
    pub steps: Vec<String>,
    pub prerequisites: Vec<String>,
    pub mana_needed: String,
    pub requirements: Vec<String>,
    pub notes: String,
    #[serde(default)]
    pub original_effects_en: Vec<String>,
    #[serde(default)]
    pub original_steps_en: Vec<String>,
    #[serde(default)]
    pub original_prerequisites_en: Vec<String>,
    #[serde(default)]
    pub has_assisted_translation: bool,
    pub all_pieces_owned: bool,
    pub all_pieces_physically_available: bool,
    pub missing_piece_names: Vec<String>,
    pub loaned_or_conflicted_pieces: Vec<String>,
    pub involves_game_changer: bool,
    pub is_early_two_card_infinite: bool,
    pub banned_pieces: Vec<String>,
    pub bracket_warnings: Vec<BracketWarning>,
    pub score: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrimorioRequest {
    pub mode: GrimorioMode,
    #[serde(default)]
    pub deck_id: Option<String>,
    #[serde(default)]
    pub deck_name: Option<String>,
    #[serde(default)]
    pub commander_names: Vec<String>,
    #[serde(default)]
    pub card_names: Vec<String>,
    #[serde(default)]
    pub query: Option<String>,
    #[serde(default)]
    pub only_owned: bool,
    #[serde(default)]
    pub only_physically_available: bool,
    #[serde(default)]
    pub include_documented: Option<bool>,
    #[serde(default)]
    pub include_deterministic: Option<bool>,
    #[serde(default)]
    pub include_heuristic: Option<bool>,
    #[serde(default)]
    pub color_identity_max: Option<Vec<String>>,
    #[serde(default)]
    pub format: Option<String>,
    #[serde(default)]
    pub bracket_profile_id: Option<String>,
    #[serde(default)]
    pub offline_only: bool,
    #[serde(default)]
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrimorioTelemetry {
    pub elapsed_ms: u64,
    pub seed_cards_count: usize,
    pub catalog_cards_inspected: usize,
    pub spellbook_status: String, // "online_fresh" | "cache_hit" | "cache_stale" | "offline_skipped" | "unavailable"
    pub cache_hit: bool,
    pub total_documented: usize,
    pub total_deterministic: usize,
    pub total_heuristic: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrimorioResponse {
    pub mode: GrimorioMode,
    pub scope_label: String,
    pub results: Vec<SynergyResult>,
    pub telemetry: GrimorioTelemetry,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SynergyBookmark {
    pub id: String,
    pub title: String,
    pub verification_tier: VerificationTier,
    pub interaction_kind: InteractionKind,
    pub source_label: String,
    pub source_url: Option<String>,
    pub cards: Vec<String>,
    pub notes: Option<String>,
    pub payload: SynergyResult,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveBookmarkRequest {
    #[serde(default)]
    pub id: Option<String>,
    pub result: SynergyResult,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpellbookResponse {
    #[serde(default)]
    pub next: Option<String>,
    pub results: SpellbookResults,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpellbookResults {
    #[serde(default)]
    pub included: Vec<SpellbookVariant>,
    #[serde(default)]
    pub almost_included: Vec<SpellbookVariant>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpellbookVariantListResponse {
    #[serde(default)]
    pub next: Option<String>,
    #[serde(default)]
    pub results: Vec<SpellbookVariant>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpellbookVariant {
    pub id: String,
    #[serde(default)]
    pub uses: Vec<SpellbookUse>,
    #[serde(default)]
    pub produces: Vec<SpellbookEffect>,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub mana_needed: String,
    #[serde(default)]
    pub easy_prerequisites: String,
    #[serde(default)]
    pub notable_prerequisites: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub requires: Vec<SpellbookRequirement>,
    #[serde(default)]
    pub identity: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpellbookUse {
    pub card: SpellbookNamed,
    #[serde(default = "default_one")]
    pub quantity: u32,
    #[serde(default)]
    pub zone_locations: Vec<String>,
    #[serde(default)]
    pub battlefield_card_state: String,
    #[serde(default)]
    pub exile_card_state: String,
    #[serde(default)]
    pub library_card_state: String,
    #[serde(default)]
    pub graveyard_card_state: String,
    #[serde(default)]
    pub must_be_commander: bool,
}

fn default_one() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpellbookRequirement {
    pub template: SpellbookNamed,
    #[serde(default = "default_one")]
    pub quantity: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpellbookNamed {
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpellbookEffect {
    pub feature: SpellbookNamed,
}

#[derive(Default)]
struct ClientRateState {
    last_request_ms: i64,
    cooldown_until_epoch: i64,
}

#[derive(Clone)]
pub struct SpellbookClient {
    base_url: String,
    http: reqwest::Client,
    rate_state: Arc<Mutex<ClientRateState>>,
}

impl Default for SpellbookClient {
    fn default() -> Self {
        Self::new(SPELLBOOK_DEFAULT_BASE_URL)
    }
}

impl SpellbookClient {
    pub fn new(base_url: &str) -> Self {
        let http = reqwest::Client::builder()
            .user_agent("ManaTeca-Grimorio/0.2.21")
            .timeout(Duration::from_secs(18))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            base_url: base_url.trim_end_matches('/').to_string(),
            http,
            rate_state: Arc::new(Mutex::new(ClientRateState::default())),
        }
    }

    pub async fn find_my_combos(
        &self,
        conn: &Arc<std::sync::Mutex<Connection>>,
        main_cards: &[String],
        commanders: &[String],
        offline_only: bool,
    ) -> (Vec<SpellbookVariant>, Vec<SpellbookVariant>, String, bool) {
        let mut norm_main: Vec<String> = main_cards
            .iter()
            .map(|c| c.trim().to_string())
            .filter(|c| !c.is_empty())
            .collect();
        norm_main.sort_by_key(|a| normalize_card_name(a));
        norm_main.dedup_by(|a, b| normalize_card_name(a) == normalize_card_name(b));
        norm_main.truncate(120);

        let mut norm_cmd: Vec<String> = commanders
            .iter()
            .map(|c| c.trim().to_string())
            .filter(|c| !c.is_empty())
            .collect();
        norm_cmd.sort_by_key(|a| normalize_card_name(a));
        norm_cmd.dedup_by(|a, b| normalize_card_name(a) == normalize_card_name(b));
        norm_cmd.truncate(5);

        if norm_main.is_empty() && norm_cmd.is_empty() {
            return (Vec::new(), Vec::new(), "offline_skipped".to_string(), false);
        }

        let sig_payload = serde_json::json!({
            "kind": "find-my-combos",
            "main": norm_main,
            "commanders": norm_cmd,
        });
        let sig_str = sig_payload.to_string();
        let cache_key = hash_cache_key(&sig_str);

        if let Some((cached, stale)) = read_cached_payload::<SpellbookResults>(conn, &cache_key) {
            if !stale || offline_only {
                let status = if stale { "cache_stale" } else { "cache_hit" };
                return (
                    cached.included,
                    cached.almost_included,
                    status.to_string(),
                    true,
                );
            }
        } else if offline_only {
            return (Vec::new(), Vec::new(), "offline_skipped".to_string(), false);
        }

        // Wait for minimum request spacing or fail immediately if in 429 cooldown
        if !self.acquire_slot_or_check_cooldown().await {
            if let Some((cached, _)) = read_cached_payload::<SpellbookResults>(conn, &cache_key) {
                return (
                    cached.included,
                    cached.almost_included,
                    "cache_stale".to_string(),
                    true,
                );
            }
            return (Vec::new(), Vec::new(), "unavailable".to_string(), false);
        }

        let main_json: Vec<_> = norm_main
            .iter()
            .map(|c| serde_json::json!({"card": c, "quantity": 1}))
            .collect();
        let cmd_json: Vec<_> = norm_cmd
            .iter()
            .map(|c| serde_json::json!({"card": c, "quantity": 1}))
            .collect();
        let payload = serde_json::json!({"main": main_json, "commanders": cmd_json});
        let url = format!("{}/find-my-combos", self.base_url);

        match self
            .http
            .post(&url)
            .query(&[("limit", "40"), ("offset", "0")])
            .json(&payload)
            .send()
            .await
        {
            Ok(resp) => {
                if resp.status().as_u16() == 429 {
                    let retry_after = resp
                        .headers()
                        .get("retry-after")
                        .and_then(|v| v.to_str().ok())
                        .and_then(|s| s.parse::<i64>().ok())
                        .unwrap_or(SPELLBOOK_DEFAULT_COOLDOWN_SECS);
                    self.trigger_cooldown(retry_after).await;
                    if let Some((cached, _)) =
                        read_cached_payload::<SpellbookResults>(conn, &cache_key)
                    {
                        return (
                            cached.included,
                            cached.almost_included,
                            "cache_stale".to_string(),
                            true,
                        );
                    }
                    return (Vec::new(), Vec::new(), "unavailable".to_string(), false);
                }

                if !resp.status().is_success() {
                    if let Some((cached, _)) =
                        read_cached_payload::<SpellbookResults>(conn, &cache_key)
                    {
                        return (
                            cached.included,
                            cached.almost_included,
                            "cache_stale".to_string(),
                            true,
                        );
                    }
                    return (Vec::new(), Vec::new(), "unavailable".to_string(), false);
                }

                match resp.json::<SpellbookResponse>().await {
                    Ok(parsed) => {
                        write_cached_payload(conn, &cache_key, &sig_str, &parsed.results);
                        (
                            parsed.results.included,
                            parsed.results.almost_included,
                            "online_fresh".to_string(),
                            false,
                        )
                    }
                    Err(_) => (Vec::new(), Vec::new(), "unavailable".to_string(), false),
                }
            }
            Err(_) => {
                if let Some((cached, _)) = read_cached_payload::<SpellbookResults>(conn, &cache_key)
                {
                    return (
                        cached.included,
                        cached.almost_included,
                        "cache_stale".to_string(),
                        true,
                    );
                }
                (Vec::new(), Vec::new(), "unavailable".to_string(), false)
            }
        }
    }

    pub async fn search_variants(
        &self,
        conn: &Arc<std::sync::Mutex<Connection>>,
        query_text: &str,
        offline_only: bool,
    ) -> (Vec<SpellbookVariant>, String, bool) {
        let trimmed = query_text.trim();
        if trimmed.is_empty() {
            return (Vec::new(), "offline_skipped".to_string(), false);
        }

        let sig_str = serde_json::json!({
            "kind": "variants-search",
            "q": trimmed.to_lowercase(),
        })
        .to_string();
        let cache_key = hash_cache_key(&sig_str);

        if let Some((cached, stale)) =
            read_cached_payload::<Vec<SpellbookVariant>>(conn, &cache_key)
        {
            if !stale || offline_only {
                let status = if stale { "cache_stale" } else { "cache_hit" };
                return (cached, status.to_string(), true);
            }
        } else if offline_only {
            return (Vec::new(), "offline_skipped".to_string(), false);
        }

        if !self.acquire_slot_or_check_cooldown().await {
            if let Some((cached, _)) =
                read_cached_payload::<Vec<SpellbookVariant>>(conn, &cache_key)
            {
                return (cached, "cache_stale".to_string(), true);
            }
            return (Vec::new(), "unavailable".to_string(), false);
        }

        let url = format!("{}/variants/", self.base_url);
        match self
            .http
            .get(&url)
            .query(&[("q", trimmed), ("limit", "25")])
            .send()
            .await
        {
            Ok(resp) => {
                if resp.status().as_u16() == 429 {
                    self.trigger_cooldown(SPELLBOOK_DEFAULT_COOLDOWN_SECS).await;
                    if let Some((cached, _)) =
                        read_cached_payload::<Vec<SpellbookVariant>>(conn, &cache_key)
                    {
                        return (cached, "cache_stale".to_string(), true);
                    }
                    return (Vec::new(), "unavailable".to_string(), false);
                }
                if !resp.status().is_success() {
                    return (Vec::new(), "unavailable".to_string(), false);
                }
                match resp.json::<SpellbookVariantListResponse>().await {
                    Ok(parsed) => {
                        write_cached_payload(conn, &cache_key, &sig_str, &parsed.results);
                        (parsed.results, "online_fresh".to_string(), false)
                    }
                    Err(_) => (Vec::new(), "unavailable".to_string(), false),
                }
            }
            Err(_) => {
                if let Some((cached, _)) =
                    read_cached_payload::<Vec<SpellbookVariant>>(conn, &cache_key)
                {
                    return (cached, "cache_stale".to_string(), true);
                }
                (Vec::new(), "unavailable".to_string(), false)
            }
        }
    }

    async fn acquire_slot_or_check_cooldown(&self) -> bool {
        let now_ms = Utc::now().timestamp_millis();
        let now_sec = Utc::now().timestamp();
        let wait_ms = {
            let guard = self.rate_state.lock().await;
            if now_sec < guard.cooldown_until_epoch {
                return false;
            }
            let elapsed = now_ms.saturating_sub(guard.last_request_ms);
            if elapsed < SPELLBOOK_MIN_INTERVAL_MS as i64 {
                (SPELLBOOK_MIN_INTERVAL_MS as i64 - elapsed) as u64
            } else {
                0
            }
        };

        if wait_ms > 0 {
            tokio::time::sleep(Duration::from_millis(wait_ms)).await;
        }

        let mut guard = self.rate_state.lock().await;
        if Utc::now().timestamp() < guard.cooldown_until_epoch {
            return false;
        }
        guard.last_request_ms = Utc::now().timestamp_millis();
        true
    }

    async fn trigger_cooldown(&self, seconds: i64) {
        let capped = seconds.clamp(15, 600);
        let mut guard = self.rate_state.lock().await;
        guard.cooldown_until_epoch = Utc::now().timestamp() + capped;
    }
}

fn hash_cache_key(signature: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(signature.as_bytes());
    format!("{:x}", hasher.finalize())
}

fn read_cached_payload<T: for<'de> Deserialize<'de>>(
    conn: &Arc<std::sync::Mutex<Connection>>,
    cache_key: &str,
) -> Option<(T, bool)> {
    let guard = conn.lock().ok()?;
    let (json, expires_at): (String, i64) = guard
        .query_row(
            "SELECT payload_json, expires_at FROM lab_spellbook_cache WHERE cache_key = ?1",
            params![cache_key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .ok()??;
    let parsed: T = serde_json::from_str(&json).ok()?;
    let stale = Utc::now().timestamp() > expires_at;
    Some((parsed, stale))
}

fn write_cached_payload<T: Serialize>(
    conn: &Arc<std::sync::Mutex<Connection>>,
    cache_key: &str,
    query_signature: &str,
    payload: &T,
) {
    let Ok(json) = serde_json::to_string(payload) else {
        return;
    };
    let now = Utc::now().timestamp();
    let expires = now + SPELLBOOK_CACHE_TTL_SECS;
    if let Ok(guard) = conn.lock() {
        let _ = guard.execute(
            "INSERT INTO lab_spellbook_cache (cache_key, query_signature, payload_json, source_version, fetched_at, expires_at)
             VALUES (?1, ?2, ?3, 'commanderspellbook-v1', ?4, ?5)
             ON CONFLICT(cache_key) DO UPDATE SET
               payload_json = excluded.payload_json,
               fetched_at = excluded.fetched_at,
               expires_at = excluded.expires_at",
            params![cache_key, query_signature, json, now, expires],
        );
    }
}

#[derive(Debug, Clone)]
struct LoadedSeedDeck {
    label: String,
    commanders: Vec<String>,
    cards: Vec<String>,
    target_set: HashSet<String>,
}

/// Core M2 Grimorio analyzer combining:
/// 1) Verifiable documented combos from Commander Spellbook (DB cached + cooldown safe)
/// 2) Deterministic Oracle-text rule pairs (explicitly labeled as deterministic synergy)
/// 3) Heuristic archetype/tag affinities (explicitly labeled as unverified heuristic)
///
/// Strictly joined with physical availability (`CollectionAvailabilityService`) and legality.
pub async fn analyze_grimorio(
    conn: &Arc<std::sync::Mutex<Connection>>,
    oracle_db_path: Option<&Path>,
    spellbook: &SpellbookClient,
    request: &GrimorioRequest,
) -> AppResult<GrimorioResponse> {
    let started = std::time::Instant::now();
    let limit = request.limit.unwrap_or(60).clamp(5, 200);
    let include_doc = request.include_documented.unwrap_or(true);
    let include_det = if request.mode == GrimorioMode::DocumentedCombos {
        false
    } else {
        request.include_deterministic.unwrap_or(true)
    };
    let include_heu = if request.mode == GrimorioMode::DocumentedCombos {
        false
    } else {
        request.include_heuristic.unwrap_or(true)
    };

    let exclude_deck = match request.mode {
        GrimorioMode::Deck => request.deck_id.as_deref(),
        _ => None,
    };

    let (snapshot, owned_catalog, game_changers_norm, seed_deck, scope_label) = {
        let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
        let snap = CollectionAvailabilityService::compute_snapshot(&guard, exclude_deck)?;
        let owned = CardCatalogRepository::load_owned_catalog(&guard, oracle_db_path)?;
        let gc = load_cached_game_changers(&guard);
        let deck_loaded = if let Some(ref deck_id) = request.deck_id {
            load_deck_cards(&guard, deck_id)?
        } else {
            None
        };
        let label = build_scope_label(request, deck_loaded.as_ref(), snap.cards.len());
        (snap, owned, gc, deck_loaded, label)
    };

    let target_set: HashSet<String> = match &seed_deck {
        Some(d) => d.target_set.clone(),
        None => request
            .card_names
            .iter()
            .chain(request.commander_names.iter())
            .map(|n| normalize_card_name(n))
            .filter(|n| !n.is_empty())
            .collect(),
    };

    let seed_cards: Vec<String>;
    let seed_commanders: Vec<String>;

    match request.mode {
        GrimorioMode::Deck => {
            if let Some(ref d) = seed_deck {
                seed_commanders = d.commanders.clone();
                seed_cards = d.cards.clone();
            } else {
                seed_commanders = request.commander_names.clone();
                seed_cards = request.card_names.clone();
            }
        }
        GrimorioMode::Commander => {
            seed_commanders = request.commander_names.clone();
            seed_cards = owned_catalog
                .iter()
                .map(|c| c.name.clone())
                .take(90)
                .collect();
        }
        GrimorioMode::SelectedCards => {
            seed_commanders = request.commander_names.clone();
            seed_cards = if !request.card_names.is_empty() {
                request.card_names.clone()
            } else {
                owned_catalog
                    .iter()
                    .map(|c| c.name.clone())
                    .take(60)
                    .collect()
            };
        }
        GrimorioMode::Collection | GrimorioMode::DocumentedCombos => {
            seed_commanders = request.commander_names.clone();
            seed_cards = owned_catalog
                .iter()
                .filter(|c| !is_basic_land_name(&c.name))
                .map(|c| c.name.clone())
                .take(110)
                .collect();
        }
        GrimorioMode::Discover => {
            if !request.card_names.is_empty() {
                seed_commanders = request.commander_names.clone();
                seed_cards = request.card_names.clone();
            } else if let Some(ref d) = seed_deck {
                seed_commanders = d.commanders.clone();
                seed_cards = d.cards.clone();
            } else {
                seed_commanders = request.commander_names.clone();
                seed_cards = Vec::new();
            }
        }
    }

    // Build lookup map of catalog cards (owned + resolved seed/search cards)
    let mut catalog_by_norm: HashMap<String, CatalogCard> = HashMap::new();
    for card in owned_catalog {
        catalog_by_norm.insert(normalize_card_name(&card.name), card);
    }

    let extra_to_resolve: Vec<String> = seed_commanders
        .iter()
        .chain(seed_cards.iter())
        .chain(request.card_names.iter())
        .filter(|name| !catalog_by_norm.contains_key(&normalize_card_name(name)))
        .cloned()
        .collect();

    if !extra_to_resolve.is_empty() {
        let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
        for name in extra_to_resolve.into_iter().take(120) {
            if let Ok(Some(card)) =
                CardCatalogRepository::resolve_local(&guard, oracle_db_path, None, &name)
            {
                catalog_by_norm.insert(normalize_card_name(&card.name), card);
            }
        }
        // In Discover or SelectedCards with a query, pull matching local catalog cards too
        if let Some(ref q) = request.query {
            if !q.trim().is_empty() {
                if let Ok(found) = CardCatalogRepository::search_offline(
                    &guard,
                    oracle_db_path,
                    q,
                    request.color_identity_max.as_deref(),
                    35,
                ) {
                    for card in found {
                        catalog_by_norm.insert(normalize_card_name(&card.name), card);
                    }
                }
            }
        }
    }

    // 1. Documented combos via Commander Spellbook (DB cache first)
    let mut spellbook_status = "offline_skipped".to_string();
    let mut spellbook_cache_hit = false;
    let mut doc_variants: Vec<(SpellbookVariant, bool)> = Vec::new(); // (variant, cached_from_offline)

    if include_doc {
        let need_variant_search = request.query.as_ref().is_some_and(|q| !q.trim().is_empty())
            || (matches!(
                request.mode,
                GrimorioMode::Discover | GrimorioMode::Commander
            ) && !seed_commanders.is_empty()
                && seed_cards.len() <= 5)
            || (request.mode == GrimorioMode::SelectedCards && request.card_names.len() == 1);

        if !seed_cards.is_empty() || !seed_commanders.is_empty() {
            let (included, almost, status, hit) = spellbook
                .find_my_combos(conn, &seed_cards, &seed_commanders, request.offline_only)
                .await;
            spellbook_status = status.clone();
            spellbook_cache_hit = hit;
            let from_offline = status == "cache_hit" || status == "cache_stale";
            for v in included.into_iter().chain(almost) {
                doc_variants.push((v, from_offline));
            }
        }

        if need_variant_search {
            let search_expr = request
                .query
                .clone()
                .filter(|q| !q.trim().is_empty())
                .or_else(|| {
                    seed_commanders
                        .first()
                        .map(|c| format!("\"{}\"", c.replace('"', "")))
                })
                .or_else(|| {
                    request
                        .card_names
                        .first()
                        .map(|c| format!("\"{}\"", c.replace('"', "")))
                });

            if let Some(expr) = search_expr {
                let (variants, status, hit) = spellbook
                    .search_variants(conn, &expr, request.offline_only)
                    .await;
                if spellbook_status == "offline_skipped" {
                    spellbook_status = status.clone();
                    spellbook_cache_hit = hit;
                }
                let from_offline = status == "cache_hit" || status == "cache_stale";
                for v in variants {
                    if !doc_variants.iter().any(|(existing, _)| existing.id == v.id) {
                        doc_variants.push((v, from_offline));
                    }
                }
            }
        }
    }

    // Ensure every piece referenced by documented combos (including missing pieces!) is resolved locally for images/metadata
    let missing_piece_names_to_resolve: Vec<String> = doc_variants
        .iter()
        .flat_map(|(v, _)| v.uses.iter().map(|u| u.card.name.clone()))
        .filter(|name| !catalog_by_norm.contains_key(&normalize_card_name(name)))
        .collect();
    if !missing_piece_names_to_resolve.is_empty() {
        let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
        for name in missing_piece_names_to_resolve.into_iter().take(180) {
            let norm = normalize_card_name(&name);
            if catalog_by_norm.contains_key(&norm) {
                continue;
            }
            if let Ok(Some(card)) =
                CardCatalogRepository::resolve_local(&guard, oracle_db_path, None, &name)
            {
                catalog_by_norm.insert(norm, card);
            }
        }
    }

    let mut results: Vec<SynergyResult> = Vec::new();
    let seed_norm_set: HashSet<String> = seed_cards
        .iter()
        .chain(seed_commanders.iter())
        .map(|s| normalize_card_name(s))
        .collect();

    for (variant, from_offline) in doc_variants {
        let result = build_documented_result(
            variant,
            from_offline,
            &snapshot,
            &catalog_by_norm,
            &target_set,
            &game_changers_norm,
        );
        results.push(result);
    }

    // Build pool of local catalog cards to inspect for deterministic & heuristic pairs
    let mut local_pool: Vec<CatalogCard> = catalog_by_norm
        .values()
        .filter(|c| !is_basic_land_name(&c.name))
        .cloned()
        .collect();
    local_pool.sort_by(|a, b| a.name.cmp(&b.name));
    let inspected_count = local_pool.len();

    let focus_set: HashSet<String> = match request.mode {
        GrimorioMode::Commander => seed_commanders
            .iter()
            .map(|s| normalize_card_name(s))
            .collect(),
        GrimorioMode::SelectedCards => {
            let mut s: HashSet<String> = request
                .card_names
                .iter()
                .map(|n| normalize_card_name(n))
                .collect();
            for c in &seed_commanders {
                s.insert(normalize_card_name(c));
            }
            s
        }
        _ => seed_norm_set.clone(),
    };

    if include_det {
        let det = detect_deterministic_synergies(
            &local_pool,
            &focus_set,
            &snapshot,
            &catalog_by_norm,
            &target_set,
            &game_changers_norm,
        );
        results.extend(det);
    }

    if include_heu {
        let heu = detect_heuristic_synergies(
            &local_pool,
            &focus_set,
            &snapshot,
            &catalog_by_norm,
            &target_set,
            &game_changers_norm,
        );
        results.extend(heu);
    }

    // Apply requested filters strictly
    let query_lower = request
        .query
        .as_deref()
        .map(|q| q.trim().to_lowercase())
        .filter(|q| !q.is_empty());
    let max_colors: Option<HashSet<String>> = request.color_identity_max.as_ref().map(|list| {
        list.iter()
            .map(|c| c.trim().to_uppercase())
            .filter(|c| matches!(c.as_str(), "W" | "U" | "B" | "R" | "G"))
            .collect()
    });
    let format_filter = request
        .format
        .as_deref()
        .map(|f| f.trim().to_lowercase())
        .filter(|f| !f.is_empty());

    results.retain(|res| {
        if request.only_owned && !res.all_pieces_owned {
            return false;
        }
        if request.only_physically_available && !res.all_pieces_physically_available {
            return false;
        }
        if let Some(ref max_c) = max_colors {
            if !res.color_identity.iter().all(|c| max_c.contains(c)) {
                return false;
            }
        }
        if let Some(ref fmt) = format_filter {
            if fmt == "commander" && !res.banned_pieces.is_empty() {
                return false;
            }
        }
        if let Some(ref q) = query_lower {
            let matches_text = res.title.to_lowercase().contains(q)
                || res.cards.iter().any(|c| c.name.to_lowercase().contains(q))
                || res.effects.iter().any(|e| e.to_lowercase().contains(q))
                || res.notes.to_lowercase().contains(q);
            if !matches_text {
                return false;
            }
        }
        true
    });

    // Sort: documented > deterministic > heuristic, then owned/physically available, then score desc
    results.sort_by(|a, b| {
        tier_rank(a.verification_tier)
            .cmp(&tier_rank(b.verification_tier))
            .then_with(|| {
                b.all_pieces_physically_available
                    .cmp(&a.all_pieces_physically_available)
            })
            .then_with(|| b.all_pieces_owned.cmp(&a.all_pieces_owned))
            .then_with(|| b.score.cmp(&a.score))
            .then_with(|| a.title.cmp(&b.title))
    });

    results.truncate(limit);

    let total_documented = results
        .iter()
        .filter(|r| r.verification_tier == VerificationTier::DocumentedCombo)
        .count();
    let total_deterministic = results
        .iter()
        .filter(|r| r.verification_tier == VerificationTier::DeterministicSynergy)
        .count();
    let total_heuristic = results
        .iter()
        .filter(|r| r.verification_tier == VerificationTier::HeuristicSynergy)
        .count();

    let mut warnings = Vec::new();
    if request.offline_only && spellbook_status == "offline_skipped" {
        warnings.push("Modalità offline attiva: nessuna chiamata a Commander Spellbook, mostrati solo risultati in cache locale e motori deterministici/euristici.".to_string());
    } else if spellbook_status == "unavailable" {
        warnings.push("Commander Spellbook non raggiungibile o in cooldown temporaneo: analisi proseguita con cache locale e motori deterministici/euristici.".to_string());
    }

    Ok(GrimorioResponse {
        mode: request.mode,
        scope_label,
        results,
        telemetry: GrimorioTelemetry {
            elapsed_ms: started.elapsed().as_millis() as u64,
            seed_cards_count: seed_cards.len() + seed_commanders.len(),
            catalog_cards_inspected: inspected_count,
            spellbook_status,
            cache_hit: spellbook_cache_hit,
            total_documented,
            total_deterministic,
            total_heuristic,
        },
        warnings,
    })
}

fn tier_rank(tier: VerificationTier) -> u8 {
    match tier {
        VerificationTier::DocumentedCombo => 0,
        VerificationTier::DeterministicSynergy => 1,
        VerificationTier::MechanicalAffinity => 2,
        VerificationTier::HeuristicSynergy => 3,
    }
}

fn build_scope_label(
    request: &GrimorioRequest,
    deck: Option<&LoadedSeedDeck>,
    owned_count: usize,
) -> String {
    match request.mode {
        GrimorioMode::Deck => deck
            .map(|d| format!("Mazzo: {}", d.label))
            .or_else(|| request.deck_name.clone())
            .unwrap_or_else(|| "Analisi mazzo".to_string()),
        GrimorioMode::Commander => {
            if request.commander_names.is_empty() {
                "Analisi Comandante".to_string()
            } else {
                format!("Comandante: {}", request.commander_names.join(" + "))
            }
        }
        GrimorioMode::DocumentedCombos => "Combo documentate (Commander Spellbook)".to_string(),
        GrimorioMode::SelectedCards => {
            format!("Carte selezionate ({})", request.card_names.len())
        }
        GrimorioMode::Discover => "Scopri nuove sinergie".to_string(),
        GrimorioMode::Collection => format!("Collezione locale ({owned_count} carte)"),
    }
}

#[derive(Deserialize)]
struct DeckCardJsonEntry {
    name: String,
    #[serde(default)]
    commander: bool,
    #[serde(default)]
    board: Option<String>,
}

fn load_deck_cards(conn: &Connection, deck_id: &str) -> AppResult<Option<LoadedSeedDeck>> {
    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT name, cards_json FROM decks WHERE id = ?1",
            params![deck_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((name, cards_json)) = row else {
        return Ok(None);
    };

    let value: serde_json::Value = serde_json::from_str(&cards_json)
        .map_err(|e| AppError::Internal(format!("Deck JSON non valido per {deck_id}: {e}")))?;
    let raw_cards = if value.is_array() {
        value
    } else {
        value
            .get("cards")
            .cloned()
            .unwrap_or(serde_json::Value::Array(Vec::new()))
    };
    let entries: Vec<DeckCardJsonEntry> = serde_json::from_value(raw_cards).unwrap_or_default();

    let mut commanders = Vec::new();
    let mut cards = Vec::new();
    let mut target_set = HashSet::new();

    for entry in entries {
        if entry.name.trim().is_empty() || entry.board.as_deref() == Some("maybeboard") {
            continue;
        }
        let norm = normalize_card_name(&entry.name);
        target_set.insert(norm);
        if entry.commander {
            commanders.push(entry.name);
        } else if !is_basic_land_name(&entry.name) {
            cards.push(entry.name);
        }
    }

    Ok(Some(LoadedSeedDeck {
        label: name,
        commanders,
        cards,
        target_set,
    }))
}

fn is_basic_land_name(name: &str) -> bool {
    matches!(
        normalize_card_name(name).as_str(),
        "plains"
            | "island"
            | "swamp"
            | "mountain"
            | "forest"
            | "wastes"
            | "snow-covered plains"
            | "snow-covered island"
            | "snow-covered swamp"
            | "snow-covered mountain"
            | "snow-covered forest"
            | "snow-covered wastes"
    )
}

#[derive(Default)]
struct PieceZoneSpec {
    zones: Vec<String>,
    battlefield_state: String,
    exile_state: String,
    library_state: String,
    graveyard_state: String,
    must_be_commander: bool,
}

fn build_piece_status(
    name: &str,
    required_quantity: u32,
    snapshot: &AvailabilitySnapshot,
    catalog_by_norm: &HashMap<String, CatalogCard>,
    target_set: &HashSet<String>,
    zone_spec: PieceZoneSpec,
) -> SynergyPieceStatus {
    let PieceZoneSpec {
        zones,
        battlefield_state,
        exile_state,
        library_state,
        graveyard_state,
        must_be_commander,
    } = zone_spec;
    let norm = normalize_card_name(name);
    let catalog = catalog_by_norm.get(&norm);
    let oracle_id = catalog.and_then(|c| c.oracle_id.as_deref());
    let summary: Option<&CardAvailabilitySummary> =
        CollectionAvailabilityService::lookup_card(snapshot, oracle_id, name);

    let (owned, assigned, phys, req_decks, req_other, usages) = match summary {
        Some(s) => (
            s.owned_physical,
            s.assigned_or_loaned,
            s.physically_available,
            s.requested_by_decks,
            s.requested_in_other_decks,
            s.deck_usages.clone(),
        ),
        None => (0, 0, 0, 0, 0, Vec::new()),
    };

    let req = i64::from(required_quantity.max(1));
    let availability_tag = if owned < req {
        "missing"
    } else if phys >= req {
        "available_owned"
    } else if assigned > 0 {
        "loaned_out"
    } else {
        "owned_elsewhere"
    }
    .to_string();

    SynergyPieceStatus {
        name: name.to_string(),
        oracle_id: oracle_id.map(str::to_string),
        printed_name: catalog.and_then(|c| c.printed_name.clone()),
        scryfall_id: catalog.and_then(|c| c.scryfall_id.clone()),
        set_code: catalog.and_then(|c| c.set_code.clone()),
        collector_number: catalog.and_then(|c| c.collector_number.clone()),
        image_small: catalog.and_then(|c| c.image_small.clone()),
        image_normal: catalog.and_then(|c| c.image_normal.clone()),
        mana_cost: catalog.and_then(|c| c.mana_cost.clone()),
        type_line: catalog
            .map(|c| c.type_line.clone())
            .filter(|s| !s.is_empty()),
        price_eur_cents: catalog.and_then(|c| c.price_eur_cents),
        required_quantity,
        owned_physical: owned,
        assigned_or_loaned: assigned,
        physically_available: phys,
        requested_by_decks: req_decks,
        requested_in_other_decks: req_other,
        in_target_deck: target_set.contains(&norm),
        is_commander: must_be_commander,
        availability_tag,
        zones,
        battlefield_state,
        exile_state,
        library_state,
        graveyard_state,
        must_be_commander,
        deck_usages: usages,
    }
}

pub fn parse_spellbook_mana_cost(mana_str: &str) -> f64 {
    let s = mana_str.trim();
    if s.is_empty() {
        return 0.0;
    }
    if let Ok(val) = s.parse::<f64>() {
        return val;
    }
    let mut total = 0.0;
    let mut in_brace = false;
    let mut current_token = String::new();

    for ch in s.chars() {
        match ch {
            '{' => {
                in_brace = true;
                current_token.clear();
            }
            '}' => {
                in_brace = false;
                let token = current_token.trim();
                if let Ok(num) = token.parse::<f64>() {
                    total += num;
                } else if !token.is_empty() && token != "X" && token != "Y" && token != "Z" {
                    if let Some((a, _b)) = token.split_once('/') {
                        if let Ok(n) = a.parse::<f64>() {
                            total += n;
                        } else {
                            total += 1.0;
                        }
                    } else {
                        total += 1.0;
                    }
                }
                current_token.clear();
            }
            _ => {
                if in_brace {
                    current_token.push(ch);
                } else if ch.is_ascii_digit() {
                    if let Some(digit) = ch.to_digit(10) {
                        total += digit as f64;
                    }
                }
            }
        }
    }
    total
}

type SynergyMetadataTuple = (
    bool,
    bool,
    Vec<String>,
    Vec<String>,
    bool,
    bool,
    Vec<String>,
    Vec<String>,
    Vec<BracketWarning>,
);

fn finalize_synergy_metadata(
    pieces: &[SynergyPieceStatus],
    catalog_by_norm: &HashMap<String, CatalogCard>,
    game_changers_norm: &HashSet<String>,
    effects: &[String],
    tier: VerificationTier,
    kind: InteractionKind,
    mana_needed: Option<&str>,
) -> SynergyMetadataTuple {
    let all_owned = pieces
        .iter()
        .all(|p| p.owned_physical >= i64::from(p.required_quantity.max(1)));
    let all_phys = pieces
        .iter()
        .all(|p| p.physically_available >= i64::from(p.required_quantity.max(1)));
    let missing_names: Vec<String> = pieces
        .iter()
        .filter(|p| p.owned_physical < i64::from(p.required_quantity.max(1)))
        .map(|p| {
            let need = i64::from(p.required_quantity.max(1)) - p.owned_physical;
            format!("{need}× {}", p.name)
        })
        .collect();
    let loaned_or_conflicted: Vec<String> = pieces
        .iter()
        .filter(|p| {
            p.owned_physical >= i64::from(p.required_quantity.max(1))
                && p.physically_available < i64::from(p.required_quantity.max(1))
        })
        .map(|p| p.name.clone())
        .collect();

    let mut color_set: HashSet<String> = HashSet::new();
    let mut involves_gc = false;
    let mut banned = Vec::new();
    let mut total_cmc = 0.0_f64;

    for p in pieces {
        let norm = normalize_card_name(&p.name);
        if is_official_commander_banned(&norm) {
            banned.push(p.name.clone());
        }
        if game_changers_norm.contains(&norm) {
            involves_gc = true;
        }
        if let Some(card) = catalog_by_norm.get(&norm) {
            for c in &card.color_identity {
                color_set.insert(c.to_uppercase());
            }
            total_cmc += card.cmc.unwrap_or(3.0);
        }
    }

    let mut color_identity = Vec::new();
    for wubrg in ["W", "U", "B", "R", "G"] {
        if color_set.contains(wubrg) {
            color_identity.push(wubrg.to_string());
        }
    }

    let is_infinite = matches!(
        kind,
        InteractionKind::InfiniteCombo | InteractionKind::WinCondition
    ) || effects
        .iter()
        .any(|e| e.to_lowercase().contains("infinite"));
    let mana_needed_cost = mana_needed.map(parse_spellbook_mana_cost).unwrap_or(0.0);
    let is_early_two_card_infinite = tier == VerificationTier::DocumentedCombo
        && is_infinite
        && pieces.len() <= 2
        && total_cmc <= 8.0
        && mana_needed_cost <= 6.0
        && (total_cmc + mana_needed_cost) <= 10.0;

    let mut warnings = Vec::new();
    if !banned.is_empty() {
        warnings.push(BracketWarning {
            severity: "banned".to_string(),
            title: "Carta bandita in Commander".to_string(),
            detail: format!(
                "Include carte nella banlist ufficiale Commander: {}.",
                banned.join(", ")
            ),
        });
    }
    if involves_gc {
        warnings.push(BracketWarning {
            severity: "game_changer".to_string(),
            title: "Include un Game Changer".to_string(),
            detail: "Non ammessa nei profili Bracket 1 e Bracket 2 (limite 3 nel Bracket 3)."
                .to_string(),
        });
    }
    if is_early_two_card_infinite {
        warnings.push(BracketWarning {
            severity: "bracket".to_string(),
            title: "Possibile combo infinita a 2 carte rapida".to_string(),
            detail: format!(
                "Combo a 2 carte ad avvio rapido (CMC totale: {:.0}, costo aggiuntivo mana_needed: {:.0}); generalmente incompatibile con Bracket 1–3 e regole casalinghe per turni iniziali.",
                total_cmc, mana_needed_cost
            ),
        });
    } else if tier == VerificationTier::DocumentedCombo && is_infinite {
        warnings.push(BracketWarning {
            severity: "bracket".to_string(),
            title: "Combo infinita documentata".to_string(),
            detail:
                "Sconsigliata o vietata in Bracket 1–2; verificare i profili Forgia per Bracket 3."
                    .to_string(),
        });
    }

    (
        all_owned,
        all_phys,
        missing_names,
        loaned_or_conflicted,
        involves_gc,
        is_early_two_card_infinite,
        banned,
        color_identity,
        warnings,
    )
}

pub(crate) fn load_all_cached_spellbook_variants(conn: &Connection) -> Vec<SpellbookVariant> {
    let mut out = Vec::new();
    let mut seen_ids = HashSet::new();
    let Ok(mut stmt) = conn
        .prepare("SELECT payload_json FROM lab_spellbook_cache ORDER BY fetched_at DESC LIMIT 60")
    else {
        return out;
    };
    let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) else {
        return out;
    };
    for json in rows.flatten() {
        if let Ok(res) = serde_json::from_str::<SpellbookResults>(&json) {
            for v in res.included.into_iter().chain(res.almost_included) {
                if seen_ids.insert(v.id.clone()) {
                    out.push(v);
                }
            }
        } else if let Ok(list) = serde_json::from_str::<Vec<SpellbookVariant>>(&json) {
            for v in list {
                if seen_ids.insert(v.id.clone()) {
                    out.push(v);
                }
            }
        }
    }
    out
}

fn replace_case_insensitive_phrases(input: &str, replacements: &[(&str, &str)]) -> String {
    let mut current = input.to_string();
    for &(from, to) in replacements {
        let lower_from = from.to_lowercase();
        let mut next = String::with_capacity(current.len());
        let mut search_from = 0usize;
        let low = current.to_lowercase();
        while let Some(rel) = low[search_from..].find(&lower_from) {
            let abs = search_from + rel;
            next.push_str(&current[search_from..abs]);
            next.push_str(to);
            search_from = abs + lower_from.len();
        }
        next.push_str(&current[search_from..]);
        current = next;
    }
    current
}

pub fn translate_spellbook_effect_it(effect_en: &str) -> String {
    let exact = match effect_en.trim().to_lowercase().as_str() {
        "infinite colored mana" => Some("Mana colorato infinito"),
        "infinite colorless mana" => Some("Mana incolore infinito"),
        "infinite mana" => Some("Mana infinito"),
        "infinite damage" => Some("Danni infiniti agli avversari"),
        "infinite life loss" | "infinite lifeloss" => {
            Some("Perdita di punti vita infinita per gli avversari")
        }
        "infinite lifegain" | "infinite life" => Some("Guadagno di punti vita infinito"),
        "infinite card draw" | "draw your library" | "infinite draw" => {
            Some("Pescaggio infinito (fino all'intero grimorio)")
        }
        "infinite creature tokens" => Some("Pedine creatura infinite"),
        "infinite tapped creature tokens" => Some("Pedine creatura TAPpate infinite"),
        "infinite treasure tokens" => Some("Pedine Tesoro infinite"),
        "infinite +1/+1 counters" => Some("Segnalini +1/+1 infiniti"),
        "infinite turns" => Some("Turni extra infiniti"),
        "infinite mill" => Some("Macina infinita dei grimori"),
        "infinite storm count" => Some("Conteggio Tempesta (Storm) infinito"),
        "infinite etb" => Some("Inneschi infiniti di entrata sul campo di battaglia (ETB)"),
        "infinite ltb" => Some("Inneschi infiniti di uscita dal campo di battaglia (LTB)"),
        "infinite death triggers" => Some("Inneschi infiniti di morte delle creature"),
        "infinite sacrifice triggers" => Some("Inneschi infiniti di sacrificio"),
        "infinite untap" => Some("STAP infiniti di permanenti"),
        "infinite combat phases" => Some("Fasi di combattimento aggiuntive infinite"),
        "win the game" => Some("Vittoria immediata della partita"),
        "near-infinite damage" => Some("Danni quasi infiniti"),
        "near-infinite mana" => Some("Mana quasi infinito"),
        "near-infinite card draw" => Some("Pescaggio quasi infinito"),
        _ => None,
    };
    if let Some(m) = exact {
        return m.to_string();
    }
    replace_case_insensitive_phrases(
        effect_en.trim(),
        &[
            ("Infinite ", "Infinito: "),
            ("Near-infinite ", "Quasi infinito: "),
            ("mana of any color", "mana di qualsiasi colore"),
            ("creature tokens", "pedine creatura"),
            ("treasure tokens", "pedine Tesoro"),
            ("+1/+1 counters", "segnalini +1/+1"),
            ("card draw", "pescaggio carte"),
            ("damage", "danni"),
            ("lifegain", "punti vita"),
            ("turns", "turni extra"),
            ("etb", "entrate sul campo (ETB)"),
            ("death triggers", "inneschi di morte"),
            ("untap", "STAP"),
            ("storm count", "conteggio Storm"),
            ("mill", "macina"),
        ],
    )
}

pub fn translate_spellbook_prerequisite_it(prereq_en: &str) -> String {
    replace_case_insensitive_phrases(
        prereq_en.trim(),
        &[
            (
                "All permanents on the battlefield",
                "Tutti i permanenti già sul campo di battaglia",
            ),
            ("on the battlefield", "sul campo di battaglia"),
            ("in your hand", "nella tua mano"),
            ("in your graveyard", "nel tuo cimitero"),
            ("in the command zone", "nella zona di comando"),
            ("in exile", "in esilio"),
            (
                "does not have summoning sickness",
                "non ha debolezza da evocazione",
            ),
            (
                "do not have summoning sickness",
                "non hanno debolezza da evocazione",
            ),
            ("you control", "che controlli"),
            ("an opponent controls", "controllato da un avversario"),
            ("at the beginning of", "all'inizio di"),
            ("available mana", "mana disponibile"),
            ("You have at least", "Hai almeno"),
            ("You control", "Controlli"),
            ("cards in your library", "carte nel tuo grimorio"),
            (
                "permanents on the battlefield",
                "permanenti sul campo di battaglia",
            ),
            ("creature", "creatura"),
            ("untapped", "STAPpata/o"),
            ("tapped", "TAPpata/o"),
        ],
    )
}

pub fn translate_spellbook_step_it(step_en: &str) -> String {
    replace_case_insensitive_phrases(
        step_en.trim(),
        &[
            ("Activate ", "Attiva "),
            ("Cast ", "Lancia "),
            ("Untap ", "STAPpa "),
            ("Tap ", "TAPpa "),
            ("Sacrifice ", "Sacrifica "),
            ("Exile ", "Esilia "),
            ("Return ", "Rimetti "),
            ("Repeat", "Ripeti il ciclo"),
            ("Hold priority", "Mantieni la priorità"),
            (" triggers", " si innesca"),
            ("Resolve ", "Risolvi "),
            ("Adding ", "Aggiungendo "),
            ("Create ", "Crea "),
            ("Draw ", "Pesca "),
            ("Deals ", "Infligge "),
            ("Deal ", "Infliggi "),
            ("Pay ", "Paga "),
            ("Target ", "Bersaglia "),
            ("by paying its", "pagando il suo"),
            ("to your mana pool", "alla tua riserva di mana"),
            ("to the battlefield", "sul campo di battaglia"),
            ("to your hand", "in mano"),
            ("from your graveyard", "dal tuo cimitero"),
            ("into your graveyard", "nel tuo cimitero"),
            ("at least once", "almeno una volta"),
            ("unlimited times", "infinite volte"),
            ("infinite times", "infinite volte"),
            ("for an infinite amount", "per una quantità infinita"),
            ("using the ", "usando "),
            ("with ", "con "),
        ],
    )
}

pub(crate) fn build_documented_result(
    variant: SpellbookVariant,
    from_offline: bool,
    snapshot: &AvailabilitySnapshot,
    catalog_by_norm: &HashMap<String, CatalogCard>,
    target_set: &HashSet<String>,
    game_changers_norm: &HashSet<String>,
) -> SynergyResult {
    let pieces: Vec<SynergyPieceStatus> = variant
        .uses
        .iter()
        .map(|u| {
            build_piece_status(
                &u.card.name,
                u.quantity,
                snapshot,
                catalog_by_norm,
                target_set,
                PieceZoneSpec {
                    zones: u.zone_locations.clone(),
                    battlefield_state: u.battlefield_card_state.clone(),
                    exile_state: u.exile_card_state.clone(),
                    library_state: u.library_card_state.clone(),
                    graveyard_state: u.graveyard_card_state.clone(),
                    must_be_commander: u.must_be_commander,
                },
            )
        })
        .collect();

    let original_effects_en: Vec<String> = variant
        .produces
        .into_iter()
        .map(|p| p.feature.name)
        .collect();

    let kind = classify_spellbook_effects(&original_effects_en);
    let effects: Vec<String> = original_effects_en
        .iter()
        .map(|e| translate_spellbook_effect_it(e))
        .collect();

    let (
        all_owned,
        all_phys,
        missing_names,
        loaned_or_conflicted,
        involves_gc,
        is_early_two_card_infinite,
        banned,
        color_identity,
        bracket_warnings,
    ) = finalize_synergy_metadata(
        &pieces,
        catalog_by_norm,
        game_changers_norm,
        &original_effects_en,
        VerificationTier::DocumentedCombo,
        kind,
        Some(&variant.mana_needed),
    );

    let title = pieces
        .iter()
        .map(|p| p.name.as_str())
        .collect::<Vec<_>>()
        .join(" + ");

    let mut original_prerequisites_en = Vec::new();
    if !variant.easy_prerequisites.trim().is_empty() {
        original_prerequisites_en.push(variant.easy_prerequisites.trim().to_string());
    }
    if !variant.notable_prerequisites.trim().is_empty() {
        original_prerequisites_en.push(variant.notable_prerequisites.trim().to_string());
    }
    let prerequisites: Vec<String> = original_prerequisites_en
        .iter()
        .map(|p| translate_spellbook_prerequisite_it(p))
        .collect();

    let original_steps_en: Vec<String> = variant
        .description
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(str::to_string)
        .collect();
    let steps: Vec<String> = original_steps_en
        .iter()
        .map(|s| translate_spellbook_step_it(s))
        .collect();

    let requirements: Vec<String> = variant
        .requires
        .into_iter()
        .map(|r| format!("{}× {}", r.quantity, r.template.name))
        .collect();

    let mut color_id = color_identity;
    if color_id.is_empty() && !variant.identity.trim().is_empty() {
        for ch in variant.identity.trim().to_uppercase().chars() {
            if matches!(ch, 'W' | 'U' | 'B' | 'R' | 'G') {
                color_id.push(ch.to_string());
            }
        }
    }

    let in_deck_count = pieces.iter().filter(|p| p.in_target_deck).count() as i32;
    let score =
        100 + if all_phys {
            30
        } else if all_owned {
            15
        } else {
            0
        } + in_deck_count * 10
            - (missing_names.len() as i32) * 8;

    SynergyResult {
        id: format!("csb:{}", variant.id),
        title,
        verification_tier: VerificationTier::DocumentedCombo,
        verification_label: VerificationTier::DocumentedCombo
            .display_label_it()
            .to_string(),
        interaction_kind: kind,
        source_label: "Commander Spellbook".to_string(),
        source_url: Some(format!(
            "https://commanderspellbook.com/combo/{}/",
            variant.id
        )),
        cached_from_offline: from_offline,
        cards: pieces,
        color_identity: color_id,
        effects,
        steps,
        prerequisites,
        mana_needed: variant.mana_needed,
        requirements,
        notes: variant.notes,
        original_effects_en,
        original_steps_en,
        original_prerequisites_en,
        has_assisted_translation: true,
        all_pieces_owned: all_owned,
        all_pieces_physically_available: all_phys,
        missing_piece_names: missing_names,
        loaned_or_conflicted_pieces: loaned_or_conflicted,
        involves_game_changer: involves_gc,
        is_early_two_card_infinite,
        banned_pieces: banned,
        bracket_warnings,
        score,
    }
}

fn classify_spellbook_effects(effects: &[String]) -> InteractionKind {
    let joined = effects.join(" | ").to_lowercase();
    if joined.contains("win the game")
        || joined.contains("lose the game")
        || joined.contains("near-infinite") && joined.contains("damage")
    {
        InteractionKind::WinCondition
    } else if joined.contains("infinite") {
        InteractionKind::InfiniteCombo
    } else if !effects.is_empty() {
        InteractionKind::FiniteCombo
    } else {
        InteractionKind::ValueEngine
    }
}

#[derive(Debug, Clone, Default)]
struct CardMechanicProfile {
    etb_value: bool,
    blink_flicker: bool,
    dies_payoff: bool,
    sac_outlet: bool,
    token_maker: bool,
    token_payoff: bool,
    plus_counter_source: bool,
    plus_counter_payoff: bool,
    landfall_trigger: bool,
    land_ramp_or_bounce: bool,
    spellslinger_payoff: bool,
    cheap_instant_sorcery: bool,
    tap_payoff: bool,
    untapper: bool,
    graveyard_reanimate_or_payoff: bool,
    mill_or_discard: bool,
}

fn extract_mechanic_profile(card: &CatalogCard) -> CardMechanicProfile {
    let text = card.oracle_text.to_lowercase();
    let ty = card.type_line.to_lowercase();

    CardMechanicProfile {
        etb_value: (text.contains("enters the battlefield")
            || text.contains("enters,")
            || text.contains("whenever another creature enters"))
            && (text.contains("draw")
                || text.contains("create ")
                || text.contains("destroy")
                || text.contains("return ")
                || text.contains("search your library")),
        blink_flicker: (text.contains("exile target") || text.contains("exile another"))
            && text.contains("return")
            && (text.contains("to the battlefield") || text.contains("under its owner's control")),
        dies_payoff: (text.contains("whenever ") && text.contains("dies"))
            || text.contains("when another creature dies")
            || text.contains("death trigger"),
        sac_outlet: text.contains("sacrifice a creature:")
            || text.contains("sacrifice another creature:")
            || text.contains("sacrifice an artifact:")
            || text.contains("sacrifice a permanent:"),
        token_maker: text.contains("create ") && text.contains("token"),
        token_payoff: text.contains("twice that many") && text.contains("token")
            || text.contains("tokens you control get")
            || text.contains("for each creature you control"),
        plus_counter_source: text.contains("put a +1/+1 counter")
            || text.contains("+1/+1 counters on each")
            || text.contains("proliferate"),
        plus_counter_payoff: (text.contains("if one or more +1/+1 counters")
            || text.contains("proliferate")
            || text.contains("creatures you control with +1/+1 counters"))
            && !text.is_empty(),
        landfall_trigger: text.contains("landfall")
            || (text.contains("whenever a land") && text.contains("enters")),
        land_ramp_or_bounce: (text.contains("search your library for a")
            && text.contains("land card"))
            || text.contains("you may play an additional land")
            || (text.contains("return") && text.contains("land") && text.contains("owner's hand")),
        spellslinger_payoff: text.contains("whenever you cast an instant or sorcery")
            || text.contains("whenever you cast a noncreature spell"),
        cheap_instant_sorcery: (ty.contains("instant") || ty.contains("sorcery"))
            && card.cmc.unwrap_or(5.0) <= 2.0,
        tap_payoff: text.contains("{t}:")
            && (text.contains("draw")
                || text.contains("damage")
                || text.contains("create ")
                || text.contains("add {")),
        untapper: text.contains("untap target")
            || text.contains("untap all creatures")
            || text.contains("untap each"),
        graveyard_reanimate_or_payoff: text.contains("from your graveyard to the battlefield")
            || text.contains("delve")
            || text.contains("escape"),
        mill_or_discard: text.contains("mill ") || text.contains("discard a card"),
    }
}

struct DeterministicRule {
    rule_id: &'static str,
    effect_label: &'static str,
    step_template: &'static str,
    kind: InteractionKind,
    matches_pair: fn(&CardMechanicProfile, &CardMechanicProfile) -> bool,
}

const DETERMINISTIC_RULES: &[DeterministicRule] = &[
    DeterministicRule {
        rule_id: "etb-blink",
        effect_label: "Valore ripetuto su ingresso in campo (ETB + Blink)",
        step_template: "Innesca l'abilità d'ingresso della prima carta e riutilizzala esiliandola e facendola rientrare con l'effetto blink della seconda.",
        kind: InteractionKind::ValueEngine,
        matches_pair: |a, b| a.etb_value && b.blink_flicker,
    },
    DeterministicRule {
        rule_id: "sac-dies",
        effect_label: "Motore sacrificio + innesco alla morte (Aristocrats)",
        step_template: "Usa la fonte di sacrificio per mandare creature al cimitero a comando attivando il payoff alla morte.",
        kind: InteractionKind::ValueEngine,
        matches_pair: |a, b| a.sac_outlet && b.dies_payoff,
    },
    DeterministicRule {
        rule_id: "token-engine",
        effect_label: "Amplificazione / payoff per pedine",
        step_template: "Genera pedine ripetutamente e moltiplica o capitalizza il numero di permanenti generati.",
        kind: InteractionKind::ValueEngine,
        matches_pair: |a, b| a.token_maker && b.token_payoff,
    },
    DeterministicRule {
        rule_id: "counter-proliferate",
        effect_label: "Sinergia segnalini +1/+1 e proliferazione",
        step_template: "Distribuisci segnalini +1/+1 con la fonte primaria e potenziali o sfruttali tramite la carta di payoff.",
        kind: InteractionKind::SimpleSynergy,
        matches_pair: |a, b| a.plus_counter_source && b.plus_counter_payoff,
    },
    DeterministicRule {
        rule_id: "landfall-ramp",
        effect_label: "Accelerazione ingressi terra + Landfall",
        step_template: "Fai entrare terre extra nello stesso turno per moltiplicare gli inneschi di Landfall.",
        kind: InteractionKind::ValueEngine,
        matches_pair: |a, b| a.landfall_trigger && b.land_ramp_or_bounce,
    },
    DeterministicRule {
        rule_id: "spellslinger-cantrip",
        effect_label: "Innesco magie istantaneo/stregoneria a basso costo",
        step_template: "Lancia la magia a basso costo per ottenere un innesco immediato dal motore spellslinger.",
        kind: InteractionKind::SimpleSynergy,
        matches_pair: |a, b| a.spellslinger_payoff && b.cheap_instant_sorcery,
    },
    DeterministicRule {
        rule_id: "untap-engine",
        effect_label: "Riutilizzo di abilità tappate (Tap + Untap)",
        step_template: "Attiva l'abilità con costo {T} e stappa il permanente per ottenere attivazioni multiple nello stesso turno.",
        kind: InteractionKind::ValueEngine,
        matches_pair: |a, b| a.tap_payoff && b.untapper,
    },
    DeterministicRule {
        rule_id: "graveyard-setup",
        effect_label: "Alimentazione cimitero + recupero/rianimazione",
        step_template: "Riempi il cimitero tramite macina o scarto per abilitare i bersagli di rianimazione.",
        kind: InteractionKind::SimpleSynergy,
        matches_pair: |a, b| a.graveyard_reanimate_or_payoff && b.mill_or_discard,
    },
];

pub(crate) fn detect_deterministic_synergies(
    pool: &[CatalogCard],
    focus_set: &HashSet<String>,
    snapshot: &AvailabilitySnapshot,
    catalog_by_norm: &HashMap<String, CatalogCard>,
    target_set: &HashSet<String>,
    game_changers_norm: &HashSet<String>,
) -> Vec<SynergyResult> {
    let profiles: Vec<CardMechanicProfile> = pool.iter().map(extract_mechanic_profile).collect();
    let mut out = Vec::new();
    let mut seen_pairs: HashSet<String> = HashSet::new();

    for (i, card_a) in pool.iter().enumerate() {
        let norm_a = normalize_card_name(&card_a.name);
        let a_in_focus = focus_set.is_empty() || focus_set.contains(&norm_a);

        for (j, card_b) in pool.iter().enumerate() {
            if i == j {
                continue;
            }
            let norm_b = normalize_card_name(&card_b.name);
            if norm_a == norm_b {
                continue;
            }
            if !a_in_focus && !focus_set.contains(&norm_b) {
                continue;
            }

            let Some(rule) = DETERMINISTIC_RULES
                .iter()
                .find(|r| (r.matches_pair)(&profiles[i], &profiles[j]))
            else {
                continue;
            };

            let pair_key = if norm_a < norm_b {
                format!("{}:{}:{}", rule.rule_id, norm_a, norm_b)
            } else {
                format!("{}:{}:{}", rule.rule_id, norm_b, norm_a)
            };
            if !seen_pairs.insert(pair_key) {
                continue;
            }

            let piece_a = build_piece_status(
                &card_a.name,
                1,
                snapshot,
                catalog_by_norm,
                target_set,
                PieceZoneSpec {
                    zones: vec!["B".to_string()],
                    ..Default::default()
                },
            );
            let piece_b = build_piece_status(
                &card_b.name,
                1,
                snapshot,
                catalog_by_norm,
                target_set,
                PieceZoneSpec {
                    zones: vec!["B".to_string()],
                    ..Default::default()
                },
            );
            let pieces = vec![piece_a, piece_b];
            let effects = vec![rule.effect_label.to_string()];

            let (
                all_owned,
                all_phys,
                missing_names,
                loaned_or_conflicted,
                involves_gc,
                _,
                banned,
                color_identity,
                bracket_warnings,
            ) = finalize_synergy_metadata(
                &pieces,
                catalog_by_norm,
                game_changers_norm,
                &effects,
                VerificationTier::DeterministicSynergy,
                rule.kind,
                None,
            );

            let score =
                70 + if all_phys {
                    20
                } else if all_owned {
                    10
                } else {
                    0
                } + if pieces.iter().all(|p| p.in_target_deck) {
                    10
                } else {
                    0
                };

            out.push(SynergyResult {
                id: format!("det:{}:{}:{}", rule.rule_id, norm_a, norm_b),
                title: format!("{} + {}", card_a.name, card_b.name),
                verification_tier: VerificationTier::DeterministicSynergy,
                verification_label: VerificationTier::DeterministicSynergy
                    .display_label_it()
                    .to_string(),
                interaction_kind: rule.kind,
                source_label: format!("Regola deterministica Oracle ({})", rule.rule_id),
                source_url: None,
                cached_from_offline: true,
                cards: pieces,
                color_identity,
                effects,
                steps: vec![rule.step_template.to_string()],
                prerequisites: vec![
                    "Verifica che costi di attivazione, mana disponibile e bersagli legali soddisfino la situazione di gioco."
                        .to_string(),
                ],
                mana_needed: String::new(),
                requirements: Vec::new(),
                notes: "Sinergia deterministica certificata dalle regole Oracle locali: interazione causale diretta tra abilità."
                    .to_string(),
                original_effects_en: Vec::new(),
                original_steps_en: Vec::new(),
                original_prerequisites_en: Vec::new(),
                has_assisted_translation: false,
                all_pieces_owned: all_owned,
                all_pieces_physically_available: all_phys,
                missing_piece_names: missing_names,
                loaned_or_conflicted_pieces: loaned_or_conflicted,
                involves_game_changer: involves_gc,
                is_early_two_card_infinite: false,
                banned_pieces: banned,
                bracket_warnings,
                score,
            });

            if out.len() >= 45 {
                return out;
            }
        }
    }

    out
}

pub(crate) fn detect_heuristic_synergies(
    pool: &[CatalogCard],
    focus_set: &HashSet<String>,
    snapshot: &AvailabilitySnapshot,
    catalog_by_norm: &HashMap<String, CatalogCard>,
    target_set: &HashSet<String>,
    game_changers_norm: &HashSet<String>,
) -> Vec<SynergyResult> {
    type ThemeMatcher<'a> = (&'a str, fn(&str) -> bool);
    let theme_matchers: &[ThemeMatcher<'_>] = &[
        ("lifegain", |t| {
            (t.contains("gain") && t.contains("life")) || t.contains("lifelink")
        }),
        ("artifacts", |t| {
            t.contains("artifact you control") || t.contains("artifacts you control")
        }),
        ("enchantments", |t| {
            t.contains("enchantment you control") || t.contains("enchantments you control")
        }),
        ("food", |t| {
            t.contains("food token") || t.contains("create a food")
        }),
        ("treasure", |t| t.contains("treasure token")),
        ("goblin", |t| t.contains("goblin")),
        ("elf", |t| t.contains("elf")),
        ("zombie", |t| t.contains("zombie")),
        ("dragon", |t| t.contains("dragon")),
    ];

    let mut buckets: HashMap<&str, Vec<&CatalogCard>> = HashMap::new();
    for card in pool {
        let lower_all = format!(
            "{} {}",
            card.type_line.to_lowercase(),
            card.oracle_text.to_lowercase()
        );
        for &(theme, matcher) in theme_matchers {
            if matcher(&lower_all) {
                buckets.entry(theme).or_default().push(card);
            }
        }
    }

    let mut out = Vec::new();
    let mut seen_pairs: HashSet<String> = HashSet::new();

    for (theme, cards) in buckets {
        if cards.len() < 2 {
            continue;
        }
        for i in 0..cards.len() {
            for j in (i + 1)..cards.len() {
                let a = cards[i];
                let b = cards[j];
                let norm_a = normalize_card_name(&a.name);
                let norm_b = normalize_card_name(&b.name);
                if norm_a == norm_b {
                    continue;
                }
                if !focus_set.is_empty()
                    && !focus_set.contains(&norm_a)
                    && !focus_set.contains(&norm_b)
                {
                    continue;
                }
                let pair_key = if norm_a < norm_b {
                    format!("{theme}:{norm_a}:{norm_b}")
                } else {
                    format!("{theme}:{norm_b}:{norm_a}")
                };
                if !seen_pairs.insert(pair_key) {
                    continue;
                }

                let pieces = vec![
                    build_piece_status(
                        &a.name,
                        1,
                        snapshot,
                        catalog_by_norm,
                        target_set,
                        PieceZoneSpec {
                            zones: vec!["B".to_string()],
                            ..Default::default()
                        },
                    ),
                    build_piece_status(
                        &b.name,
                        1,
                        snapshot,
                        catalog_by_norm,
                        target_set,
                        PieceZoneSpec {
                            zones: vec!["B".to_string()],
                            ..Default::default()
                        },
                    ),
                ];

                let is_mech = matches!(
                    theme,
                    "food" | "treasure" | "goblin" | "elf" | "zombie" | "dragon"
                );
                let tier = if is_mech {
                    VerificationTier::MechanicalAffinity
                } else {
                    VerificationTier::HeuristicSynergy
                };
                let effects = vec![if is_mech {
                    format!("Affinità meccanica diretta: {theme}")
                } else {
                    format!("Affinità tematica euristica: {theme}")
                }];
                let (
                    all_owned,
                    all_phys,
                    missing_names,
                    loaned_or_conflicted,
                    involves_gc,
                    _,
                    banned,
                    color_identity,
                    bracket_warnings,
                ) = finalize_synergy_metadata(
                    &pieces,
                    catalog_by_norm,
                    game_changers_norm,
                    &effects,
                    tier,
                    InteractionKind::SimpleSynergy,
                    None,
                );

                let (id_prefix, source_label, steps, notes) = if is_mech {
                    (
                        "mec",
                        format!("Affinità meccanica diretta ({theme})"),
                        vec![format!(
                            "Entrambe le carte condividono la meccanica/tipo '{theme}'; una o entrambe producono o interagiscono direttamente con questa risorsa/sottotipo."
                        )],
                        "Affinità meccanica diretta per sottotipo o risorsa concreta: crea cooperazione lineare chiara (non infinita).".to_string(),
                    )
                } else {
                    (
                        "heu",
                        format!("Sinergia potenziale euristica ({theme})"),
                        vec![format!(
                            "Entrambe le carte supportano il tema '{theme}'; valuta se costruiscono valore cumulativo nel piano di gioco."
                        )],
                        "Sinergia potenziale / euristica: suggerimento esplorativo basato su parole chiave o temi affini, da verificare singolarmente al tavolo.".to_string(),
                    )
                };

                out.push(SynergyResult {
                    id: format!("{id_prefix}:{theme}:{norm_a}:{norm_b}"),
                    title: format!("{} + {}", a.name, b.name),
                    verification_tier: tier,
                    verification_label: tier.display_label_it().to_string(),
                    interaction_kind: InteractionKind::SimpleSynergy,
                    source_label,
                    source_url: None,
                    cached_from_offline: true,
                    cards: pieces,
                    color_identity,
                    effects,
                    steps,
                    prerequisites: Vec::new(),
                    mana_needed: String::new(),
                    requirements: Vec::new(),
                    notes,
                    original_effects_en: Vec::new(),
                    original_steps_en: Vec::new(),
                    original_prerequisites_en: Vec::new(),
                    has_assisted_translation: false,
                    all_pieces_owned: all_owned,
                    all_pieces_physically_available: all_phys,
                    missing_piece_names: missing_names,
                    loaned_or_conflicted_pieces: loaned_or_conflicted,
                    involves_game_changer: involves_gc,
                    is_early_two_card_infinite: false,
                    banned_pieces: banned,
                    bracket_warnings,
                    score: if all_phys {
                        40
                    } else if all_owned {
                        30
                    } else {
                        20
                    },
                });

                if out.len() >= 25 {
                    return out;
                }
            }
        }
    }

    out
}

pub fn list_synergy_bookmarks(conn: &Connection) -> AppResult<Vec<SynergyBookmark>> {
    let mut stmt = conn.prepare(
        "SELECT id, title, verification_tier, interaction_kind, source_label, source_url, cards_json, payload_json, notes, created_at, updated_at
         FROM lab_synergy_bookmarks
         ORDER BY updated_at DESC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
            r.get::<_, Option<String>>(5)?,
            r.get::<_, String>(6)?,
            r.get::<_, String>(7)?,
            r.get::<_, Option<String>>(8)?,
            r.get::<_, String>(9)?,
            r.get::<_, String>(10)?,
        ))
    })?;

    let mut out = Vec::new();
    for row in rows {
        let (
            id,
            title,
            tier_str,
            kind_str,
            source_label,
            source_url,
            cards_json,
            payload_json,
            notes,
            created_at,
            updated_at,
        ) = row?;
        let verification_tier = match tier_str.as_str() {
            "documented_combo" => VerificationTier::DocumentedCombo,
            "deterministic_synergy" => VerificationTier::DeterministicSynergy,
            "mechanical_affinity" => VerificationTier::MechanicalAffinity,
            _ => VerificationTier::HeuristicSynergy,
        };
        let interaction_kind = match kind_str.as_str() {
            "value_engine" => InteractionKind::ValueEngine,
            "finite_combo" => InteractionKind::FiniteCombo,
            "infinite_combo" => InteractionKind::InfiniteCombo,
            "win_condition" => InteractionKind::WinCondition,
            _ => InteractionKind::SimpleSynergy,
        };
        let cards: Vec<String> = serde_json::from_str(&cards_json).unwrap_or_default();
        let Ok(payload) = serde_json::from_str::<SynergyResult>(&payload_json) else {
            continue;
        };
        out.push(SynergyBookmark {
            id,
            title,
            verification_tier,
            interaction_kind,
            source_label,
            source_url,
            cards,
            notes,
            payload,
            created_at,
            updated_at,
        });
    }
    Ok(out)
}

pub fn save_synergy_bookmark(
    conn: &Connection,
    req: &SaveBookmarkRequest,
) -> AppResult<SynergyBookmark> {
    let now = Utc::now().to_rfc3339();
    let id = req
        .id
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let card_names: Vec<String> = req.result.cards.iter().map(|c| c.name.clone()).collect();
    let cards_json =
        serde_json::to_string(&card_names).map_err(|e| AppError::Internal(e.to_string()))?;
    let payload_json =
        serde_json::to_string(&req.result).map_err(|e| AppError::Internal(e.to_string()))?;

    conn.execute(
        "INSERT INTO lab_synergy_bookmarks (
            id, title, verification_tier, interaction_kind, source_label, source_url, cards_json, payload_json, notes, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)
         ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            verification_tier = excluded.verification_tier,
            interaction_kind = excluded.interaction_kind,
            source_label = excluded.source_label,
            source_url = excluded.source_url,
            cards_json = excluded.cards_json,
            payload_json = excluded.payload_json,
            notes = excluded.notes,
            updated_at = excluded.updated_at",
        params![
            id,
            req.result.title,
            req.result.verification_tier.as_str(),
            req.result.interaction_kind.as_str(),
            req.result.source_label,
            req.result.source_url,
            cards_json,
            payload_json,
            req.notes,
            now,
        ],
    )?;

    Ok(SynergyBookmark {
        id,
        title: req.result.title.clone(),
        verification_tier: req.result.verification_tier,
        interaction_kind: req.result.interaction_kind,
        source_label: req.result.source_label.clone(),
        source_url: req.result.source_url.clone(),
        cards: card_names,
        notes: req.notes.clone(),
        payload: req.result.clone(),
        created_at: now.clone(),
        updated_at: now,
    })
}

pub fn delete_synergy_bookmark(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute(
        "DELETE FROM lab_synergy_bookmarks WHERE id = ?1",
        params![id],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_spellbook_mana_cost() {
        assert_eq!(parse_spellbook_mana_cost(""), 0.0);
        assert_eq!(parse_spellbook_mana_cost("{0}"), 0.0);
        assert_eq!(parse_spellbook_mana_cost("{3}"), 3.0);
        assert_eq!(parse_spellbook_mana_cost("{1}{U}{B}"), 3.0);
        assert_eq!(parse_spellbook_mana_cost("{2}{W}{W}"), 4.0);
        assert_eq!(parse_spellbook_mana_cost("4"), 4.0);
        assert_eq!(parse_spellbook_mana_cost("{X}{R}"), 1.0);
        assert_eq!(parse_spellbook_mana_cost("{10}{G}"), 11.0);
    }

    #[test]
    fn test_early_two_card_infinite_mana_needed_filtering() {
        let piece_a = SynergyPieceStatus {
            name: "Card A".to_string(),
            oracle_id: None,
            printed_name: None,
            scryfall_id: None,
            set_code: None,
            collector_number: None,
            image_small: None,
            image_normal: None,
            mana_cost: Some("{1}{U}".to_string()),
            type_line: Some("Creature".to_string()),
            price_eur_cents: None,
            required_quantity: 1,
            owned_physical: 1,
            assigned_or_loaned: 0,
            physically_available: 1,
            requested_by_decks: 0,
            requested_in_other_decks: 0,
            in_target_deck: true,
            is_commander: false,
            availability_tag: "available_owned".to_string(),
            zones: vec!["B".to_string()],
            battlefield_state: String::new(),
            exile_state: String::new(),
            library_state: String::new(),
            graveyard_state: String::new(),
            must_be_commander: false,
            deck_usages: Vec::new(),
        };
        let piece_b = SynergyPieceStatus {
            name: "Card B".to_string(),
            oracle_id: None,
            printed_name: None,
            scryfall_id: None,
            set_code: None,
            collector_number: None,
            image_small: None,
            image_normal: None,
            mana_cost: Some("{3}".to_string()),
            type_line: Some("Artifact".to_string()),
            price_eur_cents: None,
            required_quantity: 1,
            owned_physical: 1,
            assigned_or_loaned: 0,
            physically_available: 1,
            requested_by_decks: 0,
            requested_in_other_decks: 0,
            in_target_deck: true,
            is_commander: false,
            availability_tag: "available_owned".to_string(),
            zones: vec!["B".to_string()],
            battlefield_state: String::new(),
            exile_state: String::new(),
            library_state: String::new(),
            graveyard_state: String::new(),
            must_be_commander: false,
            deck_usages: Vec::new(),
        };
        let pieces = vec![piece_a, piece_b];
        let catalog = HashMap::new();
        let gc = HashSet::new();
        let effects = vec!["Infinite mana".to_string()];

        // Reasonable mana needed ({2}): early 2-card infinite = true
        let (_, _, _, _, _, is_early_low, _, _, _) = finalize_synergy_metadata(
            &pieces,
            &catalog,
            &gc,
            &effects,
            VerificationTier::DocumentedCombo,
            InteractionKind::InfiniteCombo,
            Some("{2}"),
        );
        assert!(
            is_early_low,
            "CMC 5 + mana_needed 2 must qualify as early infinite"
        );

        // Excessive mana needed ({8}): early 2-card infinite = false (avoid false positive)
        let (_, _, _, _, _, is_early_high, _, _, _) = finalize_synergy_metadata(
            &pieces,
            &catalog,
            &gc,
            &effects,
            VerificationTier::DocumentedCombo,
            InteractionKind::InfiniteCombo,
            Some("{8}"),
        );
        assert!(
            !is_early_high,
            "CMC 5 + mana_needed 8 is late-game and must not be flagged as early infinite"
        );
    }
}
