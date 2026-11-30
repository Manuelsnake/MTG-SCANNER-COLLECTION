import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mapCsvColumns, mapCsvRow, parseCollectionCsv } from "../src/pages/collectionCsv.ts";
import { estimateBracket } from "../src/pages/deckList.ts";
import { legalityRows } from "../src/components/cardFactsData.ts";
for (const format of ["manabox", "moxfield", "archidekt", "deckbox", "tcgplayer"]) {
  test(`lettura esportazione reale ${format}`, () => {
    const { headers, rows } = parseCollectionCsv(readFileSync(`scratch/batch2-csv-samples/${format}-real-export.csv`, "utf8"));
    const result = mapCsvColumns(headers);
    assert.equal(result.format.toLowerCase(), format);
    const parsed = rows.map((row) => mapCsvRow(row, result.mapping, headers.length));
    assert.ok(parsed.length > 10);
    assert.ok(parsed.every((row) => row.errors.length === 0), JSON.stringify(parsed.filter((row) => row.errors.length).slice(0, 3)));
  });
}
test("bracket da lista aggiornata e legalità distinte", () => {
  const cards = ["A", "B", "C", "D"].map((name) => ({ name }));
  assert.equal(estimateBracket([], cards).bracket, "1–2");
  assert.equal(estimateBracket(cards.slice(0, 3), cards).bracket, "3");
  assert.equal(estimateBracket(cards, cards).bracket, "4–5");
  assert.deepEqual(legalityRows({ modern: "banned", vintage: "restricted", standard: "not_legal", commander: "legal" }, true).map((x) => x.label), ["Non legale", "Bandita", "Limitata", "Legale"]);
});
