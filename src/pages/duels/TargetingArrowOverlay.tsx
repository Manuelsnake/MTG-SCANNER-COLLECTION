import React, { useEffect, useState, useRef } from "react";

export type ArrowType = "combat" | "block" | "spell" | "ability" | "damage" | "buff";

export interface ActiveArrow {
  id: string;
  sourceId: string;
  targetId?: string;
  sourceRect?: DOMRect;
  targetRect?: DOMRect;
  type: ArrowType;
  label?: string;
}

interface Props {
  activeArrows: ActiveArrow[];
  targetingSourceId?: string | null;
  arrowType?: ArrowType;
  onCancelTargeting?: () => void;
  onSelectTarget?: (targetId: string) => void;
}

export const TargetingArrowOverlay: React.FC<Props> = ({
  activeArrows,
  targetingSourceId,
  arrowType = "spell",
  onCancelTargeting,
  onSelectTarget,
}) => {
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(null);
  const overlayRef = useRef<SVGSVGElement | null>(null);

  // Track cursor position and click picking when in active targeting mode
  useEffect(() => {
    if (!targetingSourceId) {
      setMousePos(null);
      return;
    }

    const handleMouseMove = (e: MouseEvent) => {
      setMousePos({ x: e.clientX, y: e.clientY });
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCancelTargeting?.();
      }
    };

    const handleClickCapture = (e: MouseEvent) => {
      const targetEl = (e.target as HTMLElement).closest("[data-card-id], [data-player-id]");
      if (targetEl) {
        const targetId = targetEl.getAttribute("data-card-id") || targetEl.getAttribute("data-player-id");
        if (targetId && targetId !== targetingSourceId) {
          e.stopPropagation();
          e.preventDefault();
          onSelectTarget?.(targetId);
          return;
        }
      }
      // Clicked on empty backdrop or self while targeting
      onCancelTargeting?.();
    };

    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("click", handleClickCapture, true);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("click", handleClickCapture, true);
    };
  }, [targetingSourceId, onCancelTargeting, onSelectTarget]);

  const getColor = (type: ArrowType) => {
    switch (type) {
      case "combat":
        return { stroke: "#ef4444", glow: "rgba(239, 68, 68, 0.6)", head: "#dc2626" };
      case "block":
        return { stroke: "#38bdf8", glow: "rgba(56, 189, 248, 0.6)", head: "#0284c7" };
      case "damage":
        return { stroke: "#f43f5e", glow: "rgba(244, 63, 94, 0.6)", head: "#e11d48" };
      case "buff":
        return { stroke: "#10b981", glow: "rgba(16, 185, 129, 0.6)", head: "#059669" };
      case "ability":
        return { stroke: "#c084fc", glow: "rgba(192, 132, 252, 0.6)", head: "#9333ea" };
      case "spell":
      default:
        return { stroke: "#f59e0b", glow: "rgba(245, 158, 11, 0.6)", head: "#d97706" };
    }
  };

  // Helper to compute center coordinates of a DOM element
  const getElementCenter = (elementId: string): { x: number; y: number } | null => {
    // Try by data-card-id, id, or player pod attribute
    const el =
      document.querySelector(`[data-card-id="${elementId}"]`) ||
      document.getElementById(elementId) ||
      document.querySelector(`[data-player-id="${elementId}"]`);
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
  };

  // Calculate smooth Bézier curve between (x1, y1) and (x2, y2)
  const renderCurve = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    type: ArrowType,
    key: string,
    isInteractive: boolean = false
  ) => {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.sqrt(dx * dx + dy * dy);

    // Dynamic curve curvature: arc upward slightly to avoid feeling stiff
    const arcHeight = Math.min(80, Math.max(30, dist * 0.18));
    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2 - arcHeight;

    const pathData = `M ${x1} ${y1} Q ${midX} ${midY} ${x2} ${y2}`;
    const colors = getColor(type);

    return (
      <g key={key} className="duel-targeting-arrow-group">
        {/* Outer ambient glow */}
        <path
          d={pathData}
          fill="none"
          stroke={colors.glow}
          strokeWidth={isInteractive ? 8 : 6}
          strokeLinecap="round"
          filter="url(#glow-filter)"
          style={{ opacity: 0.7 }}
        />
        {/* Core dynamic line with dash pulse */}
        <path
          d={pathData}
          fill="none"
          stroke={colors.stroke}
          strokeWidth={isInteractive ? 3.5 : 2.5}
          strokeDasharray={isInteractive ? "8 6" : "none"}
          className={isInteractive ? "duel-arrow-dash-pulse" : ""}
          markerEnd={`url(#arrowhead-${type})`}
        />
        {/* Glowing tip circle */}
        <circle cx={x2} cy={y2} r={isInteractive ? 7 : 5} fill={colors.head} opacity={0.85} />
      </g>
    );
  };

  return (
    <svg
      ref={overlayRef}
      className="duel-targeting-svg-overlay"
      style={{
        position: "fixed",
        inset: 0,
        width: "100vw",
        height: "100vh",
        pointerEvents: "none",
        zIndex: 950,
      }}
    >
      <defs>
        <filter id="glow-filter" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="4" result="blur" />
          <feComposite in="SourceGraphic" in2="blur" operator="over" />
        </filter>

        {(["combat", "block", "damage", "buff", "ability", "spell"] as ArrowType[]).map((type) => {
          const colors = getColor(type);
          return (
            <marker
              key={type}
              id={`arrowhead-${type}`}
              markerWidth="12"
              markerHeight="12"
              refX="10"
              refY="6"
              orient="auto"
            >
              <polygon points="0 1, 11 6, 0 11, 3 6" fill={colors.head} />
            </marker>
          );
        })}
      </defs>

      {/* 1. Established static/combat arrows */}
      {activeArrows.map((arrow) => {
        const from = getElementCenter(arrow.sourceId);
        const to = arrow.targetId ? getElementCenter(arrow.targetId) : null;
        if (!from || !to) return null;
        return renderCurve(from.x, from.y, to.x, to.y, arrow.type, arrow.id, false);
      })}

      {/* 2. Live targeting interactive arrow from mouse/drag */}
      {targetingSourceId && mousePos && (() => {
        const from = getElementCenter(targetingSourceId);
        if (!from) return null;
        return renderCurve(
          from.x,
          from.y,
          mousePos.x,
          mousePos.y,
          arrowType,
          "interactive-targeting-arrow",
          true
        );
      })()}
    </svg>
  );
};
