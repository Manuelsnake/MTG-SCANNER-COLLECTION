import type { ScryfallCardFace, ScryfallSearchResult } from "../types";

export function cardFaces(card: Pick<ScryfallSearchResult, "card_faces">): ScryfallCardFace[] {
  if (Array.isArray(card.card_faces)) return card.card_faces;
  try {
    const faces: unknown = JSON.parse(card.card_faces || "null");
    return Array.isArray(faces) ? faces : [];
  } catch { return []; }
}

export function cardRules(card: ScryfallSearchResult, face?: ScryfallCardFace) {
  const source = face ?? card;
  const printed = Boolean(source.printed_text?.trim());
  return {
    name: source.printed_name || source.name,
    typeLine: source.printed_type_line || source.type_line,
    text: printed ? source.printed_text! : source.oracle_text || "",
    printed,
    englishFallback: Boolean(card.lang && card.lang !== "en" && !printed && source.oracle_text?.trim()),
  };
}

export function needsPrintedRules(card: ScryfallSearchResult) {
  if (!card.lang || card.lang === "en") return false;
  const faces = cardFaces(card);
  return (faces.length ? faces : [card]).some((source) => Boolean(source.oracle_text?.trim()) && !source.printed_text?.trim());
}

const formats = ["standard", "pioneer", "modern", "legacy", "vintage", "commander", "pauper"];
const formatNames: Record<string, string> = {
  competitivebrawl: "Competitive Brawl", standardbrawl: "Standard Brawl",
  paupercommander: "Pauper Commander", paupercommandermain: "Pauper Commander (main)",
  duel: "Duel Commander", oldschool: "Old School", penny: "Penny Dreadful",
  predh: "PreDH", premodern: "Premodern", tlr: "TLR",
};
const labels: Record<string, [string, string, string]> = {
  legal: ["Legale", "Legal", "text-emerald-300"],
  not_legal: ["Non legale", "Not legal", "text-slate-400"],
  banned: ["Bandita", "Banned", "text-rose-300"],
  restricted: ["Limitata", "Restricted", "text-amber-300"],
};

export function legalityRows(data: Record<string, string> | null | undefined, italian: boolean) {
  return Object.keys(data ?? {}).sort((a, b) =>
    (formats.includes(a) ? formats.indexOf(a) : formats.length)
    - (formats.includes(b) ? formats.indexOf(b) : formats.length) || a.localeCompare(b),
  ).map((format) => {
    const status = data![format];
    const label = Object.prototype.hasOwnProperty.call(labels, status) ? labels[status] : undefined;
    const name = formatNames[format] ?? format.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
    return { format, name, label: label?.[italian ? 0 : 1] ?? status, color: label?.[2] ?? "text-slate-400" };
  });
}

function httpsLink(raw?: string | null, domains?: string[]) {
  try {
    const url = new URL(raw ?? "");
    if (url.protocol === "https:" && !url.username && !url.password &&
      (!domains || domains.some((domain) => url.hostname === domain || url.hostname.endsWith("." + domain)))) {
      return url.href;
    }
  } catch {
    // Older entries can lack a URL.
  }
  return undefined;
}

export function cardmarketProductLink(raw?: string | null) {
  const link = httpsLink(raw, ["cardmarket.com"]);
  if (!link) return undefined;
  const url = new URL(link);
  return /^\d+$/.test(url.searchParams.get("idProduct") ?? "") || /\/Products\/Singles\//i.test(url.pathname)
    ? link : undefined;
}

export function marketplaceLinks(card: ScryfallSearchResult, cardmarketReference?: string) {
  const name = encodeURIComponent(card.name.split("//")[0].trim());
  const set = encodeURIComponent(card.set_code.toLowerCase());
  const number = encodeURIComponent(card.collector_number);
  return [
    ["TCGplayer", httpsLink(card.purchase_uris?.tcgplayer, ["tcgplayer.com", "partner.tcgplayer.com"]) ??
      `https://www.tcgplayer.com/search/magic/product?q=${name}`],
    ["Cardmarket", cardmarketProductLink(card.purchase_uris?.cardmarket) ?? cardmarketReference ??
      httpsLink(card.purchase_uris?.cardmarket, ["cardmarket.com"]) ??
      `https://www.cardmarket.com/en/Magic/Products/Search?searchString=${name}`],
    ["Scryfall", httpsLink(card.scryfall_uri, ["scryfall.com"]) ?? `https://scryfall.com/card/${set}/${number}`],
    ["CardTrader", `https://www.cardtrader.com/en-US/search?q=${name}`],
  ] as const;
}
