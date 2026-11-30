export type ArenaId =
  | "forest"
  | "temple"
  | "volcano"
  | "abyss"
  | "arcane_city"
  | "cemetery"
  | "desert"
  | "sanctuary"
  | "void"
  | "library";

export interface ArenaDefinition {
  id: ArenaId;
  name: string;
  nameEn: string;
  description: string;
  descriptionEn: string;
  image: string;
  themeColor: string;
  runeColor: string;
  lanternLeft: string;
  lanternRight: string;
  tableGlow: string;
  icon: string;
}

export const ARENAS: ArenaDefinition[] = [
  {
    id: "forest",
    name: "Foresta Incantata",
    nameEn: "Enchanted Forest",
    description: "Alberi secolari millenari e radici luminescenti cariche di mana silvano.",
    descriptionEn: "Millenary ancient trees and glowing roots pulsing with sylvan mana.",
    image: "/arenas/forest.webp",
    themeColor: "#22c55e",
    runeColor: "rgba(74, 222, 128, 0.22)",
    lanternLeft: "rgba(34, 197, 94, 0.28)",
    lanternRight: "rgba(163, 230, 53, 0.24)",
    tableGlow: "radial-gradient(ellipse at 50% 50%, rgba(10, 30, 18, 0.38) 0%, rgba(6, 20, 12, 0.65) 55%, rgba(2, 8, 5, 0.84) 100%)",
    icon: "🌲",
  },
  {
    id: "temple",
    name: "Tempio Antico",
    nameEn: "Ancient Temple",
    description: "Santuario di pietra scolpita e colonne millenarie avvolte da rampicanti e mistero.",
    descriptionEn: "Carved stone sanctuary and ancient pillars shrouded in vines and arcane mysteries.",
    image: "/arenas/temple.webp",
    themeColor: "#eab308",
    runeColor: "rgba(234, 179, 8, 0.22)",
    lanternLeft: "rgba(245, 158, 11, 0.28)",
    lanternRight: "rgba(217, 119, 6, 0.24)",
    tableGlow: "radial-gradient(ellipse at 50% 50%, rgba(28, 24, 14, 0.38) 0%, rgba(18, 15, 8, 0.65) 55%, rgba(6, 5, 2, 0.84) 100%)",
    icon: "🏛️",
  },
  {
    id: "volcano",
    name: "Caldera Vulcanica",
    nameEn: "Volcanic Caldera",
    description: "Rocce basaltiche incandescenti e fiumi di magma fuso carichi di energia distruttiva.",
    descriptionEn: "Incandescent basalt rocks and molten lava flows surging with raw destructive power.",
    image: "/arenas/volcano.webp",
    themeColor: "#ef4444",
    runeColor: "rgba(249, 115, 22, 0.24)",
    lanternLeft: "rgba(239, 68, 68, 0.30)",
    lanternRight: "rgba(245, 158, 11, 0.28)",
    tableGlow: "radial-gradient(ellipse at 50% 50%, rgba(36, 12, 12, 0.38) 0%, rgba(22, 7, 7, 0.65) 55%, rgba(8, 2, 2, 0.84) 100%)",
    icon: "🌋",
  },
  {
    id: "abyss",
    name: "Rovine Sommerse",
    nameEn: "Sunken Ruins",
    description: "Profondità oceaniche illuminate da bioluminescenza marina e reliquie sommerse.",
    descriptionEn: "Abyssal oceanic depths glowing with marine bioluminescence and sunken relics.",
    image: "/arenas/abyss.webp",
    themeColor: "#06b6d4",
    runeColor: "rgba(34, 211, 238, 0.22)",
    lanternLeft: "rgba(6, 182, 212, 0.28)",
    lanternRight: "rgba(59, 130, 246, 0.24)",
    tableGlow: "radial-gradient(ellipse at 50% 50%, rgba(8, 26, 36, 0.38) 0%, rgba(4, 16, 24, 0.65) 55%, rgba(1, 6, 10, 0.84) 100%)",
    icon: "🌊",
  },
  {
    id: "arcane_city",
    name: "Città Arcana",
    nameEn: "Arcane City",
    description: "Guglie fluttuanti e ponti di cristallo sopra le nuvole di una metropoli magica.",
    descriptionEn: "Floating spires and crystal walkways soaring above the clouds of a high-magic metropolis.",
    image: "/arenas/arcane_city.webp",
    themeColor: "#38bdf8",
    runeColor: "rgba(56, 189, 248, 0.22)",
    lanternLeft: "rgba(56, 189, 248, 0.28)",
    lanternRight: "rgba(168, 85, 247, 0.24)",
    tableGlow: "radial-gradient(ellipse at 50% 50%, rgba(14, 28, 48, 0.38) 0%, rgba(8, 17, 30, 0.65) 55%, rgba(3, 7, 14, 0.84) 100%)",
    icon: "✨",
  },
  {
    id: "cemetery",
    name: "Cimitero Gotico",
    nameEn: "Gothic Cemetery",
    description: "Mausolei coperti di nebbia spettrale, lanterne di fuoco fatuo e tombe dimenticate.",
    descriptionEn: "Crypts shrouded in ghostly fog, will-o'-the-wisp lanterns, and ancient forgotten tombs.",
    image: "/arenas/cemetery.webp",
    themeColor: "#a855f7",
    runeColor: "rgba(168, 85, 247, 0.22)",
    lanternLeft: "rgba(147, 51, 234, 0.28)",
    lanternRight: "rgba(168, 85, 247, 0.24)",
    tableGlow: "radial-gradient(ellipse at 50% 50%, rgba(26, 14, 38, 0.38) 0%, rgba(15, 8, 22, 0.65) 55%, rgba(6, 2, 10, 0.84) 100%)",
    icon: "🪦",
  },
  {
    id: "desert",
    name: "Deserto Mistico",
    nameEn: "Mystic Desert",
    description: "Dune dorate al crepuscolo con piramidi celesti e obelischi di mana primordiale.",
    descriptionEn: "Golden twilight sand dunes with celestial monoliths and primordial mana obelisks.",
    image: "/arenas/desert.webp",
    themeColor: "#f59e0b",
    runeColor: "rgba(245, 158, 11, 0.22)",
    lanternLeft: "rgba(245, 158, 11, 0.28)",
    lanternRight: "rgba(217, 119, 6, 0.24)",
    tableGlow: "radial-gradient(ellipse at 50% 50%, rgba(34, 22, 12, 0.38) 0%, rgba(20, 12, 6, 0.65) 55%, rgba(8, 4, 2, 0.84) 100%)",
    icon: "🏜️",
  },
  {
    id: "sanctuary",
    name: "Santuario Celestiale",
    nameEn: "Celestial Sanctuary",
    description: "Cattedrale solenne di marmo puro tra le stelle, benedetta dalla luce dei piani alti.",
    descriptionEn: "Solemn cathedral of pure marble among the stars, blessed by upper planar light.",
    image: "/arenas/sanctuary.webp",
    themeColor: "#fbbf24",
    runeColor: "rgba(251, 191, 36, 0.24)",
    lanternLeft: "rgba(251, 191, 36, 0.30)",
    lanternRight: "rgba(254, 240, 138, 0.26)",
    tableGlow: "radial-gradient(ellipse at 50% 50%, rgba(26, 26, 40, 0.36) 0%, rgba(15, 15, 26, 0.62) 55%, rgba(5, 5, 12, 0.82) 100%)",
    icon: "🕊️",
  },
  {
    id: "void",
    name: "Dimensione Oscura",
    nameEn: "Dark Void",
    description: "Vuoto astrale con fratture cosmiche iridescenti e singolarità sconosciute.",
    descriptionEn: "Astral void featuring iridescent cosmic rifts and unknown gravitational singularities.",
    image: "/arenas/void.webp",
    themeColor: "#818cf8",
    runeColor: "rgba(129, 140, 248, 0.24)",
    lanternLeft: "rgba(99, 102, 241, 0.30)",
    lanternRight: "rgba(192, 132, 252, 0.26)",
    tableGlow: "radial-gradient(ellipse at 50% 50%, rgba(18, 18, 36, 0.38) 0%, rgba(10, 10, 22, 0.65) 55%, rgba(3, 3, 10, 0.84) 100%)",
    icon: "🌌",
  },
  {
    id: "library",
    name: "Biblioteca Arcana",
    nameEn: "Arcane Library",
    description: "Scaffali infiniti di tomi incantati, pergamene luminose e clessidre del tempo.",
    descriptionEn: "Endless shelves of enchanted grimoires, glowing scrolls, and cosmic hourglasses.",
    image: "/arenas/library.webp",
    themeColor: "#34d399",
    runeColor: "rgba(52, 211, 153, 0.22)",
    lanternLeft: "rgba(245, 158, 11, 0.28)",
    lanternRight: "rgba(52, 211, 153, 0.24)",
    tableGlow: "radial-gradient(ellipse at 50% 50%, rgba(24, 20, 16, 0.38) 0%, rgba(14, 11, 8, 0.65) 55%, rgba(5, 4, 3, 0.84) 100%)",
    icon: "📖",
  },
];

const STORAGE_KEY = "manateca_duels_arena_preference";

/**
 * Deterministic hash function: maps any string (like room_code) into a consistent integer.
 * Ensures 100% deterministic arena selection across all multiplayer clients without sending heavy network assets.
 */
export function hashStringToSeed(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0; // Convert to 32bit integer
  }
  return Math.abs(hash);
}

/**
 * Returns the stored arena preference ("random" or specific ArenaId).
 */
export function getStoredArenaPreference(): string {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (val && (val === "random" || ARENAS.some((a) => a.id === val))) {
      return val;
    }
  } catch {
    // Ignore localStorage access restrictions
  }
  return "random";
}

/**
 * Persists user arena preference to localStorage.
 */
export function setStoredArenaPreference(preference: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // Ignore localStorage access restrictions
  }
}

/**
 * Resolves the effective arena definition:
 * - If preference is a specific ArenaId, uses that arena.
 * - If preference is "random", deterministically picks an arena based on roomCode if present,
 *   or falls back to a deterministic match seed / daily seed.
 */
export function resolveEffectiveArena(
  preference: string,
  roomCode?: string | null
): ArenaDefinition {
  if (preference !== "random") {
    const found = ARENAS.find((a) => a.id === preference);
    if (found) return found;
  }

  // Deterministic calculation for "random":
  // If roomCode exists, every player connected to this room has the exact same roomCode string,
  // guaranteeing that all players see the exact same arena without transmitting image binaries.
  if (roomCode && roomCode.trim().length > 0) {
    const seed = hashStringToSeed(roomCode.trim().toUpperCase());
    const index = seed % ARENAS.length;
    return ARENAS[index];
  }

  // If no roomCode (e.g. solo offline or unassigned room), use a stable session seed
  return ARENAS[0];
}
