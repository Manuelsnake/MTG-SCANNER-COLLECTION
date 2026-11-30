import { Crown } from "lucide-react";
import { DuelCard, Translator, zoneLabel } from "./types";
import { DuelArtwork } from "./DuelArtwork";

interface CommanderZonePromptModalProps {
  card: DuelCard;
  targetZone: "graveyard" | "exile" | "hand" | "library";
  onChoice: (toCommand: boolean) => Promise<void>;
  tr: Translator;
}

export function CommanderZonePromptModal({
  card,
  targetZone,
  onChoice,
  tr,
}: CommanderZonePromptModalProps) {
  const tax = (card.commander_casts ?? 0) * 2;
  const zoneName =
    targetZone === "library"
      ? tr("Grimorio", "Library")
      : zoneLabel(targetZone, tr);

  return (
    <div
      className="duel-commander-zone-modal animate-fade-in"
      role="dialog"
      aria-labelledby="commander-zone-title"
    >
      <div className="duel-commander-zone-box">
        <div className="duel-commander-zone-header">
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <Crown size={22} color="#f59e0b" />
            <h3 id="commander-zone-title" style={{ margin: 0, fontSize: "1.1rem", color: "#f8fafc" }}>
              {tr("Destinazione Comandante (CR 903.9)", "Commander Destination (CR 903.9)")}
            </h3>
          </div>
          <span className="duel-tax-badge-pill" title={tr("Tassa attuale", "Current Tax")}>
            +{tax}
          </span>
        </div>

        <div className="duel-commander-zone-body">
          <div className="duel-commander-card-preview">
            <DuelArtwork info={card.info} face={card.face ?? 0} privateCard={false} />
          </div>

          <div className="duel-commander-zone-desc">
            <h4 style={{ margin: "0 0 0.35rem 0", fontSize: "1.05rem", color: "#fbbf24" }}>
              {card.info.name}
            </h4>

            <p style={{ margin: "0 0 0.65rem 0", fontSize: "0.82rem", color: "#cbd5e1", lineHeight: 1.45 }}>
              {targetZone === "graveyard"
                ? tr(
                    "Il tuo comandante sta andando nel cimitero. In base alla regola CR 903.9a (State-Based Action), puoi scegliere di rimetterlo nella Zona di Comando oppure lasciarlo nel cimitero (es. per innescare abilità di morte o rianimazione).",
                    "Your commander is moving to the graveyard. Under CR 903.9a, you may choose to return it to the Command Zone or leave it in the graveyard."
                  )
                : targetZone === "exile"
                ? tr(
                    "Il tuo comandante sta andando in esilio. In base alla regola CR 903.9a, puoi scegliere di rimetterlo nella Zona di Comando oppure lasciarlo in esilio.",
                    "Your commander is moving to exile. Under CR 903.9a, you may choose to return it to the Command Zone or leave it in exile."
                  )
                : tr(
                    `Il tuo comandante sta andando in ${zoneName}. In base alla regola CR 903.9b, puoi scegliere di farlo tornare invece nella Zona di Comando.`,
                    `Your commander is moving to ${zoneName}. Under CR 903.9b, you may choose to return it to the Command Zone instead.`
                  )}
            </p>

            <div className="duel-commander-tax-notice">
              ℹ️{" "}
              {tr(
                `Tassa attuale: +{${tax}}. La tassa aumenta di {2} solo quando viene lanciato dalla zona di comando. Lo spostamento tra zone non aumenta la tassa.`,
                `Current tax: +{${tax}}. Tax increases by {2} only when cast from the command zone. Zone transitions do not increase the tax.`
              )}
            </div>
          </div>
        </div>

        <div className="duel-commander-zone-actions">
          <button
            type="button"
            className="duel-btn-command-return"
            onClick={() => void onChoice(true)}
          >
            <Crown size={16} />
            <span>{tr("⚡ Sposta nella Zona di Comando", "⚡ Return to Command Zone")}</span>
          </button>

          <button
            type="button"
            className="duel-btn-leave-zone"
            onClick={() => void onChoice(false)}
          >
            <span>{tr(`Lascia in ${zoneName}`, `Leave in ${zoneName}`)}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
