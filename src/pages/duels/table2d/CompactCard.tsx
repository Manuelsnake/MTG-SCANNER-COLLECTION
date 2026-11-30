import { memo, useMemo, useState, useEffect, type MouseEvent as ReactMouseEvent, type DragEvent as ReactDragEvent } from "react";
import { Shield, Sparkles, Swords, Layers } from "lucide-react";
import { cardDragType } from "../duelGameplayHelpers";
import { safeDuelImage, scryfallNamedFallback } from "../artwork";
import type { CompactCardData } from "./table2dTypes";

interface CompactCardProps {
  card: CompactCardData;
  isAttacking?: boolean;
  isBlocking?: boolean;
  isSelected?: boolean;
  isTarget?: boolean;
  isLocalControlled?: boolean;
  locked?: boolean;
  onHover?: (card: CompactCardData | null, e?: ReactMouseEvent) => void;
  onClick?: (card: CompactCardData, e: ReactMouseEvent) => void;
  onContextMenu?: (card: CompactCardData, e: ReactMouseEvent) => void;
  onDragStart?: (card: CompactCardData, e: ReactDragEvent<HTMLElement>) => void;
  onDragEnd?: () => void;
  onDragOver?: (e: ReactDragEvent<HTMLElement>, targetKey: string) => void;
  onDrop?: (e: ReactDragEvent<HTMLElement>, targetKey: string) => void;
  isDragOver?: boolean;
}

export const CompactCard = memo(function CompactCard({
  card,
  isAttacking = false,
  isBlocking = false,
  isSelected = false,
  isTarget = false,
  isLocalControlled = true,
  locked = false,
  onHover,
  onClick,
  onContextMenu,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  isDragOver = false,
}: CompactCardProps) {
  const isCreature = Boolean(
    card.power || card.toughness || card.typeLine?.toLowerCase().includes("creature")
  );
  const isPlaneswalker = Boolean(
    card.loyalty || card.typeLine?.toLowerCase().includes("planeswalker")
  );
  const isLand = Boolean(card.typeLine?.toLowerCase().includes("land"));

  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [card.id, card.imageUrl, card.name]);

  const resolvedArt = useMemo(() => {
    if (imgError) return null;
    return safeDuelImage(card.imageUrl) || (card.name ? scryfallNamedFallback(card.name) : null);
  }, [card.imageUrl, card.name, imgError]);

  const ptString = useMemo(() => {
    if (
      card.power != null &&
      card.toughness != null &&
      card.power !== "null" &&
      card.toughness !== "null" &&
      String(card.power).trim() !== ""
    ) {
      return `${card.power}/${card.toughness}`;
    }
    return null;
  }, [card.power, card.toughness]);

  const counterTotal = useMemo(() => {
    if (!card.counters) return 0;
    return Object.values(card.counters).reduce((sum, val) => sum + val, 0);
  }, [card.counters]);

  const statusClass = useMemo(() => {
    if (isAttacking) return "c2d-card-attacking";
    if (isBlocking) return "c2d-card-blocking";
    if (isSelected || card.highlighted) return "c2d-card-selected";
    if (isTarget) return "c2d-card-target";
    if (isDragOver) return "c2d-card-drop-hover";
    return "";
  }, [isAttacking, isBlocking, isSelected, card.highlighted, isTarget, isDragOver]);

  return (
    <div
      className={`c2d-compact-card ${card.tapped ? "c2d-tapped" : ""} ${statusClass}`}
      data-card-id={card.id}
      id={card.id}
      draggable={isLocalControlled && !locked}
      onDragStart={(e) => {
        e.stopPropagation();
        try {
          e.dataTransfer.setData(cardDragType, JSON.stringify([card.id]));
          e.dataTransfer.setData("text/plain", JSON.stringify([card.id]));
          e.dataTransfer.effectAllowed = "move";
        } catch { /* WebView fallback */ }
        onDragStart?.(card, e);
      }}
      onDragEnd={() => onDragEnd?.()}
      onDragOver={(e) => {
        // Allow dropping onto an attacking creature to assign blocker
        if (isAttacking && !isLocalControlled) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          onDragOver?.(e, `block-${card.id}`);
        }
      }}
      onDrop={(e) => {
        if (isAttacking && !isLocalControlled) {
          e.preventDefault();
          e.stopPropagation();
          onDrop?.(e, `block-${card.id}`);
        }
      }}
      onMouseEnter={(e) => onHover?.(card, e)}
      onMouseLeave={() => onHover?.(null)}
      onClick={(e) => onClick?.(card, e)}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu?.(card, e);
      }}
      title={`${card.name}${ptString ? ` (${ptString})` : ""}`}
    >
      {/* Top Banner / Name */}
      <div className="c2d-card-name-banner">
        <span className="c2d-card-name-text">{card.name}</span>
      </div>

      {/* Artwork Container */}
      <div className="c2d-card-art-box">
        {resolvedArt ? (
          <img
            src={resolvedArt}
            alt={card.name}
            className="c2d-card-art-img"
            loading="lazy"
            crossOrigin="anonymous"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="c2d-card-art-fallback">
            <span className="c2d-fallback-icon">
              {isCreature ? "⚔️" : isPlaneswalker ? "🛡️" : isLand ? "🌲" : "📜"}
            </span>
            <span className="c2d-fallback-name">{card.name}</span>
          </div>
        )}
      </div>

      {/* Tapped Indicator Badge */}
      {card.tapped && (
        <div className="c2d-tapped-badge" title="Permanente TAPpato (CR 701.21)">
          <span style={{ fontSize: "9px", fontWeight: 900, lineHeight: 1 }}>⟳</span>
        </div>
      )}

      {/* Combat / Status Indicators */}
      {isAttacking && (
        <div className="c2d-badge-status c2d-badge-atk" title="Attaccante (CR 508)">
          <Swords size={11} />
        </div>
      )}
      {isBlocking && (
        <div className="c2d-badge-status c2d-badge-blk" title="Bloccante (CR 509)">
          <Shield size={11} />
        </div>
      )}

      {/* Stack multiplier (for grouped lands) */}
      {card.stackCount && card.stackCount > 1 && (
        <div className="c2d-badge-stack" title={`${card.stackCount} copie raggruppate`}>
          <Layers size={10} className="mr-0.5" />
          <span>x{card.stackCount}</span>
        </div>
      )}

      {/* Counters Pill */}
      {counterTotal > 0 && (
        <div className="c2d-badge-counter" title="Segnalini">
          <Sparkles size={10} className="mr-0.5" />
          <span>+{counterTotal}</span>
        </div>
      )}

      {/* Loyalty Badge (Planeswalkers) */}
      {isPlaneswalker && card.loyalty && (
        <div className="c2d-badge-loyalty" title={`Fedeltà: ${card.loyalty}`}>
          <Shield size={10} className="mr-0.5" />
          <span>{card.loyalty}</span>
        </div>
      )}

      {/* P/T Badge (Creatures) */}
      {ptString && (
        <div className="c2d-badge-pt" title={`Forza/Costituzione: ${ptString}`}>
          <span>{ptString}</span>
        </div>
      )}
    </div>
  );
});
