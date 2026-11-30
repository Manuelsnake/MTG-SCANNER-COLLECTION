import type { DuelCard, DuelView, Player, Send } from "../types";

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

export type SectorQuadrant = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export interface SectorTheme {
  id: string;
  name: string;
  colorName: string;
  primaryColor: string;
  borderColor: string;
  glowColor: string;
  accentBg: string;
  headerBorder: string;
}

export interface CompactCardData {
  id: string;
  name: string;
  typeLine?: string | null;
  manaCost?: string | null;
  oracleText?: string | null;
  imageUrl?: string | null;
  power?: string | null;
  toughness?: string | null;
  loyalty?: string | null;
  tapped: boolean;
  counters: Record<string, number>;
  attacking?: boolean;
  blocking?: boolean;
  blocked?: boolean;
  highlighted?: boolean;
  stackCount?: number;
  zone?: string | null;
  rawCard?: DuelCard;
}

export interface CardVisualPosition {
  x: number;
  y: number;
  zIndex?: number;
}

export interface PlayerSectorData {
  quadrant: SectorQuadrant;
  player: Player;
  isLocal: boolean;
  isActive: boolean;
  hasPriority: boolean;
  theme: SectorTheme;
  commanderCard?: CompactCardData | null;
  libraryCount: number;
  graveyardCount: number;
  exileCount: number;
  creatures: CompactCardData[];
  support: CompactCardData[];
  lands: CompactCardData[];
  battlefieldCards?: CompactCardData[];
}

export interface CommanderTable2DProps {
  view: DuelView;
  send: Send;
  locked: boolean;
  connected: Set<string>;
  it: boolean;
  roomCode: string;
  isSolo: boolean;
  isBotMatch: boolean;
  onSwitchSeat?: (playerId: string) => void;
  onToggleViewMode?: () => void;
  onRestart?: () => void;
  onLeave?: () => void;
  defaultFixtureMode?: boolean;
}
