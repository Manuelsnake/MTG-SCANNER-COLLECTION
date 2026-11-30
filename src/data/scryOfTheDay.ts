export type ScryCategory = "rules" | "commander" | "lore" | "mechanics" | "strategy" | "trivia";

export interface ScryEntry {
  id: string;
  category: ScryCategory;
  title: {
    it: string;
    en: string;
  };
  text: {
    it: string;
    en: string;
  };
  ruleOrSource?: string;
  sourceUrl?: string;
  tag?: string;
}

export const SCRY_ENTRIES: ScryEntry[] = [
  // =========================================================================
  // 1. REGOLE (Rules)
  // =========================================================================
  {
    id: "rules-commander-damage-lethal",
    category: "rules",
    title: {
      it: "21 Danni da Comandante: Azione di Stato",
      en: "21 Commander Damage: State-Based Action",
    },
    text: {
      it: "Un giocatore che ha subito 21 o più danni da combattimento dallo stesso comandante nel corso della partita perde immediatamente per azione di stato (SBA). I danni non da combattimento (come spari diretti) non contano.",
      en: "A player dealt 21 or more combat damage by the same commander over the course of the game loses immediately as a state-based action. Non-combat damage (like direct damage spells) does not count.",
    },
    ruleOrSource: "CR 704.6c & CR 903.10",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 704.6c",
  },
  {
    id: "rules-shocklands-cr614",
    category: "rules",
    title: {
      it: "Shockland ed Effetti di Sostituzione",
      en: "Shocklands & Replacement Effects",
    },
    text: {
      it: "L'abilità di pagare 2 punti vita per far entrare una Shockland STAPpata non usa la pila: è un effetto di sostituzione (CR 614.12) che modifica come la terra entra prima ancora che tocchi il campo di battaglia.",
      en: "The choice to pay 2 life for a Shockland to enter untapped does not use the stack: it is a replacement effect (CR 614.12) that modifies how the land enters before it actually touches the battlefield.",
    },
    ruleOrSource: "CR 614.12",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 614.12",
  },
  {
    id: "rules-london-mulligan-cr103",
    category: "rules",
    title: {
      it: "Il London Mulligan nel Multiplayer",
      en: "London Mulligan in Multiplayer",
    },
    text: {
      it: "Con il London Mulligan si pescano sempre 7 carte. Nelle partite multiplayer (come Commander), il primissimo mulligan è completamente gratuito (CR 103.5c): non devi mettere alcuna carta in fondo al grimorio.",
      en: "With the London Mulligan you always draw 7 cards. In multiplayer games (like Commander), the very first mulligan is completely free (CR 103.5c): you do not put any card on the bottom of your library.",
    },
    ruleOrSource: "CR 103.5c",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 103.5c",
  },
  {
    id: "rules-apnap-priority",
    category: "rules",
    title: {
      it: "Ordine APNAP: Giocatore Attivo e Non Attivo",
      en: "APNAP Order: Active Player, Non-Active Player",
    },
    text: {
      it: "Quando più abilità innescate si attivano contemporaneamente, vengono messe in pila in ordine APNAP: prima quelle del giocatore di turno, poi quelle degli avversari in ordine di turno. Di conseguenza, quelle degli avversari si risolvono per prime!",
      en: "When multiple triggered abilities trigger at the same time, they are put on the stack in APNAP order: first the active player's triggers, then opponents in turn order. Thus, opponents' triggers resolve first!",
    },
    ruleOrSource: "CR 101.4 & CR 117.3b",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 101.4",
  },
  {
    id: "rules-deathtouch-trample",
    category: "rules",
    title: {
      it: "Tocco Letale + Travolgere: Combinazione Letale",
      en: "Deathtouch + Trample: A Lethal Synergy",
    },
    text: {
      it: "Se una creatura con Travolgere ha anche Tocco Letale, le basta assegnare esattamente 1 solo danno a ciascuna creatura bloccante per considerarlo danno letale. Tutto il resto del danno travolge direttamente sul giocatore in difesa!",
      en: "If an attacking creature has both Trample and Deathtouch, assigning just 1 single point of damage to each blocking creature is considered lethal. All remaining damage tramples straight through to the player!",
    },
    ruleOrSource: "CR 702.2b & CR 702.19b",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 702.2b",
  },
  {
    id: "rules-zone-change-identity",
    category: "rules",
    title: {
      it: "Cambi di Zona: Oggetto Nuovo di Zecca",
      en: "Zone Changes: A Brand New Object",
    },
    text: {
      it: "Quando un oggetto cambia zona (es. dal campo al cimitero, o in esilio e ritorno), diventa un nuovo oggetto senza alcuna memoria della sua esistenza precedente. Perde segnalini, aure e qualsiasi designazione precedente.",
      en: "When an object moves from one zone to another, it becomes a brand new object with no memory of its previous existence. It loses counters, auras, and any previous continuous choices.",
    },
    ruleOrSource: "CR 400.7",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 400.7",
  },
  {
    id: "rules-untap-step-no-priority",
    category: "rules",
    title: {
      it: "Sottofase di STAP: Niente Priorità",
      en: "Untap Step: No Player Priority",
    },
    text: {
      it: "Nessun giocatore riceve mai priorità durante la sottofase di STAP. Il fase out/in e lo stappo dei permanenti avvengono all'inizio senza usare la pila; la prima finestra utile per lanciare magie è la sottofase di mantenimento.",
      en: "No player ever receives priority during the untap step. Phasing and untapping occur as turn-based actions without using the stack; the earliest priority window to cast spells is the upkeep step.",
    },
    ruleOrSource: "CR 502.4",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 502.4",
  },

  // =========================================================================
  // 2. COMMANDER (Commander / EDH)
  // =========================================================================
  {
    id: "commander-tax-cr903",
    category: "commander",
    title: {
      it: "La Tassa del Comandante (CR 903.8)",
      en: "The Commander Tax (CR 903.8)",
    },
    text: {
      it: "La tassa del comandante aggiunge {2} al costo per ogni precedente lancio dalla Zona di Comando in quella partita. Non aumenta se muore, se viene rimbalzato o se viene lanciato da zone diverse (es. mano o cimitero).",
      en: "Commander tax adds {2} to the casting cost for each previous time cast from the Command Zone this game. It does not increase upon dying, bouncing, or when cast from other zones (like hand or graveyard).",
    },
    ruleOrSource: "CR 903.8",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 903.8",
  },
  {
    id: "commander-dies-triggers-cr903",
    category: "commander",
    title: {
      it: "Trigger di Morte e Regola CR 903.9a",
      en: "Death Triggers & Rule CR 903.9a",
    },
    text: {
      it: "Dal 2020 i comandanti toccano effettivamente il cimitero o l'esilio prima di poter tornare nella Zona di Comando come Azione di Stato. Questo significa che le abilità 'quando muore' si innescano sempre regolarmente!",
      en: "Since 2020, commanders actually hit the graveyard or exile before owners can return them to the Command Zone as a State-Based Action. This ensures 'when dies' abilities always trigger reliably!",
    },
    ruleOrSource: "CR 903.9a",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 903.9a",
  },
  {
    id: "commander-color-identity",
    category: "commander",
    title: {
      it: "Identità di Colore: Simboli e Testo Reminder",
      en: "Color Identity: Symbols vs Reminder Text",
    },
    text: {
      it: "L'identità di colore di una carta include i simboli di mana nel costo e nel testo delle regole, oltre all'indicatore di colore. Tuttavia, i simboli nei testi di promemoria (come Estorsione '{W/B}') non ne fanno parte!",
      en: "A card's color identity includes mana symbols in its cost, rules text, and color indicators. However, symbols inside reminder text (such as Extort '{W/B}') do not count toward color identity!",
    },
    ruleOrSource: "CR 903.4",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 903.4",
  },
  {
    id: "commander-partner-independence",
    category: "commander",
    title: {
      it: "Comandanti Partner: Contatori Autonomi",
      en: "Partner Commanders: Independent Counters",
    },
    text: {
      it: "Se giochi due comandanti con Partner o Sfondo, ciascuno tiene traccia della propria tassa di lancio e dei propri 21 danni da combattimento in modo rigorosamente separato.",
      en: "If you play two commanders with Partner or Background, each tracks its own commander tax and its own 21 combat damage threshold strictly independently.",
    },
    ruleOrSource: "CR 702.124 & CR 903.10",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 702.124",
  },
  {
    id: "commander-origins-sheldon",
    category: "commander",
    title: {
      it: "Le Origini di EDH e Sheldon Menery",
      en: "Origins of EDH & Sheldon Menery",
    },
    text: {
      it: "Il formato fu ideato in Alaska a metà anni '90 da Adam Staley con i Draghi Antichi di Legends, per poi essere formalizzato e diffuso mondialmente dal compianto Level 5 Judge Sheldon Menery e dal Rules Committee.",
      en: "The format was created in Alaska in the mid-90s by Adam Staley using the Elder Dragons from Legends, then codified and popularized worldwide by beloved Level 5 Judge Sheldon Menery and the Rules Committee.",
    },
    ruleOrSource: "MTG Commander History",
    sourceUrl: "https://mtgcommander.net/",
    tag: "Storia EDH",
  },
  {
    id: "commander-sol-ring-staple",
    category: "commander",
    title: {
      it: "Sol Ring: Il Titano del Formato",
      en: "Sol Ring: The Pillar of Commander",
    },
    text: {
      it: "Presente fin dalla primissima edizione Alpha del 1993, Sol Ring è presente in oltre l'85% di tutti i mazzi Commander registrati al mondo ed è inclusa in quasi ogni mazzo precostruito ufficiale.",
      en: "Present since Alpha in 1993, Sol Ring is included in over 85% of all registered Commander decks worldwide and has been reprinted in virtually every official preconstructed Commander deck.",
    },
    ruleOrSource: "EDHREC Database",
    sourceUrl: "https://edhrec.com",
    tag: "Staple EDH",
  },

  // =========================================================================
  // 3. STORIA E LORE (Lore / Story)
  // =========================================================================
  {
    id: "lore-brothers-war",
    category: "lore",
    title: {
      it: "La Guerra dei Fratelli: Urza e Mishra",
      en: "The Brothers' War: Urza and Mishra",
    },
    text: {
      it: "Il conflitto tra i due fratelli artefici per il possesso delle due pietre del potere di Koilos culminò con l'attivazione del Silex Golgothiano da parte di Urza, che distrusse Argoth e scatenò l'Era Glaciale su Dominaria.",
      en: "The bitter rivalry between brothers Urza and Mishra over Koilos powerstones culminated in Urza activating the Golgothian Sylex, devastating Argoth and triggering Dominaria's Ice Age.",
    },
    ruleOrSource: "Antiquities Lore (1994)",
    sourceUrl: "https://magic.wizards.com/en/story",
    tag: "Dominaria",
  },
  {
    id: "lore-the-mending",
    category: "lore",
    title: {
      it: "Il Ripristino (The Mending) del Multiverso",
      en: "The Great Mending of the Multiverse",
    },
    text: {
      it: "Durante il blocco Spirale Temporale, i Planeswalker sacrificarono le loro scintille per richiudere le fratture dimensionali. Ciò trasformò i Planeswalker da divinità onnipotenti e immortali a mortali con la sola abilità di viaggiare tra i piani.",
      en: "During Time Spiral block, planeswalkers sacrificed sparks to seal planar rifts. This event healed the multiverse but stripped planeswalkers of their god-like omnipotence, leaving them mortal beings.",
    },
    ruleOrSource: "Time Spiral Block Lore (2006)",
    sourceUrl: "https://magic.wizards.com/en/story",
    tag: "Multiverso",
  },
  {
    id: "lore-phyrexian-oil",
    category: "lore",
    title: {
      it: "L'Olio Scintillante di Phyrexia",
      en: "The Glistening Oil of Phyrexia",
    },
    text: {
      it: "Creato dall'antico medico Yawgmoth, l'Olio Scintillante è una sostanza virale che riscrive la biologia e la mente di qualsiasi essere vivente, guidandolo verso il compimento finale attraverso la bionecro-tecnologia.",
      en: "Engineered by the ancient physician Yawgmoth, Glistening Oil is a sentient pathogen carrying the viral blueprint of Phyrexia, rewriting biology and mind into bio-mechanical perfection.",
    },
    ruleOrSource: "Invasion & Scars of Mirrodin Lore",
    sourceUrl: "https://magic.wizards.com/en/story",
    tag: "Phyrexia",
  },
  {
    id: "lore-eldrazi-titans",
    category: "lore",
    title: {
      it: "I Titani Eldrazi e le Eternità Cieche",
      en: "The Eldrazi Titans of the Blind Eternities",
    },
    text: {
      it: "Emrakul, Ulamog e Kozilek non sono creature native dei piani, ma inconcepibili proiezioni tridimensionali di entità che dimorano nel vuoto tra le realtà, note come le Eternità Cieche.",
      en: "Emrakul, Ulamog, and Kozilek are not native planar creatures, but three-dimensional physical projections of vast unfathomable horrors dwelling in the void between realities: the Blind Eternities.",
    },
    ruleOrSource: "Rise of the Eldrazi Lore (2010)",
    sourceUrl: "https://magic.wizards.com/en/story",
    tag: "Eldrazi",
  },
  {
    id: "lore-guildpact-ravnica",
    category: "lore",
    title: {
      it: "Il Patto delle Gilde di Ravnica",
      en: "The Ancient Guildpact of Ravnica",
    },
    text: {
      it: "Firmato 10.000 anni fa dalla sfinge Azor I e da altri nove parun, il Patto delle Gilde fu un incantesimo fondante che costrinse le dieci fazioni di Ravnica a coesistere assegnando a ciascuna un ruolo civico fondamentale.",
      en: "Signed 10,000 years ago by sphinx Azor I and nine other ancient paruns, the Guildpact was a monumental magical treaty binding Ravnica's ten warring factions to assigned civic roles.",
    },
    ruleOrSource: "Ravnica: City of Guilds (2005)",
    sourceUrl: "https://magic.wizards.com/en/story",
    tag: "Ravnica",
  },
  {
    id: "lore-nicol-bolas",
    category: "lore",
    title: {
      it: "Nicol Bolas: L'Ultimo Drago Antico",
      en: "Nicol Bolas: The Elder Dragon Schemer",
    },
    text: {
      it: "Sopravvissuto alla leggendaria Guerra dei Draghi Antichi milioni di anni prima della nascita dell'Impero Thran, Nicol Bolas è stato per millenni la più antica e calcolatrice mente del Multiverso, fino alla sua caduta nella Guerra della Scintilla.",
      en: "Survivor of the prehistoric Elder Dragon War, Nicol Bolas was the oldest and most cunning mastermind in the Multiverse until his downfall and spark extraction in the War of the Spark.",
    },
    ruleOrSource: "Legends & War of the Spark Lore",
    sourceUrl: "https://magic.wizards.com/en/story",
    tag: "Drago Antico",
  },

  // =========================================================================
  // 4. MECCANICHE (Mechanics)
  // =========================================================================
  {
    id: "mech-storm-scale",
    category: "mechanics",
    title: {
      it: "Tempesta (Storm) e la 'Scala della Tempesta'",
      en: "Storm & The Famous 'Storm Scale'",
    },
    text: {
      it: "Tempesta copia una magia per ogni altra magia lanciata prima di essa nello stesso turno. È considerata una delle meccaniche più potenti e difficili da bilanciare, tanto che il capo designer Mark Rosewater ha battezzato la 'Scala della Tempesta' (1-10) per misurare quanto sia improbabile che una meccanica torni in Standard (Tempesta ha 10).",
      en: "Storm copies a spell for every spell cast before it this turn. So notoriously difficult to balance that Lead Designer Mark Rosewater named his 'Storm Scale' (1-10) after it to rank return probabilities in Standard (Storm sits at 10).",
    },
    ruleOrSource: "CR 702.40 & Making Magic Blog",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 702.40",
  },
  {
    id: "mech-dredge-break",
    category: "mechanics",
    title: {
      it: "Dragare (Dredge): Il Cimitero come Risorsa",
      en: "Dredge: Turning The Graveyard into a Hand",
    },
    text: {
      it: "Dragare sostituisce qualsiasi pescata con il macinare un numero fisso di carte per rimettere la carta in mano. Questa abilità non usa la pila ed è impossibile da neutralizzare con normali contromagie.",
      en: "Dredge replaces any draw by milling N cards to return the dredge card to hand. This replacement effect does not use the stack and cannot be stopped by conventional counterspells.",
    },
    ruleOrSource: "CR 702.52",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 702.52",
  },
  {
    id: "mech-morph-special-action",
    category: "mechanics",
    title: {
      it: "Metamorfosi (Morph): Azione Speciale",
      en: "Morph: An Uncounterable Special Action",
    },
    text: {
      it: "Girare a faccia in su una creatura a faccia in giù pagando il suo costo di Metamorfosi è un'Azione Speciale (CR 116.2b): non usa la pila, non può ricevere risposte immediate e avviene all'istante anche durante le finestre di priorità.",
      en: "Turning a face-down creature face up by paying its morph cost is a Special Action (CR 116.2b): it does not use the stack, cannot be responded to, and occurs with split-second immediacy.",
    },
    ruleOrSource: "CR 702.37 & CR 116.2b",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 702.37",
  },
  {
    id: "mech-cascade-ordering",
    category: "mechanics",
    title: {
      it: "Cascata (Cascade): Tempismo e Pila",
      en: "Cascade: Stack Order & Timing",
    },
    text: {
      it: "Quando lanci una magia con Cascata, l'abilità di Cascata si innesca e va in pila sopra la magia originale. La magia esiliata gratis viene quindi lanciata e risolta PRIMA della magia originale con Cascata!",
      en: "When you cast a spell with Cascade, the cascade trigger sits on the stack above the original spell. The free spell is therefore cast and resolves BEFORE the original spell that triggered it!",
    },
    ruleOrSource: "CR 702.85",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 702.85",
  },
  {
    id: "mech-phasing-persistence",
    category: "mechanics",
    title: {
      it: "Fase (Phasing): Nessun Cambio di Zona",
      en: "Phasing: Zero Zone Change Triggers",
    },
    text: {
      it: "Un permanente che esce dalla fase ('phase out') è trattato come se non esistesse, ma non lascia il campo di battaglia! Non perde segnalini, le Aure e gli Equipaggiamenti restano assegnati e non si innescano abilità di entrata/uscita.",
      en: "A permanent that phases out is treated as though it doesn't exist, but it never actually leaves the battlefield! It retains counters, attachments stay attached, and zero leaves/enters battlefield abilities trigger.",
    },
    ruleOrSource: "CR 702.26",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 702.26",
  },
  {
    id: "mech-cycling-uncounterable",
    category: "mechanics",
    title: {
      it: "Ciclo (Cycling): Abilità Attivata, non Magia",
      en: "Cycling: Activated Ability, Not a Spell",
    },
    text: {
      it: "Ciclare una carta scartandola dalla mano è un'abilità attivata, non il lancio di una magia. Non può essere neutralizzata da magie come Contromagia o Negare (ma solo da risposte specifiche come Soffocare).",
      en: "Cycling a card by discarding it is an activated ability, not a cast spell. It cannot be countered by normal counterspells like Negate or Counterspell (only ability counters like Stifle can stop it).",
    },
    ruleOrSource: "CR 702.29",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 702.29",
  },

  // =========================================================================
  // 5. STRATEGIE (Strategy)
  // =========================================================================
  {
    id: "strat-mana-curve-sligh",
    category: "strategy",
    title: {
      it: "La Curva di Mana: L'Innovazione Sligh",
      en: "The Mana Curve: The Sligh Revolution",
    },
    text: {
      it: "Nel 1995 Jay Schneider e Paul Sligh rivoluzionarono il deckbuilding introducendo la curva di mana: distribuire le magie per costo di lancio per massimizzare la probabilità di spendere tutto il mana disponibile a ogni turno.",
      en: "In 1995 Jay Schneider and Paul Sligh revolutionized competitive deckbuilding by pioneering the mana curve: distributing spells by cost to ensure you efficiently spend every point of mana each turn.",
    },
    ruleOrSource: "Pro Tour Columbus 1996",
    sourceUrl: "https://magic.wizards.com/en/news",
    tag: "Curva di Mana",
  },
  {
    id: "strat-whos-the-beatdown",
    category: "strategy",
    title: {
      it: "Chi è l'Attaccante? ('Who's the Beatdown?')",
      en: "Mike Flores: 'Who's the Beatdown?'",
    },
    text: {
      it: "Nel leggendario articolo del 1999, Mike Flores spiegò che in ogni partita un giocatore deve essere l'Attaccante (Beatdown) e l'altro il Controllo. Riconoscere erroneamente il proprio ruolo porta quasi sempre alla sconfitta.",
      en: "In his legendary 1999 strategy article, Mike Flores established that in every matchup one player is the Beatdown and the other is the Control. Misidentifying your role is the quickest path to losing.",
    },
    ruleOrSource: "The Dojo (1999) / StarCityGames",
    sourceUrl: "https://articles.starcitygames.com/articles/whos-the-beatdown/",
    tag: "Teoria del Gioco",
  },
  {
    id: "strat-card-advantage",
    category: "strategy",
    title: {
      it: "Il Vantaggio Carte: La Lezione di Brian Weissman",
      en: "Card Advantage: Brian Weissman's 'The Deck'",
    },
    text: {
      it: "Brian Weissman creò nel 1994 'The Deck', dimostrando che avere più carte in mano o scambiare 1 carta per 2 dell'avversario (2x1) genera una disparità di risorse inesorabile nel lungo periodo.",
      en: "In 1994, Brian Weissman built 'The Deck', proving that accumulating raw cards in hand or trading 1 card for 2 opponent resources (a 2-for-1) creates an insurmountable late-game advantage.",
    },
    ruleOrSource: "Duelist Magazine (1995)",
    sourceUrl: "https://magic.wizards.com/en/news",
    tag: "Risorse",
  },
  {
    id: "strat-sequencing-information",
    category: "strategy",
    title: {
      it: "Sequenziamento e Conservazione delle Informazioni",
      en: "Sequencing & Information Concealment",
    },
    text: {
      it: "Un principio cardine del gioco competitivo è attendere l'ultimo momento utile per intraprendere azioni (es. giocare istantanei a fine turno avversario o nella fase principale 2 anziché nella fase 1) per negare informazioni preziose all'avversario.",
      en: "A cornerstone of master play is waiting until the last legal moment to act (e.g. casting instants during the opponent's end step, or playing sorceries in Main 2) to conceal vital tactical information.",
    },
    ruleOrSource: "Competitive MTG Fundamentals",
    sourceUrl: "https://magic.wizards.com/en/news",
    tag: "Sequencing",
  },
  {
    id: "strat-virtual-card-advantage",
    category: "strategy",
    title: {
      it: "Vantaggio Carte Virtuale",
      en: "Virtual Card Advantage",
    },
    text: {
      it: "Non serve pescare sempre carte extra per avere vantaggio: se il tuo mazzo non gioca creature, rendi inutili tutte le rimozioni mirate che l'avversario ha pescato. Quelle carte per lui sono carte morte!",
      en: "You don't always need to draw cards to gain advantage: if your deck plays zero creatures, you render every targeted creature removal spell in your opponent's hand effectively useless dead cardboard.",
    },
    ruleOrSource: "Classic Theory Articles",
    sourceUrl: "https://magic.wizards.com/en/news",
    tag: "Strategia",
  },
  {
    id: "strat-mdfc-mana-flood",
    category: "strategy",
    title: {
      it: "MDFCs e la Mitigazione di Flood e Screw",
      en: "MDFCs & Mitigating Mana Screw / Flood",
    },
    text: {
      it: "Le Modal Double-Faced Cards (introdotte in Zendikar Rising) hanno trasformato le manabase moderne consentendo di giocare terre che all'occorrenza sono magie nei turni avanzati, riducendo drasticamente il flood.",
      en: "Modal Double-Faced Cards (introduced in Zendikar Rising) transformed manabases by letting players run lands that double as impactful spells late game, heavily mitigating mana flood.",
    },
    ruleOrSource: "Zendikar Rising Design Articles",
    sourceUrl: "https://magic.wizards.com/en/news",
    tag: "Manabase",
  },

  // =========================================================================
  // 6. CURIOSITÀ (Trivia)
  // =========================================================================
  {
    id: "trivia-richard-garfield-origin",
    category: "trivia",
    title: {
      it: "Nato come Gioco da Attesa per Convention",
      en: "Originally Born as a Convention Waiting Game",
    },
    text: {
      it: "Richard Garfield propose originariamente a Peter Adkison un gioco da tavolo chiamato RoboRally. Wizards cercava invece un gioco compatto e tascabile da giocare in piedi durante le pause delle fiere: nacque così 'Mana Clash', poi ribattezzato Magic: The Gathering.",
      en: "Richard Garfield originally pitched RoboRally to Wizards of the Coast. Peter Adkison wanted a quick, portable game people could play between convention events: Garfield returned with 'Mana Clash', which became Magic: The Gathering.",
    },
    ruleOrSource: "30 Years of Magic History",
    sourceUrl: "https://magic.wizards.com/en/news",
    tag: "Origini",
  },
  {
    id: "trivia-deckmaster-pen-mark",
    category: "trivia",
    title: {
      it: "Il Segno sul Retro delle Carte di Magic",
      en: "The Blue Ink Mark on the Card Back",
    },
    text: {
      it: "Sul retro di ogni carta reale di Magic, sotto la parola 'Deckmaster', c'è una minuscola sbavatura di penna blu. È un errore di stampa della primissima matrice del 1993, mai corretto per preservare la completa identità visiva di tutte le carte stampate.",
      en: "On the back of every real Magic card under 'Deckmaster', there is a tiny accidental blue pen scribble. A printing defect on the original 1993 proof, Wizards intentionally never fixed it so tournament cards look identical.",
    },
    ruleOrSource: "Wizards of the Coast Archives",
    sourceUrl: "https://magic.wizards.com/en/news",
    tag: "Curiosità",
  },
  {
    id: "trivia-power-nine-alpha",
    category: "trivia",
    title: {
      it: "Le 'Power Nine' e Christopher Rush",
      en: "The 'Power Nine' & Christopher Rush",
    },
    text: {
      it: "Le leggendarie Power Nine (tra cui Black Lotus, Time Walk e Ancestral Recall) furono illustrate da giganti storici di Magic. Black Lotus, disegnata da Christopher Rush, è oggi la carta non promozionale più preziosa e iconica nella storia dei giochi collezionabili.",
      en: "The legendary Power Nine (including Black Lotus, Time Walk, and Ancestral Recall) defined early MTG. Black Lotus, illustrated by the late Christopher Rush, remains the most iconic non-promo card in collectible gaming history.",
    },
    ruleOrSource: "Alpha & Beta Archives (1993)",
    sourceUrl: "https://magic.wizards.com/en/news",
    tag: "Power Nine",
  },
  {
    id: "trivia-proposal-card",
    category: "trivia",
    title: {
      it: "'Proposal': La Proposta di Nozze di Richard Garfield",
      en: "'Proposal': Richard Garfield's Wedding Card",
    },
    text: {
      it: "Nel 1993 Richard Garfield commissionò alla tipografia una carta personalizzata chiamata 'Proposal' (con arte di Quinton Hoover) per chiedere in sposa la fidanzata Lily Wu durante una reale partita di Magic. Lily accettò!",
      en: "In 1993, creator Richard Garfield had Wizards print an ultra-rare card called 'Proposal' (art by Quinton Hoover) which he secretly shuffled into his deck during a game with girlfriend Lily Wu to propose. She said yes!",
    },
    ruleOrSource: "WotC Special Releases",
    sourceUrl: "https://scryfall.com/card/prm/38342/proposal",
    tag: "Curiosità",
  },
  {
    id: "trivia-arabian-nights-back",
    category: "trivia",
    title: {
      it: "Arabian Nights e il Retro delle Carte",
      en: "Arabian Nights & Separate Card Backs",
    },
    text: {
      it: "Nel 1993, la prima espansione Arabian Nights doveva avere un retro diverso color porpora/oro per indicare che apparteneva a un'ambientazione autonoma. I giocatori protestarono perché non avrebbero potuto mischiare le carte senza bustine, e Wizards mantenne il retro classico.",
      en: "In 1993, Arabian Nights was intended to feature a distinctive purple/gold card back. Playtesters revolted since cards couldn't be mixed without opaque sleeves, prompting Wizards to permanently maintain one uniform back.",
    },
    ruleOrSource: "Making Magic: Arabian Nights",
    sourceUrl: "https://magic.wizards.com/en/news",
    tag: "Espansioni",
  },
  {
    id: "trivia-color-pie-philosophy",
    category: "trivia",
    title: {
      it: "La Ruota dei Colori: Filosofia e Bilanciamento",
      en: "The Color Pie: Philosophy & Balance",
    },
    text: {
      it: "La Ruota dei Colori non è solo un sistema meccanico, ma un modello filosofico di valori contrapposti: Ordine contro Caos (Bianco vs Rosso), Natura contro Artificio (Verde vs Blu), e Individualismo contro Bene Comune (Nero vs Bianco).",
      en: "The Color Pie is not merely a game mechanic, but a philosophical framework of opposing human values: Order vs Chaos (White vs Red), Nature vs Knowledge (Green vs Blue), and Self-Interest vs Greater Good (Black vs White).",
    },
    ruleOrSource: "Mark Rosewater Color Pie Series",
    sourceUrl: "https://magic.wizards.com/en/news",
    tag: "Color Pie",
  },
  {
    id: "trivia-unhinged-longest-name",
    category: "trivia",
    title: {
      it: "Il Nome di Carta più Lungo della Storia",
      en: "The Longest Card Name in MTG History",
    },
    text: {
      it: "Nel set parodistico Unhinged, la carta nota come 'Our Market Research Shows That Players Like Really Long Eye-Catching Magic Card Names...' detiene il record imbattuto con ben 141 caratteri nel nome!",
      en: "In the silver-bordered set Unhinged, the card 'Our Market Research Shows That Players Like Really Long Eye-Catching Magic Card Names...' holds the all-time record with a staggering 141 characters in its name!",
    },
    ruleOrSource: "Unhinged (2004)",
    sourceUrl: "https://scryfall.com/card/unh/107",
    tag: "Record",
  },
  {
    id: "rules-layers-system",
    category: "rules",
    title: {
      it: "Il Sistema dei Layer: Come Interagiscono gli Effetti Continui",
      en: "The Layer System: Continuous Effects Order",
    },
    text: {
      it: "La regola CR 613 stabilisce 7 Layer precisi per applicare gli effetti continui: 1) Testo/Regole, 2) Controllo, 3) Testo, 4) Tipo, 5) Colore, 6) Abilità, 7) Forza/Costituzione. L'ordine di applicazione non dipende da quando sono entrati i permanenti!",
      en: "Rule CR 613 sets 7 strict layers for applying continuous effects: 1) Copy, 2) Control, 3) Text, 4) Type, 5) Color, 6) Abilities, 7) P/T. The application order follows the layer hierarchy regardless of timestamp order across layers!",
    },
    ruleOrSource: "CR 613",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 613",
  },
  {
    id: "commander-banned-as-commander",
    category: "commander",
    title: {
      it: "La Vecchia Lista 'Banned as Commander'",
      en: "The Extinct 'Banned as Commander' List",
    },
    text: {
      it: "Fino al 2014 esisteva una lista separata per le carte vietate unicamente come Comandanti (come Rofellos o Braids). Fu rimossa per semplificare le regole, unificando tutti i ban in una sola lista comune.",
      en: "Until 2014, Commander featured a distinct 'Banned as Commander' list for oppressive leaders (like Rofellos or Braids) who were fine in the 99. It was retired to streamline rules into one unified banlist.",
    },
    ruleOrSource: "Commander Rules Committee (2014)",
    sourceUrl: "https://mtgcommander.net/",
    tag: "Banlist",
  },
  {
    id: "mech-split-second-stack",
    category: "mechanics",
    title: {
      it: "Frazione di Secondo (Split Second): Nessuna Risposta",
      en: "Split Second: Absolute Stack Lock",
    },
    text: {
      it: "Finché una magia con Frazione di Secondo è in pila, i giocatori non possono lanciare magie o attivare abilità che non siano abilità di mana. Solo le abilità innescate o le azioni speciali (come girare un Morph a faccia in su) possono intervenire!",
      en: "As long as a spell with Split Second is on the stack, players cannot cast other spells or activate non-mana abilities. Only triggered abilities and special actions (like un-morphing a creature) can still resolve!",
    },
    ruleOrSource: "CR 702.61",
    sourceUrl: "https://magic.wizards.com/en/rules",
    tag: "CR 702.61",
  },
  {
    id: "lore-alara-conflux",
    category: "lore",
    title: {
      it: "I Frammenti di Alara e il Conflusso",
      en: "The Shards of Alara & The Conflux",
    },
    text: {
      it: "Alara fu un tempo divisa in 5 frammenti isolati, ciascuno privo di due colori di mana: Bant, Esper, Grixis, Jund e Naya. Il loro ricongiungimento artificiale (il Conflusso) fu orchestrato da Nicol Bolas per assorbire un maelstrom di mana.",
      en: "Alara was once shattered into 5 isolated planar shards, each lacking two colors of mana: Bant, Esper, Grixis, Jund, and Naya. Their violent reunification (The Conflux) was masterminded by Nicol Bolas to devour raw mana.",
    },
    ruleOrSource: "Shards of Alara Block Lore",
    sourceUrl: "https://magic.wizards.com/en/story",
    tag: "Alara",
  },
];

/**
 * Deterministic selection based on calendar date (day of the year)
 */
export function getDailyScry(date: Date = new Date()): ScryEntry {
  const startOfYear = new Date(date.getFullYear(), 0, 0);
  const diff = date.getTime() - startOfYear.getTime();
  const oneDay = 1000 * 60 * 60 * 24;
  const dayOfYear = Math.floor(diff / oneDay);
  const index = Math.abs(dayOfYear) % SCRY_ENTRIES.length;
  return SCRY_ENTRIES[index];
}

/**
 * Select a random scry entry, avoiding immediate repetition
 */
export function getRandomScry(excludeId?: string): ScryEntry {
  const pool = excludeId
    ? SCRY_ENTRIES.filter((e) => e.id !== excludeId)
    : SCRY_ENTRIES;
  const index = Math.floor(Math.random() * pool.length);
  return pool[index] || SCRY_ENTRIES[0];
}

export function getCategoryBadge(category: ScryCategory, lang: "it" | "en") {
  const map: Record<ScryCategory, { label: string; icon: string; color: string }> = {
    rules: {
      label: lang === "it" ? "Regole" : "Rules",
      icon: "⚖️",
      color: "#38bdf8",
    },
    commander: {
      label: "Commander",
      icon: "👑",
      color: "#fbbf24",
    },
    lore: {
      label: lang === "it" ? "Storia & Lore" : "Lore & Story",
      icon: "📜",
      color: "#c084fc",
    },
    mechanics: {
      label: lang === "it" ? "Meccaniche" : "Mechanics",
      icon: "⚙️",
      color: "#4ade80",
    },
    strategy: {
      label: lang === "it" ? "Strategia" : "Strategy",
      icon: "🎯",
      color: "#f87171",
    },
    trivia: {
      label: lang === "it" ? "Curiosità" : "Trivia",
      icon: "✨",
      color: "#e879f9",
    },
  };
  return map[category];
}
