/**
 * ManaTeca — Duelli 4.0 | Global Keyboard Shortcuts Manager
 * Handles configurable hotkeys, key rebinding, input suppression,
 * and standard MTG Arena / Duelli gameplay actions.
 */

export interface DuelShortcut {
  id: string;
  key: string; // e.g. "KeyQ", "KeyD", "Space", "KeyH"
  display: string; // e.g. "Q", "D", "Spazio", "H"
  nameIt: string;
  nameEn: string;
  descIt: string;
  descEn: string;
  category: "gameplay" | "cards" | "library" | "ui";
}

export const DEFAULT_SHORTCUTS: DuelShortcut[] = [
  // Gameplay & Phases
  {
    id: "pass_phase",
    key: "Space",
    display: "Space",
    nameIt: "Passa priorità / Avanza fase",
    nameEn: "Pass priority / Next phase",
    descIt: "Cede la priorità o avanza alla fase successiva",
    descEn: "Pass priority or advance to next phase",
    category: "gameplay",
  },
  {
    id: "quick_advance",
    key: "KeyE",
    display: "E",
    nameIt: "Avanzamento rapido",
    nameEn: "Quick advance",
    descIt: "Avanza turno o fase rapidamente",
    descEn: "Advance turn or phase quickly",
    category: "gameplay",
  },
  {
    id: "auto_pass_toggle",
    key: "KeyA",
    display: "A",
    nameIt: "Attiva/Disattiva Auto-pass",
    nameEn: "Toggle Auto-pass",
    descIt: "Abilita o disabilita il passaggio automatico della priorità",
    descEn: "Enable or disable automatic priority passing",
    category: "gameplay",
  },

  // Cards & Battlefield
  {
    id: "tap_card",
    key: "KeyQ",
    display: "Q",
    nameIt: "TAP / STAP permanente",
    nameEn: "TAP / UNTAP permanent",
    descIt: "Ruota o raddrizza le carte selezionate sul campo",
    descEn: "Tap or untap selected cards on battlefield",
    category: "cards",
  },
  {
    id: "draw_card",
    key: "KeyD",
    display: "D",
    nameIt: "Pesca 1 carta",
    nameEn: "Draw 1 card",
    descIt: "Pesca istantaneamente una carta dal grimorio in mano",
    descEn: "Instantly draw 1 card from library to hand",
    category: "library",
  },
  {
    id: "shuffle_deck",
    key: "KeyR",
    display: "R",
    nameIt: "Rimescola Grimorio",
    nameEn: "Shuffle Library",
    descIt: "Rimescola il grimorio",
    descEn: "Shuffle your library",
    category: "library",
  },
  {
    id: "search_library",
    key: "KeyL",
    display: "L",
    nameIt: "Cerca nel Grimorio (Tutor)",
    nameEn: "Search Library (Tutor)",
    descIt: "Apre la finestra di ricerca e tutor nel grimorio",
    descEn: "Opens library search & tutor modal",
    category: "library",
  },
  {
    id: "scry_prompt",
    key: "KeyS",
    display: "S",
    nameIt: "Profetizza (Scry)",
    nameEn: "Scry",
    descIt: "Apre la modale Profetizza per ordinare le carte in cima/fondo",
    descEn: "Opens Scry modal to order cards top/bottom",
    category: "library",
  },
  {
    id: "surveil_prompt",
    key: "KeyV",
    display: "V",
    nameIt: "Sorveglia (Surveil)",
    nameEn: "Surveil",
    descIt: "Apre la modale Sorveglia per mettere carte al cimitero o in cima",
    descEn: "Opens Surveil modal to send cards to grave or top",
    category: "library",
  },
  {
    id: "mill_prompt",
    key: "KeyM",
    display: "M",
    nameIt: "Macina (Mill)",
    nameEn: "Mill",
    descIt: "Macina carte dalla cima del grimorio al cimitero",
    descEn: "Mill cards from top of library to graveyard",
    category: "library",
  },
  {
    id: "command_zone",
    key: "KeyC",
    display: "C",
    nameIt: "Zona di Comando",
    nameEn: "Command Zone",
    descIt: "Mette a fuoco o apre la banchina del Comandante",
    descEn: "Focus or open Commander dock",
    category: "cards",
  },

  // UI & Interface
  {
    id: "toggle_hand",
    key: "KeyH",
    display: "H",
    nameIt: "Mostra/Nascondi Mano",
    nameEn: "Toggle Hand Visibility",
    descIt: "Comprime o espande la mano a ventaglio",
    descEn: "Collapse or expand parabolic fanned hand",
    category: "ui",
  },
  {
    id: "clear_selection",
    key: "Escape",
    display: "Esc",
    nameIt: "Chiudi finestre / Deseleziona",
    nameEn: "Close modals / Deselect",
    descIt: "Chiude qualsiasi finestra modale attiva o deseleziona",
    descEn: "Close any open modal or deselect picked cards",
    category: "ui",
  },
  {
    id: "cheatsheet",
    key: "F1",
    display: "F1 / ?",
    nameIt: "Guida Scorciatoie (Cheatsheet)",
    nameEn: "Shortcuts Cheatsheet",
    descIt: "Visualizza il riepilogo rapido di tutte le scorciatoie",
    descEn: "Display quick summary of all keyboard shortcuts",
    category: "ui",
  },
];

const STORAGE_KEY = "manateca_duel_shortcuts_config";
const SHUFFLE_PROTECTION_KEY = "manateca_shuffle_protection";

export function isShuffleProtectionEnabled(): boolean {
  try {
    const val = localStorage.getItem(SHUFFLE_PROTECTION_KEY);
    return val === null ? true : val === "true";
  } catch {
    return true;
  }
}

export function setShuffleProtectionEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SHUFFLE_PROTECTION_KEY, enabled ? "true" : "false");
  } catch {
    // ignore
  }
}

export function loadUserShortcuts(): DuelShortcut[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SHORTCUTS;
    const custom = JSON.parse(raw) as Record<string, { key: string; display: string }>;
    return DEFAULT_SHORTCUTS.map((s) => {
      if (custom[s.id]) {
        return { ...s, key: custom[s.id].key, display: custom[s.id].display };
      }
      return s;
    });
  } catch {
    return DEFAULT_SHORTCUTS;
  }
}

export function saveUserShortcuts(shortcuts: DuelShortcut[]): void {
  try {
    const map: Record<string, { key: string; display: string }> = {};
    for (const s of shortcuts) {
      map[s.id] = { key: s.key, display: s.display };
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // storage unavailable
  }
}

export function resetUserShortcuts(): DuelShortcut[] {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  return DEFAULT_SHORTCUTS;
}

/** Check if current focused element is an interactive input where hotkeys must be suppressed */
export function isInputFocused(): boolean {
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if ((active as HTMLElement).isContentEditable) return true;
  return false;
}
