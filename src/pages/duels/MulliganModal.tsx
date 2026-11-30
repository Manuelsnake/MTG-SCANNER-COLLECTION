import { useState, useEffect, type MouseEvent as ReactMouseEvent } from "react";
import { Sparkles, Check, RefreshCw, AlertCircle, Layers, Eye, Shield } from "lucide-react";
import type { Action, DuelCard, DuelView } from "./types";
import { DuelArtwork } from "./DuelArtwork";
import { ManaPips } from "./ManaPips";

interface Props {
  view: DuelCardView;
  send: (action: Action) => void | Promise<unknown>;
  tr: (it: string, en: string) => string;
  disabled?: boolean;
  isSolo?: boolean;
  isBotMatch?: boolean;
  onSwitchSeat?: (id: string) => void;
  onCardHover?: (card: DuelCard | null, e?: ReactMouseEvent) => void;
}

type DuelCardView = Pick<
  DuelView,
  "me" | "players" | "hand" | "public_zones" | "bottom_due" | "stage"
>;

export function MulliganModal({
  view,
  send,
  tr,
  disabled,
  isSolo,
  isBotMatch,
  onSwitchSeat,
  onCardHover,
}: Props) {
  const [selectedBottom, setSelectedBottom] = useState<string[]>([]);
  const [pinnedCard, setPinnedCard] = useState<DuelCard | null>(null);

  const meSeat = view.players.find((p) => p.id === view.me);
  const hasKept = meSeat?.kept ?? false;
  const bottomDue = view.bottom_due || 0;

  // Reset bottom selection if hand changes (e.g. after taking a mulligan or switching seat)
  useEffect(() => {
    setSelectedBottom([]);
    setPinnedCard(view.hand[0] || null);
  }, [view.me, view.hand.length, bottomDue]);

  // Clear hover portal when MulliganModal unmounts
  useEffect(() => {
    return () => {
      onCardHover?.(null);
    };
  }, [onCardHover]);

  // Detect Leylines or pregame actions in hand (CR 103.6)
  const leylinesInHand = view.hand.filter((c) => {
    const oracle = (c.info.oracle || "").toLowerCase();
    const name = c.info.name.toLowerCase();
    return (
      name.includes("leyline") ||
      oracle.includes("if this card is in your opening hand") ||
      oracle.includes("se questa carta è nella tua mano iniziale") ||
      oracle.includes("begin the game with")
    );
  });

  const toggleBottomCard = (card: DuelCard) => {
    setPinnedCard(card);
    if (hasKept || disabled) return;
    if (bottomDue === 0) return;

    setSelectedBottom((prev) => {
      if (prev.includes(card.id)) {
        return prev.filter((id) => id !== card.id);
      }
      if (prev.length >= bottomDue) {
        return [...prev.slice(1), card.id];
      }
      return [...prev, card.id];
    });
  };

  const canKeep = !hasKept && selectedBottom.length === bottomDue;
  const activePinned = pinnedCard || view.hand[0] || null;

  return (
    <div className="duel-mulligan-backdrop" role="dialog" aria-modal="true" aria-label={tr("Fase di Apertura e Mulligan", "Opening Hand & Mulligan")}>
      <div className="duel-mulligan-modal">
        {/* Top Header */}
        <div className="duel-mulligan-header">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <Sparkles size={16} className="text-sky-400" />
              <span className="duel-mulligan-cr-tag">LONDON MULLIGAN · CR 103.5</span>
              {bottomDue > 0 && (
                <span className="duel-mulligan-mull-badge">
                  {tr(`Mulligan #${bottomDue}`, `Mulligan #${bottomDue}`)}
                </span>
              )}
            </div>
            <h2 style={{ margin: "0.2rem 0 0", fontSize: "1.22rem", color: "#f8fafc", fontWeight: 850 }}>
              {tr("Valuta la tua Mano Iniziale", "Review Your Opening Hand")}
            </h2>
          </div>

          {/* Seat Status Pills */}
          <div className="duel-mulligan-seats">
            {view.players.map((p) => {
              const isMe = p.id === view.me;
              const canSwitch = isSolo && !isBotMatch && onSwitchSeat;
              return (
                <div
                  key={p.id}
                  onClick={() => canSwitch && onSwitchSeat(p.id)}
                  className={`duel-mulligan-seat-pill ${isMe ? "is-local" : ""} ${p.kept ? "kept" : "deciding"}`}
                  style={{ cursor: canSwitch ? "pointer" : "default", borderColor: String(p.color) }}
                  title={canSwitch ? tr("Clicca per passare a questo giocatore", "Click to switch to this player") : undefined}
                >
                  <span className="duel-mulligan-seat-dot" style={{ background: String(p.color) }} />
                  <strong style={{ fontSize: "0.78rem" }}>{p.name}</strong>
                  <span className="duel-mulligan-seat-state">
                    {p.kept ? (
                      <>
                        <Check size={12} style={{ display: "inline", marginRight: "0.18rem" }} />
                        {tr("Pronto", "Ready")} ({p.hand_count})
                      </>
                    ) : (
                      tr("Decide...", "Deciding...")
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Pregame Leyline Detection Notice (CR 103.6) */}
        {leylinesInHand.length > 0 && (
          <div className="duel-mulligan-pregame-notice">
            <Shield size={16} className="text-sky-400 shrink-0" />
            <div>
              <strong>{tr("Effetto di Inizio Partita Rilevato (CR 103.6):", "Pregame Action Detected (CR 103.6):")}</strong>{" "}
              {tr(
                `Hai ${leylinesInHand.map((c) => c.info.name).join(", ")} nella mano iniziale. Dopo aver tenuto la mano, potrai schierarla direttamente sul campo di battaglia.`,
                `You have ${leylinesInHand.map((c) => c.info.name).join(", ")} in your opening hand.`
              )}
            </div>
          </div>
        )}

        {/* Opening Hand Cards Showcase */}
        <div className="duel-mulligan-hand-section">
          <div className="duel-mulligan-section-title">
            <span>
              <Layers size={15} style={{ display: "inline", verticalAlign: "-0.15em", marginRight: "0.4rem", color: "#38bdf8" }} />
              {tr(`La tua mano pescata (${view.hand.length} carte)`, `Your drawn hand (${view.hand.length} cards)`)}
              <span style={{ marginLeft: "0.65rem", fontSize: "0.75rem", fontWeight: 500, color: "#94a3b8" }}>
                {tr("Passa il mouse su una carta per l'anteprima ingrandita", "Hover any card for full-size preview")}
              </span>
            </span>
            {bottomDue > 0 && !hasKept && (
              <span className="duel-mulligan-bottom-instruction">
                <AlertCircle size={14} />
                {tr(
                  `Clicca su ${bottomDue} ${bottomDue === 1 ? "carta" : "carte"} da mettere in fondo al grimorio (${selectedBottom.length}/${bottomDue} selezionate)`,
                  `Click ${bottomDue} ${bottomDue === 1 ? "card" : "cards"} to put on the bottom of your library (${selectedBottom.length}/${bottomDue} selected)`
                )}
              </span>
            )}
          </div>

          {/* Large Uncut 7-Card Horizontal Rack */}
          <div className="duel-mulligan-cards-rack">
            {view.hand.map((card) => {
              const isSelectedForBottom = selectedBottom.includes(card.id);
              const bottomOrder = selectedBottom.indexOf(card.id) + 1;
              const isPinned = activePinned?.id === card.id;

              return (
                <div
                  key={card.id}
                  onClick={() => toggleBottomCard(card)}
                  onMouseEnter={(e) => {
                    setPinnedCard(card);
                    onCardHover?.(card, e);
                  }}
                  onMouseLeave={() => onCardHover?.(null)}
                  className={`duel-mulligan-card-frame ${isPinned ? "is-pinned" : ""} ${
                    isSelectedForBottom ? "is-bottom-selected" : ""
                  }`}
                >
                  {/* Inspect Button */}
                  <button
                    type="button"
                    className="duel-mulligan-zoom-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPinnedCard(card);
                    }}
                    title={tr("Ispeziona testo completo", "Inspect full card text")}
                  >
                    <Eye size={13} />
                  </button>

                  {/* Bottom Selection Badge */}
                  {isSelectedForBottom && (
                    <div className="duel-mulligan-bottom-badge">
                      <span>
                        {tr(`In Fondo #${bottomOrder}`, `Bottom #${bottomOrder}`)}
                      </span>
                    </div>
                  )}

                  {/* Top Title & Mana Bar */}
                  <div className="duel-mulligan-card-top">
                    <span className="duel-mulligan-card-title" title={card.info.name}>
                      {card.info.name}
                    </span>
                    {card.info.mana_cost && <ManaPips cost={card.info.mana_cost} size="xs" />}
                  </div>

                  {/* Uncropped Card Artwork */}
                  <div className="duel-mulligan-card-art">
                    <DuelArtwork info={card.info} face={card.face ?? 0} privateCard={true} zoom={true} />
                  </div>

                  {/* Type Line & P/T Footer */}
                  <div className="duel-mulligan-card-bottom">
                    <span className="duel-mulligan-card-type" title={card.info.type_line || ""}>
                      {card.info.type_line || "Carta"}
                    </span>
                    {card.info.power !== undefined && card.info.toughness !== undefined && card.info.power !== null && (
                      <span className="duel-mulligan-card-pt">
                        {card.info.power}/{card.info.toughness}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Compact Pinned Card Detail Bar */}
        {activePinned && (
          <div className="duel-mulligan-pinned-view">
            <div className="duel-mulligan-pinned-card">
              <DuelArtwork info={activePinned.info} face={activePinned.face ?? 0} privateCard={true} zoom={true} />
            </div>
            <div className="duel-mulligan-pinned-info">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", flexWrap: "wrap" }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: "1.02rem", color: "#f8fafc", fontWeight: 800 }}>
                    {activePinned.info.name}
                  </h3>
                  <div style={{ fontSize: "0.78rem", color: "#94a3b8", fontWeight: 600 }}>
                    {activePinned.info.type_line}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                  {activePinned.info.mana_cost && <ManaPips cost={activePinned.info.mana_cost} size="md" />}
                  {activePinned.info.power !== undefined && activePinned.info.toughness !== undefined && activePinned.info.power !== null && (
                    <span className="duel-mulligan-card-pt" style={{ fontSize: "0.82rem", padding: "0.15rem 0.5rem" }}>
                      {activePinned.info.power}/{activePinned.info.toughness}
                    </span>
                  )}
                </div>
              </div>

              <div className="duel-mulligan-pinned-oracle">
                {activePinned.info.oracle ? (
                  <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{activePinned.info.oracle}</p>
                ) : (
                  <p style={{ margin: 0, color: "#64748b", fontStyle: "italic" }}>
                    {tr("Nessun testo Oracle aggiuntivo.", "No additional Oracle text.")}
                  </p>
                )}
              </div>

              {bottomDue > 0 && !hasKept && (
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <button
                    type="button"
                    className={`duel-button ${selectedBottom.includes(activePinned.id) ? "primary" : ""}`}
                    onClick={() => toggleBottomCard(activePinned)}
                  >
                    {selectedBottom.includes(activePinned.id)
                      ? tr("✓ Selezionata per il fondo (Clicca per rimuovere)", "✓ Selected for bottom (Click to remove)")
                      : tr("Seleziona per mettere in fondo al grimorio", "Select to put on bottom of library")}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Action Buttons Footer */}
        <div className="duel-mulligan-footer">
          <div style={{ color: "#94a3b8", fontSize: "0.8rem" }}>
            {hasKept ? (
              <span style={{ color: "#4ade80", fontWeight: 700 }}>
                <Check size={15} style={{ display: "inline", verticalAlign: "-0.2em", marginRight: "0.3rem" }} />
                {isSolo && !isBotMatch
                  ? tr(
                      "Mano confermata! Clicca sul badge di un altro giocatore in alto per decidere la sua mano.",
                      "Hand confirmed! Click another player badge above to decide their hand."
                    )
                  : tr(
                      "Mano confermata! In attesa degli altri giocatori...",
                      "Hand confirmed! Waiting for other players..."
                    )}
              </span>
            ) : bottomDue === 0 ? (
              tr(
                "In Commander (4 giocatori) o al primo tentativo: tieni tutte le 7 carte oppure prendi un Mulligan.",
                "Keep all 7 cards or take a London Mulligan."
              )
            ) : (
              tr(
                `Per tenere questa mano devi scegliere ${bottomDue} ${bottomDue === 1 ? "carta" : "carte"} da mettere in fondo al tuo grimorio.`,
                `To keep this hand, select ${bottomDue} ${bottomDue === 1 ? "card" : "cards"} to put on the bottom of your library.`
              )
            )}
          </div>

          <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
            <button
              type="button"
              disabled={disabled || hasKept}
              onClick={() => {
                onCardHover?.(null);
                void send({ type: "mulligan" });
              }}
              className="duel-button duel-mulligan-btn-mulligan"
            >
              <RefreshCw size={15} />
              <span>
                {tr("Prendi Mulligan (7 nuove carte)", "Take Mulligan (Draw 7)")}
              </span>
            </button>

            <button
              type="button"
              disabled={disabled || !canKeep}
              onClick={() => {
                onCardHover?.(null);
                void send({ type: "keep", bottom: selectedBottom });
              }}
              className="duel-button primary duel-mulligan-btn-keep"
            >
              <Check size={16} />
              <span>
                {bottomDue > 0
                  ? tr(
                      `Tieni la Mano (${7 - bottomDue} carte)`,
                      `Keep Hand (${7 - bottomDue} cards)`
                    )
                  : tr("Tieni la Mano (7 carte)", "Keep Hand (7 cards)")}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
