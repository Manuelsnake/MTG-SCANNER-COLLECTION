import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent } from "react";
import {
  BookOpen,
  ChevronRight,
  Crosshair,
  Crown,
  Eye,
  FastForward,
  Flame,
  Layers,
  Link2,
  MoreHorizontal,
  RotateCcw,
  RotateCw,
  Shield,
  Skull,
  SlidersHorizontal,
  Swords,
  X,
  Zap,
  Users,
  ZoomIn,
  HelpCircle,
  Music,
} from "lucide-react";
import { CardImage } from "../../components/CardImage";
import { DuelArtwork } from "./DuelArtwork";
import { fetchCardByName } from "./duelCardResolver";
import { safeDuelImage, scryfallNamedFallback } from "./artwork";
import { ManaPips } from "./ManaPips";
import { StackPanel, TableTools, LibraryPanel } from "./TableTools";
import { PhysicalLibrary } from "./PhysicalLibrary";
import { GraveyardDock } from "./GraveyardDock";
import { ExileDock } from "./ExileDock";
import { PlayableGraveyardExileTray, detectPlayableSpecialCards } from "./PlayableGraveyardExileTray";
import { fantasyAudio } from "./audio";
import { ScryModal } from "./ScryModal";
import { SurveilModal } from "./SurveilModal";
import { LibrarySearchModal } from "./LibrarySearchModal";
import { ShortcutsModal } from "./ShortcutsModal";
import { SleeveSelectorModal } from "./SleeveSelectorModal";
import { PassageSearchModal } from "./PassageSearchModal";
import { loadUserShortcuts, isInputFocused, isShuffleProtectionEnabled, type DuelShortcut } from "./shortcuts";
import { getActiveSleeveId, setActiveSleeveId } from "./sleeves";
import {
  getStoredArenaPreference,
  setStoredArenaPreference,
  resolveEffectiveArena,
} from "./arenas";
import { ArenaSelectorModal } from "./ArenaSelectorModal";
import { AudioControlWidget } from "./AudioControlWidget";
import { MulliganModal } from "./MulliganModal";
import { CommandZoneDock } from "./CommandZoneDock";
import { CommanderDamageModal } from "./CommanderDamageModal";
import { CommanderZonePromptModal } from "./CommanderZonePromptModal";
import { classifyLandEntrance, type LandEntranceMode } from "./landEntrance";
import { ManaHUD } from "./ManaHUD";
import { DecisionModal } from "./DecisionModal";
import { TargetingArrowOverlay, type ActiveArrow, type ArrowType } from "./TargetingArrowOverlay";
import { HandHoverPortal } from "./HandHoverPortal";
import { PlaneswalkerAbilityModal } from "./PlaneswalkerAbilityModal";
import {
  cardDragType,
  seatColors,
  zoneLabel,
  type Destination,
  type DuelCard,
  type DuelStops,
  type DuelView,
  type Position,
  type Send,
  type Translator,
} from "./types";

const phases = [
  ["untap", "Stap", "Untap"],
  ["upkeep", "Mantenimento", "Upkeep"],
  ["draw", "Acquisizione", "Draw"],
  ["main", "Prima principale", "First main"],
  ["combat", "Combattimento", "Combat"],
  ["second_main", "Seconda principale", "Second main"],
  ["end", "Sottofase finale", "End step"],
  ["cleanup", "Cancellazione", "Cleanup"],
] as const;

const phaseStopMap: Record<string, string> = {
  untap: "untap",
  upkeep: "upkeep",
  draw: "draw",
  main: "main1",
  combat: "combat",
  second_main: "main2",
  end: "end",
  cleanup: "cleanup",
};

function currentPhaseTitle(phase: string, tr: Translator): string {
  if (phase === "main") return tr("Principale 1", "Main 1");
  if (phase === "second_main") return tr("Principale 2", "Main 2");
  const match = phases.find(([k]) => k === phase);
  return match ? tr(match[1], match[2]) : tr("Fase", "Phase");
}

export function hasInstantSpeedPlayable(cards: DuelCard[]): boolean {
  return cards.some((c) => {
    const typeLine = (c.info.type_line || "").toLowerCase();
    const oracle = (c.info.oracle || "").toLowerCase();
    return (
      typeLine.includes("instant") ||
      typeLine.includes("istantaneo") ||
      oracle.includes("flash") ||
      oracle.includes("lampo")
    );
  });
}

export interface CardPT {
  power: number;
  toughness: number;
  isBoosted: boolean;
  isReduced: boolean;
}

export function computeCardPT(card: DuelCard): CardPT | null {
  let baseP: number | null = null;
  let baseT: number | null = null;

  if (card.info.power != null && card.info.toughness != null) {
    const p = parseInt(card.info.power, 10);
    const t = parseInt(card.info.toughness, 10);
    if (!isNaN(p) && !isNaN(t)) {
      baseP = p;
      baseT = t;
    }
  }

  if (baseP === null || baseT === null) {
    const nameMatch = card.info.name.match(/\b(\d+)\/(\d+)\b/);
    if (nameMatch) {
      baseP = parseInt(nameMatch[1], 10);
      baseT = parseInt(nameMatch[2], 10);
    }
  }

  if (baseP === null || baseT === null) {
    return null;
  }

  let pDelta = 0;
  let tDelta = 0;
  for (const [name, amount] of Object.entries(card.counters)) {
    const lower = name.toLowerCase();
    if (lower === "+1/+1" || lower.includes("+1/+1")) {
      pDelta += amount;
      tDelta += amount;
    } else if (lower === "-1/-1" || lower.includes("-1/-1")) {
      pDelta -= amount;
      tDelta -= amount;
    }
  }

  const finalP = baseP + pDelta;
  const finalT = baseT + tDelta;

  return {
    power: finalP,
    toughness: finalT,
    isBoosted: pDelta > 0 || tDelta > 0,
    isReduced: pDelta < 0 || tDelta < 0,
  };
}

export function isLand(card: DuelCard): boolean {
  if (card.info.type_line) {
    const tl = card.info.type_line.toLowerCase();
    if (tl.includes("land") || tl.includes("terra")) return true;
  }
  const name = (card.info.name || "").toLowerCase();
  const basicLands = [
    "plains", "island", "swamp", "mountain", "forest", "wastes",
    "pianura", "isola", "palude", "montagna", "foresta",
  ];
  if (basicLands.some((b) => name === b || name.startsWith(b + " ") || name.endsWith(" " + b))) return true;
  const oracle = (card.info.oracle || "").toLowerCase();
  if (
    oracle.includes("basic land") ||
    oracle.includes("legendary land") ||
    oracle.startsWith("terra") ||
    oracle.startsWith("land")
  ) {
    return true;
  }
  return false;
}

export function isCreatureOrBattle(card: DuelCard): boolean {
  const type = (card.info.type_line || "").toLowerCase();
  return (
    type.includes("creature") ||
    type.includes("creatura") ||
    type.includes("battle") ||
    type.includes("battaglia")
  );
}

export function isSupportPermanent(card: DuelCard): boolean {
  return !isLand(card) && !isCreatureOrBattle(card);
}

export function isPlaneswalker(card: DuelCard): boolean {
  const typeLine = (card.info.type_line || "").toLowerCase();
  return typeLine.includes("planeswalker") || card.counters["loyalty"] !== undefined;
}

export function isPassageOrFetch(name: string): boolean {
  const n = (name || "").toLowerCase();
  return (
    n.includes("fabled passage") ||
    n.includes("passaggio leggendario") ||
    n.includes("evolving wilds") ||
    n.includes("distese sterminate") ||
    n.includes("terramorphic expanse") ||
    n.includes("distese terramorfiche") ||
    n.includes("prismatic vista") ||
    n.includes("cabaretti courtyard") ||
    n.includes("riveteers overlook") ||
    n.includes("maestros theater") ||
    n.includes("obscura storefront") ||
    n.includes("brokers hideout") ||
    n.includes("polluted delta") ||
    n.includes("flooded strand") ||
    n.includes("bloodstained mire") ||
    n.includes("wooded foothills") ||
    n.includes("windswept heath") ||
    n.includes("marsh flats") ||
    n.includes("scalding tarn") ||
    n.includes("verdant catacombs") ||
    n.includes("arid mesa") ||
    n.includes("misty rainforest")
  );
}

export interface CardGroup {
  primaryCard: DuelCard;
  cards: DuelCard[];
}

export function groupIdenticalCards(cards: DuelCard[]): CardGroup[] {
  const groups: CardGroup[] = [];
  for (const card of cards) {
    const key = `${card.info.name}|${card.tapped}|${card.attacking || ""}|${card.blocking || ""}|${JSON.stringify(card.counters)}`;
    const existing = groups.find((g) => {
      const p = g.primaryCard;
      const gKey = `${p.info.name}|${p.tapped}|${p.attacking || ""}|${p.blocking || ""}|${JSON.stringify(p.counters)}`;
      return gKey === key && (p.token || card.token || p.info.edition?.oracle_id === card.info.edition?.oracle_id);
    });

    if (existing) {
      existing.cards.push(card);
    } else {
      groups.push({ primaryCard: card, cards: [card] });
    }
  }
  return groups;
}

/* ==========================================================================
   DuelCardTile: Physical 90° TAP Geometry & Heroic Card Presentation
   ========================================================================== */
function DuelCardTile({
  card,
  chosen,
  canMove,
  select,
  preview,
  dragIds,
  description,
  privateCard,
  tap,
  menu,
  dragState,
  playerName,
  knownName,
  tr,
  stackCount = 1,
  onSelectStack,
  isManaReady = false,
  isReactive = false,
  onOpenPlaneswalker,
}: {
  card: DuelCard;
  chosen?: number;
  canMove: boolean;
  select: () => void;
  preview: () => void;
  dragIds: string[];
  description: string;
  privateCard: boolean;
  tap?: () => void;
  menu?: (e: ReactMouseEvent) => void;
  dragState: (dragging: boolean, ids?: string[], card?: DuelCard) => void;
  playerName: (id: string | null) => string | undefined;
  knownName: (id: string | null) => string | undefined;
  tr: Translator;
  stackCount?: number;
  onSelectStack?: () => void;
  isManaReady?: boolean;
  isReactive?: boolean;
  onOpenPlaneswalker?: (card: DuelCard) => void;
}) {
  const drag = (e: ReactDragEvent<HTMLElement>) => {
    if (!canMove) return;
    const ids = chosen ? dragIds : [card.id];
    const payload = JSON.stringify(ids);
    try {
      e.dataTransfer.setData(cardDragType, payload);
      e.dataTransfer.setData("text/plain", payload);
      e.dataTransfer.effectAllowed = "copyMove";
    } catch {
      // Safe fallback if dataTransfer setData is restricted
    }
    dragState(true, ids, card);
  };

  const pt = computeCardPT(card);
  const isTapped = card.tapped;

  return (
    <div
      className={`duel-card ${isTapped ? "is-tapped" : ""} ${isManaReady ? "duel-mana-ready" : ""} ${isReactive ? "duel-reactive-card" : ""}`}
      data-picked={Boolean(chosen)}
      data-stacked={stackCount > 1}
      data-card-id={card.id}
      draggable={canMove}
      onDragStart={drag}
      onDragEnd={() => dragState(false)}
    >
      {/* Attack indicator banner (MTG Arena style glowing upward chevron) */}
      {card.attacking && (
        <div
          className="duel-attack-indicator animate-pulse"
          title={tr("Attacca ", "Attacks ") + (playerName(card.attacking) ?? "")}
        >
          <span className="duel-attack-arrow">▲</span>
          <span className="duel-attack-text">⚔️ {playerName(card.attacking) || tr("Attacco", "Attack")}</span>
        </div>
      )}

      {/* Blocking indicator shield */}
      {card.blocking && (
        <div
          className="duel-block-indicator"
          title={tr("Blocca ", "Blocks ") + (knownName(card.blocking) ?? "")}
        >
          <span className="duel-block-text">
            <Shield size={12} style={{ display: "inline-block", verticalAlign: "middle", marginRight: "0.25rem" }} />
            {knownName(card.blocking) || tr("Blocco", "Block")}
          </span>
        </div>
      )}

      {/* Persistent Blocked State Badge (CR 509.1h: attacker remains blocked even if blocker leaves battlefield) */}
      {card.blocked && (
        <div
          className="duel-blocked-badge"
          style={{
            position: "absolute",
            top: "1.75rem",
            left: "50%",
            transform: "translateX(-50%)",
            background: "rgba(220, 38, 38, 0.95)",
            color: "#fff",
            fontSize: "0.62rem",
            fontWeight: 800,
            padding: "0.1rem 0.35rem",
            borderRadius: "0.35rem",
            zIndex: 12,
            boxShadow: "0 2px 6px rgba(0,0,0,0.6)",
            pointerEvents: "none",
            whiteSpace: "nowrap",
          }}
          title={tr("Creatura bloccata (CR 509.1h: rimane bloccata anche se il bloccatore viene rimosso)", "Blocked creature (CR 509.1h: remains blocked even if blocker is removed)")}
        >
          🛡️ {tr("BLOCCATA", "BLOCKED")}
        </div>
      )}

      {/* Stack count badge for identical tokens / copies */}
      {stackCount > 1 && (
        <button
          type="button"
          className="duel-stack-badge"
          onClick={(e) => {
            if (onSelectStack) {
              e.stopPropagation();
              onSelectStack();
            }
          }}
          title={tr(
            `Raggruppate ${stackCount} copie identiche. Fai clic per selezionarle tutte.`,
            `Grouped ${stackCount} identical copies. Click to select all.`
          )}
        >
          ×{stackCount}
        </button>
      )}

      {/* The physical rotating Card Face (div with role=button to allow seamless dragging in WebView2) */}
      <div
        className="duel-card-face"
        role="button"
        tabIndex={0}
        title={description}
        aria-label={description}
        aria-pressed={Boolean(chosen)}
        onClick={canMove ? select : preview}
        onDoubleClick={tap ?? preview}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (canMove) select(); else preview();
          }
        }}
        onContextMenu={
          menu
            ? (e) => {
                e.preventDefault();
                menu(e);
              }
            : undefined
        }
        draggable={canMove}
        onDragStart={drag}
        onDragEnd={() => dragState(false)}
      >
        {/* Top Header: Card Name + Mana Cost Symbols (MTG Arena Authenticity) */}
        <div className="duel-card-header-bar">
          <span className="duel-card-name" title={card.info.edition?.faces[card.face ?? 0]?.name || card.info.name}>
            {card.info.edition?.faces[card.face ?? 0]?.name || card.info.name}
          </span>
          {card.info.mana_cost && (
            <ManaPips cost={card.info.mana_cost} size="xs" className="duel-card-mana-pips" />
          )}
        </div>

        <span className="duel-card-art">
          <DuelArtwork info={card.info} face={card.face ?? 0} privateCard={privateCard} />

          {/* Arena style Curved Gold Tap Badge overlay */}
          {isTapped && (
            <div className="duel-tap-badge" title={tr("Tappata a 90°", "Tapped at 90°")}>
              <RotateCw size={16} />
            </div>
          )}
        </span>

        {!!chosen && <span className="duel-picked">{chosen}</span>}

        <span className="duel-markers">
          {card.commander && <Crown size={12} />}
          {card.attachment && (
            <span
              className="duel-badge-attach"
              title={tr("Assegnata a ", "Attached to ") + (knownName(card.attachment) ?? "")}
            >
              <Link2 size={11} /> {knownName(card.attachment)}
            </span>
          )}
          {Object.entries(card.counters).map(([name, amount]) => (
            <span key={name} className="duel-badge-counters">
              {amount > 0 ? `+${amount}` : amount} {name}
            </span>
          ))}
        </span>

        {/* High-visibility Power/Toughness badge on creatures */}
        {pt !== null && (
          <span
            className={`duel-pt-badge ${pt.isBoosted ? "boosted" : pt.isReduced ? "reduced" : ""}`}
            title={tr("Forza / Costituzione", "Power / Toughness")}
          >
            {pt.power}/{pt.toughness}
          </span>
        )}

        {/* High-visibility Loyalty badge on Planeswalkers */}
        {card.counters["loyalty"] !== undefined && (
          <span
            className="duel-loyalty-badge"
            title={tr(`Fedeltà: ${card.counters["loyalty"]}. Clicca per abilità (CR 606).`, `Loyalty: ${card.counters["loyalty"]}. Click for abilities (CR 606).`)}
            onClick={(e) => {
              if (onOpenPlaneswalker) {
                e.stopPropagation();
                onOpenPlaneswalker(card);
              }
            }}
          >
            🛡️ {card.counters["loyalty"]}
          </span>
        )}
      </div>

      {/* Quick Tap button on hover */}
      {tap && (
        <button
          type="button"
          className="duel-quick-tap"
          title={card.tapped ? tr("Stappa", "Untap") : tr("Tappa 90°", "Tap 90°")}
          onClick={(e) => {
            e.stopPropagation();
            tap();
          }}
        >
          <RotateCw size={12} />
        </button>
      )}

      {/* Zoom preview button */}
      <button
        type="button"
        className="duel-card-zoom"
        aria-label={description + " · Zoom"}
        onClick={(e) => {
          e.stopPropagation();
          preview();
        }}
      >
        <ZoomIn size={14} />
      </button>

      {/* Quick Actions context menu trigger */}
      {menu && (
        <button
          type="button"
          className="duel-card-menu"
          aria-label={description + " · Azioni / Actions"}
          onClick={(e) => {
            e.stopPropagation();
            menu(e);
          }}
        >
          <MoreHorizontal size={14} />
        </button>
      )}
    </div>
  );
}

/* ==========================================================================
   Main Battlefield Component (Duelli 3.5 MTG Arena Architecture)
   ========================================================================== */
export function Battlefield({
  view,
  send,
  locked,
  connected: _connected,
  it,
  roomCode,
  isSolo = false,
  isBotMatch = false,
  onSwitchSeat,
}: {
  view: DuelView;
  send: Send;
  locked: boolean;
  connected: Set<string>;
  it: boolean;
  roomCode?: string | null;
  isSolo?: boolean;
  isBotMatch?: boolean;
  onSwitchSeat?: (playerId: string) => void;
}) {
  const tr: Translator = (a, b) => (it ? a : b);
  const me = view.players.find((player) => player.id === view.me) || view.players[0];
  const active = view.players.find((player) => player.id === view.active);
  const opponents = useMemo(() => view.players.filter((p) => p.id !== view.me), [view.players, view.me]);
  const playing = view.stage === "playing" && !me?.conceded;

  // Selected cards & interactions
  const [picked, setPicked] = useState<string[]>([]);
  const [preview, setPreview] = useState<{ card: DuelCard; privateCard: boolean } | null>(null);
  const [previewExtra, setPreviewExtra] = useState<{
    oracle: string | null;
    image: string | null;
    printing: string | null;
    typeLine: string | null;
    power: string | null;
    toughness: string | null;
    manaCost: string | null;
  } | null>(null);

  useEffect(() => {
    if (!preview) {
      setPreviewExtra(null);
      return;
    }
    const info = preview.card.info;
    const lang = it ? "it" : "en";
    if (!info.oracle || !info.image) {
      let live = true;
      void fetchCardByName(info.name, info.printing, lang).then((fetched) => {
        if (live && fetched) {
          setPreviewExtra({
            oracle: (fetched.printed_text || fetched.oracle_text)?.slice(0, 3000) || null,
            image: safeDuelImage(fetched.image_url),
            printing: fetched.scryfall_id || null,
            typeLine: fetched.type_line || null,
            power: fetched.power || null,
            toughness: fetched.toughness || null,
            manaCost: fetched.mana_cost || null,
          });
        }
      });
      return () => {
        live = false;
      };
    } else {
      setPreviewExtra(null);
    }
  }, [preview, it]);
  const [activeDragIds, setActiveDragIds] = useState<string[]>([]);
  const [activeDragCard, setActiveDragCard] = useState<DuelCard | null>(null);
  const [dragOverZone, setDragOverZone] = useState<"creatures" | "supports" | "lands" | "frontline" | "stack" | null>(null);
  const [feedbackToast, setFeedbackToast] = useState<{ text: string; type: "info" | "warning" | "error" } | null>(null);
  const [showLibrary, setShowLibrary] = useState(false);
  const [publicZone, setPublicZone] = useState<{ player: string; zone: Destination } | null>(null);
  const [showToolsDrawer, setShowToolsDrawer] = useState(false);

  // DUELLI 4.0: Sleeves, Tutor, Scry, Surveil, Cheatsheet Modals
  const [activeSleeve, setActiveSleeve] = useState<string>(() => getActiveSleeveId());
  const [showSleeveModal, setShowSleeveModal] = useState<boolean>(false);
  const [showLibrarySearchModal, setShowLibrarySearchModal] = useState<boolean>(false);
  const [showPassageSearchModal, setShowPassageSearchModal] = useState<boolean>(false);
  const [showScryModal, setShowScryModal] = useState<boolean>(false);
  const [showSurveilModal, setShowSurveilModal] = useState<boolean>(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState<boolean>(false);
  const [userShortcuts, setUserShortcuts] = useState<DuelShortcut[]>(() => loadUserShortcuts());
  const [activeScryCount, setActiveScryCount] = useState<number>(1);
  const [activeSurveilCount, setActiveSurveilCount] = useState<number>(1);

  const showFeedback = (text: string, type: "info" | "warning" | "error" = "info") => {
    setFeedbackToast({ text, type });
    window.clearTimeout((showFeedback as unknown as { _timer?: number })._timer);
    (showFeedback as unknown as { _timer?: number })._timer = window.setTimeout(() => setFeedbackToast(null), 3800);
  };

  // Multiplayer View Focus: Focused Opponent (switches on pod click or active turn)
  const [focusedOpponentId, setFocusedOpponentId] = useState<string | null>(null);
  const [previewOpponentId, setPreviewOpponentId] = useState<string | null>(null);

  // Stack Drawer & Floating Context Menu
  const [isStackOpen, setIsStackOpen] = useState(false);
  const [floatingMenu, setFloatingMenu] = useState<{ card: DuelCard; x: number; y: number } | null>(null);

  // Hand Visibility Toggle (Duelli 3.8)
  const [isHandVisible, setIsHandVisible] = useState(true);

  // Shocklands & Taplands Entrance Prompt (CR 614.12)
  const [landEntrancePrompt, setLandEntrancePrompt] = useState<{
    card: DuelCard;
    position: Position;
    mode: LandEntranceMode;
  } | null>(null);

  // Commander System (Duelli 3.8 / CR 903)
  const [showCommanderDamageModal, setShowCommanderDamageModal] = useState(false);
  const [commanderDamageTargetId, setCommanderDamageTargetId] = useState<string | undefined>(undefined);
  const [commanderZonePrompt, setCommanderZonePrompt] = useState<{
    card: DuelCard;
    targetZone: "graveyard" | "exile" | "hand" | "library";
  } | null>(null);

  // DUELLI 5.3: Planeswalker Loyalty Ability Modal (CR 606), Targeting Arrows & Stable Hand Preview
  const [selectedPlaneswalker, setSelectedPlaneswalker] = useState<DuelCard | null>(null);
  const [hoveredHandCard, setHoveredHandCard] = useState<DuelCard | null>(null);
  const [hoveredHandPos, setHoveredHandPos] = useState<{ x: number; y: number } | null>(null);
  const [targetingState, setTargetingState] = useState<{
    sourceId: string;
    type: ArrowType;
    onSelect: (targetId: string) => void;
  } | null>(null);

  const myCommanders = useMemo(
    () =>
      [...view.battlefield, ...view.public_zones, ...view.hand].filter(
        (c) => c.commander && c.owner === view.me
      ),
    [view.battlefield, view.public_zones, view.hand, view.me]
  );

  const activeArrows = useMemo<ActiveArrow[]>(() => {
    const arrows: ActiveArrow[] = [];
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
  }, [view.battlefield, tr]);

  const prevCommanderZonesRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    myCommanders.forEach((cmd) => {
      const prevZone = prevCommanderZonesRef.current.get(cmd.id);
      if (prevZone && prevZone !== cmd.zone) {
        if (
          (prevZone === "battlefield" || prevZone === "stack") &&
          (cmd.zone === "graveyard" ||
            cmd.zone === "exile" ||
            cmd.zone === "hand" ||
            cmd.zone === "library")
        ) {
          setCommanderZonePrompt({ card: cmd, targetZone: cmd.zone as any });
        }
      }
      prevCommanderZonesRef.current.set(cmd.id, cmd.zone);
    });
  }, [myCommanders]);

  const handleCastCommander = async (cmd: DuelCard) => {
    const hasPriority = view.priority === view.me && !view.resolving;
    if (!hasPriority) {
      showFeedback(
        tr("Non hai priorità per lanciare il comandante adesso.", "No priority right now."),
        "warning"
      );
      return;
    }
    const tax = (cmd.commander_casts ?? 0) * 2;
    const ok = await send({ type: "cast", card: cmd.id, target: "" });
    if (ok) {
      showFeedback(
        tr(
          `👑 Lanciato il comandante in Pila: ${cmd.info.name}${tax > 0 ? ` (Tassa: +{${tax}})` : ""}.`,
          `👑 Cast commander to Stack: ${cmd.info.name}${tax > 0 ? ` (Tax: +{${tax}})` : ""}.`
        ),
        "info"
      );
    }
  };

  // Auto-Pass Mode & Priorities
  const myPlayer = view.players.find((p) => p.id === view.me);
  const isAutoPassActive = myPlayer?.auto_pass ?? false;

  // Stops State (Synchronized with Rust Game Engine)
  const defaultStops: DuelStops = useMemo(() => ({
    upkeep: false,
    draw: false,
    main1: true,
    combat: true,
    attackers: false,
    blockers: false,
    main2: true,
    end: false,
    stack: true,
  }), []);

  const [showStopsPopover, setShowStopsPopover] = useState(false);
  const [stops, setStops] = useState<DuelStops>(() => view.stops ?? defaultStops);

  useEffect(() => {
    if (view.stops) {
      setStops(view.stops);
    }
  }, [view.stops]);

  const applyStops = (newStops: DuelStops) => {
    setStops(newStops);
    void send({ type: "set_stops", stops: newStops });
  };
  const [playMode, setPlayMode] = useState<"manual" | "assisted">(() => {
    try {
      const saved = localStorage.getItem("manateca_duel_mode");
      return saved === "manual" ? "manual" : "assisted";
    } catch {
      return "assisted";
    }
  });

  const togglePlayMode = (mode: "manual" | "assisted") => {
    setPlayMode(mode);
    try {
      localStorage.setItem("manateca_duel_mode", mode);
    } catch { /* Ignore */ }
  };

  // Fantasy Arenas & Tabletop Backgrounds
  const [arenaPreference, setArenaPreference] = useState<string>(() => getStoredArenaPreference());
  const [showArenaModal, setShowArenaModal] = useState<boolean>(false);
  const syncSeed = roomCode || view.host || view.players[0]?.id || "default";
  const activeArena = useMemo(
    () => resolveEffectiveArena(arenaPreference, syncSeed),
    [arenaPreference, syncSeed]
  );

  const handleSelectArena = (pref: string) => {
    setArenaPreference(pref);
    setStoredArenaPreference(pref);
  };

  const hasStunCounter = (c: DuelCard) => {
    return Object.entries(c.counters).some(([name, val]) => {
      const n = name.toLowerCase();
      return (n.includes("stordimento") || n.includes("stun")) && val > 0;
    });
  };

  const hasNonUntapText = (c: DuelCard) => {
    const oracle = (c.info.oracle || "").toLowerCase();
    return (
      oracle.includes("doesn't untap") ||
      oracle.includes("does not untap") ||
      oracle.includes("non si stappa")
    );
  };

  const myTappedCards = useMemo(
    () => view.battlefield.filter((c) => c.controller === view.me && c.tapped),
    [view.battlefield, view.me]
  );

  const restrictedCards = useMemo(
    () => myTappedCards.filter((c) => hasStunCounter(c) || hasNonUntapText(c)),
    [myTappedCards]
  );

  // Resolve Focused Opponent
  const effectiveOpponent = useMemo(() => {
    if (opponents.length === 0) return null;
    if (focusedOpponentId) {
      const found = opponents.find((p) => p.id === focusedOpponentId);
      if (found) return found;
    }
    // If an opponent is active, focus them
    if (view.active && view.active !== view.me) {
      const activeOpponent = opponents.find((p) => p.id === view.active);
      if (activeOpponent) return activeOpponent;
    }
    return opponents[0];
  }, [opponents, focusedOpponentId, view.active, view.me]);

  // Card Lookups
  const cardsById = useMemo(
    () =>
      new Map(
        [
          ...view.revealed,
          ...view.private_library,
          ...view.public_zones,
          ...view.battlefield,
          ...view.hand,
        ].map((card) => [card.id, card])
      ),
    [view]
  );

  const known = (id: string | null) => (id ? cardsById.get(id) : undefined);
  const playerName = (id: string | null) => view.players.find((player) => player.id === id)?.name;
  const knownName = (id: string | null) => known(id)?.info.name;
  const controllable = (card: DuelCard) =>
    card.zone === "battlefield" ? card.controller === view.me : card.owner === view.me;
  const selected = picked
    .map((id) => known(id))
    .filter((card): card is DuelCard => Boolean(card && controllable(card)));
  const orderedIds = selected.map((card) => card.id);
  const boardIds = selected.filter((card) => card.zone === "battlefield").map((card) => card.id);
  const select = (id: string) =>
    setPicked((old) => (old.includes(id) ? old.filter((value) => value !== id) : [...old, id]));

  // Attack declarations
  const myAttackers = useMemo(
    () => view.battlefield.filter((c) => c.controller === view.me && Boolean(c.attacking)),
    [view.battlefield, view.me]
  );

  // Priority calculations
  const hasPriority = view.priority === view.me && !locked && playing;
  const isMyTurn = view.active === view.me;
  const stackCount = view.stack.length;

  // Solo rapid phase advance: passes priority across all non-active seats in 1 click!
  const advanceRapidSolo = async () => {
    if (locked) return;
    if (hasPriority) {
      await send({ type: "pass" });
    } else if (isMyTurn && !view.priority && !view.resolving) {
      await send({ type: "advance" });
    } else {
      await send({ type: "pass" });
    }
  };

  // Engine Auto-Pass Assistance (Duelli 3.8)
  useEffect(() => {
    if (!playing || locked) return;

    // If active player has priority None during Untap or Cleanup and auto-pass is active
    if (isAutoPassActive && isMyTurn && !view.priority && !view.resolving && view.stack.length === 0) {
      const timer = window.setTimeout(() => {
        void send({ type: "advance" });
      }, 250);
      return () => window.clearTimeout(timer);
    }
  }, [
    playing,
    locked,
    isAutoPassActive,
    isMyTurn,
    view.priority,
    view.resolving,
    view.stack.length,
    send,
  ]);

  // Global Keyboard Shortcuts (Duelli 4.0 Configurable System)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isInputFocused()) return;

      const code = e.code;
      const key = e.key.toLowerCase();

      // Find matched shortcut
      const match = userShortcuts.find((s) => s.key === code || s.display.toLowerCase() === key);

      // Default checks or matched shortcut action:
      if (code === "Space" || match?.id === "pass_phase" || match?.id === "quick_advance") {
        e.preventDefault();
        if (hasPriority) {
          void send({ type: "pass" });
        } else if (isMyTurn && !view.priority && !view.resolving) {
          void send({ type: "advance" });
        } else if (view.stack.length > 0) {
          void send({ type: "respond" });
          setIsStackOpen(true);
        } else if (isSolo && view.priority && onSwitchSeat) {
          onSwitchSeat(view.priority);
        } else if (isSolo && !isMyTurn && view.active && onSwitchSeat) {
          onSwitchSeat(view.active);
        }
      } else if (code === "KeyA" || match?.id === "auto_pass_toggle" || e.key === "Enter") {
        e.preventDefault();
        void send({ type: "auto_pass", enabled: !isAutoPassActive });
      } else if (code === "KeyH" || match?.id === "toggle_hand") {
        e.preventDefault();
        setIsHandVisible((prev) => !prev);
      } else if (code === "KeyQ" || match?.id === "tap_card") {
        e.preventDefault();
        if (picked.length > 0) {
          const firstPicked = view.battlefield.find((c) => c.id === picked[0]);
          const nextVal = firstPicked ? !firstPicked.tapped : true;
          void send({ type: "tap", cards: picked, value: nextVal });
        }
      } else if (code === "KeyD" || match?.id === "draw_card") {
        e.preventDefault();
        void send({ type: "draw", count: 1 });
      } else if (code === "KeyR" || match?.id === "shuffle_deck") {
        e.preventDefault();
        if (isShuffleProtectionEnabled()) {
          const confirmed = window.confirm(
            tr(
              "Vuoi davvero rimescolare il grimorio? L'ordine delle carte andrà perso.",
              "Are you sure you want to shuffle your library? Card order will be lost."
            )
          );
          if (!confirmed) return;
        }
        void send({ type: "shuffle" });
        showFeedback(tr("🔀 Grimorio rimescolato.", "🔀 Library shuffled."), "info");
      } else if (code === "KeyL" || match?.id === "search_library") {
        e.preventDefault();
        void send({ type: "search" });
        setShowLibrarySearchModal(true);
      } else if (code === "KeyS" || match?.id === "scry_prompt") {
        e.preventDefault();
        setActiveScryCount(1);
        void send({ type: "look", count: 1 });
        setShowScryModal(true);
      } else if (code === "KeyV" || match?.id === "surveil_prompt") {
        e.preventDefault();
        setActiveSurveilCount(1);
        void send({ type: "look", count: 1 });
        setShowSurveilModal(true);
      } else if (code === "KeyM" || match?.id === "mill_prompt") {
        e.preventDefault();
        void send({ type: "mill", count: 1 });
        showFeedback(tr("💀 Macinata 1 carta dal grimorio.", "💀 Milled 1 card."), "info");
      } else if (code === "KeyC" || match?.id === "command_zone") {
        e.preventDefault();
        setPublicZone({ player: view.me, zone: "command" });
      } else if (code === "Escape" || match?.id === "clear_selection") {
        e.preventDefault();
        setPicked([]);
        setShowLibrarySearchModal(false);
        setShowScryModal(false);
        setShowSurveilModal(false);
        setShowShortcutsModal(false);
        setShowSleeveModal(false);
        setShowToolsDrawer(false);
        setFloatingMenu(null);
      } else if (code === "F1" || e.key === "?" || match?.id === "cheatsheet") {
        e.preventDefault();
        setShowShortcutsModal(true);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    userShortcuts,
    hasPriority,
    isMyTurn,
    view.priority,
    view.active,
    view.resolving,
    view.stack.length,
    view.battlefield,
    isAutoPassActive,
    picked,
    isSolo,
    onSwitchSeat,
    send,
    tr,
  ]);

  // Drag & drop handlers
  const handleDragState = (dragging: boolean, ids?: string[], card?: DuelCard) => {
    if (dragging) {
      setActiveDragIds(ids && ids.length > 0 ? ids : []);
      setActiveDragCard(card || null);
    } else {
      setActiveDragIds([]);
      setActiveDragCard(null);
      setDragOverZone(null);
    }
  };

  async function move(cards: string[], to: Destination, shuffle = false) {
    if (playing && !locked && cards.length && (await send({ type: "move", cards, to, shuffle }))) {
      setPicked([]);
    }
  }

  function allowDrop(e: ReactDragEvent<HTMLElement>, zoneTarget?: "creatures" | "supports" | "lands" | "frontline" | "stack") {
    if (!playing || locked) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (zoneTarget && dragOverZone !== zoneTarget) {
      setDragOverZone(zoneTarget);
    }
  }

  function dropIds(e: ReactDragEvent<HTMLElement>): string[] {
    if (!playing || locked) return [];
    e.preventDefault();
    e.stopPropagation();
    setDragOverZone(null);

    // In-memory dragged IDs (primary, bulletproof across all WebViews)
    if (activeDragIds.length > 0) {
      const ids = [...activeDragIds];
      setActiveDragIds([]);
      setActiveDragCard(null);
      return ids;
    }

    try {
      const raw = e.dataTransfer.getData(cardDragType) || e.dataTransfer.getData("text/plain");
      if (raw) {
        const ids: unknown = JSON.parse(raw);
        if (Array.isArray(ids) && ids.every((id) => typeof id === "string")) {
          setActiveDragIds([]);
          setActiveDragCard(null);
          return ids;
        }
      }
    } catch { /* Malformed payload */ }

    setActiveDragIds([]);
    setActiveDragCard(null);
    return [];
  }

  function drop(e: ReactDragEvent<HTMLElement>, to: Destination) {
    const ids = dropIds(e);
    if (ids.length) void move(ids, to);
  }

  async function handleBattlefieldDrop(
    e: ReactDragEvent<HTMLElement>,
    _targetZone: "creatures" | "supports" | "lands" | "frontline"
  ) {
    const ids = dropIds(e);
    if (!ids.length) return;

    const box = e.currentTarget.getBoundingClientRect();
    const coordinate = (value: number, start: number, size: number) =>
      Math.round(Math.max(0, Math.min(1, (value - start) / Math.max(1, size))) * 1000);
    const position = {
      x: coordinate(e.clientX, box.left, box.width),
      y: coordinate(e.clientY, box.top, box.height),
    };

    for (const cardId of ids) {
      const cardInHand = view.hand.find((c) => c.id === cardId);
      const cardOnBoard = view.battlefield.find((c) => c.id === cardId);
      const cardInCommand = view.public_zones.find((c) => c.id === cardId && c.zone === "command");

      if (cardOnBoard) {
        // Move / arrange permanent already on the battlefield
        void send({ type: "place", cards: [cardId], position });
        continue;
      }

      if (cardInCommand) {
        // Cast commander from command zone onto battlefield / stack
        const hasPriority = view.priority === view.me && !view.resolving;
        if (!hasPriority) {
          showFeedback(
            tr(
              "Non hai priorità per lanciare il comandante adesso.",
              "No priority to cast commander right now."
            ),
            "error"
          );
          continue;
        }
        const tax = (cardInCommand.commander_casts ?? 0) * 2;
        const ok = await send({ type: "cast", card: cardId, target: "" });
        if (ok) {
          showFeedback(
            tr(
              `👑 Lanciato il comandante in Pila: ${cardInCommand.info.name}${tax > 0 ? ` (Tassa: +{${tax}})` : ""}. Risolvi la pila per farlo entrare.`,
              `👑 Cast commander to Stack: ${cardInCommand.info.name}${tax > 0 ? ` (Tax: +{${tax}})` : ""}. Resolve stack to enter.`
            ),
            "info"
          );
        }
        continue;
      }

      if (cardInHand) {
        const typeLine = (cardInHand.info.type_line || "").toLowerCase();
        const isLandCard = isLand(cardInHand);
        const isInstantOrSorcery =
          typeLine.includes("instant") ||
          typeLine.includes("sorcery") ||
          typeLine.includes("istantaneo") ||
          typeLine.includes("stregoneria");

        if (isLandCard) {
          // Play land
          const isMyTurn = view.active === view.me;
          const isMainPhase = view.phase === "main" || view.phase === "second_main";
          if (!isMyTurn || !isMainPhase) {
            showFeedback(
              tr(
                "Regole MTG: Le terre si giocano durante la fase principale del proprio turno.",
                "MTG Rules: Lands can only be played during your main phase."
              ),
              "warning"
            );
          }

          const entrance = classifyLandEntrance(cardInHand);
          if (entrance === "always_tapped") {
            await send({ type: "place", cards: [cardId], position });
            await send({ type: "tap", cards: [cardId], value: true });
            showFeedback(
              tr(
                `💤 ${cardInHand.info.name} entra sul campo di battaglia TAPpata (CR 614.1c).`,
                `💤 ${cardInHand.info.name} enters the battlefield tapped (CR 614.1c).`
              ),
              "info"
            );
          } else if (entrance === "shockland" || entrance === "conditional_choice") {
            setLandEntrancePrompt({ card: cardInHand, position, mode: entrance });
          } else {
            await send({ type: "place", cards: [cardId], position });
            showFeedback(
              tr(`🌱 Terra giocata: ${cardInHand.info.name}`, `🌱 Land played: ${cardInHand.info.name}`),
              "info"
            );
          }
        } else if (isInstantOrSorcery) {
          // Instants / Sorceries: always cast to stack
          const hasPriority = view.priority === view.me && !view.resolving;
          if (!hasPriority) {
            showFeedback(
              tr(
                "Non hai priorità per lanciare questa magia adesso.",
                "You do not have priority to cast this spell right now."
              ),
              "error"
            );
            continue;
          }
          const ok = await send({ type: "cast", card: cardId, target: "" });
          if (ok) {
            showFeedback(
              tr(
                `⚡ Lanciata in Pila: ${cardInHand.info.name}. Gli avversari possono rispondere.`,
                `⚡ Cast to Stack: ${cardInHand.info.name}. Opponents may respond.`
              ),
              "info"
            );
          }
        } else {
          // Permanents (Creatures, Artifacts, Enchantments, Planeswalkers, Battles)
          if (playMode === "assisted") {
            const hasPriority = view.priority === view.me && !view.resolving;
            if (hasPriority) {
              const ok = await send({ type: "cast", card: cardId, target: "" });
              if (ok) {
                showFeedback(
                  tr(
                    `✨ Lanciata in Pila: ${cardInHand.info.name}. Risolvi la pila per farla entrare in campo.`,
                    `✨ Cast to Stack: ${cardInHand.info.name}. Resolve the stack to enter battlefield.`
                  ),
                  "info"
                );
              }
            } else {
              showFeedback(
                tr(
                  "Attendi la tua priorità per lanciare o usa la modalità manuale.",
                  "Wait for priority to cast, or switch to manual mode."
                ),
                "warning"
              );
            }
          } else {
            // Manual Mode: place directly on battlefield
            await send({ type: "place", cards: [cardId], position });
            showFeedback(
              tr(`⚔️ Schierata: ${cardInHand.info.name}`, `⚔️ Placed: ${cardInHand.info.name}`),
              "info"
            );
          }
        }
      }
    }
  }

  async function handleStackDrop(e: ReactDragEvent<HTMLElement>) {
    const ids = dropIds(e);
    if (!ids.length) return;
    for (const cardId of ids) {
      const cardInHand = view.hand.find((c) => c.id === cardId);
      const cardInCommand = view.public_zones.find((c) => c.id === cardId && c.zone === "command");
      const cardToCast = cardInHand || cardInCommand;
      if (!cardToCast) continue;

      if (isLand(cardToCast)) {
        showFeedback(tr("Le terre non vanno in Pila!", "Lands do not go onto the Stack!"), "warning");
        continue;
      }
      const hasPriority = view.priority === view.me && !view.resolving;
      if (!hasPriority) {
        showFeedback(tr("Non hai priorità per lanciare magie adesso.", "No priority to cast spells now."), "error");
        continue;
      }
      const tax = cardInCommand ? (cardInCommand.commander_casts ?? 0) * 2 : 0;
      const ok = await send({ type: "cast", card: cardId, target: "" });
      if (ok) {
        showFeedback(
          cardInCommand
            ? tr(
                `👑 Lanciato il comandante in Pila: ${cardToCast.info.name}${tax > 0 ? ` (Tassa: +{${tax}})` : ""}`,
                `👑 Cast commander to Stack: ${cardToCast.info.name}${tax > 0 ? ` (Tax: +{${tax}})` : ""}`
              )
            : tr(`✨ Lanciata in Pila: ${cardToCast.info.name}`, `✨ Cast to Stack: ${cardToCast.info.name}`),
          "info"
        );
      }
    }
  }

  const handleCastCard = async (card: DuelCard) => {
    if (isLand(card)) {
      const position = { x: 500, y: 700 };
      const entrance = classifyLandEntrance(card);
      if (entrance === "always_tapped") {
        await send({ type: "place", cards: [card.id], position });
        await send({ type: "tap", cards: [card.id], value: true });
        showFeedback(tr(`💤 ${card.info.name} entra TAPpata (CR 614.1c).`, `💤 ${card.info.name} enters tapped (CR 614.1c).`), "info");
      } else if (entrance === "shockland" || entrance === "conditional_choice") {
        setLandEntrancePrompt({ card, position, mode: entrance });
      } else {
        await send({ type: "place", cards: [card.id], position });
        showFeedback(tr(`🌱 Terra giocata: ${card.info.name}`, `🌱 Land played: ${card.info.name}`), "info");
      }
      return;
    }

    const hasPrio = view.priority === view.me && !view.resolving;
    if (!hasPrio) {
      showFeedback(tr("Non hai priorità per lanciare questa magia adesso.", "No priority right now."), "warning");
      return;
    }
    const ok = await send({ type: "cast", card: card.id, target: "" });
    if (ok) {
      showFeedback(tr(`✨ Lanciata in Pila: ${card.info.name}. Gli avversari possono rispondere.`, `✨ Cast to Stack: ${card.info.name}. Opponents may respond.`), "info");
    }
  };

  // Render a Single DuelCardTile
  function renderCardTile(card: DuelCard, canMove = playing && controllable(card), revealed = false) {
    const details = [
      card.info.edition?.faces[card.face ?? 0]?.name || card.info.name,
      card.tapped && tr("Tappata", "Tapped"),
      card.attacking && tr("Attacca ", "Attacks ") + (playerName(card.attacking) ?? ""),
      card.blocking && tr("Blocca ", "Blocks ") + (known(card.blocking)?.info.name ?? ""),
      card.attachment && tr("Assegnata a ", "Attached to ") + (known(card.attachment)?.info.name ?? ""),
      card.owner !== card.controller && tr("Proprietario ", "Owner ") + playerName(card.owner),
    ]
      .filter(Boolean)
      .join(" · ");

    const privateCard = !revealed && (card.zone === "hand" || card.zone === "library");
    const actions = playing && canMove && !locked;

    // Smart assistance: Untapped land ready for mana
    const isManaReady = isLand(card) && !card.tapped && card.controller === view.me;

    // Smart assistance: Instant or Flash reactive spell in hand
    const isInstantOrFlash =
      (card.info.type_line || "").toLowerCase().includes("instant") ||
      (card.info.oracle || "").toLowerCase().includes("flash") ||
      (card.info.type_line || "").toLowerCase().includes("istantaneo");
    const isReactive =
      card.zone === "hand" &&
      isInstantOrFlash &&
      card.owner === view.me &&
      (stackCount > 0 || view.active !== view.me);

    return (
      <DuelCardTile
        key={card.id}
        card={card}
        chosen={canMove ? orderedIds.indexOf(card.id) + 1 : 0}
        privateCard={privateCard}
        canMove={canMove && !locked}
        select={() => select(card.id)}
        preview={() => setPreview({ card, privateCard })}
        dragIds={orderedIds.length > 0 ? orderedIds : [card.id]}
        tap={
          actions && card.zone === "battlefield"
            ? () => void send({ type: "tap", cards: [card.id], value: !card.tapped })
            : undefined
        }
        menu={
          actions
            ? (e: ReactMouseEvent) => {
                setFloatingMenu({ card, x: Math.min(e.clientX, window.innerWidth - 220), y: Math.min(e.clientY, window.innerHeight - 300) });
              }
            : undefined
        }
        description={details}
        dragState={handleDragState}
        playerName={playerName}
        knownName={knownName}
        tr={tr}
        isManaReady={isManaReady}
        isReactive={isReactive}
        onOpenPlaneswalker={(c) => setSelectedPlaneswalker(c)}
      />
    );
  }

  // Render a Grouped Tile (Identical tokens or cards ×N)
  function renderGroupTile(group: CardGroup, canMove = playing && controllable(group.primaryCard), revealed = false) {
    const card = group.primaryCard;
    const stackCount = group.cards.length;
    const details = [
      card.info.edition?.faces[card.face ?? 0]?.name || card.info.name,
      stackCount > 1 && `${stackCount}x`,
      card.tapped && tr("Tappata", "Tapped"),
      card.attacking && tr("Attacca ", "Attacks ") + (playerName(card.attacking) ?? ""),
      card.blocking && tr("Blocca ", "Blocks ") + (known(card.blocking)?.info.name ?? ""),
      card.attachment && tr("Assegnata a ", "Attached to ") + (known(card.attachment)?.info.name ?? ""),
      card.owner !== card.controller && tr("Proprietario ", "Owner ") + playerName(card.owner),
    ]
      .filter(Boolean)
      .join(" · ");

    const privateCard = !revealed && (card.zone === "hand" || card.zone === "library");
    const actions = playing && canMove && !locked;

    const onSelectStack =
      stackCount > 1
        ? () => {
            const stackIds = group.cards.map((c) => c.id);
            setPicked((old) => {
              const allSelected = stackIds.every((id) => old.includes(id));
              if (allSelected) {
                return old.filter((id) => !stackIds.includes(id));
              } else {
                return [...old.filter((id) => !stackIds.includes(id)), ...stackIds];
              }
            });
          }
        : undefined;

    const isManaReady = isLand(card) && !card.tapped && card.controller === view.me;

    return (
      <DuelCardTile
        key={card.id}
        card={card}
        chosen={canMove ? orderedIds.indexOf(card.id) + 1 : 0}
        privateCard={privateCard}
        canMove={canMove && !locked}
        select={() => select(card.id)}
        preview={() => setPreview({ card, privateCard })}
        dragIds={orderedIds.length > 0 ? orderedIds : [card.id]}
        tap={
          actions && card.zone === "battlefield"
            ? () => void send({ type: "tap", cards: [card.id], value: !card.tapped })
            : undefined
        }
        menu={
          actions
            ? (e: ReactMouseEvent) => {
                setFloatingMenu({ card, x: Math.min(e.clientX, window.innerWidth - 220), y: Math.min(e.clientY, window.innerHeight - 300) });
              }
            : undefined
        }
        description={details}
        dragState={handleDragState}
        playerName={playerName}
        knownName={knownName}
        tr={tr}
        stackCount={stackCount}
        onSelectStack={onSelectStack}
        isManaReady={isManaReady}
        onOpenPlaneswalker={(c) => setSelectedPlaneswalker(c)}
      />
    );
  }

  // Close floating context menu on click outside or escape
  useEffect(() => {
    const handleGlobalClick = () => setFloatingMenu(null);
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFloatingMenu(null);
        setPreview(null);
        setPreviewOpponentId(null);
      }
    };
    window.addEventListener("click", handleGlobalClick);
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => {
      window.removeEventListener("click", handleGlobalClick);
      window.removeEventListener("keydown", handleGlobalKeyDown);
    };
  }, []);

  // Opponent preview object if previewOpponentId is open
  const previewOpponent = useMemo(() => {
    if (!previewOpponentId) return null;
    return view.players.find((p) => p.id === previewOpponentId) || null;
  }, [previewOpponentId, view.players]);

  return (
    <div
      className="duel-arena-root"
      style={{
        "--duel-arena-bg": `url(${activeArena.image})`,
        "--duel-rune-color": activeArena.runeColor,
        "--duel-lantern-left": `radial-gradient(circle at 4% 45%, ${activeArena.lanternLeft}, transparent 28%)`,
        "--duel-lantern-right": `radial-gradient(circle at 96% 45%, ${activeArena.lanternRight}, transparent 28%)`,
        "--duel-table-glow": activeArena.tableGlow,
      } as React.CSSProperties}
    >
      {/* ====================================================================
          1. Arena Top Bar (Brand Header, Format, Modes & Tools)
          ==================================================================== */}
      <header className="duel-top-bar">
        <div className="duel-brand-header">
          <div className="duel-brand-title">
            <Zap size={18} fill="#38bdf8" color="#38bdf8" />
            <span>ManaTeca</span>
            <small>Scry & Tell</small>
          </div>
          <div className="duel-brand-format">
            <span style={{ fontWeight: 750, color: "#f8fafc" }}>{tr("Duelli", "Duels")}</span>
            <span>·</span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
              <Users size={14} />
              {view.players.length > 2
                ? `Commander (${view.players.length} ${tr("giocatori", "players")})`
                : tr("1v1 Sfida Singola", "1v1 Duel")}
            </span>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", flexWrap: "wrap" }}>
          {/* Fantasy Arena Selector Button */}
          <button
            type="button"
            className="duel-arena-top-btn"
            onClick={() => setShowArenaModal(true)}
            title={tr("Personalizza l'ambientazione fantasy dell'arena", "Customize fantasy arena & tabletop")}
          >
            <span>{activeArena.icon}</span>
            <span>{activeArena.name}</span>
          </button>

          {/* Fantasy Ambient Soundtrack Control */}
          <AudioControlWidget tr={tr} variant="topbar" activeArenaId={activeArena.id} />

          {/* Mode Switcher: Manual vs Assisted */}
          <span className="duel-mode-toggle">
            <button
              type="button"
              className={`duel-mode-btn ${playMode === "manual" ? "active" : ""}`}
              onClick={() => togglePlayMode("manual")}
              title={tr("Controllo manuale diretto totale senza automatismi", "Full manual direct control")}
            >
              🕹️ {tr("Manuale", "Manual")}
            </button>
            <button
              type="button"
              className={`duel-mode-btn ${playMode === "assisted" ? "active" : ""}`}
              onClick={() => togglePlayMode("assisted")}
              title={tr("Automatismi sicuri: untap guidato, promemoria e aiuti visivi", "Safe assisted automations")}
            >
              ⚡ {tr("Assistito", "Assisted")}
            </button>
          </span>

          {/* Solo Fast Advance Button */}
          {view.players.length > 1 && (
            <button
              type="button"
              className="duel-solo-fast-btn"
              onClick={advanceRapidSolo}
              title={tr("Avanza la fase o passa la priorità rapidamente", "Fast advance")}
            >
              <FastForward size={13} />
              <span>{tr("Avanza Rapido", "Fast Advance")}</span>
            </button>
          )}

          {/* Commander Combat Damage Launcher */}
          <button
            type="button"
            className="duel-button"
            style={{
              padding: "0.22rem 0.55rem",
              fontSize: "0.75rem",
              borderColor: "rgba(244, 63, 94, 0.45)",
              color: "#fecdd3",
              background: "rgba(244, 63, 94, 0.12)",
            }}
            onClick={() => {
              setCommanderDamageTargetId(undefined);
              setShowCommanderDamageModal(true);
            }}
            title={tr("Traccia i danni da comandante inflitti e subiti (CR 903.10)", "Track commander damage")}
          >
            <Crosshair size={14} color="#f43f5e" />
            <span>{tr("Danni Comandante", "Commander Damage")}</span>
          </button>

          {/* Table Tools Launcher */}
          <button
            type="button"
            className="duel-button"
            style={{ padding: "0.22rem 0.55rem", fontSize: "0.75rem" }}
            onClick={() => setShowToolsDrawer(!showToolsDrawer)}
            title={tr("Strumenti del tavolo (dadi, segnalini, danni)", "Table tools")}
          >
            <SlidersHorizontal size={14} />
            <span>{tr("Strumenti", "Tools")}</span>
          </button>
        </div>
      </header>

      {/* ====================================================================
          2. Commander Tri-Flank Pods (Left Flank Pod: Opponent 2)
          ==================================================================== */}
      {opponents.length >= 2 && (() => {
        const leftOpp = opponents.find((p) => p.id !== effectiveOpponent?.id) || opponents[1];
        if (!leftOpp) return null;
        const isTurn = leftOpp.id === view.active;
        const leftCommanders = [...view.battlefield, ...view.public_zones].filter(
          (c) => c.commander && c.owner === leftOpp.id
        );
        const leftMaxDmg = view.damage
          .filter((d) => d.receiver === leftOpp.id)
          .reduce((m, d) => Math.max(m, d.amount), 0);

        return (
          <aside
            className={`duel-flank-pod left ${isTurn ? "is-active-turn" : ""}`}
            onClick={() => setFocusedOpponentId(leftOpp.id)}
            title={tr(`Fai clic per mostrare il campo di ${leftOpp.name}`, `Click to focus ${leftOpp.name}`)}
          >
            <div
              className="duel-hero-avatar-frame pod"
              style={{
                width: "2.75rem",
                height: "2.75rem",
                border: "2px solid #38bdf8",
              }}
            >
              {leftCommanders.length > 0 ? (
                <div className="duel-hero-avatar-img">
                  <DuelArtwork info={leftCommanders[0].info} face={leftCommanders[0].face ?? 0} privateCard={false} />
                </div>
              ) : (
                <div
                  className="duel-hero-avatar-fallback"
                  style={{
                    background: seatColors[leftOpp.color],
                    fontSize: "1.1rem",
                  }}
                >
                  {leftOpp.name.charAt(0).toUpperCase()}
                </div>
              )}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
                <span style={{ fontSize: "0.8rem", fontWeight: 800, color: "#f8fafc" }}>{leftOpp.name}</span>
                <span className="duel-pod-life-badge" style={{ padding: "0.1rem 0.45rem", fontSize: "1.05rem" }}>
                  {leftOpp.life}
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: "0.3rem", fontSize: "0.68rem", color: "#94a3b8" }}>
                  <span>🃏 {leftOpp.hand_count}</span>
                  <span>📚 {leftOpp.library_count}</span>
                </div>
              </div>

              {leftCommanders.length > 0 && (
                <div
                  className="duel-pod-commander-strip"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPreview({ card: leftCommanders[0], privateCard: false });
                  }}
                  title={tr(
                    `Comandante: ${leftCommanders[0].info.name}. Fai clic per ingrandire.`,
                    `Commander: ${leftCommanders[0].info.name}. Click to preview.`
                  )}
                >
                  <div className="duel-pod-commander-thumb">
                    <DuelArtwork info={leftCommanders[0].info} face={leftCommanders[0].face ?? 0} privateCard={false} />
                  </div>
                  <div className="duel-pod-commander-info">
                    <div style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
                      <Crown size={11} color="#fbbf24" />
                      <span className="duel-pod-commander-title">{leftCommanders[0].info.name}</span>
                      {leftCommanders[0].info.mana_cost && (
                        <ManaPips cost={leftCommanders[0].info.mana_cost} size="xs" />
                      )}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.3rem" }}>
                      <span className="duel-tax-badge-pill small">+{ (leftCommanders[0].commander_casts ?? 0) * 2 }</span>
                      <button
                        type="button"
                        className={`duel-pod-damage-badge ${leftMaxDmg >= 21 ? "lethal" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setCommanderDamageTargetId(leftOpp.id);
                          setShowCommanderDamageModal(true);
                        }}
                        title={tr("Danni da comandante subiti da questo giocatore", "Commander damage received by this player")}
                      >
                        {leftMaxDmg >= 21 ? <Skull size={10} /> : <Crosshair size={10} />}
                        <span>{leftMaxDmg}/21</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div style={{ fontSize: "0.68rem", color: "#94a3b8", display: "flex", gap: "0.45rem" }}>
                <span>🖐️ {leftOpp.hand_count}</span>
                <span>📚 {leftOpp.library_count}</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "0.25rem", marginTop: "0.1rem" }}>
                <button
                  type="button"
                  className="duel-pod-preview-btn"
                  style={{ padding: "0.1rem 0.35rem", fontSize: "0.65rem" }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPreviewOpponentId(leftOpp.id);
                  }}
                >
                  <Eye size={11} />
                  <span>{tr("Visualizza", "View")}</span>
                </button>
              </div>
            </div>
          </aside>
        );
      })()}

      {/* ====================================================================
          3. Commander Tri-Flank Pods (Right Flank Pod: Opponent 3)
          ==================================================================== */}
      {opponents.length >= 3 && (() => {
        const leftOppId = (opponents.find((p) => p.id !== effectiveOpponent?.id) || opponents[1])?.id;
        const rightOpp = opponents.find((p) => p.id !== effectiveOpponent?.id && p.id !== leftOppId) || opponents[2];
        if (!rightOpp) return null;
        const isTurn = rightOpp.id === view.active;
        const rightCommanders = [...view.battlefield, ...view.public_zones].filter(
          (c) => c.commander && c.owner === rightOpp.id
        );
        const rightMaxDmg = view.damage
          .filter((d) => d.receiver === rightOpp.id)
          .reduce((m, d) => Math.max(m, d.amount), 0);

        return (
          <aside
            className={`duel-flank-pod right ${isTurn ? "is-active-turn" : ""}`}
            onClick={() => setFocusedOpponentId(rightOpp.id)}
            title={tr(`Fai clic per mostrare il campo di ${rightOpp.name}`, `Click to focus ${rightOpp.name}`)}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem", alignItems: "flex-end" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "0.3rem", fontSize: "0.68rem", color: "#94a3b8" }}>
                  <span>🃏 {rightOpp.hand_count}</span>
                  <span>📚 {rightOpp.library_count}</span>
                </div>
                <span className="duel-pod-life-badge flame" style={{ padding: "0.1rem 0.45rem", fontSize: "1.05rem" }}>
                  {rightOpp.life}
                </span>
                <span style={{ fontSize: "0.8rem", fontWeight: 800, color: "#f8fafc" }}>{rightOpp.name}</span>
              </div>

              {rightCommanders.length > 0 && (
                <div
                  className="duel-pod-commander-strip"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPreview({ card: rightCommanders[0], privateCard: false });
                  }}
                  title={tr(
                    `Comandante: ${rightCommanders[0].info.name}. Fai clic per ingrandire.`,
                    `Commander: ${rightCommanders[0].info.name}. Click to preview.`
                  )}
                >
                  <div className="duel-pod-commander-info" style={{ alignItems: "flex-end" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
                      {rightCommanders[0].info.mana_cost && (
                        <ManaPips cost={rightCommanders[0].info.mana_cost} size="xs" />
                      )}
                      <span className="duel-pod-commander-title">{rightCommanders[0].info.name}</span>
                      <Crown size={11} color="#fbbf24" />
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.3rem" }}>
                      <button
                        type="button"
                        className={`duel-pod-damage-badge ${rightMaxDmg >= 21 ? "lethal" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setCommanderDamageTargetId(rightOpp.id);
                          setShowCommanderDamageModal(true);
                        }}
                        title={tr("Danni da comandante subiti da questo giocatore", "Commander damage received by this player")}
                      >
                        {rightMaxDmg >= 21 ? <Skull size={10} /> : <Crosshair size={10} />}
                        <span>{rightMaxDmg}/21</span>
                      </button>
                      <span className="duel-tax-badge-pill small">+{ (rightCommanders[0].commander_casts ?? 0) * 2 }</span>
                    </div>
                  </div>
                  <div className="duel-pod-commander-thumb">
                    <DuelArtwork info={rightCommanders[0].info} face={rightCommanders[0].face ?? 0} privateCard={false} />
                  </div>
                </div>
              )}

              <div style={{ fontSize: "0.68rem", color: "#94a3b8", display: "flex", gap: "0.45rem" }}>
                <span>📚 {rightOpp.library_count}</span>
                <span>🖐️ {rightOpp.hand_count}</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "0.25rem", marginTop: "0.1rem" }}>
                <button
                  type="button"
                  className="duel-pod-preview-btn"
                  style={{ padding: "0.1rem 0.35rem", fontSize: "0.65rem" }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPreviewOpponentId(rightOpp.id);
                  }}
                >
                  <Eye size={11} />
                  <span>{tr("Visualizza", "View")}</span>
                </button>
              </div>
            </div>
            <div
              className="duel-hero-avatar"
              style={{
                background: seatColors[rightOpp.color],
                width: "2.6rem",
                height: "2.6rem",
                fontSize: "1.1rem",
              }}
            >
              {rightOpp.name.charAt(0).toUpperCase()}
            </div>
          </aside>
        );
      })()}

      {/* ====================================================================
          4. Central Stone Tabletop Area (Opponent Board + Local Player Board)
          ==================================================================== */}
      <main
        className={`duel-arena-split ${!isHandVisible ? "is-hand-collapsed" : ""} ${view.active && view.active !== view.me ? "has-active-opponent" : ""}`}
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: opponents.length >= 2
            ? (isHandVisible ? "0.3rem 12.0rem 16.0rem" : "0.3rem 12.0rem 4.0rem")
            : (isHandVisible ? "0.5rem 12.0rem 16.0rem" : "0.5rem 12.0rem 4.0rem"),
          position: "relative",
          overflowY: "auto",
          overflowX: "hidden",
          transition: "padding 0.28s cubic-bezier(0.16, 1, 0.3, 1)",
        }}
      >
        {/* Top Center Opponent Pod */}
        {effectiveOpponent && (() => {
          const effCommanders = [...view.battlefield, ...view.public_zones].filter(
            (c) => c.commander && c.owner === effectiveOpponent.id
          );
          const effMaxDmg = view.damage
            .filter((d) => d.receiver === effectiveOpponent.id)
            .reduce((m, d) => Math.max(m, d.amount), 0);

          return (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%", marginBottom: "0.25rem", position: "relative", zIndex: 30 }}>
              {/* Top: Commander Banner Strip */}
              {effCommanders.length > 0 && (
                <div
                  className="duel-arena-top-commander-banner"
                  onClick={() => setPreview({ card: effCommanders[0], privateCard: false })}
                  title={tr(`Comandante: ${effCommanders[0].info.name}. Clic per ingrandire.`, `Commander: ${effCommanders[0].info.name}`)}
                  style={{ cursor: "pointer" }}
                >
                  <Crown size={12} color="#fbbf24" />
                  <span className="duel-top-commander-name">{effCommanders[0].info.name}</span>
                  {effCommanders[0].info.mana_cost && (
                    <ManaPips cost={effCommanders[0].info.mana_cost} size="xs" />
                  )}
                  <span className="duel-tax-badge-pill small">+{ (effCommanders[0].commander_casts ?? 0) * 2 }</span>
                </div>
              )}

              {/* Center: Circular Arch Avatar with Flanking Hand & Library */}
              <div
                className={`duel-arena-arch-hero ${effectiveOpponent.id === view.active ? "is-active-turn" : ""}`}
                data-player-id={effectiveOpponent.id}
                onClick={() => setPreviewOpponentId(effectiveOpponent.id)}
                title={tr("Fai clic per aprire l'anteprima dettagliata", "Click to open full view")}
              >
                {/* Left: Hand count */}
                <div className="duel-arch-counter left" title={tr("Carte in mano", "Hand size")}>
                  <span style={{ fontSize: "0.85rem" }}>🃏</span>
                  <span>{effectiveOpponent.hand_count}</span>
                </div>

                {/* Avatar Frame with Ornate Glow */}
                <div className="duel-arch-avatar-circle">
                  {effCommanders.length > 0 ? (
                    <div className="duel-hero-avatar-img">
                      <DuelArtwork info={effCommanders[0].info} face={effCommanders[0].face ?? 0} privateCard={false} />
                    </div>
                  ) : (
                    <div
                      className="duel-hero-avatar-fallback"
                      style={{ background: seatColors[effectiveOpponent.color], fontSize: "1.2rem" }}
                    >
                      {effectiveOpponent.name.charAt(0).toUpperCase()}
                    </div>
                  )}
                </div>

                {/* Right: Library count */}
                <div className="duel-arch-counter right" title={tr("Carte nel grimorio", "Library count")}>
                  <span style={{ fontSize: "0.85rem" }}>📚</span>
                  <span>{effectiveOpponent.library_count}</span>
                </div>

                {/* Turn capsule and 3D Life Diamond badge */}
                <div className="duel-arch-turn-plate">
                  <span className="duel-arch-turn-text">
                    {effectiveOpponent.name} {effectiveOpponent.id === view.active ? tr("(in turno)", "(active)") : ""}
                  </span>
                  <div className="duel-arch-life-gem" title={tr("Punti vita avversario", "Opponent life")}>
                    <span>{effectiveOpponent.life}</span>
                  </div>
                </div>
              </div>

              {/* Public zones quick pills & Commander damage */}
              <div style={{ display: "flex", gap: "0.3rem", marginTop: "0.25rem", alignItems: "center" }}>
                {(["command", "graveyard", "exile"] as const).map((zone) => {
                  const count = view.public_zones.filter(
                    (c) => c.owner === effectiveOpponent.id && c.zone === zone
                  ).length;
                  return (
                    <button
                      key={zone}
                      type="button"
                      className="duel-button"
                      style={{ padding: "0.08rem 0.35rem", fontSize: "0.62rem" }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPublicZone({ player: effectiveOpponent.id, zone });
                      }}
                    >
                      {zoneLabel(zone, tr)} · {count}
                    </button>
                  );
                })}
                {effMaxDmg > 0 && (
                  <button
                    type="button"
                    className={`duel-pod-damage-badge ${effMaxDmg >= 21 ? "lethal" : ""}`}
                    style={{ fontSize: "0.62rem", padding: "0.08rem 0.35rem" }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setCommanderDamageTargetId(effectiveOpponent.id);
                      setShowCommanderDamageModal(true);
                    }}
                    title={tr("Danni da comandante subiti da questo giocatore", "Commander damage received by this player")}
                  >
                    {effMaxDmg >= 21 ? <Skull size={10} /> : <Crosshair size={10} />}
                    <span>{effMaxDmg}/21</span>
                  </button>
                )}
              </div>
            </div>
          );
        })()}

        {/* UPPER BATTLEFIELD: Focused Opponent Board */}
        {effectiveOpponent && (() => {
          const opp = effectiveOpponent;
          const board = view.battlefield.filter((c) => c.controller === opp.id);
          const nonLands = board.filter((c) => !isLand(c));
          const lands = board.filter((c) => isLand(c));
          const nonLandGroups = groupIdenticalCards(nonLands);
          const landGroups = groupIdenticalCards(lands);

          return (
            <section className="duel-opponent-arena" style={{ display: "flex", flexDirection: "column", gap: "0.35rem", alignItems: "center" }}>
              {/* Opponent Row 1 (Back): Lands */}
              <div className={`duel-arena-row lands-row ${lands.length === 0 ? "empty" : ""}`} style={{ display: "flex", gap: "0.45rem", justifyContent: "center", minHeight: "5.6rem" }}>
                {lands.length > 0 ? (
                  landGroups.map((g) => renderGroupTile(g, false))
                ) : (
                  <span style={{ color: "#64748b", fontSize: "0.75rem", alignSelf: "center" }}>{tr("Nessuna terra in campo", "No lands in play")}</span>
                )}
              </div>

              {/* Opponent Row 2 (Frontline): Creatures & Non-lands */}
              <div className={`duel-arena-row ${nonLands.length === 0 ? "empty" : ""}`} style={{ display: "flex", gap: "0.55rem", justifyContent: "center", minHeight: "6.8rem" }}>
                {nonLands.length > 0 ? (
                  nonLandGroups.map((g) => renderGroupTile(g, false))
                ) : (
                  <span style={{ color: "#64748b", fontSize: "0.75rem", alignSelf: "center" }}>{tr("Nessuna creatura o permanente in campo", "No creatures in play")}</span>
                )}
              </div>
            </section>
          );
        })()}

        {/* Center Divide Line & Assisted Stap Indicator */}
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.2rem", width: "100%", position: "relative" }}>
          {/* Authentic MTG Arena Arcane Floor Mandala Engraving */}
          <div className="duel-arena-floor-mandala" aria-hidden="true">
            <svg viewBox="0 0 500 500" className="duel-mandala-svg">
              <circle cx="250" cy="250" r="230" stroke="currentColor" strokeWidth="1" strokeDasharray="4 8" fill="none" opacity="0.22" />
              <circle cx="250" cy="250" r="195" stroke="currentColor" strokeWidth="1.5" fill="none" opacity="0.32" />
              <circle cx="250" cy="250" r="150" stroke="currentColor" strokeWidth="1" strokeDasharray="3 6" fill="none" opacity="0.22" />
              <circle cx="250" cy="250" r="105" stroke="currentColor" strokeWidth="1.5" fill="none" opacity="0.32" />
              <circle cx="250" cy="250" r="55" stroke="currentColor" strokeWidth="1" fill="none" opacity="0.22" />
              <line x1="250" y1="20" x2="250" y2="480" stroke="currentColor" strokeWidth="1" opacity="0.18" />
              <line x1="20" y1="250" x2="480" y2="250" stroke="currentColor" strokeWidth="1" opacity="0.18" />
              <line x1="87" y1="87" x2="413" y2="413" stroke="currentColor" strokeWidth="1" opacity="0.18" />
              <line x1="413" y1="87" x2="87" y2="413" stroke="currentColor" strokeWidth="1" opacity="0.18" />
            </svg>
          </div>

          <div className="duel-center-clash-divider" />
          {playMode === "assisted" && view.stage === "playing" && view.phase === "untap" && view.active === view.me && myTappedCards.length > 0 && (
            <div style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", padding: "0.2rem 0.6rem", background: "rgba(234, 179, 8, 0.15)", border: "1px solid #eab308", borderRadius: "0.5rem", fontSize: "0.72rem", color: "#fef08a", zIndex: 10 }}>
              <Zap size={13} />
              <span>{myTappedCards.length} {tr("permanenti da stappare", "to untap")}{restrictedCards.length > 0 && ` (${restrictedCards.length} con restrizioni)`}</span>
              <button
                type="button"
                className="duel-button primary"
                style={{ padding: "0.1rem 0.4rem", fontSize: "0.68rem" }}
                onClick={() => {
                  const toUntap = myTappedCards.map((c) => c.id);
                  if (toUntap.length > 0) void send({ type: "tap", cards: toUntap, value: false });
                }}
              >
                ✓ {tr("Stappa", "Untap")}
              </button>
            </div>
          )}
        </div>

        {/* LOWER BATTLEFIELD: Local Player Board (3 Structured Rows: Creatures, Supports, Lands) */}
        {(() => {
          const board = view.battlefield.filter((c) => c.controller === view.me);
          const creatures = board.filter((c) => isCreatureOrBattle(c));
          const supports = board.filter((c) => isSupportPermanent(c));
          const lands = board.filter((c) => isLand(c));

          const creatureGroups = groupIdenticalCards(creatures);
          const supportGroups = groupIdenticalCards(supports);
          const landGroups = groupIdenticalCards(lands);

          const isDraggingLand = activeDragCard ? isLand(activeDragCard) : false;
          const isDraggingCreature = activeDragCard ? isCreatureOrBattle(activeDragCard) : false;
          const isDraggingSupport = activeDragCard ? isSupportPermanent(activeDragCard) : false;

          return (
            <section className="duel-local-battlefield">
              {/* Row 1: CREATURE / BATTAGLIA */}
              <div
                className={`duel-zone-row duel-row-creatures ${dragOverZone === "creatures" ? "is-drag-over" : ""} ${isDraggingCreature ? "is-drop-candidate" : ""}`}
                onDragOver={(e) => allowDrop(e, "creatures")}
                onDragLeave={() => { if (dragOverZone === "creatures") setDragOverZone(null); }}
                onDrop={(e) => void handleBattlefieldDrop(e, "creatures")}
              >
                <div className="duel-row-header-strip">
                  <span className="duel-row-title">⚔️ {tr("ZONA DI BATTAGLIA : CREATURE & BATTAGLIE", "BATTLEFIELD : CREATURES & BATTLES")} ({creatures.length})</span>
                </div>
                <div className="duel-zone-cards">
                  {creatures.length > 0 ? (
                    creatureGroups.map((g) => renderGroupTile(g, true))
                  ) : (
                    <div className="duel-zone-empty-state">
                      {isDraggingCreature ? (
                        <span className="duel-empty-title">
                          {tr("Rilascia qui per schierare la creatura", "Drop here to summon creature")}
                        </span>
                      ) : (
                        <span style={{ color: "#64748b", fontSize: "0.72rem", fontStyle: "italic", alignSelf: "center" }}>
                          {tr("Nessuna creatura schierata in prima linea", "No creatures deployed in frontline")}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Row 2: ARTEFATTI / INCANTESIMI / PLANESWALKER */}
              <div
                className={`duel-zone-row duel-row-supports ${dragOverZone === "supports" ? "is-drag-over" : ""} ${isDraggingSupport ? "is-drop-candidate" : ""}`}
                onDragOver={(e) => allowDrop(e, "supports")}
                onDragLeave={() => { if (dragOverZone === "supports") setDragOverZone(null); }}
                onDrop={(e) => void handleBattlefieldDrop(e, "supports")}
              >
                <div className="duel-row-header-strip">
                  <span className="duel-row-title">🔮 {tr("ZONA ARTEFATTI, INCANTESIMI, PLANESWALKER", "ARTIFACTS, ENCHANTMENTS & PLANESWALKERS")} ({supports.length})</span>
                </div>
                <div className="duel-zone-cards">
                  {supports.length > 0 ? (
                    supportGroups.map((g) => renderGroupTile(g, true))
                  ) : (
                    <div className="duel-zone-empty-state">
                      {isDraggingSupport ? (
                        <span className="duel-empty-title">
                          {tr("Rilascia qui per lanciare artefatti, incantesimi o viandanti", "Drop here for artifacts/enchantments/planeswalkers")}
                        </span>
                      ) : (
                        <span style={{ color: "#64748b", fontSize: "0.72rem", fontStyle: "italic", alignSelf: "center" }}>
                          {tr("Nessun supporto, incantesimo o planeswalker", "No artifacts, enchantments or planeswalkers")}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Row 3: TERRE BASE E NON BASE */}
              <div
                className={`duel-zone-row duel-row-lands ${dragOverZone === "lands" ? "is-drag-over" : ""} ${isDraggingLand ? "is-drop-candidate" : ""}`}
                onDragOver={(e) => allowDrop(e, "lands")}
                onDragLeave={() => { if (dragOverZone === "lands") setDragOverZone(null); }}
                onDrop={(e) => void handleBattlefieldDrop(e, "lands")}
              >
                <div className="duel-row-header-strip lands-header">
                  <span className="duel-row-title">🌿 {tr("TERRE BASE E NON BASE", "BASIC & NON-BASIC LANDS")} ({lands.length})</span>
                </div>
                <div className="duel-zone-cards lands-cards">
                  {lands.length > 0 ? (
                    landGroups.map((g) => renderGroupTile(g, true))
                  ) : (
                    <div className="duel-zone-empty-state lands-empty">
                      {isDraggingLand ? (
                        <span className="duel-empty-title">
                          {tr("Rilascia qui per giocare la terra", "Drop here to play land")}
                        </span>
                      ) : (
                        <span style={{ color: "#64748b", fontSize: "0.72rem", fontStyle: "italic", alignSelf: "center" }}>
                          {tr("Nessuna terra in campo", "No lands in play")}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </section>
          );
        })()}
      </main>

      {/* ====================================================================
          5. Center Right: Floating Stack Box Widget
          ==================================================================== */}
      <aside
        className={`duel-floating-stack-box ${dragOverZone === "stack" ? "is-drag-over" : ""}`}
        style={{ right: "1.25rem", top: "48%" }}
        onDragOver={(e) => allowDrop(e, "stack")}
        onDragLeave={() => { if (dragOverZone === "stack") setDragOverZone(null); }}
        onDrop={(e) => void handleStackDrop(e)}
      >
        <div
          className="duel-stack-box-header"
          onClick={() => setIsStackOpen(!isStackOpen)}
          style={{ cursor: "pointer" }}
          title={tr("Fai clic per aprire o chiudere la pila", "Toggle stack")}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
            <Layers size={14} />
            <span>{tr("Pila", "Stack")} ({stackCount})</span>
          </div>
          <span style={{ fontSize: "0.7rem", color: "#a855f7" }}>
            {stackCount > 0 ? tr("▲ In attesa", "▲ Waiting") : tr("Vuota", "Empty")}
          </span>
        </div>
        {stackCount > 0 && view.stack.slice(-1).map((item) => (
          <div key={item.id} className="duel-stack-item-row">
            <div className="duel-stack-item-thumb">
              <span style={{ fontSize: "1.2rem" }}>✨</span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.15rem" }}>
              <span style={{ fontSize: "0.78rem", fontWeight: 800, color: "#f5f3ff" }}>
                {item.name}
              </span>
              <span style={{ fontSize: "0.68rem", color: "#c4b5fd" }}>
                {tr("Lanciata da: ", "Cast by: ")}{playerName(item.actor) || "Tu"}
              </span>
            </div>
          </div>
        ))}
      </aside>

      {/* ====================================================================
          6. Left Flank: Command Zone Dock, 3D Library, Dedicated Graveyard & Hero Plate
          ==================================================================== */}
      <div style={{ position: "absolute", top: "18.5rem", left: "1.25rem", zIndex: 1000 }}>
        <PhysicalLibrary
          count={me.library_count}
          playerName={me.name}
          isLocalPlayer={true}
          sleeveId={activeSleeve}
          disabled={!playing || locked}
          onDraw={(count) => void send({ type: "draw", count })}
          onSearch={() => {
            void send({ type: "search" });
            setShowLibrarySearchModal(true);
          }}
          onScry={(count) => {
            setActiveScryCount(count);
            void send({ type: "look", count });
            setShowScryModal(true);
          }}
          onSurveil={(count) => {
            setActiveSurveilCount(count);
            void send({ type: "look", count });
            setShowSurveilModal(true);
          }}
          onMill={(count) => {
            void send({ type: "mill", count });
            showFeedback(tr(`💀 Macinate ${count} carte dal grimorio.`, `💀 Milled ${count} cards.`), "info");
          }}
          onShuffle={() => {
            if (isShuffleProtectionEnabled()) {
              const confirmed = window.confirm(
                tr(
                  "Vuoi davvero rimescolare il grimorio? L'ordine delle carte andrà perso.",
                  "Are you sure you want to shuffle your library? Card order will be lost."
                )
              );
              if (!confirmed) return;
            }
            void send({ type: "shuffle" });
            showFeedback(tr("🔀 Grimorio rimescolato.", "🔀 Library shuffled."), "info");
          }}
          onOpenSleeves={() => setShowSleeveModal(true)}
          tr={tr}
        />
      </div>

      {/* DUELLI 5.2: Dedicated Left Flank Graveyard Dock */}
      <div style={{ position: "absolute", bottom: "7.4rem", left: "1.25rem", zIndex: 35 }}>
        <GraveyardDock
          cards={view.public_zones.filter((c) => c.owner === view.me && c.zone === "graveyard")}
          onOpen={() => setPublicZone({ player: view.me, zone: "graveyard" })}
          onDrop={(e) => drop(e, "graveyard")}
          allowDrop={(e) => allowDrop(e)}
          tr={tr}
        />
      </div>

      {/* DUELLI 5.2: Dedicated Right Flank Exile Dock */}
      <div style={{ position: "absolute", bottom: "8.6rem", right: "1.25rem", zIndex: 35 }}>
        <ExileDock
          cards={view.public_zones.filter((c) => c.owner === view.me && c.zone === "exile")}
          onOpen={() => setPublicZone({ player: view.me, zone: "exile" })}
          onDrop={(e) => drop(e, "exile")}
          allowDrop={(e) => allowDrop(e)}
          tr={tr}
        />
      </div>

      <div className="duel-local-hero-gem" data-player-id={view.me}>
        <div className="duel-hero-avatar-frame">
          {myCommanders.length > 0 ? (
            <div className="duel-hero-avatar-img">
              <DuelArtwork info={myCommanders[0].info} face={myCommanders[0].face ?? 0} privateCard={false} />
            </div>
          ) : (
            <div
              className="duel-hero-avatar-fallback"
              style={{
                background: seatColors[me.color],
              }}
            >
              {me.name.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="duel-hero-shield-gem" title={tr("I tuoi punti vita", "Your life total")}>
            <span className="duel-hero-gem-value">{me.life}</span>
          </div>
        </div>

        <div className="duel-hero-meta">
          <div className="duel-hero-header-row">
            <span className="duel-hero-name">{me.name}</span>
            {myCommanders.length > 0 && (
              <div
                className="duel-hero-commander-tag"
                onClick={() => setPreview({ card: myCommanders[0], privateCard: false })}
                title={tr(`Comandante: ${myCommanders[0].info.name}. Fai clic per ingrandire.`, `Commander: ${myCommanders[0].info.name}`)}
                style={{ cursor: "pointer" }}
              >
                <Crown size={12} color="#fbbf24" />
                <span>{myCommanders[0].info.name}</span>
                {myCommanders[0].info.mana_cost && (
                  <ManaPips cost={myCommanders[0].info.mana_cost} size="xs" />
                )}
              </div>
            )}
            {playing && !locked && (
              <div className="duel-life-controls" style={{ display: "flex", gap: "0.2rem", marginLeft: "0.3rem" }}>
                <button type="button" className="duel-life-btn" onClick={() => void send({ type: "life", delta: -1 })}>−1</button>
                <button type="button" className="duel-life-btn" onClick={() => void send({ type: "life", delta: 1 })}>+1</button>
                <button type="button" className="duel-life-btn" onClick={() => void send({ type: "life", delta: -5 })}>−5</button>
                <button type="button" className="duel-life-btn" onClick={() => void send({ type: "life", delta: 5 })}>+5</button>
              </div>
            )}
          </div>
          <div className="duel-hero-stats-row">
            <span className="duel-hero-stat-pill">🖐️ {view.hand.length}</span>
            <span
              className="duel-hero-stat-pill"
              style={{ cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "0.2rem" }}
              onClick={() => setShowLibrary(true)}
              title={tr("Fai clic per aprire il grimorio", "Open library")}
            >
              <BookOpen size={12} /> {me.library_count}
            </span>
            <span className="duel-hero-stat-pill">⚔️ {view.battlefield.filter((c) => c.controller === view.me && !isLand(c)).length}</span>
            <span className="duel-hero-stat-pill">🌿 {view.battlefield.filter((c) => c.controller === view.me && isLand(c)).length}</span>
          </div>
          <div style={{ display: "flex", gap: "0.3rem", marginTop: "0.15rem", alignItems: "center" }}>
            {(() => {
              const myMaxDmg = view.damage
                .filter((d) => d.receiver === view.me)
                .reduce((m, d) => Math.max(m, d.amount), 0);
              return (
                <button
                  type="button"
                  className={`duel-pod-damage-badge ${myMaxDmg >= 21 ? "lethal" : ""}`}
                  style={{ fontSize: "0.62rem", padding: "0.08rem 0.35rem" }}
                  onClick={() => {
                    setCommanderDamageTargetId(view.me);
                    setShowCommanderDamageModal(true);
                  }}
                  title={tr(
                    "Danni da comandante subiti da te. Fai clic per aprire il registro.",
                    "Commander damage received by you. Click to open modal."
                  )}
                >
                  {myMaxDmg >= 21 ? <Skull size={10} /> : <Crosshair size={10} />}
                  <span>{tr("Danni Subiti: ", "Damage: ")}{myMaxDmg}/21</span>
                </button>
              );
            })()}

            {(["command", "graveyard", "exile"] as const).map((z) => {
              const count = view.public_zones.filter((c) => c.owner === view.me && c.zone === z).length;
              return (
                <button
                  key={z}
                  type="button"
                  className="duel-button"
                  style={{ padding: "0.08rem 0.35rem", fontSize: "0.62rem" }}
                  onDragOver={allowDrop}
                  onDrop={(e) => drop(e, z)}
                  onClick={() => setPublicZone({ player: view.me, zone: z })}
                >
                  {zoneLabel(z, tr)} · {count}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Local Dedicated Command Zone Dock (Duelli 3.8 / CR 903) */}
      <CommandZoneDock
        myCommanders={myCommanders}
        send={send}
        tr={tr}
        previewCard={(c) => setPreview({ card: c, privateCard: false })}
        showFeedback={showFeedback}
        hasPriority={hasPriority}
        onCastCommander={handleCastCommander}
        onSelectOnBoard={(cardId) => select(cardId)}
        onDragState={handleDragState}
      />

      {/* DUELLI 5.1: Interactive Mana HUD (W/U/B/R/G/C, Cost Feedback, Auto-Tap) */}
      <div
        style={{
          position: "absolute",
          bottom: isHandVisible ? "16.2rem" : "5.4rem",
          left: "50%",
          transform: "translateX(-50%)",
          zIndex: 44,
          transition: "bottom 0.28s cubic-bezier(0.16, 1, 0.3, 1)",
        }}
      >
        <ManaHUD
          pool={me.mana_pool}
          untappedLands={view.battlefield.filter((c) => c.controller === view.me && isLand(c) && !c.tapped)}
          selectedCard={picked.length === 1 ? view.battlefield.concat(view.hand).find((c) => c.id === picked[0]) : null}
          onActivateLand={(land) => void send({ type: "activate_mana", card: land.id })}
          tr={tr}
        />
      </div>

      {/* ====================================================================
          Compact Bottom Action Bar & Quick Table Tools (Duelli 3.8)
          ==================================================================== */}
      <section
        className={`duel-bottom-action-bar ${!isHandVisible ? "is-hand-collapsed" : ""}`}
        aria-label={tr("Barra degli strumenti di gioco", "Action Toolbar")}
      >
        {/* If Cards are Selected: Instant Contextual Board Manipulation */}
        {picked.length > 0 ? (
          <div className="duel-bar-section">
            <span className="duel-bar-badge">
              🎯 {picked.length} {tr("selezionata/e", "selected")}
            </span>

            <button
              type="button"
              className="duel-bar-btn"
              onClick={() => {
                const areAnyUntapped = view.battlefield.some((c) => picked.includes(c.id) && !c.tapped);
                void send({ type: "tap", cards: picked, value: areAnyUntapped });
              }}
              title={tr("TAP / STAP carte selezionate", "Tap / Untap selected")}
            >
              <RotateCw size={13} />
              <span>TAP / STAP</span>
            </button>

            <button
              type="button"
              className="duel-bar-btn"
              onClick={() => void send({ type: "counter", cards: picked, name: "+1/+1", delta: 1 })}
              title={tr("Aggiungi segnalino +1/+1", "Add +1/+1 counter")}
            >
              <span>+1/+1</span>
            </button>

            <button
              type="button"
              className="duel-bar-btn"
              onClick={() => void send({ type: "counter", cards: picked, name: "+1/+1", delta: -1 })}
              title={tr("Rimuovi segnalino +1/+1", "Remove +1/+1 counter")}
            >
              <span>-1/-1</span>
            </button>

            <div className="duel-bar-separator" />

            <button
              type="button"
              className="duel-bar-btn"
              onClick={() => {
                void move(picked, "graveyard");
              }}
              title={tr("Metti nel Cimitero", "Send to Graveyard")}
            >
              <span>💀 {tr("Cimitero", "Grave")}</span>
            </button>

            <button
              type="button"
              className="duel-bar-btn"
              onClick={() => {
                void move(picked, "exile");
              }}
              title={tr("Metti in Esilio", "Send to Exile")}
            >
              <span>🌌 {tr("Esilio", "Exile")}</span>
            </button>

            <button
              type="button"
              className="duel-bar-btn"
              onClick={() => {
                void move(picked, "hand");
              }}
              title={tr("Riprendi in Mano", "Return to Hand")}
            >
              <span>🖐️ {tr("Mano", "Hand")}</span>
            </button>

            <button
              type="button"
              className="duel-bar-btn danger"
              onClick={() => setPicked([])}
              title={tr("Deseleziona tutto", "Deselect all")}
            >
              <X size={13} />
              <span>{tr("Deseleziona", "Clear")}</span>
            </button>
          </div>
        ) : (
          <div className="duel-bar-section">
            {/* Quick Game Tools */}
            <button
              type="button"
              className="duel-bar-btn"
              disabled={!playing || locked}
              onClick={() => void send({ type: "roll", sides: 20 })}
              title={tr("Tira un dado a 20 facce", "Roll D20")}
            >
              <span>🎲 D20</span>
            </button>

            <button
              type="button"
              className="duel-bar-btn"
              disabled={!playing || locked}
              onClick={() => void send({ type: "roll", sides: 2 })}
              title={tr("Lancia una moneta (testa o croce)", "Flip coin")}
            >
              <span>🪙 {tr("Moneta", "Coin")}</span>
            </button>

            <button
              type="button"
              className="duel-bar-btn"
              disabled={!playing || locked}
              onClick={() => void send({ type: "draw", count: 1 })}
              title={tr("Pesca 1 carta dal tuo grimorio", "Draw 1 card")}
            >
              <span>🃏 {tr("Pesca 1", "Draw 1")}</span>
            </button>

            {myTappedCards.length > 0 && (
              <button
                type="button"
                className="duel-bar-btn success"
                disabled={!playing || locked}
                onClick={() => {
                  const toUntap = myTappedCards.map((c) => c.id);
                  if (toUntap.length > 0) void send({ type: "tap", cards: toUntap, value: false });
                }}
                title={tr("Stappa tutti i tuoi permanenti (Scorciatoia U)", "Untap all permanents (U)")}
              >
                <Zap size={13} />
                <span>{tr("Stappa Tutto (U)", "Untap All (U)")}</span>
              </button>
            )}

            <div className="duel-bar-separator" />

            <button
              type="button"
              className="duel-bar-btn"
              disabled={!playing || locked}
              onClick={() => {
                void send({ type: "search" });
                setShowLibrarySearchModal(true);
              }}
              title={tr("Cerca nel tuo grimorio (Tutor)", "Search Library (Tutor)")}
            >
              <BookOpen size={13} />
              <span>{tr("Cerca", "Search")}</span>
            </button>

            <button
              type="button"
              className="duel-bar-btn"
              onClick={() => {
                fantasyAudio.toggleEnabled();
              }}
              title={tr("Attiva/disattiva colonna sonora", "Toggle soundtrack")}
            >
              <Music size={13} />
              <span>{tr("Musica", "Music")}</span>
            </button>

            <button
              type="button"
              className="duel-bar-btn"
              onClick={() => setShowShortcutsModal(true)}
              title={tr("Visualizza guida tasti rapidi (F1)", "View hotkeys guide (F1)")}
            >
              <HelpCircle size={13} />
              <span>{tr("Tasti (F1)", "Hotkeys")}</span>
            </button>

            <button
              type="button"
              className="duel-bar-btn"
              onClick={() => setShowToolsDrawer(true)}
              title={tr("Apri pannello strumenti completo (danni comandante, segnalini)", "All table tools")}
            >
              <SlidersHorizontal size={13} />
              <span>{tr("Altri Strumenti...", "More Tools...")}</span>
            </button>
          </div>
        )}
      </section>

      {/* ====================================================================
          7. Bottom Center: Natural Parabolic Fanned Hand Dock (Duelli 3.8 / 5.2)
          ==================================================================== */}
      <footer className={`duel-fanned-hand-container ${!isHandVisible ? "is-collapsed" : ""} ${activeDragIds.length > 0 ? "is-dragging-card" : ""}`}>
        {/* Toggle Pill Button */}
        <button
          type="button"
          className="duel-hand-toggle-pill"
          onClick={() => setIsHandVisible(!isHandVisible)}
          title={tr("Mostra / Nascondi Mano (Scorciatoia H)", "Show / Hide Hand (H)")}
        >
          <span>🖐️ {tr("Mano", "Hand")} ({view.hand.length})</span>
          <span>{isHandVisible ? "▼" : "▲"}</span>
        </button>

        {isHandVisible && (() => {
          const totalHand = view.hand.length;
          const angleStep = totalHand <= 4 ? 2.8 : totalHand <= 7 ? 2.3 : totalHand <= 10 ? 1.7 : totalHand <= 14 ? 1.2 : 0.9;
          const yFactor = totalHand <= 4 ? 1.5 : totalHand <= 7 ? 1.1 : totalHand <= 10 ? 0.75 : 0.4;
          const overlap = totalHand <= 4 ? "-0.75rem" : totalHand <= 7 ? "-1.75rem" : totalHand <= 10 ? "-2.6rem" : totalHand <= 14 ? "-3.85rem" : "-4.6rem";

          return view.hand.map((card, idx) => {
            const center = (totalHand - 1) / 2;
            const diff = idx - center;
            const angle = totalHand > 1 ? diff * angleStep : 0;
            const yOffset = totalHand > 1 ? Math.pow(diff, 2) * yFactor : 0;
            const isPicked = picked.includes(card.id);

            return (
              <div
                key={card.id}
                className={`duel-hand-slot ${isPicked ? "is-picked" : ""}`}
                style={{
                  marginLeft: idx === 0 ? "0px" : overlap,
                  transform: isPicked
                    ? "rotate(0deg) translateY(-38px) scale(1.15)"
                    : `rotate(${angle.toFixed(2)}deg) translateY(${yOffset.toFixed(1)}px)`,
                  transition: "transform 0.24s cubic-bezier(0.16, 1, 0.3, 1), z-index 0.08s",
                }}
                onMouseEnter={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setHoveredHandPos({ x: rect.left + rect.width / 2, y: rect.top });
                  setHoveredHandCard(card);
                }}
                onMouseLeave={() => {
                  setHoveredHandCard(null);
                  setHoveredHandPos(null);
                }}
              >
                {renderCardTile(card, true)}
              </div>
            );
          });
        })()}
      </footer>

      {/* DUELLI 5.3: Detached Portal for Jitter-Free Hand Card Magnification & Oracle Reading */}
      <HandHoverPortal
        hoveredCard={hoveredHandCard}
        position={hoveredHandPos}
        tr={tr}
        onCast={(c) => {
          setHoveredHandCard(null);
          setHoveredHandPos(null);
          void handleCastCard(c);
        }}
        onInspect={(c) => {
          setHoveredHandCard(null);
          setHoveredHandPos(null);
          setPreview({ card: c, privateCard: false });
        }}
      />

      {/* DUELLI 5.2: Playable Graveyard & Exile Special Spells Tray (Flashback, Plot, Retrace, etc) */}
      <PlayableGraveyardExileTray
        cards={detectPlayableSpecialCards(view.public_zones, view.me)}
        onCast={async (c) => {
          const ok = await send({ type: "cast", card: c.id, target: "" });
          if (ok) {
            showFeedback(
              tr(`✨ Lanciata ${c.info.name} da ${c.zone === "graveyard" ? "Cimitero" : "Esilio"}`, `✨ Cast ${c.info.name}`),
              "info"
            );
          }
        }}
        onPreview={(c) => setPreview({ card: c, privateCard: false })}
        tr={tr}
      />

      {/* ====================================================================
          8. Bottom Right: Action & Priority HUD (MTG Arena Gold Architecture)
          ==================================================================== */}
      <aside className="duel-action-hud">
        <div className="duel-hud-header">
          <div className="duel-hud-title">
            <span>
              {isMyTurn ? tr("⚔️ Il tuo turno", "⚔️ Your turn") : (active ? `⏳ ${active.name}` : tr("⏳ Turno avversario", "⏳ Opponent turn"))}
              {myAttackers.length > 0 && (
                <small style={{ marginLeft: "0.4rem", color: "#f87171", display: "inline-flex", alignItems: "center", gap: "0.2rem" }}>
                  <Swords size={12} /> {myAttackers.length}
                </small>
              )}
            </span>
          </div>
          <div className="duel-hud-phase-pill">
            <span>{currentPhaseTitle(view.phase, tr)}</span>
          </div>
        </div>

        {/* Phase Timeline Track */}
        <div className="duel-hud-track">
          {phases.map(([phaseKey, itName, enName]) => {
            const isActive = phaseKey === view.phase;
            const stopKey = phaseStopMap[phaseKey] as keyof DuelStops | undefined;
            const hasStop = stopKey ? Boolean(stops[stopKey]) : false;
            const icon = phaseKey === "untap" ? "🔄"
              : phaseKey === "upkeep" ? "⏳"
              : phaseKey === "draw" ? "🃏"
              : phaseKey === "main" ? "⭐"
              : phaseKey === "combat" ? "⚔️"
              : phaseKey === "second_main" ? "⭐"
              : phaseKey === "end" ? "🌙"
              : "🧹";

            return (
              <button
                key={phaseKey}
                type="button"
                className={`duel-hud-step ${isActive ? "active" : ""} ${hasStop ? "has-stop" : ""}`}
                title={`${tr(itName, enName)} (${hasStop ? tr("Punto di arresto ATTIVO - Clic per rimuovere", "Stop ACTIVE - Click to remove") : tr("Nessun arresto - Clic per impostare", "No stop - Click to set")})`}
                onClick={() => {
                  if (stopKey) {
                    applyStops({ ...stops, [stopKey]: !stops[stopKey] });
                  }
                }}
              >
                <span className="duel-hud-step-icon">{icon}</span>
                <span className="duel-hud-step-name">
                  {phaseKey === "main" ? "M1" : phaseKey === "combat" ? "Comb" : phaseKey === "second_main" ? "M2" : phaseKey === "end" ? "Fine" : tr(itName, enName).slice(0, 4)}
                </span>
              </button>
            );
          })}
        </div>

        {/* HUD Big Action Buttons */}
        <div className="duel-hud-buttons">
          {view.phase === "untap" && isMyTurn ? (
            <button
              type="button"
              className="duel-hud-primary-btn"
              onClick={() => void send({ type: "advance" })}
              title={tr("Completa lo Stap e procedi al Mantenimento (Spazio)", "Untap and advance to Upkeep (Space)")}
            >
              <RotateCw size={15} />
              <span>{tr("▶ Stap & Inizia Turno", "▶ Untap & Start Turn")}</span>
            </button>
          ) : hasPriority ? (
            <button
              type="button"
              className="duel-hud-primary-btn"
              onClick={() => void send({ type: "pass" })}
              title={tr("Cedi priorità al giocatore successivo (Barra spaziatrice)", "Pass priority (Space)")}
            >
              <Zap size={15} />
              <span>{isMyTurn ? tr("Lancia magia", "Cast spell") : tr("Passa Priorità", "Pass Priority")}</span>
            </button>
          ) : isMyTurn && !view.priority && !view.resolving ? (
            <button
              type="button"
              className="duel-hud-primary-btn"
              disabled={!playing || locked}
              onClick={() => void send({ type: "advance" })}
              title={tr("Avanza alla fase successiva (Barra spaziatrice)", "Advance to next phase (Space)")}
            >
              <ChevronRight size={16} />
              <span>{tr("Avanza Fase", "Next Phase")}</span>
            </button>
          ) : stackCount > 0 ? (
            <button
              type="button"
              className="duel-hud-primary-btn"
              onClick={async () => {
                if (await send({ type: "respond" })) setIsStackOpen(true);
              }}
              title={tr("Chiedi di intervenire in risposta", "Request to respond")}
            >
              <Flame size={15} />
              <span>{tr("In Risposta", "Respond")}</span>
            </button>
          ) : isSolo && onSwitchSeat && view.priority && view.priority !== view.me ? (
            <button
              type="button"
              className="duel-hud-primary-btn"
              onClick={() => onSwitchSeat(view.priority!)}
              title={tr("Passa al posto che ha priorità", "Switch to seat with priority")}
            >
              <Zap size={15} />
              <span>{tr("Passa a ", "Switch to ") + (playerName(view.priority) || "Posto")}</span>
            </button>
          ) : isSolo && onSwitchSeat && !isMyTurn && view.active && view.active !== view.me ? (
            <button
              type="button"
              className="duel-hud-primary-btn"
              onClick={() => onSwitchSeat(view.active!)}
              title={tr("Passa al posto di turno", "Switch to active seat")}
            >
              <ChevronRight size={16} />
              <span>{tr("Turno di ", "Turn of ") + (playerName(view.active) || "Posto")}</span>
            </button>
          ) : (
            <button
              type="button"
              className="duel-hud-primary-btn waiting"
              disabled
            >
              <span>{tr("In Attesa", "Waiting")}</span>
            </button>
          )}

          <button
            type="button"
            className="duel-hud-secondary-btn"
            onClick={() => {
              if (hasPriority) {
                void send({ type: "pass" });
              } else if (isMyTurn && !view.priority && !view.resolving) {
                void send({ type: "advance" });
              } else if (isSolo && onSwitchSeat && view.priority) {
                onSwitchSeat(view.priority);
              } else if (isSolo && onSwitchSeat && view.active) {
                onSwitchSeat(view.active);
              } else {
                void send({ type: "pass" });
              }
            }}
            title={tr("Passa o avanza rapido (Barra spaziatrice)", "Quick pass or advance (Space)")}
          >
            <span>{tr("Passa >>", "Pass >>")}</span>
          </button>

          {isMyTurn && playing && !locked && (
            <button
              type="button"
              className="duel-hud-secondary-btn"
              onClick={() => {
                void send({ type: "pass_turn" });
                showFeedback(tr("🌙 Passa priorità fino a fine turno o magia in pila", "🌙 Passing until end of turn"), "info");
              }}
              title={tr("Cedi priorità automaticamente fino alla fine del turno o fino a una magia avversaria in pila", "Pass priority until end of turn")}
              style={{ fontSize: "0.7rem", padding: "0.3rem 0.55rem", border: "1px solid rgba(168, 85, 247, 0.4)", color: "#e9d5ff" }}
            >
              <span>🌙 {tr("Fine Turno", "Pass Turn")}</span>
            </button>
          )}
        </div>

        {/* Auto-Pass Switch, Hold Priority & Stops Trigger */}
        <div className="duel-hud-toggles" style={{ position: "relative" }}>
          <label
            className="duel-switch-label"
            onClick={() => {
              void send({ type: "auto_pass", enabled: !isAutoPassActive });
            }}
            title={tr("Attiva/disattiva passaggio automatico priorità", "Toggle auto-pass priority")}
          >
            <span className={`duel-switch-track ${isAutoPassActive ? "on" : ""}`}>
              <span className="duel-switch-thumb"></span>
            </span>
            <span style={{ fontWeight: 700, color: "#f1f5f9" }}>Auto-pass</span>
          </label>

          {/* Hold Priority Toggle Button */}
          <button
            type="button"
            className={`duel-hud-hold-btn ${view.hold_priority ? "active" : ""}`}
            onClick={() => void send({ type: "hold_priority", enabled: !view.hold_priority })}
            title={tr(
              view.hold_priority
                ? "Priorità bloccata: non cede automaticamente dopo magie o abilità (Clic per rilasciare)"
                : "Mantieni priorità: impedisce il passaggio automatico dopo aver lanciato magie",
              view.hold_priority
                ? "Hold Priority ON: does not auto-pass after spells (Click to release)"
                : "Hold Priority: prevents auto-passing after casting spells"
            )}
          >
            <Shield size={12} />
            <span>{view.hold_priority ? tr("Mantieni: ON", "Hold: ON") : tr("Mantieni", "Hold")}</span>
          </button>

          <button
            type="button"
            className="duel-hud-stops-btn"
            onClick={() => setShowStopsPopover(!showStopsPopover)}
            title={tr("Configura punti di arresto per fase", "Configure phase stops")}
          >
            <SlidersHorizontal size={13} />
            <span>{tr("Punti di arresto", "Stops")}</span>
          </button>

          {/* Stops Popover Panel */}
          {showStopsPopover && (
            <div className="duel-stops-popover">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid #334155", paddingBottom: "0.3rem" }}>
                <span style={{ fontSize: "0.78rem", fontWeight: 800, color: "#f8fafc" }}>
                  ⚙️ {tr("Punti di Arresto", "Phase Stops")}
                </span>
                <button
                  type="button"
                  className="duel-button"
                  style={{ padding: "0.1rem 0.35rem", fontSize: "0.65rem" }}
                  onClick={() => setShowStopsPopover(false)}
                >
                  ✕
                </button>
              </div>

              {/* Quick Presets */}
              <div className="duel-stops-presets">
                <button
                  type="button"
                  className="duel-stops-preset-btn"
                  onClick={() => applyStops(defaultStops)}
                  title={tr("Principali 1 e 2, Combattimento e Pila", "Main 1, Combat, Main 2, Stack")}
                >
                  Standard
                </button>
                <button
                  type="button"
                  className="duel-stops-preset-btn"
                  onClick={() => applyStops({
                    upkeep: true, draw: true, main1: true, combat: true,
                    attackers: true, blockers: true, main2: true, end: true, stack: true,
                  })}
                >
                  {tr("Tutti", "All")}
                </button>
                <button
                  type="button"
                  className="duel-stops-preset-btn"
                  onClick={() => applyStops({
                    upkeep: false, draw: false, main1: false, combat: false,
                    attackers: false, blockers: false, main2: false, end: false, stack: false,
                  })}
                >
                  {tr("Nessuno", "None")}
                </button>
              </div>

              {[
                ["upkeep", "Mantenimento", "Upkeep"],
                ["draw", "Acquisizione", "Draw"],
                ["main1", "Prima Principale", "First Main"],
                ["combat", "Inizio Combattimento", "Begin Combat"],
                ["attackers", "Dichiarazione Attaccanti", "Declare Attackers"],
                ["blockers", "Dichiarazione Bloccanti", "Declare Blockers"],
                ["main2", "Seconda Principale", "Second Main"],
                ["end", "Sottofase Finale", "End Step"],
                ["stack", "In Risposta / Pila", "In Response / Stack"],
              ].map(([key, itLabel, enLabel]) => {
                const stopKey = key as keyof DuelStops;
                return (
                  <label key={key} className="duel-stop-row">
                    <input
                      type="checkbox"
                      checked={Boolean(stops[stopKey])}
                      onChange={(e) => {
                        applyStops({ ...stops, [stopKey]: e.target.checked });
                      }}
                    />
                    <span>{tr(itLabel, enLabel)}</span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* ====================================================================
          6. Floating Stack Drawer (Opens on Pill Click or Active Response)
          ==================================================================== */}
      {isStackOpen && (
        <aside className="duel-stack-drawer">
          <div className="duel-section-head" style={{ padding: "0.6rem 0.85rem", background: "#1e1b4b", borderBottom: "1px solid #4338ca" }}>
            <h3 style={{ margin: 0, fontSize: "0.88rem", display: "flex", alignItems: "center", gap: "0.4rem", color: "#f5f3ff" }}>
              <Layers size={16} />
              <span>{tr("Pila Condivisa", "Shared Stack")} ({stackCount})</span>
            </h3>
            <button
              type="button"
              className="duel-button"
              style={{ padding: "0.15rem 0.35rem", minHeight: "auto" }}
              onClick={() => setIsStackOpen(false)}
            >
              <X size={14} />
            </button>
          </div>
          <div style={{ padding: "0.75rem", overflowY: "auto" }}>
            <StackPanel
              view={view}
              send={send}
              disabled={!playing || locked}
              selected={selected}
              tr={tr}
            />
          </div>
        </aside>
      )}

      {/* ====================================================================
          7. Opponent Full Battlefield Preview Modal (Quick Eye Trigger)
          ==================================================================== */}
      {previewOpponent && (
        <div
          className="duel-opponent-preview-modal"
          onClick={() => setPreviewOpponentId(null)}
        >
          <div
            className="duel-opponent-preview-box"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="duel-preview-header">
              <h3 style={{ margin: 0, fontSize: "1.05rem", color: "#f8fafc", display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <span
                  style={{
                    display: "inline-block",
                    width: "0.85rem",
                    height: "0.85rem",
                    borderRadius: "50%",
                    background: seatColors[previewOpponent.color],
                  }}
                />
                <span>{previewOpponent.name} · {tr("Visualizzazione Campo Completo", "Full Battlefield Preview")}</span>
              </h3>
              <button
                type="button"
                className="duel-button"
                onClick={() => setPreviewOpponentId(null)}
              >
                <X size={16} />
              </button>
            </div>

            <div className="duel-preview-body">
              {(() => {
                const oppBoard = view.battlefield.filter((c) => c.controller === previewOpponent.id);
                const oppNonLands = oppBoard.filter((c) => !isLand(c));
                const oppLands = oppBoard.filter((c) => isLand(c));
                const nonLandGroups = groupIdenticalCards(oppNonLands);
                const landGroups = groupIdenticalCards(oppLands);

                return (
                  <>
                    <div>
                      <h4 style={{ color: "#94a3b8", fontSize: "0.85rem", marginBottom: "0.5rem" }}>
                        ⚔️ {tr("Creature e Permanenti", "Creatures and Permanents")} ({oppNonLands.length})
                      </h4>
                      <div className="duel-card-row">
                        {oppNonLands.length > 0 ? (
                          nonLandGroups.map((g) => renderGroupTile(g, false))
                        ) : (
                          <p className="duel-empty-zone">{tr("Nessuna creatura o permanente", "No creatures or permanents")}</p>
                        )}
                      </div>
                    </div>

                    <div>
                      <h4 style={{ color: "#94a3b8", fontSize: "0.85rem", marginBottom: "0.5rem" }}>
                        🌿 {tr("Terre", "Lands")} ({oppLands.length})
                      </h4>
                      <div className="duel-card-row">
                        {oppLands.length > 0 ? (
                          landGroups.map((g) => renderGroupTile(g, false))
                        ) : (
                          <p className="duel-empty-zone">{tr("Nessuna terra", "No lands")}</p>
                        )}
                      </div>
                    </div>

                    <div style={{ display: "flex", gap: "1.5rem", marginTop: "0.5rem" }}>
                      <div>
                        <h4 style={{ color: "#94a3b8", fontSize: "0.82rem" }}>
                          💀 {tr("Cimitero", "Graveyard")} (
                          {view.public_zones.filter((c) => c.owner === previewOpponent.id && c.zone === "graveyard").length}
                          )
                        </h4>
                      </div>
                      <div>
                        <h4 style={{ color: "#94a3b8", fontSize: "0.82rem" }}>
                          ✨ {tr("Esilio", "Exile")} (
                          {view.public_zones.filter((c) => c.owner === previewOpponent.id && c.zone === "exile").length}
                          )
                        </h4>
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          8. Compact Floating Context Menu (Mouse Position Popover)
          ==================================================================== */}
      {floatingMenu && (
        <div
          className="duel-floating-menu"
          style={{ top: floatingMenu.y, left: floatingMenu.x }}
          onClick={(e) => e.stopPropagation()}
        >
          <div style={{ padding: "0.3rem 0.5rem", borderBottom: "1px solid #334155", marginBottom: "0.2rem" }}>
            <strong style={{ fontSize: "0.8rem", color: "#f8fafc", display: "block" }}>
              {floatingMenu.card.info.name}
            </strong>
          </div>

          {/* Hand Card Actions (Alternative to Drag & Drop) */}
          {floatingMenu.card.zone === "hand" && (
            <>
              {isLand(floatingMenu.card) ? (
                <button
                  type="button"
                  className="duel-menu-item primary"
                  onClick={async () => {
                    const card = floatingMenu.card;
                    const position = { x: 500, y: 700 };
                    const entrance = classifyLandEntrance(card);
                    if (entrance === "always_tapped") {
                      await send({ type: "place", cards: [card.id], position });
                      await send({ type: "tap", cards: [card.id], value: true });
                      showFeedback(
                        tr(
                          `💤 ${card.info.name} entra TAPpata (CR 614.1c).`,
                          `💤 ${card.info.name} enters tapped (CR 614.1c).`
                        ),
                        "info"
                      );
                    } else if (entrance === "shockland" || entrance === "conditional_choice") {
                      setLandEntrancePrompt({ card, position, mode: entrance });
                    } else {
                      await send({ type: "place", cards: [card.id], position });
                      showFeedback(
                        tr(`🌱 Terra giocata: ${card.info.name}`, `🌱 Land played: ${card.info.name}`),
                        "info"
                      );
                    }
                    setFloatingMenu(null);
                  }}
                >
                  <span>🌱 {tr("Gioca Terra sul Campo", "Play Land to Battlefield")}</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="duel-menu-item primary"
                    onClick={async () => {
                      const card = floatingMenu.card;
                      const hasPriority = view.priority === view.me && !view.resolving;
                      if (!hasPriority) {
                        showFeedback(tr("Non hai priorità per lanciare questa magia adesso.", "No priority right now."), "error");
                      } else {
                        const ok = await send({ type: "cast", card: card.id, target: "" });
                        if (ok) {
                          showFeedback(tr(`✨ Lanciata in Pila: ${card.info.name}`, `✨ Cast to Stack: ${card.info.name}`), "info");
                        }
                      }
                      setFloatingMenu(null);
                    }}
                  >
                    <span>✨ {tr("Lancia in Pila", "Cast to Stack")}</span>
                  </button>

                  {!((floatingMenu.card.info.type_line || "").toLowerCase().includes("instant") ||
                     (floatingMenu.card.info.type_line || "").toLowerCase().includes("sorcery") ||
                     (floatingMenu.card.info.type_line || "").toLowerCase().includes("istantaneo") ||
                     (floatingMenu.card.info.type_line || "").toLowerCase().includes("stregoneria")) && (
                    <button
                      type="button"
                      className="duel-menu-item"
                      onClick={() => {
                        const card = floatingMenu.card;
                        void send({ type: "place", cards: [card.id], position: { x: 500, y: 500 } });
                        showFeedback(tr(`⚔️ Schierata: ${card.info.name}`, `⚔️ Placed: ${card.info.name}`), "info");
                        setFloatingMenu(null);
                      }}
                    >
                      <span>⚔️ {tr("Schiera sul Campo (Manuale)", "Place on Battlefield (Manual)")}</span>
                    </button>
                  )}
                </>
              )}
              <div className="duel-menu-divider" />
            </>
          )}

          {floatingMenu.card.zone === "battlefield" && (
            <>
              {/* 1. AZIONI REGOLAMENTARI (Rules-Driven Engine Actions) */}
              <div className="duel-menu-category-header rules">⚡ {tr("Regole di Gioco (Automatico)", "Rules Engine Actions")}</div>

              {/* Planeswalker Loyalty Abilities (CR 606) */}
              {isPlaneswalker(floatingMenu.card) && (
                <button
                  type="button"
                  className="duel-menu-item primary"
                  style={{ color: "#d8b4fe", fontWeight: 800, background: "rgba(168, 85, 247, 0.15)" }}
                  onClick={() => {
                    const card = floatingMenu.card;
                    setFloatingMenu(null);
                    setSelectedPlaneswalker(card);
                  }}
                >
                  <Shield size={14} color="#c084fc" />
                  <span>{tr("🛡️ Abilità di Fedeltà (CR 606)...", "🛡️ Loyalty Abilities (CR 606)...")}</span>
                </button>
              )}

              {/* Combat Declaration & Attack Target Arrow (CR 508 / CR 509) */}
              {isCreatureOrBattle(floatingMenu.card) && (
                <>
                  <button
                    type="button"
                    className="duel-menu-item"
                    style={{ color: "#f87171", fontWeight: 700 }}
                    onClick={() => {
                      const isAttacking = Boolean(floatingMenu.card.attacking);
                      void send({
                        type: "attack",
                        cards: isAttacking ? [] : [floatingMenu.card.id],
                        player: isAttacking ? null : opponents[0]?.id,
                      });
                      setFloatingMenu(null);
                    }}
                  >
                    <Swords size={14} color="#ef4444" />
                    <span>{floatingMenu.card.attacking ? tr("Rimuovi da Attaccanti", "Remove Attacker") : tr("⚔️ Attacca Avversario", "⚔️ Attack Opponent")}</span>
                  </button>

                  <button
                    type="button"
                    className="duel-menu-item"
                    onClick={() => {
                      const card = floatingMenu.card;
                      setFloatingMenu(null);
                      setTargetingState({
                        sourceId: card.id,
                        type: "combat",
                        onSelect: (targetId) => {
                          void send({
                            type: "attack",
                            cards: [card.id],
                            player: targetId,
                          });
                          showFeedback(tr(`⚔️ ${card.info.name} attacca il bersaglio!`, `⚔️ ${card.info.name} attacks target!`), "info");
                        },
                      });
                      showFeedback(tr("🎯 Fai clic sul bersaglio d'attacco o premi ESC per annullare.", "Click attack target or ESC to cancel."), "info");
                    }}
                  >
                    <Crosshair size={14} color="#ef4444" />
                    <span>{tr("🎯 Scegli Bersaglio Attacco (Freccia)...", "🎯 Choose Attack Target (Arrow)...")}</span>
                  </button>
                </>
              )}

              {/* Passage / Fetchlands */}
              {isPassageOrFetch(floatingMenu.card.info.name) && !floatingMenu.card.tapped && (
                <button
                  type="button"
                  className="duel-menu-item"
                  style={{ color: "#38bdf8", fontWeight: 800, background: "rgba(56, 189, 248, 0.12)" }}
                  onClick={async () => {
                    const card = floatingMenu.card;
                    setFloatingMenu(null);
                    const ok = await send({ type: "activate_passage", card: card.id });
                    if (ok) {
                      showFeedback(
                        tr(
                          `⚡ Abilità di ${card.info.name} attivata: cerca terra nel grimorio`,
                          `⚡ ${card.info.name} activated: search library for land`
                        ),
                        "info"
                      );
                      void send({ type: "search" });
                      setShowPassageSearchModal(true);
                    }
                  }}
                >
                  <Zap size={14} color="#38bdf8" />
                  <span>{tr("⚡ Cerca Terra (Passage)", "⚡ Search Land (Passage)")}</span>
                </button>
              )}

              {/* Land Mana Activation */}
              {isLand(floatingMenu.card) && !floatingMenu.card.tapped && (
                <button
                  type="button"
                  className="duel-menu-item"
                  style={{ color: "#34d399", fontWeight: 700 }}
                  onClick={async () => {
                    const card = floatingMenu.card;
                    setFloatingMenu(null);
                    await send({ type: "activate_mana", card: card.id });
                    showFeedback(
                      tr(`💧 Mana generato da ${card.info.name} (TAP)`, `💧 Mana generated from ${card.info.name} (TAP)`),
                      "info"
                    );
                  }}
                >
                  <RotateCw size={14} color="#34d399" />
                  <span>💧 {tr("Attiva Mana (TAP)", "Activate Mana (TAP)")}</span>
                </button>
              )}

              {/* 2. OPERAZIONI MANUALI & SANDBOX */}
              <div className="duel-menu-category-header manual">🔧 {tr("Operazioni Manuali & Sandbox", "Manual / Sandbox Controls")}</div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.2rem" }}>
                <button
                  type="button"
                  className="duel-menu-item"
                  onClick={() => {
                    void send({ type: "counter", cards: [floatingMenu.card.id], name: "+1/+1", delta: 1 });
                    setFloatingMenu(null);
                  }}
                >
                  <span>+1/+1</span>
                </button>
                <button
                  type="button"
                  className="duel-menu-item"
                  onClick={() => {
                    void send({ type: "counter", cards: [floatingMenu.card.id], name: "+1/+1", delta: -1 });
                    setFloatingMenu(null);
                  }}
                >
                  <span>-1/-1</span>
                </button>
              </div>

              <button
                type="button"
                className="duel-menu-item"
                onClick={() => {
                  void send({ type: "tap", cards: [floatingMenu.card.id], value: !floatingMenu.card.tapped });
                  setFloatingMenu(null);
                }}
              >
                <RotateCw size={14} />
                <span>{floatingMenu.card.tapped ? tr("Stappa", "Untap") : tr("Tappa (90°)", "Tap (90°)")}</span>
              </button>

              <button
                type="button"
                className="duel-menu-item"
                onClick={() => {
                  void send({ type: "rotate", cards: [floatingMenu.card.id] });
                  setFloatingMenu(null);
                }}
              >
                <RotateCcw size={14} />
                <span>{tr("Ruota 90°", "Rotate 90°")}</span>
              </button>
            </>
          )}

          {/* 3. Spostamento Zone */}
          <div className="duel-menu-category-header manual">📦 {tr("Sposta di Zona", "Move Zone")}</div>

          {floatingMenu.card.zone === "battlefield" && (
            <button
              type="button"
              className="duel-menu-item"
              onClick={() => {
                void move([floatingMenu.card.id], "hand");
                setFloatingMenu(null);
              }}
            >
              <span>🖐️ {tr("In Mano", "To Hand")}</span>
            </button>
          )}

          <button
            type="button"
            className="duel-menu-item danger"
            onClick={() => {
              void move([floatingMenu.card.id], "graveyard");
              setFloatingMenu(null);
            }}
          >
            <span>💀 {tr("Al Cimitero", "To Graveyard")}</span>
          </button>

          <button
            type="button"
            className="duel-menu-item danger"
            onClick={() => {
              void move([floatingMenu.card.id], "exile");
              setFloatingMenu(null);
            }}
          >
            <span>✨ {tr("All'Esilio", "To Exile")}</span>
          </button>

          {floatingMenu.card.commander && (
            <button
              type="button"
              className="duel-menu-item"
              style={{ color: "#fbbf24", fontWeight: 800 }}
              onClick={async () => {
                await send({
                  type: "command_zone_choice",
                  card: floatingMenu.card.id,
                  to_command: true,
                });
                showFeedback(
                  tr(
                    `👑 ${floatingMenu.card.info.name} riportato nella Zona di Comando (CR 903.9).`,
                    `👑 ${floatingMenu.card.info.name} returned to Command Zone (CR 903.9).`
                  ),
                  "info"
                );
                setFloatingMenu(null);
              }}
            >
              <Crown size={14} color="#f59e0b" />
              <span>{tr("Rimetti in Zona Comando (CR 903.9)", "Return to Command Zone (CR 903.9)")}</span>
            </button>
          )}

          {/* 5. Dettagli */}
          <div className="duel-menu-category-header">🔍 {tr("Dettagli", "Details")}</div>

          <button
            type="button"
            className="duel-menu-item"
            onClick={() => {
              setPreview({ card: floatingMenu.card, privateCard: false });
              setFloatingMenu(null);
            }}
          >
            <ZoomIn size={14} />
            <span>{tr("Ingrandisci & Testo", "Zoom & Oracle Text")}</span>
          </button>
        </div>
      )}

      {/* ====================================================================
          9. Auxiliary Modals: Library, Public Zones, Card Zoom, Table Tools
          ==================================================================== */}
      {showLibrary && (
        <LibraryPanel
          view={view}
          tr={tr}
          disabled={!playing || locked}
          send={send}
          selected={selected.filter((card) => card.zone === "library")}
          renderCard={(card) => renderCardTile(card, true)}
          move={move}
          close={() => {
            setShowLibrary(false);
            void send({ type: "close_library" });
          }}
        />
      )}

      {publicZone && (
        <div
          className="duel-modal-overlay animate-fade-in"
          style={{ zIndex: 1100 }}
          onClick={() => setPublicZone(null)}
        >
          <div
            className="duel-mulligan-modal-card"
            style={{ maxWidth: "48rem", maxHeight: "80vh" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="duel-mulligan-header">
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <span style={{ fontSize: "1.3rem" }}>
                  {publicZone.zone === "graveyard" ? "🪦" : publicZone.zone === "exile" ? "🌌" : "👑"}
                </span>
                <div>
                  <h2 className="duel-mulligan-title">
                    {playerName(publicZone.player)} · {zoneLabel(publicZone.zone, tr)}
                  </h2>
                  <p className="duel-mulligan-subtitle">
                    {view.public_zones.filter((c) => c.owner === publicZone.player && c.zone === publicZone.zone).length} {tr("carte presenti in questa zona", "cards in this zone")}
                  </p>
                </div>
              </div>
              <button className="duel-button" onClick={() => setPublicZone(null)}>
                <X size={16} />
              </button>
            </div>
            <div style={{ padding: "1rem", overflowY: "auto", maxHeight: "58vh" }}>
              {view.public_zones.filter((c) => c.owner === publicZone.player && c.zone === publicZone.zone).length === 0 ? (
                <div style={{ textAlign: "center", padding: "2.5rem", color: "#94a3b8" }}>
                  <p>{tr("Nessuna carta presente in questa zona.", "No cards in this zone.")}</p>
                </div>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))", gap: "0.85rem" }}>
                  {view.public_zones
                    .filter((card) => card.owner === publicZone.player && card.zone === publicZone.zone)
                    .map((card) => renderCardTile(card, false))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Enhanced Card Preview Modal (Duelli 5.2) */}
      {preview && (
        <div
          className="duel-opponent-preview-modal animate-fade-in"
          onClick={() => setPreview(null)}
          style={{ zIndex: 1100 }}
        >
          <div
            className="duel-opponent-preview-box"
            style={{ maxWidth: "46rem", border: "1.5px solid #38bdf8", boxShadow: "0 20px 60px rgba(0,0,0,0.9), 0 0 25px rgba(56,189,248,0.25)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="duel-preview-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                <h3 style={{ margin: 0, fontSize: "1.2rem", fontWeight: 800, color: "#f8fafc" }}>
                  {preview.card.info.name}
                </h3>
                {(preview.card.info.mana_cost || previewExtra?.manaCost) && (
                  <ManaPips cost={preview.card.info.mana_cost || previewExtra!.manaCost!} size="sm" />
                )}
              </div>
              <button
                type="button"
                className="duel-button"
                onClick={() => setPreview(null)}
              >
                <X size={16} />
              </button>
            </div>

            <div style={{ padding: "0.4rem 1.1rem 0 1.1rem", fontSize: "0.82rem", color: "#94a3b8", fontStyle: "italic", borderBottom: "1px solid rgba(148,163,184,0.15)" }}>
              {preview.card.info.type_line || previewExtra?.typeLine || tr("Permanente", "Permanent")}
            </div>

            <div className="duel-preview-body" style={{ display: "grid", gridTemplateColumns: "15rem 1fr", gap: "1.5rem", padding: "1.1rem" }}>
              <div>
                <CardImage
                  scryfallId={preview.card.info.printing || previewExtra?.printing}
                  remoteUrl={preview.card.info.image || previewExtra?.image || scryfallNamedFallback(preview.card.info.name)}
                  cacheOnly={preview.privateCard}
                  size="large"
                  alt={preview.card.info.name}
                />
              </div>

              <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: "0.85rem" }}>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                  <div style={{ background: "rgba(15, 23, 42, 0.6)", padding: "0.85rem", borderRadius: "0.6rem", border: "1px solid rgba(148, 163, 184, 0.15)" }}>
                    <span style={{ fontSize: "0.72rem", fontWeight: 800, color: "#38bdf8", textTransform: "uppercase", letterSpacing: "0.05em", display: "block", marginBottom: "0.35rem" }}>
                      {tr("Testo Oracle Ufficiale", "Official Oracle Text")}
                    </span>
                    <p style={{ whiteSpace: "pre-line", lineHeight: 1.55, fontSize: "0.88rem", color: "#e2e8f0", margin: 0 }}>
                      {preview.card.info.oracle || previewExtra?.oracle || tr("Testo non disponibile nella copia del mazzo.", "Card text unavailable.")}
                    </p>
                  </div>

                  {(preview.card.info.power || previewExtra?.power) && (preview.card.info.toughness || previewExtra?.toughness) && (
                    <div style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", alignSelf: "flex-start", background: "rgba(234, 179, 8, 0.15)", border: "1px solid #eab308", padding: "0.25rem 0.65rem", borderRadius: "0.5rem", fontWeight: 850, fontSize: "0.92rem", color: "#fef08a" }}>
                      ⚔️ {preview.card.info.power || previewExtra?.power} / 🛡️ {preview.card.info.toughness || previewExtra?.toughness}
                    </div>
                  )}

                  {preview.card.info.loyalty && (
                    <div style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", alignSelf: "flex-start", background: "rgba(168, 85, 247, 0.15)", border: "1px solid #a855f7", padding: "0.25rem 0.65rem", borderRadius: "0.5rem", fontWeight: 850, fontSize: "0.92rem", color: "#d8b4fe" }}>
                      🛡️ Fedeltà: {preview.card.info.loyalty}
                    </div>
                  )}

                  <div style={{ fontSize: "0.78rem", color: "#94a3b8", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.3rem", marginTop: "0.25rem" }}>
                    <div>{tr("Proprietario", "Owner")}: <strong style={{ color: "#f1f5f9" }}>{playerName(preview.card.owner)}</strong></div>
                    <div>{tr("Controllore", "Controller")}: <strong style={{ color: "#f1f5f9" }}>{playerName(preview.card.controller)}</strong></div>
                    <div>{tr("Zona attuale", "Current Zone")}: <span style={{ color: "#38bdf8", textTransform: "capitalize" }}>{preview.card.zone === "library" ? tr("Grimorio", "Library") : preview.card.zone === "stack" ? tr("Pila", "Stack") : zoneLabel(preview.card.zone, tr)}</span></div>
                    {preview.card.commander && <div style={{ color: "#fbbf24" }}>👑 Comandante (+{((preview.card.commander_casts ?? 0) * 2)} tassa)</div>}
                  </div>
                </div>

                {/* Quick actions inside modal */}
                <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", borderTop: "1px solid rgba(148, 163, 184, 0.2)", paddingTop: "0.75rem" }}>
                  {preview.card.zone === "hand" && (
                    <button
                      type="button"
                      className="duel-button primary"
                      onClick={() => {
                        const card = preview.card;
                        setPreview(null);
                        void send({ type: "cast", card: card.id, target: "" });
                      }}
                    >
                      <Zap size={14} />
                      <span>{tr("Lancia Magia", "Cast Spell")}</span>
                    </button>
                  )}
                  {preview.card.zone === "battlefield" && (
                    <button
                      type="button"
                      className="duel-button"
                      onClick={() => {
                        void send({ type: "tap", cards: [preview.card.id], value: !preview.card.tapped });
                        setPreview(null);
                      }}
                    >
                      <RotateCw size={14} />
                      <span>{preview.card.tapped ? tr("Stappa", "Untap") : tr("Tappa", "Tap")}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="duel-button danger"
                    onClick={() => {
                      void move([preview.card.id], "graveyard");
                      setPreview(null);
                    }}
                  >
                    <span>💀 {tr("Al Cimitero", "To Graveyard")}</span>
                  </button>
                  <button
                    type="button"
                    className="duel-button"
                    onClick={() => setPreview(null)}
                  >
                    <span>{tr("Chiudi", "Close")}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Table Tools Drawer */}
      {showToolsDrawer && (
        <div
          className="duel-opponent-preview-modal"
          onClick={() => setShowToolsDrawer(false)}
        >
          <div
            className="duel-opponent-preview-box"
            style={{ maxWidth: "48rem" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="duel-preview-header">
              <h3 style={{ margin: 0, fontSize: "1.05rem", color: "#f8fafc" }}>
                🎲 {tr("Strumenti del Tavolo", "Table Tools")}
              </h3>
              <button
                type="button"
                className="duel-button"
                onClick={() => setShowToolsDrawer(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="duel-preview-body">
              <TableTools
                view={view}
                send={send}
                disabled={!playing || locked}
                tr={tr}
                boardIds={boardIds}
                onOpenSleeves={() => setShowSleeveModal(true)}
                onOpenShortcuts={() => setShowShortcutsModal(true)}
                onSearchLibrary={() => {
                  void send({ type: "search" });
                  setShowLibrarySearchModal(true);
                }}
                onScry={(count) => {
                  setActiveScryCount(count);
                  void send({ type: "look", count });
                  setShowScryModal(true);
                }}
                onSurveil={(count) => {
                  setActiveSurveilCount(count);
                  void send({ type: "look", count });
                  setShowSurveilModal(true);
                }}
                onMill={(count) => {
                  void send({ type: "mill", count });
                  showFeedback(tr(`💀 Macinate ${count} carte dal grimorio.`, `💀 Milled ${count} cards.`), "info");
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Floating Arena Feedback Notification */}
      {feedbackToast && (
        <div className={`duel-arena-feedback ${feedbackToast.type} animate-fade-in`}>
          <span>{feedbackToast.text}</span>
        </div>
      )}

      {/* Floating Revealed Cards Banner */}
      {view.revealed && view.revealed.length > 0 && (
        <div className="duel-revealed-banner" role="region" aria-label={tr("Carte rivelate", "Revealed cards")}>
          <div className="duel-revealed-header">
            <span>👁️ {tr("Carte Rivelate", "Revealed Cards")} ({view.revealed.length})</span>
            <button
              type="button"
              className="duel-revealed-close-btn"
              onClick={() => void send({ type: "reveal_hand", cards: [] })}
              title={tr("Chiudi visualizzazione carte rivelate", "Dismiss revealed cards")}
            >
              <X size={14} /> {tr("Chiudi", "Dismiss")}
            </button>
          </div>
          <div className="duel-revealed-cards">
            {view.revealed.map((card) => (
              <div key={card.id} className="duel-revealed-card-item">
                <div className="duel-revealed-thumb">
                  <DuelArtwork
                    info={card.info}
                    face={card.face ?? 0}
                    privateCard={false}
                  />
                </div>
                <span className="duel-revealed-name">{card.info.name}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Fantasy Arena Selection Modal */}
      {showArenaModal && (
        <ArenaSelectorModal
          currentPreference={arenaPreference}
          activeArena={activeArena}
          onSelectPreference={handleSelectArena}
          onClose={() => setShowArenaModal(false)}
          tr={tr}
        />
      )}

      {/* Opening & London Mulligan Phase (CR 103.5) */}
      {view.stage === "opening" && (
        <MulliganModal
          view={view}
          send={send}
          tr={tr}
          disabled={locked}
          isSolo={isSolo && !isBotMatch}
          isBotMatch={isBotMatch}
          onSwitchSeat={onSwitchSeat}
        />
      )}

      {/* Shocklands & Conditional Lands Entrance Choice Modal (Duelli 3.8 / CR 614.12) */}
      {landEntrancePrompt && (
        <div
          className="duel-land-choice-modal"
          onClick={() => setLandEntrancePrompt(null)}
        >
          <div
            className="duel-land-choice-box"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="duel-land-choice-header">
              <h3>
                {landEntrancePrompt.mode === "shockland"
                  ? tr("⚡ Shockland: Scelta Ingresso (CR 614.12)", "⚡ Shockland: Entrance Choice (CR 614.12)")
                  : tr("🌿 Terra con Condizione: Scelta Ingresso", "🌿 Conditional Land: Entrance Choice")}
              </h3>
              <p>
                <strong>{landEntrancePrompt.card.info.name}</strong>
              </p>
            </div>

            {landEntrancePrompt.card.info.oracle && (
              <div className="duel-land-choice-oracle">
                "{landEntrancePrompt.card.info.oracle}"
              </div>
            )}

            <div className="duel-land-choice-actions">
              {landEntrancePrompt.mode === "shockland" ? (
                <>
                  <button
                    type="button"
                    className="duel-land-btn untap-pay"
                    onClick={async () => {
                      const { card, position } = landEntrancePrompt;
                      await send({ type: "place", cards: [card.id], position });
                      await send({ type: "life", delta: -2 });
                      showFeedback(
                        tr(
                          `⚡ Hai pagato 2 punti vita. ${card.info.name} entra STAPpata!`,
                          `⚡ Paid 2 life. ${card.info.name} enters untapped!`
                        ),
                        "info"
                      );
                      setLandEntrancePrompt(null);
                    }}
                  >
                    <span>⚡ {tr("Paga 2 Punti Vita", "Pay 2 Life")}</span>
                    <span className="duel-land-btn-sub">
                      {tr("Entra STAPpata e pronta all'uso", "Enters untapped and ready")}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="duel-land-btn tap-save"
                    onClick={async () => {
                      const { card, position } = landEntrancePrompt;
                      await send({ type: "place", cards: [card.id], position });
                      await send({ type: "tap", cards: [card.id], value: true });
                      showFeedback(
                        tr(`💤 ${card.info.name} entra TAPpata.`, `💤 ${card.info.name} enters tapped.`),
                        "info"
                      );
                      setLandEntrancePrompt(null);
                    }}
                  >
                    <span>💤 {tr("Non Pagare (Entra TAPpata)", "Don't Pay (Enters Tapped)")}</span>
                    <span className="duel-land-btn-sub">
                      {tr("0 Danni, si stapperà nel prossimo turno", "0 Damage, untaps next turn")}
                    </span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="duel-land-btn untap-pay"
                    onClick={async () => {
                      const { card, position } = landEntrancePrompt;
                      await send({ type: "place", cards: [card.id], position });
                      showFeedback(
                        tr(
                          `✓ Condizione soddisfatta: ${card.info.name} entra STAPpata.`,
                          `✓ Condition met: ${card.info.name} enters untapped.`
                        ),
                        "info"
                      );
                      setLandEntrancePrompt(null);
                    }}
                  >
                    <span>⚡ {tr("Condizione Soddisfatta", "Condition Met")}</span>
                    <span className="duel-land-btn-sub">
                      {tr("Entra STAPpata", "Enters untapped")}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="duel-land-btn tap-save"
                    onClick={async () => {
                      const { card, position } = landEntrancePrompt;
                      await send({ type: "place", cards: [card.id], position });
                      await send({ type: "tap", cards: [card.id], value: true });
                      showFeedback(
                        tr(`💤 ${card.info.name} entra TAPpata.`, `💤 ${card.info.name} enters tapped.`),
                        "info"
                      );
                      setLandEntrancePrompt(null);
                    }}
                  >
                    <span>💤 {tr("Condizione Non Soddisfatta", "Condition Not Met")}</span>
                    <span className="duel-land-btn-sub">
                      {tr("Entra TAPpata", "Enters tapped")}
                    </span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Commander Combat Damage Tracking Modal (Duelli 3.8 / CR 903.10) */}
      {showCommanderDamageModal && (
        <CommanderDamageModal
          view={view}
          send={send}
          tr={tr}
          onClose={() => setShowCommanderDamageModal(false)}
          showFeedback={showFeedback}
          initialTargetPlayerId={commanderDamageTargetId}
        />
      )}

      {/* Commander Destination Choice Modal (CR 903.9a-b) */}
      {commanderZonePrompt && (
        <CommanderZonePromptModal
          card={commanderZonePrompt.card}
          targetZone={commanderZonePrompt.targetZone}
          onChoice={async (toCommand) => {
            await send({
              type: "command_zone_choice",
              card: commanderZonePrompt.card.id,
              to_command: toCommand,
            });
            if (toCommand) {
              showFeedback(
                tr(
                  `👑 ${commanderZonePrompt.card.info.name} è tornato nella Zona di Comando (CR 903.9).`,
                  `👑 ${commanderZonePrompt.card.info.name} returned to Command Zone (CR 903.9).`
                ),
                "info"
              );
            } else {
              const zoneName =
                commanderZonePrompt.targetZone === "library"
                  ? tr("Grimorio", "Library")
                  : zoneLabel(commanderZonePrompt.targetZone, tr);
              showFeedback(
                tr(
                  `Lasciato in ${zoneName}.`,
                  `Left in ${zoneName}.`
                ),
                "info"
              );
            }
            setCommanderZonePrompt(null);
          }}
          tr={tr}
        />
      )}

      {/* DUELLI 4.0: Library Search & Tutor Modal */}
      {showLibrarySearchModal && (
        <LibrarySearchModal
          cards={view.private_library}
          onExecute={async (cardIds, destination, revealCards, shuffleAfter) => {
            if (revealCards && cardIds.length > 0) {
              await send({ type: "reveal_hand", cards: cardIds });
              const names = cardIds
                .map((id) => view.private_library.find((c) => c.id === id)?.info.name)
                .filter(Boolean)
                .join(", ");
              showFeedback(tr(`👁️ Carte rivelate: ${names}`, `👁️ Revealed cards: ${names}`), "info");
            }
            if (destination === "hand") {
              await move(cardIds, "hand", shuffleAfter);
            } else if (destination === "battlefield_untapped") {
              await move(cardIds, "battlefield", shuffleAfter);
            } else if (destination === "battlefield_tapped") {
              await move(cardIds, "battlefield", shuffleAfter);
              await send({ type: "tap", cards: cardIds, value: true });
            } else if (destination === "top") {
              await send({ type: "scry", top: cardIds, bottom: [] });
            } else if (destination === "bottom") {
              await send({ type: "scry", top: [], bottom: cardIds });
            } else if (destination === "graveyard") {
              await move(cardIds, "graveyard", shuffleAfter);
            } else if (destination === "exile") {
              await move(cardIds, "exile", shuffleAfter);
            }
            if (shuffleAfter) {
              await send({ type: "shuffle" });
            }
            setShowLibrarySearchModal(false);
          }}
          onClose={() => setShowLibrarySearchModal(false)}
          tr={tr}
        />
      )}

      {/* DUELLI 4.0: Scry Modal (CR 701.18) */}
      {showScryModal && (
        <ScryModal
          cards={view.private_library.slice(0, activeScryCount)}
          onConfirm={async (topIds, bottomIds) => {
            await send({ type: "scry", top: topIds, bottom: bottomIds });
            setShowScryModal(false);
            showFeedback(
              tr(
                `👁️ Profetizzato: ${topIds.length} in cima, ${bottomIds.length} in fondo.`,
                `👁️ Scried: ${topIds.length} top, ${bottomIds.length} bottom.`
              ),
              "info"
            );
          }}
          onClose={() => setShowScryModal(false)}
          tr={tr}
        />
      )}

      {/* DUELLI 4.0: Surveil Modal (CR 701.42) */}
      {showSurveilModal && (
        <SurveilModal
          cards={view.private_library.slice(0, activeSurveilCount)}
          onConfirm={async (topIds, graveyardIds) => {
            await send({ type: "surveil", top: topIds, to_graveyard: graveyardIds });
            setShowSurveilModal(false);
            showFeedback(
              tr(
                `🧭 Sorvegliato: ${topIds.length} in cima, ${graveyardIds.length} al cimitero.`,
                `🧭 Surveilled: ${topIds.length} top, ${graveyardIds.length} to graveyard.`
              ),
              "info"
            );
          }}
          onClose={() => setShowSurveilModal(false)}
          tr={tr}
        />
      )}

      {/* DUELLI 4.0: Keyboard Shortcuts & Cheatsheet Modal */}
      {showShortcutsModal && (
        <ShortcutsModal
          shortcuts={userShortcuts}
          onUpdateShortcuts={(updated) => setUserShortcuts(updated)}
          onClose={() => setShowShortcutsModal(false)}
          tr={tr}
        />
      )}

      {/* DUELLI 4.0: Fantasy Sleeves Selector Modal */}
      {showSleeveModal && (
        <SleeveSelectorModal
          onSelectSleeve={(sleeveId) => {
            setActiveSleeve(sleeveId);
            setActiveSleeveId(sleeveId);
            showFeedback(tr("🎨 Sleeve aggiornata sul tavolo.", "🎨 Sleeve updated on table."), "info");
          }}
          onClose={() => setShowSleeveModal(false)}
          tr={tr}
        />
      )}
      {/* DUELLI 4.2: Automated Fabled Passage & Fetchlands Search Modal */}
      <PassageSearchModal
        isOpen={showPassageSearchModal}
        onClose={() => setShowPassageSearchModal(false)}
        library={view.private_library}
        onSelectLand={(landId) => {
          void send({ type: "resolve_passage", basic_land: landId });
          setShowPassageSearchModal(false);
          showFeedback(
            landId
              ? tr("✓ Terra base cercata e messa sul campo di battaglia!", "✓ Basic land put onto battlefield!")
              : tr("Nessuna terra cercata.", "No land searched."),
            "info"
          );
        }}
        isIt={it}
      />

      {/* DUELLI 5.1: General Decision Prompt Modal (Rhystic Study, Choices, Targets) */}
      {view.pending_decision && (
        <DecisionModal
          decision={view.pending_decision}
          isMyTurnToDecide={view.pending_decision.player === view.me}
          playerName={playerName(view.pending_decision.player) || tr("Giocatore", "Player")}
          onChoose={(choiceId) => {
            void send({
              type: "decision_choice",
              decision_id: view.pending_decision!.id,
              choice: choiceId,
            });
          }}
          tr={tr}
        />
      )}

      {/* DUELLI 5.3: Planeswalker Loyalty Ability Modal (CR 606) */}
      {selectedPlaneswalker && (
        <PlaneswalkerAbilityModal
          card={selectedPlaneswalker}
          view={view}
          localPlayerId={view.me}
          tr={tr}
          onActivate={async (cardId, abilityIndex, target) => {
            const ok = await send({
              type: "activate_loyalty",
              card: cardId,
              ability_index: abilityIndex,
              target,
            });
            if (ok) {
              showFeedback(
                tr(
                  `🛡️ Abilità di fedeltà attivata per ${selectedPlaneswalker.info.name} (CR 606).`,
                  `🛡️ Loyalty ability activated for ${selectedPlaneswalker.info.name} (CR 606).`
                ),
                "info"
              );
              setSelectedPlaneswalker(null);
            }
          }}
          onAdjustLoyalty={(delta) => {
            void send({
              type: "counter",
              cards: [selectedPlaneswalker.id],
              name: "loyalty",
              delta,
            });
            showFeedback(
              tr(
                `🛡️ Segnalini fedeltà di ${selectedPlaneswalker.info.name} modificati di ${delta > 0 ? "+" : ""}${delta}.`,
                `🛡️ Loyalty counters of ${selectedPlaneswalker.info.name} adjusted by ${delta > 0 ? "+" : ""}${delta}.`
              ),
              "info"
            );
          }}
          onClose={() => setSelectedPlaneswalker(null)}
        />
      )}

      {/* DUELLI 5.3: Visual Targeting Arrows & Interactive Crosshair Selection */}
      <TargetingArrowOverlay
        activeArrows={activeArrows}
        targetingSourceId={targetingState?.sourceId}
        arrowType={targetingState?.type || "spell"}
        onSelectTarget={(targetId) => {
          if (targetingState) {
            targetingState.onSelect(targetId);
            setTargetingState(null);
          }
        }}
        onCancelTargeting={() => setTargetingState(null)}
      />
    </div>
  );
}
