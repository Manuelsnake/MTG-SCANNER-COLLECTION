import type { SynergyResult } from "./labs";

export type TurnPhase =
  | "beginning"
  | "precombat_main"
  | "combat"
  | "postcombat_main"
  | "ending";

export type TurnStep =
  | "untap"
  | "upkeep"
  | "draw"
  | "main"
  | "begin_combat"
  | "declare_attackers"
  | "declare_blockers"
  | "combat_damage"
  | "end_combat"
  | "end_step"
  | "cleanup";

export type ScenarioZone =
  | "library"
  | "hand"
  | "battlefield"
  | "graveyard"
  | "exile"
  | "command"
  | "stack";

export type StackItemKind =
  | "spell"
  | "activated_ability"
  | "triggered_ability"
  | "mana_ability_note";

export interface ManaPoolState {
  w: number;
  u: number;
  b: number;
  r: number;
  g: number;
  c: number;
}

export interface CommanderDamageEntry {
  source_player_id: string;
  source_object_id?: string | null;
  commander_name: string;
  damage: number;
}

export interface ScenarioPlayerState {
  id: string;
  name: string;
  life: number;
  poison: number;
  energy: number;
  experience: number;
  rad: number;
  mana_pool: ManaPoolState;
  commanders: string[];
  commander_tax: Record<string, number>;
  commander_damage_received: CommanderDamageEntry[];
  library_count_override?: number | null;
  annotated_conditions: string[];
}

export interface ScenarioCardFace {
  name: string;
  printed_name?: string | null;
  mana_cost?: string | null;
  type_line?: string | null;
  oracle_text?: string | null;
  colors: string[];
  image_small?: string | null;
  image_normal?: string | null;
  power?: string | null;
  toughness?: string | null;
  loyalty?: string | null;
}

export interface ScenarioCardRef {
  canonical_key: string;
  oracle_id?: string | null;
  scryfall_id?: string | null;
  name: string;
  set_code?: string | null;
  collector_number?: string | null;
  mana_cost?: string | null;
  type_line: string;
  oracle_text: string;
  color_identity: string[];
  power?: string | null;
  toughness?: string | null;
  loyalty?: string | null;
  image_small?: string | null;
  image_normal?: string | null;
  legalities: Record<string, string>;
  faces: ScenarioCardFace[];
}

export interface TokenCharacteristics {
  types: string;
  subtypes: string;
  colors: string[];
  power?: string | null;
  toughness?: string | null;
  keywords_and_text: string;
}

export interface CounterEntry {
  kind: string;
  amount: number;
}

export interface ScenarioObject {
  instance_id: string;
  card_ref?: ScenarioCardRef | null;
  display_name: string;
  is_token: boolean;
  token_characteristics?: TokenCharacteristics | null;
  is_copy: boolean;
  copy_of_instance_id?: string | null;
  is_face_down: boolean;
  face_down_label?: string | null;
  active_face_index: number;
  owner_id: string;
  controller_id: string;
  zone: ScenarioZone;
  zone_order: number;
  tapped: boolean;
  counters: CounterEntry[];
  marked_damage: number;
  power_annotation?: string | null;
  toughness_annotation?: string | null;
  loyalty_annotation?: string | null;
  attached_to_instance_id?: string | null;
  summoning_sick: boolean;
  notes: string;
}

export interface StackTargetRef {
  target_kind: "object" | "player" | "stack_item" | "text" | string;
  target_id?: string | null;
  label: string;
}

export interface ScenarioStackItem {
  stack_item_id: string;
  object_instance_id?: string | null;
  kind: StackItemKind;
  source_name: string;
  controller_id: string;
  text: string;
  targets: StackTargetRef[];
  notes: string;
}

export interface ScenarioAnnotation {
  id: string;
  title: string;
  body: string;
  zone?: ScenarioZone | null;
  object_instance_id?: string | null;
}

export interface ScenarioValidationMetadata {
  last_validated_at?: string | null;
  structural_errors_count: number;
  regulatory_warnings_count: number;
  mode: string;
}

export interface ScenarioV1 {
  id: string;
  schema_version: number;
  name: string;
  description: string;
  format: string;
  profile_id?: string | null;
  is_free_configuration: boolean;
  player_count: number;
  active_player_id: string;
  priority_player_id: string;
  turn_number: number;
  phase: TurnPhase;
  step: TurnStep;
  players: ScenarioPlayerState[];
  objects: ScenarioObject[];
  stack: ScenarioStackItem[];
  annotations: ScenarioAnnotation[];
  validation_metadata: ScenarioValidationMetadata;
  created_at: string;
  updated_at: string;
}

export interface ScenarioLibrarySummary {
  id: string;
  schema_version: number;
  name: string;
  description: string;
  is_preset: boolean;
  player_count: number;
  object_count: number;
  stack_count: number;
  updated_at: string;
}

export interface ScenarioRecord {
  is_preset: boolean;
  scenario: ScenarioV1;
}

export interface ValidationIssue {
  level: "structural_error" | "regulatory_warning" | "free_configuration" | string;
  code: string;
  title: string;
  detail: string;
  rule_ref?: string | null;
  related_object_ids: string[];
  related_player_ids: string[];
}

export interface ScenarioValidationReport {
  is_structurally_valid: boolean;
  mode: string;
  structural_errors: ValidationIssue[];
  regulatory_warnings: ValidationIssue[];
  free_configuration_notes: ValidationIssue[];
  validated_at: string;
}

export interface AnalyzedCardOracle {
  instance_id: string;
  display_name: string;
  card_name: string;
  zone: ScenarioZone;
  owner_name: string;
  controller_name: string;
  mana_cost?: string | null;
  type_line: string;
  oracle_text: string;
  stats_label?: string | null;
  faces: ScenarioCardFace[];
  detected_keywords: string[];
  targeting_clauses: string[];
  triggered_clauses: string[];
  activated_clauses: string[];
  replacement_clauses: string[];
  sba_notes: string[];
  source_label: string;
  classification: string;
}

export interface ClassifiedFinding {
  classification:
    | "verified_oracle_data"
    | "deterministic_rule"
    | "documented_interaction"
    | "hypothesis_to_verify"
    | "unsupported"
    | string;
  title: string;
  detail: string;
  rule_ref?: string | null;
  related_instance_ids: string[];
}

export interface ScenarioAnalysisRequest {
  scenario: ScenarioV1;
  selected_instance_ids: string[];
  offline_only: boolean;
}

export interface ScenarioInteractionReport {
  simulation_disclaimer: string;
  selected_cards: AnalyzedCardOracle[];
  deterministic_rules: ClassifiedFinding[];
  documented_synergies: SynergyResult[];
  hypotheses_to_verify: ClassifiedFinding[];
  unsupported_limitations: ClassifiedFinding[];
  analyzed_at: string;
}

export interface SimulationRequestV1 {
  schema_version: number;
  scenario_id: string;
  format: string;
  profile_id?: string | null;
  player_count: number;
  object_count: number;
  stack_depth: number;
  requested_checks: string[];
}

export interface SimulationCapabilityReport {
  engine_id: string;
  engine_status: string;
  disclaimer: string;
  ready_for_future_handoff: boolean;
  supported_prechecks: string[];
  unsupported_capabilities: string[];
  payload_preview: SimulationRequestV1;
}

export interface CatalogPrintingOption {
  scryfall_id?: string | null;
  oracle_id?: string | null;
  name: string;
  printed_name?: string | null;
  set_code?: string | null;
  collector_number?: string | null;
  lang?: string | null;
  image_small?: string | null;
  image_normal?: string | null;
  source: string;
}

export interface ScenarioSeedEntry {
  name: string;
  commander?: boolean;
  quantity?: number;
}

export interface ScenarioLaunchPayload {
  title?: string;
  sourceLabel?: string;
  commanders: string[];
  cards: ScenarioSeedEntry[];
}
