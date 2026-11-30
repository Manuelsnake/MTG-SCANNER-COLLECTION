import React, { useMemo } from "react";
import { DuelCard } from "./types";
import { DuelArtwork } from "./DuelArtwork";
import { X, Search } from "lucide-react";

interface PassageSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  library: DuelCard[];
  onSelectLand: (landId: string | null) => void;
  isIt: boolean;
}

export const PassageSearchModal: React.FC<PassageSearchModalProps> = ({
  isOpen,
  onClose,
  library,
  onSelectLand,
  isIt,
}) => {
  if (!isOpen) return null;

  const t = (a: string, b: string) => (isIt ? a : b);

  // Filter library cards that are lands (prioritizing basic lands)
  const landCards = useMemo(() => {
    return library.filter((card) => {
      const type = (card.info.type_line || "").toLowerCase();
      const name = card.info.name.toLowerCase();
      return (
        type.includes("land") ||
        type.includes("terra") ||
        name.includes("land") ||
        name.includes("terra") ||
        ["isola", "pianura", "palude", "montagna", "foresta", "island", "plains", "swamp", "mountain", "forest"].some(
          (b) => name.includes(b)
        )
      );
    });
  }, [library]);

  return (
    <div className="duel-modal-overlay" onClick={onClose} style={{ zIndex: 1200 }}>
      <div
        className="duel-mulligan-modal-card"
        style={{ maxWidth: "56rem", maxHeight: "88vh" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="duel-mulligan-header">
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
            <span style={{ fontSize: "1.4rem" }}>⚡</span>
            <div>
              <h2 className="duel-mulligan-title">
                {t("Cerca Terra nel Grimorio", "Search Library for Land")}
              </h2>
              <p className="duel-mulligan-subtitle">
                {t(
                  "Scegli una terra da mettere sul campo di battaglia. Verrà stappata automaticamente se controlli 4 o più terre (CR 608).",
                  "Choose a land to put onto the battlefield. It enters untapped if you control 4+ lands (CR 608)."
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="duel-button"
            onClick={onClose}
            title={t("Chiudi", "Close")}
          >
            <X size={16} />
          </button>
        </div>

        {/* Content list of lands */}
        <div style={{ padding: "1rem", overflowY: "auto", maxHeight: "60vh" }}>
          {landCards.length === 0 ? (
            <div style={{ textAlign: "center", padding: "3rem 1rem", color: "#94a3b8" }}>
              <Search size={36} style={{ margin: "0 auto 1rem", opacity: 0.4 }} />
              <p style={{ fontSize: "1rem", fontWeight: 700 }}>
                {t("Nessuna terra trovata nel grimorio.", "No lands found in library.")}
              </p>
              <p style={{ fontSize: "0.82rem", color: "#64748b", marginTop: "0.4rem" }}>
                {t(
                  "Puoi scegliere di completare la ricerca senza trovare alcuna terra.",
                  "You can choose to complete the search without finding a land."
                )}
              </p>
            </div>
          ) : (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))",
                gap: "1rem",
              }}
            >
              {landCards.map((card) => {
                const isBasic =
                  (card.info.type_line || "").toLowerCase().includes("basic") ||
                  (card.info.type_line || "").toLowerCase().includes("base");
                return (
                  <div
                    key={card.id}
                    onClick={() => onSelectLand(card.id)}
                    style={{
                      cursor: "pointer",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      background: "rgba(15, 23, 42, 0.8)",
                      border: isBasic ? "2px solid #38bdf8" : "1px solid rgba(255, 255, 255, 0.15)",
                      borderRadius: "0.75rem",
                      padding: "0.5rem",
                      transition: "all 0.18s ease",
                      position: "relative",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.transform = "translateY(-4px) scale(1.04)";
                      e.currentTarget.style.boxShadow = "0 10px 24px rgba(56, 189, 248, 0.4)";
                      e.currentTarget.style.borderColor = "#60a5fa";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.transform = "none";
                      e.currentTarget.style.boxShadow = "none";
                      e.currentTarget.style.borderColor = isBasic ? "#38bdf8" : "rgba(255, 255, 255, 0.15)";
                    }}
                  >
                    {isBasic && (
                      <span
                        style={{
                          position: "absolute",
                          top: "0.3rem",
                          right: "0.3rem",
                          background: "#0284c7",
                          color: "#ffffff",
                          fontSize: "0.6rem",
                          fontWeight: 800,
                          padding: "0.1rem 0.35rem",
                          borderRadius: "9999px",
                          zIndex: 5,
                        }}
                      >
                        {t("BASE", "BASIC")}
                      </span>
                    )}
                    <div
                      style={{
                        width: "115px",
                        height: "160px",
                        borderRadius: "0.45rem",
                        overflow: "hidden",
                        marginBottom: "0.4rem",
                      }}
                    >
                      <DuelArtwork info={card.info} face={card.face ?? 0} privateCard={false} />
                    </div>
                    <span
                      style={{
                        fontSize: "0.75rem",
                        fontWeight: 700,
                        color: "#f1f5f9",
                        textAlign: "center",
                        lineHeight: 1.2,
                        maxWidth: "115px",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                      title={card.info.name}
                    >
                      {card.info.name}
                    </span>
                    <button
                      type="button"
                      className="duel-button primary"
                      style={{
                        marginTop: "0.4rem",
                        fontSize: "0.7rem",
                        padding: "0.2rem 0.5rem",
                        width: "100%",
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectLand(card.id);
                      }}
                    >
                      {t("Scegli", "Choose")}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="duel-mulligan-actions" style={{ justifyContent: "space-between" }}>
          <button
            type="button"
            className="duel-button"
            onClick={() => onSelectLand(null)}
          >
            {t("Nessuna terra (Declina)", "No land (Decline)")}
          </button>
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <span style={{ fontSize: "0.78rem", color: "#94a3b8" }}>
              {landCards.length} {t("terre disponibili", "lands available")}
            </span>
            <button type="button" className="duel-button" onClick={onClose}>
              {t("Annulla", "Cancel")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
