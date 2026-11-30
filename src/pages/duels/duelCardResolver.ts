import { collectionTools } from "../../services/collectionTools";
import type { DeckEntry } from "../deckList";
import type { ScryfallSearchResult } from "../../types";
import { duelEdition, safeDuelImage, scryfallNamedFallback } from "./artwork";
import type { DuelEdition } from "./types";

export interface ResolvedSetupCard {
  name: string;
  printing: string | null;
  image: string | null;
  edition: DuelEdition | null;
  oracle: string | null;
  type_line: string | null;
  power: string | null;
  toughness: string | null;
  mana_cost: string | null;
  copies: number;
  commander: boolean;
}

const memoryCardCache = new Map<string, ScryfallSearchResult>();

/**
 * On-demand fetch for a single card by name, with memory caching and language/English fallback.
 */
export async function fetchCardByName(
  name: string,
  printingId?: string | null,
  language?: string
): Promise<ScryfallSearchResult | null> {
  const cleanName = name?.trim();
  if (!cleanName) return null;

  const cacheKey = `${cleanName.toLowerCase()}|${printingId || ""}|${language || "en"}`;
  if (memoryCardCache.has(cacheKey)) {
    return memoryCardCache.get(cacheKey)!;
  }

  try {
    const card = await collectionTools.deckFetchCard(
      cleanName,
      printingId || undefined,
      language || undefined
    );
    if (card) {
      memoryCardCache.set(cacheKey, card);
      // Also cache under clean name
      memoryCardCache.set(cleanName.toLowerCase(), card);
      return card;
    }
  } catch (err) {
    // If localized fetch failed, retry once with English fallback
    if (language && language !== "en") {
      try {
        const enCard = await collectionTools.deckFetchCard(cleanName, undefined, "en");
        if (enCard) {
          memoryCardCache.set(cacheKey, enCard);
          memoryCardCache.set(cleanName.toLowerCase(), enCard);
          return enCard;
        }
      } catch {
        // Silently fall through to null
      }
    }
  }
  return null;
}

/**
 * Authoritative deck card resolver for Duels.
 * 1. Checks SQLite database cache in batch.
 * 2. Concurrently fetches any missing or incomplete cards via deckFetchCard (with English Oracle fallback).
 * 3. Populates complete Oracle text, type_line, power/toughness, image URLs, and printing IDs.
 */
export async function resolveDeckCards(
  entries: DeckEntry[],
  displayLanguage: string
): Promise<ResolvedSetupCard[]> {
  const ids = entries.flatMap((entry) => (entry.scryfall_id ? [entry.scryfall_id] : []));
  const names = entries.map((entry) => entry.name.trim());

  let cached: ScryfallSearchResult[] = [];
  try {
    cached = await collectionTools.deckCachedCards(names, ids, displayLanguage);
  } catch {
    cached = [];
  }

  // Populate memory cache with batch results
  for (const card of cached) {
    if (card.name) memoryCardCache.set(card.name.toLowerCase(), card);
    if (card.scryfall_id) memoryCardCache.set(card.scryfall_id, card);
  }

  // Identify entries that need online fetching
  const missingEntries = entries.filter((entry) => {
    const key = entry.name.trim().toLowerCase();
    const found = entry.scryfall_id
      ? cached.find((row) => row.scryfall_id === entry.scryfall_id)
      : cached.find(
          (row) =>
            row.lang === displayLanguage &&
            (entry.oracle_id
              ? row.oracle_id === entry.oracle_id
              : [row.name, row.printed_name].some((v) => v?.toLowerCase() === key))
        ) ?? cached.find((row) => (entry.oracle_id ? row.oracle_id === entry.oracle_id : row.name.toLowerCase() === key));

    // If completely missing or missing oracle text/image, needs fetch
    return !found || (!found.oracle_text && !found.printed_text) || (!found.image_url && !found.scryfall_id);
  });

  // Concurrently fetch missing cards with concurrency limit
  if (missingEntries.length > 0) {
    // Unique by name to avoid redundant network calls
    const uniqueMissing = Array.from(new Set(missingEntries.map((e) => e.name.trim())));
    const batchSize = 6;
    for (let i = 0; i < uniqueMissing.length; i += batchSize) {
      const slice = uniqueMissing.slice(i, i + batchSize);
      await Promise.all(
        slice.map(async (name) => {
          const entry = entries.find((e) => e.name.trim().toLowerCase() === name.toLowerCase());
          const fetched = await fetchCardByName(name, entry?.scryfall_id, displayLanguage);
          if (fetched) {
            cached.push(fetched);
          }
        })
      );
    }
  }

  // Build authoritative list of resolved cards
  return entries.map((entry) => {
    const key = entry.name.trim().toLowerCase();
    const card =
      (entry.scryfall_id ? cached.find((row) => row.scryfall_id === entry.scryfall_id) : undefined) ??
      cached.find(
        (row) =>
          row.lang === displayLanguage &&
          (entry.oracle_id
            ? row.oracle_id === entry.oracle_id
            : [row.name, row.printed_name].some((v) => v?.toLowerCase() === key))
      ) ??
      cached.find((row) => (entry.oracle_id ? row.oracle_id === entry.oracle_id : row.name.toLowerCase() === key)) ??
      memoryCardCache.get(key);

    const printing = card?.scryfall_id || entry.scryfall_id || null;
    const image = safeDuelImage(card?.image_url) || (entry.name ? scryfallNamedFallback(entry.name) : null);
    const oracle = (card?.printed_text || card?.oracle_text)?.slice(0, 3000) || null;
    const typeLine = card?.type_line || null;
    const power = card?.power ?? null;
    const toughness = card?.toughness ?? null;
    const manaCost = card?.mana_cost ?? null;

    return {
      name: card?.printed_name || entry.name,
      printing,
      image,
      edition: card ? duelEdition(card) : null,
      oracle,
      type_line: typeLine,
      power,
      toughness,
      mana_cost: manaCost,
      copies: entry.quantity,
      commander: entry.commander,
    };
  });
}
