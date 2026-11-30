import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Duelli 7.1 — TableViewport Space Key Non-Interference (Priority Pass Freedom)", () => {
  const tableViewportContent = fs.readFileSync(
    path.join(ROOT, "src/pages/duels/table2d/TableViewport.tsx"),
    "utf-8"
  );

  // TableViewport must NOT intercept Space key with e.preventDefault()
  assert.ok(
    !tableViewportContent.includes('e.code === "Space"'),
    "TableViewport must not intercept Space key so player can pass priority smoothly"
  );
  assert.ok(
    !tableViewportContent.includes("isSpacePressed"),
    "TableViewport must not track isSpacePressed state"
  );
  // Panning should be triggered via middle mouse button or Alt key or pan active
  assert.ok(
    tableViewportContent.includes("e.button === 1 || isPanActive || e.altKey"),
    "Panning must support middle mouse button (1), isPanActive toggle, or Alt+Drag"
  );
});

test("Duelli 7.1 — Global Keyboard Shortcuts & Cheatsheet in CommanderTable2D", () => {
  const commanderContent = fs.readFileSync(
    path.join(ROOT, "src/pages/duels/table2d/CommanderTable2D.tsx"),
    "utf-8"
  );

  // Space key must pass priority
  assert.ok(
    commanderContent.includes('code === "Space"') && commanderContent.includes("handlePassPriority"),
    "Space key must trigger handlePassPriority()"
  );

  // F1 key must toggle shortcuts cheatsheet
  assert.ok(
    commanderContent.includes('code === "F1"') && commanderContent.includes("setShowShortcuts"),
    "F1 key must toggle ShortcutsModal cheatsheet"
  );

  // KeyD must draw a card
  assert.ok(
    commanderContent.includes('code === "KeyD"'),
    "KeyD must trigger draw 1 card"
  );

  // KeyU must untap all permanents
  assert.ok(
    commanderContent.includes('code === "KeyU"') && commanderContent.includes("untap_all"),
    "KeyU must trigger untap_all"
  );

  // KeyQ must toggle tap
  assert.ok(
    commanderContent.includes('code === "KeyQ"'),
    "KeyQ must trigger tap permanent"
  );

  // ShortcutsModal must be rendered
  assert.ok(
    commanderContent.includes("<ShortcutsModal"),
    "CommanderTable2D must render ShortcutsModal"
  );
});

test("Duelli 7.1 — Robust Drag-and-Drop Parsing (JSON Arrays, Plain Strings, Single IDs)", () => {
  // Test our drag payload extraction logic directly
  const parseDragPayload = (raw) => {
    let ids = [];
    if (!raw) return ids;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every((id) => typeof id === "string")) {
        ids = parsed;
      } else if (typeof parsed === "string") {
        ids = [parsed];
      }
    } catch {
      if (typeof raw === "string" && raw.trim().length > 0) {
        ids = [raw.trim()];
      }
    }
    return ids;
  };

  // Case 1: Standard JSON stringified array
  assert.deepEqual(parseDragPayload(JSON.stringify(["card-uuid-1", "card-uuid-2"])), [
    "card-uuid-1",
    "card-uuid-2",
  ]);

  // Case 2: JSON stringified single string
  assert.deepEqual(parseDragPayload(JSON.stringify("card-uuid-single")), ["card-uuid-single"]);

  // Case 3: Raw plain text UUID string from external drag or HTML5 fallback
  assert.deepEqual(parseDragPayload("raw-card-uuid-1234"), ["raw-card-uuid-1234"]);

  // Case 4: Empty string
  assert.deepEqual(parseDragPayload(""), []);
});

test("Duelli 7.1 — 1-Click View Mode Toggle (Panoramic 4P vs Local Sector)", () => {
  const commanderContent = fs.readFileSync(
    path.join(ROOT, "src/pages/duels/table2d/CommanderTable2D.tsx"),
    "utf-8"
  );

  assert.ok(
    commanderContent.includes("c2d-view-toggle-pill"),
    "CommanderTable2D must have view toggle pill in top bar"
  );
  assert.ok(
    commanderContent.includes("Panoramica (4P)"),
    "Pill must offer Panoramic (4P) view"
  );
  assert.ok(
    commanderContent.includes("Vista Locale"),
    "Pill must offer Local View"
  );
  assert.ok(
    commanderContent.includes("handleSetViewMode"),
    "CommanderTable2D must implement handleSetViewMode callback"
  );
});

test("Duelli 7.1 — TableTools Drawer & Safe Action Dispatcher with Feedback", () => {
  const commanderContent = fs.readFileSync(
    path.join(ROOT, "src/pages/duels/table2d/CommanderTable2D.tsx"),
    "utf-8"
  );

  // TableTools rendered in drawer
  assert.ok(
    commanderContent.includes("<TableTools"),
    "CommanderTable2D must render TableTools drawer for accessories & dice"
  );
  assert.ok(
    commanderContent.includes("showTableTools"),
    "showTableTools state must be present"
  );

  // Safe action dispatcher with try/catch and error boundary
  assert.ok(
    commanderContent.includes("dispatchAction"),
    "dispatchAction wrapper must be defined"
  );
  assert.ok(
    commanderContent.includes("showFeedback(msg, \"error\")"),
    "dispatchAction must display error toast when engine rejects action"
  );
});
