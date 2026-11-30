import assert from "node:assert/strict";
import test from "node:test";
import { checkDeckFormat } from "../src/pages/deckFormat.ts";
import { exportDeckList, parseDeckList } from "../src/pages/deckList.ts";
import { deckCardTable, readDeckCsv } from "../src/pages/collectionCsv.ts";

const entry = (name, quantity, fields = {}) => ({ name, quantity, commander: false, ...fields });
const card = (name, format, status, fields = {}) => ({ name, legalities: { [format]: status }, color_identity: [], ...fields });
const plains = (format) => card("Plains", format, "legal", { type_line: "Basic Land — Plains" });
const check = (format, cards, data, fresh = true) => checkDeckFormat({ format, cards }, data, fresh);

test("Vintage conta le copie limitate anche attraverso stampe e sideboard", () => {
  const lotus = card("Black Lotus", "vintage", "restricted", { oracle_id: "lotus" });
  const cards = [entry("Plains", 59), entry("Black Lotus", 1, { oracle_id: "lotus" }),
    entry("Black Lotus", 1, { oracle_id: "lotus", sideboard: true })];
  const report = check("vintage", cards, [plains("vintage"), lotus]);
  assert.equal(report.ready, false);
  assert.equal(report.sideboard, 1);
  assert.match(report.issues.join(" "), /Limite 1/);
  assert.equal(check("vintage", cards.slice(0, 2), [plains("vintage"), lotus]).ready, true);
});

test("Standard applica minimo, sideboard, ban e limite per nome inglese", () => {
  const spell = card("Spell", "standard", "legal", { printed_name: "Magia" });
  const cards = [entry("Plains", 54), entry("Spell", 4), entry("Magia", 1, { sideboard: true }),
    entry("Banned", 15, { sideboard: true })];
  const report = check("standard", cards, [plains("standard"), spell, card("Banned", "standard", "banned")]);
  assert.equal(report.incomplete, true);
  assert.match(report.issues.join(" "), /60 carte.*limite è 15.*Bandita.*Limite 4/);
});

test("Commander usa identità, comandante valido ed eccezioni testuali", () => {
  const commander = card("Leader", "commander", "legal", { type_line: "Legendary Artifact Creature — Golem", color_identity: ["W"] });
  const exception = card("Seven", "commander", "legal", { oracle_text: "A deck can have up to seven cards named Seven.", color_identity: ["W"] });
  const cards = [entry("Plains", 92), entry("Leader", 1, { commander: true }), entry("Seven", 7)];
  const data = [plains("commander"), commander, exception];
  assert.equal(check("commander", cards, data).ready, true);
  const invalid = check("commander", [entry("Plains", 91), cards[1], entry("Seven", 8)],
    [data[0], commander, { ...exception, color_identity: ["U"] }]);
  assert.match(invalid.issues.join(" "), /fuori dall’identità.*troppe copie/);
  assert.equal(check("commander", cards, data, false).ready, false);
});

test("dati mancanti, formati sconosciuti e compagni da verificare non rendono pronto il mazzo", () => {
  assert.equal(check("standard", [entry("Plains", 60)], [], true).ready, false);
  assert.equal(check("historic", [entry("Plains", 60)], [plains("historic")]).supported, false);
  assert.equal(check("modern", [entry("Plains", 60), entry("Companion", 1, { companion: true })],
    [plains("modern"), card("Companion", "modern", "legal")]).ready, false);
});

test("il sideboard mantiene le sue quantità nell'andata e ritorno CSV e TXT", () => {
  const list = parseDeckList("Deck\n60 Plains\nSideboard\n3 Spell\n2 Plains");
  assert.deepEqual(list.errors, []);
  const csv = readDeckCsv(deckCardTable(list.cards));
  const text = parseDeckList(exportDeckList(list.cards));
  assert.deepEqual(csv.errors, []);
  assert.deepEqual(csv.cards.map(({ sideboard, quantity }) => [sideboard, quantity]), [[undefined, 60], [true, 3], [true, 2]]);
  assert.deepEqual(text, list);
});
