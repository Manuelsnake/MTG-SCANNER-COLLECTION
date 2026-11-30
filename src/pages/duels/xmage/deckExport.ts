import type { Deck, DeckEntry } from "../../deckList";
import type { ScryfallSearchResult } from "../../../types";
import { collectionTools } from "../../../services/collectionTools.ts";

export async function readNexusDeck(deck: Deck) {
  if (deck.cards.some(entry => entry.sideboard)) {
    throw new Error("Commander non prevede un sideboard / Commander does not allow a sideboard");
  }
  const cached = await collectionTools.deckCachedCards(
    deck.cards.map(entry => entry.name),
    deck.cards.flatMap(entry => entry.scryfall_id ? [entry.scryfall_id] : []),
    "en",
  );
  return { name: deck.name, text: nexusDeckText(deck, cached) };
}

function key(value: string | null | undefined) {
  return value?.trim().toLowerCase();
}

/**
 * Known traditional split cards in MTG (two spell faces on a single card frame, neither is a permanent).
 * In XMage 1.4.63, genuine split cards use the full "Left // Right" format.
 */
const KNOWN_SPLIT_CARDS = new Set([
  "fire // ice", "wear // tear", "life // death", "order // chaos", "stand // deliver",
  "spite // malice", "rough // tumble", "dead // gone", "crime // punishment", "boom // bust",
  "hit // run", "bound // determined", "hide // seek", "research // development", "dusk // dawn",
  "spring // mind", "destined // lead", "never // return", "insult // injury", "mouth // feed",
  "start // finish", "cut // ribbons", "heaven // earth", "appeal // authority", "leave // chance",
  "reason // believe", "driven // despair", "claim // fame", "refuse // cooperate", "farm // market",
  "consign // oblivion", "expansion // explosion", "discovery // dispersal", "status // statue",
  "find // finality", "response // resurgence", "connive // concoct", "assault // battery",
  "wax // wane", "pure // simple", "night // day", "odds // ends", "turn // burn", "far // away",
  "give // take", "toil // trouble", "flesh // blood", "alive // well", "armed // dangerous",
  "down // dirty", "beck // call", "profit // loss", "ready // willing", "protect // serve",
  "catch // release", "collision // colossus", "carnival // carnage", "bedeck // bedazzle",
  "consecrate // consume", "repudiate // replicate", "thrash // threat", "depose // deploy",
  "revival // revenge",
]);

/**
 * Normalizes card names for XMage 1.4.63:
 * - DFC / MDFC / Transform / Meld / Flip / Adventure cards are exported using ONLY the front-face name.
 * - Genuine Split cards (e.g. Fire // Ice) retain their standard dual name.
 */
export function normalizeCardNameForXmage(
  rawName: string,
  typeLine?: string | null,
  layout?: string | null,
): string {
  const cleanName = rawName.replace(/[\r\n]+/g, " ").trim();
  if (!cleanName.includes(" // ")) {
    return cleanName;
  }

  const lower = cleanName.toLowerCase();

  // 1. Explicit layout flag
  if (layout === "split") {
    return cleanName;
  }
  if (
    layout === "transform" ||
    layout === "modal_dfc" ||
    layout === "adventure" ||
    layout === "flip" ||
    layout === "meld" ||
    layout === "reversible_card"
  ) {
    return cleanName.split(" // ")[0].trim();
  }

  // 2. Known traditional split cards catalog
  if (KNOWN_SPLIT_CARDS.has(lower)) {
    return cleanName;
  }

  // 3. Inspect type line: Adventures and Permanents (Land, Creature, Artifact, etc.) are front-face only
  if (typeLine) {
    const tlLower = typeLine.toLowerCase();
    if (tlLower.includes("adventure")) {
      return cleanName.split(" // ")[0].trim();
    }
    const permanentMarkers = [
      "land", "terra", "creature", "creatura", "planeswalker",
      "battle", "battaglia", "artifact", "artefatto", "enchantment", "incantesimo"
    ];
    if (permanentMarkers.some(p => tlLower.includes(p))) {
      return cleanName.split(" // ")[0].trim();
    }
    // If both faces are Instant/Sorcery, preserve split format
    if (
      (tlLower.includes("instant") || tlLower.includes("sorcery") || tlLower.includes("istantaneo") || tlLower.includes("stregoneria"))
      && !tlLower.includes("creature") && !tlLower.includes("land")
    ) {
      return cleanName;
    }
  }

  // 4. Default: DFC / Adventure cards use the front face name in XMage 1.4.63
  return cleanName.split(" // ")[0].trim();
}

export function nexusDeckText(deck: Deck, cached: ScryfallSearchResult[]) {
  function line(entry: DeckEntry) {
    const printing = cached.find((row) => entry.scryfall_id && row.scryfall_id === entry.scryfall_id);
    const identity = printing ?? cached.find((row) =>
      entry.oracle_id && row.oracle_id
        ? row.oracle_id === entry.oracle_id
        : key(row.name) === key(entry.name) || key(row.printed_name) === key(entry.name),
    );
    const rawName = (identity?.name ?? entry.name).replace(/[\r\n]+/g, " ").trim();
    const typeLine = identity?.type_line ?? null;
    const layout = (identity as { layout?: string } | undefined)?.layout ?? null;
    const name = normalizeCardNameForXmage(rawName, typeLine, layout);

    const set = printing?.set_code;
    const number = printing?.collector_number;
    const suffix = set && number && /^[a-z0-9]+$/i.test(set) && /^\S+$/.test(number)
      ? ` (${set.toUpperCase()}) ${number}`
      : "";
    return `${entry.quantity} ${name}${suffix}`;
  }

  const commander = deck.cards.filter((entry) => entry.commander);
  const main = deck.cards.filter((entry) => !entry.commander && !entry.companion);
  const companion = deck.cards.filter((entry) => !entry.commander && entry.companion);
  // Nexus reads the companion section as sideboard and resolves printings by name when omitted.
  return ["Commander", ...commander.map(line), "Deck", ...main.map(line),
    ...(companion.length ? ["Companion", ...companion.map(line)] : []),
  ].join("\n");
}
