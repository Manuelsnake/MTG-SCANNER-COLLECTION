# Architecture / Architettura

- **React and TypeScript** render the desktop views. Vite bundles the frontend. The Decks view uses the shared card image component and Scryfall cache.
- **Tauri and Rust** provide desktop commands and coordinate SQLite, Scryfall and recognition. The Windows acquisition worker uses Python, OpenCV and OCR. Scans enter a review queue before inventory changes.
- **XMage and Nexus** run Commander. A Rust supervisor starts the Java server and Mage.Proxy locally. The embedded React client exchanges game events over WebSocket. The protected LAN tunnel carries game traffic while the collection and local appearance files remain on the computer.

## Development workflow / Flusso di sviluppo

Run `npm ci` and `npm run build` from the repository root after preparing the frontend resources. The frontend build and a Windows debug build with prepared resources passed on the 0.2.12 working snapshot. A full clean-checkout build with the proposed public asset exclusions has not been verified.

1. Use Node.js 22 or newer, npm, Windows x64, WebView2, and the Rust and Visual Studio C++ prerequisites listed by [Tauri](https://v2.tauri.app/start/prerequisites/).
2. See the [Nexus integration notes](../src/pages/duels/xmage/README.md) for the pinned Nexus source, Gateway patch expectations and local client bundle command. The Java proxy/server staging script is `src/pages/duels/xmage/nexus/prepare-package.ps1`. It expects separately prepared Java 17, XMage 1.4.63-V1 and the compatible patched proxy.
3. The desktop packaging config also references locally staged recognition and assistant worker files under `src-tauri/bin`. Keep binary payloads outside Git. The public source preparation needs an explicit recipe for reconstructing those exact binaries before claiming a reproducible installer.
4. For a local check with authorized replacements, restore branding and playmat files at the paths listed in [Credits](CREDITS.md). A neutral replacement for `src-tauri/icons/manateca.ico` must be supplied or the public-only build references must point to an approved ICO. Generate or locally supply the Nexus runtime outputs before frontend compilation. The two private Zhao image fixtures are needed only by their Rust regression cases, but their current `include_bytes!` calls prevent compiling those tests without local files.

Use isolated data for testing. Neither the project documentation nor the publication proposal changes the Tauri identifier, application data paths or SQLite schema.

Per il collaudo usa dati dimostrativi e un profilo isolato. La build frontend e quella Windows di debug sono riuscite con le risorse locali già presenti. Il checkout dei soli sorgenti richiede ancora la preparazione di Nexus, dei worker e delle risorse indicate sopra. Il [piano di pubblicazione](PUBLICATION.md) elenca gli interventi necessari prima di considerarlo ricostruibile.
