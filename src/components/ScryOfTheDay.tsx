import { useState } from "react";
import { BookOpen, ExternalLink, RotateCw, Sparkles } from "lucide-react";
import {
  getCategoryBadge,
  getDailyScry,
  getRandomScry,
  type ScryEntry,
} from "../data/scryOfTheDay";

interface ScryOfTheDayProps {
  language: string;
}

export function ScryOfTheDay({ language }: ScryOfTheDayProps) {
  const isIt = language === "it";
  const [scry, setScry] = useState<ScryEntry>(() => getDailyScry(new Date()));
  const [isRotating, setIsRotating] = useState(false);

  const badge = getCategoryBadge(scry.category, isIt ? "it" : "en");
  const title = isIt ? scry.title.it : scry.title.en;
  const text = isIt ? scry.text.it : scry.text.en;

  const handleNext = () => {
    setIsRotating(true);
    setScry(getRandomScry(scry.id));
    setTimeout(() => setIsRotating(false), 240);
  };

  return (
    <section className="workspace-panel scry-of-the-day-panel">
      <header className="workspace-section-header">
        <div>
          <p className="workspace-kicker">
            <Sparkles size={14} /> {isIt ? "Sapienza Arcana" : "Arcane Wisdom"}
          </p>
          <h2>{isIt ? "Lo Scry del Giorno" : "Scry of the Day"}</h2>
        </div>
        <button
          type="button"
          className="workspace-text-button scry-shuffle-btn"
          onClick={handleNext}
          title={isIt ? "Scopri un'altra curiosità" : "Discover another fact"}
        >
          <RotateCw size={15} className={isRotating ? "animate-spin" : ""} />
          <span>{isIt ? "Altra curiosità" : "Shuffle"}</span>
        </button>
      </header>

      <div className="scry-body">
        <div className="scry-meta-row">
          <span
            className="scry-category-badge"
            style={{
              borderColor: badge.color,
              color: badge.color,
              background: `${badge.color}18`,
            }}
          >
            <span>{badge.icon}</span>
            <span>{badge.label}</span>
          </span>

          {scry.tag && <span className="scry-tag-pill">{scry.tag}</span>}
        </div>

        <h3 className="scry-title">{title}</h3>

        <p className="scry-text">{text}</p>

        {scry.ruleOrSource && (
          <footer className="scry-footer">
            <div className="scry-source">
              <BookOpen size={13} className="shrink-0 text-slate-400" />
              <span className="font-mono text-xs text-slate-300">
                {scry.ruleOrSource}
              </span>
            </div>
            {scry.sourceUrl && (
              <a
                href={scry.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="scry-source-link"
                title={isIt ? "Consulta la fonte ufficiale" : "View official source"}
              >
                <span>{isIt ? "Fonte ufficiale" : "Official source"}</span>
                <ExternalLink size={12} />
              </a>
            )}
          </footer>
        )}
      </div>
    </section>
  );
}
