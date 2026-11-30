import { useState } from "react";
import { Compass, Skull, ArrowUp, Check, X } from "lucide-react";
import { DuelCard, Translator } from "./types";
import { DuelArtwork } from "./DuelArtwork";

interface Props {
  cards: DuelCard[];
  onConfirm: (topIds: string[], graveyardIds: string[]) => void;
  onClose: () => void;
  tr: Translator;
}

export function SurveilModal({ cards, onConfirm, onClose, tr }: Props) {
  // Start with all cards in "top" bucket
  const [topCards, setTopCards] = useState<DuelCard[]>(cards);
  const [graveyardCards, setGraveyardCards] = useState<DuelCard[]>([]);

  const moveToGraveyard = (card: DuelCard) => {
    setTopCards((prev) => prev.filter((c) => c.id !== card.id));
    setGraveyardCards((prev) => [...prev, card]);
  };

  const moveToTop = (card: DuelCard) => {
    setGraveyardCards((prev) => prev.filter((c) => c.id !== card.id));
    setTopCards((prev) => [...prev, card]);
  };

  const moveOrder = (index: number, delta: number) => {
    const list = [...topCards];
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    const temp = list[index];
    list[index] = list[target];
    list[target] = temp;
    setTopCards(list);
  };

  const handleConfirm = () => {
    onConfirm(
      topCards.map((c) => c.id),
      graveyardCards.map((c) => c.id)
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
            <Compass size={20} color="#a855f7" />
            <h3 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: "#f8fafc" }}>
              {tr(`Sorveglia (Surveil) ${cards.length}`, `Surveil ${cards.length}`)}
            </h3>
          </div>
          <button type="button" className="duel-modal-close-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div style={{ padding: "0.6rem 1rem", fontSize: "0.78rem", color: "#94a3b8", background: "rgba(15,23,42,0.4)", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
          {tr(
            "Guarda le carte in cima al tuo grimorio. Puoi mettere qualsiasi numero di esse nel tuo cimitero e le rimanenti in cima al tuo grimorio in qualsiasi ordine.",
            "Look at the top cards of your library. You may put any number of them into your graveyard and the rest on top of your library in any order."
          )}
        </div>

        <div style={{ padding: "1rem", display: "flex", flexDirection: "column", gap: "1rem" }}>
          {/* Top Bucket (Stay on Top) */}
          <div
            style={{
              padding: "0.8rem",
              borderRadius: "0.75rem",
              background: "rgba(30, 41, 59, 0.4)",
              border: "1.5px solid rgba(168, 85, 247, 0.35)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.6rem" }}>
              <span style={{ fontSize: "0.85rem", fontWeight: 800, color: "#c084fc", display: "flex", alignItems: "center", gap: "0.35rem" }}>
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
                        onClick={() => moveOrder(idx, -1)}
                        style={{ flex: 1, padding: "0.15rem", fontSize: "0.65rem", cursor: idx === 0 ? "not-allowed" : "pointer", opacity: idx === 0 ? 0.4 : 1 }}
                        title={tr("Sposta a sinistra", "Move left")}
                      >
                        ◀
                      </button>
                      <button
                        type="button"
                        disabled={idx === topCards.length - 1}
                        onClick={() => moveOrder(idx, 1)}
                        style={{ flex: 1, padding: "0.15rem", fontSize: "0.65rem", cursor: idx === topCards.length - 1 ? "not-allowed" : "pointer", opacity: idx === topCards.length - 1 ? 0.4 : 1 }}
                        title={tr("Sposta a destra", "Move right")}
                      >
                        ▶
                      </button>
                      <button
                        type="button"
                        onClick={() => moveToGraveyard(card)}
                        style={{ flex: 1.4, padding: "0.15rem", fontSize: "0.65rem", background: "#475569", color: "#f87171", border: "none", borderRadius: "0.2rem", cursor: "pointer", fontWeight: 700 }}
                        title={tr("Metti al cimitero", "Put into graveyard")}
                      >
                        💀 {tr("Cimitero", "Grave")}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Graveyard Bucket (Put into Graveyard) */}
          <div
            style={{
              padding: "0.8rem",
              borderRadius: "0.75rem",
              background: "rgba(30, 41, 59, 0.4)",
              border: "1.5px solid rgba(100, 116, 139, 0.45)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.6rem" }}>
              <span style={{ fontSize: "0.85rem", fontWeight: 800, color: "#94a3b8", display: "flex", alignItems: "center", gap: "0.35rem" }}>
                <Skull size={15} /> {tr("Al Cimitero", "To Graveyard")} ({graveyardCards.length})
              </span>
              <span style={{ fontSize: "0.7rem", color: "#64748b" }}>
                {tr("Verranno messe nel cimitero", "Will go to the graveyard")}
              </span>
            </div>

            <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap", minHeight: "100px", alignItems: "center" }}>
              {graveyardCards.length === 0 ? (
                <div style={{ width: "100%", textAlign: "center", color: "#64748b", fontStyle: "italic", fontSize: "0.8rem" }}>
                  {tr("Nessuna carta al cimitero", "No cards to graveyard")}
                </div>
              ) : (
                graveyardCards.map((card) => (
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
                    <div style={{ padding: "0.25rem", background: "#1e293b", textAlign: "center" }}>
                      <button
                        type="button"
                        onClick={() => moveToTop(card)}
                        style={{ width: "100%", padding: "0.18rem", fontSize: "0.65rem", background: "#a855f7", color: "#fff", border: "none", borderRadius: "0.2rem", cursor: "pointer", fontWeight: 800 }}
                        title={tr("Rimetti in cima al grimorio", "Put back to top")}
                      >
                        ▲ {tr("Ripristina in Cima", "Restore Top")}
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
                `Conferma Sorveglia (${topCards.length} in cima, ${graveyardCards.length} al cimitero)`,
                `Confirm Surveil (${topCards.length} top, ${graveyardCards.length} to grave)`
              )}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
