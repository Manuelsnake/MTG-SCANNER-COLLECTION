import { useEffect, useState } from "react";

export type ManaThemePreset = "royal-gold" | "arcane-night" | "dark-classic";

export interface ManaAppearanceSettings {
  preset: ManaThemePreset;
  visualEffects: boolean;
  ornateFrames: boolean;
  dynamicBackdrop: boolean;
}

const STORAGE_KEY = "manateca:appearance:v1";

export const DEFAULT_APPEARANCE: ManaAppearanceSettings = {
  preset: "royal-gold",
  visualEffects: true,
  ornateFrames: false,
  dynamicBackdrop: true,
};

const listeners = new Set<(next: ManaAppearanceSettings) => void>();

export function loadManaAppearance(): ManaAppearanceSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_APPEARANCE;
    const parsed = JSON.parse(raw) as Partial<ManaAppearanceSettings>;
    const preset: ManaThemePreset =
      parsed.preset === "arcane-night" || parsed.preset === "dark-classic"
        ? parsed.preset
        : "royal-gold";
    return {
      preset,
      visualEffects: parsed.visualEffects !== false,
      ornateFrames: parsed.ornateFrames === true,
      dynamicBackdrop: parsed.dynamicBackdrop !== false,
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function applyManaAppearance(settings: ManaAppearanceSettings): void {
  if (typeof document === "undefined") return;
  const body = document.body;
  body.dataset.manaStyle = settings.preset;
  body.dataset.manaFx = settings.visualEffects ? "1" : "0";
  body.dataset.manaFrames = settings.ornateFrames ? "1" : "0";
  body.dataset.manaBg = settings.dynamicBackdrop ? "1" : "0";
}

export function saveManaAppearance(settings: ManaAppearanceSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* Private or read-only storage: keep active session style in DOM. */
  }
  applyManaAppearance(settings);
  for (const listener of listeners) {
    listener(settings);
  }
}

export function useManaAppearance(): [
  ManaAppearanceSettings,
  (patch: Partial<ManaAppearanceSettings>) => void
] {
  const [appearance, setAppearance] = useState<ManaAppearanceSettings>(() =>
    loadManaAppearance()
  );

  useEffect(() => {
    applyManaAppearance(appearance);
    const onChange = (next: ManaAppearanceSettings) => setAppearance(next);
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  const updateAppearance = (patch: Partial<ManaAppearanceSettings>) => {
    const next: ManaAppearanceSettings = { ...loadManaAppearance(), ...patch };
    saveManaAppearance(next);
  };

  return [appearance, updateAppearance];
}
