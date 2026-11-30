import {
  memo,
  useRef,
  useState,
  useEffect,
  useCallback,
  useMemo,
  type MouseEvent as ReactMouseEvent,
  type DragEvent as ReactDragEvent,
} from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Shield,
  Sparkles,
  RotateCcw,
  LayoutGrid,
  Mountain,
  Palette,
  Dices,
  BookOpen,
  Eye,
  ScanEye,
  Hand,
  Maximize,
  Minimize,
  AlertCircle,
  CheckCircle2,
  Settings2,
  HelpCircle,
} from "lucide-react";
import { TableTools } from "../TableTools";
import { ShortcutsModal } from "../ShortcutsModal";
import { loadUserShortcuts, type DuelShortcut } from "../shortcuts";
import { TableViewport } from "./TableViewport";
import { CardPreviewPanel } from "./CardPreviewPanel";
import { TableControls } from "./TableControls";
import { PilaPanel, type StackItemData } from "./PilaPanel";
import { TurnPriorityPanel } from "./TurnPriorityPanel";
import { LocalHandDock2D } from "./LocalHandDock2D";
import { CardHoverPortal } from "./CardHoverPortal";
import { CardContextMenu } from "./CardContextMenu";
import { PublicZoneModal } from "../PublicZoneModal";
import { DecisionModal } from "../DecisionModal";
import { MulliganModal } from "../MulliganModal";
import { LibrarySearchModal } from "../LibrarySearchModal";
import { ScryModal } from "../ScryModal";
import { SurveilModal } from "../SurveilModal";
import { PlaneswalkerAbilityModal } from "../PlaneswalkerAbilityModal";
import { CommanderDamageModal } from "../CommanderDamageModal";
import { TargetingArrowOverlay, type ActiveArrow } from "../TargetingArrowOverlay";
import { AudioControlWidget } from "../AudioControlWidget";
import { ArenaSelectorModal } from "../ArenaSelectorModal";
import { SleeveSelectorModal } from "../SleeveSelectorModal";
import { getStoredArenaPreference, setStoredArenaPreference, resolveEffectiveArena } from "../arenas";
import { setActiveSleeveId } from "../sleeves";
import { safeDuelImage, scryfallNamedFallback } from "../artwork";
import {
  isLand,
  isInstantOrSorcery,
  classifyLandEntrance,
  cardDragType,
  type LandEntranceMode,
} from "../duelGameplayHelpers";
import { TARGET_VISUAL_FIXTURE, SECTOR_THEMES } from "./table2dFixtures";
import type {
  CameraState,
  CardVisualPosition,
  CommanderTable2DProps,
  CompactCardData,
  PlayerSectorData,
  SectorQuadrant,
} from "./table2dTypes";
import type { Destination, DuelCard, Action, Position } from "../types";
import "./table2d.css";

// =========================================================================
// CAMERA & VIRTUAL BOARD GEOMETRY (Tabletop Simulator style freeform canvas)
// The virtual board is 1600x980, proportioned to fit the central corridor.
// =========================================================================
const BOARD_W = 1600;
const BOARD_H = 980;
const BOARD_PAD_X = 18;
const BOARD_PAD_Y = 18;
const CELL_GAP = 16;
const CELL_W = (BOARD_W - 2 * BOARD_PAD_X - CELL_GAP) / 2; // 774
const CELL_H = (BOARD_H - 2 * BOARD_PAD_Y - CELL_GAP) / 2; // 464
const ZOOM_MIN = 0.45;
const ZOOM_MAX = 1.65;

const QUAD_CENTER: Record<SectorQuadrant, { x: number; y: number }> = {
  "top-left": { x: BOARD_PAD_X + CELL_W / 2, y: BOARD_PAD_Y + CELL_H / 2 },
  "top-right": { x: BOARD_PAD_X + CELL_W + CELL_GAP + CELL_W / 2, y: BOARD_PAD_Y + CELL_H / 2 },
  "bottom-left": { x: BOARD_PAD_X + CELL_W / 2, y: BOARD_PAD_Y + CELL_H + CELL_GAP + CELL_H / 2 },
  "bottom-right": {
    x: BOARD_PAD_X + CELL_W + CELL_GAP + CELL_W / 2,
    y: BOARD_PAD_Y + CELL_H + CELL_GAP + CELL_H / 2,
  },
};

function roundCamera(cam: CameraState): CameraState {
  return { x: Math.round(cam.x), y: Math.round(cam.y), zoom: Math.round(cam.zoom * 100) / 100 };
}

/** Computes the unobstructed central corridor inside .mtg-commander-table-2d */
function computeCorridor(width: number, height: number) {
  const leftInset = width <= 1320 ? 196 : 222;
  const rightInset = width <= 1320 ? 204 : 232;
  const topInset = 44;
  const bottomInset = height <= 760 ? 124 : 144;
  const usableW = Math.max(480, width - leftInset - rightInset);
  const usableH = Math.max(320, height - topInset - bottomInset);
  const offsetX = Math.round((leftInset - rightInset) / 2);
  const offsetY = Math.round((topInset - bottomInset) / 2);
  return { usableW, usableH, offsetX, offsetY };
}

/** Zoom that fits the whole board into the unobstructed central corridor. */
function computeFitCamera(width: number, height: number): CameraState {
  const { usableW, usableH, offsetX, offsetY } = computeCorridor(width, height);
  const zoom = Math.min(
    ZOOM_MAX,
    Math.max(ZOOM_MIN, Math.min(usableW / BOARD_W, usableH / BOARD_H) * 0.98)
  );
  return roundCamera({ x: offsetX, y: offsetY, zoom });
}

/** Camera that centers and fills a single sector inside the unobstructed corridor, privileging the local battlefield while keeping opponent headers visible. */
function computeQuadrantCamera(
  quad: SectorQuadrant,
  width: number,
  height: number,
  is1v1?: boolean,
  is3Player?: boolean
): CameraState {
  const { usableW, usableH, offsetX, offsetY } = computeCorridor(width, height);
  const isFullWidthBottom = is1v1 || (is3Player && quad === "bottom-left");
  if (isFullWidthBottom) {
    const sectorW = BOARD_W - 2 * BOARD_PAD_X;
    const zoom = Math.min(
      1.48,
      Math.max(0.78, Math.min((usableW / sectorW) * 1.15, (usableH / CELL_H) * 1.04))
    );
    const isBottom = quad.startsWith("bottom");
    const centerY = isBottom
      ? BOARD_PAD_Y + CELL_H + CELL_GAP + CELL_H / 2 - 34
      : BOARD_PAD_Y + CELL_H / 2;
    return roundCamera({
      x: offsetX,
      y: offsetY - (centerY - BOARD_H / 2) * zoom,
      zoom,
    });
  }
  const zoom = Math.min(
    1.52,
    Math.max(0.84, Math.min((usableW / CELL_W) * 0.98, (usableH / CELL_H) * 1.02))
  );
  const center = QUAD_CENTER[quad];
  const centerY = quad === "bottom-left" ? center.y - 30 : center.y;
  return roundCamera({
    x: offsetX - (center.x - BOARD_W / 2) * zoom,
    y: offsetY - (centerY - BOARD_H / 2) * zoom,
    zoom,
  });
}

export const CommanderTable2D = memo(function CommanderTable2D({
  view,
  send,
  locked,
  connected: _connected,
  it,
  roomCode: _roomCode,
  isSolo,
  isBotMatch,
  onSwitchSeat,
  onRestart,
  onLeave,
  defaultFixtureMode = false,
}: CommanderTable2DProps) {
  const tr = useCallback((a: string, b: string) => (it ? a : b), [it]);

  // Toggle between live game state and the 4-player official target fixture
  const [isFixtureMode, setIsFixtureMode] = useState(defaultFixtureMode);

  // 2D Camera state - computed from the real available space on mount
  const tableRootRef = useRef<HTMLDivElement>(null);
  const autoCameraRef = useRef(true);
  const [camera, setCameraState] = useState<CameraState>({ x: 0, y: 0, zoom: 1 });
  const setCamera = useCallback((next: CameraState) => {
    autoCameraRef.current = false;
    setCameraState(next);
  }, []);
  const measureRoot = useCallback((): { width: number; height: number } => {
    const el = tableRootRef.current;
    return {
      width: el?.clientWidth ?? window.innerWidth,
      height: el?.clientHeight ?? window.innerHeight,
    };
  }, []);
  const [isPanActive, setIsPanActive] = useState(false);
  const [activeQuadrant, setActiveQuadrant] = useState<SectorQuadrant | null>(
    defaultFixtureMode ? null : "bottom-left"
  );

  // Immersive Mode (collapses app sidebar)
  const [isImmersive, setIsImmersive] = useState(false);

  // Hover & selection inspection state
  const [hoveredCard, setHoveredCard] = useState<CompactCardData | null>(null);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null);
  const [previewCard, setPreviewCard] = useState<CompactCardData | null>(
    isFixtureMode ? TARGET_VISUAL_FIXTURE.previewCard : null
  );

  // Context Menu state (right-click)
  const [contextMenu, setContextMenu] = useState<{
    card: CompactCardData;
    x: number;
    y: number;
  } | null>(null);

  // Public Zones modal (Graveyard, Exile, Command)
  const [publicZone, setPublicZone] = useState<{
    player: string;
    zone: Destination;
  } | null>(null);

  // Scry & Surveil modals
  const [showScry, setShowScry] = useState(false);
  const [showSurveil, setShowSurveil] = useState(false);
  const [activeScryCount, setActiveScryCount] = useState(1);
  const [activeSurveilCount, setActiveSurveilCount] = useState(1);

  // Drag-and-drop state
  const [activeDragCard, setActiveDragCard] = useState<CompactCardData | null>(null);
  const [activeDragIds, setActiveDragIds] = useState<string[]>([]);
  const [dragOverZone, setDragOverZone] = useState<string | null>(null);

  // Land Entrance (Shocklands & Taplands) Prompt
  const [landEntrancePrompt, setLandEntrancePrompt] = useState<{
    card: DuelCard;
    position: Position;
    mode: LandEntranceMode;
  } | null>(null);

  // Feedback Toast Notification
  const [feedbackToast, setFeedbackToast] = useState<{
    text: string;
    type: "info" | "warning" | "error";
  } | null>(null);

  const showFeedback = useCallback(
    (text: string, type: "info" | "warning" | "error" = "info") => {
      setFeedbackToast({ text, type });
    },
    []
  );

  // Safe action dispatcher with error boundary feedback
  const dispatchAction = useCallback(
    async (action: Action, successMsg?: string) => {
      try {
        const res = await send(action);
        if (successMsg) {
          showFeedback(successMsg, "info");
        }
        return res;
      } catch (err: unknown) {
        console.warn("ManaTeca · Action error:", err);
        const msg =
          typeof err === "string"
            ? err
            : (err as { message?: string })?.message ||
              tr("Azione non consentita dalle regole (CR).", "Action rejected by game rules.");
        showFeedback(msg, "error");
        return null;
      }
    },
    [send, showFeedback, tr]
  );

  useEffect(() => {
    if (!feedbackToast) return;
    const timer = window.setTimeout(() => setFeedbackToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [feedbackToast]);

  // Shortcuts & Tools Modals State
  const [shortcuts, setShortcuts] = useState<DuelShortcut[]>(() => loadUserShortcuts());
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showTableTools, setShowTableTools] = useState(false);
  const [currentViewMode, setCurrentViewMode] = useState<"panoramic" | "local">(
    defaultFixtureMode ? "panoramic" : "local"
  );

  const localPlayer = useMemo(
    () => view.players.find((p) => p.id === view.me) || view.players[0],
    [view.players, view.me]
  );
  const isMyTurn = isFixtureMode ? true : view.active === view.me;
  const hasPriority = isFixtureMode ? true : view.priority === view.me;

  // Selected hand card
  const [selectedHandCardId, setSelectedHandCardId] = useState<string | null>(null);

  // Active Modals & Customizations
  const showMulligan = view.stage === "opening";
  const [showCommanderDamage, setShowCommanderDamage] = useState(false);
  const [selectedPlaneswalker, setSelectedPlaneswalker] = useState<DuelCard | null>(null);
  const [showLibrarySearch, setShowLibrarySearch] = useState(false);
  const [arenaPref, setArenaPref] = useState(() => getStoredArenaPreference());
  const [showArenaModal, setShowArenaModal] = useState(false);
  const [showSleeveModal, setShowSleeveModal] = useState(false);

  // Authoritative Grimorio / Library Search / Scry / Surveil openers
  const openLibrarySearch = useCallback(() => {
    if (!isFixtureMode) {
      void send({ type: "search" });
    }
    setShowLibrarySearch(true);
  }, [isFixtureMode, send]);

  const openScry = useCallback(
    (count = 1) => {
      setActiveScryCount(count);
      if (!isFixtureMode) {
        void send({ type: "look", count });
      }
      setShowScry(true);
    },
    [isFixtureMode, send]
  );

  const openSurveil = useCallback(
    (count = 1) => {
      setActiveSurveilCount(count);
      if (!isFixtureMode) {
        void send({ type: "look", count });
      }
      setShowSurveil(true);
    },
    [isFixtureMode, send]
  );

  useEffect(() => {
    if (
      showLibrarySearch &&
      !isFixtureMode &&
      view.private_library.length === 0 &&
      (localPlayer?.library_count ?? 0) > 0
    ) {
      void send({ type: "search" });
    }
  }, [showLibrarySearch, isFixtureMode, view.private_library.length, localPlayer?.library_count, send]);

  const activeArena = useMemo(
    () => resolveEffectiveArena(arenaPref, _roomCode || view.host || "default"),
    [arenaPref, _roomCode, view.host]
  );

  // Duelli 8.0: Freeform Battlefield Visual Positions (Tabletop Simulator style)
  const [visualPositions, setVisualPositions] = useState<Record<string, CardVisualPosition>>({});
  const highestZIndexRef = useRef(100);
  const [isTransitioning, setIsTransitioning] = useState(false);

  const triggerTransition = useCallback(() => {
    setIsTransitioning(true);
    window.setTimeout(() => setIsTransitioning(false), 260);
  }, []);

  const handleMoveCardVisual = useCallback((cardId: string, x: number, y: number) => {
    highestZIndexRef.current += 1;
    setVisualPositions((prev) => ({
      ...prev,
      [cardId]: { x, y, zIndex: highestZIndexRef.current },
    }));
  }, []);

  const handleCardDoubleClick = useCallback(
    (card: CompactCardData) => {
      if (card.rawCard && card.rawCard.controller === view.me) {
        send({
          type: "tap",
          cards: [card.id],
          value: !card.tapped,
        });
      }
    },
    [send, view.me]
  );

  // Unified land entrance handler (CR 305 / CR 614.1c / CR 614.12)
  const playLandFromHand = useCallback(
    async (cardInHand: DuelCard, position: Position) => {
      const isMainPhase = view.phase === "main" || view.phase === "second_main";
      if (!isMyTurn || !isMainPhase) {
        showFeedback(
          tr(
            "Regole MTG: Le terre si giocano durante la fase principale del proprio turno (CR 305).",
            "MTG Rules: Lands can only be played during your main phase."
          ),
          "warning"
        );
      }

      const entrance = classifyLandEntrance(cardInHand);
      if (entrance === "always_tapped") {
        await dispatchAction({
          type: "place",
          cards: [cardInHand.id],
          position,
        });
        await dispatchAction({
          type: "tap",
          cards: [cardInHand.id],
          value: true,
        });
        showFeedback(
          tr(
            `🔄 ${cardInHand.info.name} entra TAPpata (CR 614.1c).`,
            `🔄 ${cardInHand.info.name} enters tapped.`
          ),
          "info"
        );
      } else if (entrance === "shockland" || entrance === "conditional_choice") {
        setLandEntrancePrompt({ card: cardInHand, position, mode: entrance });
      } else {
        await dispatchAction({
          type: "place",
          cards: [cardInHand.id],
          position,
        });
        showFeedback(
          tr(`🌲 Terra giocata: ${cardInHand.info.name}`, `🌲 Land played: ${cardInHand.info.name}`),
          "info"
        );
      }
    },
    [view.phase, isMyTurn, dispatchAction, showFeedback, tr]
  );

  const handleDropHandCard = useCallback(
    async (cardId: string, dropX: number, dropY: number) => {
      const cardInHand = view.hand.find((c) => c.id === cardId);
      if (!cardInHand) return;

      highestZIndexRef.current += 1;
      setVisualPositions((prev) => ({
        ...prev,
        [cardId]: { x: dropX, y: dropY, zIndex: highestZIndexRef.current },
      }));

      const isLandCard =
        isLand(cardInHand) ||
        cardInHand.info.type_line?.toLowerCase().includes("land") ||
        cardInHand.info.type_line?.toLowerCase().includes("terra");

      if (isLandCard) {
        await playLandFromHand(cardInHand, { x: dropX, y: dropY });
      } else {
        if (!hasPriority) {
          showFeedback(
            tr("Non hai priorità per lanciare questa magia adesso (CR 117).", "No priority to cast right now."),
            "error"
          );
          return;
        }
        await dispatchAction({ type: "cast", card: cardId, target: "" });
        showFeedback(tr(`✨ Lanciata in Pila: ${cardInHand.info.name}`, `✨ Cast to stack`), "info");
      }
    },
    [view.hand, hasPriority, playLandFromHand, dispatchAction, showFeedback, tr]
  );

  const is1v1 = !isFixtureMode && view.players.length === 2;
  const is3Player = !isFixtureMode && view.players.length === 3;

  // Camera Presets — computed from the measured available space
  const handleFitTable = useCallback(() => {
    const { width, height } = measureRoot();
    autoCameraRef.current = true; // panoramic view follows the container
    triggerTransition();
    setCameraState(computeFitCamera(width, height));
    setActiveQuadrant(null);
    setCurrentViewMode("panoramic");
  }, [measureRoot, triggerTransition]);

  const handleFocusLocal = useCallback(() => {
    const { width, height } = measureRoot();
    autoCameraRef.current = true;
    triggerTransition();
    setCameraState(computeQuadrantCamera("bottom-left", width, height, is1v1, is3Player));
    setActiveQuadrant("bottom-left");
    setCurrentViewMode("local");
  }, [is1v1, is3Player, measureRoot, triggerTransition]);

  const focusQuadrant = useCallback(
    (quad: SectorQuadrant) => {
      const { width, height } = measureRoot();
      autoCameraRef.current = true;
      triggerTransition();
      setCameraState(computeQuadrantCamera(quad, width, height, is1v1, is3Player));
      setActiveQuadrant(quad);
      setCurrentViewMode("local");
    },
    [is1v1, is3Player, measureRoot, triggerTransition]
  );

  // Initial framing: fit the table to the real window as soon as it is
  // measurable, and keep following responsive resizes until the player
  // manually pans or zooms. Also restores the auto framing when leaving
  // or entering immersive mode (sidebar collapses/expands).
  useEffect(() => {
    const reframe = () => {
      if (!autoCameraRef.current) return;
      const { width, height } = measureRoot();
      if (!width || !height) return;
      if (activeQuadrant) {
        setCameraState(computeQuadrantCamera(activeQuadrant, width, height, is1v1, is3Player));
      } else {
        setCameraState(computeFitCamera(width, height));
      }
    };
    reframe();
    const el = tableRootRef.current;
    let ro: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(reframe);
      ro.observe(el);
    }
    window.addEventListener("resize", reframe);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", reframe);
    };
  }, [is1v1, is3Player, isImmersive, activeQuadrant, measureRoot]);

  const handleSetViewMode = useCallback(
    (mode: "panoramic" | "local") => {
      setCurrentViewMode(mode);
      if (mode === "panoramic") {
        handleFitTable();
      } else {
        handleFocusLocal();
      }
    },
    [handleFitTable, handleFocusLocal]
  );

  // Toggle Immersive Fullscreen Mode
  const handleToggleImmersive = useCallback(() => {
    setIsImmersive((prev) => {
      const next = !prev;
      if (next) {
        document.body.classList.add("manateca-duels-immersive");
      } else {
        document.body.classList.remove("manateca-duels-immersive");
      }
      return next;
    });
  }, []);

  useEffect(() => {
    return () => {
      document.body.classList.remove("manateca-duels-immersive");
    };
  }, []);

  // F11: real window fullscreen via the available Tauri/WebView APIs.
  // Optional (never forced); silently ignored outside the desktop runtime.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "F11") return;
      e.preventDefault();
      let win: { isFullscreen(): Promise<boolean>; setFullscreen(f: boolean): Promise<void> } | null = null;
      try {
        win = getCurrentWindow();
      } catch {
        return;
      }
      if (!win) return;
      win
        .isFullscreen()
        .then((fs) => win!.setFullscreen(!fs))
        .catch(() => { /* not in Tauri runtime */ });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Card Hover & Selection Handlers
  const handleCardHover = useCallback((card: CompactCardData | null, e?: ReactMouseEvent) => {
    setHoveredCard(card);
    if (card && e) {
      setCursorPos({ x: e.clientX, y: e.clientY });
    } else {
      setCursorPos(null);
    }
  }, []);

  const handleCardClick = useCallback((card: CompactCardData) => {
    setPreviewCard(card);
    setHoveredCard(null);
    if (card.rawCard && card.typeLine?.toLowerCase().includes("planeswalker")) {
      setSelectedPlaneswalker(card.rawCard);
    }
  }, []);

  const handleCardContextMenu = useCallback(
    (card: CompactCardData, e: ReactMouseEvent) => {
      e.preventDefault();
      setPreviewCard(card);
      setHoveredCard(null);
      setContextMenu({ card, x: e.clientX, y: e.clientY });
    },
    []
  );

  const handleSelectHandCard = useCallback((card: CompactCardData) => {
    setSelectedHandCardId((prev) => (prev === card.id ? null : card.id));
    setPreviewCard(card);
    setHoveredCard(null);
  }, []);

  // =========================================================================
  // REAL DRAG-AND-DROP HANDLERS (CR-Compliant & Zoom Invariant)
  // =========================================================================
  const handleDragStart = useCallback((card: CompactCardData) => {
    setActiveDragCard(card);
    setActiveDragIds([card.id]);
  }, []);

  const handleDragEnd = useCallback(() => {
    setActiveDragCard(null);
    setActiveDragIds([]);
    setDragOverZone(null);
  }, []);

  const handleDragOver = useCallback((e: ReactDragEvent, zoneKey: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDragOverZone(zoneKey);
  }, []);

  const handleDrop = useCallback(
    async (e: ReactDragEvent<HTMLElement>, zoneKey: string) => {
      e.preventDefault();
      e.stopPropagation();
      setDragOverZone(null);

      // Extract dropped card IDs
      let ids = [...activeDragIds];
      if (ids.length === 0) {
        try {
          const raw = e.dataTransfer.getData(cardDragType) || e.dataTransfer.getData("text/plain");
          if (raw) {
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
          }
        } catch { /* Malformed */ }
      }

      if (ids.length === 0) {
        handleDragEnd();
        return;
      }

      // Calculate normalized 0-1000 coordinate on drop target
      const rect = e.currentTarget.getBoundingClientRect();
      const coordX = Math.round(
        Math.max(0, Math.min(1000, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 1000))
      );
      const coordY = Math.round(
        Math.max(0, Math.min(1000, ((e.clientY - rect.top) / Math.max(1, rect.height)) * 1000))
      );
      const position: Position = { x: coordX, y: coordY };

      for (const cardId of ids) {
        const cardInHand = view.hand.find((c) => c.id === cardId);
        const cardOnBoard = view.battlefield.find((c) => c.id === cardId);
        const cardInCommand = view.public_zones.find(
          (c) => c.id === cardId && c.zone === "command"
        );

        // 1. Drop onto Opponent (Combat Attack Declaration CR 508)
        if (zoneKey.startsWith("attack-")) {
          const targetPlayerId = zoneKey.replace("attack-", "");
          const isCombatPhase = view.phase === "combat";
          if (!isMyTurn || !isCombatPhase) {
            showFeedback(
              tr(
                "Gli attacchi si dichiarano durante la fase di combattimento del proprio turno (CR 508).",
                "Attacks can only be declared during your combat phase (CR 508)."
              ),
              "warning"
            );
          }
          const attackResult = await dispatchAction({ type: "attack", cards: [cardId], player: targetPlayerId });
          if (attackResult !== null) {
            showFeedback(
              tr(`⚔️ Attacco dichiarato con ${cardOnBoard?.info.name || "la creatura"}!`, `⚔️ Attack declared!`),
              "info"
            );
          }
          continue;
        }

        // 2. Drop onto Attacking Creature (Block Declaration CR 509)
        if (zoneKey.startsWith("block-")) {
          const attackerCardId = zoneKey.replace("block-", "");
          const blockResult = await dispatchAction({ type: "block", cards: [cardId], attacker: attackerCardId });
          if (blockResult !== null) {
            showFeedback(
              tr(`🛡️ Blocco dichiarato su ${cardOnBoard?.info.name || "l'attaccante"}!`, `🛡️ Block declared!`),
              "info"
            );
          }
          continue;
        }

        // 3. Drop onto Graveyard dock
        if (zoneKey === "graveyard" || zoneKey.startsWith("graveyard-")) {
          await dispatchAction({ type: "move", cards: [cardId], to: "graveyard", shuffle: false });
          showFeedback(
            tr(
              `💀 ${cardInHand?.info.name || cardOnBoard?.info.name || "Carta"} spostata nel cimitero.`,
              `💀 Card moved to graveyard.`
            ),
            "info"
          );
          continue;
        }

        // 4. Drop onto Exile dock
        if (zoneKey === "exile" || zoneKey.startsWith("exile-")) {
          await dispatchAction({ type: "move", cards: [cardId], to: "exile", shuffle: false });
          showFeedback(
            tr(
              `🚫 ${cardInHand?.info.name || cardOnBoard?.info.name || "Carta"} spostata in esilio.`,
              `🚫 Card moved to exile.`
            ),
            "info"
          );
          continue;
        }

        // 5. Drop onto Stack (Cast Spell)
        if (zoneKey === "stack") {
          if (!hasPriority) {
            showFeedback(
              tr("Non hai priorità per lanciare questa magia adesso (CR 117).", "No priority to cast right now."),
              "error"
            );
            continue;
          }
          await dispatchAction({ type: "cast", card: cardId, target: "" });
          showFeedback(
            tr(`✨ Lanciata in Pila: ${cardInHand?.info.name || "Magia"}.`, `✨ Cast to stack!`),
            "info"
          );
          continue;
        }

        // 6. Move / Reposition Permanent already on the battlefield
        if (cardOnBoard) {
          await dispatchAction({ type: "place", cards: [cardId], position });
          continue;
        }

        // 7. Cast Commander from Command Zone
        if (cardInCommand) {
          if (!hasPriority) {
            showFeedback(
              tr("Non hai priorità per lanciare il comandante adesso.", "No priority to cast commander."),
              "error"
            );
            continue;
          }
          await dispatchAction({ type: "cast", card: cardId, target: "" });
          showFeedback(
            tr(`👑 Lanciato il comandante in Pila: ${cardInCommand.info.name}.`, `👑 Cast commander to stack.`),
            "info"
          );
          continue;
        }

        // 8. Card from Hand dropped onto Battlefield Rows
        if (cardInHand) {
          if (isLand(cardInHand)) {
            // Land Drop (CR 305)
            const isMainPhase = view.phase === "main" || view.phase === "second_main";
            if (!isMyTurn || !isMainPhase) {
              showFeedback(
                tr(
                  "Regole MTG: Le terre si giocano durante la fase principale del proprio turno (CR 305).",
                  "MTG Rules: Lands can only be played during your main phase."
                ),
                "warning"
              );
            }

            const entrance = classifyLandEntrance(cardInHand);
            if (entrance === "always_tapped") {
              await dispatchAction({ type: "place", cards: [cardId], position });
              await dispatchAction({ type: "tap", cards: [cardId], value: true });
              showFeedback(
                tr(
                  `🔄 ${cardInHand.info.name} entra TAPpata (CR 614.1c).`,
                  `🔄 ${cardInHand.info.name} enters tapped.`
                ),
                "info"
              );
            } else if (entrance === "shockland" || entrance === "conditional_choice") {
              setLandEntrancePrompt({ card: cardInHand, position, mode: entrance });
            } else {
              await dispatchAction({ type: "place", cards: [cardId], position });
              showFeedback(
                tr(`🌲 Terra giocata: ${cardInHand.info.name}`, `🌲 Land played: ${cardInHand.info.name}`),
                "info"
              );
            }
          } else if (isInstantOrSorcery(cardInHand)) {
            // Instant / Sorcery must be cast to stack
            if (!hasPriority) {
              showFeedback(
                tr("Non hai priorità per lanciare questa magia adesso (CR 117).", "No priority right now."),
                "error"
              );
              continue;
            }
            await dispatchAction({ type: "cast", card: cardId, target: "" });
            showFeedback(
              tr(`✨ Lanciata in Pila: ${cardInHand.info.name}.`, `✨ Cast to stack: ${cardInHand.info.name}.`),
              "info"
            );
          } else {
            // Permanent (Creature, Artifact, Enchantment, Planeswalker)
            if (hasPriority) {
              await dispatchAction({ type: "cast", card: cardId, target: "" });
              showFeedback(
                tr(`✨ Lanciata in Pila: ${cardInHand.info.name}. Risolvi la pila per farla entrare.`, `✨ Cast to stack.`),
                "info"
              );
            } else {
              // Sandbox / Manual fallback
              await dispatchAction({ type: "place", cards: [cardId], position });
              showFeedback(
                tr(`⚔️ Schierata sul campo: ${cardInHand.info.name}`, `⚔️ Placed on field.`),
                "info"
              );
            }
          }
        }
      }

      handleDragEnd();
    },
    [
      activeDragIds,
      dispatchAction,
      handleDragEnd,
      hasPriority,
      isMyTurn,
      playLandFromHand,
      send,
      showFeedback,
      tr,
      view.battlefield,
      view.hand,
      view.phase,
      view.public_zones,
    ]
  );

  // Cast Selected Card from hand button
  const handleCastSelected = useCallback(async () => {
    if (!selectedHandCardId) return;
    const selectedCard = view.hand.find((c) => c.id === selectedHandCardId);
    if (!selectedCard) return;

    if (isLand(selectedCard)) {
      await playLandFromHand(selectedCard, { x: 50, y: 50 });
    } else {
      await dispatchAction(
        {
          type: "cast",
          card: selectedHandCardId,
          target: "",
        },
        tr(`✨ Lanciata in Pila: ${selectedCard.info.name}`, `✨ Cast to stack`)
      );
    }
    setSelectedHandCardId(null);
  }, [dispatchAction, playLandFromHand, selectedHandCardId, tr, view.hand]);

  const handlePassPriority = useCallback(async () => {
    if (locked) return;
    if (view.resolving) {
      const top = view.stack[view.stack.length - 1];
      const topCardId = top?.card;
      const cardData = topCardId
        ? view.hand.find((c) => c.id === topCardId) ||
          view.battlefield.find((c) => c.id === topCardId) ||
          view.public_zones.find((c) => c.id === topCardId)
        : null;
      const typeLine = (cardData?.info?.type_line || "").toLowerCase();
      const isInstantOrSorcery =
        typeLine.includes("instant") ||
        typeLine.includes("sorcery") ||
        typeLine.includes("istantaneo") ||
        typeLine.includes("stregoneria");
      const to: Destination = !topCardId || isInstantOrSorcery ? "graveyard" : "battlefield";
      await dispatchAction({ type: "resolve", to, countered: false });
    } else if (hasPriority) {
      await dispatchAction({ type: "pass" });
    } else if (isMyTurn && !view.priority && !view.resolving && view.stage === "playing") {
      await dispatchAction({ type: "advance" });
    } else {
      await dispatchAction({ type: "pass" });
    }
  }, [dispatchAction, hasPriority, isMyTurn, locked, view.battlefield, view.hand, view.priority, view.public_zones, view.resolving, view.stage, view.stack]);

  const handleResolveTop = useCallback(async () => {
    if (locked || !view.resolving) return;
    const top = view.stack[view.stack.length - 1];
    const topCardId = top?.card;
    const cardData = topCardId
      ? view.hand.find((c) => c.id === topCardId) ||
        view.battlefield.find((c) => c.id === topCardId) ||
        view.public_zones.find((c) => c.id === topCardId)
      : null;
    const typeLine = (cardData?.info?.type_line || "").toLowerCase();
    const isInstantOrSorcery =
      typeLine.includes("instant") ||
      typeLine.includes("sorcery") ||
      typeLine.includes("istantaneo") ||
      typeLine.includes("stregoneria");
    const to: Destination = !topCardId || isInstantOrSorcery ? "graveyard" : "battlefield";
    await dispatchAction({ type: "resolve", to, countered: false });
  }, [dispatchAction, locked, view.battlefield, view.hand, view.public_zones, view.resolving, view.stack]);

  const handleCounterTop = useCallback(async () => {
    if (locked || !view.resolving) return;
    const to: Destination = "graveyard";
    await dispatchAction({ type: "resolve", to, countered: true });
  }, [dispatchAction, locked, view.resolving]);

  const isAutoPassActive = localPlayer?.auto_pass ?? false;
  const handleToggleAutoPass = useCallback(async () => {
    await dispatchAction({ type: "auto_pass", enabled: !isAutoPassActive });
  }, [dispatchAction, isAutoPassActive]);

  // Auto-advance out of priority-less phases (Untap step, Cleanup step) when stack is empty
  useEffect(() => {
    if (view.stage !== "playing" || locked) return;
    if (isMyTurn && !view.priority && !view.resolving && view.stack.length === 0) {
      const timer = window.setTimeout(() => {
        void send({ type: "advance" });
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, [view.stage, locked, isMyTurn, view.priority, view.resolving, view.stack.length, send]);

  // Global Keyboard Shortcuts (MTG Arena & Duelli standard)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea") return;

      const code = e.code;

      if (code === "Escape") {
        if (publicZone) {
          setPublicZone(null);
          return;
        }
        if (showLibrarySearch) {
          if (!isFixtureMode) {
            void send({ type: "close_library" });
          }
          setShowLibrarySearch(false);
          return;
        }
        if (showScry) {
          if (!isFixtureMode) {
            void send({ type: "close_library" });
          }
          setShowScry(false);
          return;
        }
        if (showSurveil) {
          if (!isFixtureMode) {
            void send({ type: "close_library" });
          }
          setShowSurveil(false);
          return;
        }
        if (landEntrancePrompt) {
          setLandEntrancePrompt(null);
          return;
        }
        if (showCommanderDamage) {
          setShowCommanderDamage(false);
          return;
        }
        if (selectedPlaneswalker) {
          setSelectedPlaneswalker(null);
          return;
        }
        if (showArenaModal) {
          setShowArenaModal(false);
          return;
        }
        if (showSleeveModal) {
          setShowSleeveModal(false);
          return;
        }
        if (showShortcuts) {
          setShowShortcuts(false);
          return;
        }
        if (showTableTools) {
          setShowTableTools(false);
          return;
        }
        if (contextMenu) {
          setContextMenu(null);
          return;
        }
        if (selectedHandCardId) {
          setSelectedHandCardId(null);
          return;
        }
        if (previewCard) {
          setPreviewCard(null);
          return;
        }
        return;
      }

      if (code === "F1" || (code === "Slash" && e.shiftKey)) {
        e.preventDefault();
        setShowShortcuts((prev) => !prev);
        return;
      }

      if (code === "Space" || code === "KeyE") {
        e.preventDefault();
        void handlePassPriority();
        return;
      }

      if (code === "KeyA") {
        e.preventDefault();
        void handleToggleAutoPass();
        return;
      }

      if (code === "KeyD") {
        e.preventDefault();
        void dispatchAction({ type: "draw", count: 1 }, tr("Pescata 1 carta", "Drew 1 card"));
        return;
      }

      if (code === "KeyU") {
        e.preventDefault();
        void dispatchAction({ type: "untap_all" }, tr("STAPpate tutte le tue carte (CR 502.2)", "Untapped all permanents"));
        return;
      }

      if (code === "KeyL") {
        e.preventDefault();
        openLibrarySearch();
        return;
      }

      if (code === "KeyS") {
        e.preventDefault();
        openScry(1);
        return;
      }

      if (code === "KeyV") {
        e.preventDefault();
        openSurveil(1);
        return;
      }

      if (code === "KeyQ") {
        e.preventDefault();
        const target = previewCard || hoveredCard;
        if (target && target.rawCard && target.rawCard.controller === view.me) {
          void dispatchAction({
            type: "tap",
            cards: [target.id],
            value: !target.tapped,
          });
        }
        return;
      }
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown);
    };
  }, [
    publicZone,
    showLibrarySearch,
    showScry,
    showSurveil,
    landEntrancePrompt,
    showCommanderDamage,
    selectedPlaneswalker,
    showArenaModal,
    showSleeveModal,
    showShortcuts,
    showTableTools,
    contextMenu,
    selectedHandCardId,
    previewCard,
    hoveredCard,
    isFixtureMode,
    send,
    openLibrarySearch,
    openScry,
    openSurveil,
    handlePassPriority,
    handleToggleAutoPass,
    dispatchAction,
    tr,
    view.me,
  ]);

  // Convert raw DuelCard to CompactCardData
  const toCompactCard = useCallback((card: DuelCard, stackCount = 1): CompactCardData => {
    const isPlaneswalker = card.info.type_line?.toLowerCase().includes("planeswalker");
    return {
      id: card.id,
      name: card.info.name,
      typeLine: card.info.type_line,
      manaCost: card.info.mana_cost,
      oracleText: card.info.oracle,
      imageUrl: safeDuelImage(card.info.image) || scryfallNamedFallback(card.info.name),
      power: card.info.power ?? undefined,
      toughness: card.info.toughness ?? undefined,
      loyalty: isPlaneswalker ? card.info.loyalty ?? undefined : undefined,
      tapped: card.tapped,
      counters: card.counters || {},
      attacking: Boolean(card.attacking),
      blocking: Boolean(card.blocking),
      blocked: card.blocked,
      stackCount: stackCount > 1 ? stackCount : undefined,
      zone: card.zone,
      rawCard: card,
    };
  }, []);

  // Build Sectors from Game State (or Fixture)
  const sectors: PlayerSectorData[] = useMemo(() => {
    if (isFixtureMode) {
      return TARGET_VISUAL_FIXTURE.sectors;
    }

    const meId = view.me;
    const localPlayer = view.players.find((p) => p.id === meId) || view.players[0];
    const opponents = view.players.filter((p) => p.id !== meId);

    const quadrantsMap: SectorQuadrant[] = ["top-left", "top-right", "bottom-right"];
    const themesList = [SECTOR_THEMES.gold, SECTOR_THEMES.blue, SECTOR_THEMES.slate];

    const result: PlayerSectorData[] = [];

    // 1. Local Player (always bottom-left sector with red theme)
    if (localPlayer) {
      const myBattlefield = view.battlefield.filter((c) => c.controller === localPlayer.id);
      const myCreatures = myBattlefield.filter((c) =>
        c.info.type_line?.toLowerCase().includes("creature") || c.info.power !== null
      );
      const myLands = myBattlefield.filter((c) =>
        c.info.type_line?.toLowerCase().includes("land")
      );
      const mySupport = myBattlefield.filter(
        (c) =>
          !c.info.type_line?.toLowerCase().includes("creature") &&
          !c.info.type_line?.toLowerCase().includes("land")
      );

      const myCmdCard = view.public_zones.find(
        (c) => c.owner === localPlayer.id && c.zone === "command"
      );
      const myGraveCount = view.public_zones.filter(
        (c) => c.owner === localPlayer.id && c.zone === "graveyard"
      ).length;
      const myExileCount = view.public_zones.filter(
        (c) => c.owner === localPlayer.id && c.zone === "exile"
      ).length;

      result.push({
        quadrant: "bottom-left",
        player: localPlayer,
        isLocal: true,
        isActive: view.active === localPlayer.id,
        hasPriority: view.priority === localPlayer.id,
        theme: SECTOR_THEMES.red,
        commanderCard: myCmdCard ? toCompactCard(myCmdCard) : null,
        libraryCount: localPlayer.library_count,
        graveyardCount: myGraveCount,
        exileCount: myExileCount,
        creatures: myCreatures.map((c) => toCompactCard(c)),
        support: mySupport.map((c) => toCompactCard(c)),
        lands: myLands.map((c) => toCompactCard(c)),
        battlefieldCards: myBattlefield.map((c) => toCompactCard(c)),
      });
    }

    // 2. Opponents (assigned to top-left, top-right, bottom-right)
    opponents.forEach((opp, idx) => {
      // 1v1: place the single opponent in the top half (top-left) facing the local player in bottom half
      const quad =
        opponents.length === 1
          ? "top-left"
          : (quadrantsMap[idx] || "top-left");
      const theme = themesList[idx] || SECTOR_THEMES.gold;

      const oppBattlefield = view.battlefield.filter((c) => c.controller === opp.id);
      const oppCreatures = oppBattlefield.filter((c) =>
        c.info.type_line?.toLowerCase().includes("creature") || c.info.power !== null
      );
      const oppLands = oppBattlefield.filter((c) =>
        c.info.type_line?.toLowerCase().includes("land")
      );
      const oppSupport = oppBattlefield.filter(
        (c) =>
          !c.info.type_line?.toLowerCase().includes("creature") &&
          !c.info.type_line?.toLowerCase().includes("land")
      );

      const oppCmdCard = view.public_zones.find(
        (c) => c.owner === opp.id && c.zone === "command"
      );
      const oppGraveCount = view.public_zones.filter(
        (c) => c.owner === opp.id && c.zone === "graveyard"
      ).length;
      const oppExileCount = view.public_zones.filter(
        (c) => c.owner === opp.id && c.zone === "exile"
      ).length;

      result.push({
        quadrant: quad,
        player: opp,
        isLocal: false,
        isActive: view.active === opp.id,
        hasPriority: view.priority === opp.id,
        theme,
        commanderCard: oppCmdCard ? toCompactCard(oppCmdCard) : null,
        libraryCount: opp.library_count,
        graveyardCount: oppGraveCount,
        exileCount: oppExileCount,
        creatures: oppCreatures.map((c) => toCompactCard(c)),
        support: oppSupport.map((c) => toCompactCard(c)),
        lands: oppLands.map((c) => toCompactCard(c)),
        battlefieldCards: oppBattlefield.map((c) => toCompactCard(c)),
      });
    });

    return result;
  }, [isFixtureMode, view, toCompactCard]);

  // Stack items
  const stackItems: StackItemData[] = useMemo(() => {
    if (isFixtureMode) {
      return TARGET_VISUAL_FIXTURE.stack;
    }
    return view.stack.map((s) => ({
      id: s.id,
      actor: s.actor,
      name: s.name,
      target: s.target,
      imageUrl: scryfallNamedFallback(s.name),
    }));
  }, [isFixtureMode, view.stack]);

  // Hand cards
  const handCards: CompactCardData[] = useMemo(() => {
    if (isFixtureMode) {
      return TARGET_VISUAL_FIXTURE.hand.map((h) => ({
        id: h.id,
        name: h.name,
        manaCost: h.manaCost,
        typeLine: h.typeLine,
        imageUrl: h.imageUrl,
        tapped: false,
        counters: {},
        zone: "hand",
      }));
    }
    return view.hand.map((c) => toCompactCard(c));
  }, [isFixtureMode, view.hand, toCompactCard]);

  // Active player name
  const activePlayerName = useMemo(() => {
    if (isFixtureMode) return "Tu (ManuelSnake)";
    const act = view.players.find((p) => p.id === view.active);
    return act ? (act.id === view.me ? `Tu (${act.name})` : act.name) : "Nessuno";
  }, [isFixtureMode, view.players, view.active, view.me]);

  // Targeting arrows
  const activeArrows = useMemo<ActiveArrow[]>(() => {
    const arrows: ActiveArrow[] = [];
    if (isFixtureMode) {
      arrows.push({
        id: "fixture-attack-dragon",
        sourceId: "fix-preview-dragon",
        targetId: "p-giulia",
        type: "combat",
        label: "Attacca",
      });
      return arrows;
    }
    for (const card of view.battlefield) {
      if (card.attacking) {
        arrows.push({
          id: `attack-${card.id}-${card.attacking}`,
          sourceId: card.id,
          targetId: card.attacking,
          type: "combat",
          label: tr("Attacca", "Attacks"),
        });
      }
      if (card.blocking) {
        arrows.push({
          id: `block-${card.id}-${card.blocking}`,
          sourceId: card.id,
          targetId: card.blocking,
          type: "block",
          label: tr("Blocca", "Blocks"),
        });
      }
      if (card.attachment) {
        arrows.push({
          id: `attach-${card.id}-${card.attachment}`,
          sourceId: card.id,
          targetId: card.attachment,
          type: "buff",
          label: tr("Assegnata a", "Attached to"),
        });
      }
    }
    return arrows;
  }, [isFixtureMode, view.battlefield, tr]);

  // Cards for active Public Zone modal (supports both live game and 4P Fixture mode)
  const activePublicZoneCards = useMemo(() => {
    if (!publicZone) return [];
    const liveCards = view.public_zones.filter(
      (c) => c.owner === publicZone.player && c.zone === publicZone.zone
    );
    if (liveCards.length > 0) return liveCards;

    const sector = sectors.find((s) => s.player.id === publicZone.player);
    if (!sector) return [];

    if (publicZone.zone === "command" && sector.commanderCard) {
      const cmd = sector.commanderCard;
      return [
        {
          id: cmd.id,
          owner: publicZone.player,
          controller: publicZone.player,
          commander: true,
          token: false,
          zone: "command" as const,
          tapped: false,
          rotation: 0,
          counters: {},
          attachment: null,
          attacking: null,
          blocking: null,
          info: {
            name: cmd.name,
            printing: null,
            image: cmd.imageUrl || null,
            oracle: cmd.oracleText || "",
            type_line: cmd.typeLine || "Creatura Leggendaria",
            power: cmd.power || null,
            toughness: cmd.toughness || null,
          },
        },
      ];
    }

    if (isFixtureMode) {
      const count =
        publicZone.zone === "graveyard"
          ? sector.graveyardCount
          : publicZone.zone === "exile"
          ? sector.exileCount
          : 0;
      const sampleCards = [
        {
          name: "Fulmine",
          type_line: "Istantaneo",
          mana_cost: "{R}",
          image: "https://cards.scryfall.io/normal/front/f/2/f29ba16f-c8fb-42fe-aabf-87089cb214a7.jpg",
          oracle: "Fulmine infligge 3 danni a un qualsiasi bersaglio.",
        },
        {
          name: "Contromagia",
          type_line: "Istantaneo",
          mana_cost: "{U}{U}",
          image: "https://cards.scryfall.io/normal/front/1/b/1b73577a-8ca1-41d7-9b2b-7300286fde43.jpg",
          oracle: "Neutralizza una magia bersaglio.",
        },
        {
          name: "Da Spade a Spighe!",
          type_line: "Istantaneo",
          mana_cost: "{W}",
          image: "https://cards.scryfall.io/normal/front/b/e/be2b4177-e47c-4dde-9ead-31b7602065ec.jpg",
          oracle: "Esilia una creatura bersaglio. Il suo controllore guadagna punti vita pari alla sua forza.",
        },
        {
          name: "Crescita Rigogliosa",
          type_line: "Stregoneria",
          mana_cost: "{1}{G}",
          image: "https://cards.scryfall.io/normal/front/6/1/61bd1548-26c4-4ef9-bb26-18804ccb5785.jpg",
          oracle: "Passa in rassegna il tuo grimorio per una carta terra base, mettila sul campo di battaglia TAPpata, poi rimescola.",
        },
      ];
      return Array.from({ length: count }, (_, idx) => {
        const tpl = sampleCards[idx % sampleCards.length];
        return {
          id: `fix-${publicZone.zone}-${publicZone.player}-${idx}`,
          owner: publicZone.player,
          controller: publicZone.player,
          commander: false,
          token: false,
          zone: publicZone.zone as "graveyard" | "exile",
          tapped: false,
          rotation: 0,
          counters: {},
          attachment: null,
          attacking: null,
          blocking: null,
          info: {
            name: tpl.name,
            printing: null,
            image: tpl.image,
            oracle: tpl.oracle,
            type_line: tpl.type_line,
            mana_cost: tpl.mana_cost,
          },
        };
      });
    }

    return [];
  }, [publicZone, view.public_zones, sectors, isFixtureMode]);

  const publicZonePlayerName = useMemo(() => {
    if (!publicZone) return "";
    const p = view.players.find((pl) => pl.id === publicZone.player);
    if (p) return p.id === view.me ? `Tu (${p.name})` : p.name;
    const sec = sectors.find((s) => s.player.id === publicZone.player);
    if (sec) return sec.player.name;
    return "Giocatore";
  }, [publicZone, view.players, view.me, sectors]);

  return (
    <div ref={tableRootRef} className={`mtg-commander-table-2d ${activeDragCard ? "c2d-is-dragging" : ""}`} data-testid="commander-table-2d-root">
      {/* Feedback Toast Notification */}
      {feedbackToast && (
        <div className={`c2d-feedback-toast c2d-toast-${feedbackToast.type}`} role="status">
          {feedbackToast.type === "error" ? (
            <AlertCircle size={15} className="text-rose-400" />
          ) : (
            <CheckCircle2 size={15} className="text-emerald-400" />
          )}
          <span>{feedbackToast.text}</span>
          <button
            onClick={() => setFeedbackToast(null)}
            className="ml-2 text-stone-400 hover:text-white"
          >
            ✕
          </button>
        </div>
      )}

      {/* 1. TOP BAR */}
      <header className="c2d-top-bar">
        {/* Left: ManaTeca title & mode badge */}
        <div className="c2d-logo-group">
          <span className="c2d-app-title">ManaTeca — Scry & Tell</span>
          <div className="c2d-mode-select-box">
            <LayoutGrid size={13} className="text-amber-400" />
            <span>
              {is1v1
                ? tr("Duello (2 giocatori)", "Duel (2 players)")
                : tr("Commander (4 giocatori)", "Commander (4 players)")}
            </span>
          </div>

          {/* 1-Click View Mode Toggle (Panoramic vs Local Sector) */}
          <div className="c2d-view-toggle-pill" role="group" aria-label="Modalità vista">
            <button
              onClick={() => handleSetViewMode("panoramic")}
              className={`c2d-view-toggle-opt ${currentViewMode === "panoramic" ? "active" : ""}`}
              title={tr("Visualizza tutto il tavolo contemporaneamente", "Panoramic table overview")}
            >
              <span>🌐 {is1v1 ? tr("Tavolo Intero", "Full Table") : tr("Panoramica (4P)", "Panoramic (4P)")}</span>
            </button>
            <button
              onClick={() => handleSetViewMode("local")}
              className={`c2d-view-toggle-opt ${currentViewMode === "local" ? "active" : ""}`}
              title={tr("Visualizza il tuo campo da vicino in modo confortevole", "Focus on your local sector")}
            >
              <span>🔍 {tr("Vista Locale", "Local View")}</span>
            </button>
          </div>

          {/* Sandbox Seat Switcher (when in Manual Sandbox mode) */}
          {isSolo && !isBotMatch && onSwitchSeat && view.players.length > 1 && (
            <div className="c2d-view-toggle-pill" role="group" aria-label={tr("Cambia partecipante", "Switch seat")}>
              {view.players.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => onSwitchSeat(pl.id)}
                  className={`c2d-view-toggle-opt ${pl.id === view.me ? "active" : ""}`}
                  title={tr(`Controlla ${pl.name}`, `Control ${pl.name}`)}
                >
                  <span>{pl.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Center: Quick Tools Bar & Fixture Toggle */}
        <div className="flex items-center gap-2">
          {/* Quick Tools */}
          <div className="c2d-quick-tools-bar" role="toolbar" aria-label="Strumenti rapidi">
            <button
              onClick={() => {
                void dispatchAction({ type: "draw", count: 1 }, tr("Pescata 1 carta", "Drew 1 card"));
              }}
              className="c2d-quick-tool-btn"
              title={tr("Pesca 1 carta (CR 121 - Tasto D)", "Draw 1 card (Key D)")}
            >
              <Hand size={12} className="text-amber-400" />
              <span>{tr("Pesca 1", "Draw 1")}</span>
            </button>

            <button
              onClick={() => {
                void dispatchAction({ type: "roll", sides: 20 }, tr("Tirato dado D20", "Rolled D20"));
              }}
              className="c2d-quick-tool-btn"
              title={tr("Tira un dado D20", "Roll D20 dice")}
            >
              <Dices size={12} className="text-purple-400" />
              <span>D20</span>
            </button>

            <button
              onClick={() => openScry(1)}
              className="c2d-quick-tool-btn"
              title={tr("Profetizza 1 (CR 701.18 - Tasto S)", "Scry 1 (Key S)")}
            >
              <Eye size={12} className="text-sky-400" />
              <span>{tr("Scry", "Scry")}</span>
            </button>

            <button
              onClick={() => openSurveil(1)}
              className="c2d-quick-tool-btn"
              title={tr("Sorveglia 1 (CR 701.42 - Tasto V)", "Surveil 1 (Key V)")}
            >
              <ScanEye size={12} className="text-emerald-400" />
              <span>{tr("Surveil", "Surveil")}</span>
            </button>

            <button
              onClick={() => openLibrarySearch()}
              className="c2d-quick-tool-btn"
              title={tr("Cerca nel tuo grimorio (Tutor - Tasto L)", "Search your library (Key L)")}
            >
              <BookOpen size={12} className="text-amber-300" />
              <span>{tr("Tutor", "Tutor")}</span>
            </button>

            <button
              onClick={() => setShowTableTools((prev) => !prev)}
              className={`c2d-quick-tool-btn ${showTableTools ? "c2d-toggle-active" : ""}`}
              title={tr("Altri strumenti: pedine, dadi, segnalini, opzioni", "More tools: tokens, dice, counters")}
            >
              <Settings2 size={12} className="text-amber-400" />
              <span>{tr("Strumenti...", "Tools...")}</span>
            </button>
          </div>

          <button
            onClick={() => setIsFixtureMode((prev) => !prev)}
            className={`c2d-fixture-toggle-btn ${isFixtureMode ? "c2d-toggle-active" : ""}`}
            title="Alterna tra partita reale ed esatto target visivo a 4 giocatori"
          >
            <Sparkles size={13} />
            <span>{isFixtureMode ? "Target Visivo 4P (Attivo)" : "Demo 4 Giocatori"}</span>
          </button>
        </div>

        {/* Right: Actions */}
        <div className="c2d-top-actions">
          {/* Shortcuts Modal Guide Button */}
          <button
            onClick={() => setShowShortcuts(true)}
            className="c2d-icon-btn"
            title={tr("Guida Scorciatoie da Tastiera (F1 / ?)", "Keyboard Shortcuts (F1 / ?)")}
          >
            <HelpCircle size={14} />
          </button>
          {/* Immersive Mode Toggle */}
          <button
            onClick={handleToggleImmersive}
            className={`c2d-icon-btn ${isImmersive ? "text-amber-400 border-amber-500" : ""}`}
            title={isImmersive ? tr("Mostra sidebar app", "Exit immersive mode") : tr("Modalità immersiva (nasconde sidebar app)", "Immersive fullscreen")}
          >
            {isImmersive ? <Minimize size={14} /> : <Maximize size={14} />}
          </button>

          {/* Audio Soundtrack Widget */}
          <AudioControlWidget tr={tr} variant="topbar" activeArenaId={activeArena.id} />

          {/* Fantasy Arenas Picker */}
          <button
            onClick={() => setShowArenaModal(true)}
            className="c2d-icon-btn"
            title={tr(`Arena: ${activeArena.name}`, `Arena: ${activeArena.name}`)}
          >
            <Mountain size={14} />
          </button>

          {/* Sleeve Selector */}
          <button
            onClick={() => setShowSleeveModal(true)}
            className="c2d-icon-btn"
            title={tr("Sleeve del Grimorio e Carte", "Deck Sleeves & Card Backs")}
          >
            <Palette size={14} />
          </button>

          <button
            onClick={() => setShowCommanderDamage(true)}
            className="c2d-icon-btn"
            title="Danni da Comandante"
          >
            <Shield size={14} />
          </button>

          {onRestart && (
            <button
              onClick={onRestart}
              className="c2d-icon-btn"
              title={tr("Ricomincia partita", "Restart match")}
            >
              <RotateCcw size={14} />
            </button>
          )}

          {onLeave && (
            <button
              onClick={onLeave}
              className="c2d-leave-btn"
              title={tr("Esci dal tavolo e torna alla Lobby", "Leave table and return to Lobby")}
            >
              <span>{isSolo ? tr("Chiudi prova", "Close test") : tr("Esci", "Leave")}</span>
            </button>
          )}
        </div>
      </header>

      {/* 2. TOP-LEFT PANEL: ANTEPRIMA CARTA (Inspector) */}
      <CardPreviewPanel
        card={previewCard}
        localPlayerId={view.me}
        onClose={() => setPreviewCard(null)}
        onTapCard={(card) => {
          if (card.rawCard && card.rawCard.controller === view.me) {
            send({
              type: "tap",
              cards: [card.id],
              value: !card.tapped,
            });
          }
        }}
        onPlayLand={(card) => {
          if (card.rawCard) {
            void playLandFromHand(card.rawCard, { x: 50, y: 50 });
          } else {
            send({
              type: "place",
              cards: [card.id],
              position: { x: 50, y: 50 },
              pile: false,
            });
            showFeedback(tr(`🌲 Terra giocata: ${card.name}`, `🌲 Land played`), "info");
          }
          if (selectedHandCardId === card.id) setSelectedHandCardId(null);
        }}
        onCastSpell={(card) => {
          send({
            type: "cast",
            card: card.id,
            target: "",
          });
          if (selectedHandCardId === card.id) setSelectedHandCardId(null);
          showFeedback(tr(`✨ Lanciata in Pila: ${card.name}`, `✨ Cast to stack`), "info");
        }}
        onToggleAttacker={(card) => {
          const isAttacking = Boolean(card.attacking);
          send({
            type: "attack",
            cards: isAttacking ? [] : [card.id],
            player: null,
          });
        }}
        onOpenPlaneswalker={(c) => {
          if (c.rawCard) setSelectedPlaneswalker(c.rawCard);
        }}
        onAddCounter={(card, name, delta) => {
          send({
            type: "counter",
            cards: [card.id],
            name,
            delta,
          });
        }}
        onMoveZone={(card, to) => {
          send({
            type: "move",
            cards: [card.id],
            to,
            shuffle: false,
          });
        }}
        tr={tr}
      />

      {/* 3. BOTTOM-LEFT PANEL: VISTA TAVOLO & ZOOM CONTROLS */}
      <TableControls
        zoom={camera.zoom}
        onZoomChange={(z) => setCamera({ ...camera, zoom: Math.round(Math.min(1.65, Math.max(0.45, z)) * 100) / 100 })}
        onFitTable={handleFitTable}
        onFocusLocal={handleFocusLocal}
        onResetView={handleFitTable}
        onFocusQuadrant={focusQuadrant}
        isPanActive={isPanActive}
        onTogglePan={() => setIsPanActive((prev) => !prev)}
        activeQuadrant={activeQuadrant}
        is1v1={is1v1}
        tr={tr}
      />

      {/* 4. TOP-RIGHT PANEL: PILA (Stack Drop Target) */}
      <PilaPanel
        stack={stackItems}
        dragOverZone={dragOverZone}
        isResolving={view.resolving}
        onResolve={handleResolveTop}
        onCounter={handleCounterTop}
        onItemClick={(item) =>
          setPreviewCard({
            id: item.id,
            name: item.name,
            typeLine: item.type,
            imageUrl: item.imageUrl,
            tapped: false,
            counters: {},
          })
        }
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        tr={tr}
      />

      {/* 5. BOTTOM-RIGHT PANEL: TURNO E PRIORITÀ */}
      <TurnPriorityPanel
        activePlayerName={activePlayerName}
        isMyTurn={isMyTurn}
        currentPhase={view.phase}
        hasPriority={hasPriority}
        autoPass={isAutoPassActive}
        onToggleAutoPass={handleToggleAutoPass}
      />

      {/* 6. BOTTOM DOCK: LOCAL HAND (Draggable to board/stack/zones) */}
      <LocalHandDock2D
        cards={handCards}
        selectedCardId={selectedHandCardId}
        locked={locked}
        onSelectCard={handleSelectHandCard}
        onHoverCard={handleCardHover}
        onContextMenu={handleCardContextMenu}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onCastSelected={handleCastSelected}
        onPassPriority={handlePassPriority}
        hasPriority={hasPriority}
        isResolving={view.resolving}
        tr={tr}
      />

      {/* 7. CENTRAL 2D VIEWPORT (Drop Targets & Invariant Transforms) */}
      <TableViewport
        sectors={sectors}
        camera={camera}
        visualPositions={visualPositions}
        onMoveCardVisual={handleMoveCardVisual}
        onDropHandCard={handleDropHandCard}
        onCardDoubleClick={handleCardDoubleClick}
        onFocusQuadrant={focusQuadrant}
        isTransitioning={isTransitioning}
        onCameraChange={setCamera}
        isPanActive={isPanActive}
        locked={locked}
        dragOverZone={dragOverZone}
        onCardHover={handleCardHover}
        onCardClick={handleCardClick}
        onCardContextMenu={handleCardContextMenu}
        onCardDragStart={handleDragStart}
        onCardDragEnd={handleDragEnd}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        onOpenCommander={(pid) => setPublicZone({ player: pid, zone: "command" })}
        onOpenLibrary={(pid) => {
          if (pid === view.me || (isFixtureMode && pid === "p-local")) {
            openLibrarySearch();
          } else {
            const sec = sectors.find((s) => s.player.id === pid);
            const pName = sec?.player.name || "Avversario";
            const count = sec?.libraryCount ?? 0;
            showFeedback(
              tr(
                `Il grimorio di ${pName} contiene ${count} carte coperte (CR 401).`,
                `${pName}'s library has ${count} face-down cards.`
              ),
              "info"
            );
          }
        }}
        onOpenGraveyard={(pid) => setPublicZone({ player: pid, zone: "graveyard" })}
        onOpenExile={(pid) => setPublicZone({ player: pid, zone: "exile" })}
      />

      {/* 8. INSTANT FLOATING HOVER PORTAL */}
      <CardHoverPortal
        card={hoveredCard}
        cursorPos={cursorPos}
        pinnedCardId={previewCard?.id}
      />

      {/* 9. CARD CONTEXT MENU */}
      {contextMenu && (
        <CardContextMenu
          card={contextMenu.card}
          x={contextMenu.x}
          y={contextMenu.y}
          isLocalControlled={
            !contextMenu.card.rawCard ||
            contextMenu.card.rawCard.controller === view.me
          }
          isMyTurn={isMyTurn}
          hasPriority={hasPriority}
          onClose={() => setContextMenu(null)}
          onTapCard={(card) => {
            send({
              type: "tap",
              cards: [card.id],
              value: !card.tapped,
            });
          }}
          onPlayLand={(card) => {
            if (card.rawCard) {
              void playLandFromHand(card.rawCard, { x: 50, y: 50 });
            } else {
              send({
                type: "place",
                cards: [card.id],
                position: { x: 50, y: 50 },
                pile: false,
              });
              showFeedback(tr(`🌲 Terra giocata: ${card.name}`, `🌲 Land played`), "info");
            }
          }}
          onCastSpell={(card) => {
            send({
              type: "cast",
              card: card.id,
              target: "",
            });
            showFeedback(tr(`✨ Lanciata in Pila: ${card.name}`, `✨ Cast to stack`), "info");
          }}
          onToggleAttacker={(card) => {
            const isAttacking = Boolean(card.attacking);
            send({
              type: "attack",
              cards: isAttacking ? [] : [card.id],
              player: null,
            });
          }}
          onToggleBlocker={(card) => {
            const isBlocking = Boolean(card.blocking);
            send({
              type: "block",
              cards: isBlocking ? [] : [card.id],
              attacker: null,
            });
          }}
          onOpenPlaneswalker={(c) => {
            if (c.rawCard) setSelectedPlaneswalker(c.rawCard);
          }}
          onAddCounter={(card, name, delta) => {
            send({
              type: "counter",
              cards: [card.id],
              name,
              delta,
            });
          }}
          onMoveZone={(card, to) => {
            send({
              type: "move",
              cards: [card.id],
              to,
              shuffle: false,
            });
          }}
          tr={tr}
        />
      )}

      {/* 10. PUBLIC ZONE MODAL */}
      {publicZone && (
        <PublicZoneModal
          playerName={publicZonePlayerName}
          zone={publicZone.zone}
          cards={activePublicZoneCards}
          isLocalPlayer={publicZone.player === view.me || (isFixtureMode && publicZone.player === "p-local")}
          onCardClick={(c) => {
            setPreviewCard(toCompactCard(c));
          }}
          onCardHover={(c, e) => {
            handleCardHover(c ? toCompactCard(c) : null, e);
          }}
          onMoveToBattlefield={(c) => {
            send({
              type: "place",
              cards: [c.id],
              position: { x: 50, y: 50 },
              pile: false,
            });
            setHoveredCard(null);
            setPublicZone(null);
            showFeedback(tr(`Rimessa sul campo: ${c.info.name}`, `Put to field`), "info");
          }}
          onMoveToHand={(c) => {
            send({
              type: "move",
              cards: [c.id],
              to: "hand",
              shuffle: false,
            });
            setHoveredCard(null);
            setPublicZone(null);
            showFeedback(tr(`Ripresa in mano: ${c.info.name}`, `Returned to hand`), "info");
          }}
          onMoveToExile={(c) => {
            send({
              type: "move",
              cards: [c.id],
              to: "exile",
              shuffle: false,
            });
            setHoveredCard(null);
            setPublicZone(null);
          }}
          onMoveToGraveyard={(c) => {
            send({
              type: "move",
              cards: [c.id],
              to: "graveyard",
              shuffle: false,
            });
            setHoveredCard(null);
            setPublicZone(null);
          }}
          onClose={() => {
            setHoveredCard(null);
            setPublicZone(null);
          }}
          tr={tr}
        />
      )}

      {/* 11. SHOCKLAND / TAPLAND ENTRANCE PROMPT (CR 614.12) */}
      {landEntrancePrompt && (
        <div className="duel-modal-overlay animate-fade-in" style={{ zIndex: 1200 }}>
          <div className="duel-mulligan-modal-card" style={{ maxWidth: "28rem", textAlign: "center", padding: "1.5rem" }}>
            <h3 className="text-lg font-bold text-amber-300 mb-2">
              {landEntrancePrompt.card.info.name}
            </h3>
            <p className="text-xs text-stone-300 mb-4">
              {tr(
                "Questa terra entra nel campo di battaglia TAPpata a meno che tu non decida di pagare 2 punti vita (CR 614.12).",
                "This land enters tapped unless you pay 2 life (CR 614.12)."
              )}
            </p>
            <div className="flex gap-3 justify-center">
              <button
                className="duel-button primary"
                onClick={async () => {
                  const { card, position } = landEntrancePrompt;
                  setLandEntrancePrompt(null);
                  await send({ type: "life", delta: -2 });
                  await send({ type: "place", cards: [card.id], position });
                  showFeedback(tr(`💥 Pagati 2 punti vita: ${card.info.name} entra STAPpata.`, `Paid 2 life.`), "info");
                }}
              >
                {tr("Paga 2 Vita (STAP)", "Pay 2 Life (Untapped)")}
              </button>
              <button
                className="duel-button"
                onClick={async () => {
                  const { card, position } = landEntrancePrompt;
                  setLandEntrancePrompt(null);
                  await send({ type: "place", cards: [card.id], position });
                  await send({ type: "tap", cards: [card.id], value: true });
                  showFeedback(tr(`🔄 ${card.info.name} entra TAPpata.`, `Enters tapped.`), "info");
                }}
              >
                {tr("Entra TAPpata", "Enter Tapped")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 12. DECISION MODAL (CR 700) */}
      {view.pending_decision && (
        <DecisionModal
          decision={view.pending_decision}
          isMyTurnToDecide={view.pending_decision.player === view.me}
          playerName={
            view.players.find((p) => p.id === view.pending_decision?.player)?.name ||
            "Avversario"
          }
          onChoose={(choice) => {
            send({
              type: "ability",
              name: `decision:${view.pending_decision?.id}:${choice}`,
              target: "",
            });
          }}
          tr={tr}
        />
      )}

      {/* 13. MULLIGAN MODAL (CR 103.5) */}
      {showMulligan && (
        <MulliganModal
          view={view}
          send={send}
          tr={tr}
          disabled={locked}
          isSolo={isSolo}
          isBotMatch={isBotMatch}
          onSwitchSeat={onSwitchSeat}
          onCardHover={(c, e) => {
            handleCardHover(c ? toCompactCard(c) : null, e);
          }}
        />
      )}

      {/* 14. COMMANDER DAMAGE MODAL */}
      {showCommanderDamage && (
        <CommanderDamageModal
          view={view}
          send={send}
          tr={tr}
          onClose={() => setShowCommanderDamage(false)}
          showFeedback={() => {}}
        />
      )}

      {/* 15. PLANESWALKER ABILITY MODAL (CR 606) */}
      {selectedPlaneswalker && (
        <PlaneswalkerAbilityModal
          card={selectedPlaneswalker}
          view={view}
          localPlayerId={view.me}
          tr={tr}
          onActivate={(cardId, abilityIndex, target) => {
            send({
              type: "ability",
              name: `loyalty:${cardId}:${abilityIndex}`,
              target: target || "",
            });
            setSelectedPlaneswalker(null);
          }}
          onAdjustLoyalty={(delta) => {
            send({
              type: "counter",
              cards: [selectedPlaneswalker.id],
              name: "loyalty",
              delta,
            });
          }}
          onClose={() => setSelectedPlaneswalker(null)}
        />
      )}

      {/* 16. LIBRARY SEARCH (TUTOR) MODAL */}
      {showLibrarySearch && (
        <LibrarySearchModal
          cards={view.private_library}
          libraryCount={isFixtureMode ? 87 : (localPlayer?.library_count ?? 0)}
          isSoloOrSandbox={Boolean(isSolo)}
          tr={tr}
          onCardHover={(c, e) => {
            handleCardHover(c ? toCompactCard(c) : null, e);
          }}
          onExecute={async (cardIds, destination) => {
            if (
              destination === "battlefield_untapped" ||
              destination === "battlefield_tapped"
            ) {
              await send({
                type: "place",
                cards: cardIds,
                position: { x: 50, y: 50 },
                pile: false,
              });
              if (destination === "battlefield_tapped") {
                await send({
                  type: "tap",
                  cards: cardIds,
                  value: true,
                });
              }
              await send({ type: "shuffle" });
            } else {
              await send({
                type: "move",
                cards: cardIds,
                to: destination as Destination,
                shuffle: true,
              });
            }
            if (!isFixtureMode) {
              await send({ type: "close_library" });
            }
            setHoveredCard(null);
            setShowLibrarySearch(false);
          }}
          onCloseWithoutShuffle={() => {
            if (!isFixtureMode) {
              void send({ type: "close_library" });
            }
            setHoveredCard(null);
            setShowLibrarySearch(false);
          }}
          onClose={() => {
            if (!isFixtureMode) {
              void send({ type: "close_library" });
              void send({ type: "shuffle" });
            }
            setHoveredCard(null);
            setShowLibrarySearch(false);
          }}
        />
      )}

      {/* 17. SCRY MODAL (CR 701.18) */}
      {showScry && (
        <ScryModal
          cards={view.private_library.slice(0, activeScryCount)}
          onConfirm={async (topIds, bottomIds) => {
            await send({ type: "scry", top: topIds, bottom: bottomIds });
            setShowScry(false);
          }}
          onClose={() => {
            if (!isFixtureMode) {
              void send({ type: "close_library" });
            }
            setShowScry(false);
          }}
          tr={tr}
        />
      )}

      {/* 18. SURVEIL MODAL (CR 701.42) */}
      {showSurveil && (
        <SurveilModal
          cards={view.private_library.slice(0, activeSurveilCount)}
          onConfirm={async (topIds, graveyardIds) => {
            await send({
              type: "surveil",
              top: topIds,
              to_graveyard: graveyardIds,
            });
            setShowSurveil(false);
          }}
          onClose={() => {
            if (!isFixtureMode) {
              void send({ type: "close_library" });
            }
            setShowSurveil(false);
          }}
          tr={tr}
        />
      )}

      {/* 19. ARENA SELECTOR MODAL */}
      {showArenaModal && (
        <ArenaSelectorModal
          currentPreference={arenaPref}
          activeArena={activeArena}
          onSelectPreference={(pref) => {
            setArenaPref(pref);
            setStoredArenaPreference(pref);
          }}
          onClose={() => setShowArenaModal(false)}
          tr={tr}
        />
      )}

      {/* 20. SLEEVE SELECTOR MODAL */}
      {showSleeveModal && (
        <SleeveSelectorModal
          onSelectSleeve={(id) => {
            setActiveSleeveId(id);
          }}
          onClose={() => setShowSleeveModal(false)}
          tr={tr}
        />
      )}

      {/* 21. TABLE TOOLS & ACCESSORIES DRAWER */}
      {showTableTools && (
        <div
          className="duel-modal-overlay animate-fade-in"
          style={{ zIndex: 1200 }}
          onClick={() => setShowTableTools(false)}
        >
          <div
            className="c2d-tools-drawer"
            style={{
              maxWidth: "48rem",
              width: "95vw",
              maxHeight: "85vh",
              overflowY: "auto",
              background: "rgba(18, 15, 13, 0.98)",
              border: "2px solid rgba(217, 119, 6, 0.5)",
              borderRadius: "1rem",
              padding: "1.25rem",
              boxShadow: "0 20px 60px rgba(0,0,0,0.9)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-amber-600/30 pb-3 mb-4">
              <div className="flex items-center gap-2">
                <Settings2 size={18} className="text-amber-400" />
                <h3 className="text-base font-bold text-amber-200">
                  {tr("Strumenti di Gioco & Accessori", "Game Tools & Accessories")}
                </h3>
              </div>
              <button
                className="duel-button"
                onClick={() => setShowTableTools(false)}
                title={tr("Chiudi", "Close")}
              >
                ✕
              </button>
            </div>

            <TableTools
              view={view}
              send={send}
              disabled={locked}
              tr={tr}
              boardIds={view.battlefield.map((c) => c.id)}
              onOpenSleeves={() => setShowSleeveModal(true)}
              onOpenShortcuts={() => setShowShortcuts(true)}
              onSearchLibrary={() => openLibrarySearch()}
              onScry={(cnt) => openScry(cnt)}
              onSurveil={(cnt) => openSurveil(cnt)}
            />
          </div>
        </div>
      )}

      {/* 22. KEYBOARD SHORTCUTS CHEATSHEET MODAL */}
      {showShortcuts && (
        <ShortcutsModal
          shortcuts={shortcuts}
          onUpdateShortcuts={setShortcuts}
          onClose={() => setShowShortcuts(false)}
          tr={tr}
        />
      )}

      {/* 23. VISUAL TARGETING ARROWS */}
      <TargetingArrowOverlay activeArrows={activeArrows} />
    </div>
  );
});
