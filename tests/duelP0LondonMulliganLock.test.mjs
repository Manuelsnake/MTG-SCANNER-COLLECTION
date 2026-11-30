import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

describe("Duelli P0 — London Mulligan Lock Investigation & Verification", () => {
  it("Verifies CommanderTable2D showMulligan is directly driven by view.stage === 'opening'", () => {
    const table2dPath = path.join(
      projectRoot,
      "src",
      "pages",
      "duels",
      "table2d",
      "CommanderTable2D.tsx"
    );
    const content = fs.readFileSync(table2dPath, "utf-8");

    // Defect check: showMulligan MUST NOT be stored in an isolated, desynchronized useState
    const hasDecoupledState = /const\s+\[showMulligan,\s*setShowMulligan\]\s*=\s*useState\s*\(\s*view\.stage\s*===\s*["']opening["']\s*\)/.test(
      content
    );

    assert.strictEqual(
      hasDecoupledState,
      false,
      "showMulligan must not be decoupled from view.stage via useState"
    );

    assert.ok(
      content.includes('const showMulligan = view.stage === "opening";'),
      "showMulligan must be directly computed from view.stage === 'opening'"
    );
  });

  it("Verifies Auto-Pass toggle communicates properly with Rust backend", () => {
    const table2dPath = path.join(
      projectRoot,
      "src",
      "pages",
      "duels",
      "table2d",
      "CommanderTable2D.tsx"
    );
    const content = fs.readFileSync(table2dPath, "utf-8");

    assert.ok(
      content.includes('send({ type: "auto_pass", enabled: !isAutoPassActive });') ||
        content.includes('dispatchAction({ type: "auto_pass", enabled: !isAutoPassActive });'),
      "Auto-pass toggle must send Action::AutoPass to backend"
    );
  });

  it("Verifies handlePassPriority safely advances turn if priority is null in playing stage", () => {
    const table2dPath = path.join(
      projectRoot,
      "src",
      "pages",
      "duels",
      "table2d",
      "CommanderTable2D.tsx"
    );
    const content = fs.readFileSync(table2dPath, "utf-8");

    assert.ok(
      (content.includes('send({ type: "advance" });') || content.includes('dispatchAction({ type: "advance" });')) &&
        (content.includes('send({ type: "pass" });') || content.includes('dispatchAction({ type: "pass" });')),
      "Pass priority handler must support fallback advance if priority is not held on player's turn"
    );
  });

  it("Verifies CommanderTable2D auto-advance timer on priority-less steps", () => {
    const table2dPath = path.join(
      projectRoot,
      "src",
      "pages",
      "duels",
      "table2d",
      "CommanderTable2D.tsx"
    );
    const content = fs.readFileSync(table2dPath, "utf-8");

    assert.ok(
      content.includes('isMyTurn && !view.priority && !view.resolving && view.stack.length === 0') &&
        content.includes('send({ type: "advance" });'),
      "CommanderTable2D must auto-advance out of Untap or Cleanup when stack is empty"
    );
  });

  it("Verifies DuelsPage.legacy wires onRestart into CommanderTable2D", () => {
    const duelsPath = path.join(
      projectRoot,
      "src",
      "pages",
      "duels",
      "DuelsPage.legacy.tsx"
    );
    const content = fs.readFileSync(duelsPath, "utf-8");

    assert.ok(
      content.includes("onRestart={room.solo ? () => void run(async () => {") &&
        content.includes("duel_solo_reset"),
      "DuelsPage must pass onRestart prop to CommanderTable2D for clean match resets"
    );
  });
});
