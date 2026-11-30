import { memo, useEffect, useMemo, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Shield, Sparkles } from "lucide-react";
import { ManaPips } from "../ManaPips";
import { safeDuelImage, scryfallNamedFallback } from "../artwork";
import { fetchCardByName } from "../duelCardResolver";
import type { CompactCardData } from "./table2dTypes";

interface CardHoverPortalProps {
  card: CompactCardData | null;
  cursorPos: { x: number; y: number } | null;
  pinnedCardId?: string | null;
}

export const CardHoverPortal = memo(function CardHoverPortal({
  card,
  cursorPos,
  pinnedCardId,
}: CardHoverPortalProps) {
  // Asynchronous card detail enrichment (Oracle text, hi-res image)
  const [enriched, setEnriched] = useState<{
    oracleText?: string | null;
    imageUrl?: string | null;
    typeLine?: string | null;
    manaCost?: string | null;
    power?: string | null;
    toughness?: string | null;
  } | null>(null);

  // Track viewport size reactively so resize events update the portal even without cursor movement
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1920,
    height: typeof window !== "undefined" ? window.innerHeight : 1080,
  }));

  useEffect(() => {
    const handleResize = () => {
      setViewport((prev) => {
        const nextW = window.innerWidth;
        const nextH = window.innerHeight;
        return prev.width === nextW && prev.height === nextH
          ? prev
          : { width: nextW, height: nextH };
      });
    };
    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
    };
  }, []);

  useEffect(() => {
    if (!card) {
      setEnriched(null);
      return;
    }
    if (!card.oracleText || !card.imageUrl) {
      let active = true;
      void fetchCardByName(card.name, card.rawCard?.info.printing, "it").then((res) => {
        if (!active || !res) return;
        setEnriched({
          oracleText: (res.printed_text || res.oracle_text)?.slice(0, 3000) || null,
          imageUrl: safeDuelImage(res.image_url),
          typeLine: res.type_line || null,
          manaCost: res.mana_cost || null,
          power: res.power || null,
          toughness: res.toughness || null,
        });
      });
      return () => {
        active = false;
      };
    } else {
      setEnriched(null);
    }
  }, [card?.id, card?.name, card?.oracleText, card?.imageUrl]);

  // Calculate coordinates with boundary detection.
  // NOTE: called unconditionally BEFORE any early return to keep the hook
  // order invariant across renders (Rules of Hooks — React error #310).
  const layout = useMemo(() => {
    if (!cursorPos) return null;
    const cardWidth = 240;
    const cardHeight = 340;
    const padding = 16;

    const availableWidth = Math.max(0, viewport.width - 2 * padding);
    const availableHeight = Math.max(0, viewport.height - 2 * padding);

    const scale = Math.min(
      1,
      availableWidth / cardWidth,
      availableHeight / cardHeight
    );

    const width = cardWidth * scale;
    const height = cardHeight * scale;
    const artHeight = 140 * scale;

    let left = cursorPos.x + 24;
    let top = cursorPos.y - height / 2;

    // Flip to left if overflowing viewport right
    if (left + width > viewport.width - padding) {
      left = cursorPos.x - width - 24;
    }

    // Clamp horizontal and vertical bounds
    const maxLeft = Math.max(0, viewport.width - width - padding);
    const minLeft = Math.min(padding, maxLeft);
    if (left < minLeft) left = minLeft;
    if (left > maxLeft) left = maxLeft;

    const maxTop = Math.max(0, viewport.height - height - padding);
    const minTop = Math.min(padding, maxTop);
    if (top < minTop) top = minTop;
    if (top > maxTop) top = maxTop;

    return {
      scale,
      width,
      height,
      artHeight,
      containerStyle: {
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`,
        maxWidth: `${width}px`,
        maxHeight: `${height}px`,
        boxSizing: "border-box",
        "--c2d-hover-scale": String(scale),
      } as CSSProperties,
      artStyle: {
        height: `${artHeight}px`,
      } as CSSProperties,
    };
  }, [cursorPos, viewport.width, viewport.height]);

  // If no card, or no cursor position, or the card is ALREADY pinned in the preview panel, do NOT duplicate!
  if (!card || !layout || (pinnedCardId && card.id === pinnedCardId)) {
    return null;
  }

  const activeOracleText = card.oracleText || enriched?.oracleText;
  const activeImageUrl = card.imageUrl || enriched?.imageUrl;
  const activeTypeLine = card.typeLine || enriched?.typeLine;
  const activeManaCost = card.manaCost || enriched?.manaCost;
  const activePower = card.power ?? enriched?.power;
  const activeToughness = card.toughness ?? enriched?.toughness;

  const ptString =
    activePower !== undefined && activeToughness !== undefined
      ? `${activePower}/${activeToughness}`
      : null;

  const hasFooter = Boolean(ptString || card.loyalty);
  const sparkleSize = Math.max(12, Math.round(24 * layout.scale));
  const shieldSize = Math.max(8, Math.round(12 * layout.scale));

  // Adapt Oracle typography and fit lines cleanly to prevent mid-line clipping
  // (hover portal uses pointer-events: none, so full text is accessed via click/pin or zoom)
  const oracleDisplay = (() => {
    if (!activeOracleText) return null;
    const rawLines = activeOracleText
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (rawLines.length === 0) return null;

    const totalLen = activeOracleText.length;
    const baseFontPx =
      totalLen > 260 || rawLines.length >= 6
        ? 8.8
        : totalLen > 150 || rawLines.length >= 4
          ? 9.8
          : 11;
    const lineHeightRatio = baseFontPx < 10 ? 1.26 : 1.4;
    const fontPx = Math.max(5.5, baseFontPx * layout.scale);
    const lineH = fontPx * lineHeightRatio;
    const paraGap = (baseFontPx < 10 ? 2 : 3.5) * layout.scale;

    const reservedH =
      3 +
      (31 +
        140 +
        (activeTypeLine ? 21 : 0) +
        (hasFooter ? 27 : 0) +
        12) *
        layout.scale;
    const availH = Math.max(lineH, layout.height - reservedH);
    const innerW = Math.max(36, layout.width - 20 * layout.scale);
    const charsPerLine = Math.max(12, Math.floor(innerW / (fontPx * 0.53)));

    const fitted: string[] = [];
    let usedH = 0;

    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i];
      const gap = fitted.length > 0 ? paraGap : 0;
      const remH = availH - usedH - gap;
      const maxVisualLines = Math.floor((remH + 1) / lineH);

      if (maxVisualLines <= 0) {
        if (fitted.length > 0 && !fitted[fitted.length - 1].endsWith("…")) {
          fitted[fitted.length - 1] =
            fitted[fitted.length - 1].replace(/[.,;:\s]+$/, "") + "…";
        }
        break;
      }

      const neededVisualLines = Math.max(1, Math.ceil(line.length / charsPerLine));
      if (neededVisualLines <= maxVisualLines && i < rawLines.length - 1) {
        fitted.push(line);
        usedH += gap + neededVisualLines * lineH;
      } else if (neededVisualLines <= maxVisualLines && i === rawLines.length - 1) {
        fitted.push(line);
        usedH += gap + neededVisualLines * lineH;
      } else {
        const maxChars = Math.max(8, maxVisualLines * charsPerLine - 2);
        let sliced = line.slice(0, maxChars);
        const lastSpace = sliced.lastIndexOf(" ");
        if (lastSpace > maxChars * 0.6) {
          sliced = sliced.slice(0, lastSpace);
        }
        fitted.push(sliced.replace(/[.,;:\s]+$/, "") + "…");
        break;
      }
    }

    return {
      lines: fitted,
      boxStyle: {
        fontSize: `${fontPx}px`,
        lineHeight: String(lineHeightRatio),
      } as CSSProperties,
      lineStyle: {
        marginBottom: `${paraGap}px`,
      } as CSSProperties,
    };
  })();

  return createPortal(
    <div
      className="c2d-hover-portal-card"
      style={layout.containerStyle}
      role="tooltip"
      aria-label={`Anteprima carta: ${card.name}`}
    >
      {/* Header with Title and Mana Cost */}
      <div className="c2d-hover-card-header">
        <span className="c2d-hover-card-title">{card.name}</span>
        {activeManaCost && (
          <span className="c2d-hover-card-cost">
            <ManaPips cost={activeManaCost} />
          </span>
        )}
      </div>

      {/* High-res Image / Artwork */}
      <div className="c2d-hover-card-art" style={layout.artStyle}>
        {activeImageUrl ||
        (card.name ? scryfallNamedFallback(card.name) : null) ? (
          <img
            src={activeImageUrl || scryfallNamedFallback(card.name)!}
            alt={card.name}
            className="c2d-hover-art-img"
            crossOrigin="anonymous"
          />
        ) : (
          <div className="c2d-hover-art-fallback">
            <Sparkles size={sparkleSize} className="text-amber-400 opacity-60" />
          </div>
        )}
      </div>

      {/* Type line */}
      {activeTypeLine && (
        <div className="c2d-hover-card-type">{activeTypeLine}</div>
      )}

      {/* Oracle Text Box */}
      {oracleDisplay && (
        <div className="c2d-hover-card-oracle" style={oracleDisplay.boxStyle}>
          {oracleDisplay.lines.map((line, idx) => (
            <p key={idx} className="c2d-oracle-line" style={oracleDisplay.lineStyle}>
              {line}
            </p>
          ))}
        </div>
      )}

      {/* Footer with P/T or Loyalty */}
      {hasFooter && (
        <div className="c2d-hover-card-footer">
          {ptString && (
            <div className="c2d-hover-card-pt c2d-hover-pt-badge">
              <span>{ptString}</span>
            </div>
          )}
          {card.loyalty && (
            <div className="c2d-hover-card-loyalty c2d-hover-loyalty-badge">
              <Shield size={shieldSize} className="shrink-0" />
              <span>{card.loyalty}</span>
            </div>
          )}
        </div>
      )}
    </div>,
    document.body
  );
});
