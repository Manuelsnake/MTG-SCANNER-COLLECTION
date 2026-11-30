export interface DatabaseInfo {
  path: string;
  schema_version: number;
  cards_count: number;
  printings_count: number;
  inventory_count: number;
  total_card_quantity: number;
  collections_count: number;
  locations_count: number;
  integrity_status: string;
}

export interface CollectionSummary {
  id: string;
  name: string;
  description: string | null;
  total_items: number;
  total_quantity: number;
  created_at: string;
  updated_at: string;
}

export interface InventoryItemDetail {
  id: string;
  printing_id: string;
  card_id: string;
  scryfall_id?: string | null;
  card_name: string;
  printed_name?: string | null;
  set_code: string;
  collector_number: string;
  set_name: string;
  rarity?: string | null;
  mana_cost?: string | null;
  image_url?: string | null;
  image_small?: string | null;
  image_art_crop?: string | null;
  local_image_path?: string | null;
  image_status?: string | null;
  card_faces?: string | null;
  quantity: number;
  language: string;
  finish: string;
  condition: string;
  acquisition_date: string | null;
  purchase_price: number | null; // Cents (e.g. 150 = €1.50)
  currency: string;
  location_id: string | null;
  location_name: string | null;
  notes: string | null;
  collection_ids: string[];
  type_line?: string | null;
  price_eur?: number | null; // Cents
  price_usd?: number | null; // Cents
  cmc?: number | null;
  power?: string | null;
  toughness?: string | null;
  loyalty?: string | null;
  colors?: string[];
  color_identity?: string[];
  oracle_text?: string | null;
  artist?: string | null;
  edhrec_rank?: number | null;
  created_at: string;
  updated_at: string;
}

export interface AddManualCardInput {
  card_name: string;
  set_code: string;
  collector_number: string;
  set_name: string;
  quantity: number;
  language: string;
  finish: string;
  condition: string;
  purchase_price?: number | null;
  currency?: string | null;
  location_id?: string | null;
  notes?: string | null;
}

export interface ScryfallCardFace {
  name: string;
  printed_name?: string | null;
  printed_text?: string | null;
  printed_type_line?: string | null;
  mana_cost?: string | null;
  type_line?: string | null;
  oracle_text?: string | null;
  colors?: string[];
  image_uris?: {
    small?: string;
    normal?: string;
    large?: string;
    png?: string;
    art_crop?: string;
    border_crop?: string;
  };
}

export interface ScryfallSearchResult {
  scryfall_id: string;
  oracle_id: string | null;
  name: string;
  printed_name?: string | null;
  printed_text?: string | null;
  printed_type_line?: string | null;
  lang?: string;
  set_code: string;
  set_name: string;
  collector_number: string;
  released_at: string | null;
  rarity: string | null;
  mana_cost: string | null;
  type_line: string | null;
  oracle_text?: string | null;
  colors: string[];
  color_identity?: string[];
  cmc?: number | null;
  power?: string | null;
  toughness?: string | null;
  loyalty?: string | null;
  edhrec_rank?: number | null;
  image_url: string | null;
  image_small: string | null;
  image_art_crop: string | null;
  card_faces?: ScryfallCardFace[] | string | null;
  is_paper?: boolean;
  digital?: boolean;
  artist?: string | null;
  finishes: string[];
  price_eur: number | null; // Cents
  price_eur_foil: number | null; // Cents
  price_usd?: number | null; // Cents
  price_usd_foil?: number | null; // Cents
  prints_search_uri?: string | null;
  purchase_uris?: Record<string, string> | null;
  legalities?: Record<string, string> | null;
  scryfall_uri: string | null;
}

export interface ScryfallCard {
  id: string;
  oracle_id?: string | null;
  name: string;
  printed_name?: string | null;
  printed_text?: string | null;
  printed_type_line?: string | null;
  lang: string;
  released_at?: string | null;
  layout?: string | null;
  mana_cost?: string | null;
  cmc?: number | null;
  type_line?: string | null;
  oracle_text?: string | null;
  colors?: string[] | null;
  color_identity?: string[] | null;
  set: string;
  set_name: string;
  collector_number: string;
  rarity: string;
  finishes: string[];
  scryfall_uri?: string | null;
  prices?: Partial<Record<"eur" | "eur_foil" | "eur_etched" | "usd" | "usd_foil" | "usd_etched", string | null>> | null;
  purchase_uris?: Record<string, string> | null;
}

export interface AddScryfallCardInput {
  scryfall_id: string;
  oracle_id?: string | null;
  card_name: string;
  printed_name?: string | null;
  set_code: string;
  collector_number: string;
  set_name: string;
  release_date?: string | null;
  layout?: string | null;
  rarity?: string | null;
  mana_cost?: string | null;
  type_line?: string | null;
  image_url?: string | null;
  image_small?: string | null;
  image_art_crop?: string | null;
  card_faces?: ScryfallCardFace[] | string | null;
  quantity: number;
  language: string;
  finish: string;
  condition: string;
  purchase_price?: number | null;
  currency?: string | null;
  location_id?: string | null;
  notes?: string | null;
  collection_ids: string[];
}

export interface InventoryFilterInput {
  search?: string | null;
  collection_id?: string | null;
  types?: string[] | null;
  colors?: string[] | null;
  color_mode?: string | null; // 'contains' | 'exact' | 'at_least_one' | 'exclude' | 'colorless'
  identity?: string[] | null;
  identity_mode?: string | null; // 'commander' | 'exact' | 'at_least_one' | 'colorless'
  rarities?: string[] | null;
  set_code?: string | null;
  cmc_op?: string | null;
  cmc_val?: number | null;
  pow_op?: string | null;
  pow_val?: string | null;
  tou_op?: string | null;
  tou_val?: string | null;
  loy_op?: string | null;
  loy_val?: string | null;
  price_min?: number | null; // Cents
  price_max?: number | null; // Cents
  price_currency?: string | null; // 'EUR' | 'USD'
  language?: string | null;
  finish?: string | null;
  condition?: string | null;
  location_id?: string | null;
  quantity_op?: string | null;
  quantity_value?: number | null;
  oracle_text?: string | null;
  artist?: string | null;
  sort_field?: string | null;
  sort_direction?: string | null;
}

export interface SearchFilterState {
  query: string;
  scope: "collection" | "scryfall";
  types: string[]; // ["Creature", "Instant", etc.]
  colors: string[]; // ["W", "U", "B", "R", "G"]
  colorMode: "contains" | "exact" | "at_least_one" | "exclude" | "colorless";
  colorIdentity: string[];
  identityMode: "commander" | "exact" | "at_least_one" | "colorless";
  rarities: string[]; // ["common", "uncommon", "rare", "mythic", "special", "bonus"]
  setCode: string;
  cmcOp: string;
  cmcVal: string;
  powOp: string;
  powVal: string;
  touOp: string;
  touVal: string;
  loyOp: string;
  loyVal: string;
  priceCurrency: "EUR" | "USD";
  priceMin: string;
  priceMax: string;
  language: string;
  finish: string;
  condition: string;
  locationId: string;
  quantityOp: string;
  quantityVal: string;
  oracleText: string;
  artist: string;
  sortField: string;
  sortDirection: "asc" | "desc";
  viewMode: CollectionViewMode;
}

export type CollectionViewMode = "grid" | "compact" | "list" | "gallery" | "library";

export interface ImageCacheStats {
  total_images: number;
  total_bytes: number;
  cache_dir: string;
}

export interface Location {
  id: string;
  name: string;
  location_type: string;
  parent_id: string | null;
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateLocationInput {
  name: string;
  location_type: string;
  parent_id?: string | null;
  description?: string | null;
}

export type ActiveTab =
  | "dashboard"
  | "decks"
  | "duels"
  | "labs"
  | "assistant"
  | "inventory"
  | "scanner"
  | "sets"
  | "wishlist"
  | "collections"
  | "storage"
  | "locations"
  | "settings";

export interface StorageBoxSummary {
  id: string;
  name: string;
  location_type: string;
  description?: string | null;
  color?: string | null;
  max_capacity?: number | null;
  image_url?: string | null;
  distinct_cards_count: number;
  total_copies_count: number;
  created_at: string;
  updated_at: string;
}

export interface CreateBoxInput {
  name: string;
  location_type: string;
  description?: string | null;
  color?: string | null;
  max_capacity?: number | null;
}

export interface UpdateBoxInput {
  id: string;
  name: string;
  location_type: string;
  description?: string | null;
  color?: string | null;
  max_capacity?: number | null;
}

export interface AllocatedCardDetail {
  inventory_item_id: string;
  allocation_id: string;
  allocated_quantity: number;
  total_inventory_quantity: number;
  card_name: string;
  printed_name?: string | null;
  set_code: string;
  collector_number: string;
  set_name: string;
  rarity?: string | null;
  mana_cost?: string | null;
  type_line?: string | null;
  image_url?: string | null;
  image_small?: string | null;
  condition: string;
  finish: string;
  language: string;
  box_id: string;
  box_name: string;
}

export interface UnassignedCardDetail {
  inventory_item_id: string;
  total_quantity: number;
  allocated_quantity: number;
  unassigned_quantity: number;
  card_name: string;
  printed_name?: string | null;
  set_code: string;
  collector_number: string;
  set_name: string;
  rarity?: string | null;
  mana_cost?: string | null;
  type_line?: string | null;
  image_url?: string | null;
  image_small?: string | null;
  condition: string;
  finish: string;
  language: string;
}

export interface MoveCopiesInput {
  inventory_item_id: string;
  from_box_id?: string | null;
  to_box_id?: string | null;
  quantity: number;
}

export interface BulkMoveItemQuantity {
  inventory_item_id: string;
  quantity: number;
}

export interface BulkMoveInput {
  inventory_item_ids: string[];
  from_box_id?: string | null;
  to_box_id?: string | null;
  all_copies: boolean;
  quantity_per_card?: number | null;
  item_quantities?: BulkMoveItemQuantity[] | null;
}

export interface ScryfallList<T> {
  object: string;
  total_cards?: number;
  has_more: boolean;
  next_page?: string | null;
  data: T[];
}

export interface ScryfallSet {
  id: string;
  code: string;
  name: string;
  set_type: string;
  released_at?: string | null;
  card_count: number;
  digital?: boolean | null;
  foil_only?: boolean | null;
  nonfoil_only?: boolean | null;
  scryfall_uri?: string | null;
  icon_svg_uri?: string | null;
  search_uri?: string | null;
}

export interface WishlistList {
  id: string;
  name: string;
}

export interface WishlistItem {
  id: string;
  list_id: string;
  scryfall_id: string;
  oracle_id?: string | null;
  card_name: string;
  printed_name?: string | null;
  set_code: string;
  collector_number: string;
  set_name: string;
  rarity?: string | null;
  mana_cost?: string | null;
  type_line?: string | null;
  image_url?: string | null;
  image_small?: string | null;
  desired_quantity: number;
  preferred_language: string;
  preferred_finish: string;
  condition_target: string;
  estimated_price_eur?: number | null; // Cents
  estimated_price_usd?: number | null; // Cents
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AddWishlistInput {
  scryfall_id: string;
  oracle_id?: string | null;
  card_name: string;
  printed_name?: string | null;
  set_code: string;
  collector_number: string;
  set_name: string;
  rarity?: string | null;
  mana_cost?: string | null;
  type_line?: string | null;
  image_url?: string | null;
  image_small?: string | null;
  desired_quantity: number;
  preferred_language?: string | null;
  preferred_finish?: string | null;
  condition_target?: string | null;
  estimated_price_eur?: number | null;
  estimated_price_usd?: number | null;
  notes?: string | null;
}

export interface UpdateWishlistInput {
  desired_quantity: number;
  preferred_language?: string | null;
  preferred_finish?: string | null;
  condition_target?: string | null;
  notes?: string | null;
}

export interface WishlistSummaryItem {
  wishlist_id: string;
  desired_quantity: number;
}

export interface SetOwnershipSummary {
  set_code: string;
  total_cards: number;
  owned_unique: number;
  owned_total_quantity: number;
  owned_counts: Record<string, number>;
  wishlist_items: Record<string, WishlistSummaryItem>;
}

export type SetCardStatus = "all" | "owned" | "missing" | "wanted";

export type AcquisitionSource = "webcam" | "obs" | "scanner" | "import";

export type ScanMode = "quick" | "normal";

export interface ScannerSettings {
  scanMode: ScanMode;
  setLock: string; // e.g. "LTR", "MH3" or ""
  preferredLanguage: string; // e.g. "it", "en", "any"
  foilPreference: "auto" | "nonfoil" | "foil";
  confidenceThreshold: number; // 0.50 to 0.95
  audioFeedback: boolean;
  autoCapture: boolean;
  cooldownSeconds: number;
  stabilizationMs?: number; // 200 to 1000 ms (default 380 ms)
  workspaceMode: "single_card" | "multi_card";
  diagnosticMode: boolean;
}

export interface ScanSettingsInput {
  scan_mode?: string | null;
  set_lock?: string | null;
  preferred_language?: string | null;
  foil_preference?: string | null;
  confidence_threshold?: number | null;
  acquisition_source?: "flatbed" | "webcam" | "file" | "obs" | "scanner" | "import" | null;
  workspace_mode?: "single_card" | "multi_card" | null;
  diagnostic_mode?: boolean | null;
}

export interface PipelineDiagnostic {
  enabled: boolean;
  workspace_mode: string;
  segmentation_performed: boolean;
  artwork_calls_count: number;
  ocr_calls_count: number;
  stage_produced_identity: string; // "artwork" | "ocr_fallback" | "unresolved"
  artwork_confidence: number;
  ocr_confidence?: number | null;
  is_accepted: boolean;
  card_crop_width: number;
  card_crop_height: number;
  artwork_crop_width: number;
  artwork_crop_height: number;
  diagnostic_image_paths: string[];
  model_name?: string | null;
  neural_embedding_used?: boolean;
  corners?: [number, number][] | null;
  card_aspect_ratio?: number | null;
  detection_confidence?: number | null;
  perspective_corrected?: boolean | null;
  artwork_indexed_count?: number;
  candidate_rejection_reason?: string | null;
  top_artwork_candidate?: string | null;
  top_artwork_score?: number | null;
  frame_width?: number | null;
  frame_height?: number | null;
  sharpness_score?: number | null;
}

export interface ArtworkMatchCandidate {
  illustration_id: string;
  scryfall_id: string;
  oracle_id: string;
  card_name: string;
  set_code: string;
  collector_number: string;
  image_art_crop_uri: string;
  visual_similarity: number;
  hamming_distance?: number;
}

export interface ArtworkBulkStatus {
  bulk_type: string;
  remote_updated_at: string;
  remote_download_uri: string;
  compressed_size_bytes: number;
  local_total_records: number;
  local_indexed_records: number;
  last_sync_completed_at: string | null;
  update_available: boolean;

  total_card_records: number;
  unique_artworks_count: number;
  downloaded_images_count: number;
  generated_descriptors_count: number;
  indexed_artworks_count: number;
  failed_records_count: number;
  skipped_records_count: number;
  is_engine_ready: boolean;
  download_completed: boolean;
  import_completed: boolean;
  indexing_completed: boolean;

  oracle_identities_count?: number;
  active_index_version?: number;
  index_file_size_bytes?: number;
  engine_loaded?: boolean;
  has_embeddings_count?: number;
  all_cards_bulk_updated_at?: string | null;
  oracle_cards_bulk_updated_at?: string | null;
}

export interface ArtworkIndexingProgressDto {
  stage: string;
  db_path: string;
  worker_path: string;
  total_eligible: number;
  processed: number;
  downloaded: number;
  cached: number;
  phash_count: number;
  embeddings_count: number;
  failures: number;
  current_card: string | null;
  error: string | null;
}

export interface ArtworkIndexingResultDto {
  success: boolean;
  db_path: string;
  worker_path: string;
  eligible_count: number;
  indexed_count: number;
  total_indexed: number;
  downloaded_count: number;
  cached_count: number;
  phash_count: number;
  embeddings_count: number;
  failures_count: number;
  device_used: string;
  model_loaded: boolean;
  exit_code: number;
  error_message: string | null;
}

export interface DetectedCardCrop {
  id: string;
  acquisition_error?: string | null;
  source_image_path?: string | null;
  crop_image_url: string; // Base64 data URL or local asset path
  crop_image_path?: string | null;
  bounding_box: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  orientation_degrees: number;
  ocr_raw_text?: string | null;
  ocr_cleaned_title?: string | null;
  ocr_bottom_info?: string | null;
  phash_64?: string | null;
  dhash_h_64?: string | null;
  dhash_v_64?: string | null;
  visual_similarity_score?: number | null;
  best_artwork_match?: ArtworkMatchCandidate | null;
  detected_language?: string | null;
  confidence_score: number; // 0.0 - 1.0
  confidence_status: "high" | "likely" | "candidates" | "low" | "no_match" | "processing";
  scan_mode: ScanMode;
  is_auto_selected: boolean;
  suggested_card?: ScryfallSearchResult | null;
  candidate_cards: ScryfallSearchResult[];
  selected_printing?: ScryfallSearchResult | null;
  quantity: number;
  language: string;
  finish: string;
  condition: string;
  location_id?: string | null;
  collection_ids: string[];
  diagnostic?: PipelineDiagnostic | null;
}

export interface ScannerDeviceInfo {
  id: string;
  name: string;
  manufacturer?: string | null;
  device_type: "flatbed" | "feeder" | "unknown";
  is_default: boolean;
  status: string;
}

export interface ScanningRoi {
  x: number; // 0.0 to 1.0 (normalized)
  y: number; // 0.0 to 1.0 (normalized)
  width: number; // 0.0 to 1.0 (normalized)
  height: number; // 0.0 to 1.0 (normalized)
}

/**
 * Canonical 100% full-frame ROI with zero digital magnification and 0% pixel loss.
 */
export const FULL_FRAME_ROI: Readonly<ScanningRoi> = Object.freeze({
  x: 0.0,
  y: 0.0,
  width: 1.0,
  height: 1.0,
});

/**
 * Standard Magic card aspect ratio (63:88) preset for fixed card holders or user-guided framing.
 */
export const CARD_SIZED_ROI_PRESET: Readonly<ScanningRoi> = Object.freeze({
  x: 0.355,
  y: 0.14,
  width: 0.29,
  height: 0.72,
});

/**
 * Detects whether an ROI matches the legacy defective automatic crop (0.29w x 0.72h)
 * which unintentionally discarded ~79.2% of pixels and caused 3.45x digital magnification.
 */
export function isLegacyDefectiveRoi(roi?: ScanningRoi | null): boolean {
  if (!roi) return false;
  const closeWidth = Math.abs(roi.width - 0.29) < 0.025;
  const closeHeight = Math.abs(roi.height - 0.72) < 0.035;
  const closeX = Math.abs(roi.x - 0.355) < 0.035;
  const closeY = Math.abs(roi.y - 0.14) < 0.035;
  return (closeWidth && closeHeight) || (closeX && closeY && closeWidth);
}

/**
 * Checks whether an ROI corresponds to the canonical 100% full-frame region.
 */
export function isFullFrameRoi(roi?: ScanningRoi | null): boolean {
  if (!roi) return false;
  return (
    Math.abs(roi.x) < 0.005 &&
    Math.abs(roi.y) < 0.005 &&
    Math.abs(roi.width - 1.0) < 0.005 &&
    Math.abs(roi.height - 1.0) < 0.005
  );
}

export interface CameraCalibration {
  deviceId: string;
  resolution: string;
  zoom: number; // 1.0 to 4.0
  zoomType?: "hardware" | "digital";
  roi: ScanningRoi;
  hardwareZoomSupported: boolean;
  rotation?: number; // 0, 90, 180, 270
  flipHorizontal?: boolean;
  flipVertical?: boolean;
  focusSettings?: {
    mode?: string;
    distance?: number;
  };
  exposureSettings?: {
    mode?: string;
    compensation?: number;
  };
  calibratedAt: string;
}

export interface CameraCapabilitiesInfo {
  hardwareZoomSupported: boolean;
  zoomRange?: { min: number; max: number; step: number };
  focusModes?: string[];
  focusDistanceRange?: { min: number; max: number; step: number };
  exposureModes?: string[];
  exposureCompensationRange?: { min: number; max: number; step: number };
  whiteBalanceModes?: string[];
  colorTemperatureRange?: { min: number; max: number; step: number };
}

export interface SupportedLanguage {
  code: string;
  name: string;
  nativeName: string;
}

export interface DiagnosticStageDto {
  stage_name: string;
  file_path: string;
  width: number;
  height: number;
  file_size_bytes: number;
}

export const SUPPORTED_LANGUAGES: SupportedLanguage[] = [
  { code: "any", name: "Any Language", nativeName: "Tutte le lingue" },
  { code: "en", name: "English", nativeName: "English" },
  { code: "it", name: "Italian", nativeName: "Italiano" },
  { code: "fr", name: "French", nativeName: "Français" },
  { code: "de", name: "German", nativeName: "Deutsch" },
  { code: "es", name: "Spanish", nativeName: "Español" },
  { code: "pt", name: "Portuguese", nativeName: "Português" },
  { code: "ja", name: "Japanese", nativeName: "日本語" },
  { code: "ko", name: "Korean", nativeName: "한국어" },
  { code: "ru", name: "Russian", nativeName: "Русский" },
  { code: "zhs", name: "Simplified Chinese", nativeName: "简体中文" },
  { code: "zht", name: "Traditional Chinese", nativeName: "繁體中文" },
  { code: "he", name: "Hebrew", nativeName: "עברית" },
  { code: "la", name: "Latin", nativeName: "Latina" },
  { code: "grc", name: "Ancient Greek", nativeName: "Ἑλληνική" },
  { code: "ar", name: "Arabic", nativeName: "العربية" },
  { code: "sa", name: "Sanskrit", nativeName: "संस्कृतम्" },
  { code: "ph", name: "Phyrexian", nativeName: "Phyrexian" },
];

export type ModelInstallState =
  | { status: "not_installed" }
  | {
      status: "downloading";
      data: {
        progress_pct: number;
        bytes_downloaded: number;
        total_bytes: number;
        speed_bps: number;
      };
    }
  | { status: "verifying" }
  | { status: "installing" }
  | {
      status: "ready";
      data: {
        active: boolean;
        local_path: string;
        file_size_bytes: number;
        installed_at: string;
      };
    }
  | {
      status: "update_available";
      data: {
        current_version: string;
        new_version: string;
      };
    }
  | {
      status: "error";
      data: {
        message: string;
      };
    };

export interface AiModel {
  id: string;
  name: string;
  version: string;
  description: string;
  category: "recommended" | "lightweight" | "high_performance";
  format: string;
  file_size_bytes: number;
  sha256: string;
  download_url: string;
  input_resolution: [number, number];
  embedding_dim: number;
  license: string;
  supports_directml: boolean;
  supports_cpu: boolean;
  state: ModelInstallState;
  is_active: boolean;
}

export interface AiHardwareInfo {
  os: string;
  cpu_name: string;
  cpu_cores: number;
  cpu_threads: number;
  total_ram_mb: number;
  free_ram_mb: number;
  gpu_name: string;
  gpu_vendor: string;
  gpu_vram_mb: number;
  directml_supported: boolean;
  recommended_backend: string;
  available_backends: string[];
  models_disk_free_mb: number;
  models_storage_path: string;
}

export interface AiDiagnosticResult {
  success: boolean;
  model_id: string;
  model_name: string;
  model_path: string;
  execution_provider: string;
  model_load_time_ms: number;
  inference_latency_ms: number;
  embedding_dimension: number;
  artwork_index_count: number;
  test_match_name?: string | null;
  test_match_confidence: number;
  error_message?: string | null;
  timestamp: string;
}

export interface AiSetupStatus {
  is_model_installed: boolean;
  active_model_id?: string | null;
  is_artwork_index_ready: boolean;
  indexed_artworks_count: number;
  hardware: AiHardwareInfo;
  setup_dismissed: boolean;
}


export interface CardAssignment {
  id: string;
  inventory_item_id: string;
  quantity: number;
  active_quantity: number;
  assignment_type: 'personal' | 'loan' | string;
  recipient: string;
  destination?: string | null;
  notes?: string | null;
  status: 'active' | 'partially_returned' | 'returned' | string;
  assigned_at: string;
  updated_at: string;
}

export interface CardAssignmentEvent {
  id: string;
  assignment_id: string;
  inventory_item_id: string;
  event_type: 'assigned' | 'partial_return' | 'returned';
  quantity: number;
  recipient: string;
  destination?: string | null;
  assignment_type: string;
  notes?: string | null;
  created_at: string;
}

export interface CardAvailabilityDetail {
  inventory_item_id: string;
  printing_id: string;
  scryfall_id?: string | null;
  card_name: string;
  printed_name?: string | null;
  set_code: string;
  collector_number: string;
  language: string;
  finish: string;
  condition: string;
  location_name?: string | null;
  total_quantity: number;
  assigned_quantity: number;
  available_quantity: number;
  active_assignments: CardAssignment[];
  history: CardAssignmentEvent[];
}

export interface CreateAssignmentInput {
  inventory_item_id: string;
  quantity: number;
  recipient: string;
  destination?: string | null;
  assignment_type: 'personal' | 'loan';
  notes?: string | null;
}

export interface ReturnAssignmentInput {
  assignment_id: string;
  quantity: number;
  notes?: string | null;
}
