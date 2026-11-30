import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Filter,
  Globe,
  LayoutGrid,
  List,
  Loader2,
  RotateCw,
  Sparkles,
  Tag,
} from "lucide-react";
import { CardFacts } from "../../components/CardFacts";
import { CardImage } from "../../components/CardImage";
import { ChangePrintingModal } from "../../components/ChangePrintingModal";
import { Modal } from "../../components/Modal";
import { cardFaces, cardRules, needsPrintedRules } from "../../components/cardFactsData";
import { api } from "../../services/api";
import { collectionTools } from "../../services/collectionTools";
import { deckLanguages } from "../deckList";
import { formatRateLimitNotice, isScryfallRateLimitError } from "../../utils/scryfallRateLimit";
import type { ScryfallSearchResult } from "../../types";
import type { ForgeCardEntry, ForgeProposal } from "../../types/forge";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIEW_MODE_KEY = "manateca:forgia-view-mode";

export function forgeCardIdentityKey(entry: Pick<ForgeCardEntry, "name" | "oracle_id">): string {
  if (entry.oracle_id && UUID_REGEX.test(entry.oracle_id.trim())) {
    return `oid:${entry.oracle_id.trim().toLowerCase()}`;
  }
  return `name:${entry.name.trim().toLowerCase()}`;
}

function formatEurCents(cents: number): string {
  return `${(cents / 100).toFixed(2).replace(".", ",")} €`;
}

function availabilityBadge(status: string): { label: string; cls: string } {
  switch (status) {
    case "physically_free":
      return {
        label: "Posseduta · libera",
        cls: "border-emerald-400/50 bg-emerald-500/15 text-emerald-200",
      };
    case "owned_loaned":
      return {
        label: "Posseduta · in prestito",
        cls: "border-amber-400/50 bg-amber-500/15 text-amber-200",
      };
    case "owned_in_other_deck":
      return {
        label: "Posseduta · in altro mazzo",
        cls: "border-sky-400/50 bg-sky-500/15 text-sky-200",
      };
    case "missing_basic_standard":
      return {
        label: "Mancante · terra base",
        cls: "border-indigo-400/50 bg-indigo-500/15 text-indigo-200",
      };
    default:
      return {
        label: "Mancante",
        cls: "border-rose-400/50 bg-rose-500/15 text-rose-200",
      };
  }
}

function clampHoverPosition(x: number, y: number, width = 264, height = 392) {
  if (typeof window === "undefined") return { left: x, top: y };
  const margin = 10;
  const preferRight = x + width + margin < window.innerWidth;
  const left = preferRight
    ? Math.min(x, window.innerWidth - width - margin)
    : Math.max(margin, x - width - 16);
  const top = Math.max(margin, Math.min(y, window.innerHeight - height - margin));
  return { left, top };
}

interface ForgeProposalCardsProps {
  proposal: ForgeProposal;
  roleFilter: string;
  setRoleFilter: (value: string) => void;
  availabilityFilter: string;
  setAvailabilityFilter: (value: string) => void;
  roleBuckets: string[];
  offlineOnly: boolean;
  displayLanguage: string;
  setDisplayLanguage: (lang: string) => void;
  selectedPrintings: Record<string, ScryfallSearchResult>;
  onSelectPrinting: (card: ForgeCardEntry, printing: ScryfallSearchResult) => void;
  onResetPrinting?: (card: ForgeCardEntry) => void;
}

export function ForgeProposalCards({
  proposal,
  roleFilter,
  setRoleFilter,
  availabilityFilter,
  setAvailabilityFilter,
  roleBuckets,
  offlineOnly,
  displayLanguage,
  setDisplayLanguage,
  selectedPrintings,
  onSelectPrinting,
  onResetPrinting,
}: ForgeProposalCardsProps) {
  const [viewMode, setViewMode] = useState<"grid" | "list">(() => {
    try {
      return sessionStorage.getItem(VIEW_MODE_KEY) === "list" ? "list" : "grid";
    } catch {
      return "grid";
    }
  });
  const updateViewMode = (mode: "grid" | "list") => {
    setViewMode(mode);
    try {
      sessionStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {
      /* sessionStorage may be unavailable */
    }
  };

  const [metadata, setMetadata] = useState<ScryfallSearchResult[]>([]);
  const [missingLangKeys, setMissingLangKeys] = useState<Set<string>>(() => new Set());
  const [loadingPrintings, setLoadingPrintings] = useState(false);
  const [langNotice, setLangNotice] = useState<string | null>(null);
  const attemptedBatches = useRef(new Set<string>());

  const [hoverState, setHoverState] = useState<{
    entry: ForgeCardEntry;
    printing?: ScryfallSearchResult;
    x: number;
    y: number;
  } | null>(null);

  const [inspectedEntry, setInspectedEntry] = useState<ForgeCardEntry | null>(null);
  const [inspectorFaceIdx, setInspectorFaceIdx] = useState(0);
  const [inspectorLoadingDetails, setInspectorLoadingDetails] = useState(false);
  const [changingPrintingFor, setChangingPrintingFor] = useState<ForgeCardEntry | null>(null);

  const proposalNames = useMemo(
    () => Array.from(new Set(proposal.cards.map((c) => c.name))),
    [proposal.cards],
  );
  const proposalPrintingIds = useMemo(
    () =>
      Array.from(
        new Set(
          proposal.cards
            .map((c) => c.scryfall_id)
            .filter((id): id is string => Boolean(id && UUID_REGEX.test(id))),
        ),
      ),
    [proposal.cards],
  );
  const batchKey = useMemo(
    () => JSON.stringify([proposal.id, displayLanguage, offlineOnly, proposalNames.length]),
    [proposal.id, displayLanguage, offlineOnly, proposalNames.length],
  );

  useEffect(() => {
    let cancelled = false;
    setLangNotice(null);
    if (proposalNames.length === 0) return;

    const loadCards = async () => {
      setLoadingPrintings(true);
      try {
        const cached = await collectionTools.deckCachedCards(
          proposalNames,
          proposalPrintingIds,
          displayLanguage,
        );
        if (cancelled) return;
        setMetadata((prev) => {
          const merged = new Map<string, ScryfallSearchResult>();
          for (const card of [...prev, ...cached]) {
            merged.set(card.scryfall_id, card);
          }
          return Array.from(merged.values());
        });

        if (offlineOnly || (typeof navigator !== "undefined" && !navigator.onLine)) {
          return;
        }

        const cachedByNameLang = new Set(
          cached
            .filter((c) => c.lang?.toLowerCase() === displayLanguage.toLowerCase())
            .map((c) => c.name.trim().toLowerCase()),
        );
        const missingForLang = proposal.cards.filter(
          (entry) =>
            !cachedByNameLang.has(entry.name.trim().toLowerCase()) &&
            !attemptedBatches.current.has(`${displayLanguage}:${entry.name.toLowerCase()}`),
        );

        if (missingForLang.length > 0) {
          for (const item of missingForLang) {
            attemptedBatches.current.add(`${displayLanguage}:${item.name.toLowerCase()}`);
          }
          const outcomes = await collectionTools.resolvePrintLangBatch(
            missingForLang.map((c) => ({
              name: c.name,
              oracle_id: c.oracle_id ?? null,
            })),
            displayLanguage,
          );
          if (cancelled) return;

          const resolvedCards: ScryfallSearchResult[] = [];
          const missingOfficial: string[] = [];
          for (const outcome of outcomes) {
            if (outcome.card) resolvedCards.push(outcome.card);
            if (outcome.official_print_missing) {
              missingOfficial.push(outcome.name.trim().toLowerCase());
            }
          }
          if (resolvedCards.length > 0) {
            setMetadata((prev) => {
              const merged = new Map<string, ScryfallSearchResult>();
              for (const card of [...resolvedCards, ...prev]) {
                merged.set(card.scryfall_id, card);
              }
              return Array.from(merged.values());
            });
          }
          if (missingOfficial.length > 0) {
            setMissingLangKeys((prev) => {
              const next = new Set(prev);
              for (const n of missingOfficial) next.add(`${displayLanguage}:${n}`);
              return next;
            });
          }
        }
      } catch (error) {
        if (!cancelled) {
          if (isScryfallRateLimitError(error)) {
            for (const entry of proposal.cards) {
              attemptedBatches.current.delete(`${displayLanguage}:${entry.name.toLowerCase()}`);
            }
            setLangNotice(formatRateLimitNotice(error, true));
          }
        }
      } finally {
        if (!cancelled) setLoadingPrintings(false);
      }
    };

    void loadCards();
    return () => {
      cancelled = true;
    };
  }, [batchKey, proposal.cards, proposalNames, proposalPrintingIds, displayLanguage, offlineOnly]);

  const resolveCard = useCallback(
    (entry: ForgeCardEntry): { printing?: ScryfallSearchResult; isFallbackLang: boolean; isPinned: boolean } => {
      const idKey = forgeCardIdentityKey(entry);
      const pinned = selectedPrintings[idKey];
      if (pinned) {
        return {
          printing: pinned,
          isFallbackLang: Boolean(
            pinned.lang && pinned.lang.toLowerCase() !== displayLanguage.toLowerCase(),
          ),
          isPinned: true,
        };
      }
      const lowerName = entry.name.trim().toLowerCase();
      const matches = metadata.filter(
        (card) =>
          (entry.oracle_id && card.oracle_id && card.oracle_id === entry.oracle_id) ||
          card.name.trim().toLowerCase() === lowerName ||
          card.printed_name?.trim().toLowerCase() === lowerName,
      );
      const langMatch = matches.find(
        (card) => card.lang?.toLowerCase() === displayLanguage.toLowerCase(),
      );
      if (langMatch) {
        return { printing: langMatch, isFallbackLang: false, isPinned: false };
      }
      const exactIdMatch = entry.scryfall_id
        ? matches.find((card) => card.scryfall_id === entry.scryfall_id)
        : undefined;
      const enMatch = matches.find((card) => card.lang?.toLowerCase() === "en");
      const fallback = exactIdMatch ?? enMatch ?? matches[0];
      return {
        printing: fallback,
        isFallbackLang: Boolean(
          displayLanguage !== "en" &&
            (!fallback ||
              (fallback.lang && fallback.lang.toLowerCase() !== displayLanguage.toLowerCase()) ||
              missingLangKeys.has(`${displayLanguage}:${lowerName}`)),
        ),
        isPinned: false,
      };
    },
    [metadata, selectedPrintings, displayLanguage, missingLangKeys],
  );

  // Hydrate full localized printed text if user opens inspector for a card lacking printed_text
  const inspectedResolved = useMemo(
    () => (inspectedEntry ? resolveCard(inspectedEntry) : null),
    [inspectedEntry, resolveCard],
  );
  useEffect(() => {
    setInspectorFaceIdx(0);
    const p = inspectedResolved?.printing;
    if (!inspectedEntry || !p || offlineOnly || !needsPrintedRules(p)) return;
    let cancelled = false;
    setInspectorLoadingDetails(true);
    api
      .scryfallCardDetails(p.scryfall_id)
      .then((details) => {
        if (cancelled) return;
        setMetadata((prev) => [
          details,
          ...prev.filter((item) => item.scryfall_id !== details.scryfall_id),
        ]);
      })
      .catch(() => {
        /* Keep cached/Oracle text with explicit fallback message */
      })
      .finally(() => {
        if (!cancelled) setInspectorLoadingDetails(false);
      });
    return () => {
      cancelled = true;
    };
  }, [inspectedEntry?.name, inspectedResolved?.printing?.scryfall_id, offlineOnly]);

  const filteredCards = useMemo(() => {
    return proposal.cards.filter((c) => {
      if (roleFilter !== "all" && c.role_bucket !== roleFilter) return false;
      if (availabilityFilter !== "all" && c.availability_status !== availabilityFilter) return false;
      return true;
    });
  }, [proposal.cards, roleFilter, availabilityFilter]);

  const inspectedSynergies = useMemo(() => {
    if (!inspectedEntry) return [];
    const target = inspectedEntry.name.trim().toLowerCase();
    return proposal.synergies.filter((syn) =>
      syn.cards.some((p) => p.name.trim().toLowerCase() === target),
    );
  }, [inspectedEntry, proposal.synergies]);

  const openInspector = (entry: ForgeCardEntry) => {
    setHoverState(null);
    setInspectedEntry(entry);
  };

  const handlePointerHover = (
    entry: ForgeCardEntry,
    printing: ScryfallSearchResult | undefined,
    event: React.PointerEvent<HTMLElement>,
  ) => {
    if (event.pointerType === "touch") return;
    const rect = event.currentTarget.getBoundingClientRect();
    setHoverState({
      entry,
      printing,
      x: rect.right + 12,
      y: rect.top,
    });
  };

  const langLabel =
    deckLanguages[displayLanguage as keyof typeof deckLanguages] ?? displayLanguage.toUpperCase();

  return (
    <div className="space-y-3">
      {/* Toolbar: Filters, Language selector, Grid/List toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/60 p-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-400 inline-flex items-center gap-1">
            <Filter className="h-3.5 w-3.5" aria-hidden="true" />
            Filtra:
          </span>
          <select
            aria-label="Filtra per ruolo"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
          >
            <option value="all">Tutti i ruoli ({proposal.cards.length} voci)</option>
            {roleBuckets.map((rb) => (
              <option key={rb} value={rb}>
                {rb}
              </option>
            ))}
          </select>
          <select
            aria-label="Filtra per disponibilità"
            value={availabilityFilter}
            onChange={(e) => setAvailabilityFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
          >
            <option value="all">Tutte le disponibilità</option>
            <option value="physically_free">Fisicamente libera</option>
            <option value="owned_loaned">In prestito</option>
            <option value="owned_in_other_deck">In altro mazzo</option>
            <option value="missing_basic_standard">Terra base standard da reperire</option>
            <option value="missing">Da reperire (catalogo)</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200">
            <Globe className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
            <span>Lingua carte</span>
            <select
              aria-label="Lingua visualizzazione carte Forgia"
              data-forgia-language-select="true"
              value={displayLanguage}
              onChange={(e) => setDisplayLanguage(e.target.value)}
              className="bg-transparent font-semibold text-amber-200 outline-none"
            >
              {Object.entries(deckLanguages).map(([code, label]) => (
                <option key={code} value={code} className="bg-slate-950 text-slate-100">
                  {code.toUpperCase()} · {label}
                </option>
              ))}
            </select>
          </label>

          <div
            className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5"
            role="group"
            aria-label="Modalità visualizzazione carte"
          >
            <button
              type="button"
              data-forgia-view="grid"
              aria-pressed={viewMode === "grid"}
              onClick={() => updateViewMode("grid")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                viewMode === "grid"
                  ? "bg-amber-500/25 text-amber-100 border border-amber-400/50"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              Griglia illustrata
            </button>
            <button
              type="button"
              data-forgia-view="list"
              aria-pressed={viewMode === "list"}
              onClick={() => updateViewMode("list")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                viewMode === "list"
                  ? "bg-amber-500/25 text-amber-100 border border-amber-400/50"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <List className="h-3.5 w-3.5" aria-hidden="true" />
              Lista compatta
            </button>
          </div>
        </div>
      </div>

      {loadingPrintings && (
        <p role="status" className="text-xs text-sky-300 inline-flex items-center gap-1.5">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          Caricamento stampe in {langLabel} dal catalogo locale…
        </p>
      )}
      {langNotice && (
        <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-1.5 text-xs text-amber-200">
          {langNotice}
        </p>
      )}

      {/* A. Illustrated Card Grid */}
      {viewMode === "grid" ? (
        <div
          data-forgia-cards-grid="true"
          className="grid gap-3 grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5"
        >
          {filteredCards.map((c) => {
            const { printing, isFallbackLang, isPinned } = resolveCard(c);
            const badge = availabilityBadge(c.availability_status);
            const displayName = printing?.printed_name || c.name;
            const showOracleSub = Boolean(
              printing?.printed_name &&
                printing.printed_name.trim().toLowerCase() !== c.name.trim().toLowerCase(),
            );
            const effectiveId = printing?.scryfall_id || c.scryfall_id;
            const effectiveRemote = printing?.image_url || printing?.image_small || undefined;
            const effectivePrice = printing?.price_eur ?? c.price_eur_cents;

            return (
              <article
                key={`${c.name}-${c.is_commander}`}
                data-forgia-card={c.name}
                onPointerEnter={(e) => handlePointerHover(c, printing, e)}
                onPointerLeave={() => setHoverState(null)}
                className="group flex flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900/75 transition hover:border-amber-400/60 hover:bg-slate-900"
              >
                <button
                  type="button"
                  onClick={() => openInspector(c)}
                  className="relative w-full overflow-hidden bg-slate-950 text-left focus-visible:outline-2 focus-visible:outline-amber-400"
                  style={{ aspectRatio: "63 / 88" }}
                >
                  <CardImage
                    scryfallId={effectiveId}
                    remoteUrl={effectiveRemote}
                    size="normal"
                    alt={displayName}
                    cacheOnly={offlineOnly}
                    className="h-full w-full transition-transform duration-200 group-hover:scale-[1.02]"
                  />
                  <span className="absolute left-2 top-2 rounded-md border border-amber-400/50 bg-slate-950/90 px-1.5 py-0.5 font-mono text-[11px] font-bold text-amber-200">
                    {c.quantity}×
                  </span>
                  {c.is_commander && (
                    <span className="absolute right-2 top-2 rounded-md border border-amber-400/60 bg-amber-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-amber-100">
                      Comandante
                    </span>
                  )}
                  {isFallbackLang && (
                    <span
                      title={`Stampa ufficiale in ${langLabel} non disponibile; mostrato fallback ${(printing?.lang || "en").toUpperCase()}`}
                      className="absolute bottom-2 left-2 rounded border border-slate-600 bg-slate-950/90 px-1.5 py-0.5 text-[10px] text-slate-300"
                    >
                      {displayLanguage.toUpperCase()} n/d · {(printing?.lang || "en").toUpperCase()}
                    </span>
                  )}
                  {isPinned && (
                    <span className="absolute bottom-2 right-2 rounded border border-sky-400/50 bg-sky-950/90 px-1.5 py-0.5 text-[10px] text-sky-200">
                      {printing?.set_code?.toUpperCase()}
                    </span>
                  )}
                </button>

                <div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5 text-xs">
                  <div>
                    <button
                      type="button"
                      onClick={() => openInspector(c)}
                      className="text-left font-semibold text-slate-100 hover:text-amber-200 line-clamp-2 leading-snug"
                    >
                      {displayName}
                    </button>
                    {showOracleSub && (
                      <div className="text-[10px] text-slate-400 truncate">Oracle: {c.name}</div>
                    )}
                    <div className="mt-0.5 flex items-center justify-between gap-1 text-[11px] text-slate-400">
                      <span className="truncate">{c.role_bucket}</span>
                      {c.mana_cost && <span className="font-mono shrink-0 text-slate-300">{c.mana_cost}</span>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1 pt-1 border-t border-slate-800/80">
                    <span className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                      {c.owned_physical > 0 ? `${c.physically_available}/${c.owned_physical} poss.` : "Mancante"}
                    </span>
                    <span className="font-mono text-[11px] text-slate-200">
                      {effectivePrice != null ? formatEurCents(effectivePrice) : "n/d"}
                    </span>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* B. Compact Table Mode */
        <div className="overflow-x-auto rounded-xl border border-slate-800" data-forgia-cards-list="true">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/90 text-slate-300 border-b border-slate-800">
              <tr>
                <th className="py-2 px-3">Q.tà</th>
                <th className="py-2 px-3">Carta</th>
                <th className="py-2 px-3">Ruolo &amp; Motivazione</th>
                <th className="py-2 px-3">Disponibilità</th>
                <th className="py-2 px-3 text-right">Prezzo noto</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 bg-slate-950/70">
              {filteredCards.map((c) => {
                const { printing, isFallbackLang } = resolveCard(c);
                const badge = availabilityBadge(c.availability_status);
                const displayName = printing?.printed_name || c.name;
                const showOracleSub = Boolean(
                  printing?.printed_name &&
                    printing.printed_name.trim().toLowerCase() !== c.name.trim().toLowerCase(),
                );
                const effectivePrice = printing?.price_eur ?? c.price_eur_cents;
                return (
                  <tr
                    key={`${c.name}-${c.is_commander}`}
                    data-forgia-card-row={c.name}
                    onClick={() => openInspector(c)}
                    onPointerEnter={(e) => handlePointerHover(c, printing, e)}
                    onPointerLeave={() => setHoverState(null)}
                    className="cursor-pointer hover:bg-slate-900/60 transition-colors"
                  >
                    <td className="py-2 px-3 font-mono text-amber-200">{c.quantity}×</td>
                    <td className="py-2 px-3">
                      <div className="font-medium text-slate-100 inline-flex items-center gap-1.5 flex-wrap">
                        <span className="underline decoration-slate-700 underline-offset-2 hover:text-amber-200">
                          {displayName}
                        </span>
                        {showOracleSub && (
                          <span className="text-[10px] text-slate-400">({c.name})</span>
                        )}
                        {isFallbackLang && (
                          <span className="rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-[10px] text-slate-400">
                            {displayLanguage.toUpperCase()} n/d · {(printing?.lang || "en").toUpperCase()}
                          </span>
                        )}
                        {c.is_commander && (
                          <span className="rounded bg-amber-500/20 border border-amber-400/50 px-1.5 py-0.5 text-[10px] text-amber-200">
                            Comandante
                          </span>
                        )}
                        {c.is_game_changer && (
                          <span className="rounded bg-fuchsia-500/20 border border-fuchsia-400/50 px-1.5 py-0.5 text-[10px] text-fuchsia-200">
                            Game Changer
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {printing?.printed_type_line || c.type_line} {c.mana_cost ? `· ${c.mana_cost}` : ""}
                      </div>
                    </td>
                    <td className="py-2 px-3">
                      <div className="text-amber-200/90 font-medium">{c.role_bucket}</div>
                      <div className="text-[11px] text-slate-400">{c.selection_reason}</div>
                    </td>
                    <td className="py-2 px-3">
                      <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                        {badge.label} ({c.physically_available}/{c.owned_physical})
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right text-slate-300 font-mono whitespace-nowrap">
                      {effectivePrice != null ? formatEurCents(effectivePrice) : "n/d"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Hover Preview (viewport-clamped, no click needed) */}
      {hoverState && !inspectedEntry && !changingPrintingFor && (() => {
        const pos = clampHoverPosition(hoverState.x, hoverState.y);
        const p = hoverState.printing;
        const c = hoverState.entry;
        const title = p?.printed_name || c.name;
        return (
          <div
            aria-hidden="true"
            data-forgia-hover-preview="true"
            className="pointer-events-none fixed z-50 hidden w-64 overflow-hidden rounded-xl border border-amber-400/60 bg-slate-950/95 p-2 shadow-2xl md:block"
            style={{ left: pos.left, top: pos.top }}
          >
            <div className="w-full overflow-hidden rounded-lg bg-slate-900" style={{ aspectRatio: "63 / 88" }}>
              <CardImage
                scryfallId={p?.scryfall_id || c.scryfall_id}
                remoteUrl={p?.image_url || p?.image_small}
                size="normal"
                alt={title}
                cacheOnly={offlineOnly}
                className="h-full w-full"
              />
            </div>
            <div className="mt-2 space-y-0.5 text-xs">
              <div className="font-semibold text-amber-100 truncate">{title}</div>
              {p?.printed_name && p.printed_name !== c.name && (
                <div className="text-[10px] text-slate-400 truncate">Oracle: {c.name}</div>
              )}
              <div className="text-[11px] text-slate-300 flex justify-between gap-2">
                <span className="truncate">{c.role_bucket}</span>
                <span className="font-mono shrink-0">
                  {(p?.price_eur ?? c.price_eur_cents) != null
                    ? formatEurCents((p?.price_eur ?? c.price_eur_cents)!)
                    : "n/d"}
                </span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Full Card Inspector Modal */}
      <Modal
        isOpen={Boolean(inspectedEntry)}
        onClose={() => setInspectedEntry(null)}
        title={inspectedResolved?.printing?.printed_name || inspectedEntry?.name || "Dettaglio carta"}
        maxWidth="max-w-5xl"
      >
        {inspectedEntry && (() => {
          const p = inspectedResolved?.printing;
          const isFallback = inspectedResolved?.isFallbackLang ?? false;
          const isPinned = inspectedResolved?.isPinned ?? false;
          const faces = p ? cardFaces(p) : [];
          const activeFace = faces[inspectorFaceIdx];
          const rules = p
            ? cardRules(p, activeFace)
            : {
                name: inspectedEntry.name,
                typeLine: inspectedEntry.type_line,
                text: "",
                printed: false,
                englishFallback: false,
              };
          const badge = availabilityBadge(inspectedEntry.availability_status);
          const effectivePrice = p?.price_eur ?? inspectedEntry.price_eur_cents;

          return (
            <div className="grid items-start gap-5 sm:grid-cols-[minmax(200px,265px)_minmax(0,1fr)]" data-forgia-inspector="true">
              <div className="mx-auto w-full max-w-[265px] space-y-2">
                <div className="overflow-hidden rounded-xl border border-slate-700 bg-slate-900" style={{ aspectRatio: "63 / 88" }}>
                  <CardImage
                    scryfallId={p?.scryfall_id || inspectedEntry.scryfall_id}
                    remoteUrl={
                      activeFace?.image_uris?.normal ||
                      activeFace?.image_uris?.large ||
                      p?.image_url ||
                      p?.image_small
                    }
                    size="normal"
                    alt={rules.name}
                    cacheOnly={offlineOnly}
                    className="h-full w-full"
                  />
                </div>
                {faces.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setInspectorFaceIdx((prev) => (prev + 1) % faces.length)}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:border-amber-400/50"
                  >
                    <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Gira carta ({inspectorFaceIdx + 1}/{faces.length})
                  </button>
                )}
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    data-forgia-action="change-printing"
                    onClick={() => setChangingPrintingFor(inspectedEntry)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-500/25"
                  >
                    <Tag className="h-3.5 w-3.5" aria-hidden="true" />
                    Cambia stampa
                  </button>
                  {isPinned && onResetPrinting && (
                    <button
                      type="button"
                      onClick={() => onResetPrinting(inspectedEntry)}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
                    >
                      Auto
                    </button>
                  )}
                </div>
              </div>

              <div className="min-w-0 space-y-3 text-sm">
                <div className="space-y-1 border-b border-slate-800 pb-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-slate-400">
                      Nome Oracle: <strong className="text-slate-200">{inspectedEntry.name}</strong>
                      {p?.printed_name && p.printed_name !== inspectedEntry.name && (
                        <> · Localizzato ({p.lang?.toUpperCase()}): <strong className="text-amber-200">{p.printed_name}</strong></>
                      )}
                    </span>
                    {inspectedEntry.mana_cost && (
                      <span className="rounded bg-slate-900 border border-slate-700 px-2 py-0.5 font-mono text-xs text-amber-200">
                        {inspectedEntry.mana_cost}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-300">
                    {rules.typeLine || inspectedEntry.type_line}
                    {" · "}
                    <span className="text-slate-400">
                      {(p?.set_name || p?.set_code || inspectedEntry.set_code || "—").toUpperCase()}
                      {(p?.collector_number || inspectedEntry.collector_number)
                        ? ` #${p?.collector_number || inspectedEntry.collector_number}`
                        : ""}
                      {p?.lang ? ` · ${p.lang.toUpperCase()}` : ""}
                    </span>
                  </div>
                  {isFallback && (
                    <p className="text-xs text-amber-300">
                      Stampa ufficiale in {langLabel} non disponibile nel catalogo locale: mostrato fallback in {(p?.lang || "en").toUpperCase()}.
                    </p>
                  )}
                </div>

                {/* Official localized & Oracle text */}
                <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs">
                  {inspectorLoadingDetails && (
                    <p role="status" className="text-sky-300">Caricamento testo ufficiale della stampa…</p>
                  )}
                  <div className="font-semibold text-slate-200">
                    {rules.printed
                      ? `Testo ufficiale (${p?.lang?.toUpperCase()})`
                      : "Testo Oracle (EN)"}
                  </div>
                  <p className="whitespace-pre-line leading-relaxed text-slate-200">
                    {rules.text || "Testo della carta non presente nella cache locale."}
                  </p>
                  {rules.printed && (activeFace?.oracle_text || p?.oracle_text) && (
                    <details className="pt-1 border-t border-slate-800">
                      <summary className="cursor-pointer text-slate-400 hover:text-slate-200">
                        Mostra testo Oracle originale (EN)
                      </summary>
                      <p className="mt-1.5 whitespace-pre-line text-slate-300">
                        {activeFace?.oracle_text || p?.oracle_text}
                      </p>
                    </details>
                  )}
                </div>

                {/* Strategy Role, Selection Reason & Availability */}
                <div className="grid gap-3 sm:grid-cols-2 text-xs">
                  <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 space-y-1.5">
                    <div className="font-semibold text-amber-200">Ruolo nella strategia · {inspectedEntry.role_bucket}</div>
                    <p className="text-slate-300">{inspectedEntry.selection_reason}</p>
                    {inspectedEntry.roles.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {inspectedEntry.roles.map((role) => (
                          <span key={role} className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                            {role}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-200">Disponibilità &amp; Prezzo</span>
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </div>
                    <div className="text-slate-300">
                      Possedute: <b>{inspectedEntry.owned_physical}</b> · Libere:{" "}
                      <b>{inspectedEntry.physically_available}</b>
                      {inspectedEntry.assigned_or_loaned > 0 && (
                        <> · In prestito/assegnate: <b>{inspectedEntry.assigned_or_loaned}</b></>
                      )}
                    </div>
                    <div className="text-slate-300">
                      Prezzo noto:{" "}
                      <strong className="font-mono text-amber-200">
                        {effectivePrice != null ? formatEurCents(effectivePrice) : "n/d"}
                      </strong>
                    </div>
                    {inspectedEntry.deck_usages.length > 0 && (
                      <div className="text-[11px] text-slate-400">
                        Usata in:{" "}
                        {inspectedEntry.deck_usages
                          .map((u) => `${u.deck_name} (${u.quantity}×)`)
                          .join(", ")}
                      </div>
                    )}
                  </div>
                </div>

                {/* Synergies in this deck */}
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 space-y-1.5 text-xs">
                  <div className="font-semibold text-sky-200 inline-flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                    Principali sinergie nel mazzo ({inspectedSynergies.length})
                  </div>
                  {inspectedSynergies.length === 0 ? (
                    <p className="text-slate-400">
                      Nessuna interazione esplicita rilevata in cache locale per questa carta; usa il Grimorio per l&apos;analisi completa.
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {inspectedSynergies.slice(0, 5).map((syn) => (
                        <li key={syn.id} className="rounded-lg border border-slate-800 bg-slate-950/70 p-2">
                          <div className="font-medium text-slate-100">{syn.title}</div>
                          <div className="text-[11px] text-slate-400">
                            {syn.effects[0] || syn.notes || syn.verification_label}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {p && <CardFacts key={p.scryfall_id} card={p} showPrices cacheOnly={offlineOnly} />}
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Per-card Printing Selector */}
      {changingPrintingFor && (
        <ChangePrintingModal
          isOpen
          onClose={() => setChangingPrintingFor(null)}
          cardName={changingPrintingFor.name}
          oracleId={changingPrintingFor.oracle_id}
          currentSetCode={resolveCard(changingPrintingFor).printing?.set_code ?? changingPrintingFor.set_code ?? undefined}
          currentCollectorNumber={
            resolveCard(changingPrintingFor).printing?.collector_number ??
            changingPrintingFor.collector_number ??
            undefined
          }
          currentScryfallId={resolveCard(changingPrintingFor).printing?.scryfall_id ?? changingPrintingFor.scryfall_id}
          onSelectPrinting={(printing) => {
            setMetadata((prev) => [
              printing,
              ...prev.filter((card) => card.scryfall_id !== printing.scryfall_id),
            ]);
            onSelectPrinting(changingPrintingFor, printing);
            setChangingPrintingFor(null);
          }}
        />
      )}
    </div>
  );
}
