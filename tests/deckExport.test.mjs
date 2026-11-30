import assert from "node:assert/strict";
import test from "node:test";
import { normalizeCardNameForXmage, nexusDeckText } from "../src/pages/duels/xmage/deckExport.ts";

test("normalizeCardNameForXmage preserva carte a faccia singola", () => {
  assert.equal(normalizeCardNameForXmage("Lightning Bolt"), "Lightning Bolt");
  assert.equal(normalizeCardNameForXmage("Sol Ring"), "Sol Ring");
  assert.equal(normalizeCardNameForXmage("Island"), "Island");
});

test("normalizeCardNameForXmage normalizza DFC e Transform al solo fronte per XMage 1.4.63", () => {
  // Transform
  assert.equal(
    normalizeCardNameForXmage("Delver of Secrets // Insectile Aberration", "Creature — Human Wizard // Creature — Human Insect"),
    "Delver of Secrets",
  );
  // Modal DFC (MDFC) con layout
  assert.equal(
    normalizeCardNameForXmage("Bala Ged Recovery // Bala Ged Sanctuary", "Sorcery // Land", "modal_dfc"),
    "Bala Ged Recovery",
  );
  // Modal DFC Creature / Planeswalker
  assert.equal(
    normalizeCardNameForXmage("Valki, God of Lies // Tibalt, Cosmic Impostor", "Legendary Creature — God // Legendary Planeswalker — Tibalt"),
    "Valki, God of Lies",
  );
});

test("normalizeCardNameForXmage normalizza Adventure cards al solo fronte permanente", () => {
  assert.equal(
    normalizeCardNameForXmage("Brazen Borrower // Petty Theft", "Creature — Faerie Rogue // Instant — Adventure"),
    "Brazen Borrower",
  );
  assert.equal(
    normalizeCardNameForXmage("Bonecrusher Giant // Stomp", "Creature — Giant // Instant — Adventure", "adventure"),
    "Bonecrusher Giant",
  );
  assert.equal(
    normalizeCardNameForXmage("Lovestruck Beast // Heart's Desire", "Creature — Beast // Sorcery — Adventure"),
    "Lovestruck Beast",
  );
});

test("normalizeCardNameForXmage preserva Split cards genuine (Instant // Instant / Sorcery)", () => {
  assert.equal(
    normalizeCardNameForXmage("Fire // Ice", "Instant // Instant"),
    "Fire // Ice",
  );
  assert.equal(
    normalizeCardNameForXmage("Wear // Tear", "Instant // Instant", "split"),
    "Wear // Tear",
  );
  assert.equal(
    normalizeCardNameForXmage("Cut // Ribbons", "Sorcery // Sorcery"),
    "Cut // Ribbons",
  );
});

test("nexusDeckText genera correttamente sezioni Commander, Deck, Companion e normalizzazione", () => {
  const deck = {
    id: "deck-test-1",
    name: "Izzet Spells",
    cards: [
      { name: "Kaza, Roil Chaser", quantity: 1, commander: true },
      { name: "Delver of Secrets // Insectile Aberration", quantity: 1, scryfall_id: "delver-1" },
      { name: "Bala Ged Recovery // Bala Ged Sanctuary", quantity: 1, scryfall_id: "bala-1" },
      { name: "Fire // Ice", quantity: 1, scryfall_id: "fire-1" },
      { name: "Brazen Borrower // Petty Theft", quantity: 1, scryfall_id: "brazen-1" },
      { name: "Lurrus of the Dream-Den", quantity: 1, companion: true },
    ],
  };

  const cached = [
    {
      scryfall_id: "delver-1",
      name: "Delver of Secrets // Insectile Aberration",
      type_line: "Creature — Human Wizard // Creature — Human Insect",
      layout: "transform",
      set_code: "isd",
      collector_number: "51",
    },
    {
      scryfall_id: "bala-1",
      name: "Bala Ged Recovery // Bala Ged Sanctuary",
      type_line: "Sorcery // Land",
      layout: "modal_dfc",
      set_code: "znr",
      collector_number: "180",
    },
    {
      scryfall_id: "fire-1",
      name: "Fire // Ice",
      type_line: "Instant // Instant",
      layout: "split",
      set_code: "mh2",
      collector_number: "290",
    },
    {
      scryfall_id: "brazen-1",
      name: "Brazen Borrower // Petty Theft",
      type_line: "Creature — Faerie Rogue // Instant — Adventure",
      layout: "adventure",
      set_code: "eld",
      collector_number: "39",
    },
  ];

  const text = nexusDeckText(deck, cached);

  assert.match(text, /^Commander\n1 Kaza, Roil Chaser/);
  assert.match(text, /Deck/);
  assert.match(text, /1 Delver of Secrets \(ISD\) 51/);
  assert.match(text, /1 Bala Ged Recovery \(ZNR\) 180/);
  assert.match(text, /1 Fire \/\/ Ice \(MH2\) 290/);
  assert.match(text, /1 Brazen Borrower \(ELD\) 39/);
  assert.match(text, /Companion\n1 Lurrus of the Dream-Den/);
});
