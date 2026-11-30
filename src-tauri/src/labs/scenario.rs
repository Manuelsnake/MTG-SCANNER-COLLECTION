use std::collections::{HashMap, HashSet};
use std::path::Path;

use chrono::Utc;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::availability::{normalize_card_name, CollectionAvailabilityService};
use super::catalog::{CardCatalogRepository, CatalogCard};
use super::legality::load_cached_game_changers;
use super::synergy::{
    detect_deterministic_synergies, detect_heuristic_synergies, load_all_cached_spellbook_variants,
    SpellbookClient, SynergyResult,
};
use crate::error::{AppError, AppResult};

pub const SCENARIO_SCHEMA_VERSION: u32 = 1;
pub const MAX_SCENARIO_IMPORT_BYTES: usize = 1_048_576;
pub const MAX_SCENARIO_JSON_DEPTH: usize = 24;
pub const MAX_SCENARIO_OBJECTS: usize = 600;
pub const NON_SIMULATED_DISCLAIMER: &str =
    "NON SIMULATO — L'esito non è stato calcolato da un motore regolamentare.";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum TurnPhase {
    Beginning,
    PrecombatMain,
    Combat,
    PostcombatMain,
    Ending,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum TurnStep {
    Untap,
    Upkeep,
    Draw,
    Main,
    BeginCombat,
    DeclareAttackers,
    DeclareBlockers,
    CombatDamage,
    EndCombat,
    EndStep,
    Cleanup,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum ScenarioZone {
    Library,
    Hand,
    Battlefield,
    Graveyard,
    Exile,
    Command,
    Stack,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
pub struct ManaPoolState {
    #[serde(default)]
    pub w: u32,
    #[serde(default)]
    pub u: u32,
    #[serde(default)]
    pub b: u32,
    #[serde(default)]
    pub r: u32,
    #[serde(default)]
    pub g: u32,
    #[serde(default)]
    pub c: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CommanderDamageEntry {
    pub source_player_id: String,
    #[serde(default)]
    pub source_object_id: Option<String>,
    pub commander_name: String,
    #[serde(default)]
    pub damage: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ScenarioPlayerState {
    pub id: String,
    pub name: String,
    pub life: i32,
    #[serde(default)]
    pub poison: u32,
    #[serde(default)]
    pub energy: u32,
    #[serde(default)]
    pub experience: u32,
    #[serde(default)]
    pub rad: u32,
    #[serde(default)]
    pub mana_pool: ManaPoolState,
    #[serde(default)]
    pub commanders: Vec<String>,
    #[serde(default)]
    pub commander_tax: HashMap<String, u32>,
    #[serde(default)]
    pub commander_damage_received: Vec<CommanderDamageEntry>,
    #[serde(default)]
    pub library_count_override: Option<u32>,
    #[serde(default)]
    pub annotated_conditions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ScenarioCardFace {
    pub name: String,
    #[serde(default)]
    pub printed_name: Option<String>,
    #[serde(default)]
    pub mana_cost: Option<String>,
    #[serde(default)]
    pub type_line: Option<String>,
    #[serde(default)]
    pub oracle_text: Option<String>,
    #[serde(default)]
    pub colors: Vec<String>,
    #[serde(default)]
    pub image_small: Option<String>,
    #[serde(default)]
    pub image_normal: Option<String>,
    #[serde(default)]
    pub power: Option<String>,
    #[serde(default)]
    pub toughness: Option<String>,
    #[serde(default)]
    pub loyalty: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ScenarioCardRef {
    pub canonical_key: String,
    #[serde(default)]
    pub oracle_id: Option<String>,
    #[serde(default)]
    pub scryfall_id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub set_code: Option<String>,
    #[serde(default)]
    pub collector_number: Option<String>,
    #[serde(default)]
    pub mana_cost: Option<String>,
    #[serde(default)]
    pub type_line: String,
    #[serde(default)]
    pub oracle_text: String,
    #[serde(default)]
    pub color_identity: Vec<String>,
    #[serde(default)]
    pub power: Option<String>,
    #[serde(default)]
    pub toughness: Option<String>,
    #[serde(default)]
    pub loyalty: Option<String>,
    #[serde(default)]
    pub image_small: Option<String>,
    #[serde(default)]
    pub image_normal: Option<String>,
    #[serde(default)]
    pub legalities: HashMap<String, String>,
    #[serde(default)]
    pub faces: Vec<ScenarioCardFace>,
}

impl From<&CatalogCard> for ScenarioCardRef {
    fn from(c: &CatalogCard) -> Self {
        Self {
            canonical_key: c.canonical_key.clone(),
            oracle_id: c.oracle_id.clone(),
            scryfall_id: c.scryfall_id.clone(),
            name: c.name.clone(),
            set_code: c.set_code.clone(),
            collector_number: c.collector_number.clone(),
            mana_cost: c.mana_cost.clone(),
            type_line: c.type_line.clone(),
            oracle_text: c.oracle_text.clone(),
            color_identity: c.color_identity.clone(),
            power: c.power.clone(),
            toughness: c.toughness.clone(),
            loyalty: c.loyalty.clone(),
            image_small: c.image_small.clone(),
            image_normal: c.image_normal.clone(),
            legalities: c.legalities.clone(),
            faces: c
                .faces
                .iter()
                .map(|f| ScenarioCardFace {
                    name: f.name.clone(),
                    printed_name: f.printed_name.clone(),
                    mana_cost: f.mana_cost.clone(),
                    type_line: f.type_line.clone(),
                    oracle_text: f.oracle_text.clone(),
                    colors: f.colors.clone(),
                    image_small: f.image_small.clone(),
                    image_normal: f.image_normal.clone(),
                    power: f.power.clone(),
                    toughness: f.toughness.clone(),
                    loyalty: f.loyalty.clone(),
                })
                .collect(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TokenCharacteristics {
    #[serde(default)]
    pub types: String,
    #[serde(default)]
    pub subtypes: String,
    #[serde(default)]
    pub colors: Vec<String>,
    #[serde(default)]
    pub power: Option<String>,
    #[serde(default)]
    pub toughness: Option<String>,
    #[serde(default)]
    pub keywords_and_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CounterEntry {
    pub kind: String,
    pub amount: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ScenarioObject {
    pub instance_id: String,
    #[serde(default)]
    pub card_ref: Option<ScenarioCardRef>,
    pub display_name: String,
    #[serde(default)]
    pub is_token: bool,
    #[serde(default)]
    pub token_characteristics: Option<TokenCharacteristics>,
    #[serde(default)]
    pub is_copy: bool,
    #[serde(default)]
    pub copy_of_instance_id: Option<String>,
    #[serde(default)]
    pub is_face_down: bool,
    #[serde(default)]
    pub face_down_label: Option<String>,
    #[serde(default)]
    pub active_face_index: usize,
    pub owner_id: String,
    pub controller_id: String,
    pub zone: ScenarioZone,
    #[serde(default)]
    pub zone_order: usize,
    #[serde(default)]
    pub tapped: bool,
    #[serde(default)]
    pub counters: Vec<CounterEntry>,
    #[serde(default)]
    pub marked_damage: u32,
    #[serde(default)]
    pub power_annotation: Option<String>,
    #[serde(default)]
    pub toughness_annotation: Option<String>,
    #[serde(default)]
    pub loyalty_annotation: Option<String>,
    #[serde(default)]
    pub attached_to_instance_id: Option<String>,
    #[serde(default)]
    pub summoning_sick: bool,
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum StackItemKind {
    Spell,
    ActivatedAbility,
    TriggeredAbility,
    ManaAbilityNote,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct StackTargetRef {
    pub target_kind: String,
    #[serde(default)]
    pub target_id: Option<String>,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ScenarioStackItem {
    pub stack_item_id: String,
    #[serde(default)]
    pub object_instance_id: Option<String>,
    pub kind: StackItemKind,
    pub source_name: String,
    pub controller_id: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub targets: Vec<StackTargetRef>,
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ScenarioAnnotation {
    pub id: String,
    pub title: String,
    pub body: String,
    #[serde(default)]
    pub zone: Option<ScenarioZone>,
    #[serde(default)]
    pub object_instance_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
pub struct ScenarioValidationMetadata {
    #[serde(default)]
    pub last_validated_at: Option<String>,
    #[serde(default)]
    pub structural_errors_count: usize,
    #[serde(default)]
    pub regulatory_warnings_count: usize,
    #[serde(default)]
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ScenarioV1 {
    pub id: String,
    pub schema_version: u32,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_commander_format")]
    pub format: String,
    #[serde(default)]
    pub profile_id: Option<String>,
    #[serde(default)]
    pub is_free_configuration: bool,
    pub player_count: u8,
    pub active_player_id: String,
    pub priority_player_id: String,
    pub turn_number: u32,
    pub phase: TurnPhase,
    pub step: TurnStep,
    pub players: Vec<ScenarioPlayerState>,
    #[serde(default)]
    pub objects: Vec<ScenarioObject>,
    #[serde(default)]
    pub stack: Vec<ScenarioStackItem>,
    #[serde(default)]
    pub annotations: Vec<ScenarioAnnotation>,
    #[serde(default)]
    pub validation_metadata: ScenarioValidationMetadata,
    pub created_at: String,
    pub updated_at: String,
}

fn default_commander_format() -> String {
    "commander".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ScenarioLibrarySummary {
    pub id: String,
    pub schema_version: u32,
    pub name: String,
    pub description: String,
    pub is_preset: bool,
    pub player_count: u8,
    pub object_count: usize,
    pub stack_count: usize,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ScenarioRecord {
    pub is_preset: bool,
    pub scenario: ScenarioV1,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ValidationIssue {
    pub level: String,
    pub code: String,
    pub title: String,
    pub detail: String,
    #[serde(default)]
    pub rule_ref: Option<String>,
    #[serde(default)]
    pub related_object_ids: Vec<String>,
    #[serde(default)]
    pub related_player_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ScenarioValidationReport {
    pub is_structurally_valid: bool,
    pub mode: String,
    pub structural_errors: Vec<ValidationIssue>,
    pub regulatory_warnings: Vec<ValidationIssue>,
    pub free_configuration_notes: Vec<ValidationIssue>,
    pub validated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScenarioAnalysisRequest {
    pub scenario: ScenarioV1,
    #[serde(default)]
    pub selected_instance_ids: Vec<String>,
    #[serde(default)]
    pub offline_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AnalyzedCardOracle {
    pub instance_id: String,
    pub display_name: String,
    pub card_name: String,
    pub zone: ScenarioZone,
    pub owner_name: String,
    pub controller_name: String,
    pub mana_cost: Option<String>,
    pub type_line: String,
    pub oracle_text: String,
    pub stats_label: Option<String>,
    pub faces: Vec<ScenarioCardFace>,
    pub detected_keywords: Vec<String>,
    pub targeting_clauses: Vec<String>,
    pub triggered_clauses: Vec<String>,
    pub activated_clauses: Vec<String>,
    pub replacement_clauses: Vec<String>,
    pub sba_notes: Vec<String>,
    pub source_label: String,
    pub classification: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ClassifiedFinding {
    pub classification: String,
    pub title: String,
    pub detail: String,
    #[serde(default)]
    pub rule_ref: Option<String>,
    #[serde(default)]
    pub related_instance_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScenarioInteractionReport {
    pub simulation_disclaimer: String,
    pub selected_cards: Vec<AnalyzedCardOracle>,
    pub deterministic_rules: Vec<ClassifiedFinding>,
    pub documented_synergies: Vec<SynergyResult>,
    pub hypotheses_to_verify: Vec<ClassifiedFinding>,
    pub unsupported_limitations: Vec<ClassifiedFinding>,
    pub analyzed_at: String,
}

/// Typed future M5 simulator adapter contract (M4 provides readiness checks only, never simulates rules outcomes).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SimulationRequestV1 {
    pub schema_version: u32,
    pub scenario_id: String,
    pub format: String,
    pub profile_id: Option<String>,
    pub player_count: u8,
    pub object_count: usize,
    pub stack_depth: usize,
    pub requested_checks: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SimulationCapabilityReport {
    pub engine_id: String,
    pub engine_status: String,
    pub disclaimer: String,
    pub ready_for_future_handoff: bool,
    pub supported_prechecks: Vec<String>,
    pub unsupported_capabilities: Vec<String>,
    pub payload_preview: SimulationRequestV1,
}

pub trait ScenarioSimulatorAdapter {
    fn adapter_id(&self) -> &'static str;
    fn inspect_readiness(&self, scenario: &ScenarioV1) -> SimulationCapabilityReport;
}

pub struct PlaceholderSimulatorAdapter;

impl ScenarioSimulatorAdapter for PlaceholderSimulatorAdapter {
    fn adapter_id(&self) -> &'static str {
        "m4-placeholder-non-simulating-adapter"
    }

    fn inspect_readiness(&self, scenario: &ScenarioV1) -> SimulationCapabilityReport {
        let validation = validate_scenario(scenario);
        SimulationCapabilityReport {
            engine_id: self.adapter_id().to_string(),
            engine_status: "not_implemented_m4_only".to_string(),
            disclaimer: format!(
                "{} Questa interfaccia descrive esclusivamente il contratto di consegna verso la futura M5.",
                NON_SIMULATED_DISCLAIMER
            ),
            ready_for_future_handoff: validation.is_structurally_valid && scenario.players.len() >= 2,
            supported_prechecks: vec![
                "Validazione integrità ScenarioV1 (proprietà, controllo, zone, pila, allegati)".to_string(),
                "Risoluzione locale testo Oracle, facce bifronte e stampe".to_string(),
                "Rilevamento condizioni SBA statiche e clausole innescate/sostituzione".to_string(),
                "Incrocio sinergie note dal Grimorio".to_string(),
            ],
            unsupported_capabilities: vec![
                "Risoluzione automatica della pila (LIFO) e calcolo esiti magie/abilità".to_string(),
                "Applicazione sistema a livelli (Layer 1–7, CR 613) ed effetti continui".to_string(),
                "Risoluzione automatica combattimento, priorità interattiva e sostituzioni concatenate".to_string(),
                "Avanzamento automatico di turno, pescata reale o modifica automatica punti vita".to_string(),
            ],
            payload_preview: SimulationRequestV1 {
                schema_version: scenario.schema_version,
                scenario_id: scenario.id.clone(),
                format: scenario.format.clone(),
                profile_id: scenario.profile_id.clone(),
                player_count: scenario.player_count,
                object_count: scenario.objects.len(),
                stack_depth: scenario.stack.len(),
                requested_checks: vec![
                    "state_based_actions_eval".to_string(),
                    "stack_resolution_step".to_string(),
                    "trigger_apnap_ordering".to_string(),
                ],
            },
        }
    }
}

pub fn inspect_m5_readiness(scenario: &ScenarioV1) -> SimulationCapabilityReport {
    PlaceholderSimulatorAdapter.inspect_readiness(scenario)
}

fn json_depth(val: &serde_json::Value) -> usize {
    match val {
        serde_json::Value::Array(items) => 1 + items.iter().map(json_depth).max().unwrap_or(0),
        serde_json::Value::Object(map) => 1 + map.values().map(json_depth).max().unwrap_or(0),
        _ => 1,
    }
}

fn contains_unsafe_script_marker(raw: &str) -> bool {
    let lower = raw.to_lowercase();
    lower.contains("<script") || lower.contains("javascript:") || lower.contains("__proto__")
}

fn parse_effective_numeric(raw: Option<&str>, base: Option<&str>, delta: i32) -> Option<i32> {
    let chosen = raw
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| base.map(str::trim).filter(|s| !s.is_empty()))?;
    let val: i32 = chosen.parse().ok()?;
    Some(val + delta)
}

fn counter_amount(obj: &ScenarioObject, needle: &str) -> i32 {
    obj.counters
        .iter()
        .filter(|c| c.kind.eq_ignore_ascii_case(needle))
        .map(|c| c.amount)
        .sum()
}

pub fn validate_scenario(scenario: &ScenarioV1) -> ScenarioValidationReport {
    let mut structural_errors = Vec::new();
    let mut regulatory_warnings = Vec::new();
    let mut free_configuration_notes = Vec::new();

    if scenario.schema_version != SCENARIO_SCHEMA_VERSION {
        structural_errors.push(ValidationIssue {
            level: "structural_error".to_string(),
            code: "SCHEMA_VERSION_UNSUPPORTED".to_string(),
            title: "Versione schema non supportata".to_string(),
            detail: format!(
                "Attesa schema_version = {}, ricevuta {}.",
                SCENARIO_SCHEMA_VERSION, scenario.schema_version
            ),
            rule_ref: None,
            related_object_ids: Vec::new(),
            related_player_ids: Vec::new(),
        });
    }

    if scenario.name.trim().is_empty() {
        structural_errors.push(ValidationIssue {
            level: "structural_error".to_string(),
            code: "SCENARIO_NAME_EMPTY".to_string(),
            title: "Nome scenario mancante".to_string(),
            detail: "Ogni scenario deve avere un nome non vuoto.".to_string(),
            rule_ref: None,
            related_object_ids: Vec::new(),
            related_player_ids: Vec::new(),
        });
    }

    if !(2..=4).contains(&scenario.player_count) {
        structural_errors.push(ValidationIssue {
            level: "structural_error".to_string(),
            code: "PLAYER_COUNT_OUT_OF_RANGE".to_string(),
            title: "Numero di giocatori fuori intervallo".to_string(),
            detail: format!(
                "Sono supportati da 2 a 4 giocatori; impostato player_count = {}.",
                scenario.player_count
            ),
            rule_ref: None,
            related_object_ids: Vec::new(),
            related_player_ids: Vec::new(),
        });
    }

    if scenario.players.len() != usize::from(scenario.player_count) {
        structural_errors.push(ValidationIssue {
            level: "structural_error".to_string(),
            code: "PLAYER_LIST_MISMATCH".to_string(),
            title: "Conteggio giocatori incoerente".to_string(),
            detail: format!(
                "player_count dichiara {} giocatori ma players ne contiene {}.",
                scenario.player_count,
                scenario.players.len()
            ),
            rule_ref: None,
            related_object_ids: Vec::new(),
            related_player_ids: Vec::new(),
        });
    }

    if scenario.objects.len() > MAX_SCENARIO_OBJECTS {
        structural_errors.push(ValidationIssue {
            level: "structural_error".to_string(),
            code: "TOO_MANY_OBJECTS".to_string(),
            title: "Numero eccessivo di oggetti nello scenario".to_string(),
            detail: format!(
                "Limite massimo di sicurezza: {} oggetti (presenti {}).",
                MAX_SCENARIO_OBJECTS,
                scenario.objects.len()
            ),
            rule_ref: None,
            related_object_ids: Vec::new(),
            related_player_ids: Vec::new(),
        });
    }

    let mut player_ids = HashSet::new();
    let mut player_names: HashMap<String, String> = HashMap::new();
    for p in &scenario.players {
        if p.id.trim().is_empty() || !player_ids.insert(p.id.clone()) {
            structural_errors.push(ValidationIssue {
                level: "structural_error".to_string(),
                code: "DUPLICATE_OR_EMPTY_PLAYER_ID".to_string(),
                title: "ID giocatore duplicato o vuoto".to_string(),
                detail: format!("ID giocatore non valido: '{}'.", p.id),
                rule_ref: None,
                related_object_ids: Vec::new(),
                related_player_ids: vec![p.id.clone()],
            });
        } else {
            player_names.insert(p.id.clone(), p.name.clone());
        }
        if p.name.trim().is_empty() {
            structural_errors.push(ValidationIssue {
                level: "structural_error".to_string(),
                code: "PLAYER_NAME_EMPTY".to_string(),
                title: "Nome giocatore mancante".to_string(),
                detail: format!("Il giocatore '{}' non ha un nome.", p.id),
                rule_ref: None,
                related_object_ids: Vec::new(),
                related_player_ids: vec![p.id.clone()],
            });
        }
    }

    if !player_ids.contains(&scenario.active_player_id) {
        structural_errors.push(ValidationIssue {
            level: "structural_error".to_string(),
            code: "ACTIVE_PLAYER_MISSING".to_string(),
            title: "Giocatore attivo inesistente".to_string(),
            detail: format!(
                "active_player_id '{}' non corrisponde ad alcun giocatore.",
                scenario.active_player_id
            ),
            rule_ref: None,
            related_object_ids: Vec::new(),
            related_player_ids: vec![scenario.active_player_id.clone()],
        });
    }

    if !player_ids.contains(&scenario.priority_player_id) {
        structural_errors.push(ValidationIssue {
            level: "structural_error".to_string(),
            code: "PRIORITY_PLAYER_MISSING".to_string(),
            title: "Giocatore con priorità inesistente".to_string(),
            detail: format!(
                "priority_player_id '{}' non corrisponde ad alcun giocatore.",
                scenario.priority_player_id
            ),
            rule_ref: None,
            related_object_ids: Vec::new(),
            related_player_ids: vec![scenario.priority_player_id.clone()],
        });
    }

    // Commander damage ref check + player-level SBA warnings
    for p in &scenario.players {
        for dmg in &p.commander_damage_received {
            if !player_ids.contains(&dmg.source_player_id) {
                structural_errors.push(ValidationIssue {
                    level: "structural_error".to_string(),
                    code: "COMMANDER_DMG_PLAYER_MISSING".to_string(),
                    title: "Origine danno da comandante inesistente".to_string(),
                    detail: format!(
                        "{} ha danni registrati dal giocatore inesistente '{}'.",
                        p.name, dmg.source_player_id
                    ),
                    rule_ref: None,
                    related_object_ids: Vec::new(),
                    related_player_ids: vec![p.id.clone()],
                });
            }
            if dmg.damage >= 21 {
                regulatory_warnings.push(ValidationIssue {
                    level: "regulatory_warning".to_string(),
                    code: "SBA_COMMANDER_DAMAGE_21".to_string(),
                    title: "Soglia danni da comandante (>= 21)".to_string(),
                    detail: format!(
                        "{} ha ricevuto {} danni da comandante da '{}': una SBA determinerebbe la sconfitta salvo effetti che impediscano di perdere.",
                        p.name, dmg.damage, dmg.commander_name
                    ),
                    rule_ref: Some("CR 704.5j / CR 903.10a".to_string()),
                    related_object_ids: dmg.source_object_id.iter().cloned().collect(),
                    related_player_ids: vec![p.id.clone()],
                });
            }
        }
        if p.life <= 0 {
            regulatory_warnings.push(ValidationIssue {
                level: "regulatory_warning".to_string(),
                code: "SBA_LIFE_ZERO_OR_LESS".to_string(),
                title: "Punti vita <= 0".to_string(),
                detail: format!(
                    "{} ha {} punti vita: potrebbe perdere la partita alla prossima verifica delle SBA salvo effetti come Platinum Angel.",
                    p.name, p.life
                ),
                rule_ref: Some("CR 704.5a".to_string()),
                related_object_ids: Vec::new(),
                related_player_ids: vec![p.id.clone()],
            });
        }
        if p.poison >= 10 {
            regulatory_warnings.push(ValidationIssue {
                level: "regulatory_warning".to_string(),
                code: "SBA_POISON_TEN".to_string(),
                title: "Segnalini veleno >= 10".to_string(),
                detail: format!(
                    "{} ha {} segnalini veleno: verifica State-Based Actions.",
                    p.name, p.poison
                ),
                rule_ref: Some("CR 704.5c".to_string()),
                related_object_ids: Vec::new(),
                related_player_ids: vec![p.id.clone()],
            });
        }
    }

    // Object indexing & structural checks
    let mut object_map: HashMap<&str, &ScenarioObject> = HashMap::new();
    for obj in &scenario.objects {
        if obj.instance_id.trim().is_empty() {
            structural_errors.push(ValidationIssue {
                level: "structural_error".to_string(),
                code: "EMPTY_OBJECT_ID".to_string(),
                title: "Oggetto senza instance_id".to_string(),
                detail: format!("L'oggetto '{}' ha instance_id vuoto.", obj.display_name),
                rule_ref: None,
                related_object_ids: Vec::new(),
                related_player_ids: Vec::new(),
            });
            continue;
        }
        if object_map.insert(obj.instance_id.as_str(), obj).is_some() {
            structural_errors.push(ValidationIssue {
                level: "structural_error".to_string(),
                code: "DUPLICATE_OBJECT_ID".to_string(),
                title: "ID oggetto duplicato".to_string(),
                detail: format!(
                    "instance_id '{}' compare più di una volta.",
                    obj.instance_id
                ),
                rule_ref: None,
                related_object_ids: vec![obj.instance_id.clone()],
                related_player_ids: Vec::new(),
            });
        }

        if let Some(cref) = &obj.card_ref {
            if cref
                .oracle_id
                .as_deref()
                .is_some_and(|oid| !oid.is_empty() && oid.eq_ignore_ascii_case(&obj.instance_id))
                || cref.scryfall_id.as_deref().is_some_and(|sid| {
                    !sid.is_empty() && sid.eq_ignore_ascii_case(&obj.instance_id)
                })
            {
                structural_errors.push(ValidationIssue {
                    level: "structural_error".to_string(),
                    code: "OBJECT_ID_COLLIDES_ORACLE_OR_SCRYFALL".to_string(),
                    title: "instance_id coincide con Oracle/Scryfall ID".to_string(),
                    detail: format!(
                        "L'oggetto '{}' usa come instance_id lo stesso UUID di Oracle/Scryfall: i singoli oggetti di gioco devono avere identità propria.",
                        obj.display_name
                    ),
                    rule_ref: Some("CR 109.1 / Modello ScenarioV1".to_string()),
                    related_object_ids: vec![obj.instance_id.clone()],
                    related_player_ids: Vec::new(),
                });
            }
            if !cref.faces.is_empty() && obj.active_face_index >= cref.faces.len() {
                structural_errors.push(ValidationIssue {
                    level: "structural_error".to_string(),
                    code: "INVALID_FACE_INDEX".to_string(),
                    title: "Indice faccia bifronte non valido".to_string(),
                    detail: format!(
                        "'{}' punta a active_face_index = {}, ma la carta ha {} facce.",
                        obj.display_name,
                        obj.active_face_index,
                        cref.faces.len()
                    ),
                    rule_ref: None,
                    related_object_ids: vec![obj.instance_id.clone()],
                    related_player_ids: Vec::new(),
                });
            }
        }

        if !player_ids.contains(&obj.owner_id) {
            structural_errors.push(ValidationIssue {
                level: "structural_error".to_string(),
                code: "OBJECT_OWNER_MISSING".to_string(),
                title: "Proprietario oggetto inesistente".to_string(),
                detail: format!(
                    "'{}' ha owner_id '{}' inesistente.",
                    obj.display_name, obj.owner_id
                ),
                rule_ref: None,
                related_object_ids: vec![obj.instance_id.clone()],
                related_player_ids: vec![obj.owner_id.clone()],
            });
        }
        if !player_ids.contains(&obj.controller_id) {
            structural_errors.push(ValidationIssue {
                level: "structural_error".to_string(),
                code: "OBJECT_CONTROLLER_MISSING".to_string(),
                title: "Controllore oggetto inesistente".to_string(),
                detail: format!(
                    "'{}' ha controller_id '{}' inesistente.",
                    obj.display_name, obj.controller_id
                ),
                rule_ref: None,
                related_object_ids: vec![obj.instance_id.clone()],
                related_player_ids: vec![obj.controller_id.clone()],
            });
        }
    }

    // Cross-object structural checks (attachments, copies, stack mapping)
    let mut stack_item_ids = HashSet::new();
    let mut linked_stack_object_ids = HashSet::new();
    for item in &scenario.stack {
        if item.stack_item_id.trim().is_empty()
            || !stack_item_ids.insert(item.stack_item_id.clone())
        {
            structural_errors.push(ValidationIssue {
                level: "structural_error".to_string(),
                code: "DUPLICATE_OR_EMPTY_STACK_ID".to_string(),
                title: "ID oggetto sulla pila duplicato o vuoto".to_string(),
                detail: format!("stack_item_id '{}' non valido.", item.stack_item_id),
                rule_ref: None,
                related_object_ids: Vec::new(),
                related_player_ids: Vec::new(),
            });
        }
        if !player_ids.contains(&item.controller_id) {
            structural_errors.push(ValidationIssue {
                level: "structural_error".to_string(),
                code: "STACK_CONTROLLER_MISSING".to_string(),
                title: "Controllore voce in pila inesistente".to_string(),
                detail: format!(
                    "La voce in pila '{}' punta al controllore '{}'.",
                    item.source_name, item.controller_id
                ),
                rule_ref: None,
                related_object_ids: Vec::new(),
                related_player_ids: vec![item.controller_id.clone()],
            });
        }
        if let Some(obj_id) = &item.object_instance_id {
            match object_map.get(obj_id.as_str()) {
                None => {
                    structural_errors.push(ValidationIssue {
                        level: "structural_error".to_string(),
                        code: "STACK_OBJECT_MISSING".to_string(),
                        title: "Oggetto collegato alla pila inesistente".to_string(),
                        detail: format!(
                            "La voce in pila '{}' fa riferimento a object_instance_id '{}' inesistente.",
                            item.source_name, obj_id
                        ),
                        rule_ref: None,
                        related_object_ids: vec![obj_id.clone()],
                        related_player_ids: Vec::new(),
                    });
                }
                Some(obj) => {
                    linked_stack_object_ids.insert(obj_id.clone());
                    if obj.zone != ScenarioZone::Stack {
                        structural_errors.push(ValidationIssue {
                            level: "structural_error".to_string(),
                            code: "STACK_OBJECT_ZONE_MISMATCH".to_string(),
                            title: "Oggetto in pila collocato in zona diversa".to_string(),
                            detail: format!(
                                "'{}' è riferito nella Pila ma risulta in zona {:?}.",
                                obj.display_name, obj.zone
                            ),
                            rule_ref: None,
                            related_object_ids: vec![obj_id.clone()],
                            related_player_ids: Vec::new(),
                        });
                    }
                }
            }
        }
        for tgt in &item.targets {
            if tgt.target_kind == "object" {
                if let Some(tid) = &tgt.target_id {
                    if !object_map.contains_key(tid.as_str()) {
                        structural_errors.push(ValidationIssue {
                            level: "structural_error".to_string(),
                            code: "STACK_TARGET_OBJECT_MISSING".to_string(),
                            title: "Bersaglio in pila inesistente".to_string(),
                            detail: format!(
                                "La voce '{}' bersaglia l'oggetto inesistente '{}'.",
                                item.source_name, tid
                            ),
                            rule_ref: None,
                            related_object_ids: vec![tid.clone()],
                            related_player_ids: Vec::new(),
                        });
                    }
                }
            } else if tgt.target_kind == "player" {
                if let Some(tid) = &tgt.target_id {
                    if !player_ids.contains(tid) {
                        structural_errors.push(ValidationIssue {
                            level: "structural_error".to_string(),
                            code: "STACK_TARGET_PLAYER_MISSING".to_string(),
                            title: "Giocatore bersaglio in pila inesistente".to_string(),
                            detail: format!(
                                "La voce '{}' bersaglia il giocatore inesistente '{}'.",
                                item.source_name, tid
                            ),
                            rule_ref: None,
                            related_object_ids: Vec::new(),
                            related_player_ids: vec![tid.clone()],
                        });
                    }
                }
            }
        }
    }

    // Track legend rule groups on battlefield
    let mut legend_groups: HashMap<(String, String), Vec<String>> = HashMap::new();

    for obj in &scenario.objects {
        if obj.zone == ScenarioZone::Stack && !linked_stack_object_ids.contains(&obj.instance_id) {
            structural_errors.push(ValidationIssue {
                level: "structural_error".to_string(),
                code: "STACK_ZONE_OBJECT_UNLINKED".to_string(),
                title: "Oggetto con zona Pila privo di posizione in pila".to_string(),
                detail: format!(
                    "'{}' ha zona Stack ma non compare nella lista ordinata `stack`.",
                    obj.display_name
                ),
                rule_ref: None,
                related_object_ids: vec![obj.instance_id.clone()],
                related_player_ids: Vec::new(),
            });
        }

        if let Some(copy_id) = &obj.copy_of_instance_id {
            if copy_id == &obj.instance_id || !object_map.contains_key(copy_id.as_str()) {
                structural_errors.push(ValidationIssue {
                    level: "structural_error".to_string(),
                    code: "COPY_SOURCE_MISSING".to_string(),
                    title: "Origine copia inesistente".to_string(),
                    detail: format!(
                        "La copia '{}' punta a copy_of_instance_id '{}' inesistente o autoreferenziale.",
                        obj.display_name, copy_id
                    ),
                    rule_ref: None,
                    related_object_ids: vec![obj.instance_id.clone()],
                    related_player_ids: Vec::new(),
                });
            }
        }

        if let Some(target_id) = &obj.attached_to_instance_id {
            if target_id == &obj.instance_id {
                structural_errors.push(ValidationIssue {
                    level: "structural_error".to_string(),
                    code: "SELF_ATTACHMENT".to_string(),
                    title: "Allegato autoreferenziale".to_string(),
                    detail: format!(
                        "'{}' non può essere allegato a se stesso.",
                        obj.display_name
                    ),
                    rule_ref: Some("CR 303.4d / CR 301.5c".to_string()),
                    related_object_ids: vec![obj.instance_id.clone()],
                    related_player_ids: Vec::new(),
                });
            } else {
                match object_map.get(target_id.as_str()) {
                    None => {
                        structural_errors.push(ValidationIssue {
                            level: "structural_error".to_string(),
                            code: "ATTACHMENT_TARGET_MISSING".to_string(),
                            title: "Destinazione allegato mancante".to_string(),
                            detail: format!(
                                "'{}' è allegato all'oggetto inesistente '{}'.",
                                obj.display_name, target_id
                            ),
                            rule_ref: None,
                            related_object_ids: vec![obj.instance_id.clone()],
                            related_player_ids: Vec::new(),
                        });
                    }
                    Some(target) => {
                        if obj.zone != ScenarioZone::Battlefield
                            || target.zone != ScenarioZone::Battlefield
                        {
                            structural_errors.push(ValidationIssue {
                                level: "structural_error".to_string(),
                                code: "ATTACHMENT_OUTSIDE_BATTLEFIELD".to_string(),
                                title: "Allegato o destinazione fuori dal Battlefield".to_string(),
                                detail: format!(
                                    "'{}' (zona {:?}) risulta allegato a '{}' (zona {:?}), ma gli allegati esistono solo sul Battlefield.",
                                    obj.display_name, obj.zone, target.display_name, target.zone
                                ),
                                rule_ref: Some("CR 301.5 / CR 303.4".to_string()),
                                related_object_ids: vec![
                                    obj.instance_id.clone(),
                                    target.instance_id.clone(),
                                ],
                                related_player_ids: Vec::new(),
                            });
                        }
                    }
                }
            }
        }

        // Regulatory checks for objects
        if (obj.is_token || (obj.is_copy && obj.card_ref.is_none()))
            && !matches!(obj.zone, ScenarioZone::Battlefield | ScenarioZone::Stack)
        {
            regulatory_warnings.push(ValidationIssue {
                level: "regulatory_warning".to_string(),
                code: "TOKEN_OUTSIDE_BATTLEFIELD".to_string(),
                title: "Pedina/Copia fuori dal Battlefield".to_string(),
                detail: format!(
                    "'{}' si trova in zona {:?}: per la SBA CR 704.5d/704.5e le pedine e le copie fuori dal campo/pila cessano di esistere.",
                    obj.display_name, obj.zone
                ),
                rule_ref: Some("CR 111.7 / CR 704.5d".to_string()),
                related_object_ids: vec![obj.instance_id.clone()],
                related_player_ids: vec![obj.controller_id.clone()],
            });
        }

        if obj.owner_id != obj.controller_id
            && !matches!(obj.zone, ScenarioZone::Battlefield | ScenarioZone::Stack)
        {
            regulatory_warnings.push(ValidationIssue {
                level: "regulatory_warning".to_string(),
                code: "CONTROLLER_DIFFERS_OUTSIDE_PLAY".to_string(),
                title: "Controllore diverso dal proprietario fuori dal gioco pubblico".to_string(),
                detail: format!(
                    "'{}' in zona {:?} ha proprietario '{}' ma controllore '{}': fuori da Battlefield/Pila esiste solo il proprietario.",
                    obj.display_name, obj.zone, obj.owner_id, obj.controller_id
                ),
                rule_ref: Some("CR 400.3".to_string()),
                related_object_ids: vec![obj.instance_id.clone()],
                related_player_ids: vec![obj.owner_id.clone(), obj.controller_id.clone()],
            });
        }

        if obj.tapped && obj.zone != ScenarioZone::Battlefield {
            regulatory_warnings.push(ValidationIssue {
                level: "regulatory_warning".to_string(),
                code: "TAPPED_NON_PERMANENT".to_string(),
                title: "Oggetto TAPpato fuori dal Battlefield".to_string(),
                detail: format!(
                    "'{}' è marcato TAPpato ma si trova in zona {:?}.",
                    obj.display_name, obj.zone
                ),
                rule_ref: Some("CR 110.5".to_string()),
                related_object_ids: vec![obj.instance_id.clone()],
                related_player_ids: Vec::new(),
            });
        }

        let plus_cnt = counter_amount(obj, "+1/+1");
        let minus_cnt = counter_amount(obj, "-1/-1");
        if plus_cnt > 0 && minus_cnt > 0 && obj.zone == ScenarioZone::Battlefield {
            regulatory_warnings.push(ValidationIssue {
                level: "regulatory_warning".to_string(),
                code: "SBA_PLUS_MINUS_COUNTERS".to_string(),
                title: "Segnalini +1/+1 e -1/-1 sullo stesso permanente".to_string(),
                detail: format!(
                    "'{}' ha {} (+1/+1) e {} (-1/-1): le State-Based Actions rimuovono coppie di entrambi finché uno non si azzera.",
                    obj.display_name, plus_cnt, minus_cnt
                ),
                rule_ref: Some("CR 704.5q".to_string()),
                related_object_ids: vec![obj.instance_id.clone()],
                related_player_ids: Vec::new(),
            });
        }

        if obj.zone == ScenarioZone::Battlefield {
            let type_line_lower = effective_type_line(obj).to_lowercase();
            let base_power = effective_base_power(obj);
            let base_toughness = effective_base_toughness(obj);
            let eff_toughness = parse_effective_numeric(
                obj.toughness_annotation.as_deref(),
                base_toughness.as_deref(),
                plus_cnt - minus_cnt,
            );
            let _eff_power = parse_effective_numeric(
                obj.power_annotation.as_deref(),
                base_power.as_deref(),
                plus_cnt - minus_cnt,
            );

            if type_line_lower.contains("creature") {
                if let Some(t) = eff_toughness {
                    if t <= 0 {
                        regulatory_warnings.push(ValidationIssue {
                            level: "regulatory_warning".to_string(),
                            code: "SBA_TOUGHNESS_ZERO_OR_LESS".to_string(),
                            title: "Creatura con costituzione <= 0".to_string(),
                            detail: format!(
                                "'{}' ha costituzione stimata {} (con segnalini {}): verrebbe messa nel cimitero per SBA CR 704.5f.",
                                obj.display_name,
                                t,
                                plus_cnt - minus_cnt
                            ),
                            rule_ref: Some("CR 704.5f".to_string()),
                            related_object_ids: vec![obj.instance_id.clone()],
                            related_player_ids: Vec::new(),
                        });
                    } else if i32::try_from(obj.marked_damage).unwrap_or(i32::MAX) >= t {
                        regulatory_warnings.push(ValidationIssue {
                            level: "regulatory_warning".to_string(),
                            code: "SBA_LETHAL_DAMAGE".to_string(),
                            title: "Danno letale segnato su creatura".to_string(),
                            detail: format!(
                                "'{}' ha {} danni segnati su costituzione stimata {}: verifica distruzione per SBA (salvo Indistruttibile/Prevenzione).",
                                obj.display_name, obj.marked_damage, t
                            ),
                            rule_ref: Some("CR 704.5g".to_string()),
                            related_object_ids: vec![obj.instance_id.clone()],
                            related_player_ids: Vec::new(),
                        });
                    }
                }
            }

            if type_line_lower.contains("planeswalker") {
                let loyalty = counter_amount(obj, "loyalty").max(
                    obj.loyalty_annotation
                        .as_deref()
                        .and_then(|s| s.trim().parse::<i32>().ok())
                        .unwrap_or(1),
                );
                if loyalty <= 0 {
                    regulatory_warnings.push(ValidationIssue {
                        level: "regulatory_warning".to_string(),
                        code: "SBA_PLANESWALKER_ZERO_LOYALTY".to_string(),
                        title: "Planeswalker con 0 fedeltà".to_string(),
                        detail: format!(
                            "'{}' risulta a 0 segnalini fedeltà sul Battlefield: verrebbe spostato nel cimitero per SBA CR 704.5i.",
                            obj.display_name
                        ),
                        rule_ref: Some("CR 704.5i".to_string()),
                        related_object_ids: vec![obj.instance_id.clone()],
                        related_player_ids: Vec::new(),
                    });
                }
            }

            if type_line_lower.contains("aura") && obj.attached_to_instance_id.is_none() {
                regulatory_warnings.push(ValidationIssue {
                    level: "regulatory_warning".to_string(),
                    code: "SBA_UNATTACHED_AURA".to_string(),
                    title: "Aura sul Battlefield non allegata".to_string(),
                    detail: format!(
                        "'{}' è un'Aura sul Battlefield senza destinazione allegata (CR 704.5m).",
                        obj.display_name
                    ),
                    rule_ref: Some("CR 704.5m".to_string()),
                    related_object_ids: vec![obj.instance_id.clone()],
                    related_player_ids: Vec::new(),
                });
            }

            if type_line_lower.contains("legendary") && !obj.is_face_down {
                let canonical_legend_name = obj
                    .card_ref
                    .as_ref()
                    .map(|c| normalize_card_name(&c.name))
                    .unwrap_or_else(|| normalize_card_name(&obj.display_name));
                legend_groups
                    .entry((obj.controller_id.clone(), canonical_legend_name))
                    .or_default()
                    .push(obj.instance_id.clone());
            }
        }

        if scenario.format.eq_ignore_ascii_case("commander") {
            if let Some(cref) = &obj.card_ref {
                if cref
                    .legalities
                    .get("commander")
                    .is_some_and(|status| status.eq_ignore_ascii_case("banned"))
                {
                    regulatory_warnings.push(ValidationIssue {
                        level: "regulatory_warning".to_string(),
                        code: "COMMANDER_BANNED_CARD".to_string(),
                        title: "Carta bandita in Commander".to_string(),
                        detail: format!(
                            "'{}' risulta bandita secondo i metadati Oracle di legalità Commander (salvo Rule 0).",
                            cref.name
                        ),
                        rule_ref: Some("Commander B&R".to_string()),
                        related_object_ids: vec![obj.instance_id.clone()],
                        related_player_ids: Vec::new(),
                    });
                }
            }
        }
    }

    for ((ctrl, legend_name), ids) in legend_groups {
        if ids.len() >= 2 {
            let ctrl_name = player_names
                .get(&ctrl)
                .map(|s| s.as_str())
                .unwrap_or(ctrl.as_str());
            regulatory_warnings.push(ValidationIssue {
                level: "regulatory_warning".to_string(),
                code: "SBA_LEGEND_RULE".to_string(),
                title: "Possibile Regola delle Leggende (Legend Rule)".to_string(),
                detail: format!(
                    "{} controlla {} permanenti leggendari con nome '{}' (verificare eccezioni come Mirror Box / Sakashima).",
                    ctrl_name,
                    ids.len(),
                    legend_name
                ),
                rule_ref: Some("CR 704.5j".to_string()),
                related_object_ids: ids,
                related_player_ids: vec![ctrl],
            });
        }
    }

    if !scenario.stack.is_empty() && matches!(scenario.step, TurnStep::Untap | TurnStep::Cleanup) {
        regulatory_warnings.push(ValidationIssue {
            level: "regulatory_warning".to_string(),
            code: "STACK_IN_NO_PRIORITY_STEP".to_string(),
            title: "Oggetti in pila in una sottofase senza priorità ordinaria".to_string(),
            detail: format!(
                "La Pila contiene {} elementi durante la sottofase {:?} (in Untap o in una Cleanup ordinaria nessun giocatore riceve priorità salvo eccezioni trigger/SBA in Cleanup).",
                scenario.stack.len(),
                scenario.step
            ),
            rule_ref: Some("CR 502.4 / CR 514.3".to_string()),
            related_object_ids: Vec::new(),
            related_player_ids: Vec::new(),
        });
    }

    if scenario.is_free_configuration {
        free_configuration_notes.push(ValidationIssue {
            level: "free_configuration".to_string(),
            code: "FREE_CONFIGURATION_MODE".to_string(),
            title: "Configurazione Libera attiva".to_string(),
            detail: "Lo scenario è marcato come Configurazione Libera: eventuali avvisi regolamentari sono puramente informativi e non impediscono salvataggio, analisi o studio di situazioni fuori sequenza.".to_string(),
            rule_ref: None,
            related_object_ids: Vec::new(),
            related_player_ids: Vec::new(),
        });
    }

    ScenarioValidationReport {
        is_structurally_valid: structural_errors.is_empty(),
        mode: if scenario.is_free_configuration {
            "free_configuration".to_string()
        } else {
            "standard".to_string()
        },
        structural_errors,
        regulatory_warnings,
        free_configuration_notes,
        validated_at: Utc::now().to_rfc3339(),
    }
}

fn effective_type_line(obj: &ScenarioObject) -> String {
    if obj.is_token {
        if let Some(tc) = &obj.token_characteristics {
            if tc.subtypes.trim().is_empty() {
                return format!("Token {}", tc.types);
            }
            return format!("Token {} — {}", tc.types, tc.subtypes);
        }
    }
    if let Some(cref) = &obj.card_ref {
        if let Some(face) = cref.faces.get(obj.active_face_index) {
            if let Some(tl) = &face.type_line {
                if !tl.trim().is_empty() {
                    return tl.clone();
                }
            }
        }
        return cref.type_line.clone();
    }
    String::new()
}

fn effective_base_power(obj: &ScenarioObject) -> Option<String> {
    if let Some(tc) = obj.token_characteristics.as_ref().filter(|_| obj.is_token) {
        if tc.power.as_deref().is_some_and(|s| !s.trim().is_empty()) {
            return tc.power.clone();
        }
    }
    obj.card_ref.as_ref().and_then(|c| {
        c.faces
            .get(obj.active_face_index)
            .and_then(|f| f.power.clone())
            .or_else(|| c.power.clone())
    })
}

fn effective_base_toughness(obj: &ScenarioObject) -> Option<String> {
    if let Some(tc) = obj.token_characteristics.as_ref().filter(|_| obj.is_token) {
        if tc
            .toughness
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty())
        {
            return tc.toughness.clone();
        }
    }
    obj.card_ref.as_ref().and_then(|c| {
        c.faces
            .get(obj.active_face_index)
            .and_then(|f| f.toughness.clone())
            .or_else(|| c.toughness.clone())
    })
}

fn effective_oracle_text(obj: &ScenarioObject) -> String {
    if obj.is_token {
        if let Some(tc) = &obj.token_characteristics {
            return tc.keywords_and_text.clone();
        }
    }
    if let Some(cref) = &obj.card_ref {
        if let Some(face) = cref.faces.get(obj.active_face_index) {
            if let Some(txt) = &face.oracle_text {
                if !txt.trim().is_empty() {
                    return txt.clone();
                }
            }
        }
        return cref.oracle_text.clone();
    }
    String::new()
}

type OracleClauseAnalysis = (
    Vec<String>,
    Vec<String>,
    Vec<String>,
    Vec<String>,
    Vec<String>,
);

fn analyze_oracle_clauses(text: &str) -> OracleClauseAnalysis {
    let mut keywords = Vec::new();
    let known_kw = [
        "Flying",
        "First strike",
        "Double strike",
        "Trample",
        "Vigilance",
        "Lifelink",
        "Deathtouch",
        "Haste",
        "Hexproof",
        "Indestructible",
        "Menace",
        "Reach",
        "Ward",
        "Flash",
        "Defender",
        "Protection",
        "Partner",
    ];
    let lower = text.to_lowercase();
    for kw in known_kw {
        if lower.contains(&kw.to_lowercase()) {
            keywords.push(kw.to_string());
        }
    }

    let mut targeting = Vec::new();
    let mut triggers = Vec::new();
    let mut activated = Vec::new();
    let mut replacements = Vec::new();

    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        let l = line.to_lowercase();
        if l.contains("target ") {
            targeting.push(line.to_string());
        }
        if l.starts_with("when ")
            || l.starts_with("whenever ")
            || l.starts_with("at the beginning")
            || l.contains(", when ")
            || l.contains(", whenever ")
        {
            triggers.push(line.to_string());
        }
        if line.contains(':') && !l.starts_with("http") {
            activated.push(line.to_string());
        }
        if l.contains("instead") || (l.starts_with("if ") && l.contains(" would ")) {
            replacements.push(line.to_string());
        }
    }

    (keywords, targeting, triggers, activated, replacements)
}

pub fn analyze_scenario_interactions(
    conn: &Connection,
    oracle_db_path: Option<&Path>,
    _spellbook: &SpellbookClient,
    request: &ScenarioAnalysisRequest,
) -> AppResult<ScenarioInteractionReport> {
    let validation = validate_scenario(&request.scenario);
    let player_map: HashMap<&str, &str> = request
        .scenario
        .players
        .iter()
        .map(|p| (p.id.as_str(), p.name.as_str()))
        .collect();

    let selected_set: HashSet<&str> = request
        .selected_instance_ids
        .iter()
        .map(String::as_str)
        .collect();

    let target_objects: Vec<&ScenarioObject> = if selected_set.is_empty() {
        request
            .scenario
            .objects
            .iter()
            .filter(|o| {
                matches!(
                    o.zone,
                    ScenarioZone::Battlefield | ScenarioZone::Stack | ScenarioZone::Command
                )
            })
            .take(12)
            .collect()
    } else {
        request
            .scenario
            .objects
            .iter()
            .filter(|o| selected_set.contains(o.instance_id.as_str()))
            .collect()
    };

    let mut analyzed_cards = Vec::new();
    let mut deterministic_rules = Vec::new();
    let mut hypotheses = Vec::new();

    for obj in &target_objects {
        let resolved_catalog = obj.card_ref.as_ref().and_then(|cr| {
            CardCatalogRepository::resolve_local(
                conn,
                oracle_db_path,
                cr.oracle_id.as_deref(),
                &cr.name,
            )
            .ok()
            .flatten()
        });

        let oracle_text = if let Some(ref cat) = resolved_catalog {
            if !obj.is_face_down && !obj.is_token {
                cat.faces
                    .get(obj.active_face_index)
                    .and_then(|f| f.oracle_text.clone())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| cat.oracle_text.clone())
            } else {
                effective_oracle_text(obj)
            }
        } else {
            effective_oracle_text(obj)
        };

        let type_line = if let Some(ref cat) = resolved_catalog {
            if !obj.is_face_down && !obj.is_token {
                cat.faces
                    .get(obj.active_face_index)
                    .and_then(|f| f.type_line.clone())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| cat.type_line.clone())
            } else {
                effective_type_line(obj)
            }
        } else {
            effective_type_line(obj)
        };

        let mana_cost = if obj.is_face_down {
            None
        } else {
            resolved_catalog
                .as_ref()
                .and_then(|c| {
                    c.faces
                        .get(obj.active_face_index)
                        .and_then(|f| f.mana_cost.clone())
                        .or_else(|| c.mana_cost.clone())
                })
                .or_else(|| obj.card_ref.as_ref().and_then(|c| c.mana_cost.clone()))
        };

        let faces = if obj.is_face_down {
            Vec::new()
        } else if let Some(ref cat) = resolved_catalog {
            cat.faces
                .iter()
                .map(|f| ScenarioCardFace {
                    name: f.name.clone(),
                    printed_name: f.printed_name.clone(),
                    mana_cost: f.mana_cost.clone(),
                    type_line: f.type_line.clone(),
                    oracle_text: f.oracle_text.clone(),
                    colors: f.colors.clone(),
                    image_small: f.image_small.clone(),
                    image_normal: f.image_normal.clone(),
                    power: f.power.clone(),
                    toughness: f.toughness.clone(),
                    loyalty: f.loyalty.clone(),
                })
                .collect()
        } else {
            obj.card_ref
                .as_ref()
                .map(|c| c.faces.clone())
                .unwrap_or_default()
        };

        let (kw, targeting, triggers, activated, replacements) = if obj.is_face_down {
            (Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new())
        } else {
            analyze_oracle_clauses(&oracle_text)
        };

        let obj_sbas: Vec<String> = validation
            .regulatory_warnings
            .iter()
            .filter(|w| w.related_object_ids.contains(&obj.instance_id))
            .map(|w| {
                format!(
                    "{} ({})",
                    w.title,
                    w.rule_ref.as_deref().unwrap_or("Regole")
                )
            })
            .collect();

        let eff_p = obj
            .power_annotation
            .clone()
            .or_else(|| effective_base_power(obj));
        let eff_t = obj
            .toughness_annotation
            .clone()
            .or_else(|| effective_base_toughness(obj));
        let eff_l = obj
            .loyalty_annotation
            .clone()
            .or_else(|| obj.card_ref.as_ref().and_then(|c| c.loyalty.clone()));
        let stats_label = match (eff_p, eff_t, eff_l) {
            (Some(p), Some(t), _) => Some(format!("{p}/{t}")),
            (_, _, Some(l)) => Some(format!("Fedeltà {l}")),
            _ => None,
        };

        if !replacements.is_empty() {
            hypotheses.push(ClassifiedFinding {
                classification: "hypothesis_to_verify".to_string(),
                title: format!("Possibile effetto di sostituzione su '{}'", obj.display_name),
                detail: format!(
                    "Rilevata clausola di sostituzione ({}). Se più effetti di sostituzione si applicano allo stesso evento, il giocatore affetto o il controllore sceglie l'ordine di applicazione (CR 616.1).",
                    replacements.join(" | ")
                ),
                rule_ref: Some("CR 614 / CR 616.1".to_string()),
                related_instance_ids: vec![obj.instance_id.clone()],
            });
        }
        if !triggers.is_empty() {
            hypotheses.push(ClassifiedFinding {
                classification: "hypothesis_to_verify".to_string(),
                title: format!("Abilità innescate rilevate su '{}'", obj.display_name),
                detail: format!(
                    "Clausole trigger: {}. Verificare l'ordine APNAP in pila se più inneschi scattano simultaneamente (CR 603.3b).",
                    triggers.join(" | ")
                ),
                rule_ref: Some("CR 603 / APNAP".to_string()),
                related_instance_ids: vec![obj.instance_id.clone()],
                });
        }

        let card_name = if obj.is_face_down {
            obj.face_down_label
                .clone()
                .unwrap_or_else(|| "Carta a faccia in giù (2/2)".to_string())
        } else {
            obj.card_ref
                .as_ref()
                .map(|c| c.name.clone())
                .unwrap_or_else(|| obj.display_name.clone())
        };

        let source_label = if obj.is_token {
            "Caratteristiche esplicite pedina (ScenarioV1)".to_string()
        } else if obj.is_face_down {
            "Stato nascosto a faccia in giù (CR 708)".to_string()
        } else if let Some(cat) = resolved_catalog {
            format!("Catalogo locale ({})", cat.source)
        } else {
            "Metadati incorporati nello scenario".to_string()
        };

        analyzed_cards.push(AnalyzedCardOracle {
            instance_id: obj.instance_id.clone(),
            display_name: obj.display_name.clone(),
            card_name,
            zone: obj.zone,
            owner_name: (*player_map
                .get(obj.owner_id.as_str())
                .unwrap_or(&obj.owner_id.as_str()))
            .to_string(),
            controller_name: (*player_map
                .get(obj.controller_id.as_str())
                .unwrap_or(&obj.controller_id.as_str()))
            .to_string(),
            mana_cost,
            type_line,
            oracle_text,
            stats_label,
            faces,
            detected_keywords: kw,
            targeting_clauses: targeting,
            triggered_clauses: triggers,
            activated_clauses: activated,
            replacement_clauses: replacements,
            sba_notes: obj_sbas,
            source_label,
            classification: "verified_oracle_data".to_string(),
        });
    }

    // Deterministic structural & CR rules relevant to scenario state
    if !request.scenario.stack.is_empty() {
        let top_name = request
            .scenario
            .stack
            .last()
            .map(|s| s.source_name.as_str())
            .unwrap_or("-");
        deterministic_rules.push(ClassifiedFinding {
            classification: "deterministic_rule".to_string(),
            title: format!("Ordine Pila LIFO ({} elementi)", request.scenario.stack.len()),
            detail: format!(
                "Secondo CR 405.5 gli elementi in Pila si risolvono dall'ultimo inserito al primo (cima attuale: '{}'). L'esecuzione effettiva non è simulata.",
                top_name
            ),
            rule_ref: Some("CR 405.5".to_string()),
            related_instance_ids: Vec::new(),
        });
    }

    for warn in &validation.regulatory_warnings {
        deterministic_rules.push(ClassifiedFinding {
            classification: "deterministic_rule".to_string(),
            title: warn.title.clone(),
            detail: warn.detail.clone(),
            rule_ref: warn.rule_ref.clone(),
            related_instance_ids: warn.related_object_ids.clone(),
        });
    }

    // Cross-reference with Grimorio documented Spellbook + deterministic rules offline
    let mut catalog_by_norm: HashMap<String, CatalogCard> = HashMap::new();
    let mut scenario_names: HashSet<String> = HashSet::new();
    let mut pool: Vec<CatalogCard> = Vec::new();
    for obj in &request.scenario.objects {
        if obj.is_face_down || obj.is_token {
            continue;
        }
        if let Some(cref) = &obj.card_ref {
            let norm = normalize_card_name(&cref.name);
            if scenario_names.insert(norm.clone()) {
                if let Ok(Some(cat)) = CardCatalogRepository::resolve_local(
                    conn,
                    oracle_db_path,
                    cref.oracle_id.as_deref(),
                    &cref.name,
                ) {
                    catalog_by_norm.insert(norm, cat.clone());
                    pool.push(cat);
                } else {
                    let fallback = CatalogCard {
                        canonical_key: cref.canonical_key.clone(),
                        oracle_id: cref.oracle_id.clone(),
                        scryfall_id: cref.scryfall_id.clone(),
                        name: cref.name.clone(),
                        printed_name: None,
                        mana_cost: cref.mana_cost.clone(),
                        cmc: None,
                        type_line: cref.type_line.clone(),
                        oracle_text: cref.oracle_text.clone(),
                        colors: Vec::new(),
                        color_identity: cref.color_identity.clone(),
                        rarity: None,
                        set_code: cref.set_code.clone(),
                        collector_number: cref.collector_number.clone(),
                        legalities: cref.legalities.clone(),
                        image_small: cref.image_small.clone(),
                        image_normal: cref.image_normal.clone(),
                        edhrec_rank: None,
                        price_eur_cents: None,
                        price_updated_at: None,
                        power: cref.power.clone(),
                        toughness: cref.toughness.clone(),
                        loyalty: cref.loyalty.clone(),
                        faces: Vec::new(),
                        source: "scenario_ref".to_string(),
                    };
                    catalog_by_norm.insert(norm, fallback.clone());
                    pool.push(fallback);
                }
            }
        }
    }

    let snapshot = CollectionAvailabilityService::compute_snapshot(conn, None)?;
    let gc_set = load_cached_game_changers(conn);

    let mut documented_synergies: Vec<SynergyResult> = Vec::new();
    if pool.len() >= 2 {
        let spellbook_variants = load_all_cached_spellbook_variants(conn);
        for variant in spellbook_variants {
            let uses_names: Vec<String> = variant
                .uses
                .iter()
                .map(|u| normalize_card_name(&u.card.name))
                .collect();
            if uses_names.len() >= 2 && uses_names.iter().all(|n| scenario_names.contains(n)) {
                let res = super::synergy::build_documented_result(
                    variant,
                    true,
                    &snapshot,
                    &catalog_by_norm,
                    &gc_set,
                    &scenario_names,
                );
                documented_synergies.push(res);
            }
        }
        let det_syn = detect_deterministic_synergies(
            &pool,
            &scenario_names,
            &snapshot,
            &catalog_by_norm,
            &scenario_names,
            &gc_set,
        );
        documented_synergies.extend(det_syn);

        let heu_syn = detect_heuristic_synergies(
            &pool,
            &scenario_names,
            &snapshot,
            &catalog_by_norm,
            &scenario_names,
            &gc_set,
        );
        documented_synergies.extend(heu_syn);
    }

    if !selected_set.is_empty() && !documented_synergies.is_empty() {
        let selected_norms: HashSet<String> = analyzed_cards
            .iter()
            .map(|a| normalize_card_name(&a.card_name))
            .collect();
        documented_synergies.sort_by_key(|s| {
            let hits = s
                .cards
                .iter()
                .filter(|c| selected_norms.contains(&normalize_card_name(&c.name)))
                .count();
            std::cmp::Reverse(hits)
        });
    }
    documented_synergies.truncate(20);

    let unsupported_limitations = vec![
        ClassifiedFinding {
            classification: "unsupported".to_string(),
            title: "Simulazione regole completa non presente in M4".to_string(),
            detail: format!(
                "{} Il sistema non risolve la pila, non calcola il sistema a livelli (Layer 1–7, CR 613), non assegna automaticamente danni da combattimento né verifica dinamicamente tutti i bersagli legali durante la risoluzione.",
                NON_SIMULATED_DISCLAIMER
            ),
            rule_ref: Some("Perimetro architetturale M4".to_string()),
            related_instance_ids: Vec::new(),
        },
        ClassifiedFinding {
            classification: "unsupported".to_string(),
            title: "Informazioni nascoste & AI non arbitrale".to_string(),
            detail: "Le carte a faccia in giù e le zone nascoste mantengono la riservatezza nello scenario e non vengono risolte automaticamente; qualsiasi assistente testo è di puro supporto descrittivo.".to_string(),
            rule_ref: None,
            related_instance_ids: Vec::new(),
        },
    ];

    Ok(ScenarioInteractionReport {
        simulation_disclaimer: NON_SIMULATED_DISCLAIMER.to_string(),
        selected_cards: analyzed_cards,
        deterministic_rules,
        documented_synergies,
        hypotheses_to_verify: hypotheses,
        unsupported_limitations,
        analyzed_at: Utc::now().to_rfc3339(),
    })
}

pub fn export_scenario_json(scenario: &ScenarioV1) -> AppResult<String> {
    let validation = validate_scenario(scenario);
    let mut clone = scenario.clone();
    clone.validation_metadata = ScenarioValidationMetadata {
        last_validated_at: Some(validation.validated_at),
        structural_errors_count: validation.structural_errors.len(),
        regulatory_warnings_count: validation.regulatory_warnings.len(),
        mode: validation.mode,
    };
    serde_json::to_string_pretty(&clone).map_err(|e| AppError::Internal(e.to_string()))
}

pub fn import_scenario_json(raw_json: &str) -> AppResult<(ScenarioV1, ScenarioValidationReport)> {
    if raw_json.trim().is_empty() {
        return Err(AppError::Validation("JSON dello scenario vuoto".into()));
    }
    if raw_json.len() > MAX_SCENARIO_IMPORT_BYTES {
        return Err(AppError::Validation(format!(
            "File JSON troppo grande ({} byte; limite sicurezza {} byte)",
            raw_json.len(),
            MAX_SCENARIO_IMPORT_BYTES
        )));
    }
    if contains_unsafe_script_marker(raw_json) {
        return Err(AppError::Validation(
            "Contenuto JSON rifiutato: rilevati marcatori potenzialmente non sicuri".into(),
        ));
    }

    let val: serde_json::Value = serde_json::from_str(raw_json)
        .map_err(|e| AppError::Validation(format!("JSON non valido: {e}")))?;
    let depth = json_depth(&val);
    if depth > MAX_SCENARIO_JSON_DEPTH {
        return Err(AppError::Validation(format!(
            "Profondità JSON eccessiva ({depth} > {MAX_SCENARIO_JSON_DEPTH})"
        )));
    }

    let mut scenario: ScenarioV1 = serde_json::from_value(val)
        .map_err(|e| AppError::Validation(format!("Schema ScenarioV1 non valido: {e}")))?;

    if scenario.schema_version != SCENARIO_SCHEMA_VERSION {
        return Err(AppError::Validation(format!(
            "Versione schema non supportata: {} (attesa {})",
            scenario.schema_version, SCENARIO_SCHEMA_VERSION
        )));
    }

    if scenario.id.trim().is_empty() {
        scenario.id = Uuid::new_v4().to_string();
    }
    let now = Utc::now().to_rfc3339();
    if scenario.created_at.trim().is_empty() {
        scenario.created_at = now.clone();
    }
    scenario.updated_at = now;

    let report = validate_scenario(&scenario);
    scenario.validation_metadata = ScenarioValidationMetadata {
        last_validated_at: Some(report.validated_at.clone()),
        structural_errors_count: report.structural_errors.len(),
        regulatory_warnings_count: report.regulatory_warnings.len(),
        mode: report.mode.clone(),
    };

    Ok((scenario, report))
}

pub fn save_scenario(conn: &Connection, scenario: &ScenarioV1) -> AppResult<ScenarioRecord> {
    let validation = validate_scenario(scenario);
    if !validation.is_structurally_valid {
        let summary: Vec<String> = validation
            .structural_errors
            .iter()
            .take(3)
            .map(|e| e.title.clone())
            .collect();
        return Err(AppError::Validation(format!(
            "Impossibile salvare lo scenario per errori strutturali: {}",
            summary.join("; ")
        )));
    }

    let now = Utc::now().to_rfc3339();
    let mut stored = scenario.clone();
    if stored.id.trim().is_empty() || stored.id.starts_with("preset-") {
        stored.id = Uuid::new_v4().to_string();
    }
    if stored.created_at.trim().is_empty() {
        stored.created_at = now.clone();
    }
    stored.updated_at = now.clone();
    stored.validation_metadata = ScenarioValidationMetadata {
        last_validated_at: Some(validation.validated_at),
        structural_errors_count: 0,
        regulatory_warnings_count: validation.regulatory_warnings.len(),
        mode: validation.mode,
    };

    let json = serde_json::to_string(&stored).map_err(|e| AppError::Internal(e.to_string()))?;
    if json.len() > MAX_SCENARIO_IMPORT_BYTES {
        return Err(AppError::Validation(
            "Scenario troppo grande per il salvataggio".into(),
        ));
    }

    conn.execute(
        "INSERT INTO lab_scenarios (id, schema_version, name, description, is_preset, scenario_json, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 0, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET
           schema_version = excluded.schema_version,
           name = excluded.name,
           description = excluded.description,
           scenario_json = excluded.scenario_json,
           updated_at = excluded.updated_at",
        params![
            stored.id,
            i64::from(stored.schema_version),
            stored.name.trim(),
            stored.description.trim(),
            json,
            stored.created_at,
            stored.updated_at
        ],
    )?;

    Ok(ScenarioRecord {
        is_preset: false,
        scenario: stored,
    })
}

pub fn list_scenarios(conn: &Connection) -> AppResult<Vec<ScenarioLibrarySummary>> {
    let mut out = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT id, schema_version, name, COALESCE(description, ''), is_preset, scenario_json, updated_at
         FROM lab_scenarios
         ORDER BY updated_at DESC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, i64>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, i64>(4)?,
            r.get::<_, String>(5)?,
            r.get::<_, String>(6)?,
        ))
    })?;

    for r in rows {
        let (id, ver, name, desc, is_preset, json, updated_at) = r?;
        let parsed = serde_json::from_str::<ScenarioV1>(&json).ok();
        out.push(ScenarioLibrarySummary {
            id,
            schema_version: ver.max(1) as u32,
            name,
            description: desc,
            is_preset: is_preset != 0,
            player_count: parsed.as_ref().map(|s| s.player_count).unwrap_or(4),
            object_count: parsed.as_ref().map(|s| s.objects.len()).unwrap_or(0),
            stack_count: parsed.as_ref().map(|s| s.stack.len()).unwrap_or(0),
            updated_at,
        });
    }

    Ok(out)
}

pub fn load_scenario(conn: &Connection, id: &str) -> AppResult<ScenarioRecord> {
    if let Some(preset) = builtin_scenario_presets().into_iter().find(|p| p.id == id) {
        return Ok(ScenarioRecord {
            is_preset: true,
            scenario: preset,
        });
    }

    let (is_preset, json): (i64, String) = conn
        .query_row(
            "SELECT is_preset, scenario_json FROM lab_scenarios WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| AppError::NotFound(format!("Scenario '{id}' non trovato")))?;

    let scenario: ScenarioV1 = serde_json::from_str(&json)
        .map_err(|e| AppError::Internal(format!("Scenario '{id}' corrotto: {e}")))?;

    Ok(ScenarioRecord {
        is_preset: is_preset != 0,
        scenario,
    })
}

pub fn delete_scenario(conn: &Connection, id: &str) -> AppResult<()> {
    if id.starts_with("preset-") {
        return Err(AppError::Validation(
            "I preset didattici predefiniti non possono essere eliminati".into(),
        ));
    }
    let affected = conn.execute(
        "DELETE FROM lab_scenarios WHERE id = ?1 AND is_preset = 0",
        [id],
    )?;
    if affected == 0 {
        return Err(AppError::NotFound(format!(
            "Scenario salvato '{id}' non trovato"
        )));
    }
    Ok(())
}

// ---------- 10 Didactic Presets (NO simulated outcomes) ----------

fn p_state(id: &str, name: &str, life: i32) -> ScenarioPlayerState {
    ScenarioPlayerState {
        id: id.to_string(),
        name: name.to_string(),
        life,
        poison: 0,
        energy: 0,
        experience: 0,
        rad: 0,
        mana_pool: ManaPoolState::default(),
        commanders: Vec::new(),
        commander_tax: HashMap::new(),
        commander_damage_received: Vec::new(),
        library_count_override: Some(85),
        annotated_conditions: Vec::new(),
    }
}

fn card_ref_simple(
    name: &str,
    mana_cost: Option<&str>,
    type_line: &str,
    oracle_text: &str,
    p: Option<&str>,
    t: Option<&str>,
) -> ScenarioCardRef {
    ScenarioCardRef {
        canonical_key: format!("name:{}", name.to_lowercase()),
        oracle_id: None,
        scryfall_id: None,
        name: name.to_string(),
        set_code: None,
        collector_number: None,
        mana_cost: mana_cost.map(str::to_string),
        type_line: type_line.to_string(),
        oracle_text: oracle_text.to_string(),
        color_identity: Vec::new(),
        power: p.map(str::to_string),
        toughness: t.map(str::to_string),
        loyalty: None,
        image_small: None,
        image_normal: None,
        legalities: HashMap::new(),
        faces: Vec::new(),
    }
}

fn obj_card(
    instance_id: &str,
    card_ref: ScenarioCardRef,
    owner: &str,
    controller: &str,
    zone: ScenarioZone,
    order: usize,
) -> ScenarioObject {
    let name = card_ref.name.clone();
    ScenarioObject {
        instance_id: instance_id.to_string(),
        card_ref: Some(card_ref),
        display_name: name,
        is_token: false,
        token_characteristics: None,
        is_copy: false,
        copy_of_instance_id: None,
        is_face_down: false,
        face_down_label: None,
        active_face_index: 0,
        owner_id: owner.to_string(),
        controller_id: controller.to_string(),
        zone,
        zone_order: order,
        tapped: false,
        counters: Vec::new(),
        marked_damage: 0,
        power_annotation: None,
        toughness_annotation: None,
        loyalty_annotation: None,
        attached_to_instance_id: None,
        summoning_sick: false,
        notes: String::new(),
    }
}

// Internal builder for 10 static built-in scenario presets; explicit positional fields avoid churning all preset definitions.
#[allow(clippy::too_many_arguments)]
fn base_preset(
    id: &str,
    name: &str,
    description: &str,
    players: Vec<ScenarioPlayerState>,
    turn_number: u32,
    phase: TurnPhase,
    step: TurnStep,
    active: &str,
    priority: &str,
    objects: Vec<ScenarioObject>,
    stack: Vec<ScenarioStackItem>,
    annotations: Vec<ScenarioAnnotation>,
) -> ScenarioV1 {
    let ts = "2026-11-15T00:00:00Z".to_string();
    let mut s = ScenarioV1 {
        id: id.to_string(),
        schema_version: SCENARIO_SCHEMA_VERSION,
        name: name.to_string(),
        description: description.to_string(),
        format: "commander".to_string(),
        profile_id: Some("official-bracket-2".to_string()),
        is_free_configuration: false,
        player_count: players.len() as u8,
        active_player_id: active.to_string(),
        priority_player_id: priority.to_string(),
        turn_number,
        phase,
        step,
        players,
        objects,
        stack,
        annotations,
        validation_metadata: ScenarioValidationMetadata::default(),
        created_at: ts.clone(),
        updated_at: ts,
    };
    let report = validate_scenario(&s);
    s.validation_metadata = ScenarioValidationMetadata {
        last_validated_at: Some(report.validated_at),
        structural_errors_count: report.structural_errors.len(),
        regulatory_warnings_count: report.regulatory_warnings.len(),
        mode: report.mode,
    };
    s
}

pub fn builtin_scenario_presets() -> Vec<ScenarioV1> {
    let mut list = Vec::new();

    // 1. Segnalini +1/+1
    {
        let mut hardened = obj_card(
            "preset-obj-1a",
            card_ref_simple(
                "Hardened Scales",
                Some("{G}"),
                "Enchantment",
                "If one or more +1/+1 counters would be put on a creature you control, that many plus one +1/+1 counters are put on it instead.",
                None,
                None,
            ),
            "p1",
            "p1",
            ScenarioZone::Battlefield,
            0,
        );
        hardened.notes = "Effetto di sostituzione statico sui segnalini +1/+1.".to_string();

        let mut beast = obj_card(
            "preset-obj-1b",
            card_ref_simple(
                "Walking Ballista",
                Some("{X}{X}"),
                "Artifact Creature — Construct",
                "Walking Ballista enters with X +1/+1 counters on it.\n{4}: Put a +1/+1 counter on Walking Ballista.\nRemove a +1/+1 counter from Walking Ballista: It deals 1 damage to any target.",
                Some("0"),
                Some("0"),
            ),
            "p1",
            "p1",
            ScenarioZone::Battlefield,
            1,
        );
        beast.counters.push(CounterEntry {
            kind: "+1/+1".to_string(),
            amount: 3,
        });
        beast.counters.push(CounterEntry {
            kind: "-1/-1".to_string(),
            amount: 1,
        });

        let defender = obj_card(
            "preset-obj-1c",
            card_ref_simple(
                "Llanowar Elves",
                Some("{G}"),
                "Creature — Elf Druid",
                "{T}: Add {G}.",
                Some("1"),
                Some("1"),
            ),
            "p2",
            "p2",
            ScenarioZone::Battlefield,
            0,
        );

        list.push(base_preset(
            "preset-counters-plus-minus",
            "Preset 01 · Segnalini +1/+1 e -1/-1",
            "Studio dell'interazione tra Hardened Scales e segnalini +1/+1 / -1/-1 sullo stesso permanente prima delle SBA (CR 704.5q). NON SIMULATO.",
            vec![p_state("p1", "Giocatore A", 40), p_state("p2", "Giocatore B", 40)],
            4,
            TurnPhase::PrecombatMain,
            TurnStep::Main,
            "p1",
            "p1",
            vec![hardened, beast, defender],
            Vec::new(),
            vec![ScenarioAnnotation {
                id: "ann-1".to_string(),
                title: "Focus didattico (Non simulato)".to_string(),
                body: "Osserva la SBA CR 704.5q su Walking Ballista (3x +1/+1 e 1x -1/-1) e la clausola di sostituzione di Hardened Scales. L'esito non è simulato automaticamente.".to_string(),
                zone: Some(ScenarioZone::Battlefield),
                object_instance_id: Some("preset-obj-1b".to_string()),
            }],
        ));
    }

    // 2. Effetti di sostituzione
    {
        let rip = obj_card(
            "preset-obj-2a",
            card_ref_simple(
                "Rest in Peace",
                Some("{1}{W}"),
                "Enchantment",
                "When Rest in Peace enters, exile all graveyards.\nIf a card or token would be put into a graveyard from anywhere, exile it instead.",
                None,
                None,
            ),
            "p1",
            "p1",
            ScenarioZone::Battlefield,
            0,
        );
        let artist = obj_card(
            "preset-obj-2b",
            card_ref_simple(
                "Blood Artist",
                Some("{1}{B}"),
                "Creature — Vampire",
                "Whenever Blood Artist or another creature dies, target player loses 1 life and you gain 1 life.",
                Some("0"),
                Some("1"),
            ),
            "p2",
            "p2",
            ScenarioZone::Battlefield,
            0,
        );
        let doom = obj_card(
            "preset-obj-2c",
            card_ref_simple(
                "Doom Blade",
                Some("{1}{B}"),
                "Instant",
                "Destroy target nonblack creature.",
                None,
                None,
            ),
            "p1",
            "p1",
            ScenarioZone::Stack,
            0,
        );
        list.push(base_preset(
            "preset-replacement-effects",
            "Preset 02 · Effetti di Sostituzione (Rest in Peace)",
            "Studio tra effetto di sostituzione al posto del cimitero e innesco 'dies' di Blood Artist (CR 614). NON SIMULATO.",
            vec![p_state("p1", "Giocatore A", 40), p_state("p2", "Giocatore B", 40)],
            5,
            TurnPhase::PrecombatMain,
            TurnStep::Main,
            "p1",
            "p2",
            vec![rip, artist, doom],
            vec![ScenarioStackItem {
                stack_item_id: "preset-stk-2".to_string(),
                object_instance_id: Some("preset-obj-2c".to_string()),
                kind: StackItemKind::Spell,
                source_name: "Doom Blade".to_string(),
                controller_id: "p1".to_string(),
                text: "Destroy target nonblack creature.".to_string(),
                targets: vec![StackTargetRef {
                    target_kind: "object".to_string(),
                    target_id: Some("preset-obj-2b".to_string()),
                    label: "Blood Artist".to_string(),
                }],
                notes: "Controlla i prerequisiti Oracle e nota di bersaglio non-nero.".to_string(),
            }],
            vec![ScenarioAnnotation {
                id: "ann-2".to_string(),
                title: "Sostituzione vs Trigger".to_string(),
                body: "Rest in Peace contiene 'would be put into a graveyard ... exile it instead'. 'Dies' significa essere messo nel cimitero dal campo di battaglia (CR 700.4).".to_string(),
                zone: Some(ScenarioZone::Battlefield),
                object_instance_id: Some("preset-obj-2a".to_string()),
            }],
        ));
    }

    // 3. Abilità innescate (APNAP)
    {
        let p2_warden = obj_card(
            "preset-obj-3a",
            card_ref_simple(
                "Soul Warden",
                Some("{W}"),
                "Creature — Human Cleric",
                "Whenever another creature enters, you gain 1 life.",
                Some("1"),
                Some("1"),
            ),
            "p2",
            "p2",
            ScenarioZone::Battlefield,
            0,
        );
        let p1_purphoros = obj_card(
            "preset-obj-3b",
            card_ref_simple(
                "Impact Tremors",
                Some("{1}{R}"),
                "Enchantment",
                "Whenever a creature you control enters, Impact Tremors deals 1 damage to each opponent.",
                None,
                None,
            ),
            "p1",
            "p1",
            ScenarioZone::Battlefield,
            0,
        );
        let p3_blood = obj_card(
            "preset-obj-3c",
            card_ref_simple(
                "Blood Seeker",
                Some("{1}{B}"),
                "Creature — Vampire Shaman",
                "Whenever a creature an opponent controls enters, you may have that player lose 1 life.",
                Some("1"),
                Some("1"),
            ),
            "p3",
            "p3",
            ScenarioZone::Battlefield,
            0,
        );
        list.push(base_preset(
            "preset-triggered-apnap",
            "Preset 03 · Abilità Innescate e Ordine APNAP",
            "Confronto di inneschi simultanei su 3 giocatori al momento dell'ingresso di una creatura (CR 603.3b). NON SIMULATO.",
            vec![
                p_state("p1", "Attivo (P1)", 40),
                p_state("p2", "Ospite P2", 40),
                p_state("p3", "Ospite P3", 40),
            ],
            3,
            TurnPhase::PrecombatMain,
            TurnStep::Main,
            "p1",
            "p1",
            vec![p1_purphoros, p2_warden, p3_blood],
            vec![
                ScenarioStackItem {
                    stack_item_id: "preset-stk-3a".to_string(),
                    object_instance_id: None,
                    kind: StackItemKind::TriggeredAbility,
                    source_name: "Impact Tremors (Trigger P1)".to_string(),
                    controller_id: "p1".to_string(),
                    text: "Whenever a creature you control enters, Impact Tremors deals 1 damage to each opponent.".to_string(),
                    targets: Vec::new(),
                    notes: "Giocatore attivo: in pila per primo (fondo).".to_string(),
                },
                ScenarioStackItem {
                    stack_item_id: "preset-stk-3b".to_string(),
                    object_instance_id: None,
                    kind: StackItemKind::TriggeredAbility,
                    source_name: "Soul Warden (Trigger P2)".to_string(),
                    controller_id: "p2".to_string(),
                    text: "Whenever another creature enters, you gain 1 life.".to_string(),
                    targets: Vec::new(),
                    notes: "Secondo giocatore in ordine di turno.".to_string(),
                },
                ScenarioStackItem {
                    stack_item_id: "preset-stk-3c".to_string(),
                    object_instance_id: None,
                    kind: StackItemKind::TriggeredAbility,
                    source_name: "Blood Seeker (Trigger P3)".to_string(),
                    controller_id: "p3".to_string(),
                    text: "Whenever a creature an opponent controls enters, you may have that player lose 1 life.".to_string(),
                    targets: Vec::new(),
                    notes: "Ultimo giocatore in ordine APNAP: in cima alla pila.".to_string(),
                },
            ],
            Vec::new(),
        ));
    }

    // 4. Interazioni ETB
    {
        let pan = obj_card(
            "preset-obj-4a",
            card_ref_simple(
                "Panharmonicon",
                Some("{4}"),
                "Artifact",
                "If an artifact or creature entering causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time.",
                None,
                None,
            ),
            "p1",
            "p1",
            ScenarioZone::Battlefield,
            0,
        );
        let mulldrifter = obj_card(
            "preset-obj-4b",
            card_ref_simple(
                "Mulldrifter",
                Some("{4}{U}"),
                "Creature — Elemental",
                "Flying\nWhen Mulldrifter enters, draw two cards.\nEvoke {2}{U}",
                Some("2"),
                Some("2"),
            ),
            "p1",
            "p1",
            ScenarioZone::Hand,
            0,
        );
        list.push(base_preset(
            "preset-etb-interactions",
            "Preset 04 · Interazioni ETB (Panharmonicon + Mulldrifter)",
            "Studio dell'ingresso di una creatura con abilità ETB in presenza di Panharmonicon ed Evoke. NON SIMULATO.",
            vec![p_state("p1", "Controllore ETB", 40), p_state("p2", "Avversario", 40)],
            5,
            TurnPhase::PrecombatMain,
            TurnStep::Main,
            "p1",
            "p1",
            vec![pan, mulldrifter],
            Vec::new(),
            Vec::new(),
        ));
    }

    // 5. Pila con più oggetti
    {
        let bolt = obj_card(
            "preset-obj-5a",
            card_ref_simple(
                "Lightning Bolt",
                Some("{R}"),
                "Instant",
                "Lightning Bolt deals 3 damage to any target.",
                None,
                None,
            ),
            "p1",
            "p1",
            ScenarioZone::Stack,
            0,
        );
        let counter = obj_card(
            "preset-obj-5b",
            card_ref_simple(
                "Counterspell",
                Some("{U}{U}"),
                "Instant",
                "Counter target spell.",
                None,
                None,
            ),
            "p2",
            "p2",
            ScenarioZone::Stack,
            1,
        );
        let deflect = obj_card(
            "preset-obj-5c",
            card_ref_simple(
                "Deflecting Swat",
                Some("{2}{R}"),
                "Instant",
                "If you control a commander, you may cast this spell without paying its mana cost.\nYou may choose new targets for target spell or ability.",
                None,
                None,
            ),
            "p1",
            "p1",
            ScenarioZone::Stack,
            2,
        );
        list.push(base_preset(
            "preset-multi-stack",
            "Preset 05 · Pila con più Oggetti (LIFO)",
            "Pila condivisa con 3 istantanei e bersagli incrociati tra magie (CR 405.5). NON SIMULATO.",
            vec![p_state("p1", "Mago Rosso", 25), p_state("p2", "Mago Blu", 18)],
            6,
            TurnPhase::Combat,
            TurnStep::EndCombat,
            "p1",
            "p2",
            vec![bolt, counter, deflect],
            vec![
                ScenarioStackItem {
                    stack_item_id: "preset-stk-5a".to_string(),
                    object_instance_id: Some("preset-obj-5a".to_string()),
                    kind: StackItemKind::Spell,
                    source_name: "Lightning Bolt".to_string(),
                    controller_id: "p1".to_string(),
                    text: "Lightning Bolt deals 3 damage to any target.".to_string(),
                    targets: vec![StackTargetRef {
                        target_kind: "player".to_string(),
                        target_id: Some("p2".to_string()),
                        label: "Mago Blu".to_string(),
                    }],
                    notes: "Fondo pila".to_string(),
                },
                ScenarioStackItem {
                    stack_item_id: "preset-stk-5b".to_string(),
                    object_instance_id: Some("preset-obj-5b".to_string()),
                    kind: StackItemKind::Spell,
                    source_name: "Counterspell".to_string(),
                    controller_id: "p2".to_string(),
                    text: "Counter target spell.".to_string(),
                    targets: vec![StackTargetRef {
                        target_kind: "stack_item".to_string(),
                        target_id: Some("preset-stk-5a".to_string()),
                        label: "Lightning Bolt".to_string(),
                    }],
                    notes: "Centro pila".to_string(),
                },
                ScenarioStackItem {
                    stack_item_id: "preset-stk-5c".to_string(),
                    object_instance_id: Some("preset-obj-5c".to_string()),
                    kind: StackItemKind::Spell,
                    source_name: "Deflecting Swat".to_string(),
                    controller_id: "p1".to_string(),
                    text: "You may choose new targets for target spell or ability.".to_string(),
                    targets: vec![StackTargetRef {
                        target_kind: "stack_item".to_string(),
                        target_id: Some("preset-stk-5b".to_string()),
                        label: "Counterspell".to_string(),
                    }],
                    notes: "Cima pila (prima a risolversi)".to_string(),
                },
            ],
            Vec::new(),
        ));
    }

    // 6. Combattimento con più creature
    {
        let mut att = obj_card(
            "preset-obj-6a",
            card_ref_simple(
                "Questing Beast",
                Some("{2}{G}{G}"),
                "Legendary Creature — Beast",
                "Vigilance, deathtouch, haste\nCombat damage that would be dealt by creatures you control can't be prevented.",
                Some("4"),
                Some("4"),
            ),
            "p1",
            "p1",
            ScenarioZone::Battlefield,
            0,
        );
        att.notes = "Attaccante dichiarato (Vigilance, Deathtouch)".to_string();

        let blk1 = obj_card(
            "preset-obj-6b",
            card_ref_simple(
                "Wall of Omens",
                Some("{1}{W}"),
                "Creature — Wall",
                "Defender\nWhen Wall of Omens enters, draw a card.",
                Some("0"),
                Some("4"),
            ),
            "p2",
            "p2",
            ScenarioZone::Battlefield,
            0,
        );
        let blk2 = obj_card(
            "preset-obj-6c",
            card_ref_simple(
                "Serra Angel",
                Some("{3}{W}{W}"),
                "Creature — Angel",
                "Flying, vigilance",
                Some("4"),
                Some("4"),
            ),
            "p2",
            "p2",
            ScenarioZone::Battlefield,
            1,
        );
        list.push(base_preset(
            "preset-multi-combat",
            "Preset 06 · Combattimento con più Creature",
            "Sottofase Declare Blockers con deathtouch e doppio bloccante (CR 509 / CR 702.2). NON SIMULATO.",
            vec![p_state("p1", "Attaccante", 38), p_state("p2", "Difensore", 34)],
            6,
            TurnPhase::Combat,
            TurnStep::DeclareBlockers,
            "p1",
            "p1",
            vec![att, blk1, blk2],
            Vec::new(),
            Vec::new(),
        ));
    }

    // 7. Danni da comandante (4 giocatori, tracciamento separato per comandante)
    {
        let mut p1 = p_state("p1", "Giocatore 1", 21);
        let mut p2 = p_state("p2", "Giocatore 2", 32);
        let p3 = p_state("p3", "Giocatore 3", 40);
        let p4 = p_state("p4", "Giocatore 4", 29);

        p1.commanders.push("Krenko, Mob Boss".to_string());
        p2.commanders.push("Atraxa, Praetors' Voice".to_string());
        p1.commander_damage_received.push(CommanderDamageEntry {
            source_player_id: "p2".to_string(),
            source_object_id: Some("preset-obj-7b".to_string()),
            commander_name: "Atraxa, Praetors' Voice".to_string(),
            damage: 16,
        });
        p2.commander_damage_received.push(CommanderDamageEntry {
            source_player_id: "p1".to_string(),
            source_object_id: Some("preset-obj-7a".to_string()),
            commander_name: "Krenko, Mob Boss".to_string(),
            damage: 19,
        });

        let k = obj_card(
            "preset-obj-7a",
            card_ref_simple(
                "Krenko, Mob Boss",
                Some("{2}{R}{R}"),
                "Legendary Creature — Goblin Warrior",
                "{T}: Create X 1/1 red Goblin creature tokens, where X is the number of Goblins you control.",
                Some("3"),
                Some("3"),
            ),
            "p1",
            "p1",
            ScenarioZone::Battlefield,
            0,
        );
        let atr = obj_card(
            "preset-obj-7b",
            card_ref_simple(
                "Atraxa, Praetors' Voice",
                Some("{G}{W}{U}{B}"),
                "Legendary Creature — Phyrexian Angel Horror",
                "Flying, vigilance, deathtouch, lifelink\nAt the beginning of your end step, proliferate.",
                Some("4"),
                Some("4"),
            ),
            "p2",
            "p2",
            ScenarioZone::Battlefield,
            0,
        );
        let partner = obj_card(
            "preset-obj-7c",
            card_ref_simple(
                "Thrasios, Triton Hero",
                Some("{G}{U}"),
                "Legendary Creature — Merfolk Wizard",
                "{4}: Scry 1, then reveal the top card of your library.\nPartner",
                Some("1"),
                Some("3"),
            ),
            "p3",
            "p3",
            ScenarioZone::Command,
            0,
        );
        list.push(base_preset(
            "preset-commander-damage",
            "Preset 07 · Danni da Comandante in Tavolo a 4",
            "Tracciamento separato dei danni da combattimento per singolo comandante verso la soglia 21 (CR 903.10a). NON SIMULATO.",
            vec![p1, p2, p3, p4],
            8,
            TurnPhase::Combat,
            TurnStep::CombatDamage,
            "p1",
            "p1",
            vec![k, atr, partner],
            Vec::new(),
            Vec::new(),
        ));
    }

    // 8. TAP / STAP
    {
        let mut sol = obj_card(
            "preset-obj-8a",
            card_ref_simple(
                "Sol Ring",
                Some("{1}"),
                "Artifact",
                "{T}: Add {C}{C}.",
                None,
                None,
            ),
            "p1",
            "p1",
            ScenarioZone::Battlefield,
            0,
        );
        sol.tapped = true;

        let muse = obj_card(
            "preset-obj-8b",
            card_ref_simple(
                "Seedborn Muse",
                Some("{3}{G}{G}"),
                "Creature — Spirit",
                "Untap all permanents you control during each other player's untap step.",
                Some("2"),
                Some("4"),
            ),
            "p1",
            "p1",
            ScenarioZone::Battlefield,
            1,
        );
        list.push(base_preset(
            "preset-tap-untap",
            "Preset 08 · Stato TAP/STAP e Seedborn Muse",
            "Configurazione permanenti TAPpati all'inizio del turno avversario con Seedborn Muse (CR 502). NON SIMULATO.",
            vec![p_state("p1", "Controllore Muse", 40), p_state("p2", "Giocatore Attivo", 40)],
            4,
            TurnPhase::Beginning,
            TurnStep::Untap,
            "p2",
            "p2",
            vec![sol, muse],
            Vec::new(),
            Vec::new(),
        ));
    }

    // 9. Esilio e rientro
    {
        let o_ring = obj_card(
            "preset-obj-9a",
            card_ref_simple(
                "Oblivion Ring",
                Some("{2}{W}"),
                "Enchantment",
                "When Oblivion Ring enters, exile another target nonland permanent.\nWhen Oblivion Ring leaves the battlefield, return the exiled card to the battlefield under its owner's control.",
                None,
                None,
            ),
            "p1",
            "p1",
            ScenarioZone::Battlefield,
            0,
        );
        let mut exiled_creature = obj_card(
            "preset-obj-9b",
            card_ref_simple(
                "Solemn Simulacrum",
                Some("{4}"),
                "Artifact Creature — Golem",
                "When Solemn Simulacrum enters, you may search your library for a basic land card, put it onto the battlefield tapped, then shuffle.\nWhen Solemn Simulacrum dies, you may draw a card.",
                Some("2"),
                Some("2"),
            ),
            "p2",
            "p2",
            ScenarioZone::Exile,
            0,
        );
        exiled_creature.notes =
            "Esiliata da Oblivion Ring; al rientro torna sotto controllo del proprietario (P2)."
                .to_string();

        list.push(base_preset(
            "preset-exile-return",
            "Preset 09 · Esilio e Rientro (Nuovo Oggetto)",
            "Studio del cambio di zona Esilio -> Battlefield e proprietà nuovo oggetto (CR 400.7). NON SIMULATO.",
            vec![p_state("p1", "Giocatore A", 40), p_state("p2", "Proprietario Solemn", 40)],
            5,
            TurnPhase::PostcombatMain,
            TurnStep::Main,
            "p1",
            "p1",
            vec![o_ring, exiled_creature],
            Vec::new(),
            Vec::new(),
        ));
    }

    // 10. Carte bifronte
    {
        let delver_ref = ScenarioCardRef {
            canonical_key: "name:delver of secrets // insectile aberration".to_string(),
            oracle_id: None,
            scryfall_id: None,
            name: "Delver of Secrets // Insectile Aberration".to_string(),
            set_code: None,
            collector_number: None,
            mana_cost: Some("{U}".to_string()),
            type_line: "Creature — Human Wizard // Creature — Human Insect".to_string(),
            oracle_text: "At the beginning of your upkeep, look at the top card of your library. You may reveal that card. If an instant or sorcery card is revealed this way, transform Delver of Secrets.\n//\nFlying".to_string(),
            color_identity: vec!["U".to_string()],
            power: Some("1".to_string()),
            toughness: Some("1".to_string()),
            loyalty: None,
            image_small: None,
            image_normal: None,
            legalities: HashMap::new(),
            faces: vec![
                ScenarioCardFace {
                    name: "Delver of Secrets".to_string(),
                    printed_name: None,
                    mana_cost: Some("{U}".to_string()),
                    type_line: Some("Creature — Human Wizard".to_string()),
                    oracle_text: Some("At the beginning of your upkeep, look at the top card of your library. You may reveal that card. If an instant or sorcery card is revealed this way, transform Delver of Secrets.".to_string()),
                    colors: vec!["U".to_string()],
                    image_small: None,
                    image_normal: None,
                    power: Some("1".to_string()),
                    toughness: Some("1".to_string()),
                    loyalty: None,
                },
                ScenarioCardFace {
                    name: "Insectile Aberration".to_string(),
                    printed_name: None,
                    mana_cost: None,
                    type_line: Some("Creature — Human Insect".to_string()),
                    oracle_text: Some("Flying".to_string()),
                    colors: vec!["U".to_string()],
                    image_small: None,
                    image_normal: None,
                    power: Some("3".to_string()),
                    toughness: Some("2".to_string()),
                    loyalty: None,
                },
            ],
        };
        let mut delver = obj_card(
            "preset-obj-10a",
            delver_ref,
            "p1",
            "p1",
            ScenarioZone::Battlefield,
            0,
        );
        delver.active_face_index = 1;
        delver.notes =
            "Attualmente sulla faccia retro (Insectile Aberration 3/2 Flying).".to_string();

        list.push(base_preset(
            "preset-dfc-double-faced",
            "Preset 10 · Carte Bifronte (Fronte / Retro)",
            "Gestione delle facce di una carta bifronte sul Battlefield senza perdere identità e segnalini (CR 712). NON SIMULATO.",
            vec![p_state("p1", "Controllore DFC", 40), p_state("p2", "Avversario", 40)],
            2,
            TurnPhase::Beginning,
            TurnStep::Upkeep,
            "p1",
            "p1",
            vec![delver],
            Vec::new(),
            Vec::new(),
        ));
    }

    list
}
