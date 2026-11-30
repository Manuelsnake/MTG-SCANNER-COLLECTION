# Contributing / Contribuire

Thank you for helping improve **ManaTeca — Scry & Tell**.

## English

1. **Read the Docs First:** Review [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/BUILD_AND_INSTALL.md](docs/BUILD_AND_INSTALL.md), and [docs/CREDITS.md](docs/CREDITS.md).
2. **Keep Changes Focused:** Branch from `main` (or the active release branch) and keep each pull request focused on a single bug fix or feature.
3. **Run Verification Checks:**
   - Frontend: `npm ci`, `npx tsc --noEmit`, `npm run build`, and relevant `node --experimental-strip-types --test tests/*.test.mjs` suites.
   - Rust backend: `cargo fmt --check --manifest-path src-tauri/Cargo.toml`, `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings`, and `cargo test --manifest-path src-tauri/Cargo.toml`.
   - Markdown: ensure documentation passes `markdownlint` rules without broken links.
4. **Protect Privacy & Use Synthetic Data:** Always test using an isolated profile and synthetic data. Remove local user paths, account tokens, database files, room invitations, and personal collection details from bug reports, tests, and screenshots.
5. **Respect Licensing & Asset Boundaries:** Never commit `.env` files, credentials, `.db` files, build outputs, installers, `__pycache__`, or unverified third-party artwork/assets. Document the source and license for any new third-party material and retain upstream license notices.
6. **Open a Pull Request:** Describe the scope, test results, OS/version tested, and any remaining limitations.

---

## Italiano

1. **Leggi prima la documentazione:** Consulta [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/BUILD_AND_INSTALL.md](docs/BUILD_AND_INSTALL.md) e [docs/CREDITS.md](docs/CREDITS.md).
2. **Mantieni le modifiche mirate:** Crea un branch dedicato e limita ogni pull request a una singola correzione o funzionalità.
3. **Esegui le verifiche:**
   - Frontend: `npm ci`, `npx tsc --noEmit`, `npm run build` e i test Node pertinenti (`node --experimental-strip-types --test tests/*.test.mjs`).
   - Backend Rust: `cargo fmt --check --manifest-path src-tauri/Cargo.toml`, `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings` e `cargo test --manifest-path src-tauri/Cargo.toml`.
   - Markdown: assicurati che la documentazione rispetti `markdownlint` e non contenga link interrotti.
4. **Tutela la privacy e usa dati dimostrativi:** Esegui sempre i test con un profilo isolato e dati sintetici. Rimuovi percorsi locali personali, token, database, inviti alle stanze e dati della collezione da segnalazioni, test e schermate.
5. **Rispetta licenze e confini degli asset:** Non inserire in Git file `.env`, credenziali, file `.db`, artefatti di build, installer, `__pycache__` o grafiche di terze parti prive di autorizzazione. Documenta origine e licenza di ogni nuovo materiale esterno e mantieni gli avvisi di licenza originali.
6. **Apri una Pull Request:** Indica perimetro della modifica, esito dei test, sistema operativo/versione provati ed eventuali limiti residui.
