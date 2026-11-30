// ============================================================================
// ManaTeca Duelli 4.0 — Sleeves System: 10 Original Fantasy Sleeves & Custom
// ============================================================================

export type SleeveId =
  | "crimson_dragon"
  | "primeval_forest"
  | "arcane_runes"
  | "dark_abyss"
  | "golden_phoenix"
  | "celestial_crystal"
  | "lunar_wolf"
  | "gothic_necropolis"
  | "elemental_storm"
  | "library_of_time"
  | "custom";

export interface SleeveDefinition {
  id: SleeveId;
  name: string;
  nameEn: string;
  description: string;
  descriptionEn: string;
  borderColor: string;
  glowColor: string;
  renderSvg: () => string; // Standalone high-res SVG markup
}

export const SLEEVES: SleeveDefinition[] = [
  {
    id: "crimson_dragon",
    name: "Drago Cremisi",
    nameEn: "Crimson Dragon",
    description: "Scaglie d'ossidiana vulcanica con un fiammeggiante sigillo draconico cremisi.",
    descriptionEn: "Volcanic obsidian scales with a blazing crimson draconic crest.",
    borderColor: "#dc2626",
    glowColor: "rgba(220, 38, 38, 0.45)",
    renderSvg: () => `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 350" width="100%" height="100%">
        <defs>
          <radialGradient id="cd_bg" cx="50%" cy="40%" r="65%">
            <stop offset="0%" stop-color="#450a0a" />
            <stop offset="60%" stop-color="#1c0404" />
            <stop offset="100%" stop-color="#090101" />
          </radialGradient>
          <linearGradient id="cd_gold" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#fbbf24" />
            <stop offset="50%" stop-color="#dc2626" />
            <stop offset="100%" stop-color="#7f1d1d" />
          </linearGradient>
        </defs>
        <rect width="250" height="350" fill="url(#cd_bg)" rx="14" />
        <rect x="8" y="8" width="234" height="334" fill="none" stroke="#ef4444" stroke-width="1.8" rx="10" opacity="0.6" />
        <rect x="14" y="14" width="222" height="322" fill="none" stroke="#fbbf24" stroke-width="0.8" rx="8" opacity="0.4" />
        <!-- Dragon Head / Crest -->
        <g transform="translate(125, 175) scale(0.95)" filter="drop-shadow(0 0 10px #ef4444)">
          <circle r="72" fill="none" stroke="url(#cd_gold)" stroke-width="2.5" stroke-dasharray="6 3" />
          <circle r="58" fill="none" stroke="#dc2626" stroke-width="1.2" opacity="0.7" />
          <!-- Dragon Wings & Horns Silhouette -->
          <path d="M 0,-48 C 18,-35 44,-22 56,-2 C 40,4 28,18 24,34 C 14,24 4,20 0,38 C -4,20 -14,24 -24,34 C -28,18 -40,4 -56,-2 C -44,-22 -18,-35 0,-48 Z" fill="url(#cd_gold)" />
          <polygon points="0,-36 8,-12 0,16 -8,-12" fill="#fef08a" opacity="0.9" />
          <polygon points="0,-46 4,-38 -4,-38" fill="#ffffff" />
          <circle cx="-16" cy="-6" r="3.5" fill="#fef08a" />
          <circle cx="16" cy="-6" r="3.5" fill="#fef08a" />
        </g>
      </svg>
    `,
  },
  {
    id: "primeval_forest",
    name: "Foresta Primordiale",
    nameEn: "Primeval Forest",
    description: "L'albero del mondo silvano avvolto da radici cariche di mana smeraldino.",
    descriptionEn: "The sylvan world tree shrouded in ancient roots glowing with emerald mana.",
    borderColor: "#16a34a",
    glowColor: "rgba(22, 163, 74, 0.45)",
    renderSvg: () => `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 350" width="100%" height="100%">
        <defs>
          <radialGradient id="pf_bg" cx="50%" cy="45%" r="65%">
            <stop offset="0%" stop-color="#064e3b" />
            <stop offset="60%" stop-color="#022c22" />
            <stop offset="100%" stop-color="#011611" />
          </radialGradient>
          <linearGradient id="pf_tree" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#86efac" />
            <stop offset="50%" stop-color="#22c55e" />
            <stop offset="100%" stop-color="#14532d" />
          </linearGradient>
        </defs>
        <rect width="250" height="350" fill="url(#pf_bg)" rx="14" />
        <rect x="8" y="8" width="234" height="334" fill="none" stroke="#22c55e" stroke-width="1.8" rx="10" opacity="0.6" />
        <rect x="14" y="14" width="222" height="322" fill="none" stroke="#86efac" stroke-width="0.8" rx="8" opacity="0.4" />
        <g transform="translate(125, 175) scale(0.95)" filter="drop-shadow(0 0 12px #22c55e)">
          <circle r="70" fill="none" stroke="#4ade80" stroke-width="2" stroke-dasharray="5 5" />
          <!-- Sylvan Tree -->
          <path d="M -6,52 L -6,14 C -18,12 -36,-6 -34,-26 C -32,-42 -16,-56 0,-58 C 16,-56 32,-42 34,-26 C 36,-6 18,12 6,14 L 6,52 C 14,58 28,62 38,65 L 36,69 C 24,66 12,62 0,60 C -12,62 -24,66 -36,69 L -38,65 C -28,62 -14,58 -6,52 Z" fill="url(#pf_tree)" />
          <circle cx="0" cy="-28" r="16" fill="#bbf7d0" opacity="0.75" />
          <circle cx="-16" cy="-20" r="10" fill="#86efac" opacity="0.65" />
          <circle cx="16" cy="-20" r="10" fill="#86efac" opacity="0.65" />
        </g>
      </svg>
    `,
  },
  {
    id: "arcane_runes",
    name: "Rune Arcane",
    nameEn: "Arcane Runes",
    description: "Glifi celestiali e cerchi di trasmutazione nell'abisso indaco dei sapienti.",
    descriptionEn: "Celestial glyphs and transmutation circles floating in sage indigo depths.",
    borderColor: "#38bdf8",
    glowColor: "rgba(56, 189, 248, 0.45)",
    renderSvg: () => `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 350" width="100%" height="100%">
        <defs>
          <radialGradient id="ar_bg" cx="50%" cy="50%" r="65%">
            <stop offset="0%" stop-color="#0c4a6e" />
            <stop offset="60%" stop-color="#082f49" />
            <stop offset="100%" stop-color="#031320" />
          </radialGradient>
        </defs>
        <rect width="250" height="350" fill="url(#ar_bg)" rx="14" />
        <rect x="8" y="8" width="234" height="334" fill="none" stroke="#38bdf8" stroke-width="1.8" rx="10" opacity="0.7" />
        <rect x="14" y="14" width="222" height="322" fill="none" stroke="#bae6fd" stroke-width="0.8" rx="8" opacity="0.3" />
        <g transform="translate(125, 175) scale(0.95)" filter="drop-shadow(0 0 12px #38bdf8)">
          <circle r="72" fill="none" stroke="#38bdf8" stroke-width="2" />
          <circle r="60" fill="none" stroke="#7dd3fc" stroke-width="1" stroke-dasharray="4 6" />
          <circle r="42" fill="none" stroke="#38bdf8" stroke-width="1.8" />
          <polygon points="0,-60 52,30 -52,30" fill="none" stroke="#e0f2fe" stroke-width="1.5" opacity="0.8" />
          <polygon points="0,60 52,-30 -52,-30" fill="none" stroke="#e0f2fe" stroke-width="1.5" opacity="0.8" />
          <circle r="14" fill="#0284c7" stroke="#bae6fd" stroke-width="2" />
          <circle r="5" fill="#ffffff" />
        </g>
      </svg>
    `,
  },
  {
    id: "dark_abyss",
    name: "Abisso Oscuro",
    nameEn: "Dark Abyss",
    description: "Vortice di materia oscura ed energie violacee del piano dell'ombra.",
    descriptionEn: "Dark matter vortex and violet shadow energy from the nether plane.",
    borderColor: "#a855f7",
    glowColor: "rgba(168, 85, 247, 0.45)",
    renderSvg: () => `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 350" width="100%" height="100%">
        <defs>
          <radialGradient id="da_bg" cx="50%" cy="50%" r="65%">
            <stop offset="0%" stop-color="#3b0764" />
            <stop offset="60%" stop-color="#1e0536" />
            <stop offset="100%" stop-color="#090111" />
          </radialGradient>
        </defs>
        <rect width="250" height="350" fill="url(#da_bg)" rx="14" />
        <rect x="8" y="8" width="234" height="334" fill="none" stroke="#c084fc" stroke-width="1.8" rx="10" opacity="0.7" />
        <rect x="14" y="14" width="222" height="322" fill="none" stroke="#e9d5ff" stroke-width="0.8" rx="8" opacity="0.3" />
        <g transform="translate(125, 175) scale(0.95)" filter="drop-shadow(0 0 14px #a855f7)">
          <circle r="72" fill="none" stroke="#a855f7" stroke-width="2.5" stroke-dasharray="8 4" />
          <circle r="50" fill="none" stroke="#c084fc" stroke-width="1.2" />
          <!-- Swirling Void Blades -->
          <path d="M 0,-50 C 26,-24 40,0 20,35 C 0,55 -25,35 -35,20 C -45,0 -20,-30 0,-50 Z" fill="#7e22ce" opacity="0.7" />
          <path d="M 0,50 C -26,24 -40,0 -20,-35 C 0,-55 25,-35 35,-20 C 45,0 20,30 0,50 Z" fill="#9333ea" opacity="0.7" />
          <circle r="18" fill="#581c87" stroke="#f3e8ff" stroke-width="2" />
          <circle r="6" fill="#f5d0fe" />
        </g>
      </svg>
    `,
  },
  {
    id: "golden_phoenix",
    name: "Fenice Dorata",
    nameEn: "Golden Phoenix",
    description: "Ali fiammeggianti e piume solari che rinascono dal calore sacro.",
    descriptionEn: "Blazing solar wings and golden plumage reborn in sacred fire.",
    borderColor: "#eab308",
    glowColor: "rgba(234, 179, 8, 0.45)",
    renderSvg: () => `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 350" width="100%" height="100%">
        <defs>
          <radialGradient id="gp_bg" cx="50%" cy="40%" r="65%">
            <stop offset="0%" stop-color="#451a03" />
            <stop offset="60%" stop-color="#240c02" />
            <stop offset="100%" stop-color="#0d0401" />
          </radialGradient>
          <linearGradient id="gp_flame" x1="0%" y1="100%" x2="0%" y2="0%">
            <stop offset="0%" stop-color="#d97706" />
            <stop offset="50%" stop-color="#f59e0b" />
            <stop offset="100%" stop-color="#fef08a" />
          </linearGradient>
        </defs>
        <rect width="250" height="350" fill="url(#gp_bg)" rx="14" />
        <rect x="8" y="8" width="234" height="334" fill="none" stroke="#f59e0b" stroke-width="1.8" rx="10" opacity="0.7" />
        <rect x="14" y="14" width="222" height="322" fill="none" stroke="#fef08a" stroke-width="0.8" rx="8" opacity="0.4" />
        <g transform="translate(125, 175) scale(0.95)" filter="drop-shadow(0 0 14px #eab308)">
          <circle r="72" fill="none" stroke="#fbbf24" stroke-width="2" stroke-dasharray="6 4" />
          <!-- Phoenix Wings Spread -->
          <path d="M 0,-40 C 24,-60 58,-40 64,-10 C 60,18 40,38 20,48 C 12,30 6,10 0,0 C -6,10 -12,30 -20,48 C -40,38 -60,18 -64,-10 C -58,-40 -24,-60 0,-40 Z" fill="url(#gp_flame)" />
          <polygon points="0,-48 8,-20 0,2 -8,-20" fill="#fffbeb" />
          <circle cx="0" cy="-22" r="4" fill="#ffffff" />
          <path d="M 0,2 L 0,60" stroke="#fde047" stroke-width="2" stroke-dasharray="4 4" />
        </g>
      </svg>
    `,
  },
  {
    id: "celestial_crystal",
    name: "Cristallo Celestiale",
    nameEn: "Celestial Crystal",
    description: "Struttura diamantina prismatica che riflette la purezza del mana bianco.",
    descriptionEn: "Prismatic diamond lattice reflecting the pristine radiance of white mana.",
    borderColor: "#38bdf8",
    glowColor: "rgba(147, 197, 253, 0.45)",
    renderSvg: () => `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 350" width="100%" height="100%">
        <defs>
          <radialGradient id="cc_bg" cx="50%" cy="50%" r="65%">
            <stop offset="0%" stop-color="#0f2647" />
            <stop offset="60%" stop-color="#081528" />
            <stop offset="100%" stop-color="#030811" />
          </radialGradient>
        </defs>
        <rect width="250" height="350" fill="url(#cc_bg)" rx="14" />
        <rect x="8" y="8" width="234" height="334" fill="none" stroke="#93c5fd" stroke-width="1.8" rx="10" opacity="0.7" />
        <rect x="14" y="14" width="222" height="322" fill="none" stroke="#e0f2fe" stroke-width="0.8" rx="8" opacity="0.3" />
        <g transform="translate(125, 175) scale(0.95)" filter="drop-shadow(0 0 14px #60a5fa)">
          <!-- Faceted Diamond Shard -->
          <polygon points="0,-68 45,-20 32,54 0,72 -32,54 -45,-20" fill="none" stroke="#93c5fd" stroke-width="2" />
          <polygon points="0,-68 45,-20 0,-10 -45,-20" fill="#60a5fa" opacity="0.4" />
          <polygon points="0,-10 45,-20 32,54 0,16" fill="#3b82f6" opacity="0.5" />
          <polygon points="0,-10 -45,-20 -32,54 0,16" fill="#2563eb" opacity="0.6" />
          <polygon points="0,16 32,54 0,72 -32,54" fill="#93c5fd" opacity="0.75" />
          <line x1="0" y1="-68" x2="0" y2="72" stroke="#ffffff" stroke-width="1.5" />
        </g>
      </svg>
    `,
  },
  {
    id: "lunar_wolf",
    name: "Lupo Lunare",
    nameEn: "Lunar Wolf",
    description: "Il guardiano della luna piena avvolto da nebbia d'argento e astri.",
    descriptionEn: "The full moon guardian shrouded in silver mist and astral glow.",
    borderColor: "#94a3b8",
    glowColor: "rgba(226, 232, 240, 0.45)",
    renderSvg: () => `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 350" width="100%" height="100%">
        <defs>
          <radialGradient id="lw_bg" cx="50%" cy="45%" r="65%">
            <stop offset="0%" stop-color="#1e293b" />
            <stop offset="60%" stop-color="#0f172a" />
            <stop offset="100%" stop-color="#050811" />
          </radialGradient>
        </defs>
        <rect width="250" height="350" fill="url(#lw_bg)" rx="14" />
        <rect x="8" y="8" width="234" height="334" fill="none" stroke="#cbd5e1" stroke-width="1.8" rx="10" opacity="0.7" />
        <rect x="14" y="14" width="222" height="322" fill="none" stroke="#f1f5f9" stroke-width="0.8" rx="8" opacity="0.3" />
        <g transform="translate(125, 175) scale(0.95)" filter="drop-shadow(0 0 14px #e2e8f0)">
          <!-- Full Moon -->
          <circle r="60" fill="none" stroke="#f8fafc" stroke-width="2" />
          <circle r="52" fill="#0f172a" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="3 3" />
          <!-- Howling Wolf Silhouette -->
          <path d="M -18,48 C -14,24 -18,10 -28,-4 C -36,-16 -32,-32 -22,-36 C -18,-38 -12,-34 -6,-24 C -2,-16 4,-12 14,-22 C 22,-30 28,-26 26,-18 C 22,-8 10,6 6,24 C 4,32 12,42 18,48 Z" fill="#f8fafc" />
          <circle cx="2" cy="-14" r="2.5" fill="#38bdf8" />
        </g>
      </svg>
    `,
  },
  {
    id: "gothic_necropolis",
    name: "Necropoli Gotica",
    nameEn: "Gothic Necropolis",
    description: "Cattedrale spettrale e archi a sesto acuto sotto la luna di sangue.",
    descriptionEn: "Spectral cathedral and gothic pointed arches beneath the blood moon.",
    borderColor: "#f43f5e",
    glowColor: "rgba(244, 63, 94, 0.45)",
    renderSvg: () => `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 350" width="100%" height="100%">
        <defs>
          <radialGradient id="gn_bg" cx="50%" cy="40%" r="65%">
            <stop offset="0%" stop-color="#4c0519" />
            <stop offset="60%" stop-color="#1f020a" />
            <stop offset="100%" stop-color="#090003" />
          </radialGradient>
        </defs>
        <rect width="250" height="350" fill="url(#gn_bg)" rx="14" />
        <rect x="8" y="8" width="234" height="334" fill="none" stroke="#fb7185" stroke-width="1.8" rx="10" opacity="0.6" />
        <rect x="14" y="14" width="222" height="322" fill="none" stroke="#fecdd3" stroke-width="0.8" rx="8" opacity="0.3" />
        <g transform="translate(125, 175) scale(0.95)" filter="drop-shadow(0 0 12px #f43f5e)">
          <!-- Gothic Rose Window Arch -->
          <path d="M 0,-65 C 38,-40 48,-10 48,55 L -48,55 C -48,-10 -38,-40 0,-65 Z" fill="none" stroke="#fda4af" stroke-width="2.5" />
          <circle cx="0" cy="-10" r="26" fill="none" stroke="#fb7185" stroke-width="1.8" />
          <polygon points="0,-36 26,-10 0,16 -26,-10" fill="none" stroke="#ffe4e6" stroke-width="1.2" />
          <circle cx="0" cy="-10" r="8" fill="#e11d48" />
        </g>
      </svg>
    `,
  },
  {
    id: "elemental_storm",
    name: "Tempesta Elementale",
    nameEn: "Elemental Storm",
    description: "Folgori crepitanti e nubi vorticose di mana primordiale di cielo e mare.",
    descriptionEn: "Crackling thunder arcs and swirling tempests of sky and sea mana.",
    borderColor: "#06b6d4",
    glowColor: "rgba(6, 182, 212, 0.45)",
    renderSvg: () => `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 350" width="100%" height="100%">
        <defs>
          <radialGradient id="es_bg" cx="50%" cy="50%" r="65%">
            <stop offset="0%" stop-color="#164e63" />
            <stop offset="60%" stop-color="#083344" />
            <stop offset="100%" stop-color="#02141a" />
          </radialGradient>
        </defs>
        <rect width="250" height="350" fill="url(#es_bg)" rx="14" />
        <rect x="8" y="8" width="234" height="334" fill="none" stroke="#22d3ee" stroke-width="1.8" rx="10" opacity="0.7" />
        <rect x="14" y="14" width="222" height="322" fill="none" stroke="#cffafe" stroke-width="0.8" rx="8" opacity="0.3" />
        <g transform="translate(125, 175) scale(0.95)" filter="drop-shadow(0 0 14px #06b6d4)">
          <circle r="72" fill="none" stroke="#06b6d4" stroke-width="2" stroke-dasharray="5 5" />
          <!-- Forked Lightning Bolts -->
          <polygon points="12,-62 -18,-10 4,-6 -22,62 26,4 -4,0" fill="#a5f3fc" stroke="#22d3ee" stroke-width="1.5" />
          <circle cx="0" cy="0" r="14" fill="#0891b2" opacity="0.6" />
          <circle cx="0" cy="0" r="4" fill="#ffffff" />
        </g>
      </svg>
    `,
  },
  {
    id: "library_of_time",
    name: "Biblioteca del Tempo",
    nameEn: "Library of Time",
    description: "Clessidra di bronzo arcano e cerchi cronomantici dell'eterna saggezza.",
    descriptionEn: "Chronomantic bronze hourglass and rings of timeless ancestral knowledge.",
    borderColor: "#d97706",
    glowColor: "rgba(217, 119, 6, 0.45)",
    renderSvg: () => `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 350" width="100%" height="100%">
        <defs>
          <radialGradient id="lt_bg" cx="50%" cy="45%" r="65%">
            <stop offset="0%" stop-color="#451a03" />
            <stop offset="60%" stop-color="#271004" />
            <stop offset="100%" stop-color="#0c0401" />
          </radialGradient>
        </defs>
        <rect width="250" height="350" fill="url(#lt_bg)" rx="14" />
        <rect x="8" y="8" width="234" height="334" fill="none" stroke="#d97706" stroke-width="1.8" rx="10" opacity="0.7" />
        <rect x="14" y="14" width="222" height="322" fill="none" stroke="#fef3c7" stroke-width="0.8" rx="8" opacity="0.3" />
        <g transform="translate(125, 175) scale(0.95)" filter="drop-shadow(0 0 12px #d97706)">
          <circle r="72" fill="none" stroke="#f59e0b" stroke-width="2" stroke-dasharray="4 6" />
          <circle r="56" fill="none" stroke="#fbbf24" stroke-width="1" />
          <!-- Chronomantic Hourglass -->
          <polygon points="-36,-46 36,-46 6,0 36,46 -36,46 -6,0" fill="none" stroke="#fde68a" stroke-width="2.5" />
          <polygon points="-24,-40 24,-40 0,-4" fill="#d97706" opacity="0.75" />
          <polygon points="-4,4 4,4 24,40 -24,40" fill="#f59e0b" opacity="0.8" />
          <circle cx="0" cy="0" r="3" fill="#ffffff" />
        </g>
      </svg>
    `,
  },
];

const SLEEVE_STORAGE_KEY = "manateca_active_sleeve";
const CUSTOM_SLEEVE_STORAGE_KEY = "manateca_custom_sleeve_data";

export function getStoredSleevePreference(): SleeveId {
  try {
    const val = localStorage.getItem(SLEEVE_STORAGE_KEY);
    if (val && (SLEEVES.some((s) => s.id === val) || val === "custom")) {
      return val as SleeveId;
    }
  } catch {
    // LocalStorage restricted fallback
  }
  return "arcane_runes";
}

export function setStoredSleevePreference(sleeve: SleeveId): void {
  try {
    localStorage.setItem(SLEEVE_STORAGE_KEY, sleeve);
  } catch {
    // Ignore storage errors
  }
}

export function getCustomSleeveData(): string | null {
  try {
    return localStorage.getItem(CUSTOM_SLEEVE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setCustomSleeveData(dataUri: string): void {
  try {
    localStorage.setItem(CUSTOM_SLEEVE_STORAGE_KEY, dataUri);
  } catch {
    // Storage quota fallback
  }
}

export function resolveSleeve(id?: string | null): SleeveDefinition {
  const match = SLEEVES.find((s) => s.id === id);
  if (match) return match;
  return SLEEVES[2]; // Default: Arcane Runes
}

export const MANATECA_SLEEVES = SLEEVES;
export type ManaTecaSleeve = SleeveDefinition;
export const getActiveSleeveId = getStoredSleevePreference;
export const setActiveSleeveId = (id: string) => setStoredSleevePreference(id as SleeveId);

export function getSleeveDataUri(sleeve: SleeveDefinition): string {
  if (sleeve.id === "custom") {
    const custom = getCustomSleeveData();
    if (custom) return custom;
  }
  const svg = sleeve.renderSvg();
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function saveCustomSleeve(_key: string, _title: string, dataUri: string): string {
  setCustomSleeveData(dataUri);
  setStoredSleevePreference("custom");
  return "custom";
}
