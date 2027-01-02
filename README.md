> [!NOTE]
> **This software is currently in beta.** You may run into occasional bugs or changes between releases. Please see the [beta and independent developer notice](#in-beta-built-independently) at the end of this README.

<div align="center">

<img src="./assets/banner.svg" alt="Luremo — Your calm, fast desktop workspace" width="100%" />

<br />

**One fast, local-first desktop app for notes, screenshots, 12 offline tools, live PC stats, and a floating Desktop Pill.**

<br />

[![Status: Beta](https://img.shields.io/badge/status-beta-f59e0b?style=flat-square&labelColor=131317)](#in-beta-built-independently)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20(ARM64)-34d399?style=flat-square&labelColor=131317)](#platforms)
[![License: MIT](https://img.shields.io/badge/license-MIT-e4e4e7?style=flat-square&labelColor=131317)](./LICENSE)
[![Local First](https://img.shields.io/badge/privacy-local--first-e4e4e7?style=flat-square&labelColor=131317)](#privacy)

<p>
  <a href="#features">Features</a> ·
  <a href="#desktop-pill">Desktop Pill</a> ·
  <a href="#built-in-tools">Tools</a> ·
  <a href="#private-sync">Sync</a> ·
  <a href="#platforms">Platforms</a> ·
  <a href="./docs/FEATURES.md">Docs</a>
</p>

</div>

---

<p align="center">
  <img src="./assets/showcase.svg" alt="Luremo desktop workspace preview" width="100%" />
</p>

## Features

| | |
| :--- | :--- |
| **Notes & Scratchpad** | Local `.md` / `.mdx` notes with Edit/Split/Preview, `[[links]]`, templates, detached floating windows, and **PDF / DOCX / TXT** export. Press `Ctrl+Shift+Space` anywhere for the Quick Scratchpad. |
| **Screenshots & Recording** | Press `Ctrl+Alt+S` to capture a region *(window snap, magnifier & annotations on Windows; native `screencapture` on macOS)*, or `Ctrl+Alt+R` to record a silent MP4, WebM, or GIF clip. Copy, pin on screen, edit, scan QR, or browse searchable history & recordings. |
| **Apps, Bookmarks & Monitor** | Launch installed apps and pinned websites with auto-fetched titles, track live CPU, GPU, RAM, network, disk, and Top 5 apps/processes, and inspect listening TCP/UDP ports with **Ports Inspector**. |
| **Terminals, Git & Code Editor** | Multi-pane terminals with nested directory **subgroups**, bulk folder import, clickable `file:line` links, and IDE/AI CLI launchers — plus an integrated **Git panel / detached Git window** (side-by-side diff, hunk/line staging, history, branches, stashes) and a built-in Code Editor with split panes, search, outline, and integrated terminal. |

---

## Desktop Pill

An optional floating bar you can dock anywhere — toggle it from **Settings → Desktop Pill** or the tray icon.

<p align="center">
  <img src="./assets/desktop-pill.svg" alt="Luremo Floating Desktop Pill designs and shapes" width="100%" />
</p>

- **3 UI designs & 6 shapes:** `Obsidian Instrument`, `Liquid Glass`, and `Adaptive Minimal` in capsule, rounded, squircle, sharp, chamfer, or split chips.
- **Live stats & hover cards:** clock, CPU, GPU, RAM, network, storage, uptime, **Now Playing** *(Windows)*, Top CPU/RAM apps, and quick launchers for pinned items.
- **Flexible layout:** horizontal or vertical, 9 dock presets, 7 ambient animations, draggable and lockable.

---

## Built-in Tools

All **12** tools run offline on your machine with zero file uploads.

| Tool | What it does |
| :--- | :--- |
| **File Converter** | Batch-convert & resize PNG, JPEG, WebP, BMP, TIFF, GIF, and ICO. |
| **Image Editor** | Crop, annotate, draw arrows/steps, blur/pixelate, and add frames. |
| **Image Optimizer** | Compress PNG/JPEG/WebP, hit target KB limits, and scrub EXIF/GPS. |
| **GIF Studio** | Convert videos, GIFs, or image sequences into optimized GIFs. |
| **PDF Studio** | Merge, split, organize, export, sign/watermark, compress, and AES-256 lock. |
| **Color Studio** | Screen eyedropper *(Windows loupe)*, OKLCH/Tailwind, WCAG contrast & palettes. |
| **Archive & Encryptor** | Inspect/extract `ZIP`/`TAR.GZ` safely, or encrypt files with AES-256-GCM (`.lenc`). |
| **QR Studio** | Create custom/batch QR codes with logos, or scan from file, screen, or camera. |
| **Audio Extractor** | Pull audio from video or convert to MP3, M4A, WAV, OGG, or FLAC (no FFmpeg). |
| **Sound Recorder** | Record mic audio locally to WAV, WebM, OGG, or M4A *(OS codec dependent)*. |
| **Local API Client** | Zero-CORS Rust REST client with local collections, keyring secrets & cURL. |
| **Dev Utilities** | JSON, JWT, Base64, URL, timestamps, regex, UUID/SHA-256 & Clipboard History. |

---

## Private Sync

Optionally back up and sync notes, bookmarks, terminal profiles, and per-OS preferences to a **private repository on your own GitHub account**.

<p align="center">
  <img src="./assets/sync-flow.svg" alt="Optional private GitHub Sync flow" width="100%" />
</p>

1. Open **GitHub Sync** and sign in with a **fine-grained Personal Access Token** (`Contents: Read and write`).
2. Link a private repo via **Connect Existing Repo** — tokens stay in **Windows Credential Manager** or **macOS Keychain**.
3. Conflicts default to **Ask first**, with full branch/commit history restore.

> **Note:** GitHub OAuth sign-in, AI Usage tracking, and Scheduled Jobs are currently disabled.

---

## Customize & Privacy

- **Make it yours:** **36 themes** (22 dark, 14 light), 4 border radius presets, custom backgrounds, 14 ambient light animations, adjustable opacity & zoom (`50%–200%`), customizable sidebar, and Windows Explorer context menu / launch at login.
- **Private by default:** notes are plain `.md` / `.mdx` files on disk, media/PDF/encryption tools never upload data, and Clipboard History, terminal snippets, and raw API auth fields never sync.

## Platforms

- **Windows:** Prebuilt x64 `.msi` / `.exe` installers via GitHub Releases *(currently unsigned — SmartScreen may prompt once)*.
- **macOS:** Prebuilt Apple Silicon (`.dmg`) installers via GitHub Releases, or build from source on Intel Macs *(Now Playing, system volume, custom screenshot overlay, Rust pixel loupe, and Explorer menu are Windows-only)*.
- **Linux:** Experimental/partial support *(capture and app scanning not yet implemented)*.

---

## Docs & Source

- **[Feature Guide](./docs/FEATURES.md)** · **[Keyboard Shortcuts](./docs/SHORTCUTS.md)** · **[Changelog](./CHANGELOG.md)** · **[Security](./SECURITY.md)** · **[MIT License](./LICENSE)**

<details>
<summary><b>Build from source</b></summary>

<br />

Requires [Rust](https://rustup.rs/) (stable; MSVC Build Tools on Windows) and [Bun](https://bun.sh/) (or Node.js).

```powershell
bun install
bun run tauri dev          # Run in development
bun test && bun run build  # Frontend checks
cargo test --manifest-path src-tauri/Cargo.toml
bun run tauri build        # Production build
```

</details>

---

## In beta, built independently

Thank you for trying Luremo early. Sorry for any rough edges or slower responses you run into along the way.

- **Beta software:** Luremo is currently in beta and still actively evolving. You may encounter occasional bugs, unfinished corners, or changes between releases. I am sorry for any inconvenience this causes, and please keep backups of important files while using early builds.
- **Solo independent developer:** This software is currently built and maintained by one independent developer. Because of that, updates, new features, and bug fixes will take relatively longer to arrive. I am sorry for the wait when you report a problem or request a change, and I truly appreciate your patience.

If you run into a bug or want to share feedback, please [report an issue on GitHub](https://github.com/r48n34/Luremo/issues).
