import type { DeckUsageRef, SynergyResult } from "./labs";

export type ForgeBuildMode = "owned_only" | "design_new";

export type ForgeAvailabilityPolicy =
  | "physically_free_only"
  | "owned_include_loaned"
  | "owned_avoid_other_decks";

export type ForgeVariantKind = "synergic" | "balanced" | "original";

export interface ForgeCommanderSuggestRequest {
  mode: ForgeBuildMode;
  availability_policy: ForgeAvailabilityPolicy;
  profile_id?: string | null;
  color_filter?: string[] | null;
  preferred_strategy?: string | null;
  limit?: number | null;
  budget_eur_cents?: number | null;
  max_card_price_eur_cents?: number | null;
  include_unowned_commanders?: boolean;
}

export interface ForgePartnerOption {
  name: string;
  color_identity: string[];
  owned_physical: number;
  physically_available: number;
  pair_reason: string;
}

export interface ForgeCommanderSuggestion {
  name: string;
  oracle_id?: string | null;
  type_line: string;
  mana_cost?: string | null;
  color_identity: string[];
  rarity?: string | null;
  owned_physical: number;
  assigned_or_loaned: number;
  physically_available: number;
  requested_by_decks: number;
  support_pool_size: number;
  synergistic_support_count: number;
  detected_strategies: string[];
  role_highlights: string[];
  partner_options: ForgePartnerOption[];
  profile_compatible: boolean;
  profile_notes: string[];
  summary_reason: string;
  is_owned?: boolean;
  primary_strategy?: string;
  estimated_missing_cost_eur_cents?: number | null;
  image_normal?: string | null;
}

export interface ForgeGenerateRequest {
  commanders: string[];
  mode: ForgeBuildMode;
  availability_policy: ForgeAvailabilityPolicy;
  profile_id?: string | null;
  preferred_strategy?: string | null;
  secondary_strategy?: string | null;
  target_deck_size?: number | null;
  offline_only: boolean;
  seed?: number | null;
  budget_eur_cents?: number | null;
  max_card_price_eur_cents?: number | null;
  auto_complete_basic_lands?: boolean;
  allow_unpriced_missing_cards?: boolean;
}

export interface ForgeCardEntry {
  name: string;
  oracle_id?: string | null;
  scryfall_id?: string | null;
  set_code?: string | null;
  collector_number?: string | null;
  quantity: number;
  is_commander: boolean;
  cmc: number;
  mana_cost?: string | null;
  type_line: string;
  color_identity: string[];
  rarity?: string | null;
  roles: string[];
  heuristic_roles: string[];
  role_bucket: string;
  selection_reason: string;
  owned_physical: number;
  assigned_or_loaned: number;
  physically_available: number;
  requested_by_decks: number;
  deck_usages: DeckUsageRef[];
  missing_quantity: number;
  availability_status:
    | "physically_free"
    | "owned_loaned"
    | "owned_in_other_deck"
    | "missing"
    | "missing_basic_standard"
    | string;
  price_eur_cents?: number | null;
  price_updated_at?: string | null;
  is_standard_basic_addition?: boolean;
  is_game_changer: boolean;
}

export interface ManaCurveBucket {
  label: string;
  count: number;
}

export interface ForgeDeckStats {
  total_cards: number;
  nonland_cards: number;
  land_cards: number;
  avg_cmc_nonland: number;
  owned_cards_count: number;
  physically_available_cards_count: number;
  loaned_used_count: number;
  in_other_decks_used_count: number;
  missing_cards_count: number;
  missing_known_cost_eur_cents: number;
  missing_priced_entries: number;
  missing_unpriced_entries: number;
  budget_limit_eur_cents?: number | null;
  max_single_card_eur_cents?: number | null;
  budget_compliant?: boolean;
  budget_partial_unpriced?: boolean;
  price_updated_at?: string | null;
  mana_curve: ManaCurveBucket[];
  color_pips: Record<string, number>;
  mana_sources_by_color: Record<string, number>;
  type_counts: Record<string, number>;
  role_counts: Record<string, number>;
}

export interface DeckValidationReport {
  is_commander_legal: boolean;
  meets_house_profile: boolean;
  deck_size: number;
  color_identity: string[];
  game_changers_count: number;
  game_changers: string[];
  estimated_bracket: string;
  official_errors: string[];
  warnings: string[];
  house_rule_violations: string[];
  unverified: string[];
}

export interface ForgeProposal {
  id: string;
  variant_kind: ForgeVariantKind;
  variant_label: string;
  title: string;
  differentiation_summary: string;
  commanders: string[];
  primary_strategy: string;
  secondary_strategies: string[];
  is_complete: boolean;
  missing_slots: number;
  incompleteness_reasons: string[];
  cards: ForgeCardEntry[];
  stats: ForgeDeckStats;
  synergies: SynergyResult[];
  validation: DeckValidationReport;
  static_unverified_notices: string[];
  profile_id: string;
  profile_name: string;
}

export interface ForgePoolReport {
  total_catalog_candidates: number;
  legal_usable_nonlands: number;
  legal_usable_lands: number;
  excluded_color_identity: number;
  excluded_banned: number;
  excluded_unavailable_or_loaned: number;
  excluded_profile_rules: number;
  elapsed_ms: number;
}

export interface ForgeGenerateResponse {
  proposals: ForgeProposal[];
  pool_report: ForgePoolReport;
  rules_citation: string;
  warnings: string[];
}

export interface DeckCheckInputCard {
  name: string;
  oracle_id?: string | null;
  quantity: number;
  commander?: boolean;
  companion?: boolean;
  sideboard?: boolean;
}

export interface ForgeEvaluateRequest {
  deck_name?: string | null;
  commanders: string[];
  entries: DeckCheckInputCard[];
  mode: ForgeBuildMode;
  availability_policy: ForgeAvailabilityPolicy;
  profile_id?: string | null;
  preferred_strategy?: string | null;
  budget_eur_cents?: number | null;
  max_card_price_eur_cents?: number | null;
}
