import { memo } from "react";

interface ManaPipsProps {
  cost?: string | null;
  size?: "xs" | "sm" | "md";
  className?: string;
}

export function parseManaCost(cost: string): string[] {
  if (!cost) return [];
  const matches = cost.match(/\{[^}]+\}/g);
  if (matches) {
    return matches.map((m) => m.slice(1, -1));
  }
  // Fallback for bare letters e.g. "3WU" or "BG"
  return cost.split("").filter((ch) => ch.trim().length > 0);
}

export const ManaPips = memo(function ManaPips({ cost, size = "sm", className = "" }: ManaPipsProps) {
  if (!cost) return null;
  const tokens = parseManaCost(cost);
  if (tokens.length === 0) return null;

  const sizeClass = size === "xs" ? "duel-mana-pip-xs" : size === "md" ? "duel-mana-pip-md" : "duel-mana-pip-sm";

  return (
    <div className={`duel-mana-cost-strip ${className}`} title={cost} aria-label={`Mana cost: ${cost}`}>
      {tokens.map((token, i) => {
        const key = `${token}-${i}`;
        const upper = token.toUpperCase();

        let pipClass = "pip-generic";
        let content: React.ReactNode = upper;

        if (upper === "W") {
          pipClass = "pip-w";
          content = "☀️";
        } else if (upper === "U") {
          pipClass = "pip-u";
          content = "💧";
        } else if (upper === "B") {
          pipClass = "pip-b";
          content = "💀";
        } else if (upper === "R") {
          pipClass = "pip-r";
          content = "🔥";
        } else if (upper === "G") {
          pipClass = "pip-g";
          content = "🌲";
        } else if (upper === "C") {
          pipClass = "pip-c";
          content = "◇";
        } else if (upper === "X") {
          pipClass = "pip-generic";
          content = "X";
        } else if (upper.includes("/")) {
          pipClass = "pip-hybrid";
          content = upper;
        }

        return (
          <span key={key} className={`duel-mana-pip ${pipClass} ${sizeClass}`}>
            {content}
          </span>
        );
      })}
    </div>
  );
});
