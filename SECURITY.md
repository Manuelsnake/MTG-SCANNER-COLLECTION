# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.2.25 RC` (latest) | Yes |
| `< 0.2.25` | No |

## Reporting a Vulnerability

If you discover a security vulnerability in **ManaTeca — Scry & Tell** (for example, in local IPC commands, credential storage, relay handling, or installer packaging), please **do not** open a public issue with exploit details.

Instead, report it privately via GitHub Security Advisories:

- **GitHub Advisories:** `https://github.com/Manuelsnake/MTG-SCANNER-COLLECTION/security/advisories/new`

Please include:

1. A clear description of the issue and potential impact.
2. Steps to reproduce or a minimal proof of concept.
3. Affected version and platform details.

## Privacy & Local Data Notes

- ManaTeca is offline-first: your collection database (`collection.db`), card scans, and optional local AI models stay on your machine.
- CardTrader credentials (when configured) are stored via the Windows Credential Manager rather than plaintext config files.
- Never attach your `collection.db`, `scryfall_cache.db`, or personal scan captures to public bug reports.
