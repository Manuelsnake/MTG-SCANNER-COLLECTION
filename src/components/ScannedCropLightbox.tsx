import React, { useContext, useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileImage,
  Loader2,
  Maximize2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { api } from "../services/api";
import { useI18n } from "../i18n";
import { WishlistAction } from "./WishlistEntryModal";
import type {
  DetectedCardCrop,
  ScanSettingsInput,
  ScryfallSearchResult,
} from "../types";

interface ScannedCropLightboxProps {
  isOpen: boolean;
  onClose: () => void;
  crop: DetectedCardCrop;
  allCrops: DetectedCardCrop[];
  currentIndex: number;
  onSelectCropIndex: (index: number) => void;
  onUpdateCrop: (updatedCrop: DetectedCardCrop) => void;
  onSelectPrinting: (cropId: string, printing: ScryfallSearchResult) => void;
  onSearchPrinting: (crop: DetectedCardCrop) => void;
  scannerSettings?: ScanSettingsInput;
  onRetryLocal?: (rotation: number) => Promise<void>;
}

export const ScannedCropLightbox: React.FC<ScannedCropLightboxProps> = ({
  isOpen,
  onClose,
  crop,
  allCrops,
  currentIndex,
  onSelectCropIndex,
  onUpdateCrop,
  onSelectPrinting,
  onSearchPrinting,
  scannerSettings,
  onRetryLocal,
}) => {
  const { t, language } = useI18n();
  const addToWishlist = useContext(WishlistAction);

  // View mode: 'crop' or 'full_scan'
  const [viewMode, setViewMode] = useState<"crop" | "full_scan">("crop");

  // Rotation & zoom state
  const [rotationDegrees, setRotationDegrees] = useState<number>(0);
  const [zoomLevel, setZoomLevel] = useState<number>(1.0);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Retry state
  const [isRetrying, setIsRetrying] = useState<boolean>(false);
  const [retrySuccessMessage, setRetrySuccessMessage] = useState<string | null>(null);
  const [retryErrorMessage, setRetryErrorMessage] = useState<string | null>(null);

  // Reset zoom & pan on card change
  useEffect(() => {
    setRotationDegrees(0);
    setZoomLevel(1.0);
    setPanOffset({ x: 0, y: 0 });
    setRetrySuccessMessage(null);
    setRetryErrorMessage(null);
    setViewMode("crop");
  }, [crop.id]);

  // Keyboard navigation
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowLeft" && currentIndex > 0) {
        onSelectCropIndex(currentIndex - 1);
      } else if (e.key === "ArrowRight" && currentIndex < allCrops.length - 1) {
        onSelectCropIndex(currentIndex + 1);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, currentIndex, allCrops.length, onClose, onSelectCropIndex]);

  // Mouse wheel zoom
  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.85;
    setZoomLevel((prev) => Math.min(Math.max(prev * factor, 0.4), 5.0));
  };

  // Drag to pan
  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return; // Only primary button
    setIsDragging(true);
    setDragStart({ x: e.clientX - panOffset.x, y: e.clientY - panOffset.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    setPanOffset({
      x: e.clientX - dragStart.x,
      y: e.clientY - dragStart.y,
    });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  // Rotation controls
  const handleRotateCw = () => {
    setRotationDegrees((prev) => (prev + 90) % 360);
  };

  const handleRotateCcw = () => {
    setRotationDegrees((prev) => (prev - 90 + 360) % 360);
  };

  const handleFlip180 = () => {
    setRotationDegrees((prev) => (prev + 180) % 360);
  };

  const handleResetView = () => {
    setRotationDegrees(0);
    setZoomLevel(1.0);
    setPanOffset({ x: 0, y: 0 });
  };

  // Trigger backend retry recognition
  const handleRetryRecognition = async () => {
    try {
      setIsRetrying(true);
      setRetrySuccessMessage(null);
      setRetryErrorMessage(null);

      if (onRetryLocal) {
        await onRetryLocal((crop.orientation_degrees + rotationDegrees + 360) % 360);
        return;
      }
      let imagePath = crop.crop_image_path;
      // If path is missing or invalid, persist crop_image_url dataUrl to disk first
      if (!imagePath && crop.crop_image_url) {
        try {
          imagePath = await api.scannerSaveFrameDataUrl(crop.crop_image_url);
          onUpdateCrop({ ...crop, crop_image_path: imagePath });
        } catch (saveErr) {
          console.warn("Failed saving crop data URL to disk:", saveErr);
        }
      }

      if (!imagePath) {
        setRetryErrorMessage("Percorso file del ritaglio non disponibile.");
        return;
      }

      const normalizedRotation = ((rotationDegrees % 360) + 360) % 360;
      const updated = await api.scannerRetryCrop(
        crop.id,
        imagePath,
        normalizedRotation,
        true, // manualOrientation
        crop.source_image_path,
        scannerSettings
      );

      onUpdateCrop(updated);
      setRotationDegrees(0);
      setRetrySuccessMessage(
        updated.ocr_cleaned_title
          ? `Riconoscimento aggiornato: "${updated.ocr_cleaned_title}"`
          : updated.suggested_card?.name
          ? `Identificata: "${updated.suggested_card.name}"`
          : "Elaborazione completata."
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setRetryErrorMessage(`Errore nel riconoscimento: ${msg}`);
    } finally {
      setIsRetrying(false);
    }
  };

  if (!isOpen) return null;

  const activeCard = crop.selected_printing || crop.suggested_card;
  const hasCandidates = crop.candidate_cards && crop.candidate_cards.length > 0;

  return (
    <div
      className="workspace-overlay fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 select-none"
      onClick={onClose}
    >
      <div
        className="workspace-dialog w-full h-full max-w-[96vw] max-h-[96vh] flex flex-col overflow-hidden relative"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ======================================================== */}
        {/* LIGHTBOX HEADER                                         */}
        {/* ======================================================== */}
        <div className="workspace-dialog-header flex items-center justify-between px-5 py-3 shrink-0">
          <div className="flex items-center gap-3">
            <span className="text-xs font-bold px-2.5 py-1 rounded-md bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
              Carta {currentIndex + 1} di {allCrops.length}
            </span>

            {/* Confidence Status Badge */}
            <span
              className={`px-2.5 py-1 rounded-md text-xs font-bold uppercase tracking-wider ${
                crop.confidence_status === "high"
                  ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                  : crop.confidence_status === "candidates"
                  ? "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                  : crop.confidence_status === "low"
                  ? "bg-purple-500/10 text-purple-400 border border-purple-500/20"
                  : "bg-rose-500/10 text-rose-400 border border-rose-500/20"
              }`}
            >
              {crop.confidence_status === "high"
                ? t("scanner.confidenceHigh")
                : crop.confidence_status === "candidates"
                ? t("scanner.confidenceCandidates")
                : crop.confidence_status === "low"
                ? t("scanner.confidenceLow")
                : t("scanner.confidenceNoMatch")}
            </span>

            {/* Title display */}
            <h2 className="text-sm sm:text-base font-bold text-white truncate max-w-xs sm:max-w-md">
              {activeCard?.name || crop.ocr_cleaned_title || "Carta non identificata"}
            </h2>
          </div>

          {/* Top Controls: Prev / Next / Close */}
          <div className="flex items-center gap-2">
            <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5">
              <button
                onClick={() => onSelectCropIndex(currentIndex - 1)}
                disabled={currentIndex === 0}
                className="p-1.5 rounded text-slate-400 hover:text-white disabled:opacity-30 disabled:hover:text-slate-400 transition-colors"
                title="Carta Precedente (←)"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs text-slate-400 px-2 font-mono">
                {currentIndex + 1} / {allCrops.length}
              </span>
              <button
                onClick={() => onSelectCropIndex(currentIndex + 1)}
                disabled={currentIndex === allCrops.length - 1}
                className="p-1.5 rounded text-slate-400 hover:text-white disabled:opacity-30 disabled:hover:text-slate-400 transition-colors"
                title="Carta Successiva (→)"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              title="Chiudi (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* ======================================================== */}
        {/* MAIN BODY: VIEWPORT (LEFT) | DETAILS & CANDIDATES (RIGHT)*/}
        {/* ======================================================== */}
        <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
          {/* ------------------------------------------------------ */}
          {/* LEFT: INTERACTIVE IMAGE CANVAS VIEWPORT                */}
          {/* ------------------------------------------------------ */}
          <div className="flex-1 flex flex-col bg-slate-950 relative overflow-hidden min-h-[300px]">
            {/* View Mode Switcher (Crop vs Full Scan) */}
            <div className="absolute top-4 left-4 z-20 flex items-center gap-1.5 bg-slate-900/90 border border-slate-800/80 backdrop-blur-md rounded-xl p-1 shadow-lg">
              <button
                onClick={() => setViewMode("crop")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  viewMode === "crop"
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Ritaglio Carta</span>
              </button>
              {crop.source_image_path && (
                <button
                  onClick={() => setViewMode("full_scan")}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    viewMode === "full_scan"
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  <FileImage className="w-3.5 h-3.5" />
                  <span>Foglio di Scansione</span>
                </button>
              )}
            </div>

            {/* Interactive Canvas */}
            <div
              className={`flex-1 flex items-center justify-center p-4 overflow-hidden relative ${
                isDragging ? "cursor-grabbing" : "cursor-grab"
              }`}
              onWheel={handleWheel}
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
            >
              <div
                className="transition-transform duration-75 will-change-transform flex items-center justify-center"
                style={{
                  transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${zoomLevel}) rotate(${rotationDegrees}deg)`,
                }}
              >
                <img
                  src={crop.crop_image_url}
                  alt="Scanned Card Crop"
                  className="max-h-[75vh] max-w-[75vw] object-contain rounded-xl shadow-2xl border border-slate-800/80 pointer-events-none select-none"
                  draggable={false}
                />
              </div>

              {/* Status / Feedback Toasts */}
              {retrySuccessMessage && (
                <div className="absolute top-4 right-4 z-20 flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs shadow-lg animate-fade-in">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  <span>{retrySuccessMessage}</span>
                </div>
              )}

              {retryErrorMessage && (
                <div className="absolute top-4 right-4 z-20 flex items-center gap-2 px-3.5 py-2 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-300 text-xs shadow-lg animate-fade-in">
                  <AlertTriangle className="w-4 h-4 text-rose-400" />
                  <span>{retryErrorMessage}</span>
                </div>
              )}
            </div>

            {/* Bottom Floating Toolbar: Zoom, Rotate & Retry */}
            <div className="p-3 bg-slate-900/90 border-t border-slate-800/80 backdrop-blur-md flex flex-wrap items-center justify-between gap-3 shrink-0">
              {/* Zoom Controls */}
              <div className="flex items-center gap-1 bg-slate-950/80 border border-slate-800 rounded-xl p-1">
                <button
                  onClick={() => setZoomLevel((prev) => Math.max(prev * 0.8, 0.4))}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                  title="Zoom Out (-)"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="text-xs font-mono font-bold text-slate-300 w-12 text-center">
                  {Math.round(zoomLevel * 100)}%
                </span>
                <button
                  onClick={() => setZoomLevel((prev) => Math.min(prev * 1.25, 5.0))}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                  title="Zoom In (+)"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <div className="w-px h-4 bg-slate-800 mx-0.5" />
                <button
                  onClick={() => {
                    setZoomLevel(1.0);
                    setPanOffset({ x: 0, y: 0 });
                  }}
                  className="px-2 py-1 rounded-lg text-xs font-medium text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                >
                  100%
                </button>
                <button
                  onClick={handleResetView}
                  className="px-2 py-1 rounded-lg text-xs font-medium text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                >
                  Adatta
                </button>
              </div>

              {/* Rotation & Orientation Controls */}
              <div className="flex items-center gap-1.5 bg-slate-950/80 border border-slate-800 rounded-xl p-1">
                <button
                  onClick={handleRotateCcw}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
                  title="Ruota -90° in senso antiorario"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>-90°</span>
                </button>
                <button
                  onClick={handleRotateCw}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
                  title="Ruota +90° in senso orario"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>+90°</span>
                </button>
                <button
                  onClick={handleFlip180}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
                  title="Capovolgi 180°"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>180°</span>
                </button>
                {rotationDegrees !== 0 && (
                  <span className="text-xs font-mono text-amber-400 px-2 font-bold">
                    {rotationDegrees}°
                  </span>
                )}
              </div>

              {/* Retry Recognition Button */}
              <button
                onClick={handleRetryRecognition}
                disabled={isRetrying}
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold text-xs shadow-md shadow-indigo-600/30 transition-all cursor-pointer"
              >
                {isRetrying ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Riconoscimento in corso...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-4 h-4" />
                    <span>Riprova Riconoscimento</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* ------------------------------------------------------ */}
          {/* RIGHT: CARD DETAILS, RECOGNITION & CANDIDATES (SIDEBAR)*/}
          {/* ------------------------------------------------------ */}
          <div className="w-full lg:w-96 xl:w-[420px] bg-slate-900 border-t lg:border-t-0 lg:border-l border-slate-800 p-5 overflow-y-auto space-y-5 shrink-0">
            <button type="button" disabled={isRetrying} onClick={() => onSearchPrinting(crop)}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-indigo-500/50 bg-indigo-950 p-2.5 text-xs font-semibold text-indigo-100 hover:bg-indigo-900 disabled:opacity-50">
              <Search className="h-4 w-4" />
              {language === "it" ? "Cerca carta manualmente" : "Find card manually"}
            </button>
            {addToWishlist && crop.selected_printing && <button type="button"
              onClick={() => addToWishlist(crop.selected_printing!)}
              className="w-full rounded-lg border border-violet-500/40 bg-violet-950 p-2.5 text-xs font-semibold text-violet-100 hover:bg-violet-900">
              {language === "it" ? "Aggiungi alla wishlist" : "Add to wishlist"}
            </button>}
            {/* Active Card Card Info */}
            {activeCard ? (
              <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex gap-3">
                  {/* Digital Scryfall Card Thumbnail */}
                  <div className="w-20 h-28 shrink-0 rounded-lg overflow-hidden border border-slate-800 bg-black">
                    {activeCard.image_url ? (
                      <img
                        src={activeCard.image_url}
                        alt={activeCard.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-slate-600 text-[10px]">
                        No Img
                      </div>
                    )}
                  </div>

                  <div className="flex-1 min-w-0 space-y-1">
                    <h3 className="font-bold text-white text-base leading-tight truncate">
                      {activeCard.printed_name || activeCard.name}
                    </h3>
                    {activeCard.printed_name && (
                      <p className="text-xs text-slate-400 italic truncate">{activeCard.name}</p>
                    )}
                    <div className="flex items-center gap-2 text-xs text-slate-300 pt-1">
                      <span className="font-bold text-indigo-400 uppercase tracking-wider">
                        {activeCard.set_code}
                      </span>
                      <span>•</span>
                      <span>#{activeCard.collector_number}</span>
                      <span>•</span>
                      <span className="capitalize">{activeCard.rarity}</span>
                    </div>
                    {activeCard.set_name && (
                      <p className="text-[11px] text-slate-400 truncate">{activeCard.set_name}</p>
                    )}
                  </div>
                </div>

                {/* Scryfall Match Confidence Bar */}
                <div className="pt-2 border-t border-slate-800/60 space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">Accuratezza Riconoscimento</span>
                    <span className="font-mono font-bold text-emerald-400">
                      {Math.round(crop.confidence_score * 100)}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        crop.confidence_score >= 0.7
                          ? "bg-emerald-500"
                          : crop.confidence_score >= 0.45
                          ? "bg-amber-500"
                          : "bg-rose-500"
                      }`}
                      style={{ width: `${Math.min(crop.confidence_score * 100, 100)}%` }}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-4 text-center space-y-2">
                <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
                <h3 className="font-bold text-white text-sm">Nessuna carta associata</h3>
                <p className="text-xs text-slate-400">
                  Usa i controlli di rotazione per correggere l'orientamento, poi clicca su "Riprova
                  Riconoscimento".
                </p>
              </div>
            )}

            {/* OCR Diagnostics Information */}
            <div className="bg-slate-950/50 border border-slate-800/80 rounded-xl p-3.5 space-y-2 text-xs">
              <h4 className="font-bold text-slate-300 text-xs uppercase tracking-wider">
                Dati Estratti da Scansione (OCR)
              </h4>
              <div className="space-y-1 font-mono text-[11px]">
                <div className="text-slate-400">
                  Titolo Rilevato:{" "}
                  <span className="text-indigo-300 font-semibold">
                    {crop.ocr_cleaned_title || "(nessuno)"}
                  </span>
                </div>
                {crop.ocr_bottom_info && (
                  <div className="text-slate-400">
                    Bordo Inferiore:{" "}
                    <span className="text-slate-300">{crop.ocr_bottom_info}</span>
                  </div>
                )}
                <div className="text-slate-500 text-[10px]">
                  Angolo Automatico: {crop.orientation_degrees}°
                </div>
              </div>
            </div>

            {/* Candidate Printings List */}
            {hasCandidates && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-slate-200 text-xs uppercase tracking-wider">
                    Candidati & Stampe Disponibili ({crop.candidate_cards.length})
                  </h4>
                  <span className="text-[10px] text-slate-400">Clicca per selezionare</span>
                </div>

                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {crop.candidate_cards.map((candidate) => {
                    const isSelected =
                      crop.selected_printing?.scryfall_id === candidate.scryfall_id ||
                      (!crop.selected_printing &&
                        crop.suggested_card?.scryfall_id === candidate.scryfall_id);

                    return (
                      <div
                        key={candidate.scryfall_id}
                        onClick={() => onSelectPrinting(crop.id, candidate)}
                        className={`flex items-center gap-3 p-2.5 rounded-xl border transition-all cursor-pointer ${
                          isSelected
                            ? "bg-indigo-600/20 border-indigo-500 shadow-xs"
                            : "bg-slate-950/60 border-slate-800 hover:border-slate-700 hover:bg-slate-800/40"
                        }`}
                      >
                        <div className="w-10 h-14 shrink-0 rounded bg-black overflow-hidden border border-slate-800">
                          {candidate.image_url ? (
                            <img
                              src={candidate.image_url}
                              alt={candidate.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[8px] text-slate-600">
                              No Img
                            </div>
                          )}
                        </div>

                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-white text-xs truncate">
                            {candidate.printed_name || candidate.name}
                          </p>
                          <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                            <span className="font-bold text-indigo-400 uppercase">
                              {candidate.set_code}
                            </span>
                            <span>•</span>
                            <span>#{candidate.collector_number}</span>
                            <span>•</span>
                            <span className="capitalize">{candidate.rarity}</span>
                          </div>
                          <p className="text-[10px] text-slate-500 truncate">{candidate.set_name}</p>
                        </div>

                        {isSelected && (
                          <div className="p-1 rounded-full bg-indigo-600 text-white shrink-0">
                            <Check className="w-3.5 h-3.5" />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
