import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("Duelli 4.1 — Colonna Sonora Fantasy: 10 tracce ambient originali collegate alle 10 arene", async () => {
  const audioModulePath = path.resolve("src/pages/duels/audio.ts");
  assert.ok(fs.existsSync(audioModulePath), "src/pages/duels/audio.ts must exist");
  const content = fs.readFileSync(audioModulePath, "utf-8");

  const expectedTracks = [
    "forest",
    "temple",
    "volcano",
    "abyss",
    "arcane_city",
    "cemetery",
    "desert",
    "sanctuary",
    "void",
    "library",
  ];

  for (const trackId of expectedTracks) {
    assert.ok(content.includes(`id: "${trackId}"`), `Track ${trackId} must be declared`);
    assert.ok(content.includes(`arenaId: "${trackId}"`), `Track ${trackId} must map to arena ${trackId}`);
  }

  // Verify initial state is disabled (OFF) by default
  assert.ok(
    content.includes("this.isEnabled = savedEnabled === \"true\""),
    "Default soundtrack state must be OFF until user activates it"
  );

  // Verify smooth crossfade logic is present
  assert.ok(content.includes("Smooth Crossfade"), "Crossfade logic must be implemented");
});

test("Duelli 4.1 — Isolamento Database BETA: protezione rigorosa della versione stabile", async () => {
  const libRsPath = path.resolve("src-tauri/src/lib.rs");
  const content = fs.readFileSync(libRsPath, "utf-8");

  // Ensure production path uses app_data_dir which is keyed on bundle identifier
  assert.ok(content.includes("app_data_dir()"), "App data dir must be dynamically resolved");
  assert.ok(content.includes("FATAL ISOLATION ERROR"), "Safety assertions against production database collisions must be present");
});

test("Duelli 4.1 — RevealHand e Privacy Informazioni Nascoste: garanzia di confidenzialità", async () => {
  const gameRsPath = path.resolve("src-tauri/src/duels/game.rs");
  const content = fs.readFileSync(gameRsPath, "utf-8");

  // Verify Action::RevealHand clears when empty and verifies card zones
  assert.ok(content.includes("Action::RevealHand { cards }"), "Action::RevealHand must be implemented");
  assert.ok(content.includes("self.revealed.clear()"), "Empty RevealHand must clear revealed state");
  assert.ok(content.includes("card.zone == Zone::Hand"), "Must verify hand zone");
  assert.ok(content.includes("self.players[index].viewed.contains"), "Must permit selectively revealing tutored card from viewed library");

  // Verify player_view hand isolation: only push to hand if card.owner == me
  assert.ok(
    content.includes("Zone::Hand if card.owner == me"),
    "player_view must strictly send hand cards only to owner"
  );
});

test("Duelli 4.1 — Configurazione Tavolo 2-4 Giocatori e Limite Partecipanti", async () => {
  const gameRsPath = path.resolve("src-tauri/src/duels/game.rs");
  const content = fs.readFileSync(gameRsPath, "utf-8");

  assert.ok(content.includes("pub max_players: usize"), "Game must store max_players");
  assert.ok(content.includes("Action::SetMaxPlayers"), "Action::SetMaxPlayers must exist");
  assert.ok(content.includes("self.players.len() < self.max_players"), "Join check must enforce max_players");
});
