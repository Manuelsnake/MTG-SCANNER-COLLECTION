import { WorkspaceHeading } from "../components/WorkspaceHeading";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  Boxes,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  FolderPlus,
  GalleryHorizontal,
  Globe,
  Grid,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { Modal } from "../components/Modal";
import { CardImage } from "../components/CardImage";
import { CardZoomModal } from "../components/CardZoomModal";
import { ChangePrintingModal } from "../components/ChangePrintingModal";
import { ImageZoomModal } from "../components/ImageZoomModal";
import { LibraryDetailModal } from "../components/LibraryDetailModal";
import { AdvancedSearchPanel } from "../components/search/AdvancedSearchPanel";
import { ActiveFilterChips } from "../components/search/ActiveFilterChips";
import { ScryfallCatalogView } from "../components/search/ScryfallCatalogView";
import {
  DEFAULT_SEARCH_FILTER_STATE,
  buildScryfallQuery,
  countActiveFilters,
  stateToInventoryFilter,
} from "../components/search/QueryBuilderSync";
import { api } from "../services/api";
import { useI18n } from "../i18n";
import type {
  AddManualCardInput,
  AddScryfallCardInput,
  CollectionSummary,
  InventoryItemDetail,
  Location,
  ScryfallSearchResult,
  SearchFilterState,
  StorageBoxSummary,
} from "../types";

export type CollectionViewMode = "grid" | "compact" | "list" | "gallery" | "library";
export type LibraryGroupBy = "none" | "set" | "color" | "type" | "rarity" | "price" | "date";
export type CollectionSortField =
  | "name"
  | "set"
  | "collector_number"
  | "released"
  | "rarity"
  | "color"
  | "price"
  | "usd"
  | "cmc"
  | "power"
  | "toughness"
  | "artist"
  | "edhrec"
  | "quantity"
  | "date";
export type SortDirection = "asc" | "desc";

const VIEW_MODE_STORAGE_KEY = "mtg_collection_view_mode";
const SORT_FIELD_STORAGE_KEY = "mtg_collection_sort_field";
const SORT_DIR_STORAGE_KEY = "mtg_collection_sort_direction";
const PAGE_SIZE_STORAGE_KEY = "mtg_collection_page_size";

interface InventoryPageProps {
  inventory: InventoryItemDetail[];
  collections: CollectionSummary[];
  locations: Location[];
  onAddCard: (input: AddManualCardInput) => Promise<void>;
  onOpenScryfallModal: () => void;
  onUpdateQuantity: (id: string, delta: number) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
  onAssignToCollection: (collectionId: string, inventoryItemId: string) => Promise<void>;
  onRemoveFromCollection: (collectionId: string, inventoryItemId: string) => Promise<void>;
  isAddCardModalOpen: boolean;
  setIsAddCardModalOpen: (open: boolean) => void;
  onRefresh?: () => Promise<void>;
  transfer?: React.ReactNode;
}

export const InventoryPage: React.FC<InventoryPageProps> = ({
  inventory,
  collections,
  locations,
  onAddCard,
  onOpenScryfallModal,
  onUpdateQuantity,
  onDeleteItem,
  onAssignToCollection,
  onRemoveFromCollection,
  isAddCardModalOpen,
  setIsAddCardModalOpen,
  onRefresh,
  transfer,
}) => {
  const { t, formatPrice, formatNumber, language: uiLanguage } = useI18n();

  const [search, setSearch] = useState("");
  const [selectedCollectionId, setSelectedCollectionId] = useState<string>("all");

  // Persistent display settings (localStorage)
  const [viewMode, setViewMode] = useState<CollectionViewMode>(() => {
    try {
      const saved = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      if (
        saved === "grid" ||
        saved === "compact" ||
        saved === "list" ||
        saved === "gallery" ||
        saved === "library"
      ) {
        return saved;
      }
    } catch {
      // ignore
    }
    return "grid";
  });

  const [sortField, setSortField] = useState<CollectionSortField>(() => {
    try {
      const saved = localStorage.getItem(
        SORT_FIELD_STORAGE_KEY
      ) as CollectionSortField;
      if (
        [
          "name",
          "set",
          "collector_number",
          "released",
          "rarity",
          "color",
          "price",
          "usd",
          "cmc",
          "power",
          "toughness",
          "artist",
          "edhrec",
          "quantity",
          "date",
        ].includes(saved)
      ) {
        return saved;
      }
    } catch {
      // ignore
    }
    return "name";
  });

  const [sortDirection, setSortDirection] = useState<SortDirection>(() => {
    try {
      const saved = localStorage.getItem(
        SORT_DIR_STORAGE_KEY
      ) as SortDirection;
      if (saved === "asc" || saved === "desc") return saved;
    } catch {
      // ignore
    }
    return "asc";
  });

  const [pageSize, setPageSize] = useState<number | "all">(() => {
    try {
      const saved = localStorage.getItem(PAGE_SIZE_STORAGE_KEY);
      if (saved === "all") return "all";
      if (saved) {
        const num = parseInt(saved, 10);
        if ([24, 48, 96].includes(num)) return num;
      }
    } catch {
      // ignore
    }
    return 48;
  });

  const [currentPage, setCurrentPage] = useState<number>(1);
  const galleryRef = useRef<HTMLDivElement>(null);

  const [zoomSnapshot, setZoomItem] = useState<InventoryItemDetail | null>(null);
  const [lightboxSnapshot, setLightboxItem] = useState<InventoryItemDetail | null>(null);
  const [printingItem, setPrintingItem] = useState<InventoryItemDetail | null>(null);
  const zoomItem = inventory.find((item) => item.id === zoomSnapshot?.id) ?? zoomSnapshot;
  const lightboxItem = inventory.find((item) => item.id === lightboxSnapshot?.id) ?? lightboxSnapshot;
  const [assigningItem, setAssigningItem] = useState<InventoryItemDetail | null>(null);
  const [libraryGroupBy, setLibraryGroupBy] = useState<LibraryGroupBy>("set");
  const [libraryDetailIndex, setLibraryDetailIndex] = useState<number | null>(null);

  // Advanced Search & Filter State
  const [filterState, setFilterState] = useState<SearchFilterState>(() => ({
    ...DEFAULT_SEARCH_FILTER_STATE,
    sortField: sortField,
    sortDirection: sortDirection,
  }));
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);
  const [scryfallResults, setScryfallResults] = useState<ScryfallSearchResult[]>([]);
  const [isScryfallSearching, setIsScryfallSearching] = useState(false);
  const [scryfallError, setScryfallError] = useState<string | null>(null);
  const [scryfallPage, setScryfallPage] = useState(1);
  const [scryfallHasMore, setScryfallHasMore] = useState(false);
  const [addingCardId, setAddingCardId] = useState<string | null>(null);
  const [addNotification, setAddNotification] = useState<string | null>(null);
  const [advancedInventoryResults, setAdvancedInventoryResults] = useState<InventoryItemDetail[] | null>(null);
  const [isAdvancedSearching, setIsAdvancedSearching] = useState(false);

  // Sync sort field/direction changes into filterState
  const handleSortFieldChangeWithState = (newField: CollectionSortField) => {
    handleSortFieldChange(newField);
    setFilterState((prev) => ({ ...prev, sortField: newField }));
  };

  const handleToggleSortDirectionWithState = () => {
    handleToggleSortDirection();
    setFilterState((prev) => ({
      ...prev,
      sortDirection: prev.sortDirection === "asc" ? "desc" : "asc",
    }));
  };

  const handleSearchInputChange = (val: string) => {
    setSearch(val);
    setFilterState((prev) => ({ ...prev, query: val }));
  };

  const handleClearAllFilters = () => {
    setFilterState((prev) => ({
      ...DEFAULT_SEARCH_FILTER_STATE,
      scope: prev.scope,
      sortField: prev.sortField,
      sortDirection: prev.sortDirection,
      viewMode: prev.viewMode,
    }));
    setSearch("");
  };

  // Owned count lookup for Scryfall cards
  const ownedCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of inventory) {
      if (item.scryfall_id) {
        map.set(item.scryfall_id, (map.get(item.scryfall_id) || 0) + item.quantity);
      }
    }
    return map;
  }, [inventory]);

  // Debounced search for local collection when scope is 'collection'
  useEffect(() => {
    if (filterState.scope !== "collection") return;

    const activeCount = countActiveFilters(filterState);
    const hasQuery = filterState.query.trim().length > 0;

    if (!hasQuery && activeCount === 0 && selectedCollectionId === "all") {
      setAdvancedInventoryResults(null);
      setIsAdvancedSearching(false);
      return;
    }
    let cancelled = false;
    setIsAdvancedSearching(true);
    const timer = setTimeout(async () => {
      try {
        const filterInput = stateToInventoryFilter(filterState);
        filterInput.collection_id = selectedCollectionId !== "all" ? selectedCollectionId : null;
        const res = await api.searchInventoryAdvanced(filterInput);
        if (!cancelled) setAdvancedInventoryResults(res);
      } catch (err) {
        console.error("Advanced inventory search failed:", err);
      } finally {
        if (!cancelled) setIsAdvancedSearching(false);
      }
    }, 280);

    return () => { cancelled = true; clearTimeout(timer); };
  }, [filterState, selectedCollectionId, inventory]);

  // Debounced search for Scryfall catalog when scope is 'scryfall'
  useEffect(() => {
    if (filterState.scope !== "scryfall") return;

    const q = buildScryfallQuery(filterState).trim();
    if (!q) {
      setScryfallResults([]);
      setScryfallError(null);
      return;
    }

    const timer = setTimeout(async () => {
      setIsScryfallSearching(true);
      setScryfallError(null);
      try {
        const orderMap: Record<string, string> = {
          name: "name",
          set: "set",
          collector_number: "set",
          released: "released",
          rarity: "rarity",
          color: "color",
          price: "eur",
          usd: "usd",
          cmc: "cmc",
          power: "power",
          toughness: "toughness",
          artist: "artist",
          edhrec: "edhrec",
        };
        const scryfallOrder = orderMap[filterState.sortField] || "name";
        const res = await api.scryfallSearch(
          q,
          scryfallPage,
          filterState.language !== "any" ? filterState.language : null,
          scryfallOrder,
          filterState.sortDirection
        );
        setScryfallResults(res);
        setScryfallHasMore(res.length >= 175);
      } catch (err: any) {
        setScryfallError(err?.message || String(err));
        setScryfallResults([]);
      } finally {
        setIsScryfallSearching(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [filterState, scryfallPage]);

  // 1-click addition of Scryfall card into local inventory
  const handleQuickAddScryfallCard = async (card: ScryfallSearchResult) => {
    setAddingCardId(card.scryfall_id);
    try {
      await api.addCardFromScryfall({
        scryfall_id: card.scryfall_id,
        oracle_id: card.oracle_id,
        card_name: card.name,
        printed_name: card.printed_name,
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
        card_faces: card.card_faces,
        quantity: 1,
        language: card.lang || "en",
        finish: card.finishes?.includes("nonfoil") ? "nonfoil" : "foil",
        condition: "NM",
        purchase_price: card.price_eur,
        currency: "EUR",
        location_id: null,
        notes: null,
        collection_ids: [],
      });
      if (card.scryfall_id && card.image_url) {
        api.getCardImage(card.scryfall_id, card.image_url, "normal").catch(() => {});
      }
      setAddNotification(`"${card.printed_name || card.name}" ${t("search.addedToCollection")}`);
      setTimeout(() => setAddNotification(null), 3000);
      if (onRefresh) {
        await onRefresh();
      }
    } catch (err) {
      console.error("Failed to add Scryfall card:", err);
    } finally {
      setAddingCardId(null);
    }
  };

  const handleChangePrinting = async (
    item: InventoryItemDetail,
    newPrinting: ScryfallSearchResult,
    replaceEntry = false,
  ) => {
    const input: AddScryfallCardInput = {
        scryfall_id: newPrinting.scryfall_id,
        oracle_id: newPrinting.oracle_id,
        card_name: newPrinting.name,
        printed_name: newPrinting.printed_name,
        set_code: newPrinting.set_code,
        collector_number: newPrinting.collector_number,
        set_name: newPrinting.set_name,
        release_date: newPrinting.released_at,
        rarity: newPrinting.rarity,
        mana_cost: newPrinting.mana_cost,
        type_line: newPrinting.type_line,
        image_url: newPrinting.image_url,
        image_small: newPrinting.image_small,
        image_art_crop: newPrinting.image_art_crop,
        card_faces: newPrinting.card_faces,
        quantity: replaceEntry ? item.quantity : 1,
        language: newPrinting.lang || item.language,
        finish: item.finish,
        condition: item.condition,
        purchase_price: newPrinting.price_eur,
        currency: item.currency,
        location_id: item.location_id,
        notes: item.notes,
        collection_ids: item.collection_ids,
    };
    if (replaceEntry) {
      if (item.scryfall_id === newPrinting.scryfall_id) return;
      if (newPrinting.finishes.length && !newPrinting.finishes.includes(item.finish)) {
        throw new Error(uiLanguage === "it" ? "Questa stampa non esiste nella finitura della voce in inventario." : "This printing is unavailable in the inventory entry’s finish.");
      }
      await api.changeInventoryPrinting(item.id, item.printing_id, input);
      await onRefresh?.();
      return;
    }
    try {
      await api.addCardFromScryfall(input);
      await onUpdateQuantity(item.id, -1);
    } catch (err) {
      console.error("Failed to change card printing:", err);
    }
  };

  // Preference persistence helpers
  const handleViewModeChange = (mode: CollectionViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
    } catch {
      // ignore
    }
  };

  const handleSortFieldChange = (field: CollectionSortField) => {
    setSortField(field);
    try {
      localStorage.setItem(SORT_FIELD_STORAGE_KEY, field);
    } catch {
      // ignore
    }
  };

  const handleToggleSortDirection = () => {
    const nextDir = sortDirection === "asc" ? "desc" : "asc";
    setSortDirection(nextDir);
    try {
      localStorage.setItem(SORT_DIR_STORAGE_KEY, nextDir);
    } catch {
      // ignore
    }
  };

  const handleSortColumnClick = (field: CollectionSortField) => {
    if (sortField === field) {
      handleToggleSortDirection();
    } else {
      setSortField(field);
      setSortDirection("asc");
      try {
        localStorage.setItem(SORT_FIELD_STORAGE_KEY, field);
        localStorage.setItem(SORT_DIR_STORAGE_KEY, "asc");
      } catch {
        // ignore
      }
    }
  };

  const handlePageSizeChange = (size: number | "all") => {
    setPageSize(size);
    setCurrentPage(1);
    try {
      localStorage.setItem(PAGE_SIZE_STORAGE_KEY, String(size));
    } catch {
      // ignore
    }
  };

  // Gallery horizontal scroll helper
  const scrollGallery = (direction: "left" | "right") => {
    if (galleryRef.current) {
      const scrollAmount = direction === "left" ? -340 : 340;
      galleryRef.current.scrollBy({ left: scrollAmount, behavior: "smooth" });
    }
  };

  const handleGalleryWheel = (e: React.WheelEvent) => {
    if (galleryRef.current && Math.abs(e.deltaY) > 0) {
      galleryRef.current.scrollLeft += e.deltaY;
    }
  };

  // Gallery keyboard navigation (ArrowLeft / ArrowRight)
  useEffect(() => {
    if (viewMode !== "gallery") return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;
      if (e.key === "ArrowLeft") {
        scrollGallery("left");
      } else if (e.key === "ArrowRight") {
        scrollGallery("right");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [viewMode]);

  // Form state for manual card adding
  const [cardName, setCardName] = useState("");
  const [setCode, setSetCode] = useState("");
  const [setName, setSetName] = useState("");
  const [collectorNumber, setCollectorNumber] = useState("");
  const [quantity, setQuantity] = useState<number>(1);
  const [language, setLanguage] = useState("en");
  const [finish, setFinish] = useState("nonfoil");
  const [condition, setCondition] = useState("NM");
  const [priceInput, setPriceInput] = useState("");
  const [locationId, setLocationId] = useState("");
  const [notes, setNotes] = useState("");
  const [formError, setFormError] = useState("");

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");

    if (!cardName.trim()) {
      setFormError(t("inventory.cardNameReq"));
      return;
    }
    if (!setCode.trim()) {
      setFormError(t("inventory.setCodeReq"));
      return;
    }
    if (!collectorNumber.trim()) {
      setFormError(t("inventory.collectorNumberReq"));
      return;
    }
    if (quantity <= 0) {
      setFormError(t("inventory.quantityMin"));
      return;
    }

    let purchasePrice: number | null = null;
    if (priceInput.trim()) {
      const parsed = parseFloat(priceInput.replace(",", "."));
      if (!isNaN(parsed) && parsed >= 0) {
        purchasePrice = Math.round(parsed * 100);
      }
    }

    try {
      await onAddCard({
        card_name: cardName.trim(),
        set_code: setCode.trim().toUpperCase(),
        set_name: setName.trim() || setCode.trim().toUpperCase(),
        collector_number: collectorNumber.trim(),
        quantity,
        language,
        finish,
        condition,
        purchase_price: purchasePrice,
        currency: "EUR",
        location_id: locationId || null,
        notes: notes.trim() || null,
      });

      // Reset form
      setCardName("");
      setSetCode("");
      setSetName("");
      setCollectorNumber("");
      setQuantity(1);
      setLanguage("en");
      setFinish("nonfoil");
      setCondition("NM");
      setPriceInput("");
      setLocationId("");
      setNotes("");
      setIsAddCardModalOpen(false);
    } catch (err: unknown) {
      setFormError(String(err));
    }
  };

  // Multi-selection state & Bulk Storage Move
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(new Set());
  const [isBulkStorageModalOpen, setIsBulkStorageModalOpen] = useState(false);
  const [bulkSourceBoxId, setBulkSourceBoxId] = useState<string>("unassigned");
  const [bulkTargetBoxId, setBulkTargetBoxId] = useState<string>("");
  const [storageBoxes, setStorageBoxes] = useState<StorageBoxSummary[]>([]);
  const [sourceAvailableMap, setSourceAvailableMap] = useState<Record<string, number>>({});
  const [customQuantities, setCustomQuantities] = useState<Record<string, number>>({});
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkNotification, setBulkNotification] = useState<string | null>(null);
  const [selectionAction, setSelectionAction] = useState<"collection" | "delete" | null>(null);
  const [selectionRows, setSelectionRows] = useState<InventoryItemDetail[]>([]);
  const [collectionAction, setCollectionAction] = useState<"add" | "move" | "remove">("add");
  const [targetCollection, setTargetCollection] = useState("");
  const [selectionBusy, setSelectionBusy] = useState(false);
  const selectionBusyRef = useRef(false);
  const [selectionProgress, setSelectionProgress] = useState(0);
  const [selectionError, setSelectionError] = useState("");
  const selectionScope = JSON.stringify([selectedCollectionId, { ...filterState, sortField: undefined, sortDirection: undefined }]);
  useEffect(() => { setSelectedItemIds(new Set()); }, [selectionScope]);
  useEffect(() => {
    const available = new Set(inventory.map((item) => item.id));
    setSelectedItemIds((previous) => new Set([...previous].filter((id) => available.has(id))));
  }, [inventory]);
  const openSelectionAction = (action: "collection" | "delete") => {
    const rows = inventory.filter((item) => selectedItemIds.has(item.id));
    if (!rows.length) return;
    setSelectionRows(rows); setSelectionError(""); setSelectionProgress(0);
    setCollectionAction("add"); setTargetCollection(""); setSelectionAction(action);
  };
  const applySelectionAction = async () => {
    if (selectionBusyRef.current || !selectionAction || !selectionRows.length) return;
    if (selectionAction === "collection" && collectionAction !== "remove" && !targetCollection) { setSelectionError("Scegli una collezione di destinazione."); return; }
    if (selectionAction === "collection" && collectionAction === "move" && targetCollection === selectedCollectionId) { setSelectionError("Scegli una collezione diversa da quella di origine."); return; }
    selectionBusyRef.current = true; setSelectionBusy(true); setSelectionError("");
    const completed = new Set<string>(); const failures: string[] = [];
    let lastUpdate = 0;
    try {
      for (let index = 0; index < selectionRows.length; index++) {
        const item = selectionRows[index];
        try {
          if (selectionAction === "delete") await api.deleteInventoryItem(item.id);
          else {
            if (collectionAction !== "remove") await api.assignToCollection(targetCollection, item.id);
            if (collectionAction !== "add" && selectedCollectionId !== "all") await api.removeFromCollection(selectedCollectionId, item.id);
          }
          completed.add(item.id);
        } catch (error) { failures.push(`${item.printed_name || item.card_name}: ${String(error)}`); }
        if (performance.now() - lastUpdate > 100 || index === selectionRows.length - 1) { setSelectionProgress(index + 1); lastUpdate = performance.now(); }
      }
      setSelectedItemIds((previous) => new Set([...previous].filter((id) => !completed.has(id))));
      setSelectionRows((previous) => previous.filter((item) => !completed.has(item.id)));
      setBulkNotification(`${completed.size} voci aggiornate.${failures.length ? ` ${failures.length} non riuscite restano selezionate.` : ""}`);
      if (failures.length) setSelectionError(failures.slice(0, 5).join(" · "));
      else setSelectionAction(null);
      if (onRefresh) await onRefresh();
    } catch (error) { setSelectionError(String(error)); }
    finally { selectionBusyRef.current = false; setSelectionBusy(false); }
  };

  const toggleSelectItem = (id: string) => {
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const clearSelection = () => {
    setSelectedItemIds(new Set());
  };

  const loadSourceAvailability = async (sourceId: string, itemIds: string[]) => {
    try {
      const availMap: Record<string, number> = {};
      if (sourceId === "unassigned") {
        const unassigned = await api.getUnassignedCards();
        const unassignedLookup = new Map(unassigned.map((u) => [u.inventory_item_id, u.unassigned_quantity]));
        for (const id of itemIds) {
          availMap[id] = unassignedLookup.get(id) || 0;
        }
      } else {
        const boxContents = await api.getBoxContents(sourceId);
        const boxLookup = new Map(boxContents.map((c) => [c.inventory_item_id, c.allocated_quantity]));
        for (const id of itemIds) {
          availMap[id] = boxLookup.get(id) || 0;
        }
      }
      setSourceAvailableMap(availMap);

      setCustomQuantities((prev) => {
        const next: Record<string, number> = {};
        for (const id of itemIds) {
          const avail = availMap[id] || 0;
          next[id] = avail > 0 ? (prev[id] !== undefined && prev[id] <= avail && prev[id] > 0 ? prev[id] : avail) : 0;
        }
        return next;
      });
    } catch (err) {
      console.error("Failed to load source availability:", err);
    }
  };

  const openBulkStorageModal = async () => {
    try {
      setBulkError(null);
      const boxes = await api.getStorageBoxes();
      setStorageBoxes(boxes);
      const defaultTarget = boxes.length > 0 ? boxes[0].id : "unassigned";
      setBulkSourceBoxId("unassigned");
      setBulkTargetBoxId(defaultTarget);
      await loadSourceAvailability("unassigned", Array.from(selectedItemIds));
    } catch (err) {
      console.error("Failed to load boxes for bulk move:", err);
    }
    setIsBulkStorageModalOpen(true);
  };

  const handleSourceBoxChange = async (newSourceId: string) => {
    setBulkSourceBoxId(newSourceId);
    setBulkError(null);
    await loadSourceAvailability(newSourceId, Array.from(selectedItemIds));
  };

  const handleSetAllCopies = () => {
    const next: Record<string, number> = {};
    for (const id of selectedItemIds) {
      next[id] = sourceAvailableMap[id] || 0;
    }
    setCustomQuantities(next);
  };

  const handleSetOnePerCard = () => {
    const next: Record<string, number> = {};
    for (const id of selectedItemIds) {
      const avail = sourceAvailableMap[id] || 0;
      next[id] = avail > 0 ? 1 : 0;
    }
    setCustomQuantities(next);
  };

  const handleResetQuantities = () => {
    const next: Record<string, number> = {};
    for (const id of selectedItemIds) {
      next[id] = 0;
    }
    setCustomQuantities(next);
  };

  const handleExecuteBulkStorage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedItemIds.size === 0) return;
    setBulkError(null);

    if (bulkSourceBoxId === bulkTargetBoxId) {
      setBulkError("L'origine e la destinazione non possono coincidere. Scegli contenitori differenti.");
      return;
    }

    const itemsToMove: { inventory_item_id: string; quantity: number }[] = [];
    for (const id of selectedItemIds) {
      const qty = customQuantities[id] || 0;
      if (qty > 0) {
        itemsToMove.push({ inventory_item_id: id, quantity: qty });
      }
    }

    if (itemsToMove.length === 0) {
      setBulkError("Nessuna copia selezionata da spostare (quantità = 0 per tutte le carte selezionate).");
      return;
    }

    try {
      setBulkLoading(true);
      const fromBoxId = bulkSourceBoxId === "unassigned" ? null : bulkSourceBoxId;
      const toBoxId = bulkTargetBoxId === "unassigned" ? null : bulkTargetBoxId;

      await api.bulkMoveStorage({
        inventory_item_ids: itemsToMove.map((i) => i.inventory_item_id),
        from_box_id: fromBoxId,
        to_box_id: toBoxId,
        all_copies: false,
        quantity_per_card: null,
        item_quantities: itemsToMove,
      });

      setIsBulkStorageModalOpen(false);
      setSelectedItemIds(new Set());
      setBulkNotification(t("inventory.bulkStorageAssigned"));
      setTimeout(() => setBulkNotification(null), 3000);
      if (onRefresh) {
        await onRefresh();
      }
    } catch (err: any) {
      console.error("Bulk storage move failed:", err);
      setBulkError(err?.message || String(err));
    } finally {
      setBulkLoading(false);
    }
  };

  // Filter inventory items
  const filteredItems = useMemo(() => {
    return inventory.filter((item) => {
      const q = search.toLowerCase().trim();
      const matchesSearch =
        q === "" ||
        item.card_name.toLowerCase().includes(q) ||
        (item.printed_name && item.printed_name.toLowerCase().includes(q)) ||
        item.set_code.toLowerCase().includes(q) ||
        item.collector_number.toLowerCase().includes(q) ||
        (item.location_name && item.location_name.toLowerCase().includes(q)) ||
        (item.notes && item.notes.toLowerCase().includes(q));

      const matchesCollection =
        selectedCollectionId === "all" ||
        item.collection_ids.includes(selectedCollectionId);

      return matchesSearch && matchesCollection;
    });
  }, [inventory, search, selectedCollectionId]);

  // Sort filtered items
  const sortedAndFilteredItems = useMemo(() => {
    const items = [...filteredItems];
    items.sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case "name": {
          const nameA = (a.printed_name || a.card_name).toLowerCase();
          const nameB = (b.printed_name || b.card_name).toLowerCase();
          cmp = nameA.localeCompare(nameB);
          break;
        }
        case "set": {
          const setCmp = a.set_code.localeCompare(b.set_code);
          if (setCmp !== 0) {
            cmp = setCmp;
          } else {
            const numA = parseInt(a.collector_number, 10);
            const numB = parseInt(b.collector_number, 10);
            if (!isNaN(numA) && !isNaN(numB)) {
              cmp = numA - numB;
            } else {
              cmp = a.collector_number.localeCompare(b.collector_number);
            }
          }
          break;
        }
        case "collector_number": {
          const numA = parseInt(a.collector_number, 10);
          const numB = parseInt(b.collector_number, 10);
          if (!isNaN(numA) && !isNaN(numB)) {
            cmp = numA - numB;
          } else {
            cmp = a.collector_number.localeCompare(b.collector_number);
          }
          break;
        }
        case "price": {
          const priceA = a.price_eur ?? -1;
          const priceB = b.price_eur ?? -1;
          cmp = priceA - priceB;
          break;
        }
        case "quantity": {
          cmp = a.quantity - b.quantity;
          break;
        }
        case "date": {
          const dateA = a.acquisition_date || a.created_at || "";
          const dateB = b.acquisition_date || b.created_at || "";
          cmp = dateA.localeCompare(dateB);
          break;
        }
        default:
          cmp = 0;
      }
      return sortDirection === "asc" ? cmp : -cmp;
    });
    return items;
  }, [filteredItems, sortField, sortDirection]);

  // Items to display: either from backend advanced search or fallback to local sortedAndFilteredItems
  const itemsToDisplay = useMemo(() => {
    if (advancedInventoryResults !== null) {
      return advancedInventoryResults;
    }
    return sortedAndFilteredItems;
  }, [advancedInventoryResults, sortedAndFilteredItems]);

  // Aggregate statistics
  const totalPhysicalCopies = useMemo(
    () => itemsToDisplay.reduce((acc, item) => acc + item.quantity, 0),
    [itemsToDisplay]
  );

  const valuation = useMemo(() => itemsToDisplay.reduce((total, item) => {
    if (item.price_eur != null) {
      total.eur.cents += item.price_eur * item.quantity;
      total.eur.priced += item.quantity;
    }
    if (item.price_usd != null) {
      total.usd.cents += item.price_usd * item.quantity;
      total.usd.priced += item.quantity;
    }
    return total;
  }, { eur: { cents: 0, priced: 0 }, usd: { cents: 0, priced: 0 } }), [itemsToDisplay]);
  const marketTotals = [
    { currency: "EUR", price: formatPrice(valuation.eur.priced ? valuation.eur.cents : null), priced: valuation.eur.priced },
    { currency: "USD", price: valuation.usd.priced
      ? new Intl.NumberFormat(uiLanguage === "it" ? "it-IT" : "en-US", { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol" }).format(valuation.usd.cents / 100)
      : "—", priced: valuation.usd.priced },
  ];
  const [refreshingPrices, setRefreshingPrices] = useState(false);
  const [priceMessage, setPriceMessage] = useState("");
  const priceRefreshBusy = useRef(false);
  const priceRefresh = async () => {
    if (priceRefreshBusy.current) return;
    priceRefreshBusy.current = true;
    setRefreshingPrices(true);
    setPriceMessage("");
    try {
      try { sessionStorage.setItem("manateca:prices-refreshed", "1"); } catch { /* Use the current page state. */ }
      await api.refreshInventoryPrices();
      await onRefresh?.();
    } catch (error) {
      setPriceMessage(uiLanguage === "it" ? "Aggiornamento prezzi non riuscito. " + String(error) : "Price update failed. " + String(error));
    } finally {
      priceRefreshBusy.current = false;
      setRefreshingPrices(false);
    }
  };
  useEffect(() => {
    if (!inventory.some((item) => (item.price_eur == null || item.price_usd == null) && item.scryfall_id) || !navigator.onLine) return;
    try { if (sessionStorage.getItem("manateca:prices-refreshed")) return; } catch { return; }
    void priceRefresh();
  }, [inventory]);

  // Pagination calculation for high performance with large collections
  const totalItems = itemsToDisplay.length;
  const totalPages = useMemo(() => {
    if (pageSize === "all" || pageSize <= 0) return 1;
    return Math.max(1, Math.ceil(totalItems / pageSize));
  }, [totalItems, pageSize]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(1);
    }
  }, [totalPages, currentPage]);

  const pagedItems = useMemo(() => {
    if (viewMode === "gallery" || pageSize === "all") {
      return itemsToDisplay;
    }
    const start = (currentPage - 1) * pageSize;
    return itemsToDisplay.slice(start, start + pageSize);
  }, [itemsToDisplay, currentPage, pageSize, viewMode]);

  const libraryGroups = useMemo(() => {
    const sourceItems = pagedItems;
    if (libraryGroupBy === "none") {
      return [{ key: "all", title: t("inventory.groupNone"), items: sourceItems }];
    }

    const groupsMap = new Map<string, InventoryItemDetail[]>();

    sourceItems.forEach((item) => {
      let key = "Other";
      if (libraryGroupBy === "set") {
        key = item.set_name
          ? `${item.set_name} (${item.set_code.toUpperCase()})`
          : item.set_code.toUpperCase();
      } else if (libraryGroupBy === "color") {
        const mc = item.mana_cost || "";
        if (mc.includes("{W}")) key = "Bianco (White)";
        else if (mc.includes("{U}")) key = "Blu (Blue)";
        else if (mc.includes("{B}")) key = "Nero (Black)";
        else if (mc.includes("{R}")) key = "Rosso (Red)";
        else if (mc.includes("{G}")) key = "Verde (Green)";
        else key = "Incolore / Artefatti (Colorless)";
      } else if (libraryGroupBy === "rarity") {
        key = item.rarity
          ? item.rarity.charAt(0).toUpperCase() + item.rarity.slice(1)
          : "Common";
      } else if (libraryGroupBy === "price") {
        const p = (item.price_eur ?? 0) / 100;
        if (item.price_eur == null) key = "Senza quotazione EUR";
        else if (p >= 20) key = "Valore Alto (≥ €20.00)";
        else if (p >= 5) key = "Valore Medio (€5.00 - €20.00)";
        else if (p >= 1) key = "Valore Basso (€1.00 - €5.00)";
        else key = "Economiche (< €1.00)";
      } else if (libraryGroupBy === "date") {
        key = item.acquisition_date
          ? item.acquisition_date.substring(0, 7)
          : "Data non specificata";
      }

      if (!groupsMap.has(key)) {
        groupsMap.set(key, []);
      }
      groupsMap.get(key)!.push(item);
    });

    return Array.from(groupsMap.entries()).map(([key, items]) => ({
      key,
      title: key,
      items,
    }));
  }, [pagedItems, libraryGroupBy, t]);

  const startIndex =
    typeof pageSize === "number" ? (currentPage - 1) * pageSize : 0;
  const endIndex =
    typeof pageSize === "number"
      ? Math.min(startIndex + pageSize, totalItems)
      : totalItems;

  const activeFilterCount = countActiveFilters(filterState);

  return (
    <div className="space-y-5">
      <WorkspaceHeading chapter={uiLanguage === "it" ? "Catalogazione" : "Cataloging"}
        title={t("nav.inventory")} description={uiLanguage === "it" ? "Stampe, copie e valore della tua raccolta." : "Printings, copies and the value of your collection."}
        icon={<Boxes />} actions={<>
          <button type="button" className="workspace-button" onClick={() => setIsAddCardModalOpen(true)} title={t("inventory.advancedManualEntry")}><Plus size={16} />{uiLanguage === "it" ? "Inserisci a mano" : "Enter manually"}</button>
          <button type="button" className="workspace-button is-primary" onClick={onOpenScryfallModal}><Search size={16} />{t("inventory.searchScryfall")}</button>
        </>} />
      {/* Summary Header & Stats */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-4 workspace-panel">
        <div className="flex flex-wrap items-center gap-6">
          <div>
            <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block">
              {t("inventory.uniqueCards")}
            </span>
            <span className="text-xl font-bold text-slate-100">
              {formatNumber(itemsToDisplay.length)}
            </span>
          </div>

          <div className="border-l border-slate-800 pl-6">
            <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block">
              {t("inventory.totalCopies")}
            </span>
            <span className="text-xl font-bold text-indigo-400">
              {formatNumber(totalPhysicalCopies)}
            </span>
          </div>

          <div className="border-l border-slate-800 pl-6">
            <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block">
              {uiLanguage === "it" ? "Valore di mercato stimato" : "Estimated market value"}
            </span>
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              {marketTotals.map(({ currency, price, priced }) => (
                <div key={currency}>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-xl font-bold text-emerald-400 font-mono">{price}</span>
                    <span className="text-[10px] font-semibold text-slate-400">{currency}</span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {formatNumber(priced)} {uiLanguage === "it" ? "copie quotate" : "priced copies"}
                    {priced < totalPhysicalCopies && ` · ${formatNumber(totalPhysicalCopies - priced)} ${uiLanguage === "it" ? "senza prezzo" : "without price"}`}
                  </p>
                </div>
              ))}
            </div>
            <button type="button" disabled={refreshingPrices || !inventory.length} onClick={() => void priceRefresh()} className="text-xs font-semibold text-indigo-300 hover:underline disabled:opacity-50">
              {refreshingPrices ? (uiLanguage === "it" ? "Aggiornamento prezzi…" : "Updating prices…") : (uiLanguage === "it" ? "Aggiorna prezzi Scryfall" : "Refresh Scryfall prices")}
            </button>
            {priceMessage && <p role="alert" className="max-w-sm text-xs text-amber-300">{priceMessage}</p>}
          </div>
        </div>


      </div>

      {transfer}
      <div className="workspace-toolbar flex flex-wrap items-center justify-between gap-2">
        {/* Scope Switcher Tabs */}
        <div className="mana-segmented">
          <button
            type="button"
            onClick={() => setFilterState((prev) => ({ ...prev, scope: "collection" }))}
            className={filterState.scope === "collection" ? "is-active" : ""}
          >
            <Boxes className="w-4 h-4" />
            <span>{t("search.scopeCollection")}</span>
            <span className="px-1.5 py-0.2 rounded-full bg-white/20 text-[10px] text-white font-mono tabular-nums">
              {inventory.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFilterState((prev) => ({ ...prev, scope: "scryfall" }))}
            className={filterState.scope === "scryfall" ? "is-active" : ""}
          >
            <Globe className="w-4 h-4" />
            <span>{t("search.scopeScryfall")}</span>
          </button>
        </div>

        {/* View Mode Switcher (4 Custom Display Modes with Persistence) */}
        <div className="mana-segmented" role="group" aria-label={uiLanguage === "it" ? "Disposizione carte" : "Card layout"}>
          <button
            onClick={() => handleViewModeChange("grid")}
            className={viewMode === "grid" ? "is-active" : ""}
            title={t("inventory.viewGrid")} aria-label={t("inventory.viewGrid")} aria-pressed={viewMode === "grid"}
          >
            <LayoutGrid className="w-4 h-4" />
          </button>

          <button
            onClick={() => handleViewModeChange("compact")}
            className={viewMode === "compact" ? "is-active" : ""}
            title={t("inventory.viewCompact")} aria-label={t("inventory.viewCompact")} aria-pressed={viewMode === "compact"}
          >
            <Grid className="w-4 h-4" />
          </button>

          <button
            onClick={() => handleViewModeChange("list")}
            className={viewMode === "list" ? "is-active" : ""}
            title={t("inventory.viewList")} aria-label={t("inventory.viewList")} aria-pressed={viewMode === "list"}
          >
            <List className="w-4 h-4" />
          </button>

          <button
            onClick={() => handleViewModeChange("gallery")}
            className={viewMode === "gallery" ? "is-active" : ""}
            title={t("inventory.viewGallery")} aria-label={t("inventory.viewGallery")} aria-pressed={viewMode === "gallery"}
          >
            <GalleryHorizontal className="w-4 h-4" />
          </button>

          <button
            onClick={() => handleViewModeChange("library")}
            className={viewMode === "library" ? "is-active" : ""}
            title={t("inventory.viewLibrary")} aria-label={t("inventory.viewLibrary")} aria-pressed={viewMode === "library"}
          >
            <BookOpen className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 2. Unified Search Bar, Advanced Filter Toggle, Collection & Sort Controls */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2.5">
        {/* Main Search Input */}
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder={
              filterState.scope === "collection"
                ? t("inventory.searchPlaceholder")
                : 'Search Scryfall... e.g. t:creature c:wu mv<=3 o:"draw a card"'
            }
            value={search}
            onChange={(e) => handleSearchInputChange(e.target.value)}
            className="w-full pl-9 pr-8 py-2 bg-slate-900 border border-slate-700/80 rounded-lg text-sm text-slate-100 placeholder-slate-400 focus:outline-hidden focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 shadow-inner"
          />
          {search && (
            <button
              onClick={() => handleSearchInputChange("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-200 rounded cursor-pointer"
              title={t("inventory.clearSearch")}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Filters Toggle Button */}
        <button
          type="button"
          onClick={() => setIsAdvancedOpen((prev) => !prev)}
          className={`px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 border transition-all cursor-pointer ${
            isAdvancedOpen || activeFilterCount > 0
              ? "bg-indigo-600/20 text-indigo-300 border-indigo-500/80 shadow-sm"
              : "bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-600"
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>{t("search.advancedFilters")}</span>
          {activeFilterCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-indigo-600 text-white text-[10px] font-bold">
              {activeFilterCount}
            </span>
          )}
        </button>

        {/* Collection Dropdown (Collection scope only) */}
        {filterState.scope === "collection" && (
          <select
            value={selectedCollectionId}
            onChange={(e) => setSelectedCollectionId(e.target.value)}
            className="px-3 py-2 bg-slate-900 border border-slate-700/80 rounded-lg text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500 cursor-pointer"
          >
            <option value="all">
              {t("inventory.allCollections", { count: inventory.length })}
            </option>
            {collections.map((col) => (
              <option key={col.id} value={col.id}>
                {col.name} ({col.total_quantity})
              </option>
            ))}
          </select>
        )}

        {/* Comprehensive Sorting Dropdown */}
        <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700/80 rounded-lg px-2.5 py-1.5 shadow-inner">
          <span className="text-xs text-slate-400 font-medium">{t("inventory.sortBy")}:</span>
          <select
            value={filterState.sortField}
            onChange={(e) =>
              handleSortFieldChangeWithState(e.target.value as CollectionSortField)
            }
            className="bg-transparent text-xs text-slate-200 focus:outline-hidden cursor-pointer"
          >
            <option value="name" className="bg-slate-900">{t("search.sortName")}</option>
            <option value="set" className="bg-slate-900">{t("search.sortSet")}</option>
            <option value="collector_number" className="bg-slate-900">{t("search.sortCollectorNumber")}</option>
            <option value="released" className="bg-slate-900">{t("search.sortReleaseDate")}</option>
            <option value="rarity" className="bg-slate-900">{t("search.sortRarity")}</option>
            <option value="color" className="bg-slate-900">{t("search.sortColor")}</option>
            <option value="price" className="bg-slate-900">{t("search.sortPriceEur")}</option>
            <option value="usd" className="bg-slate-900">{t("search.sortPriceUsd")}</option>
            <option value="cmc" className="bg-slate-900">{t("search.sortCmc")}</option>
            <option value="power" className="bg-slate-900">{t("search.sortPower")}</option>
            <option value="toughness" className="bg-slate-900">{t("search.sortToughness")}</option>
            <option value="artist" className="bg-slate-900">{t("search.sortArtist")}</option>
            <option value="edhrec" className="bg-slate-900">{t("search.sortEdhrec")}</option>
            {filterState.scope === "collection" && (
              <>
                <option value="quantity" className="bg-slate-900">{t("search.sortQuantity")}</option>
                <option value="date" className="bg-slate-900">{t("search.sortDateAdded")}</option>
              </>
            )}
          </select>
          <button
            onClick={handleToggleSortDirectionWithState}
            className="p-1 rounded text-slate-400 hover:text-indigo-400 hover:bg-slate-800 transition-colors cursor-pointer"
            title={
              filterState.sortDirection === "asc"
                ? t("inventory.sortAscending")
                : t("inventory.sortDescending")
            }
          >
            {filterState.sortDirection === "asc" ? (
              <ArrowUp className="w-3.5 h-3.5 text-indigo-400" />
            ) : (
              <ArrowDown className="w-3.5 h-3.5 text-indigo-400" />
            )}
          </button>
        </div>
      </div>

      {/* 3. Active Filter Chips Bar */}
      <ActiveFilterChips
        filterState={filterState}
        onChange={setFilterState}
        onClearAll={handleClearAllFilters}
        activeCount={activeFilterCount}
      />

      {/* 4. Collapsible Advanced Filters Panel */}
      <AdvancedSearchPanel
        isOpen={isAdvancedOpen}
        onToggle={() => setIsAdvancedOpen((prev) => !prev)}
        filterState={filterState}
        onChange={setFilterState}
        onClearAll={handleClearAllFilters}
      />

      {/* Notifications */}
      {addNotification && (
        <div className="p-3 bg-emerald-950/70 border border-emerald-700 text-emerald-200 text-xs rounded-xl flex items-center justify-between shadow-md animate-in fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>{addNotification}</span>
          </div>
          <button onClick={() => setAddNotification(null)} className="text-emerald-400 hover:text-emerald-200 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {bulkNotification && (
        <div className="p-3 bg-emerald-950/60 border border-emerald-800 text-emerald-300 text-xs rounded-xl flex items-center justify-between animate-in fade-in">
          <span>{bulkNotification}</span>
          <button onClick={() => setBulkNotification(null)} className="text-emerald-400 hover:text-emerald-200 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 5. Main View Area (Scope: Scryfall Catalog vs Local Collection) */}
      {filterState.scope === "collection" && <div data-inventory-selection className="sticky top-2 z-30 flex flex-wrap items-center gap-2 rounded-xl border border-indigo-500/30 bg-slate-900/95 p-3 shadow-lg backdrop-blur">
        <button type="button" className="rounded-lg border border-slate-600 px-3 py-2 text-xs hover:bg-slate-800 disabled:opacity-40" disabled={isAdvancedSearching || selectionBusy || !pagedItems.length} onClick={() => setSelectedItemIds((previous) => new Set([...previous,...pagedItems.map((item) => item.id)]))}>Seleziona pagina ({pagedItems.length})</button>
        <button type="button" className="rounded-lg border border-slate-600 px-3 py-2 text-xs hover:bg-slate-800 disabled:opacity-40" disabled={isAdvancedSearching || selectionBusy || !itemsToDisplay.length} onClick={() => setSelectedItemIds(new Set(itemsToDisplay.map((item) => item.id)))}>Seleziona tutti i risultati ({itemsToDisplay.length})</button>
        <span className="mr-auto text-xs text-indigo-200">{selectedItemIds.size} voci selezionate · {inventory.filter((item) => selectedItemIds.has(item.id)).reduce((total,item) => total+item.quantity,0)} copie</span>
        <button type="button" className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold disabled:opacity-40" disabled={!selectedItemIds.size || selectionBusy} onClick={() => openSelectionAction("collection")}>Collezione…</button>
        <button type="button" className="rounded-lg border border-slate-600 px-3 py-2 text-xs disabled:opacity-40" disabled={!selectedItemIds.size || selectionBusy} onClick={openBulkStorageModal}>Sposta in contenitore…</button>
        <button type="button" className="rounded-lg border border-rose-500/40 px-3 py-2 text-xs text-rose-300 disabled:opacity-40" disabled={!selectedItemIds.size || selectionBusy} onClick={() => openSelectionAction("delete")}>Elimina selezionate</button>
        <button type="button" className="px-2 py-2 text-xs text-slate-400 disabled:opacity-40" disabled={!selectedItemIds.size || selectionBusy} onClick={clearSelection}>Deseleziona</button>
      </div>}
      {filterState.scope === "scryfall" ? (
        <ScryfallCatalogView
          results={scryfallResults}
          isLoading={isScryfallSearching}
          error={scryfallError}
          viewMode={viewMode}
          ownedCountMap={ownedCountMap}
          onAddCard={handleQuickAddScryfallCard}
          addingCardId={addingCardId}
          page={scryfallPage}
          onPageChange={setScryfallPage}
          hasMore={scryfallHasMore}
          onZoomCard={(card) => {
            setLightboxItem({
              id: card.scryfall_id,
              printing_id: card.scryfall_id,
              card_id: card.oracle_id || card.scryfall_id,
              scryfall_id: card.scryfall_id,
              card_name: card.name,
              printed_name: card.printed_name,
              set_code: card.set_code,
              collector_number: card.collector_number,
              set_name: card.set_name,
              rarity: card.rarity,
              mana_cost: card.mana_cost,
              image_url: card.image_url,
              image_small: card.image_small,
              image_art_crop: card.image_art_crop,
              quantity: 0,
              language: card.lang || "en",
              finish: "nonfoil",
              condition: "NM",
              acquisition_date: null,
              purchase_price: card.price_eur,
              currency: "EUR",
              location_id: null,
              location_name: null,
              notes: null,
              collection_ids: [],
              created_at: "",
              updated_at: "",
            });
          }}
        />
      ) : isAdvancedSearching ? (
        <div className="bg-slate-900 border border-slate-800 rounded-xl py-20 text-center shadow-xs flex flex-col items-center justify-center gap-2">
          <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
          <p className="text-xs text-slate-400">Searching collection...</p>
        </div>
      ) : itemsToDisplay.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-xl py-16 text-center shadow-xs">
          <Layers className="w-12 h-12 text-slate-700 mx-auto mb-3" />
          <p className="text-slate-200 font-bold text-base">{t("inventory.noCardsFound")}</p>
          <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
            {inventory.length === 0
              ? t("inventory.emptyInventoryPrompt")
              : t("inventory.noFilterMatchPrompt")}
          </p>
        </div>
      ) : viewMode === "grid" ? (
        /* 1. GRID VIEW (Card Art Featured) */
        <div className="inventory-card-grid gap-4">
          {pagedItems.map((item) => (
            <div
              key={item.id}
              className="inventory-art-tile group bg-slate-900 border rounded-xl overflow-hidden flex flex-col justify-between"
            >
              {/* Card Image Container with Zoom Trigger */}
              <div
                className="relative aspect-[2.5/3.5] bg-slate-950 overflow-hidden cursor-pointer"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxItem(item);
                }}
                title={t("inventory.clickToZoom")}
              >
                <CardImage
                  scryfallId={item.scryfall_id}
                  remoteUrl={item.image_url || item.image_small}
                  alt={item.printed_name || item.card_name}
                  size="normal"
                  fit="cover"
                  className="w-full h-full"
                />

                {/* Selection Checkbox */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSelectItem(item.id);
                  }}
                  className={`absolute top-2 left-2 z-20 p-1 rounded-md transition-all ${
                    selectedItemIds.has(item.id)
                      ? "bg-indigo-600 text-white shadow-md ring-2 ring-white/60 opacity-100"
                      : "bg-black/70 text-slate-200 opacity-100 hover:bg-black/80"
                  }`}
                  title="Seleziona carta"
                >
                  {selectedItemIds.has(item.id) ? (
                    <CheckSquare className="w-3.5 h-3.5" />
                  ) : (
                    <Square className="w-3.5 h-3.5" />
                  )}
                </button>

                {/* Foil Shimmer Badge */}
                {item.finish === "foil" && (
                  <div className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-amber-500/90 text-black text-[9px] font-extrabold uppercase tracking-wider flex items-center gap-1 shadow-md">
                    <Sparkles className="w-2.5 h-2.5" /> {t("common.foil").toUpperCase()}
                  </div>
                )}
                {item.finish === "etched" && (
                  <div className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-purple-600/90 text-white text-[9px] font-extrabold uppercase tracking-wider shadow-md">
                    {t("common.etched").toUpperCase()}
                  </div>
                )}

                {/* Condition Badge */}
                <div className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/80 text-[9px] font-bold text-emerald-400 border border-emerald-500/30">
                  {item.condition}
                </div>

              </div>

              {/* Card Details & Controls */}
              <div className="p-3 flex-1 flex flex-col justify-between space-y-2">
                <div>
                  <div className="flex items-start justify-between gap-1">
                    <div className="min-w-0 flex-1">
                      <h4
                        className="font-bold text-slate-100 text-xs truncate leading-tight cursor-pointer hover:text-indigo-400 transition-colors"
                        onClick={() => setZoomItem(item)}
                        title={
                          item.printed_name
                            ? `${item.printed_name} (${item.card_name})`
                            : item.card_name
                        }
                      >
                        {item.printed_name || item.card_name}
                      </h4>
                      {item.printed_name &&
                        item.printed_name !== item.card_name && (
                          <p className="text-[10px] text-slate-400 truncate italic">
                            {item.card_name}
                          </p>
                        )}
                    </div>
                    {item.mana_cost && (
                      <span className="font-mono text-[10px] text-indigo-300 font-semibold shrink-0">
                        {item.mana_cost}
                      </span>
                    )}
                  </div>

                  <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                    <span className="font-mono font-bold text-indigo-400 uppercase">
                      {item.set_code}
                    </span>{" "}
                    #{item.collector_number} • {item.set_name}
                  </p>

                  <div className="flex items-center justify-between text-[11px] mt-1 text-slate-400">
                    <span className="uppercase font-mono text-[10px]">
                      {item.language}
                    </span>
                    <span className="font-bold text-slate-200 font-mono">
                      {formatPrice(item.price_eur ?? null)}
                    </span>
                  </div>
                </div>

                {/* Quantity Controls & Action Bar */}
                <div className="pt-2 border-t border-slate-800 flex items-center justify-between">
                  <div className="inline-flex items-center gap-1.5 bg-slate-950 px-2 py-0.5 rounded-lg border border-slate-800">
                    <button
                      onClick={() => onUpdateQuantity(item.id, -1)}
                      disabled={item.quantity <= 0}
                      className="text-slate-400 hover:text-rose-400 disabled:opacity-30 transition-colors p-0.5"
                      title={t("inventory.decreaseQty")}
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="font-bold text-xs text-slate-100 min-w-4 text-center">
                      {item.quantity}
                    </span>
                    <button
                      onClick={() => onUpdateQuantity(item.id, 1)}
                      className="text-slate-400 hover:text-emerald-400 transition-colors p-0.5"
                      title={t("inventory.increaseQty")}
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setZoomItem(item)}
                      className="p-1 text-slate-400 hover:text-indigo-400 rounded transition-colors"
                      title={t("inventory.viewDetails")}
                    >
                      <Tag className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setAssigningItem(item)}
                      className="p-1 text-slate-400 hover:text-cyan-400 rounded transition-colors"
                      title={t("inventory.manageCollections")}
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => {
                        if (confirm(t("inventory.deleteCardConfirm"))) {
                          onDeleteItem(item.id);
                        }
                      }}
                      className="p-1 text-slate-400 hover:text-rose-400 rounded transition-colors"
                      title={t("common.delete")}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : viewMode === "compact" ? (
        /* 2. COMPACT GRID VIEW (Dense Collection Browser) */
        <div className="inventory-card-grid is-dense gap-2.5">
          {pagedItems.map((item) => (
            <div
              key={item.id}
              className="group bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-lg overflow-hidden shadow-xs flex flex-col justify-between"
            >
              <div
                className="relative aspect-[2.5/3.5] bg-slate-950 overflow-hidden cursor-pointer"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxItem(item);
                }}
                title={t("inventory.clickToZoom")}
              >
                <CardImage
                  scryfallId={item.scryfall_id}
                  remoteUrl={item.image_url || item.image_small}
                  alt={item.printed_name || item.card_name}
                  size="normal"
                  fit="cover"
                  className="w-full h-full group-hover:scale-105 transition-transform duration-300"
                />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSelectItem(item.id);
                  }}
                  className={`absolute top-1 left-1 z-20 p-0.5 rounded transition-all ${
                    selectedItemIds.has(item.id)
                      ? "bg-indigo-600 text-white shadow-md ring-1 ring-white/60 opacity-100"
                      : "bg-black/70 text-slate-200 opacity-100 hover:bg-black/80"
                  }`}
                  title="Seleziona"
                >
                  {selectedItemIds.has(item.id) ? (
                    <CheckSquare className="w-3 h-3" />
                  ) : (
                    <Square className="w-3 h-3" />
                  )}
                </button>
                <div className="absolute top-1 right-1 px-1.5 py-0.2 rounded bg-black/85 text-[10px] font-bold text-indigo-300 border border-slate-700 shadow-md">
                  x{item.quantity}
                </div>
                {item.finish === "foil" && (
                  <div
                    className="absolute bottom-1 left-1 w-2.5 h-2.5 rounded-full bg-amber-400 shadow-md ring-1 ring-white/50"
                    title={t("common.foil")}
                  />
                )}
                {item.finish === "etched" && (
                  <div
                    className="absolute bottom-1 left-1 w-2.5 h-2.5 rounded-full bg-purple-500 shadow-md ring-1 ring-white/50"
                    title={t("common.etched")}
                  />
                )}
              </div>

              <div className="p-2 text-[11px]">
                <p
                  className="font-bold text-slate-100 truncate cursor-pointer hover:text-indigo-400"
                  onClick={() => setZoomItem(item)}
                  title={
                    item.printed_name
                      ? `${item.printed_name} (${item.card_name})`
                      : item.card_name
                  }
                >
                  {item.printed_name || item.card_name}
                </p>
                <div className="flex items-center justify-between text-slate-400 text-[10px] mt-0.5">
                  <div className="flex items-center gap-1">
                    <span className="font-mono text-indigo-400 uppercase">
                      {item.set_code}
                    </span>
                    <span className="font-mono uppercase text-[9px] text-slate-400">
                      [{item.language}]
                    </span>
                  </div>
                  <span className="font-mono text-slate-300">
                    {formatPrice(item.price_eur ?? null)}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : viewMode === "list" ? (
        /* 3. LIST / TEXT VIEW (Detailed Inventory Table) */
        <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-800/80 text-slate-400 uppercase tracking-wider text-[10px] border-b border-slate-700/80">
                <tr>
                  <th className="px-3 py-3 w-8">
                    <input
                      type="checkbox"
                      checked={pagedItems.length > 0 && pagedItems.every((i) => selectedItemIds.has(i.id))}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedItemIds((prev) => {
                            const next = new Set(prev);
                            pagedItems.forEach((i) => next.add(i.id));
                            return next;
                          });
                        } else {
                          setSelectedItemIds((prev) => {
                            const next = new Set(prev);
                            pagedItems.forEach((i) => next.delete(i.id));
                            return next;
                          });
                        }
                      }}
                      className="rounded text-indigo-600 bg-slate-900 border-slate-700"
                    />
                  </th>
                  <th
                    className="px-4 py-3 cursor-pointer hover:text-slate-200 select-none transition-colors"
                    onClick={() => handleSortColumnClick("name")}
                    title={t("inventory.sortName")}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>{t("inventory.tableCard")}</span>
                      {sortField === "name" ? (
                        sortDirection === "asc" ? (
                          <ArrowUp className="w-3 h-3 text-indigo-400" />
                        ) : (
                          <ArrowDown className="w-3 h-3 text-indigo-400" />
                        )
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-30" />
                      )}
                    </div>
                  </th>

                  <th
                    className="px-4 py-3 cursor-pointer hover:text-slate-200 select-none transition-colors"
                    onClick={() => handleSortColumnClick("set")}
                    title={t("inventory.sortSet")}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>{t("inventory.tableSetNumber")}</span>
                      {sortField === "set" ? (
                        sortDirection === "asc" ? (
                          <ArrowUp className="w-3 h-3 text-indigo-400" />
                        ) : (
                          <ArrowDown className="w-3 h-3 text-indigo-400" />
                        )
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-30" />
                      )}
                    </div>
                  </th>

                  <th className="px-4 py-3">{t("inventory.tableFinish")}</th>
                  <th className="px-4 py-3">{t("inventory.tableCondition")}</th>
                  <th className="px-4 py-3">{t("inventory.tableLang")}</th>
                  <th className="px-4 py-3">{t("inventory.tableStorage")}</th>
                  <th className="px-4 py-3">{t("inventory.tableCollections")}</th>

                  <th
                    className="px-4 py-3 cursor-pointer hover:text-slate-200 select-none transition-colors"
                    onClick={() => handleSortColumnClick("price")}
                    title={t("inventory.sortPrice")}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>{t("inventory.tablePrice")}</span>
                      {sortField === "price" ? (
                        sortDirection === "asc" ? (
                          <ArrowUp className="w-3 h-3 text-indigo-400" />
                        ) : (
                          <ArrowDown className="w-3 h-3 text-indigo-400" />
                        )
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-30" />
                      )}
                    </div>
                  </th>

                  <th
                    className="px-4 py-3 text-center cursor-pointer hover:text-slate-200 select-none transition-colors"
                    onClick={() => handleSortColumnClick("quantity")}
                    title={t("inventory.sortQuantity")}
                  >
                    <div className="flex items-center justify-center gap-1.5">
                      <span>{t("inventory.tableQuantity")}</span>
                      {sortField === "quantity" ? (
                        sortDirection === "asc" ? (
                          <ArrowUp className="w-3 h-3 text-indigo-400" />
                        ) : (
                          <ArrowDown className="w-3 h-3 text-indigo-400" />
                        )
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-30" />
                      )}
                    </div>
                  </th>

                  <th className="px-4 py-3 text-right">{t("inventory.tableActions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {pagedItems.map((item) => (
                  <tr
                    key={item.id}
                    className={`hover:bg-slate-800/40 transition-colors ${
                      selectedItemIds.has(item.id) ? "bg-indigo-950/20" : ""
                    }`}
                  >
                    <td className="px-3 py-2.5 w-8">
                      <input
                        type="checkbox"
                        checked={selectedItemIds.has(item.id)}
                        onChange={() => toggleSelectItem(item.id)}
                        className="rounded text-indigo-600 bg-slate-900 border-slate-700"
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-3">
                        <div
                          className="w-10 h-14 bg-slate-800 rounded-md overflow-hidden shrink-0 border border-slate-700/60 shadow-xs cursor-pointer hover:ring-2 hover:ring-indigo-500 transition-all"
                          onClick={(e) => {
                            e.stopPropagation();
                            setLightboxItem(item);
                          }}
                          title={t("inventory.clickToZoom")}
                        >
                          <CardImage
                            scryfallId={item.scryfall_id}
                            remoteUrl={item.image_url || item.image_small}
                            alt={item.printed_name || item.card_name}
                            size="small"
                            fit="cover"
                            className="w-full h-full"
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className="font-bold text-slate-100 cursor-pointer hover:text-indigo-400 transition-colors"
                              onClick={() => setZoomItem(item)}
                            >
                              {item.printed_name || item.card_name}
                            </span>
                            {item.printed_name &&
                              item.printed_name !== item.card_name && (
                                <span className="text-[11px] text-slate-400 italic">
                                  ({item.card_name})
                                </span>
                              )}
                            {item.mana_cost && (
                              <span className="text-[10px] font-mono text-indigo-400 shrink-0 font-bold">
                                {item.mana_cost}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            {item.rarity && (
                              <span className="text-[9px] uppercase font-bold text-slate-400">
                                {item.rarity}
                              </span>
                            )}
                            {item.notes && (
                              <p className="text-[11px] font-normal text-slate-400 truncate max-w-xs">
                                {item.notes}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="px-4 py-3 text-slate-400">
                      <span className="font-mono text-indigo-400 uppercase font-bold">
                        {item.set_code}
                      </span>{" "}
                      #{item.collector_number}
                    </td>

                    <td className="px-4 py-3">
                      <span
                        className={`capitalize px-2 py-0.5 rounded text-[10px] font-medium ${
                          item.finish === "foil"
                            ? "bg-amber-500/10 text-amber-300 border border-amber-500/30 font-semibold"
                            : item.finish === "etched"
                            ? "bg-purple-500/10 text-purple-300 border border-purple-500/30 font-semibold"
                            : "bg-slate-800 text-slate-300"
                        }`}
                      >
                        {item.finish === "foil"
                          ? t("common.foil")
                          : item.finish === "etched"
                          ? t("common.etched")
                          : t("common.nonfoil")}
                      </span>
                    </td>

                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          item.condition === "NM"
                            ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                            : item.condition === "LP"
                            ? "bg-blue-500/10 text-blue-400 border border-blue-500/20"
                            : item.condition === "MP"
                            ? "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                            : "bg-rose-500/10 text-rose-400 border border-rose-500/20"
                        }`}
                      >
                        {item.condition}
                      </span>
                    </td>

                    <td className="px-4 py-3 uppercase text-slate-400 font-mono">
                      {item.language}
                    </td>

                    <td className="px-4 py-3 text-slate-300">
                      {item.location_name || (
                        <span className="italic text-slate-400">
                          {t("common.unassigned")}
                        </span>
                      )}
                    </td>

                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {item.collection_ids.length === 0 ? (
                          <span className="text-[11px] text-slate-400 italic">
                            {t("common.none")}
                          </span>
                        ) : (
                          item.collection_ids.map((cid) => {
                            const col = collections.find((c) => c.id === cid);
                            return (
                              <span
                                key={cid}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-slate-800 border border-slate-700 text-cyan-300"
                              >
                                <Tag className="w-2.5 h-2.5" />
                                {col ? col.name : "Collection"}
                              </span>
                            );
                          })
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3 font-mono text-slate-300">
                      {formatPrice(item.price_eur ?? null)}
                    </td>

                    <td className="px-4 py-3 text-center">
                      <div className="inline-flex items-center gap-2 bg-slate-800 px-2 py-1 rounded-lg border border-slate-700">
                        <button
                          onClick={() => onUpdateQuantity(item.id, -1)}
                          disabled={item.quantity <= 0}
                          className="p-0.5 text-slate-400 hover:text-rose-400 disabled:opacity-30 transition-colors"
                          title={t("inventory.decreaseQty")}
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="font-bold text-slate-100 min-w-4 text-center">
                          {item.quantity}
                        </span>
                        <button
                          onClick={() => onUpdateQuantity(item.id, 1)}
                          className="p-0.5 text-slate-400 hover:text-emerald-400 transition-colors"
                          title={t("inventory.increaseQty")}
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>

                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => setLightboxItem(item)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-400 hover:bg-slate-800 transition-colors"
                          title={t("inventory.clickToZoom")}
                        >
                          <Maximize2 className="w-4 h-4" />
                        </button>

                        <button
                          onClick={() => setZoomItem(item)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors"
                          title={t("inventory.viewDetails")}
                        >
                          <Tag className="w-4 h-4" />
                        </button>

                        <button
                          onClick={() => setAssigningItem(item)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-400 hover:bg-slate-800 transition-colors"
                          title={t("inventory.manageCollections")}
                        >
                          <FolderPlus className="w-4 h-4" />
                        </button>

                        <button
                          onClick={() => {
                            if (confirm(t("inventory.deleteCardConfirm"))) {
                              onDeleteItem(item.id);
                            }
                          }}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition-colors"
                          title={t("common.delete")}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : viewMode === "gallery" ? (
        /* 4. GALLERY / CAROUSEL VIEW (Large Horizontal Showroom) */
        <div className="space-y-3">
          {/* Gallery Navigation Controls Bar */}
          <div className="flex items-center justify-between px-3.5 py-2.5 bg-slate-900 border border-slate-800 rounded-xl shadow-xs">
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <GalleryHorizontal className="w-4 h-4 text-indigo-400" />
              <span className="font-semibold text-slate-200">
                {t("inventory.galleryBrowsing", { count: itemsToDisplay.length })}
              </span>
              <span className="hidden sm:inline text-slate-400 text-[11px]">
                {t("inventory.galleryHint")}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => scrollGallery("left")}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 hover:text-white transition-all shadow-xs"
                title={`${t("inventory.prev")} (←)`}
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => scrollGallery("right")}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 hover:text-white transition-all shadow-xs"
                title={`${t("inventory.next")} (→)`}
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Horizontal Carousel Track */}
          <div
            ref={galleryRef}
            onWheel={handleGalleryWheel}
            className="flex gap-6 overflow-x-auto pb-6 pt-2 px-2 scrollbar-thin snap-x snap-mandatory focus:outline-hidden"
            tabIndex={0}
          >
            {itemsToDisplay.map((item) => (
              <div
                key={item.id}
                className="w-72 sm:w-80 shrink-0 snap-start bg-slate-900 border border-slate-800 hover:border-indigo-500/80 rounded-2xl overflow-hidden shadow-2xl transition-all flex flex-col justify-between group"
              >
                {/* Large Card Image Container */}
                <div
                  className="relative aspect-[2.5/3.5] bg-slate-950 overflow-hidden cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    setLightboxItem(item);
                  }}
                  title={t("inventory.clickToZoom")}
                >
                  <CardImage
                    scryfallId={item.scryfall_id}
                    remoteUrl={item.image_url || item.image_small}
                    alt={item.printed_name || item.card_name}
                    size="large"
                    fit="cover"
                    className="w-full h-full group-hover:scale-105 transition-transform duration-300"
                  />

                  {/* Selection Checkbox */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSelectItem(item.id);
                    }}
                    className={`absolute top-2.5 left-2.5 z-20 p-1.5 rounded-md transition-all ${
                      selectedItemIds.has(item.id)
                        ? "bg-indigo-600 text-white shadow-md ring-2 ring-white/60 opacity-100"
                        : "bg-black/70 text-slate-200 opacity-100 hover:bg-black/80"
                    }`}
                    title={selectedItemIds.has(item.id) ? t("inventory.clearSelection") : t("inventory.selectedCount", { count: 1 })}
                  >
                    <CheckSquare className="w-4 h-4" />
                  </button>

                  {/* Foil Shimmer Badge */}
                  {item.finish === "foil" && (
                    <div className="absolute top-11 left-2.5 px-2 py-0.5 rounded bg-amber-500/90 text-black text-[10px] font-extrabold uppercase tracking-wider flex items-center gap-1 shadow-lg">
                      <Sparkles className="w-3 h-3" /> {t("common.foil").toUpperCase()}
                    </div>
                  )}
                  {item.finish === "etched" && (
                    <div className="absolute top-11 left-2.5 px-2 py-0.5 rounded bg-purple-600/90 text-white text-[10px] font-extrabold uppercase tracking-wider shadow-lg">
                      {t("common.etched").toUpperCase()}
                    </div>
                  )}

                  {/* Condition Badge */}
                  <div className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-black/85 text-[10px] font-bold text-emerald-400 border border-emerald-500/30 shadow-lg">
                    {item.condition}
                  </div>

                  {/* Hover Overlay Zoom Icon */}
                  <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity pointer-events-none">
                    <div className="p-3 rounded-full bg-black/80 text-white shadow-2xl border border-white/20">
                      <Maximize2 className="w-6 h-6 text-indigo-300" />
                    </div>
                  </div>
                </div>

                {/* Gallery Card Bottom Details Panel */}
                <div className="p-4 bg-slate-900 border-t border-slate-800 flex-1 flex flex-col justify-between space-y-3">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <h3
                          className="font-bold text-slate-100 text-sm truncate hover:text-indigo-400 cursor-pointer transition-colors"
                          onClick={() => setZoomItem(item)}
                          title={
                            item.printed_name
                              ? `${item.printed_name} (${item.card_name})`
                              : item.card_name
                          }
                        >
                          {item.printed_name || item.card_name}
                        </h3>
                        {item.printed_name &&
                          item.printed_name !== item.card_name && (
                            <p className="text-xs text-slate-400 truncate italic">
                              {item.card_name}
                            </p>
                          )}
                      </div>
                      {item.mana_cost && (
                        <span className="font-mono text-xs text-indigo-300 font-semibold shrink-0">
                          {item.mana_cost}
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-400 mt-1 truncate">
                      <span className="font-mono font-bold text-indigo-400 uppercase">
                        {item.set_code}
                      </span>{" "}
                      #{item.collector_number} • {item.set_name}
                    </p>

                    <div className="flex items-center justify-between text-xs mt-1.5 text-slate-400">
                      <span className="uppercase font-mono text-[11px] bg-slate-800 px-1.5 py-0.5 rounded border border-slate-700/60">
                        {item.language}
                      </span>
                      <span className="font-bold text-slate-100 font-mono text-sm">
                        {formatPrice(item.price_eur ?? null)}
                      </span>
                    </div>
                  </div>

                  {/* Quantity Controls & Action Bar */}
                  <div className="pt-2.5 border-t border-slate-800 flex items-center justify-between">
                    <div className="inline-flex items-center gap-2 bg-slate-950 px-2.5 py-1 rounded-lg border border-slate-800">
                      <button
                        onClick={() => onUpdateQuantity(item.id, -1)}
                        disabled={item.quantity <= 0}
                        className="text-slate-400 hover:text-rose-400 disabled:opacity-30 transition-colors p-0.5"
                        title={t("inventory.decreaseQty")}
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="font-bold text-xs text-slate-100 min-w-4 text-center">
                        {item.quantity}
                      </span>
                      <button
                        onClick={() => onUpdateQuantity(item.id, 1)}
                        className="text-slate-400 hover:text-emerald-400 transition-colors p-0.5"
                        title={t("inventory.increaseQty")}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => setZoomItem(item)}
                        className="p-1.5 text-slate-400 hover:text-indigo-400 hover:bg-slate-800 rounded transition-colors"
                        title={t("inventory.viewDetails")}
                      >
                        <Tag className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setAssigningItem(item)}
                        className="p-1.5 text-slate-400 hover:text-cyan-400 hover:bg-slate-800 rounded transition-colors"
                        title={t("inventory.manageCollections")}
                      >
                        <FolderPlus className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => {
                          if (confirm(t("inventory.deleteCardConfirm"))) {
                            onDeleteItem(item.id);
                          }
                        }}
                        className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-slate-800 rounded transition-colors"
                        title={t("common.delete")}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        /* 5. LIBRARY VIEW (Digital Binder & Card Library) */
        <div className="space-y-4">
          {/* Library Grouping & View Options Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-900 border border-slate-800 rounded-xl shadow-xs">
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <BookOpen className="w-4 h-4 text-indigo-400" />
              <span className="font-semibold text-slate-200">
                {t("inventory.groupBy")}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 bg-slate-950 p-1 rounded-lg border border-slate-800">
              {[
                { key: "none", label: t("inventory.groupNone") },
                { key: "set", label: t("inventory.groupSet") },
                { key: "color", label: t("inventory.groupColor") },
                { key: "type", label: t("inventory.groupType") },
                { key: "rarity", label: t("inventory.groupRarity") },
                { key: "price", label: t("inventory.groupValue") },
                { key: "date", label: t("inventory.groupDate") },
              ].map((grp) => (
                <button
                  key={grp.key}
                  onClick={() => setLibraryGroupBy(grp.key as LibraryGroupBy)}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-all ${
                    libraryGroupBy === grp.key
                      ? "bg-indigo-600 text-white font-semibold shadow-xs"
                      : "text-slate-400 hover:text-slate-200 hover:bg-slate-800"
                  }`}
                >
                  {grp.label}
                </button>
              ))}
            </div>
          </div>

          {/* Library Binder Content (Sections or Flat Grid) */}
          <div className="space-y-6">
            {libraryGroups.map((group) => {
              const groupTotalCopies = group.items.reduce((acc, it) => acc + it.quantity, 0);
              const groupTotalValue = group.items.reduce(
                (acc, it) => acc + (it.price_eur ?? 0) * it.quantity,
                0
              );

              return (
                <div key={group.key} className="space-y-3">
                  {/* Section Binder Header (only shown if grouping !== 'none') */}
                  {libraryGroupBy !== "none" && (
                    <div className="flex items-center justify-between px-3 py-2 bg-slate-900/80 border border-slate-800/80 rounded-lg backdrop-blur-xs">
                      <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-indigo-500" />
                        <h3 className="font-bold text-sm text-slate-200">
                          {group.title}
                        </h3>
                        <span className="text-xs text-slate-400">
                          ({group.items.length} {group.items.length === 1 ? "carta" : "carte"} • {groupTotalCopies} copie)
                        </span>
                      </div>
                      <span className="text-xs font-mono font-bold text-emerald-400">
                        {formatPrice(group.items.some((item) => item.price_eur != null) ? groupTotalValue : null)}
                      </span>
                    </div>
                  )}

                  {/* Responsive Proportional Card Grid */}
                  <div className="inventory-card-grid gap-3 sm:gap-4">
                    {group.items.map((item) => {
                      const isFoil = item.finish.toLowerCase().includes("foil");
                      const globalIdx = itemsToDisplay.findIndex((it) => it.id === item.id);

                      return (
                        <div
                          key={item.id}
                          onClick={() => {
                            setLibraryDetailIndex(globalIdx !== -1 ? globalIdx : 0);
                          }}
                          className="group relative aspect-[2.5/3.5] rounded-xl overflow-hidden bg-slate-950 border border-slate-800 hover:border-indigo-500 shadow-md hover:shadow-2xl transition-all duration-300 cursor-pointer hover:-translate-y-1 hover:z-10"
                        >
                          <CardImage
                            scryfallId={item.scryfall_id}
                            remoteUrl={item.image_url || item.image_small}
                            alt={item.printed_name || item.card_name}
                            size="normal"
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />

                          {/* Selection Checkbox */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSelectItem(item.id);
                            }}
                            className={`absolute top-2 left-2 z-20 p-1 rounded-md transition-all ${
                              selectedItemIds.has(item.id)
                                ? "bg-indigo-600 text-white shadow-md ring-2 ring-white/60 opacity-100"
                                : "bg-black/70 text-slate-200 opacity-100 hover:bg-black/80"
                            }`}
                            title={selectedItemIds.has(item.id) ? t("inventory.clearSelection") : t("inventory.selectedCount", { count: 1 })}
                          >
                            <CheckSquare className="w-3.5 h-3.5" />
                          </button>

                          {/* Quantity Badge */}
                          <div className="absolute top-2 left-9 px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-900/90 text-indigo-300 border border-slate-700 shadow-md">
                            x{item.quantity}
                          </div>

                          {/* Foil Shimmer Badge */}
                          {isFoil && (
                            <div className="absolute top-2 right-2 p-1 rounded-full bg-amber-400 text-slate-950 shadow-md">
                              <Sparkles className="w-3 h-3 fill-current" />
                            </div>
                          )}

                          {/* Bottom Card Title & Info Overlay */}
                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/70 to-transparent p-2 pt-6 flex flex-col justify-end text-xs opacity-90 group-hover:opacity-100 transition-opacity">
                            <div className="font-bold text-slate-100 truncate text-[11px] sm:text-xs">
                              {item.printed_name || item.card_name}
                            </div>
                            <div className="flex items-center justify-between text-[10px] text-slate-300 mt-0.5">
                              <span className="uppercase font-mono text-slate-400">
                                {item.set_code} #{item.collector_number}
                              </span>
                              <span className="font-mono text-emerald-400 font-semibold">
                                {formatPrice(item.price_eur ?? null)}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Pagination & Range Indicator Bar (for Grid, Compact, List views) */}
      {viewMode !== "gallery" && totalItems > 0 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-300 shadow-xs">
          <div className="flex items-center gap-2">
            <span>
              {t("inventory.showingRange", {
                start: startIndex + 1,
                end: endIndex,
                total: totalItems,
              })}
            </span>
            {pageSize !== "all" && totalPages > 1 && (
              <span className="text-slate-400">
                {t("inventory.pageOf", { current: currentPage, total: totalPages })}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            {/* Page Size Selector */}
            <div className="flex items-center gap-1.5">
              <span className="text-slate-400">{t("inventory.perPage")}:</span>
              <select
                value={String(pageSize)}
                onChange={(e) => {
                  const val = e.target.value;
                  handlePageSizeChange(
                    val === "all" ? "all" : parseInt(val, 10)
                  );
                }}
                className="px-2 py-1 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500 cursor-pointer"
              >
                <option value="24" className="bg-slate-900">
                  24
                </option>
                <option value="48" className="bg-slate-900">
                  48
                </option>
                <option value="96" className="bg-slate-900">
                  96
                </option>
                <option value="all" className="bg-slate-900">
                  {t("common.all")}
                </option>
              </select>
            </div>

            {/* Page Navigation Buttons */}
            {pageSize !== "all" && totalPages > 1 && (
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage <= 1}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 border border-slate-700/80 transition-colors flex items-center gap-1 font-medium"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>{t("inventory.prev")}</span>
                </button>

                <div className="px-2 py-1 font-mono text-slate-300 font-bold">
                  {currentPage} / {totalPages}
                </div>

                <button
                  onClick={() =>
                    setCurrentPage((p) => Math.min(totalPages, p + 1))
                  }
                  disabled={currentPage >= totalPages}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 border border-slate-700/80 transition-colors flex items-center gap-1 font-medium"
                >
                  <span>{t("inventory.next")}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Card Details / Management Zoom Modal */}
      <CardZoomModal
        item={printingItem ? null : zoomItem}
        onClose={() => setZoomItem(null)}
        onChangePrinting={zoomItem && zoomItem.quantity > 0 ? () => setPrintingItem(zoomItem) : undefined}
      />

      {/* High-Resolution Dedicated Image Zoom Modal */}
      {lightboxItem && !printingItem && (
        <ImageZoomModal
          isOpen={!!lightboxItem}
          onClose={() => setLightboxItem(null)}
          cardName={lightboxItem.card_name}
          printedName={lightboxItem.printed_name}
          setCode={lightboxItem.set_code}
          collectorNumber={lightboxItem.collector_number}
          setName={lightboxItem.set_name}
          lang={lightboxItem.language}
          scryfallId={lightboxItem.scryfall_id}
          imageUrl={lightboxItem.image_url || lightboxItem.image_small}
          cardFaces={lightboxItem.card_faces}
          inventoryItem={lightboxItem.quantity > 0 ? lightboxItem : undefined}
          onChangePrinting={lightboxItem.quantity > 0 ? () => setPrintingItem(lightboxItem) : undefined}
        />
      )}
      {printingItem && (
        <ChangePrintingModal
          isOpen
          onClose={() => setPrintingItem(null)}
          cardName={printingItem.card_name}
          currentScryfallId={printingItem.scryfall_id}
          currentSetCode={printingItem.set_code}
          currentCollectorNumber={printingItem.collector_number}
          selectionHint={uiLanguage === "it"
            ? `Copie da aggiornare in questa voce: ${formatNumber(printingItem.quantity)}. Le copie restano nelle loro collezioni e posizioni.`
            : `Copies to update in this entry: ${formatNumber(printingItem.quantity)}. The copies stay in their collections and locations.`}
          onSelectPrinting={(printing) => handleChangePrinting(printingItem, printing, true)}
        />
      )}

      {/* Add Card Manually Modal */}
      <Modal
        isOpen={isAddCardModalOpen}
        onClose={() => setIsAddCardModalOpen(false)}
        title={t("inventory.addManualTitle")}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleAddSubmit} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs">
              {formError}
            </div>
          )}

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-300">
              {t("inventory.cardName")} <span className="text-rose-400">*</span>
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Lightning Bolt"
              value={cardName}
              onChange={(e) => setCardName(e.target.value)}
              className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder-slate-400 focus:outline-hidden focus:border-indigo-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-300">
                {t("inventory.setCode")} <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                required
                maxLength={6}
                placeholder="e.g. LEA, MH2"
                value={setCode}
                onChange={(e) => setSetCode(e.target.value.toUpperCase())}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100 uppercase placeholder-slate-400 focus:outline-hidden focus:border-indigo-500"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-300">
                {t("inventory.collectorNumber")} <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="e.g. 161, 267a"
                value={collectorNumber}
                onChange={(e) => setCollectorNumber(e.target.value)}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder-slate-400 focus:outline-hidden focus:border-indigo-500"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-300">
              {t("inventory.setName")}
            </label>
            <input
              type="text"
              placeholder="e.g. Modern Horizons 2"
              value={setName}
              onChange={(e) => setSetName(e.target.value)}
              className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder-slate-400 focus:outline-hidden focus:border-indigo-500"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-300">
                {t("common.quantity")}
              </label>
              <input
                type="number"
                min={1}
                required
                value={quantity}
                onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100 focus:outline-hidden focus:border-indigo-500"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-300">
                {t("common.finish")}
              </label>
              <select
                value={finish}
                onChange={(e) => setFinish(e.target.value)}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-hidden focus:border-indigo-500"
              >
                <option value="nonfoil">{t("common.nonfoil")}</option>
                <option value="foil">{t("common.foil")}</option>
                <option value="etched">{t("common.etched")}</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-300">
                {t("common.condition")}
              </label>
              <select
                value={condition}
                onChange={(e) => setCondition(e.target.value)}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-hidden focus:border-indigo-500"
              >
                <option value="NM">Near Mint (NM)</option>
                <option value="LP">Lightly Played (LP)</option>
                <option value="MP">Moderately Played (MP)</option>
                <option value="HP">Heavily Played (HP)</option>
                <option value="DMG">Damaged (DMG)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-300">
                {t("common.language")}
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-hidden focus:border-indigo-500 uppercase font-mono"
              >
                <option value="en">English (EN)</option>
                <option value="it">Italian (IT)</option>
                <option value="de">German (DE)</option>
                <option value="fr">French (FR)</option>
                <option value="es">Spanish (ES)</option>
                <option value="ja">Japanese (JA)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-300">
                {t("common.location")}
              </label>
              <select
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-hidden focus:border-indigo-500"
              >
                <option value="">{t("common.unassigned")}</option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name} ({loc.location_type})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-300">
              {t("inventory.purchasePriceEur")}
            </label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-sm">€</span>
              <input
                type="text"
                placeholder="0.00"
                value={priceInput}
                onChange={(e) => setPriceInput(e.target.value)}
                className="w-full pl-8 pr-4 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder-slate-400 focus:outline-hidden focus:border-indigo-500 font-mono"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-300">
              {t("inventory.notesOptional")}
            </label>
            <input
              type="text"
              placeholder={t("inventory.notesPlaceholder")}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder-slate-400 focus:outline-hidden focus:border-indigo-500"
            />
          </div>

          <div className="flex justify-end gap-3 pt-3">
            <button
              type="button"
              onClick={() => setIsAddCardModalOpen(false)}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm font-medium transition-colors"
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors shadow-md shadow-indigo-600/20"
            >
              {t("inventory.addCardBtn")}
            </button>
          </div>
        </form>
      </Modal>

      {/* Assign to Collection Modal */}
      {assigningItem && (
        <Modal
          isOpen={true}
          onClose={() => setAssigningItem(null)}
          title={t("inventory.collectionsForCard", { name: assigningItem.card_name })}
          maxWidth="max-w-md"
        >
          <div className="space-y-4">
            <p className="text-xs text-slate-400">
              {t("inventory.assignPrompt", {
                name: assigningItem.card_name,
                set: assigningItem.set_code,
                number: assigningItem.collector_number,
              })}
            </p>

            {collections.length === 0 ? (
              <p className="text-xs text-slate-400 italic py-2">
                {t("inventory.noCollectionsCreated")}
              </p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {collections.map((col) => {
                  const isAssigned = assigningItem.collection_ids.includes(col.id);
                  return (
                    <div
                      key={col.id}
                      className="flex items-center justify-between p-3 rounded-lg bg-slate-900 border border-slate-800"
                    >
                      <div>
                        <div className="font-medium text-sm text-slate-200">{col.name}</div>
                        {col.description && (
                          <div className="text-xs text-slate-400">{col.description}</div>
                        )}
                      </div>
                      <button
                        onClick={async () => {
                          if (isAssigned) {
                            await onRemoveFromCollection(col.id, assigningItem.id);
                            setAssigningItem({
                              ...assigningItem,
                              collection_ids: assigningItem.collection_ids.filter(
                                (id) => id !== col.id
                              ),
                            });
                          } else {
                            await onAssignToCollection(col.id, assigningItem.id);
                            setAssigningItem({
                              ...assigningItem,
                              collection_ids: [...assigningItem.collection_ids, col.id],
                            });
                          }
                        }}
                        className={`px-3 py-1 rounded text-xs font-medium transition-colors ${
                          isAssigned
                            ? "bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 border border-rose-500/30"
                            : "bg-indigo-600 hover:bg-indigo-500 text-white"
                        }`}
                      >
                        {isAssigned ? t("inventory.removeBtn") : t("inventory.assignBtn")}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                onClick={() => setAssigningItem(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm font-medium transition-colors"
              >
                {t("common.done")}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Fullscreen Detailed Library Modal with side-peeking navigation */}
      {libraryDetailIndex !== null && (
        <LibraryDetailModal
          items={itemsToDisplay}
          currentIndex={libraryDetailIndex}
          isOpen={libraryDetailIndex !== null}
          onClose={() => setLibraryDetailIndex(null)}
          onNavigate={(newIdx) => {
            if (newIdx >= 0 && newIdx < itemsToDisplay.length) {
              setLibraryDetailIndex(newIdx);
            }
          }}
          onUpdateQuantity={onUpdateQuantity}
          onDeleteItem={onDeleteItem}
          onOpenDetails={(item) => setZoomItem(item)}
          onManageCollections={(item) => setAssigningItem(item)}
          onChangePrinting={handleChangePrinting}
          collections={collections}
        />
      )}

      <Modal isOpen={selectionAction !== null} onClose={() => { if (!selectionBusy) setSelectionAction(null); }} title={selectionAction === "delete" ? "Elimina le carte selezionate" : "Gestisci la collezione delle carte selezionate"} maxWidth="max-w-2xl">
        <div className="space-y-4">
          <p className="font-semibold">{selectionRows.length} voci · {selectionRows.reduce((total,item) => total+item.quantity,0)} copie</p>
          <div className="max-h-48 space-y-1 overflow-auto rounded-lg border border-slate-700 bg-slate-950 p-3 text-xs">{selectionRows.map((item) => <div key={item.id} className="flex justify-between gap-3"><span>{item.printed_name || item.card_name} · {item.set_code.toUpperCase()} #{item.collector_number}</span><span className="shrink-0 tabular-nums">{item.quantity}×</span></div>)}</div>
          {selectionAction === "delete" ? <p className="text-sm text-rose-200">Conferma l’eliminazione di tutte le copie elencate dall’inventario, dalle collezioni e dai contenitori. Le liste dei mazzi vengono conservate.</p> : <div className="space-y-3">
            <label className="block text-sm">Operazione<select aria-label="Operazione sulla collezione" disabled={selectionBusy} value={collectionAction} onChange={(event) => setCollectionAction(event.target.value as typeof collectionAction)} className="mt-1 w-full rounded-lg border border-slate-600 bg-slate-950 p-2"><option value="add">Aggiungi a una collezione</option>{selectedCollectionId !== "all" && <><option value="move">Sposta dalla collezione attuale</option><option value="remove">Rimuovi dalla collezione attuale</option></>}</select></label>
            {collectionAction !== "remove" && <label className="block text-sm">Destinazione<select aria-label="Collezione di destinazione" disabled={selectionBusy} value={targetCollection} onChange={(event) => setTargetCollection(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-600 bg-slate-950 p-2"><option value="">Scegli una collezione…</option>{collections.map((collection) => <option key={collection.id} value={collection.id}>{collection.name}</option>)}</select></label>}
            <p className="text-xs text-slate-400">Le quantità possedute restano invariate. Per cambiare scatola o raccoglitore usa “Sposta in contenitore”.</p>
          </div>}
          {selectionError && <p role="alert" className="text-sm text-amber-300">{selectionError}</p>}
          {selectionBusy && <p role="status" className="text-sm text-indigo-200">Elaborate {selectionProgress}/{selectionRows.length} voci…</p>}
          <div className="flex justify-end gap-3"><button disabled={selectionBusy} className="rounded-lg border border-slate-600 px-4 py-2 text-sm" onClick={() => setSelectionAction(null)}>Annulla</button><button disabled={selectionBusy || !selectionRows.length} className={`rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 ${selectionAction === "delete" ? "bg-rose-600" : "bg-indigo-600"}`} onClick={() => void applySelectionAction()}>{selectionBusy ? "Operazione in corso…" : selectionAction === "delete" ? `Elimina ${selectionRows.length} voci` : "Conferma operazione"}</button></div>
        </div>
      </Modal>

      {/* Bulk Storage Modal */}
      {isBulkStorageModalOpen && (
        <Modal
          isOpen={isBulkStorageModalOpen}
          onClose={() => setIsBulkStorageModalOpen(false)}
          title={
            bulkSourceBoxId === "unassigned" && bulkTargetBoxId !== "unassigned"
              ? "Assegna Carte a Contenitore"
              : bulkSourceBoxId !== "unassigned" && bulkTargetBoxId === "unassigned"
              ? "Rimuovi Carte da Contenitore"
              : "Sposta Carte tra Contenitori"
          }
          maxWidth="max-w-2xl"
        >
          <form onSubmit={handleExecuteBulkStorage} className="space-y-4">
            {/* Visual Operation Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-slate-400">Origine:</span>
                <span className="font-semibold text-slate-200 bg-slate-800 px-2 py-0.5 rounded border border-slate-700">
                  {bulkSourceBoxId === "unassigned"
                    ? "Non Assegnate (Senza box)"
                    : storageBoxes.find((b) => b.id === bulkSourceBoxId)?.name || bulkSourceBoxId}
                </span>
              </div>

              <div className="flex items-center gap-1 text-indigo-400 font-bold">
                <ArrowRight className="w-4 h-4" />
                <span className="uppercase tracking-wider text-[11px]">
                  {bulkSourceBoxId === "unassigned" && bulkTargetBoxId !== "unassigned"
                    ? "Assegna"
                    : bulkSourceBoxId !== "unassigned" && bulkTargetBoxId === "unassigned"
                    ? "Disassegna"
                    : "Sposta"}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-slate-400">Destinazione:</span>
                <span className="font-semibold text-indigo-300 bg-indigo-950/60 px-2 py-0.5 rounded border border-indigo-700/60">
                  {bulkTargetBoxId === "unassigned"
                    ? "Nessun contenitore"
                    : storageBoxes.find((b) => b.id === bulkTargetBoxId)?.name || bulkTargetBoxId}
                </span>
              </div>
            </div>

            {/* Error Banner */}
            {bulkError && (
              <div className="p-3 bg-rose-500/15 border border-rose-500/40 rounded-xl flex items-start gap-2.5 text-xs text-rose-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span className="leading-relaxed">{bulkError}</span>
              </div>
            )}

            {/* Source & Destination Selectors */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Origine (Da dove prelevare)
                </label>
                <select
                  value={bulkSourceBoxId}
                  onChange={(e) => handleSourceBoxChange(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500 cursor-pointer"
                >
                  <option value="unassigned">Non Assegnate (Senza contenitore)</option>
                  {storageBoxes.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.location_type}) — {b.total_copies_count} copie
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Destinazione (Dove riporre)
                </label>
                <select
                  value={bulkTargetBoxId}
                  onChange={(e) => {
                    setBulkTargetBoxId(e.target.value);
                    setBulkError(null);
                  }}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500 cursor-pointer"
                >
                  {storageBoxes.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.location_type}) — {b.total_copies_count} copie
                    </option>
                  ))}
                  <option value="unassigned">{t("storagePage.toUnassigned")}</option>
                </select>
              </div>
            </div>

            {/* Table of Selected Cards with Custom Quantities */}
            <div className="space-y-2 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-300">
                  {selectedItemIds.size} {selectedItemIds.size === 1 ? "carta selezionata" : "carte selezionate"}
                </span>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleSetAllCopies}
                    className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium border border-slate-700 transition-colors cursor-pointer"
                  >
                    Tutte le copie
                  </button>
                  <button
                    type="button"
                    onClick={handleSetOnePerCard}
                    className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium border border-slate-700 transition-colors cursor-pointer"
                  >
                    1 per carta
                  </button>
                  <button
                    type="button"
                    onClick={handleResetQuantities}
                    className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-slate-200 text-[11px] font-medium border border-slate-700 transition-colors cursor-pointer flex items-center gap-1"
                    title="Azzera quantità"
                  >
                    <RotateCcw className="w-3 h-3" /> Azzera
                  </button>
                </div>
              </div>

              {/* Cards Table */}
              <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950 scrollbar-thin">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-900 sticky top-0 z-10 border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-3 py-2">Carta</th>
                      <th className="px-3 py-2 text-center">Disp. in Origine</th>
                      <th className="px-3 py-2 text-right">Da Spostare</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {inventory
                      .filter((item) => selectedItemIds.has(item.id))
                      .map((item) => {
                        const avail = sourceAvailableMap[item.id] ?? 0;
                        const qty = customQuantities[item.id] ?? 0;

                        return (
                          <tr key={item.id} className="hover:bg-slate-900/50 transition-colors">
                            <td className="px-3 py-2">
                              <div className="flex items-center gap-2.5">
                                <CardImage
                                  scryfallId={item.scryfall_id}
                                  remoteUrl={item.image_url || item.image_small}
                                  alt={item.printed_name || item.card_name}
                                  size="small"
                                  className="w-8 h-11 object-cover rounded shadow-xs shrink-0"
                                />
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-200 truncate max-w-xs">
                                    {item.printed_name || item.card_name}
                                  </div>
                                  <div className="text-[11px] text-slate-400 flex items-center gap-1.5 mt-0.5">
                                    <span className="font-mono uppercase font-bold text-indigo-400">
                                      {item.set_code}
                                    </span>
                                    <span>#{item.collector_number}</span>
                                    <span className="uppercase text-[10px] bg-slate-800 px-1 rounded">
                                      {item.language}
                                    </span>
                                    {item.finish !== "nonfoil" && (
                                      <span className="text-amber-400 text-[10px] font-bold uppercase">
                                        {item.finish}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className="px-3 py-2 text-center font-mono">
                              {avail > 0 ? (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-950/60 text-emerald-400 border border-emerald-800/40 font-bold">
                                  {avail}
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full bg-rose-950/40 text-rose-400 border border-rose-800/40 text-[10px]">
                                  0 disp.
                                </span>
                              )}
                            </td>

                            <td className="px-3 py-2 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <input
                                  type="number"
                                  min={0}
                                  max={avail}
                                  value={qty}
                                  disabled={avail === 0}
                                  onChange={(e) => {
                                    const val = Math.max(0, Math.min(avail, parseInt(e.target.value, 10) || 0));
                                    setCustomQuantities((prev) => ({
                                      ...prev,
                                      [item.id]: val,
                                    }));
                                  }}
                                  className="w-16 px-2 py-1 bg-slate-900 border border-slate-700 rounded text-center text-xs text-slate-100 font-mono focus:outline-hidden focus:border-indigo-500 disabled:opacity-30"
                                />
                                <button
                                  type="button"
                                  disabled={avail === 0 || qty === avail}
                                  onClick={() =>
                                    setCustomQuantities((prev) => ({
                                      ...prev,
                                      [item.id]: avail,
                                    }))
                                  }
                                  className="px-1.5 py-1 text-[10px] rounded bg-slate-800 hover:bg-slate-700 text-indigo-300 font-bold border border-slate-700 disabled:opacity-30 cursor-pointer"
                                  title="Imposta tutte le copie disponibili"
                                >
                                  Max
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Footer Summary & Confirmation */}
            <div className="flex items-center justify-between pt-3 border-t border-slate-800">
              <div className="text-xs">
                <span className="text-slate-400">Totale da trasferire: </span>
                <span className="font-mono font-bold text-indigo-400 text-sm">
                  {Object.values(customQuantities).reduce((acc, q) => acc + (q || 0), 0)} copie
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsBulkStorageModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors cursor-pointer"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="submit"
                  disabled={
                    bulkLoading ||
                    bulkSourceBoxId === bulkTargetBoxId ||
                    Object.values(customQuantities).reduce((acc, q) => acc + (q || 0), 0) === 0
                  }
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors shadow-md shadow-indigo-600/20 disabled:opacity-50 cursor-pointer"
                >
                  {bulkLoading ? "Salvataggio..." : t("common.confirm")}
                </button>
              </div>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};
