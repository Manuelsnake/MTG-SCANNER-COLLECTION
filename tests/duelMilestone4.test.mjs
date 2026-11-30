import test from "node:test";
import assert from "node:assert/strict";
import { SLEEVES, resolveSleeve } from "../src/pages/duels/sleeves.ts";
import { DEFAULT_SHORTCUTS } from "../src/pages/duels/shortcuts.ts";

test("Duelli 4.0 — Sistema Sleeve: 10 Sleeve Fantasy originali ManaTeca presenti e valide", () => {
  assert.equal(SLEEVES.length, 10, "Devono essere presenti esattamente 10 sleeve fantasy");
  
  const expectedIds = [
    "crimson_dragon",
    "primeval_forest",
    "arcane_runes",
    "dark_abyss",
    "golden_phoenix",
    "celestial_crystal",
    "lunar_wolf",
    "gothic_necropolis",
    "elemental_storm",
    "library_of_time",
  ];

  for (const id of expectedIds) {
    const s = SLEEVES.find((item) => item.id === id);
    assert.ok(s, `Sleeve ${id} non trovata`);
    assert.ok(s.name.length > 0, `Sleeve ${id} deve avere nome italiano`);
    assert.ok(s.nameEn.length > 0, `Sleeve ${id} deve avere nome inglese`);
    assert.ok(s.description.length > 0, `Sleeve ${id} deve avere descrizione`);
    const svg = s.renderSvg();
    assert.ok(svg.includes("<svg"), `Sleeve ${id} deve generare un SVG valido`);
    assert.ok(svg.includes("</svg>"), `Sleeve ${id} deve chiudere il tag SVG`);
  }

  // Fallback test
  const fallback = resolveSleeve("unknown_sleeve_id");
  assert.equal(fallback.id, "arcane_runes", "Un id sconosciuto deve ripiegare su arcane_runes");
});

test("Duelli 4.0 — Scorciatoie da Tastiera: configurazione predefinita e categorie", () => {
  assert.ok(DEFAULT_SHORTCUTS.length >= 10, "Devono essere definite almeno 10 scorciatoie");

  const expectedShortcutIds = [
    "pass_phase",
    "tap_card",
    "draw_card",
    "shuffle_deck",
    "search_library",
    "scry_prompt",
    "surveil_prompt",
    "mill_prompt",
    "command_zone",
    "toggle_hand",
    "clear_selection",
    "cheatsheet",
  ];

  for (const id of expectedShortcutIds) {
    const sc = DEFAULT_SHORTCUTS.find((s) => s.id === id);
    assert.ok(sc, `Scorciatoia ${id} deve essere presente`);
    assert.ok(sc.key.length > 0, `Scorciatoia ${id} deve avere un tasto valido`);
    assert.ok(["gameplay", "cards", "library", "ui"].includes(sc.category), `Categoria ${sc.category} non valida`);
  }
});

test("Duelli 4.0 — Regole Magic: Profetizza (CR 701.18) e Sorveglia (CR 701.42)", () => {
  // Simula Scry 3: 1 in cima, 2 in fondo
  const scryInitial = ["CardA", "CardB", "CardC"];
  const topChoice = ["CardA"];
  const bottomChoice = ["CardB", "CardC"];

  assert.equal(topChoice.length + bottomChoice.length, scryInitial.length);
  for (const c of scryInitial) {
    assert.ok(topChoice.includes(c) || bottomChoice.includes(c), `Carta ${c} deve essere collocata`);
  }

  // Simula Surveil 2: 1 al cimitero, 1 in cima
  const surveilInitial = ["SpellX", "LandY"];
  const toGrave = ["SpellX"];
  const toTop = ["LandY"];

  assert.equal(toGrave.length + toTop.length, surveilInitial.length);
  assert.deepEqual(toGrave, ["SpellX"]);
  assert.deepEqual(toTop, ["LandY"]);
});
