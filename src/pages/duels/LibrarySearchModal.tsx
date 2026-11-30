import { useState, useMemo, useEffect, type MouseEvent as ReactMouseEvent } from "react";
import { Search, Shuffle, X, Check, Hand, Compass, Layers, Skull, Ban, Eye } from "lucide-react";
import type { DuelCard, Destination } from "./types";
import { DuelArtwork } from "./DuelArtwork";

export type TutorDestination =
  | "hand"
  | "battlefield_untapped"
  | "battlefield_tapped"
  | "top"
  | "bottom"
  | "graveyard"
  | "exile";

interface Props {
  cards: DuelCard[];
  libraryCount?: number;
  isSoloOrSandbox?: boolean;
  onExecute: (
    cardIds: string[],
    destination: TutorDestination,
    reveal: boolean,
    shuffle: boolean
  ) => void;
  onClose: () => void;
  onCloseWithoutShuffle?: () => void;
  onCardHover?: (card: DuelCard | null, e?: ReactMouseEvent) => void;
  tr: (it: string, en: string) => string;
}

export function LibrarySearchModal({
  cards,
  libraryCount,
  isSoloOrSandbox = false,
  onExecute,
  onClose,
  onCloseWithoutShuffle,
  onCardHover,
  tr,
}: Props) {
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [destination, setDestination] = useState<TutorDestination>("hand");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (onCloseWithoutShuffle) {
          onCloseWithoutShuffle();
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, onCloseWithoutShuffle]);

  const filteredCards = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cards.filter((card) => {
      const nameMatch = !q || card.info.name.toLowerCase().includes(q);
      const typeLine = (card.info.type_line || "").toLowerCase();
      const oracleMatch = !q || (card.info.oracle || "").toLowerCase().includes(q);

      if (!nameMatch && !oracleMatch && !typeLine.includes(q)) {
        return false;
      }

      if (typeFilter === "all") return true;
      if (typeFilter === "land") return typeLine.includes("land") || typeLine.includes("terra");
      if (typeFilter === "creature") return typeLine.includes("creature") || typeLine.includes("creatura");
      if (typeFilter === "instant_sorcery") {
        return (
          typeLine.includes("instant") ||
          typeLine.includes("sorcery") ||
          typeLine.includes("istantaneo") ||
          typeLine.includes("stregoneria")
        );
      }
      if (typeFilter === "artifact_enchantment") {
        return (
          typeLine.includes("artifact") ||
          typeLine.includes("enchantment") ||
          typeLine.includes("artefatto") ||
          typeLine.includes("incantesimo")
        );
      }
      return true;
    });
  }, [cards, query, typeFilter]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleConfirm = () => {
    if (selectedIds.length === 0) return;
    onExecute(selectedIds, destination, true, true);
  };

  const isLoadingCards = cards.length === 0 && (libraryCount ?? 0) > 0;
  const effectiveTotal = cards.length > 0 ? cards.length : (libraryCount ?? 0);

  return (
    <div
      className="duel-modal-backdrop"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1650,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(4, 7, 14, 0.85)",
        backdropFilter: "blur(10px)",
        padding: "1.25rem",
      }}
      onClick={onCloseWithoutShuffle || onClose}
      role="dialog"
      aria-modal="true"
      aria-label={tr("Cerca nel Grimorio (Tutor)", "Search Library (Tutor)")}
    >
      <div
        className="duel-modal-dialog"
        style={{
          width: "min(68rem, 94vw)",
          maxHeight: "88vh",
          display: "flex",
          flexDirection: "column",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="duel-modal-header" style={{ borderBottom: "1px solid rgba(56, 189, 248, 0.25)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", flexWrap: "wrap" }}>
            <Compass size={20} color="#38bdf8" />
            <h3 style={{ margin: 0, fontSize: "1.1rem", color: "#f8fafc" }}>
              {tr("Cerca nel Grimorio (Tutor)", "Search Library (Tutor)")}
            </h3>
            <span
              style={{
                fontSize: "0.75rem",
                background: "rgba(56, 189, 248, 0.15)",
                color: "#38bdf8",
                padding: "0.15rem 0.55rem",
                borderRadius: "999px",
                fontWeight: 700,
              }}
            >
              {effectiveTotal} {tr("carte disponibili nel grimorio", "cards in library")}
            </span>
            {isSoloOrSandbox && (
              <span
                style={{
                  fontSize: "0.7rem",
                  background: "rgba(245, 158, 11, 0.16)",
                  border: "1px solid rgba(245, 158, 11, 0.45)",
                  color: "#fde68a",
                  padding: "0.12rem 0.5rem",
                  borderRadius: "999px",
                  fontWeight: 700,
                }}
              >
                {tr("Modalità Consultazione Privata & Tutor (CR 701.19)", "Private Consultation & Tutor Mode")}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onCloseWithoutShuffle || onClose}
            className="duel-modal-close-btn"
            aria-label={tr("Chiudi", "Close")}
            title={tr("Chiudi finestra (Esc)", "Close modal (Esc)")}
          >
            <X size={18} />
          </button>
        </div>

        {/* Search & Filters Bar */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "0.65rem",
            padding: "0.85rem 1rem",
            background: "rgba(15, 23, 42, 0.7)",
            borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
            alignItems: "center",
          }}
        >
          <div style={{ position: "relative", flex: "1 1 16rem" }}>
            <Search
              size={15}
              style={{
                position: "absolute",
                left: "0.75rem",
                top: "50%",
                transform: "translateY(-50%)",
                color: "#94a3b8",
              }}
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tr(
                "Cerca per nome, tipo o testo Oracle (es. Pianura, Sol Ring, Volare)...",
                "Search by name, type, or Oracle text..."
              )}
              autoFocus
              style={{
                width: "100%",
                padding: "0.5rem 0.75rem 0.5rem 2.2rem",
                borderRadius: "0.5rem",
                border: "1px solid #334155",
                background: "#090f1d",
                color: "#f8fafc",
                fontSize: "0.85rem",
              }}
            />
          </div>

          <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
            {[
              { id: "all", label: tr("Tutte", "All") },
              { id: "land", label: tr("Terre", "Lands") },
              { id: "creature", label: tr("Creature", "Creatures") },
              { id: "instant_sorcery", label: tr("Magie", "Spells") },
              { id: "artifact_enchantment", label: tr("Artefatti/Inc.", "Art./Ench.") },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTypeFilter(tab.id)}
                className={`duel-filter-btn ${typeFilter === tab.id ? "active" : ""}`}
                style={{
                  padding: "0.38rem 0.7rem",
                  borderRadius: "0.45rem",
                  fontSize: "0.76rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  border: typeFilter === tab.id ? "1px solid #38bdf8" : "1px solid #334155",
                  background: typeFilter === tab.id ? "rgba(56, 189, 248, 0.2)" : "#131c2e",
                  color: typeFilter === tab.id ? "#e0f2fe" : "#94a3b8",
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Cards Grid */}
        <div
          style={{
            flex: 1,
            overflowY: "auto",
            padding: "1rem",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(136px, 1fr))",
            gap: "0.85rem",
            alignContent: "start",
            maxHeight: "48vh",
            minHeight: "16rem",
          }}
        >
          {isLoadingCards ? (
            <div
              style={{
                gridColumn: "1 / -1",
                textAlign: "center",
                padding: "3rem 1rem",
                color: "#94a3b8",
              }}
            >
              <Compass size={32} style={{ margin: "0 auto 0.5rem", opacity: 0.65, color: "#38bdf8" }} />
              <p style={{ margin: 0, fontWeight: 700, color: "#e2e8f0" }}>
                {tr(
                  `Apertura del grimorio (${libraryCount} carte)...`,
                  `Loading library (${libraryCount} cards)...`
                )}
              </p>
            </div>
          ) : filteredCards.length === 0 ? (
            <div
              style={{
                gridColumn: "1 / -1",
                textAlign: "center",
                padding: "3rem 1rem",
                color: "#64748b",
              }}
            >
              <Search size={32} style={{ margin: "0 auto 0.5rem", opacity: 0.5 }} />
              <p style={{ margin: 0 }}>
                {cards.length === 0
                  ? tr("Il tuo grimorio è vuoto (0 carte).", "Your library is empty (0 cards).")
                  : tr(
                      "Nessuna carta corrisponde ai filtri di ricerca.",
                      "No cards match your search filter."
                    )}
              </p>
            </div>
          ) : (
            filteredCards.map((card) => {
              const isSelected = selectedIds.includes(card.id);
              const selectionIndex = selectedIds.indexOf(card.id) + 1;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => toggleSelect(card.id)}
                  onMouseEnter={(e) => onCardHover?.(card, e)}
                  onMouseLeave={() => onCardHover?.(null)}
                  style={{
                    position: "relative",
                    padding: 0,
                    border: isSelected ? "2.5px solid #38bdf8" : "1px solid #334155",
                    borderRadius: "0.55rem",
                    overflow: "hidden",
                    background: "#0b1322",
                    cursor: "pointer",
                    textAlign: "left",
                    boxShadow: isSelected
                      ? "0 0 16px rgba(56, 189, 248, 0.55)"
                      : "0 4px 10px rgba(0,0,0,0.4)",
                    transform: isSelected ? "translateY(-3px) scale(1.02)" : "none",
                    transition: "all 0.14s ease",
                  }}
                >
                  <div style={{ width: "100%", aspectRatio: "63 / 88", position: "relative" }}>
                    <DuelArtwork info={card.info} face={0} privateCard={true} zoom={true} />
                    {isSelected && (
                      <div
                        style={{
                          position: "absolute",
                          top: "0.35rem",
                          right: "0.35rem",
                          width: "1.5rem",
                          height: "1.5rem",
                          borderRadius: "999px",
                          background: "#0284c7",
                          border: "2px solid #e0f2fe",
                          color: "#fff",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: "0.75rem",
                          fontWeight: 800,
                          boxShadow: "0 2px 6px rgba(0,0,0,0.6)",
                        }}
                      >
                        {selectionIndex}
                      </div>
                    )}
                  </div>
                  <div
                    style={{
                      padding: "0.32rem 0.45rem",
                      fontSize: "0.72rem",
                      fontWeight: 700,
                      color: isSelected ? "#7dd3fc" : "#e2e8f0",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      background: isSelected ? "#0c253c" : "#0b1322",
                    }}
                  >
                    {card.info.name}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer: Destination Selector & Confirm */}
        <div
          style={{
            padding: "0.85rem 1rem",
            background: "#090f1d",
            borderTop: "1px solid rgba(56, 189, 248, 0.25)",
            display: "flex",
            flexWrap: "wrap",
            gap: "0.8rem",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
            <span style={{ fontSize: "0.72rem", color: "#94a3b8", fontWeight: 700, textTransform: "uppercase" }}>
              {tr("Destinazione carte selezionate:", "Selected cards destination:")}
            </span>
            <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
              {[
                { id: "hand" as const, label: tr("In Mano", "To Hand"), icon: <Hand size={13} /> },
                { id: "battlefield_untapped" as const, label: tr("In Campo (STAP)", "Battlefield (Untapped)"), icon: <Compass size={13} /> },
                { id: "battlefield_tapped" as const, label: tr("In Campo (TAP)", "Battlefield (Tapped)"), icon: <Compass size={13} /> },
                { id: "top" as const, label: tr("In Cima al Grimorio", "Top of Library"), icon: <Layers size={13} /> },
                { id: "graveyard" as const, label: tr("Al Cimitero (Entomb)", "To Graveyard"), icon: <Skull size={13} /> },
                { id: "exile" as const, label: tr("In Esilio", "To Exile"), icon: <Ban size={13} /> },
              ].map((dest) => (
                <button
                  key={dest.id}
                  type="button"
                  onClick={() => setDestination(dest.id)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.3rem",
                    padding: "0.38rem 0.65rem",
                    borderRadius: "0.45rem",
                    fontSize: "0.75rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    border: destination === dest.id ? "1px solid #38bdf8" : "1px solid #334155",
                    background: destination === dest.id ? "rgba(2, 132, 199, 0.35)" : "#131c2e",
                    color: destination === dest.id ? "#f0f9ff" : "#cbd5e1",
                  }}
                >
                  {dest.icon}
                  <span>{dest.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
            {onCloseWithoutShuffle && (
              <button
                type="button"
                onClick={onCloseWithoutShuffle}
                className="duel-button"
                title={tr(
                  "Chiude la consultazione privata senza alterare l'ordine del grimorio",
                  "Close private consultation without shuffling library"
                )}
              >
                <Eye size={14} />
                <span>{tr("Chiudi senza mescolare", "Close (No Shuffle)")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="duel-button"
              title={tr("Concludi la ricerca regolamentare e rimescola il grimorio (CR 701.19)", "Finish search and shuffle library")}
            >
              <Shuffle size={14} />
              <span>{tr("Chiudi e Mescola", "Close & Shuffle")}</span>
            </button>
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={handleConfirm}
              className="duel-button primary"
              style={{
                background: selectedIds.length > 0 ? "linear-gradient(135deg, #0284c7, #2563eb)" : undefined,
                borderColor: selectedIds.length > 0 ? "#38bdf8" : undefined,
                padding: "0.48rem 1rem",
              }}
            >
              <Check size={15} />
              <Shuffle size={13} />
              <span>
                {tr(
                  `Conferma (${selectedIds.length}) & Rimescola`,
                  `Confirm (${selectedIds.length}) & Shuffle`
                )}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function tutorDestinationToZone(dest: TutorDestination): Destination {
  switch (dest) {
    case "hand":
      return "hand";
    case "battlefield_untapped":
    case "battlefield_tapped":
      return "battlefield";
    case "top":
      return "top";
    case "bottom":
      return "bottom";
    case "graveyard":
      return "graveyard";
    case "exile":
      return "exile";
  }
}
