use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use super::availability::{
    normalize_card_name, AvailabilitySnapshot, CardAvailabilitySummary,
    CollectionAvailabilityService, DeckUsageRef,
};
use super::catalog::{CardCatalogRepository, CatalogCard};
use super::legality::{
    can_pair_commanders, deck_copy_limit, is_card_eligible_as_commander, is_extra_turn_card,
    is_mass_land_destruction, is_officially_banned_in_commander, is_oppressive_lock_piece,
    list_forge_profiles, load_cached_game_changers, DeckCheckInputCard, DeckValidationReport,
    DeckValidationService, ForgeProfile,
};
use super::synergy::{
    build_documented_result, detect_deterministic_synergies, detect_heuristic_synergies,
    load_all_cached_spellbook_variants, SynergyResult, VerificationTier,
};
use crate::error::{AppError, AppResult};

pub const RULES_SOURCE_CITATION: &str =
    "Wizards of the Coast Commander B&R & Commander Format Panel Brackets (verificato 15 nov 2026; banlist aggiornata al 9 feb 2026; 53 Game Changers ufficiali)";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum ForgeBuildMode {
    #[default]
    OwnedOnly,
    DesignNew,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum ForgeAvailabilityPolicy {
    #[default]
    PhysicallyFreeOnly,
    OwnedIncludeLoaned,
    OwnedAvoidOtherDecks,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ForgeVariantKind {
    Synergic,
    Balanced,
    Original,
}

impl ForgeVariantKind {
    pub fn label_it(&self) -> &'static str {
        match self {
            Self::Synergic => "Sinergica",
            Self::Balanced => "Equilibrata",
            Self::Original => "Alternativa",
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ForgeCommanderSuggestRequest {
    #[serde(default)]
    pub mode: ForgeBuildMode,
    #[serde(default)]
    pub availability_policy: ForgeAvailabilityPolicy,
    #[serde(default)]
    pub profile_id: Option<String>,
    #[serde(default)]
    pub color_filter: Option<Vec<String>>,
    #[serde(default)]
    pub preferred_strategy: Option<String>,
    #[serde(default)]
    pub limit: Option<usize>,
    #[serde(default)]
    pub budget_eur_cents: Option<i64>,
    #[serde(default)]
    pub max_card_price_eur_cents: Option<i64>,
    #[serde(default)]
    pub include_unowned_commanders: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForgePartnerOption {
    pub name: String,
    pub color_identity: Vec<String>,
    pub owned_physical: i64,
    pub physically_available: i64,
    pub pair_reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForgeCommanderSuggestion {
    pub name: String,
    pub oracle_id: Option<String>,
    pub type_line: String,
    pub mana_cost: Option<String>,
    pub color_identity: Vec<String>,
    pub rarity: Option<String>,
    pub owned_physical: i64,
    pub assigned_or_loaned: i64,
    pub physically_available: i64,
    pub requested_by_decks: i64,
    pub support_pool_size: usize,
    pub synergistic_support_count: usize,
    pub detected_strategies: Vec<String>,
    pub role_highlights: Vec<String>,
    pub partner_options: Vec<ForgePartnerOption>,
    pub profile_compatible: bool,
    pub profile_notes: Vec<String>,
    pub summary_reason: String,
    #[serde(default)]
    pub is_owned: bool,
    #[serde(default)]
    pub primary_strategy: String,
    #[serde(default)]
    pub estimated_missing_cost_eur_cents: Option<i64>,
    #[serde(default)]
    pub image_normal: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ForgeGenerateRequest {
    pub commanders: Vec<String>,
    #[serde(default)]
    pub mode: ForgeBuildMode,
    #[serde(default)]
    pub availability_policy: ForgeAvailabilityPolicy,
    #[serde(default)]
    pub profile_id: Option<String>,
    #[serde(default)]
    pub preferred_strategy: Option<String>,
    #[serde(default)]
    pub secondary_strategy: Option<String>,
    #[serde(default)]
    pub target_deck_size: Option<u32>,
    #[serde(default)]
    pub offline_only: bool,
    #[serde(default)]
    pub seed: Option<u64>,
    #[serde(default)]
    pub budget_eur_cents: Option<i64>,
    #[serde(default)]
    pub max_card_price_eur_cents: Option<i64>,
    #[serde(default)]
    pub auto_complete_basic_lands: bool,
    #[serde(default)]
    pub allow_unpriced_missing_cards: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForgeCardEntry {
    pub name: String,
    pub oracle_id: Option<String>,
    pub scryfall_id: Option<String>,
    pub set_code: Option<String>,
    pub collector_number: Option<String>,
    pub quantity: u32,
    pub is_commander: bool,
    pub cmc: f64,
    pub mana_cost: Option<String>,
    pub type_line: String,
    pub color_identity: Vec<String>,
    pub rarity: Option<String>,
    pub roles: Vec<String>,
    pub heuristic_roles: Vec<String>,
    pub role_bucket: String,
    pub selection_reason: String,
    pub owned_physical: i64,
    pub assigned_or_loaned: i64,
    pub physically_available: i64,
    pub requested_by_decks: i64,
    pub deck_usages: Vec<DeckUsageRef>,
    pub missing_quantity: i64,
    pub availability_status: String, // "physically_free" | "owned_loaned" | "owned_in_other_deck" | "missing" | "missing_basic_standard"
    pub price_eur_cents: Option<i64>,
    #[serde(default)]
    pub price_updated_at: Option<String>,
    #[serde(default)]
    pub is_standard_basic_addition: bool,
    pub is_game_changer: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManaCurveBucket {
    pub label: String,
    pub count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForgeDeckStats {
    pub total_cards: u32,
    pub nonland_cards: u32,
    pub land_cards: u32,
    pub avg_cmc_nonland: f64,
    pub owned_cards_count: u32,
    pub physically_available_cards_count: u32,
    pub loaned_used_count: u32,
    pub in_other_decks_used_count: u32,
    pub missing_cards_count: u32,
    pub missing_known_cost_eur_cents: i64,
    pub missing_priced_entries: usize,
    pub missing_unpriced_entries: usize,
    #[serde(default)]
    pub budget_limit_eur_cents: Option<i64>,
    #[serde(default)]
    pub max_single_card_eur_cents: Option<i64>,
    #[serde(default)]
    pub budget_compliant: bool,
    #[serde(default)]
    pub budget_partial_unpriced: bool,
    #[serde(default)]
    pub price_updated_at: Option<String>,
    pub mana_curve: Vec<ManaCurveBucket>,
    pub color_pips: HashMap<String, u32>,
    pub mana_sources_by_color: HashMap<String, u32>,
    pub type_counts: HashMap<String, u32>,
    pub role_counts: HashMap<String, u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForgeProposal {
    pub id: String,
    pub variant_kind: ForgeVariantKind,
    pub variant_label: String,
    pub title: String,
    pub differentiation_summary: String,
    pub commanders: Vec<String>,
    pub primary_strategy: String,
    pub secondary_strategies: Vec<String>,
    pub is_complete: bool,
    pub missing_slots: u32,
    pub incompleteness_reasons: Vec<String>,
    pub cards: Vec<ForgeCardEntry>,
    pub stats: ForgeDeckStats,
    pub synergies: Vec<SynergyResult>,
    pub validation: DeckValidationReport,
    pub static_unverified_notices: Vec<String>,
    pub profile_id: String,
    pub profile_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForgePoolReport {
    pub total_catalog_candidates: usize,
    pub legal_usable_nonlands: usize,
    pub legal_usable_lands: usize,
    pub excluded_color_identity: usize,
    pub excluded_banned: usize,
    pub excluded_unavailable_or_loaned: usize,
    pub excluded_profile_rules: usize,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForgeGenerateResponse {
    pub proposals: Vec<ForgeProposal>,
    pub pool_report: ForgePoolReport,
    pub rules_citation: String,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ForgeEvaluateRequest {
    pub deck_name: Option<String>,
    pub commanders: Vec<String>,
    pub entries: Vec<DeckCheckInputCard>,
    #[serde(default)]
    pub mode: ForgeBuildMode,
    #[serde(default)]
    pub availability_policy: ForgeAvailabilityPolicy,
    #[serde(default)]
    pub profile_id: Option<String>,
    #[serde(default)]
    pub preferred_strategy: Option<String>,
    #[serde(default)]
    pub budget_eur_cents: Option<i64>,
    #[serde(default)]
    pub max_card_price_eur_cents: Option<i64>,
}

#[derive(Debug, Clone, Default)]
struct CardClassification {
    certain_roles: Vec<String>,
    heuristic_roles: Vec<String>,
    strategies: Vec<String>,
    produced_colors: Vec<String>,
    pips: HashMap<String, u32>,
    primary_type: String,
    is_land: bool,
    is_basic_land: bool,
    role_bucket: String,
}

const KNOWN_STRATEGIES: &[&str] = &[
    "tokens",
    "blink",
    "aristocrats",
    "counters",
    "landfall",
    "spellslinger",
    "artifacts",
    "enchantments",
    "graveyard",
    "lifegain",
    "combat",
    "tribal",
];

pub fn strategy_label_it(key: &str) -> &'static str {
    match key {
        "tokens" => "Generazione Pedine",
        "blink" => "ETB & Blink",
        "aristocrats" => "Sacrificio / Aristocrats",
        "counters" => "Segnalini +1/+1",
        "landfall" => "Landfall & Terre",
        "spellslinger" => "Spellslinger / Istantanei & Stregonerie",
        "artifacts" => "Artefatti",
        "enchantments" => "Incantesimi",
        "graveyard" => "Cimitero / Reanimate",
        "lifegain" => "Guadagno Punti Vita",
        "combat" => "Combattimento / Aggro",
        "tribal" => "Tribale",
        _ => "Valore Bilanciato",
    }
}

fn check_cancelled(cancel: &AtomicBool) -> AppResult<()> {
    if cancel.load(Ordering::Relaxed) {
        Err(AppError::Validation(
            "Generazione Forgia annullata dall'utente.".into(),
        ))
    } else {
        Ok(())
    }
}

fn is_land_type_line(type_line: &str) -> bool {
    let front = type_line.split(" // ").next().unwrap_or(type_line);
    let head = front
        .split(" — ")
        .next()
        .unwrap_or(front)
        .split(" - ")
        .next()
        .unwrap_or(front);
    head.split_whitespace().any(|w| {
        ["land", "terra", "terrain", "tierra"]
            .iter()
            .any(|k| w.eq_ignore_ascii_case(k))
    })
}

fn is_basic_type_line(type_line: &str) -> bool {
    let front = type_line.split(" // ").next().unwrap_or(type_line);
    let head = front
        .split(" — ")
        .next()
        .unwrap_or(front)
        .split(" - ")
        .next()
        .unwrap_or(front);
    head.split_whitespace().any(|w| {
        ["basic", "base", "basis", "básica", "básico"]
            .iter()
            .any(|k| w.eq_ignore_ascii_case(k))
    })
}

fn classify_card(card: &CatalogCard) -> CardClassification {
    let front = card.front_type_line().to_lowercase();
    let full_t = card.type_line.to_lowercase();
    let txt = card.oracle_text.to_lowercase();
    let name_low = card.name.to_lowercase();

    let is_basic_land = is_basic_type_line(&card.type_line);
    let is_land = is_land_type_line(&card.type_line);

    let primary_type = if is_land {
        "Land"
    } else if front.contains("creature")
        || front.contains("creatura")
        || front.contains("créature")
        || front.contains("kreatur")
        || front.contains("criatura")
    {
        "Creature"
    } else if front.contains("artifact")
        || front.contains("artefatto")
        || front.contains("artefact")
        || front.contains("artefakt")
    {
        "Artifact"
    } else if front.contains("enchantment")
        || front.contains("incantesimo")
        || front.contains("enchantement")
        || front.contains("verzauberung")
        || front.contains("encantamiento")
    {
        "Enchantment"
    } else if front.contains("planeswalker") || front.contains("viandante") {
        "Planeswalker"
    } else if front.contains("instant")
        || front.contains("istantaneo")
        || front.contains("éphémère")
        || front.contains("spontanzauber")
        || front.contains("instantáneo")
    {
        "Instant"
    } else if front.contains("sorcery")
        || front.contains("stregoneria")
        || front.contains("rituel")
        || front.contains("hexerei")
        || front.contains("conjuro")
    {
        "Sorcery"
    } else {
        "Other"
    }
    .to_string();

    let mut certain = Vec::new();
    let mut heuristic = Vec::new();
    let mut strategies = Vec::new();

    if is_land {
        certain.push("land".to_string());
    }

    // Ramp & Mana Acceleration
    if (!is_land
        && ((txt.contains("search your library for")
            && txt.contains("land")
            && txt.contains("battlefield"))
            || (txt.contains("add {") && !txt.contains("sacrifice"))
            || name_low.contains("signet")
            || name_low.contains("talisman")
            || name_low == "sol ring"
            || name_low == "arcane signet"
            || txt.contains("create a treasure token")
            || txt.contains("treasure token")))
        || txt.contains("you may play an additional land")
    {
        certain.push("ramp".to_string());
    }

    // Draw / Card Advantage
    if txt.contains("draw a card")
        || txt.contains("draw two")
        || txt.contains("draw three")
        || txt.contains("draw cards equal")
        || txt.contains("draws a card")
        || txt.contains("exile the top") && txt.contains("may play")
        || txt.contains("look at the top") && txt.contains("into your hand")
    {
        certain.push("draw".to_string());
    }

    // Board wipes vs Targeted Removal
    if (txt.contains("destroy all")
        || txt.contains("exile all")
        || txt.contains("all creatures get -"))
        && !txt.contains("destroy all auras")
    {
        certain.push("board_wipe".to_string());
    } else if txt.contains("destroy target")
        || txt.contains("exile target")
        || txt.contains("deals ") && txt.contains("damage to target")
        || txt.contains("return target") && txt.contains("owner's hand")
        || txt.contains("counter target spell")
    {
        certain.push("targeted_removal".to_string());
    }

    if txt.contains("counter target") {
        certain.push("counter_interaction".to_string());
    }

    // Protection
    if txt.contains("hexproof")
        || txt.contains("indestructible")
        || txt.contains("ward ")
        || txt.contains("protection from")
        || (txt.contains("phase out") && txt.contains("you control"))
        || txt.contains("prevent all damage that would be dealt to")
    {
        certain.push("protection".to_string());
    }

    // Fixing
    if (is_land
        && (txt.contains("add one mana of any color")
            || txt.matches("add {").count() >= 2
            || txt.contains("search your library for a basic land")))
        || (!is_land && txt.contains("mana of any color"))
    {
        certain.push("mana_fixing".to_string());
    }

    // Theme / Strategy Roles
    if txt.contains("create ") && txt.contains("token")
        || txt.contains("twice that many") && txt.contains("token")
    {
        certain.push("token_maker".to_string());
        strategies.push("tokens".to_string());
    }
    if ((txt.contains("exile target") || txt.contains("exile another"))
        && txt.contains("return")
        && txt.contains("battlefield"))
        || (txt.contains("enters the battlefield") || txt.contains("enters,"))
    {
        certain.push("blink_etb".to_string());
        strategies.push("blink".to_string());
    }
    if txt.contains("sacrifice ") || txt.contains("dies") {
        certain.push("sacrifice".to_string());
        strategies.push("aristocrats".to_string());
    }
    if txt.contains("+1/+1 counter") || txt.contains("proliferate") {
        certain.push("counters".to_string());
        strategies.push("counters".to_string());
    }
    if txt.contains("landfall")
        || (txt.contains("whenever a land") && txt.contains("enters"))
        || txt.contains("play an additional land")
    {
        certain.push("landfall".to_string());
        strategies.push("landfall".to_string());
    }
    if txt.contains("instant or sorcery")
        || txt.contains("noncreature spell")
        || primary_type == "Instant"
        || primary_type == "Sorcery"
    {
        if txt.contains("whenever you cast") || txt.contains("copy target instant or sorcery") {
            certain.push("spellslinger".to_string());
            strategies.push("spellslinger".to_string());
        } else if primary_type == "Instant" || primary_type == "Sorcery" {
            heuristic.push("spellslinger_fuel".to_string());
            strategies.push("spellslinger".to_string());
        }
    }
    if (primary_type == "Artifact"
        || txt.contains("artifact you control")
        || txt.contains("artifacts you control"))
        && txt.contains("artifact")
    {
        certain.push("artifacts".to_string());
        strategies.push("artifacts".to_string());
    }
    if primary_type == "Enchantment"
        || txt.contains("enchantment you control")
        || txt.contains("constellation")
    {
        certain.push("enchantments".to_string());
        strategies.push("enchantments".to_string());
    }
    if txt.contains("from your graveyard")
        || txt.contains("mill ")
        || txt.contains("delve")
        || txt.contains("escape")
    {
        certain.push("graveyard".to_string());
        strategies.push("graveyard".to_string());
    }
    if (txt.contains("gain") && txt.contains("life")) || txt.contains("lifelink") {
        certain.push("lifegain".to_string());
        strategies.push("lifegain".to_string());
    }
    if txt.contains("whenever one or more creatures you control attack")
        || txt.contains("combat damage to a player")
        || txt.contains("double strike")
        || txt.contains("trample")
        || txt.contains("additional combat phase")
    {
        certain.push("combat".to_string());
        strategies.push("combat".to_string());
    }

    // Tribal detection if creature with shared subtype reference
    if txt.contains("creatures of the chosen type")
        || (full_t.contains("creature")
            && [
                "goblin", "elf", "zombie", "dragon", "vampire", "wizard", "angel", "merfolk",
            ]
            .iter()
            .any(|tribe| txt.contains(tribe)))
    {
        heuristic.push("tribal".to_string());
        strategies.push("tribal".to_string());
    }

    // Win Condition / Finisher (distinguish explicit win text vs combat finisher heuristic)
    if txt.contains("you win the game")
        || txt.contains("each opponent loses")
        || txt.contains("infinite")
    {
        certain.push("win_condition".to_string());
    } else if !is_land
        && (txt.contains("other creatures you control get +")
            || txt.contains("creatures you control get +")
            || card.cmc.unwrap_or(0.0) >= 6.0 && primary_type == "Creature")
    {
        heuristic.push("win_condition_finisher".to_string());
    }

    // Mana production & color pips
    let produced_colors = if is_land {
        extract_land_produced_colors(card)
    } else if certain.iter().any(|r| r == "ramp" || r == "mana_fixing") {
        if txt.contains("any color") {
            vec!["W".into(), "U".into(), "B".into(), "R".into(), "G".into()]
        } else {
            card.color_identity.clone()
        }
    } else {
        Vec::new()
    };

    let pips = count_mana_pips(card.mana_cost.as_deref());

    let role_bucket = if is_land {
        "Terre".to_string()
    } else if certain.iter().any(|r| r == "ramp") {
        "Ramp & Accelerazione".to_string()
    } else if certain.iter().any(|r| r == "draw") {
        "Pescaggio & Vantaggio".to_string()
    } else if certain.iter().any(|r| r == "board_wipe") {
        "Rimozioni Globali".to_string()
    } else if certain
        .iter()
        .any(|r| r == "targeted_removal" || r == "counter_interaction")
    {
        "Rimozioni & Interazione".to_string()
    } else if certain.iter().any(|r| r == "protection") {
        "Protezioni".to_string()
    } else if certain.iter().any(|r| r == "win_condition")
        || heuristic.iter().any(|r| r == "win_condition_finisher")
    {
        "Chiusure & Finisher".to_string()
    } else {
        "Sinergie & Nucleo Strategico".to_string()
    };

    CardClassification {
        certain_roles: certain,
        heuristic_roles: heuristic,
        strategies,
        produced_colors,
        pips,
        primary_type,
        is_land,
        is_basic_land,
        role_bucket,
    }
}

fn count_mana_pips(mana_cost: Option<&str>) -> HashMap<String, u32> {
    let mut map = HashMap::new();
    let Some(raw) = mana_cost else {
        return map;
    };
    let bytes = raw.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'{' {
            if let Some(end) = raw[i..].find('}') {
                let sym = &raw[i + 1..i + end];
                for c in ["W", "U", "B", "R", "G"] {
                    if sym.contains(c) {
                        *map.entry(c.to_string()).or_default() += 1;
                    }
                }
                i += end + 1;
                continue;
            }
        }
        i += 1;
    }
    map
}

fn extract_land_produced_colors(card: &CatalogCard) -> Vec<String> {
    let name_low = card.name.to_lowercase();
    let type_low = card.type_line.to_lowercase();
    let mut out = HashSet::new();
    let txt = card.oracle_text.to_lowercase();

    if name_low.contains("plains")
        || name_low == "pianura"
        || type_low.contains("plains")
        || type_low.contains("pianura")
    {
        out.insert("W".to_string());
    }
    if name_low.contains("island")
        || name_low == "isola"
        || type_low.contains("island")
        || type_low.contains("isola")
    {
        out.insert("U".to_string());
    }
    if name_low.contains("swamp")
        || name_low == "palude"
        || type_low.contains("swamp")
        || type_low.contains("palude")
    {
        out.insert("B".to_string());
    }
    if name_low.contains("mountain")
        || name_low == "montagna"
        || type_low.contains("mountain")
        || type_low.contains("montagna")
    {
        out.insert("R".to_string());
    }
    if name_low.contains("forest")
        || name_low == "foresta"
        || type_low.contains("forest")
        || type_low.contains("foresta")
    {
        out.insert("G".to_string());
    }
    if txt.contains("any color") || txt.contains("search your library for a basic land") {
        for c in ["W", "U", "B", "R", "G"] {
            out.insert(c.to_string());
        }
    } else {
        for c in &card.color_identity {
            out.insert(c.to_uppercase());
        }
    }
    let mut vec: Vec<String> = out.into_iter().collect();
    let order = ["W", "U", "B", "R", "G"];
    vec.sort_by_key(|c| order.iter().position(|o| o == c).unwrap_or(99));
    vec
}

fn usable_copies_under_policy(
    card: &CatalogCard,
    summary: Option<&CardAvailabilitySummary>,
    mode: ForgeBuildMode,
    policy: ForgeAvailabilityPolicy,
) -> i64 {
    let is_unlimited = deck_copy_limit(card) == u32::MAX;
    let copy_cap = i64::from(deck_copy_limit(card).min(100));

    match mode {
        ForgeBuildMode::DesignNew => {
            if is_unlimited {
                40
            } else {
                copy_cap
            }
        }
        ForgeBuildMode::OwnedOnly => {
            let Some(s) = summary else {
                return 0;
            };
            let avail = match policy {
                ForgeAvailabilityPolicy::PhysicallyFreeOnly => s.physically_available,
                ForgeAvailabilityPolicy::OwnedIncludeLoaned => s.owned_physical,
                ForgeAvailabilityPolicy::OwnedAvoidOtherDecks => {
                    (s.physically_available - s.requested_by_decks).max(0)
                }
            };
            avail.min(copy_cap).max(0)
        }
    }
}

fn card_passes_profile_filter(
    card: &CatalogCard,
    cls: &CardClassification,
    profile: Option<&ForgeProfile>,
) -> Result<(), String> {
    let Some(prof) = profile else {
        return Ok(());
    };
    let rules = &prof.rules;

    if rules.only_commons_uncommons {
        let rar = card.rarity.as_deref().unwrap_or("").to_lowercase();
        if !rar.is_empty() && rar != "common" && rar != "uncommon" {
            return Err(format!("rarità '{rar}' esclusa dal profilo {}", prof.name));
        }
    }

    if rules.only_commons_uncommons
        && !rules.only_basic_lands_with_exceptions.is_empty()
        && cls.is_land
        && !cls.is_basic_land
    {
        let allowed = rules
            .only_basic_lands_with_exceptions
            .iter()
            .any(|ex| ex.trim().eq_ignore_ascii_case(&card.name));
        if !allowed {
            return Err(format!(
                "terra non base esclusa dalla regola '{}'",
                prof.name
            ));
        }
    }

    if !rules.allow_mass_land_destruction && is_mass_land_destruction(card) {
        return Err(format!("MLD esclusa dal profilo '{}'", prof.name));
    }
    if !rules.allow_extra_turn_chains && is_extra_turn_card(card) {
        return Err(format!("turni extra esclusi dal profilo '{}'", prof.name));
    }
    if !rules.allow_oppressive_locks && is_oppressive_lock_piece(card) {
        return Err(format!(
            "lock oppressivo escluso dal profilo '{}'",
            prof.name
        ));
    }

    Ok(())
}

/// Suggest 0..=5 valid commanders backed by real collection/catalog pool support.
/// By default analyzes ONLY commanders physically owned in the user's inventory (per availability policy),
/// unless `req.include_unowned_commanders` is explicitly enabled in DesignNew mode.
pub fn suggest_forge_commanders(
    conn: &Connection,
    oracle_db_path: Option<&Path>,
    req: &ForgeCommanderSuggestRequest,
) -> AppResult<Vec<ForgeCommanderSuggestion>> {
    let limit = req.limit.unwrap_or(5).clamp(1, 5);
    let snapshot = CollectionAvailabilityService::compute_snapshot(conn, None)?;
    let profiles = list_forge_profiles(conn)?;
    let profile = req.profile_id.as_deref().and_then(|id| {
        profiles
            .iter()
            .find(|p| p.id == id || p.id == format!("official-{id}"))
    });

    let owned_cards = CardCatalogRepository::load_owned_catalog(conn, oracle_db_path)?;
    let pool_cards = if req.mode == ForgeBuildMode::DesignNew {
        CardCatalogRepository::load_local_catalog_pool_targeted(
            conn,
            oracle_db_path,
            None,
            &[],
            1200,
        )?
    } else {
        owned_cards.clone()
    };

    let color_filter_set: Option<HashSet<String>> = req
        .color_filter
        .as_ref()
        .filter(|list| !list.is_empty())
        .map(|list| list.iter().map(|c| c.trim().to_uppercase()).collect());
    let pref_strategy = req
        .preferred_strategy
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "auto")
        .map(str::to_lowercase);

    struct PoolItem<'a> {
        card: &'a CatalogCard,
        cls: CardClassification,
        owned_usable: i64,
        usable_in_mode: i64,
        profile_ok: bool,
        unit_missing_cost_cents: Option<i64>,
    }
    let classified: Vec<PoolItem> = pool_cards
        .iter()
        .map(|c| {
            let cls = classify_card(c);
            let sum = CollectionAvailabilityService::lookup_card(
                &snapshot,
                c.oracle_id.as_deref(),
                &c.name,
            );
            let owned_usable = usable_copies_under_policy(
                c,
                sum,
                ForgeBuildMode::OwnedOnly,
                req.availability_policy,
            );
            let usable_in_mode =
                usable_copies_under_policy(c, sum, req.mode, req.availability_policy);
            let profile_ok = is_officially_banned_in_commander(c, false).is_none()
                && card_passes_profile_filter(c, &cls, profile).is_ok();
            let unit_missing_cost_cents = if owned_usable > 0 {
                Some(0)
            } else {
                c.price_eur_cents
            };
            PoolItem {
                card: c,
                cls,
                owned_usable,
                usable_in_mode,
                profile_ok,
                unit_missing_cost_cents,
            }
        })
        .collect();

    let mut suggestions = Vec::new();
    let mut seen_cmd = HashSet::new();

    for item in &classified {
        if !is_card_eligible_as_commander(item.card) {
            continue;
        }
        let allow_this_cmd =
            if req.include_unowned_commanders && req.mode == ForgeBuildMode::DesignNew {
                item.usable_in_mode > 0
            } else {
                item.owned_usable > 0
            };
        if !allow_this_cmd || is_officially_banned_in_commander(item.card, false).is_some() {
            continue;
        }
        if item.owned_usable <= 0 {
            if let (Some(max_single), Some(p)) =
                (req.max_card_price_eur_cents, item.unit_missing_cost_cents)
            {
                if p > max_single {
                    continue;
                }
            }
            if let (Some(budget), Some(p)) = (req.budget_eur_cents, item.unit_missing_cost_cents) {
                if p > budget {
                    continue;
                }
            }
        }
        if let Some(ref filter) = color_filter_set {
            let cmd_ci: HashSet<String> = item
                .card
                .color_identity
                .iter()
                .map(|c| c.to_uppercase())
                .collect();
            if (!cmd_ci.iter().all(|c| filter.contains(c))
                || (filter.len() == 1 && cmd_ci != *filter))
                && !filter.iter().all(|c| cmd_ci.contains(c))
                && !cmd_ci.is_empty()
            {
                continue;
            }
        }
        let norm_cmd = normalize_card_name(&item.card.name);
        if !seen_cmd.insert(norm_cmd) {
            continue;
        }

        let cmd_ci: HashSet<String> = item
            .card
            .color_identity
            .iter()
            .map(|c| c.to_uppercase())
            .collect();
        let cmd_strats: HashSet<String> = item.cls.strategies.iter().cloned().collect();

        if let Some(ref want) = pref_strategy {
            if !cmd_strats.contains(want) {
                continue;
            }
        }

        let mut profile_notes = Vec::new();
        let profile_compatible =
            if let Err(msg) = card_passes_profile_filter(item.card, &item.cls, profile) {
                profile_notes.push(msg);
                false
            } else {
                true
            };
        if !profile_compatible && req.profile_id.is_some() {
            continue;
        }

        let mut support_pool = 0usize;
        let mut owned_support_pool = 0usize;
        let mut synergistic_count = 0usize;
        let mut ramp_cnt = 0usize;
        let mut draw_cnt = 0usize;
        let mut removal_cnt = 0usize;
        let mut strat_counts: HashMap<String, usize> = HashMap::new();
        let mut partners = Vec::new();
        let mut missing_upgrade_costs: Vec<i64> = Vec::new();

        for other in &classified {
            let other_norm = normalize_card_name(&other.card.name);
            if other_norm == normalize_card_name(&item.card.name) {
                continue;
            }

            if other.owned_usable > 0
                && other.profile_ok
                && can_pair_commanders(item.card, other.card)
                && partners.len() < 3
            {
                let p_sum = CollectionAvailabilityService::lookup_card(
                    &snapshot,
                    other.card.oracle_id.as_deref(),
                    &other.card.name,
                );
                partners.push(ForgePartnerOption {
                    name: other.card.name.clone(),
                    color_identity: other.card.color_identity.clone(),
                    owned_physical: p_sum.map_or(0, |s| s.owned_physical),
                    physically_available: p_sum.map_or(0, |s| s.physically_available),
                    pair_reason: "Partner / Background compatibile via testo Oracle".to_string(),
                });
            }

            if other.usable_in_mode <= 0 || !other.profile_ok {
                continue;
            }
            if !other
                .card
                .color_identity
                .iter()
                .all(|c| cmd_ci.contains(&c.to_uppercase()))
            {
                continue;
            }
            if other.owned_usable <= 0 {
                if let (Some(max_single), Some(p)) =
                    (req.max_card_price_eur_cents, other.unit_missing_cost_cents)
                {
                    if p > max_single {
                        continue;
                    }
                }
                if let Some(p) = other.unit_missing_cost_cents {
                    missing_upgrade_costs.push(p);
                }
            } else {
                owned_support_pool += 1;
            }

            support_pool += 1;
            if other.cls.certain_roles.iter().any(|r| r == "ramp") {
                ramp_cnt += 1;
            }
            if other.cls.certain_roles.iter().any(|r| r == "draw") {
                draw_cnt += 1;
            }
            if other
                .cls
                .certain_roles
                .iter()
                .any(|r| r == "targeted_removal" || r == "board_wipe")
            {
                removal_cnt += 1;
            }

            let overlaps_cmd = other.cls.strategies.iter().any(|s| cmd_strats.contains(s));
            if overlaps_cmd {
                synergistic_count += 1;
            }
            for s in &other.cls.strategies {
                *strat_counts.entry(s.clone()).or_default() += 1;
            }
        }

        let mut ranked_strats: Vec<(String, usize)> = item
            .cls
            .strategies
            .iter()
            .map(|s| (s.clone(), strat_counts.get(s).copied().unwrap_or(0) + 2))
            .collect();
        if ranked_strats.is_empty() {
            let mut fallback: Vec<_> = strat_counts.into_iter().collect();
            fallback.sort_by_key(|b| std::cmp::Reverse(b.1));
            ranked_strats.extend(fallback.into_iter().take(2));
        }
        ranked_strats.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        ranked_strats.dedup_by(|a, b| a.0 == b.0);
        let detected_strategies: Vec<String> = ranked_strats
            .into_iter()
            .take(3)
            .map(|(k, _)| strategy_label_it(&k).to_string())
            .collect();
        let primary_strategy = detected_strategies
            .first()
            .cloned()
            .unwrap_or_else(|| "Valore Bilanciato".to_string());

        let sum = CollectionAvailabilityService::lookup_card(
            &snapshot,
            item.card.oracle_id.as_deref(),
            &item.card.name,
        );
        let owned = sum.map_or(0, |s| s.owned_physical);
        let assigned = sum.map_or(0, |s| s.assigned_or_loaned);
        let phys = sum.map_or(0, |s| s.physically_available);
        let req_decks = sum.map_or(0, |s| s.requested_by_decks);

        let est_missing_cost = if req.mode == ForgeBuildMode::DesignNew {
            let cmd_cost = if item.owned_usable > 0 {
                0
            } else {
                item.card.price_eur_cents.unwrap_or(0)
            };
            missing_upgrade_costs.sort();
            let slots_needed = 63usize
                .saturating_sub(owned_support_pool)
                .min(missing_upgrade_costs.len());
            let cards_cost: i64 = missing_upgrade_costs.iter().take(slots_needed).sum();
            let capped = match req.budget_eur_cents {
                Some(b) => (cmd_cost + cards_cost).min(b),
                None => cmd_cost + cards_cost,
            };
            Some(capped)
        } else {
            Some(0)
        };

        let role_highlights = vec![
            format!("{owned_support_pool} carte possedute compatibili"),
            format!("{synergistic_count} in sinergia diretta"),
            format!("Ramp {ramp_cnt} · Draw {draw_cnt} · Rimozioni {removal_cnt}"),
        ];
        let summary_reason = format!(
            "{primary_strategy} — {owned_support_pool} carte già in inventario ({synergistic_count} sinergiche con le abilità del comandante)."
        );

        let score = synergistic_count * 3
            + owned_support_pool * 2
            + support_pool
            + if item.owned_usable > 0 { 25 } else { 0 }
            + if !partners.is_empty() { 4 } else { 0 };

        suggestions.push((
            score,
            ForgeCommanderSuggestion {
                name: item.card.name.clone(),
                oracle_id: item.card.oracle_id.clone(),
                type_line: item.card.type_line.clone(),
                mana_cost: item.card.mana_cost.clone(),
                color_identity: item.card.color_identity.clone(),
                rarity: item.card.rarity.clone(),
                owned_physical: owned,
                assigned_or_loaned: assigned,
                physically_available: phys,
                requested_by_decks: req_decks,
                support_pool_size: support_pool,
                synergistic_support_count: synergistic_count,
                detected_strategies,
                role_highlights,
                partner_options: partners,
                profile_compatible,
                profile_notes,
                summary_reason,
                is_owned: item.owned_usable > 0,
                primary_strategy,
                estimated_missing_cost_eur_cents: est_missing_cost,
                image_normal: item
                    .card
                    .image_normal
                    .clone()
                    .or_else(|| item.card.image_small.clone()),
            },
        ));
    }

    suggestions.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| b.1.physically_available.cmp(&a.1.physically_available))
            .then_with(|| a.1.name.cmp(&b.1.name))
    });

    Ok(suggestions
        .into_iter()
        .take(limit)
        .map(|(_, s)| s)
        .collect())
}

#[derive(Clone)]
struct PoolCandidate {
    card: CatalogCard,
    cls: CardClassification,
    owned_copies_available: i64,
    usable_copies: i64,
    is_standard_basic_pool: bool,
    summary: Option<CardAvailabilitySummary>,
    is_game_changer: bool,
}

fn synthetic_basic_land(name: &str) -> CatalogCard {
    let color = match name {
        "Plains" => vec!["W".to_string()],
        "Island" => vec!["U".to_string()],
        "Swamp" => vec!["B".to_string()],
        "Mountain" => vec!["R".to_string()],
        "Forest" => vec!["G".to_string()],
        _ => Vec::new(),
    };
    let subtype = match name {
        "Plains" | "Island" | "Swamp" | "Mountain" | "Forest" => format!("Basic Land — {name}"),
        _ => "Basic Land".to_string(),
    };
    CatalogCard {
        canonical_key: format!("name:{}", name.to_lowercase()),
        oracle_id: None,
        scryfall_id: None,
        name: name.to_string(),
        printed_name: None,
        mana_cost: None,
        cmc: Some(0.0),
        type_line: subtype,
        oracle_text: String::new(),
        colors: Vec::new(),
        color_identity: color,
        rarity: Some("common".to_string()),
        set_code: None,
        collector_number: None,
        legalities: HashMap::from([("commander".to_string(), "legal".to_string())]),
        image_small: None,
        image_normal: None,
        edhrec_rank: None,
        price_eur_cents: None,
        price_updated_at: None,
        power: None,
        toughness: None,
        loyalty: None,
        faces: Vec::new(),
        source: "basic_land_standard".to_string(),
    }
}

/// Deterministic, explainable 4-phase Commander Deck Forge generating up to 3 distinct variants
/// (Sinergica, Equilibrata, Originale) with strict physical availability & legality tracking.
pub fn generate_forge_proposals(
    conn: &Connection,
    oracle_db_path: Option<&Path>,
    req: &ForgeGenerateRequest,
    cancel_flag: &AtomicBool,
) -> AppResult<ForgeGenerateResponse> {
    let started = Instant::now();
    check_cancelled(cancel_flag)?;

    if req.commanders.is_empty() || req.commanders.len() > 2 {
        return Err(AppError::Validation(
            "Seleziona 1 o 2 comandanti validi prima di generare proposte.".into(),
        ));
    }

    let target_size = req.target_deck_size.unwrap_or(100).clamp(20, 100);
    let seed = req.seed.unwrap_or(42);
    let profiles = list_forge_profiles(conn)?;
    let profile = req
        .profile_id
        .as_deref()
        .and_then(|id| {
            profiles
                .iter()
                .find(|p| p.id == id || p.id == format!("official-{id}"))
        })
        .cloned();
    let game_changers_norm = load_cached_game_changers(conn);
    let snapshot = CollectionAvailabilityService::compute_snapshot(conn, None)?;

    // Resolve chosen commander(s)
    let mut commander_cards = Vec::new();
    for raw_name in &req.commanders {
        let trimmed = raw_name.trim();
        let Some(card) = CardCatalogRepository::resolve_local(conn, oracle_db_path, None, trimmed)?
        else {
            return Err(AppError::NotFound(format!(
                "Comandante '{trimmed}' non trovato nel catalogo locale."
            )));
        };
        commander_cards.push(card);
    }

    if commander_cards.len() == 1 && !is_card_eligible_as_commander(&commander_cards[0]) {
        return Err(AppError::Validation(format!(
            "{} non risulta idoneo come comandante secondo le regole Oracle.",
            commander_cards[0].name
        )));
    }
    if commander_cards.len() == 2 && !can_pair_commanders(&commander_cards[0], &commander_cards[1])
    {
        return Err(AppError::Validation(format!(
            "{} e {} non possono essere usati insieme come comandanti.",
            commander_cards[0].name, commander_cards[1].name
        )));
    }

    let mut cmd_identity: HashSet<String> = HashSet::new();
    let mut cmd_names_norm: HashSet<String> = HashSet::new();
    let mut cmd_strategies: HashSet<String> = HashSet::new();
    for c in &commander_cards {
        cmd_names_norm.insert(normalize_card_name(&c.name));
        for col in &c.color_identity {
            cmd_identity.insert(col.to_uppercase());
        }
        let cls = classify_card(c);
        for s in cls.strategies {
            cmd_strategies.insert(s);
        }
    }

    let primary_strategy_key = req
        .preferred_strategy
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "auto" && KNOWN_STRATEGIES.contains(s))
        .map(str::to_string)
        .or_else(|| cmd_strategies.iter().next().cloned())
        .unwrap_or_else(|| "value".to_string());

    check_cancelled(cancel_flag)?;

    // Phase 1 — Preparation: load catalog pool strictly honoring mode, availability policy & budget
    let mut strategy_keywords: Vec<String> = Vec::new();
    for c in &commander_cards {
        let low_oracle = c.oracle_text.to_lowercase();
        for kw in [
            "token",
            "counter",
            "+1/+1",
            "sacrifice",
            "graveyard",
            "artifact",
            "enchantment",
            "instant",
            "sorcery",
            "land",
            "life",
            "exile",
            "blink",
            "equipment",
            "aura",
            "dragon",
            "elf",
            "goblin",
            "wizard",
            "zombie",
        ] {
            if low_oracle.contains(kw) {
                strategy_keywords.push(kw.to_string());
            }
        }
    }

    let raw_pool = match req.mode {
        ForgeBuildMode::OwnedOnly => {
            CardCatalogRepository::load_owned_catalog(conn, oracle_db_path)?
        }
        ForgeBuildMode::DesignNew => {
            let mut ci_vec: Vec<String> = cmd_identity.iter().cloned().collect();
            ci_vec.sort();
            CardCatalogRepository::load_local_catalog_pool_targeted(
                conn,
                oracle_db_path,
                Some(&ci_vec),
                &strategy_keywords,
                1800,
            )?
        }
    };

    let mut excluded_ci = 0usize;
    let mut excluded_banned = 0usize;
    let mut excluded_unavail = 0usize;
    let mut excluded_profile = 0usize;
    let mut candidates: Vec<PoolCandidate> = Vec::new();
    let mut seen_keys: HashSet<String> = HashSet::new();

    for card in raw_pool {
        check_cancelled(cancel_flag)?;
        let norm = normalize_card_name(&card.name);
        if cmd_names_norm.contains(&norm) || !seen_keys.insert(norm.clone()) {
            continue;
        }
        if !card
            .color_identity
            .iter()
            .all(|c| cmd_identity.contains(&c.to_uppercase()))
        {
            excluded_ci += 1;
            continue;
        }
        if is_officially_banned_in_commander(&card, false).is_some() {
            excluded_banned += 1;
            continue;
        }

        let cls = classify_card(&card);
        if card_passes_profile_filter(&card, &cls, profile.as_ref()).is_err() {
            excluded_profile += 1;
            continue;
        }

        let summary = CollectionAvailabilityService::lookup_card(
            &snapshot,
            card.oracle_id.as_deref(),
            &card.name,
        )
        .cloned();
        let owned_usable = usable_copies_under_policy(
            &card,
            summary.as_ref(),
            ForgeBuildMode::OwnedOnly,
            req.availability_policy,
        );
        let usable =
            usable_copies_under_policy(&card, summary.as_ref(), req.mode, req.availability_policy);
        if usable <= 0 {
            excluded_unavail += 1;
            continue;
        }
        // In DesignNew with zero budget (unless unowned allowed via budget), non-owned non-basic cards > 0 cannot exceed budget
        if owned_usable <= 0 && !cls.is_basic_land {
            if let Some(budget_cents) = req.budget_eur_cents {
                if budget_cents == 0 {
                    excluded_unavail += 1;
                    continue;
                }
                match card.price_eur_cents {
                    Some(unit) => {
                        if unit > budget_cents
                            || req.max_card_price_eur_cents.is_some_and(|cap| unit > cap)
                        {
                            excluded_profile += 1;
                            continue;
                        }
                    }
                    None => {
                        if !req.allow_unpriced_missing_cards {
                            excluded_profile += 1;
                            continue;
                        }
                    }
                }
            } else if let Some(cap) = req.max_card_price_eur_cents {
                match card.price_eur_cents {
                    Some(unit) if unit > cap => {
                        excluded_profile += 1;
                        continue;
                    }
                    None if !req.allow_unpriced_missing_cards => {
                        excluded_profile += 1;
                        continue;
                    }
                    _ => {}
                }
            }
        }

        let is_gc = game_changers_norm.contains(&norm);
        candidates.push(PoolCandidate {
            card,
            cls,
            owned_copies_available: owned_usable,
            usable_copies: usable,
            is_standard_basic_pool: false,
            summary,
            is_game_changer: is_gc,
        });
    }

    // Ensure standard basic lands exist when DesignNew OR auto_complete_basic_lands is enabled,
    // WITHOUT inflating owned_copies_available (extra copies remain explicitly marked "da reperire").
    if req.mode == ForgeBuildMode::DesignNew || req.auto_complete_basic_lands {
        let mut basic_names: Vec<&str> = Vec::new();
        if cmd_identity.contains("W") {
            basic_names.push("Plains");
        }
        if cmd_identity.contains("U") {
            basic_names.push("Island");
        }
        if cmd_identity.contains("B") {
            basic_names.push("Swamp");
        }
        if cmd_identity.contains("R") {
            basic_names.push("Mountain");
        }
        if cmd_identity.contains("G") {
            basic_names.push("Forest");
        }
        if basic_names.is_empty() {
            basic_names.push("Wastes");
        }

        for bname in basic_names {
            let norm = normalize_card_name(bname);
            let localized_alias = match bname {
                "Plains" => "pianura",
                "Island" => "isola",
                "Swamp" => "palude",
                "Mountain" => "montagna",
                "Forest" => "foresta",
                _ => "terre desolate",
            };
            if let Some(existing) = candidates.iter_mut().find(|c| {
                let cn = normalize_card_name(&c.card.name);
                cn == norm || cn == localized_alias
            }) {
                existing.usable_copies = existing.usable_copies.max(40);
                existing.is_standard_basic_pool = true;
                continue;
            }
            seen_keys.insert(norm);
            let card = synthetic_basic_land(bname);
            let cls = classify_card(&card);
            let sum = CollectionAvailabilityService::lookup_card(&snapshot, None, bname).cloned();
            let owned_here = usable_copies_under_policy(
                &card,
                sum.as_ref(),
                ForgeBuildMode::OwnedOnly,
                req.availability_policy,
            );
            candidates.push(PoolCandidate {
                card,
                cls,
                owned_copies_available: owned_here,
                usable_copies: 40,
                is_standard_basic_pool: true,
                summary: sum,
                is_game_changer: false,
            });
        }
    }

    let nonland_pool_count = candidates.iter().filter(|c| !c.cls.is_land).count();
    let land_pool_count: usize = candidates
        .iter()
        .filter(|c| c.cls.is_land)
        .map(|c| c.usable_copies as usize)
        .sum();

    let pool_report = ForgePoolReport {
        total_catalog_candidates: nonland_pool_count + land_pool_count,
        legal_usable_nonlands: nonland_pool_count,
        legal_usable_lands: land_pool_count,
        excluded_color_identity: excluded_ci,
        excluded_banned,
        excluded_unavailable_or_loaned: excluded_unavail,
        excluded_profile_rules: excluded_profile,
        elapsed_ms: 0,
    };

    // Load cached documented combos offline from M2 Spellbook table to enrich synergy scoring
    let cached_combos = load_all_cached_spellbook_variants(conn);
    let mut combo_boost_cards: HashSet<String> = HashSet::new();
    let pool_norm_set: HashSet<String> = candidates
        .iter()
        .map(|c| normalize_card_name(&c.card.name))
        .chain(cmd_names_norm.iter().cloned())
        .collect();
    let max_gc_allowed = profile.as_ref().and_then(|p| p.rules.max_game_changers);
    let allow_inf = profile
        .as_ref()
        .is_none_or(|p| p.rules.allow_infinite_combos);

    for v in &cached_combos {
        let all_in_pool = !v.uses.is_empty()
            && v.uses
                .iter()
                .all(|u| pool_norm_set.contains(&normalize_card_name(&u.card.name)));
        if !all_in_pool {
            continue;
        }
        let is_inf = v
            .produces
            .iter()
            .any(|p| p.feature.name.to_lowercase().contains("infinite"));
        if is_inf && !allow_inf {
            continue;
        }
        for u in &v.uses {
            combo_boost_cards.insert(normalize_card_name(&u.card.name));
        }
    }

    // Build up to 3 distinct variants (skip duplicates if tiny pool forces identical list)
    let mut proposals: Vec<ForgeProposal> = Vec::new();
    let mut prior_nonland_sets: Vec<HashSet<String>> = Vec::new();

    for variant_kind in [
        ForgeVariantKind::Synergic,
        ForgeVariantKind::Balanced,
        ForgeVariantKind::Original,
    ] {
        check_cancelled(cancel_flag)?;
        let proposal = compose_single_proposal(
            conn,
            oracle_db_path,
            req,
            variant_kind,
            target_size,
            seed,
            profile.as_ref(),
            &commander_cards,
            &cmd_identity,
            &primary_strategy_key,
            &candidates,
            &combo_boost_cards,
            &cached_combos,
            &snapshot,
            &game_changers_norm,
            max_gc_allowed,
            &prior_nonland_sets,
        )?;

        let current_nonlands: HashSet<String> = proposal
            .cards
            .iter()
            .filter(|c| !c.is_commander && !is_land_type_line(&c.type_line))
            .map(|c| normalize_card_name(&c.name))
            .collect();

        if !prior_nonland_sets.is_empty() && current_nonlands.len() >= 10 {
            let max_overlap = prior_nonland_sets
                .iter()
                .map(|prev| {
                    let shared = current_nonlands.intersection(prev).count();
                    current_nonlands.len().saturating_sub(shared)
                })
                .min()
                .unwrap_or(99);
            // Require meaningful variation when pool allows it, avoid clone emission on tiny pools
            if (max_overlap < 3 && nonland_pool_count <= 45)
                || (max_overlap == 0 && nonland_pool_count > 45)
            {
                continue;
            }
        }

        prior_nonland_sets.push(current_nonlands);
        proposals.push(proposal);
    }

    let mut warnings = Vec::new();
    if proposals.iter().any(|p| !p.is_complete) {
        warnings.push(
            "Il pool disponibile non copre tutti i 100 slot richiesti: generata una bozza incompleta con il dettaglio esatto di cosa manca."
                .to_string(),
        );
    }
    if req.mode == ForgeBuildMode::OwnedOnly && excluded_unavail > 0 {
        warnings.push(format!(
            "{excluded_unavail} carte dell'inventario non sono state incluse perché interamente prestate/assegnate o impegnate secondo il criterio scelto."
        ));
    }

    let mut final_report = pool_report;
    final_report.elapsed_ms = started.elapsed().as_millis() as u64;

    Ok(ForgeGenerateResponse {
        proposals,
        pool_report: final_report,
        rules_citation: RULES_SOURCE_CITATION.to_string(),
        warnings,
    })
}

#[allow(clippy::too_many_arguments)]
fn compose_single_proposal(
    conn: &Connection,
    oracle_db_path: Option<&Path>,
    req: &ForgeGenerateRequest,
    variant_kind: ForgeVariantKind,
    target_size: u32,
    seed: u64,
    profile: Option<&ForgeProfile>,
    commander_cards: &[CatalogCard],
    cmd_identity: &HashSet<String>,
    primary_strategy_key: &str,
    candidates: &[PoolCandidate],
    combo_boost_cards: &HashSet<String>,
    cached_combos: &[super::synergy::SpellbookVariant],
    snapshot: &AvailabilitySnapshot,
    game_changers_norm: &HashSet<String>,
    max_gc_allowed: Option<u32>,
    prior_nonland_sets: &[HashSet<String>],
) -> AppResult<ForgeProposal> {
    let commander_count = commander_cards.len() as u32;
    let remaining_slots = target_size.saturating_sub(commander_count);

    // Adaptive land ratio: 35-38 for traditional Commander (up to 39 for landfall)
    let cmd_cmc = commander_cards.iter().filter_map(|c| c.cmc).sum::<f64>();
    let base_land_target: u32 = if primary_strategy_key == "landfall" {
        38
    } else if primary_strategy_key == "spellslinger" {
        35
    } else if cmd_cmc >= 5.0 {
        match variant_kind {
            ForgeVariantKind::Balanced => 38,
            _ => 37,
        }
    } else {
        match variant_kind {
            ForgeVariantKind::Balanced => 37,
            ForgeVariantKind::Synergic => 36,
            ForgeVariantKind::Original => 36,
        }
    }
    .min(remaining_slots.saturating_mul(42) / 100);

    let max_nonland_target = remaining_slots.saturating_sub(base_land_target);

    // Budget accounting helper: owned cards always cost 0 EUR; unowned cards charge unit EUR price
    let candidate_unit_missing_cost = |item: &PoolCandidate| -> Option<i64> {
        if item.owned_copies_available > 0 || item.is_standard_basic_pool {
            Some(0)
        } else {
            item.card.price_eur_cents
        }
    };

    // Reserve commander cost from budget if an unowned commander was picked in DesignNew
    let mut initial_cmd_cost_cents: i64 = 0;
    for cmd in commander_cards {
        let sum = CollectionAvailabilityService::lookup_card(
            snapshot,
            cmd.oracle_id.as_deref(),
            &cmd.name,
        );
        let owned_cmd = usable_copies_under_policy(
            cmd,
            sum,
            ForgeBuildMode::OwnedOnly,
            req.availability_policy,
        );
        if owned_cmd <= 0 {
            if let Some(p) = cmd.price_eur_cents {
                initial_cmd_cost_cents += p;
            }
        }
    }

    // Score each non-land candidate cleanly & deterministically per variant
    let mut scored_nonlands: Vec<(f64, usize, String)> = Vec::new();
    for (idx, item) in candidates.iter().enumerate() {
        if item.cls.is_land {
            continue;
        }
        let norm = normalize_card_name(&item.card.name);
        let matches_primary = item
            .cls
            .strategies
            .iter()
            .any(|s| s == primary_strategy_key);
        let matches_secondary = req
            .secondary_strategy
            .as_deref()
            .is_some_and(|sec| item.cls.strategies.iter().any(|s| s == sec));
        let in_combo = combo_boost_cards.contains(&norm);
        let is_ramp = item.cls.certain_roles.iter().any(|r| r == "ramp");
        let is_draw = item.cls.certain_roles.iter().any(|r| r == "draw");
        let is_removal = item
            .cls
            .certain_roles
            .iter()
            .any(|r| r == "targeted_removal" || r == "board_wipe");
        let is_prot = item.cls.certain_roles.iter().any(|r| r == "protection");
        let is_win = item.cls.certain_roles.iter().any(|r| r == "win_condition")
            || item
                .cls
                .heuristic_roles
                .iter()
                .any(|r| r == "win_condition_finisher");

        let cmc = item.card.cmc.unwrap_or(3.0);
        let curve_score = if cmc <= 3.0 {
            12.0
        } else if cmc <= 5.0 {
            7.0
        } else {
            2.0
        };

        let mut score = curve_score;
        let mut reason = String::new();

        match variant_kind {
            ForgeVariantKind::Synergic => {
                if in_combo {
                    score += 36.0;
                    reason = "Pezzo di combo documentata nella cache locale".to_string();
                } else if matches_primary {
                    score += 28.0;
                    reason = format!(
                        "Supporto diretto strategia {}",
                        strategy_label_it(primary_strategy_key)
                    );
                } else if is_win {
                    score += 20.0;
                    reason = "Chiusura o finisher coerente col piano di gioco".to_string();
                } else if is_ramp || is_draw {
                    score += 14.0;
                    reason = "Motore di sviluppo (mana/pescaggio)".to_string();
                } else if is_removal || is_prot {
                    score += 11.0;
                    reason = "Interazione o protezione del comandante".to_string();
                }
            }
            ForgeVariantKind::Balanced => {
                let already_used = prior_nonland_sets
                    .iter()
                    .filter(|s| s.contains(&norm))
                    .count();
                score -= (already_used as f64) * 14.0;

                if is_ramp || is_draw {
                    score += 26.0;
                    reason = "Stabilizzazione sviluppo e risorse (Ramp / Pescaggio)".to_string();
                } else if is_removal || is_prot {
                    score += 23.0;
                    reason = "Copertura interazione / protezione affidabile".to_string();
                } else if matches_primary {
                    score += 17.0;
                    reason = format!(
                        "Contributo tematico {}",
                        strategy_label_it(primary_strategy_key)
                    );
                } else if in_combo {
                    score += 15.0;
                    reason = "Sinergia documentata integrata".to_string();
                }

                let h = deterministic_card_jitter(&norm, seed ^ 0xB414_0001);
                score += (h % 9) as f64;
            }
            ForgeVariantKind::Original => {
                // Distinct sub-theme & value-for-budget variant
                let already_used = prior_nonland_sets
                    .iter()
                    .filter(|s| s.contains(&norm))
                    .count();
                score -= (already_used as f64) * 28.0;

                if matches_secondary {
                    score += 26.0;
                    reason = "Sottotema secondario distintivo".to_string();
                } else if !item.cls.strategies.is_empty() && !matches_primary {
                    score += 20.0;
                    reason = format!(
                        "Angolo laterale {}",
                        item.cls
                            .strategies
                            .first()
                            .map(|s| strategy_label_it(s))
                            .unwrap_or("originale")
                    );
                } else if is_ramp || is_draw || is_removal {
                    score += 14.0;
                    reason = "Alternativa funzionale economica".to_string();
                }

                if item.owned_copies_available == 0 {
                    if let Some(cents) = item.card.price_eur_cents {
                        if cents <= 200 {
                            score += 10.0;
                        } else if cents > 1000 {
                            score -= 10.0;
                        }
                    }
                }

                let h = deterministic_card_jitter(&norm, seed);
                score += (h % 11) as f64;
            }
        }

        if reason.is_empty() {
            reason = if !item.cls.certain_roles.is_empty() {
                format!("Ruolo {}", item.cls.role_bucket)
            } else {
                "Carta legale compatibile col pool".to_string()
            };
        }

        // Owned cards always cost 0 EUR and receive a modest priority boost
        if item.owned_copies_available > 0 {
            score += if req.mode == ForgeBuildMode::DesignNew {
                8.0
            } else {
                2.0
            };
        } else if req.budget_eur_cents.is_some() {
            // In budget-constrained builds, reward high price-efficiency & penalize missing unknown prices
            match item.card.price_eur_cents {
                Some(cents) if cents <= 150 => score += 5.0,
                Some(cents) if cents <= 500 => score += 2.0,
                Some(cents) if cents > 1500 => score -= 8.0,
                None => score -= 12.0,
                _ => {}
            }
        }

        scored_nonlands.push((score, idx, reason));
    }

    scored_nonlands.sort_by(|a, b| {
        b.0.partial_cmp(&a.0)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| candidates[a.1].card.name.cmp(&candidates[b.1].card.name))
    });

    // Enforce adaptive role quotas first (ramp, draw, removal, wipes, protection, finisher),
    // tracking cumulative EUR spend on unowned cards strictly within budget.
    let mut chosen_nonlands: Vec<(usize, u32, String)> = Vec::new();
    let mut chosen_norms: HashSet<String> = HashSet::new();
    let mut nonland_slots_used = 0u32;
    let mut gc_used = commander_cards
        .iter()
        .filter(|c| game_changers_norm.contains(&normalize_card_name(&c.name)))
        .count() as u32;
    let mut spent_budget_cents: i64 = initial_cmd_cost_cents;

    let can_afford = |item: &PoolCandidate, qty: u32, spent_now: i64| -> Option<i64> {
        let missing_here = i64::from(qty) - item.owned_copies_available.max(0);
        if missing_here <= 0 || item.is_standard_basic_pool {
            return Some(0);
        }
        let unit = candidate_unit_missing_cost(item);
        match unit {
            Some(c) => {
                if let Some(max_single) = req.max_card_price_eur_cents {
                    if c > max_single {
                        return None;
                    }
                }
                let add_cost = c * missing_here;
                if let Some(budget) = req.budget_eur_cents {
                    if spent_now + add_cost > budget {
                        return None;
                    }
                }
                Some(add_cost)
            }
            None => {
                if req.allow_unpriced_missing_cards
                    || req.budget_eur_cents.is_none() && req.max_card_price_eur_cents.is_none()
                {
                    Some(0)
                } else {
                    None
                }
            }
        }
    };

    let try_pick_role = |role: &str,
                         want_count: usize,
                         chosen_nonlands: &mut Vec<(usize, u32, String)>,
                         chosen_norms: &mut HashSet<String>,
                         slots_used: &mut u32,
                         gc_used: &mut u32,
                         spent_now: &mut i64| {
        let mut picked = 0usize;
        for &(_score, idx, ref reason) in &scored_nonlands {
            if picked >= want_count || *slots_used >= max_nonland_target {
                break;
            }
            let item = &candidates[idx];
            let norm = normalize_card_name(&item.card.name);
            if chosen_norms.contains(&norm) {
                continue;
            }
            if !item.cls.certain_roles.iter().any(|r| r == role) {
                continue;
            }
            if item.is_game_changer {
                if let Some(max_gc) = max_gc_allowed {
                    if *gc_used >= max_gc {
                        continue;
                    }
                }
            }
            let Some(add_cost) = can_afford(item, 1, *spent_now) else {
                continue;
            };
            *spent_now += add_cost;
            chosen_norms.insert(norm);
            chosen_nonlands.push((idx, 1, reason.clone()));
            *slots_used += 1;
            if item.is_game_changer {
                *gc_used += 1;
            }
            picked += 1;
        }
    };

    let (want_ramp, want_draw, want_removal, want_wipe, want_prot, want_win) = match variant_kind {
        ForgeVariantKind::Balanced => (10, 10, 8, 3, 5, 4),
        ForgeVariantKind::Synergic => (9, 9, 7, 2, 4, 5),
        ForgeVariantKind::Original => (8, 9, 7, 2, 4, 4),
    };

    try_pick_role(
        "ramp",
        want_ramp,
        &mut chosen_nonlands,
        &mut chosen_norms,
        &mut nonland_slots_used,
        &mut gc_used,
        &mut spent_budget_cents,
    );
    try_pick_role(
        "draw",
        want_draw,
        &mut chosen_nonlands,
        &mut chosen_norms,
        &mut nonland_slots_used,
        &mut gc_used,
        &mut spent_budget_cents,
    );
    try_pick_role(
        "targeted_removal",
        want_removal,
        &mut chosen_nonlands,
        &mut chosen_norms,
        &mut nonland_slots_used,
        &mut gc_used,
        &mut spent_budget_cents,
    );
    try_pick_role(
        "board_wipe",
        want_wipe,
        &mut chosen_nonlands,
        &mut chosen_norms,
        &mut nonland_slots_used,
        &mut gc_used,
        &mut spent_budget_cents,
    );
    try_pick_role(
        "protection",
        want_prot,
        &mut chosen_nonlands,
        &mut chosen_norms,
        &mut nonland_slots_used,
        &mut gc_used,
        &mut spent_budget_cents,
    );
    try_pick_role(
        "win_condition",
        want_win,
        &mut chosen_nonlands,
        &mut chosen_norms,
        &mut nonland_slots_used,
        &mut gc_used,
        &mut spent_budget_cents,
    );

    // Fill remaining non-land target slots respecting singleton / budget limits
    for &(_score, idx, ref reason) in &scored_nonlands {
        if nonland_slots_used >= max_nonland_target {
            break;
        }
        let item = &candidates[idx];
        let norm = normalize_card_name(&item.card.name);
        if chosen_norms.contains(&norm) {
            continue;
        }
        if item.is_game_changer {
            if let Some(max_gc) = max_gc_allowed {
                if gc_used >= max_gc {
                    continue;
                }
            }
        }
        let qty = u32::try_from(
            item.usable_copies
                .min(i64::from(max_nonland_target - nonland_slots_used)),
        )
        .unwrap_or(1)
        .min(deck_copy_limit(&item.card))
        .max(1);
        let Some(add_cost) = can_afford(item, qty, spent_budget_cents) else {
            continue;
        };
        spent_budget_cents += add_cost;
        chosen_norms.insert(norm);
        chosen_nonlands.push((idx, qty, reason.clone()));
        nonland_slots_used += qty;
        if item.is_game_changer {
            gc_used += 1;
        }
    }

    // Calculate mana pips needed by chosen non-lands so mana base matches actual color demand!
    let mut color_demand: HashMap<String, u32> = HashMap::new();
    for &(idx, qty, _) in &chosen_nonlands {
        for (c, p) in &candidates[idx].cls.pips {
            *color_demand.entry(c.clone()).or_default() += *p * qty;
        }
    }
    for col in cmd_identity {
        color_demand.entry(col.clone()).or_insert(1);
    }

    // Select Lands to reach remaining_slots (non-basic fixing first within budget, then basics proportional to color_demand)
    let land_slots_target = remaining_slots.saturating_sub(nonland_slots_used);
    let mut land_candidates: Vec<(f64, usize)> = candidates
        .iter()
        .enumerate()
        .filter(|(_, c)| c.cls.is_land)
        .map(|(idx, item)| {
            let mut s = if !item.cls.is_basic_land { 20.0 } else { 10.0 };
            if item.cls.certain_roles.iter().any(|r| r == "mana_fixing") {
                s += 12.0;
            }
            if item.owned_copies_available > 0 {
                s += 8.0;
            }
            (s, idx)
        })
        .collect();
    land_candidates.sort_by(|a, b| {
        b.0.partial_cmp(&a.0)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| candidates[a.1].card.name.cmp(&candidates[b.1].card.name))
    });

    let mut chosen_lands: HashMap<usize, u32> = HashMap::new();
    let mut lands_used = 0u32;

    // 1. Add up to 1 each of legal non-basic lands first (strictly honoring budget)
    for &(_, idx) in &land_candidates {
        if lands_used >= land_slots_target {
            break;
        }
        let item = &candidates[idx];
        if item.cls.is_basic_land {
            continue;
        }
        let Some(add_cost) = can_afford(item, 1, spent_budget_cents) else {
            continue;
        };
        spent_budget_cents += add_cost;
        chosen_lands.insert(idx, 1);
        lands_used += 1;
    }

    // 2. Distribute remaining land slots across basic lands proportionally to color_demand (never exceeding usable_copies!)
    let basic_indices: Vec<usize> = land_candidates
        .iter()
        .map(|&(_, i)| i)
        .filter(|&i| candidates[i].cls.is_basic_land)
        .collect();

    if !basic_indices.is_empty() {
        let mut progress = true;
        while lands_used < land_slots_target && progress {
            progress = false;
            let mut ranked_basics: Vec<(f64, usize)> = basic_indices
                .iter()
                .filter_map(|&idx| {
                    let item = &candidates[idx];
                    let used = chosen_lands.get(&idx).copied().unwrap_or(0);
                    if i64::from(used) >= item.usable_copies {
                        return None;
                    }
                    let owned_bonus = if i64::from(used) < item.owned_copies_available {
                        2.0
                    } else {
                        0.0
                    };
                    let demand_score: f64 = item
                        .cls
                        .produced_colors
                        .iter()
                        .map(|c| {
                            let dem = color_demand.get(c).copied().unwrap_or(1) as f64;
                            dem / (used as f64 + 1.0)
                        })
                        .sum::<f64>()
                        .max(0.5)
                        + owned_bonus;
                    Some((demand_score, idx))
                })
                .collect();

            ranked_basics.sort_by(|a, b| {
                b.0.partial_cmp(&a.0)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then_with(|| candidates[a.1].card.name.cmp(&candidates[b.1].card.name))
            });

            if let Some((_, best_idx)) = ranked_basics.first().copied() {
                *chosen_lands.entry(best_idx).or_default() += 1;
                lands_used += 1;
                progress = true;
            }
        }
    }

    // GUARDRAIL INVIOLABILE BASE MANA (Fix Bug P0 "1 Terra e 99 non-terre"):
    // Vietato riempire slot terra mancanti pescando magie non-terra quando le terre sono sotto la soglia minima giocabile (33 su 100).
    // Solo se le terre selezionate raggiungono già la soglia minima (>= 33) è consentito colmare i 1–3 slot residui con non-terre.
    let min_playable_lands_here: u32 = if target_size >= 90 {
        33
    } else {
        (target_size * 33) / 100
    };
    if lands_used >= min_playable_lands_here {
        for &(_score, idx, ref reason) in &scored_nonlands {
            if nonland_slots_used + lands_used >= remaining_slots {
                break;
            }
            let item = &candidates[idx];
            let norm = normalize_card_name(&item.card.name);
            if chosen_norms.contains(&norm) {
                continue;
            }
            if item.is_game_changer {
                if let Some(max_gc) = max_gc_allowed {
                    if gc_used >= max_gc {
                        continue;
                    }
                }
            }
            let qty = u32::try_from(item.usable_copies.min(i64::from(
                remaining_slots - (nonland_slots_used + lands_used),
            )))
            .unwrap_or(1)
            .min(deck_copy_limit(&item.card))
            .max(1);
            let Some(add_cost) = can_afford(item, qty, spent_budget_cents) else {
                continue;
            };
            spent_budget_cents += add_cost;
            chosen_norms.insert(norm);
            chosen_nonlands.push((
                idx,
                qty,
                format!("{reason} (completamento slot su base mana valida)"),
            ));
            nonland_slots_used += qty;
            if item.is_game_changer {
                gc_used += 1;
            }
        }
    }

    // Assemble ForgeCardEntry list (commanders -> chosen nonlands -> chosen lands)
    let mut entries: Vec<ForgeCardEntry> = Vec::new();
    let mut check_inputs: Vec<DeckCheckInputCard> = Vec::new();
    let mut catalog_map: HashMap<String, CatalogCard> = HashMap::new();
    let mut deck_pool_for_synergies: Vec<CatalogCard> = Vec::new();

    for cmd in commander_cards {
        let cls = classify_card(cmd);
        let sum = CollectionAvailabilityService::lookup_card(
            snapshot,
            cmd.oracle_id.as_deref(),
            &cmd.name,
        );
        let norm = normalize_card_name(&cmd.name);
        catalog_map.insert(norm.clone(), cmd.clone());
        deck_pool_for_synergies.push(cmd.clone());
        entries.push(build_forge_entry(
            cmd,
            &cls,
            1,
            "Comandante selezionato".to_string(),
            sum,
            ForgeEntryFlags {
                is_commander: true,
                is_game_changer: game_changers_norm.contains(&norm),
                is_standard_basic_addition: false,
            },
        ));
        check_inputs.push(DeckCheckInputCard {
            name: cmd.name.clone(),
            oracle_id: cmd.oracle_id.clone(),
            quantity: 1,
            commander: true,
            companion: false,
            sideboard: false,
        });
    }

    for (idx, qty, reason) in chosen_nonlands {
        let item = &candidates[idx];
        let norm = normalize_card_name(&item.card.name);
        catalog_map.insert(norm, item.card.clone());
        deck_pool_for_synergies.push(item.card.clone());
        entries.push(build_forge_entry(
            &item.card,
            &item.cls,
            qty,
            reason,
            item.summary.as_ref(),
            ForgeEntryFlags {
                is_commander: false,
                is_game_changer: item.is_game_changer,
                is_standard_basic_addition: false,
            },
        ));
        check_inputs.push(DeckCheckInputCard {
            name: item.card.name.clone(),
            oracle_id: item.card.oracle_id.clone(),
            quantity: qty,
            commander: false,
            companion: false,
            sideboard: false,
        });
    }

    let mut land_pairs: Vec<(usize, u32)> = chosen_lands.into_iter().collect();
    land_pairs.sort_by(|a, b| candidates[a.0].card.name.cmp(&candidates[b.0].card.name));
    for (idx, qty) in land_pairs {
        let item = &candidates[idx];
        let norm = normalize_card_name(&item.card.name);
        catalog_map.insert(norm, item.card.clone());
        let is_std_addition =
            item.is_standard_basic_pool && item.owned_copies_available < i64::from(qty);
        let reason = if item.cls.is_basic_land {
            if is_std_addition {
                let extra = i64::from(qty) - item.owned_copies_available.max(0);
                if item.owned_copies_available > 0 {
                    format!(
                        "Terra base ({} possedute + {extra} standard da reperire per completare la base mana)",
                        item.owned_copies_available
                    )
                } else {
                    format!(
                        "Terra base standard da reperire ({qty} copie per completare la base mana)"
                    )
                }
            } else {
                "Terra base posseduta proporzionata alla domanda di mana".to_string()
            }
        } else {
            "Terra non base per fissaggio colori".to_string()
        };
        entries.push(build_forge_entry(
            &item.card,
            &item.cls,
            qty,
            reason,
            item.summary.as_ref(),
            ForgeEntryFlags {
                is_commander: false,
                is_game_changer: item.is_game_changer,
                is_standard_basic_addition: is_std_addition,
            },
        ));
        check_inputs.push(DeckCheckInputCard {
            name: item.card.name.clone(),
            oracle_id: item.card.oracle_id.clone(),
            quantity: qty,
            commander: false,
            companion: false,
            sideboard: false,
        });
    }

    finalize_proposal_object(
        conn,
        oracle_db_path,
        format!("forge:{}:{seed}", variant_kind.label_it().to_lowercase()),
        variant_kind,
        commander_cards,
        primary_strategy_key,
        target_size,
        entries,
        check_inputs,
        catalog_map,
        deck_pool_for_synergies,
        cached_combos,
        snapshot,
        game_changers_norm,
        profile,
        req.budget_eur_cents,
        req.max_card_price_eur_cents,
    )
}

pub fn evaluate_forge_deck(
    conn: &Connection,
    oracle_db_path: Option<&Path>,
    req: &ForgeEvaluateRequest,
) -> AppResult<ForgeProposal> {
    let profiles = list_forge_profiles(conn)?;
    let profile = req
        .profile_id
        .as_deref()
        .and_then(|id| {
            profiles
                .iter()
                .find(|p| p.id == id || p.id == format!("official-{id}"))
        })
        .cloned();
    let snapshot = CollectionAvailabilityService::compute_snapshot(conn, None)?;
    let game_changers_norm = load_cached_game_changers(conn);
    let cached_combos = load_all_cached_spellbook_variants(conn);

    let mut entries = Vec::new();
    let mut commander_cards = Vec::new();
    let mut catalog_map = HashMap::new();
    let mut synergy_pool = Vec::new();

    for input in &req.entries {
        if input.quantity == 0 || input.name.trim().is_empty() {
            continue;
        }
        let card = CardCatalogRepository::resolve_local(
            conn,
            oracle_db_path,
            input.oracle_id.as_deref(),
            &input.name,
        )?
        .unwrap_or_else(|| synthetic_basic_land(&input.name));
        let cls = classify_card(&card);
        let sum = CollectionAvailabilityService::lookup_card(
            &snapshot,
            card.oracle_id.as_deref(),
            &card.name,
        );
        let norm = normalize_card_name(&card.name);
        catalog_map.insert(norm.clone(), card.clone());
        if !cls.is_land {
            synergy_pool.push(card.clone());
        }
        if input.commander {
            commander_cards.push(card.clone());
        }
        entries.push(build_forge_entry(
            &card,
            &cls,
            input.quantity,
            "Lista personalizzata".to_string(),
            sum,
            ForgeEntryFlags {
                is_commander: input.commander,
                is_game_changer: game_changers_norm.contains(&norm),
                is_standard_basic_addition: false,
            },
        ));
    }

    let primary_strategy_key = req
        .preferred_strategy
        .as_deref()
        .filter(|s| !s.is_empty() && *s != "auto")
        .unwrap_or("value");

    finalize_proposal_object(
        conn,
        oracle_db_path,
        "forge:custom".to_string(),
        ForgeVariantKind::Balanced,
        &commander_cards,
        primary_strategy_key,
        100,
        entries,
        req.entries.clone(),
        catalog_map,
        synergy_pool,
        &cached_combos,
        &snapshot,
        &game_changers_norm,
        profile.as_ref(),
        req.budget_eur_cents,
        req.max_card_price_eur_cents,
    )
}

#[allow(clippy::too_many_arguments)]
fn finalize_proposal_object(
    conn: &Connection,
    oracle_db_path: Option<&Path>,
    id: String,
    variant_kind: ForgeVariantKind,
    commander_cards: &[CatalogCard],
    primary_strategy_key: &str,
    target_size: u32,
    entries: Vec<ForgeCardEntry>,
    check_inputs: Vec<DeckCheckInputCard>,
    catalog_map: HashMap<String, CatalogCard>,
    deck_pool_for_synergies: Vec<CatalogCard>,
    cached_combos: &[super::synergy::SpellbookVariant],
    snapshot: &AvailabilitySnapshot,
    game_changers_norm: &HashSet<String>,
    profile: Option<&ForgeProfile>,
    budget_limit_eur_cents: Option<i64>,
    max_single_card_eur_cents: Option<i64>,
) -> AppResult<ForgeProposal> {
    let validation = DeckValidationService::validate_commander_deck(
        conn,
        oracle_db_path,
        &check_inputs,
        profile,
    )?;

    let deck_norm_set: HashSet<String> = entries
        .iter()
        .map(|e| normalize_card_name(&e.name))
        .collect();

    // Synergies strictly filtered to pieces actually inside this deck
    let mut synergies: Vec<SynergyResult> = Vec::new();
    for v in cached_combos {
        if !v.uses.is_empty()
            && v.uses
                .iter()
                .all(|u| deck_norm_set.contains(&normalize_card_name(&u.card.name)))
        {
            synergies.push(build_documented_result(
                v.clone(),
                true,
                snapshot,
                &catalog_map,
                &deck_norm_set,
                game_changers_norm,
            ));
        }
    }

    let focus_set: HashSet<String> = commander_cards
        .iter()
        .map(|c| normalize_card_name(&c.name))
        .collect();
    synergies.extend(detect_deterministic_synergies(
        &deck_pool_for_synergies,
        &focus_set,
        snapshot,
        &catalog_map,
        &deck_norm_set,
        game_changers_norm,
    ));
    synergies.extend(detect_heuristic_synergies(
        &deck_pool_for_synergies,
        &focus_set,
        snapshot,
        &catalog_map,
        &deck_norm_set,
        game_changers_norm,
    ));
    synergies.sort_by_key(|s| match s.verification_tier {
        VerificationTier::DocumentedCombo => 0,
        VerificationTier::DeterministicSynergy => 1,
        VerificationTier::MechanicalAffinity => 2,
        VerificationTier::HeuristicSynergy => 3,
    });
    let mut seen_syn_titles: HashSet<String> = HashSet::new();
    synergies.retain(|s| {
        seen_syn_titles.insert(format!(
            "{:?}::{}",
            s.verification_tier,
            s.title.to_lowercase()
        ))
    });
    synergies.truncate(24);

    let stats = compute_stats(
        &entries,
        &catalog_map,
        budget_limit_eur_cents,
        max_single_card_eur_cents,
    );

    let mut strat_hist: HashMap<String, usize> = HashMap::new();
    for e in &entries {
        if let Some(card) = catalog_map.get(&normalize_card_name(&e.name)) {
            for s in classify_card(card).strategies {
                *strat_hist.entry(s).or_default() += e.quantity as usize;
            }
        }
    }
    let mut ranked_strats: Vec<(String, usize)> = strat_hist.into_iter().collect();
    ranked_strats.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let secondary_strategies: Vec<String> = ranked_strats
        .into_iter()
        .filter(|(k, _)| k != primary_strategy_key)
        .take(2)
        .map(|(k, _)| strategy_label_it(&k).to_string())
        .collect();

    let min_lands_required: u32 = if target_size >= 90 {
        33
    } else {
        (target_size * 33) / 100
    };
    let has_playable_lands = stats.land_cards >= min_lands_required;
    let is_complete = stats.total_cards == target_size
        && validation.is_commander_legal
        && validation.meets_house_profile
        && has_playable_lands;
    let missing_slots = target_size.saturating_sub(stats.total_cards);
    let mut incompleteness_reasons = Vec::new();
    if !has_playable_lands {
        incompleteness_reasons.push(format!(
            "Carenza critica di terre nella collezione/pool: presenti solo {} terre su almeno {} richieste (riferimento tradizionale: 35–38 terre).",
            stats.land_cards, min_lands_required
        ));
    }
    if missing_slots > 0 {
        incompleteness_reasons.push(format!(
            "Mancano {missing_slots} carte su {target_size} nel pool disponibile per completare la lista (terre attuali: {}, non-terre: {}).",
            stats.land_cards, stats.nonland_cards
        ));
    }
    if stats.budget_partial_unpriced {
        incompleteness_reasons.push(format!(
            "Budget parziale: {} carte mancanti non hanno un prezzo EUR verificato (non considerate gratuite).",
            stats.missing_unpriced_entries
        ));
    }
    for err in &validation.official_errors {
        incompleteness_reasons.push(err.clone());
    }
    for vio in &validation.house_rule_violations {
        incompleteness_reasons.push(format!("Violazione house rule: {}", vio));
    }

    let mut static_unverified_notices = Vec::new();
    if let Some(prof) = profile {
        if let Some(min_turn) = prof.rules.min_expected_win_turn {
            static_unverified_notices.push(format!(
                "Avviso da valutare manualmente ({}): il profilo prevede nessuna chiusura prima del turno {min_turn}; questa condizione dipende dal gameplay reale al tavolo e non è certificabile staticamente.",
                prof.name
            ));
        }
        if !prof.rules.allow_oppressive_locks {
            static_unverified_notices.push(
                "Avviso locks/stax: escluse le carte stax note dall'elenco statico; verificare comunque al tavolo eventuali sinergie di blocco non elencate."
                    .to_string(),
            );
        }
    }

    let cmd_names: Vec<String> = commander_cards.iter().map(|c| c.name.clone()).collect();
    let title = if cmd_names.is_empty() {
        format!("Bozza {}", variant_kind.label_it())
    } else {
        format!("{} · {}", cmd_names.join(" + "), variant_kind.label_it())
    };
    let differentiation_summary = match variant_kind {
        ForgeVariantKind::Synergic => {
            "Massimizza le interazioni tematiche dirette con il comandante e le combo documentate disponibili.".to_string()
        }
        ForgeVariantKind::Balanced => {
            "Privilegia stabilità della base di mana, ramp, pescaggio e risposte di interazione.".to_string()
        }
        ForgeVariantKind::Original => {
            "Esplora sottotemi secondari e scelte meno convenzionali presenti nel pool disponibile.".to_string()
        }
    };

    Ok(ForgeProposal {
        id,
        variant_kind,
        variant_label: variant_kind.label_it().to_string(),
        title,
        differentiation_summary,
        commanders: cmd_names,
        primary_strategy: strategy_label_it(primary_strategy_key).to_string(),
        secondary_strategies,
        is_complete,
        missing_slots,
        incompleteness_reasons,
        cards: entries,
        stats,
        synergies,
        validation,
        static_unverified_notices,
        profile_id: profile.map_or_else(|| "official-bracket-2".into(), |p| p.id.clone()),
        profile_name: profile
            .map_or_else(|| "Regole ufficiali Commander".into(), |p| p.name.clone()),
    })
}

struct ForgeEntryFlags {
    is_commander: bool,
    is_game_changer: bool,
    is_standard_basic_addition: bool,
}

fn build_forge_entry(
    card: &CatalogCard,
    cls: &CardClassification,
    quantity: u32,
    selection_reason: String,
    summary: Option<&CardAvailabilitySummary>,
    flags: ForgeEntryFlags,
) -> ForgeCardEntry {
    let ForgeEntryFlags {
        is_commander,
        is_game_changer,
        is_standard_basic_addition,
    } = flags;
    let owned = summary.map_or(0, |s| s.owned_physical);
    let assigned = summary.map_or(0, |s| s.assigned_or_loaned);
    let phys = summary.map_or(0, |s| s.physically_available);
    let req_decks = summary.map_or(0, |s| s.requested_by_decks);
    let usages = summary.map(|s| s.deck_usages.clone()).unwrap_or_default();
    let first_printing = summary.and_then(|s| s.printings.first());

    let req_i64 = i64::from(quantity);
    let missing_qty = (req_i64 - owned).max(0);
    let availability_status = if owned < req_i64 {
        if is_standard_basic_addition {
            "missing_basic_standard"
        } else {
            "missing"
        }
    } else if phys >= req_i64 {
        if req_decks > 0 {
            "owned_in_other_deck"
        } else {
            "physically_free"
        }
    } else {
        "owned_loaned"
    }
    .to_string();

    let effective_price = if is_standard_basic_addition {
        card.price_eur_cents.or(Some(0))
    } else {
        card.price_eur_cents
    };

    ForgeCardEntry {
        name: card.name.clone(),
        oracle_id: card.oracle_id.clone(),
        scryfall_id: first_printing
            .and_then(|p| p.scryfall_id.clone())
            .or_else(|| card.scryfall_id.clone()),
        set_code: first_printing
            .map(|p| p.set_code.clone())
            .or_else(|| card.set_code.clone()),
        collector_number: first_printing
            .map(|p| p.collector_number.clone())
            .or_else(|| card.collector_number.clone()),
        quantity,
        is_commander,
        cmc: card.cmc.unwrap_or(0.0),
        mana_cost: card.mana_cost.clone(),
        type_line: card.type_line.clone(),
        color_identity: card.color_identity.clone(),
        rarity: card.rarity.clone(),
        roles: cls.certain_roles.clone(),
        heuristic_roles: cls.heuristic_roles.clone(),
        role_bucket: cls.role_bucket.clone(),
        selection_reason,
        owned_physical: owned,
        assigned_or_loaned: assigned,
        physically_available: phys,
        requested_by_decks: req_decks,
        deck_usages: usages,
        missing_quantity: missing_qty,
        availability_status,
        price_eur_cents: effective_price,
        price_updated_at: card.price_updated_at.clone(),
        is_standard_basic_addition,
        is_game_changer,
    }
}

fn compute_stats(
    entries: &[ForgeCardEntry],
    catalog_map: &HashMap<String, CatalogCard>,
    budget_limit_eur_cents: Option<i64>,
    max_single_card_eur_cents: Option<i64>,
) -> ForgeDeckStats {
    let mut total_cards = 0u32;
    let mut nonland_cards = 0u32;
    let mut land_cards = 0u32;
    let mut cmc_sum = 0.0_f64;
    let mut owned_cnt = 0u32;
    let mut phys_cnt = 0u32;
    let mut loaned_cnt = 0u32;
    let mut other_decks_cnt = 0u32;
    let mut missing_cnt = 0u32;
    let mut missing_cost_cents = 0i64;
    let mut missing_priced_entries = 0usize;
    let mut missing_unpriced_entries = 0usize;
    let mut max_unit_exceeded = false;
    let mut latest_price_ts: Option<String> = None;

    let mut curve_buckets = [0u32; 7]; // 0..=5, 6+
    let mut color_pips: HashMap<String, u32> = HashMap::new();
    let mut mana_sources: HashMap<String, u32> = HashMap::new();
    let mut type_counts: HashMap<String, u32> = HashMap::new();
    let mut role_counts: HashMap<String, u32> = HashMap::new();

    for e in entries {
        total_cards += e.quantity;
        let is_land = is_land_type_line(&e.type_line);
        if is_land {
            land_cards += e.quantity;
        } else {
            nonland_cards += e.quantity;
            cmc_sum += e.cmc * f64::from(e.quantity);
            let bucket = (e.cmc.round() as usize).min(6);
            curve_buckets[bucket] += e.quantity;
        }

        if let Some(ref ts) = e.price_updated_at {
            if latest_price_ts.as_ref().is_none_or(|cur| ts > cur) {
                latest_price_ts = Some(ts.clone());
            }
        }

        let owned_here =
            u32::try_from(e.owned_physical.min(i64::from(e.quantity)).max(0)).unwrap_or(0);
        let phys_here =
            u32::try_from(e.physically_available.min(i64::from(e.quantity)).max(0)).unwrap_or(0);
        let missing_here = e.quantity.saturating_sub(owned_here);
        owned_cnt += owned_here;
        phys_cnt += phys_here;
        missing_cnt += missing_here;
        if e.availability_status == "owned_loaned" {
            loaned_cnt += e.quantity.saturating_sub(phys_here);
        }
        if e.requested_by_decks > 0 && owned_here > 0 {
            other_decks_cnt += owned_here;
        }
        if missing_here > 0 && !e.is_standard_basic_addition {
            if let Some(unit_cents) = e.price_eur_cents {
                missing_cost_cents += unit_cents * i64::from(missing_here);
                missing_priced_entries += 1;
                if let Some(max_single) = max_single_card_eur_cents {
                    if unit_cents > max_single {
                        max_unit_exceeded = true;
                    }
                }
            } else {
                missing_unpriced_entries += 1;
            }
        }

        if let Some(card) = catalog_map.get(&normalize_card_name(&e.name)) {
            let cls = classify_card(card);
            *type_counts.entry(cls.primary_type).or_default() += e.quantity;
            for (col, p) in cls.pips {
                *color_pips.entry(col).or_default() += p * e.quantity;
            }
            for col in cls.produced_colors {
                *mana_sources.entry(col).or_default() += e.quantity;
            }
        }

        for role in &e.roles {
            *role_counts.entry(role.clone()).or_default() += e.quantity;
        }
    }

    let mana_curve = [
        ("0", curve_buckets[0]),
        ("1", curve_buckets[1]),
        ("2", curve_buckets[2]),
        ("3", curve_buckets[3]),
        ("4", curve_buckets[4]),
        ("5", curve_buckets[5]),
        ("6+", curve_buckets[6]),
    ]
    .into_iter()
    .map(|(label, count)| ManaCurveBucket {
        label: label.to_string(),
        count,
    })
    .collect();

    let avg_cmc_nonland = if nonland_cards > 0 {
        ((cmc_sum / f64::from(nonland_cards)) * 100.0).round() / 100.0
    } else {
        0.0
    };

    let budget_partial_unpriced = missing_unpriced_entries > 0;
    let within_total = budget_limit_eur_cents.is_none_or(|b| missing_cost_cents <= b);
    let budget_compliant = within_total && !max_unit_exceeded && !budget_partial_unpriced;

    ForgeDeckStats {
        total_cards,
        nonland_cards,
        land_cards,
        avg_cmc_nonland,
        owned_cards_count: owned_cnt,
        physically_available_cards_count: phys_cnt,
        loaned_used_count: loaned_cnt,
        in_other_decks_used_count: other_decks_cnt,
        missing_cards_count: missing_cnt,
        missing_known_cost_eur_cents: missing_cost_cents,
        missing_priced_entries,
        missing_unpriced_entries,
        budget_limit_eur_cents,
        max_single_card_eur_cents,
        budget_compliant,
        budget_partial_unpriced,
        price_updated_at: latest_price_ts,
        mana_curve,
        color_pips,
        mana_sources_by_color: mana_sources,
        type_counts,
        role_counts,
    }
}

fn deterministic_card_jitter(norm: &str, seed: u64) -> u64 {
    let mut hash = seed ^ 0x9e37_79b9_7f4a_7c15;
    for b in norm.bytes() {
        hash = hash.wrapping_mul(1_099_511_628_211) ^ u64::from(b);
    }
    hash
}
