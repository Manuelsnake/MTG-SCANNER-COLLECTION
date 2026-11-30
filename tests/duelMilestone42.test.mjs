import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("Duelli 4.2 — Automated Fabled Passage & Fetchlands Engine & UI", async () => {
  const gameRs = fs.readFileSync(path.resolve("src-tauri/src/duels/game.rs"), "utf-8");
  assert.ok(gameRs.includes("ActivatePassage"), "Action::ActivatePassage must be defined in game.rs");
  assert.ok(gameRs.includes("ResolvePassage"), "Action::ResolvePassage must be defined in game.rs");
  assert.ok(gameRs.includes("ActivateMana"), "Action::ActivateMana must be defined in game.rs");
  assert.ok(gameRs.includes("PassTurn"), "Action::PassTurn must be defined in game.rs");
  assert.ok(gameRs.includes("is_fabled && total_lands >= 4"), "Fabled passage CR 608 4+ lands untap check must be present");

  const modalPath = path.resolve("src/pages/duels/PassageSearchModal.tsx");
  assert.ok(fs.existsSync(modalPath), "PassageSearchModal.tsx must exist");
  const modalContent = fs.readFileSync(modalPath, "utf-8");
  assert.ok(modalContent.includes("Cerca Terra nel Grimorio"), "Passage modal title must be present");
  assert.ok(modalContent.includes("onSelectLand"), "Passage modal must allow selecting land");
});

test("Duelli 4.2 — Heuristic Solo Bot AI Opponent", async () => {
  const soloRs = fs.readFileSync(path.resolve("src-tauri/src/duels/solo.rs"), "utf-8");
  assert.ok(soloRs.includes("process_bots_and_autopass"), "Bot processing routine must exist in solo.rs");
  assert.ok(soloRs.includes("Action::Keep"), "Bot London Mulligan automation must exist");
  assert.ok(soloRs.includes("Action::Place"), "Bot automated land placement must exist");
  assert.ok(soloRs.includes("Action::Cast"), "Bot spell casting heuristic must exist");
  assert.ok(soloRs.includes("Action::Attack"), "Bot combat attack heuristic must exist");

  const legacyDuelsPage = fs.readFileSync(path.resolve("src/pages/duels/DuelsPage.legacy.tsx"), "utf-8");
  assert.ok(legacyDuelsPage.includes("Sfida contro Bot"), "Legacy Lobby Bot mode tab must be present");
  assert.ok(legacyDuelsPage.includes("randomizeBotDecks"), "Legacy random bot decks allocator must exist");
});

test("Duelli 4.2 — Scryfall Fallback e StylizedCardFallback per Carte Mancanti", async () => {
  const artworkTs = fs.readFileSync(path.resolve("src/pages/duels/artwork.ts"), "utf-8");
  assert.ok(artworkTs.includes("scryfallNamedFallback"), "scryfallNamedFallback function must exist");
  assert.ok(artworkTs.includes("api.scryfall.com/cards/named"), "Scryfall named endpoint URL must be generated");

  const duelArtwork = fs.readFileSync(path.resolve("src/pages/duels/DuelArtwork.tsx"), "utf-8");
  assert.ok(duelArtwork.includes("StylizedCardFallback"), "StylizedCardFallback MTG card frame component must be defined");
  assert.ok(duelArtwork.includes("duel-card-stylized-fallback"), "Stylized fallback class must be rendered");
});

test("Duelli 4.2 — London Mulligan Screen Redesign", async () => {
  const mulliganModal = fs.readFileSync(path.resolve("src/pages/duels/MulliganModal.tsx"), "utf-8");
  assert.ok(mulliganModal.includes("duel-mulligan-cards-rack"), "Cards rack container must exist");
  assert.ok(mulliganModal.includes("duel-mulligan-card-frame"), "Unsquished 2.5:3.5 card frames must exist");
  assert.ok(mulliganModal.includes("duel-mulligan-pinned-view"), "Pinned inspect drawer must exist");
  assert.ok(mulliganModal.includes("duel-mulligan-bottom-badge"), "Bottom tray badges must exist");
});

test("Duelli 4.2 — Audible Soundtrack & Test Chime", async () => {
  const audioTs = fs.readFileSync(path.resolve("src/pages/duels/audio.ts"), "utf-8");
  assert.ok(audioTs.includes("playTestTone"), "playTestTone fantasy chime must exist");
  assert.ok(audioTs.includes("0.75"), "Audio master multiplier must be audible");
  assert.ok(audioTs.includes("pointerdown"), "WebView2 autoplay unlock must be registered");
});
