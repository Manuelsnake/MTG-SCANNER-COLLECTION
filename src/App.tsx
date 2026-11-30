import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRefreshTask } from "./services/refreshTask";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Navbar } from "./components/Navbar";
import { WishlistAction, WishlistEntryModal } from "./components/WishlistEntryModal";
import { Dashboard } from "./pages/Dashboard";
import { api } from "./services/api";
import { useI18n } from "./i18n";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import { readDuelLink, type DuelInvitation } from "./pages/duels/invitation";
import type { LabsLaunchIntent } from "./types/labs";
import type {
  ActiveTab,
  AddManualCardInput,
  AddScryfallCardInput,
  CollectionSummary,
  DatabaseInfo,
  InventoryItemDetail,
  Location,
  ScryfallSet,
  ScryfallSearchResult,
  WishlistItem,
  WishlistList,
} from "./types";

const AssistantPage = lazy(() => import("./pages/AssistantPage"));
const DuelsPage = lazy(() => import("./pages/DuelsPage"));
const LabsPage = lazy(() => import("./pages/LabsPage"));
const InventoryTransfer = lazy(() => import("./pages/CsvImport").then((module) => ({ default: module.InventoryTransfer })));
const DeckPage = lazy(() => import("./pages/DeckPage").then((module) => ({ default: module.DeckPage })));
const CollectionsPage = lazy(() => import("./pages/CollectionsPage").then((module) => ({ default: module.CollectionsPage })));
const InventoryPage = lazy(() => import("./pages/InventoryPage").then((module) => ({ default: module.InventoryPage })));
const ScannerPage = lazy(() => import("./pages/ScannerPage").then((module) => ({ default: module.ScannerPage })));
const SetDetailPage = lazy(() => import("./pages/SetDetailPage").then((module) => ({ default: module.SetDetailPage })));
const SetExplorerPage = lazy(() => import("./pages/SetExplorerPage").then((module) => ({ default: module.SetExplorerPage })));
const SettingsPage = lazy(() => import("./pages/SettingsPage").then((module) => ({ default: module.SettingsPage })));
const StoragePage = lazy(() => import("./pages/StoragePage").then((module) => ({ default: module.StoragePage })));
const WishlistPage = lazy(() => import("./pages/WishlistPage").then((module) => ({ default: module.WishlistPage })));
const ScryfallSearchModal = lazy(() => import("./components/ScryfallSearchModal").then((module) => ({ default: module.ScryfallSearchModal })));
const AiSetupWizardModal = lazy(() => import("./components/AiSetupWizardModal").then((module) => ({ default: module.AiSetupWizardModal })));

export const App: React.FC = () => {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<ActiveTab>("dashboard");
  const [duelInvite, setDuelInvite] = useState<DuelInvitation | null>(null);
  const [labsLaunch, setLabsLaunch] = useState<LabsLaunchIntent | null>(null);
  const [deckTargetId, setDeckTargetId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    const open = (urls: string[] | null) => {
      const invite = urls?.map(readDuelLink).find(Boolean);
      if (active && invite) {
        setDuelInvite(invite);
        setActiveTab("duels");
      }
    };
    void onOpenUrl(open).then((unlisten) => {
      if (active) stop = unlisten;
      else unlisten();
    }).catch(() => {});
    void getCurrent().then(open).catch(() => {});
    return () => { active = false; stop?.(); };
  }, []);
  const [dbInfo, setDbInfo] = useState<DatabaseInfo | null>(null);
  const [inventory, setInventory] = useState<InventoryItemDetail[]>([]);
  const [collections, setCollections] = useState<CollectionSummary[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [wishlist, setWishlist] = useState<WishlistItem[]>([]);
  const [wishlists, setWishlists] = useState<WishlistList[]>([]);
  const [wishlistCard, setWishlistCard] = useState<ScryfallSearchResult | null>(null);
  const [sets, setSets] = useState<ScryfallSet[]>([]);
  const [selectedSet, setSelectedSet] = useState<ScryfallSet | null>(null);
  const [isSetsLoading, setIsSetsLoading] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [errorNotification, setErrorNotification] = useState<string | null>(null);

  // Modals
  const [isAddCardModalOpen, setIsAddCardModalOpen] = useState(false);
  const [isScryfallModalOpen, setIsScryfallModalOpen] = useState(false);
  const [hasOpenedScryfall, setHasOpenedScryfall] = useState(false);
  const [isCreateCollectionModalOpen, setIsCreateCollectionModalOpen] = useState(false);
  const [isAiSetupOpen, setIsAiSetupOpen] = useState(false);
  const setsRequested = useRef(false);
  const inventoryHealRequested = useRef(false);

  const openScryfall = () => {
    setHasOpenedScryfall(true);
    setIsScryfallModalOpen(true);
  };

  const loadSets = useCallback(async (forceRefresh = false) => {
    try {
      setIsSetsLoading(true);
      const fetched = await api.getScryfallSets(forceRefresh);
      setSets(fetched);
    } catch (err) {
      setsRequested.current = false;
      console.error("Failed to load sets:", err);
    } finally {
      setIsSetsLoading(false);
    }
  }, []);

  const refreshInventory = useMemo(() => createRefreshTask(async () => {
    const [items, groups] = await Promise.all([api.getInventoryItems(), api.listCollections()]);
    setInventory(items); setCollections(groups);
    setDbInfo((previous) => previous ? { ...previous, inventory_count: items.length,
      total_card_quantity: items.reduce((total, item) => total + item.quantity, 0), collections_count: groups.length } : previous);
  }), []);
  const healInventory = useMemo(() => createRefreshTask(async () => {
    if (await api.healInventoryImages() > 0) await refreshInventory();
  }), [refreshInventory]);

  const loadAllData = useCallback(async () => {
    try {
      setIsLoading(true);
      setErrorNotification(null);
      const [info, inv, cols, locs, wish, lists] = await Promise.all([
        api.getDbInfo(),
        api.getInventoryItems(),
        api.listCollections(),
        api.listLocations(),
        api.getWishlist(),
        api.getWishlists(),
      ]);
      setDbInfo(info);
      setInventory(inv);
      setCollections(cols);
      setLocations(locs);
      setWishlist(wish);
      setWishlists(lists);

    } catch (err) {
      console.error("Failed to load application data:", err);
      setErrorNotification(String(err));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  useEffect(() => {
    if (activeTab === "sets" && !setsRequested.current) {
      setsRequested.current = true;
      void loadSets();
    }
    if (activeTab === "inventory" && !isLoading && !inventoryHealRequested.current) {
      inventoryHealRequested.current = true;
      void healInventory().catch(console.error);
    }
  }, [activeTab, isLoading, loadSets, healInventory]);

  // Inventory actions
  const handleAddCard = async (input: AddManualCardInput) => {
    await api.addManualCard(input);
    await loadAllData();
    void healInventory().catch(console.error);
  };

  const handleUpdateQuantity = async (id: string, delta: number) => {
    await api.updateInventoryQuantity(id, delta, false);
    await refreshInventory();
  };

  const handleDeleteItem = async (id: string) => {
    if (confirm(t("inventory.deleteCardConfirm"))) {
      await api.deleteInventoryItem(id);
      await loadAllData();
    }
  };

  const handleAssignToCollection = async (collectionId: string, inventoryItemId: string) => {
    await api.assignToCollection(collectionId, inventoryItemId);
    await refreshInventory();
  };

  const handleRemoveFromCollection = async (collectionId: string, inventoryItemId: string) => {
    await api.removeFromCollection(collectionId, inventoryItemId);
    await refreshInventory();
  };

  // Collection actions
  const handleCreateCollection = async (name: string, description?: string) => {
    await api.createCollection(name, description);
    await loadAllData();
  };

  const handleRenameCollection = async (id: string, name: string, description?: string) => {
    await api.renameCollection(id, name, description);
    await loadAllData();
  };

  const handleDeleteCollection = async (id: string) => {
    await api.deleteCollection(id);
    await loadAllData();
  };

  // Set & Wishlist actions
  const handleAddCardFromScryfall = async (input: AddScryfallCardInput) => {
    await api.addCardFromScryfall(input);
    await loadAllData();
  };

  const refreshWishlists = async () => {
    const [items, lists] = await Promise.all([api.getWishlist(), api.getWishlists()]);
    setWishlist(items);
    setWishlists(lists);
  };

  const handleUpdateWishlistQuantity = async (id: string, quantity: number, notes?: string) => {
    await api.updateWishlistItem(id, quantity, notes);
    const wish = await api.getWishlist();
    setWishlist(wish);
  };

  const handleDeleteWishlistItem = async (id: string) => {
    await api.deleteWishlistItem(id);
    const wish = await api.getWishlist();
    setWishlist(wish);
  };

  const handleMoveWishlistToInventory = async (
    wishlistId: string,
    input: AddScryfallCardInput
  ) => {
    await api.moveWishlistToInventory(wishlistId, input);
    await loadAllData();
  };

  return (
    <WishlistAction.Provider value={setWishlistCard}>
    <div className="manateca-shell min-h-screen bg-slate-950 text-slate-100 font-sans">
      <Navbar
        activeTab={activeTab}
        setActiveTab={(tab) => {
          if (tab === "sets" && activeTab !== "sets") {
            setSelectedSet(null);
          }
          if (tab === "decks") {
            setDeckTargetId(null);
          }
          setActiveTab(tab);
        }}
        dbInfo={dbInfo}
        onRefresh={loadAllData}
      />

      <div className="workspace-body">
      <main className="workspace-main" data-workspace={activeTab}>

        {errorNotification && (
          <div className="mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm flex items-center justify-between">
            <span>{errorNotification}</span>
            <button
              onClick={() => setErrorNotification(null)}
              className="text-xs text-rose-400 hover:text-rose-200 underline"
            >
              {t("common.dismiss")}
            </button>
          </div>
        )}

        {isLoading && !dbInfo ? (
          <div className="flex flex-col items-center justify-center py-20 text-slate-400">
            <div className="w-8 h-8 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin mb-3"></div>
            <p className="text-sm">{t("settings.connectingDb")}</p>
          </div>
        ) : (
          <ErrorBoundary fallbackTitle="Si è verificato un errore imprevisto nella scheda attiva">
            <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
            {activeTab === "dashboard" && (
              <Dashboard
                dbInfo={dbInfo}
                inventory={inventory}
                setActiveTab={setActiveTab}
                onOpenScryfallSearch={openScryfall}
                onOpenCreateCollection={() => {
                  setActiveTab("collections");
                  setIsCreateCollectionModalOpen(true);
                }}
              />
            )}

            {activeTab === "decks" && (
              <DeckPage
                inventory={inventory}
                initialDeckId={deckTargetId}
                onAnalyzeInGrimorio={(deck) => {
                  const cmd = deck.cards.find((c) => c.commander)?.name;
                  setLabsLaunch({
                    subtab: "grimorio",
                    mode: "deck",
                    deckId: deck.id,
                    deckName: deck.name,
                    commanderName: cmd,
                    nonce: Date.now(),
                  });
                  setActiveTab("labs");
                }}
              />
            )}
            {activeTab === "labs" && (
              <LabsPage
                launchIntent={labsLaunch}
                onNavigateToDecks={(deckId?: string) => {
                  setDeckTargetId(deckId ?? null);
                  setActiveTab("decks");
                }}
                onNavigateToWishlist={async () => {
                  try {
                    await refreshWishlists();
                  } catch {
                    // ignore background refresh error
                  }
                  setActiveTab("wishlist");
                }}
              />
            )}
            {activeTab === "assistant" && <AssistantPage onNavigate={setActiveTab} />}
            {activeTab === "duels" && <DuelsPage invite={duelInvite} onDecks={() => setActiveTab("decks")} />}

            {activeTab === "inventory" && (
              <InventoryPage
                inventory={inventory}
                collections={collections}
                locations={locations}
                onAddCard={handleAddCard}
                onOpenScryfallModal={openScryfall}
                onUpdateQuantity={handleUpdateQuantity}
                onDeleteItem={handleDeleteItem}
                onAssignToCollection={handleAssignToCollection}
                onRemoveFromCollection={handleRemoveFromCollection}
                isAddCardModalOpen={isAddCardModalOpen}
                setIsAddCardModalOpen={setIsAddCardModalOpen}
                onRefresh={loadAllData}
                transfer={<InventoryTransfer items={inventory} collections={collections} onRefresh={refreshInventory} />}
              />
            )}

            {activeTab === "scanner" && (
              <ScannerPage
                collections={collections}
                locations={locations}
                onCardAddedToInventory={() => { void refreshInventory().catch((error) => setErrorNotification(String(error))); }}
              />
            )}

            {activeTab === "sets" && !selectedSet && (
              <SetExplorerPage
                sets={sets}
                isLoading={isSetsLoading}
                onRefreshSets={() => loadSets(true)}
                onSelectSet={(s) => setSelectedSet(s)}
              />
            )}

            {activeTab === "sets" && selectedSet && (
              <SetDetailPage
                set={selectedSet}
                onBack={() => setSelectedSet(null)}
                onAddCardToInventory={handleAddCardFromScryfall}
                wishlistRevision={wishlist}
              />
            )}

            {activeTab === "wishlist" && (
              <WishlistPage
                wishlist={wishlist}
                wishlists={wishlists}
                onRefreshWishlists={refreshWishlists}
                onOpenCardSearch={openScryfall}
                locations={locations}
                collections={collections}
                onUpdateQuantity={handleUpdateWishlistQuantity}
                onDeleteItem={handleDeleteWishlistItem}
                onMoveToInventory={handleMoveWishlistToInventory}
                onOpenSettings={() => setActiveTab("settings")}
                onNavigateToSets={() => {
                  setSelectedSet(null);
                  setActiveTab("sets");
                }}
              />
            )}

            {activeTab === "collections" && (
              <CollectionsPage
                collections={collections}
                inventory={inventory}
                onCreateCollection={handleCreateCollection}
                onRenameCollection={handleRenameCollection}
                onDeleteCollection={handleDeleteCollection}
                onRemoveFromCollection={handleRemoveFromCollection}
                isCreateModalOpen={isCreateCollectionModalOpen}
                setIsCreateModalOpen={setIsCreateCollectionModalOpen}
                onRefresh={refreshInventory}
              />
            )}

            {(activeTab === "storage" || activeTab === "locations") && (
              <StoragePage />
            )}

            {activeTab === "settings" && (
              <SettingsPage
                dbInfo={dbInfo}
                onRefresh={loadAllData}
                onVerifyIntegrity={api.verifyIntegrity}
                onOpenAiSetup={() => setIsAiSetupOpen(true)}
              />
            )}
            </Suspense>
          </ErrorBoundary>
        )}
      </main>

      <Suspense fallback={<p role="status" className="fixed right-4 bottom-4 rounded-lg bg-slate-900 px-4 py-2">{t("common.loading")}</p>}>
      {hasOpenedScryfall && <ScryfallSearchModal
        isOpen={isScryfallModalOpen}
        onClose={() => setIsScryfallModalOpen(false)}
        collections={collections}
        locations={locations}
        onCardAdded={loadAllData}
      />}

      {isAiSetupOpen && <AiSetupWizardModal
        isOpen={isAiSetupOpen}
        onClose={() => setIsAiSetupOpen(false)}
        onSetupComplete={() => setIsAiSetupOpen(false)}
      />}
      </Suspense>
      {wishlistCard && <WishlistEntryModal card={wishlistCard} lists={wishlists}
        onClose={() => setWishlistCard(null)}
        onSaved={async () => {
          try { await refreshWishlists(); }
          catch (error) { setErrorNotification(String(error)); }
        }} />}

      <footer className="border-t border-slate-800/80 py-4 text-center text-xs text-slate-400">
        <p>{t("common.footerDisclaimer")}</p>
        <p className="mt-1 font-mono" data-build-marker>{import.meta.env.VITE_MANATECA_BUILD}</p>
      </footer>
      </div>
    </div>
    </WishlistAction.Provider>
  );
};
