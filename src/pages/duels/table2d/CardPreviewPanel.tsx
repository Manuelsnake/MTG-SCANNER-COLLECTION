import { memo, useEffect, useState } from "react";
import {
  Eye,
  X,
  ChevronDown,
  ChevronRight,
  Sparkles,
  Shield,
  RotateCw,
  Zap,
  ArrowUpRight,
  Skull,
  Ban,
  Hand,
  Swords,
} from "lucide-react";
import { ManaPips } from "../ManaPips";
import { safeDuelImage, scryfallNamedFallback } from "../artwork";
import { fetchCardByName } from "../duelCardResolver";
import type { CompactCardData } from "./table2dTypes";
import type { Destination } from "../types";

interface CardPreviewPanelProps {
  card: CompactCardData | null;
  localPlayerId?: string;
  onClose?: () => void;
  onTapCard?: (card: CompactCardData) => void;
  onPlayLand?: (card: CompactCardData) => void;
  onCastSpell?: (card: CompactCardData) => void;
  onToggleAttacker?: (card: CompactCardData) => void;
  onOpenPlaneswalker?: (card: CompactCardData) => void;
  onAddCounter?: (card: CompactCardData, name: string, delta: number) => void;
  onMoveZone?: (card: CompactCardData, to: Destination) => void;
  tr?: (itStr: string, enStr: string) => string;
}

export const CardPreviewPanel = memo(function CardPreviewPanel({
  card,
  localPlayerId,
  onClose,
  onTapCard,
  onPlayLand,
  onCastSpell,
  onToggleAttacker,
  onOpenPlaneswalker,
  onAddCounter,
  onMoveZone,
  tr = (itStr: string) => itStr,
}: CardPreviewPanelProps) {
  // Asynchronous card detail enrichment (Oracle text, hi-res image, p/t)
  const [enriched, setEnriched] = useState<{
    oracleText?: string | null;
    imageUrl?: string | null;
    typeLine?: string | null;
    manaCost?: string | null;
    power?: string | null;
    toughness?: string | null;
  } | null>(null);

  useEffect(() => {
    if (!card) {
      setEnriched(null);
      return;
    }
    if (!card.oracleText || !card.imageUrl) {
      let active = true;
      void fetchCardByName(card.name, card.rawCard?.info.printing, "it").then((res) => {
        if (!active || !res) return;
        setEnriched({
          oracleText: (res.printed_text || res.oracle_text)?.slice(0, 3000) || null,
          imageUrl: safeDuelImage(res.image_url),
          typeLine: res.type_line || null,
          manaCost: res.mana_cost || null,
          power: res.power || null,
          toughness: res.toughness || null,
        });
      });
      return () => {
        active = false;
      };
    } else {
      setEnriched(null);
    }
  }, [card?.id, card?.name, card?.oracleText, card?.imageUrl]);

  const activeOracleText = card?.oracleText || enriched?.oracleText;
  const activeImageUrl = card?.imageUrl || enriched?.imageUrl;
  const activeTypeLine = card?.typeLine || enriched?.typeLine;
  const activeManaCost = card?.manaCost || enriched?.manaCost;
  const activePower = card?.power ?? enriched?.power;
  const activeToughness = card?.toughness ?? enriched?.toughness;

  const hasValidPt = Boolean(
    activePower != null &&
    activeToughness != null &&
    activePower !== "null" &&
    activeToughness !== "null" &&
    String(activePower).trim() !== ""
  );

  const ptString = hasValidPt ? `${activePower}/${activeToughness}` : null;

  // Rule-based classification (CR 110.1)
  const raw = card?.rawCard;
  const typeLine = (activeTypeLine || raw?.info.type_line || "").toLowerCase();
  const isInstantOrSorcery =
    typeLine.includes("instant") ||
    typeLine.includes("sorcery") ||
    typeLine.includes("istantaneo") ||
    typeLine.includes("stregoneria");
  const isCreature =
    typeLine.includes("creature") ||
    typeLine.includes("creatura") ||
    hasValidPt;
  const isPlaneswalker =
    typeLine.includes("planeswalker") || Boolean(card?.loyalty);
  const isLand = typeLine.includes("land") || typeLine.includes("terra");

  const isHand = raw ? raw.zone === "hand" : card?.zone === "hand";
  const isBattlefield = raw ? raw.zone === "battlefield" : !isHand;
  const isPermanent = isBattlefield && !isInstantOrSorcery;
  const isLocalControlled =
    !raw || !localPlayerId || raw.controller === localPlayerId;
  const canTap = isPermanent && isLocalControlled;

  const [isCollapsed, setIsCollapsed] = useState(false);

  useEffect(() => {
    if (card) {
      setIsCollapsed(false);
    }
  }, [card?.id]);

  if (!card) {
    return null;
  }

  return (
    <aside
      className={`c2d-panel c2d-panel-preview ${isCollapsed ? "c2d-panel-collapsed" : ""}`}
      aria-label="Pannello anteprima carta"
    >
      <div
        className="c2d-panel-header cursor-pointer select-none"
        onClick={() => setIsCollapsed((prev) => !prev)}
        title={isCollapsed ? "Espandi dettagli" : "Comprimi dettagli"}
      >
        <div className="flex items-center gap-2">
          <Eye size={15} className="text-amber-400" />
          <span className="c2d-panel-title">Dettagli & Azioni</span>
          {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
        </div>
        {onClose && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            className="c2d-panel-close-btn"
            title="Chiudi pannello"
            aria-label="Chiudi pannello"
          >
            <X size={14} />
          </button>
        )}
      </div>

      {!isCollapsed && (
        <div className="c2d-panel-content">
          <div className="c2d-preview-card-frame">
            {/* Title & Mana Cost */}
            <div className="c2d-preview-card-title-bar">
              <span className="c2d-preview-title" title={card.name}>
                {card.name}
              </span>
              {activeManaCost && (
                <span className="c2d-preview-cost">
                  <ManaPips cost={activeManaCost} />
                </span>
              )}
            </div>

            {/* Artwork Frame */}
            <div className="c2d-preview-art-wrapper">
              {activeImageUrl ||
              (card.name ? scryfallNamedFallback(card.name) : null) ? (
                <img
                  src={
                    activeImageUrl || scryfallNamedFallback(card.name)!
                  }
                  alt={card.name}
                  className="c2d-preview-art-img"
                  crossOrigin="anonymous"
                />
              ) : (
                <div className="c2d-preview-art-fallback">
                  <Sparkles size={28} className="text-amber-300 opacity-60" />
                </div>
              )}
            </div>

            {/* Type Line */}
            {activeTypeLine && (
              <div className="c2d-preview-typeline">
                <span>{activeTypeLine}</span>
              </div>
            )}

            {/* Oracle Text Box */}
            <div className="c2d-preview-oracle-box">
              {activeOracleText ? (
                activeOracleText.split("\n").map((line, idx) => (
                  <p key={idx} className="c2d-preview-oracle-line">
                    {line}
                  </p>
                ))
              ) : (
                <p className="c2d-preview-oracle-empty">
                  Nessun testo Oracle disponibile.
                </p>
              )}
            </div>

            {/* Stats Badges */}
            {(ptString || card.loyalty) && (
              <div className="c2d-preview-stats-bar">
                {ptString && (
                  <div className="c2d-preview-pt-badge">
                    <span>{ptString}</span>
                  </div>
                )}
                {card.loyalty && (
                  <div className="c2d-preview-loyalty-badge">
                    <Shield size={12} className="mr-1" />
                    <span>{card.loyalty}</span>
                  </div>
                )}
              </div>
            )}

            {/* Contextual Actions Bar */}
            <div className="mt-2 pt-2 border-t border-amber-900/30 flex flex-col gap-1.5">
              {/* 1. SE LA CARTA È IN MANO */}
              {isHand && isLocalControlled && (
                <div className="flex flex-col gap-1">
                  {isLand ? (
                    <button
                      onClick={() => onPlayLand?.(card)}
                      className="px-2.5 py-1.5 bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-500/50 rounded text-xs text-emerald-200 flex items-center justify-center gap-1.5 transition cursor-pointer font-semibold"
                      title="Gioca questa terra sul campo di battaglia"
                    >
                      <ArrowUpRight size={13} className="text-emerald-300" />
                      <span>{tr("Gioca Terra (CR 305)", "Play Land")}</span>
                    </button>
                  ) : (
                    <button
                      onClick={() => onCastSpell?.(card)}
                      className="px-2.5 py-1.5 bg-amber-600/30 hover:bg-amber-600/50 border border-amber-500/60 rounded text-xs text-amber-200 flex items-center justify-center gap-1.5 transition cursor-pointer font-semibold"
                      title="Lancia questa magia in pila"
                    >
                      <Zap size={13} className="text-amber-300" />
                      <span>{tr("Lancia Magia in Pila", "Cast Spell")}</span>
                    </button>
                  )}

                  <div className="flex gap-1 mt-0.5">
                    <button
                      onClick={() => onMoveZone?.(card, "graveyard")}
                      className="flex-1 px-2 py-1 bg-stone-800/80 hover:bg-stone-700/80 border border-stone-600/40 rounded text-[11px] text-stone-300 flex items-center justify-center gap-1 transition cursor-pointer"
                      title="Scarta al cimitero"
                    >
                      <Skull size={11} className="text-rose-400" />
                      <span>{tr("Scarta", "Discard")}</span>
                    </button>
                    <button
                      onClick={() => onMoveZone?.(card, "exile")}
                      className="flex-1 px-2 py-1 bg-stone-800/80 hover:bg-stone-700/80 border border-stone-600/40 rounded text-[11px] text-stone-300 flex items-center justify-center gap-1 transition cursor-pointer"
                      title="Esilia dalla mano"
                    >
                      <Ban size={11} className="text-sky-400" />
                      <span>{tr("Esilia", "Exile")}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* 2. SE LA CARTA È UN PERMANENTE SUL CAMPO */}
              {isBattlefield && isLocalControlled && (
                <div className="flex flex-col gap-1">
                  {/* TAP / STAP (CR 701.21) - Strictly only if permanent! */}
                  {canTap && (
                    <button
                      onClick={() => onTapCard?.(card)}
                      className="px-2.5 py-1 bg-amber-600/20 hover:bg-amber-600/40 border border-amber-500/40 rounded text-xs text-amber-200 flex items-center justify-center gap-1.5 transition cursor-pointer"
                      title="TAP o STAP permanente"
                    >
                      <RotateCw
                        size={12}
                        className={
                          card.tapped
                            ? "rotate-90 text-amber-400"
                            : "text-amber-200"
                        }
                      />
                      <span>{card.tapped ? tr("Stappa", "Untap") : tr("Tappa (90°)", "Tap (90°)")}</span>
                    </button>
                  )}

                  {/* Planeswalker Loyalty Modal Button */}
                  {isPlaneswalker && (
                    <button
                      onClick={() => onOpenPlaneswalker?.(card)}
                      className="px-2.5 py-1 bg-purple-600/25 hover:bg-purple-600/40 border border-purple-500/50 rounded text-xs text-purple-200 flex items-center justify-center gap-1.5 transition cursor-pointer font-semibold"
                      title="Apri le abilità di fedeltà (CR 606)"
                    >
                      <Shield size={12} className="text-purple-300" />
                      <span>{tr("Abilità di Fedeltà (CR 606)", "Loyalty Abilities")}</span>
                    </button>
                  )}

                  {/* Creature Combat Attacker Toggle */}
                  {isCreature && (
                    <button
                      onClick={() => onToggleAttacker?.(card)}
                      className="px-2.5 py-1 bg-rose-600/20 hover:bg-rose-600/40 border border-rose-500/40 rounded text-xs text-rose-200 flex items-center justify-center gap-1.5 transition cursor-pointer"
                      title="Dichiara attaccante"
                    >
                      <Swords size={12} className="text-rose-400" />
                      <span>
                        {card.attacking
                          ? tr("Rimuovi da Attaccanti", "Remove Attacker")
                          : tr("Dichiara Attaccante (CR 508)", "Declare Attacker")}
                      </span>
                    </button>
                  )}

                  {/* Counters */}
                  <div className="flex gap-1">
                    <button
                      onClick={() => onAddCounter?.(card, "+1/+1", 1)}
                      className="flex-1 px-2 py-0.5 bg-stone-800/80 hover:bg-stone-700 border border-stone-600/40 rounded text-[11px] text-amber-300 flex items-center justify-center gap-1 transition cursor-pointer"
                      title="Aggiungi segnalino +1/+1"
                    >
                      <Sparkles size={10} />
                      <span>+1/+1</span>
                    </button>
                    <button
                      onClick={() => onAddCounter?.(card, "+1/+1", -1)}
                      className="flex-1 px-2 py-0.5 bg-stone-800/80 hover:bg-stone-700 border border-stone-600/40 rounded text-[11px] text-stone-400 flex items-center justify-center gap-1 transition cursor-pointer"
                      title="Rimuovi segnalino +1/+1"
                    >
                      <Sparkles size={10} />
                      <span>-1/-1</span>
                    </button>
                  </div>

                  {/* Move Zone Actions */}
                  <div className="flex gap-1 mt-0.5">
                    <button
                      onClick={() => onMoveZone?.(card, "hand")}
                      className="flex-1 px-1.5 py-0.5 bg-stone-900/80 hover:bg-stone-800 border border-stone-700/50 rounded text-[10px] text-stone-300 flex items-center justify-center gap-1 transition cursor-pointer"
                      title="Riprendi in mano"
                    >
                      <Hand size={10} className="text-amber-300" />
                      <span>{tr("In Mano", "Hand")}</span>
                    </button>
                    <button
                      onClick={() => onMoveZone?.(card, "graveyard")}
                      className="flex-1 px-1.5 py-0.5 bg-stone-900/80 hover:bg-stone-800 border border-stone-700/50 rounded text-[10px] text-rose-300 flex items-center justify-center gap-1 transition cursor-pointer"
                      title="Invia al cimitero"
                    >
                      <Skull size={10} className="text-rose-400" />
                      <span>{tr("Cimitero", "Grave")}</span>
                    </button>
                    <button
                      onClick={() => onMoveZone?.(card, "exile")}
                      className="flex-1 px-1.5 py-0.5 bg-stone-900/80 hover:bg-stone-800 border border-stone-700/50 rounded text-[10px] text-sky-300 flex items-center justify-center gap-1 transition cursor-pointer"
                      title="Sposta in esilio"
                    >
                      <Ban size={10} className="text-sky-400" />
                      <span>{tr("Esilio", "Exile")}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
});
