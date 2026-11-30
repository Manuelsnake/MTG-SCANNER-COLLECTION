import type { DuelCard } from "./types";

export type LandEntranceMode =
  | "untapped"            // Entra STAPpata incondizionatamente (Terre base, dual land stappate)
  | "always_tapped"       // Entra sempre TAPpata (Cancelli, Triomi, Scryland, Gainland)
  | "shockland"           // Shockland: scelta pagare 2 vita o entrare TAPpata (CR 614.12)
  | "conditional_choice"; // Terre con condizione (Fastland, Slowland, Checkland, Reveal land)

const SHOCKLAND_NAMES = new Set([
  "hallowed fountain", "fontana santificata",
  "watery grave", "tomba d'acqua",
  "blood crypt", "cripta di sangue",
  "stomping ground", "terreno calpestabile",
  "temple garden", "giardino del tempio",
  "godless shrine", "santuario senza dio",
  "steam vents", "fumarie di vapore",
  "overgrown tomb", "tomba infestata da erbacce",
  "sacred foundry", "fucina sacra",
  "breeding pool", "pozzo riproduttore",
]);

const ALWAYS_TAPPED_LAND_NAMES = new Set([
  "tranquil cove", "baia tranquilla",
  "scoured barrens", "lande desolate",
  "dismal backwater", "acque stagnanti tetre",
  "bloodfell caves", "caverne di sangue",
  "rugged highlands", "alture aspre",
  "blossoming sands", "sabbie fiorenti",
  "wind-scarred crag", "rupe sfregiata dal vento",
  "thornwood falls", "cascate di boscoscuro",
  "jungle hollow", "conca della giungla",
  "swiftwater cliffs", "scogliere di acquarapida",
  "guildgate", "cancello della gilda",
]);

/**
 * Determina le modalità di ingresso sul campo di battaglia di una terra (CR 305 / CR 614.1c / CR 614.12)
 */
export function classifyLandEntrance(card: DuelCard): LandEntranceMode {
  const typeLine = (card.info.type_line || "").toLowerCase();

  // 1. Le terre base entrano sempre STAPpate (CR 305.1)
  if (typeLine.includes("basic") || typeLine.includes("base")) {
    return "untapped";
  }

  const name = card.info.name.trim().toLowerCase();
  const oracle = (card.info.oracle || "").toLowerCase();

  // 2. Shockland pattern (CR 614.12)
  if (
    SHOCKLAND_NAMES.has(name) ||
    ((oracle.includes("pay 2 life") || oracle.includes("pagare 2 punti vita")) &&
      (oracle.includes("enters the battlefield tapped") ||
        oracle.includes("enters tapped") ||
        oracle.includes("entra nel campo di battaglia tappat") ||
        oracle.includes("entra tappat")))
  ) {
    return "shockland";
  }

  if (ALWAYS_TAPPED_LAND_NAMES.has(name) || name.includes("guildgate") || name.includes("cancello della gilda")) {
    return "always_tapped";
  }

  // 3. Controlla se il testo prevede l'ingresso TAPpato
  const hasTappedEntrance =
    oracle.includes("enters the battlefield tapped") ||
    oracle.includes("this land enters tapped") ||
    oracle.includes("enters tapped") ||
    oracle.includes("entra nel campo di battaglia tappat") ||
    oracle.includes("questa terra entra tappat") ||
    oracle.includes("entra tappat");

  if (!hasTappedEntrance) {
    return "untapped";
  }

  // 4. Se prevede l'ingresso TAPpato ma con eccezioni / condizioni (unless, control, reveal, ecc.)
  const hasCondition =
    oracle.includes("unless") ||
    oracle.includes("a meno che") ||
    oracle.includes("purché") ||
    oracle.includes("if you control") ||
    oracle.includes("se controlli") ||
    oracle.includes("revealing") ||
    oracle.includes("riveli") ||
    oracle.includes("unless you pay") ||
    oracle.includes("a meno che tu non paghi");

  if (hasCondition) {
    return "conditional_choice";
  }

  // 5. Entra incondizionatamente TAPpata (es. Cancelli, Triomi, Scryland, Gainland, ecc.)
  return "always_tapped";
}
