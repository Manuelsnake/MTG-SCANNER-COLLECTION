import React from "react";
import { CardImage } from "../../components/CardImage";
import { ManaPips } from "./ManaPips";
import type { Card, Translator } from "./types";
import { Zap, Eye } from "lucide-react";

interface Props {
  hoveredCard: Card | null;
  position: { x: number; y: number } | null;
  tr: Translator;
  onCast?: (card: Card) => void;
  onInspect?: (card: Card) => void;
}

export const HandHoverPortal: React.FC<Props> = ({
  hoveredCard,
  position,
  tr,
  onCast,
  onInspect,
}) => {
  if (!hoveredCard || !position) return null;

  const card = hoveredCard;
  const isCreature =
    card.info.type_line?.toLowerCase().includes("creature") ||
    card.info.type_line?.toLowerCase().includes("creatura") ||
    card.info.power !== undefined;
  const isPlaneswalker =
    card.info.type_line?.toLowerCase().includes("planeswalker") ||
    card.info.loyalty !== undefined;
  const isLand =
    card.info.type_line?.toLowerCase().includes("land") ||
    card.info.type_line?.toLowerCase().includes("terra");

  // Determine clamped screen placement: horizontally centered over card, anchored above hand
  const previewWidth = 280;
  const previewHeight = 440;
  const screenW = typeof window !== "undefined" ? window.innerWidth : 1280;

  let left = position.x - previewWidth / 2;
  left = Math.max(16, Math.min(screenW - previewWidth - 16, left));

  // Anchor comfortably above the bottom hand area
  let top = position.y - previewHeight - 20;
  if (top < 70) top = 70; // Don't overflow topbar

  return (
    <div
      className="duel-hand-hover-portal animate-scale-in"
      style={{
        position: "fixed",
        left: `${left}px`,
        top: `${top}px`,
        width: `${previewWidth}px`,
        zIndex: 1000,
        pointerEvents: "auto",
        boxShadow: "0 25px 60px rgba(0, 0, 0, 0.95), 0 0 25px rgba(56, 189, 248, 0.35)",
        borderRadius: "0.85rem",
        background: "rgba(15, 23, 42, 0.96)",
        border: "1.5px solid #38bdf8",
        backdropFilter: "blur(12px)",
        padding: "0.75rem",
        display: "flex",
        flexDirection: "column",
        gap: "0.55rem",
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header: Name and Mana Cost */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
        <h4
          style={{
            margin: 0,
            fontSize: "0.95rem",
            fontWeight: 800,
            color: "#f8fafc",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
          title={card.info.name}
        >
          {card.info.name}
        </h4>
        {card.info.mana_cost && (
          <div style={{ flexShrink: 0 }}>
            <ManaPips cost={card.info.mana_cost} size="sm" />
          </div>
        )}
      </div>

      {/* Type line */}
      <div style={{ fontSize: "0.72rem", color: "#94a3b8", fontStyle: "italic", borderBottom: "1px solid rgba(148, 163, 184, 0.2)", paddingBottom: "0.3rem" }}>
        {card.info.type_line || (isLand ? tr("Terra", "Land") : tr("Magia", "Spell"))}
      </div>

      {/* Card Artwork */}
      <div style={{ display: "flex", justifyContent: "center", borderRadius: "0.5rem", overflow: "hidden", maxHeight: "190px" }}>
        <CardImage
          scryfallId={card.info.printing}
          remoteUrl={card.info.image}
          cacheOnly={false}
          size="normal"
          alt={card.info.name}
        />
      </div>

      {/* Oracle Text box */}
      <div
        style={{
          background: "rgba(30, 41, 59, 0.75)",
          padding: "0.5rem 0.65rem",
          borderRadius: "0.45rem",
          border: "1px solid rgba(148, 163, 184, 0.15)",
          maxHeight: "100px",
          overflowY: "auto",
        }}
      >
        <p style={{ margin: 0, fontSize: "0.78rem", lineHeight: 1.4, color: "#e2e8f0", whiteSpace: "pre-line" }}>
          {card.info.oracle || tr("Nessun testo Oracle.", "No oracle text.")}
        </p>
      </div>

      {/* Creature P/T or Planeswalker Loyalty */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        {isCreature && card.info.power && card.info.toughness && (
          <div
            style={{
              background: "rgba(234, 179, 8, 0.2)",
              border: "1px solid #eab308",
              padding: "0.15rem 0.5rem",
              borderRadius: "0.4rem",
              fontWeight: 800,
              fontSize: "0.85rem",
              color: "#fef08a",
            }}
          >
            ⚔️ {card.info.power} / 🛡️ {card.info.toughness}
          </div>
        )}
        {isPlaneswalker && (
          <div
            style={{
              background: "rgba(168, 85, 247, 0.2)",
              border: "1px solid #a855f7",
              padding: "0.15rem 0.5rem",
              borderRadius: "0.4rem",
              fontWeight: 800,
              fontSize: "0.85rem",
              color: "#d8b4fe",
            }}
          >
            🛡️ Fedeltà: {card.counters["loyalty"] ?? card.info.loyalty ?? 5}
          </div>
        )}
        {card.commander && (
          <span style={{ fontSize: "0.7rem", color: "#fbbf24", fontWeight: 700 }}>
            👑 {tr("Comandante", "Commander")}
          </span>
        )}
      </div>

      {/* Quick Actions Footer */}
      <div style={{ display: "flex", gap: "0.4rem", marginTop: "0.2rem", paddingTop: "0.4rem", borderTop: "1px solid rgba(148, 163, 184, 0.2)" }}>
        {onCast && (
          <button
            type="button"
            className="duel-button primary"
            style={{ flex: 1, padding: "0.3rem 0.5rem", fontSize: "0.78rem" }}
            onClick={() => onCast(card)}
          >
            <Zap size={13} />
            <span>{isLand ? tr("Gioca Terra", "Play Land") : tr("Lancia", "Cast")}</span>
          </button>
        )}
        {onInspect && (
          <button
            type="button"
            className="duel-button"
            style={{ padding: "0.3rem 0.5rem", fontSize: "0.78rem" }}
            onClick={() => onInspect(card)}
            title={tr("Apri finestra dettagli completa", "Inspect full details")}
          >
            <Eye size={13} />
            <span>{tr("Dettagli", "Details")}</span>
          </button>
        )}
      </div>
    </div>
  );
};
