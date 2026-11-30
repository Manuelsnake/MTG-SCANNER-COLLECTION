import type { AddScryfallCardInput, DetectedCardCrop } from "../types";

export function scannerConfirmationCard(item: DetectedCardCrop) {
  if (item.confidence_status === "processing") return null;
  if (item.selected_printing) return item.selected_printing;
  return !item.id.startsWith("turbo-") || item.confidence_status === "high"
    ? item.suggested_card ?? null : null;
}

export function scannerConfirmationInput(item: DetectedCardCrop, defaults: { collectionId?: string; locationId?: string } = {}): AddScryfallCardInput | null {
  const card = scannerConfirmationCard(item);
  if (!card) return null;
  return {
    scryfall_id: card.scryfall_id, oracle_id: card.oracle_id, card_name: card.name,
    printed_name: card.printed_name, set_code: card.set_code, collector_number: card.collector_number,
    set_name: card.set_name, release_date: card.released_at, rarity: card.rarity,
    mana_cost: card.mana_cost, type_line: card.type_line, image_url: card.image_url,
    image_small: card.image_small, image_art_crop: card.image_art_crop, card_faces: card.card_faces,
    quantity: item.quantity, language: item.language || card.lang || "en", finish: item.finish,
    condition: item.condition, location_id: defaults.locationId || item.location_id || null,
    collection_ids: defaults.collectionId ? [defaults.collectionId] : item.collection_ids,
  };
}

export function traceTurbo(stage: string, detail: unknown) {
  if (sessionStorage.getItem("manateca:turbo-trace") === "1") console.info(`[Turbo] ${stage}`, detail);
}

export function turboCaptureRow(id: string, thumbnail: string, error?: string): DetectedCardCrop {
  return {
    id, crop_image_url: thumbnail, bounding_box: { x: 0, y: 0, width: 0, height: 0 },
    orientation_degrees: 0, confidence_score: 0, confidence_status: error ? "no_match" : "processing",
    acquisition_error: error, scan_mode: "quick", is_auto_selected: false, candidate_cards: [],
    quantity: 1, language: "en", finish: "nonfoil", condition: "NM", collection_ids: [],
  };
}

export function mergeTurboQueue<T extends { id: string }>(previous: T[], incoming: T[]): T[] {
  const incomingById = new Map(incoming.map((item) => [item.id, item]));
  const existingIds = new Set(previous.map((item) => item.id));
  return [
    ...incoming.filter((item) => !existingIds.has(item.id)),
    ...previous.map((item) => incomingById.get(item.id) ?? item),
  ];
}
