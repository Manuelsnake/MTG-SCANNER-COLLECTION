import type { ComboPiece } from "../services/collectionTools";

// Spellbook supplies English instructions. Preserve their order and mana
// notation; remove only presentation markup, never interpret game rules.
export function comboLines(text?: string) {
  return (text || "").split(/\r?\n/).map((line) => line.trim()
    .replace(/^\s*(?:\d+[.)]|[-*])\s+/, "")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, "$1"))
    .filter(Boolean);
}

const zones: Record<string, string> = {
  B: "campo di battaglia", H: "mano", G: "cimitero", E: "esilio",
  L: "grimorio", C: "zona di comando",
};

export function comboPieceState(piece: ComboPiece) {
  const location = piece.zones.map((zone) => zones[zone] || zone).join(" / ");
  const states = [
    piece.battlefield_state && `Campo di battaglia: ${piece.battlefield_state}`,
    piece.exile_state && `Esilio: ${piece.exile_state}`,
    piece.library_state && `Grimorio: ${piece.library_state}`,
    piece.graveyard_state && `Cimitero: ${piece.graveyard_state}`,
    piece.must_be_commander && "Deve essere il comandante",
  ].filter(Boolean);
  return [location, ...states].filter(Boolean).join(" · ");
}
