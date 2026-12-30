<div align="center">

<img src="./assets/banner.svg" alt="Luremo — Your calm, fast desktop workspace" width="100%" />

<br />

**One lightweight desktop app for your notes, screenshots, 12 offline media/PDF/dev tools, bookmarks, live PC stats, and a floating Desktop Pill.**

<br />

[![Version](https://img.shields.io/badge/version-0.1.0-2f6bff?style=flat-square&labelColor=161618)](./package.json)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20(source)-22c55e?style=flat-square&labelColor=161618)](#platform-notes)
[![License: MIT](https://img.shields.io/badge/license-MIT-ededed?style=flat-square&labelColor=161618)](./LICENSE)
[![Local First](https://img.shields.io/badge/privacy-local--first-ededed?style=flat-square&labelColor=161618)](#built-for-privacy)

<p>
  <a href="#whats-inside">Features</a> •
  <a href="#desktop-pill">Desktop Pill</a> •
  <a href="#built-in-tools">Tools</a> •
  <a href="#optional-private-backup">Backup &amp; Sync</a> •
  <a href="#personalize-your-space">Personalize</a> •
  <a href="#built-for-privacy">Privacy</a>
</p>

</div>

---

<p align="center">
  <img src="./assets/showcase.svg" alt="Luremo workspace preview with Notes Vault, Quick Search, Screenshots, Bookmarks, Tools, Status Bar, and optional Desktop Pill" width="100%" />
</p>

## Why Luremo?

Instead of juggling a separate note app, screenshot tool, PDF studio, image optimizer, GIF maker, QR studio, API client, audio converter, music mini-player, and system widget, **Luremo** brings your everyday essentials into one calm, fast window.

- **Lightweight & fast** — opens quickly and stays quietly out of your way.
- **Offline by default** — converting images, optimizing PDFs, encrypting files, scanning QR codes, and recording audio happen right on your computer with no uploads.
- **Your files stay yours** — notes are plain `.md` / `.mdx` files saved locally on your PC.
- **Easy to make yours** — pick from **36 themes**, choose border radius presets, add a custom background, rearrange the left menu, and hide anything you don't use.

---

## What's Inside

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>📝 Notes &amp; Quick Scratchpad</h3>
      <p>Keep personal notes, checklists, and ideas organized in folders and tabs — auto-saved as you type.</p>
      <ul>
        <li>Write Markdown &amp; MDX in <strong>Edit</strong>, <strong>Split</strong>, or <strong>Preview</strong> view with <code>[[links]]</code>, templates, and pinning</li>
        <li>Pop any tab out as a floating note window with live cross-window draft sync</li>
        <li>Export notes to <strong>PDF</strong>, <strong>Word (.docx)</strong>, or <strong>Plain Text (.txt)</strong></li>
        <li>Press <code>Ctrl+Shift+Space</code> anywhere for an always-on-top <strong>Quick Scratchpad</strong></li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>📸 Screenshots</h3>
      <p>Capture any area of your screen in seconds and keep it handy.</p>
      <ul>
        <li>Press <code>Ctrl+Alt+S</code> to drag-select a region (full custom overlay with window snapping, magnifier &amp; inline annotation on Windows; native <code>screencapture</code> on macOS)</li>
        <li>Pop-up preview toast to copy, pin on screen, edit, scan QR codes, or save</li>
        <li>Browse, search, favorite, and organize captures in <strong>History</strong></li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🚀 Apps, Bookmarks &amp; Live Stats</h3>
      <p>Keep your favorite apps, sites, and computer health one click away.</p>
      <ul>
        <li><strong>Applications:</strong> browse installed apps with real icons, grid/list views, and pinned favorites</li>
        <li><strong>Bookmarks:</strong> save and pin websites, with auto-fetched titles</li>
        <li><strong>System monitor:</strong> live CPU, GPU, memory, network, disk, and <strong>Top 5</strong> CPU/Memory/GPU apps &amp; processes</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>💻 Terminals &amp; Code Editor</h3>
      <p>When you want power tools, they're ready right inside the same window.</p>
      <ul>
        <li><strong>Terminals:</strong> multi-pane sessions in custom groups, clickable <code>file:line</code> links, local snippets, and IDE / AI CLI launchers</li>
        <li><strong>Code Editor:</strong> open any folder or scratch tab with split panes, project search, symbol outline, and a built-in terminal</li>
      </ul>
    </td>
  </tr>
</table>

---

## Desktop Pill

Turn on **Desktop Pill** in **Settings → Desktop Pill** (or from the tray icon) to keep a sleek floating bar docked wherever you like — beside the taskbar, on a corner, or along any screen edge.

<p align="center">
  <img src="./assets/desktop-pill.svg" alt="Luremo Floating Desktop Pill with 3 UI designs, 6 shapes, ambient animations, live stats, and Now Playing media controls" width="100%" />
</p>

- **Show what matters to you:** clock, CPU, GPU, memory, upload/download speed, storage, uptime, and **Now Playing** (Windows).
- **Make it look right at home:** **3 UI designs** (`Obsidian Instrument`, `Liquid Glass`, `Adaptive Minimal`), **6 shapes** (capsule, rounded, squircle, sharp, chamfer, or split chips), horizontal or vertical layout, 3 sizes, and **7 ambient animations**.
- **More on hover:** browse live PC stats, **Top CPU & RAM apps**, Now Playing media controls & system volume (Windows), and sync status. Launch pinned notes, bookmarks, apps, tools, terminal profiles, and project folders from their cards.
- **Effortless to use:** drag anywhere, lock its position, double-click to open Luremo, or right-click for quick actions.

---

## Built-in Tools

Open **Tools** from the left menu (or drag and drop a file onto the window) for quick, private everyday tasks:

| Tool | What it does |
| :--- | :--- |
| **File Converter** | Batch-convert and resize images between **PNG, JPEG, WebP, BMP, TIFF, GIF, and ICO** offline. |
| **Image Editor** | Crop, rotate, adjust colors, draw arrows/steps, blur or pixelate sensitive info, and add clean frames. |
| **Image Optimizer & EXIF Scrubber** | Quantize PNGs with `oxipng`, hit target KB limits, compare before/after, and strip GPS/EXIF metadata offline. |
| **GIF Studio** | Convert videos (`MP4`, `MOV`, `WebM`, `MKV`), GIFs, or image sequences into optimized GIFs locally. |
| **PDF Studio** | Merge, split, organize, convert images to PDF, export pages to PNG/JPEG/WebP/TXT, sign & watermark, compress, and lock/unlock with AES-256. |
| **Color Studio** | Screen eyedropper (Windows Rust loupe), HEX/RGB/HSL/OKLCH/CMYK & Tailwind converter, WCAG AA/AAA checker, shade scales, and image palette extraction. |
| **Archive Studio & Encryptor** | Inspect & selectively extract `ZIP`/`TAR.GZ` (with Zip-Slip protection), build AES-256 ZIPs, or encrypt files with streaming AES-256-GCM + Argon2id (`.lenc`). |
| **QR Studio** | Create custom single or batch QR codes (URL, Wi-Fi, vCard, Email, SMS, Phone, Text) with logos, or scan from files, clipboard, screen, or camera. |
| **Audio Extractor** | Pull audio from videos (`MP4`, `MOV`, `WebM`, `MKV`) or convert audio to **MP3, M4A, WAV, OGG, or FLAC** with zero FFmpeg install. |
| **Sound Recorder** | Record from your microphone directly to your computer in **WAV, WebM, OGG, or M4A** (codec availability varies by OS WebView). |
| **Local API Client** | Send HTTP/REST requests via Rust with zero CORS friction, local collections/environments, OS-keyring secrets, and cURL import/export. |
| **Dev utilities & Clipboard History** | Format JSON, decode JWT/Base64/URL, convert timestamps, test regex, create UUIDs/SHA-256 hashes, and search in-memory **Clipboard History**. |

---

## Optional Private Backup

<p align="center">
  <img src="./assets/sync-flow.svg" alt="Optional private backup and sync between your computer and your private GitHub repository" width="100%" />
</p>

Want your notes, bookmarks, and preferences backed up or synced between your Windows PC and Mac? Luremo can sync directly to a **private repository on your own GitHub account** — no extra software required.

1. Open **GitHub Sync** in the left menu.
2. Sign in with a **fine-grained GitHub Personal Access Token** scoped to a single private repo with `Contents: Read and write` *(stored safely in Windows Credential Manager or macOS Keychain).*
3. Create a private repository on GitHub and link it with **Connect Existing Repo** *(one-click repo creation requires a classic token with broader permissions and is not recommended).*
4. Set how often to sync automatically. By default, Luremo **asks you first** if the same note changed on two devices. Browse branch history and restore settings from any commit anytime.

> **Note:** GitHub browser sign-in (OAuth Device Flow), AI Usage tracking, and Scheduled Jobs are currently disabled in v0.1.0.

---

## Personalize Your Space

Open **Settings** at the bottom of the left menu to tailor Luremo to your style:

- **36 Built-in Themes:** switch between **22 dark** and **14 light** palettes including Dark, Light, Ocean, Forest, Paper, Nord, Dracula, Rosé Pine, Tokyo Night, Catppuccin, Gruvbox, Kanagawa, Everforest, Matcha Cream, and more.
- **Border Radius & Atmosphere:** pick from **4 border radius presets**, add a custom background image (with fit, opacity, and blur), choose one of **14 ambient light animations**, or adjust overall **window opacity** and **zoom** (`50%–200%`).
- **Your Layout:** reorder or hide items in the left menu, pick your reading font and spacing, configure status bar stats, and choose how the app behaves when closed (keep running in tray, save & close, or close without saving).
- **Updates & OS Integration:** check for new production releases in **Settings → Updates**, enable **Launch at login**, or add **"Open in Luremo"** to the classic Windows Explorer right-click menu.

---

## Built for Privacy

- **Local first:** your notes live as ordinary `.md` / `.mdx` files on your computer.
- **No hidden uploads:** image editing, PDF work, archive encryption, QR generation/scanning, audio extraction, and voice recording run locally on your PC.
- **Sensitive items stay local:** Clipboard History, API Client raw auth fields, and saved terminal snippets never sync to GitHub, and you can skip or mask sensitive copied text automatically.
- **Protected credentials:** GitHub tokens and Local API Client environment secrets stay in **Windows Credential Manager** or **macOS Keychain**.

## Platform Notes

- **Windows:** Prebuilt `.msi` / `.exe` installers are published via GitHub Releases (v0.1.0 installers are currently unsigned, so SmartScreen may show a one-time prompt).
- **macOS:** Build from source while prebuilt `.dmg` installers are prepared. Now Playing, system volume, the custom Screenshot overlay / Last Region hotkey, Color Studio's Rust pixel loupe, native DWM corner rounding, and Explorer context menu integration are currently **Windows-only**.
- **Linux:** Experimental/partial support (keyring Secret Service, WebKitGTK PDF export); screen capture and installed app scanning are not yet implemented.

---

## Learn More

- **[Full Feature Guide](./docs/FEATURES.md)** — a closer look at every tool, screenshot option, Desktop Pill setting, and workspace feature.
- **[Keyboard Shortcuts](./docs/SHORTCUTS.md)** — quick reference for Global shortcuts, Quick Search (`Ctrl+K`), Note Editor, Screenshots, Terminals, and the Code Editor.
- **[Changelog](./CHANGELOG.md)** · **[Security Policy](./SECURITY.md)** · **[MIT License](./LICENSE)**

<details>
<summary><b>For Developers — Running &amp; Building from Source</b></summary>

<br />

Luremo is built with **Tauri v2**, **Rust**, **React 19**, and **TypeScript**.

**Requirements:** [Rust](https://rustup.rs/) (stable; MSVC Build Tools on Windows) and [Bun](https://bun.sh/) (or Node.js).

```powershell
# Install dependencies
bun install

# Start in development mode
bun run tauri dev

# Run frontend tests & build
bun test
bun run build

# Run backend tests
cargo test --manifest-path src-tauri/Cargo.toml

# Build production installer / executable
bun run tauri build
```

</details>

---

<div align="center">

Made with care for calm, fast everyday work.

If you enjoy using Luremo, consider giving it a ⭐ on GitHub!

</div>
