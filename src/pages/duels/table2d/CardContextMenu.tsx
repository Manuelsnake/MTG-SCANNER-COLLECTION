import React, { useEffect, useRef } from "react";
import {
  RotateCw,
  Swords,
  Shield,
  Sparkles,
  ArrowUpRight,
  Hand,
  Skull,
  Ban,
  Zap,
} from "lucide-react";
import { ManaPips } from "../ManaPips";
import type { CompactCardData } from "./table2dTypes";
import type { Destination } from "../types";

export interface CardContextMenuProps {
  card: CompactCardData;
  x: number;
  y: number;
  isLocalControlled: boolean;
  isMyTurn: boolean;
  hasPriority: boolean;
  onClose: () => void;
  onTapCard?: (card: CompactCardData) => void;
  onPlayLand?: (card: CompactCardData) => void;
  onCastSpell?: (card: CompactCardData) => void;
  onToggleAttacker?: (card: CompactCardData) => void;
  onToggleBlocker?: (card: CompactCardData) => void;
  onOpenPlaneswalker?: (card: CompactCardData) => void;
  onAddCounter?: (card: CompactCardData, name: string, delta: number) => void;
  onMoveZone?: (card: CompactCardData, to: Destination) => void;
  tr: (itStr: string, enStr: string) => string;
}

export const CardContextMenu: React.FC<CardContextMenuProps> = ({
  card,
  x,
  y,
  isLocalControlled,
  isMyTurn: _isMyTurn,
  hasPriority: _hasPriority,
  onClose,
  onTapCard,
  onPlayLand,
  onCastSpell,
  onToggleAttacker,
  onToggleBlocker,
  onOpenPlaneswalker,
  onAddCounter,
  onMoveZone,
  tr,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);

  // Close on outside click or Escape
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };

    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [onClose]);

  // Card type predicates
  const raw = card.rawCard;
  const typeLine = (card.typeLine || raw?.info.type_line || "").toLowerCase();
  const isInstantOrSorcery =
    typeLine.includes("instant") ||
    typeLine.includes("sorcery") ||
    typeLine.includes("istantaneo") ||
    typeLine.includes("stregoneria");
  const hasValidPt = Boolean(
    card.power != null &&
    card.toughness != null &&
    card.power !== "null" &&
    card.toughness !== "null" &&
    String(card.power).trim() !== ""
  );
  const isCreature =
    typeLine.includes("creature") ||
    typeLine.includes("creatura") ||
    hasValidPt;
  const isPlaneswalker =
    typeLine.includes("planeswalker") || Boolean(card.loyalty);
  const isLand = typeLine.includes("land") || typeLine.includes("terra");

  // Zone detection
  const isHand = raw ? raw.zone === "hand" : card.zone === "hand";
  const isBattlefield = raw ? raw.zone === "battlefield" : !isHand;
  const isPermanent = isBattlefield && !isInstantOrSorcery;
  const canTap = isPermanent && isLocalControlled;

  // Viewport clamping
  const menuWidth = 220;
  const menuHeight = 280;
  const posX = Math.min(Math.max(10, x), window.innerWidth - menuWidth - 10);
  const posY = Math.min(Math.max(10, y), window.innerHeight - menuHeight - 10);

  return (
    <div
      ref={menuRef}
      className="duel-floating-menu animate-fade-in"
      style={{
        position: "fixed",
        top: posY,
        left: posX,
        zIndex: 1200,
        background: "rgba(24, 20, 17, 0.96)",
        border: "1px solid rgba(245, 158, 11, 0.5)",
        borderRadius: "8px",
        boxShadow: "0 12px 32px rgba(0, 0, 0, 0.85)",
        minWidth: "210px",
        padding: "6px",
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Title & Mana */}
      <div
        style={{
          padding: "4px 8px 6px",
          borderBottom: "1px solid rgba(120, 113, 108, 0.3)",
          marginBottom: "4px",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <strong
            style={{
              fontSize: "12px",
              color: "#fef08a",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {card.name}
          </strong>
          {card.manaCost && <ManaPips cost={card.manaCost} size="sm" />}
        </div>
        <div style={{ fontSize: "10px", color: "#a8a29e" }}>
          {card.typeLine || (isHand ? "In Mano" : "Sul Campo")}
        </div>
      </div>

      {/* 1. AZIONI PER CARTE IN MANO */}
      {isHand && isLocalControlled && (
        <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
          {isLand ? (
            <button
              type="button"
              className="duel-menu-item primary"
              onClick={() => {
                onPlayLand?.(card);
                onClose();
              }}
            >
              <ArrowUpRight size={13} className="text-emerald-400" />
              <span>{tr("Gioca Terra (CR 305)", "Play Land (CR 305)")}</span>
            </button>
          ) : (
            <button
              type="button"
              className="duel-menu-item primary"
              onClick={() => {
                onCastSpell?.(card);
                onClose();
              }}
            >
              <Zap size={13} className="text-amber-400" />
              <span>{tr("Lancia Magia in Pila (CR 601)", "Cast Spell (CR 601)")}</span>
            </button>
          )}

          <button
            type="button"
            className="duel-menu-item"
            onClick={() => {
              onMoveZone?.(card, "graveyard");
              onClose();
            }}
          >
            <Skull size={13} className="text-rose-400" />
            <span>{tr("Scarta al Cimitero", "Discard to Graveyard")}</span>
          </button>

          <button
            type="button"
            className="duel-menu-item"
            onClick={() => {
              onMoveZone?.(card, "exile");
              onClose();
            }}
          >
            <Ban size={13} className="text-sky-400" />
            <span>{tr("Esilia dalla Mano", "Exile from Hand")}</span>
          </button>
        </div>
      )}

      {/* 2. AZIONI PER PERMANENTI SUL BATTLEFIELD */}
      {isBattlefield && (
        <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
          {/* TAP / STAP (CR 701.21) - Strictly only if permanent and local controlled! */}
          {canTap && (
            <button
              type="button"
              className="duel-menu-item"
              onClick={() => {
                onTapCard?.(card);
                onClose();
              }}
            >
              <RotateCw size={13} className={card.tapped ? "rotate-90 text-amber-400" : "text-amber-200"} />
              <span>{card.tapped ? tr("Stappa Permanente", "Untap") : tr("Tappa Permanente (90°)", "Tap (90°)")}</span>
            </button>
          )}

          {/* Planeswalker Loyalty (CR 606) */}
          {isPlaneswalker && isLocalControlled && (
            <button
              type="button"
              className="duel-menu-item primary"
              style={{ background: "rgba(168, 85, 247, 0.2)", color: "#e9d5ff" }}
              onClick={() => {
                onOpenPlaneswalker?.(card);
                onClose();
              }}
            >
              <Shield size={13} className="text-purple-300" />
              <span>{tr("Abilità di Fedeltà (CR 606)...", "Loyalty Abilities (CR 606)...")}</span>
            </button>
          )}

          {/* Attaccante & Bloccante (Creature) */}
          {isCreature && isLocalControlled && (
            <>
              <button
                type="button"
                className="duel-menu-item"
                onClick={() => {
                  onToggleAttacker?.(card);
                  onClose();
                }}
              >
                <Swords size={13} className="text-rose-400" />
                <span>{card.attacking ? tr("Rimuovi da Attacco", "Remove Attacker") : tr("Dichiara Attaccante (CR 508)", "Declare Attacker")}</span>
              </button>

              <button
                type="button"
                className="duel-menu-item"
                onClick={() => {
                  onToggleBlocker?.(card);
                  onClose();
                }}
              >
                <Shield size={13} className="text-sky-400" />
                <span>{card.blocking ? tr("Rimuovi da Blocco", "Remove Blocker") : tr("Dichiara Bloccante (CR 509)", "Declare Blocker")}</span>
              </button>
            </>
          )}

          {/* Segnalini */}
          {isLocalControlled && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "2px", margin: "2px 0" }}>
              <button
                type="button"
                className="duel-menu-item"
                onClick={() => {
                  onAddCounter?.(card, "+1/+1", 1);
                  onClose();
                }}
              >
                <Sparkles size={11} className="text-amber-400" />
                <span>+1/+1</span>
              </button>
              <button
                type="button"
                className="duel-menu-item"
                onClick={() => {
                  onAddCounter?.(card, "+1/+1", -1);
                  onClose();
                }}
              >
                <Sparkles size={11} className="text-slate-400" />
                <span>-1/-1</span>
              </button>
            </div>
          )}

          {/* Spostamento Zone */}
          {isLocalControlled && (
            <>
              <div
                style={{
                  fontSize: "9px",
                  color: "#78716c",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  padding: "4px 4px 2px",
                }}
              >
                {tr("Sposta di Zona", "Move Zone")}
              </div>
              <button
                type="button"
                className="duel-menu-item"
                onClick={() => {
                  onMoveZone?.(card, "hand");
                  onClose();
                }}
              >
                <Hand size={12} className="text-amber-300" />
                <span>{tr("In Mano", "To Hand")}</span>
              </button>
              <button
                type="button"
                className="duel-menu-item danger"
                onClick={() => {
                  onMoveZone?.(card, "graveyard");
                  onClose();
                }}
              >
                <Skull size={12} className="text-rose-400" />
                <span>{tr("Al Cimitero", "To Graveyard")}</span>
              </button>
              <button
                type="button"
                className="duel-menu-item danger"
                onClick={() => {
                  onMoveZone?.(card, "exile");
                  onClose();
                }}
              >
                <Ban size={12} className="text-sky-400" />
                <span>{tr("All'Esilio", "To Exile")}</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
