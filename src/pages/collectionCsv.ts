import type { AddScryfallCardInput, InventoryItemDetail, ScryfallSearchResult } from "../types";
import type { DeckEntry } from "./deckList";

export const csvFields = ["id", "set", "number", "name", "quantity", "finish", "condition", "language"] as const;
export type CsvField = typeof csvFields[number];
export type CsvMapping = Record<CsvField, number>;
export type CsvRecord = { line: number; cells: string[] };
export type CsvRow = Record<"id" | "set" | "number" | "name" | "finish" | "condition" | "language", string>
  & { line: number; quantity: number; errors: string[] };
const aliases: Record<CsvField, string[]> = {
  id: ["scryfall id", "scryfall uuid"],
  set: ["set code", "edition code", "edition", "set", "set name", "group"],
  number: ["collector number", "collectors number", "card number", "number", "cn", "collector"],
  name: ["card name", "simple name", "name", "product name", "card"],
  quantity: ["total quantity", "quantity", "count", "qty", "owned"],
  finish: ["foil", "is foil", "finish", "printing", "treatment", "variant"],
  condition: ["condition", "card condition", "grade"],
  language: ["language", "lang", "card language"],
};
const normalize = (text: string) => text.trim().toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

function readRecords(text: string, delimiter: string, maxRecords: number): CsvRecord[] {
  const rows: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let line = 1;
  let start = 1;
  let quoted = false;
  let closed = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') { quoted = false; closed = true; }
      else if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        cell += "\n";
        line++;
      } else cell += ch;
    } else if (ch === delimiter) {
      cells.push(cell.trim());
      cell = "";
      closed = false;
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      cells.push(cell.trim());
      if (cells.some(Boolean)) rows.push({ line: start, cells });
      if (rows.length >= maxRecords) return rows;
      cells = [];
      cell = "";
      closed = false;
      start = ++line;
    } else if (!closed && ch === '"' && !cell.trim()) {
      cell = "";
      quoted = true;
    } else if (!closed || ch.trim()) {
      if (closed) throw new Error(`Virgolette non valide alla riga ${start}`);
      cell += ch;
    }
  }
  if (quoted) throw new Error(`Virgolette non chiuse alla riga ${start}`);
  cells.push(cell.trim());
  if (cells.some(Boolean)) rows.push({ line: start, cells });
  return rows;
}

export function parseCollectionCsv(input: string) {
  const text = input.replace(/^\uFEFF/, "").replace(/^sep=[,;\t](?:\r?\n|\r)/i, "");
  const delimiters = [",", ";", "\t"].flatMap((delimiter) => {
    try {
      return [{ delimiter, count: readRecords(text, delimiter, 1)[0]?.cells.length ?? 0 }];
    } catch {
      return [];
    }
  });
  delimiters.sort((a, b) => b.count - a.count);
  const records = readRecords(text, delimiters[0]?.delimiter ?? ",", 20_002);
  if (records.length < 2) throw new Error("Il CSV deve avere intestazioni e almeno una riga di dati");
  if (records.length > 20_001) throw new Error("Il CSV supera il limite di 20.000 righe");
  const [header, ...rows] = records;
  return { headers: header.cells, rows };
}

export function parseCollectionText(input: string) {
  const text = input.replace(/^\uFEFF/, "");
  if (text.split(/\r?\n/, 1)[0].includes("\t")) return parseCollectionCsv(text);
  const headers = ["Quantity", "Name", "Set Code", "Collector Number", "Finish"];
  const rows: CsvRecord[] = [];
  for (const [index, raw] of text.split(/\r\n|\n|\r/).entries()) {
    const line = raw.trim();
    if (!line || /^(?:\/\/|#)/.test(line) || /^(commander|comandante|companion|deck|mazzo|mainboard):?$/i.test(line)) continue;
    const quantity = /^(\d+)\s*x?\s+(.+)$/i.exec(line);
    const name = quantity?.[2] ?? line;
    const printing = /^(.*?)\s+\(([A-Za-z0-9]{2,12})\)\s+(\S+?)(?:\s+(\*F\*))?$/i.exec(name);
    rows.push({ line: index + 1, cells: [quantity?.[1] ?? "1", printing?.[1] ?? name, printing?.[2] ?? "", printing?.[3] ?? "", printing?.[4] ? "foil" : ""] });
  }
  if (!rows.length) throw new Error("La lista non contiene carte");
  if (rows.length > 20_000) throw new Error("La lista supera il limite di 20.000 righe");
  return { headers, rows };
}

export function writeCardTable(headers: string[], rows: (string | number | null | undefined)[][], separator = ",") {
  const quote = (value: string | number | null | undefined) => {
    const text = String(value ?? "");
    return text.includes(separator) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [headers, ...rows].map((row) => row.map(quote).join(separator)).join("\r\n") + "\r\n";
}

export function inventoryCardTable(items: InventoryItemDetail[], separator = ",") {
  return writeCardTable(
    ["Name", "Printed Name", "Set Code", "Collector Number", "Scryfall ID", "Quantity", "Finish", "Condition", "Language"],
    items.map((item) => [item.card_name, item.printed_name, item.set_code, item.collector_number, item.scryfall_id,
      item.quantity, item.finish, item.condition, item.language]),
    separator,
  );
}

export function deckCardTable(cards: DeckEntry[]) {
  return writeCardTable(
    ["Name", "Quantity", "Scryfall ID", "Finish", "Role"],
    cards.map((card) => [card.name, card.quantity, card.scryfall_id, card.finish,
      card.commander ? "Commander" : card.companion ? "Companion" : card.sideboard ? "Sideboard" : "Main"]),
  );
}

export function readDeckCsv(text: string) {
  const { headers, rows } = parseCollectionCsv(text);
  if (rows.length > 500) throw new Error("Massimo 500 righe per un mazzo.");
  const { mapping } = mapCsvColumns(headers);
  const roleIndex = headers.findIndex((header) => normalize(header) === "role");
  const cards: DeckEntry[] = [];
  const errors: string[] = [];
  for (const record of rows) {
    const row = mapCsvRow(record, mapping, headers.length);
    const role = normalize(record.cells[roleIndex] || "main");
    const commander = role === "commander" || role === "comandante";
    const companion = role === "companion" || role === "compagno";
    const sideboard = role === "sideboard" || role === "riserva";
    if (!row.name || row.name.length > 160 || /[\r\n]/.test(row.name)) row.errors.push("Nome carta non valido");
    if (row.quantity > 999 || ((commander || companion) && row.quantity !== 1)) row.errors.push("Quantità non valida per il ruolo");
    if (!commander && !companion && !sideboard && !["main", "deck", "mazzo"].includes(role)) row.errors.push("Ruolo non supportato");
    if (row.id && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(row.id)) row.errors.push("ID Scryfall non valido");
    if (row.errors.length) {
      errors.push(`Riga ${row.line} · ${row.errors.join(", ")}`);
      continue;
    }
    cards.push({ name: row.name, quantity: row.quantity, commander, companion: companion || undefined,
      sideboard: sideboard || undefined,
      scryfall_id: row.id || undefined, finish: row.finish || undefined });
  }
  return { cards, errors };
}

export function downloadCardFile(name: string, extension: "csv" | "txt", content: string) {
  const safeName = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim().slice(0, 110) || "ManaTeca";
  const url = URL.createObjectURL(new Blob(["\uFEFF", content], { type: extension === "csv" ? "text/csv;charset=utf-8" : "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${safeName}.${extension}`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function mapCsvColumns(headers: string[]): { format: string; mapping: CsvMapping } {
  const normalized = headers.map(normalize);
  const has = (name: string) => normalized.includes(name);
  const format = has("manabox id") || has("binder type") ? "ManaBox"
    : has("printing id") && (has("edition") || has("artist proof")) ? "Deckbox"
    : has("tcgplayer id") || has("tcgplayer product id") || has("tcg marketplace price") || has("sku") && has("product id") ? "TCGplayer"
    : has("tradelist count") || (has("edition") && has("alter") && has("purchase price")) ? "Moxfield"
    : has("edition code") || has("archidekt id") || has("categories") ? "Archidekt"
    : has("tradelist") || has("card number") && has("edition") ? "Deckbox"
    : "CSV";
  const mapping = Object.fromEntries(csvFields.map((field) => [field, aliases[field]
    .map((name) => normalized.indexOf(name)).find((index) => index >= 0) ?? -1])) as CsvMapping;
  return { format, mapping };
}

const conditions = new Map(Object.entries({
  m: "NM", mint: "NM", nm: "NM", "near mint": "NM", "near mint mint": "NM", nmt: "NM",
  lp: "LP", sp: "LP", excellent: "LP", ex: "LP", "slightly played": "LP", "lightly played": "LP", "light played": "LP",
  "good lightly played": "LP",
  mp: "MP", good: "MP", "moderately played": "MP", "moderate play": "MP", "moderate played": "MP",
  hp: "HP", played: "HP", pl: "HP", "heavily played": "HP", "heavy play": "HP",
  d: "DMG", dmg: "DMG", damaged: "DMG", poor: "DMG",
}));
const finishes = new Map(Object.entries({
  yes: "foil", true: "foil", "1": "foil", x: "foil", foil: "foil", f: "foil", premium: "foil",
  etched: "etched", "etched foil": "etched", "foil etched": "etched", "etched foil only": "etched",
  no: "nonfoil", false: "nonfoil", "0": "nonfoil", normal: "nonfoil", regular: "nonfoil",
  nonfoil: "nonfoil", "non foil": "nonfoil", n: "nonfoil", "standard": "nonfoil",
}));
const languages = new Map(Object.entries({
  english: "en", eng: "en", italian: "it", italiano: "it", ita: "it", french: "fr", fre: "fr", fra: "fr",
  german: "de", ger: "de", deu: "de", spanish: "es", spa: "es", portuguese: "pt", por: "pt",
  japanese: "ja", jpn: "ja", jp: "ja", korean: "ko", kor: "ko", kr: "ko", russian: "ru", rus: "ru",
  chinese: "zhs", cs: "zhs", "zh cn": "zhs", "simplified chinese": "zhs", "chinese simplified": "zhs", "chinese s": "zhs",
  ct: "zht", "zh tw": "zht", "traditional chinese": "zht", "chinese traditional": "zht", "chinese t": "zht",
  phyrexian: "ph", latin: "la", hebrew: "he", "ancient greek": "grc", arabic: "ar", sanskrit: "sa",
}));
const langCodes = new Set([...languages.values(), "qya"]);

export function mapCsvRow(record: CsvRecord, mapping: CsvMapping, columns: number): CsvRow {
  const read = (field: CsvField) => record.cells[mapping[field]]?.trim() ?? "";
  const id = read("id");
  const set = read("set");
  const number = read("number");
  const name = read("name");
  const rawQty = read("quantity");
  const quantity = rawQty ? Number(rawQty) : 1;
  const rawCondition = normalize(read("condition"));
  const conditionFinish = rawCondition.match(/ (etched foil|foil etched|etched|non foil|nonfoil|foil|normal)$/)?.[1];
  const baseCondition = conditionFinish ? rawCondition.slice(0, -(conditionFinish.length + 1)) : rawCondition;
  const condition = conditions.get(baseCondition) ?? "";
  const rawFinish = normalize(read("finish"));
  const finish = finishes.get(rawFinish || conditionFinish || "") ?? "";
  const rawLang = normalize(read("language"));
  const language = languages.get(rawLang) ?? (langCodes.has(rawLang) ? rawLang : "");
  const errors: string[] = [];
  if (record.cells.length !== columns) errors.push("Numero di colonne diverso dall’intestazione");
  if (!id && !name && !(set && number)) errors.push("Servono ID, nome oppure set e numero");
  if (rawQty && (!/^\d+$/.test(rawQty) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 999_999)) {
    errors.push(`Quantità non valida (${rawQty})`);
  }
  if (rawCondition && !condition) errors.push(`Condizione non riconosciuta (${read("condition")})`);
  if (rawFinish && !finish) errors.push(`Finitura non riconosciuta (${read("finish")})`);
  if (rawFinish && conditionFinish && finish !== finishes.get(conditionFinish)) errors.push("Finitura e condizione non concordano");
  if (rawLang && !language) errors.push(`Lingua non riconosciuta (${read("language")})`);
  return { line: record.line, id, set, number, name, quantity, condition: condition || "NM", finish, language, errors };
}

export function acceptsPrinting(row: CsvRow, card: ScryfallSearchResult) {
  return (!row.language || row.language === card.lang) &&
    (!row.finish || !card.finishes.length || card.finishes.includes(row.finish));
}

export function csvInventoryInput(row: CsvRow, card: ScryfallSearchResult, collection: string): AddScryfallCardInput {
  return {
    scryfall_id: card.scryfall_id,
    oracle_id: card.oracle_id,
    card_name: card.name,
    printed_name: card.printed_name,
    set_code: card.set_code,
    collector_number: card.collector_number,
    set_name: card.set_name,
    release_date: card.released_at,
    rarity: card.rarity,
    mana_cost: card.mana_cost,
    type_line: card.type_line,
    image_url: card.image_url,
    image_small: card.image_small,
    image_art_crop: card.image_art_crop,
    card_faces: card.card_faces,
    quantity: row.quantity,
    language: row.language || card.lang || "en",
    finish: row.finish || (card.finishes.includes("nonfoil") ? "nonfoil" : card.finishes[0] || "nonfoil"),
    condition: row.condition,
    collection_ids: collection ? [collection] : [],
  };
}
