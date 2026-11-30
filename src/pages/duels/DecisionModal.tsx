import React from "react";
import { PendingDecision, Translator } from "./types";

interface DecisionModalProps {
  decision: PendingDecision;
  isMyTurnToDecide: boolean;
  playerName: string;
  onChoose: (choiceId: string) => void;
  tr: Translator;
}

export const DecisionModal: React.FC<DecisionModalProps> = ({
  decision,
  isMyTurnToDecide,
  playerName,
  onChoose,
  tr,
}) => {
  if (!isMyTurnToDecide) {
    // Waiting for opponent's decision
    return (
      <div
        className="duel-decision-waiting-toast"
        style={{
          position: "fixed",
          top: "4.5rem",
          left: "50%",
          transform: "translateX(-50%)",
          zIndex: 9999,
          background: "rgba(15, 23, 42, 0.95)",
          backdropFilter: "blur(12px)",
          border: "1px solid rgba(245, 158, 11, 0.4)",
          borderRadius: "0.75rem",
          padding: "0.6rem 1.25rem",
          display: "flex",
          alignItems: "center",
          gap: "0.75rem",
          boxShadow: "0 8px 32px rgba(0,0,0,0.6)",
          color: "#f8fafc",
          fontSize: "0.85rem",
        }}
      >
        <div
          style={{
            width: "0.75rem",
            height: "0.75rem",
            borderRadius: "50%",
            background: "#f59e0b",
            boxShadow: "0 0 10px #f59e0b",
            animation: "pulse 1.5s infinite",
          }}
        />
        <div>
          <span style={{ fontWeight: 700, color: "#f59e0b" }}>
            {playerName}:{" "}
          </span>
          <span>{decision.title} — {decision.description}</span>
        </div>
      </div>
    );
  }

  // Active decision for the local player
  return (
    <div
      className="duel-decision-modal-backdrop"
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(0, 0, 0, 0.65)",
        backdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 10000,
        padding: "1rem",
      }}
    >
      <div
        className="duel-decision-modal-card"
        style={{
          background: "linear-gradient(135deg, rgba(30, 41, 59, 0.98), rgba(15, 23, 42, 0.98))",
          border: "1.5px solid rgba(56, 189, 248, 0.4)",
          borderRadius: "1rem",
          padding: "1.5rem",
          maxWidth: "32rem",
          width: "100%",
          boxShadow: "0 16px 48px rgba(0, 0, 0, 0.8), 0 0 24px rgba(56, 189, 248, 0.2)",
          color: "#f8fafc",
          display: "flex",
          flexDirection: "column",
          gap: "1rem",
        }}
      >
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
          <div
            style={{
              width: "2.5rem",
              height: "2.5rem",
              borderRadius: "0.5rem",
              background: "rgba(56, 189, 248, 0.15)",
              border: "1px solid rgba(56, 189, 248, 0.3)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "1.3rem",
            }}
          >
            ⚖️
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: "1.1rem", fontWeight: 700, color: "#38bdf8" }}>
              {decision.title}
            </h3>
            {decision.source_name && (
              <span style={{ fontSize: "0.75rem", color: "#94a3b8" }}>
                {tr("Sorgente:", "Source:")} {decision.source_name}
              </span>
            )}
          </div>
        </div>

        {/* Description */}
        <p
          style={{
            margin: 0,
            fontSize: "0.92rem",
            color: "#cbd5e1",
            lineHeight: 1.5,
            background: "rgba(0, 0, 0, 0.25)",
            padding: "0.75rem 1rem",
            borderRadius: "0.5rem",
            borderLeft: "3px solid #38bdf8",
          }}
        >
          {decision.description}
        </p>

        {/* Options */}
        <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", marginTop: "0.25rem" }}>
          {decision.options.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChoose(opt.id)}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "flex-start",
                padding: "0.75rem 1rem",
                borderRadius: "0.5rem",
                background:
                  opt.id === "pay_1" || opt.id === "draw"
                    ? "rgba(56, 189, 248, 0.15)"
                    : "rgba(255, 255, 255, 0.05)",
                border:
                  opt.id === "pay_1" || opt.id === "draw"
                    ? "1px solid rgba(56, 189, 248, 0.4)"
                    : "1px solid rgba(255, 255, 255, 0.12)",
                color: opt.id === "pay_1" || opt.id === "draw" ? "#38bdf8" : "#e2e8f0",
                cursor: "pointer",
                transition: "all 0.15s ease",
                textAlign: "left",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = "translateY(-1px)";
                e.currentTarget.style.boxShadow = "0 4px 12px rgba(0,0,0,0.3)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = "none";
                e.currentTarget.style.boxShadow = "none";
              }}
            >
              <span style={{ fontWeight: 700, fontSize: "0.9rem" }}>{opt.label}</span>
              {opt.description && (
                <span style={{ fontSize: "0.75rem", color: "#94a3b8", marginTop: "0.2rem" }}>
                  {opt.description}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
