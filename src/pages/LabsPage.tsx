import { useEffect, useState } from "react";
import { FlaskConical, Hammer, Sparkles } from "lucide-react";
import { WorkspaceHeading } from "../components/WorkspaceHeading";
import { labsApi } from "../services/labs";
import type { ForgeProfile, LabsLaunchIntent, LabsSubtab } from "../types/labs";
import { ForgiaView } from "./labs/ForgiaView";
import { GrimorioView } from "./labs/GrimorioView";

interface LabsPageProps {
  launchIntent?: LabsLaunchIntent | null;
  onNavigateToDecks: (deckId?: string) => void;
  onNavigateToWishlist: () => void;
}

function normalizeLabsSubtab(raw?: LabsSubtab): "grimorio" | "forgia" {
  return raw === "forgia" ? "forgia" : "grimorio";
}

export function LabsPage({
  launchIntent,
  onNavigateToDecks,
  onNavigateToWishlist,
}: LabsPageProps) {
  const [subtab, setSubtab] = useState<"grimorio" | "forgia">(
    normalizeLabsSubtab(launchIntent?.subtab),
  );
  const [profiles, setProfiles] = useState<ForgeProfile[]>([]);
  const [grimorioIntent, setGrimorioIntent] = useState<LabsLaunchIntent | null>(
    launchIntent ?? null,
  );

  useEffect(() => {
    if (launchIntent) {
      setGrimorioIntent(launchIntent);
      setSubtab(normalizeLabsSubtab(launchIntent.subtab));
    }
  }, [launchIntent]);

  useEffect(() => {
    void labsApi
      .listProfiles()
      .then(setProfiles)
      .catch(() => setProfiles([]));
  }, []);

  return (
    <div className="space-y-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-[var(--codex-border,rgba(184,146,84,0.28))]">
        <WorkspaceHeading
          chapter="Strumenti avanzati"
          title="Laboratori"
          description="Spazio unificato per analisi combo e sinergie e costruzione guidata Commander con la Forgia."
          icon={<FlaskConical className="h-5 w-5 text-amber-300" aria-hidden="true" />}
        />

        {/* Sub-navigation inside the single sidebar entry using Codex bookmark tabs */}
        <nav aria-label="Sezioni Laboratori" className="codex-tabs inline-flex items-center">
          <button
            type="button"
            data-labs-tab="grimorio"
            aria-selected={subtab === "grimorio"}
            aria-pressed={subtab === "grimorio"}
            onClick={() => setSubtab("grimorio")}
            className={`codex-bookmark-tab ${subtab === "grimorio" ? "is-active" : ""}`}
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Grimorio delle Sinergie
          </button>
          <button
            type="button"
            data-labs-tab="forgia"
            aria-selected={subtab === "forgia"}
            aria-pressed={subtab === "forgia"}
            onClick={() => setSubtab("forgia")}
            className={`codex-bookmark-tab ${subtab === "forgia" ? "is-active" : ""}`}
          >
            <Hammer className="h-3.5 w-3.5" aria-hidden="true" />
            Forgia dei Comandanti
          </button>
        </nav>
      </div>

      {subtab === "grimorio" && (
        <GrimorioView
          launchIntent={grimorioIntent}
          onNavigateToDecks={onNavigateToDecks}
          onOpenForgiaPreview={() => setSubtab("forgia")}
        />
      )}

      <div className={subtab === "forgia" ? "" : "hidden"}>
        <ForgiaView
          profiles={profiles}
          onProfilesUpdated={setProfiles}
          onAnalyzeInGrimorio={(commanders, cardNames) => {
            setGrimorioIntent({
              subtab: "grimorio",
              mode: "selected_cards",
              commanderName: commanders.join(" + "),
              selectedCards: cardNames,
              nonce: Date.now(),
            });
            setSubtab("grimorio");
          }}
          onNavigateToDecks={onNavigateToDecks}
          onNavigateToWishlist={onNavigateToWishlist}
        />
      </div>
    </div>
  );
}

export default LabsPage;
