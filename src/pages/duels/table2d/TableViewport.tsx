import {
  memo,
  useRef,
  useState,
  useEffect,
  useCallback,
  type MouseEvent as ReactMouseEvent,
  type DragEvent as ReactDragEvent,
} from "react";
import { Crown } from "lucide-react";
import { PlayerField } from "./PlayerField";
import type { CameraState, CardVisualPosition, CompactCardData, PlayerSectorData, SectorQuadrant } from "./table2dTypes";

interface TableViewportProps {
  sectors: PlayerSectorData[];
  camera: CameraState;
  visualPositions?: Record<string, CardVisualPosition>;
  onMoveCardVisual?: (cardId: string, x: number, y: number) => void;
  onDropHandCard?: (cardId: string, x: number, y: number) => void;
  onCardDoubleClick?: (card: CompactCardData) => void;
  onCameraChange: (newCamera: CameraState) => void;
  isPanActive: boolean;
  isTransitioning?: boolean;
  locked?: boolean;
  dragOverZone?: string | null;
  onFocusQuadrant?: (quadrant: SectorQuadrant) => void;
  onCardHover?: (card: CompactCardData | null, e?: ReactMouseEvent) => void;
  onCardClick?: (card: CompactCardData, e: ReactMouseEvent) => void;
  onCardContextMenu?: (card: CompactCardData, e: ReactMouseEvent) => void;
  onCardDragStart?: (card: CompactCardData, e: ReactDragEvent<HTMLElement>) => void;
  onCardDragEnd?: () => void;
  onDragOver?: (e: ReactDragEvent<HTMLElement>, zoneKey: string) => void;
  onDrop?: (e: ReactDragEvent<HTMLElement>, zoneKey: string) => void;
  onOpenCommander?: (playerId: string) => void;
  onOpenLibrary?: (playerId: string) => void;
  onOpenGraveyard?: (playerId: string) => void;
  onOpenExile?: (playerId: string) => void;
}

export const TableViewport = memo(function TableViewport({
  sectors,
  camera,
  visualPositions = {},
  onMoveCardVisual,
  onDropHandCard,
  onCardDoubleClick,
  onCameraChange,
  isPanActive,
  isTransitioning = false,
  locked = false,
  dragOverZone,
  onFocusQuadrant,
  onCardHover,
  onCardClick,
  onCardContextMenu,
  onCardDragStart,
  onCardDragEnd,
  onDragOver,
  onDrop,
  onOpenCommander,
  onOpenLibrary,
  onOpenGraveyard,
  onOpenExile,
}: TableViewportProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef(camera);
  const onCameraChangeRef = useRef(onCameraChange);
  cameraRef.current = camera;
  onCameraChangeRef.current = onCameraChange;
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; camX: number; camY: number }>({
    x: 0,
    y: 0,
    camX: 0,
    camY: 0,
  });

  // Mouse wheel zoom centered on cursor (range 0.35 - 2.0).
  // Registered natively with { passive: false } because React attaches root
  // `wheel` listeners passively, which makes e.preventDefault() ineffective.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handler = (e: WheelEvent) => {
      e.preventDefault();
      const zoomFactor = e.deltaY < 0 ? 1.08 : 0.92;
      const cam = cameraRef.current;
      const nextZoom =
        Math.round(Math.min(1.65, Math.max(0.45, cam.zoom * zoomFactor)) * 100) / 100;
      if (nextZoom === cam.zoom) return;

      const rect = el.getBoundingClientRect();
      const cursorX = e.clientX - (rect.left + rect.width / 2) - cam.x;
      const cursorY = e.clientY - (rect.top + rect.height / 2) - cam.y;
      const scaleRatio = nextZoom / cam.zoom;

      const nextX = Math.round(cam.x - cursorX * (scaleRatio - 1));
      const nextY = Math.round(cam.y - cursorY * (scaleRatio - 1));

      onCameraChangeRef.current({
        x: nextX,
        y: nextY,
        zoom: nextZoom,
      });
    };
    el.addEventListener("wheel", handler, { passive: false });
    return () => el.removeEventListener("wheel", handler);
  }, []);

  // Mouse down for pan:
  // - Middle mouse button (button 1) always pans
  // - Alt + Left click always pans
  // - Pan mode toggle always pans
  // - Left click (button 0) on any empty area of the board/background/sector pans
  // - Clicking interactive items (cards, buttons, inputs, links, dock actions) DOES NOT pan
  const handleMouseDown = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      const isCard = Boolean(target?.closest(".c2d-compact-card, [data-card-id]"));
      const isInteractive = Boolean(
        target?.closest(
          "button, a, input, select, textarea, .c2d-dock-entry, .c2d-dock-item, .c2d-panel, .c2d-context-menu"
        )
      );

      // Card dragging and action buttons have absolute priority over pan
      if ((isCard || isInteractive) && e.button === 0 && !isPanActive && !e.altKey) {
        return;
      }

      if (e.button === 1 || isPanActive || e.altKey || e.button === 0) {
        e.preventDefault();
        setIsDragging(true);
        dragStartRef.current = {
          x: e.clientX,
          y: e.clientY,
          camX: cameraRef.current.x,
          camY: cameraRef.current.y,
        };
      }
    },
    [isPanActive]
  );

  // Global window listeners for drag move & up to guarantee buttery smooth tracking with rAF throttle
  useEffect(() => {
    if (!isDragging) return;

    let rafId: number | null = null;
    let latestEvent: MouseEvent | null = null;

    const updateCamera = () => {
      rafId = null;
      if (!latestEvent) return;
      const e = latestEvent;
      const dx = e.clientX - dragStartRef.current.x;
      const dy = e.clientY - dragStartRef.current.y;

      const cam = cameraRef.current;
      // Generous clamp allowing free exploration across entire virtual board at any zoom
      const maxOffsetX = Math.max(3000, 1200 * cam.zoom + 1600);
      const maxOffsetY = Math.max(2200, 800 * cam.zoom + 1400);
      const newX = Math.min(maxOffsetX, Math.max(-maxOffsetX, dragStartRef.current.camX + dx));
      const newY = Math.min(maxOffsetY, Math.max(-maxOffsetY, dragStartRef.current.camY + dy));

      onCameraChangeRef.current({
        ...cam,
        x: Math.round(newX),
        y: Math.round(newY),
      });
    };

    const onPointerMove = (e: MouseEvent) => {
      latestEvent = e;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(updateCamera);
      }
    };

    const onPointerUp = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
        updateCamera();
      }
      setIsDragging(false);
    };

    window.addEventListener("mousemove", onPointerMove, { passive: true });
    window.addEventListener("mouseup", onPointerUp);
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener("mousemove", onPointerMove);
      window.removeEventListener("mouseup", onPointerUp);
    };
  }, [isDragging]);

  // Map sectors into quadrants
  const is1v1 = sectors.length === 2;
  const is3Player = sectors.length === 3;
  const topLeftSector = sectors.find((s) => s.quadrant === "top-left");
  const topRightSector = sectors.find((s) => s.quadrant === "top-right");
  const bottomLeftSector = sectors.find((s) => s.quadrant === "bottom-left");
  const bottomRightSector = sectors.find((s) => s.quadrant === "bottom-right");

  return (
    <div
      ref={containerRef}
      className={`c2d-viewport ${
        isDragging
          ? "c2d-cursor-grabbing"
          : isPanActive
          ? "c2d-cursor-grab"
          : ""
      }`}
      onMouseDown={handleMouseDown}
    >
      {/* 2D Camera Transformed Container */}
      <div
        className={`c2d-board-transform ${isDragging ? "c2d-board-dragging" : ""} ${
          isTransitioning ? "c2d-board-transitioning" : ""
        }`}
        style={{
          transform: `translate3d(${camera.x}px, ${camera.y}px, 0px) scale(${camera.zoom})`,
          transition: isDragging
            ? "none"
            : isTransitioning
            ? "transform 0.25s cubic-bezier(0.16, 1, 0.3, 1)"
            : undefined,
        }}
      >
        {/* Fantasy Wood Texture Table Board */}
        <div className="c2d-table-board">
          {/* 4 Quadrants, 3-Player Asymmetric Grid, or 2 Rows Grid */}
          <div
            className={`c2d-sectors-grid ${
              is1v1 ? "c2d-grid-1v1" : is3Player ? "c2d-grid-3p" : ""
            }`}
          >
            {/* Top-Left Sector */}
            {topLeftSector && (
              <PlayerField
                sector={topLeftSector}
                cameraZoom={camera.zoom}
                visualPositions={visualPositions}
                onMoveCardVisual={onMoveCardVisual}
                onDropHandCard={onDropHandCard}
                onCardDoubleClick={onCardDoubleClick}
                locked={locked}
                dragOverZone={dragOverZone}
                onSectorClick={() => onFocusQuadrant?.("top-left")}
                onCardHover={onCardHover}
                onCardClick={onCardClick}
                onCardContextMenu={onCardContextMenu}
                onCardDragStart={onCardDragStart}
                onCardDragEnd={onCardDragEnd}
                onDragOver={onDragOver}
                onDrop={onDrop}
                onOpenCommander={onOpenCommander}
                onOpenLibrary={onOpenLibrary}
                onOpenGraveyard={onOpenGraveyard}
                onOpenExile={onOpenExile}
              />
            )}

            {/* Top-Right Sector */}
            {topRightSector && (
              <PlayerField
                sector={topRightSector}
                cameraZoom={camera.zoom}
                visualPositions={visualPositions}
                onMoveCardVisual={onMoveCardVisual}
                onDropHandCard={onDropHandCard}
                onCardDoubleClick={onCardDoubleClick}
                locked={locked}
                dragOverZone={dragOverZone}
                onSectorClick={() => onFocusQuadrant?.("top-right")}
                onCardHover={onCardHover}
                onCardClick={onCardClick}
                onCardContextMenu={onCardContextMenu}
                onCardDragStart={onCardDragStart}
                onCardDragEnd={onCardDragEnd}
                onDragOver={onDragOver}
                onDrop={onDrop}
                onOpenCommander={onOpenCommander}
                onOpenLibrary={onOpenLibrary}
                onOpenGraveyard={onOpenGraveyard}
                onOpenExile={onOpenExile}
              />
            )}

            {/* Bottom-Left Sector (Local Player) */}
            {bottomLeftSector && (
              <PlayerField
                sector={bottomLeftSector}
                cameraZoom={camera.zoom}
                visualPositions={visualPositions}
                onMoveCardVisual={onMoveCardVisual}
                onDropHandCard={onDropHandCard}
                onCardDoubleClick={onCardDoubleClick}
                locked={locked}
                dragOverZone={dragOverZone}
                onSectorClick={() => onFocusQuadrant?.("bottom-left")}
                onCardHover={onCardHover}
                onCardClick={onCardClick}
                onCardContextMenu={onCardContextMenu}
                onCardDragStart={onCardDragStart}
                onCardDragEnd={onCardDragEnd}
                onDragOver={onDragOver}
                onDrop={onDrop}
                onOpenCommander={onOpenCommander}
                onOpenLibrary={onOpenLibrary}
                onOpenGraveyard={onOpenGraveyard}
                onOpenExile={onOpenExile}
              />
            )}

            {/* Bottom-Right Sector */}
            {bottomRightSector && (
              <PlayerField
                sector={bottomRightSector}
                cameraZoom={camera.zoom}
                visualPositions={visualPositions}
                onMoveCardVisual={onMoveCardVisual}
                onDropHandCard={onDropHandCard}
                onCardDoubleClick={onCardDoubleClick}
                locked={locked}
                dragOverZone={dragOverZone}
                onSectorClick={() => onFocusQuadrant?.("bottom-right")}
                onCardHover={onCardHover}
                onCardClick={onCardClick}
                onCardContextMenu={onCardContextMenu}
                onCardDragStart={onCardDragStart}
                onCardDragEnd={onCardDragEnd}
                onDragOver={onDragOver}
                onDrop={onDrop}
                onOpenCommander={onOpenCommander}
                onOpenLibrary={onOpenLibrary}
                onOpenGraveyard={onOpenGraveyard}
                onOpenExile={onOpenExile}
              />
            )}
          </div>

          {/* Central Nexus (Resized to compact, non-intrusive crest) */}
          <div className="c2d-central-nexus" title="Nexus del Tavolo Commander">
            <div className="c2d-nexus-diamond">
              <div className="c2d-nexus-life c2d-nexus-top" style={{ color: topLeftSector?.theme.primaryColor || "#eab308" }}>
                <span>{topLeftSector?.player.life ?? 40}</span>
              </div>
              <div className="c2d-nexus-life c2d-nexus-right" style={{ color: topRightSector?.theme.primaryColor || "#38bdf8" }}>
                <span>{topRightSector?.player.life ?? 40}</span>
              </div>
              <div className="c2d-nexus-life c2d-nexus-bottom" style={{ color: bottomLeftSector?.theme.primaryColor || "#ef4444" }}>
                <span>{bottomLeftSector?.player.life ?? 40}</span>
              </div>
              <div className="c2d-nexus-life c2d-nexus-left" style={{ color: bottomRightSector?.theme.primaryColor || "#cbd5e1" }}>
                <span>{bottomRightSector?.player.life ?? 40}</span>
              </div>

              <div className="c2d-nexus-center-emblem">
                <Crown size={12} className="text-amber-400 fill-amber-400/40" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
