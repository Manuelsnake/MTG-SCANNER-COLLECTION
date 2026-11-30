import type { DuelCard } from "./types";
import { classifyLandEntrance, type LandEntranceMode } from "./landEntrance";
import type { CompactCardData } from "./table2d/table2dTypes";

export const cardDragType = "application/x-manateca-duel";

interface ExtractedCardProps {
  name: string;
  typeLine: string;
  oracle: string;
  power?: string | number | null;
  toughness?: string | number | null;
  loyalty?: string | number | null;
  counters?: Record<string, number>;
}

function getCardProps(card: DuelCard | CompactCardData): ExtractedCardProps {
  if ("rawCard" in card) {
    const compact = card as CompactCardData;
    return {
      name: compact.name || "",
      typeLine: (compact.typeLine || compact.rawCard?.info.type_line || "").toLowerCase(),
      oracle: (compact.oracleText || compact.rawCard?.info.oracle || "").toLowerCase(),
      power: compact.power,
      toughness: compact.toughness,
      loyalty: compact.loyalty,
      counters: compact.counters,
    };
  }
  const duel = card as DuelCard;
  return {
    name: duel.info?.name || "",
    typeLine: (duel.info?.type_line || "").toLowerCase(),
    oracle: (duel.info?.oracle || "").toLowerCase(),
    power: duel.info?.power ?? undefined,
    toughness: duel.info?.toughness ?? undefined,
    loyalty: duel.info?.loyalty ?? undefined,
    counters: duel.counters,
  };
}

export function isLand(card: DuelCard | CompactCardData): boolean {
  const { typeLine, name, oracle } = getCardProps(card);
  if (typeLine.includes("land") || typeLine.includes("terra")) return true;

  const lowerName = name.toLowerCase();
  const basicLands = [
    "plains", "island", "swamp", "mountain", "forest", "wastes",
    "pianura", "isola", "palude", "montagna", "foresta",
  ];
  if (basicLands.some((b) => lowerName === b || lowerName.startsWith(b + " ") || lowerName.endsWith(" " + b))) {
    return true;
  }

  return (
    oracle.includes("basic land") ||
    oracle.includes("legendary land") ||
    oracle.startsWith("terra") ||
    oracle.startsWith("land")
  );
}

export function isCreatureOrBattle(card: DuelCard | CompactCardData): boolean {
  const { typeLine, power, toughness } = getCardProps(card);
  return (
    typeLine.includes("creature") ||
    typeLine.includes("creatura") ||
    typeLine.includes("battle") ||
    typeLine.includes("battaglia") ||
    Boolean(power !== undefined && toughness !== undefined)
  );
}

export function isSupportPermanent(card: DuelCard | CompactCardData): boolean {
  return !isLand(card) && !isCreatureOrBattle(card);
}

export function isPlaneswalker(card: DuelCard | CompactCardData): boolean {
  const { typeLine, loyalty, counters } = getCardProps(card);
  return (
    typeLine.includes("planeswalker") ||
    Boolean(loyalty) ||
    Boolean(counters && counters["loyalty"] !== undefined)
  );
}

export function isInstantOrSorcery(card: DuelCard | CompactCardData): boolean {
  const { typeLine } = getCardProps(card);
  return (
    typeLine.includes("instant") ||
    typeLine.includes("sorcery") ||
    typeLine.includes("istantaneo") ||
    typeLine.includes("stregoneria")
  );
}

export function isPassageOrFetch(name: string): boolean {
  const n = (name || "").toLowerCase();
  return (
    n.includes("fabled passage") ||
    n.includes("passaggio leggendario") ||
    n.includes("evolving wilds") ||
    n.includes("distese sterminate") ||
    n.includes("terramorphic expanse") ||
    n.includes("distese terramorfiche") ||
    n.includes("prismatic vista") ||
    n.includes("cabaretti courtyard") ||
    n.includes("riveteers overlook") ||
    n.includes("maestros theater") ||
    n.includes("obscura storefront") ||
    n.includes("brokers hideout")
  );
}

export { classifyLandEntrance, type LandEntranceMode };
