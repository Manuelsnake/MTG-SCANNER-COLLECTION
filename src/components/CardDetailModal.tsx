import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  Check,
  Coins,
  Layers,
  Loader2,
  Maximize2,
  Plus,
  RotateCw,
  X,
} from "lucide-react";
import { api } from "../services/api";
import type { ScryfallCardFace, ScryfallSearchResult } from "../types";
import { ErrorBoundary } from "./ErrorBoundary";
import { CardFacts } from "./CardFacts";
import { CardAvailabilityPanel } from "./CardAvailabilityPanel";
import { CardImage } from "./CardImage";
import { cardRules, needsPrintedRules } from "./cardFactsData";

export interface CardDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  card: ScryfallSearchResult | null;
  onAddToInventory?: (card: ScryfallSearchResult) => Promise<void>;
  cacheOnly?: boolean;
}

const safeSetCode = (code?: string | null): string => (code ? String(code).toUpperCase() : "");

const formatPriceEur = (price?: number | string | null): string => {
  if (price == null || price === "") return "—";
  const num = typeof price === "number" ? price : parseFloat(String(price));
  if (isNaN(num)) return "—";
  return `€${(num / 100).toFixed(2)}`;
};

const formatPriceUsd = (price?: number | string | null): string => {
  if (price == null || price === "") return "—";
  const num = typeof price === "number" ? price : parseFloat(String(price));
  if (isNaN(num)) return "—";
  return `$${(num / 100).toFixed(2)}`;
};

const formatFinishes = (finishes: any): string => {
  if (Array.isArray(finishes)) return finishes.join(" / ");
  if (typeof finishes === "string") return finishes.replace(/[{}\"]/g, "").replace(/,/g, " / ");
  return "";
};

export const CardDetailModal: React.FC<CardDetailModalProps> = ({
  isOpen,
  onClose,
  card,
  onAddToInventory,
  cacheOnly = false,
}) => {
  // Active inspected printing (can switch within the modal)
  const [activeCard, setActiveCard] = useState<ScryfallSearchResult | null>(card);
  // Comparison printing for side-by-side view
  const [compareCard, setCompareCard] = useState<ScryfallSearchResult | null>(null);

  // Cross-set printings
  const [printings, setPrintings] = useState<ScryfallSearchResult[]>([]);
  const [isLoadingPrintings, setIsLoadingPrintings] = useState<boolean>(false);
  const [printingsSort, setPrintingsSort] = useState<"newest" | "oldest" | "price_asc" | "price_desc">("newest");
  const [visiblePrintingsCount, setVisiblePrintingsCount] = useState<number>(15);

  // DFC Face toggle (0 = front, 1 = back)
  const [faceIndex, setFaceIndex] = useState<number>(0);
  const [zoomImage, setZoomImage] = useState<string | null>(null);

  // Success banner
  const [notification, setNotification] = useState<string | null>(null);

  // Resolve current card immediately (avoids empty render frame before useEffect runs)
  const currentCard = activeCard || card;

  // Sync state when incoming card changes
  useEffect(() => {
    setActiveCard(card);
    setCompareCard(null);
    setFaceIndex(0);
    setNotification(null);
    setVisiblePrintingsCount(15);
  }, [card]);

  useEffect(() => {
    if (!isOpen || cacheOnly || !currentCard || !needsPrintedRules(currentCard)) return;
    let cancelled = false;
    const id = currentCard.scryfall_id;
    api.scryfallCardDetails(id).then((details) => {
      if (!cancelled) setActiveCard((previous) => (previous || card)?.scryfall_id === id ? details : previous);
    }).catch(() => { /* Cached Oracle text remains available with an explicit language label. */ });
    return () => { cancelled = true; };
  }, [isOpen, cacheOnly, currentCard?.scryfall_id]);

  // Load all printings across MTG history for the active card's oracle_id or name
  useEffect(() => {
    if (!isOpen || cacheOnly || !currentCard) return;

    let isMounted = true;
    const fetchPrintings = async () => {
      setIsLoadingPrintings(true);
      try {
        let results: ScryfallSearchResult[] = [];
        if (currentCard.oracle_id) {
          results = await api.getPrintings(currentCard.oracle_id);
        } else if (currentCard.name) {
          results = await api.getPrintingsByName(currentCard.name);
        }

        if (isMounted) {
          // If the current card isn't in results, prepend it
          if (!results.some((r) => r.scryfall_id === currentCard.scryfall_id)) {
            results = [currentCard, ...results];
          }
          setPrintings(results);
        }
      } catch (err) {
        console.warn("Failed to load cross-set printings:", err);
      } finally {
        if (isMounted) {
          setIsLoadingPrintings(false);
        }
      }
    };

    fetchPrintings();
    return () => {
      isMounted = false;
    };
  }, [isOpen, cacheOnly, currentCard?.oracle_id, currentCard?.name, currentCard?.scryfall_id]);

  // Keyboard navigation
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (zoomImage) {
          setZoomImage(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, zoomImage, onClose]);

  const showNotification = (msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(null), 3500);
  };

  const parsedFaces = useMemo<ScryfallCardFace[]>(() => {
    const faces = currentCard?.card_faces;
    if (Array.isArray(faces)) return faces;
    if (typeof faces === "string") {
      try {
        const parsed: unknown = JSON.parse(faces);
        return Array.isArray(parsed) ? parsed as ScryfallCardFace[] : [];
      } catch { return []; }
    }
    return [];
  }, [currentCard?.card_faces]);
  const hasMultipleFaces = parsedFaces.length > 1;
  const currentFace = parsedFaces[faceIndex];
  const sortedPrintings = useMemo(() => [...printings].sort((a, b) => {
    if (printingsSort === "price_asc") return (a.price_eur ?? Infinity) - (b.price_eur ?? Infinity);
    if (printingsSort === "price_desc") return (b.price_eur ?? -1) - (a.price_eur ?? -1);
    return printingsSort === "oldest"
      ? (a.released_at ?? "").localeCompare(b.released_at ?? "")
      : (b.released_at ?? "").localeCompare(a.released_at ?? "");
  }), [printings, printingsSort]);

  const displayImageUrl = useMemo(() => {
    if (!currentCard) return undefined;
    if (currentFace) {
      const uris = typeof currentFace.image_uris === "object" && currentFace.image_uris !== null ? currentFace.image_uris : {};
      if (uris.normal || uris.large || uris.small) return uris.normal || uris.large || uris.small;
    }
    return currentCard.image_url || currentCard.image_small || undefined;
  }, [currentFace, currentCard]);

  if (!isOpen || !currentCard) return null;

  // Enrich currentCard with full metadata (purchase_uris, set_name, legalities) from loaded printings if available
  const matchingPrinting = printings.find(
    (p) =>
      p.scryfall_id === currentCard.scryfall_id ||
      (p.set_code &&
        currentCard.set_code &&
        p.set_code.toLowerCase() === currentCard.set_code.toLowerCase() &&
        p.collector_number === currentCard.collector_number && p.lang === currentCard.lang)
  );
  const resolvedCard: ScryfallSearchResult = matchingPrinting
    ? {
        ...matchingPrinting,
        ...currentCard,
        set_name: currentCard.set_name || matchingPrinting.set_name,
        purchase_uris: currentCard.purchase_uris || matchingPrinting.purchase_uris,
        scryfall_uri: currentCard.scryfall_uri || matchingPrinting.scryfall_uri,
        legalities: currentCard.legalities || matchingPrinting.legalities,
        printed_text: currentCard.printed_text || matchingPrinting.printed_text,
        printed_type_line: currentCard.printed_type_line || matchingPrinting.printed_type_line,
      }
    : currentCard;
  const rules = cardRules(resolvedCard, currentFace);
  const displayName = rules.name;
  const displayManaCost = currentFace?.mana_cost || resolvedCard.mana_cost;
  const displayTypeLine = rules.typeLine;
  const displayOracleText = rules.text;

  return (
    <div
      className="workspace-overlay fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 select-none"
      onClick={onClose}
    >
      {/* Floating Emergency Close Button always clickable on backdrop */}
      <button
        onClick={onClose}
        className="fixed top-4 right-4 z-50 p-2.5 rounded-full bg-slate-900/90 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-700 shadow-2xl transition-all cursor-pointer"
        title="Chiudi dettagli (Esc)"
        aria-label="Chiudi"
      >
        <X className="w-5 h-5" />
      </button>

      <ErrorBoundary fallbackTitle="Errore durante la visualizzazione dei dettagli della carta" onReset={onClose}>
        <div
          role="dialog"
          aria-modal="true"
          aria-label={displayName}
          className="workspace-dialog w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden relative select-text"
          onClick={(e) => e.stopPropagation()}
        >
        {/* Toast Notification */}
        {notification && (
          <div className="absolute top-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 bg-emerald-600 text-white font-medium rounded-xl shadow-xl flex items-center gap-2 text-xs animate-fade-in pointer-events-none">
            <Check className="w-4 h-4 shrink-0" />
            <span>{notification}</span>
          </div>
        )}

        {/* Modal Header */}
        <div className="workspace-dialog-header flex items-center justify-between px-5 py-3.5 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-md bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 uppercase shrink-0">
              {safeSetCode(resolvedCard.set_code)} #{resolvedCard.collector_number || "—"}
            </span>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-slate-100 truncate">
                {displayName}
              </h2>
              {resolvedCard.printed_name && resolvedCard.printed_name !== resolvedCard.name && (
                <div className="text-xs text-slate-400 italic truncate">
                  Inglese: {resolvedCard.name}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {compareCard && (
              <button
                onClick={() => setCompareCard(null)}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium border border-slate-700 transition-colors flex items-center gap-1.5 cursor-pointer"
                title="Chiudi vista comparativa"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 text-indigo-400" />
                <span>Chiudi Confronto</span>
              </button>
            )}

            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Chiudi"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Scrollable Body */}
        <div className="workspace-dialog-body flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-5 sm:p-6 space-y-6">
          {/* Main Card Overview Grid */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
            {/* Left Column: Artwork Image & Face Toggle */}
            <div className="md:col-span-5 min-w-0 flex flex-col items-center gap-3">
              <div
                onClick={() => !cacheOnly && displayImageUrl && setZoomImage(displayImageUrl)}
                className={`relative w-full max-w-[300px] aspect-[2.5/3.5] rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 shadow-2xl group ${
                  !cacheOnly && displayImageUrl ? "cursor-zoom-in" : ""
                }`}
                title={!cacheOnly && displayImageUrl ? "Clicca per ingrandire a schermo intero" : undefined}
              >
                {cacheOnly ? (
                  <CardImage cacheOnly scryfallId={resolvedCard.scryfall_id} remoteUrl={displayImageUrl}
                    alt={displayName} className="h-full w-full" />
                ) : displayImageUrl ? (
                  <img
                    src={displayImageUrl}
                    alt={displayName}
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center p-6 text-center text-xs text-slate-500 font-medium">
                    Immagine non disponibile per questa edizione
                  </div>
                )}

                {/* Zoom button overlay */}
                {!cacheOnly && displayImageUrl && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setZoomImage(displayImageUrl);
                    }}
                    className="absolute top-2.5 right-2.5 p-2 rounded-xl bg-slate-950/80 text-white backdrop-blur-md opacity-0 group-hover:opacity-100 transition-opacity hover:bg-slate-900 border border-slate-700 cursor-pointer shadow-lg"
                    title="Ingrandisci a schermo intero"
                  >
                    <Maximize2 className="w-4 h-4" />
                  </button>
                )}

                {/* Rarity & Finish Tag */}
                <div className="absolute bottom-2.5 left-2.5 flex items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-slate-950/90 text-indigo-300 backdrop-blur-md border border-slate-800 shadow">
                    {resolvedCard.rarity}
                  </span>
                  {formatFinishes(resolvedCard.finishes) && (
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-slate-950/90 text-amber-300 backdrop-blur-md border border-slate-800 shadow">
                      {formatFinishes(resolvedCard.finishes)}
                    </span>
                  )}
                </div>
              </div>

              {/* Card Availability & Loans Panel under Card Image */}
              {resolvedCard.scryfall_id && (
                <CardAvailabilityPanel
                  scryfallId={resolvedCard.scryfall_id}
                  className="w-full max-w-[300px]"
                />
              )}

              {/* DFC Face Toggle Button */}
              {hasMultipleFaces && (
                <button
                  onClick={() => setFaceIndex((prev) => (prev === 0 ? 1 : 0))}
                  className="px-3.5 py-1.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>
                    Mostra {faceIndex === 0 ? "Fronte / Retro" : "Fronte"} ({parsedFaces?.[faceIndex === 0 ? 1 : 0]?.name || "Altro lato"})
                  </span>
                </button>
              )}
            </div>

            {/* Right Column: Full Card Stats & Pricing */}
            <div className="md:col-span-7 min-w-0 space-y-4">
              {/* Type Line & Mana Cost Header */}
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="font-semibold text-xs sm:text-sm text-slate-200">
                    {displayTypeLine}
                  </div>
                  {displayManaCost && (
                    <div className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-indigo-300 shrink-0">
                      {displayManaCost}
                    </div>
                  )}
                </div>

                {/* Oracle Text */}
                {displayOracleText && (
                  <div className="text-xs text-slate-300 leading-relaxed whitespace-pre-line pt-2 border-t border-slate-900 font-sans">
                    <p className="mb-2 text-[10px] text-slate-400">{rules.englishFallback ? "Testo Oracle in inglese · testo della stampa non disponibile" : rules.printed ? `Testo della stampa · ${resolvedCard.lang?.toUpperCase()}` : "Testo Oracle"}</p>
                    {displayOracleText}
                  </div>
                )}
              </div>

              {/* Set, Artist, Language & Stats Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                  <span className="text-slate-500 block text-[10px] uppercase font-semibold">Espansione</span>
                  <span className="font-semibold text-slate-200 truncate block" title={resolvedCard.set_name}>
                    {resolvedCard.set_name || safeSetCode(resolvedCard.set_code)}
                  </span>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                  <span className="text-slate-500 block text-[10px] uppercase font-semibold">Artista</span>
                  <span className="font-semibold text-slate-200 truncate block" title={resolvedCard.artist || undefined}>
                    {resolvedCard.artist || "—"}
                  </span>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
                  <span className="text-slate-500 block text-[10px] uppercase font-semibold">Lingua Stampa</span>
                  <span className="font-semibold text-slate-200 uppercase">
                    {resolvedCard.lang || "en"}
                  </span>
                </div>
              </div>

              {/* Prices Section */}
              <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                  <Coins className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Quotazioni di Mercato (Scryfall)</span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800 text-center">
                    <span className="text-[10px] text-slate-400 uppercase font-semibold block">EUR Regular</span>
                    <span className="text-xs font-bold text-emerald-400">
                      {formatPriceEur(resolvedCard.price_eur)}
                    </span>
                  </div>

                  <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800 text-center">
                    <span className="text-[10px] text-slate-400 uppercase font-semibold block">EUR Foil</span>
                    <span className="text-xs font-bold text-purple-400">
                      {formatPriceEur(resolvedCard.price_eur_foil)}
                    </span>
                  </div>

                  <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800 text-center">
                    <span className="text-[10px] text-slate-400 uppercase font-semibold block">USD Regular</span>
                    <span className="text-xs font-bold text-cyan-400">
                      {formatPriceUsd(resolvedCard.price_usd)}
                    </span>
                  </div>

                  <div className="p-2 rounded-lg bg-slate-900/80 border border-slate-800 text-center">
                    <span className="text-[10px] text-slate-400 uppercase font-semibold block">USD Foil</span>
                    <span className="text-xs font-bold text-pink-400">
                      {formatPriceUsd(resolvedCard.price_usd_foil)}
                    </span>
                  </div>
                </div>
              </div>

              {/* External Marketplace Link Buttons */}
              <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
                <CardFacts card={resolvedCard} cacheOnly={cacheOnly} />
              </div>

              {/* Quick Action Buttons (Add to Inventory / Wishlist) */}
              <div className="flex gap-2.5 pt-1">
                {onAddToInventory && (
                  <button
                    onClick={async () => {
                      await onAddToInventory(resolvedCard);
                      showNotification(`Aggiunta 1x ${displayName} all'Inventario!`);
                    }}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20 transition-all cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Aggiungi all'Inventario</span>
                  </button>
                )}

              </div>
            </div>
          </div>

          {/* Side-by-Side Comparison Panel if active */}
          {compareCard && (
            <div className="p-4 rounded-2xl bg-indigo-950/30 border border-indigo-500/40 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-indigo-300">
                  <ArrowLeftRight className="w-4 h-4 text-indigo-400" />
                  <span>Confronto Diretto tra Stampe</span>
                </div>
                <button
                  onClick={() => setCompareCard(null)}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  Chiudi confronto
                </button>
              </div>

              <div className="grid grid-cols-2 gap-4">
                {/* Current Card */}
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="text-[11px] font-bold text-slate-400 uppercase">Stampa Attuale</div>
                  <div className="font-bold text-xs text-slate-200">
                    {resolvedCard.set_name || safeSetCode(resolvedCard.set_code)} ({safeSetCode(resolvedCard.set_code)} #{resolvedCard.collector_number || "—"})
                  </div>
                  <div className="text-xs font-bold text-emerald-400">
                    {formatPriceEur(resolvedCard.price_eur)}
                  </div>
                </div>

                {/* Compared Card */}
                <div className="p-3 rounded-xl bg-slate-950 border border-indigo-500/50 space-y-2">
                  <div className="text-[11px] font-bold text-indigo-400 uppercase">Stampa Selezionata</div>
                  <div className="font-bold text-xs text-slate-200">
                    {compareCard.set_name || safeSetCode(compareCard.set_code)} ({safeSetCode(compareCard.set_code)} #{compareCard.collector_number || "—"})
                  </div>
                  <div className="text-xs font-bold text-emerald-400">
                    {formatPriceEur(compareCard.price_eur)}
                  </div>
                  <button
                    onClick={() => {
                      setActiveCard(compareCard);
                      setCompareCard(null);
                    }}
                    className="w-full py-1.5 px-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    Imposta come Attuale
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Cross-Set Printings Gallery ("Edizioni e Ristampe") */}
          <div className="p-4 sm:p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Layers className="w-4 h-4 text-indigo-400" />
                <h3 className="font-bold text-sm text-slate-200">
                  Edizioni & Ristampe ({printings.length})
                </h3>
              </div>

              {/* Sorting toolbar */}
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-400">Ordina:</span>
                <select
                  value={printingsSort}
                  onChange={(e) => setPrintingsSort(e.target.value as any)}
                  className="px-2.5 py-1 bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
                >
                  <option value="newest">Più Recenti</option>
                  <option value="oldest">Meno Recenti</option>
                  <option value="price_asc">Prezzo Più Basso (EUR)</option>
                  <option value="price_desc">Prezzo Più Alto (EUR)</option>
                </select>
              </div>
            </div>

            {/* Printings List */}
            {isLoadingPrintings ? (
              <div className="py-8 flex items-center justify-center gap-2 text-slate-400 text-xs">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                <span>Ricerca edizioni e ristampe su Scryfall...</span>
              </div>
            ) : sortedPrintings.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                Nessuna altra edizione registrata per questa carta.
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 max-h-96 overflow-y-auto pr-1">
                  {sortedPrintings.slice(0, visiblePrintingsCount).map((p) => {
                    const isCurrent = p.scryfall_id === resolvedCard.scryfall_id;
                    const isComparing = compareCard?.scryfall_id === p.scryfall_id;

                    return (
                      <div
                        key={p.scryfall_id}
                        className={`p-2.5 rounded-xl border flex flex-col justify-between transition-all ${
                          isCurrent
                            ? "bg-indigo-950/40 border-indigo-500/60 shadow-md shadow-indigo-950/30"
                            : isComparing
                            ? "bg-purple-950/40 border-purple-500"
                            : "bg-slate-900/80 border-slate-800 hover:border-slate-700 hover:bg-slate-900"
                        }`}
                      >
                        {/* Image Thumbnail */}
                        <div className="relative aspect-[2.5/3.5] rounded-lg overflow-hidden bg-slate-950 mb-2">
                          {p.image_small || p.image_url ? (
                            <img
                              src={(p.image_small || p.image_url) || ""}
                              alt={p.name}
                              className="w-full h-full object-cover"
                              loading="lazy"
                              onError={(e) => {
                                (e.target as HTMLImageElement).style.display = "none";
                              }}
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center p-2 text-center text-[10px] text-slate-500">
                              {safeSetCode(p.set_code)}
                            </div>
                          )}

                          {isCurrent && (
                            <div className="absolute top-1 left-1 px-1.5 py-0.5 rounded text-[9px] font-bold bg-indigo-600 text-white uppercase shadow">
                              Attuale
                            </div>
                          )}

                          {formatPriceEur(p.price_eur) !== "—" && (
                            <div className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-950/90 text-emerald-400 border border-slate-800 backdrop-blur-md">
                              {formatPriceEur(p.price_eur)}
                            </div>
                          )}
                        </div>

                        {/* Printing Info */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-bold text-indigo-400 uppercase font-mono">
                              {safeSetCode(p.set_code)}
                            </span>
                            <span className="text-slate-400 font-mono">#{p.collector_number || "—"}</span>
                          </div>
                          <div className="text-[11px] text-slate-300 truncate" title={p.set_name}>
                            {p.set_name}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {p.released_at ? p.released_at.substring(0, 4) : "—"} • {p.rarity}
                          </div>
                        </div>

                        {/* Action Buttons */}
                        <div className="flex items-center gap-1 pt-2 border-t border-slate-800/80 mt-2">
                          {!isCurrent && (
                            <button
                              onClick={() => setActiveCard(p)}
                              className="flex-1 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-semibold transition-colors cursor-pointer text-center"
                              title="Visualizza questa stampa"
                            >
                              Seleziona
                            </button>
                          )}
                          {!isCurrent && (
                            <button
                              onClick={() => setCompareCard(p)}
                              className="p-1 rounded bg-slate-800 hover:bg-indigo-600/30 text-indigo-300 text-[10px] transition-colors cursor-pointer"
                              title="Confronta con la stampa attuale"
                            >
                              <ArrowLeftRight className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {sortedPrintings.length > visiblePrintingsCount && (
                  <div className="flex justify-center pt-2">
                    <button
                      onClick={() => setVisiblePrintingsCount((prev) => prev + 25)}
                      className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-2 border border-slate-700 transition-colors cursor-pointer shadow-md"
                    >
                      <Layers className="w-3.5 h-3.5 text-indigo-400" />
                      <span>
                        Carica altre stampe ({sortedPrintings.length - visiblePrintingsCount} rimanenti)
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </ErrorBoundary>

      {/* Fullscreen Zoom Lightbox if active */}
      {zoomImage && (
        <div
          className="fixed inset-0 z-60 bg-black/95 flex items-center justify-center p-4 cursor-pointer"
          onClick={() => setZoomImage(null)}
        >
          <img
            src={zoomImage}
            alt="Fullscreen preview"
            className="max-w-[90vw] max-h-[90vh] object-contain rounded-xl shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};
