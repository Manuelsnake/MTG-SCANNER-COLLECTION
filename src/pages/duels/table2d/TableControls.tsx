import { memo, useState } from "react";
import { LayoutGrid, ZoomIn, ZoomOut, Move, Maximize2, Crosshair, ChevronDown, ChevronRight } from "lucide-react";
import type { SectorQuadrant } from "./table2dTypes";

interface TableControlsProps {
  zoom: number;
  onZoomChange: (newZoom: number) => void;
  onFitTable: () => void;
  onFocusLocal: () => void;
  onResetView: () => void;
  onFocusQuadrant: (quadrant: SectorQuadrant) => void;
  isPanActive: boolean;
  onTogglePan: () => void;
  activeQuadrant?: SectorQuadrant | null;
  is1v1?: boolean;
  tr?: (itStr: string, enStr: string) => string;
}

export const TableControls = memo(function TableControls({
  zoom,
  onZoomChange,
  onFitTable,
  onFocusLocal,
  onResetView: _onResetView,
  onFocusQuadrant,
  isPanActive,
  onTogglePan,
  activeQuadrant,
  is1v1 = false,
  tr = (itStr: string) => itStr,
}: TableControlsProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const zoomPercent = Math.round(zoom * 100);

  return (
    <aside
      className={`c2d-panel c2d-panel-controls ${isCollapsed ? "c2d-panel-collapsed" : ""}`}
      aria-label="Controlli vista tavolo"
    >
      <div
        className="c2d-panel-header cursor-pointer select-none"
        onClick={() => setIsCollapsed((prev) => !prev)}
        title={isCollapsed ? "Espandi controlli" : "Comprimi controlli"}
      >
        <div className="flex items-center gap-2">
          <LayoutGrid size={15} className="text-amber-400" />
          <span className="c2d-panel-title">{tr("Vista Tavolo", "Table View")}</span>
          {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
        </div>
        <span className="text-[11px] font-semibold text-amber-200/80">{zoomPercent}%</span>
      </div>

      {!isCollapsed && (
        <div className="c2d-controls-body">
          {/* Mini-Map */}
          <div className="c2d-minimap-container" title={tr("Clicca su un settore per ingrandire il campo", "Click a sector to focus")}>
            {is1v1 ? (
              <div className="c2d-minimap-1v1">
                {/* Top Half: Opponent */}
                <button
                  onClick={() => onFocusQuadrant("top-left")}
                  className={`c2d-minimap-half c2d-mm-gold ${activeQuadrant === "top-left" ? "c2d-mm-active" : ""}`}
                  title={tr("Campo Avversario (Metà Superiore)", "Opponent Field (Top Half)")}
                  aria-label="Ingrandisci campo avversario"
                >
                  <span className="text-[10px] font-bold text-amber-200">Avversario</span>
                </button>
                {/* Bottom Half: Local player */}
                <button
                  onClick={() => onFocusQuadrant("bottom-left")}
                  className={`c2d-minimap-half c2d-mm-red ${activeQuadrant === "bottom-left" ? "c2d-mm-active" : ""}`}
                  title={tr("Il Tuo Campo (Metà Inferiore)", "Your Field (Bottom Half)")}
                  aria-label="Ingrandisci il tuo campo"
                >
                  <span className="text-[10px] font-bold text-rose-200">Il Tuo Campo</span>
                </button>
              </div>
            ) : (
              <div className="c2d-minimap-grid">
                {/* Top-Left: Gold */}
                <button
                  onClick={() => onFocusQuadrant("top-left")}
                  className={`c2d-minimap-quadrant c2d-mm-gold ${activeQuadrant === "top-left" ? "c2d-mm-active" : ""}`}
                  title={tr("Avversario 1 (In alto a sinistra)", "Opponent 1 (Top Left)")}
                  aria-label="Ingrandisci settore in alto a sinistra"
                />
                {/* Top-Right: Blue */}
                <button
                  onClick={() => onFocusQuadrant("top-right")}
                  className={`c2d-minimap-quadrant c2d-mm-blue ${activeQuadrant === "top-right" ? "c2d-mm-active" : ""}`}
                  title={tr("Avversario 2 (In alto a destra)", "Opponent 2 (Top Right)")}
                  aria-label="Ingrandisci settore in alto a destra"
                />
                {/* Bottom-Left: Red (Local player) */}
                <button
                  onClick={() => onFocusQuadrant("bottom-left")}
                  className={`c2d-minimap-quadrant c2d-mm-red ${activeQuadrant === "bottom-left" ? "c2d-mm-active" : ""}`}
                  title={tr("Il Tuo Campo (In basso a sinistra)", "Your Field (Bottom Left)")}
                  aria-label="Ingrandisci il tuo campo"
                />
                {/* Bottom-Right: Slate */}
                <button
                  onClick={() => onFocusQuadrant("bottom-right")}
                  className={`c2d-minimap-quadrant c2d-mm-slate ${activeQuadrant === "bottom-right" ? "c2d-mm-active" : ""}`}
                  title={tr("Avversario 3 (In basso a destra)", "Opponent 3 (Bottom Right)")}
                  aria-label="Ingrandisci settore in basso a destra"
                />
              </div>
            )}
            {/* Mini-map center emblem */}
            <div className="c2d-minimap-center-pip" />
          </div>

          {/* View Presets */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={onFitTable}
              className={`c2d-control-action-btn ${!activeQuadrant ? "c2d-btn-active" : ""}`}
              title={tr("Adatta l'intero tavolo alla finestra (Panoramica)", "Fit whole table into view")}
            >
              <Maximize2 size={12} className="mr-1 text-amber-400 shrink-0" />
              <span>{is1v1 ? tr("Panoramica 1v1", "Overview 1v1") : tr("Panoramica 4P", "Overview 4P")}</span>
            </button>

            <button
              onClick={onFocusLocal}
              className={`c2d-control-action-btn ${activeQuadrant === "bottom-left" ? "c2d-btn-active" : ""}`}
              title={tr("Ingrandisci comodamente il tuo campo da gioco", "Focus your player field")}
            >
              <Crosshair size={12} className="mr-1 text-rose-400 shrink-0" />
              <span>{tr("Il tuo campo", "My Field")}</span>
            </button>
          </div>

          {/* Zoom Slider & Buttons */}
          <div className="c2d-zoom-section">
            <div className="c2d-zoom-label-row">
              <span className="c2d-zoom-label">{tr("Zoom campo", "Table Zoom")}</span>
              <span className="c2d-zoom-value">{zoomPercent}%</span>
            </div>

            <div className="c2d-zoom-slider-row">
              <button
                onClick={() => onZoomChange(Math.max(0.35, Math.round((zoom - 0.1) * 100) / 100))}
                className="c2d-zoom-btn"
                title={tr("Riduci zoom", "Zoom out")}
                aria-label="Riduci zoom"
              >
                <ZoomOut size={13} />
              </button>
              <input
                type="range"
                min={0.35}
                max={2.0}
                step={0.05}
                value={zoom}
                onChange={(e) => onZoomChange(parseFloat(e.target.value))}
                className="c2d-zoom-slider"
                aria-label="Livello di zoom"
              />
              <button
                onClick={() => onZoomChange(Math.min(2.0, Math.round((zoom + 0.1) * 100) / 100))}
                className="c2d-zoom-btn"
                title={tr("Aumenta zoom", "Zoom in")}
                aria-label="Aumenta zoom"
              >
                <ZoomIn size={13} />
              </button>
            </div>
          </div>

          {/* Pan Action Button */}
          <div className="c2d-controls-actions">
            <button
              onClick={onTogglePan}
              className={`c2d-control-action-btn ${isPanActive ? "c2d-btn-active" : ""}`}
              title={tr("Trascina lo sfondo del tavolo per spostare la visuale", "Pan table view")}
            >
              <Move size={13} className="mr-1.5 text-amber-400" />
              <span>{isPanActive ? tr("Pan Attivo", "Pan Active") : tr("Pan Libero", "Free Pan")}</span>
            </button>
          </div>
        </div>
      )}
    </aside>
  );
});
