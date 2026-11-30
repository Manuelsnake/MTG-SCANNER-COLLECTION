import { useState } from "react";
import { Crosshair, Skull, X, ShieldAlert } from "lucide-react";
import { DuelCard, DuelView, Send, Translator, seatColors } from "./types";
import { DuelArtwork } from "./DuelArtwork";

interface CommanderDamageModalProps {
  view: DuelView;
  send: Send;
  tr: Translator;
  onClose: () => void;
  showFeedback: (text: string, type?: "info" | "warning" | "error") => void;
  initialTargetPlayerId?: string;
}

export function CommanderDamageModal({
  view,
  send,
  tr,
  onClose,
  showFeedback,
  initialTargetPlayerId,
}: CommanderDamageModalProps) {
  const [adjustLife, setAdjustLife] = useState(true);
  const [selectedReceiverId, setSelectedReceiverId] = useState<string>(
    initialTargetPlayerId || view.players.find((p) => p.id !== view.me)?.id || view.me
  );

  // Discover all commanders in the match
  const allCards = [...view.battlefield, ...view.public_zones, ...view.hand];
  const commanderMap = new Map<string, DuelCard>();
  allCards.forEach((c) => {
    if (c.commander && !commanderMap.has(c.id)) {
      commanderMap.set(c.id, c);
    }
  });

  const activePlayers = view.players.filter((p) => !p.conceded);
  const targetPlayer = activePlayers.find((p) => p.id === selectedReceiverId) || activePlayers[0];

  const getDamageFor = (commanderId: string, receiverId: string) => {
    const entry = view.damage.find(
      (d) => d.commander === commanderId && d.receiver === receiverId
    );
    return entry ? entry.amount : 0;
  };

  const handleApplyDamage = async (
    commanderCard: DuelCard,
    delta: number
  ) => {
    if (!targetPlayer) return;
    const current = getDamageFor(commanderCard.id, targetPlayer.id);
    const next = current + delta;
    if (next < 0) {
      showFeedback(tr("Il danno non può essere negativo.", "Damage cannot be negative."), "warning");
      return;
    }
    await send({
      type: "commander_damage",
      commander: commanderCard.id,
      receiver: targetPlayer.id,
      delta,
      adjust_life: adjustLife,
    });
    if (next >= 21 && current < 21) {
      showFeedback(
        tr(
          `☠️ ${targetPlayer.name} ha raggiunto 21 danni da comandante da ${commanderCard.info.name}! (Soglia di sconfitta)`,
          `☠️ ${targetPlayer.name} took 21 commander damage from ${commanderCard.info.name}! (Lethal threshold)`
        ),
        "error"
      );
    }
  };

  // Commanders that can deal damage to this player (i.e. not owned by this player)
  const opposingCommanders = Array.from(commanderMap.values()).filter(
    (c) => c.owner !== targetPlayer?.id
  );

  return (
    <div
      className="duel-opponent-preview-modal animate-fade-in"
      onClick={onClose}
      role="dialog"
      aria-labelledby="commander-damage-title"
    >
      <div
        className="duel-opponent-preview-box duel-commander-damage-modal-box"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: "52rem" }}
      >
        {/* Modal Header */}
        <div className="duel-preview-header">
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
            <Crosshair size={22} color="#f43f5e" />
            <h3 id="commander-damage-title" style={{ margin: 0, fontSize: "1.15rem", color: "#f8fafc" }}>
              {tr("Danni da Comandante (CR 903.10)", "Commander Damage Tracking (CR 903.10)")}
            </h3>
          </div>
          <button
            type="button"
            className="duel-button"
            onClick={onClose}
            aria-label={tr("Chiudi", "Close")}
          >
            <X size={16} />
          </button>
        </div>

        {/* Info Banner */}
        <div className="duel-damage-rule-banner">
          <ShieldAlert size={16} color="#fbbf24" style={{ flexShrink: 0 }} />
          <span>
            {tr(
              "I danni da combattimento inflitti da ciascun comandante a un giocatore vengono conteggiati separatamente per l'intera partita. Un giocatore che subisce 21 o più danni da combattimento dallo stesso comandante perde la partita (SBA CR 704.6c / CR 903.10).",
              "Combat damage dealt by each commander to a player is tracked separately for the whole game. A player dealt 21 or more combat damage by the same commander loses the game (CR 704.6c / CR 903.10)."
            )}
          </span>
        </div>

        {/* Global Controls & Receiver Tabs */}
        <div className="duel-damage-top-bar">
          <div className="duel-damage-player-tabs">
            {activePlayers.map((p) => {
              const isSelected = p.id === targetPlayer?.id;
              // Check if player has lethal from any commander
              const maxDmg = Array.from(commanderMap.values())
                .filter((c) => c.owner !== p.id)
                .reduce((max, c) => Math.max(max, getDamageFor(c.id, p.id)), 0);
              const isLethal = maxDmg >= 21;

              return (
                <button
                  key={p.id}
                  type="button"
                  className={`duel-damage-player-tab ${isSelected ? "active" : ""} ${isLethal ? "has-lethal" : ""}`}
                  onClick={() => setSelectedReceiverId(p.id)}
                >
                  <span
                    className="duel-tab-dot"
                    style={{ background: seatColors[p.color] }}
                  />
                  <span className="duel-tab-name">
                    {p.name} {p.id === view.me ? tr("(Tu)", "(You)") : ""}
                  </span>
                  <span className="duel-tab-life">❤️ {p.life}</span>
                  {isLethal && <Skull size={13} color="#f43f5e" className="animate-pulse" />}
                </button>
              );
            })}
          </div>

          <label className="duel-check" style={{ fontSize: "0.78rem", color: "#e2e8f0", margin: 0 }}>
            <input
              type="checkbox"
              checked={adjustLife}
              onChange={(e) => setAdjustLife(e.target.checked)}
            />
            <span>{tr("Aggiorna contemporaneamente i punti vita", "Also update life total")}</span>
          </label>
        </div>

        {/* Damage List for Selected Receiver */}
        <div className="duel-damage-content-body">
          {opposingCommanders.length === 0 ? (
            <div className="duel-empty-preview">
              <p>{tr("Nessun comandante avversario registrato in questa partita.", "No opponent commanders registered in this match.")}</p>
            </div>
          ) : (
            <div className="duel-damage-commanders-grid">
              {opposingCommanders.map((cmd) => {
                const owner = view.players.find((p) => p.id === cmd.owner);
                const damage = getDamageFor(cmd.id, targetPlayer.id);
                const isLethal = damage >= 21;
                const percent = Math.min(100, Math.round((damage / 21) * 100));

                return (
                  <div
                    key={cmd.id}
                    className={`duel-damage-card-row ${isLethal ? "is-lethal" : ""}`}
                  >
                    {/* Artwork & Info */}
                    <div className="duel-damage-row-left">
                      <div className="duel-damage-art-thumb">
                        <DuelArtwork info={cmd.info} face={cmd.face ?? 0} privateCard={false} />
                      </div>
                      <div className="duel-damage-details">
                        <div className="duel-damage-cmd-name">
                          <strong>{cmd.info.name}</strong>
                          <span className="duel-tax-badge-pill small">
                            +{ (cmd.commander_casts ?? 0) * 2 }
                          </span>
                        </div>
                        <div className="duel-damage-cmd-owner" style={{ color: seatColors[owner?.color ?? 0] }}>
                          {tr("Comandante di: ", "Commander of: ")}
                          {owner?.name || "—"}
                        </div>
                      </div>
                    </div>

                    {/* Progress Bar & Counter */}
                    <div className="duel-damage-row-center">
                      <div className="duel-damage-numbers">
                        <span className={`duel-damage-amount ${isLethal ? "lethal-text" : ""}`}>
                          {damage}
                        </span>
                        <span className="duel-damage-max">/ 21</span>
                        {isLethal && (
                          <span className="duel-lethal-pill">
                            <Skull size={12} /> {tr("SCONFITTA (CR 903.10)", "LETHAL (CR 903.10)")}
                          </span>
                        )}
                      </div>

                      <div className="duel-damage-progress-track">
                        <div
                          className={`duel-damage-progress-fill ${isLethal ? "lethal" : damage >= 15 ? "warning" : ""}`}
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                    </div>

                    {/* Quick +/- Action Buttons */}
                    <div className="duel-damage-row-actions">
                      <button
                        type="button"
                        className="duel-damage-btn sub"
                        disabled={damage === 0}
                        onClick={() => void handleApplyDamage(cmd, -5)}
                        title={tr("Sottrai 5 danni", "Subtract 5 damage")}
                      >
                        −5
                      </button>
                      <button
                        type="button"
                        className="duel-damage-btn sub"
                        disabled={damage === 0}
                        onClick={() => void handleApplyDamage(cmd, -1)}
                        title={tr("Sottrai 1 danno", "Subtract 1 damage")}
                      >
                        −1
                      </button>
                      <button
                        type="button"
                        className="duel-damage-btn add"
                        onClick={() => void handleApplyDamage(cmd, 1)}
                        title={tr("Aggiungi 1 danno da combattimento", "Add 1 combat damage")}
                      >
                        +1
                      </button>
                      <button
                        type="button"
                        className="duel-damage-btn add"
                        onClick={() => void handleApplyDamage(cmd, 5)}
                        title={tr("Aggiungi 5 danni da combattimento", "Add 5 combat damage")}
                      >
                        +5
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="duel-preview-footer" style={{ justifyContent: "space-between" }}>
          <span style={{ fontSize: "0.75rem", color: "#94a3b8" }}>
            {tr("I danni non da combattimento (es. spari diretti) riducono la vita ma NON contano per i 21 danni da comandante.", "Non-combat damage reduces life but does NOT count toward the 21 commander damage limit.")}
          </span>
          <button
            type="button"
            className="duel-button primary"
            onClick={onClose}
          >
            {tr("Chiudi", "Close")}
          </button>
        </div>
      </div>
    </div>
  );
}
