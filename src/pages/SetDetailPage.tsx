import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Eye,
  Filter,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Star,
} from "lucide-react";
import type {
  AddScryfallCardInput,
  WishlistItem,
  ScryfallSearchResult,
  ScryfallSet,
  SetCardStatus,
  SetOwnershipSummary,
} from "../types";
import { api } from "../services/api";
import { formatRateLimitNotice, isScryfallRateLimitError } from "../utils/scryfallRateLimit";
import { useI18n } from "../i18n";
import { CardDetailModal } from "../components/CardDetailModal";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { WishlistAction } from "../components/WishlistEntryModal";

interface SetDetailPageProps {
  set: ScryfallSet;
  onBack: () => void;
  onAddCardToInventory: (input: AddScryfallCardInput) => Promise<void>;
  wishlistRevision: WishlistItem[];
}

export const SetDetailPage: React.FC<SetDetailPageProps> = ({
  set,
  onBack,
  onAddCardToInventory,
  wishlistRevision,
}) => {
  const { t, language } = useI18n();
  const openWishlist = useContext(WishlistAction);

  // Cards & Pagination state
  const [cards, setCards] = useState<ScryfallSearchResult[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [translations, setTranslations] = useState<{ key: string; cards: ScryfallSearchResult[]; failed: boolean }>();
  const translationKey = `${set.code}:${language}`;
  const loadingTranslations = language !== "en" && translations?.key !== translationKey;
  const requestRevision = useRef(0);
  const printingKey = (card: ScryfallSearchResult) => `${card.collector_number.toLowerCase()}:${card.name.toLowerCase()}`;

  // Ownership state
  const [ownership, setOwnership] = useState<SetOwnershipSummary | null>(null);

  // Filter state
  const [statusFilter, setStatusFilter] = useState<SetCardStatus>("all");
  const [selectedColor, setSelectedColor] = useState<string>("all");
  const [selectedRarity, setSelectedRarity] = useState<string>("all");
  const [selectedFinish, setSelectedFinish] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortOption, setSortOption] = useState<
    | "number"
    | "name"
    | "price_eur_desc"
    | "price_eur_asc"
    | "price_usd_desc"
    | "price_usd_asc"
    | "price_foil_eur_desc"
    | "price_foil_eur_asc"
    | "rarity"
  >("number");

  // Inspect Modal state
  const [inspectedCard, setInspectedCard] = useState<ScryfallSearchResult | null>(null);
  const [actionSuccessMessage, setActionSuccessMessage] = useState<string | null>(null);

  // Load ownership summary
  const loadOwnership = useCallback(async () => {
    try {
      const summary = await api.getSetOwnershipSummary(set.code);
      setOwnership(summary);
    } catch (err) {
      console.error("Failed to load set ownership summary:", err);
    }
  }, [set.code]);

  // Load cards for set
  const loadCards = useCallback(async (pageNum: number, append = false) => {
    const revision = ++requestRevision.current;
    setLoadError("");
    try {
      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }

      const response = await api.getSetCards(set.code, pageNum);
      if (revision !== requestRevision.current) return;
      if (append) {
        setCards((prev) => [...prev, ...response.data]);
      } else {
        setCards(response.data);
      }

      setHasMore(response.has_more);
      setPage(pageNum);
    } catch (err) {
      if (revision === requestRevision.current) setLoadError(String(err));
    } finally {
      if (revision === requestRevision.current) {
        setIsLoading(false);
        setIsLoadingMore(false);
      }
    }
  }, [set.code]);

  useEffect(() => {
    loadCards(1, false);
    return () => { requestRevision.current++; };
  }, [loadCards]);
  useEffect(() => { void loadOwnership(); }, [loadOwnership, wishlistRevision]);

  useEffect(() => {
    if (language === "en") return;
    let cancelled = false;
    const localized: ScryfallSearchResult[] = [];
    void (async () => {
      let failed = false;
      try {
        let page = 1;
        while (!cancelled) {
          const response = await api.getSetCards(set.code, page++, language);
          localized.push(...response.data.filter((card) => card.lang === language));
          if (!response.has_more || !response.data.length) break;
        }
      } catch (err) {
        failed = true;
        if (!cancelled && isScryfallRateLimitError(err)) {
          showNotification(formatRateLimitNotice(err, language === "it"));
        }
      }
      if (!cancelled) setTranslations({ key: translationKey, cards: localized, failed });
    })();
    return () => { cancelled = true; };
  }, [set.code, language, translationKey]);

  const basePrintings = useMemo(() => new Map(cards.map((card) => [printingKey(card), card])), [cards]);
  const displayCards = useMemo(() => {
    if (language === "en" || translations?.key !== translationKey) return cards;
    const localized = new Map(translations.cards.map((card) => [printingKey(card), card]));
    return cards.map((base) => {
      const preferred = localized.get(printingKey(base));
      return preferred ? {
        ...preferred,
        price_eur: preferred.price_eur ?? base.price_eur,
        price_eur_foil: preferred.price_eur_foil ?? base.price_eur_foil,
        price_usd: preferred.price_usd ?? base.price_usd,
        price_usd_foil: preferred.price_usd_foil ?? base.price_usd_foil,
      } : base;
    });
  }, [cards, language, translationKey, translations]);

  const showNotification = (msg: string) => {
    setActionSuccessMessage(msg);
    setTimeout(() => setActionSuccessMessage(null), 3000);
  };

  // Card Status resolution
  const getCardStatus = useCallback(
    (card: ScryfallSearchResult): { status: "owned" | "wanted" | "missing"; count: number } => {
      const baseId = basePrintings.get(printingKey(card))?.scryfall_id;
      const ownedQty = (ownership?.owned_counts[card.scryfall_id] || 0)
        + (baseId && baseId !== card.scryfall_id ? ownership?.owned_counts[baseId] || 0 : 0);
      if (ownedQty > 0) {
        return { status: "owned", count: ownedQty };
      }
      const wishItem = ownership?.wishlist_items[card.scryfall_id] || (baseId && ownership?.wishlist_items[baseId]);
      if (wishItem) {
        return { status: "wanted", count: wishItem.desired_quantity };
      }
      return { status: "missing", count: 0 };
    },
    [ownership, basePrintings]
  );

  // Quick Add to Inventory
  const handleQuickAddToInventory = async (card: ScryfallSearchResult) => {
    const finishesList = Array.isArray(card.finishes) ? card.finishes : [];
    const input: AddScryfallCardInput = {
      scryfall_id: card.scryfall_id,
      oracle_id: card.oracle_id,
      card_name: card.name,
      printed_name: card.printed_name || null,
      set_code: card.set_code,
      collector_number: card.collector_number,
      set_name: card.set_name,
      release_date: card.released_at,
      rarity: card.rarity,
      mana_cost: card.mana_cost,
      type_line: card.type_line,
      image_url: card.image_url,
      image_small: card.image_small,
      image_art_crop: card.image_art_crop,
      quantity: 1,
      language: card.lang || "en",
      finish: finishesList.includes("nonfoil") ? "nonfoil" : finishesList[0] || "nonfoil",
      condition: "NM",
      collection_ids: [],
    };
    await onAddCardToInventory(input);
    await loadOwnership();
    showNotification(`Aggiunta 1x ${card.printed_name || card.name} all'Inventario!`);
  };

  // Filtered Cards List
  const filteredCards = useMemo(() => {
    const list = displayCards.filter((card: ScryfallSearchResult) => {
      const { status } = getCardStatus(card);

      // Status filter
      if (statusFilter !== "all" && status !== statusFilter) {
        return false;
      }

      // Color filter
      if (selectedColor !== "all") {
        if (selectedColor === "colorless") {
          if (card.colors && card.colors.length > 0) return false;
        } else if (selectedColor === "multi") {
          if (!card.colors || card.colors.length <= 1) return false;
        } else {
          if (!card.colors || !card.colors.includes(selectedColor)) return false;
        }
      }

      // Rarity filter
      if (selectedRarity !== "all") {
        if ((card.rarity || "").toLowerCase() !== selectedRarity.toLowerCase()) {
          return false;
        }
      }

      // Finish filter
      if (selectedFinish !== "all") {
        const finishesList = Array.isArray(card.finishes) ? card.finishes : [];
        if (!finishesList.includes(selectedFinish)) {
          return false;
        }
      }

      // Search query filter (card name or collector number)
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matchesName = card.name.toLowerCase().includes(q);
        const matchesPrinted = card.printed_name?.toLowerCase().includes(q);
        const matchesNumber = card.collector_number.toLowerCase().includes(q);
        if (!matchesName && !matchesPrinted && !matchesNumber) {
          return false;
        }
      }

      return true;
    });

    list.sort((a, b) => {
      if (sortOption === "number") {
        const numA = parseInt(a.collector_number, 10);
        const numB = parseInt(b.collector_number, 10);
        if (!isNaN(numA) && !isNaN(numB) && numA !== numB) {
          return numA - numB;
        }
        return a.collector_number.localeCompare(b.collector_number);
      }
      if (sortOption === "name") {
        const nameA = a.printed_name || a.name;
        const nameB = b.printed_name || b.name;
        return nameA.localeCompare(nameB);
      }
      if (sortOption === "price_eur_desc") {
        const pa = a.price_eur ?? -1;
        const pb = b.price_eur ?? -1;
        return pb - pa;
      }
      if (sortOption === "price_eur_asc") {
        const pa = a.price_eur ?? 99999999;
        const pb = b.price_eur ?? 99999999;
        return pa - pb;
      }
      if (sortOption === "price_usd_desc") {
        const pa = a.price_usd ?? -1;
        const pb = b.price_usd ?? -1;
        return pb - pa;
      }
      if (sortOption === "price_usd_asc") {
        const pa = a.price_usd ?? 99999999;
        const pb = b.price_usd ?? 99999999;
        return pa - pb;
      }
      if (sortOption === "price_foil_eur_desc") {
        const pa = a.price_eur_foil ?? -1;
        const pb = b.price_eur_foil ?? -1;
        return pb - pa;
      }
      if (sortOption === "price_foil_eur_asc") {
        const pa = a.price_eur_foil ?? 99999999;
        const pb = b.price_eur_foil ?? 99999999;
        return pa - pb;
      }
      if (sortOption === "rarity") {
        const rank = (r: string | null | undefined) => {
          switch ((r || "").toLowerCase()) {
            case "mythic": return 4;
            case "rare": return 3;
            case "uncommon": return 2;
            case "common": return 1;
            default: return 0;
          }
        };
        return rank(b.rarity) - rank(a.rarity);
      }
      return 0;
    });

    return list;
  }, [displayCards, statusFilter, selectedColor, selectedRarity, selectedFinish, searchQuery, sortOption, getCardStatus]);

  // Completion calculation
  const completion = useMemo(() => {
    const total = set.card_count || cards.length || 1;
    const owned = ownership?.owned_unique || 0;
    const percent = Math.min(100, Math.round((owned / total) * 100));
    return { owned, total, percent };
  }, [set.card_count, cards.length, ownership]);

  return (
    <div className="space-y-4">
      {/* Toast Notification */}
      {actionSuccessMessage && (
        <div className="fixed bottom-6 right-6 z-50 px-4 py-3 bg-emerald-600 text-white font-medium rounded-xl shadow-xl flex items-center gap-2 text-sm animate-bounce">
          <Check className="w-4 h-4" />
          <span>{actionSuccessMessage}</span>
        </div>
      )}

      {/* Top Navigation & Set Banner */}
      <div className="space-y-4">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t("setDetail.backToSets")}</span>
        </button>

        <div className="workspace-heading set-showcase">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="flex items-center gap-5">
              {/* Set Symbol */}
              <div className="w-16 h-16 rounded-2xl bg-slate-950 border border-slate-800 p-3 flex items-center justify-center shrink-0 shadow-inner">
                {set.icon_svg_uri ? (
                  <img
                    src={set.icon_svg_uri}
                    alt={set.name}
                    className="w-full h-full object-contain filter invert opacity-95"
                  />
                ) : (
                  <Sparkles className="w-8 h-8 text-indigo-400" />
                )}
              </div>

              {/* Set Info */}
              <div className="space-y-1">
                <div className="flex items-center gap-3">
                  <h1>
                    {set.name}
                  </h1>
                  <span className="mana-pill font-mono text-xs font-bold uppercase tabular-nums">
                    {set.code}
                  </span>
                </div>
                <div className="flex items-center gap-4 text-xs text-slate-400">
                  <span>{set.released_at ? t("setDetail.released", { date: set.released_at }) : ""}</span>
                  <span>•</span>
                  <span>{t("setDetail.cardsInSet", { count: set.card_count })}</span>
                </div>
              </div>
            </div>

            {/* Completion Progress Box */}
            <div className="w-full md:w-72 p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2 shrink-0">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400 font-medium">Progresso Collezione</span>
                <span className="font-bold text-slate-100">{completion.percent}%</span>
              </div>
              {/* Progress bar */}
              <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 to-indigo-500 transition-all duration-500 rounded-full"
                  style={{ width: `${completion.percent}%` }}
                />
              </div>
              <div className="text-[11px] text-slate-400 text-right">
                {completion.owned} / {completion.total} carte uniche possedute
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Checklist Filter Toolbar */}
      <div className="workspace-toolbar space-y-3">
        {/* Status Pills */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-400 mr-1 flex items-center gap-1">
            <Filter className="w-3.5 h-3.5" /> Stato:
          </span>
          <div className="mana-segmented">
            {(
              [
                { id: "all", label: t("setDetail.filterAll") },
                { id: "owned", label: t("setDetail.filterOwned") },
                { id: "wanted", label: t("setDetail.filterWanted") },
                { id: "missing", label: t("setDetail.filterMissing") },
              ] as const
            ).map((tab) => {
              const isActive = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={isActive ? "is-active" : ""}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Secondary Filters & Search */}
        <div className="flex flex-col md:flex-row gap-3 pt-2 border-t border-slate-800/80">
          {/* Search within set */}
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
            <input
              type="text"
              placeholder={t("setDetail.searchInSet")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          {/* Color Filter */}
          <select
            value={selectedColor}
            onChange={(e) => setSelectedColor(e.target.value)}
            className="px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">Tutti i Colori</option>
            <option value="W">Bianco (W)</option>
            <option value="U">Blu (U)</option>
            <option value="B">Nero (B)</option>
            <option value="R">Rosso (R)</option>
            <option value="G">Verde (G)</option>
            <option value="multi">Multicolore</option>
            <option value="colorless">Incolore / Terre</option>
          </select>

          {/* Rarity Filter */}
          <select
            value={selectedRarity}
            onChange={(e) => setSelectedRarity(e.target.value)}
            className="px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">Tutte le Rarità</option>
            <option value="mythic">Mitica</option>
            <option value="rare">Rara</option>
            <option value="uncommon">Non Comune</option>
            <option value="common">Comune</option>
            <option value="special">Speciale</option>
          </select>

          {/* Finish Filter */}
          <select
            value={selectedFinish}
            onChange={(e) => setSelectedFinish(e.target.value)}
            className="px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-300 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">Tutte le Finiture</option>
            <option value="nonfoil">Non-Foil</option>
            <option value="foil">Foil</option>
            <option value="etched">Etched</option>
          </select>

          {/* Sort Selector */}
          <select
            value={sortOption}
            onChange={(e) => setSortOption(e.target.value as any)}
            className="px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-indigo-300 font-semibold focus:outline-none focus:border-indigo-500"
          >
            <option value="number">Ordina: N. Collezionista</option>
            <option value="name">Ordina: Nome (A-Z)</option>
            <option value="price_eur_desc">Ordina: Prezzo EUR (Alto &gt; Basso)</option>
            <option value="price_eur_asc">Ordina: Prezzo EUR (Basso &gt; Alto)</option>
            <option value="price_usd_desc">Ordina: Prezzo USD (Alto &gt; Basso)</option>
            <option value="price_usd_asc">Ordina: Prezzo USD (Basso &gt; Alto)</option>
            <option value="price_foil_eur_desc">Ordina: Prezzo EUR Foil (Alto &gt; Basso)</option>
            <option value="price_foil_eur_asc">Ordina: Prezzo EUR Foil (Basso &gt; Alto)</option>
            <option value="rarity">Ordina: Rarità (Mitica &gt; Comune)</option>
          </select>
        </div>
      </div>

      {/* Cards Grid */}
      {loadError && <p role="alert" className="text-sm text-rose-300">{loadError}</p>}
      {language !== "en" && translations?.key === translationKey && translations.failed && (
        <p className="text-sm text-amber-300">Alcune stampe in italiano non sono state caricate. Sono mostrate le versioni disponibili.</p>
      )}
      {isLoading || loadingTranslations ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
          {Array.from({ length: 18 }).map((_, i) => (
            <div
              key={i}
              className="aspect-[2.5/3.5] rounded-xl bg-slate-900 border border-slate-800 animate-pulse"
            />
          ))}
        </div>
      ) : filteredCards.length === 0 ? (
        <div className="p-12 text-center rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
          <div className="w-12 h-12 rounded-full bg-slate-800 flex items-center justify-center mx-auto text-slate-400">
            <Search className="w-6 h-6" />
          </div>
          <h3 className="text-base font-semibold text-slate-200">
            {t("setDetail.noCardsFound")}
          </h3>
          <button
            onClick={() => {
              setStatusFilter("all");
              setSelectedColor("all");
              setSelectedRarity("all");
              setSelectedFinish("all");
              setSearchQuery("");
              setSortOption("number");
            }}
            className="px-4 py-2 rounded-lg bg-slate-800 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition-colors"
          >
            Azzera Filtri
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
            {filteredCards.map((card) => {
              const { status, count } = getCardStatus(card);

              return (
                <div
                  key={card.scryfall_id}
                  onClick={() => setInspectedCard(card)}
                  className="group relative bg-slate-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col justify-between transition-all duration-200 hover:border-indigo-500/50 hover:shadow-lg hover:shadow-indigo-500/10 hover:-translate-y-1 cursor-pointer select-none"
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setInspectedCard(card);
                    }
                  }}
                >
                  {/* Card Visual & Status Overlay */}
                  <div className="relative aspect-[2.5/3.5] bg-slate-950 overflow-hidden">
                    {card.image_url ? (
                      <img
                        src={card.image_url}
                        alt={card.printed_name || card.name}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        loading="lazy"
                        onError={(e) => {
                          (e.target as HTMLImageElement).style.display = "none";
                        }}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center p-4 text-center text-xs text-slate-500">
                        {card.name}
                      </div>
                    )}

                    {/* Status Badge */}
                    <div className="absolute top-2 left-2 z-10 pointer-events-none">
                      {status === "owned" && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-600/90 text-white backdrop-blur-md shadow flex items-center gap-1 border border-emerald-400/30">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Posseduta ({count})</span>
                        </span>
                      )}
                      {status === "wanted" && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/90 text-slate-950 backdrop-blur-md shadow flex items-center gap-1 border border-amber-300/30">
                          <Star className="w-3 h-3 fill-slate-950" />
                          <span>Wishlist ({count})</span>
                        </span>
                      )}
                      {status === "missing" && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-900/80 text-slate-400 backdrop-blur-md border border-slate-700">
                          Mancante
                        </span>
                      )}
                    </div>

                    {/* Collector Number Badge */}
                    <div className="absolute bottom-2 right-2 z-10 px-1.5 py-0.5 rounded bg-slate-950/80 backdrop-blur-md text-[10px] font-mono text-slate-300 border border-slate-800 pointer-events-none">
                      #{card.collector_number}
                    </div>

                    {/* Price Tag if available */}
                    {card.price_eur != null && (
                      <div className="absolute bottom-2 left-2 z-10 px-2 py-0.5 rounded bg-slate-950/90 backdrop-blur-md text-[10px] font-bold text-emerald-400 border border-slate-800 pointer-events-none">
                        €{(card.price_eur / 100).toFixed(2)}
                      </div>
                    )}

                    {/* Inspect Visual Overlay Indicator on Hover */}
                    <div className="absolute inset-0 bg-slate-950/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center pointer-events-none z-20">
                      <span className="px-3 py-1.5 rounded-lg bg-slate-900/90 text-white text-xs font-semibold flex items-center gap-1.5 shadow-lg border border-slate-700">
                        <Eye className="w-3.5 h-3.5" />
                        <span>Dettagli</span>
                      </span>
                    </div>
                  </div>

                  {/* Card Title & Bottom Quick Actions */}
                  <div className="p-3 bg-slate-900 border-t border-slate-800/80 space-y-2">
                    <div className="flex items-center gap-2 font-semibold text-xs text-slate-200 group-hover:text-indigo-300 transition-colors" title={card.printed_name || card.name}>
                      <span className="min-w-0 flex-1 truncate">{card.printed_name || card.name}</span>
                      <span className="shrink-0 text-[10px] text-slate-400">{card.lang?.toUpperCase()}</span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {/* + Inventario button */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleQuickAddToInventory(card);
                        }}
                        className="flex-1 py-1 px-2 rounded-lg bg-emerald-600/10 hover:bg-emerald-600 text-emerald-400 hover:text-white border border-emerald-500/20 text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer"
                        title={t("setDetail.addToInventory")}
                      >
                        <Plus className="w-3 h-3" />
                        <span>Inventario</span>
                      </button>

                      {/* + Wishlist button */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          openWishlist?.(card);
                        }}
                        className="py-1 px-2 rounded-lg bg-amber-500/10 hover:bg-amber-500 text-amber-400 hover:text-slate-950 border border-amber-500/20 text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer"
                        title={t("setDetail.addToWishlist")}
                      >
                        <Star className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Load More Pagination */}
          {hasMore && (
            <div className="text-center pt-4">
              <button
                onClick={() => loadCards(page + 1, true)}
                disabled={isLoadingMore}
                className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-all shadow-md shadow-indigo-600/20 disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer"
              >
                {isLoadingMore ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Caricamento...</span>
                  </>
                ) : (
                  <span>{t("setDetail.loadMore")}</span>
                )}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Expanded Card Detail Modal with Cross-Set Printings Comparison */}
      <ErrorBoundary fallbackTitle="Errore durante la visualizzazione dei dettagli della carta" onReset={() => setInspectedCard(null)}>
        <CardDetailModal
          isOpen={inspectedCard !== null}
          onClose={() => setInspectedCard(null)}
          card={inspectedCard}
          onAddToInventory={handleQuickAddToInventory}
        />
      </ErrorBoundary>
    </div>
  );
};
