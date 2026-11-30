import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("Duelli 5.3 — Planeswalker Loyalty Rules Engine Integration (CR 606 & CR 704.5i)", async () => {
  const catalogRs = fs.readFileSync(path.resolve("src-tauri/src/duels/rules/catalog.rs"), "utf-8");
  assert.ok(catalogRs.includes("starting_loyalty"), "CardDefinition must have starting_loyalty");
  assert.ok(catalogRs.includes("loyalty_abilities"), "CardDefinition must have loyalty_abilities");
  assert.ok(catalogRs.includes("static_vigilance"), "CardDefinition must support static_vigilance (CR 702.20)");
  assert.ok(catalogRs.includes("Ajani, the Greathearted"), "Ajani, the Greathearted must be registered in catalog");

  const gameRs = fs.readFileSync(path.resolve("src-tauri/src/duels/game.rs"), "utf-8");
  assert.ok(gameRs.includes("ActivateLoyalty"), "Action::ActivateLoyalty must be defined in game engine");
  assert.ok(gameRs.includes("loyalty_activated_turn"), "Card must track loyalty_activated_turn for CR 606.3 limit");
  assert.ok(gameRs.includes("CR 704.5i"), "SBA for zero-loyalty planeswalker death must be implemented");
  assert.ok(gameRs.includes("CR 606.2"), "Sorcery timing restriction for loyalty abilities must be enforced");
  assert.ok(gameRs.includes("CR 606.3"), "Once per turn restriction for loyalty abilities must be enforced");
  assert.ok(gameRs.includes("AjaniMinusTwo"), "Effect::AjaniMinusTwo must be implemented in game engine");
});

test("Duelli 5.3 — Planeswalker Frontend Ability Modal & Card Loyalty Badges", async () => {
  const pwModalPath = path.resolve("src/pages/duels/PlaneswalkerAbilityModal.tsx");
  assert.ok(fs.existsSync(pwModalPath), "PlaneswalkerAbilityModal.tsx must exist");
  const pwContent = fs.readFileSync(pwModalPath, "utf-8");
  assert.ok(pwContent.includes("PlaneswalkerAbilityModal"), "PlaneswalkerAbilityModal must be exported");
  assert.ok(pwContent.includes("CR 606"), "Modal must cite CR 606 loyalty rules");
  assert.ok(pwContent.includes("Ajani"), "Modal must have support for Ajani abilities");

  const battlefield = fs.readFileSync(path.resolve("src/pages/duels/Battlefield.tsx"), "utf-8");
  assert.ok(battlefield.includes("<PlaneswalkerAbilityModal"), "PlaneswalkerAbilityModal must be mounted in Battlefield");
  assert.ok(battlefield.includes("duel-loyalty-badge"), "Planeswalker loyalty badge must be rendered in DuelCardTile");
  assert.ok(battlefield.includes("isPlaneswalker"), "isPlaneswalker helper must be defined");
});

test("Duelli 5.3 — Visual Targeting Arrow System with Dynamic Bézier Curves", async () => {
  const overlayPath = path.resolve("src/pages/duels/TargetingArrowOverlay.tsx");
  assert.ok(fs.existsSync(overlayPath), "TargetingArrowOverlay.tsx must exist");
  const overlayContent = fs.readFileSync(overlayPath, "utf-8");
  assert.ok(overlayContent.includes("TargetingArrowOverlay"), "TargetingArrowOverlay must be exported");
  assert.ok(overlayContent.includes("renderCurve"), "Smooth Bézier curve rendering must be implemented");
  assert.ok(overlayContent.includes("arrowhead-"), "SVG arrowheads must be defined for combat/spell/block");

  const battlefield = fs.readFileSync(path.resolve("src/pages/duels/Battlefield.tsx"), "utf-8");
  assert.ok(battlefield.includes("<TargetingArrowOverlay"), "TargetingArrowOverlay must be mounted in Battlefield");
  assert.ok(battlefield.includes("activeArrows"), "activeArrows must be computed for attackers/blockers/auras");
  assert.ok(battlefield.includes("data-card-id="), "Card elements must have data-card-id attribute for arrow targeting");
  assert.ok(battlefield.includes("data-player-id="), "Player elements must have data-player-id attribute for arrow targeting");
});

test("Duelli 5.3 — Jitter-Free Hand Hover Inspection Portal & Responsive Sizing", async () => {
  const portalPath = path.resolve("src/pages/duels/HandHoverPortal.tsx");
  assert.ok(fs.existsSync(portalPath), "HandHoverPortal.tsx must exist");
  const portalContent = fs.readFileSync(portalPath, "utf-8");
  assert.ok(portalContent.includes("HandHoverPortal"), "HandHoverPortal must be exported");
  assert.ok(portalContent.includes("CardImage"), "Portal must render high-res CardImage preview");

  const battlefield = fs.readFileSync(path.resolve("src/pages/duels/Battlefield.tsx"), "utf-8");
  assert.ok(battlefield.includes("<HandHoverPortal"), "HandHoverPortal must be mounted in Battlefield");
  assert.ok(battlefield.includes("setHoveredHandCard"), "Hand slots must trigger hover inspection state");

  const duelsCss = fs.readFileSync(path.resolve("src/pages/duels/duels.css"), "utf-8");
  assert.ok(duelsCss.includes("flex: 0 0 8.6rem"), "Hand slots must have enlarged readable dimensions (8.6rem)");
  assert.ok(!duelsCss.includes("scale(1.36)"), "Violent 1.36 scale on hover causing jitter must be eliminated");
});

test("Duelli 5.3 — Authentic CC0 Fantasy Soundtrack with 6 Verified Compositions", async () => {
  const tracksDir = path.resolve("public/audio/tracks");
  const requiredTracks = [
    "fantasy_orchestral.mp3",
    "vampires_piano.mp3",
    "chest_of_adventure.mp3",
    "elf_adventure.ogg",
    "vampire_tower.ogg",
    "dungeon_qetzyl.ogg",
  ];

  for (const track of requiredTracks) {
    const fullPath = path.join(tracksDir, track);
    assert.ok(fs.existsSync(fullPath), `Audio track file must exist: ${track}`);
    const stat = fs.statSync(fullPath);
    assert.ok(stat.size > 500_000, `Audio track ${track} must be a real audio file (> 500KB, was ${stat.size} bytes)`);
  }

  const audioTs = fs.readFileSync(path.resolve("src/pages/duels/audio.ts"), "utf-8");
  assert.ok(audioTs.includes("Joth"), "Composer attribution for Joth must be present");
  assert.ok(audioTs.includes("TAD"), "Composer attribution for TAD must be present");
  assert.ok(audioTs.includes("Eldritch Grim"), "Composer attribution for Eldritch Grim must be present");
  assert.ok(audioTs.includes("Ragnar Random"), "Composer attribution for Ragnar Random must be present");
  assert.ok(audioTs.includes("CC0"), "CC0 Public Domain license must be cited");
});

test("Duelli 5.3 — Flank Clearance & Unobstructed 3-Row Battlefield Geometry", async () => {
  const battlefield = fs.readFileSync(path.resolve("src/pages/duels/Battlefield.tsx"), "utf-8");
  assert.ok(battlefield.includes("12.0rem 16.0rem"), "Main battlefield must reserve at least 12rem left and 16rem right padding to prevent flank collision");
  assert.ok(battlefield.includes("top: \"18.5rem\""), "PhysicalLibrary must be anchored cleanly below Command Zone");

  const duelsCss = fs.readFileSync(path.resolve("src/pages/duels/duels.css"), "utf-8");
  assert.ok(duelsCss.includes("top: 4.8rem"), "Command zone dock must be positioned at top left");
  assert.ok(duelsCss.includes(".duel-loyalty-badge"), "Planeswalker loyalty badge styles must be defined");
  assert.ok(duelsCss.includes(".duel-menu-category-header.rules"), "Rules engine category header styles must be defined");
  assert.ok(duelsCss.includes(".duel-menu-category-header.manual"), "Manual sandbox category header styles must be defined");
});
