# ManaTeca — Scry & Tell

![Windows x64](https://img.shields.io/badge/Windows-x64-263e62) ![Versione 0.2.26 RC](https://img.shields.io/badge/versione-0.2.26_RC-554783) [![Apache 2.0](https://img.shields.io/badge/codice_originale-Apache_2.0-263e62)](LICENSE)

[English](README.md) · **Italiano**

![ManaTeca — Biblioteca Arcana](docs/assets/bacheca-hero-castle.webp)

**La tua collezione. I tuoi mazzi. Il tuo grimorio.**

ManaTeca è un’applicazione desktop gratuita al 100% e offline-first per Windows x64, pensata per chi gioca e colleziona *Magic: The Gathering*—in particolare per i giocatori Commander (EDH) che gestiscono collezioni fisiche numerose. Il codice originale dell’applicazione è open source sotto licenza [Apache 2.0](LICENSE) e la collezione rimane salvata localmente in SQLite sul tuo PC.

[Storia e motivazione](#storia-e-motivazione) · [Funzionalità principali](#funzionalità-principali) · [Funzionalità sperimentali](#funzionalità-sperimentali) · [Stack tecnologico](#stack-tecnologico) · [Windows x64 e test RC](#windows-x64-e-test-rc) · [Community e supporto](#community-e-supporto) · [Crediti e disclaimer](#crediti-e-disclaimer)

## Storia e motivazione

ManaTeca nasce da un’esigenza concreta che ogni giocatore di Commander conosce bene: costruire un nuovo mazzo da 100 carte quando la collezione è distribuita tra raccoglitori, scatole e altri mazzi. Trovare *dove* si trova fisicamente una carta, verificare *quale stampa* possiedi e sapere se una copia è disponibile—senza smontare un altro mazzo o riscrivere liste tra scanner separati, fogli di calcolo e siti esterni—merita un unico ambiente privato e offline-first.

ManaTeca collega la carta fisica (scansione e archiviazione) direttamente alla gestione della collezione, alla costruzione di mazzi Commander, alla ricerca di sinergie e all’assistenza AI locale facoltativa, senza paywall e senza account obbligatori.

## Funzionalità principali

| Area | Cosa puoi fare |
| --- | --- |
| **Scansione e coda di revisione** | Acquisisci carte tramite webcam, importazione di immagini o scanner piani Windows WIA. Ritaglio multi-carta, calibrazione ROI, OCR e riconoscimento visivo opzionale (MobileNetV4 ONNX) confluiscono in una coda di revisione condivisa prima di modificare l’inventario. |
| **Inventario SQLite locale e posizioni fisiche** | Registra stampe esatte, 18 lingue, condizioni, finiture (foil/non-foil), quantità, prestiti/disponibilità e stime EUR/USD (via cache Scryfall). Assegna le carte a scatole, raccoglitori e copie non assegnate con spostamenti massivi e import/export atomico CSV/TXT. |
| **Collezioni virtuali e wishlist** | Organizza le carte in collezioni virtuali molti-a-molti (raccoglitori, liste scambio, cube, pool per mazzi) senza duplicare le copie fisiche. Gestisci più wishlist e confronta facoltativamente le offerte CardTrader v2 (credenziali salvate in Windows Credential Manager). |
| **Banco di lavoro Mazzi a 2 colonne e Print Studio** | Costruisci i mazzi in un workbench compatto a 2 colonne con comandante fissato, barra unificata e drawer laterale richiudibile da 340 px (`Aggiungi`, `Analisi`, `Opzioni`). Alterna Griglia, Colonne (con anteprima al passaggio del mouse su entrambe le facce) e Lista, confronta copie possedute e mancanti, elimina mazzi senza toccare l’inventario, importa/esporta TXT e CSV e genera PDF playtest A4/Letter con Print Studio. |
| **Grimorio delle Sinergie** | Analizza Collezione, Mazzo o Comandante dentro **Laboratori** con un sistema di verifica a 4 livelli (`documented_combo` via Commander Spellbook, `deterministic_synergy`, affinità meccanica, sinergia potenziale), filtri `mana_needed` e WUBRG, stato di disponibilità in collezione e segnalibri. |
| **Forgia dei Comandanti** | Flusso guidato in 9 passaggi con 15 archetipi strategici, politiche di disponibilità (solo possedute o con mancanti), profili personalizzati/casalinghi e validazione deterministica della legalità, con passaggio diretto a Grimorio, Mazzi o Wishlist. |
| **Regole CR 2025 e Bracket 1–5** | Validazione deterministica Commander per Creature Leggendarie, Veicoli e Astronavi Leggendarie con forza/costituzione (WotC CR 2025), Partner e Doctor’s Companion (CR 702.124m), Identità di Colore, regole Companion (incluso il ban di *Yorion, Sky Nomad*, CR 903.5a) e classificazione esplicabile dei Commander Bracket (1–5). |
| **Assistente AI locale opzionale** | Guida in-app bilingue (Italiano/Inglese), ricerca carte locale o su Scryfall e inferenza LLM locale facoltativa tramite `llama.cpp` con modelli scaricabili Qwen2.5 Instruct GGUF e rilevamento hardware/RAM/Vulkan. |

> [!NOTE]
> I primi download di indici e immagini Scryfall, i prezzi aggiornati, le query live su Commander Spellbook, la sincronizzazione CardTrader e il download dei modelli AI/ONNX opzionali richiedono una connessione Internet. I dati, le immagini e le combo già in cache funzionano offline.

## Funzionalità sperimentali

I moduli seguenti sono **Sperimentali / In sviluppo** e sono chiaramente distinti dal flusso principale di collezione e deck building:

- **Duelli (XMage / XMage Nexus) — Sperimentale:** Integra XMage `1.4.63-V1` (Java 17) e XMage Nexus `0.7.1` con un motore semantico di regole in Rust per partite Commander locali a 4 posti contro bot, gestione pila e priorità, combattimento e **Verifica per Duelli**. Il test LAN su stesso PC è stato superato, mentre LAN tra PC distinti e VPN tra reti diverse restano da confermare. Il gioco su Internet richiede una VPN privata tra i partecipanti; ManaTeca non fornisce alcun relay pubblico. Gli inviti legacy `manateca://` non sono compatibili con le build attuali.
- **Multiverso — In sviluppo:** Prototipo sperimentale di analisi e scenari attualmente mantenuto fuori dalla navigazione principale di Laboratori.

## Stack tecnologico

- **Shell desktop e IPC:** Tauri 2 (`2.12.x`), Microsoft Edge WebView2 (Windows x64), installer NSIS
- **Frontend:** React 19, TypeScript 5.7, Vite 6, Tailwind CSS v4, Lucide React
- **Backend e storage:** Rust (edizione 2021), Tokio, Serde, Reqwest (`rustls`), SQLite integrato (`rusqlite` con WAL e migrazioni)
- **Scansione e riconoscimento:** Worker Python, OpenCV, Tesseract OCR, Windows WIA, MobileNetV4 ONNX e YuNet opzionali
- **AI locale opzionale:** `llama.cpp` (`llama-completion`, MIT) + modelli Qwen2.5 Instruct GGUF scaricati dall’utente
- **Duelli sperimentali:** XMage `1.4.63-V1`, XMage Nexus `0.7.1`, `Mage.Proxy`, OpenJDK 17
- **Dati e servizi esterni:** Scryfall API, Commander Spellbook API, CardTrader v2 API opzionale

## Windows x64 e test RC

### Requisiti di sistema

- **Sistema operativo:** Windows 10 o Windows 11 (64-bit / x64) con Microsoft Edge WebView2
- **Scansione (opzionale):** Webcam compatibile o scanner piano con driver Windows WIA
- **Rete (opzionale):** Necessaria solo per la sincronizzazione iniziale Scryfall/Spellbook, prezzi aggiornati, CardTrader o download dei modelli AI/ONNX facoltativi

### Come provare le Release Candidate (`0.2.26 RC`)

1. **Esegui prima un backup del database** se hai già ManaTeca installato (`%APPDATA%\com.mtgcollectionmanager.desktop\database\collection.db`).
2. **Usa un profilo isolato o la build Beta** (`collection_beta.db`) per valutare le release candidate.
3. **Verifica il checksum `.sha256`** accanto al pacchetto di installazione prima di avviarlo.
4. **Avviso RC non firmata:** Gli attuali installer RC per Windows **non hanno firma Authenticode**, quindi Windows SmartScreen può mostrare un avviso di app non riconosciuta. Gli aggiornamenti avvengono manualmente eseguendo un installer più recente.

Per prerequisiti di compilazione da sorgenti, comandi di test e dettagli di installazione RC, consulta [docs/BUILD_AND_INSTALL.md](docs/BUILD_AND_INSTALL.md) e [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Roadmap e Changelog

- [CHANGELOG.md](CHANGELOG.md) — Cronologia delle modifiche fino alla `0.2.26 RC`
- [ROADMAP.md](ROADMAP.md) — Stato attuale delle funzionalità, percorsi sperimentali e prossimi obiettivi

## Community e supporto

ManaTeca è e resterà sempre **gratuito al 100%**, senza paywall né accesso anticipato a pagamento.

- **Segnalazione bug e richieste funzionalità:** Apri una segnalazione tramite i template di [GitHub Issues](https://github.com/Manuelsnake/MTG-SCANNER-COLLECTION/issues) e consulta [CONTRIBUTING.md](CONTRIBUTING.md) per inviare pull request.
- **Supporto volontario (Patreon — 3 €/mese, zero paywall):** [patreon.com/cw/ManaTecaScryTell](https://www.patreon.com/cw/ManaTecaScryTell)
- **X (Twitter):** [@ManaTeca2026](https://x.com/ManaTeca2026)
- **Instagram:** [@manatecascytell](https://www.instagram.com/manatecascytell/)
- **YouTube:** [@ManaTeca](https://www.youtube.com/channel/UCGOK2uEp0M35QvYW6EuJlOg)

## Crediti e disclaimer

- **Licenza del codice originale:** Il codice sorgente originale di ManaTeca e le grafiche originali in `src/assets/arcane/` sono distribuiti sotto licenza [Apache 2.0](LICENSE).
- **Motori, modelli e dati di terze parti:** I componenti esterni—tra cui XMage e XMage Nexus (MIT), `llama.cpp` (MIT), OpenJDK 17 (GPLv2 + Classpath Exception), OpenCV e Tesseract (Apache 2.0), Commander Spellbook (MIT), Scryfall e i modelli AI/ONNX opzionali—mantengono le rispettive licenze e condizioni. Consulta [NOTICE](NOTICE) e [docs/CREDITS.md](docs/CREDITS.md) per attribuzioni complete e stato degli asset.

> ManaTeca è un contenuto amatoriale (Fan Content) non ufficiale consentito ai sensi della Fan Content Policy di Wizards of the Coast. Non è approvato né sponsorizzato da Wizards. Parte dei materiali utilizzati sono proprietà di Wizards of the Coast. ©Wizards of the Coast LLC.
>
> *Attribuzioni servizi:* Ricerca carte, metadati e immagini tramite Scryfall. Dati combo tramite Commander Spellbook (MIT). Duelli tramite XMage & XMage Nexus (MIT). Link e prezzi marketplace tramite CardTrader. Il codice originale di ManaTeca è rilasciato sotto licenza Apache 2.0 ed è gratuito al 100%.

Consulta la [Fan Content Policy di Wizards of the Coast](https://company.wizards.com/en/legal/fancontentpolicy).

[Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md) · [Contribuire](CONTRIBUTING.md) · [Build e installazione](docs/BUILD_AND_INSTALL.md) · [Licenza](LICENSE) · [Avvisi](NOTICE)
