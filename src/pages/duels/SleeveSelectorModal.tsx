import { useState, useRef } from "react";
import { Upload, Check, X, Palette } from "lucide-react";
import { MANATECA_SLEEVES, saveCustomSleeve, getActiveSleeveId, setActiveSleeveId, SleeveDefinition } from "./sleeves";
import { Translator } from "./types";

interface Props {
  onSelectSleeve: (sleeveId: string) => void;
  onClose: () => void;
  tr: Translator;
}

export function SleeveSelectorModal({ onSelectSleeve, onClose, tr }: Props) {
  const [currentId, setCurrentId] = useState<string>(getActiveSleeveId());
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleSelect = (sleeve: SleeveDefinition) => {
    setCurrentId(sleeve.id);
    setActiveSleeveId(sleeve.id);
    onSelectSleeve(sleeve.id);
  };

  const handleCustomUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUri = reader.result as string;
      const customId = saveCustomSleeve("custom_uploaded", tr("Sleeve Personalizzata", "Custom Sleeve"), dataUri);
      setCurrentId(customId);
      setActiveSleeveId(customId);
      onSelectSleeve(customId);
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="duel-modal-backdrop" onClick={onClose}>
      <div
        className="duel-modal-dialog"
        style={{ maxWidth: "860px", width: "95%", maxHeight: "90vh", display: "flex", flexDirection: "column" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="duel-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
            <Palette size={22} color="#fbbf24" />
            <div>
              <h3 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: "#f8fafc" }}>
                {tr("Sleeve del Grimorio & Carte", "Deck Sleeves & Card Backs")}
              </h3>
              <div style={{ fontSize: "0.72rem", color: "#94a3b8" }}>
                {tr(
                  "Scegli tra 10 sleeve fantasy originali ManaTeca o carica la tua grafica personale",
                  "Choose from 10 original ManaTeca sleeves or upload your custom back"
                )}
              </div>
            </div>
          </div>
          <button type="button" className="duel-modal-close-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {/* Sleeves Gallery Grid */}
        <div
          style={{
            flex: 1,
            overflowY: "auto",
            padding: "1rem",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(145px, 1fr))",
            gap: "1rem",
            background: "rgba(11, 15, 25, 0.4)",
          }}
        >
          {MANATECA_SLEEVES.map((sleeve) => {
            const isSelected = currentId === sleeve.id;
            return (
              <div
                key={sleeve.id}
                onClick={() => handleSelect(sleeve)}
                style={{
                  position: "relative",
                  borderRadius: "0.75rem",
                  overflow: "hidden",
                  border: isSelected ? "2.5px solid #fbbf24" : "1px solid rgba(255,255,255,0.12)",
                  boxShadow: isSelected
                    ? "0 0 20px rgba(251, 191, 36, 0.6), 0 6px 16px rgba(0,0,0,0.8)"
                    : "0 4px 12px rgba(0,0,0,0.6)",
                  cursor: "pointer",
                  background: "#0f172a",
                  transform: isSelected ? "scale(1.03)" : "none",
                  transition: "all 0.18s cubic-bezier(0.16, 1, 0.3, 1)",
                  display: "flex",
                  flexDirection: "column",
                }}
              >
                {/* Sleeve Graphic Thumbnail */}
                <div
                  style={{
                    height: "190px",
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background: "#090d16",
                  }}
                  dangerouslySetInnerHTML={{ __html: sleeve.renderSvg() }}
                />

                {/* Footer Label */}
                <div
                  style={{
                    padding: "0.45rem 0.6rem",
                    background: isSelected ? "rgba(251, 191, 36, 0.18)" : "rgba(15, 23, 42, 0.95)",
                    borderTop: "1px solid rgba(255,255,255,0.06)",
                    textAlign: "center",
                  }}
                >
                  <div style={{ fontSize: "0.76rem", fontWeight: 800, color: isSelected ? "#fbbf24" : "#f1f5f9" }}>
                    {tr(sleeve.name, sleeve.nameEn)}
                  </div>
                  <div
                    style={{
                      fontSize: "0.62rem",
                      color: "#94a3b8",
                      marginTop: "0.1rem",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                    title={tr(sleeve.description, sleeve.descriptionEn)}
                  >
                    {tr(sleeve.description, sleeve.descriptionEn)}
                  </div>
                </div>

                {isSelected && (
                  <div
                    style={{
                      position: "absolute",
                      top: "8px",
                      right: "8px",
                      width: "24px",
                      height: "24px",
                      borderRadius: "50%",
                      background: "#fbbf24",
                      color: "#0f172a",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      boxShadow: "0 2px 6px rgba(0,0,0,0.8)",
                    }}
                  >
                    <Check size={16} strokeWidth={3} />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Custom Upload Bar & Confirmation Footer */}
        <div
          style={{
            padding: "0.8rem 1rem",
            background: "rgba(15, 23, 42, 0.8)",
            borderTop: "1px solid rgba(255,255,255,0.08)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "0.6rem",
          }}
        >
          <div>
            <input
              type="file"
              ref={fileInputRef}
              accept="image/*"
              style={{ display: "none" }}
              onChange={handleCustomUpload}
            />
            <button
              type="button"
              className="duel-button"
              onClick={() => fileInputRef.current?.click()}
              style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.78rem" }}
            >
              <Upload size={14} />
              <span>{tr("Carica Sleeve Personalizzata (PNG/JPG)", "Upload Custom Sleeve (PNG/JPG)")}</span>
            </button>
          </div>

          <button
            type="button"
            className="duel-button primary"
            onClick={onClose}
            style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.82rem", fontWeight: 800 }}
          >
            <Check size={16} />
            <span>{tr("Applica al Tavolo", "Apply to Table")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
