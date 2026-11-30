# Credits and asset register / Riconoscimenti e registro risorse

The [Apache 2.0 license](../LICENSE) covers ManaTeca’s original code. Third-party code and materials retain their own terms. The names below acknowledge use without implying endorsement.

La licenza Apache 2.0 copre il codice originale. Codice e materiali di terzi conservano le proprie condizioni. Le attribuzioni non implicano approvazione.

| Component / Componente | Role, version and terms / Ruolo, versione e condizioni |
| --- | --- |
| [XMage](https://github.com/magefree/mage) | Rules engine and card catalog / Motore regolamentare e catalogo, **1.4.63-V1**, MIT for upstream code. |
| [XMage Nexus](https://github.com/Adamychen/xmage-nexus/tree/c1c445e543b56165ead8017d08315fadebb8df70) | Embedded client and local Java proxy / Client integrato e proxy Java locale, **0.7.1** (`c1c445e`), [MIT notice](../src/pages/duels/xmage/nexus/LICENSE.nexus.txt). Third-party embedded graphics are assessed separately. |
| [React and React DOM](https://github.com/facebook/react) | UI / Interfaccia, **19.3.1** in the npm lockfile, MIT. |
| [Tauri](https://github.com/tauri-apps/tauri) | Desktop shell and IPC / Integrazione desktop e IPC, Rust **2.12.5**, JS API **2.12.4**, MIT or Apache 2.0. |
| [Lucide](https://lucide.dev/license) and [idb-keyval](https://github.com/jakearchibald/idb-keyval) | Icons and browser cache / Icone e cache. The embedded bundle retains the [Lucide ISC notice](../src/pages/duels/xmage/nexus/LICENSE.lucide.txt) and [idb-keyval Apache 2.0 notice](../src/pages/duels/xmage/nexus/LICENSE.idb-keyval.txt). |
| [OpenJDK](https://openjdk.org/legal/gplv2+ce.html) | Java **17.0.20.1** for the local server/proxy / Java 17 per server e proxy. GPLv2 with Classpath Exception (`GPLv2+CE`). Packaged runtime preserves `jre/legal/*` notices; upstream source at [openjdk/jdk17u](https://github.com/openjdk/jdk17u). |
| [Scryfall](https://scryfall.com/docs/api) | Card search, printing metadata and image links / Ricerca, metadati e link alle immagini. Card images and Magic symbols are not covered by the application’s license. |
| [Commander Spellbook](https://commanderspellbook.com/) | Combo & synergy lookup API / API di ricerca combo e sinergie. MIT / Open Data ([GitHub](https://github.com/Commander-Spellbook)). |
| [CardTrader](https://www.cardtrader.com/) | Marketplace quotes & cart integration via user-supplied API v2 token / Quotazioni e carrello tramite token API v2 utente. Subject to CardTrader API terms. |
| [Wizards of the Coast](https://company.wizards.com/en/legal/fancontentpolicy) | Magic: The Gathering, card art and symbols / Marchio, illustrazioni e simboli. ManaTeca is unofficial fan content and is neither approved nor endorsed by Wizards. Portions of the materials are property of Wizards of the Coast LLC. |
| [SQLite](https://sqlite.org/copyright.html) and [rusqlite](https://github.com/rusqlite/rusqlite) | Local database / Database locale. SQLite is public domain; rusqlite is MIT. |
| [NSIS](https://nsis.sourceforge.io/License) | Windows installer framework / Framework installer Windows. zlib/libpng license. |
| [llama.cpp](https://github.com/ggml-org/llama.cpp/releases/tag/b12138) and [Qwen](https://huggingface.co/Qwen) | Optional local assistant / Assistente locale facoltativo. `llama.cpp` MIT, LLVM OpenMP Apache 2.0 w/ LLVM Exception; optional Qwen2.5 GGUF downloads carry model-specific notices. |
| [ONNX Runtime](https://onnxruntime.ai/) and [MobileNetV4](https://huggingface.co/onnx-community) | Visual embedding inference / Inferenza embedding visuali. ONNX Runtime MIT; MobileNetV4 ONNX models Apache 2.0; YuNet detector MIT (`YUNET-LICENSE.txt`). |
| [OpenCV](https://opencv.org/license/) and [Tesseract](https://github.com/tesseract-ocr/tesseract) | Recognition worker dependencies / Dipendenze di riconoscimento. Both Apache 2.0; preserve notices from the exact worker binaries and OCR language data before distribution. |

## Publication inventory / Inventario per la pubblicazione

| Path / Percorso | Origin and decision / Origine e decisione |
| --- | --- |
| `public/manateca-icon.png`, `src-tauri/icons/manateca.ico` | Rebrand artwork from a supplied concept and its Windows icon. Keep private pending confirmation of source and redistribution rights. The earlier icon family was already in the public baseline. |
| `public/arenas/{abyss,arcane_city,cemetery,desert,forest,library,sanctuary,temple,void,volcano}.webp` | Local arena illustrations. Author and redistribution terms are not documented per file. Keep private. |
| `src/pages/duels/xmage/nexus/playmats/{astral-ruins,ember-valley,shadow-library,waterfall-grove}.webp` | Project-generated illustrations documented in the [Nexus notes](../src/pages/duels/xmage/README.md). Confirm generation inputs and applicable terms before redistribution. |
| `src/assets/arcane/*.svg`, `src/assets/arcane/{arcane-nebula-panel,bacheca-hero-castle}.webp` | Original vector ornaments (metallic gold 9-slice frames, faceted heart, avatar bezel, zone icons, priority dial compass) and original fantasy citadel/nebula textures created for ManaTeca; covered under project Apache 2.0 terms with zero third-party commercial assets. |
| `src/pages/duels/xmage/nexus/portraits.webp` | Local fantasy portrait atlas. Source and terms for each portrait are unverified. Personal avatar, sleeve and playmat uploads stay local. |
| `src/pages/duels/xmage/nexus/runtime.js`, `runtime.css` in the same directory | Generated Nexus bundle. The build embeds 84 upstream SVG mana symbols and bundles other SVG resources. The upstream code license does not establish rights to Magic symbols or every bundled illustration. Keep both outputs out of public Git pending a reviewed asset-free build. |
| `src-tauri/tests/fixtures/{ocr_detonazione_header.png,ocr_small_ramen_capture.png,zhao_ruthless_admiral_crop.jpg,zhao_ruthless_admiral_crop.png,zhao_ruthless_admiral_crop_crop_001.png}` | Local capture or crop fixtures. Keep them private. The two Zhao originals are compile-time dependencies of specific Rust tests. |
| `public/audio/tracks/{abyss,arcane_city,cemetery,desert,forest,library,sanctuary,temple,void,volcano}.wav` | Project synthesis script. Regenerate locally with `python scripts/generate_fantasy_soundtrack.py` if needed. |
| `public/audio/tracks/{chest_of_adventure.mp3,dungeon_qetzyl.ogg,elf_adventure.ogg,fantasy_orchestral.mp3,vampire_tower.ogg,vampires_piano.mp3}` | Sources identify these works as CC0. [Eldritch Grim](https://opengameart.org/content/chest-of-adventure), [Ragnar Random](https://opengameart.org/content/orchestral-and-world-music-pack), [Joth](https://opengameart.org/content/fantasy-orchestral-theme), [TAD](https://opengameart.org/content/vampires-piano). The downloader records origin. Exact local file identity has not been independently compared to each original. |
| JRE, XMage payload, recognition and assistant binaries | Local package resources. Keep them out of the source snapshot and retain the corresponding notices with any future binary distribution. |

Do not add user scans, invitation codes, profiles or card-image caches to Git. Screenshots showing unreleased brand art or Magic illustrations remain in the review set until cleared.
