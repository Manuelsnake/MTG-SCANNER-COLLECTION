# Build, Test & RC Installation Guide

This guide covers evaluating Windows x64 Release Candidates (`0.2.25 RC`) safely and building/testing **ManaTeca — Scry & Tell** from source.

---

## 1. Installing & Testing Windows x64 Release Candidates

### Requirements

- **OS:** Windows 10 or Windows 11 (x64)
- **WebView2:** Microsoft Edge WebView2 Runtime (the NSIS installer bundles the offline WebView2 bootstrapper)
- **Optional Hardware:** Compatible webcam or flatbed scanner with a Windows WIA driver

### Safe RC Testing Steps

1. **Back up your existing database:** Before installing or upgrading, close ManaTeca and copy `%APPDATA%\com.mtgcollectionmanager.desktop\database\collection.db` to a safe backup location.
   - Beta builds use an isolated database at `%APPDATA%\com.mtgcollectionmanager.desktop.beta\database\collection_beta.db`.
   - NSIS upgrades and uninstalls only modify the application installation directory (`%LOCALAPPDATA%\...`) and preserve `%APPDATA%` user data.
2. **Verify integrity:** Compare the downloaded `.exe` against its companion `.sha256` file:

   ```powershell
   Get-FileHash .\ManaTeca_Scry_and_Tell_0.2.25_RC_x64-setup.exe -Algorithm SHA256
   ```

3. **Unsigned RC notice:** Current RC installers are **not Authenticode-signed**. Windows SmartScreen may display an unrecognized-publisher warning; verify the SHA-256 hash before proceeding.
4. **Manual upgrades:** Auto-update is not enabled. To upgrade, close ManaTeca and run the newer NSIS installer.

---

## 2. Building & Testing from Source (Developers)

### Prerequisites

- **OS:** Windows 10/11 x64 (for full Tauri desktop + WIA scanner + NSIS packaging)
- **Node.js:** `22.x` or newer + `npm`
- **Rust & C++ Build Tools:** Stable Rust toolchain (`rustfmt`, `clippy`) + Visual Studio C++ Build Tools and WebView2 as listed in the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)

### Frontend Checks & Build

From the repository root:

```powershell
npm ci
npx tsc --noEmit
npm run build
```

Run frontend unit tests:

```powershell
node --experimental-strip-types --test tests/assistantHelp.test.mjs
node --experimental-strip-types --test tests/deckFormat.test.mjs
node --experimental-strip-types --test tests/deckExport.test.mjs
```

### Rust Backend Checks & Tests

```powershell
cargo fmt --check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
cargo build --manifest-path src-tauri/Cargo.toml
```

> [!NOTE]
> Live-network tests are marked `#[ignore]` by default so offline `cargo test` runs remain deterministic. Always run tests against temporary/isolated databases, never against a live user `collection.db`.

### Source-Only Checkout Notes & Bundled Runtimes

A clean source checkout intentionally excludes large binaries and unverified/private assets (see [docs/CREDITS.md](CREDITS.md) and [docs/ARCHITECTURE.md](ARCHITECTURE.md)). Full desktop packaging (`tauri.conf.json`) expects locally staged payloads under `src-tauri/bin/`:

- `src-tauri/bin/manateca-worker/` — PyInstaller bundle built from `src-tauri/scripts/detect_cards.py` (Python, OpenCV, Tesseract OCR, ONNX models)
- `src-tauri/bin/manateca-assistant/` — `llama.cpp` runtime (`llama-completion.exe` and DLLs)
- `src-tauri/bin/xmage/runtime-v071.tar.gz` + `.sha256` — OpenJDK 17 + XMage `1.4.63-V1` + `Mage.Proxy` (see `src/pages/duels/xmage/nexus/prepare-package.ps1`)

Once local runtime resources are staged, build a Windows x64 NSIS Release Candidate installer with:

```powershell
npm run installer:windows -- --rc
```

Omit `--rc` for a standard release build. The script (`scripts/build-windows-installer.mjs`) writes the `.exe` and `.sha256` into `Installer/` without overwriting existing artifacts.
