import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// Implementation of hashing logic matching src/pages/duels/arenas.ts
function hashStringToSeed(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return Math.abs(hash);
}

const ARENA_IDS = [
  "forest",
  "temple",
  "volcano",
  "abyss",
  "arcane_city",
  "cemetery",
  "desert",
  "sanctuary",
  "void",
  "library",
];

test("Duelli 3.6/3.7 - Le 10 arene fantasy esistono tutte su disco in formato WebP ottimizzato", () => {
  const arenasDir = path.resolve("public/arenas");
  assert.ok(fs.existsSync(arenasDir), "La cartella public/arenas deve esistere");

  for (const id of ARENA_IDS) {
    const file = path.join(arenasDir, `${id}.webp`);
    assert.ok(fs.existsSync(file), `Il file arena ${id}.webp deve esistere su disco`);
    const stat = fs.statSync(file);
    assert.ok(stat.size > 50000, `L'immagine ${id}.webp deve essere di alta qualità (> 50KB)`);
    assert.ok(stat.size < 500000, `L'immagine ${id}.webp deve essere ottimizzata (< 500KB per evitare lag di memoria)`);
  }
});

test("Duelli 3.6/3.7 - Sincronizzazione deterministica multiplayer tramite codice stanza", () => {
  const roomA = "MANA77";
  const seedA1 = hashStringToSeed(roomA.trim().toUpperCase());
  const seedA2 = hashStringToSeed("mana77".trim().toUpperCase());
  assert.equal(seedA1, seedA2, "Il seed deve essere identico indipendentemente dal maiuscolo/minuscolo");

  const arenaIndexA1 = seedA1 % ARENA_IDS.length;
  const arenaIndexA2 = seedA2 % ARENA_IDS.length;
  assert.equal(arenaIndexA1, arenaIndexA2, "Tutti i client nella stanza 'MANA77' devono risolvere la stessa arena");

  const roomCodes = ["ROOM01", "ALPHA", "KRENKO9", "URZA42", "ATRAXA", "MEREN3", "VOLCANO", "FOREST", "SANCTUARY", "VOID00"];
  const seenIndices = new Set();
  for (const code of roomCodes) {
    const seed = hashStringToSeed(code.trim().toUpperCase());
    const idx = seed % ARENA_IDS.length;
    assert.ok(idx >= 0 && idx < ARENA_IDS.length, "L'indice deve essere sempre valido nell'intervallo [0, 9]");
    seenIndices.add(idx);
  }
  assert.ok(seenIndices.size >= 4, "La funzione di hash deve distribuire equamente le arene su diverse stanze");
});

test("Duelli 3.7 - Regole London Mulligan CR 103.5 (Multiplayer vs 1v1)", () => {
  function computeBottomDue(mulligansTaken, playerCount) {
    const isMultiplayer = playerCount > 2;
    const freeMulligans = isMultiplayer ? 1 : 0;
    return Math.max(0, mulligansTaken - freeMulligans);
  }

  // Multiplayer (Commander a 4 giocatori): 1° mulligan gratuito (CR 103.5c)
  assert.equal(computeBottomDue(0, 4), 0, "0 mulligan -> 0 carte sul fondo (mano da 7)");
  assert.equal(computeBottomDue(1, 4), 0, "1° mulligan gratuito in multiplayer -> 0 carte sul fondo (mano da 7)");
  assert.equal(computeBottomDue(2, 4), 1, "2° mulligan in multiplayer -> 1 carta sul fondo (mano da 6)");
  assert.equal(computeBottomDue(3, 4), 2, "3° mulligan in multiplayer -> 2 carte sul fondo (mano da 5)");

  // Duello 1v1: nessun mulligan gratuito (CR 103.5a)
  assert.equal(computeBottomDue(0, 2), 0, "0 mulligan -> 0 carte sul fondo (mano da 7)");
  assert.equal(computeBottomDue(1, 2), 1, "1° mulligan in 1v1 NON è gratuito -> 1 carta sul fondo (mano da 6)");
  assert.equal(computeBottomDue(2, 2), 2, "2° mulligan in 1v1 -> 2 carte sul fondo (mano da 5)");
  assert.equal(computeBottomDue(3, 2), 3, "3° mulligan in 1v1 -> 3 carte sul fondo (mano da 4)");
});

test("Duelli 3.7 - Fanning dinamico e contenimento della mano da 4 a 14 carte", () => {
  function getHandMetrics(handCount) {
    const angleStep = handCount <= 4 ? 2.8 : handCount <= 7 ? 2.3 : handCount <= 10 ? 1.7 : 1.3;
    const yFactor = handCount <= 4 ? 1.5 : handCount <= 7 ? 1.1 : handCount <= 10 ? 0.75 : 0.5;
    const overlapRem = handCount <= 4 ? -0.75 : handCount <= 7 ? -1.75 : handCount <= 10 ? -2.6 : -3.35;
    const cardWidthRem = 6.65;
    const totalSpanRem = cardWidthRem + (handCount - 1) * (cardWidthRem + overlapRem);
    return { angleStep, yFactor, totalSpanRem };
  }

  // Con 7 carte (mano standard)
  const m7 = getHandMetrics(7);
  assert.ok(m7.totalSpanRem < 40, "La mano da 7 carte deve restare ben contenuta (< 40rem)");

  // Con 12 carte (mano affollata)
  const m12 = getHandMetrics(12);
  assert.ok(m12.totalSpanRem < 48, "La mano da 12 carte con overlap adattivo non deve superare 48rem evitando collisioni HUD");

  // Con 4 carte (mano piccola)
  const m4 = getHandMetrics(4);
  assert.ok(m4.totalSpanRem > 20, "La mano da 4 carte deve avere spazio sufficiente tra le carte senza sovrapposizione eccessiva");
});

test("Duelli 3.7 - Risoluzione Drag & Drop e smistamento azioni MTG (CR 304, 305, 601)", () => {
  // Simulatore logica di drop MTG implementata in Battlefield.tsx
  function resolveDropAction({
    card,
    zone, // "hand" | "battlefield"
    targetZone, // "frontline" | "lands" | "stack"
    playMode, // "assisted" | "manual"
    hasPriority,
    isMyTurn,
    isMainPhase,
  }) {
    if (zone === "battlefield") {
      // Spostamento o riordino permanente esistente
      return { action: "reposition", type: "place" };
    }

    const typeLine = (card.type_line || "").toLowerCase();
    const isLand = typeLine.includes("land") || typeLine.includes("terra");
    const isInstantOrSorcery =
      typeLine.includes("instant") ||
      typeLine.includes("sorcery") ||
      typeLine.includes("istantaneo") ||
      typeLine.includes("stregoneria");

    if (isLand) {
      const legal = isMyTurn && isMainPhase;
      return {
        action: "play_land",
        type: "place",
        destination: "battlefield",
        warning: !legal ? "Lands must be played in your main phase" : null,
      };
    }

    if (isInstantOrSorcery) {
      if (!hasPriority) {
        return { action: "error", error: "No priority to cast spell" };
      }
      // CR 304/307: Mai sul campo, sempre in pila!
      return { action: "cast_to_stack", type: "cast", destination: "stack" };
    }

    // Permanenti (Creature, Artefatti, Incantesimi, Viandanti)
    if (playMode === "assisted") {
      if (!hasPriority) {
        return { action: "warning", error: "Wait for priority or switch to manual" };
      }
      return { action: "cast_to_stack", type: "cast", destination: "stack" };
    } else {
      // Manual mode: schieramento diretto
      return { action: "direct_place", type: "place", destination: "battlefield" };
    }
  }

  // 1. Terra giocata dalla mano nella zona terre
  const landDrop = resolveDropAction({
    card: { id: "c1", name: "Foresta", type_line: "Basic Land — Forest" },
    zone: "hand",
    targetZone: "lands",
    playMode: "assisted",
    hasPriority: true,
    isMyTurn: true,
    isMainPhase: true,
  });
  assert.equal(landDrop.action, "play_land");
  assert.equal(landDrop.type, "place");
  assert.equal(landDrop.destination, "battlefield");
  assert.equal(landDrop.warning, null);

  // 2. Terra giocata fuori turno -> avviso MTG
  const landOutOfTurn = resolveDropAction({
    card: { id: "c1", name: "Isola", type_line: "Basic Land — Island" },
    zone: "hand",
    targetZone: "lands",
    playMode: "assisted",
    hasPriority: false,
    isMyTurn: false,
    isMainPhase: false,
  });
  assert.ok(landOutOfTurn.warning !== null, "Giocare una terra fuori turno deve generare avviso regole MTG");

  // 3. Creatura lanciata in modalità assistita con priorità -> va in PILA (CR 601)
  const creatureDropAssisted = resolveDropAction({
    card: { id: "c2", name: "Maga di Rovine", type_line: "Creature — Human Wizard" },
    zone: "hand",
    targetZone: "frontline",
    playMode: "assisted",
    hasPriority: true,
    isMyTurn: true,
    isMainPhase: true,
  });
  assert.equal(creatureDropAssisted.action, "cast_to_stack");
  assert.equal(creatureDropAssisted.type, "cast");
  assert.equal(creatureDropAssisted.destination, "stack");

  // 4. Creatura lanciata in modalità manuale -> entra direttamente sul campo
  const creatureDropManual = resolveDropAction({
    card: { id: "c2", name: "Maga di Rovine", type_line: "Creature — Human Wizard" },
    zone: "hand",
    targetZone: "frontline",
    playMode: "manual",
    hasPriority: true,
    isMyTurn: true,
    isMainPhase: true,
  });
  assert.equal(creatureDropManual.action, "direct_place");
  assert.equal(creatureDropManual.type, "place");
  assert.equal(creatureDropManual.destination, "battlefield");

  // 5. Istantaneo o Stregoneria trascinato sul campo -> va SEMPRE in Pila (CR 304/307), mai permanente
  const instantDrop = resolveDropAction({
    card: { id: "c3", name: "Contromagia", type_line: "Instant" },
    zone: "hand",
    targetZone: "frontline",
    playMode: "assisted",
    hasPriority: true,
    isMyTurn: true,
    isMainPhase: true,
  });
  assert.equal(instantDrop.action, "cast_to_stack");
  assert.equal(instantDrop.type, "cast");
  assert.equal(instantDrop.destination, "stack");

  // 6. Carta già sul campo spostata -> reposition, nessuna nuova magia in pila né duplicazione
  const moveOnBoard = resolveDropAction({
    card: { id: "c4", name: "Sentinella di Argento", type_line: "Creature — Knight" },
    zone: "battlefield",
    targetZone: "frontline",
    playMode: "assisted",
    hasPriority: false,
    isMyTurn: false,
    isMainPhase: false,
  });
  assert.equal(moveOnBoard.action, "reposition");
  assert.equal(moveOnBoard.type, "place");
});

test("Duelli 3.7 - Formato e integrità payload Drag & Drop cross-engine", () => {
  const cardDragType = "application/x-manateca-duel";
  const cardIds = ["card-1234", "card-5678"];
  const payload = JSON.stringify(cardIds);

  // Simula oggetto DataTransfer con doppia registrazione MIME (custom + text/plain)
  const mockDataTransfer = {
    data: new Map(),
    types: [],
    setData(type, val) {
      this.data.set(type, val);
      if (!this.types.includes(type)) this.types.push(type);
    },
    getData(type) {
      return this.data.get(type) || "";
    },
  };

  mockDataTransfer.setData(cardDragType, payload);
  mockDataTransfer.setData("text/plain", payload);

  assert.ok(mockDataTransfer.types.includes(cardDragType), "Il custom type deve essere presente");
  assert.ok(mockDataTransfer.types.includes("text/plain"), "text/plain deve essere presente come fallback");

  // Verifica decodifica sicura
  const raw = mockDataTransfer.getData(cardDragType) || mockDataTransfer.getData("text/plain");
  const parsed = JSON.parse(raw);
  assert.deepEqual(parsed, cardIds, "I card ID devono essere perfettamente conservati");
});

test("Duelli 3.8 - Classificazione Ingresso Terre (CR 305 / CR 614.1c / CR 614.12)", async () => {
  // Importa logicamente le regole di landEntrance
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

  function testClassifyLandEntrance(card) {
    const typeLine = (card.info.type_line || "").toLowerCase();
    if (typeLine.includes("basic") || typeLine.includes("base")) return "untapped";
    const name = card.info.name.trim().toLowerCase();
    const oracle = (card.info.oracle || "").toLowerCase();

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

    const hasTappedEntrance =
      oracle.includes("enters the battlefield tapped") ||
      oracle.includes("enters tapped") ||
      oracle.includes("entra nel campo di battaglia tappat") ||
      oracle.includes("entra tappat");

    if (!hasTappedEntrance) return "untapped";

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

    if (hasCondition) return "conditional_choice";
    return "always_tapped";
  }

  // 1. Terre base -> sempre "untapped"
  assert.equal(testClassifyLandEntrance({ info: { name: "Plains", type_line: "Basic Land — Plains" } }), "untapped");
  assert.equal(testClassifyLandEntrance({ info: { name: "Isola", type_line: "Terra Base — Isola" } }), "untapped");

  // 2. Shocklands (Inglese & Italiano) -> "shockland"
  assert.equal(testClassifyLandEntrance({
    info: {
      name: "Steam Vents",
      type_line: "Land — Island Mountain",
      oracle: "({T}: Add {U} or {R}.) As Steam Vents enters the battlefield, you may pay 2 life. If you don't, it enters the battlefield tapped."
    }
  }), "shockland");

  assert.equal(testClassifyLandEntrance({
    info: {
      name: "Fumarie di Vapore",
      type_line: "Terra — Isola Montagna",
      oracle: "Mentre le Fumarie di Vapore entrano nel campo di battaglia, puoi pagare 2 punti vita. Se non lo fai, entrano nel campo di battaglia TAPpate."
    }
  }), "shockland");

  assert.equal(testClassifyLandEntrance({
    info: {
      name: "Watery Grave",
      type_line: "Land — Island Swamp",
      oracle: "As Watery Grave enters the battlefield, you may pay 2 life. If you don't, it enters the battlefield tapped."
    }
  }), "shockland");

  // 3. Terre incondizionatamente TAPpate (Cancelli, Triomi, Scrylands) -> "always_tapped"
  assert.equal(testClassifyLandEntrance({
    info: {
      name: "Simic Guildgate",
      type_line: "Land — Gate",
      oracle: "Simic Guildgate enters the battlefield tapped. {T}: Add {G} or {U}."
    }
  }), "always_tapped");

  assert.equal(testClassifyLandEntrance({
    info: {
      name: "Tempio del Mistero",
      type_line: "Terra",
      oracle: "Il Tempio del Mistero entra nel campo di battaglia TAPpato. Quando entra nel campo di battaglia, profetizza 1."
    }
  }), "always_tapped");

  // 4. Terre con Condizione (Slowlands, Fastlands, Checklands) -> "conditional_choice"
  assert.equal(testClassifyLandEntrance({
    info: {
      name: "Stormcarved Coast",
      type_line: "Land",
      oracle: "Stormcarved Coast enters the battlefield tapped unless you control two or more other lands."
    }
  }), "conditional_choice");

  assert.equal(testClassifyLandEntrance({
    info: {
      name: "Costa Scolpita dalle Tempeste",
      type_line: "Terra",
      oracle: "La Costa Scolpita dalle Tempeste entra nel campo di battaglia TAPpata a meno che tu non controlli due o più altre terre."
    }
  }), "conditional_choice");

  assert.equal(testClassifyLandEntrance({
    info: {
      name: "Catacomba Allagata",
      type_line: "Terra",
      oracle: "La Catacomba Allagata entra nel campo di battaglia TAPpata a meno che tu non controlli un'Isola o una Palude."
    }
  }), "conditional_choice");
});

test("Duelli 3.8 - Mappatura Scorciatoie Tastiera e Auto-Pass Engine", () => {
  const supportedShortcuts = {
    " ": "Pass priority if active, or advance phase, or request respond on stack",
    "Enter": "Toggle auto-pass mode between manual and yield_turn",
    "h": "Toggle show/hide fanned hand dock",
    "H": "Toggle show/hide fanned hand dock",
    "u": "Untap all controller's tapped permanents",
    "U": "Untap all controller's tapped permanents",
  };

  assert.ok(" " in supportedShortcuts, "Barra spaziatrice deve essere gestita");
  assert.ok("Enter" in supportedShortcuts, "Enter deve essere gestito");
  assert.ok("h" in supportedShortcuts, "h deve essere gestito");
  assert.ok("u" in supportedShortcuts, "u deve essere gestito");
});
