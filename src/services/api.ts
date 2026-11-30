import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AddManualCardInput,
  AddScryfallCardInput,
  AddWishlistInput,
  AiDiagnosticResult,
  AiHardwareInfo,
  AiModel,
  AiSetupStatus,
  AllocatedCardDetail,
  ArtworkBulkStatus,
  ArtworkIndexingProgressDto,
  ArtworkIndexingResultDto,
  BulkMoveInput,
  CollectionSummary,
  CreateBoxInput,
  CreateLocationInput,
  DatabaseInfo,
  DetectedCardCrop,
  DiagnosticStageDto,
  ImageCacheStats,
  InventoryFilterInput,
  InventoryItemDetail,
  Location,
  MoveCopiesInput,
  ScannerDeviceInfo,
  ScanSettingsInput,
  ScryfallCard,
  ScryfallList,
  ScryfallSearchResult,
  ScryfallSet,
  SetOwnershipSummary,
  StorageBoxSummary,
  UnassignedCardDetail,
  UpdateBoxInput,
  WishlistItem,
  WishlistList,
  UpdateWishlistInput,
  CardAvailabilityDetail,
  CreateAssignmentInput,
  ReturnAssignmentInput,
} from "../types";

export const api = {
  inventoryPlacement(id: string) {
    return invoke<{ collections: string[]; boxes: [string, number][]; unassigned: number }>("inventory_placement", { id });
  },

  refreshInventoryPrices() {
    return invoke<number>("refresh_inventory_prices");
  },
  // Database Commands
  async getDbInfo(): Promise<DatabaseInfo> {
    return await invoke<DatabaseInfo>("get_db_info");
  },

  async verifyIntegrity(): Promise<string> {
    return await invoke<string>("verify_integrity");
  },

  // Collections Commands
  async listCollections(): Promise<CollectionSummary[]> {
    return await invoke<CollectionSummary[]>("list_collections");
  },

  async createCollection(name: string, description?: string): Promise<void> {
    await invoke("create_collection", { input: { name, description } });
  },

  async renameCollection(id: string, name: string, description?: string): Promise<void> {
    await invoke("rename_collection", { input: { id, name, description } });
  },

  async deleteCollection(id: string): Promise<void> {
    await invoke("delete_collection", { id });
  },

  async assignToCollection(collectionId: string, inventoryItemId: string): Promise<void> {
    await invoke("assign_to_collection", {
      collectionId,
      inventoryItemId,
    });
  },

  async removeFromCollection(collectionId: string, inventoryItemId: string): Promise<void> {
    await invoke("remove_from_collection", {
      collectionId,
      inventoryItemId,
    });
  },

  // Inventory Commands
  async getInventoryItems(search?: string, collectionId?: string): Promise<InventoryItemDetail[]> {
    return await invoke<InventoryItemDetail[]>("get_inventory_items", {
      search: search || null,
      collectionId: collectionId || null,
    });
  },

  async searchInventoryAdvanced(filter: InventoryFilterInput): Promise<InventoryItemDetail[]> {
    return await invoke<InventoryItemDetail[]>("search_inventory_advanced", { filter });
  },

  async addManualCard(input: AddManualCardInput): Promise<InventoryItemDetail> {
    return await invoke<InventoryItemDetail>("add_manual_card", { input });
  },

  async addCardFromScryfall(input: AddScryfallCardInput): Promise<InventoryItemDetail> {
    return await invoke<InventoryItemDetail>("add_card_from_scryfall", { input });
  },

  async changeInventoryPrinting(id: string, expectedPrintingId: string, input: AddScryfallCardInput): Promise<void> {
    await invoke<void>("change_inventory_printing", { id, expectedPrintingId, input });
  },

  async updateInventoryQuantity(
    id: string,
    deltaOrSet: number,
    isAbsolute = false
  ): Promise<number> {
    return await invoke<number>("update_inventory_quantity", {
      id,
      deltaOrSet,
      isAbsolute,
    });
  },

  async deleteInventoryItem(id: string): Promise<void> {
    await invoke("delete_inventory_item", { id });
  },

  async healInventoryImages(): Promise<number> {
    return await invoke<number>("heal_inventory_images");
  },

  // Card Availability & Assignments ("Disponibilità e Prestiti")
  async getCardAvailability(inventoryItemId: string): Promise<CardAvailabilityDetail> {
    return await invoke<CardAvailabilityDetail>("get_card_availability", { inventoryItemId });
  },

  async getAvailabilityByPrinting(printingId: string): Promise<CardAvailabilityDetail | null> {
    return await invoke<CardAvailabilityDetail | null>("get_availability_by_printing", { printingId });
  },

  async getAvailabilityByScryfallId(scryfallId: string): Promise<CardAvailabilityDetail | null> {
    const list = await invoke<CardAvailabilityDetail[]>("get_availability_by_scryfall_id", { scryfallId });
    return list && list.length > 0 ? list[0] : null;
  },

  async createCardAssignment(input: CreateAssignmentInput): Promise<CardAvailabilityDetail> {
    return await invoke<CardAvailabilityDetail>("create_card_assignment", { input });
  },

  async returnCardAssignment(input: ReturnAssignmentInput): Promise<CardAvailabilityDetail> {
    return await invoke<CardAvailabilityDetail>("return_card_assignment", { input });
  },

  // Locations Commands
  async listLocations(): Promise<Location[]> {
    return await invoke<Location[]>("list_locations");
  },

  async createLocation(input: CreateLocationInput): Promise<Location> {
    return await invoke<Location>("create_location", { input });
  },

  async deleteLocation(id: string): Promise<void> {
    await invoke("delete_location", { id });
  },

  // Scryfall Commands
  async scryfallAutocomplete(query: string): Promise<string[]> {
    return await invoke<string[]>("scryfall_autocomplete", { query });
  },

  async getScryfallRateLimitStatus(): Promise<{
    blocked: boolean;
    retry_after_secs: number;
    consecutive_429: number;
    message?: string | null;
  }> {
    return await invoke("get_scryfall_rate_limit_status");
  },

  async scryfallCardDetails(id: string): Promise<ScryfallSearchResult> {
    return invoke("scryfall_card_details", { id });
  },

  async scryfallSearch(
    query: string,
    page = 1,
    lang?: string | null,
    order?: string | null,
    dir?: string | null,
    unique?: string | null
  ): Promise<ScryfallSearchResult[]> {
    return await invoke<ScryfallSearchResult[]>("scryfall_search", {
      query,
      page,
      lang: lang && lang !== "any" ? lang : null,
      order: order || null,
      dir: dir || null,
      unique: unique || null,
    });
  },

  async scryfallGetPrintings(oracleId: string, printsSearchUri?: string): Promise<ScryfallSearchResult[]> {
    return await invoke<ScryfallSearchResult[]>("scryfall_get_printings", { oracleId, printsSearchUri });
  },

  async getPrintings(oracleId: string): Promise<ScryfallSearchResult[]> {
    return await invoke<ScryfallSearchResult[]>("scryfall_get_printings", { oracleId });
  },

  async scryfallGetPrintingsByName(cardName: string): Promise<ScryfallSearchResult[]> {
    return await invoke<ScryfallSearchResult[]>("scryfall_get_printings_by_name", { cardName });
  },

  async getPrintingsByName(cardName: string): Promise<ScryfallSearchResult[]> {
    return await invoke<ScryfallSearchResult[]>("scryfall_get_printings_by_name", { cardName });
  },

  async scryfallGetCard(setCode: string, collectorNumber: string, lang?: string | null): Promise<ScryfallCard> {
    return await invoke<ScryfallCard>("scryfall_get_card", {
      setCode,
      collectorNumber,
      lang: lang && lang !== "any" ? lang : null,
    });
  },

  // Image Cache Commands
  async getCardImage(
    scryfallId: string,
    remoteUrl?: string | null,
    size?: string | null,
    cacheOnly = false,
  ): Promise<string | null> {
    return await invoke<string | null>("get_card_image", {
      scryfallId,
      remoteUrl: remoteUrl || null,
      size: size || null,
      cacheOnly,
    });
  },

  async clearCardImageCache(): Promise<number> {
    return await invoke<number>("clear_card_image_cache");
  },

  async getCardImageCacheStats(): Promise<ImageCacheStats> {
    return await invoke<ImageCacheStats>("get_card_image_cache_stats");
  },

  // Scanner & Acquisition Commands
  async scannerListDevices(): Promise<ScannerDeviceInfo[]> {
    return await invoke<ScannerDeviceInfo[]>("scanner_list_devices");
  },

  async scannerScanFlatbed(
    deviceId?: string | null,
    dpi?: number | null,
    settings?: ScanSettingsInput | null
  ): Promise<DetectedCardCrop[]> {
    return await invoke<DetectedCardCrop[]>("scanner_scan_flatbed", {
      deviceId: deviceId || null,
      dpi: dpi || null,
      settings: settings || null,
    });
  },

  async scannerProcessFrame(
    imageBase64: string,
    settings?: ScanSettingsInput | null
  ): Promise<DetectedCardCrop[]> {
    return await invoke<DetectedCardCrop[]>("scanner_process_frame", {
      imageBase64,
      settings: settings || null,
    });
  },

  async scannerDetectLiveFrame(imageBase64: string): Promise<Array<{
    bounding_box: { x: number; y: number; width: number; height: number };
    corners: [number, number][];
    confidence_score: number;
    sharpness_score: number;
  }>> {
    return await invoke("scanner_detect_card_live", { imageBase64 });
  },

  async scannerImportBatch(
    filePaths: string[],
    settings?: ScanSettingsInput | null
  ): Promise<DetectedCardCrop[]> {
    return await invoke<DetectedCardCrop[]>("scanner_import_batch", {
      filePaths,
      settings: settings || null,
    });
  },

  async scannerRetryCrop(
    cropId: string,
    imagePath: string,
    rotationDegrees: number,
    manualOrientation = false,
    sourceImagePath?: string | null,
    settings?: ScanSettingsInput | null
  ): Promise<DetectedCardCrop> {
    return await invoke<DetectedCardCrop>("scanner_retry_crop", {
      cropId,
      imagePath,
      rotationDegrees,
      manualOrientation,
      sourceImagePath: sourceImagePath || null,
      settings: settings || null,
    });
  },

  async scannerSaveDiagnosticStage(
    stage: string,
    imageBase64: string,
    width?: number,
    height?: number
  ): Promise<DiagnosticStageDto> {
    return await invoke<DiagnosticStageDto>("scanner_save_diagnostic_stage", {
      stage,
      imageBase64,
      width: width || null,
      height: height || null,
    });
  },

  async scannerCheckArtworkBulkStatus(): Promise<ArtworkBulkStatus> {
    return await invoke<ArtworkBulkStatus>("scanner_check_artwork_bulk_status");
  },

  async scannerSyncArtworkIndex(
    downloadUri: string,
    remoteUpdatedAt: string
  ): Promise<number> {
    return await invoke<number>("scanner_sync_artwork_index", {
      downloadUri,
      remoteUpdatedAt,
    });
  },

  async scannerSeedArtworksFromCache(): Promise<number> {
    return await invoke<number>("scanner_seed_artworks_from_cache");
  },

  async scannerSeedReferenceTestFixtures(): Promise<number> {
    return await invoke<number>("scanner_seed_test_fixtures");
  },

  async scannerIndexCachedArtworks(): Promise<number> {
    return await invoke<number>("scanner_index_cached_artworks");
  },

  async scannerBuildArtworkIndex(limit?: number, device?: string): Promise<ArtworkIndexingResultDto> {
    return await invoke<ArtworkIndexingResultDto>("scanner_build_artwork_index", { limit, device });
  },

  async onArtworkIndexingProgress(
    handler: (payload: ArtworkIndexingProgressDto) => void
  ): Promise<UnlistenFn> {
    return await listen<ArtworkIndexingProgressDto>("artwork-indexing-progress", (event) => {
      handler(event.payload);
    });
  },

  async scannerSaveFrameDataUrl(dataUrl: string): Promise<string> {
    return await invoke<string>("scanner_save_frame_data_url", { dataUrl });
  },

  async openExternalUrl(url: string): Promise<void> {
    try {
      await invoke<void>("open_external_url", { url });
    } catch (err) {
      console.warn("Failed to open external URL via Tauri command, attempting browser fallback:", err);
      window.open(url, "_blank", "noopener,noreferrer");
    }
  },

  // Set Explorer Commands
  async getScryfallSets(forceRefresh?: boolean): Promise<ScryfallSet[]> {
    return await invoke<ScryfallSet[]>("get_scryfall_sets", {
      forceRefresh: forceRefresh || false,
    });
  },

  async getSetCards(setCode: string, page?: number, language?: string): Promise<ScryfallList<ScryfallSearchResult>> {
    return await invoke<ScryfallList<ScryfallSearchResult>>("get_set_cards", {
      setCode,
      page: page || 1,
      language,
    });
  },

  async getSetOwnershipSummary(setCode: string): Promise<SetOwnershipSummary> {
    return await invoke<SetOwnershipSummary>("get_set_ownership_summary", {
      setCode,
    });
  },

  // Wishlist Commands
  async getWishlist(): Promise<WishlistItem[]> {
    return await invoke<WishlistItem[]>("get_wishlist");
  },

  async getWishlists(): Promise<WishlistList[]> {
    return await invoke<WishlistList[]>("list_wishlists");
  },

  async saveWishlist(id: string | null, name: string): Promise<WishlistList> {
    return await invoke<WishlistList>("save_wishlist", { id, name });
  },

  async deleteWishlist(id: string): Promise<void> {
    await invoke("delete_wishlist", { id });
  },

  async addToWishlist(input: AddWishlistInput, listId?: string): Promise<WishlistItem> {
    return await invoke<WishlistItem>("add_to_wishlist", { input, listId });
  },

  async editWishlistItem(id: string, input: UpdateWishlistInput): Promise<void> {
    await invoke("edit_wishlist_item", { id, input });
  },

  async updateWishlistItem(
    id: string,
    quantity: number,
    notes?: string
  ): Promise<WishlistItem> {
    return await invoke<WishlistItem>("update_wishlist_item", {
      id,
      quantity,
      notes: notes || null,
    });
  },

  async deleteWishlistItem(id: string): Promise<void> {
    await invoke("delete_wishlist_item", { id });
  },

  async moveWishlistToInventory(
    wishlistId: string,
    input: AddScryfallCardInput
  ): Promise<InventoryItemDetail> {
    return await invoke<InventoryItemDetail>("move_wishlist_to_inventory", {
      wishlistId,
      input,
    });
  },

  // Physical Storage (Libreria / Storage Boxes) Commands
  async getStorageBoxes(): Promise<StorageBoxSummary[]> {
    return await invoke<StorageBoxSummary[]>("get_storage_boxes");
  },

  async createStorageBox(input: CreateBoxInput): Promise<StorageBoxSummary> {
    return await invoke<StorageBoxSummary>("create_storage_box", { input });
  },

  async renameStorageBox(input: UpdateBoxInput): Promise<void> {
    await invoke("rename_storage_box", { input });
  },

  async setStorageBoxImage(id: string, imageDataUrl: string): Promise<string> {
    return await invoke<string>("set_storage_box_image", { id, imageDataUrl });
  },

  async clearStorageBoxImage(id: string): Promise<void> {
    await invoke("clear_storage_box_image", { id });
  },

  async deleteStorageBox(id: string, destinationBoxId?: string | null): Promise<void> {
    await invoke("delete_storage_box", {
      id,
      destinationBoxId: destinationBoxId || null,
    });
  },

  async getBoxContents(boxId: string): Promise<AllocatedCardDetail[]> {
    return await invoke<AllocatedCardDetail[]>("get_box_contents", { boxId });
  },

  async getUnassignedCards(): Promise<UnassignedCardDetail[]> {
    return await invoke<UnassignedCardDetail[]>("get_unassigned_cards");
  },

  async moveCopies(input: MoveCopiesInput): Promise<void> {
    await invoke("move_copies", { input });
  },

  async bulkMoveStorage(input: BulkMoveInput): Promise<number> {
    return await invoke<number>("bulk_move_storage", { input });
  },

  // Artificial Intelligence & Local Model Management
  async aiGetSystemInfo(): Promise<AiHardwareInfo> {
    return await invoke<AiHardwareInfo>("ai_get_system_info");
  },

  async aiGetModelsStatus(): Promise<AiModel[]> {
    return await invoke<AiModel[]>("ai_get_models_status");
  },

  async aiStartDownloadModel(modelId: string): Promise<void> {
    await invoke("ai_start_download_model", { modelId });
  },

  async aiCancelDownloadModel(modelId: string): Promise<void> {
    await invoke("ai_cancel_download_model", { modelId });
  },

  async aiDeleteModel(modelId: string): Promise<void> {
    await invoke("ai_delete_model", { modelId });
  },

  async aiSetActiveModel(modelId: string): Promise<void> {
    await invoke("ai_set_active_model", { modelId });
  },

  async aiRunDiagnosticTest(device?: string): Promise<AiDiagnosticResult> {
    return await invoke<AiDiagnosticResult>("ai_run_diagnostic_test", { device: device || null });
  },

  async aiGetSetupStatus(): Promise<AiSetupStatus> {
    return await invoke<AiSetupStatus>("ai_get_setup_status");
  },

  async aiDismissSetup(): Promise<void> {
    await invoke("ai_dismiss_setup");
  },
};
