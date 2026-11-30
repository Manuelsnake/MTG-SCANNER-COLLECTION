import { useMemo, useState } from "react";
import { Compass, Eye, Layers, RotateCw } from "lucide-react";
import { CardImage } from "./CardImage";
import type { InventoryItemDetail } from "../types";

interface RediscoverCardProps {
  inventory: InventoryItemDetail[];
  language: string;
  onSelect: (item: InventoryItemDetail) => void;
}

export function RediscoverCard({ inventory, language, onSelect }: RediscoverCardProps) {
  const isIt = language === "it";

  // Pick an initial card deterministically based on day of year
  const initialIndex = useMemo(() => {
    if (!inventory.length) return 0;
    const now = new Date();
    const startOfYear = new Date(now.getFullYear(), 0, 0);
    const diff = now.getTime() - startOfYear.getTime();
    const dayOfYear = Math.floor(diff / (1000 * 60 * 60 * 24));
    return Math.abs(dayOfYear) % inventory.length;
  }, [inventory.length]);

  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const [isRotating, setIsRotating] = useState(false);

  const card = inventory[currentIndex];

  const handleNext = () => {
    if (inventory.length <= 1) return;
    setIsRotating(true);
    let next = Math.floor(Math.random() * inventory.length);
    if (next === currentIndex) {
      next = (next + 1) % inventory.length;
    }
    setCurrentIndex(next);
    setTimeout(() => setIsRotating(false), 240);
  };

  return (
    <section className="workspace-panel rediscover-card-panel">
      <header className="workspace-section-header">
        <div>
          <p className="workspace-kicker">
            <Compass size={14} /> {isIt ? "Dall'Archivio" : "From the Vault"}
          </p>
          <h2>{isIt ? "Carta da riscoprire" : "Card to Rediscover"}</h2>
        </div>
        {inventory.length > 1 && (
          <button
            type="button"
            className="workspace-text-button scry-shuffle-btn"
            onClick={handleNext}
            title={isIt ? "Pesca un'altra carta dalla tua collezione" : "Draw another card from your collection"}
          >
            <RotateCw size={15} className={isRotating ? "animate-spin" : ""} />
            <span>{isIt ? "Altra carta" : "Another"}</span>
          </button>
        )}
      </header>

      {card ? (
        <div className="rediscover-body">
          <div className="rediscover-card-preview">
            <CardImage
              scryfallId={card.scryfall_id}
              remoteUrl={card.image_art_crop || card.image_url}
              size={card.image_art_crop ? "art_crop" : "normal"}
              fit="cover"
              alt={card.printed_name || card.card_name}
              className="rediscover-card-image"
            />
          </div>

          <div className="rediscover-info">
            <div className="rediscover-header-meta">
              <span className="rediscover-set-badge">
                {card.set_code.toUpperCase()} #{card.collector_number}
              </span>
              <span className="rediscover-qty-badge">
                {card.quantity}× {isIt ? "in collezione" : "owned"}
              </span>
            </div>

            <h3 className="rediscover-card-title">
              {card.printed_name || card.card_name}
            </h3>

            {card.set_name && (
              <p className="rediscover-set-name">{card.set_name}</p>
            )}

            <div className="rediscover-traits">
              {card.condition && (
                <span className="rediscover-trait-pill">{card.condition}</span>
              )}
              {card.finish && (
                <span className="rediscover-trait-pill">{card.finish}</span>
              )}
              {card.language && (
                <span className="rediscover-trait-pill">{card.language.toUpperCase()}</span>
              )}
            </div>

            <button
              type="button"
              className="workspace-button is-primary rediscover-zoom-btn"
              onClick={() => onSelect(card)}
            >
              <Eye size={15} />
              <span>{isIt ? "Esamina dettagli" : "Inspect details"}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="workspace-empty rediscover-empty">
          <Layers size={28} />
          <p>{isIt ? "Nessuna carta presente" : "No cards in collection"}</p>
          <small>
            {isIt
              ? "Aggiungi carte con lo scanner o l'importazione per visualizzare qui le carte da riscoprire."
              : "Scan or import cards to see items from your collection here."}
          </small>
        </div>
      )}
    </section>
  );
}
