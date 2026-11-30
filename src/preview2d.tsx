import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { CommanderTable2D } from "./pages/duels/table2d/CommanderTable2D";
import type { DuelView, Action, DuelCard } from "./pages/duels/types";
import "./pages/duels/table2d/table2d.css";

const mockCommanderCard: DuelCard = {
  id: "c-cmd-1",
  owner: "p1",
  controller: "p1",
  commander: true,
  token: false,
  zone: "command",
  tapped: false,
  rotation: 0,
  counters: {},
  attachment: null,
  attacking: null,
  blocking: null,
  info: {
    name: "Jinnie Fay, Jetmir's Second",
    printing: null,
    image: "https://cards.scryfall.io/art_crop/front/c/5/c5f9326a-2a41-45b3-97c3-548f0bd1088f.jpg",
    oracle: "Whenever you would create one or more tokens, you may instead create that many 2/2 green Cat creature tokens with haste or that many 3/1 green Dog creature tokens with vigilance.",
    type_line: "Legendary Creature — Elf Druid",
    power: "3",
    toughness: "3",
    mana_cost: "{G/R}{G}{G/W}",
  },
};

const mockCreatureCard: DuelCard = {
  id: "c-creature-1",
  owner: "p1",
  controller: "p1",
  commander: false,
  token: false,
  zone: "battlefield",
  tapped: false,
  rotation: 0,
  counters: {},
  attachment: null,
  attacking: null,
  blocking: null,
  info: {
    name: "Soul Warden",
    printing: null,
    image: "https://cards.scryfall.io/art_crop/front/d/9/d96266b3-a7cb-40ce-a328-ac13719fe5f0.jpg",
    oracle: "Whenever another creature enters the battlefield, you gain 1 life.",
    type_line: "Creature — Human Cleric",
    power: "1",
    toughness: "1",
    mana_cost: "{W}",
  },
};

const mockLandCard: DuelCard = {
  id: "c-land-1",
  owner: "p1",
  controller: "p1",
  commander: false,
  token: false,
  zone: "battlefield",
  tapped: false,
  rotation: 0,
  counters: {},
  attachment: null,
  attacking: null,
  blocking: null,
  info: {
    name: "Forest",
    printing: null,
    image: "https://cards.scryfall.io/art_crop/front/0/0/0034a706-e78d-4a1d-a342-99882f0fa567.jpg",
    oracle: "{T}: Add {G}.",
    type_line: "Basic Land — Forest",
  },
};

const mockHandCard: DuelCard = {
  id: "h-bolt-1",
  owner: "p1",
  controller: "p1",
  commander: false,
  token: false,
  zone: "hand",
  tapped: false,
  rotation: 0,
  counters: {},
  attachment: null,
  attacking: null,
  blocking: null,
  info: {
    name: "Lightning Bolt",
    printing: null,
    image: "https://cards.scryfall.io/art_crop/front/f/2/f29ba16f-c8fb-42fe-aabf-87089cb214a7.jpg",
    oracle: "Lightning Bolt deals 3 damage to any target.",
    type_line: "Instant",
    mana_cost: "{R}",
  },
};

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
    {
      id: "p1",
      name: "Tu (ManuelSnake)",
      color: 2,
      life: 40,
      poison: 0,
      ready: true,
      kept: true,
      conceded: false,
      library_count: 86,
      hand_count: 7,
      roll: 18,
    },
    {
      id: "p2",
      name: "Bot 1 (Ajani)",
      color: 0,
      life: 38,
      poison: 0,
      ready: true,
      kept: true,
      conceded: false,
      library_count: 88,
      hand_count: 6,
      roll: 12,
    },
  ],
  battlefield: [mockCreatureCard, mockLandCard],
  public_zones: [mockCommanderCard],
  hand: [mockHandCard],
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

function PreviewApp() {
  const urlParams = new URLSearchParams(window.location.search);
  const isFixture = urlParams.get("fixture") !== "0"; // default to 4P fixture unless ?fixture=0

  const [metrics, setMetrics] = useState<any>(null);

  useEffect(() => {
    // Measure bounding boxes after render
    const measure = () => {
      const getRect = (sel: string) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          x: Math.round(r.x),
          y: Math.round(r.y),
          width: Math.round(r.width),
          height: Math.round(r.height),
          top: Math.round(r.top),
          bottom: Math.round(r.bottom),
          left: Math.round(r.left),
          right: Math.round(r.right),
        };
      };

      const topBar = getRect(".c2d-top-bar");
      const previewPanel = getRect(".c2d-panel-preview");
      const controlsPanel = getRect(".c2d-panel-controls");
      const pilaPanel = getRect(".c2d-panel-stack");
      const priorityPanel = getRect(".c2d-panel-turn");
      const handDock = getRect(".c2d-bottom-dock");
      const viewport = getRect(".c2d-viewport-container");

      const sectors = Array.from(document.querySelectorAll(".c2d-player-sector")).map((el) => {
        const r = el.getBoundingClientRect();
        return {
          className: el.className,
          rect: {
            x: Math.round(r.x),
            y: Math.round(r.y),
            width: Math.round(r.width),
            height: Math.round(r.height),
            top: Math.round(r.top),
            bottom: Math.round(r.bottom),
            left: Math.round(r.left),
            right: Math.round(r.right),
          },
        };
      });

      // Calculate collisions
      const leftColGap = controlsPanel && previewPanel ? controlsPanel.top - previewPanel.bottom : null;
      const rightColGap = priorityPanel && pilaPanel ? priorityPanel.top - pilaPanel.bottom : null;
      const handLeftGap = handDock && controlsPanel ? handDock.left - controlsPanel.right : null;
      const handRightGap = priorityPanel && handDock ? priorityPanel.left - handDock.right : null;

      const results = {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        topBar,
        previewPanel,
        controlsPanel,
        pilaPanel,
        priorityPanel,
        handDock,
        viewport,
        sectorsCount: sectors.length,
        sectors,
        leftColGap,
        rightColGap,
        handLeftGap,
        handRightGap,
        hasCollisions:
          (leftColGap !== null && leftColGap < 0) ||
          (rightColGap !== null && rightColGap < 0) ||
          (handLeftGap !== null && handLeftGap < 0) ||
          (handRightGap !== null && handRightGap < 0),
      };

      (window as any).__LAYOUT_METRICS__ = results;
      setMetrics(results);
    };

    const timer = setTimeout(measure, 400);
    window.addEventListener("resize", measure);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", measure);
    };
  }, []);

  return (
    <div style={{ width: "100vw", height: "100vh", position: "relative" }}>
      <CommanderTable2D
        view={mockView}
        send={(_action: Action) => Promise.resolve(true)}
        locked={false}
        connected={new Set(["p1", "p2"])}
        it={true}
        roomCode="DEV-BETA-64"
        isSolo={true}
        isBotMatch={true}
        defaultFixtureMode={isFixture}
      />
      {metrics && (
        <div
          id="layout-metrics-json"
          style={{ display: "none" }}
          data-metrics={JSON.stringify(metrics)}
        />
      )}
    </div>
  );
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(<PreviewApp />);
}
