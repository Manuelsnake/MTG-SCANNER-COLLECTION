import { useState } from "react";
import ReactDOM from "react-dom/client";
import { Navbar } from "../components/Navbar";
import { DeckPage } from "../pages/DeckPage";
import { LabsPage } from "../pages/LabsPage";
import { I18nProvider } from "../i18n";
import { applyManaAppearance, loadManaAppearance } from "../theme/manaTheme";
import type { ActiveTab, DatabaseInfo, InventoryItemDetail, ScryfallSearchResult } from "../types";
import type { Deck, DeckEntry } from "../pages/deckList";
import type { ForgeProfile, GrimorioResponse, SynergyResult } from "../types/labs";
import type { ForgeCommanderSuggestion } from "../types/forge";
import "../index.css";
import "../manateca-theme.css";

applyManaAppearance(loadManaAppearance());

// 1. Mock Deck Data (Atraxa Commander Deck ~100 cards)
const commanderEntry: DeckEntry = {
  name: "Atraxa, Praetors' Voice",
  quantity: 1,
  commander: true,
  scryfall_id: "d0d33d52-3d28-4635-b985-51e126289259",
  oracle_id: "atraxa-oracle-id",
};

const maindeckNames: [string, number, string, string, string, string, number][] = [
  // [name, qty, type, manaCost, cmc, rarity, priceCents]
  ["Sol Ring", 1, "Artifact", "{1}", "1", "uncommon", 180],
  ["Arcane Signet", 1, "Artifact", "{2}", "2", "common", 80],
  ["Fellwar Stone", 1, "Artifact", "{2}", "2", "uncommon", 95],
  ["Chromatic Lantern", 1, "Artifact", "{3}", "3", "rare", 350],
  ["Cultivate", 1, "Sorcery", "{2}{G}", "3", "common", 40],
  ["Kodama's Reach", 1, "Sorcery", "{2}{G}", "3", "common", 45],
  ["Farseek", 1, "Sorcery", "{1}{G}", "2", "common", 120],
  ["Demonic Tutor", 1, "Sorcery", "{1}{B}", "2", "rare", 3200],
  ["Vampiric Tutor", 1, "Instant", "{B}", "1", "rare", 3800],
  ["Cyclonic Rift", 1, "Instant", "{1}{U}", "2", "rare", 3100],
  ["Swords to Plowshares", 1, "Instant", "{W}", "1", "uncommon", 150],
  ["Path to Exile", 1, "Instant", "{W}", "1", "uncommon", 180],
  ["Anguished Unmaking", 1, "Instant", "{1}{W}{B}", "3", "rare", 290],
  ["Assassin's Trophy", 1, "Instant", "{B}{G}", "2", "rare", 450],
  ["Counterspell", 1, "Instant", "{U}{U}", "2", "common", 110],
  ["Dovin's Veto", 1, "Instant", "{W}{U}", "2", "uncommon", 250],
  ["Heroic Intervention", 1, "Instant", "{1}{G}", "2", "rare", 850],
  ["Teferi's Protection", 1, "Instant", "{2}{W}", "3", "rare", 2400],
  ["Rhystic Study", 1, "Enchantment", "{2}{U}", "3", "rare", 3600],
  ["Smothering Tithe", 1, "Enchantment", "{3}{W}", "4", "rare", 2200],
  ["Sylvan Library", 1, "Enchantment", "{1}{G}", "2", "rare", 2600],
  ["Doubling Season", 1, "Enchantment", "{4}{G}", "5", "mythic", 4800],
  ["Hardened Scales", 1, "Enchantment", "{G}", "1", "rare", 280],
  ["Branching Evolution", 1, "Enchantment", "{2}{G}", "3", "rare", 1400],
  ["Inexorable Tide", 1, "Enchantment", "{3}{U}{U}", "5", "rare", 850],
  ["Cathars' Crusade", 1, "Enchantment", "{3}{W}{W}", "5", "rare", 750],
  ["Deepglow Skate", 1, "Creature — Fish", "{4}{U}", "5", "rare", 220],
  ["Evolution Sage", 1, "Creature — Elf Druid", "{2}{G}", "3", "uncommon", 90],
  ["Flux Channeler", 1, "Creature — Human Wizard", "{2}{U}", "3", "uncommon", 120],
  ["Thrummingbird", 1, "Creature — Bird Horror", "{1}{U}", "2", "uncommon", 40],
  ["Kalonian Hydra", 1, "Creature — Hydra", "{3}{G}{G}", "5", "mythic", 950],
  ["Vorinclex, Monstrous Raider", 1, "Creature — Phyrexian Praetor", "{4}{G}{G}", "6", "mythic", 3400],
  ["Forgotten Ancient", 1, "Creature — Elemental", "{3}{G}", "4", "rare", 140],
  ["Corpsejack Menace", 1, "Creature — Fungus", "{2}{B}{G}", "4", "rare", 110],
  ["Winding Constrictor", 1, "Creature — Snake", "{B}{G}", "2", "uncommon", 50],
  ["Fathom Mage", 1, "Creature — Human Wizard", "{2}{G}{U}", "4", "rare", 60],
  ["Chasm Skulker", 1, "Creature — Squid Horror", "{2}{U}", "3", "rare", 110],
  ["Gyre Sage", 1, "Creature — Elf Druid", "{1}{G}", "2", "rare", 90],
  ["Incubation Druid", 1, "Creature — Elf Druid", "{1}{G}", "2", "rare", 140],
  ["Teferi, Hero of Dominaria", 1, "Planeswalker — Teferi", "{3}{W}{U}", "5", "mythic", 1600],
  ["Vraska, Betrayal's Sting", 1, "Planeswalker — Vraska", "{4}{B/P}{B/P}", "6", "mythic", 980],
  ["Tamiyo, Field Researcher", 1, "Planeswalker — Tamiyo", "{1}{G}{W}{U}", "4", "mythic", 850],
  ["Oko, Thief of Crowns", 1, "Planeswalker — Oko", "{1}{G}{U}", "3", "mythic", 1400],
  ["Narset, Parter of Veils", 1, "Planeswalker — Narset", "{1}{U}{U}", "3", "uncommon", 220],
  ["Command Tower", 1, "Land", "", "0", "common", 30],
  ["Exotic Orchard", 1, "Land", "", "0", "rare", 40],
  ["Overgrown Tomb", 1, "Land — Swamp Forest", "", "0", "rare", 1100],
  ["Watery Grave", 1, "Land — Island Swamp", "", "0", "rare", 1200],
  ["Breeding Pool", 1, "Land — Forest Island", "", "0", "rare", 1350],
  ["Godless Shrine", 1, "Land — Plains Swamp", "", "0", "rare", 1150],
  ["Hallowed Fountain", 1, "Land — Plains Island", "", "0", "rare", 1250],
  ["Temple Garden", 1, "Land — Forest Plains", "", "0", "rare", 1200],
  ["Zagoth Triome", 1, "Land — Swamp Forest Island", "", "0", "rare", 1800],
  ["Indatha Triome", 1, "Land — Plains Swamp Forest", "", "0", "rare", 1650],
  ["Raffine's Tower", 1, "Land — Plains Island Swamp", "", "0", "rare", 1400],
  ["Spara's Headquarters", 1, "Land — Forest Plains Island", "", "0", "rare", 1500],
  ["Karn's Bastion", 1, "Land", "", "0", "rare", 190],
  ["Plains", 5, "Basic Land — Plains", "", "0", "basic", 10],
  ["Island", 6, "Basic Land — Island", "", "0", "basic", 10],
  ["Swamp", 5, "Basic Land — Swamp", "", "0", "basic", 10],
  ["Forest", 6, "Basic Land — Forest", "", "0", "basic", 10],
];

const mockDeckCards: DeckEntry[] = [
  commanderEntry,
  ...maindeckNames.flatMap(([name, qty]) =>
    Array.from({ length: qty }, () => ({
      name,
      quantity: 1,
      commander: false,
      oracle_id: `oracle-${name.toLowerCase().replace(/[^a-z0-9]/g, "-")}`,
      scryfall_id: `scry-${name.toLowerCase().replace(/[^a-z0-9]/g, "-")}`,
    }))
  ),
];

const mockCommanderDeck: Deck = {
  id: "deck-commander-atraxa",
  name: "Atraxa — Il Codice dei Segnalini",
  cards: mockDeckCards,
  format: "commander",
  cover: "Atraxa, Praetors' Voice",
  display_language: "it",
};

// Mock Scryfall cards metadata
const mockScryfallMeta: Record<string, ScryfallSearchResult> = {
  "Atraxa, Praetors' Voice": {
    scryfall_id: "d0d33d52-3d28-4635-b985-51e126289259",
    oracle_id: "atraxa-oracle-id",
    name: "Atraxa, Praetors' Voice",
    printed_name: "Atraxa, Voce dei Pretori",
    set_code: "cm2",
    set_name: "Commander Anthology Volume II",
    collector_number: "1",
    lang: "it",
    released_at: "2018-06-08",
    rarity: "mythic",
    mana_cost: "{G}{W}{U}{B}",
    type_line: "Creatura Leggendaria — Angelo Orrore",
    oracle_text: "Volare, cautela, tocco letale, legame vitale. All'inizio della tua sottofase finale, prolifera.",
    image_url: "https://cards.scryfall.io/normal/front/d/0/d0d33d52-3d28-4635-b985-51e126289259.jpg",
    image_small: "https://cards.scryfall.io/small/front/d/0/d0d33d52-3d28-4635-b985-51e126289259.jpg",
    image_art_crop: "https://cards.scryfall.io/art_crop/front/d/0/d0d33d52-3d28-4635-b985-51e126289259.jpg",
    finishes: ["nonfoil", "foil"],
    price_eur: 18.5,
    price_eur_foil: 25.0,
    scryfall_uri: "https://scryfall.com/card/cm2/1/atraxa-praetors-voice",
    colors: ["G", "W", "U", "B"],
    color_identity: ["G", "W", "U", "B"],
    legalities: { commander: "legal", vintage: "legal", legacy: "legal" },
  },
};

maindeckNames.forEach(([name, , type, mana, , cardRarity, price]) => {
  mockScryfallMeta[name] = {
    scryfall_id: `scry-${name.toLowerCase().replace(/[^a-z0-9]/g, "-")}`,
    oracle_id: `oracle-${name.toLowerCase().replace(/[^a-z0-9]/g, "-")}`,
    name,
    set_code: "m20",
    set_name: "Core Set 2020",
    collector_number: "100",
    lang: "en",
    released_at: "2019-07-12",
    rarity: cardRarity,
    mana_cost: mana,
    type_line: type,
    oracle_text: `Rules text for ${name}`,
    image_url: "https://cards.scryfall.io/normal/front/c/5/c5f9326a-2a41-45b3-97c3-548f0bd1088f.jpg",
    image_small: "https://cards.scryfall.io/small/front/c/5/c5f9326a-2a41-45b3-97c3-548f0bd1088f.jpg",
    image_art_crop: "https://cards.scryfall.io/art_crop/front/c/5/c5f9326a-2a41-45b3-97c3-548f0bd1088f.jpg",
    finishes: ["nonfoil"],
    price_eur: price / 100,
    price_eur_foil: null,
    scryfall_uri: `https://scryfall.com/card/m20/100/${name.toLowerCase().replace(/[^a-z0-9]/g, "-")}`,
    colors: ["U", "G"],
    color_identity: ["U", "G"],
    legalities: { commander: "legal" },
  };
});

// Mock Inventory
const mockInventory: InventoryItemDetail[] = [
  {
    id: "inv-1",
    printing_id: "print-1",
    card_id: "card-1",
    scryfall_id: "d0d33d52-3d28-4635-b985-51e126289259",
    card_name: "Atraxa, Praetors' Voice",
    printed_name: "Atraxa, Voce dei Pretori",
    set_code: "cm2",
    collector_number: "1",
    set_name: "Commander Anthology Volume II",
    quantity: 1,
    language: "it",
    finish: "foil",
    condition: "NM",
    acquisition_date: "2024-02-15",
    purchase_price: 1850,
    currency: "EUR",
    location_id: "loc-1",
    location_name: "Raccoglitore Comandanti",
    notes: null,
    collection_ids: ["col-1"],
    created_at: "2024-02-15T10:00:00Z",
    updated_at: "2024-02-15T10:00:00Z",
  },
  ...maindeckNames.slice(0, 35).map(([name, , , , , , price], idx) => ({
    id: `inv-${idx + 2}`,
    printing_id: `print-${idx + 2}`,
    card_id: `card-${idx + 2}`,
    scryfall_id: `scry-${name.toLowerCase().replace(/[^a-z0-9]/g, "-")}`,
    card_name: name,
    set_code: "cmr",
    collector_number: `${idx + 10}`,
    set_name: "Commander Legends",
    quantity: 1,
    language: "en",
    finish: "nonfoil",
    condition: "NM",
    acquisition_date: "2023-11-10",
    purchase_price: price,
    currency: "EUR",
    location_id: "loc-1",
    location_name: "Scatola Mazzi #1",
    notes: null,
    collection_ids: ["col-1"],
    created_at: "2023-11-10T10:00:00Z",
    updated_at: "2023-11-10T10:00:00Z",
  })),
];

// Mock Grimorio Synergies (4 verification tiers)
const mockGrimorioSynergies: SynergyResult[] = [
  {
    id: "syn-1",
    title: "Mikaeus + Triskelion (Danno Infinito)",
    verification_tier: "documented_combo",
    verification_label: "Combo documentata",
    interaction_kind: "infinite_combo",
    source_label: "Commander Spellbook #142",
    cached_from_offline: true,
    color_identity: ["B"],
    effects: ["Danno infinito a qualsiasi bersaglio", "Creature infinite che entrano ed escono dal cimitero"],
    steps: [
      "Triskelion entra con 3 segnalini +1/+1 grazie ad Immortalità conferita da Mikaeus.",
      "Rimuovi 2 segnalini per infliggere 2 danni all'avversario.",
      "Rimuovi l'ultimo segnalino bersagliando Triskelion stesso (muore con 0 costituzione).",
      "Immortalità si innesca e Triskelion torna con un segnalino aggiuntivo.",
      "Ripeti il ciclo indefinitamente.",
    ],
    prerequisites: ["Entrambi i permanenti sul campo di battaglia."],
    mana_needed: "{0}",
    requirements: [],
    notes: "Combo classica e comprovata in Commander Bracket 4.",
    all_pieces_owned: true,
    all_pieces_physically_available: true,
    missing_piece_names: [],
    loaned_or_conflicted_pieces: [],
    involves_game_changer: false,
    is_early_two_card_infinite: true,
    banned_pieces: [],
    bracket_warnings: [],
    score: 98,
    cards: [
      {
        name: "Mikaeus, the Unhallowed",
        oracle_id: "mikaeus-1",
        required_quantity: 1,
        owned_physical: 1,
        assigned_or_loaned: 0,
        physically_available: 1,
        requested_by_decks: 1,
        requested_in_other_decks: 0,
        in_target_deck: true,
        is_commander: false,
        availability_tag: "available_owned",
        zones: ["B"],
        battlefield_state: "",
        exile_state: "",
        library_state: "",
        graveyard_state: "",
        must_be_commander: false,
        deck_usages: [],
      },
      {
        name: "Triskelion",
        oracle_id: "trisk-1",
        required_quantity: 1,
        owned_physical: 1,
        assigned_or_loaned: 0,
        physically_available: 1,
        requested_by_decks: 1,
        requested_in_other_decks: 0,
        in_target_deck: true,
        is_commander: false,
        availability_tag: "available_owned",
        zones: ["B"],
        battlefield_state: "",
        exile_state: "",
        library_state: "",
        graveyard_state: "",
        must_be_commander: false,
        deck_usages: [],
      },
    ],
  },
  {
    id: "syn-2",
    title: "Atraxa + Deepglow Skate (Raddoppio & Proliferazione)",
    verification_tier: "deterministic_synergy",
    verification_label: "Sinergia deterministica",
    interaction_kind: "simple_synergy",
    source_label: "Motore Regole ManaTeca",
    cached_from_offline: true,
    color_identity: ["G", "W", "U", "B"],
    effects: ["Raddoppio immediato di tutti i segnalini su fedeltà planeswalker e creature", "Proliferazione garantita ogni turno"],
    steps: [
      "All'ingresso di Deepglow Skate, raddoppia i segnalini su qualsiasi permanente bersaglio.",
      "I tuoi Planeswalker raggiungono immediatamente l'Ultimate.",
      "Atraxa prolifera a fine turno consolidando il vantaggio di risorse.",
    ],
    prerequisites: ["Atraxa sul campo con almeno un planeswalker o creatura con segnalini."],
    mana_needed: "{4}{U}",
    requirements: [],
    notes: "Sinergia deterministica al 100% verificata da regole WotC.",
    all_pieces_owned: true,
    all_pieces_physically_available: true,
    missing_piece_names: [],
    loaned_or_conflicted_pieces: [],
    involves_game_changer: false,
    is_early_two_card_infinite: false,
    banned_pieces: [],
    bracket_warnings: [],
    score: 92,
    cards: [
      {
        name: "Atraxa, Praetors' Voice",
        oracle_id: "atraxa-1",
        required_quantity: 1,
        owned_physical: 1,
        assigned_or_loaned: 0,
        physically_available: 1,
        requested_by_decks: 1,
        requested_in_other_decks: 0,
        in_target_deck: true,
        is_commander: true,
        availability_tag: "available_owned",
        zones: ["B"],
        battlefield_state: "",
        exile_state: "",
        library_state: "",
        graveyard_state: "",
        must_be_commander: true,
        deck_usages: [],
      },
      {
        name: "Deepglow Skate",
        oracle_id: "skate-1",
        required_quantity: 1,
        owned_physical: 1,
        assigned_or_loaned: 0,
        physically_available: 1,
        requested_by_decks: 1,
        requested_in_other_decks: 0,
        in_target_deck: true,
        is_commander: false,
        availability_tag: "available_owned",
        zones: ["B"],
        battlefield_state: "",
        exile_state: "",
        library_state: "",
        graveyard_state: "",
        must_be_commander: false,
        deck_usages: [],
      },
    ],
  },
  {
    id: "syn-3",
    title: "Doubling Season + Evolution Sage (Affinità Segnalini)",
    verification_tier: "mechanical_affinity",
    verification_label: "Affinità meccanica",
    interaction_kind: "simple_synergy",
    source_label: "Affinità Archetipo Prolifera",
    cached_from_offline: true,
    color_identity: ["G"],
    effects: ["Ogni terra giocata genera doppia proliferazione su tutti i segnalini"],
    steps: [
      "Gioca una terra attivando Landfall su Evolution Sage.",
      "Doubling Season raddoppia i segnalini creati durante il processo di proliferazione.",
    ],
    prerequisites: ["Terre disponibili nella mano o biblioteca."],
    mana_needed: "{4}{G}",
    requirements: [],
    notes: "Grande affinità meccanica per moltiplicazione passiva di segnalini.",
    all_pieces_owned: true,
    all_pieces_physically_available: true,
    missing_piece_names: [],
    loaned_or_conflicted_pieces: [],
    involves_game_changer: false,
    is_early_two_card_infinite: false,
    banned_pieces: [],
    bracket_warnings: [],
    score: 85,
    cards: [
      {
        name: "Doubling Season",
        oracle_id: "season-1",
        required_quantity: 1,
        owned_physical: 1,
        assigned_or_loaned: 0,
        physically_available: 1,
        requested_by_decks: 1,
        requested_in_other_decks: 0,
        in_target_deck: true,
        is_commander: false,
        availability_tag: "available_owned",
        zones: ["B"],
        battlefield_state: "",
        exile_state: "",
        library_state: "",
        graveyard_state: "",
        must_be_commander: false,
        deck_usages: [],
      },
      {
        name: "Evolution Sage",
        oracle_id: "sage-1",
        required_quantity: 1,
        owned_physical: 1,
        assigned_or_loaned: 0,
        physically_available: 1,
        requested_by_decks: 1,
        requested_in_other_decks: 0,
        in_target_deck: true,
        is_commander: false,
        availability_tag: "available_owned",
        zones: ["B"],
        battlefield_state: "",
        exile_state: "",
        library_state: "",
        graveyard_state: "",
        must_be_commander: false,
        deck_usages: [],
      },
    ],
  },
  {
    id: "syn-4",
    title: "Smothering Tithe + Rhystic Study (Pressione Economica)",
    verification_tier: "heuristic_synergy",
    verification_label: "Sinergia euristica",
    interaction_kind: "value_engine",
    source_label: "Euristiche di Controllo Risorse",
    cached_from_offline: true,
    color_identity: ["W", "U"],
    effects: ["Massimizzazione di pescaggio e tesori ad ogni turno avversario"],
    steps: [
      "Ad ogni magia lanciata dall'avversario viene richiesto il pagamento di {1} per Rhystic Study.",
      "Se pescano carte, Smothering Tithe genera tesori a meno di pagare {2} per carta.",
    ],
    prerequisites: ["Tasse cumulative sul tavolo."],
    mana_needed: "{5}{W}{U}",
    requirements: [],
    notes: "Sinergia potenziale euristica per accumulo di vantaggio tattico.",
    all_pieces_owned: true,
    all_pieces_physically_available: true,
    missing_piece_names: [],
    loaned_or_conflicted_pieces: [],
    involves_game_changer: false,
    is_early_two_card_infinite: false,
    banned_pieces: [],
    bracket_warnings: [],
    score: 76,
    cards: [
      {
        name: "Smothering Tithe",
        oracle_id: "tithe-1",
        required_quantity: 1,
        owned_physical: 1,
        assigned_or_loaned: 0,
        physically_available: 1,
        requested_by_decks: 1,
        requested_in_other_decks: 0,
        in_target_deck: true,
        is_commander: false,
        availability_tag: "available_owned",
        zones: ["B"],
        battlefield_state: "",
        exile_state: "",
        library_state: "",
        graveyard_state: "",
        must_be_commander: false,
        deck_usages: [],
      },
      {
        name: "Rhystic Study",
        oracle_id: "rhystic-1",
        required_quantity: 1,
        owned_physical: 1,
        assigned_or_loaned: 0,
        physically_available: 1,
        requested_by_decks: 1,
        requested_in_other_decks: 0,
        in_target_deck: true,
        is_commander: false,
        availability_tag: "available_owned",
        zones: ["B"],
        battlefield_state: "",
        exile_state: "",
        library_state: "",
        graveyard_state: "",
        must_be_commander: false,
        deck_usages: [],
      },
    ],
  },
];

const mockForgeProfiles: ForgeProfile[] = [
  {
    id: "house-group-b3",
    name: "Regole del Tuo Gruppo (Bracket 3 Focus)",
    bracket: 3,
    is_house_rule: true,
    is_builtin: false,
    rules: {
      maxGameChangers: 3,
      allowMassLandDestruction: false,
      allowExtraTurnChains: false,
      allowEarlyTwoCardInfinite: false,
      allowInfiniteCombos: true,
      allowOppressiveLocks: false,
      minExpectedWinTurn: 6,
      onlyCommonsUncommons: false,
      onlyBasicLandsWithExceptions: [],
      notes: "Profilo casalingo: partite interattive, no lock oppressivi o MLD.",
    },
  },
  {
    id: "official-b3",
    name: "Ufficiale Commander Bracket 3 (Optimized)",
    bracket: 3,
    is_house_rule: false,
    is_builtin: true,
    rules: {
      maxGameChangers: 3,
      allowMassLandDestruction: true,
      allowExtraTurnChains: true,
      allowEarlyTwoCardInfinite: false,
      allowInfiniteCombos: true,
      allowOppressiveLocks: false,
      minExpectedWinTurn: 5,
      onlyCommonsUncommons: false,
      onlyBasicLandsWithExceptions: [],
      notes: "Mazzi ottimizzati e sinergici standard.",
    },
  },
];

const mockCommanderSuggestions: ForgeCommanderSuggestion[] = [
  {
    name: "Atraxa, Praetors' Voice",
    oracle_id: "atraxa-oracle-id",
    type_line: "Legendary Creature — Angel Horror",
    mana_cost: "{G}{W}{U}{B}",
    color_identity: ["W", "U", "B", "G"],
    rarity: "mythic",
    owned_physical: 1,
    assigned_or_loaned: 0,
    physically_available: 1,
    requested_by_decks: 1,
    support_pool_size: 42,
    synergistic_support_count: 36,
    detected_strategies: ["Superfriends", "+1/+1 Counters", "Proliferate"],
    role_highlights: ["Value Engine", "Proliferate Commander"],
    partner_options: [],
    profile_compatible: true,
    profile_notes: [],
    summary_reason: "Comandante quadricolore ad altissima sinergia con la tua collezione attuale.",
    is_owned: true,
    primary_strategy: "+1/+1 Counters",
  },
  {
    name: "Miirym, Sentinel Wyrm",
    oracle_id: "miirym-oracle-id",
    type_line: "Legendary Creature — Dragon Spirit",
    mana_cost: "{3}{G}{U}{R}",
    color_identity: ["U", "R", "G"],
    rarity: "rare",
    owned_physical: 1,
    assigned_or_loaned: 0,
    physically_available: 1,
    requested_by_decks: 0,
    support_pool_size: 38,
    synergistic_support_count: 28,
    detected_strategies: ["Dragon Tribal", "Token Copies", "Blink"],
    role_highlights: ["Token Doubler", "Tribal Payoff"],
    partner_options: [],
    profile_compatible: true,
    profile_notes: [],
    summary_reason: "Grande disponibilità fisica di draghi e sassi di mana Temur.",
    is_owned: true,
    primary_strategy: "Dragon Tribal",
  },
];

// Setup window.__TAURI_INTERNALS__.invoke mock
if (typeof window !== "undefined") {
  (window as unknown as { __TAURI_INTERNALS__: Record<string, unknown> }).__TAURI_INTERNALS__ = {
    transformCallback: () => 1,
    unregisterCallback: () => {},
    convertFileSrc: (path: string) => path,
    invoke: async (cmd: string, args?: Record<string, unknown>) => {
      console.log(`[Preview IPC Mock] invoke: ${cmd}`, args);

      if (cmd === "get_card_image") {
        return null;
      }
      if (cmd === "get_card_image_cache_stats") {
        return { total_files: 50, total_size_bytes: 2500000, disk_cache_dir: "" };
      }
      if (cmd === "get_inventory_items") {
        return mockInventory;
      }
      if (cmd === "list_collections") {
        return [{ id: "col-1", name: "Collezione Principale", description: "" }];
      }
      if (cmd === "list_decks" || cmd === "get_decks") {
        return [mockCommanderDeck];
      }
      if (cmd === "deck_cached_cards" || cmd === "deck_format_cards") {
        return Object.values(mockScryfallMeta);
      }
      if (cmd === "deck_fetch_card") {
        return mockScryfallMeta["Atraxa, Praetors' Voice"];
      }
      if (cmd === "commander_combos") {
        return {
          included: [
            {
              cards: ["Mikaeus, the Unhallowed", "Triskelion"],
              description: "Danno infinito con Triskelion e Mikaeus",
            },
          ],
          almost: [],
          has_more: false,
        };
      }
      if (cmd === "commander_game_changers") {
        return {
          game_changers: [],
          format: "commander",
        };
      }
      if (cmd === "labs_list_profiles") {
        return mockForgeProfiles;
      }
      if (cmd === "labs_list_synergy_bookmarks") {
        return [];
      }
      if (cmd === "labs_availability_snapshot") {
        return {
          cards: [],
          total_owned_copies: 1024,
          total_assigned_copies: 120,
          total_physically_available: 904,
          total_deck_requests: 100,
          generated_at: new Date().toISOString(),
        };
      }
      if (cmd === "labs_grimorio_analyze") {
        const resp: GrimorioResponse = {
          mode: "deck",
          scope_label: "Mazzo Atraxa Commander (100 carte)",
          results: mockGrimorioSynergies,
          telemetry: {
            elapsed_ms: 12,
            seed_cards_count: 65,
            catalog_cards_inspected: 240,
            spellbook_status: "online",
            cache_hit: true,
            total_documented: 1,
            total_deterministic: 1,
            total_heuristic: 2,
          },
          warnings: [],
        };
        return resp;
      }
      if (cmd === "labs_forge_suggest_commanders") {
        return mockCommanderSuggestions;
      }
      if (cmd === "get_info") {
        const info: DatabaseInfo = {
          path: "collection.db (Mock Read-Only Preview)",
          schema_version: 15,
          cards_count: 680,
          inventory_count: 655,
          collections_count: 1,
          locations_count: 2,
          printings_count: 707,
          total_card_quantity: 1024,
          integrity_status: "ok",
        };
        return info;
      }
      return [];
    },
  };
}

function CodexPreviewApp() {
  const urlParams = new URLSearchParams(window.location.search);
  const screen = urlParams.get("screen") || "mazzi";
  const [activeTab, setActiveTab] = useState<ActiveTab>(
    screen === "mazzi" ? "decks" : "labs"
  );

  const dbInfo: DatabaseInfo = {
    path: "collection.db (Mock Read-Only Preview)",
    schema_version: 15,
    cards_count: 680,
    inventory_count: 655,
    collections_count: 1,
    locations_count: 2,
    printings_count: 707,
    total_card_quantity: 1024,
    integrity_status: "ok",
  };

  return (
    <div className="manateca-shell flex h-screen w-screen overflow-hidden bg-[var(--mana-night,#080d16)] text-slate-100">
      <Navbar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        dbInfo={dbInfo}
        onRefresh={() => {}}
      />
      <main className="workspace-main flex-1 overflow-y-auto p-4 md:p-6">
        {screen === "mazzi" && (
          <DeckPage
            inventory={mockInventory}
            initialDeckId="deck-commander-atraxa"
            onAnalyzeInGrimorio={() => {}}
          />
        )}
        {screen === "grimorio" && (
          <LabsPage
            launchIntent={{
              subtab: "grimorio",
              mode: "deck",
              deckId: "deck-commander-atraxa",
              deckName: "Atraxa Superfriends & Counters",
              commanderName: "Atraxa, Praetors' Voice",
              nonce: 1,
            }}
            onNavigateToDecks={() => {}}
            onNavigateToWishlist={() => {}}
          />
        )}
        {screen === "forgia" && (
          <LabsPage
            launchIntent={{
              subtab: "forgia",
              nonce: 2,
            }}
            onNavigateToDecks={() => {}}
            onNavigateToWishlist={() => {}}
          />
        )}
      </main>
    </div>
  );
}

const root = ReactDOM.createRoot(document.getElementById("root")!);
root.render(
  <I18nProvider>
    <CodexPreviewApp />
  </I18nProvider>
);
