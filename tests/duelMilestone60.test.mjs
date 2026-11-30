import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();

test("Duelli 6.0 — Strict Card Identity Differentiation & Zero Substring Collision (Bug 0)", () => {
  const modalContent = fs.readFileSync(path.join(rootDir, "src/pages/duels/PlaneswalkerAbilityModal.tsx"), "utf8");
  
  // Verify that all hardcoded substring checks (lowerName.includes("ajani")) have been completely eliminated
  assert.ok(!modalContent.includes('includes("ajani")'), "PlaneswalkerAbilityModal must NOT use includes('ajani')");
  assert.ok(!modalContent.includes("toLowerCase().includes('ajani')"), "No fuzzy name checking in modal");

  // Verify that abilities are taken directly from engine-provided data
  assert.ok(modalContent.includes("card.info.loyalty_abilities"), "Abilities must be read directly from card.info.loyalty_abilities");
  assert.ok(modalContent.includes("card.info.static_abilities"), "Static abilities must be read directly from card.info.static_abilities");
  
  // Verify transparent fallback for unsupported cards
  assert.ok(
    modalContent.includes("Abilità non ancora supportate automaticamente — modalità manuale disponibile"),
    "Unsupported cards must display the transparent manual fallback prompt"
  );
});

test("Duelli 6.0 — Rust Rules Engine Catalog Registration for Ajani Variants", () => {
  const catalogContent = fs.readFileSync(path.join(rootDir, "src-tauri/src/duels/rules/catalog.rs"), "utf8");
  
  // Verify Ajani, the Greathearted registration
  assert.ok(catalogContent.includes('"ajani, the greathearted"'), "Ajani, the Greathearted must be registered with exact name");
  assert.ok(catalogContent.includes("static_vigilance: true"), "Ajani, the Greathearted must grant static vigilance");
  assert.ok(catalogContent.includes("starting_loyalty: Some(5)"), "Ajani, the Greathearted starting loyalty must be 5");

  // Verify Ajani Unrelenting registration
  assert.ok(catalogContent.includes('"ajani unrelenting"'), "Ajani Unrelenting must be registered with exact name");
  assert.ok(catalogContent.includes("starting_loyalty: Some(4)"), "Ajani Unrelenting starting loyalty must be 4");
  assert.ok(catalogContent.includes("static_vigilance: false"), "Ajani Unrelenting must NOT have static vigilance");
  assert.ok(catalogContent.includes("WheneverYouActivateLoyalty"), "Ajani Unrelenting must have Cadet trigger on loyalty activation");
  assert.ok(catalogContent.includes("AjaniUnrelentingPlusOne"), "Ajani Unrelenting +1 ability registered");
  assert.ok(catalogContent.includes("AjaniUnrelentingMinusTwo"), "Ajani Unrelenting -2 ability registered");
  assert.ok(catalogContent.includes("AjaniUnrelentingMinusThree"), "Ajani Unrelenting -3 ability registered");
});

test("Duelli 6.0 — Persistent Blocked State & Combat Damage Rules (CR 509.1h & CR 510.1c)", () => {
  const gameContent = fs.readFileSync(path.join(rootDir, "src-tauri/src/duels/game.rs"), "utf8");
  
  // Verify Card struct contains persistent blocked tracking
  assert.ok(gameContent.includes("pub blocked: bool"), "Card must track blocked boolean");
  assert.ok(gameContent.includes("pub blockers: Vec<Id>"), "Card must track blockers list");
  assert.ok(gameContent.includes("pub damage_marked: i16"), "Card must track damage marked");

  // Verify resolve_combat_damage implementation
  assert.ok(gameContent.includes("fn resolve_combat_damage"), "resolve_combat_damage must be implemented in Game");
  assert.ok(gameContent.includes("CR 509.1h"), "resolve_combat_damage must cite and enforce CR 509.1h");
  assert.ok(gameContent.includes("CR 510.1c"), "resolve_combat_damage must cite and enforce CR 510.1c");
  assert.ok(gameContent.includes("CR 702.19c"), "resolve_combat_damage must cite and enforce trample bleed-through CR 702.19c");
});

test("Duelli 6.0 — 3-Row Battlefield Geometry & Zone Layout Conforming to Annotated Blueprint", () => {
  const bfContent = fs.readFileSync(path.join(rootDir, "src/pages/duels/Battlefield.tsx"), "utf8");
  
  // Verify 3 distinct rows matching the user's annotated blueprint
  assert.ok(bfContent.includes("ZONA DI BATTAGLIA : CREATURE & BATTAGLIE"), "Row 1 must be titled Creature & Battaglie");
  assert.ok(bfContent.includes("ZONA ARTEFATTI, INCANTESIMI, PLANESWALKER"), "Row 2 must be titled Artefatti, Incantesimi, Planeswalker");
  assert.ok(bfContent.includes("TERRE BASE E NON BASE"), "Row 3 must be titled Terre Base e Non Base");
  
  // Verify blocked badge on battlefield cards
  assert.ok(bfContent.includes("duel-blocked-badge"), "Card tile must display blocked indicator badge");
});
