import {
  memo,
  useRef,
  useState,
  useCallback,
  useMemo,
  type MouseEvent as ReactMouseEvent,
  type DragEvent as ReactDragEvent,
} from "react";
import { Heart, BookOpen, Skull, Ban, Crown, Layers, Shield } from "lucide-react";
import { safeDuelImage, scryfallNamedFallback } from "../artwork";
import { CompactCard } from "./CompactCard";
import type {
  CardVisualPosition,
  CompactCardData,
  PlayerSectorData,
} from "./table2dTypes";

interface PlayerFieldProps {
  sector: PlayerSectorData;
  cameraZoom?: number;
  visualPositions?: Record<string, CardVisualPosition>;
  onMoveCardVisual?: (cardId: string, x: number, y: number) => void;
  onDropHandCard?: (cardId: string, x: number, y: number) => void;
  onCardDoubleClick?: (card: CompactCardData) => void;
  locked?: boolean;
  dragOverZone?: string | null;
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
  onSectorClick?: () => void;
}

function classifyCardRow(card: CompactCardData): "creature" | "support" | "land" {
  const typeLine = (card.typeLine || card.rawCard?.info.type_line || "").toLowerCase();
  if (typeLine.includes("land") || typeLine.includes("terra")) {
    return "land";
  }
  if (
    typeLine.includes("creature") ||
    typeLine.includes("creatura") ||
    (card.power !== undefined && card.power !== null && card.power !== "")
  ) {
    return "creature";
  }
  return "support";
}

function computeDefaultCardPos(
  card: CompactCardData,
  rowIndex: number,
  zOrder: number
): { x: number; y: number; zIndex?: number } {
  const rowType = classifyCardRow(card);

  if (rowType === "land") {
    const col = rowIndex % 7;
    const row = Math.floor(rowIndex / 7);
    return { x: 16 + col * 102, y: 274 + row * 24, zIndex: 10 + zOrder };
  }
  if (rowType === "creature") {
    const col = rowIndex % 6;
    const row = Math.floor(rowIndex / 6);
    return { x: 16 + col * 112, y: 10 + row * 24, zIndex: 10 + zOrder };
  }
  // Support (Artifacts, Enchantments, Planeswalkers)
  const col = rowIndex % 6;
  const row = Math.floor(rowIndex / 6);
  return { x: 16 + col * 106, y: 142 + row * 24, zIndex: 10 + zOrder };
}

export const PlayerField = memo(function PlayerField({
  sector,
  cameraZoom = 1.0,
  visualPositions = {},
  onMoveCardVisual,
  onDropHandCard,
  onCardDoubleClick,
  locked = false,
  dragOverZone,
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
  onSectorClick,
}: PlayerFieldProps) {
  const {
    quadrant,
    player,
    isLocal,
    isActive,
    theme,
    commanderCard,
    creatures,
    support,
    lands,
    battlefieldCards,
  } = sector;

  const canvasRef = useRef<HTMLDivElement>(null);
  const isFlankRight = quadrant === "top-right" || quadrant === "bottom-right";
  const isAttackTarget = dragOverZone === `attack-${player.id}`;
  const isBattlefieldDragOver =
    dragOverZone === "battlefield-canvas" ||
    dragOverZone === "combat" ||
    dragOverZone === "support" ||
    dragOverZone === "lands";

  // Aggregate all permanents on the battlefield for this player
  const allCards: CompactCardData[] = useMemo(() => {
    if (battlefieldCards && battlefieldCards.length > 0) {
      return battlefieldCards;
    }
    return [...creatures, ...support, ...lands];
  }, [battlefieldCards, creatures, support, lands]);

  // Compute per-row index so creatures, support, and lands each start cleanly from column 0
  const cardRowIndices = useMemo(() => {
    const counts = { creature: 0, support: 0, land: 0 };
    const map: Record<string, number> = {};
    for (const c of allCards) {
      const r = classifyCardRow(c);
      map[c.id] = counts[r];
      counts[r] += 1;
    }
    return map;
  }, [allCards]);

  // Live drag state for freeform card movement
  const [liveCardDrag, setLiveCardDrag] = useState<{
    cardId: string;
    x: number;
    y: number;
  } | null>(null);

  const getCardPos = useCallback(
    (card: CompactCardData, index: number) => {
      if (liveCardDrag?.cardId === card.id) {
        return { x: liveCardDrag.x, y: liveCardDrag.y, zIndex: 9999 };
      }
      const saved = visualPositions[card.id];
      if (saved) return saved;
      const rowIndex = cardRowIndices[card.id] ?? index;
      return computeDefaultCardPos(card, rowIndex, index);
    },
    [visualPositions, liveCardDrag, cardRowIndices]
  );

  // Freeform card drag handler (pure visual relocation — no rules/zone actions)
  const handleCardMouseDown = useCallback(
    (card: CompactCardData, index: number, e: ReactMouseEvent<HTMLDivElement>) => {
      if (e.button !== 0 || !isLocal || locked) return;
      e.stopPropagation(); // Prevent table viewport pan

      const startMouseX = e.clientX;
      const startMouseY = e.clientY;
      const initialPos = getCardPos(card, index);
      const startCardX = initialPos.x;
      const startCardY = initialPos.y;

      let hasMoved = false;
      const zoom = cameraZoom || 1.0;

      const onMouseMove = (moveEv: MouseEvent) => {
        const dx = (moveEv.clientX - startMouseX) / zoom;
        const dy = (moveEv.clientY - startMouseY) / zoom;

        if (!hasMoved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
          hasMoved = true;
        }

        if (hasMoved) {
          const canvasEl = canvasRef.current;
          const maxW = canvasEl ? canvasEl.clientWidth - 86 : 850;
          const maxH = canvasEl ? canvasEl.clientHeight - 110 : 520;
          const nextX = Math.round(Math.max(10, Math.min(maxW, startCardX + dx)));
          const nextY = Math.round(Math.max(10, Math.min(maxH, startCardY + dy)));
          setLiveCardDrag({ cardId: card.id, x: nextX, y: nextY });
        }
      };

      const onMouseUp = (upEv: MouseEvent) => {
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);

        if (hasMoved) {
          const dx = (upEv.clientX - startMouseX) / zoom;
          const dy = (upEv.clientY - startMouseY) / zoom;
          const canvasEl = canvasRef.current;
          const maxW = canvasEl ? canvasEl.clientWidth - 86 : 850;
          const maxH = canvasEl ? canvasEl.clientHeight - 110 : 520;
          const finalX = Math.round(Math.max(10, Math.min(maxW, startCardX + dx)));
          const finalY = Math.round(Math.max(10, Math.min(maxH, startCardY + dy)));
          setLiveCardDrag(null);
          onMoveCardVisual?.(card.id, finalX, finalY);
        } else {
          setLiveCardDrag(null);
          onCardClick?.(card, e);
        }
      };

      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    },
    [isLocal, locked, cameraZoom, getCardPos, onMoveCardVisual, onCardClick]
  );

  // Drag over battlefield canvas from hand
  const handleCanvasDragOver = useCallback(
    (e: ReactDragEvent<HTMLDivElement>) => {
      if (!isLocal || locked) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      onDragOver?.(e, "battlefield-canvas");
    },
    [isLocal, locked, onDragOver]
  );

  // Drop card from hand onto battlefield canvas
  const handleCanvasDrop = useCallback(
    (e: ReactDragEvent<HTMLDivElement>) => {
      if (!isLocal || locked) return;
      e.preventDefault();
      e.stopPropagation();

      const canvasEl = canvasRef.current;
      const zoom = cameraZoom || 1.0;
      let dropX = 120;
      let dropY = 120;

      if (canvasEl) {
        const rect = canvasEl.getBoundingClientRect();
        dropX = Math.round(
          Math.max(10, Math.min(canvasEl.clientWidth - 86, (e.clientX - rect.left) / zoom))
        );
        dropY = Math.round(
          Math.max(10, Math.min(canvasEl.clientHeight - 110, (e.clientY - rect.top) / zoom))
        );
      }

      let cardId = "";
      try {
        const rawData =
          e.dataTransfer.getData("application/x-manateca-card-ids") ||
          e.dataTransfer.getData("text/plain");
        if (rawData) {
          const parsed = JSON.parse(rawData);
          cardId = Array.isArray(parsed) ? parsed[0] : parsed;
        }
      } catch {
        /* fallback */
      }

      if (cardId && onDropHandCard) {
        onDropHandCard(cardId, dropX, dropY);
      } else {
        onDrop?.(e, "battlefield-canvas");
      }
    },
    [isLocal, locked, cameraZoom, onDropHandCard, onDrop]
  );

  return (
    <section
      className={`c2d-player-sector c2d-sector-${quadrant} ${
        isActive ? "c2d-sector-active" : ""
      } ${isLocal ? "c2d-sector-local" : ""} ${
        isAttackTarget ? "c2d-sector-attack-target" : ""
      }`}
      data-player-id={player.id}
      id={`player-sector-${player.id}`}
      style={{
        borderColor: isAttackTarget ? "#ef4444" : theme.borderColor,
        boxShadow: isAttackTarget
          ? "0 0 32px rgba(239, 68, 68, 0.7)"
          : isActive
          ? `0 0 24px ${theme.glowColor}`
          : "0 4px 16px rgba(0, 0, 0, 0.4)",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onSectorClick?.();
      }}
      onDragOver={(e) => {
        if (!isLocal) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          onDragOver?.(e, `attack-${player.id}`);
        }
      }}
      onDrop={(e) => {
        if (!isLocal) {
          e.preventDefault();
          e.stopPropagation();
          onDrop?.(e, `attack-${player.id}`);
        }
      }}
    >
      {/* Sector Header */}
      <header
        className={`c2d-sector-header ${!isLocal ? "cursor-pointer" : ""}`}
        data-player-id={player.id}
        style={{ borderColor: theme.headerBorder, background: theme.accentBg }}
        onClick={() => {
          if (!isLocal) {
            onSectorClick?.();
          }
        }}
        title={!isLocal ? `Clicca per inquadrare il campo di ${player.name}` : undefined}
      >
        {/* Left: Avatar & Name */}
        <div className="flex items-center gap-2">
          <div
            className="c2d-sector-avatar"
            style={{ borderColor: theme.primaryColor, color: theme.primaryColor }}
          >
            {isLocal ? <Crown size={15} /> : <Shield size={14} />}
          </div>
          <span className="c2d-sector-player-name">{player.name}</span>
        </div>

        {/* Center: Heart Life Badge */}
        <div className="c2d-life-heart-badge" title={`Punti vita: ${player.life}`}>
          <Heart
            size={28}
            className="c2d-life-heart-svg"
            fill={theme.primaryColor}
            stroke={theme.primaryColor}
          />
          <span className="c2d-life-number">{player.life}</span>
        </div>

        {/* Right: Quick Zone Access Pills, Mana Indicators & Hand Count */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onOpenGraveyard?.(player.id);
            }}
            className="c2d-header-zone-pill"
            title={`Apri Cimitero di ${player.name} (${sector.graveyardCount} carte)`}
            aria-label={`Apri Cimitero di ${player.name}`}
          >
            <Skull size={12} className="text-rose-400" />
            <span>{sector.graveyardCount}</span>
          </button>

          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onOpenExile?.(player.id);
            }}
            className="c2d-header-zone-pill"
            title={`Apri Esilio di ${player.name} (${sector.exileCount} carte)`}
            aria-label={`Apri Esilio di ${player.name}`}
          >
            <Ban size={12} className="text-sky-400" />
            <span>{sector.exileCount}</span>
          </button>

          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onOpenLibrary?.(player.id);
            }}
            className="c2d-header-zone-pill"
            title={`Grimorio di ${player.name} (${sector.libraryCount} carte)`}
            aria-label={`Apri Grimorio di ${player.name}`}
          >
            <BookOpen size={12} className="text-amber-300" />
            <span>{sector.libraryCount}</span>
          </button>

          <div className="c2d-hand-count-pill" title={`${player.hand_count} carte in mano`}>
            <Layers size={13} className="text-amber-200" />
            <span className="text-xs font-bold text-amber-100">{player.hand_count}</span>
          </div>
        </div>
      </header>

      {/* Sector Body: Flank Dock + Freeform Canvas */}
      <div className={`c2d-sector-body ${isFlankRight ? "c2d-body-flank-right" : ""}`}>
        {/* Flank Dock (Commander, Library, Graveyard, Exile) */}
        <aside className="c2d-flank-dock" aria-label="Zone del giocatore">
          {/* Zona di Comando */}
          <div
            role="button"
            tabIndex={0}
            className={`c2d-dock-entry c2d-dock-command ${
              dragOverZone === `command-${player.id}` ? "c2d-dock-drag-over" : ""
            }`}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              if (commanderCard) {
                onCardClick?.(commanderCard, e);
              }
              onOpenCommander?.(player.id);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                onOpenCommander?.(player.id);
              }
            }}
            onDragOver={(e) => {
              if (isLocal) {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                onDragOver?.(e, `command-${player.id}`);
              }
            }}
            onDrop={(e) => {
              if (isLocal) {
                e.preventDefault();
                e.stopPropagation();
                onDrop?.(e, `command-${player.id}`);
              }
            }}
            title="Zona di Comando (Fai clic per ispezionare o trascina qui il comandante)"
          >
            <div className="c2d-dock-label">Zona di Comando</div>
            <div className="c2d-dock-thumb">
              {commanderCard ? (
                <img
                  src={safeDuelImage(commanderCard.imageUrl ?? undefined) || (scryfallNamedFallback(commanderCard.name) ?? undefined)}
                  alt={commanderCard.name}
                  className="c2d-dock-thumb-img"
                  crossOrigin="anonymous"
                  onError={(e) => {
                    const el = e.currentTarget as HTMLImageElement;
                    const fallback = scryfallNamedFallback(commanderCard.name);
                    if (fallback && el.src !== fallback) {
                      el.src = fallback;
                    }
                  }}
                />
              ) : (
                <Crown size={16} className="text-amber-400 opacity-70" />
              )}
            </div>
          </div>

          {/* Grimorio */}
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onOpenLibrary?.(player.id);
            }}
            className="c2d-dock-item"
            title={`Grimorio (${sector.libraryCount} carte)`}
            aria-label="Apri Grimorio"
          >
            <BookOpen size={14} className="text-amber-300 shrink-0" />
            <div className="flex flex-col text-left leading-tight">
              <span className="c2d-dock-item-name">Grimorio</span>
              <span className="c2d-dock-item-count">({sector.libraryCount})</span>
            </div>
          </button>

          {/* Cimitero */}
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onOpenGraveyard?.(player.id);
            }}
            onDragOver={(e) => {
              if (isLocal) {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                onDragOver?.(e, "graveyard");
              }
            }}
            onDrop={(e) => {
              if (isLocal) {
                e.preventDefault();
                e.stopPropagation();
                onDrop?.(e, "graveyard");
              }
            }}
            className={`c2d-dock-item ${
              sector.graveyardCount > 0 ? "c2d-dock-item-populated" : ""
            } ${dragOverZone === "graveyard" ? "c2d-dock-drag-over" : ""}`}
            title={`Cimitero (${sector.graveyardCount} carte). Fai clic per aprire o trascina qui una carta.`}
            aria-label="Apri Cimitero"
          >
            <Skull size={14} className="text-rose-400 shrink-0" />
            <div className="flex flex-col text-left leading-tight">
              <span className="c2d-dock-item-name">Cimitero</span>
              <span className="c2d-dock-item-count">({sector.graveyardCount})</span>
            </div>
          </button>

          {/* Esilio */}
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onOpenExile?.(player.id);
            }}
            onDragOver={(e) => {
              if (isLocal) {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                onDragOver?.(e, "exile");
              }
            }}
            onDrop={(e) => {
              if (isLocal) {
                e.preventDefault();
                e.stopPropagation();
                onDrop?.(e, "exile");
              }
            }}
            className={`c2d-dock-item ${
              sector.exileCount > 0 ? "c2d-dock-item-populated" : ""
            } ${dragOverZone === "exile" ? "c2d-dock-drag-over" : ""}`}
            title={`Esilio (${sector.exileCount} carte). Fai clic per aprire o trascina qui una carta.`}
            aria-label="Apri Esilio"
          >
            <Ban size={14} className="text-sky-400 shrink-0" />
            <div className="flex flex-col text-left leading-tight">
              <span className="c2d-dock-item-name">Esilio</span>
              <span className="c2d-dock-item-count">({sector.exileCount})</span>
            </div>
          </button>
        </aside>

        {/* Freeform Battlefield Canvas (Tabletop Simulator style) */}
        <div
          ref={canvasRef}
          className={`c2d-battlefield-canvas ${
            isBattlefieldDragOver && isLocal ? "c2d-canvas-drop-target" : ""
          }`}
          onDragOver={handleCanvasDragOver}
          onDrop={handleCanvasDrop}
        >
          {/* Subtle decorative playmat guide lines */}
          <div className="c2d-canvas-playmat-guide c2d-canvas-guide-combat" />
          <span className="c2d-canvas-guide-label c2d-guide-label-combat">Linea d'attacco</span>

          <div className="c2d-canvas-playmat-guide c2d-canvas-guide-lands" />
          <span className="c2d-canvas-guide-label c2d-guide-label-support">Supporto</span>
          <span className="c2d-canvas-guide-label c2d-guide-label-lands">Terre e fonti di mana</span>

          {/* Freeform Permanents */}
          {allCards.map((card, index) => {
            const pos = getCardPos(card, index);
            const isDraggingThis = liveCardDrag?.cardId === card.id;

            return (
              <div
                key={card.id}
                className={`c2d-freeform-card-wrapper ${
                  isDraggingThis ? "c2d-freeform-card-dragging" : ""
                }`}
                style={{
                  transform: `translate3d(${pos.x}px, ${pos.y}px, 0px)`,
                  zIndex: pos.zIndex ?? 10,
                }}
                onMouseDown={(e) => handleCardMouseDown(card, index, e)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onCardDoubleClick?.(card);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onCardContextMenu?.(card, e);
                }}
              >
                <CompactCard
                  card={card}
                  isAttacking={card.attacking}
                  isBlocking={card.blocking}
                  isSelected={card.highlighted}
                  isLocalControlled={isLocal}
                  locked={locked}
                  onHover={onCardHover}
                  onDragStart={onCardDragStart}
                  onDragEnd={onCardDragEnd}
                />
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
});
