import React from "react";
import { Crown, Zap } from "lucide-react";
import { DuelCard, Send, Translator, cardDragType } from "./types";
import { DuelArtwork } from "./DuelArtwork";

interface CommandZoneDockProps {
  myCommanders: DuelCard[];
  send: Send;
  tr: Translator;
  previewCard: (card: DuelCard) => void;
  showFeedback: (text: string, type?: "info" | "warning" | "error") => void;
  hasPriority: boolean;
  onCastCommander: (cmd: DuelCard) => void;
  onSelectOnBoard?: (cardId: string) => void;
  onDragState: (dragging: boolean, ids?: string[], card?: DuelCard) => void;
}

export function CommandZoneDock({
  myCommanders,
  send,
  tr,
  previewCard,
  showFeedback,
  onCastCommander,
  onSelectOnBoard,
  onDragState,
}: CommandZoneDockProps) {
  if (myCommanders.length === 0) return null;

  return (
    <aside
      className="duel-command-zone-dock"
      aria-label={tr("Zona di Comando", "Command Zone")}
    >
      <div className="duel-command-dock-header">
        <Crown size={14} color="#f59e0b" />
        <span>{tr("ZONA DI COMANDO", "COMMAND ZONE")}</span>
      </div>

      <div className="duel-command-cards-list">
        {myCommanders.map((cmd) => {
          const casts = cmd.commander_casts ?? 0;
          const tax = casts * 2;
          const isInCommand = cmd.zone === "command";
          const isOnBattlefield = cmd.zone === "battlefield";
          const isInGrave = cmd.zone === "graveyard";
          const isInExile = cmd.zone === "exile";
          const isInHand = cmd.zone === "hand";

          const handleDragStart = (e: React.DragEvent) => {
            if (!isInCommand) return;
            const payload = JSON.stringify([cmd.id]);
            try {
              e.dataTransfer.setData(cardDragType, payload);
              e.dataTransfer.setData("text/plain", payload);
              e.dataTransfer.effectAllowed = "copyMove";
            } catch {
              // Ignore restriction
            }
            onDragState(true, [cmd.id], cmd);
          };

          const handleDragEnd = () => {
            onDragState(false);
          };

          return (
            <div
              key={cmd.id}
              className={`duel-command-card-frame ${
                isInCommand
                  ? "is-in-command"
                  : isOnBattlefield
                  ? "is-on-field"
                  : isInGrave
                  ? "is-in-grave"
                  : isInExile
                  ? "is-in-exile"
                  : "is-other-zone"
              }`}
              title={`${cmd.info.name} — ${
                isInCommand
                  ? tr("Nella Zona di Comando", "In Command Zone")
                  : isOnBattlefield
                  ? tr("Sul Campo di Battaglia", "On Battlefield")
                  : isInGrave
                  ? tr("Nel Cimitero", "In Graveyard")
                  : isInExile
                  ? tr("In Esilio", "In Exile")
                  : tr("In Mano", "In Hand")
              }`}
            >
              {/* Card Thumbnail / Art */}
              <div
                className="duel-command-art-box"
                draggable={isInCommand}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
                onClick={() => {
                  if (isOnBattlefield && onSelectOnBoard) {
                    onSelectOnBoard(cmd.id);
                  } else {
                    previewCard(cmd);
                  }
                }}
                role="button"
                tabIndex={0}
              >
                <DuelArtwork info={cmd.info} face={cmd.face ?? 0} privateCard={false} />

                {/* Crown Icon Overlay */}
                <div className="duel-cmd-crown-badge">
                  <Crown size={13} />
                </div>

                {/* Tax Badge */}
                <div
                  className={`duel-cmd-tax-badge ${tax > 0 ? "has-tax" : ""}`}
                  title={tr(
                    `Lanciato ${casts} volte. Tassa attuale: +{${tax}} mana generico (CR 903.8).`,
                    `Cast ${casts} times. Current tax: +{${tax}} generic mana (CR 903.8).`
                  )}
                >
                  +{tax}
                </div>

                {/* Zone Indicator Overlay */}
                {!isInCommand && (
                  <div className="duel-cmd-status-overlay">
                    {isOnBattlefield ? (
                      <span className="status-pill field">⚔️ {tr("Sul Campo", "On Field")}</span>
                    ) : isInGrave ? (
                      <span className="status-pill grave">🪦 {tr("Cimitero", "Grave")}</span>
                    ) : isInExile ? (
                      <span className="status-pill exile">🌌 {tr("Esilio", "Exile")}</span>
                    ) : isInHand ? (
                      <span className="status-pill hand">🖐️ {tr("In Mano", "In Hand")}</span>
                    ) : null}
                  </div>
                )}
              </div>

              {/* Bottom Card Title & Quick Cast Action */}
              <div className="duel-command-card-footer">
                <span
                  className="duel-command-name-label"
                  onClick={() => previewCard(cmd)}
                  title={cmd.info.name}
                >
                  {cmd.info.name}
                </span>

                {isInCommand ? (
                  <button
                    type="button"
                    className="duel-cmd-cast-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCastCommander(cmd);
                    }}
                    title={tr(
                      `Lancia ${cmd.info.name} dalla Zona di Comando (Tassa: +{${tax}})`,
                      `Cast ${cmd.info.name} from Command Zone (Tax: +{${tax}})`
                    )}
                  >
                    <Zap size={11} />
                    <span>
                      {tr("Lancia", "Cast")}
                      {tax > 0 ? ` (+${tax})` : ""}
                    </span>
                  </button>
                ) : (isInGrave || isInExile) ? (
                  <button
                    type="button"
                    className="duel-cmd-return-btn"
                    onClick={async (e) => {
                      e.stopPropagation();
                      await send({
                        type: "command_zone_choice",
                        card: cmd.id,
                        to_command: true,
                      });
                      showFeedback(
                        tr(
                          `👑 ${cmd.info.name} è tornato nella Zona di Comando!`,
                          `👑 ${cmd.info.name} returned to Command Zone!`
                        ),
                        "info"
                      );
                    }}
                    title={tr(
                      "Rimetti il comandante nella Zona di Comando (CR 903.9)",
                      "Return commander to Command Zone (CR 903.9)"
                    )}
                  >
                    <Crown size={11} />
                    <span>{tr("Zona Comando", "Command Zone")}</span>
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
