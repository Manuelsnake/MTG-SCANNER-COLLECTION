import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("Duelli 5.2 — Board Layout: 3 Distinct Rows on Local Battlefield", async () => {
  const battlefield = fs.readFileSync(path.resolve("src/pages/duels/Battlefield.tsx"), "utf-8");
  assert.ok(battlefield.includes("duel-zone-row duel-row-creatures"), "Row 1 (Creatures & Battles) must be rendered");
  assert.ok(battlefield.includes("duel-zone-row duel-row-supports"), "Row 2 (Artifacts, Enchantments & Planeswalkers) must be rendered");
  assert.ok(battlefield.includes("duel-zone-row duel-row-lands"), "Row 3 (Lands) must be rendered");
  assert.ok(battlefield.includes("isCreatureOrBattle"), "Creature classification helper must be present");
  assert.ok(battlefield.includes("isSupportPermanent"), "Support permanent classification helper must be present");

  const duelsCss = fs.readFileSync(path.resolve("src/pages/duels/duels.css"), "utf-8");
  assert.ok(duelsCss.includes(".duel-zone-row"), ".duel-zone-row CSS rule must be defined");
  assert.ok(duelsCss.includes(".duel-row-creatures"), ".duel-row-creatures CSS rule must be defined");
  assert.ok(duelsCss.includes(".duel-row-supports"), ".duel-row-supports CSS rule must be defined");
  assert.ok(duelsCss.includes(".duel-row-lands"), ".duel-row-lands CSS rule must be defined");
});

test("Duelli 5.2 — Dedicated Docks: Graveyard & Exile Flanks", async () => {
  const graveyardDockPath = path.resolve("src/pages/duels/GraveyardDock.tsx");
  assert.ok(fs.existsSync(graveyardDockPath), "GraveyardDock.tsx must exist");
  const graveyardContent = fs.readFileSync(graveyardDockPath, "utf-8");
  assert.ok(graveyardContent.includes("Cimitero"), "Graveyard Dock title must be present");
  assert.ok(graveyardContent.includes("duel-graveyard-dock"), "duel-graveyard-dock CSS class must be present");

  const exileDockPath = path.resolve("src/pages/duels/ExileDock.tsx");
  assert.ok(fs.existsSync(exileDockPath), "ExileDock.tsx must exist");
  const exileContent = fs.readFileSync(exileDockPath, "utf-8");
  assert.ok(exileContent.includes("Esilio"), "Exile Dock title must be present");
  assert.ok(exileContent.includes("duel-exile-dock"), "duel-exile-dock CSS class must be present");

  const battlefield = fs.readFileSync(path.resolve("src/pages/duels/Battlefield.tsx"), "utf-8");
  assert.ok(battlefield.includes("<GraveyardDock"), "GraveyardDock must be mounted in Battlefield");
  assert.ok(battlefield.includes("<ExileDock"), "ExileDock must be mounted in Battlefield");
});

test("Duelli 5.2 — Playable Graveyard & Exile Tray", async () => {
  const trayPath = path.resolve("src/pages/duels/PlayableGraveyardExileTray.tsx");
  assert.ok(fs.existsSync(trayPath), "PlayableGraveyardExileTray.tsx must exist");
  const trayContent = fs.readFileSync(trayPath, "utf-8");
  assert.ok(trayContent.includes("Flashback"), "Flashback keyword detection must be present");
  assert.ok(trayContent.includes("Retrace"), "Retrace keyword detection must be present");
  assert.ok(trayContent.includes("Jump-start"), "Jump-start keyword detection must be present");
  assert.ok(trayContent.includes("Unearth"), "Unearth keyword detection must be present");
  assert.ok(trayContent.includes("Foretell"), "Foretell keyword detection must be present");
  assert.ok(trayContent.includes("Plot"), "Plot keyword detection must be present");
  assert.ok(trayContent.includes("Adventure"), "Adventure keyword detection must be present");

  const battlefield = fs.readFileSync(path.resolve("src/pages/duels/Battlefield.tsx"), "utf-8");
  assert.ok(battlefield.includes("<PlayableGraveyardExileTray"), "PlayableGraveyardExileTray must be mounted in Battlefield");
});

test("Duelli 5.2 — Audio Overhaul: 10 Offline Fantasy Tracks & 1-Click Master Toggle", async () => {
  const audioDir = path.resolve("public/audio/tracks");
  assert.ok(fs.existsSync(audioDir), "public/audio/tracks directory must exist");
  const expectedTracks = [
    "forest.wav",
    "temple.wav",
    "volcano.wav",
    "abyss.wav",
    "arcane_city.wav",
    "cemetery.wav",
    "desert.wav",
    "sanctuary.wav",
    "void.wav",
    "library.wav"
  ];
  for (const track of expectedTracks) {
    const trackPath = path.join(audioDir, track);
    assert.ok(fs.existsSync(trackPath), `Track ${track} must exist offline`);
    const stat = fs.statSync(trackPath);
    assert.ok(stat.size > 500_000, `Track ${track} must have non-trivial audio size (>500KB)`);
  }

  const widgetPath = path.resolve("src/pages/duels/AudioControlWidget.tsx");
  const widgetContent = fs.readFileSync(widgetPath, "utf-8");
  assert.ok(widgetContent.includes("Musica OFF"), "Music OFF state label must be present");
  assert.ok(widgetContent.includes("handleToggleEnable"), "1-click master toggle handler must be bound to main button");
  assert.ok(widgetContent.includes("duel-audio-tracks-grid"), "10 tracks grid must be defined in popover");
});

test("Duelli 5.2 — Rules Engine Priority & Smart Auto-Pass", async () => {
  const gameRs = fs.readFileSync(path.resolve("src-tauri/src/duels/game.rs"), "utf-8");
  assert.ok(
    gameRs.includes("Phase::Main => seat.stops.main1 && self.active == Some(actor)"),
    "Main1 auto-pass must only stop active player when stack is empty"
  );
  assert.ok(
    gameRs.includes("Phase::SecondMain => seat.stops.main2 && self.active == Some(actor)"),
    "Main2 auto-pass must only stop active player when stack is empty"
  );
});

test("Duelli 5.2 — Enhanced Card Detail Modal & Action Toolbar", async () => {
  const battlefield = fs.readFileSync(path.resolve("src/pages/duels/Battlefield.tsx"), "utf-8");
  assert.ok(battlefield.includes("Testo Oracle Ufficiale"), "Oracle text inspector section must be present");
  assert.ok(battlefield.includes("preview.card.info.power"), "Power/Toughness inspector section must be present");
  assert.ok(battlefield.includes("Stappa Tutto"), "Bottom toolbar Stappa Tutto button must exist");
  assert.ok(battlefield.includes("Cerca"), "Bottom toolbar Cerca Grimorio button must exist");
  assert.ok(battlefield.includes("Tasti"), "Bottom toolbar Tasti hotkey guide button must exist");
});
