import React from "react";
import { DuelCard, ManaPool, Translator } from "./types";

interface ManaHUDProps {
  pool?: ManaPool;
  untappedLands: DuelCard[];
  selectedCard?: DuelCard | null;
  onActivateLand?: (card: DuelCard) => void;
  tr: Translator;
}

const MANA_COLORS: Array<{ key: keyof ManaPool; label: string; symbol: string; bg: string; border: string; text: string }> = [
  { key: "white", label: "White", symbol: "W", bg: "rgba(255, 251, 213, 0.2)", border: "#fef08a", text: "#fef08a" },
  { key: "blue", label: "Blue", symbol: "U", bg: "rgba(14, 165, 233, 0.2)", border: "#38bdf8", text: "#38bdf8" },
  { key: "black", label: "Black", symbol: "B", bg: "rgba(168, 85, 247, 0.2)", border: "#c084fc", text: "#c084fc" },
  { key: "red", label: "Red", symbol: "R", bg: "rgba(239, 68, 68, 0.2)", border: "#f87171", text: "#f87171" },
  { key: "green", label: "Green", symbol: "G", bg: "rgba(34, 197, 94, 0.2)", border: "#4ade80", text: "#4ade80" },
  { key: "colorless", label: "Colorless", symbol: "C", bg: "rgba(148, 163, 184, 0.2)", border: "#cbd5e1", text: "#cbd5e1" },
];

export const ManaHUD: React.FC<ManaHUDProps> = ({
  pool = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  untappedLands,
  selectedCard,
  onActivateLand,
  tr,
}) => {
  const totalInPool =
    pool.white + pool.blue + pool.black + pool.red + pool.green + pool.colorless;
  const potentialMana = totalInPool + untappedLands.length;

  // Cost analysis if a card is selected
  let costDetails: { cmc: number; costStr: string; affordable: boolean; poolCovers: boolean } | null = null;
  if (selectedCard && selectedCard.info.mana_cost) {
    const costStr = selectedCard.info.mana_cost;
    // Calculate rough CMC from {X}
    const matches = costStr.match(/\{([^}]+)\}/g) || [];
    let cmc = 0;
    for (const m of matches) {
      const inner = m.slice(1, -1);
      const num = parseInt(inner, 10);
      if (!isNaN(num)) {
        cmc += num;
      } else if (inner !== "X") {
        cmc += 1;
      }
    }
    const affordable = potentialMana >= cmc;
    const poolCovers = totalInPool >= cmc;
    costDetails = { cmc, costStr, affordable, poolCovers };
  }

  return (
    <div
      className="duel-mana-hud"
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.5rem",
        background: "rgba(15, 23, 42, 0.85)",
        backdropFilter: "blur(8px)",
        border: "1px solid rgba(255, 255, 255, 0.12)",
        borderRadius: "0.75rem",
        padding: "0.4rem 0.75rem",
        boxShadow: "0 4px 16px rgba(0,0,0,0.4)",
        fontSize: "0.82rem",
        zIndex: 30,
        userSelect: "none",
      }}
    >
      {/* Pool Header & Total */}
      <div style={{ display: "flex", flexDirection: "column", lineHeight: 1.2 }}>
        <span style={{ fontSize: "0.7rem", color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", fontWeight: 600 }}>
          {tr("Riserva", "Mana Pool")}
        </span>
        <span style={{ fontWeight: 700, color: totalInPool > 0 ? "#38bdf8" : "#64748b" }}>
          {totalInPool}
          <span style={{ fontSize: "0.72rem", color: "#94a3b8", fontWeight: 400, marginLeft: "0.25rem" }}>
            (+{untappedLands.length} {tr("terre", "lands")})
          </span>
        </span>
      </div>

      <div style={{ width: "1px", height: "1.5rem", background: "rgba(255,255,255,0.1)", margin: "0 0.15rem" }} />

      {/* Mana Pips */}
      <div style={{ display: "flex", alignItems: "center", gap: "0.3rem" }}>
        {MANA_COLORS.map(({ key, label, symbol, bg, border, text }) => {
          const count = pool[key];
          return (
            <div
              key={key}
              title={`${label}: ${count} ${tr("nella riserva", "in pool")}`}
              style={{
                width: "1.75rem",
                height: "1.75rem",
                borderRadius: "50%",
                background: count > 0 ? bg : "rgba(255,255,255,0.03)",
                border: `1.5px solid ${count > 0 ? border : "rgba(255,255,255,0.12)"}`,
                color: count > 0 ? text : "#64748b",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontWeight: 700,
                fontSize: "0.78rem",
                position: "relative",
                transition: "all 0.15s ease",
              }}
            >
              {count > 0 ? count : symbol}
            </div>
          );
        })}
      </div>

      {/* Land Tap Action Shortcut */}
      {untappedLands.length > 0 && onActivateLand && (
        <button
          type="button"
          onClick={() => onActivateLand(untappedLands[0])}
          title={tr(
            `Attingi 1 mana TAPpando ${untappedLands[0].info.name}`,
            `Tap ${untappedLands[0].info.name} for 1 mana`
          )}
          style={{
            marginLeft: "0.25rem",
            background: "rgba(56, 189, 248, 0.12)",
            border: "1px solid rgba(56, 189, 248, 0.35)",
            color: "#38bdf8",
            borderRadius: "0.5rem",
            padding: "0.25rem 0.5rem",
            fontSize: "0.72rem",
            fontWeight: 600,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: "0.25rem",
            transition: "all 0.15s ease",
          }}
        >
          <span>⚡</span>
          <span>{tr("Attingi terra", "Tap land")}</span>
        </button>
      )}

      {/* Selected Card Cost Feedback */}
      {costDetails && (
        <>
          <div style={{ width: "1px", height: "1.5rem", background: "rgba(255,255,255,0.1)", margin: "0 0.15rem" }} />
          <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
            <span style={{ color: "#cbd5e1", fontSize: "0.75rem", fontWeight: 600 }}>
              {costDetails.costStr}
            </span>
            <span
              style={{
                fontSize: "0.7rem",
                fontWeight: 700,
                padding: "0.15rem 0.4rem",
                borderRadius: "0.35rem",
                background: costDetails.affordable ? "rgba(34, 197, 94, 0.2)" : "rgba(239, 68, 68, 0.2)",
                color: costDetails.affordable ? "#4ade80" : "#f87171",
                border: `1px solid ${costDetails.affordable ? "rgba(34, 197, 94, 0.4)" : "rgba(239, 68, 68, 0.4)"}`,
              }}
            >
              {costDetails.affordable
                ? costDetails.poolCovers
                  ? tr("✓ Pronto", "✓ Ready")
                  : tr("✓ Auto-TAP", "✓ Auto-TAP")
                : tr("✗ Mana mancante", "✗ Insufficient")}
            </span>
          </div>
        </>
      )}
    </div>
  );
};
