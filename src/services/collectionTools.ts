import { invoke } from "@tauri-apps/api/core";
import type { AddScryfallCardInput, ScryfallSearchResult } from "../types";
import type { CardIdentity, Deck, DeckEntry } from "../pages/deckList";

type Lookup = { id?: string; set?: string; number?: string; name?: string; language?: string };
export type LookupResult = ["id" | "printing" | "name" | "cache" | "none", ScryfallSearchResult[]];
export type GameChangers = { cards: CardIdentity[]; fetched_at: number; stale: boolean };
export type ComboPiece = {
  name: string; quantity: number; missing_quantity: number; zones: string[];
  battlefield_state: string; exile_state: string; library_state: string; graveyard_state: string;
  must_be_commander: boolean;
};
export type Combo = {
  id: string; cards: string[]; missing: string[]; effects: string[];
  pieces: ComboPiece[]; description: string; mana_needed: string;
  easy_prerequisites: string; notable_prerequisites: string; notes: string; requirements: string[];
};
export type ComboPage = { included: Combo[]; almost: Combo[]; has_more: boolean };

export type PrintPageFormat = "a4" | "letter";
export type PrintCardSizePreset = "standard63x88" | "snug62x87";
export type PrintSlotRenderMode = "card_image" | "text_playtest";

export interface PrintLangLookupItem {
  name: string;
  oracle_id?: string | null;
}

export interface PrintLangLookupOutcome {
  name: string;
  requested_lang: string;
  found: boolean;
  official_print_missing: boolean;
  card?: ScryfallSearchResult | null;
}

export interface DeckPrintPdfSlot {
  title: string;
  subtitle?: string | null;
  mana_cost?: string | null;
  type_line?: string | null;
  oracle_text?: string | null;
  power_toughness?: string | null;
  face_label?: string | null;
  quantity: number;
  scryfall_id?: string | null;
  image_url?: string | null;
  jpeg_base64?: string | null;
  render_mode: PrintSlotRenderMode;
}

export interface DeckPrintPdfRequest {
  project_title: string;
  page_format: PrintPageFormat;
  card_size: PrintCardSizePreset;
  margin_mm: number;
  gap_mm: number;
  bleed_mm: number;
  crop_marks: boolean;
  show_page_numbers: boolean;
  playtest_footer_text?: string | null;
  output_filename?: string | null;
  return_base64: boolean;
  slots: DeckPrintPdfSlot[];
}

export interface DeckPrintGridMetrics {
  page_width_mm: number;
  page_height_mm: number;
  card_width_mm: number;
  card_height_mm: number;
  cols: number;
  rows: number;
  cards_per_page: number;
  total_cards: number;
  total_pages: number;
}

export interface DeckPrintPdfResponse {
  file_path: string;
  bytes_len: number;
  unique_images_embedded: number;
  text_fallback_slots: number;
  grid: DeckPrintGridMetrics;
  pdf_base64?: string | null;
}

export const collectionTools = {
  resolve({ id = "", set = "", number = "", name = "", language }: Lookup) {
    return invoke<LookupResult>("resolve_collection_card", { id, set, number, name, lang: language || null });
  },
  importCards(receipt: string, cards: AddScryfallCardInput[]) {
    return invoke<number>("save_csv_import", { receipt, cards });
  },
  listDecks: () => invoke<Deck[]>("list_decks"),
  deckCachedCards: (names: string[], printingIds: string[] = [], language?: string) => invoke<ScryfallSearchResult[]>("deck_cached_cards", { names, printingIds, language }),
  deckFormatCards: (cards: DeckEntry[]) => invoke<ScryfallSearchResult[]>("deck_format_cards", { cards }),
  deckFetchCard: (name: string, printingId?: string, language?: string) => invoke<ScryfallSearchResult>("deck_fetch_card", { name, printingId, language }),
  saveDeck: (deck: Deck) => invoke<Deck>("save_deck", { deck }),
  deleteDeck: (id: string) => invoke<boolean>("delete_deck", { id }),
  gameChangers: () => invoke<GameChangers>("commander_game_changers"),
  combos: (cards: DeckEntry[], offset: number) => invoke<ComboPage>("commander_combos", { cards, offset }),
  resolvePrintLangBatch: (items: PrintLangLookupItem[], targetLang: string) =>
    invoke<PrintLangLookupOutcome[]>("deck_print_resolve_lang_batch", { items, targetLang }),
  exportDeckPrintPdf: (request: DeckPrintPdfRequest) =>
    invoke<DeckPrintPdfResponse>("deck_print_export_pdf", { request }),
};
