import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  FlaskConical,
  FlipHorizontal2,
  FolderOpen,
  Heart,
  Layers,
  Link2,
  Loader2,
  Minus,
  PenLine,
  Plus,
  Redo2,
  RefreshCw,
  RotateCw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { labsApi } from "../../services/labs";
import type { CatalogCard, ForgeProfile } from "../../types/labs";
import type {
  CatalogPrintingOption,
  ScenarioInteractionReport,
  ScenarioLaunchPayload,
  ScenarioLibrarySummary,
  ScenarioObject,
  ScenarioPlayerState,
  ScenarioStackItem,
  ScenarioV1,
  ScenarioValidationReport,
  ScenarioZone,
  SimulationCapabilityReport,
  StackItemKind,
  TurnPhase,
  TurnStep,
} from "../../types/scenario";

interface MultiversoViewProps {
  profiles: ForgeProfile[];
  launchPayload?: ScenarioLaunchPayload | null;
  onDirtyChange?: (dirty: boolean) => void;
  onAnalyzeInGrimorio: (commanders: string[], cardNames: string[]) => void;
}

const MAX_UNDO_HISTORY = 50;

const ZONE_META: { id: ScenarioZone; label: string; shortLabel: string }[] = [
  { id: "battlefield", label: "Battlefield", shortLabel: "Campo" },
  { id: "hand", label: "Mano", shortLabel: "Mano" },
  { id: "graveyard", label: "Cimitero", shortLabel: "Cimit." },
  { id: "exile", label: "Esilio", shortLabel: "Esilio" },
  { id: "library", label: "Grimorio", shortLabel: "Grim." },
  { id: "command", label: "Zona Comando", shortLabel: "Com." },
];

const PHASE_OPTIONS: { id: TurnPhase; label: string }[] = [
  { id: "beginning", label: "Fase Iniziale" },
  { id: "precombat_main", label: "Principale 1" },
  { id: "combat", label: "Combattimento" },
  { id: "postcombat_main", label: "Principale 2" },
  { id: "ending", label: "Fase Finale" },
];

const STEP_OPTIONS: { id: TurnStep; label: string }[] = [
  { id: "untap", label: "STAP (Untap)" },
  { id: "upkeep", label: "Mantenimento" },
  { id: "draw", label: "Acquisizione (Draw)" },
  { id: "main", label: "Principale" },
  { id: "begin_combat", label: "Inizio Combattimento" },
  { id: "declare_attackers", label: "Dichiarazione Attaccanti" },
  { id: "declare_blockers", label: "Dichiarazione Bloccanti" },
  { id: "combat_damage", label: "Danno da Combattimento" },
  { id: "end_combat", label: "Fine Combattimento" },
  { id: "end_step", label: "Sottofase Finale" },
  { id: "cleanup", label: "Pulizia (Cleanup)" },
];

const MANA_COLORS: {
  key: "w" | "u" | "b" | "r" | "g" | "c";
  label: string;
  badgeClass: string;
}[] = [
  { key: "w", label: "W", badgeClass: "border-amber-200/50 bg-amber-100/15 text-amber-100" },
  { key: "u", label: "U", badgeClass: "border-sky-400/50 bg-sky-500/20 text-sky-200" },
  { key: "b", label: "B", badgeClass: "border-purple-400/50 bg-purple-900/40 text-purple-200" },
  { key: "r", label: "R", badgeClass: "border-rose-400/50 bg-rose-500/20 text-rose-200" },
  { key: "g", label: "G", badgeClass: "border-emerald-400/50 bg-emerald-500/20 text-emerald-200" },
  { key: "c", label: "C", badgeClass: "border-slate-500/60 bg-slate-800 text-slate-200" },
];

const COUNTER_PRESETS = ["+1/+1", "-1/-1", "loyalty", "charge", "shield", "lore", "stun", "oil"];

function newUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `obj-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function makeDefaultPlayer(index: number): ScenarioPlayerState {
  const pid = `p${index + 1}`;
  return {
    id: pid,
    name: `Giocatore ${index + 1}`,
    life: 40,
    poison: 0,
    energy: 0,
    experience: 0,
    rad: 0,
    mana_pool: { w: 0, u: 0, b: 0, r: 0, g: 0, c: 0 },
    commanders: [],
    commander_tax: {},
    commander_damage_received: [],
    library_count_override: 99,
    annotated_conditions: [],
  };
}

function makeEmptyScenario(playerCount = 4): ScenarioV1 {
  const clamped = Math.min(4, Math.max(2, playerCount));
  const now = new Date().toISOString();
  const players = Array.from({ length: clamped }, (_, i) => makeDefaultPlayer(i));
  return {
    id: newUuid(),
    schema_version: 1,
    name: `Nuovo Scenario (${clamped} giocatori)`,
    description: "Configurazione libera per studio interazioni e preparativi M5.",
    format: "commander",
    profile_id: "official-bracket-2",
    is_free_configuration: false,
    player_count: clamped,
    active_player_id: "p1",
    priority_player_id: "p1",
    turn_number: 1,
    phase: "precombat_main",
    step: "main",
    players,
    objects: [],
    stack: [],
    annotations: [],
    validation_metadata: {
      last_validated_at: now,
      structural_errors_count: 0,
      regulatory_warnings_count: 0,
      mode: "standard",
    },
    created_at: now,
    updated_at: now,
  };
}

function buildSeededScenario(payload: ScenarioLaunchPayload): ScenarioV1 {
  const base = makeEmptyScenario(2);
  base.name = payload.title?.trim() || "Scenario importato da Laboratori/Mazzi";
  base.description = `Creato a partire da ${payload.sourceLabel ?? "selezione"} (nessuna modifica ai mazzi originali).`;
  base.players[0].name = "Giocatore Locale";
  base.players[1].name = "Avversario";
  base.players[0].commanders = [...payload.commanders];

  const cmdSet = new Set(payload.commanders.map((n) => n.toLowerCase()));
  const objects: ScenarioObject[] = [];
  let handOrder = 0;
  let cmdOrder = 0;
  let libOrder = 0;

  for (const entry of payload.cards) {
    const qty = Math.min(6, Math.max(1, entry.quantity ?? 1));
    const isCmd = Boolean(entry.commander) || cmdSet.has(entry.name.toLowerCase());
    for (let i = 0; i < qty; i++) {
      const zone: ScenarioZone = isCmd
        ? "command"
        : handOrder < 7
          ? "hand"
          : "library";
      const order =
        zone === "command"
          ? cmdOrder++
          : zone === "hand"
            ? handOrder++
            : libOrder++;
      objects.push({
        instance_id: newUuid(),
        card_ref: {
          canonical_key: `name:${entry.name.toLowerCase()}`,
          oracle_id: null,
          scryfall_id: null,
          name: entry.name,
          set_code: null,
          collector_number: null,
          mana_cost: null,
          type_line: isCmd ? "Legendary Creature" : "Card",
          oracle_text: "",
          color_identity: [],
          power: null,
          toughness: null,
          loyalty: null,
          image_small: null,
          image_normal: null,
          legalities: {},
          faces: [],
        },
        display_name: entry.name,
        is_token: false,
        token_characteristics: null,
        is_copy: false,
        copy_of_instance_id: null,
        is_face_down: false,
        face_down_label: null,
        active_face_index: 0,
        owner_id: "p1",
        controller_id: "p1",
        zone,
        zone_order: order,
        tapped: false,
        counters: [],
        marked_damage: 0,
        power_annotation: null,
        toughness_annotation: null,
        loyalty_annotation: null,
        attached_to_instance_id: null,
        summoning_sick: false,
        notes: "",
      });
    }
  }

  for (const cmdName of payload.commanders) {
    const exists = objects.some(
      (o) =>
        o.display_name.toLowerCase() === cmdName.toLowerCase() &&
        o.zone === "command",
    );
    if (!exists) {
      objects.push({
        instance_id: newUuid(),
        card_ref: {
          canonical_key: `name:${cmdName.toLowerCase()}`,
          oracle_id: null,
          scryfall_id: null,
          name: cmdName,
          set_code: null,
          collector_number: null,
          mana_cost: null,
          type_line: "Legendary Creature",
          oracle_text: "",
          color_identity: [],
          power: null,
          toughness: null,
          loyalty: null,
          image_small: null,
          image_normal: null,
          legalities: {},
          faces: [],
        },
        display_name: cmdName,
        is_token: false,
        token_characteristics: null,
        is_copy: false,
        copy_of_instance_id: null,
        is_face_down: false,
        face_down_label: null,
        active_face_index: 0,
        owner_id: "p1",
        controller_id: "p1",
        zone: "command",
        zone_order: cmdOrder++,
        tapped: false,
        counters: [],
        marked_damage: 0,
        power_annotation: null,
        toughness_annotation: null,
        loyalty_annotation: null,
        attached_to_instance_id: null,
        summoning_sick: false,
        notes: "Comandante importato in Zona Comando.",
      });
    }
  }

  base.objects = objects;
  return base;
}

function zoneCountLabel(obj: ScenarioObject): string {
  if (obj.is_face_down) {
    return obj.face_down_label || "Carta a faccia in giù (2/2)";
  }
  const faces = obj.card_ref?.faces ?? [];
  if (faces.length > 0 && faces[obj.active_face_index]) {
    return faces[obj.active_face_index].name;
  }
  return obj.display_name;
}

function effectiveObjectStats(obj: ScenarioObject): string | null {
  if (obj.is_face_down) return "2/2";
  const plus = obj.counters
    .filter((c) => c.kind.toLowerCase() === "+1/+1")
    .reduce((acc, c) => acc + c.amount, 0);
  const minus = obj.counters
    .filter((c) => c.kind.toLowerCase() === "-1/-1")
    .reduce((acc, c) => acc + c.amount, 0);
  const delta = plus - minus;

  const face = obj.card_ref?.faces?.[obj.active_face_index];
  const baseP =
    obj.power_annotation ??
    obj.token_characteristics?.power ??
    face?.power ??
    obj.card_ref?.power;
  const baseT =
    obj.toughness_annotation ??
    obj.token_characteristics?.toughness ??
    face?.toughness ??
    obj.card_ref?.toughness;

  if (baseP != null && baseT != null && baseP !== "" && baseT !== "") {
    const np = Number(baseP);
    const nt = Number(baseT);
    if (Number.isFinite(np) && Number.isFinite(nt) && delta !== 0) {
      return `${np + delta}/${nt + delta} (base ${baseP}/${baseT})`;
    }
    return `${baseP}/${baseT}`;
  }
  const loy = obj.loyalty_annotation ?? face?.loyalty ?? obj.card_ref?.loyalty;
  if (loy) return `Fedeltà ${loy}`;
  return null;
}

type InspectorTab = "object" | "catalog" | "analysis" | "m5";

export function MultiversoView({
  profiles,
  launchPayload,
  onDirtyChange,
  onAnalyzeInGrimorio,
}: MultiversoViewProps) {
  const [scenario, setScenario] = useState<ScenarioV1>(() => makeEmptyScenario(2));
  const [undoStack, setUndoStack] = useState<ScenarioV1[]>([]);
  const [redoStack, setRedoStack] = useState<ScenarioV1[]>([]);
  const [dirty, setDirty] = useState(false);
  const lastLaunchSigRef = useRef<string>("");

  const [focusPlayerId, setFocusPlayerId] = useState<string>("p1");
  const [activeZone, setActiveZone] = useState<ScenarioZone>("battlefield");
  const [showAllPlayersOnBoard, setShowAllPlayersOnBoard] = useState(true);
  const [revealHiddenZones, setRevealHiddenZones] = useState(true);
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("catalog");

  const [validation, setValidation] = useState<ScenarioValidationReport | null>(null);
  const [interactionReport, setInteractionReport] =
    useState<ScenarioInteractionReport | null>(null);
  const [m5Report, setM5Report] = useState<SimulationCapabilityReport | null>(null);
  const [analyzing, setAnalyzing] = useState(false);

  // Library / Preset drawer modal
  const [presets, setPresets] = useState<ScenarioV1[]>([]);
  const [savedList, setSavedList] = useState<ScenarioLibrarySummary[]>([]);
  const [showLibraryModal, setShowLibraryModal] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // Save As / JSON modals / Player modal / Add Stack modal
  const [showSaveAsModal, setShowSaveAsModal] = useState(false);
  const [saveAsName, setSaveAsName] = useState("");
  const [showJsonModal, setShowJsonModal] = useState<"export" | "import" | null>(null);
  const [jsonBuffer, setJsonBuffer] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [editingPlayerId, setEditingPlayerId] = useState<string | null>(null);
  const [showStackModal, setShowStackModal] = useState(false);

  // Card search & Token builder state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<CatalogCard[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedCatalogCard, setSelectedCatalogCard] = useState<CatalogCard | null>(null);
  const [printingOptions, setPrintingOptions] = useState<CatalogPrintingOption[]>([]);
  const [selectedPrintingIdx, setSelectedPrintingIdx] = useState(0);
  const [addTargetPlayerId, setAddTargetPlayerId] = useState("p1");
  const [addTargetZone, setAddTargetZone] = useState<ScenarioZone>("battlefield");

  // Token builder
  const [tokenName, setTokenName] = useState("Goblin");
  const [tokenTypes, setTokenTypes] = useState("Creature");
  const [tokenSubtypes, setTokenSubtypes] = useState("Goblin");
  const [tokenPower, setTokenPower] = useState("1");
  const [tokenToughness, setTokenToughness] = useState("1");
  const [tokenColors, setTokenColors] = useState<string[]>(["R"]);
  const [tokenText, setTokenText] = useState("");

  // Object custom counter input
  const [counterKindInput, setCounterKindInput] = useState("+1/+1");
  const [counterAmtInput, setCounterAmtInput] = useState(1);

  // Stack composer form
  const [stackKind, setStackKind] = useState<StackItemKind>("triggered_ability");
  const [stackSourceName, setStackSourceName] = useState("");
  const [stackControllerId, setStackControllerId] = useState("p1");
  const [stackText, setStackText] = useState("");
  const [stackTargetLabel, setStackTargetLabel] = useState("");
  const [stackTargetObjectId, setStackTargetObjectId] = useState("");

  const [statusBanner, setStatusBanner] = useState<{
    tone: "ok" | "warn" | "err";
    text: string;
  } | null>(null);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const refreshLibrary = useCallback(async () => {
    try {
      const [presetItems, userItems] = await Promise.all([
        labsApi.scenarioPresets(),
        labsApi.scenarioList(),
      ]);
      setPresets(presetItems);
      setSavedList(userItems);
    } catch {
      // ignore initial offline load error
    }
  }, []);

  useEffect(() => {
    void refreshLibrary();
  }, [refreshLibrary]);

  // Seed incoming launch payload (from Grimorio / Forgia / Mazzi)
  useEffect(() => {
    if (!launchPayload) return;
    const sig = JSON.stringify(launchPayload);
    if (sig === lastLaunchSigRef.current) return;
    lastLaunchSigRef.current = sig;
    const seeded = buildSeededScenario(launchPayload);
    setScenario(seeded);
    setUndoStack([]);
    setRedoStack([]);
    setDirty(true);
    setFocusPlayerId("p1");
    setActiveZone(seeded.objects.some((o) => o.zone === "command") ? "command" : "hand");
    setSelectedObjectId(seeded.objects[0]?.instance_id ?? null);
    setStatusBanner({
      tone: "ok",
      text: `Scenario preparato da ${launchPayload.sourceLabel ?? "importazione"} (${seeded.objects.length} carte). I mazzi originali restano intatti.`,
    });
  }, [launchPayload]);

  // Validate continuously on scenario changes (pure fast local Rust validator)
  useEffect(() => {
    let cancelled = false;
    void labsApi
      .scenarioValidate(scenario)
      .then((rep) => {
        if (!cancelled) setValidation(rep);
      })
      .catch(() => {
        // fallback silently
      });
    return () => {
      cancelled = true;
    };
  }, [scenario]);

  // Ensure focusPlayerId stays valid if playerCount drops
  useEffect(() => {
    if (!scenario.players.some((p) => p.id === focusPlayerId)) {
      setFocusPlayerId(scenario.players[0]?.id ?? "p1");
    }
    if (!scenario.players.some((p) => p.id === addTargetPlayerId)) {
      setAddTargetPlayerId(scenario.players[0]?.id ?? "p1");
    }
    if (!scenario.players.some((p) => p.id === stackControllerId)) {
      setStackControllerId(scenario.players[0]?.id ?? "p1");
    }
  }, [scenario.players, focusPlayerId, addTargetPlayerId, stackControllerId]);

  const applyMutation = useCallback(
    (updater: (prev: ScenarioV1) => ScenarioV1) => {
      setScenario((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        setUndoStack((hist) => [...hist.slice(-(MAX_UNDO_HISTORY - 1)), prev]);
        setRedoStack([]);
        setDirty(true);
        return {
          ...next,
          updated_at: new Date().toISOString(),
        };
      });
    },
    [],
  );

  const handleUndo = useCallback(() => {
    setUndoStack((hist) => {
      if (hist.length === 0) return hist;
      const previous = hist[hist.length - 1];
      setScenario((curr) => {
        setRedoStack((r) => [...r.slice(-(MAX_UNDO_HISTORY - 1)), curr]);
        return previous;
      });
      setDirty(true);
      return hist.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((hist) => {
      if (hist.length === 0) return hist;
      const restored = hist[hist.length - 1];
      setScenario((curr) => {
        setUndoStack((u) => [...u.slice(-(MAX_UNDO_HISTORY - 1)), curr]);
        return restored;
      });
      setDirty(true);
      return hist.slice(0, -1);
    });
  }, []);

  const replaceLoadedScenario = useCallback((loaded: ScenarioV1, msg?: string) => {
    setScenario(loaded);
    setUndoStack([]);
    setRedoStack([]);
    setDirty(false);
    setFocusPlayerId(loaded.players[0]?.id ?? "p1");
    setSelectedObjectId(loaded.objects[0]?.instance_id ?? null);
    setInteractionReport(null);
    setM5Report(null);
    if (msg) {
      setStatusBanner({ tone: "ok", text: msg });
    }
  }, []);

  // Offline card search (debounced, never calls Scryfall on keypress)
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      return;
    }
    let cancelled = false;
    const handle = window.setTimeout(() => {
      setSearching(true);
      void labsApi
        .searchCatalog(q, null, 20)
        .then((rows) => {
          if (!cancelled) setSearchResults(rows);
        })
        .catch(() => {
          if (!cancelled) setSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [searchQuery]);

  const handlePickCatalogCard = async (card: CatalogCard) => {
    setSelectedCatalogCard(card);
    setSelectedPrintingIdx(0);
    try {
      const opts = await labsApi.listCardPrintingsOffline(card.name, card.oracle_id, 20);
      setPrintingOptions(opts);
    } catch {
      setPrintingOptions([]);
    }
  };

  const addCatalogCardToScenario = (card: CatalogCard, zone: ScenarioZone) => {
    const printing = printingOptions[selectedPrintingIdx];
    const objId = newUuid();
    const order = scenario.objects.filter(
      (o) => o.zone === zone && (zone === "stack" || o.controller_id === addTargetPlayerId),
    ).length;

    const newObj: ScenarioObject = {
      instance_id: objId,
      card_ref: {
        canonical_key: card.canonical_key,
        oracle_id: card.oracle_id ?? null,
        scryfall_id: printing?.scryfall_id ?? card.scryfall_id ?? null,
        name: card.name,
        set_code: printing?.set_code ?? card.set_code ?? null,
        collector_number: printing?.collector_number ?? card.collector_number ?? null,
        mana_cost: card.mana_cost ?? null,
        type_line: card.type_line,
        oracle_text: card.oracle_text,
        color_identity: card.color_identity,
        power: card.power ?? null,
        toughness: card.toughness ?? null,
        loyalty: card.loyalty ?? null,
        image_small: printing?.image_small ?? card.image_small ?? null,
        image_normal: printing?.image_normal ?? card.image_normal ?? null,
        legalities: card.legalities,
        faces: card.faces.map((f) => ({
          name: f.name,
          printed_name: f.printed_name ?? null,
          mana_cost: f.mana_cost ?? null,
          type_line: f.type_line ?? null,
          oracle_text: f.oracle_text ?? null,
          colors: f.colors,
          image_small: f.image_small ?? null,
          image_normal: f.image_normal ?? null,
          power: f.power ?? null,
          toughness: f.toughness ?? null,
          loyalty: f.loyalty ?? null,
        })),
      },
      display_name: card.name,
      is_token: false,
      token_characteristics: null,
      is_copy: false,
      copy_of_instance_id: null,
      is_face_down: false,
      face_down_label: null,
      active_face_index: 0,
      owner_id: addTargetPlayerId,
      controller_id: addTargetPlayerId,
      zone,
      zone_order: order,
      tapped: false,
      counters: [],
      marked_damage: 0,
      power_annotation: null,
      toughness_annotation: null,
      loyalty_annotation: null,
      attached_to_instance_id: null,
      summoning_sick: zone === "battlefield" && card.type_line.toLowerCase().includes("creature"),
      notes: "",
    };

    applyMutation((prev) => {
      const nextStack = [...prev.stack];
      if (zone === "stack") {
        nextStack.push({
          stack_item_id: newUuid(),
          object_instance_id: objId,
          kind: "spell",
          source_name: card.name,
          controller_id: addTargetPlayerId,
          text: card.oracle_text,
          targets: [],
          notes: "Aggiunta manualmente alla Pila.",
        });
      }
      return {
        ...prev,
        objects: [...prev.objects, newObj],
        stack: nextStack,
      };
    });

    setSelectedObjectId(objId);
    if (zone !== "stack") {
      setFocusPlayerId(addTargetPlayerId);
      setActiveZone(zone);
    }
    setStatusBanner({
      tone: "ok",
      text: `Aggiunto '${card.name}' in ${zone.toUpperCase()} (ID oggetto distinto).`,
    });
  };

  const handleCreateToken = () => {
    const cleanName = tokenName.trim() || "Pedina";
    const objId = newUuid();
    const tokenObj: ScenarioObject = {
      instance_id: objId,
      card_ref: null,
      display_name: cleanName,
      is_token: true,
      token_characteristics: {
        types: tokenTypes.trim() || "Creature",
        subtypes: tokenSubtypes.trim(),
        colors: tokenColors,
        power: tokenTypes.toLowerCase().includes("creature") ? tokenPower.trim() || "1" : null,
        toughness: tokenTypes.toLowerCase().includes("creature")
          ? tokenToughness.trim() || "1"
          : null,
        keywords_and_text: tokenText.trim(),
      },
      is_copy: false,
      copy_of_instance_id: null,
      is_face_down: false,
      face_down_label: null,
      active_face_index: 0,
      owner_id: addTargetPlayerId,
      controller_id: addTargetPlayerId,
      zone: "battlefield",
      zone_order: scenario.objects.filter((o) => o.zone === "battlefield").length,
      tapped: false,
      counters: [],
      marked_damage: 0,
      power_annotation: null,
      toughness_annotation: null,
      loyalty_annotation: null,
      attached_to_instance_id: null,
      summoning_sick: tokenTypes.toLowerCase().includes("creature"),
      notes: "Pedina creata manualmente nello scenario.",
    };

    applyMutation((prev) => ({
      ...prev,
      objects: [...prev.objects, tokenObj],
    }));
    setSelectedObjectId(objId);
    setFocusPlayerId(addTargetPlayerId);
    setActiveZone("battlefield");
    setInspectorTab("object");
    setStatusBanner({ tone: "ok", text: `Pedina '${cleanName}' creata sul Battlefield.` });
  };

  const selectedObject = useMemo(
    () => scenario.objects.find((o) => o.instance_id === selectedObjectId) ?? null,
    [scenario.objects, selectedObjectId],
  );

  const updateSelectedObject = (mutator: (obj: ScenarioObject) => ScenarioObject) => {
    if (!selectedObjectId) return;
    applyMutation((prev) => ({
      ...prev,
      objects: prev.objects.map((o) => (o.instance_id === selectedObjectId ? mutator(o) : o)),
    }));
  };

  const moveObjectToZone = (objId: string, nextZone: ScenarioZone) => {
    applyMutation((prev) => {
      const targetObj = prev.objects.find((o) => o.instance_id === objId);
      if (!targetObj) return prev;
      const wasStack = targetObj.zone === "stack";
      let nextStack = prev.stack;

      if (wasStack && nextZone !== "stack") {
        nextStack = prev.stack.filter((s) => s.object_instance_id !== objId);
      } else if (!wasStack && nextZone === "stack") {
        nextStack = [
          ...prev.stack,
          {
            stack_item_id: newUuid(),
            object_instance_id: objId,
            kind: "spell",
            source_name: targetObj.display_name,
            controller_id: targetObj.controller_id,
            text: targetObj.card_ref?.oracle_text ?? "",
            targets: [],
            notes: "Spostata manualmente sulla Pila.",
          },
        ];
      }

      return {
        ...prev,
        objects: prev.objects.map((o) => {
          if (o.instance_id === objId) {
            return {
              ...o,
              zone: nextZone,
              tapped: nextZone === "battlefield" ? o.tapped : false,
              attached_to_instance_id:
                nextZone === "battlefield" ? o.attached_to_instance_id : null,
            };
          }
          // Clear attachments pointing to an object that left battlefield
          if (nextZone !== "battlefield" && o.attached_to_instance_id === objId) {
            return { ...o, attached_to_instance_id: null };
          }
          return o;
        }),
        stack: nextStack,
      };
    });
  };

  const duplicateObject = (src: ScenarioObject) => {
    const newId = newUuid();
    const copyObj: ScenarioObject = {
      ...src,
      instance_id: newId,
      is_copy: true,
      copy_of_instance_id: src.instance_id,
      attached_to_instance_id: null,
      zone_order: src.zone_order + 1,
      notes: src.notes ? `${src.notes} (Copia)` : "Oggetto duplicato nello scenario.",
    };
    applyMutation((prev) => {
      const nextStack =
        src.zone === "stack"
          ? [
              ...prev.stack,
              {
                stack_item_id: newUuid(),
                object_instance_id: newId,
                kind: "spell" as StackItemKind,
                source_name: `${src.display_name} (Copia)`,
                controller_id: src.controller_id,
                text: src.card_ref?.oracle_text ?? "",
                targets: [],
                notes: "Copia in pila",
              },
            ]
          : prev.stack;
      return {
        ...prev,
        objects: [...prev.objects, copyObj],
        stack: nextStack,
      };
    });
    setSelectedObjectId(newId);
    setStatusBanner({
      tone: "ok",
      text: `Creata copia indipendente di '${src.display_name}'.`,
    });
  };

  const removeObject = (objId: string) => {
    applyMutation((prev) => ({
      ...prev,
      objects: prev.objects
        .filter((o) => o.instance_id !== objId)
        .map((o) =>
          o.attached_to_instance_id === objId ? { ...o, attached_to_instance_id: null } : o,
        ),
      stack: prev.stack.filter((s) => s.object_instance_id !== objId),
    }));
    if (selectedObjectId === objId) {
      setSelectedObjectId(null);
    }
  };

  const reorderZoneObject = (objId: string, dir: -1 | 1) => {
    applyMutation((prev) => {
      const target = prev.objects.find((o) => o.instance_id === objId);
      if (!target) return prev;
      const peers = prev.objects
        .filter((o) => o.zone === target.zone && o.owner_id === target.owner_id)
        .sort((a, b) => a.zone_order - b.zone_order);
      const idx = peers.findIndex((o) => o.instance_id === objId);
      const swapIdx = idx + dir;
      if (idx < 0 || swapIdx < 0 || swapIdx >= peers.length) return prev;
      const aId = peers[idx].instance_id;
      const bId = peers[swapIdx].instance_id;
      return {
        ...prev,
        objects: prev.objects.map((o) => {
          if (o.instance_id === aId) return { ...o, zone_order: swapIdx };
          if (o.instance_id === bId) return { ...o, zone_order: idx };
          return o;
        }),
      };
    });
  };

  const moveStackItem = (stackId: string, dir: -1 | 1) => {
    applyMutation((prev) => {
      const idx = prev.stack.findIndex((s) => s.stack_item_id === stackId);
      const swapIdx = idx + dir;
      if (idx < 0 || swapIdx < 0 || swapIdx >= prev.stack.length) return prev;
      const next = [...prev.stack];
      [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
      return { ...prev, stack: next };
    });
  };

  const handleAddManualStackItem = () => {
    const source = stackSourceName.trim() || "Abilità / Magia manuale";
    const tgtObj = scenario.objects.find((o) => o.instance_id === stackTargetObjectId);
    const targets =
      tgtObj != null
        ? [
            {
              target_kind: "object",
              target_id: tgtObj.instance_id,
              label: tgtObj.display_name,
            },
          ]
        : stackTargetLabel.trim()
          ? [{ target_kind: "text", target_id: null, label: stackTargetLabel.trim() }]
          : [];
    const newItem: ScenarioStackItem = {
      stack_item_id: newUuid(),
      object_instance_id: null,
      kind: stackKind,
      source_name: source,
      controller_id: stackControllerId,
      text: stackText.trim(),
      targets,
      notes: "Elemento inserito manualmente in Pila (non simulato).",
    };
    applyMutation((prev) => ({
      ...prev,
      stack: [...prev.stack, newItem],
    }));
    setShowStackModal(false);
    setStackSourceName("");
    setStackText("");
    setStackTargetLabel("");
    setStackTargetObjectId("");
  };

  const handleSetPlayerCount = (count: number) => {
    const clamped = Math.min(4, Math.max(2, count));
    applyMutation((prev) => {
      if (prev.player_count === clamped) return prev;
      let nextPlayers = [...prev.players];
      if (nextPlayers.length < clamped) {
        while (nextPlayers.length < clamped) {
          nextPlayers.push(makeDefaultPlayer(nextPlayers.length));
        }
      } else {
        nextPlayers = nextPlayers.slice(0, clamped);
      }
      const validIds = new Set(nextPlayers.map((p) => p.id));
      const fallbackId = nextPlayers[0].id;
      const activeId = validIds.has(prev.active_player_id)
        ? prev.active_player_id
        : fallbackId;
      const prioId = validIds.has(prev.priority_player_id)
        ? prev.priority_player_id
        : fallbackId;
      return {
        ...prev,
        player_count: clamped,
        players: nextPlayers,
        active_player_id: activeId,
        priority_player_id: prioId,
        objects: prev.objects
          .filter((o) => validIds.has(o.owner_id) && validIds.has(o.controller_id))
          .map((o) => o),
        stack: prev.stack.filter((s) => validIds.has(s.controller_id)),
      };
    });
  };

  const handleSave = async (overrideName?: string) => {
    try {
      const payload: ScenarioV1 = overrideName
        ? { ...scenario, id: newUuid(), name: overrideName.trim() }
        : scenario;
      const saved = await labsApi.scenarioSave(payload);
      setScenario(saved.scenario);
      setDirty(false);
      await refreshLibrary();
      setStatusBanner({
        tone: "ok",
        text: `Scenario '${saved.scenario.name}' salvato in SQLite (lab_scenarios).`,
      });
    } catch (e) {
      setStatusBanner({ tone: "err", text: String(e) });
    }
  };

  const handleExportJson = async () => {
    try {
      const txt = await labsApi.scenarioExportJson(scenario);
      setJsonBuffer(txt);
      setJsonError(null);
      setShowJsonModal("export");
    } catch (e) {
      setStatusBanner({ tone: "err", text: String(e) });
    }
  };

  const handleImportJson = async () => {
    try {
      const [imported, report] = await labsApi.scenarioImportJson(jsonBuffer);
      replaceLoadedScenario(
        imported,
        report.is_structurally_valid
          ? `Scenario '${imported.name}' importato con successo.`
          : `Scenario '${imported.name}' importato con ${report.structural_errors.length} errori strutturali da correggere.`,
      );
      setValidation(report);
      setDirty(true);
      setShowJsonModal(null);
      setJsonError(null);
    } catch (e) {
      setJsonError(String(e));
    }
  };

  const handleRunAnalysis = async (specificIds?: string[]) => {
    setAnalyzing(true);
    setInspectorTab("analysis");
    try {
      const targetIds =
        specificIds ?? (selectedObjectId ? [selectedObjectId] : []);
      const report = await labsApi.scenarioAnalyzeInteractions({
        scenario,
        selected_instance_ids: targetIds,
        offline_only: true,
      });
      setInteractionReport(report);
    } catch (e) {
      setStatusBanner({ tone: "err", text: String(e) });
    } finally {
      setAnalyzing(false);
    }
  };

  const handleInspectM5 = async () => {
    setInspectorTab("m5");
    try {
      const cap = await labsApi.scenarioInspectM5Readiness(scenario);
      setM5Report(cap);
    } catch (e) {
      setStatusBanner({ tone: "err", text: String(e) });
    }
  };

  const visibleZoneObjects = useMemo(() => {
    return scenario.objects
      .filter((o) => o.zone === activeZone)
      .filter((o) => {
        if (activeZone === "battlefield" && showAllPlayersOnBoard) return true;
        return activeZone === "battlefield"
          ? o.controller_id === focusPlayerId
          : o.owner_id === focusPlayerId;
      })
      .sort((a, b) => a.zone_order - b.zone_order);
  }, [scenario.objects, activeZone, showAllPlayersOnBoard, focusPlayerId]);

  const battlefieldAttachmentsMap = useMemo(() => {
    const map = new Map<string, ScenarioObject[]>();
    for (const o of scenario.objects) {
      if (o.zone === "battlefield" && o.attached_to_instance_id) {
        const curr = map.get(o.attached_to_instance_id) ?? [];
        curr.push(o);
        map.set(o.attached_to_instance_id, curr);
      }
    }
    return map;
  }, [scenario.objects]);

  const editingPlayer = useMemo(
    () => scenario.players.find((p) => p.id === editingPlayerId) ?? null,
    [scenario.players, editingPlayerId],
  );

  const playerName = (id: string) =>
    scenario.players.find((p) => p.id === id)?.name ?? id;

  const isPrivateZone = activeZone === "hand" || activeZone === "library";

  return (
    <div className="space-y-4 min-w-0" data-multiverso-root="true">
      {/* Top Bar: Identity, Mode Clarification, Primary Actions & Undo/Redo */}
      <section className="rounded-xl border border-amber-500/35 bg-slate-950/90 p-4 space-y-3 shadow-lg">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-[240px] flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                aria-label="Nome scenario"
                data-multiverso-scenario-name="true"
                value={scenario.name}
                onChange={(e) =>
                  applyMutation((prev) => ({ ...prev, name: e.target.value }))
                }
                className="min-w-[220px] flex-1 max-w-md rounded-lg border border-amber-500/40 bg-slate-900/90 px-3 py-1.5 text-sm font-semibold text-amber-100 outline-none focus:border-amber-400"
              />
              <select
                aria-label="Formato scenario"
                value={scenario.format}
                onChange={(e) =>
                  applyMutation((prev) => ({ ...prev, format: e.target.value }))
                }
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="commander">Commander</option>
                <option value="standard">Standard</option>
                <option value="modern">Modern</option>
                <option value="pauper">Pauper</option>
                <option value="custom">Personalizzato</option>
              </select>
              <select
                aria-label="Profilo regole"
                value={scenario.profile_id ?? ""}
                onChange={(e) =>
                  applyMutation((prev) => ({
                    ...prev,
                    profile_id: e.target.value || null,
                  }))
                }
                className="max-w-[210px] rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="">Nessun profilo specifico</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span
                className="inline-flex items-center gap-1 rounded-md border border-sky-400/50 bg-sky-500/15 px-2 py-0.5 font-semibold text-sky-200"
                title="In M4 l'editor costruisce e valida stati statici; non simula automaticamente le regole di Magic."
              >
                <FlaskConical className="h-3.5 w-3.5" />
                EDITOR STATICO · NON SIMULATO (M4)
              </span>

              {validation && (
                <>
                  <button
                    type="button"
                    onClick={() => setInspectorTab("analysis")}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium ${
                      validation.structural_errors.length > 0
                        ? "border-rose-500/60 bg-rose-950/50 text-rose-200"
                        : validation.regulatory_warnings.length > 0
                          ? "border-amber-400/60 bg-amber-950/40 text-amber-200"
                          : "border-emerald-500/50 bg-emerald-950/40 text-emerald-200"
                    }`}
                  >
                    {validation.structural_errors.length > 0 ? (
                      <ShieldAlert className="h-3.5 w-3.5" />
                    ) : (
                      <ShieldCheck className="h-3.5 w-3.5" />
                    )}
                    {validation.structural_errors.length} Errori Strutturali ·{" "}
                    {validation.regulatory_warnings.length} Avvisi Regolamentari
                  </button>

                  {scenario.is_free_configuration && (
                    <span className="rounded-md border border-indigo-400/50 bg-indigo-500/15 px-2 py-0.5 text-indigo-200">
                      Configurazione Libera
                    </span>
                  )}
                </>
              )}

              {dirty && (
                <span className="rounded-md border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 text-amber-200">
                  Modifiche non salvate
                </span>
              )}
            </div>
          </div>

          {/* Primary Scenario Controls */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              data-multiverso-action="library"
              onClick={() => {
                void refreshLibrary();
                setShowLibraryModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/15 px-2.5 py-1.5 font-medium text-amber-100 hover:bg-amber-500/25"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Libreria &amp; Preset
            </button>

            <button
              type="button"
              data-multiverso-action="new"
              onClick={() => {
                if (
                  dirty &&
                  !window.confirm("Creare un nuovo scenario vuoto perdendo le modifiche non salvate?")
                ) {
                  return;
                }
                replaceLoadedScenario(
                  makeEmptyScenario(scenario.player_count),
                  "Nuovo scenario vuoto creato.",
                );
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200 hover:bg-slate-800"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              Nuovo
            </button>

            <button
              type="button"
              data-multiverso-action="undo"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
              title="Annulla ultima modifica"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-slate-200 hover:bg-slate-800 disabled:opacity-40"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Annulla ({undoStack.length})
            </button>

            <button
              type="button"
              data-multiverso-action="redo"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
              title="Ripeti modifica annullata"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-slate-200 hover:bg-slate-800 disabled:opacity-40"
            >
              <Redo2 className="h-3.5 w-3.5" />
              Ripeti ({redoStack.length})
            </button>

            <button
              type="button"
              data-multiverso-action="save"
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/55 bg-emerald-500/20 px-2.5 py-1.5 font-semibold text-emerald-100 hover:bg-emerald-500/30"
            >
              <Save className="h-3.5 w-3.5" />
              Salva
            </button>

            <button
              type="button"
              data-multiverso-action="save-as"
              onClick={() => {
                setSaveAsName(`${scenario.name} (Copia)`);
                setShowSaveAsModal(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200 hover:bg-slate-800"
            >
              <Copy className="h-3.5 w-3.5" />
              Salva con nome
            </button>

            <button
              type="button"
              data-multiverso-action="export-json"
              onClick={() => void handleExportJson()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-slate-200 hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              Esporta
            </button>

            <button
              type="button"
              data-multiverso-action="import-json"
              onClick={() => {
                setJsonBuffer("");
                setJsonError(null);
                setShowJsonModal("import");
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-slate-200 hover:bg-slate-800"
            >
              <Upload className="h-3.5 w-3.5" />
              Importa
            </button>

            <button
              type="button"
              data-multiverso-action="send-to-grimorio"
              onClick={() => {
                const cards = Array.from(
                  new Set(
                    scenario.objects
                      .filter((o) => !o.is_token && !o.is_face_down && o.card_ref?.name)
                      .map((o) => o.card_ref!.name),
                  ),
                );
                const cmds = scenario.players.flatMap((p) => p.commanders);
                onAnalyzeInGrimorio(cmds, cards);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-400/55 bg-indigo-500/20 px-2.5 py-1.5 font-medium text-indigo-100 hover:bg-indigo-500/30"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Analizza nel Grimorio
            </button>
          </div>
        </div>

        {/* Turn, Phase, Step, Active & Priority Player + Free Config Toggle */}
        <div className="flex flex-wrap items-center gap-2.5 border-t border-slate-800/80 pt-2.5 text-xs text-slate-300">
          <label className="inline-flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5 text-amber-300" />
            <span>Giocatori:</span>
            <select
              aria-label="Numero giocatori"
              data-multiverso-player-count="true"
              value={scenario.player_count}
              onChange={(e) => handleSetPlayerCount(Number(e.target.value))}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
            >
              <option value={2}>2</option>
              <option value={3}>3</option>
              <option value={4}>4</option>
            </select>
          </label>

          <label className="inline-flex items-center gap-1.5">
            <span>Turno:</span>
            <input
              type="number"
              min={1}
              max={999}
              value={scenario.turn_number}
              onChange={(e) =>
                applyMutation((prev) => ({
                  ...prev,
                  turn_number: Math.max(1, Number(e.target.value) || 1),
                }))
              }
              className="w-16 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-center font-mono text-amber-200"
            />
          </label>

          <label className="inline-flex items-center gap-1.5">
            <span>Fase:</span>
            <select
              value={scenario.phase}
              onChange={(e) =>
                applyMutation((prev) => ({
                  ...prev,
                  phase: e.target.value as TurnPhase,
                }))
              }
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
            >
              {PHASE_OPTIONS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>

          <label className="inline-flex items-center gap-1.5">
            <span>Sottofase:</span>
            <select
              value={scenario.step}
              onChange={(e) =>
                applyMutation((prev) => ({
                  ...prev,
                  step: e.target.value as TurnStep,
                }))
              }
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
            >
              {STEP_OPTIONS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>

          <label className="inline-flex items-center gap-1.5">
            <span>Attivo:</span>
            <select
              value={scenario.active_player_id}
              onChange={(e) =>
                applyMutation((prev) => ({ ...prev, active_player_id: e.target.value }))
              }
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-amber-100"
            >
              {scenario.players.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>

          <label className="inline-flex items-center gap-1.5">
            <span>Priorità:</span>
            <select
              value={scenario.priority_player_id}
              onChange={(e) =>
                applyMutation((prev) => ({
                  ...prev,
                  priority_player_id: e.target.value,
                }))
              }
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-sky-100"
            >
              {scenario.players.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>

          <label
            className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-indigo-500/40 bg-indigo-950/35 px-2 py-1 text-indigo-100"
            title="Permette situazioni regolamentari sperimentali senza blocchi."
          >
            <input
              type="checkbox"
              checked={scenario.is_free_configuration}
              onChange={(e) =>
                applyMutation((prev) => ({
                  ...prev,
                  is_free_configuration: e.target.checked,
                }))
              }
            />
            Configurazione libera
          </label>
        </div>
      </section>

      {statusBanner && (
        <div
          role="status"
          className={`flex items-center justify-between gap-2 rounded-xl border px-4 py-2 text-xs ${
            statusBanner.tone === "err"
              ? "border-rose-500/60 bg-rose-950/45 text-rose-100"
              : statusBanner.tone === "warn"
                ? "border-amber-500/50 bg-amber-950/35 text-amber-100"
                : "border-emerald-500/45 bg-emerald-950/35 text-emerald-100"
          }`}
        >
          <span>{statusBanner.text}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-slate-300 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Players Strip (2-4 responsive cards) */}
      <section
        aria-label="Pannello giocatori"
        className={`grid gap-3 ${
          scenario.players.length <= 2
            ? "grid-cols-1 md:grid-cols-2"
            : scenario.players.length === 3
              ? "grid-cols-1 md:grid-cols-3"
              : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4"
        }`}
      >
        {scenario.players.map((p) => {
          const isFocus = p.id === focusPlayerId;
          const isActive = p.id === scenario.active_player_id;
          const hasPrio = p.id === scenario.priority_player_id;
          const totalMana =
            p.mana_pool.w +
            p.mana_pool.u +
            p.mana_pool.b +
            p.mana_pool.r +
            p.mana_pool.g +
            p.mana_pool.c;
          const bfCount = scenario.objects.filter(
            (o) => o.zone === "battlefield" && o.controller_id === p.id,
          ).length;
          const handCount = scenario.objects.filter(
            (o) => o.zone === "hand" && o.owner_id === p.id,
          ).length;
          const libObjects = scenario.objects.filter(
            (o) => o.zone === "library" && o.owner_id === p.id,
          ).length;
          const libDisplay =
            p.library_count_override != null ? p.library_count_override : libObjects;

          return (
            <article
              key={p.id}
              data-multiverso-player={p.id}
              onClick={() => setFocusPlayerId(p.id)}
              className={`cursor-pointer rounded-xl border p-3 transition space-y-2 ${
                isFocus
                  ? "border-amber-400/75 bg-gradient-to-b from-slate-900/95 to-slate-950/95 shadow-md"
                  : "border-slate-800 bg-slate-950/80 hover:border-slate-700"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-amber-100">{p.name}</div>
                  <div className="mt-0.5 flex flex-wrap gap-1 text-[10px]">
                    {isActive && (
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-200">
                        ATTIVO
                      </span>
                    )}
                    {hasPrio && (
                      <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-sky-200">
                        PRIORITÀ
                      </span>
                    )}
                    {isFocus && (
                      <span className="rounded bg-indigo-500/25 px-1.5 py-0.5 text-indigo-200">
                        FOCUS
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  data-multiverso-edit-player={p.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingPlayerId(p.id);
                  }}
                  title="Modifica stato completo giocatore"
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:border-amber-400/50 inline-flex items-center gap-1"
                >
                  <PenLine className="h-3 w-3" />
                  Stato
                </button>
              </div>

              {/* Life quick control & counters */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/80 px-2 py-1"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Heart className="h-3.5 w-3.5 text-rose-400" />
                  <button
                    type="button"
                    aria-label={`Riduci vita ${p.name}`}
                    onClick={() =>
                      applyMutation((prev) => ({
                        ...prev,
                        players: prev.players.map((x) =>
                          x.id === p.id ? { ...x, life: x.life - 1 } : x,
                        ),
                      }))
                    }
                    className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200 hover:bg-slate-700"
                  >
                    -1
                  </button>
                  <span className="min-w-[2.2ch] text-center font-mono text-sm font-bold text-slate-100">
                    {p.life}
                  </span>
                  <button
                    type="button"
                    aria-label={`Aumenta vita ${p.name}`}
                    onClick={() =>
                      applyMutation((prev) => ({
                        ...prev,
                        players: prev.players.map((x) =>
                          x.id === p.id ? { ...x, life: x.life + 1 } : x,
                        ),
                      }))
                    }
                    className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200 hover:bg-slate-700"
                  >
                    +1
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-300">
                  <span className="rounded bg-slate-900 px-1.5 py-0.5 border border-slate-800">
                    Veleno: <b className="text-emerald-300">{p.poison}</b>
                  </span>
                  <span className="rounded bg-slate-900 px-1.5 py-0.5 border border-slate-800">
                    Energia: <b className="text-sky-300">{p.energy}</b>
                  </span>
                  <span className="rounded bg-slate-900 px-1.5 py-0.5 border border-slate-800">
                    Mana: <b className="text-amber-200">{totalMana}</b>
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                <span>Campo: {bfCount}</span>
                <span>Mano: {handCount}</span>
                <span>Grimorio: {libDisplay}</span>
                {p.commander_damage_received.length > 0 && (
                  <span className="text-amber-200">
                    Danni Com.:{" "}
                    {p.commander_damage_received
                      .map((d) => `${d.commander_name.split(",")[0]} ${d.damage}`)
                      .join(" · ")}
                  </span>
                )}
              </div>
            </article>
          );
        })}
      </section>

      {/* Main Split: Central Visual Table + Stack (left) | Tabbed Inspector (right) */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(340px,1fr)] items-start">
        {/* LEFT COLUMN: Zone Visual Table + Shared Stack */}
        <div className="space-y-4 min-w-0">
          <section className="rounded-xl border border-slate-800 bg-slate-950/85 p-4 space-y-3">
            {/* Zone Selector Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Zone scenario">
                {ZONE_META.map((z) => {
                  const count = scenario.objects.filter((o) => {
                    if (o.zone !== z.id) return false;
                    if (z.id === "battlefield" && showAllPlayersOnBoard) return true;
                    return z.id === "battlefield"
                      ? o.controller_id === focusPlayerId
                      : o.owner_id === focusPlayerId;
                  }).length;
                  const active = activeZone === z.id;
                  return (
                    <button
                      key={z.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-multiverso-zone-tab={z.id}
                      onClick={() => setActiveZone(z.id)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                        active
                          ? "border-amber-400/70 bg-amber-500/20 text-amber-100"
                          : "border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700"
                      }`}
                    >
                      {z.label} ({count})
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {activeZone === "battlefield" && (
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-300">
                    <input
                      type="checkbox"
                      checked={showAllPlayersOnBoard}
                      onChange={(e) => setShowAllPlayersOnBoard(e.target.checked)}
                    />
                    Mostra tutti i controllori
                  </label>
                )}
                {isPrivateZone && (
                  <button
                    type="button"
                    data-multiverso-action="toggle-hidden-zone"
                    onClick={() => setRevealHiddenZones((v) => !v)}
                    className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200 hover:bg-slate-800"
                  >
                    {revealHiddenZones ? (
                      <>
                        <EyeOff className="h-3.5 w-3.5" /> Oscura zona privata
                      </>
                    ) : (
                      <>
                        <Eye className="h-3.5 w-3.5" /> Rivela zona privata
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Private Hidden Overlay if toggled off */}
            {isPrivateZone && !revealHiddenZones ? (
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-center text-xs text-slate-300 space-y-2">
                <EyeOff className="mx-auto h-6 w-6 text-slate-400" />
                <p>
                  Zona nascosta oscurata per <b>{playerName(focusPlayerId)}</b> ({visibleZoneObjects.length} oggetti privati).
                </p>
                <p className="text-slate-400">
                  Premi &ldquo;Rivela zona privata&rdquo; per ispezionare o modificare le carte in questa zona nascosta.
                </p>
              </div>
            ) : visibleZoneObjects.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-400 space-y-2">
                <p>
                  Nessun oggetto in <b>{ZONE_META.find((z) => z.id === activeZone)?.label}</b>
                  {activeZone === "battlefield" && showAllPlayersOnBoard
                    ? " sul tavolo."
                    : ` per ${playerName(focusPlayerId)}.`}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setAddTargetZone(activeZone);
                    setAddTargetPlayerId(focusPlayerId);
                    setInspectorTab("catalog");
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-500/25"
                >
                  <Plus className="h-3.5 w-3.5" /> Aggiungi carta o pedina qui
                </button>
              </div>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {visibleZoneObjects.map((obj) => {
                  const selected = obj.instance_id === selectedObjectId;
                  const stats = effectiveObjectStats(obj);
                  const ownerDiffers = obj.owner_id !== obj.controller_id;
                  const attachments = battlefieldAttachmentsMap.get(obj.instance_id) ?? [];
                  const attachedParent = obj.attached_to_instance_id
                    ? scenario.objects.find((x) => x.instance_id === obj.attached_to_instance_id)
                    : null;

                  return (
                    <article
                      key={obj.instance_id}
                      data-multiverso-object={obj.instance_id}
                      onClick={() => {
                        setSelectedObjectId(obj.instance_id);
                        setInspectorTab("object");
                      }}
                      className={`cursor-pointer rounded-xl border p-2.5 transition space-y-1.5 ${
                        selected
                          ? "border-amber-400 bg-slate-900 shadow-lg ring-1 ring-amber-400/40"
                          : obj.tapped
                            ? "border-sky-500/45 bg-slate-900/75 hover:border-sky-400/60"
                            : "border-slate-800 bg-slate-900/65 hover:border-slate-700"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-amber-100">
                            {zoneCountLabel(obj)}
                          </div>
                          <div className="truncate text-[10px] text-slate-400">
                            {obj.is_face_down
                              ? "Stato a faccia in giù (CR 708)"
                              : obj.is_token
                                ? `Pedina · ${obj.token_characteristics?.types ?? "Creature"}`
                                : obj.card_ref?.faces?.[obj.active_face_index]?.type_line ??
                                  obj.card_ref?.type_line ??
                                  "Oggetto"}
                          </div>
                        </div>

                        {stats && (
                          <span className="shrink-0 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">
                            {stats}
                          </span>
                        )}
                      </div>

                      {/* Badges Row */}
                      <div className="flex flex-wrap gap-1 text-[10px]">
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">
                          Contr: {playerName(obj.controller_id)}
                        </span>
                        {ownerDiffers && (
                          <span className="rounded border border-amber-400/50 bg-amber-500/15 px-1.5 py-0.5 text-amber-200">
                            Propr: {playerName(obj.owner_id)}
                          </span>
                        )}
                        {obj.tapped && (
                          <span className="rounded border border-sky-400/50 bg-sky-500/20 px-1.5 py-0.5 text-sky-200">
                            TAP
                          </span>
                        )}
                        {obj.is_token && (
                          <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-emerald-200">
                            PEDINA
                          </span>
                        )}
                        {obj.is_copy && (
                          <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-indigo-200">
                            COPIA
                          </span>
                        )}
                        {(obj.card_ref?.faces?.length ?? 0) > 1 && !obj.is_face_down && (
                          <span className="rounded bg-purple-500/20 px-1.5 py-0.5 text-purple-200">
                            DFC {obj.active_face_index + 1}/{obj.card_ref!.faces.length}
                          </span>
                        )}
                        {obj.counters.map((c, idx) => (
                          <span
                            key={`${c.kind}-${idx}`}
                            className="rounded border border-amber-400/40 bg-amber-950/50 px-1.5 py-0.5 font-mono text-amber-200"
                          >
                            {c.kind}: {c.amount}
                          </span>
                        ))}
                        {obj.marked_damage > 0 && (
                          <span className="rounded border border-rose-500/50 bg-rose-950/60 px-1.5 py-0.5 font-mono text-rose-200">
                            Danni: {obj.marked_damage}
                          </span>
                        )}
                      </div>

                      {attachedParent && (
                        <div className="text-[10px] text-sky-300 flex items-center gap-1 truncate">
                          <Link2 className="h-3 w-3 shrink-0" />
                          Allegata a: {attachedParent.display_name}
                        </div>
                      )}
                      {attachments.length > 0 && (
                        <div className="text-[10px] text-indigo-300 truncate">
                          Allegati ({attachments.length}):{" "}
                          {attachments.map((a) => a.display_name).join(", ")}
                        </div>
                      )}

                      {/* Quick Order / Tap Bar */}
                      <div
                        className="flex items-center justify-between gap-1 pt-1 border-t border-slate-800/80 text-[10px]"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="font-mono text-slate-500">
                          #{obj.instance_id.slice(0, 6)}
                        </span>
                        <div className="flex items-center gap-1">
                          {activeZone === "battlefield" && (
                            <button
                              type="button"
                              onClick={() =>
                                applyMutation((prev) => ({
                                  ...prev,
                                  objects: prev.objects.map((x) =>
                                    x.instance_id === obj.instance_id
                                      ? { ...x, tapped: !x.tapped }
                                      : x,
                                  ),
                                }))
                              }
                              className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-slate-200 hover:border-sky-400"
                            >
                              {obj.tapped ? "STAP" : "TAP"}
                            </button>
                          )}
                          {(activeZone === "library" ||
                            activeZone === "graveyard" ||
                            activeZone === "exile") && (
                            <>
                              <button
                                type="button"
                                aria-label="Sposta su"
                                onClick={() => reorderZoneObject(obj.instance_id, -1)}
                                className="rounded border border-slate-700 bg-slate-950 p-0.5 text-slate-300 hover:text-white"
                              >
                                <ArrowUp className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                aria-label="Sposta giù"
                                onClick={() => reorderZoneObject(obj.instance_id, 1)}
                                className="rounded border border-slate-700 bg-slate-950 p-0.5 text-slate-300 hover:text-white"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Shared LIFO Stack Panel */}
          <section className="rounded-xl border border-indigo-500/35 bg-slate-950/85 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-indigo-100 inline-flex items-center gap-2">
                  <Layers className="h-4 w-4 text-indigo-300" />
                  Pila Condivisa (Ordine LIFO · {scenario.stack.length})
                </h3>
                <p className="text-[11px] text-slate-400">
                  La cima (primo in elenco visivo) si risolverebbe per prima secondo CR 405.5. L&apos;ordine e il riordino sono manuali.
                </p>
              </div>
              <button
                type="button"
                data-multiverso-action="add-stack-item"
                onClick={() => setShowStackModal(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-400/55 bg-indigo-500/20 px-2.5 py-1 text-xs font-medium text-indigo-100 hover:bg-indigo-500/30"
              >
                <Plus className="h-3.5 w-3.5" /> Aggiungi in Pila
              </button>
            </div>

            {scenario.stack.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-800 px-3 py-3 text-center text-xs text-slate-500">
                Pila vuota. Aggiungi una magia dalla ricerca carte o inserisci un&apos;abilità in pila manualmente.
              </div>
            ) : (
              <div className="space-y-2">
                {[...scenario.stack]
                  .map((item, rawIdx) => ({ item, rawIdx }))
                  .reverse()
                  .map(({ item, rawIdx }, visualIdx) => (
                    <div
                      key={item.stack_item_id}
                      data-multiverso-stack-item={item.stack_item_id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/75 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] text-indigo-200">
                            {visualIdx === 0 ? "CIMA" : `#${rawIdx + 1}`}
                          </span>
                          <span className="font-semibold text-slate-100">
                            {item.source_name}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            · {item.kind} · Contr: {playerName(item.controller_id)}
                          </span>
                        </div>
                        {item.text && (
                          <p className="text-[11px] text-slate-300 line-clamp-2">{item.text}</p>
                        )}
                        {item.targets.length > 0 && (
                          <p className="text-[10px] text-amber-200">
                            Bersagli: {item.targets.map((t) => t.label).join(", ")}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1">
                        {item.object_instance_id && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedObjectId(item.object_instance_id!);
                              setInspectorTab("object");
                            }}
                            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[10px] text-slate-200"
                          >
                            Oggetto
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label="Sposta verso cima pila"
                          disabled={rawIdx >= scenario.stack.length - 1}
                          onClick={() => moveStackItem(item.stack_item_id, 1)}
                          className="rounded border border-slate-700 bg-slate-950 p-1 text-slate-300 disabled:opacity-35"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          aria-label="Sposta verso fondo pila"
                          disabled={rawIdx <= 0}
                          onClick={() => moveStackItem(item.stack_item_id, -1)}
                          className="rounded border border-slate-700 bg-slate-950 p-1 text-slate-300 disabled:opacity-35"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          aria-label="Rimuovi voce pila"
                          onClick={() =>
                            applyMutation((prev) => ({
                              ...prev,
                              stack: prev.stack.filter(
                                (s) => s.stack_item_id !== item.stack_item_id,
                              ),
                              objects: item.object_instance_id
                                ? prev.objects.filter(
                                    (o) => o.instance_id !== item.object_instance_id,
                                  )
                                : prev.objects,
                            }))
                          }
                          className="rounded border border-rose-500/40 bg-rose-950/40 p-1 text-rose-200"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </section>
        </div>

        {/* RIGHT COLUMN: Tabbed Inspector Drawer */}
        <aside className="rounded-xl border border-amber-500/35 bg-slate-950/90 p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap gap-1 border-b border-slate-800 pb-2 text-xs">
            {[
              { id: "catalog" as InspectorTab, label: "Carte & Pedine" },
              { id: "object" as InspectorTab, label: "Oggetto" },
              { id: "analysis" as InspectorTab, label: "Verifica & Analisi" },
              { id: "m5" as InspectorTab, label: "Prontezza M5" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                data-multiverso-inspector-tab={tab.id}
                onClick={() => {
                  if (tab.id === "m5") {
                    void handleInspectM5();
                  } else {
                    setInspectorTab(tab.id);
                  }
                }}
                className={`rounded-lg border px-2.5 py-1 font-medium transition ${
                  inspectorTab === tab.id
                    ? "border-amber-400/70 bg-amber-500/20 text-amber-100"
                    : "border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* INSPECTOR 1: Card Search (with Printings) & Token Creator */}
          {inspectorTab === "catalog" && (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-amber-100">
                  Cerca nel Catalogo Locale / Offline
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="space-y-1 text-slate-300">
                    <span className="text-[11px]">Proprietario/Giocatore</span>
                    <select
                      value={addTargetPlayerId}
                      onChange={(e) => setAddTargetPlayerId(e.target.value)}
                      className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                    >
                      {scenario.players.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-slate-300">
                    <span className="text-[11px]">Zona di destinazione</span>
                    <select
                      value={addTargetZone}
                      onChange={(e) => setAddTargetZone(e.target.value as ScenarioZone)}
                      className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                    >
                      {ZONE_META.map((z) => (
                        <option key={z.id} value={z.id}>
                          {z.label}
                        </option>
                      ))}
                      <option value="stack">Pila condivisa</option>
                    </select>
                  </label>
                </div>

                <div className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5">
                  <Search className="h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    data-multiverso-card-search="true"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cerca nome carta offline (Oracle / Cache)..."
                    className="w-full bg-transparent text-xs text-slate-100 outline-none"
                  />
                  {searching && <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-300" />}
                </div>

                {searchResults.length > 0 && (
                  <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-800 divide-y divide-slate-800/70">
                    {searchResults.map((c) => (
                      <div
                        key={c.canonical_key}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs hover:bg-slate-900"
                      >
                        <button
                          type="button"
                          onClick={() => void handlePickCatalogCard(c)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="truncate font-medium text-slate-100">{c.name}</div>
                          <div className="truncate text-[10px] text-slate-400">
                            {c.type_line} · {c.source}
                          </div>
                        </button>
                        <button
                          type="button"
                          data-multiverso-add-card={c.name}
                          onClick={() => addCatalogCardToScenario(c, addTargetZone)}
                          className="shrink-0 rounded border border-amber-400/55 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-100 hover:bg-amber-500/25"
                        >
                          + Aggiungi
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {selectedCatalogCard && (
                  <div className="rounded-lg border border-sky-500/35 bg-slate-900/80 p-2.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sky-100 truncate">
                        {selectedCatalogCard.name}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          addCatalogCardToScenario(selectedCatalogCard, addTargetZone)
                        }
                        className="rounded border border-emerald-400/55 bg-emerald-500/20 px-2 py-0.5 text-[11px] text-emerald-100"
                      >
                        Inserisci stampa
                      </button>
                    </div>
                    {printingOptions.length > 0 && (
                      <label className="block space-y-1 text-[11px] text-slate-300">
                        <span>Stampa locale disponibile ({printingOptions.length})</span>
                        <select
                          value={selectedPrintingIdx}
                          onChange={(e) => setSelectedPrintingIdx(Number(e.target.value))}
                          className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                        >
                          {printingOptions.map((po, i) => (
                            <option key={`${po.set_code}-${po.collector_number}-${i}`} value={i}>
                              {(po.set_code ?? "?").toUpperCase()} #{po.collector_number ?? "?"} (
                              {po.lang ?? "en"} · {po.source})
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {selectedCatalogCard.oracle_text && (
                      <p className="whitespace-pre-line text-[11px] text-slate-300 max-h-24 overflow-y-auto">
                        {selectedCatalogCard.oracle_text}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Token Creator */}
              <div className="border-t border-slate-800 pt-3 space-y-2 text-xs">
                <div className="font-semibold text-emerald-200">
                  Crea Pedina Esplicita (Battlefield)
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={tokenName}
                    onChange={(e) => setTokenName(e.target.value)}
                    placeholder="Nome pedina"
                    aria-label="Nome pedina"
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                  <input
                    type="text"
                    value={tokenTypes}
                    onChange={(e) => setTokenTypes(e.target.value)}
                    placeholder="Tipi (es. Creature)"
                    aria-label="Tipi pedina"
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                  <input
                    type="text"
                    value={tokenSubtypes}
                    onChange={(e) => setTokenSubtypes(e.target.value)}
                    placeholder="Sottotipi (es. Treasure)"
                    aria-label="Sottotipi pedina"
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                  <div className="flex gap-1">
                    <input
                      type="text"
                      value={tokenPower}
                      onChange={(e) => setTokenPower(e.target.value)}
                      placeholder="Forza"
                      aria-label="Forza pedina"
                      className="w-1/2 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-center text-slate-100"
                    />
                    <input
                      type="text"
                      value={tokenToughness}
                      onChange={(e) => setTokenToughness(e.target.value)}
                      placeholder="Cost."
                      aria-label="Costituzione pedina"
                      className="w-1/2 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-center text-slate-100"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {["W", "U", "B", "R", "G"].map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() =>
                        setTokenColors((prev) =>
                          prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c],
                        )
                      }
                      className={`rounded border px-2 py-0.5 ${
                        tokenColors.includes(c)
                          ? "border-amber-400 bg-amber-500/25 text-amber-100"
                          : "border-slate-700 bg-slate-900 text-slate-400"
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={tokenText}
                  onChange={(e) => setTokenText(e.target.value)}
                  placeholder="Abilità / testo pedina (opzionale)"
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                />
                <button
                  type="button"
                  data-multiverso-action="create-token"
                  onClick={handleCreateToken}
                  className="w-full rounded-lg border border-emerald-400/55 bg-emerald-500/20 px-3 py-1.5 font-semibold text-emerald-100 hover:bg-emerald-500/30"
                >
                  + Crea Pedina sul Battlefield di {playerName(addTargetPlayerId)}
                </button>
              </div>
            </div>
          )}

          {/* INSPECTOR 2: Selected Game Object Editor */}
          {inspectorTab === "object" && (
            <div className="space-y-3 text-xs">
              {!selectedObject ? (
                <div className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-slate-400">
                  Seleziona un oggetto dal tavolo o aggiungi una carta dalla scheda &ldquo;Carte &amp; Pedine&rdquo;.
                </div>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-amber-100 text-sm truncate">
                        {selectedObject.display_name}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        instance_id: {selectedObject.instance_id}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        data-multiverso-action="duplicate-object"
                        onClick={() => duplicateObject(selectedObject)}
                        title="Duplica oggetto con nuovo instance_id"
                        className="rounded border border-slate-700 bg-slate-900 p-1.5 text-slate-200 hover:border-indigo-400"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        data-multiverso-action="delete-object"
                        onClick={() => removeObject(selectedObject.instance_id)}
                        title="Rimuovi oggetto dallo scenario"
                        className="rounded border border-rose-500/45 bg-rose-950/40 p-1.5 text-rose-200"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Zone, Owner, Controller */}
                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1 text-slate-300">
                      <span className="text-[10px]">Zona</span>
                      <select
                        data-multiverso-obj-zone="true"
                        value={selectedObject.zone}
                        onChange={(e) =>
                          moveObjectToZone(
                            selectedObject.instance_id,
                            e.target.value as ScenarioZone,
                          )
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-slate-100"
                      >
                        {ZONE_META.map((z) => (
                          <option key={z.id} value={z.id}>
                            {z.shortLabel}
                          </option>
                        ))}
                        <option value="stack">Pila</option>
                      </select>
                    </label>
                    <label className="space-y-1 text-slate-300">
                      <span className="text-[10px]">Proprietario</span>
                      <select
                        data-multiverso-obj-owner="true"
                        value={selectedObject.owner_id}
                        onChange={(e) =>
                          updateSelectedObject((o) => ({
                            ...o,
                            owner_id: e.target.value,
                          }))
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-slate-100"
                      >
                        {scenario.players.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-slate-300">
                      <span className="text-[10px]">Controllore</span>
                      <select
                        data-multiverso-obj-controller="true"
                        value={selectedObject.controller_id}
                        onChange={(e) =>
                          updateSelectedObject((o) => ({
                            ...o,
                            controller_id: e.target.value,
                          }))
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-slate-100"
                      >
                        {scenario.players.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {/* Tap / Face Down / DFC Flip */}
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      data-multiverso-obj-tap="true"
                      onClick={() =>
                        updateSelectedObject((o) => ({ ...o, tapped: !o.tapped }))
                      }
                      className={`inline-flex items-center gap-1 rounded border px-2 py-1 ${
                        selectedObject.tapped
                          ? "border-sky-400 bg-sky-500/25 text-sky-100"
                          : "border-slate-700 bg-slate-900 text-slate-200"
                      }`}
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      {selectedObject.tapped ? "STAPpa" : "TAPpa"}
                    </button>

                    <button
                      type="button"
                      data-multiverso-obj-facedown="true"
                      onClick={() =>
                        updateSelectedObject((o) => ({
                          ...o,
                          is_face_down: !o.is_face_down,
                        }))
                      }
                      className={`inline-flex items-center gap-1 rounded border px-2 py-1 ${
                        selectedObject.is_face_down
                          ? "border-purple-400 bg-purple-500/25 text-purple-100"
                          : "border-slate-700 bg-slate-900 text-slate-200"
                      }`}
                    >
                      <EyeOff className="h-3.5 w-3.5" />
                      {selectedObject.is_face_down ? "Scopri faccia" : "Faccia in giù"}
                    </button>

                    {(selectedObject.card_ref?.faces?.length ?? 0) > 1 && (
                      <button
                        type="button"
                        data-multiverso-obj-flip-dfc="true"
                        onClick={() =>
                          updateSelectedObject((o) => ({
                            ...o,
                            active_face_index:
                              (o.active_face_index + 1) %
                              (o.card_ref?.faces.length || 1),
                          }))
                        }
                        className="inline-flex items-center gap-1 rounded border border-amber-400/55 bg-amber-500/15 px-2 py-1 text-amber-100"
                      >
                        <FlipHorizontal2 className="h-3.5 w-3.5" />
                        Cambia faccia DFC
                      </button>
                    )}
                  </div>

                  {/* Counters Editor */}
                  <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5 space-y-2">
                    <div className="font-semibold text-slate-200">Segnalini</div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedObject.counters.map((c, idx) => (
                        <div
                          key={`${c.kind}-${idx}`}
                          className="inline-flex items-center gap-1 rounded border border-amber-400/40 bg-slate-950 px-2 py-0.5 text-[11px]"
                        >
                          <span className="text-amber-200">{c.kind}</span>
                          <button
                            type="button"
                            onClick={() =>
                              updateSelectedObject((o) => ({
                                ...o,
                                counters: o.counters
                                  .map((x, i) =>
                                    i === idx ? { ...x, amount: x.amount - 1 } : x,
                                  )
                                  .filter((x) => x.amount !== 0),
                              }))
                            }
                            className="text-slate-300 hover:text-white"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <span className="font-mono text-white">{c.amount}</span>
                          <button
                            type="button"
                            onClick={() =>
                              updateSelectedObject((o) => ({
                                ...o,
                                counters: o.counters.map((x, i) =>
                                  i === idx ? { ...x, amount: x.amount + 1 } : x,
                                ),
                              }))
                            }
                            className="text-slate-300 hover:text-white"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <select
                        value={counterKindInput}
                        onChange={(e) => setCounterKindInput(e.target.value)}
                        className="flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
                      >
                        {COUNTER_PRESETS.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        value={counterAmtInput}
                        onChange={(e) => setCounterAmtInput(Number(e.target.value) || 1)}
                        className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-center font-mono text-slate-100"
                      />
                      <button
                        type="button"
                        data-multiverso-action="add-counter"
                        onClick={() =>
                          updateSelectedObject((o) => {
                            const existingIdx = o.counters.findIndex(
                              (x) =>
                                x.kind.toLowerCase() === counterKindInput.toLowerCase(),
                            );
                            if (existingIdx >= 0) {
                              return {
                                ...o,
                                counters: o.counters
                                  .map((x, i) =>
                                    i === existingIdx
                                      ? { ...x, amount: x.amount + counterAmtInput }
                                      : x,
                                  )
                                  .filter((x) => x.amount !== 0),
                              };
                            }
                            return {
                              ...o,
                              counters: [
                                ...o.counters,
                                { kind: counterKindInput, amount: counterAmtInput },
                              ],
                            };
                          })
                        }
                        className="rounded border border-amber-400/50 bg-amber-500/20 px-2.5 py-1 font-medium text-amber-100"
                      >
                        + Segnalino
                      </button>
                    </div>
                  </div>

                  {/* Damage & P/T Annotations */}
                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1 text-slate-300">
                      <span className="text-[10px]">Danni segnati</span>
                      <input
                        type="number"
                        min={0}
                        value={selectedObject.marked_damage}
                        onChange={(e) =>
                          updateSelectedObject((o) => ({
                            ...o,
                            marked_damage: Math.max(0, Number(e.target.value) || 0),
                          }))
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-rose-200"
                      />
                    </label>
                    <label className="space-y-1 text-slate-300">
                      <span className="text-[10px]">Forza (annot.)</span>
                      <input
                        type="text"
                        value={selectedObject.power_annotation ?? ""}
                        onChange={(e) =>
                          updateSelectedObject((o) => ({
                            ...o,
                            power_annotation: e.target.value || null,
                          }))
                        }
                        placeholder={selectedObject.card_ref?.power ?? "-"}
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                      />
                    </label>
                    <label className="space-y-1 text-slate-300">
                      <span className="text-[10px]">Cost. (annot.)</span>
                      <input
                        type="text"
                        value={selectedObject.toughness_annotation ?? ""}
                        onChange={(e) =>
                          updateSelectedObject((o) => ({
                            ...o,
                            toughness_annotation: e.target.value || null,
                          }))
                        }
                        placeholder={selectedObject.card_ref?.toughness ?? "-"}
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                      />
                    </label>
                  </div>

                  {/* Attachment Linker */}
                  <label className="block space-y-1 text-slate-300">
                    <span className="text-[10px]">Collegato / Allegato a (su Battlefield)</span>
                    <select
                      data-multiverso-obj-attach="true"
                      value={selectedObject.attached_to_instance_id ?? ""}
                      onChange={(e) =>
                        updateSelectedObject((o) => ({
                          ...o,
                          attached_to_instance_id: e.target.value || null,
                        }))
                      }
                      className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                    >
                      <option value="">Nessun collegamento</option>
                      {scenario.objects
                        .filter(
                          (x) =>
                            x.zone === "battlefield" &&
                            x.instance_id !== selectedObject.instance_id,
                        )
                        .map((x) => (
                          <option key={x.instance_id} value={x.instance_id}>
                            {x.display_name} ({playerName(x.controller_id)})
                          </option>
                        ))}
                    </select>
                  </label>

                  <label className="block space-y-1 text-slate-300">
                    <span className="text-[10px]">Annotazioni oggetto</span>
                    <textarea
                      rows={2}
                      value={selectedObject.notes}
                      onChange={(e) =>
                        updateSelectedObject((o) => ({ ...o, notes: e.target.value }))
                      }
                      className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                    />
                  </label>

                  <button
                    type="button"
                    data-multiverso-action="analyze-selected-object"
                    onClick={() => void handleRunAnalysis([selectedObject.instance_id])}
                    className="w-full rounded-lg border border-sky-400/60 bg-sky-500/20 px-3 py-1.5 font-semibold text-sky-100 hover:bg-sky-500/30"
                  >
                    Analizza Oracle &amp; Interazioni per questo oggetto
                  </button>
                </>
              )}
            </div>
          )}

          {/* INSPECTOR 3: 3-Level Validator + Oracle Interaction Analysis */}
          {inspectorTab === "analysis" && (
            <div className="space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-amber-100">
                  Validazione &amp; Spiegazione Interazioni
                </span>
                <button
                  type="button"
                  data-multiverso-action="run-interaction-analysis"
                  disabled={analyzing}
                  onClick={() => void handleRunAnalysis([])}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/60 bg-sky-500/20 px-2.5 py-1 font-medium text-sky-100 hover:bg-sky-500/30"
                >
                  {analyzing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  Analizza scenario
                </button>
              </div>

              {/* Validation Levels */}
              {validation && (
                <div className="space-y-2">
                  {validation.structural_errors.length > 0 && (
                    <div
                      className="rounded-lg border border-rose-500/60 bg-rose-950/45 p-2.5 space-y-1"
                      data-multiverso-validation-level="structural_error"
                    >
                      <div className="font-semibold text-rose-200 inline-flex items-center gap-1">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        ERRORE STRUTTURALE ({validation.structural_errors.length})
                      </div>
                      {validation.structural_errors.map((err, i) => (
                        <div key={i} className="text-[11px] text-rose-100">
                          • <b>{err.title}:</b> {err.detail}
                        </div>
                      ))}
                    </div>
                  )}

                  {validation.regulatory_warnings.length > 0 && (
                    <div
                      className="rounded-lg border border-amber-400/55 bg-amber-950/35 p-2.5 space-y-1"
                      data-multiverso-validation-level="regulatory_warning"
                    >
                      <div className="font-semibold text-amber-200 inline-flex items-center gap-1">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        AVVISO REGOLAMENTARE ({validation.regulatory_warnings.length})
                      </div>
                      {validation.regulatory_warnings.map((w, i) => (
                        <div key={i} className="text-[11px] text-amber-100">
                          • <b>{w.title}</b>{" "}
                          {w.rule_ref && (
                            <span className="font-mono text-amber-300">[{w.rule_ref}]</span>
                          )}
                          : {w.detail}
                        </div>
                      ))}
                    </div>
                  )}

                  {validation.free_configuration_notes.map((n, i) => (
                    <div
                      key={i}
                      data-multiverso-validation-level="free_configuration"
                      className="rounded-lg border border-indigo-400/50 bg-indigo-950/35 p-2.5 text-[11px] text-indigo-100"
                    >
                      <b>CONFIGURAZIONE LIBERA:</b> {n.detail}
                    </div>
                  ))}

                  {validation.structural_errors.length === 0 &&
                    validation.regulatory_warnings.length === 0 && (
                      <div className="rounded-lg border border-emerald-500/45 bg-emerald-950/30 p-2.5 text-[11px] text-emerald-100 inline-flex items-center gap-1.5 w-full">
                        <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0" />
                        Struttura valida e nessuna anomalia regolamentare rilevata.
                      </div>
                    )}
                </div>
              )}

              {/* Interaction Analysis Report */}
              {interactionReport && (
                <div className="space-y-2.5 border-t border-slate-800 pt-2.5">
                  <div
                    role="note"
                    data-multiverso-non-simulated="true"
                    className="rounded-lg border border-amber-400/60 bg-amber-950/45 p-2.5 font-semibold text-amber-100"
                  >
                    {interactionReport.simulation_disclaimer}
                  </div>

                  {interactionReport.selected_cards.map((card) => (
                    <div
                      key={card.instance_id}
                      className="rounded-lg border border-slate-800 bg-slate-900/75 p-2.5 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-semibold text-amber-100">{card.card_name}</span>
                        <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] text-sky-200">
                          Dato Oracle verificato
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {card.type_line} · {card.source_label}
                      </div>
                      {card.oracle_text && (
                        <p className="whitespace-pre-line text-[11px] text-slate-200 bg-slate-950/70 rounded p-2">
                          {card.oracle_text}
                        </p>
                      )}
                      {card.triggered_clauses.length > 0 && (
                        <div className="text-[11px] text-sky-200">
                          <b>Abilità innescate:</b> {card.triggered_clauses.join(" | ")}
                        </div>
                      )}
                      {card.replacement_clauses.length > 0 && (
                        <div className="text-[11px] text-amber-200">
                          <b>Sostituzione:</b> {card.replacement_clauses.join(" | ")}
                        </div>
                      )}
                      {card.targeting_clauses.length > 0 && (
                        <div className="text-[11px] text-emerald-200">
                          <b>Bersagli:</b> {card.targeting_clauses.join(" | ")}
                        </div>
                      )}
                    </div>
                  ))}

                  {interactionReport.deterministic_rules.length > 0 && (
                    <div className="rounded-lg border border-sky-500/35 bg-slate-900/75 p-2.5 space-y-1">
                      <div className="font-semibold text-sky-200 inline-flex items-center gap-1">
                        <Cpu className="h-3.5 w-3.5" /> Regole deterministiche supportate
                      </div>
                      {interactionReport.deterministic_rules.map((r, i) => (
                        <div key={i} className="text-[11px] text-slate-300">
                          • <b>{r.title}</b>{" "}
                          {r.rule_ref && <span className="font-mono">({r.rule_ref})</span>}:{" "}
                          {r.detail}
                        </div>
                      ))}
                    </div>
                  )}

                  {interactionReport.documented_synergies.length > 0 && (
                    <div className="rounded-lg border border-amber-500/35 bg-slate-900/75 p-2.5 space-y-1">
                      <div className="font-semibold text-amber-200 inline-flex items-center gap-1">
                        <BookOpen className="h-3.5 w-3.5" /> Interazioni documentate dal Grimorio (
                        {interactionReport.documented_synergies.length})
                      </div>
                      {interactionReport.documented_synergies.slice(0, 5).map((syn) => (
                        <div key={syn.id} className="text-[11px] text-slate-300">
                          • <b>{syn.title}</b> ({syn.verification_label})
                        </div>
                      ))}
                    </div>
                  )}

                  {interactionReport.hypotheses_to_verify.length > 0 && (
                    <div className="rounded-lg border border-indigo-500/35 bg-slate-900/75 p-2.5 space-y-1">
                      <div className="font-semibold text-indigo-200">Ipotesi da verificare</div>
                      {interactionReport.hypotheses_to_verify.map((h, i) => (
                        <div key={i} className="text-[11px] text-slate-300">
                          • <b>{h.title}:</b> {h.detail}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="rounded-lg border border-slate-700 bg-slate-900/80 p-2.5 space-y-1">
                    <div className="font-semibold text-slate-200">Non supportato in M4</div>
                    {interactionReport.unsupported_limitations.map((u, i) => (
                      <div key={i} className="text-[11px] text-slate-400">
                        • <b>{u.title}:</b> {u.detail}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* INSPECTOR 4: M5 Simulator Contract Readiness */}
          {inspectorTab === "m5" && (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-amber-100">
                  Contratto Adattatore Futuro M5
                </span>
                <button
                  type="button"
                  onClick={() => void handleInspectM5()}
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                >
                  Aggiorna
                </button>
              </div>
              {m5Report && (
                <div className="space-y-2.5">
                  <div className="rounded-lg border border-amber-400/55 bg-amber-950/40 p-2.5 text-amber-100">
                    {m5Report.disclaimer}
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-900/75 p-2.5 space-y-1">
                    <div>
                      <b>Stato motore:</b>{" "}
                      <span className="font-mono text-sky-300">{m5Report.engine_status}</span>
                    </div>
                    <div>
                      <b>Pronto per consegna strutturale a M5:</b>{" "}
                      <span
                        className={
                          m5Report.ready_for_future_handoff
                            ? "text-emerald-300 font-semibold"
                            : "text-rose-300 font-semibold"
                        }
                      >
                        {m5Report.ready_for_future_handoff ? "Sì (ScenarioV1 valido)" : "No (correggi errori strutturali)"}
                      </span>
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-900/75 p-2.5 space-y-1">
                    <div className="font-semibold text-emerald-200">Pre-verifiche attive in M4</div>
                    {m5Report.supported_prechecks.map((s, i) => (
                      <div key={i} className="text-[11px] text-slate-300">
                        • {s}
                      </div>
                    ))}
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-900/75 p-2.5 space-y-1">
                    <div className="font-semibold text-rose-200">
                      Capacità non simulate (rimandate a M5)
                    </div>
                    {m5Report.unsupported_capabilities.map((u, i) => (
                      <div key={i} className="text-[11px] text-slate-400">
                        • {u}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* MODAL 1: Saved Scenarios & 10 Didactic Presets */}
      {showLibraryModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-3xl max-h-[85vh] overflow-y-auto rounded-2xl border border-amber-400/55 bg-slate-950 p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-amber-100">
                Libreria Scenari &amp; Preset Didattici
              </h3>
              <button
                type="button"
                onClick={() => setShowLibraryModal(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-emerald-200">
                Scenari Salvati ({savedList.filter((s) => !s.is_preset).length})
              </div>
              {savedList.filter((s) => !s.is_preset).length === 0 ? (
                <p className="text-xs text-slate-400">
                  Nessuno scenario salvato dall&apos;utente in `lab_scenarios`.
                </p>
              ) : (
                <div className="grid gap-2 md:grid-cols-2">
                  {savedList
                    .filter((s) => !s.is_preset)
                    .map((item) => (
                      <div
                        key={item.id}
                        className="rounded-lg border border-slate-800 bg-slate-900/80 p-3 text-xs space-y-1.5"
                      >
                        <div className="font-semibold text-slate-100">{item.name}</div>
                        <div className="text-[11px] text-slate-400 line-clamp-2">
                          {item.description}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {item.player_count} giocatori · {item.object_count} oggetti ·{" "}
                          {item.stack_count} pila
                        </div>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <button
                            type="button"
                            data-multiverso-load-saved={item.id}
                            onClick={async () => {
                              const rec = await labsApi.scenarioLoad(item.id);
                              replaceLoadedScenario(
                                rec.scenario,
                                `Scenario '${rec.scenario.name}' aperto.`,
                              );
                              setShowLibraryModal(false);
                            }}
                            className="rounded border border-amber-400/55 bg-amber-500/20 px-2 py-0.5 text-amber-100"
                          >
                            Apri
                          </button>
                          <button
                            type="button"
                            data-multiverso-delete-saved={item.id}
                            onClick={() => setDeleteConfirmId(item.id)}
                            className="rounded border border-rose-500/45 bg-rose-950/40 px-2 py-0.5 text-rose-200"
                          >
                            Elimina
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>

            <div className="space-y-2 border-t border-slate-800 pt-3">
              <div className="text-xs font-semibold text-sky-200">
                Preset Didattici Integrati ({presets.length}) — Caricabili, modificabili e salvabili come nuovi scenari
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                {presets.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 text-xs space-y-1.5"
                  >
                    <div className="font-semibold text-amber-100">{p.name}</div>
                    <p className="text-[11px] text-slate-300">{p.description}</p>
                    <div className="flex justify-between items-center pt-1 text-[10px] text-slate-400">
                      <span>
                        {p.player_count} giocatori · {p.objects.length} oggetti ·{" "}
                        {p.stack.length} pila
                      </span>
                      <button
                        type="button"
                        data-multiverso-load-preset={p.id}
                        onClick={() => {
                          replaceLoadedScenario(
                            structuredClone(p),
                            `Preset '${p.name}' caricato (NON SIMULATO).`,
                          );
                          setShowLibraryModal(false);
                        }}
                        className="rounded border border-sky-400/55 bg-sky-500/20 px-2.5 py-0.5 font-medium text-sky-100 hover:bg-sky-500/30"
                      >
                        Carica Preset
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Explicit Delete Confirmation Modal */}
      {deleteConfirmId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-rose-500/55 bg-slate-950 p-5 space-y-3">
            <h4 className="text-sm font-semibold text-rose-200">
              Conferma eliminazione scenario
            </h4>
            <p className="text-xs text-slate-300">
              Vuoi eliminare definitivamente lo scenario selezionato da SQLite? L&apos;operazione non tocca inventario né mazzi.
            </p>
            <div className="flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setDeleteConfirmId(null)}
                className="rounded border border-slate-700 px-3 py-1.5 text-slate-300"
              >
                Annulla
              </button>
              <button
                type="button"
                data-multiverso-confirm-delete="true"
                onClick={async () => {
                  try {
                    await labsApi.scenarioDelete(deleteConfirmId);
                    await refreshLibrary();
                    setDeleteConfirmId(null);
                    setStatusBanner({ tone: "ok", text: "Scenario eliminato." });
                  } catch (e) {
                    setStatusBanner({ tone: "err", text: String(e) });
                  }
                }}
                className="rounded border border-rose-400/60 bg-rose-500/25 px-3 py-1.5 font-semibold text-rose-100"
              >
                Conferma eliminazione
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Save As Modal */}
      {showSaveAsModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-amber-400/55 bg-slate-950 p-5 space-y-3 text-xs">
            <h4 className="text-sm font-semibold text-amber-100">Salva Scenario con Nome</h4>
            <input
              type="text"
              value={saveAsName}
              onChange={(e) => setSaveAsName(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSaveAsModal(false)}
                className="rounded border border-slate-700 px-3 py-1.5 text-slate-300"
              >
                Annulla
              </button>
              <button
                type="button"
                data-multiverso-confirm-save-as="true"
                disabled={!saveAsName.trim()}
                onClick={() => {
                  setShowSaveAsModal(false);
                  void handleSave(saveAsName);
                }}
                className="rounded border border-emerald-400/55 bg-emerald-500/20 px-3 py-1.5 font-semibold text-emerald-100"
              >
                Salva Copia
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Import / Export JSON Modal */}
      {showJsonModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl rounded-2xl border border-amber-400/55 bg-slate-950 p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-amber-100">
                {showJsonModal === "export"
                  ? "Esporta ScenarioV1 JSON"
                  : "Importa ScenarioV1 JSON (Validazione rigorosa)"}
              </h4>
              <button
                type="button"
                onClick={() => setShowJsonModal(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              rows={12}
              data-multiverso-json-textarea="true"
              value={jsonBuffer}
              onChange={(e) => setJsonBuffer(e.target.value)}
              readOnly={showJsonModal === "export"}
              placeholder="Incolla qui un file ScenarioV1 JSON..."
              className="w-full rounded-lg border border-slate-700 bg-slate-900 p-3 font-mono text-[11px] text-slate-100"
            />
            {jsonError && (
              <div className="rounded border border-rose-500/60 bg-rose-950/45 p-2 text-rose-200">
                {jsonError}
              </div>
            )}
            <div className="flex flex-wrap justify-between gap-2">
              {showJsonModal === "import" && (
                <label className="cursor-pointer rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-200 hover:bg-slate-800">
                  Carica file .json
                  <input
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      void f.text().then(setJsonBuffer);
                    }}
                  />
                </label>
              )}
              {showJsonModal === "export" && (
                <button
                  type="button"
                  onClick={() => {
                    const blob = new Blob([jsonBuffer], { type: "application/json" });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `${scenario.name.replace(/[^a-z0-9-_]+/gi, "_") || "scenario"}.v1.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="rounded border border-sky-400/55 bg-sky-500/20 px-3 py-1.5 font-medium text-sky-100"
                >
                  Scarica file .json
                </button>
              )}
              <div className="flex gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => setShowJsonModal(null)}
                  className="rounded border border-slate-700 px-3 py-1.5 text-slate-300"
                >
                  Chiudi
                </button>
                {showJsonModal === "import" && (
                  <button
                    type="button"
                    data-multiverso-confirm-import="true"
                    onClick={() => void handleImportJson()}
                    className="rounded border border-emerald-400/55 bg-emerald-500/20 px-4 py-1.5 font-semibold text-emerald-100"
                  >
                    Valida e Importa JSON
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Full Player State Modal */}
      {editingPlayer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-2xl border border-amber-400/55 bg-slate-950 p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-amber-100">
                Stato Completo · {editingPlayer.name}
              </h4>
              <button
                type="button"
                onClick={() => setEditingPlayerId(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <label className="space-y-1">
                <span>Nome giocatore</span>
                <input
                  type="text"
                  value={editingPlayer.name}
                  onChange={(e) =>
                    applyMutation((prev) => ({
                      ...prev,
                      players: prev.players.map((p) =>
                        p.id === editingPlayer.id ? { ...p, name: e.target.value } : p,
                      ),
                    }))
                  }
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span>Punti vita</span>
                <input
                  type="number"
                  value={editingPlayer.life}
                  onChange={(e) =>
                    applyMutation((prev) => ({
                      ...prev,
                      players: prev.players.map((p) =>
                        p.id === editingPlayer.id
                          ? { ...p, life: Number(e.target.value) || 0 }
                          : p,
                      ),
                    }))
                  }
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span>Veleno</span>
                <input
                  type="number"
                  min={0}
                  value={editingPlayer.poison}
                  onChange={(e) =>
                    applyMutation((prev) => ({
                      ...prev,
                      players: prev.players.map((p) =>
                        p.id === editingPlayer.id
                          ? { ...p, poison: Math.max(0, Number(e.target.value) || 0) }
                          : p,
                      ),
                    }))
                  }
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span>Energia</span>
                <input
                  type="number"
                  min={0}
                  value={editingPlayer.energy}
                  onChange={(e) =>
                    applyMutation((prev) => ({
                      ...prev,
                      players: prev.players.map((p) =>
                        p.id === editingPlayer.id
                          ? { ...p, energy: Math.max(0, Number(e.target.value) || 0) }
                          : p,
                      ),
                    }))
                  }
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span>Esperienza</span>
                <input
                  type="number"
                  min={0}
                  value={editingPlayer.experience}
                  onChange={(e) =>
                    applyMutation((prev) => ({
                      ...prev,
                      players: prev.players.map((p) =>
                        p.id === editingPlayer.id
                          ? {
                              ...p,
                              experience: Math.max(0, Number(e.target.value) || 0),
                            }
                          : p,
                      ),
                    }))
                  }
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span>Grimorio (conteggio)</span>
                <input
                  type="number"
                  min={0}
                  value={editingPlayer.library_count_override ?? 0}
                  onChange={(e) =>
                    applyMutation((prev) => ({
                      ...prev,
                      players: prev.players.map((p) =>
                        p.id === editingPlayer.id
                          ? {
                              ...p,
                              library_count_override: Math.max(
                                0,
                                Number(e.target.value) || 0,
                              ),
                            }
                          : p,
                      ),
                    }))
                  }
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-slate-100"
                />
              </label>
            </div>

            <div className="space-y-1.5 border-t border-slate-800 pt-2">
              <div className="font-semibold text-amber-200">Riserva Mana (WUBRGC)</div>
              <div className="grid grid-cols-6 gap-1.5">
                {MANA_COLORS.map((m) => (
                  <label key={m.key} className="space-y-1 text-center">
                    <span className={`inline-block rounded border px-2 py-0.5 ${m.badgeClass}`}>
                      {m.label}
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={editingPlayer.mana_pool[m.key]}
                      onChange={(e) =>
                        applyMutation((prev) => ({
                          ...prev,
                          players: prev.players.map((p) =>
                            p.id === editingPlayer.id
                              ? {
                                  ...p,
                                  mana_pool: {
                                    ...p.mana_pool,
                                    [m.key]: Math.max(0, Number(e.target.value) || 0),
                                  },
                                }
                              : p,
                          ),
                        }))
                      }
                      className="w-full rounded border border-slate-700 bg-slate-900 px-1 py-1 text-center font-mono text-slate-100"
                    />
                  </label>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 border-t border-slate-800 pt-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-amber-200">
                  Danni da Comandante Ricevuti (distinti per comandante)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const opp = scenario.players.find((x) => x.id !== editingPlayer.id);
                    if (!opp) return;
                    applyMutation((prev) => ({
                      ...prev,
                      players: prev.players.map((p) =>
                        p.id === editingPlayer.id
                          ? {
                              ...p,
                              commander_damage_received: [
                                ...p.commander_damage_received,
                                {
                                  source_player_id: opp.id,
                                  source_object_id: null,
                                  commander_name:
                                    opp.commanders[0] || `Comandante di ${opp.name}`,
                                  damage: 0,
                                },
                              ],
                            }
                          : p,
                      ),
                    }));
                  }}
                  className="rounded border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-100"
                >
                  + Aggiungi fonte comandante
                </button>
              </div>
              {editingPlayer.commander_damage_received.map((d, idx) => (
                <div key={idx} className="grid grid-cols-[1fr_1.4fr_70px_auto] gap-1.5">
                  <select
                    value={d.source_player_id}
                    onChange={(e) =>
                      applyMutation((prev) => ({
                        ...prev,
                        players: prev.players.map((p) =>
                          p.id === editingPlayer.id
                            ? {
                                ...p,
                                commander_damage_received: p.commander_damage_received.map(
                                  (x, i) =>
                                    i === idx
                                      ? { ...x, source_player_id: e.target.value }
                                      : x,
                                ),
                              }
                            : p,
                        ),
                      }))
                    }
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                  >
                    {scenario.players.map((pl) => (
                      <option key={pl.id} value={pl.id}>
                        {pl.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={d.commander_name}
                    onChange={(e) =>
                      applyMutation((prev) => ({
                        ...prev,
                        players: prev.players.map((p) =>
                          p.id === editingPlayer.id
                            ? {
                                ...p,
                                commander_damage_received: p.commander_damage_received.map(
                                  (x, i) =>
                                    i === idx ? { ...x, commander_name: e.target.value } : x,
                                ),
                              }
                            : p,
                        ),
                      }))
                    }
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                  <input
                    type="number"
                    min={0}
                    value={d.damage}
                    onChange={(e) =>
                      applyMutation((prev) => ({
                        ...prev,
                        players: prev.players.map((p) =>
                          p.id === editingPlayer.id
                            ? {
                                ...p,
                                commander_damage_received: p.commander_damage_received.map(
                                  (x, i) =>
                                    i === idx
                                      ? {
                                          ...x,
                                          damage: Math.max(0, Number(e.target.value) || 0),
                                        }
                                      : x,
                                ),
                              }
                            : p,
                        ),
                      }))
                    }
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-center font-mono text-amber-200"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      applyMutation((prev) => ({
                        ...prev,
                        players: prev.players.map((p) =>
                          p.id === editingPlayer.id
                            ? {
                                ...p,
                                commander_damage_received: p.commander_damage_received.filter(
                                  (_, i) => i !== idx,
                                ),
                              }
                            : p,
                        ),
                      }))
                    }
                    className="rounded border border-rose-500/40 bg-rose-950/40 px-2 text-rose-200"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="space-y-1.5 border-t border-slate-800 pt-2">
              <label className="block space-y-1">
                <span>Tassa comandante principale (lanci effettuati)</span>
                <input
                  type="number"
                  min={0}
                  value={editingPlayer.commander_tax["primary"] ?? 0}
                  onChange={(e) =>
                    applyMutation((prev) => ({
                      ...prev,
                      players: prev.players.map((p) =>
                        p.id === editingPlayer.id
                          ? {
                              ...p,
                              commander_tax: {
                                ...p.commander_tax,
                                primary: Math.max(0, Number(e.target.value) || 0),
                              },
                            }
                          : p,
                      ),
                    }))
                  }
                  className="w-28 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-slate-100"
                />
              </label>

              <label className="block space-y-1">
                <span>Condizioni annotate (separate da virgola, es. Monarca, Benedizione)</span>
                <input
                  type="text"
                  value={editingPlayer.annotated_conditions.join(", ")}
                  onChange={(e) =>
                    applyMutation((prev) => ({
                      ...prev,
                      players: prev.players.map((p) =>
                        p.id === editingPlayer.id
                          ? {
                              ...p,
                              annotated_conditions: e.target.value
                                .split(",")
                                .map((s) => s.trim())
                                .filter(Boolean),
                            }
                          : p,
                      ),
                    }))
                  }
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                />
              </label>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setEditingPlayerId(null)}
                className="rounded-lg border border-amber-400/60 bg-amber-500/20 px-4 py-1.5 font-semibold text-amber-100"
              >
                Chiudi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Stack Item Composer Modal */}
      {showStackModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-indigo-400/55 bg-slate-950 p-5 space-y-3 text-xs">
            <h4 className="text-sm font-semibold text-indigo-100">
              Inserisci Manualmente Oggetto / Abilità in Pila
            </h4>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span>Tipo</span>
                <select
                  value={stackKind}
                  onChange={(e) => setStackKind(e.target.value as StackItemKind)}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                >
                  <option value="triggered_ability">Abilità innescata</option>
                  <option value="activated_ability">Abilità attivata</option>
                  <option value="spell">Magia</option>
                  <option value="mana_ability_note">Nota manna</option>
                </select>
              </label>
              <label className="space-y-1">
                <span>Controllore</span>
                <select
                  value={stackControllerId}
                  onChange={(e) => setStackControllerId(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                >
                  {scenario.players.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block space-y-1">
              <span>Origine / Nome</span>
              <input
                type="text"
                data-multiverso-stack-source="true"
                value={stackSourceName}
                onChange={(e) => setStackSourceName(e.target.value)}
                placeholder="Es. Rhystic Study (Trigger)"
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
              />
            </label>
            <label className="block space-y-1">
              <span>Testo effetto / annotazione</span>
              <textarea
                rows={2}
                value={stackText}
                onChange={(e) => setStackText(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
              />
            </label>
            <label className="block space-y-1">
              <span>Bersaglio oggetto (opzionale)</span>
              <select
                value={stackTargetObjectId}
                onChange={(e) => setStackTargetObjectId(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
              >
                <option value="">Nessun oggetto specifico</option>
                {scenario.objects
                  .filter((o) => o.zone === "battlefield" || o.zone === "stack")
                  .map((o) => (
                    <option key={o.instance_id} value={o.instance_id}>
                      {o.display_name} ({o.zone})
                    </option>
                  ))}
              </select>
            </label>
            {!stackTargetObjectId && (
              <label className="block space-y-1">
                <span>Oppure etichetta bersaglio libero</span>
                <input
                  type="text"
                  value={stackTargetLabel}
                  onChange={(e) => setStackTargetLabel(e.target.value)}
                  placeholder="Es. Giocatore 2"
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                />
              </label>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowStackModal(false)}
                className="rounded border border-slate-700 px-3 py-1.5 text-slate-300"
              >
                Annulla
              </button>
              <button
                type="button"
                data-multiverso-confirm-stack="true"
                onClick={handleAddManualStackItem}
                className="rounded border border-indigo-400/60 bg-indigo-500/20 px-4 py-1.5 font-semibold text-indigo-100"
              >
                Inserisci in Cima alla Pila
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
