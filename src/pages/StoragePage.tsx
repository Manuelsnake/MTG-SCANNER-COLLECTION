import { WorkspaceHeading } from "../components/WorkspaceHeading";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  ArrowRightLeft,
  BookOpen,
  Boxes,
  Check,
  Edit2,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  PackageOpen,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Modal } from "../components/Modal";
import { CardZoomModal } from "../components/CardZoomModal";
import { CardImage } from "../components/CardImage";
import { ContainerImagePicker } from "../components/ContainerImagePicker";
import { api } from "../services/api";
import { useI18n } from "../i18n";
import type {
  AllocatedCardDetail,
  InventoryItemDetail,
  CreateBoxInput,
  StorageBoxSummary,
  UnassignedCardDetail,
  UpdateBoxInput,
} from "../types";

const COLOR_PRESETS = [
  { name: "Indigo", hex: "#6366f1" },
  { name: "Cyan", hex: "#06b6d4" },
  { name: "Emerald", hex: "#10b981" },
  { name: "Amber", hex: "#f59e0b" },
  { name: "Rose", hex: "#f43f5e" },
  { name: "Purple", hex: "#a855f7" },
  { name: "Slate", hex: "#64748b" },
];

export const StoragePage: React.FC = () => {
  const { t, formatNumber, language } = useI18n();
  const italian = language === "it";
  const [overview, setOverview] = useState<"shelf" | "compact">(() =>
    localStorage.getItem("manateca:storage-view") === "compact" ? "compact" : "shelf");
  const [containerQuery, setContainerQuery] = useState("");

  // Data state
  const [inventoryRows, setInventoryRows] = useState<InventoryItemDetail[]>([]);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [boxes, setBoxes] = useState<StorageBoxSummary[]>([]);
  const [unassignedCards, setUnassignedCards] = useState<UnassignedCardDetail[]>([]);
  const [selectedBox, setSelectedBox] = useState<StorageBoxSummary | null>(null);
  const [boxContents, setBoxContents] = useState<AllocatedCardDetail[]>([]);
  const [isViewingUnassigned, setIsViewingUnassigned] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [legacyPositions, setLegacyPositions] = useState<InventoryItemDetail[]>([]);
  const [legacyRepair, setLegacyRepair] = useState<InventoryItemDetail[] | null>(null);
  const [repairing, setRepairing] = useState(false);
  const repairingRef = useRef(false);

  // Filters inside box/unassigned view
  const [search, setSearch] = useState("");
  const [filterRarity, setFilterRarity] = useState<string>("all");
  const [filterFinish, setFilterFinish] = useState<string>("all");

  // Create / Edit Modal State
  const [isBoxModalOpen, setIsBoxModalOpen] = useState(false);
  const [editingBox, setEditingBox] = useState<StorageBoxSummary | null>(null);
  const [boxName, setBoxName] = useState("");
  const [boxType, setBoxType] = useState("box");
  const [boxColor, setBoxColor] = useState("#6366f1");
  const [boxCapacity, setBoxCapacity] = useState<string>("");
  const [boxDesc, setBoxDesc] = useState("");
  const [boxFormError, setBoxFormError] = useState("");
  const [pendingBoxImage, setPendingBoxImage] = useState<string | null | undefined>(undefined);
  const [isFormImageCropOpen, setIsFormImageCropOpen] = useState(false);
  const [imagePickerBox, setImagePickerBox] = useState<StorageBoxSummary | null>(null);
  const [savingBoxImage, setSavingBoxImage] = useState(false);
  const [brokenImageUrls, setBrokenImageUrls] = useState<Record<string, boolean>>({});

  // Delete Box Modal State
  const [deletingBox, setDeletingBox] = useState<StorageBoxSummary | null>(null);
  const [deleteMode, setDeleteMode] = useState<"reallocate" | "unassign">("unassign");
  const [deleteDestinationId, setDeleteDestinationId] = useState<string>("");

  // Move Copies Modal State
  const [movingCard, setMovingCard] = useState<{
    inventoryItemId: string;
    cardName: string;
    setCode: string;
    collectorNumber: string;
    fromBoxId: string | null;
    fromBoxName: string;
    maxQuantity: number;
    imageSmall?: string | null;
  } | null>(null);
  const [moveQuantity, setMoveQuantity] = useState(1);
  const [targetBoxId, setTargetBoxId] = useState<string>("");
  const [moveError, setMoveError] = useState("");

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);
      const [boxList, unassignedList, inventoryList] = await Promise.all([
        api.getStorageBoxes(),
        api.getUnassignedCards(),
        api.getInventoryItems(),
      ]);
      setBoxes(boxList);
      setInventoryRows(inventoryList);
      setUnassignedCards(unassignedList);
      const unassigned = new Map(unassignedList.filter((item) => item.allocated_quantity === 0).map((item) => [item.inventory_item_id, item.unassigned_quantity]));
      setLegacyPositions(inventoryList.filter((item) => item.location_id && unassigned.has(item.id)).map((item) => ({ ...item, quantity: unassigned.get(item.id)! })));

      // Refresh current box view if open
      if (selectedBox) {
        const freshBox = boxList.find((b) => b.id === selectedBox.id);
        if (freshBox) {
          setSelectedBox(freshBox);
          const contents = await api.getBoxContents(freshBox.id);
          setBoxContents(contents);
        } else {
          setSelectedBox(null);
        }
      }
    } catch (err: unknown) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const repairLegacyPositions = async () => {
    if (!selectedBox || !legacyRepair?.length || repairingRef.current) return;
    repairingRef.current = true; setRepairing(true); setError(null);
    try {
      await api.bulkMoveStorage({ inventory_item_ids: legacyRepair.map((item) => item.id),
        from_box_id: null, to_box_id: selectedBox.id, all_copies: false, quantity_per_card: null,
        item_quantities: legacyRepair.map((item) => ({ inventory_item_id: item.id, quantity: item.quantity })) });
      setLegacyRepair(null); await loadData();
    } catch (error) { setError(String(error)); }
    finally { repairingRef.current = false; setRepairing(false); }
  };

  const totalAllocatedCopies = useMemo(() => {
    return boxes.reduce((acc, b) => acc + b.total_copies_count, 0);
  }, [boxes]);

  const totalUnassignedCopies = useMemo(() => {
    return unassignedCards.reduce((acc, c) => acc + c.unassigned_quantity, 0);
  }, [unassignedCards]);

  const openBoxView = async (box: StorageBoxSummary) => {
    try {
      setSelectedBox(box);
      setIsViewingUnassigned(false);
      setSearch("");
      setFilterRarity("all");
      setFilterFinish("all");
      const contents = await api.getBoxContents(box.id);
      setBoxContents(contents);
    } catch (err: unknown) {
      setError(String(err));
    }
  };

  const openUnassignedView = () => {
    setSelectedBox(null);
    setIsViewingUnassigned(true);
    setSearch("");
    setFilterRarity("all");
    setFilterFinish("all");
  };

  const backToOverview = () => {
    setSelectedBox(null);
    setIsViewingUnassigned(false);
    setSearch("");
  };

  // Open Create Box modal
  const openCreateModal = () => {
    setEditingBox(null);
    setBoxName("");
    setBoxType("box");
    setBoxColor("#6366f1");
    setBoxCapacity("");
    setBoxDesc("");
    setBoxFormError("");
    setPendingBoxImage(undefined);
    setIsFormImageCropOpen(false);
    setIsBoxModalOpen(true);
  };

  // Open Edit Box modal
  const openEditModal = (box: StorageBoxSummary, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setEditingBox(box);
    setBoxName(box.name);
    setBoxType(box.location_type || "box");
    setBoxColor(box.color || "#6366f1");
    setBoxCapacity(box.max_capacity ? String(box.max_capacity) : "");
    setBoxDesc(box.description || "");
    setBoxFormError("");
    setPendingBoxImage(undefined);
    setIsFormImageCropOpen(false);
    setIsBoxModalOpen(true);
  };

  // Submit Create or Edit Box
  const handleSaveBox = async (e: React.FormEvent) => {
    e.preventDefault();
    setBoxFormError("");

    if (!boxName.trim()) {
      setBoxFormError(t("storagePage.nameRequired"));
      return;
    }

    const capacityNum = boxCapacity.trim() ? parseInt(boxCapacity.trim(), 10) : null;
    if (boxCapacity.trim() && (isNaN(capacityNum!) || capacityNum! <= 0)) {
      setBoxFormError("Capacità non valida / Invalid capacity");
      return;
    }

    try {
      if (editingBox) {
        const input: UpdateBoxInput = {
          id: editingBox.id,
          name: boxName.trim(),
          location_type: boxType,
          color: boxColor || null,
          max_capacity: capacityNum,
          description: boxDesc.trim() || null,
        };
        await api.renameStorageBox(input);
        if (typeof pendingBoxImage === "string") {
          await api.setStorageBoxImage(editingBox.id, pendingBoxImage);
        } else if (pendingBoxImage === null) {
          await api.clearStorageBoxImage(editingBox.id);
        }
      } else {
        const input: CreateBoxInput = {
          name: boxName.trim(),
          location_type: boxType,
          color: boxColor || null,
          max_capacity: capacityNum,
          description: boxDesc.trim() || null,
        };
        const created = await api.createStorageBox(input);
        if (typeof pendingBoxImage === "string") {
          await api.setStorageBoxImage(created.id, pendingBoxImage);
        }
      }

      setIsBoxModalOpen(false);
      await loadData();
    } catch (err: unknown) {
      setBoxFormError(String(err));
    }
  };

  // Open Delete Box modal
  const openDeleteModal = (box: StorageBoxSummary, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setDeletingBox(box);
    setDeleteMode("unassign");
    const otherBox = boxes.find((b) => b.id !== box.id);
    setDeleteDestinationId(otherBox ? otherBox.id : "");
  };

  const handleConfirmDelete = async () => {
    if (!deletingBox) return;
    try {
      const destId = deleteMode === "reallocate" ? deleteDestinationId || null : null;
      await api.deleteStorageBox(deletingBox.id, destId);
      setDeletingBox(null);
      if (selectedBox?.id === deletingBox.id) {
        setSelectedBox(null);
      }
      await loadData();
    } catch (err: unknown) {
      setError(String(err));
    }
  };

  // Open Move Copies modal for allocated card
  const openMoveAllocated = (card: AllocatedCardDetail, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setMovingCard({
      inventoryItemId: card.inventory_item_id,
      cardName: card.card_name,
      setCode: card.set_code,
      collectorNumber: card.collector_number,
      fromBoxId: card.box_id,
      fromBoxName: card.box_name,
      maxQuantity: card.allocated_quantity,
      imageSmall: card.image_small,
    });
    setMoveQuantity(1);
    // Default target box to first other box or unassigned
    const otherBox = boxes.find((b) => b.id !== card.box_id);
    setTargetBoxId(otherBox ? otherBox.id : "unassigned");
    setMoveError("");
  };

  // Open Move Copies modal for unassigned card
  const openMoveUnassigned = (card: UnassignedCardDetail, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setMovingCard({
      inventoryItemId: card.inventory_item_id,
      cardName: card.card_name,
      setCode: card.set_code,
      collectorNumber: card.collector_number,
      fromBoxId: null,
      fromBoxName: t("storagePage.unassignedCards"),
      maxQuantity: card.unassigned_quantity,
      imageSmall: card.image_small,
    });
    setMoveQuantity(1);
    // Default target box to first available box
    setTargetBoxId(boxes.length > 0 ? boxes[0].id : "");
    setMoveError("");
  };

  // Confirm Move Copies
  const handleConfirmMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!movingCard) return;

    if (moveQuantity <= 0 || moveQuantity > movingCard.maxQuantity) {
      setMoveError(`Quantità non valida (1 - ${movingCard.maxQuantity})`);
      return;
    }

    const toBoxId = targetBoxId === "unassigned" || !targetBoxId ? null : targetBoxId;

    if (toBoxId === movingCard.fromBoxId) {
      setMoveError("Il contenitore di destinazione deve essere diverso da quello di origine");
      return;
    }

    try {
      await api.moveCopies({
        inventory_item_id: movingCard.inventoryItemId,
        from_box_id: movingCard.fromBoxId,
        to_box_id: toBoxId,
        quantity: moveQuantity,
      });

      setMovingCard(null);
      await loadData();
    } catch (err: unknown) {
      setMoveError(String(err));
    }
  };

  // Filtered Cards in Box
  const filteredBoxContents = useMemo(() => {
    return boxContents.filter((card) => {
      if (search.trim()) {
        const q = search.toLowerCase();
        const matchesName = card.card_name.toLowerCase().includes(q);
        const matchesSet = card.set_code.toLowerCase().includes(q);
        const matchesNum = card.collector_number.toLowerCase().includes(q);
        if (!matchesName && !matchesSet && !matchesNum) return false;
      }
      if (filterRarity !== "all" && card.rarity?.toLowerCase() !== filterRarity.toLowerCase()) {
        return false;
      }
      if (filterFinish !== "all" && card.finish.toLowerCase() !== filterFinish.toLowerCase()) {
        return false;
      }
      return true;
    });
  }, [boxContents, search, filterRarity, filterFinish]);

  // Filtered Unassigned Cards
  const filteredUnassignedCards = useMemo(() => {
    return unassignedCards.filter((card) => {
      if (search.trim()) {
        const q = search.toLowerCase();
        const matchesName = card.card_name.toLowerCase().includes(q);
        const matchesSet = card.set_code.toLowerCase().includes(q);
        const matchesNum = card.collector_number.toLowerCase().includes(q);
        if (!matchesName && !matchesSet && !matchesNum) return false;
      }
      if (filterRarity !== "all" && card.rarity?.toLowerCase() !== filterRarity.toLowerCase()) {
        return false;
      }
      if (filterFinish !== "all" && card.finish.toLowerCase() !== filterFinish.toLowerCase()) {
        return false;
      }
      return true;
    });
  }, [unassignedCards, search, filterRarity, filterFinish]);

  const getBoxTypeIcon = (type: string) => {
    switch (type.toLowerCase()) {
      case "binder":
        return <BookOpen className="w-5 h-5" />;
      case "deckbox":
        return <Layers className="w-5 h-5" />;
      case "drawer":
        return <Archive className="w-5 h-5" />;
      default:
        return <Boxes className="w-5 h-5" />;
    }
  };

  const getBoxTypeLabel = (type: string) => {
    switch (type.toLowerCase()) {
      case "binder":
        return t("storagePage.typeBinder");
      case "deckbox":
        return t("storagePage.typeDeckbox");
      case "drawer":
        return t("storagePage.typeDrawer");
      case "shelf":
        return t("storagePage.typeShelf");
      case "box":
        return t("storagePage.typeBox");
      default:
        return t("storagePage.typeOther");
    }
  };

  const visibleBoxes = boxes.filter((box) => box.name.toLowerCase().includes(containerQuery.trim().toLowerCase()));

  return (
    <div className="space-y-6">
      <WorkspaceHeading chapter={italian ? "Archivio fisico" : "Physical archive"}
        title={t("storagePage.title")} description={t("storagePage.subtitle")} icon={<Boxes />}
        actions={<button type="button" onClick={openCreateModal} className="workspace-button is-primary"><Plus size={16} />{t("storagePage.newBox")}</button>} />

      {error && (
        <div className="p-3 bg-rose-950/60 border border-rose-800 text-rose-300 text-xs rounded-xl flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="text-rose-400 hover:text-rose-200">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <dl className="workspace-metrics">
        <div><dt>{t("storagePage.allBoxes")}</dt><dd>{formatNumber(boxes.length)}</dd></div>
        <div><dt>{t("storagePage.copies")}</dt><dd>{formatNumber(totalAllocatedCopies)}</dd></div>
        <div><dt>{t("storagePage.unassignedCards")}</dt><dd>
          <button type="button" title={t("storagePage.unassignedDesc")} onClick={openUnassignedView} className="inline-flex items-center gap-2">
            <PackageOpen size={17} />{formatNumber(totalUnassignedCopies)}
          </button>
        </dd></div>
      </dl>

      {/* Main Content Area */}
      {loading && boxes.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-xl py-16 text-center">
          <div className="w-8 h-8 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-slate-400">{t("common.loading")}</p>
        </div>
      ) : selectedBox ? (
        /* ================= BOX CONTENTS VIEW ================= */
        <div className="space-y-4">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                onClick={backToOverview}
                className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                title={t("storagePage.backToBoxes")}
              >
                <ArrowLeft className="w-4 h-4" />
              </button>

              <div
                className="w-4 h-4 rounded-full shrink-0 border border-white/20 shadow-xs"
                style={{ backgroundColor: selectedBox.color || "#6366f1" }}
              />

              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-slate-100 text-lg leading-tight">
                    {selectedBox.name}
                  </h3>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700">
                    {getBoxTypeLabel(selectedBox.location_type)}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  {selectedBox.distinct_cards_count} {t("storagePage.uniqueCards")} •{" "}
                  {selectedBox.total_copies_count} {t("storagePage.copies")}
                  {selectedBox.max_capacity && (
                    <span>
                      {" "}
                      / {selectedBox.max_capacity} ({t("storagePage.capacity")})
                    </span>
                  )}
                  {selectedBox.description && ` • ${selectedBox.description}`}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={(e) => openEditModal(selectedBox, e)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-xs font-medium transition-colors"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>{t("storagePage.editBox")}</span>
              </button>

              <button
                onClick={(e) => openDeleteModal(selectedBox, e)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 border border-rose-800/60 text-xs font-medium transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t("storagePage.deleteBox")}</span>
              </button>
            </div>
          </div>

          {legacyPositions.some((item) => item.location_id === selectedBox.id) && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-600/40 bg-amber-950/20 p-3 text-sm">
            <p className="text-amber-100">Ci sono carte con questa posizione salvata che non risultano ancora assegnate al contenitore.</p>
            <button className="rounded-lg bg-indigo-600 px-3 py-2 font-semibold text-white" onClick={() => { setError(null); setLegacyRepair(legacyPositions.filter((item) => item.location_id === selectedBox.id)); }}>Recupera assegnazioni precedenti</button>
          </div>}
          {/* Filters Bar */}
          <div className="flex flex-wrap items-center gap-2 bg-slate-900/60 border border-slate-800/80 p-2.5 rounded-xl">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("storagePage.searchInBox")}
                className="w-full pl-8 pr-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-500 focus:outline-hidden focus:border-indigo-500"
              />
            </div>

            <select
              value={filterRarity}
              onChange={(e) => setFilterRarity(e.target.value)}
              className="bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-300 focus:outline-hidden focus:border-indigo-500"
            >
              <option value="all">{t("common.all")} {t("storagePage.filterRarity")}</option>
              <option value="common">Common</option>
              <option value="uncommon">Uncommon</option>
              <option value="rare">Rare</option>
              <option value="mythic">Mythic</option>
            </select>

            <select
              value={filterFinish}
              onChange={(e) => setFilterFinish(e.target.value)}
              className="bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-300 focus:outline-hidden focus:border-indigo-500"
            >
              <option value="all">{t("common.all")} {t("storagePage.filterFinish")}</option>
              <option value="nonfoil">{t("common.nonfoil")}</option>
              <option value="foil">{t("common.foil")}</option>
              <option value="etched">{t("common.etched")}</option>
            </select>
          </div>

          {/* Cards List in Box */}
          {filteredBoxContents.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-12 text-center">
              <Boxes className="w-10 h-10 text-slate-600 mx-auto mb-2" />
              <p className="text-slate-300 font-medium text-sm">
                {t("storagePage.noCardsInBox")}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
              {filteredBoxContents.map((card) => (
                <div
                  key={card.allocation_id}
                  className="bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-xl p-3 flex flex-col justify-between transition-all group"
                >
                  <div className="flex gap-3">
                    <div className="w-14 h-20 shrink-0 rounded-md overflow-hidden bg-slate-950 border border-slate-800 relative">
                      <CardImage
                        remoteUrl={card.image_small || card.image_url}
                        alt={card.card_name}
                        fit="cover"
                        className="w-full h-full object-cover"
                      />
                      {card.finish === "foil" && (
                        <div className="absolute top-1 right-1 bg-amber-500/80 rounded-full p-0.5">
                          <Sparkles className="w-2.5 h-2.5 text-amber-100" />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <button type="button" className="block max-w-full truncate text-left text-xs font-semibold text-slate-100 hover:text-indigo-300 hover:underline"
                        onClick={() => setInspectedId(card.inventory_item_id)}>
                        {card.printed_name || card.card_name}
                      </button>
                      <p className="text-[11px] text-slate-400 uppercase font-mono mt-0.5">
                        {card.set_code} #{card.collector_number}
                      </p>
                      <div className="flex flex-wrap items-center gap-1 mt-1.5">
                        <span className="text-[10px] px-1.5 py-0.5 rounded-sm bg-slate-800 text-slate-300 uppercase font-mono">
                          {card.condition}
                        </span>
                        {card.finish !== "nonfoil" && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-sm bg-indigo-950/80 text-indigo-300 font-medium border border-indigo-800/40">
                            {card.finish}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 pt-2 border-t border-slate-800/80 flex items-center justify-between">
                    <div className="text-xs">
                      <span className="font-bold text-indigo-400">
                        {card.allocated_quantity}
                      </span>{" "}
                      <span className="text-slate-400 text-[11px]">
                        {card.allocated_quantity === 1 ? "copia" : "copie"}
                      </span>
                      {card.total_inventory_quantity > card.allocated_quantity && (
                        <span className="text-[10px] text-slate-500 block">
                          (su {card.total_inventory_quantity} totali)
                        </span>
                      )}
                    </div>

                    <button
                      onClick={(e) => openMoveAllocated(card, e)}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium transition-colors"
                      title={t("storagePage.moveCopiesBtn")}
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5 text-indigo-400" />
                      <span>{t("storagePage.moveCopiesBtn")}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : isViewingUnassigned ? (
        /* ================= UNASSIGNED CARDS VIEW ================= */
        <div className="space-y-4">
          <div className="bg-slate-900 border border-amber-800/40 rounded-xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                onClick={backToOverview}
                className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                title={t("storagePage.backToBoxes")}
              >
                <ArrowLeft className="w-4 h-4" />
              </button>

              <PackageOpen className="w-6 h-6 text-amber-400 shrink-0" />

              <div>
                <h3 className="font-bold text-slate-100 text-lg leading-tight">
                  {t("storagePage.unassignedCards")}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {unassignedCards.length} {t("storagePage.uniqueCards")} • {totalUnassignedCopies}{" "}
                  {t("storagePage.copies")} non ancora posizionate in una scatola.
                </p>
              </div>
            </div>
          </div>

          {/* Filters Bar */}
          <div className="flex flex-wrap items-center gap-2 bg-slate-900/60 border border-slate-800/80 p-2.5 rounded-xl">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("storagePage.searchInBox")}
                className="w-full pl-8 pr-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-500 focus:outline-hidden focus:border-indigo-500"
              />
            </div>

            <select
              value={filterRarity}
              onChange={(e) => setFilterRarity(e.target.value)}
              className="bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-300 focus:outline-hidden focus:border-indigo-500"
            >
              <option value="all">{t("common.all")} {t("storagePage.filterRarity")}</option>
              <option value="common">Common</option>
              <option value="uncommon">Uncommon</option>
              <option value="rare">Rare</option>
              <option value="mythic">Mythic</option>
            </select>

            <select
              value={filterFinish}
              onChange={(e) => setFilterFinish(e.target.value)}
              className="bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-300 focus:outline-hidden focus:border-indigo-500"
            >
              <option value="all">{t("common.all")} {t("storagePage.filterFinish")}</option>
              <option value="nonfoil">{t("common.nonfoil")}</option>
              <option value="foil">{t("common.foil")}</option>
              <option value="etched">{t("common.etched")}</option>
            </select>
          </div>

          {/* Unassigned Cards List */}
          {filteredUnassignedCards.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-12 text-center">
              <Check className="w-10 h-10 text-emerald-400 mx-auto mb-2" />
              <p className="text-slate-300 font-medium text-sm">
                Tutte le carte nell'inventario sono correttamente assegnate ai tuoi contenitori!
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
              {filteredUnassignedCards.map((card) => (
                <div
                  key={card.inventory_item_id}
                  className="bg-slate-900 border border-slate-800 hover:border-amber-800/60 rounded-xl p-3 flex flex-col justify-between transition-all group"
                >
                  <div className="flex gap-3">
                    <div className="w-14 h-20 shrink-0 rounded-md overflow-hidden bg-slate-950 border border-slate-800 relative">
                      <CardImage
                        remoteUrl={card.image_small || card.image_url}
                        alt={card.card_name}
                        fit="cover"
                        className="w-full h-full object-cover"
                      />
                      {card.finish === "foil" && (
                        <div className="absolute top-1 right-1 bg-amber-500/80 rounded-full p-0.5">
                          <Sparkles className="w-2.5 h-2.5 text-amber-100" />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <button type="button" className="block max-w-full truncate text-left text-xs font-semibold text-slate-100 hover:text-indigo-300 hover:underline"
                        onClick={() => setInspectedId(card.inventory_item_id)}>
                        {card.printed_name || card.card_name}
                      </button>
                      <p className="text-[11px] text-slate-400 uppercase font-mono mt-0.5">
                        {card.set_code} #{card.collector_number}
                      </p>
                      <div className="flex flex-wrap items-center gap-1 mt-1.5">
                        <span className="text-[10px] px-1.5 py-0.5 rounded-sm bg-slate-800 text-slate-300 uppercase font-mono">
                          {card.condition}
                        </span>
                        {card.finish !== "nonfoil" && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-sm bg-indigo-950/80 text-indigo-300 font-medium border border-indigo-800/40">
                            {card.finish}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 pt-2 border-t border-slate-800/80 flex items-center justify-between">
                    <div className="text-xs">
                      <span className="font-bold text-amber-400">
                        {card.unassigned_quantity}
                      </span>{" "}
                      <span className="text-slate-400 text-[11px]">
                        {card.unassigned_quantity === 1 ? "non ass." : "non ass."}
                      </span>
                      {card.total_quantity > card.unassigned_quantity && (
                        <span className="text-[10px] text-slate-500 block">
                          (su {card.total_quantity} totali)
                        </span>
                      )}
                    </div>

                    <button
                      onClick={(e) => openMoveUnassigned(card, e)}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition-colors"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                      <span>{t("inventory.assignToBox")}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* ================= CONTAINERS GRID OVERVIEW ================= */
        <div className="space-y-4">
          {boxes.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-12 text-center">
              <Boxes className="w-12 h-12 text-slate-600 mx-auto mb-3" />
              <h3 className="text-base font-semibold text-slate-200">
                {t("storagePage.noBoxesTitle")}
              </h3>
              <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                {t("storagePage.noBoxesDesc")}
              </p>
              <button
                onClick={openCreateModal}
                className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-xs transition-all shadow-md shadow-indigo-600/20"
              >
                <Plus className="w-4 h-4" />
                <span>{t("storagePage.createBoxBtn")}</span>
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <input aria-label={italian ? "Cerca contenitore" : "Find container"} type="search"
                  placeholder={italian ? "Cerca contenitore…" : "Find container…"} value={containerQuery}
                  onChange={(event) => setContainerQuery(event.target.value)}
                  className="min-w-0 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm" />
                <div className="mana-segmented" role="group"
                  aria-label={italian ? "Vista contenitori" : "Container view"}>
                  {(["shelf", "compact"] as const).map((mode) => <button key={mode} type="button"
                    aria-pressed={overview === mode} onClick={() => {
                      setOverview(mode);
                      localStorage.setItem("manateca:storage-view", mode);
                    }}
                    className={overview === mode ? "is-active" : ""}>
                    {mode === "shelf" ? (italian ? "Scaffali" : "Shelves") : (italian ? "Elenco compatto" : "Compact list")}
                  </button>)}
                </div>
              </div>
              {visibleBoxes.length ? <div className={overview === "shelf" ? "storage-shelves" : "space-y-2"}>
                {visibleBoxes.map((box) => {
                  const capacity = box.max_capacity || 0;
                  const percentage = capacity ? Math.min(100, Math.round(box.total_copies_count / capacity * 100)) : 0;
                  const color = /^#[0-9a-f]{6}$/i.test(box.color ?? "") ? box.color : "#7375c6";
                  const type = box.location_type.toLowerCase();
                  const model = ["binder", "deckbox", "drawer", "shelf", "box"].includes(type) ? type : "other";
                  const customCover = box.image_url && !brokenImageUrls[box.image_url] ? box.image_url : null;
                  return <article key={box.id} data-container-type={model} data-has-custom-image={customCover ? "1" : undefined} className={overview === "shelf"
                    ? "storage-shelf-cell" : "flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-3"}
                    style={{ "--container-color": color } as React.CSSProperties}>
                    <button type="button" title={box.description || box.name} onClick={() => void openBoxView(box)}
                      className={overview === "shelf" ? "storage-container-button" : "flex min-w-0 flex-1 items-center gap-3 py-3 text-left"}>
                      {overview === "shelf" ? (
                        customCover ? (
                          <span aria-hidden="true" className={`storage-prop storage-prop--${model}`}>
                            <span className="storage-prop-front storage-prop-front--custom">
                              <img
                                src={customCover}
                                alt={box.name}
                                className="storage-custom-cover"
                                onError={() => setBrokenImageUrls((prev) => ({ ...prev, [customCover]: true }))}
                              />
                            </span>
                          </span>
                        ) : (
                          <span aria-hidden="true" className={`storage-prop storage-prop--${model}`}>
                            <span className="storage-prop-front"><span className="storage-prop-seal">{getBoxTypeIcon(type)}</span></span>
                          </span>
                        )
                      ) : (
                        customCover ? (
                          <img
                            src={customCover}
                            alt={box.name}
                            className="storage-compact-cover"
                            onError={() => setBrokenImageUrls((prev) => ({ ...prev, [customCover]: true }))}
                          />
                        ) : (
                          <span className="shrink-0 rounded-lg bg-slate-800 p-2 text-[var(--container-color)]">{getBoxTypeIcon(type)}</span>
                        )
                      )}
                      <span className={overview === "shelf" ? "storage-container-label" : "block min-w-0"}>
                        <span className="block truncate text-sm font-semibold text-slate-100">{box.name}</span>
                        <span className="flex min-w-0 items-center justify-center gap-1 text-[11px] text-slate-400">
                          <span className="truncate" title={getBoxTypeLabel(type)}>{getBoxTypeLabel(type)}</span>
                          <span className="shrink-0">· {formatNumber(box.total_copies_count)} {t("storagePage.copies")}</span>
                        </span>
                        {overview === "compact" && <span className="block truncate text-[11px] text-slate-400">
                          {formatNumber(box.distinct_cards_count)} {t("storagePage.uniqueCards")}
                          {capacity > 0 && ` · ${percentage}% ${t("storagePage.full")}`}
                        </span>}
                      </span>
                    </button>
                    <div className={overview === "shelf" ? "storage-container-actions" : "flex shrink-0 gap-1"}>
                      <button
                        type="button"
                        data-testid={`customize-image-${box.id}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          setImagePickerBox(box);
                        }}
                        title={t("storagePage.customizeImage")}
                        aria-label={`${t("storagePage.customizeImage")} · ${box.name}`}
                        className="rounded p-1.5 text-slate-300 hover:bg-indigo-900"
                      >
                        <ImageIcon className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={(event) => openEditModal(box, event)} title={t("storagePage.editBox")}
                        aria-label={`${t("storagePage.editBox")} · ${box.name}`} className="rounded p-1.5 text-slate-300 hover:bg-indigo-900">
                        <Edit2 className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={(event) => openDeleteModal(box, event)} title={t("storagePage.deleteBox")}
                        aria-label={`${t("storagePage.deleteBox")} · ${box.name}`} className="rounded p-1.5 text-slate-300 hover:bg-rose-950 hover:text-rose-200">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </article>;
                })}
              </div> : <p className="rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm text-slate-400">
                {italian ? "Nessun contenitore corrispondente." : "No matching containers."}
              </p>}
            </>
          )}
        </div>
      )}

      {/* ================= MODAL: CREATE / EDIT BOX ================= */}
      <Modal
        isOpen={isBoxModalOpen}
        onClose={() => setIsBoxModalOpen(false)}
        title={editingBox ? t("storagePage.editTitle") : t("storagePage.createTitle")}
      >
        <form onSubmit={handleSaveBox} className="space-y-4">
          {boxFormError && (
            <div className="p-3 bg-rose-950/60 border border-rose-800 text-rose-300 text-xs rounded-lg">
              {boxFormError}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              {t("storagePage.nameLabel")} *
            </label>
            <input
              type="text"
              value={boxName}
              onChange={(e) => setBoxName(e.target.value)}
              placeholder={t("storagePage.namePlaceholder")}
              className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-hidden focus:border-indigo-500"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                {t("storagePage.typeLabel")}
              </label>
              <select
                value={boxType}
                onChange={(e) => setBoxType(e.target.value)}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-hidden focus:border-indigo-500"
              >
                <option value="box">{t("storagePage.typeBox")}</option>
                <option value="binder">{t("storagePage.typeBinder")}</option>
                <option value="deckbox">{t("storagePage.typeDeckbox")}</option>
                <option value="drawer">{t("storagePage.typeDrawer")}</option>
                <option value="shelf">{t("storagePage.typeShelf")}</option>
                <option value="other">{t("storagePage.typeOther")}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                {t("storagePage.capacityLabel")}
              </label>
              <input
                type="number"
                min="1"
                step="1"
                value={boxCapacity}
                onChange={(e) => setBoxCapacity(e.target.value)}
                placeholder={t("storagePage.capacityPlaceholder")}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-hidden focus:border-indigo-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              {t("storagePage.colorLabel")}
            </label>
            <div className="flex items-center gap-2">
              {COLOR_PRESETS.map((color) => (
                <button
                  key={color.hex}
                  type="button"
                  onClick={() => setBoxColor(color.hex)}
                  className={`w-6 h-6 rounded-full border-2 transition-transform ${
                    boxColor.toLowerCase() === color.hex.toLowerCase()
                      ? "scale-110 border-white"
                      : "border-transparent opacity-80 hover:opacity-100"
                  }`}
                  style={{ backgroundColor: color.hex }}
                  title={color.name}
                />
              ))}
              <input
                type="color"
                value={boxColor}
                onChange={(e) => setBoxColor(e.target.value)}
                className="w-7 h-7 rounded-lg bg-transparent border-0 cursor-pointer p-0 ml-1"
                title="Colore personalizzato"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              {t("storagePage.descLabel")}
            </label>
            <textarea
              value={boxDesc}
              onChange={(e) => setBoxDesc(e.target.value)}
              placeholder={t("storagePage.descPlaceholder")}
              rows={2}
              className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-hidden focus:border-indigo-500 resize-none"
            />
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-300">{t("storagePage.customizeImage")}</span>
              <div className="flex items-center gap-2">
                {((typeof pendingBoxImage === "string" && pendingBoxImage) || (pendingBoxImage === undefined && editingBox?.image_url)) && (
                  <button
                    type="button"
                    onClick={() => setPendingBoxImage(null)}
                    className="rounded px-2 py-1 text-[11px] text-slate-300 bg-slate-800 hover:bg-slate-700"
                  >
                    {t("storagePage.imageResetDefault")}
                  </button>
                )}
                <button
                  type="button"
                  data-testid="form-customize-image-btn"
                  onClick={() => setIsFormImageCropOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-950/70 border border-indigo-500/40 px-2.5 py-1 text-xs font-medium text-indigo-200 hover:bg-indigo-900/70"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  <span>{t("storagePage.customizeImage")}</span>
                </button>
              </div>
            </div>
            {((typeof pendingBoxImage === "string" && pendingBoxImage) || (pendingBoxImage === undefined && editingBox?.image_url)) && (
              <img
                src={typeof pendingBoxImage === "string" ? pendingBoxImage : editingBox!.image_url!}
                alt={boxName || editingBox?.name || "Contenitore"}
                className="h-24 w-36 rounded-lg object-cover border border-slate-700"
              />
            )}
          </div>

          <div className="flex justify-end gap-3 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setIsBoxModalOpen(false)}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm font-medium transition-colors"
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors shadow-md shadow-indigo-600/20"
            >
              {t("storagePage.saveBtn")}
            </button>
          </div>
        </form>
      </Modal>

      {/* ================= MODAL: DELETE BOX CONFIRMATION ================= */}
      <Modal
        isOpen={deletingBox !== null}
        onClose={() => setDeletingBox(null)}
        title={t("storagePage.deleteTitle")}
      >
        {deletingBox && (
          <div className="space-y-4">
            <div className="p-3 bg-amber-950/40 border border-amber-800/60 rounded-xl text-xs text-amber-200 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-slate-100">
                  {deletingBox.name} ({deletingBox.total_copies_count} copie)
                </p>
                <p className="mt-0.5 text-slate-300">
                  {t("storagePage.deleteConfirmQuestion")}
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-800 hover:border-slate-700 bg-slate-900 cursor-pointer">
                <input
                  type="radio"
                  name="deleteMode"
                  value="unassign"
                  checked={deleteMode === "unassign"}
                  onChange={() => setDeleteMode("unassign")}
                  className="mt-0.5 text-indigo-600 focus:ring-indigo-500"
                />
                <div>
                  <span className="text-xs font-medium text-slate-200 block">
                    {t("storagePage.deleteUnassignOption")}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Nessuna carta verrà rimossa dall'inventario; tutte le copie risulteranno non assegnate.
                  </span>
                </div>
              </label>

              {boxes.filter((b) => b.id !== deletingBox.id).length > 0 && (
                <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-800 hover:border-slate-700 bg-slate-900 cursor-pointer">
                  <input
                    type="radio"
                    name="deleteMode"
                    value="reallocate"
                    checked={deleteMode === "reallocate"}
                    onChange={() => setDeleteMode("reallocate")}
                    className="mt-0.5 text-indigo-600 focus:ring-indigo-500"
                  />
                  <div className="flex-1">
                    <span className="text-xs font-medium text-slate-200 block">
                      {t("storagePage.deleteReallocateOption")}
                    </span>
                    {deleteMode === "reallocate" && (
                      <div className="mt-2">
                        <select
                          value={deleteDestinationId}
                          onChange={(e) => setDeleteDestinationId(e.target.value)}
                          className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500"
                        >
                          {boxes
                            .filter((b) => b.id !== deletingBox.id)
                            .map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.name} ({b.total_copies_count} copie attuali)
                              </option>
                            ))}
                        </select>
                      </div>
                    )}
                  </div>
                </label>
              )}
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setDeletingBox(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm font-medium transition-colors"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors shadow-md shadow-rose-600/20"
              >
                {t("storagePage.confirmDelete")}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ================= MODAL: MOVE COPIES ================= */}
      <Modal
        isOpen={movingCard !== null}
        onClose={() => setMovingCard(null)}
        title={t("storagePage.moveTitle")}
      >
        {movingCard && (
          <form onSubmit={handleConfirmMove} className="space-y-4">
            {moveError && (
              <div className="p-3 bg-rose-950/60 border border-rose-800 text-rose-300 text-xs rounded-lg">
                {moveError}
              </div>
            )}

            <div className="flex items-center gap-3 p-3 bg-slate-900 border border-slate-800 rounded-xl">
              <div className="w-12 h-16 shrink-0 rounded-md overflow-hidden bg-slate-950 border border-slate-800">
                <CardImage
                  remoteUrl={movingCard.imageSmall}
                  alt={movingCard.cardName}
                  fit="cover"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="min-w-0 flex-1">
                <h4 className="font-semibold text-slate-100 text-sm truncate">
                  {movingCard.cardName}
                </h4>
                <p className="text-xs text-slate-400 uppercase font-mono">
                  {movingCard.setCode} #{movingCard.collectorNumber}
                </p>
                <p className="text-xs text-indigo-400 mt-1">
                  Disponibili da spostare: <span className="font-bold">{movingCard.maxQuantity}</span> copie
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  {t("storagePage.fromLabel")}
                </label>
                <div className="px-3 py-2 bg-slate-900/60 border border-slate-800 rounded-lg text-xs text-slate-300">
                  {movingCard.fromBoxName}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  {t("storagePage.toLabel")} *
                </label>
                <select
                  value={targetBoxId}
                  onChange={(e) => setTargetBoxId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 focus:outline-hidden focus:border-indigo-500"
                  required
                >
                  <option value="unassigned">{t("storagePage.toUnassigned")}</option>
                  {boxes
                    .filter((b) => b.id !== movingCard.fromBoxId)
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({getBoxTypeLabel(b.location_type)})
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-slate-300">
                  {t("storagePage.quantityToMove")}
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setMoveQuantity(1)}
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px]"
                  >
                    1
                  </button>
                  <button
                    type="button"
                    onClick={() => setMoveQuantity(movingCard.maxQuantity)}
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px]"
                  >
                    Tutte ({movingCard.maxQuantity})
                  </button>
                </div>
              </div>

              <input
                type="number"
                min="1"
                max={movingCard.maxQuantity}
                value={moveQuantity}
                onChange={(e) => setMoveQuantity(parseInt(e.target.value, 10) || 1)}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-hidden focus:border-indigo-500"
              />
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setMovingCard(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm font-medium transition-colors"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors shadow-md shadow-indigo-600/20"
              >
                {t("storagePage.confirmMove")}
              </button>
            </div>
          </form>
        )}
      </Modal>
      <Modal isOpen={legacyRepair !== null} onClose={() => { if (!repairing) setLegacyRepair(null); }} title={`Recupera le assegnazioni · ${selectedBox?.name || "Contenitore"}`} maxWidth="max-w-2xl">
        <div className="space-y-4"><p>{legacyRepair?.length || 0} voci · {legacyRepair?.reduce((total,item) => total+item.quantity,0) || 0} copie</p>
          <p className="text-sm text-slate-400">Queste carte hanno già il contenitore come posizione salvata, ma non sono assegnate a nessuna scatola. Conferma per sistemarle qui; le quantità possedute restano invariate.</p>
          <div className="max-h-64 space-y-2 overflow-auto rounded-lg border border-slate-700 p-3 text-sm">{legacyRepair?.map((item) => <div key={item.id} className="flex justify-between gap-3"><span>{item.printed_name || item.card_name} · {item.set_code.toUpperCase()} #{item.collector_number}</span><b className="shrink-0">{item.quantity}×</b></div>)}</div>
          {error && <p role="alert" className="text-sm text-amber-300">{error}</p>}
          <div className="flex justify-end gap-3"><button className="rounded-lg border border-slate-600 px-4 py-2" disabled={repairing} onClick={() => setLegacyRepair(null)}>Annulla</button><button disabled={repairing || !legacyRepair?.length} className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold disabled:opacity-40" onClick={() => void repairLegacyPositions()}>{repairing ? "Assegnazione in corso…" : "Conferma assegnazioni"}</button></div>
        </div>
      </Modal>
      <Modal
        isOpen={isFormImageCropOpen}
        onClose={() => setIsFormImageCropOpen(false)}
        title={t("storagePage.customizeImageTitle")}
      >
        <ContainerImagePicker
          currentImageUrl={
            typeof pendingBoxImage === "string"
              ? pendingBoxImage
              : pendingBoxImage === null
                ? null
                : editingBox?.image_url ?? null
          }
          containerColor={boxColor}
          onConfirm={(dataUrl) => {
            setPendingBoxImage(dataUrl);
            setIsFormImageCropOpen(false);
          }}
          onResetDefault={() => {
            setPendingBoxImage(null);
            setIsFormImageCropOpen(false);
          }}
          onCancel={() => setIsFormImageCropOpen(false)}
        />
      </Modal>
      <Modal
        isOpen={imagePickerBox !== null}
        onClose={() => { if (!savingBoxImage) setImagePickerBox(null); }}
        title={imagePickerBox ? `${t("storagePage.customizeImageTitle")} · ${imagePickerBox.name}` : t("storagePage.customizeImageTitle")}
      >
        {imagePickerBox && (
          <ContainerImagePicker
            currentImageUrl={imagePickerBox.image_url ?? null}
            containerColor={imagePickerBox.color || "#6366f1"}
            saving={savingBoxImage}
            onCancel={() => setImagePickerBox(null)}
            onConfirm={async (dataUrl) => {
              setSavingBoxImage(true);
              try {
                await api.setStorageBoxImage(imagePickerBox.id, dataUrl);
                setImagePickerBox(null);
                await loadData();
              } catch (err: unknown) {
                setError(String(err));
              } finally {
                setSavingBoxImage(false);
              }
            }}
            onResetDefault={async () => {
              setSavingBoxImage(true);
              try {
                await api.clearStorageBoxImage(imagePickerBox.id);
                setImagePickerBox(null);
                await loadData();
              } catch (err: unknown) {
                setError(String(err));
              } finally {
                setSavingBoxImage(false);
              }
            }}
          />
        )}
      </Modal>
      <CardZoomModal item={inventoryRows.find((item) => item.id === inspectedId) ?? null} onClose={() => setInspectedId(null)} />
    </div>
  );
};
