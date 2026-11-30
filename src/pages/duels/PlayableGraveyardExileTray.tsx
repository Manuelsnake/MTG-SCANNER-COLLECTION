import React from "react";
import { Zap, Sparkles, Skull } from "lucide-react";
import { DuelCard, Translator } from "./types";
import { DuelArtwork } from "./DuelArtwork";
import { ManaPips } from "./ManaPips";

interface PlayableGraveyardExileTrayProps {
  cards: { card: DuelCard; source: "graveyard" | "exile"; keyword: string }[];
  onCast: (card: DuelCard) => void;
  onPreview: (card: DuelCard) => void;
  tr: Translator;
}

export function detectPlayableSpecialCards(publicCards: DuelCard[], myId: string): { card: DuelCard; source: "graveyard" | "exile"; keyword: string }[] {
  const result: { card: DuelCard; source: "graveyard" | "exile"; keyword: string }[] = [];

  for (const card of publicCards) {
    if (card.owner !== myId) continue;
    const oracle = (card.info.oracle || "").toLowerCase();
    const typeLine = (card.info.type_line || "").toLowerCase();

    if (card.zone === "graveyard") {
      if (oracle.includes("flashback") || oracle.includes("colpo baleno")) {
        result.push({ card, source: "graveyard", keyword: "Flashback" });
      } else if (oracle.includes("retrace") || oracle.includes("ripercorrere")) {
        result.push({ card, source: "graveyard", keyword: "Retrace" });
      } else if (oracle.includes("jump-start") || oracle.includes("avvio rapido")) {
        result.push({ card, source: "graveyard", keyword: "Jump-start" });
      } else if (oracle.includes("unearth") || oracle.includes("dissotterrare")) {
        result.push({ card, source: "graveyard", keyword: "Unearth" });
      } else if (oracle.includes("escape") || oracle.includes("fuga")) {
        result.push({ card, source: "graveyard", keyword: "Escape" });
      } else if (oracle.includes("disturb") || oracle.includes("disturba")) {
        result.push({ card, source: "graveyard", keyword: "Disturb" });
      } else if (oracle.includes("encore") || oracle.includes("bis")) {
        result.push({ card, source: "graveyard", keyword: "Encore" });
      } else if (oracle.includes("aftermath")) {
        result.push({ card, source: "graveyard", keyword: "Aftermath" });
      }
    } else if (card.zone === "exile") {
      if (typeLine.includes("adventure") || oracle.includes("adventure") || oracle.includes("avventura")) {
        result.push({ card, source: "exile", keyword: "Adventure" });
      } else if (oracle.includes("foretell") || oracle.includes("predire")) {
        result.push({ card, source: "exile", keyword: "Foretell" });
      } else if (oracle.includes("plot") || oracle.includes("tramare")) {
        result.push({ card, source: "exile", keyword: "Plot" });
      } else if (oracle.includes("you may play") || oracle.includes("puoi giocare") || oracle.includes("you may cast") || oracle.includes("puoi lanciare")) {
        result.push({ card, source: "exile", keyword: "Impulse" });
      }
    }
  }

  return result;
}

export const PlayableGraveyardExileTray: React.FC<PlayableGraveyardExileTrayProps> = ({
  cards,
  onCast,
  onPreview,
  tr,
}) => {
  if (cards.length === 0) return null;

  return (
    <div
      className="duel-playable-special-tray animate-fade-in"
      aria-label={tr("Carte giocabili da Cimitero o Esilio", "Castable from Graveyard or Exile")}
    >
      <div className="duel-special-tray-header">
        <Sparkles size={12} className="text-amber-400" />
        <span>{tr("GIOCABILI DA CIMITERO / ESILIO", "CASTABLE FROM GRAVE / EXILE")} ({cards.length})</span>
      </div>

      <div className="duel-special-tray-list">
        {cards.map(({ card, source, keyword }) => (
          <div
            key={card.id}
            className={`duel-special-card-pill ${source === "graveyard" ? "is-grave" : "is-exile"}`}
            onClick={() => onPreview(card)}
            title={`${card.info.name} (${keyword} - ${source === "graveyard" ? tr("Cimitero", "Graveyard") : tr("Esilio", "Exile")})`}
          >
            <div className="duel-special-card-thumb">
              <DuelArtwork info={card.info} face={card.face ?? 0} privateCard={false} />
            </div>

            <div className="duel-special-card-info">
              <div style={{ display: "flex", alignItems: "center", gap: "0.3rem" }}>
                <span className="duel-special-keyword-badge">
                  {source === "graveyard" ? <Skull size={9} /> : <Sparkles size={9} />}
                  {keyword}
                </span>
                {card.info.mana_cost && (
                  <ManaPips cost={card.info.mana_cost} size="xs" />
                )}
              </div>
              <span className="duel-special-card-title">{card.info.name}</span>
            </div>

            <button
              type="button"
              className="duel-special-cast-btn"
              onClick={(e) => {
                e.stopPropagation();
                onCast(card);
              }}
              title={tr(`Lancia ${card.info.name}`, `Cast ${card.info.name}`)}
            >
              <Zap size={10} />
              <span>{tr("Lancia", "Cast")}</span>
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};
