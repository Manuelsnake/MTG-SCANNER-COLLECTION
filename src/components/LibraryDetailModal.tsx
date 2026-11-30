import React, { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  FolderPlus,
  Maximize2,
  Minus,
  Plus,
  Sparkles,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { CardImage } from "./CardImage";
import { ChangePrintingModal } from "./ChangePrintingModal";
import { useI18n } from "../i18n";
import type {
  CollectionSummary,
  InventoryItemDetail,
  ScryfallSearchResult,
} from "../types";

interface LibraryDetailModalProps {
  items: InventoryItemDetail[];
  currentIndex: number;
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (index: number) => void;
  onUpdateQuantity: (id: string, delta: number) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
  onOpenDetails: (item: InventoryItemDetail) => void;
  onManageCollections: (item: InventoryItemDetail) => void;
  onChangePrinting?: (item: InventoryItemDetail, newPrinting: ScryfallSearchResult) => void;
  collections: CollectionSummary[];
}

export const LibraryDetailModal: React.FC<LibraryDetailModalProps> = ({
  items,
  currentIndex,
  isOpen,
  onClose,
  onNavigate,
  onUpdateQuantity,
  onDeleteItem,
  onOpenDetails,
  onManageCollections,
  onChangePrinting,
  collections,
}) => {
  const { t, formatPrice } = useI18n();
  const [isChangePrintingOpen, setIsChangePrintingOpen] = useState<boolean>(false);

  const currentItem = items[currentIndex] || null;
  const prevItem = currentIndex > 0 ? items[currentIndex - 1] : null;
  const nextItem = currentIndex < items.length - 1 ? items[currentIndex + 1] : null;

  // Keyboard navigation: ArrowLeft, ArrowRight, Escape
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;

      if (e.key === "ArrowLeft" && prevItem) {
        onNavigate(currentIndex - 1);
      } else if (e.key === "ArrowRight" && nextItem) {
        onNavigate(currentIndex - 1 + 2); // next index
      } else if (e.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, currentIndex, prevItem, nextItem, onNavigate, onClose]);

  if (!isOpen || !currentItem) return null;

  const isFoil = currentItem.finish.toLowerCase().includes("foil");
  const assignedCollections = collections.filter((c) =>
    currentItem.collection_ids.includes(c.id)
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex flex-col justify-between p-3 sm:p-5 overflow-hidden select-none animate-fadeIn"
      onClick={onClose}
    >
      {/* Top Header Bar */}
      <div
        className="flex items-center justify-between text-xs text-slate-400 z-10 w-full max-w-6xl mx-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          <span className="font-semibold text-slate-200">
            {t("inventory.libraryDetailTitle")}
          </span>
          <span className="text-slate-500">|</span>
          <span className="text-indigo-400 font-mono">
            {currentIndex + 1} / {items.length}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden md:inline text-[11px] text-slate-500">
            ← Prec | Succ → | ESC per chiudere
          </span>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 transition-colors"
            title={t("inventory.closeDetail")}
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Main Center Area: Center Card with Left & Right Peeking Cards */}
      <div
        className="flex-1 flex items-center justify-center relative min-h-0 w-full max-w-6xl mx-auto overflow-hidden py-2"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Peeking Card */}
        {prevItem && (
          <div
            onClick={() => onNavigate(currentIndex - 1)}
            className="hidden sm:block absolute left-4 md:left-8 top-1/2 -translate-y-1/2 -translate-x-1/4 scale-75 opacity-40 hover:opacity-85 hover:scale-80 transition-all duration-300 cursor-pointer z-10"
            title={`${t("inventory.prevCard")}: ${prevItem.printed_name || prevItem.card_name}`}
          >
            <div className="w-52 md:w-64 aspect-[2.5/3.5] rounded-xl overflow-hidden shadow-2xl border border-slate-700 bg-slate-900 pointer-events-none">
              <CardImage
                scryfallId={prevItem.scryfall_id}
                remoteUrl={prevItem.image_url || prevItem.image_small}
                alt={prevItem.card_name}
                size="normal"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="text-center text-[11px] text-slate-400 font-medium mt-1 truncate max-w-[200px]">
              {prevItem.printed_name || prevItem.card_name}
            </div>
          </div>
        )}

        {/* Previous Button */}
        {prevItem && (
          <button
            onClick={() => onNavigate(currentIndex - 1)}
            className="absolute left-2 sm:left-6 z-20 p-2.5 rounded-full bg-slate-900/90 hover:bg-indigo-600 text-slate-200 hover:text-white shadow-xl border border-slate-700/80 transition-all hover:scale-110"
            title={t("inventory.prevCard")}
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}

        {/* Center Main Card */}
        <div className="relative h-[48vh] sm:h-[58vh] max-h-[620px] aspect-[2.5/3.5] rounded-2xl shadow-2xl overflow-hidden border-2 border-indigo-500/60 bg-slate-950 z-20 group transition-transform duration-300 hover:scale-[1.01]">
          <CardImage
            scryfallId={currentItem.scryfall_id}
            remoteUrl={currentItem.image_url || currentItem.image_small}
            alt={currentItem.card_name}
            size="large"
            className="w-full h-full object-cover"
          />

          {/* Foil shimmer ribbon */}
          {isFoil && (
            <div className="absolute top-3 right-3 flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-400/90 text-slate-950 shadow-lg border border-amber-300">
              <Sparkles className="w-3.5 h-3.5 fill-current" />
              <span>{t("inventory.foilShine")}</span>
            </div>
          )}

          {/* Quantity Badge in top-left */}
          <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full text-xs font-bold bg-slate-900/90 text-indigo-300 shadow-lg border border-slate-700">
            x{currentItem.quantity}
          </div>
        </div>

        {/* Next Button */}
        {nextItem && (
          <button
            onClick={() => onNavigate(currentIndex + 1)}
            className="absolute right-2 sm:right-6 z-20 p-2.5 rounded-full bg-slate-900/90 hover:bg-indigo-600 text-slate-200 hover:text-white shadow-xl border border-slate-700/80 transition-all hover:scale-110"
            title={t("inventory.nextCard")}
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}

        {/* Right Peeking Card */}
        {nextItem && (
          <div
            onClick={() => onNavigate(currentIndex + 1)}
            className="hidden sm:block absolute right-4 md:right-8 top-1/2 -translate-y-1/2 translate-x-1/4 scale-75 opacity-40 hover:opacity-85 hover:scale-80 transition-all duration-300 cursor-pointer z-10"
            title={`${t("inventory.nextCard")}: ${nextItem.printed_name || nextItem.card_name}`}
          >
            <div className="w-52 md:w-64 aspect-[2.5/3.5] rounded-xl overflow-hidden shadow-2xl border border-slate-700 bg-slate-900 pointer-events-none">
              <CardImage
                scryfallId={nextItem.scryfall_id}
                remoteUrl={nextItem.image_url || nextItem.image_small}
                alt={nextItem.card_name}
                size="normal"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="text-center text-[11px] text-slate-400 font-medium mt-1 truncate max-w-[200px]">
              {nextItem.printed_name || nextItem.card_name}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Control Bar & Metadata Card */}
      <div
        className="bg-slate-900/95 border border-slate-800 rounded-2xl p-4 shadow-2xl max-w-4xl mx-auto w-full z-10 backdrop-blur-md"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          {/* Left Metadata Column */}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-bold text-slate-100 truncate">
                {currentItem.printed_name || currentItem.card_name}
              </h2>
              {currentItem.printed_name &&
                currentItem.printed_name !== currentItem.card_name && (
                  <span className="text-xs text-slate-400 italic">
                    ({currentItem.card_name})
                  </span>
                )}
              {currentItem.mana_cost && (
                <span className="text-xs font-mono font-bold text-indigo-400">
                  {currentItem.mana_cost}
                </span>
              )}
            </div>

            {/* Badges row: Set, Collector #, Lang, Finish, Condition, Location */}
            <div className="flex items-center gap-1.5 flex-wrap mt-1 text-xs">
              <span className="px-2 py-0.5 rounded font-bold uppercase bg-slate-800 border border-slate-700 text-slate-200 text-[11px]">
                {currentItem.set_code} #{currentItem.collector_number}
              </span>
              <span className="text-slate-400 font-medium">
                {currentItem.set_name}
              </span>
              <span className="px-1.5 py-0.5 rounded text-[10px] uppercase font-bold bg-slate-800 text-cyan-400 border border-slate-700">
                {currentItem.language}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                  isFoil
                    ? "bg-amber-950/60 text-amber-300 border-amber-800"
                    : "bg-slate-800 text-slate-300 border-slate-700"
                }`}
              >
                {isFoil ? t("inventory.foilShine") : t("inventory.nonfoilFinish")}
              </span>
              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-emerald-400 border border-slate-700">
                {currentItem.condition}
              </span>
              {currentItem.location_name && (
                <span className="px-1.5 py-0.5 rounded text-[10px] bg-slate-800 text-indigo-300 border border-slate-700">
                  📍 {currentItem.location_name}
                </span>
              )}
              {assignedCollections.map((col) => (
                <span
                  key={col.id}
                  className="px-1.5 py-0.5 rounded text-[10px] bg-slate-800 text-cyan-300 border border-slate-700"
                >
                  🏷️ {col.name}
                </span>
              ))}
            </div>
          </div>

          {/* Right Controls Column: Quantity & Price */}
          <div className="flex items-center justify-between md:justify-end gap-4 shrink-0 border-t md:border-t-0 border-slate-800 pt-2 md:pt-0">
            <div className="text-right">
              <div className="text-[10px] uppercase text-slate-400 font-semibold">
                {t("inventory.sortPrice")}
              </div>
              <div className="text-base font-mono font-bold text-emerald-400">
                {formatPrice(currentItem.price_eur ?? null)}
              </div>
            </div>

            {/* Quantity Stepper */}
            <div className="flex items-center gap-2 bg-slate-950 px-2.5 py-1 rounded-xl border border-slate-800 shadow-inner">
              <button
                onClick={() => onUpdateQuantity(currentItem.id, -1)}
                disabled={currentItem.quantity <= 0}
                className="p-1 text-slate-400 hover:text-rose-400 disabled:opacity-30 transition-colors"
                title={t("inventory.decreaseQty")}
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="font-bold text-slate-100 min-w-5 text-center text-sm">
                {currentItem.quantity}
              </span>
              <button
                onClick={() => onUpdateQuantity(currentItem.id, 1)}
                className="p-1 text-slate-400 hover:text-emerald-400 transition-colors"
                title={t("inventory.increaseQty")}
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Action Buttons Row */}
        <div className="flex items-center justify-between gap-2 mt-3 pt-2.5 border-t border-slate-800/80 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => setIsChangePrintingOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-indigo-600/90 hover:bg-indigo-600 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-all"
            >
              <Tag className="w-3.5 h-3.5" />
              <span>{t("inventory.changePrinting")}</span>
            </button>

            <button
              onClick={() => onOpenDetails(currentItem)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 border border-slate-700 transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>{t("inventory.openDetails")}</span>
            </button>

            <button
              onClick={() => onManageCollections(currentItem)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 border border-slate-700 transition-colors"
            >
              <FolderPlus className="w-3.5 h-3.5 text-cyan-400" />
              <span>{t("inventory.manageCollections")}</span>
            </button>
          </div>

          <button
            onClick={() => {
              if (confirm(t("inventory.deleteCardConfirm"))) {
                onDeleteItem(currentItem.id);
                if (items.length <= 1) {
                  onClose();
                } else if (currentIndex >= items.length - 1) {
                  onNavigate(currentIndex - 1);
                }
              }
            }}
            className="px-3 py-1.5 rounded-lg bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 hover:text-rose-100 text-xs font-medium flex items-center gap-1.5 border border-rose-900/60 transition-colors"
            title={t("common.delete")}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t("common.delete")}</span>
          </button>
        </div>
      </div>

      {/* Change Printing Modal */}
      {isChangePrintingOpen && (
        <ChangePrintingModal
          isOpen={isChangePrintingOpen}
          onClose={() => setIsChangePrintingOpen(false)}
          cardName={currentItem.card_name}
          oracleId={currentItem.card_id}
          currentSetCode={currentItem.set_code}
          currentCollectorNumber={currentItem.collector_number}
          onSelectPrinting={(newPrinting) => {
            if (onChangePrinting) {
              onChangePrinting(currentItem, newPrinting);
            }
          }}
        />
      )}
    </div>
  );
};
