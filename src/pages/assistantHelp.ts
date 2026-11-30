import type { ActiveTab } from "../types";

type Language = "it" | "en";
type LocalGuide = { title: string; steps: string[]; action: string };
type Guide = Record<Language, LocalGuide> & {
  tab: ActiveTab;
  topics: Record<Language, string[]>;
};

const guides: Guide[] = [
  {
    tab: "inventory",
    topics: { it: ["cercare una carta", "cerco una carta", "trovo una carta", "ricerca carte", "cerca su scryfall", "cercare carte", "cerca una carta", "ricerca una carta", "cercare una carta di magic"], en: ["search for a magic card", "search for a card", "find a card", "search for cards", "card search", "search scryfall", "search magic cards"] },
    it: { title: "Cercare una carta", action: "Apri Inventario", steps: [
      "Apri Inventario e scegli Cerca su Scryfall per consultare il catalogo.",
      "Scrivi il nome o una parte del nome. Puoi anche cercare per set e numero, per esempio set:rix cn:106.",
      "Apri il risultato e scegli l’edizione. Dalla scheda puoi consultare i dettagli, aggiungere una copia o salvarla in wishlist.",
      "Per cercare solo tra le carte che possiedi, usa la barra di ricerca in Mia Collezione.",
    ] },
    en: { title: "Search for a card", action: "Open Inventory", steps: [
      "Open Inventory and choose Search Scryfall to browse the catalog.",
      "Enter the full or partial name. You can also search by set and collector number, for example set:rix cn:106.",
      "Open a result and choose the printing. From its details you can add a copy or save it to a wishlist.",
      "To search just your owned cards, use the search box in My Collection.",
    ] },
  },
  {
    tab: "scanner",
    topics: { it: ["scanner", "scansione", "scansionare", "scansiono", "ritaglio", "acquisire", "webcam", "importa immagini", "importare immagini"], en: ["scan", "scanner", "scanning", "flatbed", "webcam", "import images", "crop"] },
    it: { title: "Acquisire più carte", action: "Apri Scansione", steps: [
      "Apri Scansione & Acquisizione. In Sorgenti e impostazioni scegli Scanner Piano (WIA) oppure Importa Immagini / Cartella.",
      "Per lo scanner piano, separa le carte sul foglio, seleziona il dispositivo e avvia la scansione. I ritagli rilevati entrano nella coda di revisione.",
      "Con la webcam avvia il video e presenta una carta alla volta. Attendi lo scatto prima di sostituirla.",
      "Controlla i risultati nella coda e conferma le carte da aggiungere all’inventario.",
    ] },
    en: { title: "Capture several cards", action: "Open Scanning", steps: [
      "Open Scanning & Acquisition. Under sources and settings, choose Flatbed Scanner (WIA) or Import Images / Folder.",
      "For flatbed scans, leave space between the cards, select the device and start the scan. Detected crops enter the review queue.",
      "For webcam capture, start the video and present one card at a time. Wait for each capture before replacing the card.",
      "Review the results in the queue and confirm which cards to add to Inventory.",
    ] },
  },
  {
    tab: "wishlist",
    topics: { it: ["wishlist", "lista desideri", "liste desideri"], en: ["wishlist", "wish list", "wishlists"] },
    it: { title: "Creare e usare una wishlist", action: "Apri Wishlist", steps: [
      "Apri Wishlist e seleziona Nuova wishlist. Inserisci il nome e scegli Salva lista.",
      "Cerca una carta, apri i dettagli e scegli Aggiungi alla wishlist.",
      "Seleziona la lista e verifica edizione, lingua, condizione, finitura e quantità. Puoi aggiungere una nota.",
      "Usa il selettore nella pagina Wishlist per passare da una lista all’altra.",
    ] },
    en: { title: "Create and use a wishlist", action: "Open Wishlists", steps: [
      "Open Wishlists and choose New wishlist. Enter a name and select Save list.",
      "Find a card, open its details and select Add to wishlist.",
      "Choose a wishlist and check printing, language, condition, finish and quantity. You can also add a note.",
      "Use the selector in Wishlists to switch between lists.",
    ] },
  },
  {
    tab: "collections",
    topics: { it: ["collezione", "collezioni", "aggiungo all inventario", "aggiungere all inventario", "salvo le carte"], en: ["collection", "collections", "add to inventory", "add cards to inventory", "save scanned cards"] },
    it: { title: "Aggiungere carte alla collezione", action: "Apri Collezioni", steps: [
      "Crea una collezione dalla pagina Collezioni se ti serve un nuovo gruppo.",
      "Da Scryfall scegli la stampa e aggiungila all’inventario, oppure conferma la carta nella coda di scansione.",
      "Scegli la collezione nel pannello di conferma, quando disponibile. Per una carta già in inventario, usa l’azione Collezioni sulla voce della carta.",
      "Apri la collezione per controllare le copie assegnate.",
    ] },
    en: { title: "Add cards to a collection", action: "Open Collections", steps: [
      "Create a collection on the Collections page if you need a new group.",
      "Choose a printing in Scryfall and add it to Inventory, or confirm a card in the scanning queue.",
      "Choose a collection in the confirmation panel when available. For an existing inventory entry, use its Collections action.",
      "Open the collection to check the assigned copies.",
    ] },
  },
  {
    tab: "storage",
    topics: { it: ["scatola", "scatole", "raccoglitore", "raccoglitori", "libreria", "contenitori", "contenitore"], en: ["box", "boxes", "binder", "binders", "storage", "bookshelf", "containers"] },
    it: { title: "Organizzare scatole e raccoglitori", action: "Apri Libreria", steps: [
      "In Libreria scegli Nuovo Contenitore, seleziona il tipo e salva.",
      "In Inventario usa Sposta in Scatola sulla carta. Scegli il contenitore e quante copie trasferire.",
      "In Libreria apri il contenitore per vedere le copie assegnate o spostarle altrove.",
    ] },
    en: { title: "Organize boxes and binders", action: "Open Storage", steps: [
      "In Storage, choose New Container, select the type and save.",
      "In Inventory, use the card’s Move to Box action. Select the destination and the number of copies to move.",
      "Open a container in Storage to see its assigned copies or move them elsewhere.",
    ] },
  },
  {
    tab: "settings",
    topics: { it: ["cardtrader", "carrello", "token api", "credenziali"], en: ["cardtrader", "shopping cart", "api token", "credentials"] },
    it: { title: "Collegare CardTrader", action: "Apri Impostazioni", steps: [
      "Recupera il token API dalle impostazioni del tuo profilo sul sito CardTrader.",
      "In ManaTeca apri Impostazioni, sezione CardTrader. Incolla il token e scegli Verifica e salva. Su Windows il token viene riutilizzato al riavvio.",
      "In Wishlist seleziona le carte, apri CardTrader e cerca le offerte. Confrontale e conferma le copie da aggiungere.",
      "Apri il carrello sul sito per verificare il contenuto e completare l’acquisto. Nelle Impostazioni puoi sostituire il token o scollegare CardTrader.",
    ] },
    en: { title: "Connect CardTrader", action: "Open Settings", steps: [
      "Get your API token from your profile settings on the CardTrader website.",
      "In ManaTeca, open Settings and go to CardTrader. Paste the token and choose Verify and save. Windows reuses it after a restart.",
      "Select cards in Wishlists, open CardTrader and find offers. Compare them and confirm the copies to add.",
      "Open the cart on the website to check its contents and complete the purchase. Use Settings to replace or disconnect the token.",
    ] },
  },
  {
    tab: "assistant",
    topics: { it: ["ai locale", "assistente", "modello locale", "catalogo offline", "intelligenza artificiale"], en: ["local ai", "assistant", "local model", "offline catalog", "ai model"] },
    it: { title: "Usare l’assistente locale", action: "Apri Assistente", steps: [
      "Scrivi una domanda su ManaTeca per ricevere i passaggi della guida integrata.",
      "Per cercare carte per abilità o descrizione, scarica il catalogo Oracle offline oppure attiva la ricerca su Scryfall.",
      "Se vuoi usare anche un modello AI, scegli una versione compatibile nella sezione Computer e modelli locali, scaricala e attivala.",
      "I risultati mostrano le carte reali e le copie che possiedi. Apri una scheda per i dettagli o per aggiungerla a una wishlist.",
    ] },
    en: { title: "Use the local assistant", action: "Open Assistant", steps: [
      "Ask a question about ManaTeca to see the steps from its built-in help.",
      "To find cards by abilities or descriptions, download the offline Oracle catalog or enable Scryfall search.",
      "To use a local AI model, choose a compatible option under Computer and local models, download it and activate it.",
      "Results show actual cards and your owned copies. Open a result for details or to save it to a wishlist.",
    ] },
  },
  {
    tab: "duels",
    topics: {
      it: ["duelli commander", "in duelli", "apro duelli", "avvia commander", "partita commander",
        "gioco a commander con i bot", "giocare a commander con i bot", "gioco contro i bot", "gioca contro bot",
        "verifica per duelli", "verifico un mazzo per duelli", "stanza privata commander", "partita in lan", "codice lan", "invito privato",
        "cedi priorita", "dorso del grimorio", "mazzo e sleeve"],
      en: ["commander duels", "in duels", "open duels", "start commander", "commander match", "commander game",
        "play commander with bots", "play commander against bots", "play against bots",
        "verify for duels", "verify a deck for duels", "private commander room", "lan match", "lan code", "private invitation",
        "pass priority", "library sleeve", "deck and sleeve"],
    },
    it: { title: "Duelli Commander", action: "Apri Duelli", steps: [
      "Apri Duelli, inserisci il Nome giocatore e, in Gioca contro Bot, scegli da 1 a 3 avversari. Premi Avvia Commander per aprire la lobby.",
      "Nella lobby, apri Mazzo e sleeve sul tuo posto e scegli un Mazzo Commander. Puoi usare anche il mazzo di prova. Premi Pronto, poi Inizia partita.",
      "Per controllare un tuo mazzo, aprilo in Mazzi e scegli Verifica per Duelli, accanto a Salva mazzo. Il controllo usa il catalogo del motore di gioco e verifica la legalità Commander della lista.",
      "Sul tuo posto in lobby usa Cambia avatar per il ritratto, Mazzo e sleeve → Dorso del grimorio per il dorso delle carte e Cambia campo per il tappetino.",
      "In partita, apri Grimorio, Cimitero o Esilio per vedere le informazioni disponibili su ciascuna zona. La Pila mostra magie e abilità in attesa. Usa Cedi priorità (Spazio) per passare e segui l’indicatore delle fasi per il combattimento.",
      "Per ospitare, vai a Multigiocatore Online / LAN → Crea partita. Scegli Stessa rete o VPN privata già connessa e da 2 a 4 posti con almeno due giocatori umani, poi premi Apri stanza privata. Usa Copia codice LAN sulla stessa rete oppure Copia invito privato per gli ospiti collegati tramite VPN.",
      "Per entrare, scegli Unisciti a partita, incolla il Codice LAN o invito privato e premi Entra nella stanza. Tutti scelgono il mazzo e confermano Pronto, poi l’host preme Inizia partita. Tra reti diverse serve una VPN privata già connessa.",
    ] },
    en: { title: "Commander Duels", action: "Open Duels", steps: [
      "Open Duels, enter your Player name and choose 1 to 3 opponents under Play against bots. Select Start Commander to open the lobby.",
      "In the lobby, open Deck and sleeve on your seat and choose a Commander deck. You can also use the sample deck. Select Ready, then Start match.",
      "To check one of your decks, open it in Decks and choose Verify for Duels next to Save deck. The check uses the game engine’s catalog and checks the list’s Commander legality.",
      "On your lobby seat, use Change avatar for your portrait, Deck and sleeve → Library sleeve for your card backs, and Change battlefield for your playmat.",
      "During a game, open Library, Graveyard or Exile to see the information available for that zone. The Stack shows pending spells and abilities. Use Pass Priority (Space) to pass and follow the phase indicator during combat.",
      "To host, open Online / LAN multiplayer → Create match. Choose Same network or Connected private VPN and 2 to 4 seats with at least two human players, then select Open private room. Use Copy LAN code on the same network or Copy private invitation for guests connecting through the VPN.",
      "To join, select Join match, paste the LAN code or private invitation, and select Join room. Everyone chooses a deck and confirms Ready, then the host selects Start match. Players on different networks need a connected private VPN.",
    ] },
  },
];

export type HelpAnswer = LocalGuide & { tab?: ActiveTab };

const normalize = (value: string) => value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
  .replace(/[^a-z0-9]+/g, " ").trim();

export function findAssistantHelp(
  question: string,
  fallback: Language,
  mode: "auto" | "help" | "cards" = "auto",
): HelpAnswer | undefined {
  if (mode === "cards") return;
  const query = normalize(question);
  const italian = /\b(come|posso|vorrei|dove|quale|che|scansionare|collezione|libreria)\b/.test(query);
  const english = /\b(how|where|can i|what|show me|help me|should i)\b/.test(query);
  const instruction = /\b(come|dove|procedura|guida|how|where|steps|tutorial|help|istruzioni)\b/.test(query);
  const action = /\b(crea|creare|creo|scansiona|scansionare|aggiungi|aggiungere|organizzare|collega|collegare|configura|configurare|connettere|create|scan|add|organize|connect|configure|set up|use|using)\b/.test(query);
  const app = /\b(manateca|nell app|sull app|in the app|in mana teca)\b/.test(query);
  const duelShortcut = /^(avvia commander|start commander|verifica per duelli|verify for duels)$/.test(query);
  if (mode === "auto" && !instruction && !duelShortcut && !(action && /^(crea|creare|scansiona|scansionare|aggiungi|aggiungere|organizza|organizzare|collega|collegare|configura|configurare|create|scan|add|organize|connect|configure|set up|use)\b/.test(query)) && !app) return;
  const language = italian === english ? fallback : italian ? "it" : "en";
  const padded = " " + query + " ";
  const best = guides.map((guide) => ({
    guide,
    score: Math.max(0, ...new Set([...guide.topics[language], ...guide.topics[language === "it" ? "en" : "it"]]
      .filter((topic) => padded.includes(" " + topic + " ")).map((topic) => topic.length))),
  })).sort((a, b) => b.score - a.score)[0];
  if (best.score) {
    const cardSearch = /\b(?:cerc\w*|trov\w*|mostr\w*|search|find|show|quali|which)\b(?: \w+){0,4} (?:cart[ae]|cards?|comandant[ei]|commanders?)\b/.test(query);
    if (mode === "auto" && best.guide.tab === "duels" && cardSearch) return;
    return { ...best.guide[language], tab: best.guide.tab };
  }
  if (mode === "auto" && !app) return;
  return language === "it"
    ? { title: "Guida ManaTeca", action: "", steps: ["Indicami la funzione su cui ti serve aiuto, per esempio la scansione, le wishlist, la libreria o CardTrader."] }
    : { title: "ManaTeca help", action: "", steps: ["Tell me which feature you need help with, such as scanning, wishlists, storage or CardTrader."] };
}
