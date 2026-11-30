/**
 * RUNTIME TEST — Duels table layout inside the real app shell.
 *
 * Replicates `.manateca-shell` (side rail + workspace-main) and mounts the
 * real CommanderTable2D with the `manateca-duels-table-active` body class,
 * exactly like the production DuelsPage does.
 *
 * Served at /dev-layout-probe.html. Exposes window.__LAYOUT_PROBE__ with:
 *   { viewport, scrollSize, overflowX, overflowY, railW, mainBox, tableBox }
 *
 * Query params:
 *   ?immersive=1  → also sets body.manateca-duels-immersive (collapsed rail)
 *   ?panoramic=1  → uses the fit-table camera instead of local view
 */
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { CommanderTable2D } from "../pages/duels/table2d/CommanderTable2D";
import type { Action, DuelView } from "../pages/duels/types";
import "../index.css";

const card = (
  id: string,
  owner: string,
  zone: "hand" | "battlefield" | "command",
  name: string,
  extra: Partial<DuelView["battlefield"][number]["info"]> = {}
): DuelView["battlefield"][number] => ({
  id,
  owner,
  controller: owner,
  commander: zone === "command",
  token: false,
  zone,
  tapped: false,
  rotation: 0,
  counters: {},
  attachment: null,
  attacking: null,
  blocking: null,
  info: {
    name,
    printing: null,
    image: null,
    oracle: "",
    type_line: zone === "battlefield" ? "Creature" : zone === "command" ? "Legendary Creature — Dragon" : "Instant",
    ...extra,
  },
});

const mockView: DuelView = {
  revision: 1,
  host: "p1",
  me: "p1",
  stage: "playing",
  turn: 3,
  active: "p1",
  phase: "main",
  priority: "p1",
  passes: 0,
  resolving: false,
  players: [
    { id: "p1", name: "You (Local)", color: 2, life: 40, poison: 0, ready: true, kept: true, conceded: false, library_count: 60, hand_count: 7, roll: 18 },
    { id: "p2", name: "Opponent", color: 3, life: 40, poison: 0, ready: true, kept: true, conceded: false, library_count: 60, hand_count: 7, roll: 12 },
  ],
  battlefield: [
    card("b1", "p1", "battlefield", "Soul Warden", { power: "1", toughness: "1" }),
    card("b2", "p1", "battlefield", "Forest", { type_line: "Land — Forest" }),
    card("b3", "p2", "battlefield", "Grizzly Bear", { power: "2", toughness: "2" }),
  ],
  public_zones: [card("c1", "p1", "command", "Goldspan Dragon")],
  hand: [
    card("h1", "p1", "hand", "Lightning Bolt", { type_line: "Instant" }),
    card("h2", "p1", "hand", "Giant Growth", { type_line: "Instant" }),
    card("h3", "p1", "hand", "Hill Giant", { type_line: "Creature — Giant", power: "3", toughness: "3" }),
  ],
  private_library: [],
  bottom_due: 0,
  stack: [],
  damage: [],
  revealed: [],
  events: [],
  stops: {
    upkeep: false,
    draw: false,
    main1: true,
    combat: true,
    attackers: true,
    blockers: true,
    main2: true,
    end: false,
    stack: true,
  },
};

function LayoutProbeApp() {
  const [result, setResult] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    const immersive = new URLSearchParams(window.location.search).get("immersive") === "1";
    document.body.classList.add("manateca-duels-table-active");
    if (immersive) document.body.classList.add("manateca-duels-immersive");
    return () => {
      document.body.classList.remove("manateca-duels-table-active");
      document.body.classList.remove("manateca-duels-immersive");
    };
  }, []);

  useEffect(() => {
    const measure = () => {
      const de = document.documentElement;
      const root = document.querySelector(".mtg-commander-table-2d");
      const main = document.querySelector(".workspace-main");
      const navbar = document.querySelector(".manateca-navbar");
      setResult({
        viewport: { w: window.innerWidth, h: window.innerHeight },
        scrollSize: { w: de.scrollWidth, h: de.scrollHeight },
        overflowX: de.scrollWidth > window.innerWidth,
        overflowY: de.scrollHeight > window.innerHeight,
        railW: navbar ? Math.round(navbar.getBoundingClientRect().width) : 0,
        mainBox: main
          ? (({ left, top, width, height }) => ({ left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) }))(
              main.getBoundingClientRect()
            )
          : null,
        tableBox: root
          ? (({ left, top, width, height }) => ({ left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) }))(
              root.getBoundingClientRect()
            )
          : null,
      });
    };
    const timer = window.setTimeout(measure, 700);
    window.addEventListener("resize", measure);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", measure);
    };
  }, []);

  useEffect(() => {
    // Expose the measurement for the external test runner.
    if (result && !(window as any).__LAYOUT_PROBE__) {
      (window as any).__LAYOUT_PROBE__ = result;
    }
  }, [result]);

  const panoramic = new URLSearchParams(window.location.search).get("panoramic") === "1";

  return (
    <div className="manateca-shell" data-probe="shell">
      <nav className="manateca-navbar">
        <div className="workspace-brand" style={{ height: 40, background: "#1b233a" }} />
        <div className="workspace-navigation" style={{ border: "1px dashed #46536d" }} />
        <div className="workspace-sidebar-footer" style={{ height: 40, background: "#1b233a" }} />
      </nav>
      <div className="workspace-body">
        <main className="workspace-main" data-workspace="duels">
          <CommanderTable2D
            view={mockView}
            send={(_action: Action) => Promise.resolve(true)}
            locked={false}
            connected={new Set(["p1", "p2"])}
            it={true}
            roomCode="PROBE-1"
            isSolo={true}
            isBotMatch={true}
            defaultFixtureMode={false}
            onSwitchSeat={() => {}}
            onRestart={() => {}}
          />
        </main>
      </div>
      <div id="layout-probe-result" data-result={result ? JSON.stringify(result) : ""} style={{ display: "none" }} />
      <div style={{ position: "fixed", top: 4, left: 4, zIndex: 60000, font: "11px monospace", color: "#9f6", background: "#080e20" }}>
        {result ? `${result.overflowX ? "OVERFLOW-X " : ""}${result.overflowY ? "OVERFLOW-Y " : ""}OK` : "measuring…"}
        {panoramic ? " (panoramic)" : ""}
      </div>
    </div>
  );
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(<LayoutProbeApp />);
}
