# ManaTeca — Scry & Tell

![Windows x64](https://img.shields.io/badge/Windows-x64-263e62) ![Version 0.2.26 RC](https://img.shields.io/badge/version-0.2.26_RC-554783) [![Apache 2.0](https://img.shields.io/badge/original_code-Apache_2.0-263e62)](LICENSE)

**English** · [Italiano](README.it.md)

![ManaTeca — Biblioteca Arcana](docs/assets/bacheca-hero-castle.webp)

**Your collection. Your decks. Your grimoire.**

ManaTeca is a 100% free, offline-first desktop application for Windows x64 built for *Magic: The Gathering* players and collectors—especially Commander (EDH) players managing large physical collections. ManaTeca's original application code is open source under the [Apache License 2.0](LICENSE), and your collection stays locally on your machine in SQLite.

[Story & Motivation](#story--motivation) · [Core Features](#core-features) · [Experimental Features](#experimental-features) · [Tech Stack](#tech-stack) · [Windows x64 & RC Testing](#windows-x64--rc-testing) · [Community & Support](#community--support) · [Credits & Disclaimers](#credits--disclaimers)

## Story & Motivation

ManaTeca grew out of a practical problem familiar to every long-time Commander player: building a new 100-card deck when your cards are spread across binders, boxes, and existing decks. Finding *where* a card lives physically, checking *which printing* you own, and knowing whether a copy is actually available—without dismantling another deck or re-typing lists across separate scanners, spreadsheets, and web tools—should happen in one private, offline-first workspace.

ManaTeca connects the physical card (scanning and storage) directly to collection management, Commander deck building, synergy discovery, and optional local AI assistance, with zero paywalls and zero forced cloud accounts.

## Core Features

| Area | What ManaTeca Does |
| --- | --- |
| **Scanner & Review Queue** | Capture cards via webcam, image file import, or Windows WIA flatbed scanners. Multi-card cropping, ROI calibration, OCR, and optional MobileNetV4 ONNX artwork matching feed into a shared human-in-the-loop review queue before committing anything to your inventory. |
| **Local SQLite Inventory & Storage** | Track exact printings, 18 languages, conditions, finishes (foil/non-foil), quantities, loans/availability, and cached EUR/USD estimates. Map cards to physical boxes, binders, and unassigned slots with bulk moves and atomic CSV/TXT import & export. |
| **Virtual Collections & Wishlists** | Organize cards into many-to-many virtual collections (binders, trade lists, cubes, deck pools) without duplicating physical records. Maintain multiple wishlists and optionally compare CardTrader v2 offers (credentials stored in Windows Credential Manager). |
| **2-Column Deck Workbench & Print Studio** | Build decks in a compact 2-column workbench with a pinned commander, unified toolbar, and collapsible 340 px drawer (`Add`, `Analysis`, `Options`). Switch between Grid, Columns (with dual-face hover preview), and List views, compare owned vs. missing copies, delete decks without touching inventory, import/export TXT & CSV, and generate A4/Letter playtest PDFs in Print Studio. |
| **Synergy Grimoire (*Grimorio delle Sinergie*)** | Analyze your Collection, a Deck, or a Commander inside **Labs** (*Laboratori*) with a 4-tier verification system (`documented_combo` via Commander Spellbook, `deterministic_synergy`, mechanical affinity, and potential synergy), `mana_needed` and WUBRG filters, collection availability snapshots, and bookmarks. |
| **Commander Forge (*Forgia dei Comandanti*)** | A 9-step guided workflow supporting 15 strategy archetypes, owned-only or allow-missing availability policies, custom/house profiles, and deterministic legality validation, with direct handoff to Grimoire, Decks, or Wishlist. |
| **CR 2025 Rules & Brackets 1–5** | Deterministic Commander validation covering Legendary Creatures, Legendary Vehicles & Spacecraft with P/T boxes (WotC CR 2025), Partner & Doctor's Companion (CR 702.124m), Color Identity, Companion rules (including the *Yorion, Sky Nomad* ban under CR 903.5a), and explainable advisory Commander Bracket classification (1–5). |
| **Optional Local AI Assistant** | Bilingual (English/Italian) in-app help, local/Scryfall card search, and optional offline LLM inference via `llama.cpp` with downloadable Qwen2.5 Instruct GGUF models and hardware/RAM/Vulkan detection. |

> [!NOTE]
> Initial Scryfall index/image downloads, fresh market prices, live Commander Spellbook queries, CardTrader sync, and optional AI/ONNX model downloads require internet access. Previously cached card data, images, and combo tables work offline.

## Experimental Features

The following modules are **Experimental / In Development** and are clearly separated from the core collection and deck-building workflow:

- **Duels (XMage / XMage Nexus) — Experimental:** Embeds XMage `1.4.63-V1` (Java 17) and XMage Nexus `0.7.1` alongside a Rust semantic rules engine for 4-seat local Commander games against bots, stack/priority management, combat, and **Verify for Duels** deck checks. Same-PC LAN smoke testing has passed, while separate-PC LAN and cross-network VPN play remain unconfirmed. Internet play requires a private VPN between participants; ManaTeca provides no public relay. Legacy `manateca://` room invitations are incompatible with current builds.
- **Multiverse (*Multiverso*) — In Development:** An experimental scenario/analysis prototype currently kept outside the main Labs navigation.

## Tech Stack

- **Desktop Shell & IPC:** Tauri 2 (`2.12.x`), Microsoft Edge WebView2 (Windows x64), NSIS installer
- **Frontend:** React 19, TypeScript 5.7, Vite 6, Tailwind CSS v4, Lucide React
- **Backend & Storage:** Rust (2021 edition), Tokio, Serde, Reqwest (`rustls`), embedded SQLite (`rusqlite` with WAL & migrations)
- **Scanning & Recognition:** Python worker, OpenCV, Tesseract OCR, Windows WIA, optional MobileNetV4 ONNX & YuNet
- **Optional Local AI:** `llama.cpp` (`llama-completion`, MIT) + user-downloaded Qwen2.5 Instruct GGUF models
- **Experimental Duels:** XMage `1.4.63-V1`, XMage Nexus `0.7.1`, `Mage.Proxy`, OpenJDK 17
- **External Data & Services:** Scryfall API, Commander Spellbook API, optional CardTrader v2 API

## Windows x64 & RC Testing

### System Requirements

- **OS:** Windows 10 or Windows 11 (64-bit / x64) with Microsoft Edge WebView2
- **Scanning (optional):** Compatible webcam or flatbed scanner with a Windows WIA driver
- **Network (optional):** Required only for initial Scryfall/Spellbook sync, live prices, CardTrader, or downloading optional AI/ONNX models

### Evaluating Release Candidates (`0.2.26 RC`)

1. **Back up your database first** if you already have a ManaTeca installation (`%APPDATA%\com.mtgcollectionmanager.desktop\database\collection.db`).
2. **Use an isolated profile or Beta build** (`collection_beta.db`) when testing release candidates.
3. **Verify the `.sha256` checksum** alongside any installer package before running it.
4. **Unsigned RC notice:** Current RC Windows installers are **not Authenticode-signed**, so Windows SmartScreen may display an unrecognized-app warning. Upgrades are performed manually by running a newer installer.

For full source build prerequisites, test commands, and RC installation details, see [docs/BUILD_AND_INSTALL.md](docs/BUILD_AND_INSTALL.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Roadmap & Changelog

- [CHANGELOG.md](CHANGELOG.md) — Release history up to `0.2.26 RC`
- [ROADMAP.md](ROADMAP.md) — Current feature status, experimental tracks, and upcoming milestones

## Community & Support

ManaTeca is and will always remain **100% free** with zero paywalls and no paid early access.

- **Bug Reports & Feature Requests:** Open an issue using our [GitHub Issues](https://github.com/Manuelsnake/MTG-SCANNER-COLLECTION/issues) templates, and check [CONTRIBUTING.md](CONTRIBUTING.md) if you want to submit a pull request.
- **Voluntary Support (Patreon — €3/month, zero paywalls):** [patreon.com/cw/ManaTecaScryTell](https://www.patreon.com/cw/ManaTecaScryTell)
- **X (Twitter):** [@ManaTeca2026](https://x.com/ManaTeca2026)
- **Instagram:** [@manatecascytell](https://www.instagram.com/manatecascytell/)
- **YouTube:** [@ManaTeca](https://www.youtube.com/channel/UCGOK2uEp0M35QvYW6EuJlOg)

## Credits & Disclaimers

- **Original Code License:** ManaTeca's original source code and original `src/assets/arcane/` artwork are licensed under the [Apache License 2.0](LICENSE).
- **Third-Party Engines, Models & Data:** Third-party components—including XMage & XMage Nexus (MIT), `llama.cpp` (MIT), OpenJDK 17 (GPLv2 + Classpath Exception), OpenCV & Tesseract (Apache 2.0), Commander Spellbook (MIT), Scryfall, and optional downloaded AI/ONNX models—retain their own licenses and terms. See [NOTICE](NOTICE) and [docs/CREDITS.md](docs/CREDITS.md) for full attributions and asset status.

> ManaTeca is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
>
> *Additional Service Attributions:* Card search, metadata, and images powered by Scryfall. Combo data powered by Commander Spellbook (MIT). Duels powered by XMage & XMage Nexus (MIT). Marketplace links/pricing via CardTrader. ManaTeca's original code is licensed under Apache 2.0 and is 100% free.

See [Wizards of the Coast Fan Content Policy](https://company.wizards.com/en/legal/fancontentpolicy).

[Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [Build & Install](docs/BUILD_AND_INSTALL.md) · [License](LICENSE) · [Notices](NOTICE)
