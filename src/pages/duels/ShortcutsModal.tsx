import { useState } from "react";
import { Keyboard, RotateCcw, X, Check } from "lucide-react";
import { DuelShortcut, saveUserShortcuts, resetUserShortcuts, isShuffleProtectionEnabled, setShuffleProtectionEnabled } from "./shortcuts";
import { Translator } from "./types";

interface Props {
  shortcuts: DuelShortcut[];
  onUpdateShortcuts: (updated: DuelShortcut[]) => void;
  onClose: () => void;
  tr: Translator;
}

export function ShortcutsModal({ shortcuts, onUpdateShortcuts, onClose, tr }: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<"all" | "gameplay" | "cards" | "library" | "ui">("all");
  const [protectShuffle, setProtectShuffle] = useState<boolean>(() => isShuffleProtectionEnabled());

  const categories = [
    { key: "all", label: tr("Tutte", "All") },
    { key: "gameplay", label: tr("Fasi e Turno", "Phases & Turns") },
    { key: "cards", label: tr("Carte e Tavolo", "Cards & Battlefield") },
    { key: "library", label: tr("Grimorio & Comandante", "Library & Commander") },
    { key: "ui", label: tr("Interfaccia", "Interface") },
  ] as const;

  const filtered = shortcuts.filter((s) => activeCategory === "all" || s.category === activeCategory);

  const handleKeyDown = (e: React.KeyboardEvent, id: string) => {
    e.preventDefault();
    e.stopPropagation();
    const code = e.code;
    let display = e.key.toUpperCase();
    if (code === "Space") display = "Space";
    else if (code.startsWith("Key")) display = code.replace("Key", "");
    else if (code.startsWith("Digit")) display = code.replace("Digit", "");
    else if (code === "Escape") display = "Esc";

    const next = shortcuts.map((s) => (s.id === id ? { ...s, key: code, display } : s));
    onUpdateShortcuts(next);
    saveUserShortcuts(next);
    setEditingId(null);
  };

  const handleReset = () => {
    const def = resetUserShortcuts();
    onUpdateShortcuts(def);
  };

  return (
    <div className="duel-modal-backdrop" onClick={onClose}>
      <div
        className="duel-modal-dialog"
        style={{ maxWidth: "680px", width: "95%" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="duel-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <Keyboard size={20} color="#38bdf8" />
            <h3 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: "#f8fafc" }}>
              {tr("Scorciatoie da Tastiera & Cheatsheet", "Keyboard Shortcuts & Cheatsheet")}
            </h3>
          </div>
          <button type="button" className="duel-modal-close-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {/* Category Tabs */}
        <div style={{ display: "flex", gap: "0.4rem", padding: "0.6rem 1rem", borderBottom: "1px solid rgba(255,255,255,0.08)", background: "rgba(15,23,42,0.4)" }}>
          {categories.map((c) => (
            <button
              key={c.key}
              type="button"
              className={`duel-filter-btn ${activeCategory === c.key ? "active" : ""}`}
              style={{ fontSize: "0.75rem", padding: "0.25rem 0.65rem" }}
              onClick={() => setActiveCategory(c.key)}
            >
              {c.label}
            </button>
          ))}
        </div>

        {/* Shortcuts List */}
        <div style={{ maxHeight: "420px", overflowY: "auto", padding: "0.8rem 1rem", display: "flex", flexDirection: "column", gap: "0.45rem" }}>
          {filtered.map((s) => {
            const isEditing = editingId === s.id;
            return (
              <div
                key={s.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "0.55rem 0.8rem",
                  borderRadius: "0.6rem",
                  background: isEditing ? "rgba(56, 189, 248, 0.12)" : "rgba(30, 41, 59, 0.45)",
                  border: isEditing ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.06)",
                  transition: "all 0.15s ease",
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: "0.86rem", color: "#f1f5f9" }}>
                    {tr(s.nameIt, s.nameEn)}
                  </div>
                  <div style={{ fontSize: "0.72rem", color: "#94a3b8", marginTop: "0.1rem" }}>
                    {tr(s.descIt, s.descEn)}
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  {isEditing ? (
                    <input
                      autoFocus
                      type="text"
                      readOnly
                      placeholder={tr("Premi un tasto...", "Press key...")}
                      onKeyDown={(e) => handleKeyDown(e, s.id)}
                      onBlur={() => setEditingId(null)}
                      style={{
                        width: "120px",
                        textAlign: "center",
                        fontSize: "0.8rem",
                        padding: "0.3rem",
                        borderRadius: "0.4rem",
                        border: "1px solid #38bdf8",
                        background: "#0f172a",
                        color: "#38bdf8",
                        fontWeight: 800,
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setEditingId(s.id)}
                      title={tr("Fai clic per personalizzare questo tasto", "Click to customize key")}
                      style={{
                        padding: "0.3rem 0.65rem",
                        borderRadius: "0.45rem",
                        background: "linear-gradient(180deg, #334155 0%, #1e293b 100%)",
                        border: "1px solid rgba(255,255,255,0.15)",
                        boxShadow: "0 2px 4px rgba(0,0,0,0.4), 0 0 0 1px rgba(0,0,0,0.5)",
                        color: "#fbbf24",
                        fontSize: "0.82rem",
                        fontFamily: "monospace",
                        fontWeight: 800,
                        letterSpacing: "0.05em",
                        cursor: "pointer",
                      }}
                    >
                      {s.display}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer with Reset, Protection Toggle, and Done */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "0.8rem 1rem",
            borderTop: "1px solid rgba(255,255,255,0.08)",
            background: "rgba(15,23,42,0.6)",
            flexWrap: "wrap",
            gap: "0.5rem",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.8rem" }}>
            <button
              type="button"
              className="duel-button"
              onClick={handleReset}
              style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontSize: "0.75rem" }}
            >
              <RotateCcw size={13} />
              <span>{tr("Reimposta Predefinite", "Reset Defaults")}</span>
            </button>

            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.4rem",
                fontSize: "0.75rem",
                color: "#94a3b8",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={protectShuffle}
                onChange={(e) => {
                  const val = e.target.checked;
                  setProtectShuffle(val);
                  setShuffleProtectionEnabled(val);
                }}
                style={{ accentColor: "#38bdf8" }}
              />
              <span>{tr("Conferma prima di rimescolare (anti-errore)", "Confirm before shuffle (anti-misclick)")}</span>
            </label>
          </div>

          <button
            type="button"
            className="duel-button primary"
            onClick={onClose}
            style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontSize: "0.8rem" }}
          >
            <Check size={14} />
            <span>{tr("Salva e Chiudi", "Save & Close")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
