import { WorkspaceHeading } from "../components/WorkspaceHeading";
import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Bookmark,
  Compass,
  Minus,
  PackageCheck,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import type {
  AddScryfallCardInput,
  CollectionSummary,
  Location,
  WishlistItem,
  WishlistList,
} from "../types";
import { MoveToInventoryModal } from "../components/MoveToInventoryModal";
import { WishlistEntryModal } from "../components/WishlistEntryModal";
import { Modal } from "../components/Modal";
import { CardTraderModal } from "../components/CardTraderModal";
import { api } from "../services/api";
import { useI18n } from "../i18n";

interface WishlistPageProps {
  wishlist: WishlistItem[];
  wishlists: WishlistList[];
  onRefreshWishlists: () => Promise<void>;
  onOpenCardSearch: () => void;
  locations: Location[];
  collections: CollectionSummary[];
  onUpdateQuantity: (id: string, quantity: number, notes?: string) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
  onMoveToInventory: (wishlistId: string, input: AddScryfallCardInput) => Promise<void>;
  onNavigateToSets: () => void;
  onOpenSettings: () => void;
}

export const WishlistPage: React.FC<WishlistPageProps> = ({
  wishlist: allItems,
  wishlists,
  onRefreshWishlists,
  onOpenCardSearch,
  locations,
  collections,
  onUpdateQuantity,
  onDeleteItem,
  onMoveToInventory,
  onNavigateToSets,
  onOpenSettings,
}) => {
  const { t, language } = useI18n();
  const italian = language === "it";
  const [searchQuery, setSearchQuery] = useState("");
  const [movingItem, setMovingItem] = useState<WishlistItem | null>(null);
  const [editingItem, setEditingItem] = useState<WishlistItem | null>(null);
  const [activeId, setActiveId] = useState("default");
  const [listEditor, setListEditor] = useState<{ id: string | null; name: string } | null>(null);
  const [error, setError] = useState("");
  const [savingList, setSavingList] = useState(false);
  const [marked, setMarked] = useState<Set<string>>(() => new Set());
  const [marketItems, setMarketItems] = useState<WishlistItem[] | null>(null);
  const currentList = wishlists.find((list) => list.id === activeId) ?? wishlists[0];
  const wishlist = useMemo(() => allItems.filter((item) => item.list_id === currentList?.id), [allItems, currentList?.id]);
  const runAction = async (action: () => Promise<void>) => {
    setError("");
    try { await action(); }
    catch (failure) { setError(String(failure)); }
  };

  const saveList = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!listEditor || savingList) return;
    setSavingList(true);
    await runAction(async () => {
      const saved = await api.saveWishlist(listEditor.id, listEditor.name);
      setActiveId(saved.id);
      setListEditor(null);
      await onRefreshWishlists();
    });
    setSavingList(false);
  };

  const deleteList = () => {
    if (!currentList || currentList.id === "default") return;
    const accepted = window.confirm(italian
      ? `Eliminare la wishlist «${currentList.name}» e le sue ${wishlist.length} voci?`
      : `Delete “${currentList.name}” and its ${wishlist.length} entries?`);
    if (accepted) void runAction(async () => {
      await api.deleteWishlist(currentList.id);
      setActiveId("default");
      await onRefreshWishlists();
    });
  };

  // Budget Calculator Totals
  const budget = useMemo(() => {
    let totalCopies = 0;
    let totalEurCents = 0;
    let totalUsdCents = 0;

    for (const item of wishlist) {
      const q = item.desired_quantity;
      totalCopies += q;
      if (item.estimated_price_eur) {
        totalEurCents += item.estimated_price_eur * q;
      }
      if (item.estimated_price_usd) {
        totalUsdCents += item.estimated_price_usd * q;
      }
    }

    return {
      uniqueCards: wishlist.length,
      totalCopies,
      totalEur: totalEurCents / 100,
      totalUsd: totalUsdCents / 100,
    };
  }, [wishlist]);

  // Filtered Items
  const filteredItems = useMemo(() => {
    if (!searchQuery.trim()) return wishlist;
    const q = searchQuery.trim().toLowerCase();
    return wishlist.filter(
      (item) =>
        item.card_name.toLowerCase().includes(q) ||
        (item.printed_name && item.printed_name.toLowerCase().includes(q)) ||
        item.set_code.toLowerCase().includes(q) ||
        item.collector_number.toLowerCase().includes(q)
    );
  }, [wishlist, searchQuery]);

  return (
    <div className="space-y-4">
      <WorkspaceHeading chapter={italian ? "Pianificazione" : "Planning"} title={t("wishlist.title")}
        description={t("wishlist.subtitle")} icon={<Bookmark />} actions={
          <button type="button" className="workspace-button is-primary" onClick={onOpenCardSearch}><Search size={16} />{italian ? "Cerca carte" : "Find cards"}</button>
        } />
      <dl className="workspace-metrics">
        <div><dt>{t("wishlist.totalWantedCards")}</dt><dd>{budget.uniqueCards}</dd></div>
        <div><dt>{t("wishlist.totalWantedCopies")}</dt><dd>{budget.totalCopies}</dd></div>
        <div><dt>{t("wishlist.estimatedCostEur")}</dt><dd>€{budget.totalEur.toFixed(2)}</dd></div>
        <div><dt>{t("wishlist.estimatedCostUsd")}</dt><dd>${budget.totalUsd.toFixed(2)}</dd></div>
      </dl>

      <div className="workspace-toolbar flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="active-wishlist">{italian ? "Wishlist attiva" : "Active wishlist"}</label>
        <select id="active-wishlist" value={currentList?.id ?? ""} onChange={(event) => { setActiveId(event.target.value); setSearchQuery(""); setMarked(new Set()); }}
          className="min-w-48 rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm">
          {wishlists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
        </select>
        <button type="button" className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold" onClick={() => { setError(""); setListEditor({ id: null, name: "" }); }}>
          {italian ? "Nuova wishlist" : "New wishlist"}
        </button>
        {currentList && <button type="button" className="rounded-lg border border-slate-700 px-3 py-2 text-xs" onClick={() => { setError(""); setListEditor(currentList); }}>
          {italian ? "Rinomina" : "Rename"}
        </button>}
        {currentList?.id && currentList.id !== "default" && <button type="button" onClick={deleteList} className="rounded-lg border border-rose-900 px-3 py-2 text-xs text-rose-300">
          {italian ? "Elimina lista" : "Delete list"}
        </button>}
      </div>
      {error && !listEditor && <p role="alert" className="rounded-lg bg-rose-950 p-2 text-sm text-rose-200">{error}</p>}

      <details className="workspace-disclosure">
        <summary><AlertTriangle className="mr-2 inline h-4 w-4 text-amber-300" />{t("wishlist.disclaimerTitle")}</summary>
        <p className="mt-2 text-sm text-slate-300">{t("wishlist.disclaimerText")}</p>
      </details>

      {/* Search & Actions Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 bg-slate-900 border border-slate-800 rounded-xl">
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            placeholder="Cerca carta in wishlist..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>

        <button
          onClick={onNavigateToSets}
          className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shadow-sm shrink-0"
        >
          <Compass className="w-4 h-4" />
          <span>{t("wishlist.exploreSetsBtn")}</span>
        </button>
      </div>

      {/* Wishlist Items List */}
      {filteredItems.length === 0 ? (
        <div className="p-16 text-center rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
          <div className="w-14 h-14 rounded-full bg-slate-800/80 flex items-center justify-center mx-auto text-amber-400">
            <Bookmark className="w-7 h-7" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-base font-bold text-slate-100">
              {t("wishlist.emptyWishlist")}
            </h3>
            <p className="text-xs text-slate-400">
              {t("wishlist.emptyWishlistDesc")}
            </p>
          </div>
          <button
            onClick={onNavigateToSets}
            className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-all shadow-md shadow-indigo-600/20 inline-flex items-center gap-2 cursor-pointer"
          >
            <Compass className="w-4 h-4" />
            <span>{t("wishlist.exploreSetsBtn")}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1 text-xs text-slate-300">
              <input type="checkbox" checked={filteredItems.every((item) => marked.has(item.id))}
                onChange={(event) => setMarked(new Set(event.target.checked ? filteredItems.map((item) => item.id) : []))} />
              {italian ? "Seleziona risultati" : "Select results"}
            </label>
            <button type="button" disabled={!wishlist.some((item) => marked.has(item.id))}
              onClick={() => setMarketItems(wishlist.filter((item) => marked.has(item.id)))}
              className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold disabled:opacity-50">CardTrader</button>
          </div>
          {filteredItems.map((item) => {
            const unitPrice = item.estimated_price_eur
              ? item.estimated_price_eur / 100
              : null;
            const lineTotal = unitPrice ? unitPrice * item.desired_quantity : null;

            return (
              <div
                key={item.id}
                className="bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-xl p-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 transition-all"
              >
                {/* Left Card Information */}
                <div className="flex items-center gap-4 flex-1 min-w-0">
                  <input type="checkbox" aria-label={`${italian ? "Seleziona" : "Select"} ${item.printed_name || item.card_name}`}
                    checked={marked.has(item.id)} onChange={(event) => {
                      const next = new Set(marked);
                      if (event.target.checked) next.add(item.id); else next.delete(item.id);
                      setMarked(next);
                    }} />
                  {/* Thumbnail */}
                  <div className="w-12 h-16 rounded-md bg-slate-950 border border-slate-800 overflow-hidden shrink-0 shadow">
                    {item.image_small ? (
                      <img
                        src={item.image_small}
                        alt={item.card_name}
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-600">
                        Card
                      </div>
                    )}
                  </div>

                  {/* Name and Metadata */}
                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-sm text-slate-100 truncate">
                        {item.printed_name || item.card_name}
                      </span>
                      {item.printed_name && item.printed_name !== item.card_name && (
                        <span className="text-xs text-slate-400 truncate">
                          ({item.card_name})
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 text-xs text-slate-400 flex-wrap">
                      <span className="px-1.5 py-0.5 rounded font-mono text-[10px] bg-slate-950 text-indigo-400 border border-indigo-500/20">
                        {item.set_code.toUpperCase()} #{item.collector_number}
                      </span>
                      <span>{item.set_name}</span>
                      <span>•</span>
                      <span className="capitalize">{item.preferred_finish}</span>
                      <span>•</span>
                      <span className="uppercase">{item.preferred_language}</span>
                      <span>•</span>
                      <span className="text-emerald-400 font-semibold">
                        {item.condition_target}
                      </span>
                    </div>

                    {item.notes && (
                      <div className="text-[11px] text-amber-300/80 italic">
                        Note: {item.notes}
                      </div>
                    )}
                  </div>
                </div>

                {/* Center / Right Price & Quantity Controls */}
                <div className="flex items-center gap-4 sm:gap-6 w-full md:w-auto justify-between md:justify-end border-t md:border-t-0 pt-3 md:pt-0 border-slate-800/80">
                  {/* Unit & Line Price */}
                  <div className="text-right">
                    <div className="text-xs font-bold text-slate-100">
                      {lineTotal != null ? `€${lineTotal.toFixed(2)}` : "—"}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {unitPrice != null ? `€${unitPrice.toFixed(2)} cad.` : "Prezzo n/d"}
                    </div>
                  </div>

                  {/* Quantity Stepper */}
                  <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-lg p-1">
                    <button
                      onClick={() => void runAction(() =>
                        item.desired_quantity > 1
                          ? onUpdateQuantity(item.id, item.desired_quantity - 1, item.notes || undefined)
                          : onDeleteItem(item.id)
                      )}
                      className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                      title="Diminuisci quantità"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-2 font-mono text-xs font-bold text-slate-200">
                      {item.desired_quantity}
                    </span>
                    <button
                      onClick={() => void runAction(() =>
                        onUpdateQuantity(item.id, item.desired_quantity + 1, item.notes || undefined)
                      )}
                      className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                      title="Aumenta quantità"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <button type="button" onClick={() => setEditingItem(item)} className="rounded-lg p-1.5 text-indigo-300 hover:bg-slate-800"
                    aria-label={italian ? "Modifica carta in wishlist" : "Edit wishlist card"}><Pencil className="h-4 w-4" /></button>
                  {/* Sposta in Inventario Action */}
                  <button
                    onClick={() => setMovingItem(item)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-all shadow-sm cursor-pointer"
                    title={t("wishlist.moveToInventory")}
                  >
                    <PackageCheck className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Inventario</span>
                  </button>

                  {/* Delete Item */}
                  <button
                    onClick={() => void runAction(() => onDeleteItem(item.id))}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-slate-800 transition-colors"
                    title={t("wishlist.removeFromWishlist")}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Move to Inventory Modal */}
      {movingItem && (
        <MoveToInventoryModal
          item={movingItem}
          isOpen={Boolean(movingItem)}
          onClose={() => setMovingItem(null)}
          locations={locations}
          collections={collections}
          onConfirm={onMoveToInventory}
        />
      )}
      {editingItem && <WishlistEntryModal item={editingItem} lists={wishlists} onClose={() => setEditingItem(null)}
        onSaved={() => runAction(onRefreshWishlists)} />}
      {marketItems && <CardTraderModal items={marketItems} onClose={() => setMarketItems(null)} onOpenSettings={onOpenSettings} />}
      {listEditor && <Modal isOpen onClose={() => { if (!savingList) setListEditor(null); }}
        title={listEditor.id ? (italian ? "Rinomina wishlist" : "Rename wishlist") : (italian ? "Nuova wishlist" : "New wishlist")}>
        <form onSubmit={saveList} className="space-y-3">
          <label className="block text-sm">{italian ? "Nome wishlist" : "Wishlist name"}
            <input autoFocus className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-2" required maxLength={80}
              value={listEditor.name} onChange={(event) => setListEditor({ ...listEditor, name: event.target.value })} />
          </label>
          {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
          <button type="submit" disabled={savingList} className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold disabled:opacity-50">
            {italian ? "Salva lista" : "Save list"}
          </button>
        </form>
      </Modal>}
    </div>
  );
};
