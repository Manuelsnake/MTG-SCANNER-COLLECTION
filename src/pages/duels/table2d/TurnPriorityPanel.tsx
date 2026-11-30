import { memo, useState } from "react";
import { Hourglass, Play, CircleDot, ChevronDown, ChevronRight } from "lucide-react";
import type { Phase } from "../types";

interface TurnPriorityPanelProps {
  activePlayerName: string;
  isMyTurn: boolean;
  currentPhase: Phase;
  hasPriority: boolean;
  priorityPlayerName?: string;
  autoPass: boolean;
  onToggleAutoPass: () => void;
}

const DISPLAY_PHASES = [
  { key: "main", label: "Fase principale (1)" },
  { key: "combat", label: "Combattimento" },
  { key: "second_main", label: "Fase principale (2)" },
  { key: "end", label: "Chiusura" },
];

export const TurnPriorityPanel = memo(function TurnPriorityPanel({
  activePlayerName,
  isMyTurn,
  currentPhase,
  hasPriority,
  priorityPlayerName = "Avversario",
  autoPass,
  onToggleAutoPass,
}: TurnPriorityPanelProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);

  return (
    <aside
      className={`c2d-panel c2d-panel-turn ${isCollapsed ? "c2d-panel-collapsed" : ""}`}
      aria-label="Pannello Turno e Priorità"
    >
      <div
        className="c2d-panel-header cursor-pointer select-none"
        onClick={() => setIsCollapsed((prev) => !prev)}
        title={isCollapsed ? "Espandi Turno e Priorità" : "Comprimi Turno e Priorità"}
      >
        <div className="flex items-center gap-2">
          <Hourglass size={15} className="text-amber-400" />
          <span className="c2d-panel-title">Turno & Priorità</span>
          {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
        </div>
        <div className="flex items-center gap-1.5">
          <CircleDot
            size={12}
            className={hasPriority ? "text-emerald-400 fill-emerald-400 animate-pulse" : "text-amber-500/70"}
          />
          <span className="text-[11px] font-bold text-amber-200">
            {hasPriority ? "Tua" : priorityPlayerName}
          </span>
        </div>
      </div>

      {!isCollapsed && (
        <div className="c2d-turn-content">
          {/* Active Player Banner */}
          <div className={`c2d-turn-actor-badge ${isMyTurn ? "c2d-turn-actor-local" : "c2d-turn-actor-opp"}`}>
            <span className="text-[11px] text-amber-200/70">Turno di:</span>
            <span className="c2d-turn-actor-name">{activePlayerName}</span>
          </div>

          {/* Phase List */}
          <div className="c2d-phase-list">
            {DISPLAY_PHASES.map((ph) => {
              const isActive =
                currentPhase === ph.key ||
                (ph.key === "main" && (currentPhase === "untap" || currentPhase === "upkeep" || currentPhase === "draw")) ||
                (ph.key === "end" && currentPhase === "cleanup");

              return (
                <div
                  key={ph.key}
                  className={`c2d-phase-item ${isActive ? "c2d-phase-active" : ""}`}
                >
                  {isActive ? (
                    <Play size={10} className="text-amber-400 fill-amber-400 mr-2 shrink-0" />
                  ) : (
                    <span className="c2d-phase-dot" />
                  )}
                  <span className="c2d-phase-label">{ph.label}</span>
                </div>
              );
            })}
          </div>

          {/* Priority Status Indicator */}
          <div className="c2d-priority-row">
            <div className="flex items-center gap-1.5">
              <CircleDot
                size={13}
                className={hasPriority ? "text-emerald-400 fill-emerald-400 animate-pulse" : "text-amber-500/70"}
              />
              <span className="text-xs font-semibold text-amber-100">
                Priorità: {hasPriority ? "Tu" : priorityPlayerName}
              </span>
            </div>

            {/* Auto-pass Toggle */}
            <button
              onClick={onToggleAutoPass}
              className={`c2d-autopass-toggle ${autoPass ? "c2d-autopass-on" : ""}`}
              title="Auto-pass intelligente (passa priorità fino alla risposta)"
            >
              <span className="c2d-autopass-knob" />
              <span className="c2d-autopass-text">{autoPass ? "Auto-pass ON" : "Auto-pass"}</span>
            </button>
          </div>
        </div>
      )}
    </aside>
  );
});
