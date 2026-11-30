import React from "react";
import { Sparkles, Layers } from "lucide-react";
import { DuelCard, Translator } from "./types";
import { DuelArtwork } from "./DuelArtwork";

interface ExileDockProps {
  cards: DuelCard[];
  onOpen: () => void;
  onDrop: (e: React.DragEvent<HTMLElement>) => void;
  allowDrop: (e: React.DragEvent<HTMLElement>) => void;
  tr: Translator;
  disabled?: boolean;
}

export const ExileDock: React.FC<ExileDockProps> = ({
  cards,
  onOpen,
  onDrop,
  allowDrop,
  tr,
}) => {
  const topCard = cards.length > 0 ? cards[cards.length - 1] : null;

  return (
    <div
      className="duel-exile-dock"
      onDragOver={allowDrop}
      onDrop={onDrop}
      onClick={onOpen}
      role="button"
      tabIndex={0}
      title={tr(
        `Esilio (${cards.length} carte). Fai clic per aprire la lista. Trascina una carta qui per esiliarla.`,
        `Exile (${cards.length} cards). Click to inspect. Drag cards here to exile.`
      )}
    >
      <div className="duel-exile-dock-inner">
        {topCard ? (
          <div className="duel-exile-art-frame">
            <DuelArtwork info={topCard.info} face={topCard.face ?? 0} privateCard={false} />
            <div className="duel-exile-overlay-badge">
              <Sparkles size={13} color="#c084fc" />
              <span>{cards.length}</span>
            </div>
            <div className="duel-exile-card-name" title={topCard.info.name}>
              {topCard.info.name}
            </div>
          </div>
        ) : (
          <div className="duel-exile-empty-frame">
            <Sparkles size={20} className="text-purple-400" />
            <span className="duel-exile-label">{tr("ESILIO", "EXILE")}</span>
            <span className="duel-exile-count">0</span>
          </div>
        )}
      </div>

      <div className="duel-exile-footer-pill">
        <Layers size={11} />
        <span>{tr("Esilio", "Exile")} ({cards.length})</span>
      </div>
    </div>
  );
};
