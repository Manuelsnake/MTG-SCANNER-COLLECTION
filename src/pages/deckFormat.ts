import type { ScryfallSearchResult } from "../types";
import { commanderIssues, deckCopyLimit, type Deck } from "./deckList.ts";

export const deckFormats = {
  commander: "Commander", standard: "Standard", modern: "Modern", pioneer: "Pioneer",
  pauper: "Pauper", legacy: "Legacy", vintage: "Vintage",
} as const;

export function deckFormatLabel(format?: string | null) {
  return deckFormats[format as keyof typeof deckFormats] ?? format ?? "Formato non impostato";
}

export const deckRulesMaxAge = 24 * 60 * 60 * 1000;
export type CardFormatState = "legal" | "restricted" | "banned" | "not_legal" | "unknown";
export const cardFormatLabels: Record<CardFormatState, string> = {
  legal: "Legale", restricted: "Limitata a una copia", banned: "Bandita",
  not_legal: "Non ammessa nel formato", unknown: "Da verificare",
};

export function checkDeckFormat(deck: Deck, data: ScryfallSearchResult[], fresh: boolean) {
  const format = deck.format ?? "";
  const supported = Object.prototype.hasOwnProperty.call(deckFormats, format);
  const issues: string[] = [];
  const checks: string[] = [];
  const byId = new Map(data.map(card => [card.scryfall_id, card]));
  const byOracle = new Map(data.flatMap(card => card.oracle_id ? [[card.oracle_id, card] as const] : []));
  const byName = new Map(data.flatMap(card => [card.name, card.printed_name].flatMap(name => name
    ? [[name.toLowerCase(), card] as const] : [])));
  const cards = deck.cards.map(entry => {
    const card = entry.oracle_id ? byOracle.get(entry.oracle_id.toLowerCase())
      : entry.scryfall_id ? byId.get(entry.scryfall_id.toLowerCase()) : byName.get(entry.name.trim().toLowerCase());
    const raw = fresh && supported ? card?.legalities?.[format] : undefined;
    let state: CardFormatState = "unknown";
    if (raw === "legal" || raw === "banned" || raw === "not_legal") state = raw;
    if (raw === "restricted" && format === "vintage") state = raw;
    return { entry, card, state };
  });
  const main = deck.cards.reduce((count, entry) => count + (entry.companion || entry.sideboard ? 0 : entry.quantity), 0);
  const sideboard = deck.cards.reduce((count, entry) => count + (entry.companion || entry.sideboard ? entry.quantity : 0), 0);
  const incomplete = supported && main < (format === "commander" ? 100 : 60);
  const unknown = cards.filter(row => row.state === "unknown").length;

  if (format === "commander") {
    const byEntry = new Map(cards.map(({ entry, card }) => [entry, fresh ? card : undefined]));
    issues.push(...commanderIssues(deck.cards, entry => byEntry.get(entry), false));
    if (fresh && cards.some(({ card }) => !Array.isArray(card?.color_identity))) checks.push("Identità di colore non disponibile per tutte le carte.");
  } else if (supported) {
    if (incomplete) issues.push(`Servono almeno 60 carte nel mazzo principale. Presenti ${main}.`);
    if (sideboard > 15) issues.push(`Il sideboard contiene ${sideboard} carte. Il limite è 15, incluso l’eventuale compagno.`);
    if (deck.cards.some(entry => entry.commander)) issues.push("Il formato non prevede comandanti. Sposta le carte nel mazzo principale o nel sideboard.");
  }

  const copies = new Map<string, { name: string; count: number; limit: number }>();
  for (const { entry, card, state } of cards) {
    if (state === "banned" || state === "not_legal") issues.push(`${entry.name} · ${cardFormatLabels[state]}.`);
    if (!card || !supported || !fresh || format === "commander") continue;
    const name = card.name.toLowerCase();
    const limit = state === "restricted" ? 1 : deckCopyLimit(card, 4);
    const previous = copies.get(name);
    copies.set(name, { name: card.name, count: (previous?.count ?? 0) + entry.quantity, limit: Math.min(previous?.limit ?? Infinity, limit) });
  }
  for (const { name, count, limit } of copies.values()) {
    if (count > limit) issues.push(`${name} · ${count} copie tra mazzo e sideboard. Limite ${limit}.`);
  }
  if (deck.cards.some(entry => entry.companion)) checks.push("Verifica a parte i requisiti di costruzione del compagno.");
  return { supported, incomplete, issues, checks, cards, unknown, sideboard,
    ready: supported && fresh && !unknown && !issues.length && !checks.length };
}
