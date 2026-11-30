# GitHub review / Revisione GitHub

Repository: [Manuelsnake/MTG-SCANNER-COLLECTION](https://github.com/Manuelsnake/MTG-SCANNER-COLLECTION). Public baseline inspected: `main` at `ffe990640737c340a975e870f4f455f9669cd57c`.

## Prima della pubblicazione / Before publishing

1. Preparare una nuova istantanea con il commit pubblico come genitore. Le esclusioni applicate soltanto al commit finale lascerebbero raggiungibili le icone e altri file introdotti dai commit precedenti. Conservare i commit di lavoro e il bundle in locale. / Prepare a new snapshot parented to the public baseline. Exclusions in a final commit alone leave earlier assets reachable. Retain the working commits and bundle locally.
2. Escludere gli asset elencati in [Credits](CREDITS.md), i tre bytecode Python in `src-tauri/scripts/__pycache__/` e le risorse compilate. Riutilizzare l’ICO già pubblico o un sostituto autorizzato. Preparare un bundle Nexus con asset verificati e fallback neutri, mantenendo le istruzioni per i file locali facoltativi. / Omit the listed assets, three Python bytecode files and compiled payloads. Use the previously public ICO or an approved replacement. Prepare a Nexus bundle with cleared assets and neutral fallbacks.
3. Sostituire i percorsi Windows nominativi introdotti nello snapshot. Si trovano in `src-tauri/src/recognition/mod.rs`, nei test `ai_model_manager_tests.rs`, `scanner_and_recognition_tests.rs`, `valzer_availability_test.rs` e `white_background_detection_tests.rs` sotto `src-tauri/tests/`, e in `tests/duelMilestone71E2EGameplay.test.mjs`. Le fixture private devono essere configurabili e facoltative per i test pubblici. / Replace hard-coded personal Windows paths and make local fixtures optional for public tests.
4. Riesaminare la storia raggiungibile, ripetere il controllo delle credenziali sul candidato e verificare la ricostruzione da un checkout pulito. / Inspect reachable history, scan the candidate for secrets and verify a clean checkout can be built.

## Proposta di nome / Naming proposal

**ManaTeca — Scry & Tell** è il titolo pubblico proposto. `Manuelsnake/ManaTeca` è un possibile nome futuro, previa verifica di disponibilità. GitHub reindirizza normalmente i link al repository e le operazioni Git dal vecchio indirizzo. GitHub Pages e le chiamate alle Actions ospitate nel repository vanno gestite a parte. / `Manuelsnake/ManaTeca` is a possible future path, subject to availability. Repository links and Git operations normally redirect. GitHub Pages URLs and calls to hosted Actions need separate handling. [GitHub Docs](https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository)
