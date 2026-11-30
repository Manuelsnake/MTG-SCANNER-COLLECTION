import React, { useCallback, useRef, useState } from "react";
import {
  Crosshair,
  Eye,
  EyeOff,
  Maximize2,
  Move,
  RotateCcw,
  Save,
} from "lucide-react";
import { useI18n } from "../i18n";
import type { PipelineDiagnostic, ScanningRoi } from "../types";

interface WebcamCalibrationOverlayProps {
  roi: ScanningRoi;
  onChangeRoi: (newRoi: ScanningRoi) => void;
  isCalibrating: boolean;
  isStreaming: boolean;
  presenceState: "waiting" | "stabilizing" | "recognized" | "present_locked" | "removed" | "duplicate_waiting";
  zoom: number;
  isHardwareZoomSupported: boolean;
  videoWidth: number;
  videoHeight: number;
  showDarkMask?: boolean;
  onToggleDarkMask?: () => void;
  onCenterRoi: () => void;
  onResetRoi: () => void;
  onFullFrameRoi?: () => void;
  onSaveCalibration: () => void;
  diagnostic?: PipelineDiagnostic | null;
  showDeveloperOverlay?: boolean;
}

type DragMode =
  | null
  | "move"
  | "nw"
  | "ne"
  | "sw"
  | "se"
  | "n"
  | "s"
  | "w"
  | "e";

export const WebcamCalibrationOverlay: React.FC<WebcamCalibrationOverlayProps> = ({
  roi,
  onChangeRoi,
  isCalibrating,
  isStreaming,
  presenceState,
  zoom,
  isHardwareZoomSupported,
  videoWidth,
  videoHeight,
  showDarkMask = false,
  onToggleDarkMask,
  onCenterRoi,
  onResetRoi,
  onFullFrameRoi,
  onSaveCalibration,
  diagnostic,
  showDeveloperOverlay = false,
}) => {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [dragMode, setDragMode] = useState<DragMode>(null);
  const dragStartRef = useRef<{
    startX: number;
    startY: number;
    initRoi: ScanningRoi;
  } | null>(null);

  // Compute effective pixel dimensions of the crop on the native sensor
  const effW = isHardwareZoomSupported || zoom <= 1.0 ? videoWidth : videoWidth / zoom;
  const effH = isHardwareZoomSupported || zoom <= 1.0 ? videoHeight : videoHeight / zoom;
  const pixelCropW = Math.round(roi.width * effW);
  const pixelCropH = Math.round(roi.height * effH);
  const currentRatio = pixelCropH > 0 ? (pixelCropW / pixelCropH).toFixed(2) : "0.72";
  const isRatioCloseToMtg = Math.abs(parseFloat(currentRatio) - 0.716) <= 0.05;
  const isFullFrame = roi.x <= 0.02 && roi.y <= 0.02 && roi.width >= 0.96 && roi.height >= 0.96;

  // Clamp helper
  const clamp = (val: number, min: number, max: number) =>
    Math.max(min, Math.min(max, val));

  const startDrag = useCallback(
    (mode: DragMode, e: React.PointerEvent) => {
      if (!isCalibrating) return;
      e.stopPropagation();
      e.preventDefault();
      try {
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }

      setDragMode(mode);
      dragStartRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        initRoi: { ...roi },
      };
    },
    [isCalibrating, roi]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!dragMode || !dragStartRef.current || !containerRef.current) return;

      const rect = containerRef.current.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const dx = (e.clientX - dragStartRef.current.startX) / rect.width;
      const dy = (e.clientY - dragStartRef.current.startY) / rect.height;
      const init = dragStartRef.current.initRoi;

      const MIN_SIZE = 0.05; // Min 5% of view

      let newX = init.x;
      let newY = init.y;
      let newW = init.width;
      let newH = init.height;

      if (dragMode === "move") {
        newX = clamp(init.x + dx, 0, 1 - init.width);
        newY = clamp(init.y + dy, 0, 1 - init.height);
      } else {
        // Horizontal adjustment
        if (dragMode.includes("w")) {
          const maxLeft = init.x + init.width - MIN_SIZE;
          newX = clamp(init.x + dx, 0, maxLeft);
          newW = init.width - (newX - init.x);
        } else if (dragMode.includes("e")) {
          const maxW = 1 - init.x;
          newW = clamp(init.width + dx, MIN_SIZE, maxW);
        }

        // Vertical adjustment
        if (dragMode.includes("n")) {
          const maxTop = init.y + init.height - MIN_SIZE;
          newY = clamp(init.y + dy, 0, maxTop);
          newH = init.height - (newY - init.y);
        } else if (dragMode.includes("s")) {
          const maxH = 1 - init.y;
          newH = clamp(init.height + dy, MIN_SIZE, maxH);
        }
      }

      onChangeRoi({
        x: Number(newX.toFixed(4)),
        y: Number(newY.toFixed(4)),
        width: Number(newW.toFixed(4)),
        height: Number(newH.toFixed(4)),
      });
    },
    [dragMode, onChangeRoi]
  );

  const handlePointerUp = useCallback((e: React.PointerEvent) => {
    if (dragMode) {
      try {
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      setDragMode(null);
      dragStartRef.current = null;
    }
  }, [dragMode]);

  // Visual status color styling
  const getBorderColor = () => {
    if (isCalibrating) {
      return "border-cyan-400 bg-cyan-500/10 shadow-lg shadow-cyan-500/20";
    }
    if (presenceState === "stabilizing") {
      return "border-amber-400 bg-amber-400/10 animate-pulse";
    }
    if (presenceState === "duplicate_waiting") {
      return "border-amber-500 bg-amber-500/20 shadow-lg shadow-amber-500/30 animate-pulse";
    }
    if (presenceState === "recognized" || presenceState === "present_locked") {
      return "border-emerald-400 bg-emerald-400/15 shadow-lg shadow-emerald-500/25";
    }
    return "border-indigo-400/80 bg-indigo-500/5 hover:border-indigo-300";
  };

  if (!isStreaming) return null;

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className={`absolute inset-0 select-none ${
        isCalibrating ? "touch-none cursor-default" : "pointer-events-none"
      }`}
    >
      {/* 1. Optional Semi-transparent darkened backdrop mask */}
      {showDarkMask && (
        <>
          <div
            className="absolute top-0 left-0 right-0 pointer-events-none bg-black/55 transition-colors duration-200"
            style={{ height: `${roi.y * 100}%` }}
          />
          <div
            className="absolute bottom-0 left-0 right-0 pointer-events-none bg-black/55 transition-colors duration-200"
            style={{ height: `${(1 - (roi.y + roi.height)) * 100}%` }}
          />
          <div
            className="absolute left-0 pointer-events-none bg-black/55 transition-colors duration-200"
            style={{
              top: `${roi.y * 100}%`,
              height: `${roi.height * 100}%`,
              width: `${roi.x * 100}%`,
            }}
          />
          <div
            className="absolute right-0 pointer-events-none bg-black/55 transition-colors duration-200"
            style={{
              top: `${roi.y * 100}%`,
              height: `${roi.height * 100}%`,
              width: `${(1 - (roi.x + roi.width)) * 100}%`,
            }}
          />
        </>
      )}

      {/* 2. Scanning Area (ROI) Main Box */}
      <div
        onPointerDown={(e) => startDrag("move", e)}
        style={{
          left: `${roi.x * 100}%`,
          top: `${roi.y * 100}%`,
          width: `${roi.width * 100}%`,
          height: `${roi.height * 100}%`,
        }}
        className={`absolute rounded-lg transition-colors duration-150 ${
          isFullFrame && !isCalibrating
            ? "border border-cyan-500/20 pointer-events-none"
            : `border-2 ${isCalibrating ? "cursor-move pointer-events-auto" : "pointer-events-none"} ${getBorderColor()}`
        }`}
      >
        {/* Subtle rule-of-thirds grid in calibration mode or dragging */}
        {(isCalibrating || dragMode) && (
          <div className="absolute inset-0 pointer-events-none flex flex-col justify-between p-0.5 opacity-40">
            <div className="border-b border-dashed border-cyan-300/40 w-full h-1/3" />
            <div className="border-b border-dashed border-cyan-300/40 w-full h-1/3" />
            <div className="absolute inset-0 flex justify-between">
              <div className="border-r border-dashed border-cyan-300/40 h-full w-1/3" />
              <div className="border-r border-dashed border-cyan-300/40 h-full w-1/3" />
            </div>
          </div>
        )}

        {/* Center Crosshair Marker (only when calibrated sub-ROI or calibrating) */}
        {(isCalibrating || !isFullFrame) && (
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center opacity-30">
            <Crosshair className="w-6 h-6 text-cyan-300" />
          </div>
        )}

        {/* Corner L-Brackets for high-tech HUD framing (only when calibrated sub-ROI or calibrating) */}
        {(isCalibrating || !isFullFrame) && (
          <>
            <div className="absolute -top-1 -left-1 w-3 h-3 border-t-2 border-l-2 border-cyan-300 pointer-events-none" />
            <div className="absolute -top-1 -right-1 w-3 h-3 border-t-2 border-r-2 border-cyan-300 pointer-events-none" />
            <div className="absolute -bottom-1 -left-1 w-3 h-3 border-b-2 border-l-2 border-cyan-300 pointer-events-none" />
            <div className="absolute -bottom-1 -right-1 w-3 h-3 border-b-2 border-r-2 border-cyan-300 pointer-events-none" />
          </>
        )}

        {/* Information Badges on the ROI Box (only when calibrated sub-ROI or calibrating) */}
        {(isCalibrating || !isFullFrame) && (
          <div className="absolute -top-6 left-0 flex items-center gap-1.5 pointer-events-none">
            <span className="px-1.5 py-0.5 rounded bg-slate-900/90 border border-slate-700/80 text-[10px] font-mono font-bold text-cyan-300 shadow-md">
              {pixelCropW}x{pixelCropH}px
            </span>
            <span
              className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border ${
                isRatioCloseToMtg
                  ? "bg-emerald-950/80 text-emerald-300 border-emerald-500/40"
                  : "bg-slate-900/80 text-slate-400 border-slate-700/60"
              }`}
            >
              MTG 63:88 ({currentRatio})
            </span>
          </div>
        )}

        {/* Developer Diagnostic Overlay: Detected Card Outline & 4 Corners against White Bed */}
        {showDeveloperOverlay && diagnostic?.corners && diagnostic.corners.length === 4 && (
          <div className="absolute inset-0 pointer-events-none overflow-visible">
            <svg className="w-full h-full overflow-visible">
              {/* Card Polygon (Neon Green) */}
              <polygon
                points={diagnostic.corners
                  .map(([cx, cy]) => {
                    const px = (cx / (pixelCropW || 1)) * 100;
                    const py = (cy / (pixelCropH || 1)) * 100;
                    return `${px}%,${py}%`;
                  })
                  .join(" ")}
                fill="rgba(16, 185, 129, 0.15)"
                stroke="#10b981"
                strokeWidth="2"
              />
              {/* 4 Detected Corners (Red with white border) */}
              {diagnostic.corners.map(([cx, cy], idx) => {
                const px = (cx / (pixelCropW || 1)) * 100;
                const py = (cy / (pixelCropH || 1)) * 100;
                const labels = ["TL", "TR", "BR", "BL"];
                return (
                  <g key={idx}>
                    <circle
                      cx={`${px}%`}
                      cy={`${py}%`}
                      r="5"
                      fill="#ef4444"
                      stroke="#ffffff"
                      strokeWidth="1.5"
                    />
                    <text
                      x={`${px}%`}
                      y={`${py}%`}
                      dx="8"
                      dy="-6"
                      fill="#38bdf8"
                      fontSize="9"
                      fontWeight="bold"
                      fontFamily="monospace"
                    >
                      {labels[idx]}
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* Diagnostic HUD Pill inside ROI */}
            <div className="absolute bottom-1.5 left-1.5 bg-slate-950/90 border border-emerald-500/50 rounded-lg px-2 py-0.5 text-[9px] font-mono text-emerald-300 shadow-lg flex items-center gap-1.5 backdrop-blur-xs">
              <span className="font-bold">🎯 Bordo: {Math.round((diagnostic.detection_confidence || 0.85) * 100)}%</span>
              <span className="text-slate-500">|</span>
              <span>Ratio: {(diagnostic.card_aspect_ratio || 0.716).toFixed(3)}</span>
              <span className="text-slate-500">|</span>
              <span className="text-cyan-400">{diagnostic.perspective_corrected ? "Warp Prospettiva" : "Ortogonale"}</span>
            </div>
          </div>
        )}

        {showDeveloperOverlay && (!diagnostic?.corners || diagnostic.corners.length === 0) && (
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
            <div className="bg-slate-950/80 border border-amber-500/40 rounded-lg px-2 py-1 text-[9px] font-mono text-amber-300 shadow-md">
              🔍 In attesa di carta sulla superficie bianca...
            </div>
          </div>
        )}

        {/* ========================================================= */}
        {/* RESIZE HANDLES (Active only in calibration mode) */}
        {/* ========================================================= */}
        {isCalibrating && (
          <>
            {/* Corners */}
            <div
              onPointerDown={(e) => startDrag("nw", e)}
              className="absolute -top-1.5 -left-1.5 w-3.5 h-3.5 rounded-sm bg-cyan-400 border border-slate-900 shadow-md cursor-nwse-resize hover:scale-125 transition-transform"
              title="Ridimensiona Nord-Ovest"
            />
            <div
              onPointerDown={(e) => startDrag("ne", e)}
              className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-sm bg-cyan-400 border border-slate-900 shadow-md cursor-nesw-resize hover:scale-125 transition-transform"
              title="Ridimensiona Nord-Est"
            />
            <div
              onPointerDown={(e) => startDrag("sw", e)}
              className="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 rounded-sm bg-cyan-400 border border-slate-900 shadow-md cursor-nesw-resize hover:scale-125 transition-transform"
              title="Ridimensiona Sud-Ovest"
            />
            <div
              onPointerDown={(e) => startDrag("se", e)}
              className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-sm bg-cyan-400 border border-slate-900 shadow-md cursor-nwse-resize hover:scale-125 transition-transform"
              title="Ridimensiona Sud-Est"
            />

            {/* Edges */}
            <div
              onPointerDown={(e) => startDrag("n", e)}
              className="absolute -top-1.5 left-1/2 -translate-x-1/2 w-6 h-2 rounded-full bg-cyan-400/80 border border-slate-900 shadow-xs cursor-ns-resize hover:scale-125 transition-transform"
              title="Ridimensiona Bordo Superiore"
            />
            <div
              onPointerDown={(e) => startDrag("s", e)}
              className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-6 h-2 rounded-full bg-cyan-400/80 border border-slate-900 shadow-xs cursor-ns-resize hover:scale-125 transition-transform"
              title="Ridimensiona Bordo Inferiore"
            />
            <div
              onPointerDown={(e) => startDrag("w", e)}
              className="absolute -left-1.5 top-1/2 -translate-y-1/2 h-6 w-2 rounded-full bg-cyan-400/80 border border-slate-900 shadow-xs cursor-ew-resize hover:scale-125 transition-transform"
              title="Ridimensiona Bordo Sinistro"
            />
            <div
              onPointerDown={(e) => startDrag("e", e)}
              className="absolute -right-1.5 top-1/2 -translate-y-1/2 h-6 w-2 rounded-full bg-cyan-400/80 border border-slate-900 shadow-xs cursor-ew-resize hover:scale-125 transition-transform"
              title="Ridimensiona Bordo Destro"
            />
          </>
        )}
      </div>

      {/* 3. Floating Quick Calibration Toolbar (Visible in calibration mode) */}
      {isCalibrating && (
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 bg-slate-900/95 border border-cyan-500/50 rounded-xl px-2.5 py-1.5 shadow-2xl flex items-center gap-1.5 backdrop-blur-md z-20 pointer-events-auto">
          <span className="text-[11px] font-bold text-cyan-300 flex items-center gap-1 mr-1">
            <Move className="w-3.5 h-3.5" />
            <span>ROI</span>
          </span>

          <button
            onClick={onCenterRoi}
            className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium flex items-center gap-1 transition-all cursor-pointer border border-slate-700"
            title={t("scanner.centerRoi")}
          >
            <Crosshair className="w-3 h-3 text-cyan-400" />
            <span>{t("scanner.centerRoi")}</span>
          </button>

          <button
            onClick={onResetRoi}
            className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium flex items-center gap-1 transition-all cursor-pointer border border-slate-700"
            title={t("scanner.resetRoi")}
          >
            <RotateCcw className="w-3 h-3 text-amber-400" />
            <span>{t("scanner.resetRoi")}</span>
          </button>

          {onFullFrameRoi && (
            <button
              onClick={onFullFrameRoi}
              className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium flex items-center gap-1 transition-all cursor-pointer border border-slate-700"
              title={t("scanner.fullFrameRoi")}
            >
              <Maximize2 className="w-3 h-3 text-indigo-400" />
              <span>{t("scanner.fullFrameRoi")}</span>
            </button>
          )}

          {onToggleDarkMask && (
            <button
              onClick={onToggleDarkMask}
              className={`p-1.5 rounded-lg text-xs transition-all cursor-pointer border ${
                showDarkMask
                  ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/50"
                  : "bg-slate-800 hover:bg-slate-700 text-slate-400 border-slate-700"
              }`}
              title={t("scanner.toggleMask")}
            >
              {showDarkMask ? (
                <Eye className="w-3.5 h-3.5" />
              ) : (
                <EyeOff className="w-3.5 h-3.5" />
              )}
            </button>
          )}

          <div className="h-4 w-px bg-slate-700 mx-0.5" />

          <button
            onClick={onSaveCalibration}
            className="px-2.5 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-bold flex items-center gap-1 transition-all shadow-md shadow-cyan-600/30 cursor-pointer"
            title={t("scanner.saveCalibration")}
          >
            <Save className="w-3 h-3" />
            <span>{t("scanner.saveCalibration")}</span>
          </button>
        </div>
      )}
    </div>
  );
};
