import React, { useMemo } from "react";
import { CardImage } from "../../components/CardImage";
import { ManaPips } from "./ManaPips";
import type { DuelCard, Translator, DuelView } from "./types";
import { Sparkles, X, AlertCircle, ArrowRight, Plus, Minus, Info } from "lucide-react";

interface Props {
  card: DuelCard;
  view: DuelView;
  localPlayerId: string;
  tr: Translator;
  onActivate: (cardId: string, abilityIndex: number, target?: string) => void;
  onAdjustLoyalty?: (delta: number) => void;
  onClose: () => void;
}

export const PlaneswalkerAbilityModal: React.FC<Props> = ({
  card,
  view,
  localPlayerId,
  tr,
  onActivate,
  onAdjustLoyalty,
  onClose,
}) => {
  const currentLoyalty = card.counters["loyalty"] ?? 5;
  const isMyTurn = view.active === localPlayerId;
  const isMainPhase = view.phase === "main" || view.phase === "second_main";
  const isStackEmpty = view.stack.length === 0;
  const alreadyActivated = card.loyalty_activated_turn === view.turn;

  // Authoritative abilities delivered from the engine (e.g. Ajani, the Greathearted or Ajani Unrelenting)
  const engineAbilities = card.info.loyalty_abilities ?? [];

  // Dynamic resilient fallback: parse printed loyalty abilities directly from Oracle text if engine array is empty
  const abilities = useMemo(() => {
    if (engineAbilities.length > 0) return engineAbilities;
    const oracle = card.info.oracle;
    if (!oracle) return [];
    const parsed: Array<{ cost: number; text: string; requires_target?: boolean }> = [];
    for (const line of oracle.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const s = trimmed.startsWith("[") ? trimmed.slice(1) : trimmed;
      const normalized = s.includes("]:") ? s.replace("]:", ":") : s;
      const colonIdx = normalized.indexOf(":");
      if (colonIdx === -1) continue;
      const costPart = normalized.slice(0, colonIdx).trim().replace(/[\u2212\u2013\u2014]/g, "-").replace("+", "");
      const rest = normalized.slice(colonIdx + 1).trim();
      const cost = parseInt(costPart, 10);
      if (!isNaN(cost)) {
        parsed.push({
          cost,
          text: trimmed,
          requires_target: /target|bersaglio/i.test(rest),
        });
      }
    }
    return parsed;
  }, [engineAbilities, card.info.oracle]);

  const isSupported = (card.info.rules_supported !== false && engineAbilities.length > 0) || abilities.length > 0;
  const staticAbilities = card.info.static_abilities ?? [];

  const getIneligibilityReason = (cost: number): string | null => {
    if (!isMyTurn) return tr("Attivabile solo durante il tuo turno (CR 606.2)", "Only during your turn (CR 606.2)");
    if (!isMainPhase) return tr("Attivabile solo durante una fase principale (CR 606.2)", "Only during a main phase (CR 606.2)");
    if (!isStackEmpty) return tr("Attivabile solo quando la pila è vuota (CR 606.2)", "Only when stack is empty (CR 606.2)");
    if (alreadyActivated) return tr("Già attivato questo turno (massimo una volta per turno, CR 606.3)", "Already activated this turn (once per turn, CR 606.3)");
    if (cost < 0 && currentLoyalty < Math.abs(cost)) {
      return tr(`Fedeltà insufficiente (${currentLoyalty}/${Math.abs(cost)})`, `Insufficient loyalty (${currentLoyalty}/${Math.abs(cost)})`);
    }
    return null;
  };

  return (
    <div
      className="duel-modal-overlay animate-fade-in"
      style={{ zIndex: 1200 }}
      onClick={onClose}
    >
      <div
        className="duel-planeswalker-modal-box"
        style={{
          maxWidth: "44rem",
          background: "rgba(15, 23, 42, 0.98)",
          border: "2px solid #a855f7",
          boxShadow: "0 25px 70px rgba(0,0,0,0.95), 0 0 35px rgba(168, 85, 247, 0.35)",
          borderRadius: "1rem",
          padding: "1.25rem",
          backdropFilter: "blur(14px)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid rgba(168, 85, 247, 0.3)", paddingBottom: "0.75rem", marginBottom: "1rem" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
            <h3 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 800, color: "#f8fafc" }}>
              {card.info.name}
            </h3>
            {card.info.mana_cost && <ManaPips cost={card.info.mana_cost} size="sm" />}
            <div style={{ background: "rgba(168, 85, 247, 0.25)", border: "1.5px solid #a855f7", padding: "0.2rem 0.6rem", borderRadius: "0.5rem", fontWeight: 800, color: "#d8b4fe", fontSize: "0.95rem" }}>
              🛡️ {tr("Fedeltà", "Loyalty")}: {currentLoyalty}
            </div>
          </div>
          <button type="button" className="duel-button" onClick={onClose} title={tr("Chiudi", "Close")}>
            <X size={16} />
          </button>
        </div>

        {/* Static / Triggered ability banners delivered from engine */}
        {staticAbilities.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem", marginBottom: "1rem" }}>
            {staticAbilities.map((stat, sIdx) => (
              <div
                key={sIdx}
                style={{
                  background: "rgba(234, 179, 8, 0.12)",
                  border: "1px solid rgba(234, 179, 8, 0.4)",
                  borderRadius: "0.6rem",
                  padding: "0.55rem 0.85rem",
                  display: "flex",
                  alignItems: "center",
                  gap: "0.6rem",
                }}
              >
                <Sparkles size={16} color="#eab308" />
                <div style={{ fontSize: "0.85rem", color: "#fef08a" }}>
                  <strong>{tr("Abilità Passiva / Innescata", "Static / Triggered Ability")}:</strong> {stat}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Main Body */}
        <div style={{ display: "grid", gridTemplateColumns: "13rem 1fr", gap: "1.25rem" }}>
          {/* Card Frame */}
          <div>
            <CardImage
              scryfallId={card.info.printing}
              remoteUrl={card.info.image}
              cacheOnly={false}
              size="normal"
              alt={card.info.name}
            />
          </div>

          {/* Loyalty Abilities Rack */}
          <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
            <span style={{ fontSize: "0.78rem", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em" }}>
              {tr("Abilità di Fedeltà Attivabili (CR 606)", "Loyalty Abilities (CR 606)")}
            </span>

            {isSupported ? (
              abilities.map((ability, idx) => {
                const reason = getIneligibilityReason(ability.cost);
                const isEligible = reason === null;
                const isPositive = ability.cost > 0;
                const costLabel = isPositive ? `+${ability.cost}` : `${ability.cost}`;

                return (
                  <div
                    key={idx}
                    style={{
                      background: isEligible
                        ? isPositive
                          ? "rgba(16, 185, 129, 0.1)"
                          : "rgba(168, 85, 247, 0.12)"
                        : "rgba(30, 41, 59, 0.4)",
                      border: `1.5px solid ${
                        isEligible
                          ? isPositive
                            ? "#10b981"
                            : "#a855f7"
                          : "rgba(148, 163, 184, 0.2)"
                      }`,
                      borderRadius: "0.65rem",
                      padding: "0.85rem",
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.45rem",
                      transition: "all 0.15s ease",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                        <span
                          style={{
                            background: isPositive ? "#059669" : "#7c3aed",
                            color: "#fff",
                            fontWeight: 900,
                            padding: "0.2rem 0.55rem",
                            borderRadius: "0.4rem",
                            fontSize: "0.95rem",
                            letterSpacing: "0.03em",
                          }}
                        >
                          {costLabel}
                        </span>
                        <span style={{ fontWeight: 700, fontSize: "0.92rem", color: "#f8fafc" }}>
                          {ability.text}
                        </span>
                      </div>

                      <button
                        type="button"
                        className={`duel-button ${isEligible ? "primary" : ""}`}
                        style={{
                          padding: "0.35rem 0.85rem",
                          fontSize: "0.82rem",
                          fontWeight: 700,
                          opacity: isEligible ? 1 : 0.45,
                          cursor: isEligible ? "pointer" : "not-allowed",
                        }}
                        disabled={!isEligible}
                        onClick={() => {
                          onActivate(card.id, idx);
                          if (engineAbilities.length === 0 && onAdjustLoyalty) {
                            onAdjustLoyalty(ability.cost);
                          }
                          onClose();
                        }}
                      >
                        <ArrowRight size={13} />
                        <span>{tr("Attiva", "Activate")}</span>
                      </button>
                    </div>

                    {!isEligible && (
                      <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.75rem", color: "#f87171", marginTop: "0.2rem" }}>
                        <AlertCircle size={12} />
                        <span>{reason}</span>
                      </div>
                    )}
                  </div>
                );
              })
            ) : (
              /* Fallback Manuale Trasparente (CR protection) */
              <div
                style={{
                  background: "rgba(30, 41, 59, 0.6)",
                  border: "1.5px dashed rgba(245, 158, 11, 0.5)",
                  borderRadius: "0.75rem",
                  padding: "1.1rem",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.85rem",
                }}
              >
                <div style={{ display: "flex", alignItems: "flex-start", gap: "0.6rem" }}>
                  <Info size={18} color="#f59e0b" style={{ flexShrink: 0, marginTop: "0.15rem" }} />
                  <div style={{ fontSize: "0.86rem", color: "#fef3c7", lineHeight: "1.4" }}>
                    <strong>{tr("Modalità Manuale", "Manual Mode")}:</strong>{" "}
                    {card.info.unsupported_reason ||
                      tr(
                        "Abilità non ancora supportate automaticamente — modalità manuale disponibile.",
                        "Abilities not yet automatically supported — manual mode available."
                      )}
                  </div>
                </div>

                {onAdjustLoyalty && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", marginTop: "0.35rem" }}>
                    <span style={{ fontSize: "0.75rem", fontWeight: 700, color: "#94a3b8" }}>
                      {tr("Regola Segnalini Fedeltà Manualmente:", "Adjust Loyalty Counters Manually:")}
                    </span>
                    <div style={{ display: "flex", gap: "0.5rem" }}>
                      <button
                        type="button"
                        className="duel-button primary"
                        style={{ padding: "0.35rem 0.75rem", fontSize: "0.82rem" }}
                        onClick={() => onAdjustLoyalty(1)}
                      >
                        <Plus size={13} /> +1
                      </button>
                      <button
                        type="button"
                        className="duel-button primary"
                        style={{ padding: "0.35rem 0.75rem", fontSize: "0.82rem" }}
                        onClick={() => onAdjustLoyalty(2)}
                      >
                        <Plus size={13} /> +2
                      </button>
                      <button
                        type="button"
                        className="duel-button"
                        style={{ padding: "0.35rem 0.75rem", fontSize: "0.82rem" }}
                        onClick={() => onAdjustLoyalty(-1)}
                      >
                        <Minus size={13} /> -1
                      </button>
                      <button
                        type="button"
                        className="duel-button"
                        style={{ padding: "0.35rem 0.75rem", fontSize: "0.82rem" }}
                        onClick={() => onAdjustLoyalty(-2)}
                      >
                        <Minus size={13} /> -2
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
