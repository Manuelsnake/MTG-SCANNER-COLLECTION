import type { ScryfallSearchResult } from "../types";

export interface DeckEntry {
  name: string;
  oracle_id?: string | null;
  quantity: number;
  commander: boolean;
  companion?: boolean;
  sideboard?: boolean;
  scryfall_id?: string;
  finish?: string;
}

export interface Deck {
  id: string;
  name: string;
  cards: DeckEntry[];
  format?: string | null;
  cover?: string | null;
  display_language?: string | null;
}

export type CardIdentity = Pick<DeckEntry, "name" | "oracle_id">;
export const deckLanguages = {
  en: "English", it: "Italiano", fr: "Français", de: "Deutsch", es: "Español", pt: "Português",
  ja: "日本語", ko: "한국어", ru: "Русский", zhs: "简体中文", zht: "繁體中文",
};

export function deckDisplayPrinting(entry: DeckEntry, cards: ScryfallSearchResult[], language: string, physical?: ScryfallSearchResult) {
  const oracleId = entry.oracle_id ?? physical?.oracle_id;
  const matches = cards.filter((card) => (oracleId && card.oracle_id
    ? card.oracle_id === oracleId : key(card.name) === key(entry.name) || key(card.printed_name ?? "") === key(entry.name)));
  return matches.find((card) => card.lang === language && card.set_code === physical?.set_code && card.collector_number === physical?.collector_number)
    ?? matches.find((card) => card.lang === language)
    ?? physical
    ?? matches.find((card) => card.lang === "en")
    ?? matches[0];
}
const key = (name: string) => name.trim().toLowerCase();

export function deckCoverEntry(deck: Deck) {
  return deck.cards.find((card) => key(card.name) === key(deck.cover ?? ""))
    ?? deck.cards.find((card) => card.commander);
}

export function chooseDeckCommander(cards: DeckEntry[], index: number, partner = false): DeckEntry[] {
  if (!cards[index]) return cards;
  if (partner && cards.filter((entry, i) => entry.commander && i !== index).length >= 2) return cards;
  const next: DeckEntry[] = [];
  cards.forEach((entry, i) => {
    if (i === index) {
      if (entry.quantity > 1) next.push({ ...entry, quantity: entry.quantity - 1, commander: false, companion: false });
      next.push({ ...entry, quantity: 1, commander: true, companion: false, sideboard: false });
    } else next.push(partner ? entry : { ...entry, commander: false });
  });
  return next.reduce((merged, entry) => addDeckEntry(merged, entry), [] as DeckEntry[]);
}

export function deckStacks(groups: [string, number[]][], chunkSize: number) {
  return groups.flatMap(([name, indexes]) => Array.from({ length: Math.ceil(indexes.length / chunkSize) }, (_, i) => ({
    name, indexes: indexes.slice(i * chunkSize, (i + 1) * chunkSize), part: i + 1, parts: Math.ceil(indexes.length / chunkSize),
  })));
}

export function addDeckEntry(cards: DeckEntry[], card: DeckEntry): DeckEntry[] {
  const index = cards.findIndex((existing) => existing.commander === card.commander && Boolean(existing.companion) === Boolean(card.companion) &&
    Boolean(existing.sideboard) === Boolean(card.sideboard) &&
    existing.scryfall_id === card.scryfall_id && existing.finish === card.finish &&
    (existing.oracle_id && card.oracle_id ? existing.oracle_id === card.oracle_id : key(existing.name) === key(card.name)));
  if (index === -1) return [...cards, card];
  return cards.map((existing, i) => i === index ? {
    ...existing, oracle_id: existing.oracle_id ?? card.oracle_id,
    quantity: existing.commander || existing.companion ? 1 : Math.min(999, existing.quantity + card.quantity),
  } : existing);
}

export const deckTypes = {
  Creature: "Creature", Instant: "Istantanei", Sorcery: "Stregonerie",
  Artifact: "Artefatti", Enchantment: "Incantesimi", Planeswalker: "Planeswalker", Land: "Terre",
} as const;
export type DeckGrouping = "type" | "mana" | "color" | "rarity" | "set";

export function deckGroup(entry: DeckEntry, card: ScryfallSearchResult | undefined, grouping: DeckGrouping) {
  if (entry.commander) return "Comandante";
  if (entry.companion) return "Compagno";
  if (entry.sideboard) return "Sideboard";
  if (grouping === "mana") return card?.cmc == null ? "Mana sconosciuto" : `Mana ${card.cmc >= 7 ? "7+" : Math.floor(card.cmc)}`;
  if (grouping === "color") return !card ? "Colore sconosciuto" : card.colors.length ? card.colors.join("") : "Incolore";
  if (grouping === "set") return card?.set_name || "Espansione sconosciuta";
  if (grouping === "rarity") {
    const labels: Record<string, string> = { common: "Comune", uncommon: "Non comune", rare: "Rara", mythic: "Mitica", special: "Speciale", bonus: "Bonus" };
    return labels[card?.rarity ?? ""] ?? "Rarità sconosciuta";
  }
  const frontType = card?.type_line?.split(" // ", 1)[0];
  const type = (Object.keys(deckTypes) as (keyof typeof deckTypes)[]).find((name) => frontType?.includes(name));
  return type ? deckTypes[type] : "Altro";
}

export function swapDeckPrinting(entry: DeckEntry, printing: ScryfallSearchResult, finish?: string): DeckEntry {
  return { ...entry, scryfall_id: printing.scryfall_id, finish: finish ?? printing.finishes?.[0] ?? "nonfoil" };
}

export function deckPrice(cards: DeckEntry[], lookup: (entry: DeckEntry) => ScryfallSearchResult | undefined) {
  let total = 0;
  const unpriced: string[] = [];
  for (const entry of cards) {
    const card = lookup(entry);
    const price = entry.finish === "foil" ? card?.price_eur_foil
      : entry.finish === "etched" ? null : card?.price_eur;
    if (price == null) unpriced.push(entry.name);
    else total += price * entry.quantity;
  }
  return { total, unpriced };
}

export function commanderIssues(cards: DeckEntry[], lookup: (entry: DeckEntry) => ScryfallSearchResult | undefined, checkCardLegality = true) {
  const issues: string[] = [];
  const leaders = cards.filter((card) => card.commander);
  const companions = cards.filter((card) => card.companion);
  const size = cards.reduce((total, card) => total + (card.companion || card.sideboard ? 0 : card.quantity), 0);
  if (size !== 100) issues.push(`Servono 100 carte incluso il comandante. Presenti ${size}.`);
  if (!leaders.length) issues.push("Scegli un comandante.");
  if (leaders.length > 2) issues.push("Il mazzo ha più di due comandanti.");
  if (leaders.some((entry) => entry.quantity !== 1)) issues.push("Ogni comandante deve essere presente in una sola copia.");
  if (cards.some((entry) => entry.sideboard)) issues.push("Commander non prevede un sideboard.");
  if (companions.length > 1 || companions.some((entry) => entry.quantity !== 1)) issues.push("Puoi designare un solo compagno.");
  const leaderCards = leaders.map(lookup);
  if (leaders.length === 2 && leaderCards.every(Boolean)) {
    const [a, b] = leaderCards as ScryfallSearchResult[];
    const text = (card: ScryfallSearchResult) => deckOracleText(card).toLowerCase();
    const both = (pattern: RegExp) => pattern.test(text(a)) && pattern.test(text(b));
    const pairing = (leader: ScryfallSearchResult, partner: ScryfallSearchResult) =>
      text(leader).includes(`partner with ${partner.name.toLowerCase()}`)
      || (text(leader).includes("choose a background") && partner.type_line?.includes("Background"))
      || (text(leader).includes("doctor's companion") && partner.type_line?.includes("Time Lord Doctor"));
    if (!both(/^partner(?:[^\S\n]*\(|$)/m) && !both(/^friends forever/m)
      && !both(/^partner—survivors\b/m) && !pairing(a, b) && !pairing(b, a)) {
      issues.push("Verifica che la coppia di comandanti possa essere usata insieme.");
    }
  }
  const identity = new Set(leaderCards.flatMap((card) => card?.color_identity ?? []));
  const hasIdentity = leaders.length > 0 && leaderCards.every((card) => Array.isArray(card?.color_identity));
  const counts = new Map<string, number>();
  for (const entry of cards) {
    if (!entry.companion && !entry.sideboard) {
      const name = key(lookup(entry)?.name ?? entry.name);
      counts.set(name, (counts.get(name) ?? 0) + entry.quantity);
    }
  }
  const checkedNames = new Set<string>();
  for (const entry of cards) {
    const card = lookup(entry);
    if (!card) continue;
    const frontType = card.type_line?.split(" // ", 1)[0] ?? "";
    if (entry.commander && !/\bLegendary\b.*\bCreature\b/.test(frontType.split(" — ", 1)[0])
      && !/can be your commander/i.test((Array.isArray(card.card_faces) ? card.card_faces[0]?.oracle_text : undefined) ?? deckOracleText(card))
      && !(leaders.length === 2 && frontType.includes("Background"))) {
      issues.push(`${entry.name} · verifica l’idoneità come comandante.`);
    }
    if (entry.companion && !/^Companion\b/im.test(deckOracleText(card))) {
      issues.push(`${entry.name} · non risulta avere l’abilità Companion.`);
    }
    if (checkCardLegality && card.legalities?.commander === "banned") {
      issues.push(`${entry.name} · carta bandita in Commander.`);
    } else if (checkCardLegality && card.legalities?.commander === "not_legal") {
      issues.push(`${entry.name} · non legale in Commander.`);
    }
    if (hasIdentity && card.color_identity?.some((color) => !identity.has(color))) {
      issues.push(`${entry.name} · fuori dall’identità di colore del comandante.`);
    }
    const name = key(card.name ?? entry.name);
    if (!checkedNames.has(name) && (counts.get(name) ?? 0) > deckCopyLimit(card, 1)) {
      issues.push(`${entry.name} · troppe copie per la regola singleton.`);
    }
    checkedNames.add(name);
  }
  return issues;
}

function deckOracleText(card: ScryfallSearchResult) {
  return card.oracle_text ?? (Array.isArray(card.card_faces) ? card.card_faces.map((face) => face.oracle_text).filter(Boolean).join("\n") : "");
}

export function deckCopyLimit(card: ScryfallSearchResult, standardLimit: number) {
  const rules = deckOracleText(card);
  if (/^Basic\b/.test(card.type_line ?? "") || /^A deck can have any number of cards named /im.test(rules)) return Infinity;
  const exception = /^A deck can have up to (seven|nine|\d+) cards named /im.exec(rules)?.[1]?.toLowerCase();
  return exception === "seven" ? 7 : exception === "nine" ? 9 : Number(exception ?? standardLimit);
}

export function deckOwnership(cards: DeckEntry[], inventory: { card_name: string; quantity: number }[]) {
  const available = new Map<string, number>();
  for (const item of inventory) available.set(key(item.card_name), (available.get(key(item.card_name)) ?? 0) + item.quantity);
  const rows: { owned: number; missing: number }[] = [];
  const order = cards.map((_, i) => i).sort((a, b) => Number(cards[b].commander) - Number(cards[a].commander));
  for (const index of order) {
    const card = cards[index];
    const name = key(card.name);
    const owned = Math.min(card.quantity, available.get(name) ?? 0);
    rows[index] = { owned, missing: card.quantity - owned };
    available.set(name, (available.get(name) ?? 0) - owned);
  }
  return rows;
}

export function estimateBracket(cards: CardIdentity[], changers: CardIdentity[]) {
  const ids = new Map(changers.filter((card) => card.oracle_id).map((card) => [card.oracle_id, card]));
  const names = new Map(changers.map((card) => [key(card.name), card]));
  const matches = new Set<string>();
  for (const card of cards) {
    const match = (card.oracle_id ? ids.get(card.oracle_id) : undefined) ?? names.get(key(card.name));
    if (match) matches.add(match.name);
  }
  const count = matches.size;
  return { count, matches: [...matches].sort(), bracket: count === 0 ? "1–2" : count <= 3 ? "3" : "4–5" };
}

export function parseDeckList(text: string) {
  let cards: DeckEntry[] = [];
  const errors: string[] = [];
  let section: "commander" | "companion" | "main" | "sideboard" | "unsupported" = "main";
  for (const [index, raw] of text.split(/\r\n|\n|\r/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const heading = line.replace(/^\/\/\s*/, "").replace(/:$/, "").toLowerCase();
    if (["commander", "commanders", "comandante", "comandanti"].includes(heading)) {
      section = "commander"; continue;
    }
    if (["deck", "main", "mainboard", "mazzo"].includes(heading)) {
      section = "main"; continue;
    }
    if (["companion", "compagno"].includes(heading)) {
      section = "companion"; continue;
    }
    if (["sideboard", "riserva"].includes(heading)) {
      section = "sideboard"; continue;
    }
    if (["maybeboard", "considering"].includes(heading)) {
      section = "unsupported"; continue;
    }
    if (line.startsWith("//") || line.startsWith("#")) continue;
    if (section === "unsupported") {
      errors.push(`Riga ${index + 1} · sezione non supportata (${line})`);
      continue;
    }
    const match = /^(\d+)\s*x?\s+(.+)$/i.exec(line);
    const quantity = match ? Number(match[1]) : 1;
    const name = (match?.[2] ?? line).replace(/\s+\([A-Za-z0-9]{2,7}\)\s+\S+(?:\s+\*F\*)?$/i, "").trim();
    if (!name || name.length > 160 || quantity < 1 || quantity > 999 || ((section === "commander" || section === "companion") && quantity !== 1)) {
      errors.push(`Riga ${index + 1} · carta o quantità non valida`);
      continue;
    }
    cards = addDeckEntry(cards, { name, quantity, commander: section === "commander",
      companion: section === "companion" || undefined, ...(section === "sideboard" ? { sideboard: true } : {}) });
  }
  if (!cards.length) errors.push("Inserisci almeno una carta");
  if (cards.length > 500) errors.push("Limite di 500 voci per mazzo");
  return { cards, errors };
}

export function exportDeckList(cards: DeckEntry[]) {
  const sections = [
    { name: "Commander", cards: cards.filter((card) => card.commander) },
    { name: "Companion", cards: cards.filter((card) => card.companion) },
    { name: "Deck", cards: cards.filter((card) => !card.commander && !card.companion && !card.sideboard) },
    { name: "Sideboard", cards: cards.filter((card) => card.sideboard) },
  ];
  return sections.filter((section) => section.cards.length)
    .map((section) => [section.name, ...section.cards.map((card) => `${card.quantity} ${card.name}`)].join("\n"))
    .join("\n\n");
}
