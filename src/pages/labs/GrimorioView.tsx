import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BookmarkCheck,
  BookmarkPlus,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  FolderGit2,
  Layers,
  Loader2,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  WifiOff,
  X,
} from "lucide-react";
import { CardImage } from "../../components/CardImage";
import { collectionTools } from "../../services/collectionTools";
import { labsApi } from "../../services/labs";
import type { Deck } from "../deckList";
import type {
  AvailabilitySnapshot,
  CatalogCard,
  GrimorioMode,
  GrimorioResponse,
  LabsLaunchIntent,
  SynergyBookmark,
  SynergyPieceStatus,
  SynergyResult,
  VerificationTier,
} from "../../types/labs";

interface GrimorioViewProps {
  launchIntent?: LabsLaunchIntent | null;
  onNavigateToDecks: (deckId?: string) => void;
  onOpenForgiaPreview: () => void;
}

type CategoryFilter = "all" | "documented" | "synergies";

const PRIMARY_MODES: { id: "collection" | "deck" | "commander"; label: string }[] = [
  { id: "collection", label: "Collezione" },
  { id: "deck", label: "Mazzo" },
  { id: "commander", label: "Comandante" },
];

const WUBRG = ["W", "U", "B", "R", "G"] as const;

const ZONE_LABELS: Record<string, string> = {
  B: "Campo di battaglia",
  H: "Mano",
  G: "Cimitero",
  E: "Esilio",
  L: "Grimorio",
  C: "Zona di Comando",
};

function tierBadgeInfo(tier: VerificationTier): {
  label: string;
  badgeClass: string;
  cardBorderLeft: string;
  accentColor: string;
  icon: typeof BookOpen;
} {
  switch (tier) {
    case "documented_combo":
      return {
        label: "Combo documentata",
        badgeClass: "border-[var(--codex-gold)]/40 bg-[var(--codex-gold)]/10 text-[var(--codex-gold)]",
        cardBorderLeft: "border-l-[3px] border-l-[var(--codex-gold,#e2c285)]",
        accentColor: "var(--codex-gold,#e2c285)",
        icon: BookOpen,
      };
    case "deterministic_synergy":
      return {
        label: "Sinergia deterministica",
        badgeClass: "border-[var(--codex-cobalt)]/40 bg-[var(--codex-cobalt)]/15 text-sky-200",
        cardBorderLeft: "border-l-[3px] border-l-[var(--codex-cobalt,#3c5f8a)]",
        accentColor: "var(--codex-cobalt,#3c5f8a)",
        icon: Cpu,
      };
    case "mechanical_affinity":
      return {
        label: "Affinità meccanica",
        badgeClass: "border-[var(--codex-sage)]/40 bg-[var(--codex-sage)]/15 text-emerald-200",
        cardBorderLeft: "border-l-[3px] border-l-[var(--codex-sage,#4a7c59)]",
        accentColor: "var(--codex-sage,#4a7c59)",
        icon: Layers,
      };
    default:
      return {
        label: "Suggerimento euristico",
        badgeClass: "border-[var(--codex-ink-muted)]/40 bg-[var(--codex-ink-muted)]/10 text-[var(--codex-ink-muted)]",
        cardBorderLeft: "border-l-[3px] border-l-[var(--codex-ink-muted,#b5a690)]",
        accentColor: "var(--codex-ink-muted,#b5a690)",
        icon: Sparkles,
      };
  }
}

function summarizeResultIt(item: SynergyResult, effects: string[]): string {
  if (effects.length > 0) {
    const clean = effects[0].trim();
    if (item.verification_tier === "heuristic_synergy") {
      return `Possibile sinergia da verificare al tavolo: ${clean.charAt(0).toLowerCase()}${clean.slice(1)}`;
    }
    return clean;
  }
  if (item.notes.trim()) return item.notes.trim();
  switch (item.interaction_kind) {
    case "infinite_combo":
      return "Genera un ciclo ripetuto tra le carte indicate (verifica prerequisiti e stato iniziale).";
    case "win_condition":
      return "Può chiudere la partita quando tutti i prerequisiti sono soddisfatti.";
    case "value_engine":
      return "Produce un vantaggio ripetuto di risorse o carte durante la partita.";
    default:
      return "Le carte interagiscono positivamente secondo le loro meccaniche.";
  }
}

function pieceOwnershipStatus(piece: SynergyPieceStatus): { label: string; cls: string } {
  if (piece.owned_physical < piece.required_quantity) {
    const missing = piece.required_quantity - piece.owned_physical;
    return {
      label: `Mancante (${missing}×)`,
      cls: "border-rose-400/50 bg-rose-500/15 text-rose-200",
    };
  }
  if (piece.physically_available >= piece.required_quantity) {
    return {
      label: `Posseduta (${piece.physically_available}/${piece.owned_physical} libere)`,
      cls: "border-emerald-400/50 bg-emerald-500/15 text-emerald-200",
    };
  }
  if (piece.assigned_or_loaned > 0) {
    return {
      label: `In prestito / altro uso (${piece.owned_physical}×)`,
      cls: "border-amber-400/55 bg-amber-500/15 text-amber-200",
    };
  }
  return {
    label: `Posseduta (${piece.owned_physical}×)`,
    cls: "border-sky-400/50 bg-sky-500/15 text-sky-200",
  };
}

export function GrimorioView({
  launchIntent,
  onNavigateToDecks,
  onOpenForgiaPreview,
}: GrimorioViewProps) {
  const [mode, setMode] = useState<GrimorioMode>("collection");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [decks, setDecks] = useState<Deck[]>([]);
  const [selectedDeckId, setSelectedDeckId] = useState<string>("");
  const [commanderInput, setCommanderInput] = useState<string>("");
  const [selectedCards, setSelectedCards] = useState<string[]>([]);
  const [cardSearchQuery, setCardSearchQuery] = useState<string>("");
  const [catalogSuggestions, setCatalogSuggestions] = useState<CatalogCard[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>("");

  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);
  const [onlyOwned, setOnlyOwned] = useState<boolean>(false);
  const [onlyPhysicallyAvailable, setOnlyPhysicallyAvailable] = useState<boolean>(false);
  const [offlineOnly, setOfflineOnly] = useState<boolean>(false);
  const [colorFilter, setColorFilter] = useState<string[]>([]);
  const [formatFilter, setFormatFilter] = useState<string>("commander");
  const [showDoc, setShowDoc] = useState<boolean>(true);
  const [showDet, setShowDet] = useState<boolean>(true);
  const [showHeu, setShowHeu] = useState<boolean>(true);
  const [almostReadyOnly, setAlmostReadyOnly] = useState<boolean>(false);
  const [showGlossary, setShowGlossary] = useState<boolean>(false);
  const [showBookmarksOnly, setShowBookmarksOnly] = useState<boolean>(false);

  const [expandedHowById, setExpandedHowById] = useState<Record<string, boolean>>({});
  const [showOriginalEnById, setShowOriginalEnById] = useState<Record<string, boolean>>({});
  const [zoomedPiece, setZoomedPiece] = useState<SynergyPieceStatus | null>(null);

  const [snapshot, setSnapshot] = useState<AvailabilitySnapshot | null>(null);
  const [response, setResponse] = useState<GrimorioResponse | null>(null);
  const [bookmarks, setBookmarks] = useState<SynergyBookmark[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const loadDecksAndSnapshot = useCallback(async () => {
    try {
      const [deckList, snap, bm] = await Promise.all([
        collectionTools.listDecks(),
        labsApi.availabilitySnapshot(selectedDeckId || null),
        labsApi.listBookmarks(),
      ]);
      setDecks(deckList);
      setSnapshot(snap);
      setBookmarks(bm);
      if (!selectedDeckId && deckList.length > 0 && !launchIntent?.deckId) {
        setSelectedDeckId(deckList[0].id);
      }
    } catch (err) {
      setError(String(err));
    }
  }, [selectedDeckId, launchIntent?.deckId]);

  useEffect(() => {
    void loadDecksAndSnapshot();
  }, [loadDecksAndSnapshot]);

  const runAnalysis = useCallback(
    async (
      overrides?: Partial<{
        mode: GrimorioMode;
        category: CategoryFilter;
        deckId: string;
        deckName: string;
        commanderNames: string[];
        cardNames: string[];
        query: string;
        offlineOnly: boolean;
        onlyOwned: boolean;
      }>,
    ) => {
      const effectiveMode = overrides?.mode ?? mode;
      const effectiveCat = overrides?.category ?? categoryFilter;
      const effectiveDeckId = overrides?.deckId ?? selectedDeckId;
      const effectiveDeckObj = decks.find((d) => d.id === effectiveDeckId);
      const effectiveCommanders =
        overrides?.commanderNames ??
        commanderInput
          .split("+")
          .map((s) => s.trim())
          .filter(Boolean);
      const effectiveCards = overrides?.cardNames ?? selectedCards;
      const effectiveQuery = overrides?.query ?? searchQuery;
      const effectiveOffline = overrides?.offlineOnly ?? offlineOnly;
      const effectiveOnlyOwned = overrides?.onlyOwned ?? onlyOwned;

      const incDoc = effectiveCat === "all" ? showDoc : effectiveCat === "documented";
      const incDet = effectiveCat === "all" ? showDet : effectiveCat === "synergies";
      const incHeu = effectiveCat === "all" ? showHeu : effectiveCat === "synergies";

      setLoading(true);
      setError(null);
      try {
        const res = await labsApi.analyzeGrimorio({
          mode: effectiveMode,
          deck_id: effectiveMode === "deck" ? effectiveDeckId || null : null,
          deck_name:
            effectiveMode === "deck"
              ? overrides?.deckName ?? effectiveDeckObj?.name ?? null
              : null,
          commander_names:
            effectiveMode === "commander" ||
            effectiveMode === "discover" ||
            effectiveMode === "selected_cards"
              ? effectiveCommanders
              : [],
          card_names: effectiveCards,
          query: effectiveQuery.trim() || null,
          only_owned: effectiveOnlyOwned,
          only_physically_available: onlyPhysicallyAvailable,
          include_documented: incDoc,
          include_deterministic: incDet,
          include_heuristic: incHeu,
          color_identity_max: colorFilter.length > 0 ? colorFilter : null,
          format: formatFilter || null,
          offline_only: effectiveOffline,
          limit: 60,
        });
        setResponse(res);
      } catch (err) {
        setError(String(err));
      } finally {
        setLoading(false);
      }
    },
    [
      mode,
      categoryFilter,
      selectedDeckId,
      decks,
      commanderInput,
      selectedCards,
      searchQuery,
      onlyOwned,
      onlyPhysicallyAvailable,
      showDoc,
      showDet,
      showHeu,
      colorFilter,
      formatFilter,
      offlineOnly,
    ],
  );

  // Handle cross-module launches from Mazzi / Forgia
  useEffect(() => {
    if (!launchIntent) return;
    const targetMode = launchIntent.mode ?? (launchIntent.deckId ? "deck" : "collection");
    setMode(targetMode);
    if (launchIntent.deckId) setSelectedDeckId(launchIntent.deckId);
    if (launchIntent.commanderName) setCommanderInput(launchIntent.commanderName);
    if (launchIntent.selectedCards?.length) setSelectedCards(launchIntent.selectedCards);
    void runAnalysis({
      mode: targetMode,
      deckId: launchIntent.deckId,
      deckName: launchIntent.deckName,
      commanderNames: launchIntent.commanderName ? [launchIntent.commanderName] : [],
      cardNames: launchIntent.selectedCards ?? [],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launchIntent?.nonce]);

  // Initial local collection analysis on first mount (offline-first)
  useEffect(() => {
    if (!launchIntent && response === null) {
      void runAnalysis({ mode: "collection", offlineOnly: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Offline catalog suggestions for Commander / Selected Cards
  useEffect(() => {
    const q = cardSearchQuery.trim();
    if (q.length < 2) {
      setCatalogSuggestions([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void labsApi
        .searchCatalog(q, colorFilter.length ? colorFilter : null, 12)
        .then(setCatalogSuggestions)
        .catch(() => setCatalogSuggestions([]));
    }, 160);
    return () => window.clearTimeout(timer);
  }, [cardSearchQuery, colorFilter]);

  const toggleColor = (c: string) => {
    setColorFilter((prev) =>
      prev.includes(c) ? prev.filter((item) => item !== c) : [...prev, c],
    );
  };

  const addSelectedCard = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    if (mode === "commander") {
      setCommanderInput((prev) => {
        const existing = prev
          .split("+")
          .map((s) => s.trim())
          .filter(Boolean);
        if (existing.some((e) => e.toLowerCase() === clean.toLowerCase())) return prev;
        return [...existing, clean].slice(0, 2).join(" + ");
      });
    } else {
      setSelectedCards((prev) =>
        prev.some((c) => c.toLowerCase() === clean.toLowerCase()) ? prev : [...prev, clean],
      );
    }
    setCardSearchQuery("");
    setCatalogSuggestions([]);
  };

  const toggleBookmark = async (item: SynergyResult) => {
    const existing = bookmarks.find((b) => b.payload.id === item.id || b.title === item.title);
    try {
      if (existing) {
        await labsApi.deleteBookmark(existing.id);
        setBookmarks((prev) => prev.filter((b) => b.id !== existing.id));
      } else {
        const saved = await labsApi.saveBookmark(item);
        setBookmarks((prev) => [saved, ...prev]);
      }
    } catch (err) {
      setError(String(err));
    }
  };

  // Client-side instant search filter + relevance grouping
  const relevanceGroups = useMemo(() => {
    const rawList: SynergyResult[] = showBookmarksOnly
      ? bookmarks.map((b) => b.payload)
      : response?.results ?? [];

    const q = searchQuery.trim().toLowerCase();
    const filtered = rawList.filter((item) => {
      if (almostReadyOnly && (item.all_pieces_owned || item.missing_piece_names.length > 1)) {
        return false;
      }
      if (categoryFilter === "documented" && item.verification_tier !== "documented_combo") {
        return false;
      }
      if (categoryFilter === "synergies" && item.verification_tier === "documented_combo") {
        return false;
      }
      if (onlyOwned && !item.all_pieces_owned) return false;
      if (q && showBookmarksOnly) {
        const hit =
          item.title.toLowerCase().includes(q) ||
          item.cards.some(
            (c) =>
              c.name.toLowerCase().includes(q) ||
              (c.printed_name?.toLowerCase().includes(q) ?? false),
          ) ||
          item.effects.some((e) => e.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });

    const documentedCompatible: SynergyResult[] = [];
    const ownedSynergies: SynergyResult[] = [];
    const almostComplete: SynergyResult[] = [];
    const exploratory: SynergyResult[] = [];

    for (const item of filtered) {
      if (item.verification_tier === "documented_combo") {
        documentedCompatible.push(item);
      } else if (item.all_pieces_owned) {
        ownedSynergies.push(item);
      } else if (item.missing_piece_names.length <= 1) {
        almostComplete.push(item);
      } else {
        exploratory.push(item);
      }
    }

    return [
      {
        id: "documented",
        title: "Combo documentate e compatibili",
        subtitle: "Combinazioni verificate da Commander Spellbook con passaggi e prerequisiti.",
        items: documentedCompatible,
      },
      {
        id: "owned",
        title: "Sinergie con carte già possedute",
        subtitle: "Interazioni complete utilizzando le carte presenti nella tua collezione.",
        items: ownedSynergies,
      },
      {
        id: "almost",
        title: "Sinergie quasi complete",
        subtitle: "Manca al massimo una carta per completare l'interazione.",
        items: almostComplete,
      },
      {
        id: "exploratory",
        title: "Altre possibilità esplorative",
        subtitle: "Spunti tematici o interazioni che richiedono più carte o verifica al tavolo.",
        items: exploratory,
      },
    ].filter((g) => g.items.length > 0);
  }, [
    response,
    bookmarks,
    showBookmarksOnly,
    searchQuery,
    almostReadyOnly,
    categoryFilter,
    onlyOwned,
  ]);

  const totalDisplayed = useMemo(
    () => relevanceGroups.reduce((sum, group) => sum + group.items.length, 0),
    [relevanceGroups],
  );

  const activeAdvancedCount =
    Number(onlyOwned) +
    Number(onlyPhysicallyAvailable) +
    Number(almostReadyOnly) +
    Number(offlineOnly) +
    Number(colorFilter.length > 0) +
    Number(formatFilter === "") +
    Number(showBookmarksOnly) +
    Number(!showDoc || !showDet || !showHeu);

  return (
    <div className="space-y-4 min-w-0">
      {/* Essential Top Bar */}
      <section className="codex-paper-grain p-3 shadow-sm space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* 1. Search */}
          <div className="flex flex-1 min-w-[200px] h-9 items-center gap-2 rounded-lg border border-[var(--codex-border)] bg-[var(--codex-leather)] px-2.5 text-xs text-[var(--codex-ink-paper)]">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--codex-ink-muted)]" aria-hidden="true" />
            <input
              type="text"
              aria-label="Cerca nel Grimorio"
              data-grimorio-search="true"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  setShowBookmarksOnly(false);
                  void runAnalysis();
                }
              }}
              placeholder="Cerca carta, effetto o combo (es. mana, pedine, blink)…"
              className="w-full bg-transparent text-xs text-[var(--codex-ink-paper)] outline-none placeholder:text-[var(--codex-ink-muted)]"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Pulisci ricerca"
                onClick={() => {
                  setSearchQuery("");
                  void runAnalysis({ query: "" });
                }}
                className="text-[var(--codex-ink-muted)] hover:text-[var(--codex-ink-paper)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* 2. Analysis Mode: Collezione / Mazzo / Comandante via Codex Bookmark Tabs */}
          <div
            className="codex-tabs inline-flex h-9 items-center"
            role="group"
            aria-label="Modalità di analisi"
          >
            {PRIMARY_MODES.map((m) => {
              const active = mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  data-grimorio-mode={m.id}
                  aria-selected={active}
                  aria-pressed={active}
                  onClick={() => {
                    setShowBookmarksOnly(false);
                    setMode(m.id);
                    if (m.id === "collection") {
                      void runAnalysis({ mode: "collection" });
                    }
                  }}
                  className={`codex-bookmark-tab h-full text-xs font-semibold ${
                    active ? "is-active" : ""
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>

          {/* 3. Selection: Combo documentate vs Sinergie */}
          <select
            aria-label="Tipo di interazioni"
            data-grimorio-category="true"
            value={categoryFilter}
            onChange={(e) => {
              const next = e.target.value as CategoryFilter;
              setCategoryFilter(next);
              void runAnalysis({ category: next });
            }}
            className="h-9 rounded-lg border border-[var(--codex-border)] bg-[var(--codex-leather)] px-2.5 text-xs font-medium text-[var(--codex-ink-paper)] outline-none"
          >
            <option value="all">Combo e Sinergie</option>
            <option value="documented">Solo Combo documentate</option>
            <option value="synergies">Solo Sinergie</option>
          </select>

          {/* 4. Advanced Filters toggle */}
          <button
            type="button"
            data-grimorio-advanced-toggle="true"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((v) => !v)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${
              showAdvanced || activeAdvancedCount > 0
                ? "border-[var(--codex-brass)] bg-[var(--codex-parchment-warm)] text-[var(--codex-gold)]"
                : "border-[var(--codex-border)] bg-[var(--codex-leather)] text-[var(--codex-ink-muted)] hover:text-[var(--codex-ink-paper)] hover:border-[var(--codex-brass)]"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            Filtri
            {activeAdvancedCount > 0 && (
              <span className="rounded-full bg-[var(--codex-gold)] px-1.5 py-0.2 text-[10px] font-bold text-[#1c1612]">
                {activeAdvancedCount}
              </span>
            )}
          </button>

          <button
            type="button"
            disabled={loading}
            data-grimorio-analyze="true"
            onClick={() => {
              setShowBookmarksOnly(false);
              void runAnalysis();
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--codex-gold)] bg-[var(--codex-brass)] px-3.5 text-xs font-semibold text-[#1c1612] shadow-sm hover:bg-[var(--codex-gold)] disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Analizza
          </button>
        </div>

        {/* Contextual Input only when Deck, Commander, or Forgia selected_cards is active */}
        {mode === "deck" && (
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--codex-border)]">
            <select
              aria-label="Seleziona mazzo per Grimorio"
              value={selectedDeckId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedDeckId(nextId);
                if (nextId) void runAnalysis({ mode: "deck", deckId: nextId });
              }}
              className="flex-1 min-w-[200px] h-8 rounded-lg border border-[var(--codex-border)] bg-[var(--codex-leather)] px-2.5 text-xs text-[var(--codex-ink-paper)] outline-none"
            >
              {decks.length === 0 ? (
                <option value="">Nessun mazzo salvato in Mazzi</option>
              ) : (
                decks.map((deck) => (
                  <option key={deck.id} value={deck.id}>
                    {deck.name} ({(deck.cards ?? []).reduce((s, c) => s + c.quantity, 0)} carte)
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              onClick={() => onNavigateToDecks(selectedDeckId || undefined)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--codex-border)] bg-[var(--codex-leather)] px-2.5 text-xs text-[var(--codex-ink-paper)] hover:border-[var(--codex-brass)]"
            >
              <FolderGit2 className="h-3.5 w-3.5" aria-hidden="true" /> Apri in Mazzi
            </button>
          </div>
        )}

        {(mode === "commander" || mode === "selected_cards") && (
          <div className="space-y-2 pt-1 border-t border-[var(--mana-border-subtle)]">
            {mode === "commander" ? (
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  aria-label="Nome comandante"
                  value={commanderInput}
                  onChange={(e) => setCommanderInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void runAnalysis();
                  }}
                  placeholder="Comandante (es. Krenko, Mob Boss oppure Atraxa + Partner)…"
                  className="flex-1 min-w-[200px] h-8 rounded-lg border border-[var(--mana-border-subtle)] bg-[var(--mana-surface-raised)] px-2.5 text-xs text-slate-100 outline-none"
                />
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-slate-400">Selezione da Forgia ({selectedCards.length} carte):</span>
                {selectedCards.slice(0, 6).map((c) => (
                  <span
                    key={c}
                    className="inline-flex items-center gap-1 rounded-full border border-sky-400/40 bg-sky-500/15 px-2 py-0.5 text-[11px] text-sky-100"
                  >
                    {c}
                    <button
                      type="button"
                      aria-label={`Rimuovi ${c}`}
                      onClick={() =>
                        setSelectedCards((prev) => prev.filter((item) => item !== c))
                      }
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                {selectedCards.length > 6 && (
                  <span className="text-[11px] text-slate-400">+{selectedCards.length - 6} altre</span>
                )}
              </div>
            )}

            <div className="relative">
              <input
                type="text"
                value={cardSearchQuery}
                onChange={(e) => setCardSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && cardSearchQuery.trim()) {
                    e.preventDefault();
                    addSelectedCard(cardSearchQuery);
                  }
                }}
                placeholder="Suggerimenti rapidi dal catalogo locale (digita almeno 2 caratteri)…"
                className="w-full h-8 rounded-lg border border-[var(--mana-border-subtle)] bg-[var(--mana-surface-raised)] px-2.5 text-xs text-slate-200 outline-none focus:border-amber-400/50"
              />
              {catalogSuggestions.length > 0 && (
                <div className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-[var(--mana-border-subtle)] bg-[var(--mana-surface)] p-1 shadow-2xl">
                  {catalogSuggestions.map((card) => (
                    <button
                      key={card.canonical_key}
                      type="button"
                      onClick={() => addSelectedCard(card.name)}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-[var(--mana-surface-raised)]"
                    >
                      <span className="font-medium text-slate-100 truncate">{card.name}</span>
                      <span className="shrink-0 text-[11px] text-slate-400">{card.type_line}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Expandable Advanced Filters Drawer */}
        {showAdvanced && (
          <div
            data-grimorio-advanced-panel="true"
            className="mt-2 space-y-2.5 rounded-lg border border-[var(--mana-border-subtle)] bg-[var(--mana-surface-raised)] p-3 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--mana-border-subtle)] bg-[var(--mana-surface)] px-2.5 py-1 text-slate-200">
                <input
                  type="checkbox"
                  checked={onlyOwned}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setOnlyOwned(next);
                    void runAnalysis({ onlyOwned: next });
                  }}
                />
                Solo carte possedute
              </label>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--mana-border-subtle)] bg-[var(--mana-surface)] px-2.5 py-1 text-slate-200">
                <input
                  type="checkbox"
                  checked={onlyPhysicallyAvailable}
                  onChange={(e) => setOnlyPhysicallyAvailable(e.target.checked)}
                />
                Solo copie fisiche libere
              </label>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--mana-border-subtle)] bg-[var(--mana-surface)] px-2.5 py-1 text-slate-200">
                <input
                  type="checkbox"
                  checked={almostReadyOnly}
                  onChange={(e) => setAlmostReadyOnly(e.target.checked)}
                />
                Quasi complete (-1 carta)
              </label>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--mana-border-subtle)] bg-[var(--mana-surface)] px-2.5 py-1 text-slate-200">
                <input
                  type="checkbox"
                  checked={offlineOnly}
                  onChange={(e) => setOfflineOnly(e.target.checked)}
                />
                <WifiOff className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                Modalità offline
              </label>

              <div className="inline-flex items-center gap-1 rounded-md border border-[var(--mana-border-subtle)] bg-[var(--mana-surface)] px-2 py-1">
                <span className="text-slate-400 mr-1">Colori:</span>
                {WUBRG.map((col) => {
                  const active = colorFilter.includes(col);
                  return (
                    <button
                      key={col}
                      type="button"
                      onClick={() => toggleColor(col)}
                      className={`h-5 w-5 rounded text-[11px] font-bold transition-colors ${
                        active
                          ? "bg-[var(--mana-gold,#f7d996)] text-slate-950"
                          : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                      }`}
                    >
                      {col}
                    </button>
                  );
                })}
              </div>

              <select
                aria-label="Filtro formato Grimorio"
                value={formatFilter}
                onChange={(e) => setFormatFilter(e.target.value)}
                className="rounded-md border border-[var(--mana-border-subtle)] bg-[var(--mana-surface)] px-2.5 py-1 text-slate-200 outline-none"
              >
                <option value="commander">Formato: Commander</option>
                <option value="">Tutti i formati</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--mana-border-subtle)] pt-2">
              <div className="flex flex-wrap items-center gap-3 text-slate-300">
                <span className="text-slate-400">Livelli:</span>
                <label className="inline-flex cursor-pointer items-center gap-1 text-amber-200">
                  <input
                    type="checkbox"
                    checked={showDoc}
                    onChange={(e) => setShowDoc(e.target.checked)}
                  />
                  Combo doc.
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1 text-sky-200">
                  <input
                    type="checkbox"
                    checked={showDet}
                    onChange={(e) => setShowDet(e.target.checked)}
                  />
                  Sinergie det.
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1 text-slate-300">
                  <input
                    type="checkbox"
                    checked={showHeu}
                    onChange={(e) => setShowHeu(e.target.checked)}
                  />
                  Suggerimenti
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-grimorio-bookmarks-filter="true"
                  aria-pressed={showBookmarksOnly}
                  onClick={() => setShowBookmarksOnly((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 transition-colors ${
                    showBookmarksOnly
                      ? "border-amber-400 bg-amber-500/20 text-amber-200"
                      : "border-[var(--mana-border-subtle)] bg-[var(--mana-surface)] text-slate-300 hover:text-white"
                  }`}
                >
                  <BookmarkCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Segnalibri ({bookmarks.length})
                </button>
                <button
                  type="button"
                  data-grimorio-glossary-toggle="true"
                  aria-expanded={showGlossary}
                  onClick={() => setShowGlossary((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--mana-border-subtle)] bg-[var(--mana-surface)] px-2.5 py-1 text-slate-300 hover:text-white"
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  Glossario
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("discover");
                    void runAnalysis({ mode: "discover" });
                  }}
                  className="rounded-lg border border-[var(--mana-border-subtle)] bg-[var(--mana-surface)] px-2.5 py-1 text-slate-300 hover:text-white"
                >
                  Esplora anche carte mancanti
                </button>
              </div>
            </div>

            {(snapshot || response) && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--mana-border-subtle)] pt-2 text-[11px] text-slate-400">
                {snapshot && (
                  <span>
                    Inventario: <b>{snapshot.total_owned_copies}</b> copie possedute ·{" "}
                    <b className="text-emerald-300">{snapshot.total_physically_available}</b> libere ·{" "}
                    <b className="text-amber-300">{snapshot.total_assigned_copies}</b> assegnate/prestate
                  </span>
                )}
                {response && (
                  <span className="font-mono">
                    {response.scope_label} · {response.telemetry.elapsed_ms} ms · {response.telemetry.catalog_cards_inspected} carte · Spellbook: {response.telemetry.spellbook_status}
                  </span>
                )}
              </div>
            )}

            {showGlossary && (
              <div className="grid gap-2 rounded-lg border border-[var(--mana-border-subtle)] bg-[var(--mana-surface)] p-2.5 sm:grid-cols-2 lg:grid-cols-4 text-[11px] text-slate-300">
                <div>
                  <strong className="text-amber-200">Combo documentata</strong>
                  <p className="text-slate-400">Sequenza verificata su Commander Spellbook con prerequisiti e risultato certificati.</p>
                </div>
                <div>
                  <strong className="text-sky-200">Sinergia deterministica</strong>
                  <p className="text-slate-400">Regola meccanica certa dedotta direttamente dal testo Oracle locale.</p>
                </div>
                <div>
                  <strong className="text-indigo-200">Affinità meccanica</strong>
                  <p className="text-slate-400">Complementarità diretta tra inneschi, tribù o motori di risorse.</p>
                </div>
                <div>
                  <strong className="text-slate-200">Suggerimento da verificare</strong>
                  <p className="text-slate-400">Spunto euristico da confermare manualmente; non è una prova regolamentare.</p>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {response?.warnings.map((w, idx) => (
        <div
          key={idx}
          role="status"
          className="flex items-start gap-2 rounded-xl border border-amber-500/45 bg-amber-950/30 px-4 py-2.5 text-xs text-amber-100"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <span>{w}</span>
        </div>
      ))}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-500/50 bg-rose-950/40 px-4 py-3 text-sm text-rose-100"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Results Grouped by Relevance */}
      {totalDisplayed === 0 && !loading ? (
        <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-8 text-center">
          <Layers className="mx-auto h-8 w-8 text-slate-500" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-slate-200">
            {showBookmarksOnly
              ? "Nessun segnalibro salvato nel Grimorio."
              : "Nessuna combo o sinergia trovata con i criteri correnti."}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Prova a cambiare ricerca o modalità, oppure apri i Filtri avanzati.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {relevanceGroups.map((group) => (
            <section key={group.id} data-grimorio-group={group.id} className="space-y-3">
              <div className="border-b border-[var(--codex-border)] pb-2">
                <h2 className="flex items-center gap-2 text-base font-bold text-[var(--codex-ink-paper)] font-serif">
                  <span>{group.title}</span>
                  <span className="rounded-full bg-[var(--codex-leather-deep)] border border-[var(--codex-border)] px-2 py-0.5 text-xs font-semibold text-[var(--codex-gold)]">
                    {group.items.length}
                  </span>
                </h2>
                <p className="mt-0.5 text-xs text-[var(--codex-ink-muted)]">{group.subtitle}</p>
              </div>

              {/* Single-column spacious illustrated cards */}
              <div className="space-y-4">
                {group.items.map((item) => {
                  const tier = tierBadgeInfo(item.verification_tier);
                  const TierIcon = tier.icon;
                  const saved = bookmarks.some(
                    (b) => b.payload.id === item.id || b.title === item.title,
                  );
                  const isExpanded = Boolean(expandedHowById[item.id]);
                  const showEnglish = Boolean(showOriginalEnById[item.id]);
                  const activeEffects =
                    showEnglish && item.original_effects_en?.length
                      ? item.original_effects_en
                      : item.effects;
                  const activePrereqs =
                    showEnglish && item.original_prerequisites_en?.length
                      ? item.original_prerequisites_en
                      : item.prerequisites;
                  const activeSteps =
                    showEnglish && item.original_steps_en?.length
                      ? item.original_steps_en
                      : item.steps;
                  const summary = summarizeResultIt(item, activeEffects);

                  return (
                    <article
                      key={item.id}
                      data-grimorio-card={item.id}
                      className={`codex-paper-grain p-3 shadow-sm hover:border-[var(--codex-brass)] transition-colors space-y-2.5 ${tier.cardBorderLeft}`}
                    >
                      {/* Header on 1 row: Tier Badge, Title, Ownership Status, Action Buttons */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${tier.badgeClass}`}
                          >
                            <TierIcon className="h-3 w-3" aria-hidden="true" />
                            {tier.label}
                          </span>

                          <h3 className="text-sm font-bold text-[var(--codex-ink-paper)] font-serif truncate">
                            {item.title}
                          </h3>

                          {item.all_pieces_physically_available ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--codex-sage)]/40 bg-[var(--codex-sage)]/15 px-2 py-0.5 text-[11px] text-[var(--codex-sage)]">
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                              Libere
                            </span>
                          ) : item.all_pieces_owned ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--codex-gold)]/40 bg-[var(--codex-gold)]/15 px-2 py-0.5 text-[11px] text-[var(--codex-gold)]">
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              Altro uso
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--codex-wax-red)]/40 bg-[var(--codex-wax-red)]/15 px-2 py-0.5 text-[11px] text-rose-300">
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              Mancanti: {item.missing_piece_names.join(", ")}
                            </span>
                          )}
                        </div>

                        <div className="inline-flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            aria-label={saved ? "Rimuovi dai segnalibri" : "Salva nei segnalibri"}
                            onClick={() => void toggleBookmark(item)}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition ${
                              saved
                                ? "border-[var(--codex-gold)] bg-[var(--codex-gold)]/20 text-[var(--codex-gold)]"
                                : "border-[var(--codex-border)] bg-[var(--codex-leather)] text-[var(--codex-ink-muted)] hover:text-[var(--codex-ink-paper)] hover:bg-[var(--codex-parchment-warm)]"
                            }`}
                          >
                            {saved ? (
                              <BookmarkCheck className="h-3 w-3" aria-hidden="true" />
                            ) : (
                              <BookmarkPlus className="h-3 w-3" aria-hidden="true" />
                            )}
                            {saved ? "Salvata" : "Salva"}
                          </button>

                          <button
                            type="button"
                            data-grimorio-how-btn={item.id}
                            aria-expanded={isExpanded}
                            onClick={() =>
                              setExpandedHowById((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--codex-border)] bg-[var(--codex-leather)] px-2 py-1 text-xs text-[var(--codex-ink-muted)] hover:text-[var(--codex-ink-paper)] hover:bg-[var(--codex-parchment-warm)]"
                          >
                            {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                            {isExpanded ? "Comprimi" : "Dettagli"}
                          </button>
                        </div>
                      </div>

                      {/* Result Summary Sentence */}
                      <p className="text-xs text-[var(--codex-ink-paper)] leading-relaxed">
                        <strong className="text-[var(--codex-gold)] font-medium">Risultato: </strong>
                        {summary}
                      </p>

                      {/* Involved Cards (40x56px thumbnails, minimal inline badges) */}
                      <div className="grid gap-2 grid-cols-2 lg:grid-cols-3">
                        {item.cards.map((piece) => {
                          const status = pieceOwnershipStatus(piece);
                          const displayName =
                            piece.printed_name && piece.printed_name !== piece.name
                              ? piece.printed_name
                              : piece.name;
                          return (
                            <div
                              key={piece.name}
                              className="flex items-center gap-2 rounded-lg border border-[var(--codex-border)] bg-[var(--codex-leather)] p-1.5 min-w-0"
                            >
                              <button
                                type="button"
                                onClick={() => setZoomedPiece(piece)}
                                title={`Ingrandisci ${displayName}`}
                                className="group relative h-14 w-10 shrink-0 overflow-hidden rounded border border-[var(--codex-border)] bg-[var(--codex-leather-deep)] hover:border-[var(--codex-gold)] transition-colors"
                              >
                                <CardImage
                                  scryfallId={piece.scryfall_id}
                                  remoteUrl={piece.image_normal || piece.image_small}
                                  size="small"
                                  alt={displayName}
                                  cacheOnly={offlineOnly}
                                  className="h-full w-full object-cover"
                                />
                              </button>
                              <div className="min-w-0 flex-1 space-y-0.5 text-xs">
                                <div className="font-semibold text-[var(--codex-ink-paper)] truncate" title={displayName}>
                                  {piece.required_quantity > 1 ? `${piece.required_quantity}× ` : ""}{displayName}
                                </div>
                                <div className="flex flex-wrap items-center gap-1">
                                  <span className={`inline-block rounded px-1.5 py-0.2 text-[10px] font-medium leading-none ${status.cls}`}>
                                    {status.label}
                                  </span>
                                  {piece.zones && piece.zones.length > 0 && (
                                    <span className="text-[10px] text-[var(--codex-ink-muted)]">
                                      {piece.zones.map((z) => ZONE_LABELS[z] ?? z).join(" / ")}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Compact Footer when not expanded */}
                      {!isExpanded && (item.source_label || item.mana_needed) && (
                        <div className="flex items-center justify-between text-[11px] text-[var(--codex-ink-muted)] pt-1 border-t border-[var(--codex-border)]">
                          <span>Fonte: {item.source_label}</span>
                          {item.mana_needed && (
                            <span className="text-[var(--codex-gold)] font-mono">Mana: {item.mana_needed}</span>
                          )}
                        </div>
                      )}

                      {isExpanded && (
                        <div
                          data-grimorio-how-panel={item.id}
                          className="rounded-xl border border-[var(--codex-border)] bg-[var(--codex-leather-deep)] p-4 space-y-3 text-xs text-[var(--codex-ink-paper)]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] text-slate-400">
                              Livello di verifica: <strong className="text-slate-200">{item.verification_label}</strong>
                              {" · "}
                              Fonte: <strong className="text-slate-200">{item.source_label}</strong>
                            </span>
                            <div className="flex items-center gap-2">
                              {(item.has_assisted_translation ||
                                item.original_steps_en?.length ||
                                item.original_effects_en?.length) && (
                                <button
                                  type="button"
                                  data-grimorio-toggle-en={item.id}
                                  onClick={() =>
                                    setShowOriginalEnById((prev) => ({
                                      ...prev,
                                      [item.id]: !prev[item.id],
                                    }))
                                  }
                                  className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:border-sky-400/50"
                                >
                                  {showEnglish
                                    ? "Torna al testo in italiano"
                                    : "Mostra testo originale inglese"}
                                </button>
                              )}
                              {item.source_url && (
                                <a
                                  href={item.source_url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:border-amber-400/50"
                                >
                                  Fonte originale <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                </a>
                              )}
                            </div>
                          </div>

                          {activeSteps.length > 0 && (
                            <div>
                              <h4 className="font-semibold text-sky-200 mb-1">Sequenza passo dopo passo</h4>
                              <ol className="list-decimal space-y-1 pl-5 text-slate-200 leading-relaxed">
                                {activeSteps.map((st, idx) => (
                                  <li key={idx}>{st}</li>
                                ))}
                              </ol>
                            </div>
                          )}

                          {(activePrereqs.length > 0 || item.requirements.length > 0) && (
                            <div>
                              <h4 className="font-semibold text-amber-200 mb-1">Prerequisiti</h4>
                              <ul className="list-disc space-y-0.5 pl-5 text-slate-300">
                                {activePrereqs.map((pr, idx) => (
                                  <li key={idx}>{pr}</li>
                                ))}
                                {item.requirements.map((req, idx) => (
                                  <li key={`req-${idx}`}>{req}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {(item.notes || item.bracket_warnings.length > 0) && (
                            <div className="space-y-1.5 border-t border-slate-800 pt-2">
                              <h4 className="font-semibold text-slate-300">Limitazioni e avvisi</h4>
                              {item.notes && <p className="text-slate-300 leading-relaxed">{item.notes}</p>}
                              {item.bracket_warnings.map((w, wi) => (
                                <div
                                  key={wi}
                                  className="rounded-md border border-amber-500/40 bg-amber-950/30 px-2.5 py-1.5 text-[11px] text-amber-100"
                                >
                                  <b>{w.title}:</b> {w.detail}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Link to Forgia */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/75 px-4 py-3 text-xs text-slate-300">
        <span>
          Vuoi costruire un mazzo Commander attorno a queste carte? Passa alla <b>Forgia dei Comandanti</b>.
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-grimorio-open-forgia="true"
            onClick={onOpenForgiaPreview}
            className="rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-1.5 font-medium text-amber-100 hover:bg-amber-500/25"
          >
            Apri Forgia dei Comandanti
          </button>
          {bookmarks.length > 0 && showBookmarksOnly && (
            <button
              type="button"
              onClick={async () => {
                for (const bm of bookmarks) {
                  await labsApi.deleteBookmark(bm.id);
                }
                setBookmarks([]);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-950/40 px-2.5 py-1.5 text-rose-200 hover:bg-rose-900/50"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Svuota segnalibri
            </button>
          )}
        </div>
      </section>

      {/* Card Zoom Modal */}
      {zoomedPiece && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setZoomedPiece(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-amber-400/50 bg-slate-950 p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-amber-100">
                  {zoomedPiece.printed_name && zoomedPiece.printed_name !== zoomedPiece.name
                    ? zoomedPiece.printed_name
                    : zoomedPiece.name}
                </h4>
                {zoomedPiece.printed_name && zoomedPiece.printed_name !== zoomedPiece.name && (
                  <p className="text-[11px] text-slate-400">Nome Oracle: {zoomedPiece.name}</p>
                )}
                {zoomedPiece.type_line && (
                  <p className="text-xs text-slate-300 mt-0.5">
                    {zoomedPiece.type_line}
                    {zoomedPiece.mana_cost ? ` · ${zoomedPiece.mana_cost}` : ""}
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label="Chiudi anteprima"
                onClick={() => setZoomedPiece(null)}
                className="rounded-lg border border-slate-700 p-1 text-slate-300 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mx-auto w-72 overflow-hidden rounded-xl border border-slate-700 bg-slate-900" style={{ aspectRatio: "63 / 88" }}>
              <CardImage
                scryfallId={zoomedPiece.scryfall_id}
                remoteUrl={zoomedPiece.image_normal || zoomedPiece.image_small}
                size="normal"
                alt={zoomedPiece.name}
                cacheOnly={offlineOnly}
                className="h-full w-full"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 border-t border-slate-800 pt-2">
              <span>
                Possedute: <b>{zoomedPiece.owned_physical}</b> · Libere:{" "}
                <b>{zoomedPiece.physically_available}</b>
              </span>
              {zoomedPiece.price_eur_cents != null && (
                <span className="font-mono text-amber-200">
                  Stima EUR: {(zoomedPiece.price_eur_cents / 100).toFixed(2).replace(".", ",")} €
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
