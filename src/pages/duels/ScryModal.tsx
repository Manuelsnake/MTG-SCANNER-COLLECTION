import { useState } from "react";
import { Eye, ArrowDown, ArrowUp, Check, X } from "lucide-react";
import { DuelCard, Translator } from "./types";
import { DuelArtwork } from "./DuelArtwork";

interface Props {
  cards: DuelCard[];
  onConfirm: (topIds: string[], bottomIds: string[]) => void;
  onClose: () => void;
  tr: Translator;
}

export function ScryModal({ cards, onConfirm, onClose, tr }: Props) {
  // Start with all cards in "top" bucket
  const [topCards, setTopCards] = useState<DuelCard[]>(cards);
  const [bottomCards, setBottomCards] = useState<DuelCard[]>([]);

  const moveToBottom = (card: DuelCard) => {
    setTopCards((prev) => prev.filter((c) => c.id !== card.id));
    setBottomCards((prev) => [...prev, card]);
  };

  const moveToTop = (card: DuelCard) => {
    setBottomCards((prev) => prev.filter((c) => c.id !== card.id));
    setTopCards((prev) => [...prev, card]);
  };

  const moveOrder = (bucket: "top" | "bottom", index: number, delta: number) => {
    const list = bucket === "top" ? [...topCards] : [...bottomCards];
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    const temp = list[index];
    list[index] = list[target];
    list[target] = temp;
    if (bucket === "top") setTopCards(list);
    else setBottomCards(list);
  };

  const handleConfirm = () => {
    onConfirm(
      topCards.map((c) => c.id),
      bottomCards.map((c) => c.id)
    );
  };

  return (
    <div className="duel-modal-backdrop" onClick={onClose}>
      <div
        className="duel-modal-dialog"
        style={{ maxWidth: "800px", width: "95%" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="duel-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <Eye size={20} color="#38bdf8" />
            <h3 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: "#f8fafc" }}>
              {tr(`Profetizza (Scry) ${cards.length}`, `Scry ${cards.length}`)}
            </h3>
          </div>
          <button type="button" className="duel-modal-close-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div style={{ padding: "0.6rem 1rem", fontSize: "0.78rem", color: "#94a3b8", background: "rgba(15,23,42,0.4)", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
          {tr(
            "Guarda le carte in cima al grimorio. Scegli quali lasciare in cima (in qualsiasi ordine) e quali mettere in fondo al grimorio.",
            "Look at the top cards of your library. Choose which cards stay on top (in any order) and which go to the bottom."
          )}
        </div>

        <div style={{ padding: "1rem", display: "flex", flexDirection: "column", gap: "1rem" }}>
          {/* Top Bucket (Stay on Top) */}
          <div
            style={{
              padding: "0.8rem",
              borderRadius: "0.75rem",
              background: "rgba(30, 41, 59, 0.4)",
              border: "1.5px solid rgba(56, 189, 248, 0.35)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.6rem" }}>
              <span style={{ fontSize: "0.85rem", fontWeight: 800, color: "#38bdf8", display: "flex", alignItems: "center", gap: "0.35rem" }}>
                <ArrowUp size={15} /> {tr("In Cima al Grimorio", "Top of Library")} ({topCards.length})
              </span>
              <span style={{ fontSize: "0.7rem", color: "#64748b" }}>
                {tr("La prima a sinistra verrà pescata per prima", "First on the left will be drawn first")}
              </span>
            </div>

            <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap", minHeight: "130px", alignItems: "center" }}>
              {topCards.length === 0 ? (
                <div style={{ width: "100%", textAlign: "center", color: "#64748b", fontStyle: "italic", fontSize: "0.8rem" }}>
                  {tr("Nessuna carta in cima", "No cards on top")}
                </div>
              ) : (
                topCards.map((card, idx) => (
                  <div
                    key={card.id}
                    style={{
                      width: "115px",
                      borderRadius: "0.55rem",
                      overflow: "hidden",
                      border: "1px solid rgba(255,255,255,0.15)",
                      background: "#0f172a",
                      display: "flex",
                      flexDirection: "column",
                      boxShadow: "0 4px 10px rgba(0,0,0,0.5)",
                    }}
                  >
                    <div style={{ width: "100%", height: "80px", position: "relative" }}>
                      <DuelArtwork info={card.info} face={card.face ?? 0} privateCard={false} />
                      <div
                        style={{
                          position: "absolute",
                          bottom: 0,
                          left: 0,
                          right: 0,
                          padding: "0.15rem 0.3rem",
                          background: "rgba(0,0,0,0.75)",
                          fontSize: "0.62rem",
                          fontWeight: 700,
                          color: "#f1f5f9",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {card.info.name}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: "0.15rem", padding: "0.25rem", background: "#1e293b", justifyContent: "space-between" }}>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveOrder("top", idx, -1)}
                        style={{ flex: 1, padding: "0.15rem", fontSize: "0.65rem", cursor: idx === 0 ? "not-allowed" : "pointer", opacity: idx === 0 ? 0.4 : 1 }}
                        title={tr("Sposta a sinistra", "Move left")}
                      >
                        ◀
                      </button>
                      <button
                        type="button"
                        disabled={idx === topCards.length - 1}
                        onClick={() => moveOrder("top", idx, 1)}
                        style={{ flex: 1, padding: "0.15rem", fontSize: "0.65rem", cursor: idx === topCards.length - 1 ? "not-allowed" : "pointer", opacity: idx === topCards.length - 1 ? 0.4 : 1 }}
                        title={tr("Sposta a destra", "Move right")}
                      >
                        ▶
                      </button>
                      <button
                        type="button"
                        onClick={() => moveToBottom(card)}
                        style={{ flex: 1.4, padding: "0.15rem", fontSize: "0.65rem", background: "#ef4444", color: "#fff", border: "none", borderRadius: "0.2rem", cursor: "pointer", fontWeight: 700 }}
                        title={tr("Metti in fondo al grimorio", "Put on bottom")}
                      >
                        ▼ {tr("Fondo", "Btm")}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Bottom Bucket (Put on Bottom) */}
          <div
            style={{
              padding: "0.8rem",
              borderRadius: "0.75rem",
              background: "rgba(30, 41, 59, 0.4)",
              border: "1.5px solid rgba(239, 68, 68, 0.35)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.6rem" }}>
              <span style={{ fontSize: "0.85rem", fontWeight: 800, color: "#f87171", display: "flex", alignItems: "center", gap: "0.35rem" }}>
                <ArrowDown size={15} /> {tr("In Fondo al Grimorio", "Bottom of Library")} ({bottomCards.length})
              </span>
              <span style={{ fontSize: "0.7rem", color: "#64748b" }}>
                {tr("Verranno inserite sul fondo del grimorio", "Will be placed on the bottom")}
              </span>
            </div>

            <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap", minHeight: "100px", alignItems: "center" }}>
              {bottomCards.length === 0 ? (
                <div style={{ width: "100%", textAlign: "center", color: "#64748b", fontStyle: "italic", fontSize: "0.8rem" }}>
                  {tr("Nessuna carta in fondo", "No cards on bottom")}
                </div>
              ) : (
                bottomCards.map((card, idx) => (
                  <div
                    key={card.id}
                    style={{
                      width: "115px",
                      borderRadius: "0.55rem",
                      overflow: "hidden",
                      border: "1px solid rgba(255,255,255,0.15)",
                      background: "#0f172a",
                      display: "flex",
                      flexDirection: "column",
                      boxShadow: "0 4px 10px rgba(0,0,0,0.5)",
                    }}
                  >
                    <div style={{ width: "100%", height: "80px", position: "relative" }}>
                      <DuelArtwork info={card.info} face={card.face ?? 0} privateCard={false} />
                      <div
                        style={{
                          position: "absolute",
                          bottom: 0,
                          left: 0,
                          right: 0,
                          padding: "0.15rem 0.3rem",
                          background: "rgba(0,0,0,0.75)",
                          fontSize: "0.62rem",
                          fontWeight: 700,
                          color: "#f1f5f9",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {card.info.name}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: "0.15rem", padding: "0.25rem", background: "#1e293b", justifyContent: "space-between" }}>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveOrder("bottom", idx, -1)}
                        style={{ flex: 1, padding: "0.15rem", fontSize: "0.65rem", cursor: idx === 0 ? "not-allowed" : "pointer", opacity: idx === 0 ? 0.4 : 1 }}
                        title={tr("Sposta a sinistra", "Move left")}
                      >
                        ◀
                      </button>
                      <button
                        type="button"
                        disabled={idx === bottomCards.length - 1}
                        onClick={() => moveOrder("bottom", idx, 1)}
                        style={{ flex: 1, padding: "0.15rem", fontSize: "0.65rem", cursor: idx === bottomCards.length - 1 ? "not-allowed" : "pointer", opacity: idx === bottomCards.length - 1 ? 0.4 : 1 }}
                        title={tr("Sposta a destra", "Move right")}
                      >
                        ▶
                      </button>
                      <button
                        type="button"
                        onClick={() => moveToTop(card)}
                        style={{ flex: 1.4, padding: "0.15rem", fontSize: "0.65rem", background: "#38bdf8", color: "#0f172a", border: "none", borderRadius: "0.2rem", cursor: "pointer", fontWeight: 800 }}
                        title={tr("Riporta in cima al grimorio", "Put back to top")}
                      >
                        ▲ {tr("Cima", "Top")}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "0.8rem 1rem",
            borderTop: "1px solid rgba(255,255,255,0.08)",
            background: "rgba(15,23,42,0.6)",
          }}
        >
          <button type="button" className="duel-button" onClick={onClose} style={{ fontSize: "0.8rem" }}>
            {tr("Annulla", "Cancel")}
          </button>

          <button
            type="button"
            className="duel-button primary"
            onClick={handleConfirm}
            style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.85rem", fontWeight: 800 }}
          >
            <Check size={16} />
            <span>
              {tr(
                `Conferma Profetizza (${topCards.length} in cima, ${bottomCards.length} in fondo)`,
                `Confirm Scry (${topCards.length} top, ${bottomCards.length} bottom)`
              )}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
