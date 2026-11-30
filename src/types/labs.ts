export type LabsSubtab = "grimorio" | "forgia" | "laboratorio";

export type GrimorioMode =
  | "collection"
  | "deck"
  | "commander"
  | "documented_combos"
  | "selected_cards"
  | "discover";

export type VerificationTier =
  | "documented_combo"
  | "deterministic_synergy"
  | "mechanical_affinity"
  | "heuristic_synergy";

export type InteractionKind =
  | "simple_synergy"
  | "value_engine"
  | "finite_combo"
  | "infinite_combo"
  | "win_condition";

export interface DeckUsageRef {
  deck_id: string;
  deck_name: string;
  quantity: number;
  is_commander: boolean;
}

export interface AssignmentBreakdown {
  assignment_id: string;
  inventory_item_id: string;
  assignment_type: string;
  recipient: string;
  destination?: string | null;
  active_quantity: number;
  set_code: string;
  collector_number: string;
}

export interface PrintingStock {
  inventory_item_id: string;
  printing_id: string;
  scryfall_id?: string | null;
  set_code: string;
  collector_number: string;
  language: string;
  finish: string;
  condition: string;
  owned_physical: number;
  assigned_or_loaned: number;
  physically_available: number;
}

export interface CardAvailabilitySummary {
  canonical_key: string;
  oracle_id?: string | null;
  card_name: string;
  owned_physical: number;
  assigned_or_loaned: number;
  physically_available: number;
  requested_by_decks: number;
  requested_in_other_decks: number;
  conflict_shortage_vs_physical: number;
  status: string;
  deck_usages: DeckUsageRef[];
  assignments: AssignmentBreakdown[];
  printings: PrintingStock[];
}

export interface AvailabilitySnapshot {
  cards: CardAvailabilitySummary[];
  total_owned_copies: number;
  total_assigned_copies: number;
  total_physically_available: number;
  total_deck_requests: number;
  generated_at: string;
}

export interface CatalogFace {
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

export interface CatalogCard {
  canonical_key: string;
  oracle_id?: string | null;
  scryfall_id?: string | null;
  name: string;
  printed_name?: string | null;
  mana_cost?: string | null;
  cmc?: number | null;
  type_line: string;
  oracle_text: string;
  colors: string[];
  color_identity: string[];
  rarity?: string | null;
  set_code?: string | null;
  collector_number?: string | null;
  legalities: Record<string, string>;
  image_small?: string | null;
  image_normal?: string | null;
  edhrec_rank?: number | null;
  power?: string | null;
  toughness?: string | null;
  loyalty?: string | null;
  faces: CatalogFace[];
  source: string;
}

export interface ForgeProfileRules {
  maxGameChangers?: number | null;
  allowMassLandDestruction: boolean;
  allowExtraTurnChains: boolean;
  allowEarlyTwoCardInfinite: boolean;
  allowInfiniteCombos: boolean;
  allowOppressiveLocks: boolean;
  minExpectedWinTurn?: number | null;
  onlyCommonsUncommons: boolean;
  onlyBasicLandsWithExceptions: string[];
  notes: string;
}

export interface ForgeProfile {
  id: string;
  name: string;
  bracket: number;
  is_house_rule: boolean;
  is_builtin: boolean;
  rules: ForgeProfileRules;
}

export interface BracketWarning {
  severity: "banned" | "bracket" | "house_rule" | "game_changer" | string;
  title: string;
  detail: string;
}

export interface SynergyPieceStatus {
  name: string;
  oracle_id?: string | null;
  printed_name?: string | null;
  scryfall_id?: string | null;
  set_code?: string | null;
  collector_number?: string | null;
  image_small?: string | null;
  image_normal?: string | null;
  mana_cost?: string | null;
  type_line?: string | null;
  price_eur_cents?: number | null;
  required_quantity: number;
  owned_physical: number;
  assigned_or_loaned: number;
  physically_available: number;
  requested_by_decks: number;
  requested_in_other_decks: number;
  in_target_deck: boolean;
  is_commander: boolean;
  availability_tag: "available_owned" | "owned_elsewhere" | "loaned_out" | "missing" | string;
  zones: string[];
  battlefield_state: string;
  exile_state: string;
  library_state: string;
  graveyard_state: string;
  must_be_commander: boolean;
  deck_usages: DeckUsageRef[];
}

export interface SynergyResult {
  id: string;
  title: string;
  verification_tier: VerificationTier;
  verification_label: string;
  interaction_kind: InteractionKind;
  source_label: string;
  source_url?: string | null;
  cached_from_offline: boolean;
  cards: SynergyPieceStatus[];
  color_identity: string[];
  effects: string[];
  steps: string[];
  prerequisites: string[];
  mana_needed: string;
  requirements: string[];
  notes: string;
  original_effects_en?: string[];
  original_steps_en?: string[];
  original_prerequisites_en?: string[];
  has_assisted_translation?: boolean;
  all_pieces_owned: boolean;
  all_pieces_physically_available: boolean;
  missing_piece_names: string[];
  loaned_or_conflicted_pieces: string[];
  involves_game_changer: boolean;
  is_early_two_card_infinite: boolean;
  banned_pieces: string[];
  bracket_warnings: BracketWarning[];
  score: number;
}

export interface GrimorioRequest {
  mode: GrimorioMode;
  deck_id?: string | null;
  deck_name?: string | null;
  commander_names: string[];
  card_names: string[];
  query?: string | null;
  only_owned: boolean;
  only_physically_available: boolean;
  include_documented?: boolean;
  include_deterministic?: boolean;
  include_heuristic?: boolean;
  color_identity_max?: string[] | null;
  format?: string | null;
  bracket_profile_id?: string | null;
  offline_only: boolean;
  limit?: number;
}

export interface GrimorioTelemetry {
  elapsed_ms: number;
  seed_cards_count: number;
  catalog_cards_inspected: number;
  spellbook_status: string;
  cache_hit: boolean;
  total_documented: number;
  total_deterministic: number;
  total_heuristic: number;
}

export interface GrimorioResponse {
  mode: GrimorioMode;
  scope_label: string;
  results: SynergyResult[];
  telemetry: GrimorioTelemetry;
  warnings: string[];
}

export interface SynergyBookmark {
  id: string;
  title: string;
  verification_tier: VerificationTier;
  interaction_kind: InteractionKind;
  source_label: string;
  source_url?: string | null;
  cards: string[];
  notes?: string | null;
  payload: SynergyResult;
  created_at: string;
  updated_at: string;
}

export interface LabsLaunchIntent {
  subtab: LabsSubtab;
  mode?: GrimorioMode;
  deckId?: string;
  deckName?: string;
  commanderName?: string;
  selectedCards?: string[];
  scenarioSeed?: {
    title?: string;
    sourceLabel?: string;
    commanders: string[];
    cards: { name: string; commander?: boolean; quantity?: number }[];
  };
  nonce: number;
}
