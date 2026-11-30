import React from "react";
import {
  Plus,
  Maximize2,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  Globe,
  Loader2,
  AlertCircle,
  PackageCheck,
} from "lucide-react";
import type { ScryfallSearchResult, CollectionViewMode } from "../../types";
import { CardImage } from "../CardImage";
import { useI18n } from "../../i18n";

interface ScryfallCatalogViewProps {
  results: ScryfallSearchResult[];
  isLoading: boolean;
  error: string | null;
  viewMode: CollectionViewMode;
  ownedCountMap: Map<string, number>;
  onAddCard: (card: ScryfallSearchResult) => Promise<void>;
  addingCardId: string | null;
  page: number;
  onPageChange: (newPage: number) => void;
  hasMore: boolean;
  onZoomCard?: (card: ScryfallSearchResult) => void;
}

export const ScryfallCatalogView: React.FC<ScryfallCatalogViewProps> = ({
  results,
  isLoading,
  error,
  viewMode,
  ownedCountMap,
  onAddCard,
  addingCardId,
  page,
  onPageChange,
  hasMore,
  onZoomCard,
}) => {
  const { t, formatPrice } = useI18n();

  if (isLoading) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-xl py-24 text-center shadow-xs flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-8 h-8 text-indigo-400 animate-spin" />
        <p className="text-sm font-semibold text-slate-200">
          {t("search.searchingScryfall")}
        </p>
        <p className="text-xs text-slate-400">
          Querying official Scryfall database with advanced syntax...
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-950/40 border border-red-800/80 rounded-xl p-8 text-center shadow-xs space-y-3">
        <AlertCircle className="w-10 h-10 text-red-400 mx-auto" />
        <p className="text-sm font-bold text-red-200">
          Scryfall Search Error
        </p>
        <p className="text-xs text-red-300 max-w-lg mx-auto font-mono bg-black/40 p-3 rounded-lg border border-red-900/60">
          {error}
        </p>
        <p className="text-xs text-slate-400">
          Please check your query syntax or try refining your filters.
        </p>
      </div>
    );
  }

  if (results.length === 0) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-xl py-16 text-center shadow-xs">
        <Globe className="w-12 h-12 text-slate-700 mx-auto mb-3" />
        <p className="text-slate-200 font-bold text-base">
          {t("inventory.noCardsFound")}
        </p>
        <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
          No Magic cards matched your query in the online Scryfall catalog. Try broadening your search or adjusting the filters.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 1. GRID VIEW */}
      {viewMode === "grid" || viewMode === "gallery" || viewMode === "library" ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 3xl:grid-cols-8 gap-4">
          {results.map((card) => {
            const owned = ownedCountMap.get(card.scryfall_id) || 0;
            const isAdding = addingCardId === card.scryfall_id;

            return (
              <div
                key={card.scryfall_id}
                className="group bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-xl overflow-hidden shadow-md transition-all flex flex-col justify-between"
              >
                {/* Image Container */}
                <div
                  className="relative aspect-[2.5/3.5] bg-slate-950 overflow-hidden cursor-pointer"
                  onClick={() => onZoomCard?.(card)}
                  title={t("inventory.clickToZoom")}
                >
                  <CardImage
                    scryfallId={card.scryfall_id}
                    remoteUrl={card.image_url || card.image_small}
                    alt={card.printed_name || card.name}
                    size="normal"
                    fit="cover"
                    className="w-full h-full group-hover:scale-105 transition-transform duration-300"
                  />

                  {/* Owned Count Badge */}
                  {owned > 0 && (
                    <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-indigo-600/90 text-white text-[9px] font-extrabold uppercase tracking-wider flex items-center gap-1 shadow-md border border-indigo-400/50">
                      <PackageCheck className="w-2.5 h-2.5" />
                      <span>{owned} {t("sets.ownedCopies")}</span>
                    </div>
                  )}

                  {/* Rarity Badge */}
                  {card.rarity && (
                    <div className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/80 text-[9px] font-bold text-amber-400 border border-amber-500/30 capitalize">
                      {card.rarity}
                    </div>
                  )}

                  {/* Foil / Finishes */}
                  {card.finishes?.includes("foil") && !card.finishes?.includes("nonfoil") && (
                    <div className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-amber-500/90 text-black text-[9px] font-extrabold uppercase tracking-wider flex items-center gap-1 shadow-md">
                      <Sparkles className="w-2.5 h-2.5" /> FOIL
                    </div>
                  )}

                  {/* Hover Zoom Icon */}
                  <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity pointer-events-none">
                    <div className="p-2 rounded-full bg-black/70 text-white shadow-lg">
                      <Maximize2 className="w-4 h-4" />
                    </div>
                  </div>
                </div>

                {/* Card Info & Actions */}
                <div className="p-3 flex-1 flex flex-col justify-between space-y-2">
                  <div>
                    <div className="flex items-start justify-between gap-1">
                      <div className="min-w-0 flex-1">
                        <h4
                          className="font-bold text-slate-100 text-xs truncate leading-tight cursor-pointer hover:text-indigo-400 transition-colors"
                          onClick={() => onZoomCard?.(card)}
                          title={card.printed_name ? `${card.printed_name} (${card.name})` : card.name}
                        >
                          {card.printed_name || card.name}
                        </h4>
                        {card.printed_name && card.printed_name !== card.name && (
                          <p className="text-[10px] text-slate-400 truncate italic">
                            {card.name}
                          </p>
                        )}
                      </div>
                      {card.mana_cost && (
                        <span className="font-mono text-[10px] text-indigo-300 font-semibold shrink-0">
                          {card.mana_cost}
                        </span>
                      )}
                    </div>

                    <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                      {card.type_line || "Card"}
                    </p>

                    <div className="flex items-center justify-between text-[11px] mt-1.5 text-slate-400">
                      <span className="font-mono text-indigo-400 font-semibold uppercase">
                        {card.set_code} #{card.collector_number}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {card.price_eur !== null && card.price_eur !== undefined && (
                          <span className="font-bold text-emerald-400 font-mono">
                            {formatPrice(card.price_eur)}
                          </span>
                        )}
                        {card.price_usd !== null && card.price_usd !== undefined && (
                          <span className="font-bold text-blue-400 font-mono text-[10px]">
                            ${(card.price_usd / 100).toFixed(2)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Add to Collection Button */}
                  <button
                    type="button"
                    onClick={() => onAddCard(card)}
                    disabled={isAdding}
                    className="w-full mt-2 py-1.5 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-medium text-xs flex items-center justify-center gap-1.5 transition-all shadow-sm cursor-pointer"
                  >
                    {isAdding ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Adding...</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" />
                        <span>{t("search.addToCollection")}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : viewMode === "compact" ? (
        /* 2. COMPACT VIEW */
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5">
          {results.map((card) => {
            const owned = ownedCountMap.get(card.scryfall_id) || 0;
            const isAdding = addingCardId === card.scryfall_id;

            return (
              <div
                key={card.scryfall_id}
                className="bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-lg p-2 flex items-center gap-2.5 shadow-xs transition-all"
              >
                <div
                  className="w-10 h-14 bg-slate-950 rounded overflow-hidden shrink-0 cursor-pointer"
                  onClick={() => onZoomCard?.(card)}
                >
                  <CardImage
                    scryfallId={card.scryfall_id}
                    remoteUrl={card.image_small || card.image_url}
                    alt={card.name}
                    size="small"
                    className="w-full h-full object-cover"
                  />
                </div>

                <div className="flex-1 min-w-0">
                  <p
                    className="text-xs font-bold text-slate-100 truncate cursor-pointer hover:text-indigo-400"
                    onClick={() => onZoomCard?.(card)}
                  >
                    {card.printed_name || card.name}
                  </p>
                  <p className="text-[10px] text-slate-400 truncate">
                    {card.set_code.toUpperCase()} #{card.collector_number} • {card.rarity}
                  </p>
                  <div className="flex items-center justify-between mt-1">
                    <span className="text-[11px] font-bold text-emerald-400 font-mono">
                      {card.price_eur ? formatPrice(card.price_eur) : "—"}
                    </span>
                    {owned > 0 && (
                      <span className="text-[10px] font-semibold text-indigo-400 bg-indigo-950 px-1 rounded">
                        x{owned} owned
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onAddCard(card)}
                  disabled={isAdding}
                  className="p-1.5 rounded-md bg-indigo-600/80 hover:bg-indigo-600 text-white shrink-0 cursor-pointer"
                  title={t("search.addToCollection")}
                >
                  {isAdding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        /* 3. TABLE / LIST VIEW */
        <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-800/80 text-slate-400 uppercase tracking-wider text-[10px] border-b border-slate-700/80">
                <tr>
                  <th className="px-3 py-3 w-12">Art</th>
                  <th className="px-4 py-3">Card Name</th>
                  <th className="px-4 py-3">Set & Number</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Mana Cost</th>
                  <th className="px-4 py-3">Rarity</th>
                  <th className="px-4 py-3">EUR Price</th>
                  <th className="px-4 py-3">USD Price</th>
                  <th className="px-4 py-3 text-center">Owned</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {results.map((card) => {
                  const owned = ownedCountMap.get(card.scryfall_id) || 0;
                  const isAdding = addingCardId === card.scryfall_id;

                  return (
                    <tr key={card.scryfall_id} className="hover:bg-slate-800/40 transition-colors">
                      <td className="px-3 py-2 w-12">
                        <div
                          className="w-8 h-11 bg-slate-950 rounded overflow-hidden cursor-pointer"
                          onClick={() => onZoomCard?.(card)}
                        >
                          <CardImage
                            scryfallId={card.scryfall_id}
                            remoteUrl={card.image_small || card.image_url}
                            alt={card.name}
                            size="small"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      </td>
                      <td className="px-4 py-2">
                        <span
                          className="font-bold text-slate-200 hover:text-indigo-400 cursor-pointer"
                          onClick={() => onZoomCard?.(card)}
                        >
                          {card.printed_name || card.name}
                        </span>
                        {card.printed_name && card.printed_name !== card.name && (
                          <span className="block text-[10px] text-slate-400 italic">
                            {card.name}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2 font-mono uppercase text-indigo-400">
                        {card.set_code} #{card.collector_number}
                      </td>
                      <td className="px-4 py-2 text-slate-400">{card.type_line || "—"}</td>
                      <td className="px-4 py-2 font-mono text-indigo-300 font-semibold">
                        {card.mana_cost || "—"}
                      </td>
                      <td className="px-4 py-2 capitalize text-amber-400">{card.rarity || "—"}</td>
                      <td className="px-4 py-2 font-mono font-bold text-emerald-400">
                        {card.price_eur ? formatPrice(card.price_eur) : "—"}
                      </td>
                      <td className="px-4 py-2 font-mono text-blue-400">
                        {card.price_usd ? `$${(card.price_usd / 100).toFixed(2)}` : "—"}
                      </td>
                      <td className="px-4 py-2 text-center">
                        {owned > 0 ? (
                          <span className="px-2 py-0.5 rounded-full bg-indigo-900/60 text-indigo-300 text-[10px] font-bold border border-indigo-700/50">
                            {owned}
                          </span>
                        ) : (
                          <span className="text-slate-600 font-mono">0</span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => onAddCard(card)}
                          disabled={isAdding}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-medium text-xs cursor-pointer"
                        >
                          {isAdding ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
                          <span>Add</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Pagination Bar */}
      <div className="flex items-center justify-between p-3 rounded-xl bg-slate-900 border border-slate-800">
        <span className="text-xs text-slate-400">
          Showing {results.length} cards from Scryfall catalog (Page {page})
        </span>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onPageChange(Math.max(1, page - 1))}
            disabled={page <= 1}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs text-slate-200 border border-slate-700 flex items-center gap-1 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Previous</span>
          </button>
          <span className="text-xs font-bold text-indigo-400 px-2">Page {page}</span>
          <button
            type="button"
            onClick={() => onPageChange(page + 1)}
            disabled={!hasMore}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs text-slate-200 border border-slate-700 flex items-center gap-1 cursor-pointer"
          >
            <span>Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
