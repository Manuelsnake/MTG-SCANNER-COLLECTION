# Changelog

All notable changes to **ManaTeca — Scry & Tell** are documented in this file.

## 0.2.26 RC — 2026-11-30

### Fixed & Updated (EN)

- **CI & Clean Checkout Compatibility:** Loaded the optional experimental Nexus runtime (`runtime.js` / `runtime.css`) via Vite `import.meta.glob` in `nexusService.ts` so TypeScript and Vite build cleanly in public checkouts without the gitignored bundle.
- **Documentation & Formatting:** Fixed markdownlint checks (`.github/PULL_REQUEST_TEMPLATE.md`, `docs/screenshots/README.md`, `relay/cloudflare/README.it.md`) and applied `cargo fmt` formatting across `src-tauri/`.
- **Assistant & Test Alignment:** Aligned `assistantHelp.ts` Duels copy with `CommanderScreens.tsx` and updated legacy Duelli/Nexus Node tests (`159/159` passing).

### Correzioni e aggiornamenti (IT)

- **Compatibilità CI e checkout puliti:** Caricamento opzionale del runtime sperimentale Nexus (`runtime.js` / `runtime.css`) tramite `import.meta.glob` in `nexusService.ts` per compilare TypeScript e Vite anche senza il bundle ignorato da Git.
- **Documentazione e formattazione:** Risolti i controlli `markdownlint` e applicata la formattazione `cargo fmt` in `src-tauri/`.
- **Allineamento assistente e test:** Allineati i testi Duelli in `assistantHelp.ts` a `CommanderScreens.tsx` e aggiornati i test Node legacy (`159/159` superati).

## 0.2.25 RC — 2026-11-29

### Added & Redesigned (EN)

- **2-Column Deck Workbench & Print Studio:** Compact single-row header, pinned commander, unified toolbar, collapsible 340 px drawer (`Add`, `Analysis`, `Options`), decoupled deck deletion (never deletes inventory records), and A4/Letter playtest PDF generation in Print Studio.
- **Labs — Synergy Grimoire (*Grimorio delle Sinergie*):** Collection, Deck, and Commander analysis modes with 4-tier verification (`documented_combo` via Commander Spellbook, `deterministic_synergy`, mechanical affinity, potential synergy), `mana_needed` and WUBRG filters, collection availability snapshot, and synergy bookmarks.
- **Labs — Commander Forge (*Forgia dei Comandanti*):** 9-step compact guided workflow with 15 strategy archetypes, availability policies, custom/house profiles, and deterministic legality validation.
- **WotC CR 2025 Commander Rules & Brackets 1–5:** Support for Legendary Vehicles and Spacecraft with P/T boxes, Doctor's Companion (`CR 702.124m`) pairing rules, partial-cache multi-commander color identity protection, *Yorion, Sky Nomad* Commander ban (`CR 903.5a`), and Bracket 4 detection (MLD, extra-turn chains, 2-card early infinite combos).
- **ManaTeca Professional UI (M4):** 3-level dark surface system (`#080d16`, `#0f1726`, `#162033`), sapphire primary accent (`#3b6fd8`), brass/gold accents (`#b8965a`, `#e6cc96`), clean typography, and removal of neon glows across main views.
- **Performance & Security:** Batch `deck_cached_cards` optimization (1.76x speedup on 100-card decks), Vite chunk splitting isolating `duels-xmage` (main entrypoint reduced to 85.82 kB), `requestAnimationFrame` throttle in `TableViewport.tsx`, and command/SSRF/URL hardening (`scan_flatbed`, `open_external_url`, Scryfall index sync).
- **Experimental Duels Stabilization:** XMage `1.4.63-V1` DFC/MDFC/Split name normalization (`deckExport.ts`), ETB trigger & `Indestructible`/`Deathtouch` SBA fixes in the Rust rules engine, extended hybrid/Phyrexian/snow mana parsing, and F9/Space prompt protection in Nexus.
- **Packaging:** Windows x64 NSIS Release Candidate (`0.2.25 RC`) with SHA-256 verification.

### Novità e miglioramenti (IT)

- **Banco di lavoro Mazzi a 2 colonne e Print Studio:** Header compatto su una riga, comandante fissato, barra unificata, drawer laterale richiudibile da 340 px (`Aggiungi`, `Analisi`, `Opzioni`), eliminazione mazzi disaccoppiata dall’inventario e generazione PDF playtest A4/Letter con Print Studio.
- **Laboratori — Grimorio delle Sinergie:** Modalità Collezione, Mazzo e Comandante con verifica a 4 livelli (`documented_combo` via Commander Spellbook, `deterministic_synergy`, affinità meccanica, sinergia potenziale), filtri `mana_needed` e WUBRG, disponibilità in collezione e segnalibri.
- **Laboratori — Forgia dei Comandanti:** Flusso guidato in 9 passaggi con 15 archetipi, politiche di disponibilità, profili personalizzati e validazione deterministica della legalità.
- **Regole Commander WotC CR 2025 e Bracket 1–5:** Supporto per Veicoli e Astronavi Leggendarie con forza/costituzione, regole Doctor’s Companion (`CR 702.124m`), protezione identità di colore con cache parziale, ban di *Yorion, Sky Nomad* (`CR 903.5a`) e rilevamento Bracket 4 (MLD, catene di turni extra, combo infinite a 2 carte).
- **ManaTeca Professional UI (M4):** Design system sobrio a 3 livelli di superficie, accenti zaffiro e ottone/oro e rimozione dei glow neon nelle viste principali.
- **Prestazioni e sicurezza:** Ottimizzazione batch `deck_cached_cards` (1,76x più veloce su 100 carte), chunk splitting Vite (`duels-xmage` isolato, entrypoint ridotto a 85,82 kB), throttle `requestAnimationFrame` in `TableViewport.tsx` e hardening di sicurezza (`scan_flatbed`, `open_external_url`, sincronizzazione Scryfall).
- **Stabilizzazione Duelli sperimentali:** Normalizzazione nomi DFC/MDFC/Split per XMage `1.4.63-V1`, correzioni ETB e SBA (`Indestructible`/`Deathtouch`) nel motore Rust, parsing mana ibrido/phyrexiano/neve e blocco F9/Space durante i prompt decisionali in Nexus.
- **Packaging:** Release Candidate NSIS Windows x64 (`0.2.25 RC`) con checksum SHA-256.

## 0.2.12 RC

- **EN:** Commander Duels with the embedded Nexus client. Local testing covered the custom library sleeve in the lobby and battlefield, the live count, and all three zone controls. Responsive Columns view with pile counts and dual-face hover previews in Decks. A Windows x64 NSIS test package was built.
- **IT:** Duelli Commander con client Nexus integrato. Il collaudo locale ha verificato la sleeve personalizzata del grimorio in lobby e in partita, il conteggio e i tre accessi alle zone. Vista Colonne adattiva con conteggi per pila e anteprima doppia faccia al passaggio del mouse nei Mazzi. Completata una build NSIS Windows x64 di test.

## Earlier Milestones / Traguardi precedenti

- **EN:** Local SQLite inventory, physical storage locations, virtual collections, Scryfall search and offline cache, webcam/WIA flatbed/file scanning with shared review queue, wishlists, CardTrader v2 offer lookup, and optional local AI assistant were introduced and expanded across earlier milestones.
- **IT:** Inventario SQLite locale, posizioni fisiche, collezioni virtuali, ricerca Scryfall con cache offline, acquisizione da webcam/scanner WIA/file con coda di revisione condivisa, wishlist, confronto offerte CardTrader v2 e assistente AI locale facoltativo sono stati introdotti e ampliati nelle milestone precedenti.
