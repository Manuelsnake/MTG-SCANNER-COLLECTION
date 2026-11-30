import React from "react";
import { Skull, Layers } from "lucide-react";
import { DuelCard, Translator } from "./types";
import { DuelArtwork } from "./DuelArtwork";

interface GraveyardDockProps {
  cards: DuelCard[];
  onOpen: () => void;
  onDrop: (e: React.DragEvent<HTMLElement>) => void;
  allowDrop: (e: React.DragEvent<HTMLElement>) => void;
  tr: Translator;
  disabled?: boolean;
}

export const GraveyardDock: React.FC<GraveyardDockProps> = ({
  cards,
  onOpen,
  onDrop,
  allowDrop,
  tr,
}) => {
  const topCard = cards.length > 0 ? cards[cards.length - 1] : null;

  return (
    <div
      className="duel-graveyard-dock"
      onDragOver={allowDrop}
      onDrop={onDrop}
      onClick={onOpen}
      role="button"
      tabIndex={0}
      title={tr(
        `Cimitero (${cards.length} carte). Fai clic per aprire la lista. Trascina una carta qui per inviarla al cimitero.`,
        `Graveyard (${cards.length} cards). Click to inspect. Drag cards here to bury.`
      )}
    >
      <div className="duel-graveyard-dock-inner">
        {topCard ? (
          <div className="duel-graveyard-art-frame">
            <DuelArtwork info={topCard.info} face={topCard.face ?? 0} privateCard={false} />
            <div className="duel-graveyard-overlay-badge">
              <Skull size={13} color="#f87171" />
              <span>{cards.length}</span>
            </div>
            <div className="duel-graveyard-card-name" title={topCard.info.name}>
              {topCard.info.name}
            </div>
          </div>
        ) : (
          <div className="duel-graveyard-empty-frame">
            <Skull size={20} className="text-slate-500" />
            <span className="duel-graveyard-label">{tr("CIMITERO", "GRAVEYARD")}</span>
            <span className="duel-graveyard-count">0</span>
          </div>
        )}
      </div>

      <div className="duel-graveyard-footer-pill">
        <Layers size={11} />
        <span>{tr("Cimitero", "Graveyard")} ({cards.length})</span>
      </div>
    </div>
  );
};
