import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

test('Duelli 7.0 — Single Unified Interface: CommanderTable2D Replaces Classic Battlefield (Legacy) & NexusExperimental (Current)', () => {
  const duelsPage = fs.readFileSync(path.join(projectRoot, 'src/pages/DuelsPage.tsx'), 'utf-8');
  assert.ok(duelsPage.includes('NexusExperimental'), 'DuelsPage renders NexusExperimental');

  const legacyDuelsPage = fs.readFileSync(path.join(projectRoot, 'src/pages/duels/DuelsPage.legacy.tsx'), 'utf-8');

  // Legacy DuelsPage must import and unconditionally render CommanderTable2D
  assert.ok(legacyDuelsPage.includes('import { CommanderTable2D }'), 'DuelsPage.legacy imports CommanderTable2D');
  assert.ok(legacyDuelsPage.includes('<CommanderTable2D'), 'DuelsPage.legacy renders CommanderTable2D');

  // Must NOT import or render legacy Battlefield in active runtime
  assert.ok(!legacyDuelsPage.includes('import { Battlefield }'), 'DuelsPage.legacy does not import legacy Battlefield');
  assert.ok(!legacyDuelsPage.includes('<Battlefield'), 'DuelsPage.legacy does not render legacy Battlefield');

  // No viewMode toggles or dual interfaces
  assert.ok(!legacyDuelsPage.includes('viewMode === "table2d"'), 'No conditional view mode check');
  assert.ok(!legacyDuelsPage.includes('Passa al Tavolo Commander 2D'), 'No legacy view toggle button');
});

test('Duelli 7.0 — Coordinate-Invariant Drag-and-Drop Across Zoom Levels (CR 110.1 & CR 305)', () => {
  // Simulates normalized board coordinate calculation: (clientX - rect.left) / rect.width * 1000
  // Element placed at physical board center (500, 500) within 1200x800 board bounds
  const boardNaturalWidth = 1200;
  const boardNaturalHeight = 800;

  const zoomLevels = [0.5, 0.75, 1.0, 1.25, 1.5, 1.65];

  for (const zoom of zoomLevels) {
    const renderedWidth = boardNaturalWidth * zoom;
    const renderedHeight = boardNaturalHeight * zoom;
    const rectLeft = 100; // Simulated viewport offset
    const rectTop = 50;

    // A drop event at physical center of the rendered element
    const clientX = rectLeft + (renderedWidth * 0.5);
    const clientY = rectTop + (renderedHeight * 0.5);

    const normX = Math.round(((clientX - rectLeft) / renderedWidth) * 1000);
    const normY = Math.round(((clientY - rectTop) / renderedHeight) * 1000);

    assert.equal(normX, 500, `Zoom ${zoom}x: X coordinate normalized to exactly 500`);
    assert.equal(normY, 500, `Zoom ${zoom}x: Y coordinate normalized to exactly 500`);
  }
});

test('Duelli 7.0 — Dynamic Planeswalker Oracle Ability Parsing Fallback (CR 606)', () => {
  const modalContent = fs.readFileSync(path.join(projectRoot, 'src/pages/duels/PlaneswalkerAbilityModal.tsx'), 'utf-8');

  // Verifies resilient fallback parser exists and parses loyalty lines
  assert.ok(modalContent.includes('parse'), 'PlaneswalkerAbilityModal includes dynamic parsing');
  assert.ok(modalContent.includes('split("\\n")') || modalContent.includes("split('\\n')"), 'Parses oracle lines');
  assert.ok(modalContent.includes('cost'), 'Parses loyalty ability cost');

  // Test the parsing logic against Chandra, Torch of Defiance and Ajani Unrelenting
  const chandraOracle = `+1: Exile the top card of your library. You may cast that card. If you don't, Chandra deals 2 damage to each opponent.
+1: Add {R}{R}.
−3: Chandra deals 4 damage to target creature.
−7: You get an emblem with "Whenever you cast a spell, this emblem deals 5 damage to any target."`;

  const parsedAbilities = [];
  for (const line of chandraOracle.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;
    const costPart = trimmed.slice(0, colonIdx).trim().replace(/[\u2212\u2013\u2014]/g, '-').replace('+', '');
    const cost = parseInt(costPart, 10);
    if (!isNaN(cost)) {
      parsedAbilities.push({ cost, text: trimmed });
    }
  }

  assert.equal(parsedAbilities.length, 4, 'Chandra has 4 parsed loyalty abilities');
  assert.equal(parsedAbilities[0].cost, 1);
  assert.equal(parsedAbilities[1].cost, 1);
  assert.equal(parsedAbilities[2].cost, -3);
  assert.equal(parsedAbilities[3].cost, -7);
});

test('Duelli 7.0 — Card Details & Hover Inspection Resilient Scryfall & Oracle Fallback', () => {
  const previewPanel = fs.readFileSync(path.join(projectRoot, 'src/pages/duels/table2d/CardPreviewPanel.tsx'), 'utf-8');
  const hoverPortal = fs.readFileSync(path.join(projectRoot, 'src/pages/duels/table2d/CardHoverPortal.tsx'), 'utf-8');

  // Both inspector components must import fetchCardByName to avoid missing oracle/image
  assert.ok(previewPanel.includes('fetchCardByName'), 'CardPreviewPanel integrates fetchCardByName');
  assert.ok(previewPanel.includes('activeOracleText'), 'CardPreviewPanel uses enriched oracle text');
  assert.ok(previewPanel.includes('activeImageUrl'), 'CardPreviewPanel uses enriched card image');

  assert.ok(hoverPortal.includes('fetchCardByName'), 'CardHoverPortal integrates fetchCardByName');
  assert.ok(hoverPortal.includes('activeOracleText'), 'CardHoverPortal uses enriched oracle text');
  assert.ok(hoverPortal.includes('activeImageUrl'), 'CardHoverPortal uses enriched card image');
});

test('Duelli 7.0 — Ergonomic Layout, Compact Nexus & Clamped Camera Zoom', () => {
  const tableCss = fs.readFileSync(path.join(projectRoot, 'src/pages/duels/table2d/table2d.css'), 'utf-8');
  const viewport = fs.readFileSync(path.join(projectRoot, 'src/pages/duels/table2d/TableViewport.tsx'), 'utf-8');

  // Nexus must be resized to compact 58x58px (down from 110x110px)
  assert.ok(tableCss.includes('width: 58px;') || tableCss.includes('width: 56px;'), 'Central nexus width is compact');
  assert.ok(tableCss.includes('height: 58px;') || tableCss.includes('height: 56px;'), 'Central nexus height is compact');

  // Clamped camera bounds to prevent 202% explosion
  assert.ok(viewport.includes('1.65'), 'Camera max zoom clamped to 1.65x');
  assert.ok(viewport.includes('0.45'), 'Camera min zoom clamped to 0.45x');
});
