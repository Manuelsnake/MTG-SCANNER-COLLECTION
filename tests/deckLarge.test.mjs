import assert from "node:assert/strict";
import test from "node:test";
import { addDeckEntry, commanderIssues, deckDisplayPrinting, deckGroup, deckOwnership, deckPrice, exportDeckList, parseDeckList, swapDeckPrinting } from "../src/pages/deckList.ts";

test("la lingua di visualizzazione sceglie la stampa tradotta e conserva la copia fisica", () => {
  const english = { scryfall_id: "physical", name: "Sol Ring", lang: "en", set_code: "cmm", collector_number: "410", oracle_id: "oracle-ring" };
  const italian = { ...english, scryfall_id: "italian", lang: "it", printed_name: "Anello Solare" };
  const otherItalian = { ...italian, scryfall_id: "other-italian", set_code: "cmd", collector_number: "258" };
  const unrelated = { ...italian, scryfall_id: "unrelated", oracle_id: "other-oracle", name: "Other card" };
  for (const entry of parseDeckList("4 Sol Ring").cards) {
    const physical = { ...entry, scryfall_id: english.scryfall_id, finish: "foil", oracle_id: english.oracle_id };
    assert.equal(deckDisplayPrinting(physical, [unrelated, otherItalian, english, italian], "it", english), italian);
    assert.equal(deckDisplayPrinting(physical, [otherItalian, english], "it", english), otherItalian);
    assert.equal(deckDisplayPrinting(physical, [italian, english], "fr", english), english);
    assert.equal(deckDisplayPrinting(physical, [italian, english], "en", english), english);
    assert.equal(physical.scryfall_id, "physical");
    assert.equal(physical.finish, "foil");
    assert.equal(physical.quantity, 4);
  }
  assert.equal(deckDisplayPrinting({ name: "Carta ignota" }, [], "it"), undefined);
  assert.equal(deckDisplayPrinting({ name: "Anello Solare", quantity: 1, commander: false }, [italian, english], "en", italian), english);
});

test("il gruppo e il prezzo usano i metadati e la finitura della stampa", () => {
  const entry = { name: "Carta", quantity: 2, commander: false };
  const card = { scryfall_id: "print-2", finishes: ["nonfoil", "foil"], type_line: "Artifact",
    cmc: 8, colors: [], rarity: "mythic", set_name: "Espansione", price_eur: 150, price_eur_foil: 290 };
  assert.equal(deckGroup(entry, card, "type"), "Artefatti");
  assert.equal(deckGroup(entry, card, "mana"), "Mana 7+");
  assert.equal(deckGroup(entry, card, "color"), "Incolore");
  assert.equal(deckGroup(entry, card, "rarity"), "Mitica");
  assert.equal(deckGroup(entry, card, "set"), "Espansione");
  assert.equal(deckGroup(entry, undefined, "type"), "Altro");
  assert.equal(deckGroup(entry, { ...card, type_line: "Battle — Siege // Creature — Elemental" }, "type"), "Altro");
  const updated = swapDeckPrinting(entry, card, "foil");
  assert.deepEqual(updated, { ...entry, scryfall_id: "print-2", finish: "foil" });
  assert.deepEqual(deckPrice([updated, { ...entry, name: "Senza prezzo", finish: "etched" }], () => card),
    { total: 580, unpriced: ["Senza prezzo"] });
});

test("i controlli Commander distinguono dimensione, identità di colore, ban e copie", () => {
  const leader = { name: "Leader", quantity: 1, commander: true };
  const spell = { name: "Magia", quantity: 2, commander: false };
  const issues = commanderIssues([leader, spell], (entry) => entry.commander
    ? { type_line: "Legendary Creature", color_identity: ["W"], legalities: { commander: "legal" } }
    : { type_line: "Sorcery", color_identity: ["B"], legalities: { commander: "banned" } });
  assert.match(issues.join("\n"), /100/);
  assert.match(issues.join("\n"), /identità/);
  assert.match(issues.join("\n"), /bandit|banned/i);
  assert.match(issues.join("\n"), /singleton/);
  const companion = { name: "Compagno", quantity: 1, commander: false, companion: true };
  assert.deepEqual(parseDeckList(exportDeckList([leader, spell, companion])).cards.find((entry) => entry.companion), companion);
});
for (const size of [60, 100]) {
  test(`liste ${size} carte, quantità e copie disponibili`, () => {
    let cards = [];
    for (let index = 0; index < size; index++) cards = addDeckEntry(cards, { name: `Card ${index}`, quantity: 1, commander: size === 100 && index === 0 });
    const ownership = deckOwnership(cards, cards.slice(0, size - 3).map((card) => ({ card_name: card.name, quantity: 1 })));
    assert.equal(ownership.reduce((sum, item) => sum + item.owned, 0), size - 3);
    assert.equal(ownership.reduce((sum, item) => sum + item.missing, 0), 3);
    assert.equal(parseDeckList(exportDeckList(cards)).cards.length, size);
  });
}
