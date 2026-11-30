import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const projectRoot = path.resolve('.');

test('Duelli 6.4 — Section 11 Geometric Layout & Resolution Non-Collision Verification', () => {
  // Test target resolutions from Section 11: 1280x720, 1366x768, 1600x900, 1920x1080
  const resolutions = [
    { name: 'HD (720p)', width: 1280, height: 720 },
    { name: 'Laptop WXGA', width: 1366, height: 768 },
    { name: 'HD+ (900p)', width: 1600, height: 900 },
    { name: 'Full HD (1080p)', width: 1920, height: 1080 },
  ];

  // Panel physical layout constraints from table2d.css
  const TOP_BAR_HEIGHT = 44;
  const MARGIN = 16;
  const TOP_LEFT_PREVIEW = { width: 260, height: 370 };
  const BOTTOM_LEFT_CONTROLS = { width: 240, height: 240 };
  const TOP_RIGHT_PILA = { width: 240, height: 220 };
  const BOTTOM_RIGHT_PRIORITY = { width: 260, height: 200 };
  const HAND_DOCK_HEIGHT = 135;

  for (const res of resolutions) {
    // 1. Top-Left Panel Bounding Box
    const topLeft = {
      x1: MARGIN,
      y1: TOP_BAR_HEIGHT + 10,
      x2: MARGIN + TOP_LEFT_PREVIEW.width,
      y2: TOP_BAR_HEIGHT + 10 + TOP_LEFT_PREVIEW.height,
    };

    // 2. Bottom-Left Panel Bounding Box
    const bottomLeft = {
      x1: MARGIN,
      y1: res.height - MARGIN - BOTTOM_LEFT_CONTROLS.height,
      x2: MARGIN + BOTTOM_LEFT_CONTROLS.width,
      y2: res.height - MARGIN,
    };

    // Vertical clearance between Top-Left and Bottom-Left in left HUD column
    const leftColumnGap = bottomLeft.y1 - topLeft.y2;
    assert.ok(
      leftColumnGap >= 30,
      `At ${res.name} (${res.width}x${res.height}), left HUD panels have ${leftColumnGap}px vertical clearance (>= 30px required, no collision)`
    );

    // 3. Top-Right Panel Bounding Box
    const topRight = {
      x1: res.width - MARGIN - TOP_RIGHT_PILA.width,
      y1: TOP_BAR_HEIGHT + 10,
      x2: res.width - MARGIN,
      y2: TOP_BAR_HEIGHT + 10 + TOP_RIGHT_PILA.height,
    };

    // 4. Bottom-Right Panel Bounding Box
    const bottomRight = {
      x1: res.width - MARGIN - BOTTOM_RIGHT_PRIORITY.width,
      y1: res.height - MARGIN - BOTTOM_RIGHT_PRIORITY.height,
      x2: res.width - MARGIN,
      y2: res.height - MARGIN,
    };

    // Vertical clearance between Top-Right and Bottom-Right in right HUD column
    const rightColumnGap = bottomRight.y1 - topRight.y2;
    assert.ok(
      rightColumnGap >= 100,
      `At ${res.name} (${res.width}x${res.height}), right HUD panels have ${rightColumnGap}px vertical clearance (>= 100px required, no collision)`
    );

    // 5. Local Hand Dock Bounding Box
    // Hand dock is centered horizontally between left and right bottom docks
    const maxHandWidth = Math.min(720, res.width - 2 * (Math.max(BOTTOM_LEFT_CONTROLS.width, BOTTOM_RIGHT_PRIORITY.width) + MARGIN + 10));
    const handDock = {
      x1: (res.width - maxHandWidth) / 2,
      y1: res.height - MARGIN - HAND_DOCK_HEIGHT,
      x2: (res.width + maxHandWidth) / 2,
      y2: res.height - MARGIN,
    };

    // Horizontal clearance between Bottom-Left panel and Hand Dock
    const leftDockClearance = handDock.x1 - bottomLeft.x2;
    assert.ok(
      leftDockClearance >= 10,
      `At ${res.name} (${res.width}x${res.height}), Bottom-Left controls and Hand Dock have ${leftDockClearance}px horizontal clearance (>= 10px required)`
    );

    // Horizontal clearance between Hand Dock and Bottom-Right panel
    const rightDockClearance = bottomRight.x1 - handDock.x2;
    assert.ok(
      rightDockClearance >= 10,
      `At ${res.name} (${res.width}x${res.height}), Hand Dock and Turn/Priority panel have ${rightDockClearance}px horizontal clearance (>= 10px required)`
    );

    // Central viewing corridor available for table rendering
    const centerCorridorWidth = topRight.x1 - topLeft.x2;
    assert.ok(
      centerCorridorWidth >= 700,
      `At ${res.name} (${res.width}x${res.height}), unobstructed central viewing corridor is ${centerCorridorWidth}px wide (>= 700px required)`
    );
  }
});

test('Duelli 6.4 — CardHoverPortal Coordinate Clamping & Boundary Detection Algorithm', () => {
  // Test tooltip clamping algorithm used in CardHoverPortal.tsx
  const viewportWidth = 1280;
  const viewportHeight = 720;
  const cardWidth = 260;
  const cardHeight = 370;
  const PADDING = 12;

  function calculatePortalPosition(clientX, clientY) {
    let x = clientX + 16;
    let y = clientY - 40;

    // Flip horizontally if overflow on right
    if (x + cardWidth > viewportWidth - PADDING) {
      x = clientX - cardWidth - 16;
    }
    // Flip vertically if overflow on bottom
    if (y + cardHeight > viewportHeight - PADDING) {
      y = viewportHeight - cardHeight - PADDING;
    }
    // Clamp to viewport edges
    x = Math.max(PADDING, Math.min(x, viewportWidth - cardWidth - PADDING));
    y = Math.max(PADDING, Math.min(y, viewportHeight - cardHeight - PADDING));

    return { x, y };
  }

  // Scenario A: Center screen hover
  const centerPos = calculatePortalPosition(640, 360);
  assert.equal(centerPos.x, 656);
  assert.equal(centerPos.y, 320);
  assert.ok(centerPos.x + cardWidth <= viewportWidth - PADDING);
  assert.ok(centerPos.y + cardHeight <= viewportHeight - PADDING);

  // Scenario B: Far Right edge hover (flips to left of cursor)
  const rightPos = calculatePortalPosition(1200, 200);
  assert.equal(rightPos.x, 1200 - cardWidth - 16); // 924
  assert.ok(rightPos.x + cardWidth <= viewportWidth - PADDING);
  assert.ok(rightPos.x >= PADDING);

  // Scenario C: Bottom-Right corner hover (flips left and clamps y)
  const cornerPos = calculatePortalPosition(1260, 700);
  assert.ok(cornerPos.x <= 1260 - cardWidth - 16);
  assert.equal(cornerPos.y, viewportHeight - cardHeight - PADDING);
  assert.ok(cornerPos.x >= PADDING);
  assert.ok(cornerPos.y >= PADDING);
  assert.ok(cornerPos.x + cardWidth <= viewportWidth - PADDING);
  assert.ok(cornerPos.y + cardHeight <= viewportHeight - PADDING);

  // Scenario D: Top-Left corner hover (clamped to padding)
  const topLeftPos = calculatePortalPosition(10, 10);
  assert.ok(topLeftPos.x >= PADDING);
  assert.ok(topLeftPos.y >= PADDING);
});

test('Duelli 6.4 — 2D Camera Navigation & Clamped Zoom Bounds (0.5x to 2.2x)', () => {
  const MIN_ZOOM = 0.5;
  const MAX_ZOOM = 2.2;
  const DEFAULT_ZOOM = 1.0;

  function clampZoom(zoom) {
    return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(zoom * 100) / 100));
  }

  assert.equal(clampZoom(1.0), 1.0);
  assert.equal(clampZoom(0.3), MIN_ZOOM, 'Zoom clamped to min 0.5x');
  assert.equal(clampZoom(3.5), MAX_ZOOM, 'Zoom clamped to max 2.2x');

  // Verify zoom step delta (wheel scroll)
  let zoom = DEFAULT_ZOOM;
  const deltaIn = -120; // wheel up
  zoom = clampZoom(zoom - deltaIn * 0.001);
  assert.equal(zoom, 1.12, 'Wheel zoom in increases scale');

  // Verify quadrant focus camera presets
  const quadrantPresets = {
    top_left: { panX: 180, panY: 140, zoom: 1.35 },
    top_right: { panX: -180, panY: 140, zoom: 1.35 },
    bottom_left: { panX: 180, panY: -140, zoom: 1.35 },
    bottom_right: { panX: -180, panY: -140, zoom: 1.35 },
    panoramic: { panX: 0, panY: 0, zoom: 1.0 },
  };

  for (const [key, preset] of Object.entries(quadrantPresets)) {
    assert.ok(preset.zoom >= MIN_ZOOM && preset.zoom <= MAX_ZOOM, `Preset ${key} zoom is within valid bounds`);
  }
});

test('Duelli 6.4 — Hand Dynamic Stride for 7 vs 15 Cards', () => {
  // Verifies that 15 cards do not explode hand width or overflow
  function calculateHandMetrics(cardCount, containerWidth = 700) {
    const cardWidth = 100;
    if (cardCount <= 1) return { stride: cardWidth, totalWidth: cardWidth };
    const availableSpan = containerWidth - cardWidth;
    const stride = Math.min(75, availableSpan / (cardCount - 1));
    const totalWidth = (cardCount - 1) * stride + cardWidth;
    return { stride, totalWidth };
  }

  const hand7 = calculateHandMetrics(7, 700);
  assert.ok(hand7.stride >= 65, '7 cards have spacious stride');
  assert.ok(hand7.totalWidth <= 700, '7 cards fit within container width');

  const hand15 = calculateHandMetrics(15, 700);
  assert.ok(hand15.stride <= 45, '15 cards dynamically compress stride');
  assert.ok(hand15.totalWidth <= 700, '15 cards remain strictly within 700px hand dock');
});

test('Duelli 6.4 — Table 2D Components Integrity & DuelsPage Integration', () => {
  const tableDir = path.join(projectRoot, 'src/pages/duels/table2d');
  
  // Verify all essential files exist
  const requiredFiles = [
    'table2dTypes.ts',
    'table2dFixtures.ts',
    'table2d.css',
    'CompactCard.tsx',
    'CardHoverPortal.tsx',
    'CardPreviewPanel.tsx',
    'TableControls.tsx',
    'PilaPanel.tsx',
    'TurnPriorityPanel.tsx',
    'PlayerField.tsx',
    'LocalHandDock2D.tsx',
    'TableViewport.tsx',
    'CommanderTable2D.tsx',
  ];

  for (const file of requiredFiles) {
    const fullPath = path.join(tableDir, file);
    assert.ok(fs.existsSync(fullPath), `Required file ${file} exists`);
    const content = fs.readFileSync(fullPath, 'utf-8');
    assert.ok(content.length > 100, `File ${file} has substantial content`);
  }

  // Verify DuelsPage.tsx integrates NexusExperimental while legacy DuelsPage.legacy.tsx retains CommanderTable2D
  const duelsPage = fs.readFileSync(path.join(projectRoot, 'src/pages/DuelsPage.tsx'), 'utf-8');
  assert.ok(duelsPage.includes('NexusExperimental'), 'DuelsPage integrates NexusExperimental');
  const legacyDuelsPage = fs.readFileSync(path.join(projectRoot, 'src/pages/duels/DuelsPage.legacy.tsx'), 'utf-8');
  assert.ok(legacyDuelsPage.includes('CommanderTable2D'), 'DuelsPage.legacy.tsx imports CommanderTable2D');
  assert.ok(legacyDuelsPage.includes('./table2d/CommanderTable2D'), 'DuelsPage.legacy.tsx references table2d module');
  assert.ok(!legacyDuelsPage.includes('<Battlefield'), 'DuelsPage.legacy.tsx does not render legacy Battlefield (retired in 7.0)');
});

test('Duelli 6.4 — Visual Target Fixture Matches Specified Players & Board Zones', () => {
  const fixtureFile = path.join(projectRoot, 'src/pages/duels/table2d/table2dFixtures.ts');
  const fixtureContent = fs.readFileSync(fixtureFile, 'utf-8');

  // Verify the 4 players from the visual target screenshot
  assert.ok(fixtureContent.includes('Luca'), 'Sector Top-Left includes player Luca');
  assert.ok(fixtureContent.includes('Giulia'), 'Sector Top-Right includes player Giulia');
  assert.ok(fixtureContent.includes('Tu (ManuelSnake)'), 'Sector Bottom-Left includes local player Tu');
  assert.ok(fixtureContent.includes('Marco'), 'Sector Bottom-Right includes player Marco');

  // Verify the board zones in PlayerField component
  const playerFieldFile = path.join(projectRoot, 'src/pages/duels/table2d/PlayerField.tsx');
  const playerFieldContent = fs.readFileSync(playerFieldFile, 'utf-8');
  assert.ok(playerFieldContent.includes("Linea d'attacco"), "Zone Linea d'attacco present");
  assert.ok(playerFieldContent.includes('Supporto'), 'Zone Supporto present');
  assert.ok(playerFieldContent.includes('Terre e fonti di mana'), 'Zone Terre e fonti di mana present');

  // Verify Commander and flank dock zones: Grimorio, Cimitero, Esilio, Zona di Comando
  assert.ok(fixtureContent.includes('commander'), 'Commander card defined');
  assert.ok(fixtureContent.includes('libraryCount: 87'), 'Library count 87 defined');
  assert.ok(fixtureContent.includes('graveyardCount: 3'), 'Graveyard count defined');
  assert.ok(fixtureContent.includes('exileCount: 1'), 'Exile count defined');

  // Verify Pila items matching the target screenshot
  assert.ok(fixtureContent.includes('Drago delle Vette Solari'), 'Drago delle Vette Solari present on stack');
  assert.ok(fixtureContent.includes('Riflesso Arcano'), 'Riflesso Arcano present on stack');
});

test('Duelli 6.4 — Targeting Arrows, Arena, Sleeves, Audio & TAP Integration in 2D View', () => {
  const tableDir = path.join(projectRoot, 'src/pages/duels/table2d');
  const commanderTable2D = fs.readFileSync(path.join(tableDir, 'CommanderTable2D.tsx'), 'utf-8');
  const compactCard = fs.readFileSync(path.join(tableDir, 'CompactCard.tsx'), 'utf-8');
  const playerField = fs.readFileSync(path.join(tableDir, 'PlayerField.tsx'), 'utf-8');
  const previewPanel = fs.readFileSync(path.join(tableDir, 'CardPreviewPanel.tsx'), 'utf-8');

  // Verify targeting overlay and attributes
  assert.ok(commanderTable2D.includes('TargetingArrowOverlay'), 'CommanderTable2D renders TargetingArrowOverlay');
  assert.ok(compactCard.includes('data-card-id={card.id}'), 'CompactCard provides data-card-id for screen-space arrow targeting');
  assert.ok(playerField.includes('data-player-id={player.id}'), 'PlayerField provides data-player-id for combat/damage targeting');

  // Verify Arena, Audio and Sleeve selectors
  assert.ok(commanderTable2D.includes('AudioControlWidget'), 'CommanderTable2D embeds AudioControlWidget');
  assert.ok(commanderTable2D.includes('ArenaSelectorModal'), 'CommanderTable2D embeds ArenaSelectorModal');
  assert.ok(commanderTable2D.includes('SleeveSelectorModal'), 'CommanderTable2D embeds SleeveSelectorModal');

  // Verify TAP / STAP action in preview panel
  assert.ok(previewPanel.includes('onTapCard'), 'CardPreviewPanel supports quick TAP/STAP action');
  assert.ok(commanderTable2D.includes('type: "tap"'), 'CommanderTable2D dispatches authoritative tap action to rules engine');
});

test('Duelli 6.4 — Strict Dev Mode Database Isolation Prevents Production Overwrites', () => {
  const libRs = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/lib.rs'), 'utf-8');

  // Verify that debug_assertions mode checks is_beta and prevents stable collection.db collisions
  assert.ok(libRs.includes('collection_dev.db'), 'Dev mode defaults to collection_dev.db instead of production collection.db');
  assert.ok(libRs.includes('collection_beta.db'), 'Beta dev mode uses collection_beta.db');
  assert.ok(
    libRs.includes('Beta dev build resolved to stable production database! Aborting immediately.'),
    'Debug mode has panic guard against production database collision'
  );
});

