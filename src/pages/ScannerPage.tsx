import { WorkspaceHeading } from "../components/WorkspaceHeading";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Camera,
  Check,
  CheckCheck,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Copy,
  Crosshair,
  Database,
  FileImage,
  FlipHorizontal,
  FlipVertical,
  FolderOpen,
  Layers,
  Loader2,
  Maximize2,
  Minus,
  Play,
  Plus,
  Printer,
  RotateCcw,
  RotateCw,
  Save,
  Settings2,
  Sliders,
  Sparkles,
  Square,
  Tag,
  Target,
  Trash2,
  Upload,
  Video,
  Volume2,
  VolumeX,
  X,
  Zap,
  ZoomIn,
} from "lucide-react";
import { api } from "../services/api";
import { useI18n } from "../i18n";
import { Modal } from "../components/Modal";
import { ImageZoomModal } from "../components/ImageZoomModal";
import { ChangePrintingModal } from "../components/ChangePrintingModal";
import { ScannedCropLightbox } from "../components/ScannedCropLightbox";
import { WebcamCalibrationOverlay } from "../components/WebcamCalibrationOverlay";
import { WebcamTurboPanel } from "./WebcamTurboPanel";
import { centeredTurboRoi, slotOnSensor } from "./turboSlot";
import { mergeTurboQueue, scannerConfirmationCard, scannerConfirmationInput, traceTurbo, turboCaptureRow } from "./turboQueue";
import { preferNativeCameraResolution } from "./cameraResolution";
import { isTurboId, retryTurboItem, saveTurboItem, useWebcamTurbo, type TurboJob } from "./useWebcamTurbo";
import {
  CARD_SIZED_ROI_PRESET,
  FULL_FRAME_ROI,
  isFullFrameRoi,
  isLegacyDefectiveRoi,
  SUPPORTED_LANGUAGES,
  type AcquisitionSource,
  type AddScryfallCardInput,
  type ArtworkBulkStatus,
  type ArtworkIndexingProgressDto,
  type ArtworkIndexingResultDto,
  type CameraCalibration,
  type CameraCapabilitiesInfo,
  type CollectionSummary,
  type DetectedCardCrop,
  type DiagnosticStageDto,
  type Location,
  type PipelineDiagnostic,
  type ScannerDeviceInfo,
  type ScannerSettings,
  type ScanningRoi,
  type ScanSettingsInput,
  type ScryfallSearchResult,
} from "../types";

interface ScannerPageProps {
  collections: CollectionSummary[];
  locations: Location[];
  onCardAddedToInventory: () => void;
}

interface VideoDevice {
  deviceId: string;
  label: string;
}

const PREFERRED_CAMERA_KEY = "manateca:preferred-camera";

function preferredCamera(): VideoDevice | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFERRED_CAMERA_KEY) || "null");
    if (typeof saved?.deviceId === "string" && typeof saved?.label === "string") return saved;
  } catch { /* Storage may be unavailable. */ }
  return undefined;
}

interface LiveCardDetection {
  corners: [number, number][];
  frameWidth: number;
  frameHeight: number;
  confidence: number;
  sharpness: number;
  stableCount: number;
  detectedAt: number;
}

export interface ActualStreamSettings {
  deviceId: string;
  label: string;
  trackId: string;
  requestedResolution: string;
  requestedWidth: number;
  requestedHeight: number;
  actualWidth: number;
  actualHeight: number;
  frameRate?: number;
  aspectRatio?: number;
  resizeMode?: string;
}

export type PhysicalPresenceState = "empty" | "candidate" | "present" | "waiting_for_removal";
export type RecognitionJobState = "idle" | "pending" | "result_ready" | "failed";
export type AcquisitionState =
  | "EMPTY"
  | "CARD_ENTERING"
  | "CARD_CANDIDATE"
  | "CARD_PRESENT"
  | "CARD_STABLE"
  | "CAPTURE_PENDING"
  | "RECOGNITION_PENDING"
  | "RESULT_READY"
  | "WAITING_FOR_NEXT_CARD"
  | "LOCKED_WAITING_REMOVAL"
  | "FAILED_RETRY_AVAILABLE"
  | "FAILED_LOCKED"
  | "DUPLICATE_PAUSED"
  | "PAUSED";

export type PresenceState =
  | "waiting"
  | "stabilizing"
  | "recognized"
  | "present_locked"
  | "removed"
  | "duplicate_waiting";

export type SharpnessQuality = "excellent" | "fair" | "blurry";

export interface AcquisitionTelemetry {
  acquisitionState: AcquisitionState;
  presenceState: PresenceState;
  presenceConfidence: number;
  consecutivePositive: number;
  consecutiveNegative: number;
  nConfirmThreshold: number;
  nRemoveThreshold: number;
  sharpnessScore: number;
  sharpnessQuality: SharpnessQuality;
  frameMotionDiff: number;
  isStable: boolean;
  activeJobId: string | null;
  jobStatus: RecognitionJobState;
  isCardLocked: boolean;
  lastTransitionReason: string;
  suppressionReason: string | null;
}

export type ScannerDuplicateState = "idle" | "duplicate_waiting";

export interface CardIdentity {
  oracleId?: string | null;
  scryfallId?: string | null;
  name: string;
  setCode?: string | null;
  collectorNumber?: string | null;
  mode: "quick" | "normal";
}

export function extractCardIdentity(crop: DetectedCardCrop, mode: "quick" | "normal"): CardIdentity | null {
  const card = crop.selected_printing || crop.suggested_card;
  const name = card?.name || crop.ocr_cleaned_title || crop.best_artwork_match?.card_name;
  if (!name && !card && !crop.best_artwork_match) return null;

  return {
    oracleId: card?.oracle_id || crop.best_artwork_match?.oracle_id || null,
    scryfallId: card?.scryfall_id || crop.best_artwork_match?.scryfall_id || null,
    name: name || "Unknown Card",
    setCode: card?.set_code || crop.best_artwork_match?.set_code || null,
    collectorNumber: card?.collector_number || crop.best_artwork_match?.collector_number || null,
    mode,
  };
}

export function areIdentitiesEqual(a: CardIdentity | null, b: CardIdentity | null, mode: "quick" | "normal"): boolean {
  if (!a || !b) return false;
  if (mode === "quick") {
    // Quick Scan: canonical identity match (Oracle ID or normalized card name)
    if (a.oracleId && b.oracleId && a.oracleId.toLowerCase() === b.oracleId.toLowerCase()) {
      return true;
    }
    return a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
  } else {
    // Normal Scan: exact printing match (Scryfall ID or set_code + collector_number)
    if (a.scryfallId && b.scryfallId && a.scryfallId === b.scryfallId) {
      return true;
    }
    if (a.setCode && b.setCode && a.collectorNumber && b.collectorNumber) {
      return (
        a.setCode.toLowerCase() === b.setCode.toLowerCase() &&
        a.collectorNumber.toLowerCase() === b.collectorNumber.toLowerCase()
      );
    }
    // Fallback if collector number unavailable
    if (a.oracleId && b.oracleId && a.oracleId.toLowerCase() === b.oracleId.toLowerCase()) {
      return true;
    }
    return a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
  }
}

/**
 * Extracts a 320-element multi-cue visual & structural signature from the 160x120 stability frame:
 * - 192 zero-mean exposure-normalized luminance values (16x12 grid, immune to auto-exposure shifts)
 * - 64 RG/BY opponent color chroma values (8x4x2 grid, distinguishes different card colors/artworks)
 * - 64 horizontal/vertical gradient edge magnitudes (8x8 grid, captures structural layout shifts)
 */
export function extractCardFingerprint(d: Uint8ClampedArray, width: number = 160): number[] {
  const rawLum: number[] = [];
  const startX = 20;
  const endX = 140;
  const startY = 14;
  const endY = 106;
  const stepX = (endX - startX) / 16;
  const stepY = (endY - startY) / 12;

  let lumSum = 0;
  for (let r = 0; r < 12; r++) {
    for (let c = 0; c < 16; c++) {
      const px = Math.floor(startX + c * stepX);
      const py = Math.floor(startY + r * stepY);
      const idx = (py * width + px) * 4;
      const lum = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
      rawLum.push(lum);
      lumSum += lum;
    }
  }
  const lumMean = rawLum.length > 0 ? lumSum / rawLum.length : 128;
  const fp: number[] = rawLum.map((v) => v - lumMean + 128);

  // Chroma opponent features (8x4 grid -> 32 RG + 32 BY = 64 features)
  const cStepX = (endX - startX) / 8;
  const cStepY = (endY - startY) / 4;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 8; c++) {
      const px = Math.floor(startX + c * cStepX);
      const py = Math.floor(startY + r * cStepY);
      const idx = (py * width + px) * 4;
      const R = d[idx];
      const G = d[idx + 1];
      const B = d[idx + 2];
      fp.push((R - G) * 0.7 + 128);
      fp.push((B - (R + G) * 0.5) * 0.7 + 128);
    }
  }

  // Structural edge gradient profile (8x8 grid = 64 features)
  const gStepX = (endX - startX) / 8;
  const gStepY = (endY - startY) / 8;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const px = Math.min(width - 3, Math.max(2, Math.floor(startX + c * gStepX)));
      const py = Math.min(117, Math.max(2, Math.floor(startY + r * gStepY)));
      const idxL = (py * width + (px - 2)) * 4;
      const idxR = (py * width + (px + 2)) * 4;
      const idxT = ((py - 2) * width + px) * 4;
      const idxB = ((py + 2) * width + px) * 4;
      const lumL = 0.299 * d[idxL] + 0.587 * d[idxL + 1] + 0.114 * d[idxL + 2];
      const lumR = 0.299 * d[idxR] + 0.587 * d[idxR + 1] + 0.114 * d[idxR + 2];
      const lumT = 0.299 * d[idxT] + 0.587 * d[idxT + 1] + 0.114 * d[idxT + 2];
      const lumB = 0.299 * d[idxB] + 0.587 * d[idxB + 1] + 0.114 * d[idxB + 2];
      fp.push(Math.abs(lumR - lumL) + Math.abs(lumB - lumT));
    }
  }

  return fp;
}

/**
 * Computes the mean absolute difference between two card visual/structural signatures.
 */
export function computeFingerprintDiff(fp1: number[], fp2: number[]): number {
  if (fp1.length !== fp2.length || fp1.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < fp1.length; i++) {
    sum += Math.abs(fp1[i] - fp2[i]);
  }
  return sum / fp1.length;
}

/**
 * Detects temporary hand/finger obstruction covering part of the scanning window
 * (strong warm skin-chroma occlusion combined with severe half-frame edge asymmetry).
 */
export function detectHandObstruction(d: Uint8ClampedArray, width: number = 160, height: number = 120): boolean {
  let skinPixels = 0;
  let totalSampled = 0;
  let topGrad = 0;
  let botGrad = 0;
  let topCount = 0;
  let botCount = 0;

  for (let y = 12; y < height - 12; y += 4) {
    for (let x = 16; x < width - 16; x += 4) {
      const idx = (y * width + x) * 4;
      const r = d[idx];
      const g = d[idx + 1];
      const b = d[idx + 2];
      totalSampled++;
      // Warm skin-tone chromaticity with low local edge detail
      if (r > 95 && g > 40 && b > 20 && r > g + 18 && r > b + 28 && Math.abs(r - g) < 95) {
        const idxR = (y * width + (x + 2)) * 4;
        const grad = Math.abs(r - d[idxR]) + Math.abs(g - d[idxR + 1]);
        if (grad < 10) {
          skinPixels++;
        }
      }
      const idxR = (y * width + (x + 2)) * 4;
      const idxB = ((y + 2) * width + x) * 4;
      const gMag = Math.abs(d[idxR] - r) + Math.abs(d[idxB] - r);
      if (y < height / 2) {
        topGrad += gMag;
        topCount++;
      } else {
        botGrad += gMag;
        botCount++;
      }
    }
  }

  const skinRatio = totalSampled > 0 ? skinPixels / totalSampled : 0;
  const meanTopGrad = topCount > 0 ? topGrad / topCount : 0;
  const meanBotGrad = botCount > 0 ? botGrad / botCount : 0;
  // Hand covering >= 38% of window with smooth skin texture and suppressing card frame edges in one half
  return skinRatio >= 0.38 && (meanTopGrad < 6.0 || meanBotGrad < 6.0);
}

const SCANNER_SETTINGS_STORAGE_KEY = "mtg_scanner_settings";
const CALIBRATIONS_STORAGE_KEY = "manateca_camera_calibrations";

// Per-source acquisition preview (Import Images / Flatbed) — thumbnails only, results always go to the shared queue
type SourcePreviewStatus = "processing" | "recognized" | "review" | "no_match" | "error";
interface SourcePreviewItem {
  id: string;
  name: string;
  thumbUrl: string;
  status: SourcePreviewStatus;
  cropsCount: number;
  queueIds: string[];
  detail?: string;
}
const MAX_SOURCE_PREVIEWS = 80;
const IMPORT_IMAGE_EXT = /\.(png|jpe?g|bmp|tiff?|webp)$/i;

const summarizeCropsStatus = (crops: DetectedCardCrop[]): SourcePreviewStatus => {
  if (crops.length === 0) return "no_match";
  if (crops.every((c) => c.confidence_status === "no_match")) return "no_match";
  if (crops.some((c) => c.confidence_status === "high" || c.confidence_status === "likely")) return "recognized";
  return "review";
};

const upsertCaptureResult = (
  items: DetectedCardCrop[],
  pendingId: string,
  result: DetectedCardCrop
): DetectedCardCrop[] => {
  const index = items.findIndex((item) => item.id === pendingId);
  if (index < 0) return [result, ...items];
  return items.map((item) => (item.id === pendingId ? result : item));
};

const SourcePreviewTile: React.FC<{
  item: SourcePreviewItem;
  onOpen: () => void;
}> = ({ item, onOpen }) => {
  const statusLabel: Record<SourcePreviewStatus, string> = {
    processing: "In elaborazione",
    recognized: "Riconosciuta",
    review: "Da verificare",
    no_match: "Nessun match",
    error: "Errore",
  };
  const statusStyle: Record<SourcePreviewStatus, string> = {
    processing: "border-indigo-500/40 text-indigo-300",
    recognized: "border-emerald-500/40 text-emerald-300",
    review: "border-amber-500/40 text-amber-300",
    no_match: "border-slate-600 text-slate-300",
    error: "border-rose-500/40 text-rose-300",
  };

  return (
    <button
      type="button"
      onClick={onOpen}
      title={item.detail ? `${item.name}\n${item.detail}` : item.name}
      className="group min-w-0 overflow-hidden rounded-lg border border-slate-700 bg-slate-900/80 text-left hover:border-indigo-400/70 focus:outline-none focus:ring-2 focus:ring-indigo-400"
    >
      <div className="relative aspect-[5/7] bg-slate-950">
        <img src={item.thumbUrl} alt={item.name} className="h-full w-full object-contain" />
        <span className={`absolute left-1.5 top-1.5 rounded border bg-slate-950/90 px-1.5 py-0.5 text-[9px] font-semibold ${statusStyle[item.status]}`}>
          {statusLabel[item.status]}
        </span>
      </div>
      <div className="p-2">
        <p className="truncate text-[11px] font-medium text-slate-200">{item.name}</p>
        <p className="mt-0.5 truncate text-[10px] text-slate-400">
          {item.cropsCount > 0 ? `${item.cropsCount} carte${item.cropsCount === 1 ? "" : "e"} rilevate` : item.detail || "Nessuna carta rilevata"}
        </p>
      </div>
    </button>
  );
};

// By default, capture and display the entire camera frame (100% width, 100% height, zero digital crop)
const getDefaultRoi = (): ScanningRoi => ({ ...FULL_FRAME_ROI });

// Standard Magic card ratio (63:88) preset for fixed card holders or user-guided framing
const getMtgCardRoi = (): ScanningRoi => ({ ...CARD_SIZED_ROI_PRESET });

export const ScannerPage: React.FC<ScannerPageProps> = ({
  collections,
  locations,
  onCardAddedToInventory,
}) => {
  const { t } = useI18n();

  // Active Acquisition Source
  const [source, setSource] = useState<AcquisitionSource>("webcam");

  // Scanner Configuration & Modes (Persistent)
  const [settings, setSettings] = useState<ScannerSettings>(() => {
    try {
      const saved = localStorage.getItem(SCANNER_SETTINGS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          scanMode: parsed.scanMode === "normal" ? "normal" : "quick",
          setLock: parsed.setLock || "",
          preferredLanguage: parsed.preferredLanguage || "it",
          foilPreference: parsed.foilPreference || "auto",
          confidenceThreshold: typeof parsed.confidenceThreshold === "number" ? parsed.confidenceThreshold : 0.70,
          audioFeedback: typeof parsed.audioFeedback === "boolean" ? parsed.audioFeedback : true,
          autoCapture: typeof parsed.autoCapture === "boolean" ? parsed.autoCapture : true,
          cooldownSeconds: typeof parsed.cooldownSeconds === "number" ? parsed.cooldownSeconds : 1.2,
          stabilizationMs: typeof parsed.stabilizationMs === "number" ? parsed.stabilizationMs : 380,
          workspaceMode: parsed.workspaceMode === "multi_card" ? "multi_card" : "single_card",
          diagnosticMode: typeof parsed.diagnosticMode === "boolean" ? parsed.diagnosticMode : false,
        };
      }
    } catch {
      // ignore
    }
    return {
      scanMode: "quick",
      setLock: "",
      preferredLanguage: "it",
      foilPreference: "auto",
      confidenceThreshold: 0.70,
      audioFeedback: true,
      autoCapture: true,
      cooldownSeconds: 1.2,
      stabilizationMs: 380,
      workspaceMode: "single_card",
      diagnosticMode: false,
    };
  });

  const updateSettings = (partial: Partial<ScannerSettings>) => {
    setSettings((prev) => {
      const updated = { ...prev, ...partial };
      try {
        localStorage.setItem(SCANNER_SETTINGS_STORAGE_KEY, JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
  };

  // Video / Webcam state
  const [videoDevices, setVideoDevices] = useState<VideoDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState(() => preferredCamera()?.deviceId || "");
  const [selectedResolution, setSelectedResolution] = useState<string>("max");
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isAutoCaptureEnabled, setIsAutoCaptureEnabled] = useState<boolean>(settings.autoCapture);
  const [fps, setFps] = useState<number>(0);
  const [processingLatencyMs, setProcessingLatencyMs] = useState<number | null>(null);

  // Webcam Zoom, Calibration & ROI state (ALWAYS starts at 1.0x)
  const [zoom, setZoom] = useState<number>(1.0);
  const [isHardwareZoomSupported, setIsHardwareZoomSupported] = useState<boolean>(false);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number; step: number }>({
    min: 1.0,
    max: 4.0,
    step: 0.1,
  });
  const [roi, setRoi] = useState<ScanningRoi>(getDefaultRoi);
  const [isCalibrating, setIsCalibrating] = useState<boolean>(false);
  const [showDarkMask, setShowDarkMask] = useState<boolean>(false);
  const [savedProfile, setSavedProfile] = useState<CameraCalibration | null>(null);
  const [hasSavedCalibration, setHasSavedCalibration] = useState<boolean>(false);
  const [calibrationNotice, setCalibrationNotice] = useState<string | null>(null);
  const [videoDimensions, setVideoDimensions] = useState<{ width: number; height: number }>({
    width: 1920,
    height: 1080,
  });
  const [liveCardDetection, setLiveCardDetection] = useState<LiveCardDetection | null>(null);

  // Camera Orientation & Mirror state
  const [rotation, setRotation] = useState<number>(0); // 0, 90, 180, 270
  const [isMirrored, setIsMirrored] = useState<boolean>(false); // Horizontal flip
  const [flipVertical, setFlipVertical] = useState<boolean>(false); // Vertical flip
  const videoContainerRef = useRef<HTMLDivElement | null>(null);
  const [containerDims, setContainerDims] = useState<{ width: number; height: number }>({ width: 0, height: 0 });

  // Video Pipeline Diagnostic & Stream Metadata State
  const [actualStreamSettings, setActualStreamSettings] = useState<ActualStreamSettings | null>(null);
  const [isRawDiagnosticMode, setIsRawDiagnosticMode] = useState<boolean>(false);
  const [diagnosticModalData, setDiagnosticModalData] = useState<{
    stageA: DiagnosticStageDto & { dataUrl?: string };
    stageB: DiagnosticStageDto & { dataUrl?: string };
    stageC: DiagnosticStageDto & { dataUrl?: string };
  } | null>(null);
  const [isCapturingDiagnostic, setIsCapturingDiagnostic] = useState<boolean>(false);
  const [lastRecognizedDiagnostic, setLastRecognizedDiagnostic] = useState<PipelineDiagnostic | null>(null);

  // Manual Camera Capabilities & Settings (UVC Exposure, Focus, WB)
  const [cameraCapabilities, setCameraCapabilities] = useState<CameraCapabilitiesInfo>({
    hardwareZoomSupported: false,
  });
  const [cameraSettings, setCameraSettings] = useState<{
    focusMode?: string;
    focusDistance?: number;
    exposureMode?: string;
    exposureCompensation?: number;
    colorTemperature?: number;
  }>({});
  const [showAdvancedControls, setShowAdvancedControls] = useState<boolean>(false);

  // Scanner Hardware state
  const [scannerDevices, setScannerDevices] = useState<ScannerDeviceInfo[]>([]);
  const [selectedScannerId, setSelectedScannerId] = useState<string>("");
  const [scannerDpi, setScannerDpi] = useState<number>(300);
  const [isScanningHardware, setIsScanningHardware] = useState<boolean>(false);

  // Capture & Processing State
  const [isCapturing, setIsCapturing] = useState<boolean>(false);
  const [captureStatusText, setCaptureStatusText] = useState<string>("");
  const [lastCapturedImage, setLastCapturedImage] = useState<string | null>(null);
  const [presenceState, setPresenceState] = useState<PresenceState>("waiting");
  const [acquisitionState, setAcquisitionState] = useState<AcquisitionState>("EMPTY");
  const [telemetry, setTelemetry] = useState<AcquisitionTelemetry>({
    acquisitionState: "EMPTY",
    presenceState: "waiting",
    presenceConfidence: 0,
    consecutivePositive: 0,
    consecutiveNegative: 10,
    nConfirmThreshold: 4,
    nRemoveThreshold: 10,
    sharpnessScore: 0,
    sharpnessQuality: "blurry",
    frameMotionDiff: 0,
    isStable: true,
    activeJobId: null,
    jobStatus: "idle",
    isCardLocked: false,
    lastTransitionReason: "In attesa avvio fotocamera",
    suppressionReason: null,
  });

  // State Machine persistent tracking refs
  const consecutivePositiveRef = useRef<number>(0);
  const consecutiveNegativeRef = useRef<number>(10);
  const isCardLockedRef = useRef<boolean>(false);
  const invalidSceneLockRef = useRef<boolean>(false);
  const invalidSceneRetryAfterRef = useRef<number>(0);
  const lockedCardFingerprintRef = useRef<number[] | null>(null);
  const replacementConfirmCountRef = useRef<number>(0);
  const motionWaveObservedRef = useRef<boolean>(false);
  const motionSlidingFramesRef = useRef<number>(0);
  const activeJobIdRef = useRef<string | null>(null);
  const currentJobStatusRef = useRef<RecognitionJobState>("idle");
  const lastTransitionReasonRef = useRef<string>("In attesa di una carta");
  const suppressionReasonRef = useRef<string | null>(null);
  const lastPresenceSampleTimeRef = useRef<number>(0);
  const lastTelemetryUpdateTimeRef = useRef<number>(0);

  // Recognition Jobs count
  const [activeJobsCount, setActiveJobsCount] = useState<number>(0);

  // Synchronized refs for stable access in animation frame loop
  const presenceStateRef = useRef<PresenceState>("waiting");
  const acquisitionStateRef = useRef<AcquisitionState>("EMPTY");
  const isAutoCaptureEnabledRef = useRef<boolean>(settings.autoCapture);
  const activeJobsCountRef = useRef<number>(0);
  const recognitionQueueRef = useRef<Promise<void>>(Promise.resolve());
  const cooldownMsRef = useRef<number>(settings.cooldownSeconds * 1000);
  const stabilizationMsRef = useRef<number>(settings.stabilizationMs || 380);

  useEffect(() => {
    presenceStateRef.current = presenceState;
  }, [presenceState]);

  useEffect(() => {
    acquisitionStateRef.current = acquisitionState;
  }, [acquisitionState]);

  useEffect(() => {
    isAutoCaptureEnabledRef.current = isAutoCaptureEnabled;
    if (isStreaming) {
      if (!isAutoCaptureEnabled) {
        setAcquisitionState("PAUSED");
        lastTransitionReasonRef.current = "Acquisizione automatica in pausa (usa Cattura manuale o riattiva Auto-Capture)";
        suppressionReasonRef.current = "Auto-Capture in pausa";
      } else if (acquisitionStateRef.current === "PAUSED") {
        setAcquisitionState(isCardLockedRef.current ? "WAITING_FOR_NEXT_CARD" : "EMPTY");
        lastTransitionReasonRef.current = "Acquisizione automatica riattivata";
        suppressionReasonRef.current = null;
      }
    }
  }, [isAutoCaptureEnabled, isStreaming]);

  useEffect(() => {
    activeJobsCountRef.current = activeJobsCount;
  }, [activeJobsCount]);

  useEffect(() => {
    cooldownMsRef.current = settings.cooldownSeconds * 1000;
  }, [settings.cooldownSeconds]);

  useEffect(() => {
    stabilizationMsRef.current = settings.stabilizationMs || 380;
  }, [settings.stabilizationMs]);

  // Consecutive Duplicate Detection State
  const [lastAcceptedCardIdentity, setLastAcceptedCardIdentity] = useState<CardIdentity | null>(null);
  const [currentCandidateIdentity, setCurrentCandidateIdentity] = useState<CardIdentity | null>(null);
  const [scannerDuplicateState, setScannerDuplicateState] = useState<ScannerDuplicateState>("idle");
  const [pendingDuplicateQuantity, setPendingDuplicateQuantity] = useState<number>(2);
  const [duplicateCardItem, setDuplicateCardItem] = useState<DetectedCardCrop | null>(null);

  const duplicateStateRef = useRef<ScannerDuplicateState>("idle");
  const lastAcceptedIdentityRef = useRef<CardIdentity | null>(null);

  useEffect(() => {
    duplicateStateRef.current = scannerDuplicateState;
  }, [scannerDuplicateState]);

  useEffect(() => {
    lastAcceptedIdentityRef.current = lastAcceptedCardIdentity;
  }, [lastAcceptedCardIdentity]);

  // Recognition Queue
  const [queue, setQueue] = useState<DetectedCardCrop[]>([]);
  const [selectedQueueItem, setSelectedQueueItem] = useState<DetectedCardCrop | null>(null);
  const [selectedQueueIds, setSelectedQueueIds] = useState<Set<string>>(new Set());
  const [isSubmittingInventory, setIsSubmittingInventory] = useState<boolean>(false);
  const submittingInventoryRef = useRef(false);
  const [queueCommitMessage, setQueueCommitMessage] = useState("");
  const [queueCommitProgress, setQueueCommitProgress] = useState({ completed: 0, total: 0 });
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  // Source-specific acquisition previews (thumbnails only; results always land in the shared queue above)
  const [importPreviews, setImportPreviews] = useState<SourcePreviewItem[]>([]);
  const [flatbedPreviews, setFlatbedPreviews] = useState<SourcePreviewItem[]>([]);
  const [isDragActive, setIsDragActive] = useState<boolean>(false);
  const importObjectUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    return () => {
      importObjectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      importObjectUrlsRef.current = [];
    };
  }, []);

  // Target collection & location for bulk queue commits
  const [batchCollectionId, setBatchCollectionId] = useState<string>("");
  const [batchLocationId, setBatchLocationId] = useState<string>("");

  // Modals
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState<boolean>(false);
  const [isCatalogModalOpen, setIsCatalogModalOpen] = useState<boolean>(false);
  const [catalogStatus, setCatalogStatus] = useState<ArtworkBulkStatus | null>(null);
  const [isSyncingCatalog, setIsSyncingCatalog] = useState<boolean>(false);
  const [catalogSyncMsg, setCatalogSyncMsg] = useState<string | null>(null);
  const [indexingProgress, setIndexingProgress] = useState<ArtworkIndexingProgressDto | null>(null);
  const [indexingResult, setIndexingResult] = useState<ArtworkIndexingResultDto | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    api.onArtworkIndexingProgress((progress) => {
      setIndexingProgress(progress);
    }).then((fn) => {
      unlisten = fn;
    }).catch(console.error);

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const [changingPrintingItem, setChangingPrintingItem] = useState<DetectedCardCrop | null>(null);
  const [zoomSearchResult, setZoomSearchResult] = useState<ScryfallSearchResult | null>(null);
  const [inspectingCropIndex, setInspectingCropIndex] = useState<number | null>(null);

  // DOM & Pipeline Refs
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const liveCardDetectionRef = useRef<LiveCardDetection | null>(null);
  const liveDetectionPendingRef = useRef<boolean>(false);
  const lastLiveDetectionAtRef = useRef<number>(0);
  const liveDetectionGenerationRef = useRef<number>(0);
  const liveDetectionCandidateRef = useRef<{ x: number; y: number; width: number; height: number; count: number } | null>(null);
  // Dedicated internal offscreen canvas for frame difference analysis - NEVER rendered in visible DOM
  const stabilityCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const orientedStabilityCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveProbeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hiddenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const streamRevision = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  // Auto-capture tracking refs
  const prevFrameDataRef = useRef<ImageData | null>(null);
  const stableStartTimeRef = useRef<number | null>(null);
  const lastCaptureTimeRef = useRef<number>(0);
  const animFrameIdRef = useRef<number | null>(null);

  // ResizeObserver to track video container dimensions for aspect ratio matching
  useEffect(() => {
    if (!videoContainerRef.current) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          setContainerDims({ width: Math.round(width), height: Math.round(height) });
        }
      }
    });
    observer.observe(videoContainerRef.current);
    return () => observer.disconnect();
  }, []);

  // Check initial local artwork index status on mount
  useEffect(() => {
    api.scannerCheckArtworkBulkStatus()
      .then((status) => setCatalogStatus(status))
      .catch((err) => console.warn("Failed to check initial artwork status:", err));
  }, []);

  // 1. Audio Synthesizer Chime
  const playAudioChime = useCallback(() => {
    if (!settings.audioFeedback) return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = "sine";
      osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
      osc.frequency.exponentialRampToValueAtTime(880.0, ctx.currentTime + 0.12); // A5
      gain.gain.setValueAtTime(0.14, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
      osc.start();
      osc.stop(ctx.currentTime + 0.22);
    } catch {
      // audio error ignored
    }
  }, [settings.audioFeedback]);

  // 2. Enumerate Media Devices (Webcams & OBS Virtual Camera)
  const refreshCameras = useCallback(async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices
        .filter((d) => d.kind === "videoinput" && d.deviceId)
        .map((d, index) => ({
          deviceId: d.deviceId,
          label: d.label || `Camera ${index + 1} (${d.deviceId.slice(0, 8)})`,
        }));
      setVideoDevices(videoInputs);
      if (videoInputs.length > 0) {
        const preferred = preferredCamera();
        setSelectedDeviceId((current) => {
          if (videoInputs.some((device) => device.deviceId === current)) return current;
          const sameLabel = videoInputs.filter((device) => device.label === preferred?.label);
          return videoInputs.find((device) => device.deviceId === preferred?.deviceId)?.deviceId
            ?? (sameLabel.length === 1 ? sameLabel[0].deviceId : videoInputs[0].deviceId);
        });
      }
    } catch (err) {
      console.warn("Could not enumerate media devices:", err);
    }
  }, []);

  // 3. Enumerate WIA Scanners
  const refreshScanners = useCallback(async () => {
    try {
      const list = await api.scannerListDevices();
      setScannerDevices(list);
      if (list.length > 0 && !selectedScannerId) {
        setSelectedScannerId(list[0].id);
      }
    } catch (err) {
      console.warn("Could not enumerate scanners:", err);
    }
  }, [selectedScannerId]);

  useEffect(() => {
    refreshCameras();
    refreshScanners();
  }, [refreshCameras, refreshScanners]);

  useEffect(() => {
    const devices = navigator.mediaDevices;
    devices?.addEventListener?.("devicechange", refreshCameras);
    return () => devices?.removeEventListener?.("devicechange", refreshCameras);
  }, [refreshCameras]);

  // Check if saved calibration exists for device without forcing zoom
  const checkCalibrationForDevice = useCallback((deviceId: string) => {
    try {
      const stored = localStorage.getItem(CALIBRATIONS_STORAGE_KEY);
      if (stored) {
        const map = JSON.parse(stored) as Record<string, CameraCalibration>;
        const profile = map[deviceId];
        if (profile) {
          // Detect and auto-migrate legacy defective profiles (~0.29w x 0.72h)
          if (isLegacyDefectiveRoi(profile.roi)) {
            console.warn(
              `[Calibration] Detected legacy defective ROI (~0.29w x 0.72h) for device "${deviceId}". Auto-migrating to canonical FULL_FRAME_ROI.`
            );
            profile.roi = { ...FULL_FRAME_ROI };
            map[deviceId] = profile;
            localStorage.setItem(CALIBRATIONS_STORAGE_KEY, JSON.stringify(map));
          }
          setSavedProfile(profile);
          setHasSavedCalibration(true);
          return profile;
        }
      }
    } catch {
      // ignore
    }
    setSavedProfile(null);
    setHasSavedCalibration(false);
    return null;
  }, []);

  useEffect(() => {
    if (selectedDeviceId) {
      setZoom(1.0);
      setRoi(getDefaultRoi());
      setRotation(0);
      setIsMirrored(false);
      setFlipVertical(false);
      checkCalibrationForDevice(selectedDeviceId);
    }
  }, [selectedDeviceId, checkCalibrationForDevice]);

  // Handle zoom changes smoothly (applying hardware zoom if supported)
  const handleZoomChange = useCallback(
    (newZoom: number) => {
      const clamped = Math.max(zoomRange.min, Math.min(zoomRange.max, Number(newZoom.toFixed(1))));
      setZoom(clamped);
      if (isHardwareZoomSupported && streamRef.current) {
        const track = streamRef.current.getVideoTracks()[0];
        if (track) {
          (track as any)?.applyConstraints({ advanced: [{ zoom: clamped }] }).catch((e: any) => {
            console.warn("Hardware zoom applyConstraints failed:", e);
          });
        }
      }
    },
    [isHardwareZoomSupported, zoomRange]
  );

  // Orientation Control Handlers
  const handleSetRotation = useCallback((deg: number) => {
    const normalized = ((deg % 360) + 360) % 360;
    setRotation(normalized);
  }, []);

  const handleToggleMirror = useCallback(() => {
    setIsMirrored((prev) => !prev);
  }, []);

  const handleToggleFlipVertical = useCallback(() => {
    setFlipVertical((prev) => !prev);
  }, []);

  const handleResetOrientation = useCallback(() => {
    setRotation(0);
    setIsMirrored(false);
    setFlipVertical(false);
  }, []);

  // Explicitly restore saved calibration profile upon user action
  const applySavedProfile = useCallback(() => {
    if (!savedProfile) return;
    if (typeof savedProfile.zoom === "number") {
      handleZoomChange(savedProfile.zoom);
    }
    if (savedProfile.roi && typeof savedProfile.roi.x === "number") {
      if (isLegacyDefectiveRoi(savedProfile.roi)) {
        setRoi({ ...FULL_FRAME_ROI });
      } else {
        setRoi(savedProfile.roi);
      }
    }
    if (typeof savedProfile.rotation === "number") {
      setRotation(((savedProfile.rotation % 360) + 360) % 360);
    }
    if (typeof savedProfile.flipHorizontal === "boolean") {
      setIsMirrored(savedProfile.flipHorizontal);
    }
    if (typeof savedProfile.flipVertical === "boolean") {
      setFlipVertical(savedProfile.flipVertical);
    }
    if (savedProfile.resolution) {
      setSelectedResolution(savedProfile.resolution);
    }
    setCalibrationNotice(t("scanner.calibrationSaved"));
    setTimeout(() => setCalibrationNotice(null), 3000);
  }, [savedProfile, handleZoomChange, t]);

  // Save current calibration explicitly to localStorage
  const saveCalibration = useCallback(() => {
    try {
      const devKey = selectedDeviceId || "default";
      const stored = localStorage.getItem(CALIBRATIONS_STORAGE_KEY);
      const map: Record<string, CameraCalibration> = stored ? JSON.parse(stored) : {};
      const newProfile: CameraCalibration = {
        deviceId: devKey,
        resolution: selectedResolution,
        zoom,
        zoomType: isHardwareZoomSupported ? "hardware" : "digital",
        roi,
        hardwareZoomSupported: isHardwareZoomSupported,
        rotation,
        flipHorizontal: isMirrored,
        flipVertical,
        calibratedAt: new Date().toISOString(),
      };
      map[devKey] = newProfile;
      localStorage.setItem(CALIBRATIONS_STORAGE_KEY, JSON.stringify(map));
      setSavedProfile(newProfile);
      setHasSavedCalibration(true);
      setCalibrationNotice(t("scanner.calibrationSaved"));
      setTimeout(() => setCalibrationNotice(null), 3000);
    } catch (err) {
      console.warn("Failed to save camera calibration:", err);
    }
  }, [selectedDeviceId, selectedResolution, zoom, roi, isHardwareZoomSupported, rotation, isMirrored, flipVertical, t]);

  // Reset calibration to defaults and clear saved profile
  const resetCalibration = useCallback(() => {
    setRoi({ ...FULL_FRAME_ROI });
    handleZoomChange(1.0);
    setRotation(0);
    setIsMirrored(false);
    setFlipVertical(false);
    prevFrameDataRef.current = null;
    stableStartTimeRef.current = null;
    try {
      const devKey = selectedDeviceId || "default";
      const stored = localStorage.getItem(CALIBRATIONS_STORAGE_KEY);
      if (stored) {
        const map: Record<string, CameraCalibration> = JSON.parse(stored);
        delete map[devKey];
        delete map["default"];
        localStorage.setItem(CALIBRATIONS_STORAGE_KEY, JSON.stringify(map));
      }
    } catch {
      // ignore
    }
    setSavedProfile(null);
    setHasSavedCalibration(false);
  }, [selectedDeviceId, handleZoomChange]);

  // Center the ROI rectangle within bounds
  const centerRoi = useCallback(() => {
    setRoi((prev) => ({
      ...prev,
      x: Number(((1 - prev.width) / 2).toFixed(4)),
      y: Number(((1 - prev.height) / 2).toFixed(4)),
    }));
  }, []);

  // Reset ROI rectangle to full camera frame (100% width, 100% height)
  const resetRoi = useCallback(() => {
    setRoi({ ...FULL_FRAME_ROI });
  }, []);

  // Maximize ROI rectangle to capture full camera frame without any edge clipping
  const fullFrameRoi = useCallback(() => {
    setRoi({ ...FULL_FRAME_ROI });
    setZoom(1.0);
  }, []);

  // Apply standard Magic card aspect ratio (63:88) centered framing preset
  const applyMtgCardRoi = useCallback(() => {
    setRoi(getMtgCardRoi());
  }, []);

  // Apply camera hardware settings (UVC focus, exposure, WB)
  const applyCameraHardwareSetting = useCallback(async (settingName: string, value: any) => {
    if (!streamRef.current) return;
    const track = streamRef.current.getVideoTracks()[0];
    if (!track) return;
    try {
      await (track as any).applyConstraints({
        ...track.getConstraints(),
        advanced: [{ [settingName]: value }],
      });
      setCameraSettings((prev) => ({ ...prev, [settingName]: value }));
    } catch (e) {
      console.warn(`Failed to apply camera setting ${settingName}:`, e);
    }
  }, []);

  // Reset camera hardware settings to auto defaults
  const resetCameraSettings = useCallback(async () => {
    if (!streamRef.current) return;
    const track = streamRef.current.getVideoTracks()[0];
    if (!track) return;
    try {
      await (track as any).applyConstraints({
        ...track.getConstraints(),
        advanced: [
          {
            focusMode: "continuous",
            exposureMode: "continuous",
            whiteBalanceMode: "continuous",
            zoom: 1.0,
          },
        ],
      });
      handleZoomChange(1.0);
    } catch {
      // ignore
    }
  }, [handleZoomChange]);

  // 4. Stop Stream Helper
  const stopStream = useCallback(() => {
    streamRevision.current++;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (animFrameIdRef.current) {
      cancelAnimationFrame(animFrameIdRef.current);
      animFrameIdRef.current = null;
    }
    prevFrameDataRef.current = null;
    stableStartTimeRef.current = null;
    stabilityCanvasRef.current = null;
    orientedStabilityCanvasRef.current = null;
    setIsStreaming(false);
    setFps(0);
    isCardLockedRef.current = false;
    lockedCardFingerprintRef.current = null;
    replacementConfirmCountRef.current = 0;
    motionWaveObservedRef.current = false;
    motionSlidingFramesRef.current = 0;
    consecutivePositiveRef.current = 0;
    consecutiveNegativeRef.current = 10;
    setAcquisitionState("EMPTY");
    setPresenceState("waiting");
    lastTransitionReasonRef.current = "Flusso fotocamera interrotto";
    suppressionReasonRef.current = null;
    setActualStreamSettings(null);
  }, []);

  // 5. Start Live Camera Stream (with proper fallback, resizeMode: "none", and settings inspection)
  const startStream = useCallback(
    async (overrideDeviceId?: string, overrideRes?: string) => {
      stopStream();
      const revision = streamRevision.current;
      setCameraError(null);

      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          "L'API di acquisizione video (getUserMedia) non è disponibile in questo ambiente. Assicurati che l'applicazione abbia i permessi corretti."
        );
        return;
      }

      const devId = overrideDeviceId !== undefined ? overrideDeviceId : selectedDeviceId;
      const res = overrideRes !== undefined ? overrideRes : selectedResolution;

      try {
        let width = 1920;
        let height = 1080;
        if (res === "720p") {
          width = 1280;
          height = 720;
        } else if (res === "4k" || res === "max") {
          width = 3840;
          height = 2160;
        }

        let stream: MediaStream | null = null;

        // 1. Try exact deviceId constraint first if devId is provided
        if (devId) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: {
                deviceId: { exact: devId },
                width: { ideal: width },
                height: { ideal: height },
                resizeMode: "none",
              } as any,
              audio: false,
            });
          } catch (exactErr) {
            console.warn("Exact deviceId constraints failed, trying ideal deviceId:", exactErr);
            try {
              stream = await navigator.mediaDevices.getUserMedia({
                video: {
                  deviceId: { ideal: devId },
                  width: { ideal: width },
                  height: { ideal: height },
                  resizeMode: "none",
                } as any,
                audio: false,
              });
            } catch (idealErr) {
              console.warn("Ideal deviceId constraints failed, trying unconstrained resolution:", idealErr);
            }
          }
        }

        // 2. Fallback to resolution only without device lock
        if (!stream) {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              width: { ideal: width },
              height: { ideal: height },
              resizeMode: "none",
            } as any,
            audio: false,
          });
        }

        if (revision !== streamRevision.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;

        const track = stream.getVideoTracks()[0];
        if (track) {
          try {
            const caps = (track.getCapabilities?.() || {}) as any;
            if (res === "max") await preferNativeCameraResolution(track);
            const autoModes: Record<string, string> = {};
            if (Array.isArray(caps.focusMode) && caps.focusMode.includes("continuous")) {
              autoModes.focusMode = "continuous";
            }
            if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes("continuous")) {
              autoModes.exposureMode = "continuous";
            }
            if (Array.isArray(caps.whiteBalanceMode) && caps.whiteBalanceMode.includes("continuous")) {
              autoModes.whiteBalanceMode = "continuous";
            }
            if (Object.keys(autoModes).length > 0) {
              try {
                await track.applyConstraints({ ...track.getConstraints(), advanced: [autoModes] } as any);
              } catch {
                // Keep the camera's existing controls when a driver rejects an auto mode.
              }
            }
            if (revision !== streamRevision.current) return;
            const currentSettings = (track.getSettings?.() || {}) as any;

            const actualW = currentSettings.width || width;
            const actualH = currentSettings.height || height;
            const actualFps = currentSettings.frameRate ? Math.round(currentSettings.frameRate) : undefined;
            const actualAspect = currentSettings.aspectRatio || (actualW && actualH ? actualW / actualH : 16 / 9);

            setActualStreamSettings({
              deviceId: currentSettings.deviceId || devId || "unknown",
              label: track.label || "Camera",
              trackId: track.id,
              requestedResolution: res,
              requestedWidth: width,
              requestedHeight: height,
              actualWidth: actualW,
              actualHeight: actualH,
              frameRate: actualFps,
              aspectRatio: actualAspect,
              resizeMode: currentSettings.resizeMode || "none",
            });

            const hasHwZoom = Boolean(caps && "zoom" in caps && caps.zoom);
            setIsHardwareZoomSupported(hasHwZoom);
            if (hasHwZoom) {
              const minZ = caps.zoom.min ?? 1.0;
              const maxZ = Math.min(caps.zoom.max ?? 4.0, 8.0);
              const stepZ = caps.zoom.step ?? 0.1;
              setZoomRange({ min: minZ, max: maxZ, step: stepZ });
            } else {
              setZoomRange({ min: 1.0, max: 4.0, step: 0.1 });
            }

            const parsedCaps: CameraCapabilitiesInfo = {
              hardwareZoomSupported: hasHwZoom,
              zoomRange: hasHwZoom
                ? { min: caps.zoom.min ?? 1.0, max: caps.zoom.max ?? 4.0, step: caps.zoom.step ?? 0.1 }
                : undefined,
              focusModes: Array.isArray(caps.focusMode) ? caps.focusMode : undefined,
              focusDistanceRange: caps.focusDistance
                ? { min: caps.focusDistance.min, max: caps.focusDistance.max, step: caps.focusDistance.step }
                : undefined,
              exposureModes: Array.isArray(caps.exposureMode) ? caps.exposureMode : undefined,
              exposureCompensationRange: caps.exposureCompensation
                ? {
                    min: caps.exposureCompensation.min,
                    max: caps.exposureCompensation.max,
                    step: caps.exposureCompensation.step,
                  }
                : undefined,
              whiteBalanceModes: Array.isArray(caps.whiteBalanceMode) ? caps.whiteBalanceMode : undefined,
              colorTemperatureRange: caps.colorTemperature
                ? {
                    min: caps.colorTemperature.min,
                    max: caps.colorTemperature.max,
                    step: caps.colorTemperature.step,
                  }
                : undefined,
            };
            setCameraCapabilities(parsedCaps);

            setCameraSettings({
              focusMode: currentSettings.focusMode,
              focusDistance: currentSettings.focusDistance,
              exposureMode: currentSettings.exposureMode,
              exposureCompensation: currentSettings.exposureCompensation,
              colorTemperature: currentSettings.colorTemperature,
            });
          } catch {
            setIsHardwareZoomSupported(false);
            setZoomRange({ min: 1.0, max: 4.0, step: 0.1 });
          }
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          if (revision !== streamRevision.current) return;
          const vW = videoRef.current.videoWidth || width;
          const vH = videoRef.current.videoHeight || height;
          setVideoDimensions({
            width: vW,
            height: vH,
          });
          setActualStreamSettings((prev) =>
            prev ? { ...prev, actualWidth: vW, actualHeight: vH, aspectRatio: vW / vH } : prev
          );
        }
        setIsStreaming(true);
        setPresenceState("waiting");
        setAcquisitionState("EMPTY");
        isCardLockedRef.current = false;
    lockedCardFingerprintRef.current = null;
    replacementConfirmCountRef.current = 0;
        consecutivePositiveRef.current = 0;
        consecutiveNegativeRef.current = 10;
        lastTransitionReasonRef.current = "Webcam avviata. In attesa di una carta.";
        suppressionReasonRef.current = null;
        refreshCameras();
      } catch (err: any) {
        if (revision !== streamRevision.current) return;
        console.error("Failed to start camera stream:", err);
        setIsStreaming(false);

        const errName = err?.name || "";
        const errMsg = err?.message || String(err);

        if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
          setCameraError(
            "Permesso di accesso alla webcam negato. Apri le Impostazioni di Windows > Privacy e sicurezza > Fotocamera e consenti l'accesso all'applicazione."
          );
        } else if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
          setCameraError(
            "Nessuna fotocamera o webcam rilevata. Collega una webcam USB o avvia OBS Virtual Camera."
          );
        } else if (errName === "NotReadableError" || errName === "TrackStartError") {
          setCameraError(
            "La fotocamera selezionata è occupata o in uso da un'altra applicazione (es. OBS Studio, Teams, Discord, Zoom o un browser). Chiudi le altre app e riprova."
          );
        } else {
          setCameraError(`Impossibile avviare il flusso video della webcam: ${errMsg}`);
        }
      }
    },
    [selectedDeviceId, selectedResolution, stopStream, refreshCameras]
  );

  const chooseCamera = (id: string) => {
    setSelectedDeviceId(id);
    const device = videoDevices.find((camera) => camera.deviceId === id);
    if (device) {
      try { localStorage.setItem(PREFERRED_CAMERA_KEY, JSON.stringify(device)); } catch { /* Selection still works for this session. */ }
    }
    if (isStreaming) void startStream(id);
  };

  // 5b. Capture Three Stages Diagnostic (Raw / Preview / Input)
  const captureThreeStagesDiagnostic = useCallback(async () => {
    if (!videoRef.current || isCapturingDiagnostic) return;

    const video = videoRef.current;
    if (video.videoWidth === 0 || video.videoHeight === 0) {
      alert("Flusso video non pronto per la cattura diagnostica.");
      return;
    }

    setIsCapturingDiagnostic(true);
    try {
      const vWidth = video.videoWidth;
      const vHeight = video.videoHeight;

      // STAGE A: Raw Camera Frame (lossless native video frame, no zoom, no ROI crop)
      const canvasA = document.createElement("canvas");
      canvasA.width = vWidth;
      canvasA.height = vHeight;
      const ctxA = canvasA.getContext("2d");
      if (!ctxA) throw new Error("Impossibile creare canvas 2D per lo Stadio A");
      ctxA.drawImage(video, 0, 0, vWidth, vHeight);
      const dataUrlA = canvasA.toDataURL("image/png");
      const stageA = await api.scannerSaveDiagnosticStage("A_raw", dataUrlA, vWidth, vHeight);

      // STAGE B: Rendered Preview Frame (what the user actually sees on screen)
      const canvasB = document.createElement("canvas");
      canvasB.width = vWidth;
      canvasB.height = vHeight;
      const ctxB = canvasB.getContext("2d");
      if (!ctxB) throw new Error("Impossibile creare canvas 2D per lo Stadio B");

      if (!isHardwareZoomSupported && zoom > 1.0 && !isRawDiagnosticMode) {
        const zoomSubW = vWidth / zoom;
        const zoomSubH = vHeight / zoom;
        const zoomSubX = (vWidth - zoomSubW) / 2;
        const zoomSubY = (vHeight - zoomSubH) / 2;
        ctxB.drawImage(video, zoomSubX, zoomSubY, zoomSubW, zoomSubH, 0, 0, vWidth, vHeight);
      } else {
        ctxB.drawImage(video, 0, 0, vWidth, vHeight);
      }
      const dataUrlB = canvasB.toDataURL("image/png");
      const stageB = await api.scannerSaveDiagnosticStage("B_preview", dataUrlB, vWidth, vHeight);

      // STAGE C: Recognition Input Image (the exact crop & resolution delivered to OCR/OpenCV)
      let zoomSubX = 0;
      let zoomSubY = 0;
      let zoomSubW = vWidth;
      let zoomSubH = vHeight;

      if (!isHardwareZoomSupported && zoom > 1.0 && !isRawDiagnosticMode) {
        zoomSubW = vWidth / zoom;
        zoomSubH = vHeight / zoom;
        zoomSubX = (vWidth - zoomSubW) / 2;
        zoomSubY = (vHeight - zoomSubH) / 2;
      }

      const effectiveRoi = isRawDiagnosticMode ? getDefaultRoi() : roi;
      const cropX = Math.round(zoomSubX + effectiveRoi.x * zoomSubW);
      const cropY = Math.round(zoomSubY + effectiveRoi.y * zoomSubH);
      const cropW = Math.round(effectiveRoi.width * zoomSubW);
      const cropH = Math.round(effectiveRoi.height * zoomSubH);

      const safeX = Math.max(0, Math.min(vWidth - 10, cropX));
      const safeY = Math.max(0, Math.min(vHeight - 10, cropY));
      const safeW = Math.max(10, Math.min(vWidth - safeX, cropW));
      const safeH = Math.max(10, Math.min(vHeight - safeY, cropH));

      const canvasC = document.createElement("canvas");
      canvasC.width = safeW;
      canvasC.height = safeH;
      const ctxC = canvasC.getContext("2d");
      if (!ctxC) throw new Error("Impossibile creare canvas 2D per lo Stadio C");
      ctxC.drawImage(video, safeX, safeY, safeW, safeH, 0, 0, safeW, safeH);
      const dataUrlC = canvasC.toDataURL("image/png");
      const stageC = await api.scannerSaveDiagnosticStage("C_recognition_input", dataUrlC, safeW, safeH);

      setDiagnosticModalData({
        stageA: { ...stageA, dataUrl: dataUrlA },
        stageB: { ...stageB, dataUrl: dataUrlB },
        stageC: { ...stageC, dataUrl: dataUrlC },
      });
    } catch (err: any) {
      console.error("3-Stage Diagnostic capture failed:", err);
      alert(`Errore cattura diagnostica 3 stadi: ${err?.message || err}`);
    } finally {
      setIsCapturingDiagnostic(false);
    }
  }, [isCapturingDiagnostic, isHardwareZoomSupported, zoom, isRawDiagnosticMode, roi]);

  useEffect(() => {
    return () => {
      stopStream();
    };
  }, [stopStream]);

  // Source isolation: the live camera (and its auto-capture loop) only runs in Webcam / OBS mode.
  // Switching to Flatbed or Import Images releases the camera so no hidden webcam capture can occur.
  useEffect(() => {
    if (source !== "webcam" && source !== "obs" && streamRef.current) {
      stopStream();
    }
    setIsDragActive(false);
  }, [source, stopStream]);

  // Helper to construct backend ScanSettingsInput
  const getBackendSettings = useCallback(
    (sourceOverride?: AcquisitionSource | "flatbed" | "file"): ScanSettingsInput => {
      let resolvedSource: "webcam" | "obs" | "flatbed" | "file" = "webcam";
      const s = sourceOverride || source;
      if (s === "scanner" || s === "flatbed") {
        resolvedSource = "flatbed";
      } else if (s === "import" || s === "file") {
        resolvedSource = "file";
      } else if (s === "obs") {
        resolvedSource = "obs";
      } else {
        resolvedSource = "webcam";
      }

      return {
        scan_mode: resolvedSource === "webcam" || resolvedSource === "obs" ? "quick" : settings.scanMode,
        set_lock: settings.setLock.trim() ? settings.setLock.trim() : null,
        preferred_language: settings.preferredLanguage !== "any" ? settings.preferredLanguage : null,
        foil_preference: settings.foilPreference,
        confidence_threshold: settings.confidenceThreshold,
        acquisition_source: resolvedSource,
        // Webcam/OBS is a one-card-at-a-time feeder. Keep Multi-Card available
        // for flatbed/import batches, but do not let it turn the whole camera
        // scene into multiple candidate crops.
        workspace_mode:
          resolvedSource === "flatbed" ? "multi_card" : resolvedSource === "file" ? settings.workspaceMode : "single_card",
        diagnostic_mode: settings.diagnosticMode,
      };
    },
    [settings, source]
  );

  const [turboFixedSlot, setTurboFixedSlot] = useState(false);
  const [turboAuto, setTurboAuto] = useState(true);
  const validatingCameraCapture = useRef(false);
  const [showCameraWorkspaceControls, setShowCameraWorkspaceControls] = useState(false);
  const [showCameraQueue, setShowCameraQueue] = useState(false);
  const cameraSource = ["webcam", "obs"].includes(source);
  const compactCamera = cameraSource && !showCameraWorkspaceControls;
  const turboActive = cameraSource;
  const digitalZoom = !isHardwareZoomSupported && !isRawDiagnosticMode ? Math.max(1, zoom) : 1;
  const turboSlot = useMemo(() => slotOnSensor(roi, videoDimensions.width, videoDimensions.height,
    containerDims.width, containerDims.height, rotation, isMirrored, flipVertical, digitalZoom),
  [roi, videoDimensions.width, videoDimensions.height, containerDims.width, containerDims.height, rotation,
    isMirrored, flipVertical, digitalZoom, zoom]);
  const enqueueTurboRow = useCallback((row: DetectedCardCrop) => {
    traceTurbo("shared queue upsert", { id: row.id, status: row.confidence_status });
    setQueue((previous) => mergeTurboQueue(previous, [row]));
  }, []);
  const turbo = useWebcamTurbo(videoRef, turboActive && isStreaming && !isCalibrating && !isRawDiagnosticMode,
    turboAuto, getBackendSettings, settings.stabilizationMs ?? 220, onCardAddedToInventory,
    turboFixedSlot ? turboSlot : null, enqueueTurboRow, turboFixedSlot);
  const inspectedTurboId = inspectingCropIndex === null ? undefined : queue[inspectingCropIndex]?.id;
  const inspectedTurboStatus = inspectingCropIndex === null ? undefined : queue[inspectingCropIndex]?.confidence_status;
  useEffect(() => {
    if (!inspectedTurboId || !isTurboId(inspectedTurboId)) return;
    let cancelled = false;
    void turbo.review(inspectedTurboId, true).then((full) => {
      if (!full || cancelled) return;
      setQueue((previous) => previous.map((row) => row.id === inspectedTurboId
        ? { ...row, crop_image_url: full.crop_image_url } : row));
    }).catch((error) => { if (!cancelled) turbo.setError(String(error)); });
    return () => { cancelled = true; };
  }, [inspectedTurboId, inspectedTurboStatus]);
  const openTurboReview = async (jobs: TurboJob[]) => {
    try {
      const results = (await Promise.all(jobs.map((job) => turbo.review(job.id, jobs.length === 1))))
        .filter((item): item is DetectedCardCrop => item !== null);
      setQueue((previous) => [
        ...results.filter((item) => !previous.some((row) => row.id === item.id)),
        ...previous.map((row) => {
          const full = jobs.length === 1 && results.find((item) => item.id === row.id);
          return full ? { ...row, crop_image_url: full.crop_image_url } : row;
        }),
      ]);
      setSelectedQueueIds(new Set(results.map((item) => item.id)));
      setSelectedQueueItem(results[0] ?? null);
    } catch (error) {
      turbo.setError(String(error));
    }
  };
  const importedTurboJobs = useRef(new Map<string, string>());
  useEffect(() => {
    const revision = (job: TurboJob) => `${job.attempts}:${job.state}`;
    const pending = turbo.snapshot.jobs.filter((job) =>
      ["queued", "processing", "review", "no_match", "failed", "save_failed"].includes(job.state)
      && importedTurboJobs.current.get(job.id) !== revision(job));
    if (!pending.length) return;
    for (const job of pending) {
      const version = revision(job);
      importedTurboJobs.current.set(job.id, version);
      if (job.thumbnail && (job.state === "queued" || job.state === "processing")) {
        enqueueTurboRow(turboCaptureRow(job.id, job.thumbnail));
        continue;
      }
      void turbo.review(job.id, false).then((row) => {
        if (row && importedTurboJobs.current.get(job.id) === version) enqueueTurboRow(row);
      }).catch((error) => {
        if (importedTurboJobs.current.get(job.id) !== version) return;
        importedTurboJobs.current.delete(job.id);
        turbo.setError(String(error));
        traceTurbo("turbo_review rejected", { id: job.id, error: String(error) });
      });
    }
  }, [turbo.snapshot.jobs]);
  useEffect(() => {
    if (sessionStorage.getItem("manateca:turbo-trace") === "1") {
      traceTurbo("shared queue rendered", queue.filter((row) => isTurboId(row.id))
        .map((row) => ({ id: row.id, status: row.confidence_status })));
    }
  }, [queue]);
  const commitScannerItem = (id: string, input: AddScryfallCardInput) =>
    isTurboId(id) ? saveTurboItem(id, input) : api.addCardFromScryfall(input);
  const canConfirmPrinting = scannerConfirmationCard;

  // 6. Capture Current Frame from Video (Respecting Orientation, Zoom and Calibrated ROI)
  const captureCurrentFrame = useCallback(
    async (triggerMode: "auto" | "manual" = "auto") => {
      if (!videoRef.current || validatingCameraCapture.current) return;
      if (triggerMode === "auto" && (isCapturing || activeJobsCountRef.current >= 3 || isCardLockedRef.current)) {
        return;
      }
      if (
        triggerMode === "manual" &&
        (isCapturing || activeJobsCountRef.current >= 3)
      ) {
        return;
      }

      const video = videoRef.current;
      if (triggerMode === "manual") {
        invalidSceneLockRef.current = false;
        invalidSceneRetryAfterRef.current = 0;
      }
      if (video.videoWidth === 0 || video.videoHeight === 0) return;

      const vWidth = video.videoWidth;
      const vHeight = video.videoHeight;

      const isRotated90or270 = rotation === 90 || rotation === 270;
      const effNativeW = isRotated90or270 ? vHeight : vWidth;
      const effNativeH = isRotated90or270 ? vWidth : vHeight;

      // 1. Render full-resolution native video frame with orientation applied into offscreen canvas
      const orientedFullCanvas = document.createElement("canvas");
      orientedFullCanvas.width = effNativeW;
      orientedFullCanvas.height = effNativeH;
      const oCtx = orientedFullCanvas.getContext("2d");
      if (!oCtx) return;

      oCtx.save();
      oCtx.translate(effNativeW / 2, effNativeH / 2);
      if (rotation !== 0) {
        oCtx.rotate((rotation * Math.PI) / 180);
      }
      oCtx.scale(isMirrored ? -1 : 1, flipVertical ? -1 : 1);
      oCtx.drawImage(video, -vWidth / 2, -vHeight / 2, vWidth, vHeight);
      oCtx.restore();

      // 2. Calculate digital zoom sub-window on the oriented native image
      let zoomSubX = 0;
      let zoomSubY = 0;
      let zoomSubW = effNativeW;
      let zoomSubH = effNativeH;

      const effectiveRoi = isRawDiagnosticMode ? getDefaultRoi() : roi;
      const effectiveZoom = isRawDiagnosticMode ? 1.0 : zoom;

      if (!isHardwareZoomSupported && effectiveZoom > 1.0) {
        zoomSubW = effNativeW / effectiveZoom;
        zoomSubH = effNativeH / effectiveZoom;
        zoomSubX = (effNativeW - zoomSubW) / 2;
        zoomSubY = (effNativeH - zoomSubH) / 2;
      }

      // 3. Map ROI to native oriented video pixels
      const cropX = Math.round(zoomSubX + effectiveRoi.x * zoomSubW);
      const cropY = Math.round(zoomSubY + effectiveRoi.y * zoomSubH);
      const cropW = Math.round(effectiveRoi.width * zoomSubW);
      const cropH = Math.round(effectiveRoi.height * zoomSubH);

      const safeX = Math.max(0, Math.min(effNativeW - 10, cropX));
      const safeY = Math.max(0, Math.min(effNativeH - 10, cropY));
      const safeW = Math.max(10, Math.min(effNativeW - safeX, cropW));
      const safeH = Math.max(10, Math.min(effNativeH - safeY, cropH));

      const canvas = hiddenCanvasRef.current || document.createElement("canvas");
      canvas.width = safeW;
      canvas.height = safeH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      // Extract exact region from full-resolution oriented image
      ctx.drawImage(orientedFullCanvas, safeX, safeY, safeW, safeH, 0, 0, safeW, safeH);
      if (validatingCameraCapture.current) return;
      validatingCameraCapture.current = true;
      const captureGeneration = liveDetectionGenerationRef.current;
      try {
        const probe = document.createElement("canvas");
        const scale = Math.min(1, 720 / Math.max(safeW, safeH));
        probe.width = Math.round(safeW * scale);
        probe.height = Math.round(safeH * scale);
        probe.getContext("2d")!.drawImage(canvas, 0, 0, probe.width, probe.height);
        const detected = await api.scannerDetectLiveFrame(probe.toDataURL("image/jpeg", 0.90));
        if (!detected.length) {
          suppressionReasonRef.current = "Nessuna carta intera nell’inquadratura";
          setCaptureStatusText("Inquadra una carta intera");
          return;
        }
        if (captureGeneration !== liveDetectionGenerationRef.current ||
            (triggerMode === "auto" && !isAutoCaptureEnabledRef.current)) return;
      } catch (error) {
        console.warn("Verifica carta prima dell’acquisizione", error);
        setCaptureStatusText("Verifica carta non disponibile · riprova");
        return;
      } finally {
        validatingCameraCapture.current = false;
      }
      const dataUrl = canvas.toDataURL("image/png");
      setLastCapturedImage(dataUrl);

      // Lock acquisition immediately so subsequent frames do not re-trigger
      isCardLockedRef.current = true;
      setAcquisitionState("CAPTURE_PENDING");
      if (stabilityCanvasRef.current) {
        const stabCtx = stabilityCanvasRef.current.getContext("2d");
        if (stabCtx) {
          try {
            const stabData = stabCtx.getImageData(0, 0, 160, 120);
            lockedCardFingerprintRef.current = extractCardFingerprint(stabData.data);
          } catch {
            // ignore canvas readback error
          }
        }
      }
      replacementConfirmCountRef.current = 0;
      motionWaveObservedRef.current = false;
      motionSlidingFramesRef.current = 0;
      const pendingId = "job-" + Date.now().toString(36) + "-" + Math.random().toString(36).substring(2, 6);
      activeJobIdRef.current = pendingId;
      currentJobStatusRef.current = "pending";
      setAcquisitionState("RECOGNITION_PENDING");
      lastTransitionReasonRef.current =
        triggerMode === "manual"
          ? "Scansione manuale avviata"
          : "Acquisizione automatica avviata per carta stabilizzata";
      suppressionReasonRef.current = "Elaborazione riconoscimento in corso...";

      if (triggerMode === "manual") {
        setIsCapturing(true);
        setCaptureStatusText(t("scanner.capturing"));
      }

      // 4. Non-Blocking Continuous Scanning Pipeline: Enqueue optimistic recognition job
      const pendingItem: DetectedCardCrop = {
        id: pendingId,
        crop_image_url: dataUrl,
        bounding_box: { x: safeX, y: safeY, width: safeW, height: safeH },
        orientation_degrees: rotation,
        confidence_score: 0.0,
        confidence_status: "processing",
        scan_mode: settings.scanMode,
        is_auto_selected: false,
        candidate_cards: [],
        quantity: 1,
        language: "en",
        finish: settings.foilPreference === "foil" ? "foil" : "nonfoil",
        condition: "NM",
        collection_ids: [],
      };

      setQueue((prev) => [pendingItem, ...prev]);
      setSelectedQueueItem(pendingItem);
      setPresenceState("present_locked");
      lastCaptureTimeRef.current = Date.now();
      setActiveJobsCount((c) => c + 1);
      activeJobsCountRef.current += 1;

      const startTime = performance.now();
      recognitionQueueRef.current = recognitionQueueRef.current.then(() =>
        api.scannerProcessFrame(dataUrl, getBackendSettings())
        .then((crops) => {
          const isLatestCapture = activeJobIdRef.current === pendingId;
          const latency = Math.round(performance.now() - startTime);
          setProcessingLatencyMs(latency);
          if (crops.length > 0) {
            invalidSceneLockRef.current = false;
            invalidSceneRetryAfterRef.current = 0;
            if (isLatestCapture) {
              currentJobStatusRef.current = "result_ready";
              setAcquisitionState("RESULT_READY");
            }
            const recognized = crops[0];
            if (recognized.diagnostic) {
              setLastRecognizedDiagnostic(recognized.diagnostic);
            }
            const newIdentity = extractCardIdentity(recognized, settings.scanMode);
            const lastIdentity = lastAcceptedIdentityRef.current;
            const currentDupState = duplicateStateRef.current;

            const isSameCard = areIdentitiesEqual(lastIdentity, newIdentity, settings.scanMode);

            if (isSameCard) {
              // CONSECUTIVE DUPLICATE DETECTED!
              // Remove optimistic pending card placeholder so no duplicate queue entry is created
              if (!isLatestCapture) {
                setQueue((prev) => upsertCaptureResult(prev, pendingId, { ...recognized, id: pendingId }));
                return;
              }
              setQueue((prev) => prev.filter((item) => item.id !== pendingId));

              // Find existing accepted item in queue
              setQueue((prevQueue) => {
                const existingItem =
                  prevQueue.find((item) => {
                    const itemIdent = extractCardIdentity(item, settings.scanMode);
                    return areIdentitiesEqual(itemIdent, newIdentity, settings.scanMode);
                  }) || prevQueue[0];

                if (existingItem) {
                  setDuplicateCardItem(existingItem);
                  setPendingDuplicateQuantity((existingItem.quantity || 1) + 1);
                } else {
                  setDuplicateCardItem(recognized);
                  setPendingDuplicateQuantity(2);
                }
                return prevQueue;
              });

              // Enter dedicated duplicate-waiting state
              setCurrentCandidateIdentity(newIdentity);
              setScannerDuplicateState("duplicate_waiting");
              setAcquisitionState("DUPLICATE_PAUSED");
              setPresenceState("duplicate_waiting");
              isCardLockedRef.current = true;
              lastTransitionReasonRef.current =
                "Duplicato consecutivo rilevato (" +
                (recognized.selected_printing?.name || recognized.suggested_card?.name || recognized.ocr_cleaned_title || "Carta identica") +
                ")";
              suppressionReasonRef.current =
                "Pausa duplicato consecutivo — conferma quantità (+1) o avanza una carta diversa nel feeder";
              playAudioChime();
              setSuccessBanner(t("scanner.consecutiveDuplicateTitle"));
            } else {
              // A DIFFERENT CARD (or first card scanned)!
              if (isLatestCapture && currentDupState === "duplicate_waiting") {
                setScannerDuplicateState("idle");
                setDuplicateCardItem(null);
              }

              const isLowOrNoMatch =
                recognized.confidence_status === "low" ||
                recognized.confidence_status === "no_match";

              if (!isLowOrNoMatch && isLatestCapture) {
                setLastAcceptedCardIdentity(newIdentity);
                setCurrentCandidateIdentity(null);
                setAcquisitionState("WAITING_FOR_NEXT_CARD");
                setPresenceState("present_locked");
                isCardLockedRef.current = true;
                lastTransitionReasonRef.current =
                  "Carta identificata: " +
                  (recognized.selected_printing?.name || recognized.suggested_card?.name || recognized.ocr_cleaned_title || "Carta MTG");
                suppressionReasonRef.current =
                  "In attesa della prossima carta — avanza la carta successiva nel feeder";
              } else if (isLatestCapture) {
                // Low confidence or unresolved match: keep in queue for review, allow automatic unlock on next card or manual retry
                if (recognized.confidence_status === "low" && newIdentity) {
                  setLastAcceptedCardIdentity(newIdentity);
                }
                setCurrentCandidateIdentity(null);
                setAcquisitionState("FAILED_RETRY_AVAILABLE");
                setPresenceState("present_locked");
                isCardLockedRef.current = true;
                lastTransitionReasonRef.current =
                  "Revisione richiesta: " +
                  (recognized.ocr_cleaned_title || "corrispondenza incerta");
                suppressionReasonRef.current =
                  "Avanza la prossima carta nel feeder o clicca Cattura / Riprova per ritentare";
              }

              const queueResult = { ...recognized, id: pendingId };
              setQueue((prev) => upsertCaptureResult(prev, pendingId, queueResult));
              setSelectedQueueItem((prev) =>
                prev?.id === pendingId || !prev ? queueResult : prev
              );
              playAudioChime();
              setSuccessBanner(t("scanner.cropsDetected", { count: 1 }));
            }
          } else {
            // Empty auto frames are not cards: remove the temporary row so
            // faces, shelves and other stable scenes never remain in review.
            if (triggerMode === "auto") {
              setQueue((prev) => prev.filter((item) => item.id !== pendingId));
              setSelectedQueueItem((prev) => prev?.id === pendingId ? null : prev);
              if (isLatestCapture) {
                currentJobStatusRef.current = "failed";
                invalidSceneLockRef.current = true;
                invalidSceneRetryAfterRef.current = Date.now() + 3000;
                setCurrentCandidateIdentity(null);
                setAcquisitionState("WAITING_FOR_NEXT_CARD");
                setPresenceState("present_locked");
                isCardLockedRef.current = true;
                lastTransitionReasonRef.current = "Nessuna carta rilevata: in attesa di una carta nell'inquadratura";
                suppressionReasonRef.current = "Scena senza carta ignorata. Se la carta è già inquadrata, premi Sblocca / Prossima.";
              }
              return;
            }

            // Manual captures remain available for review when detection fails.
            if (isLatestCapture) currentJobStatusRef.current = "failed";
            const noMatchItem: DetectedCardCrop = {
              ...pendingItem,
              confidence_score: 0.0,
              confidence_status: "no_match",
              ocr_cleaned_title: "Nessuna carta identificata nell'area di scansione",
            };
            // Ensure crop has persistent file path on disk
            api.scannerSaveFrameDataUrl(dataUrl).then((savedPath) => {
              setQueue((prev) =>
                prev.map((item) => (item.id === pendingId ? { ...item, crop_image_path: savedPath } : item))
              );
            }).catch(() => {});
            setQueue((prev) => upsertCaptureResult(prev, pendingId, noMatchItem));
            setSelectedQueueItem((prev) =>
              prev?.id === pendingId || !prev ? noMatchItem : prev
            );
            if (isLatestCapture) {
              setAcquisitionState("FAILED_RETRY_AVAILABLE");
              setPresenceState("present_locked");
              isCardLockedRef.current = true;
              lastTransitionReasonRef.current = "Riconoscimento non riuscito. Avanza la prossima carta o premi Cattura per riprovare.";
              suppressionReasonRef.current = "Avanza la prossima carta nel feeder o riprova manualmente.";
            }
          }
        })
        .catch((err) => {
          console.error("Continuous recognition error:", err);
          const isLatestCapture = activeJobIdRef.current === pendingId;
          if (isLatestCapture) currentJobStatusRef.current = "failed";
          const errorItem: DetectedCardCrop = {
            ...pendingItem,
            confidence_score: 0.0,
            confidence_status: "no_match",
            ocr_cleaned_title: `Errore scansione: ${err}`,
          };
          api.scannerSaveFrameDataUrl(dataUrl).then((savedPath) => {
            setQueue((prev) =>
              prev.map((item) => (item.id === pendingId ? { ...item, crop_image_path: savedPath } : item))
            );
          }).catch(() => {});
          setQueue((prev) => upsertCaptureResult(prev, pendingId, errorItem));
          setSelectedQueueItem((prev) =>
            prev?.id === pendingId || !prev ? errorItem : prev
          );
          if (isLatestCapture) {
            setAcquisitionState("FAILED_RETRY_AVAILABLE");
            setPresenceState("present_locked");
            isCardLockedRef.current = true;
            lastTransitionReasonRef.current = `Errore di riconoscimento: ${err}`;
            suppressionReasonRef.current = "Avanza la prossima carta nel feeder o riprova manualmente.";
          }
        })
        .finally(() => {
          setActiveJobsCount((c) => Math.max(0, c - 1));
          activeJobsCountRef.current = Math.max(0, activeJobsCountRef.current - 1);
          if (triggerMode === "manual") {
            setIsCapturing(false);
            setCaptureStatusText("");
          }
        })
      ).catch((err) => console.error("Recognition queue error:", err));
    },
    [
      isHardwareZoomSupported,
      zoom,
      isRawDiagnosticMode,
      roi,
      rotation,
      isMirrored,
      flipVertical,
      getBackendSettings,
      playAudioChime,
      settings.scanMode,
      settings.foilPreference,
      isCapturing,
      t,
    ]
  );

  const handleManualCapture = useCallback(() => {
    if (turboActive) { turbo.manual(); return; }
    if (!isStreaming || isCapturing || activeJobsCountRef.current >= 3) return;
    captureCurrentFrame("manual");
  }, [turboActive, turbo.manual, isStreaming, isCapturing, captureCurrentFrame]);

  // 7. Automatic Stable-Frame Capture & Presence Tracking Loop (Non-Blocking Continuous Producer)
  useEffect(() => {
    if (!isStreaming || turboActive) {
      if (animFrameIdRef.current) {
        cancelAnimationFrame(animFrameIdRef.current);
        animFrameIdRef.current = null;
      }
      prevFrameDataRef.current = null;
      stableStartTimeRef.current = null;
      isCardLockedRef.current = false;
      invalidSceneLockRef.current = false;
      invalidSceneRetryAfterRef.current = 0;
      lockedCardFingerprintRef.current = null;
      replacementConfirmCountRef.current = 0;
      motionWaveObservedRef.current = false;
      motionSlidingFramesRef.current = 0;
      consecutivePositiveRef.current = 0;
      consecutiveNegativeRef.current = 10;
      setAcquisitionState("EMPTY");
      setPresenceState("waiting");
      liveDetectionGenerationRef.current += 1;
      liveDetectionCandidateRef.current = null;
      liveCardDetectionRef.current = null;
      setLiveCardDetection(null);
      return;
    }

    let lastFpsCheck = performance.now();
    let frameCount = 0;

    const checkFrameStability = () => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) {
        animFrameIdRef.current = requestAnimationFrame(checkFrameStability);
        return;
      }

      frameCount++;
      const now = performance.now();

      // Low-resolution, detection-only probes draw the live card outline and
      // gate auto-capture. They never invoke OCR or add anything to the queue.
      if (
        (source === "webcam" || source === "obs") &&
        now - lastLiveDetectionAtRef.current >= 420 &&
        !liveDetectionPendingRef.current &&
        video.videoWidth > 0 && video.videoHeight > 0
      ) {
        lastLiveDetectionAtRef.current = now;
        liveDetectionPendingRef.current = true;
        const generation = liveDetectionGenerationRef.current;
        const probe = liveProbeCanvasRef.current || document.createElement("canvas");
        liveProbeCanvasRef.current = probe;
        const probeWidth = Math.min(640, video.videoWidth);
        const probeHeight = Math.max(1, Math.round(video.videoHeight * (probeWidth / video.videoWidth)));
        probe.width = probeWidth;
        probe.height = probeHeight;
        const probeContext = probe.getContext("2d", { willReadFrequently: false });
        if (probeContext) {
          probeContext.drawImage(video, 0, 0, probeWidth, probeHeight);
          const frameDataUrl = probe.toDataURL("image/jpeg", 0.72);
          api.scannerDetectLiveFrame(frameDataUrl)
            .then((detections) => {
              if (generation !== liveDetectionGenerationRef.current) return;
              const detection = detections.find((item) => item.confidence_score >= 0.52 && item.corners?.length === 4);
              if (!detection) {
                liveDetectionCandidateRef.current = null;
                liveCardDetectionRef.current = null;
                setLiveCardDetection(null);
                return;
              }
              const box = detection.bounding_box;
              const cx = (box.x + box.width / 2) / probeWidth;
              const cy = (box.y + box.height / 2) / probeHeight;
              const previous = liveDetectionCandidateRef.current;
              const sameCard = !!previous &&
                Math.abs(cx - previous.x) < 0.07 &&
                Math.abs(cy - previous.y) < 0.07 &&
                Math.abs(box.width / probeWidth - previous.width) < 0.12 &&
                Math.abs(box.height / probeHeight - previous.height) < 0.12;
              const stableCount = sameCard ? previous.count + 1 : 1;
              liveDetectionCandidateRef.current = {
                x: cx, y: cy,
                width: box.width / probeWidth,
                height: box.height / probeHeight,
                count: stableCount,
              };
              const live = {
                corners: detection.corners,
                frameWidth: probeWidth,
                frameHeight: probeHeight,
                confidence: detection.confidence_score,
                sharpness: detection.sharpness_score,
                stableCount,
                detectedAt: performance.now(),
              } satisfies LiveCardDetection;
              liveCardDetectionRef.current = live;
              setLiveCardDetection(live);
            })
            .catch((error) => {
              console.debug("Live card detection probe failed:", error);
              if (generation === liveDetectionGenerationRef.current) {
                liveDetectionCandidateRef.current = null;
                liveCardDetectionRef.current = null;
                setLiveCardDetection(null);
              }
            })
            .finally(() => {
              liveDetectionPendingRef.current = false;
            });
        } else {
          liveDetectionPendingRef.current = false;
        }
      }

      if (now - lastFpsCheck >= 1000) {
        setFps(Math.round((frameCount * 1000) / (now - lastFpsCheck)));
        frameCount = 0;
        lastFpsCheck = now;
      }

      // Internal offscreen canvas only - NEVER attached to visible DOM
      if (!stabilityCanvasRef.current) {
        stabilityCanvasRef.current = document.createElement("canvas");
      }
      const canvas = stabilityCanvasRef.current;
      if (canvas && video.videoWidth > 0) {
        canvas.width = 160;
        canvas.height = 120;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (ctx) {
          const vWidth = video.videoWidth;
          const vHeight = video.videoHeight;

          // Apply exact same orientation (rotation, mirror, flip), digital zoom, and ROI as captureCurrentFrame
          if (rotation !== 0 || isMirrored || flipVertical) {
            if (!orientedStabilityCanvasRef.current) {
              orientedStabilityCanvasRef.current = document.createElement("canvas");
            }
            const oStab = orientedStabilityCanvasRef.current;
            const isRot90or270 = rotation === 90 || rotation === 270;
            const oW = isRot90or270 ? 240 : 320;
            const oH = isRot90or270 ? 320 : 240;
            oStab.width = oW;
            oStab.height = oH;
            const oCtx = oStab.getContext("2d");
            if (oCtx) {
              oCtx.save();
              oCtx.translate(oW / 2, oH / 2);
              if (rotation !== 0) {
                oCtx.rotate((rotation * Math.PI) / 180);
              }
              oCtx.scale(isMirrored ? -1 : 1, flipVertical ? -1 : 1);
              const drawW = isRot90or270 ? oH : oW;
              const drawH = isRot90or270 ? oW : oH;
              oCtx.drawImage(video, 0, 0, vWidth, vHeight, -drawW / 2, -drawH / 2, drawW, drawH);
              oCtx.restore();

              let zoomSubX = 0;
              let zoomSubY = 0;
              let zoomSubW = oW;
              let zoomSubH = oH;
              if (!isHardwareZoomSupported && zoom > 1.0) {
                zoomSubW = oW / zoom;
                zoomSubH = oH / zoom;
                zoomSubX = (oW - zoomSubW) / 2;
                zoomSubY = (oH - zoomSubH) / 2;
              }
              const cropX = Math.round(zoomSubX + roi.x * zoomSubW);
              const cropY = Math.round(zoomSubY + roi.y * zoomSubH);
              const cropW = Math.round(roi.width * zoomSubW);
              const cropH = Math.round(roi.height * zoomSubH);
              const safeX = Math.max(0, Math.min(oW - 10, cropX));
              const safeY = Math.max(0, Math.min(oH - 10, cropY));
              const safeW = Math.max(10, Math.min(oW - safeX, cropW));
              const safeH = Math.max(10, Math.min(oH - safeY, cropH));
              ctx.drawImage(oStab, safeX, safeY, safeW, safeH, 0, 0, 160, 120);
            }
          } else {
            let zoomSubX = 0;
            let zoomSubY = 0;
            let zoomSubW = vWidth;
            let zoomSubH = vHeight;
            if (!isHardwareZoomSupported && zoom > 1.0) {
              zoomSubW = vWidth / zoom;
              zoomSubH = vHeight / zoom;
              zoomSubX = (vWidth - zoomSubW) / 2;
              zoomSubY = (vHeight - zoomSubH) / 2;
            }
            const cropX = Math.round(zoomSubX + roi.x * zoomSubW);
            const cropY = Math.round(zoomSubY + roi.y * zoomSubH);
            const cropW = Math.round(roi.width * zoomSubW);
            const cropH = Math.round(roi.height * zoomSubH);
            const safeX = Math.max(0, Math.min(vWidth - 10, cropX));
            const safeY = Math.max(0, Math.min(vHeight - 10, cropY));
            const safeW = Math.max(10, Math.min(vWidth - safeX, cropW));
            const safeH = Math.max(10, Math.min(vHeight - safeY, cropH));

            ctx.drawImage(video, safeX, safeY, safeW, safeH, 0, 0, 160, 120);
          }

          const currentData = ctx.getImageData(0, 0, 160, 120);

          let motionDiff = 0;
          if (prevFrameDataRef.current) {
            let diffScore = 0;
            const d1 = currentData.data;
            const d2 = prevFrameDataRef.current.data;
            const step = 16; // Check every 4th pixel (4 bytes per pixel)
            for (let i = 0; i < d1.length; i += step) {
              diffScore += Math.abs(d1[i] - d2[i]);
            }
            motionDiff = diffScore / (d1.length / step);
          }
          prevFrameDataRef.current = currentData;

          const isStable = motionDiff < 5.5;
          const isHandObstructing = detectHandObstruction(currentData.data, 160, 120);

          // Track feeder motion wave when a card is locked so sliding the next card over the previous one unlocks reliably
          if (isCardLockedRef.current && !isStable) {
            motionWaveObservedRef.current = true;
            if (motionDiff >= 8.0) {
              motionSlidingFramesRef.current = Math.min(25, motionSlidingFramesRef.current + 1);
            }
            replacementConfirmCountRef.current = 0;
            suppressionReasonRef.current = "Movimento carta rilevato nel feeder — attendere stabilizzazione...";
          }

          // Presence & Focus analysis sampled every ~80ms
          const shouldSample = now - lastPresenceSampleTimeRef.current >= 80;
          let centerStd = 0;
          let gradMean = 0;
          let sharpness = 0;
          let lumDiff = 0;
          let presenceConf = 0;
          let isCardObserved = false;

          if (shouldSample) {
            lastPresenceSampleTimeRef.current = now;
            const d = currentData.data;
            const width = 160;

            // Center area: x: 24..136, y: 18..102
            let centerSum = 0;
            let centerSqSum = 0;
            let centerPixels = 0;
            let gradSum = 0;
            let laplacianSqSum = 0;
            let laplacianCount = 0;

            for (let y = 18; y < 102; y += 2) {
              for (let x = 24; x < 136; x += 2) {
                const idx = (y * width + x) * 4;
                const lum = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
                centerSum += lum;
                centerSqSum += lum * lum;
                centerPixels++;

                if (x > 24 && x < 134 && y > 18 && y < 100) {
                  const leftIdx = (y * width + (x - 2)) * 4;
                  const rightIdx = (y * width + (x + 2)) * 4;
                  const topIdx = ((y - 2) * width + x) * 4;
                  const bottomIdx = ((y + 2) * width + x) * 4;

                  const lumL = 0.299 * d[leftIdx] + 0.587 * d[leftIdx + 1] + 0.114 * d[leftIdx + 2];
                  const lumR = 0.299 * d[rightIdx] + 0.587 * d[rightIdx + 1] + 0.114 * d[rightIdx + 2];
                  const lumT = 0.299 * d[topIdx] + 0.587 * d[topIdx + 1] + 0.114 * d[topIdx + 2];
                  const lumB = 0.299 * d[bottomIdx] + 0.587 * d[bottomIdx + 1] + 0.114 * d[bottomIdx + 2];

                  const gx = Math.abs(lumR - lumL);
                  const gy = Math.abs(lumB - lumT);
                  gradSum += (gx + gy) / 2;

                  const lap = 4 * lum - lumL - lumR - lumT - lumB;
                  laplacianSqSum += lap * lap;
                  laplacianCount++;
                }
              }
            }

            const centerMean = centerPixels > 0 ? centerSum / centerPixels : 0;
            const centerVar = centerPixels > 0 ? centerSqSum / centerPixels - centerMean * centerMean : 0;
            centerStd = Math.sqrt(Math.max(0, centerVar));
            gradMean = laplacianCount > 0 ? gradSum / laplacianCount : 0;
            sharpness = laplacianCount > 0 ? Math.sqrt(laplacianSqSum / laplacianCount) * 10 : 0;

            // Perimeter luminance sample (white surface reference)
            let perimSum = 0;
            let perimPixels = 0;
            for (let y = 0; y < 10; y += 2) {
              for (let x = 0; x < width; x += 4) {
                const idx = (y * width + x) * 4;
                perimSum += 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
                perimPixels++;
              }
            }
            for (let y = 110; y < 120; y += 2) {
              for (let x = 0; x < width; x += 4) {
                const idx = (y * width + x) * 4;
                perimSum += 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
                perimPixels++;
              }
            }
            const perimMean = perimPixels > 0 ? perimSum / perimPixels : 255;
            lumDiff = Math.abs(centerMean - perimMean);

            if (isHandObstructing) {
              isCardObserved = false;
              suppressionReasonRef.current = "Mano o ostacolo rilevato nell'area di scansione — attendere...";
            } else {
              // Card observation condition: surface contrast, text/art edges, or standard deviation
              isCardObserved =
                (gradMean > 6.5 && sharpness > 48.0) ||
                (centerStd > 20.0 && gradMean > 4.8) ||
                (lumDiff > 24.0 && gradMean > 4.8);
            }
            presenceConf = Math.min(
              100,
              Math.max(0, Math.round(((centerStd / 35.0 + gradMean / 20.0 + lumDiff / 35.0) / 3) * 100))
            );

            const N_CONFIRM = 4;
            const N_REMOVE = 5;

            if (isCardObserved) {
              consecutivePositiveRef.current++;
              consecutiveNegativeRef.current = 0;

              if (consecutivePositiveRef.current >= N_CONFIRM) {
                if (
                  acquisitionStateRef.current === "EMPTY" ||
                  acquisitionStateRef.current === "CARD_ENTERING" ||
                  acquisitionStateRef.current === "CARD_CANDIDATE"
                ) {
                  setAcquisitionState(isAutoCaptureEnabledRef.current ? "CARD_PRESENT" : "PAUSED");
                  setPresenceState("stabilizing");
                  lastTransitionReasonRef.current = `Presenza carta confermata (+${N_CONFIRM} fotogrammi)`;
                }
              } else if (acquisitionStateRef.current === "EMPTY") {
                setAcquisitionState(isAutoCaptureEnabledRef.current ? "CARD_ENTERING" : "PAUSED");
                setPresenceState("stabilizing");
                lastTransitionReasonRef.current = `Carta in ingresso nel feeder (+${consecutivePositiveRef.current}/${N_CONFIRM})`;
              }
            } else if (!isHandObstructing) {
              consecutiveNegativeRef.current++;
              consecutivePositiveRef.current = 0;

              if (consecutiveNegativeRef.current >= N_REMOVE) {
                if (isCardLockedRef.current || acquisitionStateRef.current !== "EMPTY") {
                  isCardLockedRef.current = false;
                  invalidSceneLockRef.current = false;
                  invalidSceneRetryAfterRef.current = 0;
                  lockedCardFingerprintRef.current = null;
                  replacementConfirmCountRef.current = 0;
                  motionWaveObservedRef.current = false;
                  motionSlidingFramesRef.current = 0;
                  setAcquisitionState(isAutoCaptureEnabledRef.current ? "EMPTY" : "PAUSED");
                  setPresenceState("waiting");
                  lastTransitionReasonRef.current = `Superficie vuota confermata (-${N_REMOVE} fotogrammi). Blocco rimosso.`;
                  suppressionReasonRef.current = null;
                }
              }
            }

            // Periodic telemetry update (~150ms)
            if (now - lastTelemetryUpdateTimeRef.current >= 150) {
              lastTelemetryUpdateTimeRef.current = now;
              const sharpnessQual: SharpnessQuality =
                sharpness >= 220 ? "excellent" : sharpness >= 100 ? "fair" : "blurry";

              setTelemetry({
                acquisitionState: acquisitionStateRef.current,
                presenceState: presenceStateRef.current,
                presenceConfidence: presenceConf,
                consecutivePositive: consecutivePositiveRef.current,
                consecutiveNegative: consecutiveNegativeRef.current,
                nConfirmThreshold: N_CONFIRM,
                nRemoveThreshold: N_REMOVE,
                sharpnessScore: sharpness,
                sharpnessQuality: sharpnessQual,
                frameMotionDiff: motionDiff,
                isStable,
                activeJobId: activeJobIdRef.current,
                jobStatus: currentJobStatusRef.current,
                isCardLocked: isCardLockedRef.current,
                lastTransitionReason: lastTransitionReasonRef.current,
                suppressionReason: suppressionReasonRef.current,
              });
            }
          }

          // Auto-capture evaluation (strictly when enabled)
          if (isAutoCaptureEnabledRef.current) {
            const isConfirmedPresent = consecutivePositiveRef.current >= 4;
            const liveDetection = liveCardDetectionRef.current;
            const hasStableCardOutline = !!liveDetection &&
              liveDetection.stableCount >= 2 &&
              liveDetection.sharpness >= 8 &&
              performance.now() - liveDetection.detectedAt < 1100;
            const cooldownMs = cooldownMsRef.current;
            const timeSinceLastCapture = Date.now() - lastCaptureTimeRef.current;

            if (invalidSceneLockRef.current) {
              // A stable non-card scene (for example a face or room) must not
              // be re-submitted on every small motion. Permit a retry only
              // after a substantial, stable scene change and a short cooldown
              // so a real card can enter without requiring a manual reset.
              stableStartTimeRef.current = null;
              replacementConfirmCountRef.current = 0;
              if (
                isConfirmedPresent && isStable && !isHandObstructing &&
                hasStableCardOutline &&
                Date.now() >= invalidSceneRetryAfterRef.current &&
                lockedCardFingerprintRef.current
              ) {
                const changedFingerprint = extractCardFingerprint(currentData.data);
                const sceneDelta = computeFingerprintDiff(changedFingerprint, lockedCardFingerprintRef.current);
                if (sceneDelta >= 9.0) {
                  invalidSceneLockRef.current = false;
                  invalidSceneRetryAfterRef.current = 0;
                  isCardLockedRef.current = false;
                  lockedCardFingerprintRef.current = null;
                  suppressionReasonRef.current = "Inquadratura cambiata: verifico se è entrata una carta";
                } else {
                  suppressionReasonRef.current = "Scena senza carta ignorata — in attesa di una nuova inquadratura";
                }
              } else {
                suppressionReasonRef.current = "Scena senza carta ignorata — in attesa di una nuova inquadratura";
              }
            } else if (isCardLockedRef.current) {
              // Stationary card locked -> check if a new card was advanced in the feeder without an empty bed pause
              stableStartTimeRef.current = null;
              if (isConfirmedPresent && isStable && !isHandObstructing && hasStableCardOutline) {
                const currentFp = extractCardFingerprint(currentData.data);
                if (lockedCardFingerprintRef.current) {
                  const fpDiff = computeFingerprintDiff(currentFp, lockedCardFingerprintRef.current);
                  const isMotionAssistedReplace = motionWaveObservedRef.current && fpDiff >= 5.8;
                  const isDirectVisualReplace = fpDiff >= 9.0;
                  const isSustainedSlideReplace = motionSlidingFramesRef.current >= 4 && fpDiff >= 3.2;

                  if (isMotionAssistedReplace || isDirectVisualReplace || isSustainedSlideReplace) {
                    replacementConfirmCountRef.current++;
                    const requiredConfirms = isMotionAssistedReplace ? 2 : 3;
                    if (replacementConfirmCountRef.current >= requiredConfirms) {
                      // Confirmed card advancement in feeder: unlock acquisition for new card!
                      isCardLockedRef.current = false;
                      lockedCardFingerprintRef.current = null;
                      replacementConfirmCountRef.current = 0;
                      motionWaveObservedRef.current = false;
                      motionSlidingFramesRef.current = 0;
                      if (duplicateStateRef.current === "duplicate_waiting") {
                        setScannerDuplicateState("idle");
                        setDuplicateCardItem(null);
                      }
                      suppressionReasonRef.current = null;
                      lastTransitionReasonRef.current = `Nuova carta avanzata nel feeder (delta ${fpDiff.toFixed(1)}). Sblocco acquisizione.`;
                      setAcquisitionState("CARD_PRESENT");
                      setPresenceState("stabilizing");
                    } else {
                      suppressionReasonRef.current = `Verifica nuova carta nel feeder (${replacementConfirmCountRef.current}/${requiredConfirms}, delta ${fpDiff.toFixed(1)})...`;
                    }
                  } else {
                    replacementConfirmCountRef.current = 0;
                    if (!suppressionReasonRef.current) {
                      suppressionReasonRef.current = "In attesa della prossima carta nel feeder";
                    }
                  }
                } else {
                  lockedCardFingerprintRef.current = currentFp;
                }
              }
            } else if (
              isConfirmedPresent &&
              isStable &&
              !isHandObstructing &&
              hasStableCardOutline &&
              activeJobsCountRef.current < 3
            ) {
              if (timeSinceLastCapture > cooldownMs) {
                if (stableStartTimeRef.current === null) {
                  stableStartTimeRef.current = Date.now();
                  setAcquisitionState("CARD_STABLE");
                  setPresenceState("stabilizing");
                  lastTransitionReasonRef.current = "Carta stabile nel feeder — acquisizione automatica...";
                } else if (Date.now() - stableStartTimeRef.current >= stabilizationMsRef.current) {
                  // Card stable for stabilizationMs -> Trigger Auto Capture!
                  stableStartTimeRef.current = null;
                  // captureCurrentFrame claims the lock synchronously after checking it.
                  // Pre-locking here makes its duplicate guard reject every auto-capture.
                  captureCurrentFrame("auto");
                }
              }
            } else {
              stableStartTimeRef.current = null;
            }
          }
        }
      }

      animFrameIdRef.current = requestAnimationFrame(checkFrameStability);
    };

    animFrameIdRef.current = requestAnimationFrame(checkFrameStability);
    return () => {
      if (animFrameIdRef.current) {
        cancelAnimationFrame(animFrameIdRef.current);
        animFrameIdRef.current = null;
      }
      prevFrameDataRef.current = null;
      stableStartTimeRef.current = null;
      liveDetectionGenerationRef.current += 1;
      liveDetectionCandidateRef.current = null;
      liveCardDetectionRef.current = null;
      setLiveCardDetection(null);
    };
  }, [
    isStreaming,
    source,
    isHardwareZoomSupported,
    zoom,
    roi,
    rotation,
    isMirrored,
    flipVertical,
    captureCurrentFrame,
    turboActive,
  ]);

  // 8. Manual Duplicate Action (+1 Copia Identica)
  const handleDuplicateLastCard = () => {
    if (turboActive) { turbo.copy(); return; }
    if (queue.length === 0) return;
    const targetItem = selectedQueueItem || queue[0];
    setQueue((prev) =>
      prev.map((q) => (q.id === targetItem.id ? { ...q, quantity: q.quantity + 1 } : q))
    );
    playAudioChime();
    setSuccessBanner(`+1 Copia aggiunta per "${targetItem.ocr_cleaned_title || targetItem.selected_printing?.name || 'carta'}"`);
  };

  // Consecutive Duplicate Handlers
  const handleConfirmDuplicateQuantity = () => {
    if (!duplicateCardItem) return;
    setQueue((prev) =>
      prev.map((item) =>
        item.id === duplicateCardItem.id
          ? { ...item, quantity: pendingDuplicateQuantity }
          : item
      )
    );
    setScannerDuplicateState("idle");
    setDuplicateCardItem(null);
    setAcquisitionState("WAITING_FOR_NEXT_CARD");
    setPresenceState("present_locked");
    isCardLockedRef.current = true;
    lastTransitionReasonRef.current = `Quantità aggiornata a ${pendingDuplicateQuantity} copie`;
    suppressionReasonRef.current = "Quantità confermata — avanza la prossima carta nel feeder";
    playAudioChime();
    setSuccessBanner(
      t("scanner.duplicateQuantityUpdated", { qty: pendingDuplicateQuantity })
    );
  };

  const handleForceResumeScan = () => {
    setScannerDuplicateState("idle");
    setDuplicateCardItem(null);
    setLastAcceptedCardIdentity(null);
    isCardLockedRef.current = false;
    invalidSceneLockRef.current = false;
    invalidSceneRetryAfterRef.current = 0;
    lockedCardFingerprintRef.current = null;
    replacementConfirmCountRef.current = 0;
    motionWaveObservedRef.current = false;
    motionSlidingFramesRef.current = 0;
    consecutivePositiveRef.current = 0;
    consecutiveNegativeRef.current = 10;
    setAcquisitionState(isAutoCaptureEnabled ? "EMPTY" : "PAUSED");
    setPresenceState("waiting");
    lastTransitionReasonRef.current = "Sblocco manuale feeder — pronto per la prossima carta";
    suppressionReasonRef.current = null;
    setSuccessBanner(t("common.done"));
  };

  const handleSelectPrinting = (cropId: string, printing: ScryfallSearchResult) => {
    setQueue((prev) =>
      prev.map((q) =>
        q.id === cropId
          ? {
              ...q,
              selected_printing: printing,
              is_auto_selected: false,
              confidence_status: "high",
              language: printing.lang || q.language,
            }
          : q
      )
    );
  };

  // 9. Hardware Flatbed Scan
  const handleTriggerFlatbedScan = async () => {
    try {
      setIsScanningHardware(true);
      setCaptureStatusText(t("scanner.scanning"));
      const startTime = performance.now();

      const crops = await api.scannerScanFlatbed(
        selectedScannerId || null,
        scannerDpi,
        getBackendSettings("flatbed")
      );
      const latency = Math.round(performance.now() - startTime);
      setProcessingLatencyMs(latency);

      if (crops.length > 0) {
        setQueue((prev) => [...crops, ...prev]);
        setSelectedQueueItem(crops[0]);
        setSuccessBanner(t("scanner.cropsDetected", { count: crops.length }));
        playAudioChime();
      } else {
        alert(t("scanner.noCropsDetected"));
      }

      // Flatbed-specific preview: thumbnails of the cards actually detected on the scanned page
      const scanBatchId = "flatbed-" + Date.now().toString(36);
      const newPreviews: SourcePreviewItem[] = crops.map((c, idx) => ({
        id: `${scanBatchId}-${idx}`,
        name:
          c.selected_printing?.name ||
          c.suggested_card?.name ||
          c.ocr_cleaned_title ||
          `Carta ${idx + 1}`,
        thumbUrl: c.crop_image_url,
        status: summarizeCropsStatus([c]),
        cropsCount: 1,
        queueIds: [c.id],
      }));
      setFlatbedPreviews((prev) => [...newPreviews, ...prev].slice(0, MAX_SOURCE_PREVIEWS));
    } catch (err) {
      console.error("Flatbed scan error:", err);
      alert(`Scanner error: ${err}`);
    } finally {
      setIsScanningHardware(false);
      setCaptureStatusText("");
    }
  };

  // 10. Image & Folder Import Handlers (shared by file picker, folder picker and drag-and-drop)
  const processImportFiles = async (rawFiles: File[]) => {
    const files = rawFiles.filter(
      (f) => (f.type && f.type.startsWith("image/")) || IMPORT_IMAGE_EXT.test(f.name)
    );
    if (files.length === 0) {
      if (rawFiles.length > 0) {
        alert("Nessuna immagine valida trovata (formati supportati: PNG, JPG, BMP, TIFF, WEBP).");
      }
      return;
    }

    setIsCapturing(true);
    let firstSelected = false;
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setCaptureStatusText(
          t("scanner.batchProgress", { current: i + 1, total: files.length })
        );

        const previewId = "import-" + Date.now().toString(36) + "-" + i;
        const thumbUrl = URL.createObjectURL(file);
        importObjectUrlsRef.current.push(thumbUrl);
        setImportPreviews((prev) =>
          [
            { id: previewId, name: file.name, thumbUrl, status: "processing" as SourcePreviewStatus, cropsCount: 0, queueIds: [] },
            ...prev,
          ].slice(0, MAX_SOURCE_PREVIEWS)
        );

      let dataUrl: string | null = null;
        try {
          dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = reject;
            reader.readAsDataURL(file);
          });

          const crops = await api.scannerProcessFrame(dataUrl, getBackendSettings("file"));
          if (crops.length > 0) {
            setQueue((prev) => [...crops, ...prev]);
            if (!firstSelected && !selectedQueueItem) {
              setSelectedQueueItem(crops[0]);
              firstSelected = true;
            }
            setImportPreviews((prev) =>
              prev.map((p) =>
                p.id === previewId
                  ? {
                      ...p,
                      status: summarizeCropsStatus(crops),
                      cropsCount: crops.length,
                      queueIds: crops.map((c) => c.id),
                      detail:
                        crops[0].selected_printing?.name ||
                        crops[0].suggested_card?.name ||
                        crops[0].ocr_cleaned_title ||
                        undefined,
                    }
                  : p
              )
            );
          } else {
            // Keep unrecognized imports in the shared queue for manual review / retry (same as webcam)
            const failedId = "import-nomatch-" + Date.now().toString(36) + "-" + i;
            const failedItem: DetectedCardCrop = {
              id: failedId,
              crop_image_url: dataUrl,
              bounding_box: { x: 0, y: 0, width: 0, height: 0 },
              orientation_degrees: 0,
              confidence_score: 0.0,
              confidence_status: "no_match",
              ocr_cleaned_title: `Nessuna carta identificata (${file.name})`,
              scan_mode: settings.scanMode,
              is_auto_selected: false,
              candidate_cards: [],
              quantity: 1,
              language: "en",
              finish: settings.foilPreference === "foil" ? "foil" : "nonfoil",
              condition: "NM",
              collection_ids: [],
            };
            setQueue((prev) => [failedItem, ...prev]);
            api.scannerSaveFrameDataUrl(dataUrl).then((savedPath) => {
              setQueue((prev) =>
                prev.map((item) => (item.id === failedId ? { ...item, crop_image_path: savedPath } : item))
              );
            }).catch(() => {});
            setImportPreviews((prev) =>
              prev.map((p) =>
                p.id === previewId
                  ? { ...p, status: "no_match", cropsCount: 0, queueIds: [failedId], detail: "Nessuna carta rilevata" }
                  : p
              )
            );
          }
        } catch (fileErr) {
          console.error(`Import error for ${file.name}:`, fileErr);
          let failedQueueId: string | null = null;
          if (dataUrl) {
            failedQueueId = `import-error-${Date.now().toString(36)}-${i}`;
            const failedItem: DetectedCardCrop = {
              id: failedQueueId,
              crop_image_url: dataUrl,
              bounding_box: { x: 0, y: 0, width: 0, height: 0 },
              orientation_degrees: 0,
              confidence_score: 0,
              confidence_status: "no_match",
              ocr_cleaned_title: `Errore elaborazione: ${file.name}`,
              scan_mode: settings.scanMode,
              is_auto_selected: false,
              candidate_cards: [],
              quantity: 1,
              language: "en",
              finish: settings.foilPreference === "foil" ? "foil" : "nonfoil",
              condition: "NM",
              collection_ids: [],
            };
            setQueue((prev) => [failedItem, ...prev]);
            api.scannerSaveFrameDataUrl(dataUrl).then((savedPath) => {
              setQueue((prev) =>
                prev.map((item) => (item.id === failedQueueId ? { ...item, crop_image_path: savedPath } : item))
              );
            }).catch(() => {});
          }
          setImportPreviews((prev) =>
            prev.map((p) =>
              p.id === previewId
                ? { ...p, status: "error", detail: String(fileErr), queueIds: failedQueueId ? [failedQueueId] : [] }
                : p
            )
          );
        }
      }
      playAudioChime();
      setSuccessBanner(t("common.done"));
    } finally {
      setIsCapturing(false);
      setCaptureStatusText("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (folderInputRef.current) folderInputRef.current.value = "";
    }
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    await processImportFiles(Array.from(files));
  };

  const handleImportDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    if (!isDragActive) setIsDragActive(true);
  };

  const handleImportDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDragActive(false);
  };

  const handleImportDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragActive(false);
    if (isCapturing) return;
    const dropped = Array.from(e.dataTransfer.files || []);
    await processImportFiles(dropped);
  };

  const openPreviewInLightbox = (item: SourcePreviewItem) => {
    const targetId = item.queueIds[0];
    if (!targetId) return;
    const idx = queue.findIndex((q) => q.id === targetId);
    if (idx >= 0) {
      setSelectedQueueItem(queue[idx]);
      setInspectingCropIndex(idx);
    }
  };

  const clearImportPreviews = () => {
    importObjectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    importObjectUrlsRef.current = [];
    setImportPreviews([]);
  };

  // 11. Queue Selection & Bulk Actions
  const toggleSelectQueueItem = (id: string) => {
    setSelectedQueueIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedQueueIds.size === queue.length) {
      setSelectedQueueIds(new Set());
    } else {
      setSelectedQueueIds(new Set(queue.map((q) => q.id)));
    }
  };

  const handleBulkSetCondition = (condition: string) => {
    setQueue((prev) =>
      prev.map((q) => (selectedQueueIds.has(q.id) ? { ...q, condition } : q))
    );
  };

  const handleBulkSetFinish = (finish: string) => {
    setQueue((prev) =>
      prev.map((q) => (selectedQueueIds.has(q.id) ? { ...q, finish } : q))
    );
  };

  const handleBulkSetLanguage = (language: string) => {
    setQueue((prev) =>
      prev.map((q) => (selectedQueueIds.has(q.id) ? { ...q, language } : q))
    );
  };

  const discardQueueRows = async (rows: DetectedCardCrop[]) => {
    if (submittingInventoryRef.current) return;
    const eligible = rows.filter((row) => row.confidence_status !== "processing");
    if (!eligible.length || !window.confirm(`Scartare ${eligible.length} elementi dalla coda di revisione?`)) return;
    const turboIds = eligible.filter((row) => isTurboId(row.id)).map((row) => row.id);
    try {
      const discarded = new Set(eligible.filter((row) => !isTurboId(row.id)).map((row) => row.id));
      if (turboIds.length) for (const id of await turbo.discard(turboIds)) discarded.add(id);
      for (const id of discarded) if (isTurboId(id)) importedTurboJobs.current.set(id, "discarded");
      setQueue((prev) => prev.filter((row) => !discarded.has(row.id)));
      setSelectedQueueIds((prev) => new Set([...prev].filter((id) => !discarded.has(id))));
      setSelectedQueueItem((prev) => prev && discarded.has(prev.id) ? null : prev);
    } catch (error) {
      turbo.setError(String(error));
    }
  };
  const handleBulkDelete = () => void discardQueueRows(queue.filter((row) => selectedQueueIds.has(row.id)));

  const commitQueueRows = async (rows: DetectedCardCrop[], defaults: { collectionId?: string; locationId?: string } = {}) => {
    if (submittingInventoryRef.current) return;
    const jobs = rows.flatMap((item) => {
      const input = scannerConfirmationInput(item, defaults);
      return input ? [{ item, input }] : [];
    });
    const deferred = rows.length - jobs.length;
    if (!jobs.length) {
      setQueueCommitMessage("Seleziona una stampa per le carte incerte. Gli elementi ancora in elaborazione saranno disponibili al termine.");
      return;
    }
    submittingInventoryRef.current = true;
    setIsSubmittingInventory(true);
    setQueueCommitMessage("");
    setQueueCommitProgress({ completed: 0, total: jobs.length });
    const submitted = new Set<string>();
    const failures = new Map<string, string>();
    try {
      for (const { item, input } of jobs) {
        try {
          await commitScannerItem(item.id, input);
          submitted.add(item.id);
        } catch (error) {
          failures.set(item.id, String(error));
          console.error("Aggiunta carta alla collezione", item.id, error);
        }
        setQueueCommitProgress({ completed: submitted.size + failures.size, total: jobs.length });
      }
      setQueue((previous) => previous.filter((item) => !submitted.has(item.id)).map((item) =>
        failures.has(item.id) ? { ...item, acquisition_error: failures.get(item.id) } : item));
      setSelectedQueueIds((previous) => new Set([...previous].filter((id) => !submitted.has(id))));
      setSelectedQueueItem((previous) => previous && submitted.has(previous.id) ? null : previous);
      if (jobs.some(({ item }) => submitted.has(item.id) && !isTurboId(item.id))) onCardAddedToInventory();
      const pendingSaves = [...submitted].filter(isTurboId).length;
      const saved = submitted.size - pendingSaves;
      const messages = [];
      if (pendingSaves) messages.push(`${pendingSaves} salvataggi avviati. L’inventario si aggiorna al completamento.`);
      if (saved) messages.push(`${saved} elementi aggiunti all’inventario.`);
      if (deferred) messages.push(`${deferred} elementi da verificare o ancora in elaborazione restano in coda.`);
      if (failures.size) messages.push(`${failures.size} elementi non aggiunti restano selezionati. ${failures.values().next().value}`);
      setQueueCommitMessage(messages.join(" "));
      if (submitted.size) setSuccessBanner(messages.slice(0, pendingSaves && saved ? 2 : 1).join(" "));
      if (pendingSaves) void turbo.refresh();
    } finally {
      submittingInventoryRef.current = false;
      setIsSubmittingInventory(false);
    }
  };

  const handleBulkCommit = () => commitQueueRows(queue.filter((item) => selectedQueueIds.has(item.id)),
    { collectionId: batchCollectionId, locationId: batchLocationId });
  const handleConfirmItem = (item: DetectedCardCrop) => commitQueueRows([item]);
  const handleConfirmAllHighConfidence = () => commitQueueRows(queue.filter((item) => item.confidence_status === "high"));

  const cameraStreamButton = (
    <button
      onClick={isStreaming ? stopStream : () => void startStream()}
      className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${compactCamera ? "" : "w-full"} ${
        isStreaming ? "bg-slate-800 text-rose-200 hover:bg-rose-950" : "bg-indigo-600 text-white hover:bg-indigo-500"
      }`}
    >
      {isStreaming ? <Square className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 fill-current" />}
      {t(isStreaming ? "scanner.stopCamera" : "scanner.startCamera")}
    </button>
  );
  const cameraCaptureButtons = (
    <>
      <button
        onClick={handleManualCapture}
        disabled={!isStreaming || isCapturing || activeJobsCount > 0}
        className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-[var(--mana-accent)]/30 bg-[var(--mana-accent)]/10 px-3 py-2 text-xs font-semibold text-blue-200 hover:bg-[var(--mana-accent)]/20 disabled:opacity-40 ${compactCamera ? "" : "w-full"}`}
      >
        {isCapturing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
        {t(isCapturing ? "scanner.capturing" : "scanner.captureFrame")}
      </button>
      <button
        onClick={handleDuplicateLastCard}
        disabled={!queue.length}
        className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-40 ${compactCamera ? "" : "w-full"}`}
      >
        <Copy className="h-3.5 w-3.5" />
        {compactCamera ? "+1 copia" : t("scanner.scanDuplicateBtn")}
      </button>
    </>
  );
  const latestCapture = compactCamera ? queue[0] : undefined;
  const latestCard = latestCapture?.selected_printing || latestCapture?.suggested_card;
  const workspaceButton = "inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800";

  return (
    <div data-camera-workspace={compactCamera ? "compact" : undefined} className={compactCamera ? "space-y-3" : "space-y-6"}>
      {/* Top Banner / Notification */}
      {successBanner && (
        <div className={`flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 shadow-xs ${compactCamera ? "px-3 py-1.5 text-xs" : "p-3.5 text-sm"}`}>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>{successBanner}</span>
          </div>
          <button
            onClick={() => setSuccessBanner(null)}
            className="text-emerald-400 hover:text-emerald-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Unindexed Artwork Catalog Alert Banner */}
      {!compactCamera && catalogStatus && catalogStatus.local_indexed_records < 500 && (
        <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs sm:text-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
            <span>
              <strong className="text-amber-300">Catalogo illustrazioni Scryfall non sincronizzato</strong> ({catalogStatus.local_indexed_records} / 35.000+ carte indicizzate). Il riconoscimento visivo rapido con webcam richiede la sincronizzazione del catalogo illustrazioni.
            </span>
          </div>
          <button
            onClick={() => setIsCatalogModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shrink-0 cursor-pointer shadow transition-colors"
          >
            <Database className="w-3.5 h-3.5" />
            <span>Sincronizza Catalogo Artwork</span>
          </button>
        </div>
      )}

      <WorkspaceHeading chapter={compactCamera ? "Webcam" : "Acquisizione"} title={compactCamera ? "Postazione webcam" : t("scanner.title")}
        description={compactCamera ? undefined : t("scanner.subtitle")} icon={<Camera />} />
      {!compactCamera && <div className="workspace-toolbar flex flex-wrap items-center justify-between gap-3">
        {/* Quick Scan vs Normal Scan Segmented Switch */}
        <div className="flex items-center gap-1.5 bg-slate-950 p-1.5 rounded-xl border border-slate-800 shadow-inner flex-wrap">
          {!cameraSource && <>
          <button
            onClick={() => updateSettings({ scanMode: "quick" })}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
              settings.scanMode === "quick"
                ? "bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 shadow-md ring-1 ring-amber-400"
                : "text-slate-400 hover:text-slate-200 hover:bg-slate-900"
            }`}
            title={t("scanner.quickScanDesc")}
          >
            <Zap className="w-4 h-4 fill-current" />
            <span>{t("scanner.quickScan")}</span>
          </button>

          <button
            onClick={() => updateSettings({ scanMode: "normal" })}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
              settings.scanMode === "normal"
                ? "bg-gradient-to-r from-indigo-500 to-indigo-600 text-white shadow-md ring-1 ring-indigo-400"
                : "text-slate-400 hover:text-slate-200 hover:bg-slate-900"
            }`}
            title={t("scanner.normalScanDesc")}
          >
            <Target className="w-4 h-4" />
            <span>{t("scanner.normalScan")}</span>
          </button>

          </>}
          {/* Workspace Mode: Single Card vs Multi-Card */}
          <div className="h-4 w-px bg-slate-800 mx-1 hidden sm:block" />
          {source === "scanner" ? <span className="px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 bg-slate-800 text-indigo-300"
            title="Ritaglia le singole carte presenti sul foglio"><Layers className="w-3.5 h-3.5" />Ritaglio multi-carta</span> : <button
            onClick={() =>
              updateSettings({
                workspaceMode: settings.workspaceMode === "single_card" ? "multi_card" : "single_card",
              })
            }
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
              settings.workspaceMode === "single_card"
                ? "bg-slate-800 text-indigo-300 border border-indigo-700/60 shadow-xs"
                : "bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200"
            }`}
            title={
              source === "webcam" || source === "obs"
                ? "Webcam e OBS acquisiscono una sola carta alla volta; Multi-Carta resta disponibile per scanner piano e importazioni."
                : settings.workspaceMode === "single_card"
                ? "Modalità 1 Carta: usa direttamente l'area di lavoro (ROI) configurata come carta, senza secondo ritaglio o distorsione dei bordi."
                : "Modalità Multi-Carta: segmenta più carte distinte all'interno dell'area di lavoro."
            }
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{settings.workspaceMode === "single_card" ? t("scanner.workspaceModeSingle") : t("scanner.workspaceModeMulti")}</span>
          </button>}

          {/* Developer Pipeline Diagnostics Toggle */}
          <button
            onClick={() => updateSettings({ diagnosticMode: !settings.diagnosticMode })}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
              settings.diagnosticMode
                ? "bg-purple-950/80 text-purple-300 border border-purple-600 shadow-sm"
                : "text-slate-400 hover:text-slate-200 hover:bg-slate-900 border border-slate-800"
            }`}
            title="Attiva Telemetria Diagnostica Pipeline (Ispezione Dimensioni e Riconoscimento Artwork-First)"
          >
            <Activity className="w-3.5 h-3.5 text-purple-400" />
            <span className="hidden sm:inline">{t("scanner.diagnosticsToggle")}</span>
          </button>

          {/* Scanner Settings Modal Trigger */}
          <button
            onClick={() => setIsSettingsModalOpen(true)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-900 border border-slate-800 transition-colors ml-1 cursor-pointer"
            title={t("scanner.settingsTitle")}
          >
            <Settings2 className="w-4 h-4" />
          </button>

          {/* Scryfall Local Artwork Catalog Modal Trigger */}
          <button
            onClick={async () => {
              setIsCatalogModalOpen(true);
              try {
                const status = await api.scannerCheckArtworkBulkStatus();
                setCatalogStatus(status);
              } catch (err) {
                console.warn("Could not fetch artwork catalog status:", err);
              }
            }}
            className="px-2.5 py-1.5 rounded-lg text-indigo-400 hover:text-indigo-200 bg-indigo-950/40 hover:bg-indigo-950/70 border border-indigo-800/60 transition-colors ml-1 cursor-pointer flex items-center gap-1.5 text-xs font-semibold"
            title={t("scanner.artworkCatalog")}
          >
            <Database className="w-4 h-4 text-indigo-400" />
            <span className="hidden sm:inline">{t("scanner.artworkCatalog")}</span>
          </button>

          {/* Continuous Scanning Active Worker Badge */}
          {activeJobsCount > 0 && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-indigo-950/80 border border-indigo-500/50 rounded-lg text-xs font-semibold text-indigo-300 animate-pulse ml-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
              <span>{t("scanner.processingCard")} ({activeJobsCount})</span>
            </div>
          )}
        </div>
      </div>}

      {/* Main Responsive Grid: Controls (3) | Viewport (5) | Queue (4) */}
      <div className={`scanner-layout grid grid-cols-[minmax(0,1fr)] items-start ${compactCamera ? "is-compact gap-3" : "gap-4"}`}>
        {/* ========================================================= */}
        {/* AREA 1: INPUT CONTROLS & DEVICE SOURCE (Left, 3 cols)     */}
        {/* ========================================================= */}
        <div id="scanner-source-controls" className={compactCamera ? "hidden" : "min-w-0 space-y-4"}>
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
            {/* Acquisition Source Selector */}
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                Sorgente di Acquisizione
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => setSource("webcam")}
                  className={`p-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all cursor-pointer ${
                    source === "webcam"
                      ? "bg-indigo-600 text-white border-indigo-500 shadow-sm"
                      : "bg-slate-950 text-slate-300 border-slate-800 hover:bg-slate-800"
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>{t("scanner.sourceWebcam")}</span>
                </button>

                <button
                  onClick={() => setSource("obs")}
                  className={`p-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all cursor-pointer ${
                    source === "obs"
                      ? "bg-indigo-600 text-white border-indigo-500 shadow-sm"
                      : "bg-slate-950 text-slate-300 border-slate-800 hover:bg-slate-800"
                  }`}
                >
                  <Video className="w-3.5 h-3.5" />
                  <span>{t("scanner.sourceObs")}</span>
                </button>

                <button
                  onClick={() => setSource("scanner")}
                  className={`p-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all cursor-pointer ${
                    source === "scanner"
                      ? "bg-indigo-600 text-white border-indigo-500 shadow-sm"
                      : "bg-slate-950 text-slate-300 border-slate-800 hover:bg-slate-800"
                  }`}
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{t("scanner.sourceFlatbed")}</span>
                </button>

                <button
                  onClick={() => setSource("import")}
                  className={`p-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all cursor-pointer ${
                    source === "import"
                      ? "bg-indigo-600 text-white border-indigo-500 shadow-sm"
                      : "bg-slate-950 text-slate-300 border-slate-800 hover:bg-slate-800"
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{t("scanner.sourceImport")}</span>
                </button>
              </div>
            </div>

            {/* SOURCE A & B: WEBCAM & OBS VIRTUAL CAMERA CONTROLS */}
            {(source === "webcam" || source === "obs") && (
              <div className="space-y-3.5">
                {/* Camera Device Selector */}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    {t("scanner.cameraDevice")}
                  </label>
                  <select
                    value={selectedDeviceId}
                    onChange={(event) => chooseCamera(event.target.value)}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700/80 rounded-xl text-xs text-slate-100 focus:outline-hidden focus:border-indigo-500"
                  >
                    {videoDevices.map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Stream Resolution */}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    {t("scanner.resolution")}
                  </label>
                  <select
                    value={selectedResolution}
                    onChange={(e) => {
                      const newRes = e.target.value;
                      setSelectedResolution(newRes);
                      if (isStreaming) {
                        startStream(selectedDeviceId, newRes);
                      }
                    }}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700/80 rounded-xl text-xs text-slate-100 focus:outline-hidden focus:border-indigo-500"
                  >
                    <option value="max">Massima Nativa Sensore (Auto 4K / QHD / 1080p)</option>
                    <option value="1080p">Full HD 1080p (1920x1080)</option>
                    <option value="4k">4K Ultra HD (3840x2160)</option>
                    <option value="720p">HD 720p (1280x720)</option>
                  </select>
                </div>

                {!compactCamera && cameraStreamButton}

                {isStreaming && (
                  <button
                    onClick={fullFrameRoi}
                    className={`w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-bold border transition-colors ${
                      isFullFrameRoi(roi) && zoom === 1
                        ? "bg-cyan-950/70 border-cyan-400/60 text-cyan-200"
                        : "bg-indigo-600 hover:bg-indigo-500 border-indigo-400/50 text-white"
                    }`}
                    title="Rileva automaticamente i bordi della carta nell'intero fotogramma"
                  >
                    <Maximize2 className="w-4 h-4" />
                    <span>{isFullFrameRoi(roi) && zoom === 1 ? "Ritaglio automatico attivo" : "Auto ritaglio (intero fotogramma)"}</span>
                  </button>
                )}

                <button
                  onClick={() => setShowAdvancedControls((prev) => !prev)}
                  className="w-full flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-[11px] font-semibold text-slate-300 hover:text-white"
                >
                  <span>{showAdvancedControls ? "Nascondi controlli e diagnosi" : "Impostazioni e diagnosi fotocamera"}</span>
                  {showAdvancedControls ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>

                {showAdvancedControls && <div className="space-y-2.5">
                {/* 0. Saved Profile Available Banner */}
                {savedProfile && (
                  <div className="p-2.5 rounded-xl bg-cyan-950/70 border border-cyan-500/40 text-cyan-200 text-xs space-y-1.5 shadow-sm">
                    <div className="flex items-center justify-between">
                      <span className="font-bold flex items-center gap-1.5 text-[11px] text-cyan-300">
                        <CheckCircle2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                        <span>{t("scanner.savedProfileAvailable", { zoom: savedProfile.zoom.toFixed(1) })}</span>
                      </span>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        onClick={applySavedProfile}
                        className="flex-1 py-1 px-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-[10px] transition-all cursor-pointer shadow-xs"
                      >
                        {t("scanner.restoreSavedProfile")}
                      </button>
                      <button
                        onClick={resetCalibration}
                        className="py-1 px-2 rounded-lg bg-slate-900 hover:bg-rose-950/60 text-slate-400 hover:text-rose-300 text-[10px] border border-slate-700/60 transition-all cursor-pointer"
                        title={t("scanner.clearSavedProfile")}
                      >
                        {t("scanner.clearSavedProfile")}
                      </button>
                    </div>
                  </div>
                )}

                {/* 1. Zoom Slider & Hardware / Digital Zoom Control */}
                <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
                      <ZoomIn className="w-3.5 h-3.5 text-indigo-400" />
                      <span>{t("scanner.zoomLabel")}</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                          isHardwareZoomSupported
                            ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                            : "bg-indigo-500/20 text-indigo-300 border border-indigo-500/40"
                        }`}
                      >
                        {isHardwareZoomSupported
                          ? t("scanner.hardwareZoomBadge")
                          : t("scanner.digitalZoomBadge")}
                      </span>
                      <span className="font-mono text-xs font-bold text-indigo-400">
                        {zoom.toFixed(1)}x
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={zoomRange.min}
                      max={zoomRange.max}
                      step={zoomRange.step}
                      value={zoom}
                      onChange={(e) => handleZoomChange(parseFloat(e.target.value))}
                      className="w-full h-1.5 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-indigo-500"
                    />
                    <button
                      onClick={() => handleZoomChange(1.0)}
                      disabled={zoom === 1.0}
                      className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-bold font-mono disabled:opacity-30 transition-all cursor-pointer border border-slate-700 shrink-0"
                      title={t("scanner.resetZoom")}
                    >
                      1.0x
                    </button>
                  </div>

                  {/* Preset Zoom Buttons */}
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <span className="text-[10px] text-slate-400 font-semibold mr-0.5">Preset:</span>
                    {[1.0, 1.5, 2.0, 3.0].map((pz) => (
                      <button
                        key={pz}
                        onClick={() => handleZoomChange(pz)}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono transition-all cursor-pointer border ${
                          zoom === pz
                            ? "bg-indigo-600 text-white border-indigo-500 shadow-xs"
                            : "bg-slate-900 hover:bg-slate-850 text-slate-300 border-slate-700/80"
                        }`}
                      >
                        {pz.toFixed(1)}x
                      </button>
                    ))}
                    <button
                      onClick={() => handleZoomChange(1.0)}
                      disabled={zoom === 1.0}
                      className="ml-auto px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-amber-300 disabled:opacity-30 text-[10px] font-bold transition-all cursor-pointer border border-amber-500/30"
                      title={t("scanner.resetZoom")}
                    >
                      Reset 1.0x
                    </button>
                  </div>

                  {/* High Digital Zoom Resolution Warning */}
                  {!isHardwareZoomSupported && (zoom > 2.2 || (roi.width * (videoDimensions.width / zoom)) < 400) && (
                    <div className="p-2 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[10px] flex items-start gap-1.5 leading-relaxed">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                      <span>
                        {t("scanner.zoomWarningResolution", {
                          width: Math.round(roi.width * (videoDimensions.width / zoom)),
                          height: Math.round(roi.height * (videoDimensions.height / zoom)),
                        })}
                      </span>
                    </div>
                  )}
                </div>

                {/* 2. Camera Diagnostics Bar */}
                <div className="p-2.5 bg-slate-950/80 border border-slate-800/90 rounded-xl space-y-2 text-[11px]">
                  <div className="flex items-center justify-between text-slate-400 font-semibold text-[10px] border-b border-slate-800/60 pb-1">
                    <span className="flex items-center gap-1 text-slate-300 font-bold">
                      <Activity className="w-3.5 h-3.5 text-indigo-400" />
                      <span>{t("scanner.cameraDiagnostics")}</span>
                    </span>
                    <span className="font-mono text-emerald-400 font-bold">{fps} FPS</span>
                  </div>

                  <div className="grid grid-cols-2 gap-x-2 gap-y-1.5 text-[10px]">
                    <div>
                      <span className="text-slate-400">Risoluzione Richiesta:</span>{" "}
                      <span className="font-mono text-slate-300">
                        {actualStreamSettings?.requestedResolution || selectedResolution} ({actualStreamSettings?.requestedWidth || 1920}x{actualStreamSettings?.requestedHeight || 1080})
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">Risoluzione Ricevuta:</span>{" "}
                      <span className="font-mono font-bold text-emerald-400">
                        {videoDimensions.width}x{videoDimensions.height}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">Dispositivo / Track:</span>{" "}
                      <span className="font-mono text-slate-300 truncate block" title={actualStreamSettings?.label || selectedDeviceId}>
                        {actualStreamSettings?.label ? actualStreamSettings.label.slice(0, 18) : (selectedDeviceId ? selectedDeviceId.slice(0, 12) : "N/A")}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">Aspect / Modalità:</span>{" "}
                      <span className="font-mono text-cyan-300">
                        {videoDimensions.height > 0 ? (videoDimensions.width / videoDimensions.height).toFixed(3) : "1.778"} ({actualStreamSettings?.resizeMode || "none"})
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">{t("scanner.effectiveCrop")}:</span>{" "}
                      <span className="font-mono font-bold text-cyan-300">
                        {Math.round(
                          roi.width *
                            (isHardwareZoomSupported || zoom <= 1.0
                              ? videoDimensions.width
                              : videoDimensions.width / zoom)
                        )}
                        x
                        {Math.round(
                          roi.height *
                            (isHardwareZoomSupported || zoom <= 1.0
                              ? videoDimensions.height
                              : videoDimensions.height / zoom)
                        )}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">Modalità Zoom:</span>{" "}
                      <span className="font-semibold text-slate-200">
                        {isHardwareZoomSupported ? "Ottico (UVC)" : "Digitale Lossless"}
                      </span>
                    </div>
                  </div>

                  {/* 3-Stage Diagnostic Capture Button */}
                  <button
                    onClick={captureThreeStagesDiagnostic}
                    disabled={!isStreaming || isCapturingDiagnostic}
                    className="w-full mt-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/35 text-indigo-300 hover:text-indigo-100 border border-indigo-500/40 text-[10px] font-bold transition-all cursor-pointer disabled:opacity-40"
                    title="Cattura e confronta simultaneamente il fotogramma nei 3 stadi: Raw, Anteprima e Input Riconoscimento"
                  >
                    {isCapturingDiagnostic ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                    ) : (
                      <Layers className="w-3.5 h-3.5 text-indigo-400" />
                    )}
                    <span>{isCapturingDiagnostic ? "Cattura 3 Stadi in corso..." : "Esegui Cattura Diagnostica 3 Stadi"}</span>
                  </button>
                </div>

                {/* 3. Advanced Camera Controls (Collapsible) */}
                <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2">
                  <button
                    onClick={() => setShowAdvancedControls((prev) => !prev)}
                    className="w-full flex items-center justify-between text-[11px] font-bold text-slate-300 hover:text-white transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5">
                      <Sliders className="w-3.5 h-3.5 text-indigo-400" />
                      <span>{t("scanner.advancedCameraControls")}</span>
                    </span>
                    {showAdvancedControls ? (
                      <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                    )}
                  </button>

                  {showAdvancedControls && (
                    <div className="pt-2 space-y-2.5 border-t border-slate-800/80 text-[10px]">
                      {/* Focus Controls */}
                      {cameraCapabilities.focusModes && cameraCapabilities.focusModes.length > 0 ? (
                        <div className="space-y-1">
                          <label className="text-slate-300 font-semibold">{t("scanner.focusLabel")}</label>
                          <select
                            value={cameraSettings.focusMode || "continuous"}
                            onChange={(e) => applyCameraHardwareSetting("focusMode", e.target.value)}
                            className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-slate-200 text-[10px]"
                          >
                            {cameraCapabilities.focusModes.map((mode) => (
                              <option key={mode} value={mode}>
                                {mode}
                              </option>
                            ))}
                          </select>
                          {cameraCapabilities.focusDistanceRange && cameraSettings.focusMode === "manual" && (
                            <input
                              type="range"
                              min={cameraCapabilities.focusDistanceRange.min}
                              max={cameraCapabilities.focusDistanceRange.max}
                              step={cameraCapabilities.focusDistanceRange.step}
                              value={cameraSettings.focusDistance ?? cameraCapabilities.focusDistanceRange.min}
                              onChange={(e) =>
                                applyCameraHardwareSetting("focusDistance", parseFloat(e.target.value))
                              }
                              className="w-full h-1 bg-slate-800 rounded accent-indigo-500"
                            />
                          )}
                        </div>
                      ) : null}

                      {/* Exposure Controls */}
                      {cameraCapabilities.exposureModes && cameraCapabilities.exposureModes.length > 0 ? (
                        <div className="space-y-1">
                          <label className="text-slate-300 font-semibold">{t("scanner.exposureLabel")}</label>
                          <select
                            value={cameraSettings.exposureMode || "continuous"}
                            onChange={(e) => applyCameraHardwareSetting("exposureMode", e.target.value)}
                            className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-slate-200 text-[10px]"
                          >
                            {cameraCapabilities.exposureModes.map((mode) => (
                              <option key={mode} value={mode}>
                                {mode}
                              </option>
                            ))}
                          </select>
                          {cameraCapabilities.exposureCompensationRange && (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="range"
                                min={cameraCapabilities.exposureCompensationRange.min}
                                max={cameraCapabilities.exposureCompensationRange.max}
                                step={cameraCapabilities.exposureCompensationRange.step}
                                value={cameraSettings.exposureCompensation ?? 0}
                                onChange={(e) =>
                                  applyCameraHardwareSetting("exposureCompensation", parseFloat(e.target.value))
                                }
                                className="w-full h-1 bg-slate-800 rounded accent-indigo-500"
                              />
                              <span className="font-mono text-[9px] text-slate-400">
                                {cameraSettings.exposureCompensation ?? 0} EV
                              </span>
                            </div>
                          )}
                        </div>
                      ) : null}

                      {/* White Balance Controls */}
                      {cameraCapabilities.colorTemperatureRange ? (
                        <div className="space-y-1">
                          <label className="text-slate-300 font-semibold">{t("scanner.whiteBalanceLabel")}</label>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="range"
                              min={cameraCapabilities.colorTemperatureRange.min}
                              max={cameraCapabilities.colorTemperatureRange.max}
                              step={cameraCapabilities.colorTemperatureRange.step}
                              value={cameraSettings.colorTemperature ?? 4600}
                              onChange={(e) =>
                                applyCameraHardwareSetting("colorTemperature", parseFloat(e.target.value))
                              }
                              className="w-full h-1 bg-slate-800 rounded accent-indigo-500"
                            />
                            <span className="font-mono text-[9px] text-slate-400">
                              {cameraSettings.colorTemperature ?? 4600}K
                            </span>
                          </div>
                        </div>
                      ) : null}

                      {!cameraCapabilities.focusModes &&
                        !cameraCapabilities.exposureModes &&
                        !cameraCapabilities.colorTemperatureRange && (
                          <p className="text-[10px] text-slate-400 italic leading-relaxed">
                            {t("scanner.cameraControlsNotSupported")}
                          </p>
                        )}

                      <button
                        onClick={resetCameraSettings}
                        className="w-full py-1 rounded bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-700 text-[10px] font-semibold transition-all cursor-pointer"
                      >
                        {t("scanner.resetCameraSettings")}
                      </button>
                    </div>
                  )}
                </div>

                {/* 4. Webcam Calibration (ROI) Toolbar & Status */}
                <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
                      <Crosshair className="w-3.5 h-3.5 text-cyan-400" />
                      <span>{t("scanner.roiLabel")}</span>
                    </span>
                    {hasSavedCalibration && (
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                        {t("scanner.calibratedBadge")}
                      </span>
                    )}
                  </div>

                  {/* Calibration Mode Toggle */}
                  <button
                    onClick={() => setIsCalibrating((prev) => !prev)}
                    className={`w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                      isCalibrating
                        ? "bg-cyan-500 text-slate-950 border-cyan-400 shadow-md shadow-cyan-500/20 ring-1 ring-cyan-400"
                        : "bg-slate-900 hover:bg-slate-850 text-cyan-300 border-cyan-500/40 hover:border-cyan-400"
                    }`}
                  >
                    <Crosshair className="w-4 h-4" />
                    <span>
                      {isCalibrating
                        ? t("scanner.calibrationMode") + " (ON)"
                        : t("scanner.calibrateCamera")}
                    </span>
                  </button>

                  {/* Quick Alignment / Full Frame Buttons */}
                  <div className="grid grid-cols-3 gap-1">
                    <button
                      onClick={centerRoi}
                      className="px-1.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white text-[10px] font-medium flex items-center justify-center gap-1 border border-slate-800 transition-all cursor-pointer"
                      title={t("scanner.centerRoi")}
                    >
                      <Crosshair className="w-3 h-3 text-cyan-400" />
                      <span>Centra</span>
                    </button>

                    <button
                      onClick={applyMtgCardRoi}
                      className="px-1 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white text-[9.5px] font-medium flex items-center justify-center gap-1 border border-slate-800 transition-all cursor-pointer text-center leading-tight"
                      title="Card-Sized ROI: preset proporzionato a carta Magic (63:88)"
                    >
                      <RotateCcw className="w-3 h-3 text-amber-400 shrink-0" />
                      <span>Card-Sized ROI</span>
                    </button>

                    <button
                      onClick={fullFrameRoi}
                      className={`px-1 py-1.5 rounded-lg text-[9.5px] font-medium flex items-center justify-center gap-1 border transition-all cursor-pointer text-center leading-tight ${
                        isFullFrameRoi(roi)
                          ? "bg-indigo-950/40 border-indigo-500/50 text-indigo-300 font-semibold"
                          : "bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border-slate-800"
                      }`}
                      title="Schermo Intero (Full Frame 100%): visualizzazione e cattura nativa senza ritaglio digitale"
                    >
                      <Maximize2 className="w-3 h-3 text-indigo-400 shrink-0" />
                      <span>Schermo Intero (Full Frame)</span>
                    </button>
                  </div>

                  <div className="flex gap-1.5">
                    <button
                      onClick={saveCalibration}
                      className="flex-1 px-3 py-1.5 rounded-lg bg-cyan-600/90 hover:bg-cyan-500 text-white text-[11px] font-bold flex items-center justify-center gap-1.5 shadow-xs transition-all cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{t("scanner.saveCalibration")}</span>
                    </button>

                    <button
                      onClick={resetCalibration}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-rose-900/40 text-slate-400 hover:text-rose-300 text-[11px] border border-slate-800 transition-all cursor-pointer"
                      title={t("scanner.resetAllDefaults")}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {calibrationNotice && (
                    <div className="p-2 rounded-lg bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 text-[10px] font-medium flex items-center gap-1.5">
                      <Check className="w-3 h-3 text-cyan-400 shrink-0" />
                      <span>{calibrationNotice}</span>
                    </div>
                  )}
                </div>

                {/* Camera Orientation & Mirror Controls */}
                <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                      <RotateCw className="w-3.5 h-3.5 text-cyan-400" />
                      <span>{t("scanner.cameraOrientation")}</span>
                    </span>
                    {(rotation !== 0 || isMirrored || flipVertical) && (
                      <button
                        onClick={handleResetOrientation}
                        className="text-[10px] text-slate-400 hover:text-cyan-300 font-mono transition-colors cursor-pointer"
                        title={t("scanner.resetOrientation")}
                      >
                        {t("scanner.resetOrientation")}
                      </button>
                    )}
                  </div>

                  {/* Rotation Selector: 0°, 90°, 180°, 270° */}
                  <div className="grid grid-cols-4 gap-1">
                    {[0, 90, 180, 270].map((deg) => (
                      <button
                        key={deg}
                        onClick={() => handleSetRotation(deg)}
                        className={`px-1.5 py-1.5 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 border transition-all cursor-pointer ${
                          rotation === deg
                            ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/60 shadow-xs"
                            : "bg-slate-900 hover:bg-slate-850 text-slate-400 hover:text-white border-slate-800"
                        }`}
                        title={`Ruota telecamera a ${deg}°`}
                      >
                        {deg}°
                      </button>
                    ))}
                  </div>

                  {/* Flips: Horizontal Mirror & Vertical Flip */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      onClick={handleToggleMirror}
                      className={`px-2 py-1.5 rounded-lg text-[10px] font-medium flex items-center justify-center gap-1.5 border transition-all cursor-pointer ${
                        isMirrored
                          ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/60 shadow-xs"
                          : "bg-slate-900 hover:bg-slate-850 text-slate-400 hover:text-white border-slate-800"
                      }`}
                      title="Specchia orizzontalmente il flusso video"
                    >
                      <FlipHorizontal className="w-3 h-3" />
                      <span>{t("scanner.mirrorHorizontal")}</span>
                    </button>

                    <button
                      onClick={handleToggleFlipVertical}
                      className={`px-2 py-1.5 rounded-lg text-[10px] font-medium flex items-center justify-center gap-1.5 border transition-all cursor-pointer ${
                        flipVertical
                          ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/60 shadow-xs"
                          : "bg-slate-900 hover:bg-slate-850 text-slate-400 hover:text-white border-slate-800"
                      }`}
                      title="Capovolgi verticalmente il flusso video"
                    >
                      <FlipVertical className="w-3 h-3" />
                      <span>{t("scanner.flipVertical")}</span>
                    </button>
                  </div>
                </div>

                </div>}

                {/* Auto-Capture Toggle */}
                {!turboActive && <>
                <div className="pt-2 border-t border-slate-800">
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="text-xs font-medium text-slate-300">
                      {t("scanner.autoCapture")}
                    </span>
                    <input
                      type="checkbox"
                      checked={isAutoCaptureEnabled}
                      onChange={(e) => {
                        const val = e.target.checked;
                        setIsAutoCaptureEnabled(val);
                        updateSettings({ autoCapture: val });
                      }}
                      className="w-4 h-4 rounded text-indigo-600 bg-slate-950 border-slate-700 focus:ring-indigo-500"
                    />
                  </label>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    Acquisisce automaticamente quando la carta è stabilizzata.
                  </p>
                </div>

                {!compactCamera && cameraCaptureButtons}
                </>}
              </div>
            )}

            {/* SOURCE C: PHYSICAL FLATBED SCANNER CONTROLS */}
            {source === "scanner" && (
              <div className="space-y-3.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    {t("scanner.scannerDevice")}
                  </label>
                  {scannerDevices.length === 0 ? (
                    <p className="text-xs text-amber-400/90 py-2">
                      {t("scanner.noScannerDetected")}
                    </p>
                  ) : (
                    <select
                      value={selectedScannerId}
                      onChange={(e) => setSelectedScannerId(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700/80 rounded-xl text-xs text-slate-100 focus:outline-hidden focus:border-indigo-500"
                    >
                      {scannerDevices.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} {d.is_default ? "(Default)" : ""}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    {t("scanner.scannerDpi")}
                  </label>
                  <select
                    value={scannerDpi}
                    onChange={(e) => setScannerDpi(parseInt(e.target.value, 10))}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700/80 rounded-xl text-xs text-slate-100 focus:outline-hidden focus:border-indigo-500"
                  >
                    <option value={150}>150 DPI (Anteprima Rapida)</option>
                    <option value={300}>300 DPI (Consigliato per MTG OCR)</option>
                    <option value={600}>600 DPI (Dettaglio Massimo)</option>
                  </select>
                </div>

                <button
                  onClick={handleTriggerFlatbedScan}
                  disabled={isScanningHardware || scannerDevices.length === 0}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs disabled:opacity-40 transition-all cursor-pointer shadow-md"
                >
                  {isScanningHardware ? (
                    <Loader2 className="w-4 h-4 animate-spin text-white" />
                  ) : (
                    <Printer className="w-4 h-4 text-white" />
                  )}
                  <span>
                    {isScanningHardware ? t("scanner.scanning") : t("scanner.scanFlatbed")}
                  </span>
                </button>
              </div>
            )}

            {/* SOURCE D: SINGLE & BATCH IMAGE IMPORT */}
            {source === "import" && (
              <div className="space-y-3.5">
                <p className="text-xs text-slate-400">{t("scanner.importPrompt")}</p>

                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/png,image/jpeg,image/jpg,image/bmp,image/tiff,image/webp"
                  onChange={handleFileImport}
                  className="hidden"
                />
                <input
                  ref={folderInputRef}
                  type="file"
                  // @ts-expect-error webkitdirectory is standard for folder inputs
                  webkitdirectory=""
                  directory=""
                  onChange={handleFileImport}
                  className="hidden"
                />

                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isCapturing}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold text-xs transition-all cursor-pointer"
                >
                  <FileImage className="w-4 h-4 text-indigo-400" />
                  <span>{t("scanner.importFiles")}</span>
                </button>

                <button
                  onClick={() => folderInputRef.current?.click()}
                  disabled={isCapturing}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold text-xs transition-all cursor-pointer"
                >
                  <FolderOpen className="w-4 h-4 text-cyan-400" />
                  <span>{t("scanner.importFolder")}</span>
                </button>

                {isCapturing && (
                  <div className="flex items-center gap-2 p-3 bg-indigo-500/10 border border-indigo-500/30 rounded-lg text-indigo-300 text-xs">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>{captureStatusText}</span>
                  </div>
                )}
              </div>
            )}

            {/* Diagnostics Metrics */}
            <div className="pt-2 border-t border-slate-800 space-y-1 text-[11px] text-slate-400">
              {isStreaming && (
                <div className="flex items-center justify-between">
                  <span>Stream FPS:</span>
                  <span className="font-mono text-emerald-400 font-bold">{fps} fps</span>
                </div>
              )}
              {processingLatencyMs !== null && (
                <div className="flex items-center justify-between">
                  <span>Latenza Elaborazione:</span>
                  <span className="font-mono text-slate-300">{processingLatencyMs} ms</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ========================================================= */}
        {/* AREA 2: LIVE PREVIEW & DETECTION WORKSPACE (Middle, 5 cols)*/}
        {/* ========================================================= */}
        <div className="min-w-0 space-y-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xs flex flex-col justify-between">
            {/* Viewport Header */}
            <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-950/60">
              <span className="text-xs font-bold text-slate-300 flex items-center gap-2">
                {source === "import" ? (
                  <Upload className="w-4 h-4 text-indigo-400" />
                ) : source === "scanner" ? (
                  <Printer className="w-4 h-4 text-indigo-400" />
                ) : (
                  <Video className="w-4 h-4 text-indigo-400" />
                )}
                {source === "import"
                  ? "Importa Immagini — Anteprima"
                  : source === "scanner"
                  ? "Scanner Piano — Anteprima Scansioni"
                  : compactCamera ? (source === "obs" ? "Fotocamera OBS" : "Webcam") : t("scanner.livePreview")}
              </span>

              {cameraSource && (
                <div className="flex flex-wrap items-center gap-2">
                  {compactCamera && <select aria-label="Webcam preferita" title="La webcam selezionata viene ricordata"
                    className={`${workspaceButton} max-w-60`} value={videoDevices.length ? selectedDeviceId : ""}
                    onChange={(event) => chooseCamera(event.target.value)} disabled={!videoDevices.length}>
                    {!videoDevices.length && <option value="">Webcam di sistema</option>}
                    {videoDevices.map((device) => <option key={device.deviceId} value={device.deviceId}>{device.label}</option>)}
                  </select>}
                  {compactCamera && cameraStreamButton}
                  {compactCamera && (
                    <button type="button" className={workspaceButton} aria-expanded={showCameraQueue} aria-controls="scanner-recognition-queue"
                      onClick={() => setShowCameraQueue(!showCameraQueue)}>
                      <Layers className="h-4 w-4 text-cyan-300" />
                      {showCameraQueue ? "Chiudi coda" : `Coda (${queue.length})`}
                    </button>
                  )}
                  <button type="button" className={workspaceButton} aria-expanded={showCameraWorkspaceControls} aria-controls="scanner-source-controls"
                    onClick={() => setShowCameraWorkspaceControls(!showCameraWorkspaceControls)}>
                    <Settings2 className="h-4 w-4" />
                    {compactCamera ? "Sorgenti e impostazioni" : "Torna alla postazione webcam"}
                  </button>
                </div>
              )}

              {/* State Machine Status & Feeder Controls */}

              {cameraSource && !turboActive && (
              <div className="flex flex-wrap items-center gap-2">
                {/* Auto-Capture Pause / Resume Quick Toggle */}
                {(source === "webcam" || source === "obs") && (
                  <button
                    onClick={() => {
                      const nextVal = !isAutoCaptureEnabled;
                      setIsAutoCaptureEnabled(nextVal);
                      updateSettings({ autoCapture: nextVal });
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1.5 transition-all cursor-pointer border ${
                      isAutoCaptureEnabled
                        ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/50 hover:bg-emerald-500/30"
                        : "bg-amber-500/20 text-amber-300 border-amber-500/50 hover:bg-amber-500/30"
                    }`}
                    title={
                      isAutoCaptureEnabled
                        ? "Acquisizione Automatica Continua ATTIVA — Clicca per mettere in Pausa"
                        : "Acquisizione Automatica in PAUSA — Clicca per Riprendere"
                    }
                  >
                    {isAutoCaptureEnabled ? (
                      <>
                        <Play className="w-3 h-3 fill-current text-emerald-400" />
                        <span>Auto-Capture: ON</span>
                      </>
                    ) : (
                      <>
                        <Square className="w-3 h-3 fill-current text-amber-400" />
                        <span>Auto-Capture: PAUSA</span>
                      </>
                    )}
                  </button>
                )}

                {/* Manual Feeder Unlock / Next Card Button */}
                {isStreaming && telemetry.isCardLocked && (
                  <button
                    onClick={handleForceResumeScan}
                    className="px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 bg-indigo-600/30 hover:bg-indigo-600/50 text-indigo-200 border border-indigo-500/50 transition-all cursor-pointer"
                    title="Sblocca manualmente il blocco stazionario per scansionare subito la carta presente"
                  >
                    <RotateCcw className="w-3 h-3 text-indigo-300" />
                    <span>Sblocca / Prossima</span>
                  </button>
                )}

                {/* Raw Diagnostic Mode Toggle Button */}
                {(!compactCamera || isRawDiagnosticMode) && <button
                  onClick={() => setIsRawDiagnosticMode((prev) => !prev)}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1.5 transition-all cursor-pointer border ${
                    isRawDiagnosticMode
                      ? "bg-amber-500 text-slate-950 border-amber-400 shadow-md shadow-amber-500/20 ring-1 ring-amber-400"
                      : "bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-amber-300 border-slate-800 hover:border-amber-500/40"
                  }`}
                  title="Attiva/Disattiva Anteprima Diagnostica Raw (disabilita zoom digitale, ROI e ritagli)"
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span>{isRawDiagnosticMode ? "Diagnostica Raw (ATTIVA)" : "Diagnostica Raw"}</span>
                </button>}

                {!compactCamera && <>
                {acquisitionState === "EMPTY" && (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-slate-800 text-slate-400 border border-slate-700">
                    In attesa di una carta
                  </span>
                )}
                {(acquisitionState === "CARD_ENTERING" || acquisitionState === "CARD_CANDIDATE") && (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 animate-pulse">
                    Carta in ingresso...
                  </span>
                )}
                {(acquisitionState === "CARD_PRESENT" || acquisitionState === "CARD_STABLE") && (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 animate-pulse">
                    {acquisitionState === "CARD_STABLE" ? "Carta stabile — Cattura..." : "Stabilizzazione carta..."}
                  </span>
                )}
                {(acquisitionState === "CAPTURE_PENDING" || acquisitionState === "RECOGNITION_PENDING") && (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 animate-pulse">
                    Riconoscimento in corso...
                  </span>
                )}
                {(acquisitionState === "WAITING_FOR_NEXT_CARD" || acquisitionState === "LOCKED_WAITING_REMOVAL" || acquisitionState === "RESULT_READY") && (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                    ✓ Riconosciuta — Avanza prossima carta
                  </span>
                )}
                {acquisitionState === "DUPLICATE_PAUSED" && (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 animate-pulse flex items-center gap-1">
                    <Copy className="w-3 h-3" />
                    {t("scanner.stateDuplicateWaiting")}
                  </span>
                )}
                {(acquisitionState === "FAILED_RETRY_AVAILABLE" || acquisitionState === "FAILED_LOCKED") && (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40">
                    Revisione / Riprova o Avanza carta
                  </span>
                )}
                {acquisitionState === "PAUSED" && (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                    Auto-Capture in Pausa
                  </span>
                )}
                </>}
              </div>
              )}

              {source === "import" && importPreviews.length > 0 && (
                <button
                  onClick={clearImportPreviews}
                  disabled={isCapturing}
                  className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white border border-slate-800 transition-all cursor-pointer disabled:opacity-40"
                  title="Svuota l'anteprima (la coda di riconoscimento non viene modificata)"
                >
                  Svuota anteprima ({importPreviews.length})
                </button>
              )}
              {source === "scanner" && flatbedPreviews.length > 0 && (
                <button
                  onClick={() => setFlatbedPreviews([])}
                  disabled={isScanningHardware}
                  className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white border border-slate-800 transition-all cursor-pointer disabled:opacity-40"
                  title="Svuota l'anteprima (la coda di riconoscimento non viene modificata)"
                >
                  Svuota anteprima ({flatbedPreviews.length})
                </button>
              )}
            </div>

            {/* Live State Machine & Spedal Manual Focus Diagnostic Telemetry HUD (webcam / OBS only) */}
            {cameraSource && !turboActive && !compactCamera && (
            <div className="px-3.5 py-1.5 bg-slate-950/90 border-b border-slate-800/80 text-[11px] font-mono flex flex-wrap items-center justify-between gap-y-1 gap-x-2.5 text-slate-300">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-400 text-[10px]">STATO:</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                    telemetry.acquisitionState === "EMPTY"
                      ? "bg-slate-800 text-slate-300 border border-slate-700"
                      : telemetry.acquisitionState === "CARD_ENTERING" || telemetry.acquisitionState === "CARD_CANDIDATE"
                      ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 animate-pulse"
                      : telemetry.acquisitionState === "CARD_PRESENT" || telemetry.acquisitionState === "CARD_STABLE"
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                      : telemetry.acquisitionState === "CAPTURE_PENDING" || telemetry.acquisitionState === "RECOGNITION_PENDING"
                      ? "bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 animate-pulse"
                      : telemetry.acquisitionState === "RESULT_READY" ||
                        telemetry.acquisitionState === "WAITING_FOR_NEXT_CARD" ||
                        telemetry.acquisitionState === "LOCKED_WAITING_REMOVAL"
                      ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                      : telemetry.acquisitionState === "FAILED_RETRY_AVAILABLE" || telemetry.acquisitionState === "FAILED_LOCKED"
                      ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                      : "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                  }`}
                >
                  {telemetry.acquisitionState}
                </span>
                <span className="text-slate-600">|</span>
                <span className="text-slate-400 text-[10px]">Presenza:</span>
                <span className="text-slate-200 font-semibold">{telemetry.presenceConfidence}%</span>
                <span className="text-[10px] text-slate-400">
                  (+{telemetry.consecutivePositive}/{telemetry.nConfirmThreshold} | -{telemetry.consecutiveNegative}/{telemetry.nRemoveThreshold})
                </span>
              </div>

              <div className="flex items-center gap-2.5">
                {/* Spedal Manual Focus Indicator */}
                <div className="flex items-center gap-1" title="Indice nitidezza messa a fuoco manuale Spedal">
                  <span className="text-slate-400 text-[10px]">Fuoco:</span>
                  <span
                    className={`font-semibold ${
                      telemetry.sharpnessQuality === "excellent"
                        ? "text-emerald-400"
                        : telemetry.sharpnessQuality === "fair"
                        ? "text-amber-400"
                        : "text-rose-400"
                    }`}
                  >
                    {Math.round(telemetry.sharpnessScore)}{" "}
                    <span className="text-[9px]">
                      ({telemetry.sharpnessQuality === "excellent"
                        ? t("scanner.focusExcellent")
                        : telemetry.sharpnessQuality === "fair"
                        ? t("scanner.focusFair")
                        : t("scanner.focusBlurry")})
                    </span>
                  </span>
                </div>

                <span className="text-slate-600">|</span>

                {/* Stability / Movement */}
                <div className="flex items-center gap-1">
                  <span className="text-slate-400 text-[10px]">Diff:</span>
                  <span className={`font-semibold ${telemetry.isStable ? "text-emerald-400" : "text-amber-400"}`}>
                    {telemetry.frameMotionDiff.toFixed(1)} {telemetry.isStable ? "(Fermo)" : "(Movimento)"}
                  </span>
                </div>

                <span className="text-slate-600">|</span>

                {/* Stationary Lock Indicator */}
                <div className="flex items-center gap-1">
                  <span className="text-slate-400 text-[10px]">Blocco:</span>
                  <span
                    className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${
                      telemetry.isCardLocked
                        ? "bg-indigo-500/20 text-indigo-300 border border-indigo-500/40"
                        : "bg-slate-800 text-slate-400 border border-slate-700"
                    }`}
                  >
                    {telemetry.isCardLocked ? "ATTIVO" : "OFF"}
                  </span>
                </div>
              </div>

              {/* Status / Suppression explanation ticker */}
              {(telemetry.suppressionReason || telemetry.lastTransitionReason) && (
                <div className="w-full pt-1 border-t border-slate-800/60 flex items-center justify-between text-[10px] text-slate-400">
                  <span className="truncate max-w-[65%] text-slate-300">
                    <span className="text-slate-500 mr-1">Info:</span>
                    {telemetry.lastTransitionReason}
                  </span>
                  {telemetry.suppressionReason && (
                    <span className="text-amber-400 font-medium truncate max-w-[34%] text-right">
                      ⚠️ {telemetry.suppressionReason}
                    </span>
                  )}
                </div>
              )}
            </div>
            )}

            {/* Live Camera Viewport or Last Capture Preview */}
            <div
              ref={videoContainerRef}
              className={`relative w-full bg-black flex items-center justify-center overflow-hidden rounded-xl border border-slate-850 shadow-inner ${
                source === "webcam" || source === "obs" ? "" : "hidden"
              }`}
              style={{
                aspectRatio:
                  videoDimensions.width && videoDimensions.height
                    ? rotation === 90 || rotation === 270
                      ? `${videoDimensions.height} / ${videoDimensions.width}`
                      : `${videoDimensions.width} / ${videoDimensions.height}`
                    : "16 / 9",
                maxHeight: compactCamera ? "58dvh" : "68vh",
              }}
            >
              {/* Inner video viewport supporting rotation, flips, and digital zoom */}
              <div
                className="relative flex items-center justify-center overflow-hidden"
                style={{
                  width:
                    (rotation === 90 || rotation === 270) && containerDims.height > 0
                      ? `${containerDims.height}px`
                      : "100%",
                  height:
                    (rotation === 90 || rotation === 270) && containerDims.width > 0
                      ? `${containerDims.width}px`
                      : "100%",
                  transform: `scale(${!isRawDiagnosticMode && !isHardwareZoomSupported && zoom > 1.0 ? zoom : 1}) rotate(${rotation}deg) scaleX(${isMirrored ? -1 : 1}) scaleY(${flipVertical ? -1 : 1})`,
                  transformOrigin: "center center",
                  transition: "transform 0.15s ease-out",
                }}
              >
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    if (v.videoWidth > 0 && v.videoHeight > 0) {
                      setVideoDimensions({ width: v.videoWidth, height: v.videoHeight });
                      setActualStreamSettings((prev) =>
                        prev
                          ? {
                              ...prev,
                              actualWidth: v.videoWidth,
                              actualHeight: v.videoHeight,
                              aspectRatio: v.videoWidth / v.videoHeight,
                            }
                          : null
                      );
                    }
                  }}
                  className={`w-full h-full object-contain ${
                    isStreaming && (source === "webcam" || source === "obs") ? "block" : "hidden"
                  }`}
                />
                {turboActive && turbo.overlay && (
                  <svg className="absolute inset-0 h-full w-full pointer-events-none"
                    viewBox={`0 0 ${turbo.overlay.width} ${turbo.overlay.height}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
                    <polygon points={turbo.overlay.corners.map(([x, y]) => `${x},${y}`).join(" ")}
                      stroke={turbo.overlay.ready ? "#10b981" : "#fbbf24"} fill="rgba(16,185,129,0.1)"
                      strokeWidth={3} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                  </svg>
                )}
                {!turboActive && liveCardDetection && (
                  <>
                    <svg
                      className="absolute inset-0 h-full w-full pointer-events-none"
                      viewBox={`0 0 ${liveCardDetection.frameWidth} ${liveCardDetection.frameHeight}`}
                      preserveAspectRatio="xMidYMid meet"
                      aria-hidden="true"
                    >
                    <polygon
                        points={liveCardDetection.corners.map(([x, y]) => `${x},${y}`).join(" ")}
                      fill={liveCardDetection.stableCount >= 2 && liveCardDetection.sharpness >= 8 ? "rgba(16,185,129,0.12)" : "rgba(251,191,36,0.10)"}
                      stroke={liveCardDetection.stableCount >= 2 && liveCardDetection.sharpness >= 8 ? "#10b981" : "#fbbf24"}
                        strokeWidth="3"
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    </svg>
                  <div className={`absolute left-3 top-3 rounded-lg px-2.5 py-1 text-[11px] font-bold shadow-lg pointer-events-none ${liveCardDetection.stableCount >= 2 && liveCardDetection.sharpness >= 8 ? "bg-emerald-950/90 text-emerald-300 border border-emerald-400/70" : "bg-amber-950/90 text-amber-300 border border-amber-400/70"}`}>
                    {liveCardDetection.stableCount < 2 ? "Verifica contorni carta…" : liveCardDetection.sharpness < 8 ? "Carta sfocata · attendo la messa a fuoco" : "Carta rilevata · pronta"}
                    </div>
                  </>
                )}
              </div>

              {/* Interactive Calibrated ROI Scanning Area (hidden in Raw Diagnostic mode) */}
              {isStreaming && !isRawDiagnosticMode && cameraSource && (!turboActive || (turboFixedSlot && (isCalibrating || turbo.hasSlot))) && (
                <WebcamCalibrationOverlay
                  roi={roi}
                  onChangeRoi={setRoi}
                  isCalibrating={isCalibrating}
                  isStreaming={isStreaming}
                  presenceState={presenceState}
                  zoom={zoom}
                  isHardwareZoomSupported={isHardwareZoomSupported}
                  videoWidth={rotation === 90 || rotation === 270 ? videoDimensions.height : videoDimensions.width}
                  videoHeight={rotation === 90 || rotation === 270 ? videoDimensions.width : videoDimensions.height}
                  showDarkMask={turboActive || showDarkMask}
                  onToggleDarkMask={() => setShowDarkMask((prev) => !prev)}
                  onCenterRoi={centerRoi}
                  onResetRoi={resetRoi}
                  onFullFrameRoi={fullFrameRoi}
                  onSaveCalibration={saveCalibration}
                  diagnostic={lastRecognizedDiagnostic}
                  showDeveloperOverlay={settings.diagnosticMode || isCalibrating}
                />
              )}

              {/* Raw Diagnostic HUD Overlay */}
              {isRawDiagnosticMode && isStreaming && (
                <div className="absolute top-3 left-3 z-20 bg-slate-950/92 backdrop-blur-md border border-amber-500/60 rounded-xl p-3 text-[10px] text-slate-200 font-mono space-y-1 shadow-2xl pointer-events-none max-w-sm">
                  <div className="flex items-center gap-1.5 text-amber-400 font-bold border-b border-amber-500/30 pb-1">
                    <Activity className="w-3.5 h-3.5 shrink-0" />
                    <span>DIAGNOSTICA: ANTEPRIMA STREAM NATIVO</span>
                  </div>
                  <div><span className="text-slate-400">Dispositivo:</span> {actualStreamSettings?.label || selectedDeviceId}</div>
                  <div><span className="text-slate-400">Track ID:</span> {actualStreamSettings?.trackId || "N/A"}</div>
                  <div><span className="text-slate-400">Risoluzione Richiesta:</span> {actualStreamSettings?.requestedResolution || selectedResolution} ({actualStreamSettings?.requestedWidth}x{actualStreamSettings?.requestedHeight})</div>
                  <div><span className="text-slate-400">Risoluzione Ricevuta:</span> <span className="text-emerald-400 font-bold">{videoDimensions.width}x{videoDimensions.height}</span> {actualStreamSettings?.frameRate ? `@ ${actualStreamSettings.frameRate} FPS` : ""}</div>
                  <div><span className="text-slate-400">Aspect Ratio:</span> {(videoDimensions.width / (videoDimensions.height || 1)).toFixed(3)} ({actualStreamSettings?.resizeMode || "none"})</div>
                  <div className="text-emerald-400 font-semibold pt-0.5">✓ Zoom digitale escluso (1.0x) | Nessun crop ROI | Object-Contain</div>
                </div>
              )}

              {/* Consecutive Duplicate Pause & Quantity Control Overlay */}
              {scannerDuplicateState === "duplicate_waiting" && duplicateCardItem && (
                <div className="absolute top-3 left-3 right-3 z-30 bg-slate-950/95 border-2 border-amber-500/80 rounded-2xl p-3.5 sm:p-4 shadow-2xl backdrop-blur-md animate-fade-in flex flex-col md:flex-row items-center justify-between gap-3.5">
                  <div className="flex items-center gap-3 min-w-0 w-full md:w-auto">
                    {/* Thumbnail */}
                    <div className="w-12 h-16 rounded-lg overflow-hidden bg-black border border-amber-500/40 shrink-0 shadow-md">
                      <img
                        src={
                          duplicateCardItem.selected_printing?.image_url ||
                          duplicateCardItem.suggested_card?.image_url ||
                          duplicateCardItem.crop_image_url
                        }
                        alt="Duplicate Card"
                        className="w-full h-full object-cover"
                      />
                    </div>

                    {/* Information */}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 mb-0.5">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1">
                          <Copy className="w-3 h-3" />
                          {t("scanner.consecutiveDuplicateTitle")}
                        </span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono text-slate-400 bg-slate-900 border border-slate-800">
                          {settings.scanMode === "quick" ? "Oracle ID" : "Stampa Esatta"}
                        </span>
                      </div>
                      <h4 className="text-sm font-bold text-white truncate">
                        {currentCandidateIdentity?.name ||
                          duplicateCardItem.selected_printing?.name ||
                          duplicateCardItem.suggested_card?.name ||
                          duplicateCardItem.ocr_cleaned_title ||
                          "Carta MTG"}
                      </h4>
                      <p className="text-[11px] text-amber-200/80 leading-snug">
                        {t("scanner.waitingForDifferentCard")}
                      </p>
                    </div>
                  </div>

                  {/* Quantity Stepper & Confirmation */}
                  <div className="flex items-center gap-2.5 shrink-0 w-full md:w-auto justify-end">
                    <div className="flex items-center bg-slate-900 border border-slate-700 rounded-xl overflow-hidden shadow-inner">
                      <button
                        onClick={() => setPendingDuplicateQuantity((q) => Math.max(1, q - 1))}
                        className="px-2.5 py-1.5 text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                        title="Diminuisci quantità"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="number"
                        min="1"
                        max="99"
                        value={pendingDuplicateQuantity}
                        onChange={(e) =>
                          setPendingDuplicateQuantity(Math.max(1, parseInt(e.target.value) || 1))
                        }
                        className="w-10 text-center bg-transparent font-bold font-mono text-xs text-amber-400 focus:outline-none"
                      />
                      <button
                        onClick={() => setPendingDuplicateQuantity((q) => q + 1)}
                        className="px-2.5 py-1.5 text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                        title="Aumenta quantità"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <button
                      onClick={handleConfirmDuplicateQuantity}
                      className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold text-xs shadow-md shadow-amber-900/30 flex items-center gap-1.5 transition-all cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                      <span>{t("scanner.confirmQuantityBtn")} (x{pendingDuplicateQuantity})</span>
                    </button>

                    <button
                      onClick={handleForceResumeScan}
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold border border-slate-700 transition-colors cursor-pointer"
                      title={t("scanner.forceResumeBtn")}
                    >
                      {t("scanner.forceResumeBtn")}
                    </button>
                  </div>
                </div>
              )}

              {/* Camera Error Banner Overlay */}
              {cameraError && (
                <div className="absolute inset-4 z-30 bg-slate-900/95 border border-rose-500/60 rounded-xl p-6 flex flex-col items-center justify-center text-center shadow-2xl backdrop-blur-md">
                  <div className="p-3 bg-rose-500/20 text-rose-400 rounded-full mb-3">
                    <AlertTriangle className="w-8 h-8" />
                  </div>
                  <h3 className="font-bold text-slate-100 text-sm mb-1.5">
                    Problema di Accesso alla Webcam
                  </h3>
                  <p className="text-xs text-slate-300 max-w-md mb-4 leading-relaxed">
                    {cameraError}
                  </p>
                  <div className="flex gap-2">
                    <button
                      onClick={() => startStream()}
                      className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-md transition-all cursor-pointer"
                    >
                      Riprova Connessione
                    </button>
                    <button
                      onClick={() => setCameraError(null)}
                      className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs transition-all cursor-pointer"
                    >
                      Chiudi
                    </button>
                  </div>
                </div>
              )}

              {/* Placeholder when not streaming */}
              {(!isStreaming || (source !== "webcam" && source !== "obs")) && (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-slate-400">
                  {lastCapturedImage ? (
                    <img
                      src={lastCapturedImage}
                      alt="Last Capture"
                      className="max-h-full max-w-full object-contain"
                    />
                  ) : (
                    <>
                      <Camera className="w-12 h-12 text-slate-700 mb-3" />
                      <p className="text-sm font-medium text-slate-400">
                        {source === "scanner"
                          ? "Avvia una scansione per visualizzare le carte"
                          : source === "import"
                          ? "Trascina o importa immagini per iniziare"
                          : "Avvia il flusso video per il riconoscimento live"}
                      </p>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* SOURCE D VIEWPORT: Import Images — drag & drop zone + imported thumbnails (no webcam preview) */}
            {source === "import" && (
              <div
                onDragOver={handleImportDragOver}
                onDragEnter={handleImportDragOver}
                onDragLeave={handleImportDragLeave}
                onDrop={handleImportDrop}
                className={`m-3 rounded-xl border-2 border-dashed transition-all min-h-[360px] flex flex-col ${
                  isDragActive
                    ? "border-indigo-400 bg-indigo-500/10"
                    : "border-slate-700 bg-slate-950/50"
                }`}
              >
                <div className="flex flex-col items-center justify-center text-center gap-2 p-5 border-b border-slate-800/70">
                  <Upload className={`w-9 h-9 ${isDragActive ? "text-indigo-300" : "text-slate-500"}`} />
                  <p className="text-sm font-semibold text-slate-200">
                    {isDragActive ? "Rilascia qui le immagini" : "Trascina qui immagini di carte (o una selezione multipla)"}
                  </p>
                  <p className="text-[11px] text-slate-400">PNG, JPG, BMP, TIFF, WEBP — i risultati vengono aggiunti alla coda di riconoscimento</p>
                  <div className="flex gap-2 pt-1">
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isCapturing}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                    >
                      <FileImage className="w-3.5 h-3.5" />
                      <span>{t("scanner.importFiles")}</span>
                    </button>
                    <button
                      onClick={() => folderInputRef.current?.click()}
                      disabled={isCapturing}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-cyan-400" />
                      <span>{t("scanner.importFolder")}</span>
                    </button>
                  </div>
                  {isCapturing && (
                    <div className="flex items-center gap-2 text-indigo-300 text-xs pt-1">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{captureStatusText}</span>
                    </div>
                  )}
                </div>

                {importPreviews.length > 0 ? (
                  <div className="p-3 grid grid-cols-3 sm:grid-cols-4 gap-2.5 overflow-y-auto max-h-[52vh]">
                    {importPreviews.map((p) => (
                      <SourcePreviewTile key={p.id} item={p} onOpen={() => openPreviewInLightbox(p)} />
                    ))}
                  </div>
                ) : (
                  <div className="flex-1 flex items-center justify-center p-6 text-xs text-slate-500">
                    Nessuna immagine importata in questa sessione.
                  </div>
                )}
              </div>
            )}

            {/* SOURCE C VIEWPORT: Flatbed scanner — actual scan results as thumbnails (no webcam preview) */}
            {source === "scanner" && (
              <div className="m-3 rounded-xl border border-slate-800 bg-slate-950/50 min-h-[360px] flex flex-col">
                {isScanningHardware ? (
                  <div className="flex-1 flex flex-col items-center justify-center gap-2 p-6 text-indigo-300 text-sm">
                    <Loader2 className="w-8 h-8 animate-spin" />
                    <span>{t("scanner.scanning")}</span>
                  </div>
                ) : flatbedPreviews.length > 0 ? (
                  <div className="p-3 grid grid-cols-3 sm:grid-cols-4 gap-2.5 overflow-y-auto max-h-[60vh]">
                    {flatbedPreviews.map((p) => (
                      <SourcePreviewTile key={p.id} item={p} onOpen={() => openPreviewInLightbox(p)} />
                    ))}
                  </div>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center gap-2 p-6 text-center text-slate-400">
                    <Printer className="w-10 h-10 text-slate-600" />
                    <p className="text-sm font-medium">Avvia una scansione per visualizzare le carte rilevate</p>
                    <p className="text-[11px] text-slate-500">
                      {scannerDevices.length === 0 ? t("scanner.noScannerDetected") : `${scannerDevices.length} scanner disponibili`}
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Viewport Footer */}
            {(turboActive || (!compactCamera && turbo.snapshot.acquired > 0) || turbo.blocked) &&
              <WebcamTurboPanel turbo={turbo} enabled={turboActive} streaming={isStreaming && !isRawDiagnosticMode}
                compact={compactCamera}
                calibrating={isCalibrating} setCalibrating={(enabled) => {
                  if (enabled && !turboSlot && containerDims.width > 0 && containerDims.height > 0) {
                    setRoi(centeredTurboRoi(containerDims.width, containerDims.height));
                  }
                  if (!enabled && turboSlot) saveCalibration();
                  setIsCalibrating(enabled);
                }}
                auto={turboAuto} diagnostic={settings.diagnosticMode}
                fixedSlot={turboFixedSlot} setFixedSlot={(enabled) => {
                  setIsCalibrating(false);
                  setTurboFixedSlot(enabled);
                }}
                setAuto={setTurboAuto} openReview={openTurboReview} />}
            {compactCamera && !turboActive && <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 px-4 py-3">
              {cameraCaptureButtons}
              {isStreaming && !latestCapture && <span className="text-xs text-slate-400">{captureStatusText || "Inquadra una carta"}</span>}
            </div>}
            {latestCapture && (
              <button type="button" onClick={() => {
                setShowCameraQueue(true);
                setSelectedQueueItem(latestCapture);
                requestAnimationFrame(() => document.getElementById("scanner-recognition-queue")?.scrollIntoView({ block: "nearest" }));
              }} className="flex min-w-0 items-center gap-3 border-t border-slate-800 bg-slate-950/60 px-4 py-2 text-left hover:bg-slate-800/80">
                {latestCapture.crop_image_url && <img src={latestCapture.crop_image_url} alt="" className="h-11 w-8 shrink-0 rounded object-contain" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-slate-100">
                    {latestCard?.printed_name || latestCard?.name ||
                      (latestCapture.confidence_status === "processing" ? "Riconoscimento in corso…" : "Ultima acquisizione")}
                  </span>
                  <span className="block text-xs text-slate-400">
                    {latestCapture.acquisition_error ? "Acquisizione da riprovare"
                      : latestCapture.confidence_status === "processing" ? "In coda"
                      : canConfirmPrinting(latestCapture) ? "Pronta da confermare" : "Da verificare"}
                  </span>
                </span>
                <span className="shrink-0 text-xs font-semibold text-cyan-300">Rivedi</span>
              </button>
            )}
            {!compactCamera && <div className="p-3 bg-slate-950/40 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400">
              <span className="truncate">
                {captureStatusText ||
                  (isStreaming
                    ? "Webcam automatica"
                    : "Pronto")}
              </span>
              <span className="font-mono text-[10px] text-slate-400 shrink-0">
                MTG Ratio: 5:7
              </span>
            </div>}

            {/* Developer Pipeline Diagnostics HUD Panel */}
            {settings.diagnosticMode && !compactCamera && (
              <div className="m-3 p-3 bg-slate-950/95 border border-purple-500/50 rounded-xl font-mono text-xs text-slate-200 shadow-xl space-y-2">
                <div className="flex items-center justify-between border-b border-purple-500/30 pb-2">
                  <div className="flex items-center gap-2 text-purple-300 font-bold text-xs">
                    <Activity className="w-4 h-4 text-purple-400" />
                    <span>TELEMETRIA PIPELINE RICONOSCIMENTO</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] px-2 py-0.5 rounded bg-purple-950/80 text-purple-200 border border-purple-700 font-semibold uppercase">
                      {settings.workspaceMode === "single_card" ? "Single-Card ROI" : "Multi-Card"}
                    </span>
                    {lastRecognizedDiagnostic?.artwork_indexed_count !== undefined && (
                      <span className={`text-[10px] px-2 py-0.5 rounded font-mono font-bold ${
                        lastRecognizedDiagnostic.artwork_indexed_count < 500
                          ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                          : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                      }`}>
                        {lastRecognizedDiagnostic.artwork_indexed_count} Illustrazioni DB
                      </span>
                    )}
                  </div>
                </div>

                {lastRecognizedDiagnostic ? (
                  <div className="space-y-2 pt-1 text-[11px]">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="bg-slate-900/80 p-2 rounded-lg border border-slate-800">
                        <div className="text-slate-400 text-[10px]">Identità Risolta Da</div>
                        <div className="font-bold flex items-center gap-1 mt-0.5">
                          {lastRecognizedDiagnostic.stage_produced_identity === "artwork" ? (
                            <span className="text-emerald-400">⚡ Artwork-First</span>
                          ) : lastRecognizedDiagnostic.stage_produced_identity === "ocr_fallback" ? (
                            <span className="text-amber-400">🔤 OCR Fallback</span>
                          ) : (
                            <span className="text-rose-400">❌ Non Risolto</span>
                          )}
                        </div>
                      </div>

                      <div className="bg-slate-900/80 p-2 rounded-lg border border-slate-800">
                        <div className="text-slate-400 text-[10px]">Chiamate (Art / OCR)</div>
                        <div className="font-bold text-slate-100 mt-0.5">
                          <span className="text-emerald-400">{lastRecognizedDiagnostic.artwork_calls_count} Art</span>
                          {" / "}
                          <span className={lastRecognizedDiagnostic.ocr_calls_count === 0 ? "text-slate-400" : "text-amber-400"}>
                            {lastRecognizedDiagnostic.ocr_calls_count} OCR
                          </span>
                        </div>
                      </div>

                      <div className="bg-slate-900/80 p-2 rounded-lg border border-slate-800">
                        <div className="text-slate-400 text-[10px]">Segmentazione ROI</div>
                        <div className="font-bold mt-0.5">
                          {!lastRecognizedDiagnostic.segmentation_performed ? (
                            <span className="text-cyan-400" title="Contorno carta saltato: ROI utente autorevole al 100%">
                              Bypassata (ROI Diretto)
                            </span>
                          ) : (
                            <span className="text-slate-300">Canny Attivo</span>
                          )}
                        </div>
                      </div>

                      <div className="bg-slate-900/80 p-2 rounded-lg border border-slate-800">
                        <div className="text-slate-400 text-[10px]">Latenza / Confidenza</div>
                        <div className="font-bold text-slate-100 mt-0.5">
                          {processingLatencyMs ? `${processingLatencyMs}ms` : "-"}
                          {lastRecognizedDiagnostic.artwork_confidence !== undefined && (
                            <span className="text-emerald-400 ml-1.5">
                              ({Math.round(lastRecognizedDiagnostic.artwork_confidence * 100)}%)
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Stage Dimensions & Sharpness Row */}
                    {(lastRecognizedDiagnostic.frame_width !== undefined || lastRecognizedDiagnostic.card_crop_width !== undefined) && (
                      <div className="grid grid-cols-3 gap-2 text-[10px]">
                        <div className="bg-slate-900/90 p-1.5 rounded-lg border border-slate-800 flex items-center justify-between">
                          <span className="text-slate-400">Frame Input:</span>
                          <span className="font-mono font-bold text-emerald-300">
                            {lastRecognizedDiagnostic.frame_width || 0}x{lastRecognizedDiagnostic.frame_height || 0}
                          </span>
                        </div>
                        <div className="bg-slate-900/90 p-1.5 rounded-lg border border-slate-800 flex items-center justify-between">
                          <span className="text-slate-400">Crop Prospettico:</span>
                          <span className="font-mono font-bold text-cyan-300">
                            {lastRecognizedDiagnostic.card_crop_width || 0}x{lastRecognizedDiagnostic.card_crop_height || 0}
                          </span>
                        </div>
                        <div className="bg-slate-900/90 p-1.5 rounded-lg border border-slate-800 flex items-center justify-between">
                          <span className="text-slate-400">Nitidezza Crop:</span>
                          <span className="font-mono font-bold text-indigo-300">
                            {lastRecognizedDiagnostic.sharpness_score != null
                              ? lastRecognizedDiagnostic.sharpness_score.toFixed(1)
                              : "-"}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Top Candidate & Diagnostic Detail */}
                    {lastRecognizedDiagnostic.top_artwork_candidate && (
                      <div className="bg-slate-900/90 p-2 rounded-lg border border-slate-800 flex items-center justify-between text-[10px]">
                        <span className="text-slate-400">Miglior Corrispondenza Artwork:</span>
                        <span className="text-slate-200 font-bold truncate max-w-[60%]">
                          {lastRecognizedDiagnostic.top_artwork_candidate}{" "}
                          <span className="text-indigo-400 font-normal">
                            ({Math.round((lastRecognizedDiagnostic.top_artwork_score || 0) * 100)}%)
                          </span>
                        </span>
                      </div>
                    )}

                    {/* Explicit Rejection Reason Banner if unresolved or low confidence */}
                    {lastRecognizedDiagnostic.candidate_rejection_reason && (
                      <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-600/50 text-amber-200 text-[11px] flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                        <div className="flex-1 leading-snug">
                          <span className="font-bold text-amber-300">Diagnostica: </span>
                          <span>{lastRecognizedDiagnostic.candidate_rejection_reason}</span>
                          {lastRecognizedDiagnostic.artwork_indexed_count !== undefined && lastRecognizedDiagnostic.artwork_indexed_count < 500 && (
                            <div className="mt-1.5">
                              <button
                                onClick={() => setIsCatalogModalOpen(true)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-500 text-white font-bold text-[10px] cursor-pointer shadow transition-colors"
                              >
                                <Database className="w-3 h-3" />
                                <span>Sincronizza Catalogo Artwork (58/35.000)</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-400 italic py-1">
                    In attesa del prossimo frame... Inquadra una carta MTG nell'area di lavoro.
                  </div>
                )}

                <div className="text-[10px] text-slate-400 flex items-center justify-between pt-1 border-t border-slate-800/60">
                  <div className="flex items-center gap-2">
                    <span>Modello Neurale:</span>
                    <span className="font-bold text-indigo-300">
                      {lastRecognizedDiagnostic?.model_name || "Nessun modello (pHash/dHash)"}
                    </span>
                    {lastRecognizedDiagnostic?.neural_embedding_used && (
                      <span className="px-1 rounded text-[9px] bg-purple-950 text-purple-300 border border-purple-700">
                        Embedding ONNX Attivo
                      </span>
                    )}
                  </div>
                  <span>Quick Scan = 0 chiamate OCR su hit visuale</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ========================================================= */}
        {/* AREA 3: RECOGNITION QUEUE & VERIFICATION (Right, 4 cols) */}
        {/* ========================================================= */}
        <div id="scanner-recognition-queue" className={`min-w-0 space-y-4 ${compactCamera && !showCameraQueue ? "hidden" : ""}`}>
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col justify-between max-h-[85vh] overflow-y-auto">
            {/* Queue Header & Bulk Toolbar */}
            <div className="space-y-3 border-b border-slate-800 pb-3 mb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    onClick={toggleSelectAll}
                    disabled={queue.length === 0}
                    className="text-slate-400 hover:text-slate-200 disabled:opacity-30 cursor-pointer"
                    title={selectedQueueIds.size === queue.length ? t("scanner.deselectAll") : t("scanner.selectAll")}
                  >
                    {selectedQueueIds.size === queue.length && queue.length > 0 ? (
                      <CheckSquare className="w-4 h-4 text-indigo-400" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>
                  <h3 className="text-sm font-bold text-slate-100 flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-cyan-400" />
                    <span>{t("scanner.recognitionQueue", { count: queue.length })}</span>
                  </h3>
                </div>

                {queue.some((q) => q.confidence_status === "high" && canConfirmPrinting(q)) && (
                  <button
                    onClick={handleConfirmAllHighConfidence}
                    disabled={isSubmittingInventory}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1 shadow-xs cursor-pointer"
                    title={t("scanner.confirmAllHighConfidence")}
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>{t("scanner.confirmAllHighConfidence")}</span>
                  </button>
                )}
              </div>

              {queueCommitMessage && <p role="status" className="mt-2 text-xs text-cyan-200">{queueCommitMessage}</p>}
              {/* Bulk Operations Bar (shown when 1 or more items selected) */}
              {selectedQueueIds.size > 0 && (
                <div className="p-2.5 bg-slate-950 rounded-xl border border-indigo-950 space-y-2">
                  <div className="flex items-center justify-between text-xs text-indigo-300 font-semibold">
                    <span>{t("scanner.selectedCount", { count: selectedQueueIds.size })}</span>
                    <button
                      onClick={handleBulkDelete}
                      disabled={isSubmittingInventory}
                      className="text-rose-400 hover:text-rose-300 flex items-center gap-1 text-[11px]"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>{t("scanner.bulkDelete")}</span>
                    </button>
                  </div>

                  <p className="text-[11px] text-slate-400">Le carte riconosciute usano le stampe mostrate in coda. Puoi cambiarle prima della conferma.</p>
                  {/* Bulk Condition, Finish & Language Selectors */}
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <select
                      onChange={(e) => handleBulkSetCondition(e.target.value)}
                      className="px-2 py-1 bg-slate-900 border border-slate-700 rounded text-slate-200 text-xs"
                      defaultValue=""
                    >
                      <option value="" disabled>
                        {t("scanner.bulkSetCondition")}...
                      </option>
                      <option value="NM">NM (Near Mint)</option>
                      <option value="LP">LP (Lightly Played)</option>
                      <option value="MP">MP (Moderately Played)</option>
                      <option value="HP">HP (Heavily Played)</option>
                    </select>

                    <select
                      onChange={(e) => handleBulkSetFinish(e.target.value)}
                      className="px-2 py-1 bg-slate-900 border border-slate-700 rounded text-slate-200 text-xs"
                      defaultValue=""
                    >
                      <option value="" disabled>
                        {t("scanner.bulkSetFinish")}...
                      </option>
                      <option value="nonfoil">Non-Foil</option>
                      <option value="foil">Foil</option>
                    </select>

                    <select
                      onChange={(e) => handleBulkSetLanguage(e.target.value)}
                      className="px-2 py-1 bg-slate-900 border border-slate-700 rounded text-slate-200 text-xs"
                      defaultValue=""
                    >
                      <option value="" disabled>
                        {t("scanner.bulkSetLang")}...
                      </option>
                      {SUPPORTED_LANGUAGES.filter((l) => l.code !== "any").map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.code.toUpperCase()} ({l.name})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Target Collection & Location for Bulk Commit */}
                  <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                    <select
                      value={batchCollectionId}
                      onChange={(e) => setBatchCollectionId(e.target.value)}
                      className="px-2 py-1 bg-slate-900 border border-slate-700 rounded text-slate-200 text-xs"
                    >
                      <option value="">{t("scanner.targetCollection")}</option>
                      {collections.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>

                    <select
                      value={batchLocationId}
                      onChange={(e) => setBatchLocationId(e.target.value)}
                      className="px-2 py-1 bg-slate-900 border border-slate-700 rounded text-slate-200 text-xs"
                    >
                      <option value="">{t("scanner.targetLocation")}</option>
                      {locations.map((loc) => (
                        <option key={loc.id} value={loc.id}>
                          {loc.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    onClick={handleBulkCommit}
                    disabled={isSubmittingInventory}
                    className="w-full mt-1 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{isSubmittingInventory ? `Invio ${queueCommitProgress.completed}/${queueCommitProgress.total}…` : t("scanner.bulkCommit")}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Queue Item List */}
            {queue.length === 0 ? (
              <div className="py-12 text-center text-slate-400 space-y-2">
                <Layers className="w-10 h-10 text-slate-700 mx-auto" />
                <p className="text-sm font-medium text-slate-300">{t("scanner.queueEmpty")}</p>
                <p className="text-xs text-slate-400 max-w-xs mx-auto">
                  {t("scanner.queueEmptyDesc")}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {queue.map((item, index) => {
                  const isSelected = selectedQueueItem?.id === item.id;
                  const isChecked = selectedQueueIds.has(item.id);
                  const activeCard = item.selected_printing || item.suggested_card;
                  const stage = item.diagnostic?.stage_produced_identity;
                  const stageLabel = stage === "artwork" || stage === "artwork_locale" ? "ART-FIRST"
                    : stage === "ocr_fallback" || stage === "ocr_locale_revisione" ? "OCR"
                    : stage === "artwork_e_ocr_revisione" ? "ART + OCR" : null;

                  return (
                    <div
                      key={item.id}
                      onClick={() => setSelectedQueueItem(item)}
                      className={`p-3.5 rounded-xl border transition-all cursor-pointer ${
                        isSelected
                          ? "bg-slate-850 border-indigo-500 shadow-md"
                          : "bg-slate-950/60 border-slate-800 hover:border-slate-700"
                      }`}
                    >
                      <div className="flex gap-3 items-start">
                        {/* Checkbox */}
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelectQueueItem(item.id);
                          }}
                          className="pt-1 cursor-pointer text-slate-400 hover:text-white"
                        >
                          {isChecked ? (
                            <CheckSquare className="w-4 h-4 text-indigo-400" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </div>

                        {/* Crop Thumbnail */}
                        <div
                          className="w-16 h-22 shrink-0 bg-black rounded-lg overflow-hidden border border-slate-800 cursor-pointer relative group"
                          onClick={(e) => {
                            e.stopPropagation();
                            setInspectingCropIndex(index);
                          }}
                          title="Clicca per ingrandire, ruotare o riprovare il riconoscimento"
                        >
                          <img
                            src={item.crop_image_url}
                            alt="Crop"
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                            <Maximize2 className="w-3.5 h-3.5 text-white" />
                          </div>
                        </div>

                        {/* Card Info Header */}
                        <div className="flex-1 min-w-0 space-y-1">
                          {/* Badges: Confidence & Auto/Verified */}
                          <div className="flex items-center justify-between gap-1 flex-wrap">
                            <div className="flex items-center gap-1">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${
                                  item.confidence_status === "high"
                                    ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                                    : item.confidence_status === "likely"
                                    ? "bg-sky-500/10 text-sky-400 border border-sky-500/20"
                                    : item.confidence_status === "candidates"
                                    ? "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                                    : item.confidence_status === "low"
                                    ? "bg-purple-500/10 text-purple-400 border border-purple-500/20"
                                    : item.confidence_status === "processing"
                                    ? "bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 animate-pulse flex items-center gap-1"
                                    : "bg-rose-500/10 text-rose-400 border border-rose-500/20"
                                }`}
                              >
                                {item.confidence_status === "processing" && (
                                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                )}
                                {item.confidence_status === "high"
                                  ? t("scanner.confidenceHigh")
                                  : item.confidence_status === "likely"
                                  ? t("scanner.confidenceLikely")
                                  : item.confidence_status === "candidates"
                                  ? t("scanner.confidenceCandidates")
                                  : item.confidence_status === "low"
                                  ? t("scanner.confidenceLow")
                                  : item.confidence_status === "processing"
                                  ? t("scanner.processingCard")
                                  : item.acquisition_error ? "Acquisizione fallita" : t("scanner.confidenceNoMatch")}
                              </span>

                              {item.acquisition_error && <span className="text-xs text-rose-300">{item.acquisition_error}</span>}
                              {item.best_artwork_match && (
                                <span
                                  className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-emerald-950/60 text-emerald-300 border border-emerald-800"
                                  title={`${t("scanner.visualSimilarity")}: ${Math.round((item.best_artwork_match.visual_similarity || 0) * 100)}% (${item.best_artwork_match.card_name})`}
                                >
                                  Art: {Math.round((item.best_artwork_match.visual_similarity || 0) * 100)}%
                                </span>
                              )}

                              {stageLabel && item.diagnostic && (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${
                                    stageLabel === "ART-FIRST"
                                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                                      : "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                                  }`}
                                  title={`Origine: ${item.diagnostic.stage_produced_identity} | Art: ${item.diagnostic.artwork_calls_count} | OCR: ${item.diagnostic.ocr_calls_count} | Workspace: ${item.diagnostic.workspace_mode}`}
                                >
                                  {stageLabel}
                                </span>
                              )}

                              {item.is_auto_selected && item.selected_printing && item.confidence_status !== "no_match" ? (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-amber-950/60 text-amber-300 border border-amber-800">
                                  {t("scanner.autoSelectedBadge")}
                                </span>
                              ) : item.selected_printing && item.confidence_status === "high" ? (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-indigo-950/60 text-indigo-300 border border-indigo-800">
                                  {t("scanner.verifiedBadge")}
                                </span>
                              ) : null}
                            </div>

                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                void discardQueueRows([item]);
                              }}
                              className="text-slate-400 hover:text-rose-400 p-0.5 rounded"
                              title={t("scanner.rejectCrop")}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {/* Extracted OCR Title */}
                          <p className="text-xs text-slate-300 font-medium truncate">
                            <span className="text-slate-400 text-[10px]">OCR: </span>
                            {item.ocr_cleaned_title || (
                              <span className="italic text-slate-400">None detected</span>
                            )}
                          </p>

                          {/* Suggested Card */}
                          {activeCard ? (
                            <div>
                              <h4 className="font-bold text-slate-100 text-sm truncate">
                                {activeCard.printed_name || activeCard.name}
                              </h4>
                              <p className="text-[11px] text-indigo-400 font-mono">
                                {activeCard.set_code.toUpperCase()} #{activeCard.collector_number} •{" "}
                                {activeCard.set_name}
                              </p>
                            </div>
                          ) : (
                            <p className="text-xs text-slate-400 italic">
                              {t("scanner.confidenceNoMatch")}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Expandable Controls for Selected Item */}
                      {isSelected && (
                        <div className="mt-3 pt-3 border-t border-slate-800 space-y-3">
                          {/* Inspect & Change Printing Buttons */}
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setInspectingCropIndex(index);
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                                title="Ingrandisci a schermo intero, ruota e riprova il riconoscimento"
                              >
                                <Maximize2 className="w-3.5 h-3.5" />
                                <span>Ispeziona & Ruota</span>
                              </button>

                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setChangingPrintingItem(item);
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                              >
                                <Tag className="w-3.5 h-3.5" />
                                <span>{t("inventory.changePrinting")}</span>
                              </button>
                            </div>

                            <span className="text-[11px] text-slate-400 font-mono">
                              Lingua: {item.language.toUpperCase()}
                            </span>
                          </div>

                          {/* Condition, Finish & Quantity Controls */}
                          <div className="grid grid-cols-3 gap-2">
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-0.5">
                                {t("common.condition")}
                              </label>
                              <select
                                value={item.condition}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setQueue((prev) =>
                                    prev.map((q) => (q.id === item.id ? { ...q, condition: val } : q))
                                  );
                                }}
                                className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-xs text-slate-200"
                              >
                                <option value="NM">NM</option>
                                <option value="LP">LP</option>
                                <option value="MP">MP</option>
                                <option value="HP">HP</option>
                                <option value="PO">PO</option>
                              </select>
                            </div>

                            <div>
                              <label className="block text-[10px] text-slate-400 mb-0.5">
                                {t("common.finish")}
                              </label>
                              <select
                                value={item.finish}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setQueue((prev) =>
                                    prev.map((q) => (q.id === item.id ? { ...q, finish: val } : q))
                                  );
                                }}
                                className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-xs text-slate-200"
                              >
                                <option value="nonfoil">{t("common.nonfoil")}</option>
                                <option value="foil">{t("common.foil")}</option>
                                <option value="etched">{t("common.etched")}</option>
                              </select>
                            </div>

                            <div>
                              <label className="block text-[10px] text-slate-400 mb-0.5">
                                {t("common.quantity")}
                              </label>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setQueue((prev) =>
                                      prev.map((q) =>
                                        q.id === item.id
                                          ? { ...q, quantity: Math.max(1, q.quantity - 1) }
                                          : q
                                      )
                                    );
                                  }}
                                  className="p-1 rounded bg-slate-800 text-slate-300 hover:text-white"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span className="font-bold text-xs px-1 text-slate-100">
                                  {item.quantity}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setQueue((prev) =>
                                      prev.map((q) =>
                                        q.id === item.id ? { ...q, quantity: q.quantity + 1 } : q
                                      )
                                    );
                                  }}
                                  className="p-1 rounded bg-slate-800 text-slate-300 hover:text-white"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          </div>

                          {/* Collection and Location Selectors */}
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-0.5">
                                {t("common.collections")}
                              </label>
                              <select
                                value={item.collection_ids[0] || ""}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setQueue((prev) =>
                                    prev.map((q) =>
                                      q.id === item.id
                                        ? { ...q, collection_ids: val ? [val] : [] }
                                        : q
                                    )
                                  );
                                }}
                                className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-xs text-slate-200"
                              >
                                <option value="">{t("common.none")}</option>
                                {collections.map((col) => (
                                  <option key={col.id} value={col.id}>
                                    {col.name}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div>
                              <label className="block text-[10px] text-slate-400 mb-0.5">
                                {t("common.location")}
                              </label>
                              <select
                                value={item.location_id || ""}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setQueue((prev) =>
                                    prev.map((q) =>
                                      q.id === item.id ? { ...q, location_id: val || null } : q
                                    )
                                  );
                                }}
                                className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-xs text-slate-200"
                              >
                                <option value="">{t("common.unassigned")}</option>
                                {locations.map((loc) => (
                                  <option key={loc.id} value={loc.id}>
                                    {loc.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          {/* Confirm & Add Button */}
                          <button
                            onClick={() => handleConfirmItem(item)}
                            disabled={isSubmittingInventory || !canConfirmPrinting(item)}
                            className="w-full mt-2 flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs transition-all shadow-md shadow-indigo-600/20 cursor-pointer"
                          >
                            <Check className="w-4 h-4" />
                            <span>{t("scanner.confirmAndAdd")}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Scanner Settings Modal */}
      {isSettingsModalOpen && (
        <Modal
          isOpen={isSettingsModalOpen}
          onClose={() => setIsSettingsModalOpen(false)}
          title={t("scanner.settingsTitle")}
          maxWidth="max-w-md"
        >
          <div className="space-y-4">
            {/* Set Lock */}
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1">
                {t("scanner.setLockLabel")}
              </label>
              <input
                type="text"
                value={settings.setLock}
                onChange={(e) => updateSettings({ setLock: e.target.value.toUpperCase() })}
                placeholder={t("scanner.setLockPlaceholder")}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder-slate-500 font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Se impostato, vincola il riconoscimento prioritariamente a questo set.
              </p>
            </div>

            {/* Preferred Language */}
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1">
                {t("scanner.preferredLangLabel")}
              </label>
              <select
                value={settings.preferredLanguage}
                onChange={(e) => updateSettings({ preferredLanguage: e.target.value })}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.name} ({lang.nativeName})
                  </option>
                ))}
              </select>
            </div>

            {/* Foil Preference */}
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1">
                {t("scanner.foilPrefLabel")}
              </label>
              <select
                value={settings.foilPreference}
                onChange={(e) =>
                  updateSettings({
                    foilPreference: e.target.value as "auto" | "nonfoil" | "foil",
                  })
                }
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="auto">{t("scanner.foilPrefAuto")}</option>
                <option value="nonfoil">{t("scanner.foilPrefNonfoil")}</option>
                <option value="foil">{t("scanner.foilPrefFoil")}</option>
              </select>
            </div>

            {/* Confidence Threshold Slider */}
            <div>
              <div className="flex justify-between text-xs font-semibold text-slate-200 mb-1">
                <span>
                  {t("scanner.confidenceThresholdLabel", {
                    val: Math.round(settings.confidenceThreshold * 100),
                  })}
                </span>
                <span className="font-mono text-indigo-400">
                  {Math.round(settings.confidenceThreshold * 100)}%
                </span>
              </div>
              <input
                type="range"
                min="0.50"
                max="0.95"
                step="0.05"
                value={settings.confidenceThreshold}
                onChange={(e) =>
                  updateSettings({ confidenceThreshold: parseFloat(e.target.value) })
                }
                className="w-full accent-indigo-500 cursor-pointer"
              />
            </div>

            {/* Cooldown Seconds Slider */}
            <div>
              <div className="flex justify-between text-xs font-semibold text-slate-200 mb-1">
                <span>
                  {t("scanner.cooldownLabel", {
                    val: settings.cooldownSeconds,
                  })}
                </span>
                <span className="font-mono text-indigo-400">
                  {settings.cooldownSeconds}s
                </span>
              </div>
              <input
                type="range"
                min="0.5"
                max="3.0"
                step="0.25"
                value={settings.cooldownSeconds}
                onChange={(e) =>
                  updateSettings({ cooldownSeconds: parseFloat(e.target.value) })
                }
                className="w-full accent-indigo-500 cursor-pointer"
              />
            </div>

            {/* Feeder Stabilization Delay Slider (ms) */}
            <div>
              <div className="flex justify-between text-xs font-semibold text-slate-200 mb-1">
                <span>Tempo Stabilizzazione Feeder Automatico</span>
                <span className="font-mono text-indigo-400">
                  {settings.stabilizationMs || 380} ms
                </span>
              </div>
              <input
                type="range"
                min="200"
                max="1000"
                step="20"
                value={settings.stabilizationMs || 380}
                onChange={(e) =>
                  updateSettings({ stabilizationMs: parseInt(e.target.value, 10) })
                }
                className="w-full accent-indigo-500 cursor-pointer"
              />
              <p className="text-[10px] text-slate-400 mt-0.5">
                Attesa di stabilità dopo l&apos;avanzamento manuale della carta nel feeder (consigliato: 340–420 ms).
              </p>
            </div>

            {/* Audio Feedback Toggle */}
            <div className="flex items-center justify-between pt-2 border-t border-slate-800">
              <span className="text-xs font-medium text-slate-200 flex items-center gap-2">
                {settings.audioFeedback ? (
                  <Volume2 className="w-4 h-4 text-emerald-400" />
                ) : (
                  <VolumeX className="w-4 h-4 text-slate-500" />
                )}
                {t("scanner.audioFeedbackLabel")}
              </span>
              <input
                type="checkbox"
                checked={settings.audioFeedback}
                onChange={(e) => updateSettings({ audioFeedback: e.target.checked })}
                className="w-4 h-4 rounded text-indigo-600 bg-slate-900 border-slate-700 focus:ring-indigo-500 cursor-pointer"
              />
            </div>

            <div className="flex justify-end pt-3">
              <button
                onClick={() => setIsSettingsModalOpen(false)}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs transition-colors cursor-pointer"
              >
                {t("common.done")}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Change Printing Modal from Queue */}
      {changingPrintingItem && (
        <ChangePrintingModal
          isOpen={!!changingPrintingItem}
          onClose={() => setChangingPrintingItem(null)}
          cardName={
            changingPrintingItem.selected_printing?.name ||
            changingPrintingItem.suggested_card?.name ||
            changingPrintingItem.ocr_cleaned_title ||
            ""
          }
          oracleId={
            changingPrintingItem.selected_printing?.oracle_id ||
            changingPrintingItem.suggested_card?.oracle_id
          }
          currentSetCode={
            changingPrintingItem.selected_printing?.set_code ||
            changingPrintingItem.suggested_card?.set_code
          }
          currentCollectorNumber={
            changingPrintingItem.selected_printing?.collector_number ||
            changingPrintingItem.suggested_card?.collector_number
          }
          onSelectPrinting={(newPrinting) => {
            handleSelectPrinting(changingPrintingItem.id, newPrinting);
          }}
        />
      )}

      {/* Card Details / Zoom Lightbox Modal */}
      {zoomSearchResult && (
        <ImageZoomModal
          isOpen={true}
          onClose={() => setZoomSearchResult(null)}
          cardName={zoomSearchResult.name}
          printedName={zoomSearchResult.printed_name}
          setCode={zoomSearchResult.set_code}
          collectorNumber={zoomSearchResult.collector_number}
          setName={zoomSearchResult.set_name}
          lang={zoomSearchResult.lang}
          scryfallId={zoomSearchResult.scryfall_id}
          imageUrl={zoomSearchResult.image_url}
          cardFaces={zoomSearchResult.card_faces}
        />
      )}

      {/* Scanned Card Lightbox & Inspection Modal */}
      {!changingPrintingItem && inspectingCropIndex !== null && queue[inspectingCropIndex] && (
        <ScannedCropLightbox
          isOpen={true}
          onClose={() => setInspectingCropIndex(null)}
          crop={queue[inspectingCropIndex]}
          allCrops={queue}
          currentIndex={inspectingCropIndex}
          onSelectCropIndex={(idx) => setInspectingCropIndex(idx)}
          onUpdateCrop={(updatedCrop) => {
            setQueue((prev) =>
              prev.map((item) => (item.id === updatedCrop.id ? updatedCrop : item))
            );
          }}
          onSelectPrinting={handleSelectPrinting}
          onSearchPrinting={setChangingPrintingItem}
          onRetryLocal={isTurboId(queue[inspectingCropIndex].id) ? async (angle) => {
            const id = queue[inspectingCropIndex].id;
            await retryTurboItem(id, angle);
            setInspectingCropIndex(null);
            setQueue((previous) => previous.filter((item) => item.id !== id));
            setSuccessBanner("Acquisizione rimessa nella coda Turbo");
          } : undefined}
          scannerSettings={{
            scan_mode: settings.scanMode,
            set_lock: settings.setLock || null,
            preferred_language: settings.preferredLanguage || null,
            foil_preference: settings.foilPreference === "auto" ? null : settings.foilPreference,
            confidence_threshold: settings.confidenceThreshold,
          }}
        />
      )}

      {/* 3-Stage Video Pipeline Diagnostic Comparison Modal */}
      {diagnosticModalData && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4 sm:p-6 animate-fade-in">
          <div className="bg-slate-900 border border-indigo-500/50 rounded-2xl max-w-5xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between bg-slate-950/80">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-indigo-500/20 text-indigo-400 rounded-lg">
                  <Layers className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">
                    Diagnostica Acquisizione Video — Verifica Pipeline a 3 Stadi
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Confronto simultaneo dello stesso fotogramma: Frame Raw Nativo, Anteprima Renderizzata e Input Riconoscimento.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setDiagnosticModalData(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                title="Chiudi (Esc)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content: 3 Stages Side-by-Side */}
            <div className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* STAGE A */}
                <div className="bg-slate-950/90 border border-emerald-500/40 rounded-xl p-3.5 space-y-2.5 flex flex-col justify-between shadow-md">
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
                        <Camera className="w-3.5 h-3.5" />
                        <span>Stadio A: Raw Camera Frame</span>
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-950/80 text-emerald-300 border border-emerald-500/40">
                        {diagnosticModalData.stageA.width}x{diagnosticModalData.stageA.height}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-400 leading-snug">
                      Frame originale non modificato estratto direttamente dall'elemento HTML video a piena risoluzione.
                    </p>
                  </div>

                  <div className="aspect-video bg-black rounded-lg overflow-hidden border border-slate-800/90 flex items-center justify-center relative group">
                    {diagnosticModalData.stageA.dataUrl ? (
                      <img
                        src={diagnosticModalData.stageA.dataUrl}
                        alt="Stage A Raw"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <div className="text-xs text-slate-500">Nessuna anteprima</div>
                    )}
                  </div>

                  <div className="text-[10px] font-mono text-slate-400 space-y-1 bg-slate-900/60 p-2 rounded-lg border border-slate-800">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Dimensione file:</span>
                      <span className="text-slate-200 font-bold">{(diagnosticModalData.stageA.file_size_bytes / 1024).toFixed(1)} KB (PNG)</span>
                    </div>
                    <div className="truncate text-slate-400" title={diagnosticModalData.stageA.file_path}>
                      <span className="text-slate-500">Percorso:</span> {diagnosticModalData.stageA.file_path}
                    </div>
                    <div className="text-emerald-400 font-medium">✓ Zero scaling | Zero crop</div>
                  </div>
                </div>

                {/* STAGE B */}
                <div className="bg-slate-950/90 border border-cyan-500/40 rounded-xl p-3.5 space-y-2.5 flex flex-col justify-between shadow-md">
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-bold text-cyan-400 flex items-center gap-1.5">
                        <Video className="w-3.5 h-3.5" />
                        <span>Stadio B: Rendered Preview</span>
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-cyan-950/80 text-cyan-300 border border-cyan-500/40">
                        {diagnosticModalData.stageB.width}x{diagnosticModalData.stageB.height}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-400 leading-snug">
                      Snapshot del frame come viene visualizzato a video nel viewport con object-contain e zoom corrente.
                    </p>
                  </div>

                  <div className="aspect-video bg-black rounded-lg overflow-hidden border border-slate-800/90 flex items-center justify-center relative group">
                    {diagnosticModalData.stageB.dataUrl ? (
                      <img
                        src={diagnosticModalData.stageB.dataUrl}
                        alt="Stage B Preview"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <div className="text-xs text-slate-500">Nessuna anteprima</div>
                    )}
                  </div>

                  <div className="text-[10px] font-mono text-slate-400 space-y-1 bg-slate-900/60 p-2 rounded-lg border border-slate-800">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Dimensione file:</span>
                      <span className="text-slate-200 font-bold">{(diagnosticModalData.stageB.file_size_bytes / 1024).toFixed(1)} KB (PNG)</span>
                    </div>
                    <div className="truncate text-slate-400" title={diagnosticModalData.stageB.file_path}>
                      <span className="text-slate-500">Percorso:</span> {diagnosticModalData.stageB.file_path}
                    </div>
                    <div className="text-cyan-400 font-medium">✓ Aspect ratio conforme | Contain</div>
                  </div>
                </div>

                {/* STAGE C */}
                <div className="bg-slate-950/90 border border-amber-500/40 rounded-xl p-3.5 space-y-2.5 flex flex-col justify-between shadow-md">
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-bold text-amber-400 flex items-center gap-1.5">
                        <Target className="w-3.5 h-3.5" />
                        <span>Stadio C: Recognition Input</span>
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-950/80 text-amber-300 border border-amber-500/40">
                        {diagnosticModalData.stageC.width}x{diagnosticModalData.stageC.height}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-400 leading-snug">
                      Immagine esatta inviata al motore di riconoscimento (OCR Tesseract e OpenCV).
                    </p>
                  </div>

                  <div className="aspect-video bg-black rounded-lg overflow-hidden border border-slate-800/90 flex items-center justify-center relative group">
                    {diagnosticModalData.stageC.dataUrl ? (
                      <img
                        src={diagnosticModalData.stageC.dataUrl}
                        alt="Stage C Input"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <div className="text-xs text-slate-500">Nessuna anteprima</div>
                    )}
                  </div>

                  <div className="text-[10px] font-mono text-slate-400 space-y-1 bg-slate-900/60 p-2 rounded-lg border border-slate-800">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Dimensione file:</span>
                      <span className="text-slate-200 font-bold">{(diagnosticModalData.stageC.file_size_bytes / 1024).toFixed(1)} KB (PNG)</span>
                    </div>
                    <div className="truncate text-slate-400" title={diagnosticModalData.stageC.file_path}>
                      <span className="text-slate-500">Percorso:</span> {diagnosticModalData.stageC.file_path}
                    </div>
                    <div className="text-amber-400 font-medium">✓ Risoluzione sorgente preservata</div>
                  </div>
                </div>
              </div>

              {/* Summary Conclusion Box */}
              <div className="p-3 bg-slate-950/60 border border-slate-800 rounded-xl text-xs text-slate-300 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    Confronto completato: tutti i file sono stati salvati su disco in formato PNG lossless per ispezione.
                  </span>
                </div>
                <button
                  onClick={() => setDiagnosticModalData(null)}
                  className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs transition-colors cursor-pointer shadow-md"
                >
                  Chiudi Diagnostica
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Scryfall Artwork Catalog Modal */}
      {isCatalogModalOpen && (
        <Modal
          isOpen={isCatalogModalOpen}
          onClose={() => {
            if (!isSyncingCatalog) {
              setIsCatalogModalOpen(false);
              setCatalogSyncMsg(null);
            }
          }}
          title={t("scanner.artworkCatalog")}
          maxWidth="max-w-lg"
        >
          <div className="space-y-4">
            <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-300">
                  {t("scanner.catalogStatus")}
                </span>
                <span className="px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-indigo-950/80 text-indigo-300 border border-indigo-700/50">
                  SQLite Local + Scryfall Bulk
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2.5 pt-2 border-t border-slate-800/80">
                <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800">
                  <div className="text-[10px] text-slate-400">Riferimenti Scryfall</div>
                  <div className="text-base font-bold text-slate-200 font-mono">
                    {catalogStatus ? (catalogStatus.unique_artworks_count || catalogStatus.local_total_records).toLocaleString() : "..."}
                  </div>
                </div>
                <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800">
                  <div className="text-[10px] text-slate-400">Impronte Visive (pHash)</div>
                  <div className="text-base font-bold text-indigo-400 font-mono">
                    {catalogStatus ? (catalogStatus.indexed_artworks_count || catalogStatus.local_indexed_records).toLocaleString() : "..."}
                  </div>
                </div>
                <div className="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800">
                  <div className="text-[10px] text-slate-400">Vettori AI DirectML</div>
                  <div className="text-base font-bold text-emerald-400 font-mono">
                    {catalogStatus ? (catalogStatus.has_embeddings_count || 0).toLocaleString() : "..."}
                  </div>
                </div>
              </div>

              <div className="text-[11px] text-slate-400 space-y-1">
                <div className="flex justify-between">
                  <span>Ultimo aggiornamento Scryfall:</span>
                  <span className="text-slate-300 font-mono">
                    {catalogStatus?.remote_updated_at
                      ? new Date(catalogStatus.remote_updated_at).toLocaleString()
                      : "Sconosciuto"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Dimensione archivio gzip:</span>
                  <span className="text-slate-300 font-mono">
                    {catalogStatus?.compressed_size_bytes
                      ? `${(catalogStatus.compressed_size_bytes / (1024 * 1024)).toFixed(1)} MB`
                      : "~39 MB"}
                  </span>
                </div>
                {catalogStatus?.last_sync_completed_at && (
                  <div className="flex justify-between">
                    <span>Ultima importazione riferimenti:</span>
                    <span className="text-emerald-400 font-mono">
                      {new Date(catalogStatus.last_sync_completed_at).toLocaleString()}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {catalogSyncMsg && (
              <div className="p-3 bg-indigo-950/70 border border-indigo-500/50 rounded-xl text-xs text-indigo-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{catalogSyncMsg}</span>
              </div>
            )}

            {indexingProgress && (
              <div className="p-3 bg-slate-900 border border-indigo-500/40 rounded-xl space-y-2 text-xs font-mono">
                <div className="flex items-center justify-between text-slate-300">
                  <span className="font-sans font-semibold text-indigo-300 flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                    Indicizzazione in Corso
                  </span>
                  <span className="text-slate-400">
                    {indexingProgress.processed} / {indexingProgress.total_eligible}{" "}
                    ({indexingProgress.total_eligible > 0 ? Math.round((indexingProgress.processed / indexingProgress.total_eligible) * 100) : 0}%)
                  </span>
                </div>

                <div className="w-full bg-slate-800 rounded-full h-1.5 overflow-hidden">
                  <div
                    className="bg-indigo-500 h-1.5 rounded-full transition-all duration-300"
                    style={{
                      width: `${indexingProgress.total_eligible > 0 ? Math.min(100, (indexingProgress.processed / indexingProgress.total_eligible) * 100) : 0}%`,
                    }}
                  />
                </div>

                <div className="grid grid-cols-2 gap-2 text-[10px] text-slate-400 pt-1">
                  <div>
                    <span className="text-slate-500">Database:</span>{" "}
                    <span className="text-slate-300 truncate block" title={indexingProgress.db_path}>
                      {indexingProgress.db_path.split(/[\\/]/).pop()}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Motore Worker:</span>{" "}
                    <span className="text-slate-300 truncate block" title={indexingProgress.worker_path}>
                      {indexingProgress.worker_path.split(/[\\/]/).pop()}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Scaricati / Cache:</span>{" "}
                    <span className="text-slate-200">
                      {indexingProgress.downloaded} / {indexingProgress.cached}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">pHash / AI Embeddings:</span>{" "}
                    <span className="text-emerald-400 font-semibold">
                      {indexingProgress.phash_count} / {indexingProgress.embeddings_count}
                    </span>
                  </div>
                </div>

                {indexingProgress.current_card && (
                  <div className="text-[10px] text-slate-400 border-t border-slate-800 pt-1">
                    <span className="text-slate-500">Carta corrente:</span>{" "}
                    <span className="text-amber-300">{indexingProgress.current_card}</span>
                  </div>
                )}
                {indexingProgress.failures > 0 && (
                  <div className="text-[10px] text-rose-400">
                    Fallimenti download/elaborazione: {indexingProgress.failures}
                  </div>
                )}
              </div>
            )}

            {indexingResult && (
              <div className="p-3 bg-emerald-950/40 border border-emerald-500/40 rounded-xl space-y-1.5 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  <span>Dettagli Sessione Indicizzazione</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono text-slate-300 pt-1">
                  <div>Elaborati: <span className="text-white font-bold">{indexingResult.indexed_count}</span></div>
                  <div>Totale Indice: <span className="text-white font-bold">{indexingResult.total_indexed}</span></div>
                  <div>Impronte pHash: <span className="text-indigo-300">{indexingResult.phash_count}</span></div>
                  <div>Vettori AI DirectML: <span className="text-emerald-300">{indexingResult.embeddings_count}</span></div>
                  <div>Nuovi Download: <span className="text-slate-300">{indexingResult.downloaded_count}</span></div>
                  <div>Da Cache: <span className="text-slate-300">{indexingResult.cached_count}</span></div>
                  <div>Fallimenti: <span className={indexingResult.failures_count > 0 ? "text-rose-400" : "text-slate-400"}>{indexingResult.failures_count}</span></div>
                  <div>Device: <span className="text-slate-300">{indexingResult.device_used}</span></div>
                </div>
              </div>
            )}

            <div className="space-y-2 pt-2">
              <button
                disabled={isSyncingCatalog}
                onClick={async () => {
                  try {
                    setIsSyncingCatalog(true);
                    setCatalogSyncMsg("1. Download e streaming archivio Scryfall Bulk in corso...");
                    const uri = catalogStatus?.remote_download_uri || "";
                    const updatedAt = catalogStatus?.remote_updated_at || "";
                    const count = await api.scannerSyncArtworkIndex(uri, updatedAt);
                    setCatalogSyncMsg(`Importazione completata: ${count.toLocaleString()} riferimenti unici Scryfall salvati. Avvia ora l'indicizzazione visiva sottostante.`);
                    const updated = await api.scannerCheckArtworkBulkStatus();
                    setCatalogStatus(updated);
                  } catch (err) {
                    console.error("Sync artwork error:", err);
                    setCatalogSyncMsg(`Errore durante il download bulk: ${String(err)}`);
                  } finally {
                    setIsSyncingCatalog(false);
                  }
                }}
                className={`w-full py-2 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  isSyncingCatalog
                    ? "bg-slate-800 text-slate-500 cursor-not-allowed"
                    : "bg-indigo-600 hover:bg-indigo-500 text-white shadow-md shadow-indigo-900/30"
                }`}
              >
                {isSyncingCatalog ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                    <span>Download e importazione bulk in corso...</span>
                  </>
                ) : (
                  <>
                    <Database className="w-4 h-4" />
                    <span>1. Scarica Riferimenti Catalogo Scryfall (Bulk Gzip)</span>
                  </>
                )}
              </button>

              <button
                disabled={isSyncingCatalog}
                onClick={async () => {
                  try {
                    setIsSyncingCatalog(true);
                    setIndexingResult(null);
                    setCatalogSyncMsg("2. Calcolo impronte visive (pHash + AI DirectML) in corso...");
                    const res = await api.scannerBuildArtworkIndex(2000, "auto");
                    setIndexingResult(res);
                    if (res.indexed_count === 0 && res.eligible_count > 0) {
                      setCatalogSyncMsg(`Nessuna illustrazione indicizzata (${res.failures_count} fallimenti). Verifica connessione di rete o log del worker.`);
                    } else {
                      setCatalogSyncMsg(`Indicizzazione visiva completata: ${res.indexed_count.toLocaleString()} illustrazioni processate (Totale indicizzate: ${res.total_indexed.toLocaleString()}).`);
                    }
                    const updated = await api.scannerCheckArtworkBulkStatus();
                    setCatalogStatus(updated);
                  } catch (err) {
                    console.error("Build artwork index error:", err);
                    setCatalogSyncMsg(`Errore durante l'indicizzazione visiva: ${String(err)}`);
                  } finally {
                    setIsSyncingCatalog(false);
                    setIndexingProgress(null);
                  }
                }}
                className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  isSyncingCatalog
                    ? "bg-slate-800 text-slate-500 cursor-not-allowed"
                    : "bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-900/30"
                }`}
              >
                {isSyncingCatalog ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-300" />
                    <span>Calcolo pHash + AI DirectML in corso...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>2. Genera Impronte Visive Artworks (pHash + AI DirectML)</span>
                  </>
                )}
              </button>

              <button
                disabled={isSyncingCatalog}
                onClick={async () => {
                  try {
                    setIsSyncingCatalog(true);
                    setCatalogSyncMsg("Estrazione e indicizzazione da cache locale in corso...");
                    const count = await api.scannerSeedArtworksFromCache();
                    setCatalogSyncMsg(`Indicizzazione completata: ${count} carte sincronizzate da cache.`);
                    const updated = await api.scannerCheckArtworkBulkStatus();
                    setCatalogStatus(updated);
                  } catch (err) {
                    console.error("Seed cache error:", err);
                    setCatalogSyncMsg(`Errore indicizzazione cache: ${String(err)}`);
                  } finally {
                    setIsSyncingCatalog(false);
                  }
                }}
                className="w-full py-2 px-4 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5 text-slate-400" />
                <span>3. Sincronizza Immagini da Cache Locale ({t("scanner.seedFromCache")})</span>
              </button>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-800">
              <button
                disabled={isSyncingCatalog}
                onClick={() => {
                  setIsCatalogModalOpen(false);
                  setCatalogSyncMsg(null);
                }}
                className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
              >
                {t("common.done")}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};

