import type { ComponentType, ReactNode } from "react";

export interface FieldMat { preset: string; opacity: string; brightness: string; fit: string; x?: string; y?: string; zoom?: string }
type DeckList = { name: string; text: string };
export type DeckReport = { valid: boolean; unavailable?: boolean; issues: { name: string; quantity?: number; reason: string }[] };
export type RoomCustomization = { close: () => void } & (
  | { kind: "avatar" | "deck" | "mat"; deckId: string; busy: boolean; error?: string; selectDeck: (id: string) => void }
  | { kind: "bot"; name: string; deckId: string; report?: DeckReport; retry: () => void; selectDeck: (id: string) => void }
);
export type BotSlotConfig = { name: string; deckId: string };
export const Battlefield: ComponentType<{ italian: boolean; mats: FieldMat[]; serviceLost: boolean; tokenPileLimit: number;
  avatarId: number;
  room?: { kind: "host" | "guest" | "local"; invitation?: string; lanCode?: string; seats: number;
    decks: { id: string; name: string }[]; deckId: string;
    chooseDeck: (id: string) => Promise<DeckList | undefined>; acceptDeck: (id: string) => void;
    botConfigs: BotSlotConfig[]; updateBots: (next: BotSlotConfig[]) => void;
    botDeckIds: string[]; selectBotDeck: (seat: number, id: string) => void;
    customize: (options: RoomCustomization) => ReactNode };
  onStarted: () => void; onReturn: () => void; onRestart: () => void }>;
export function checkDuelsDeck(list: DeckList, italian: boolean): Promise<DeckReport>;
export function connectDeckCheck(token: string, socketPort: number, serverPort: number): Promise<void>;
export function openCommander(options: {
  token: string;
  socketPort?: number;
  serverPort?: number;
  list?: { name: string; text: string };
  italian: boolean;
  bots: number;
  botConfigs?: BotSlotConfig[];
  chooseDeck?: (id: string) => Promise<DeckList | undefined>;
  player: string;
  avatarId?: number;
  stageLocal?: boolean;
  room?: { kind: "host"; seats: number } | { kind: "guest"; tableId: string; password: string };
  onPreparingMatch: () => void;
}): Promise<{ tableId: string; password: string } | undefined>;
export function closeCommander(preserveTable?: boolean): Promise<void>;
export function stopAmbientSynth(): void;
export function selectNexusPlaymat(id: "classic" | "custom"): void;
export function importNexusImage(kind: "playmat" | "sleeve", file: File): Promise<void>;
export function resetNexusSleeve(): void;
export function importFieldImage(slot: number, file: File): Promise<void>;
export function getFieldImage(slot: number): string | null | undefined;
export function getEffectsVolume(): number;
export function setEffectsVolume(volume: number): void;
export type SleeveId = "classic" | "midnight" | "wood" | "nebula" | "ember" | "custom";
export function selectNexusSleeve(id: SleeveId): void;
export function getNexusSleeve(): { id: string; imageUrl?: string; css?: string; accent?: string; emblem?: string };
export function hasNexusCustomSleeve(): boolean;
export function preparePlayerAvatar(file: File): Promise<string>;
export function savePlayerAvatar(image: string): void;
