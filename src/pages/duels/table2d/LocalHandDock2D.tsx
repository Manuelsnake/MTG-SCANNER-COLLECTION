import {
  memo,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type DragEvent as ReactDragEvent,
} from "react";
import {
  Zap,
  ChevronRight,
  ChevronDown,
  Layers,
  Sparkles,
} from "lucide-react";
import { ManaPips } from "../ManaPips";
import { safeDuelImage, scryfallNamedFallback } from "../artwork";
import { cardDragType } from "../duelGameplayHelpers";
import type { CompactCardData } from "./table2dTypes";

interface LocalHandDock2DProps {
  cards: CompactCardData[];
  selectedCardId?: string | null;
  locked?: boolean;
  onSelectCard?: (card: CompactCardData) => void;
  onHoverCard?: (card: CompactCardData | null, e?: ReactMouseEvent) => void;
  onContextMenu?: (card: CompactCardData, e: ReactMouseEvent) => void;
  onDragStart?: (card: CompactCardData, e: ReactDragEvent<HTMLElement>) => void;
  onDragEnd?: () => void;
  onCastSelected?: () => void;
  onPassPriority?: () => void;
  hasPriority: boolean;
  isResolving?: boolean;
  tr?: (itStr: string, enStr: string) => string;
}

export const LocalHandDock2D = memo(function LocalHandDock2D({
  cards,
  selectedCardId,
  locked = false,
  onSelectCard,
  onHoverCard,
  onContextMenu,
  onDragStart,
  onDragEnd,
  onCastSelected,
  onPassPriority,
  hasPriority,
  isResolving = false,
  tr = (itStr: string) => itStr,
}: LocalHandDock2DProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [vp, setVp] = useState(() => ({
    w: typeof window !== "undefined" ? window.innerWidth : 1600,
    h: typeof window !== "undefined" ? window.innerHeight : 900,
  }));

  useEffect(() => {
    const onResize = () => {
      setVp({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Responsive card sizing & dynamic overlap based on viewport and card count
  const { cardW, cardH, cardMarginRight, maxTrayWidth } = useMemo(() => {
    let w = 114;
    let h = 156;
    if (vp.h < 750 || vp.w < 1320) {
      w = 90;
      h = 124;
    } else if (vp.h < 840 || vp.w < 1500) {
      w = 98;
      h = 136;
    } else if (vp.h < 980 || vp.w < 1780) {
      w = 106;
      h = 146;
    }

    // Estimate available central corridor width between bottom-left & bottom-right panels
    const railW = vp.w <= 1440 ? 68 : 196;
    const tableW = Math.max(760, vp.w - railW);
    const sidePanelsW = vp.w <= 1440 ? 410 : 460;
    const actionButtonsW = 148;
    const availW = Math.max(320, Math.min(920, tableW - sidePanelsW - actionButtonsW));

    const n = cards.length;
    if (n <= 1) {
      return { cardW: w, cardH: h, cardMarginRight: 0, maxTrayWidth: availW };
    }
    const innerAvail = Math.max(240, availW - 32);
    const idealStride = Math.min(w + 6, (innerAvail - w) / (n - 1));
    const minStride = Math.round(w * 0.44);
    const stride = Math.max(minStride, Math.floor(idealStride));
    const margin = Math.min(6, stride - w);

    return {
      cardW: w,
      cardH: h,
      cardMarginRight: margin,
      maxTrayWidth: availW,
    };
  }, [vp.w, vp.h, cards.length]);

  const selectedCard = useMemo(
    () => cards.find((c) => c.id === selectedCardId),
    [cards, selectedCardId]
  );
  const isLand =
    selectedCard?.typeLine?.toLowerCase().includes("land") ||
    selectedCard?.typeLine?.toLowerCase().includes("terra");

  const dockStyle = {
    "--c2d-hand-w": `${cardW}px`,
    "--c2d-hand-h": `${cardH}px`,
    "--c2d-hand-tray-max": `${maxTrayWidth}px`,
  } as CSSProperties;

  return (
    <footer
      className={`c2d-bottom-dock ${isCollapsed ? "c2d-dock-collapsed" : ""}`}
      style={dockStyle}
      aria-label="Mano del giocatore e comandi rapidi"
    >
      {/* Hand Tray */}
      <div className="c2d-hand-tray-container">
        {/* Hand Title Tab with Collapse Button */}
        <div
          className="c2d-hand-tab"
          onClick={() => setIsCollapsed((prev) => !prev)}
          role="button"
          tabIndex={0}
          title={isCollapsed ? tr("Espandi mano", "Expand hand") : tr("Minimizza mano", "Minimize hand")}
        >
          <Layers size={13} className="text-amber-300" />
          <span className="c2d-hand-tab-title">
            {tr("Mano", "Hand")} ({cards.length})
          </span>
          {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
        </div>

        {/* Fanned Cards Row */}
        {!isCollapsed && (
          <div className="c2d-hand-fanned-row">
            {cards.length === 0 ? (
              <div className="c2d-hand-empty-hint">
                <span>{tr("Nessuna carta in mano", "No cards in hand")}</span>
              </div>
            ) : (
              cards.map((card, index) => {
                const isSelected = card.id === selectedCardId;
                const isLast = index === cards.length - 1;
                const imgSrc =
                  safeDuelImage(card.imageUrl) ||
                  scryfallNamedFallback(card.name, "art_crop");
                const hasPt =
                  card.power != null &&
                  card.toughness != null &&
                  card.power !== "" &&
                  card.power !== "null";

                return (
                  <div
                    key={card.id || index}
                    className={`c2d-hand-card ${
                      isSelected ? "c2d-hand-card-selected" : ""
                    }`}
                    style={{
                      width: `${cardW}px`,
                      height: `${cardH}px`,
                      marginRight: isLast ? 0 : `${cardMarginRight}px`,
                      zIndex: isSelected ? 40 : index + 1,
                    }}
                    data-card-id={card.id}
                    id={card.id}
                    draggable={!locked}
                    onDragStart={(e) => {
                      e.stopPropagation();
                      try {
                        e.dataTransfer.setData(cardDragType, JSON.stringify([card.id]));
                        e.dataTransfer.setData("text/plain", JSON.stringify([card.id]));
                        e.dataTransfer.effectAllowed = "copyMove";
                      } catch { /* WebView fallback */ }
                      onDragStart?.(card, e);
                    }}
                    onDragEnd={() => onDragEnd?.()}
                    onClick={() => onSelectCard?.(card)}
                    onMouseEnter={(e) => onHoverCard?.(card, e)}
                    onMouseLeave={() => onHoverCard?.(null)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      onContextMenu?.(card, e);
                    }}
                    title={`${card.name}${
                      card.manaCost ? ` (${card.manaCost})` : ""
                    }`}
                    role="button"
                    tabIndex={0}
                  >
                    {/* Top Name & Mana Bar */}
                    <div className="c2d-hand-card-top-bar">
                      <span className="c2d-hand-card-title">{card.name}</span>
                      {card.manaCost && (
                        <span className="c2d-hand-card-cost-inline">
                          <ManaPips cost={card.manaCost} size="sm" />
                        </span>
                      )}
                    </div>

                    {/* Artwork Box */}
                    <div className="c2d-hand-card-art">
                      {imgSrc ? (
                        <img
                          src={imgSrc}
                          alt={card.name}
                          className="c2d-hand-card-art-img"
                          crossOrigin="anonymous"
                          loading="lazy"
                          decoding="async"
                          onError={(e) => {
                            const el = e.currentTarget;
                            const fb = scryfallNamedFallback(card.name, "normal");
                            if (fb && el.src !== fb) {
                              el.src = fb;
                            }
                          }}
                        />
                      ) : (
                        <div className="c2d-hand-card-fallback">
                          <Sparkles
                            size={18}
                            className="text-amber-400 opacity-60"
                          />
                        </div>
                      )}
                    </div>

                    {/* Bottom Type & Stats Bar */}
                    <div className="c2d-hand-card-name-bar">
                      <span className="c2d-hand-card-name">
                        {card.typeLine || card.name}
                      </span>
                      {hasPt && (
                        <span className="c2d-hand-card-pt">
                          {card.power}/{card.toughness}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Action Buttons Right Flank */}
      <div className="c2d-dock-actions">
        {/* Cast Spell or Play Land Button */}
        <button
          onClick={onCastSelected}
          disabled={!selectedCardId || locked}
          className={`c2d-action-btn c2d-action-cast ${
            selectedCardId && !locked ? "c2d-btn-ready" : "c2d-btn-disabled"
          }`}
          title={
            selectedCardId
              ? isLand
                ? tr("Gioca la terra selezionata (CR 305)", "Play selected land")
                : tr("Lancia la magia selezionata (CR 601)", "Cast selected spell")
              : tr("Seleziona o trascina una carta in mano", "Select or drag a card in hand")
          }
        >
          <Zap size={14} className="text-amber-300 fill-amber-300" />
          <span>{isLand ? tr("Gioca terra", "Play land") : tr("Lancia magia", "Cast spell")}</span>
        </button>

        {/* Pass Priority / Resolve Button */}
        <button
          onClick={onPassPriority}
          disabled={locked}
          className={`c2d-action-btn c2d-action-pass ${
            hasPriority || isResolving ? "c2d-pass-highlight" : ""
          }`}
          title={
            isResolving
              ? tr("Risolvi l'elemento in cima alla pila (CR 117.4)", "Resolve top of stack (CR 117.4)")
              : tr("Passa priorità (oppure premi Spazio)", "Pass priority (or Space)")
          }
        >
          {isResolving ? (
            <Sparkles size={14} className="text-amber-300 animate-pulse" />
          ) : (
            <ChevronRight size={14} />
          )}
          <span>
            {isResolving
              ? tr("Risolvi pila", "Resolve stack")
              : hasPriority
              ? tr("Passa priorità", "Pass priority")
              : tr("Avanza", "Advance")}
          </span>
        </button>
      </div>
    </footer>
  );
});
