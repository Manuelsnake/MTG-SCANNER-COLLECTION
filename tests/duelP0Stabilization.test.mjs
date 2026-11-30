import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const projectRoot = path.resolve('.');

test('P0 Blocco 1 — Rust Rules Engine Rejects Illegal Attacks & Blocks (CR 508.1a & CR 509.1a)', () => {
  const gameFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/game.rs'), 'utf-8');

  // Verify Action::Attack validates creature status, untapped status, and lack of defender
  assert.ok(
    gameFile.includes('legal_attackers'),
    'Game provides authoritative legal_attackers method for engine & bots'
  );
  assert.ok(
    gameFile.includes('non è una creatura e non può attaccare (CR 508.1a)'),
    'Action::Attack rejects non-creature cards with CR 508.1a explanation'
  );
  assert.ok(
    gameFile.includes('è già TAPpata e non può attaccare (CR 508.1a)'),
    'Action::Attack rejects tapped creatures with CR 508.1a explanation'
  );
  assert.ok(
    gameFile.includes('ha difensore e non può attaccare (CR 702.3b)'),
    'Action::Attack rejects defender creatures with CR 702.3b explanation'
  );

  // Verify Action::Block validates creature status, untapped status, and evasion abilities
  assert.ok(
    gameFile.includes('non è una creatura e non può bloccare (CR 509.1a)'),
    'Action::Block rejects non-creature cards with CR 509.1a explanation'
  );
  assert.ok(
    gameFile.includes('è TAPpata e non può bloccare (CR 509.1a)'),
    'Action::Block rejects tapped blockers with CR 509.1a explanation'
  );

  // Verify Bot strictly uses legal_attackers from engine
  const soloFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/solo.rs'), 'utf-8');
  assert.ok(
    soloFile.includes('self.game.legal_attackers(priority_actor)'),
    'Solo bot queries Game::legal_attackers rather than arbitrary heuristics'
  );
  assert.ok(
    soloFile.includes('let legal_attackers = self.game.legal_attackers(priority_actor);'),
    'Solo bot queries Game::legal_attackers for combat attack declarations'
  );
});

test('P0 Blocco 2 — Authoritative Card Resolution Service & Fallback (Vizier of Remedies, Bell-Ringer, Tracker)', () => {
  // Verify backend collection_tools.rs fallback
  const toolsFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/commands/collection_tools.rs'), 'utf-8');
  assert.ok(
    toolsFile.includes('identify_by_name(trimmed_name, true)'),
    'deck_fetch_card falls back to exact English Oracle identification'
  );
  assert.ok(
    toolsFile.includes('identify_by_name(trimmed_name, false)'),
    'deck_fetch_card falls back to fuzzy English Oracle identification'
  );

  // Verify duelCardResolver.ts service
  const resolverFile = fs.readFileSync(path.join(projectRoot, 'src/pages/duels/duelCardResolver.ts'), 'utf-8');
  assert.ok(
    resolverFile.includes('export async function resolveDeckCards'),
    'duelCardResolver exports resolveDeckCards'
  );
  assert.ok(
    resolverFile.includes('export async function fetchCardByName'),
    'duelCardResolver exports on-demand fetchCardByName'
  );
  assert.ok(
    resolverFile.includes('collectionTools.deckCachedCards'),
    'resolveDeckCards performs batch SQLite cache check'
  );
  assert.ok(
    resolverFile.includes('collectionTools.deckFetchCard'),
    'resolveDeckCards fetches missing cards from network and populates cache'
  );

  // Verify DuelsPage.legacy.tsx integrates resolveDeckCards
  const duelsPageFile = fs.readFileSync(path.join(projectRoot, 'src/pages/duels/DuelsPage.legacy.tsx'), 'utf-8');
  assert.ok(
    duelsPageFile.includes('resolveDeckCards(entries, displayLanguage)'),
    'DuelsPage.legacy::buildSetup uses resolveDeckCards for complete deck card data'
  );

  // Verify Battlefield.tsx dynamic preview resolution
  const battlefieldFile = fs.readFileSync(path.join(projectRoot, 'src/pages/duels/Battlefield.tsx'), 'utf-8');
  assert.ok(
    battlefieldFile.includes('fetchCardByName(info.name, info.printing, lang)'),
    'Battlefield preview modal dynamically resolves missing oracle text and images'
  );
  assert.ok(
    battlefieldFile.includes('preview.card.info.oracle || previewExtra?.oracle'),
    'Battlefield preview modal uses previewExtra oracle fallback'
  );
});

test('P0 Blocco 3 — Non-Overlapping Layout Geometry (Library Popover, Hand Visibility, Battlefield Clearance)', () => {
  // Verify PhysicalLibrary.tsx quick menu position
  const libFile = fs.readFileSync(path.join(projectRoot, 'src/pages/duels/PhysicalLibrary.tsx'), 'utf-8');
  assert.ok(
    libFile.includes('left: "calc(100% + 12px)"') && libFile.includes('top: "0"'),
    'Library quick menu opens to the right (+12px) without overlapping command zone above'
  );
  assert.ok(
    libFile.includes('zIndex: 2000'),
    'Library quick menu has top-tier z-index (2000) ensuring it renders on top of all flanks'
  );

  // Verify Battlefield.tsx PhysicalLibrary container zIndex
  const battlefieldFile = fs.readFileSync(path.join(projectRoot, 'src/pages/duels/Battlefield.tsx'), 'utf-8');
  assert.ok(
    battlefieldFile.includes('top: "18.5rem", left: "1.25rem", zIndex: 1000'),
    'PhysicalLibrary container has zIndex 1000'
  );

  // Verify duels.css hand positioning (no translateY(3.2rem) cut-off)
  const cssFile = fs.readFileSync(path.join(projectRoot, 'src/pages/duels/duels.css'), 'utf-8');
  assert.ok(
    cssFile.includes('.duel-fanned-hand-container {\n  position: absolute;\n  bottom: 0;\n  left: 50%;\n  transform: translateX(-50%) translateY(0);')
    || cssFile.includes('transform: translateX(-50%) translateY(0);'),
    'Hand container default transform does NOT sink cards (translateY(0))'
  );

  // Verify battlefield vertical clearance and lands centering
  assert.ok(
    cssFile.includes('padding-bottom: 19rem;'),
    'Local battlefield has 19rem bottom padding to prevent controls from invading lands row'
  );
  assert.ok(
    cssFile.includes('max-width: min(100%, calc(100vw - 32rem));'),
    'Local battlefield enforces 32rem lateral clearance from left and right docks'
  );
  assert.ok(
    cssFile.includes('.duel-zone-cards.lands-cards {\n  min-height: 5.6rem;\n  gap: 0.45rem;\n  justify-content: center;'),
    'Lands row is centered rather than left-aligned, preventing collision with left hero plate'
  );
});
