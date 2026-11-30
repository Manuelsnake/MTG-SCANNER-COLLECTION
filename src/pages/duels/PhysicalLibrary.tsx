import { useState, useRef, useEffect } from "react";
import { BookOpen, Search, Shuffle, Eye, Compass, Skull, Palette } from "lucide-react";
import { getSleeveDataUri, resolveSleeve } from "./sleeves";
import { Translator } from "./types";

interface Props {
  count: number;
  playerName?: string;
  isLocalPlayer?: boolean;
  sleeveId?: string;
  disabled?: boolean;
  onDraw?: (count: number) => void;
  onSearch?: () => void;
  onScry?: (count: number) => void;
  onSurveil?: (count: number) => void;
  onMill?: (count: number) => void;
  onShuffle?: () => void;
  onOpenSleeves?: () => void;
  tr: Translator;
}

export function PhysicalLibrary({
  count,
  playerName,
  isLocalPlayer = true,
  sleeveId,
  disabled = false,
  onDraw,
  onSearch,
  onScry,
  onSurveil,
  onMill,
  onShuffle,
  onOpenSleeves,
  tr,
}: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Close menu on click outside
  useEffect(() => {
    if (!menuOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handleClick);
    return () => window.removeEventListener("mousedown", handleClick);
  }, [menuOpen]);

  // Compute 3D stack thickness from remaining card count (between 3px and 22px)
  const stackThickness = Math.min(22, Math.max(3, Math.round(count * 0.22)));
  const sleeve = resolveSleeve(sleeveId);
  const sleeveUri = getSleeveDataUri(sleeve);

  return (
    <div
      ref={menuRef}
      className={`duel-physical-library-deck ${isLocalPlayer ? "is-local" : "is-opponent"}`}
      style={{
        position: "relative",
        userSelect: "none",
        cursor: disabled ? "default" : "pointer",
      }}
    >
      {/* 3D Stack Container */}
      <div
        className="duel-library-3d-stack"
        onClick={() => {
          if (!disabled && isLocalPlayer) {
            setMenuOpen((prev) => !prev);
          }
        }}
        title={tr(
          `Grimorio di ${playerName || "Giocatore"}: ${count} carte rimanenti. Fai clic per le azioni rapide.`,
          `Library of ${playerName || "Player"}: ${count} cards remaining. Click for quick actions.`
        )}
        style={{
          width: isLocalPlayer ? "72px" : "56px",
          height: isLocalPlayer ? "102px" : "80px",
          borderRadius: "0.45rem",
          position: "relative",
          perspective: "600px",
          transformStyle: "preserve-3d",
          boxShadow: `
            0 1px 0 #1e293b,
            0 2px 0 #0f172a,
            0 3px 0 #1e293b,
            0 ${stackThickness}px 0 #090d16,
            0 ${stackThickness + 4}px 14px rgba(0, 0, 0, 0.85)
          `,
          transition: "transform 0.18s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.18s",
        }}
      >
        {/* Top Card Back with Sleeve Graphic */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: "0.45rem",
            overflow: "hidden",
            backgroundImage: `url("${sleeveUri}")`,
            backgroundSize: "cover",
            backgroundPosition: "center",
            border: "1px solid rgba(255, 255, 255, 0.2)",
          }}
        />

        {/* Card Count Pill Badge */}
        <div
          style={{
            position: "absolute",
            bottom: "4px",
            right: "4px",
            padding: "0.1rem 0.35rem",
            borderRadius: "0.3rem",
            background: "rgba(15, 23, 42, 0.9)",
            border: "1px solid rgba(255, 255, 255, 0.2)",
            color: "#fbbf24",
            fontSize: isLocalPlayer ? "0.68rem" : "0.58rem",
            fontWeight: 800,
            display: "flex",
            alignItems: "center",
            gap: "0.2rem",
            boxShadow: "0 2px 5px rgba(0,0,0,0.6)",
          }}
        >
          <BookOpen size={isLocalPlayer ? 10 : 8} />
          <span>{count}</span>
        </div>
      </div>

      {/* Flyout Quick Actions Menu (Local Player Only) */}
      {menuOpen && isLocalPlayer && (
        <div
          className="duel-library-quick-menu"
          style={{
            position: "absolute",
            top: "0",
            left: "calc(100% + 12px)",
            minWidth: "220px",
            background: "rgba(15, 23, 42, 0.98)",
            border: "1.5px solid rgba(56, 189, 248, 0.6)",
            borderRadius: "0.65rem",
            boxShadow: "0 12px 35px rgba(0,0,0,0.95), 0 0 20px rgba(56, 189, 248, 0.35)",
            padding: "0.35rem",
            display: "flex",
            flexDirection: "column",
            gap: "0.2rem",
            zIndex: 2000,
            backdropFilter: "blur(14px)",
          }}
        >
          {/* Header */}
          <div
            style={{
              padding: "0.3rem 0.5rem",
              borderBottom: "1px solid rgba(255,255,255,0.08)",
              fontSize: "0.72rem",
              fontWeight: 800,
              color: "#38bdf8",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <span>📚 {tr("Strumenti Grimorio", "Library Tools")}</span>
            <span style={{ color: "#fbbf24" }}>{count}</span>
          </div>

          {/* Quick Draw buttons */}
          <div style={{ padding: "0.2rem 0.4rem", display: "flex", gap: "0.25rem", alignItems: "center" }}>
            <span style={{ fontSize: "0.68rem", color: "#94a3b8", fontWeight: 700 }}>{tr("Pesca:", "Draw:")}</span>
            {[1, 3, 7].map((n) => (
              <button
                key={n}
                type="button"
                className="duel-button"
                style={{ flex: 1, padding: "0.15rem 0.3rem", fontSize: "0.68rem", fontWeight: 800 }}
                onClick={() => {
                  onDraw?.(n);
                  setMenuOpen(false);
                }}
              >
                +{n}
              </button>
            ))}
          </div>

          <div style={{ height: "1px", background: "rgba(255,255,255,0.08)", margin: "0.15rem 0" }} />

          {/* Tutor Search */}
          <button
            type="button"
            className="duel-menu-item"
            style={{ padding: "0.35rem 0.5rem", fontSize: "0.74rem" }}
            onClick={() => {
              onSearch?.();
              setMenuOpen(false);
            }}
          >
            <Search size={13} color="#38bdf8" />
            <span>{tr("Cerca nel Grimorio (Tutor)", "Search Library (Tutor)")}</span>
          </button>

          {/* Scry */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0.2rem 0.5rem" }}>
            <span style={{ fontSize: "0.72rem", color: "#f1f5f9", display: "flex", alignItems: "center", gap: "0.35rem", fontWeight: 700 }}>
              <Eye size={13} color="#38bdf8" /> {tr("Profetizza", "Scry")}
            </span>
            <div style={{ display: "flex", gap: "0.2rem" }}>
              {[1, 2, 3].map((n) => (
                <button
                  key={n}
                  type="button"
                  className="duel-button"
                  style={{ padding: "0.1rem 0.35rem", fontSize: "0.65rem" }}
                  onClick={() => {
                    onScry?.(n);
                    setMenuOpen(false);
                  }}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          {/* Surveil */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0.2rem 0.5rem" }}>
            <span style={{ fontSize: "0.72rem", color: "#f1f5f9", display: "flex", alignItems: "center", gap: "0.35rem", fontWeight: 700 }}>
              <Compass size={13} color="#a855f7" /> {tr("Sorveglia", "Surveil")}
            </span>
            <div style={{ display: "flex", gap: "0.2rem" }}>
              {[1, 2, 3].map((n) => (
                <button
                  key={n}
                  type="button"
                  className="duel-button"
                  style={{ padding: "0.1rem 0.35rem", fontSize: "0.65rem" }}
                  onClick={() => {
                    onSurveil?.(n);
                    setMenuOpen(false);
                  }}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          {/* Mill */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0.2rem 0.5rem" }}>
            <span style={{ fontSize: "0.72rem", color: "#f1f5f9", display: "flex", alignItems: "center", gap: "0.35rem", fontWeight: 700 }}>
              <Skull size={13} color="#f87171" /> {tr("Macina", "Mill")}
            </span>
            <div style={{ display: "flex", gap: "0.2rem" }}>
              {[1, 3, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  className="duel-button"
                  style={{ padding: "0.1rem 0.35rem", fontSize: "0.65rem" }}
                  onClick={() => {
                    onMill?.(n);
                    setMenuOpen(false);
                  }}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div style={{ height: "1px", background: "rgba(255,255,255,0.08)", margin: "0.15rem 0" }} />

          {/* Shuffle */}
          <button
            type="button"
            className="duel-menu-item"
            style={{ padding: "0.35rem 0.5rem", fontSize: "0.74rem" }}
            onClick={() => {
              onShuffle?.();
              setMenuOpen(false);
            }}
          >
            <Shuffle size={13} color="#fbbf24" />
            <span>{tr("Rimescola Grimorio (R)", "Shuffle Library (R)")}</span>
          </button>

          {/* Sleeve Selector */}
          <button
            type="button"
            className="duel-menu-item"
            style={{ padding: "0.35rem 0.5rem", fontSize: "0.74rem" }}
            onClick={() => {
              onOpenSleeves?.();
              setMenuOpen(false);
            }}
          >
            <Palette size={13} color="#fbbf24" />
            <span>{tr("Cambia Sleeve...", "Change Sleeve...")}</span>
          </button>
        </div>
      )}
    </div>
  );
}
