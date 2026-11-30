export type Destination = "hand" | "battlefield" | "graveyard" | "exile" | "command" | "top" | "bottom";
export type Phase = "untap" | "upkeep" | "draw" | "main" | "combat" | "second_main" | "end" | "cleanup";
export interface Position { x: number; y: number }
export interface DuelEdition {
  set: string;
  number: string;
  lang: string;
  name: string;
  oracle_id: string | null;
  faces: { name: string; image: string | null; oracle: string | null }[];
}

export interface LoyaltyAbilityInfo {
  cost: number;
  text: string;
  requires_target?: boolean;
}

export interface DuelCard {
  id: string;
  owner: string;
  controller: string;
  info: {
    name: string;
    printing: string | null;
    image: string | null;
    oracle: string | null;
    edition?: DuelEdition | null;
    type_line?: string | null;
    power?: string | null;
    toughness?: string | null;
    loyalty?: string | null;
    mana_cost?: string | null;
    loyalty_abilities?: LoyaltyAbilityInfo[];
    static_abilities?: string[];
    rules_supported?: boolean;
    unsupported_reason?: string | null;
  };
  commander: boolean;
  token: boolean;
  zone: Destination | "library" | "stack";
  tapped: boolean;
  rotation: number;
  counters: Record<string, number>;
  attachment: string | null;
  attacking: string | null;
  blocking: string | null;
  blocked?: boolean;
  blockers?: string[];
  damage_marked?: number;
  position?: Position;
  face?: number;
  commander_casts?: number;
  loyalty_activated_turn?: number;
}

export interface DuelStops {
  upkeep: boolean;
  draw: boolean;
  main1: boolean;
  combat: boolean;
  attackers: boolean;
  blockers: boolean;
  main2: boolean;
  end: boolean;
  stack: boolean;
}

export interface ManaPool {
  white: number;
  blue: number;
  black: number;
  red: number;
  green: number;
  colorless: number;
}

export type DecisionKind =
  | "optional_payment"
  | "optional_ability"
  | "target_selection"
  | "choice"
  | "legend_rule_choice"
  | "mode_selection"
  | "order_triggers"
  | "concurrent_replacements_choice";

export interface DecisionOption {
  id: string;
  label: string;
  description?: string | null;
}

export interface PendingDecision {
  id: string;
  player: string;
  title: string;
  description: string;
  kind: DecisionKind;
  options: DecisionOption[];
  source_card?: string | null;
  source_name?: string;
  stack_item_id?: string | null;
  context?: string;
}

export interface Player {
  id: string;
  name: string;
  color: number;
  life: number;
  poison: number;
  ready: boolean;
  kept: boolean;
  conceded: boolean;
  library_count: number;
  hand_count: number;
  roll: number | null;
  auto_pass?: boolean;
  mana_pool?: ManaPool;
}

export interface DuelView {
  revision: number;
  host: string;
  me: string;
  stage: "lobby" | "opening" | "playing" | "finished";
  turn: number;
  active: string | null;
  phase: Phase;
  priority: string | null;
  passes: number;
  resolving: boolean;
  players: Player[];
  battlefield: DuelCard[];
  public_zones: DuelCard[];
  hand: DuelCard[];
  private_library: DuelCard[];
  bottom_due: number;
  stack: { id: string; actor: string; name: string; card: string | null; target: string }[];
  damage: { commander: string; commander_name: string; receiver: string; amount: number }[];
  revealed: DuelCard[];
  events: string[];
  hold_priority?: boolean;
  stops?: DuelStops;
  max_players?: number;
  pending_decision?: PendingDecision | null;
}

export interface Update { snapshot: DuelView | null; connected: string[] }
export interface Joined { room_code: string | null; routes: string[]; host_port: number | null; udp_available: boolean; solo: boolean; bots?: number[]; update: Update }

export type Action =
  | { type: "start" | "mulligan" | "shuffle" | "search" | "close_library" | "untap_all" | "respond" | "pass" | "advance" | "correction" | "concede" | "pass_turn" }
  | { type: "ready"; value: boolean }
  | { type: "keep"; bottom: string[] }
  | { type: "draw" | "mill" | "look" | "reveal_top"; count: number }
  | { type: "scry"; top: string[]; bottom: string[] }
  | { type: "surveil"; to_graveyard: string[]; top: string[] }
  | { type: "reveal_hand" | "rotate" | "arrange"; cards: string[] }
  | { type: "move"; cards: string[]; to: Destination; shuffle: boolean }
  | { type: "place"; cards: string[]; position: Position; pile?: boolean }
  | { type: "flip"; card: string }
  | { type: "tap"; cards: string[]; value: boolean }
  | { type: "counter"; cards: string[]; name: string; delta: number }
  | { type: "attach"; cards: string[]; target: string | null }
  | { type: "give_control"; cards: string[]; player: string }
  | { type: "attack"; cards: string[]; player: string | null }
  | { type: "block"; cards: string[]; attacker: string | null }
  | { type: "token"; name: string; count: number }
  | { type: "cast"; card: string; target: string }
  | { type: "set_max_players"; count: number }
  | { type: "ability"; name: string; target: string }
  | { type: "change_target"; item: string; target: string }
  | { type: "resolve"; to: Destination; countered: boolean }
  | { type: "activate_passage"; card: string }
  | { type: "resolve_passage"; basic_land?: string | null }
  | { type: "activate_mana"; card: string }
  | { type: "life" | "poison"; delta: number }
  | { type: "commander_damage"; commander: string; receiver: string; delta: number; adjust_life: boolean }
  | { type: "roll"; sides: number }
  | { type: "auto_pass"; enabled: boolean }
  | { type: "set_stops"; stops: DuelStops }
  | { type: "hold_priority"; enabled: boolean }
  | { type: "command_zone_choice"; card: string; to_command: boolean }
  | { type: "activate_loyalty"; card: string; ability_index: number; target?: string }
  | { type: "decision_choice"; decision_id: string; choice: string };

export type Card = DuelCard;
export type View = DuelView;

export const seatColors = ["#55dbed", "#c79afb", "#f7c876", "#83e4b3", "#ff9e9e", "#9ab7ff", "#f79cda", "#d1e480"];
export const destinations: Destination[] = ["hand", "battlefield", "graveyard", "exile", "command", "top", "bottom"];
export const cardDragType = "application/x-manateca-duel";

export type Translator = (it: string, en: string) => string;
export type Send = (action: Action) => Promise<boolean>;

export function zoneLabel(zone: Destination, tr: Translator) {
  return {
    hand: tr("Mano", "Hand"), battlefield: tr("Campo", "Battlefield"), graveyard: tr("Cimitero", "Graveyard"),
    exile: tr("Esilio", "Exile"), command: tr("Comando", "Command"), top: tr("Cima", "Top"), bottom: tr("Fondo", "Bottom"),
  }[zone];
}
