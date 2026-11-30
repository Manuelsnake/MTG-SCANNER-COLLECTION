import { cardFaces } from "../../components/cardFactsData.ts";
import type { ScryfallSearchResult } from "../../types";
import type { DuelCard, DuelEdition } from "./types";

export const safeDuelImage = (url?: string | null) => {
  if (!url) return null;
  const clean = url.trim();
  if (
    clean.startsWith("https://cards.scryfall.io/") ||
    clean.startsWith("https://api.scryfall.com/") ||
    clean.startsWith("https://c1.scryfall.com/") ||
    clean.startsWith("http://localhost:") ||
    clean.startsWith("asset://") ||
    clean.startsWith("https://")
  ) {
    // Upgrade low-res Scryfall 'small' (146x204) thumbnails to crisp 'normal' (488x680)
    if (clean.includes("scryfall.io/small/")) {
      return clean.replace("scryfall.io/small/", "scryfall.io/normal/");
    }
    if (clean.includes("api.scryfall.com/cards/named") && clean.includes("format=image") && !clean.includes("version=")) {
      return `${clean}&version=normal`;
    }
    return clean;
  }
  return null;
};

export const scryfallNamedFallback = (
  name?: string | null,
  version: "normal" | "art_crop" | "large" = "normal"
) => {
  const clean = name?.trim();
  if (!clean) return null;
  const frontFace = clean.split("//")[0]?.trim() || clean;
  return `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(frontFace)}&format=image&version=${version}`;
};

export function duelEdition(card: ScryfallSearchResult): DuelEdition {
  const faces = cardFaces(card);
  return {
    set: card.set_code, number: card.collector_number, lang: card.lang || "en", name: card.name,
    oracle_id: card.oracle_id, faces: faces.length === 2 && faces.some((face) => face.image_uris)
      ? faces.map((face) => ({
        name: face.printed_name || face.name,
        image: safeDuelImage(face.image_uris?.normal ?? face.image_uris?.large ?? face.image_uris?.small),
        oracle: (face.printed_text || face.oracle_text)?.slice(0, 3000) || null,
      })) : [],
  };
}

export interface ArtworkChoice { printing: string | null; image: string | null }
export const artworkKey = ({ printing, image }: ArtworkChoice) => (printing ?? "") + "|" + (image ?? "");

export function originalArtwork(info: DuelCard["info"], face: number): ArtworkChoice | null {
  const image = safeDuelImage(info.edition?.faces[face]?.image ?? (face === 0 ? info.image : null));
  return image || (face === 0 && info.printing) ? { printing: info.printing, image } : null;
}

export function englishArtwork(edition: DuelEdition, rows: ScryfallSearchResult[], face: number, exact: boolean) {
  if (!edition.oracle_id) return [];
  return rows.flatMap((card) => {
    const samePrinting = card.set_code.toLowerCase() === edition.set.toLowerCase() && card.collector_number === edition.number;
    if (card.lang !== "en" || card.oracle_id !== edition.oracle_id || samePrinting !== exact) return [];
    const faces = cardFaces(card);
    const uris = faces[face]?.image_uris;
    const image = safeDuelImage(uris?.normal ?? uris?.large ?? uris?.small ?? (face === 0 ? card.image_url : null));
    return image ? [{ printing: card.scryfall_id, image }] : [];
  });
}
