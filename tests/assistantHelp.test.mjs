import assert from "node:assert/strict";
import test from "node:test";
import { findAssistantHelp } from "../src/pages/assistantHelp.ts";

const examples = [
  ["inventory", "Come cerco una carta di Magic?", "How do I search for a Magic card?"],
  ["scanner", "Come faccio a scansionare più carte?", "How do I scan multiple cards?"],
  ["wishlist", "Come creo una wishlist?", "How do I create a wishlist?"],
  ["collections", "Come aggiungo carte alla mia collezione?", "How do I add cards to my collection?"],
  ["storage", "Come sposto carte nei raccoglitori?", "How do I organize cards into boxes and binders?"],
  ["settings", "Come collego CardTrader?", "How do I connect CardTrader?"],
  ["assistant", "Come si usa l’AI locale?", "How do I use the local AI?"],
];

test("le domande sull'app aprono la guida in italiano o inglese", () => {
  for (const [tab, italian, english] of examples) {
    const it = findAssistantHelp(italian, "en");
    const en = findAssistantHelp(english, "it");
    assert.equal(it?.tab, tab, italian);
    assert.equal(en?.tab, tab, english);
    assert.notEqual(it?.title, en?.title);
    assert.ok(it.steps.length >= 3 && en.steps.length >= 3);
  }
});

test("le descrizioni e le ricerche in collezione restano ricerche di carte", () => {
  for (const query of ["Sol Ring", "Una creatura nera che infligge danni", "Quali carte blu ho in collezione?", "A creature that creates treasure", "How many cards do I own?", "Cards to add to my collection"]) {
    assert.equal(findAssistantHelp(query, "it"), undefined, query);
  }
});

test("la guida Duelli riconosce domande e azioni in italiano e inglese", () => {
  const questions = [
    ["Come gioco a Commander con i bot?", "How do I play Commander with bots?"],
    ["Come invito un amico in Duelli?", "How do I join a private Commander room?"],
    ["Come creo una partita in LAN?", "How do I host a LAN match?"],
    ["Dove cambio il dorso del grimorio?", "Where do I change the library sleeve?"],
    ["Come verifico un mazzo per Duelli?", "How do I verify a deck for Duels?"],
    ["Come uso Cedi priorità?", "How do I pass priority?"],
  ];
  for (const [italian, english] of questions) {
    const it = findAssistantHelp(italian, "en");
    const en = findAssistantHelp(english, "it");
    assert.equal(it?.tab, "duels", italian);
    assert.equal(en?.tab, "duels", english);
    assert.equal(it.action, "Apri Duelli");
    assert.equal(en.action, "Open Duels");
    assert.match(it.steps[0], /da 1 a 3 avversari.*Avvia Commander/);
    assert.match(en.steps[0], /1 to 3 opponents.*Start Commander/);
  }
  assert.equal(findAssistantHelp("Avvia Commander", "it")?.tab, "duels");
  assert.equal(findAssistantHelp("Verify for Duels", "en")?.tab, "duels");
  assert.equal(findAssistantHelp("Come gioco a Commander con i bot?", "it", "cards"), undefined);
});

test("i termini di Duelli non intercettano le ricerche di carte", () => {
  for (const query of [
    "Carte per una partita Commander",
    "Come trovo carte per una partita Commander?",
    "Come cerco carte che interagiscono con la pila in Duelli?",
    "How can I find cards for a Commander game?",
    "Where can I find counterspell cards for a Commander match?",
    "Come trovo un comandante per una partita Commander?",
    "Where can I find a commander for a Commander match?",
    "Una creatura che esilia una carta dal cimitero",
  ]) {
    assert.equal(findAssistantHelp(query, "it"), undefined, query);
  }
});

test("la scelta esplicita prevale e la guida sconosciuta chiede un argomento", () => {
  assert.equal(findAssistantHelp("How do I scan cards?", "en", "cards"), undefined);
  assert.equal(findAssistantHelp("wishlist", "it", "help")?.tab, "wishlist");
  const unknown = findAssistantHelp("Come uso ManaTeca per una cosa nuova?", "it");
  assert.equal(unknown?.title, "Guida ManaTeca");
  assert.equal(unknown?.tab, undefined);
});
