import { useEffect, type MouseEvent as ReactMouseEvent } from "react";
import { Skull, Ban, Crown, X, ArrowUpRight, Hand, Flame } from "lucide-react";
import { DuelArtwork } from "./DuelArtwork";
import type { DuelCard, Destination } from "./types";

interface PublicZoneModalProps {
  playerName: string;
  zone: Destination;
  cards: DuelCard[];
  isLocalPlayer: boolean;
  onCardClick?: (card: DuelCard) => void;
  onCardHover?: (card: DuelCard | null, e?: ReactMouseEvent) => void;
  onMoveToBattlefield?: (card: DuelCard) => void;
  onMoveToHand?: (card: DuelCard) => void;
  onMoveToExile?: (card: DuelCard) => void;
  onMoveToGraveyard?: (card: DuelCard) => void;
  onClose: () => void;
  tr: (it: string, en: string) => string;
}

export function PublicZoneModal({
  playerName,
  zone,
  cards,
  isLocalPlayer,
  onCardClick,
  onCardHover,
  onMoveToBattlefield,
  onMoveToHand,
  onMoveToExile,
  onMoveToGraveyard,
  onClose,
  tr,
}: PublicZoneModalProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const zoneTitle =
    zone === "graveyard"
      ? tr("Cimitero", "Graveyard")
      : zone === "exile"
      ? tr("Esilio", "Exile")
      : zone === "command"
      ? tr("Zona di Comando", "Command Zone")
      : zone;

  const ZoneIcon =
    zone === "graveyard" ? Skull : zone === "exile" ? Ban : Crown;

  const accentColor =
    zone === "graveyard"
      ? "#ef4444"
      : zone === "exile"
      ? "#a855f7"
      : "#eab308";

  return (
    <div
      className="duel-modal-backdrop animate-fade-in"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1650,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(6, 8, 14, 0.85)",
        backdropFilter: "blur(10px)",
        padding: "1.25rem",
        pointerEvents: "auto",
      }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${zoneTitle} — ${playerName}`}
    >
      <div
        className="duel-modal-dialog"
        style={{
          width: "min(68rem, 92vw)",
          maxHeight: "84vh",
          display: "flex",
          flexDirection: "column",
          border: `2px solid ${accentColor}`,
          borderRadius: "1rem",
          background: "linear-gradient(180deg, rgba(22, 19, 17, 0.99) 0%, rgba(12, 10, 9, 0.99) 100%)",
          boxShadow: "0 24px 64px rgba(0, 0, 0, 0.92)",
          overflow: "hidden",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "0.9rem 1.25rem",
            borderBottom: "1px solid rgba(120, 113, 108, 0.35)",
            background: "rgba(28, 25, 23, 0.95)",
            flexShrink: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
            <div
              style={{
                width: "2.35rem",
                height: "2.35rem",
                borderRadius: "0.55rem",
                background: `${accentColor}24`,
                border: `1.5px solid ${accentColor}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: accentColor,
              }}
            >
              <ZoneIcon size={19} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: "1.05rem", fontWeight: 800, color: "#fef3c7" }}>
                {zoneTitle} — <span style={{ color: "#f59e0b" }}>{playerName}</span>
              </h3>
              <p style={{ margin: 0, fontSize: "0.76rem", color: "#a8a29e" }}>
                {cards.length} {cards.length === 1 ? tr("carta presente", "card") : tr("carte presenti", "cards")}
                {" · "}
                {tr("Passa il mouse per ingrandire, clicca per ispezionare o premi Esc per chiudere", "Hover to zoom, click to inspect, or press Esc to close")}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="duel-button"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            style={{
              padding: "0.4rem 0.8rem",
              display: "inline-flex",
              alignItems: "center",
              gap: "0.35rem",
              background: "rgba(239, 68, 68, 0.18)",
              borderColor: "rgba(248, 113, 113, 0.55)",
              color: "#fecaca",
              fontWeight: 700,
              cursor: "pointer",
            }}
            title={tr("Chiudi finestra (Esc)", "Close modal (Esc)")}
          >
            <X size={16} />
            <span>{tr("Chiudi", "Close")}</span>
          </button>
        </div>

        {/* Body / Card Grid */}
        <div
          style={{
            padding: "1.25rem",
            overflowY: "auto",
            flex: 1,
            minHeight: "14rem",
          }}
        >
          {cards.length === 0 ? (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                height: "14rem",
                color: "#78716c",
                gap: "0.5rem",
              }}
            >
              <ZoneIcon size={36} style={{ opacity: 0.45 }} />
              <p style={{ margin: 0, fontSize: "0.92rem", fontStyle: "italic" }}>
                {tr("Nessuna carta in questa zona.", "No cards in this zone.")}
              </p>
            </div>
          ) : (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(148px, 1fr))",
                gap: "1rem",
                justifyItems: "center",
              }}
            >
              {cards.map((card) => (
                <div
                  key={card.id}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.45rem",
                    background: "rgba(28, 25, 23, 0.9)",
                    border: "1px solid rgba(217, 119, 6, 0.35)",
                    borderRadius: "0.65rem",
                    padding: "0.45rem",
                    width: "100%",
                    maxWidth: "172px",
                    boxShadow: "0 8px 20px rgba(0, 0, 0, 0.6)",
                  }}
                  onMouseEnter={(e) => onCardHover?.(card, e)}
                  onMouseLeave={() => onCardHover?.(null)}
                >
                  {/* Visual Card Frame */}
                  <div
                    style={{
                      width: "100%",
                      aspectRatio: "63 / 88",
                      borderRadius: "0.45rem",
                      overflow: "hidden",
                      border: "1.5px solid rgba(245, 158, 11, 0.45)",
                      background: "#0f0d0c",
                      cursor: "pointer",
                      display: "flex",
                      flexDirection: "column",
                      position: "relative",
                    }}
                    onClick={() => onCardClick?.(card)}
                    title={card.info.oracle ? `${card.info.name}\n${card.info.oracle}` : card.info.name}
                  >
                    <div
                      style={{
                        padding: "3px 6px",
                        background: "rgba(12, 10, 9, 0.94)",
                        borderBottom: "1px solid rgba(217, 119, 6, 0.3)",
                        fontSize: "10.5px",
                        fontWeight: 700,
                        color: "#fef3c7",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        flexShrink: 0,
                      }}
                    >
                      {card.info.name}
                    </div>
                    <div style={{ flex: 1, minHeight: 0, overflow: "hidden", position: "relative" }}>
                      <DuelArtwork
                        info={card.info}
                        face={card.face || 0}
                        privateCard={false}
                        zoom={true}
                      />
                    </div>
                  </div>

                  {/* Quick Actions (Only for Local Player or Sandbox) */}
                  {isLocalPlayer && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem", justifyContent: "center" }}>
                      {onMoveToBattlefield && (
                        <button
                          type="button"
                          onClick={() => onMoveToBattlefield(card)}
                          style={{
                            flex: 1,
                            padding: "0.24rem 0.35rem",
                            fontSize: "0.68rem",
                            fontWeight: 700,
                            background: "rgba(16, 185, 129, 0.2)",
                            border: "1px solid rgba(16, 185, 129, 0.5)",
                            borderRadius: "0.3rem",
                            color: "#a7f3d0",
                            cursor: "pointer",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: "0.15rem",
                          }}
                          title={tr("Rimetti sul campo di battaglia", "Return to battlefield")}
                        >
                          <ArrowUpRight size={11} />
                          <span>{tr("Campo", "Field")}</span>
                        </button>
                      )}

                      {onMoveToHand && (
                        <button
                          type="button"
                          onClick={() => onMoveToHand(card)}
                          style={{
                            flex: 1,
                            padding: "0.24rem 0.35rem",
                            fontSize: "0.68rem",
                            fontWeight: 700,
                            background: "rgba(56, 189, 248, 0.2)",
                            border: "1px solid rgba(56, 189, 248, 0.5)",
                            borderRadius: "0.3rem",
                            color: "#bae6fd",
                            cursor: "pointer",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: "0.15rem",
                          }}
                          title={tr("Riprendi in mano", "Return to hand")}
                        >
                          <Hand size={11} />
                          <span>{tr("Mano", "Hand")}</span>
                        </button>
                      )}

                      {zone !== "exile" && onMoveToExile && (
                        <button
                          type="button"
                          onClick={() => onMoveToExile(card)}
                          style={{
                            padding: "0.24rem 0.4rem",
                            fontSize: "0.68rem",
                            fontWeight: 700,
                            background: "rgba(168, 85, 247, 0.2)",
                            border: "1px solid rgba(168, 85, 247, 0.5)",
                            borderRadius: "0.3rem",
                            color: "#e9d5ff",
                            cursor: "pointer",
                          }}
                          title={tr("Esilia questa carta", "Exile this card")}
                        >
                          <Ban size={11} />
                        </button>
                      )}

                      {zone !== "graveyard" && onMoveToGraveyard && (
                        <button
                          type="button"
                          onClick={() => onMoveToGraveyard(card)}
                          style={{
                            padding: "0.24rem 0.4rem",
                            fontSize: "0.68rem",
                            fontWeight: 700,
                            background: "rgba(239, 68, 68, 0.2)",
                            border: "1px solid rgba(239, 68, 68, 0.5)",
                            borderRadius: "0.3rem",
                            color: "#fecaca",
                            cursor: "pointer",
                          }}
                          title={tr("Sposta nel cimitero", "Move to graveyard")}
                        >
                          <Flame size={11} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: "0.75rem 1.25rem",
            borderTop: "1px solid rgba(120, 113, 108, 0.25)",
            background: "rgba(12, 10, 9, 0.96)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexShrink: 0,
          }}
        >
          <span style={{ fontSize: "0.75rem", color: "#a8a29e" }}>
            {tr("Suggerimento: puoi chiudere questa finestra anche premendo Esc o cliccando sullo sfondo.", "Tip: press Esc or click outside to close.")}
          </span>
          <button
            type="button"
            className="duel-button"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
          >
            {tr("Chiudi", "Close")}
          </button>
        </div>
      </div>
    </div>
  );
}
