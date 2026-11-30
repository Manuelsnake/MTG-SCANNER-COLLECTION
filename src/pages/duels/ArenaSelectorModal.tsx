import React from "react";
import { Check, Shuffle, X, Sparkles } from "lucide-react";
import { ARENAS, type ArenaDefinition } from "./arenas";
import type { Translator } from "./types";

interface ArenaSelectorModalProps {
  currentPreference: string;
  activeArena: ArenaDefinition;
  onSelectPreference: (pref: string) => void;
  onClose: () => void;
  tr: Translator;
}

export function ArenaSelectorModal({
  currentPreference,
  activeArena,
  onSelectPreference,
  onClose,
  tr,
}: ArenaSelectorModalProps) {
  return (
    <div
      className="duel-arena-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={tr("Selezione Arena Fantasy", "Fantasy Arena Selection")}
    >
      <div
        className="duel-arena-modal-content"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="duel-arena-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
            <span style={{ fontSize: "1.4rem" }}>🌄</span>
            <div>
              <h3 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: "#f8fafc" }}>
                {tr("Arene Fantasy & Sfondi Dinamici", "Fantasy Arenas & Dynamic Tabletop")}
              </h3>
              <p style={{ margin: "0.15rem 0 0", fontSize: "0.78rem", color: "#94a3b8" }}>
                {tr(
                  "Scegli l'ambientazione tematica per il campo di battaglia. In multiplayer tutti i giocatori vedono la stessa arena.",
                  "Choose a thematic setting for your battlefield. In multiplayer all players see the same arena."
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="duel-button"
            onClick={onClose}
            aria-label={tr("Chiudi", "Close")}
            style={{ padding: "0.35rem 0.6rem" }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Current Active Arena Banner */}
        <div className="duel-arena-active-banner" style={{ borderColor: activeArena.themeColor }}>
          <span style={{ fontSize: "1.2rem" }}>{activeArena.icon}</span>
          <div style={{ flex: 1 }}>
            <span style={{ fontSize: "0.75rem", color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.06em", fontWeight: 700 }}>
              {tr("Arena Attiva nel Tavolo", "Active Battlefield Arena")}
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <strong style={{ fontSize: "0.95rem", color: activeArena.themeColor }}>
                {activeArena.name}
              </strong>
              {currentPreference === "random" && (
                <span className="duel-arena-sync-badge">
                  <Sparkles size={11} />
                  {tr("Sincronizzata", "Synced")}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Mode Option: Random Synchronized */}
        <div
          className={`duel-arena-card random-option ${currentPreference === "random" ? "is-selected" : ""}`}
          onClick={() => onSelectPreference("random")}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") onSelectPreference("random");
          }}
        >
          <div className="duel-arena-card-thumb random-thumb">
            <Shuffle size={28} color="#38bdf8" />
          </div>
          <div className="duel-arena-card-info">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 800, color: "#f8fafc" }}>
                🎲 {tr("Casuale a ogni partita", "Random per match")}
              </h4>
              {currentPreference === "random" && (
                <span className="duel-arena-check"><Check size={14} /></span>
              )}
            </div>
            <p style={{ margin: "0.25rem 0 0", fontSize: "0.78rem", color: "#cbd5e1", lineHeight: 1.35 }}>
              {tr(
                "Seleziona dinamicamente un'arena per ogni match. Nelle partite multiplayer tutti vedono la stessa identica arena determinata dal codice stanza!",
                "Dynamically picks an arena for each match. In multiplayer all players see the exact same arena derived from the room code!"
              )}
            </p>
          </div>
        </div>

        {/* Arena Grid (10 Arenas) */}
        <div className="duel-arena-grid">
          {ARENAS.map((arena) => {
            const isSelected = currentPreference === arena.id;
            return (
              <div
                key={arena.id}
                className={`duel-arena-card ${isSelected ? "is-selected" : ""}`}
                style={{ "--arena-accent": arena.themeColor } as React.CSSProperties}
                onClick={() => onSelectPreference(arena.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") onSelectPreference(arena.id);
                }}
              >
                <div
                  className="duel-arena-card-thumb"
                  style={{ backgroundImage: `url(${arena.image})` }}
                >
                  <span className="duel-arena-icon-badge">{arena.icon}</span>
                  {isSelected && (
                    <span className="duel-arena-check"><Check size={14} /></span>
                  )}
                </div>
                <div className="duel-arena-card-info">
                  <h4 style={{ margin: 0, fontSize: "0.88rem", fontWeight: 750, color: isSelected ? arena.themeColor : "#f8fafc" }}>
                    {arena.name}
                  </h4>
                  <p style={{ margin: "0.2rem 0 0", fontSize: "0.73rem", color: "#94a3b8", lineHeight: 1.3 }}>
                    {arena.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer info */}
        <div className="duel-arena-modal-footer">
          <span style={{ fontSize: "0.74rem", color: "#64748b" }}>
            {tr(
              "Le illustrazioni sono ottimizzate in WebP 1920×1080 per garantire alte prestazioni e memoria ridotta.",
              "Artworks are 1920×1080 WebP optimized for high performance and low memory footprint."
            )}
          </span>
          <button
            type="button"
            className="duel-button primary"
            onClick={onClose}
            style={{ padding: "0.35rem 1rem" }}
          >
            {tr("Fatto", "Done")}
          </button>
        </div>
      </div>
    </div>
  );
}
