<div align="center">

<img src="./assets/banner.svg" alt="Luremo — Your calm, fast desktop workspace" width="100%" />

<br />

**One lightweight app for your notes, handy everyday tools, live PC stats, a floating Desktop Pill, and private backups.**

<br />

[![Version](https://img.shields.io/badge/version-0.1.0-2f6bff?style=flat-square&labelColor=161618)](./package.json)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS-22c55e?style=flat-square&labelColor=161618)](#make-it-yours)
[![Local First](https://img.shields.io/badge/privacy-local--first-ededed?style=flat-square&labelColor=161618)](#your-privacy-comes-first)

<p>
  <a href="#what-you-can-do">Features</a> •
  <a href="#desktop-pill">Desktop Pill</a> •
  <a href="#built-in-tools">Tools</a> •
  <a href="#optional-github-sync">Cloud Sync</a> •
  <a href="#everyday-shortcuts">Shortcuts</a> •
  <a href="#make-it-yours">Settings</a> •
  <a href="#your-privacy-comes-first">Privacy</a>
</p>

</div>

---

<p align="center">
  <img src="./assets/showcase.svg" alt="Luremo workspace preview with Notes Vault, Top Search Bar, AI Usage readout, Status Bar, and optional Desktop Pill" width="100%" />
</p>

## Why Luremo?

Instead of juggling a heavy note app, a separate converter website, a system monitor widget, and a launcher, **Luremo** puts the things you use every day into one fast, quiet desktop window.

- **Simple and lightweight** — opens quickly and stays out of your way.
- **Your files stay yours** — notes are normal text files saved right on your computer.
- **Private by default** — image and audio conversions happen offline on your device, with no file uploads.
- **Easy to personalize** — pick a color theme, arrange the sidebar, and turn off anything you do not need.

---

## What You Can Do

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>📝 Notes Vault</h3>
      <p>Keep personal notes, checklists, and ideas organized in folders and tabs.</p>
      <ul>
        <li>Auto-saves as you type so you never lose work</li>
        <li>Switch between <strong>Edit</strong>, <strong>Split</strong>, and <strong>Preview</strong> views</li>
        <li>Connect related notes with <code>[[links]]</code></li>
        <li>Search across all notes with <code>Ctrl+Shift+F</code></li>
        <li>Drag a tab outside the window to pop it out as a floating note</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>⚡ Quick Scratchpad</h3>
      <p>Capture a thought without even switching back to Luremo.</p>
      <ul>
        <li>Press <code>Ctrl+Shift+Space</code> from anywhere to open or hide it</li>
        <li>Stays on top while you work (you can pin or unpin it)</li>
        <li>Quick buttons to copy, clean up text, or clear</li>
        <li>Send a scratch note straight into your Notes Vault in one click</li>
        <li>Customize the shortcut in <strong>Settings → Workspace &amp; OS</strong></li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>📊 Live PC Stats &amp; AI Usage</h3>
      <p>Keep an eye on your computer and your AI limits at a glance.</p>
      <ul>
        <li><strong>System monitor:</strong> see CPU, GPU, memory, internet speed, and disk space live</li>
        <li>Pin your favorite stats to the bottom bar (left or right side)</li>
        <li><strong>AI usage:</strong> track limits for Codex, Antigravity, OpenCode Go, Claude, Command Code, OpenAI, and OpenRouter</li>
        <li>Get notified when your usage hits a warning or reset threshold</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🚀 Apps, Workspaces &amp; Schedules</h3>
      <p>Launch the things you open every day from one place.</p>
      <ul>
        <li><strong>Applications:</strong> browse installed apps with icons, search, filter, and pin favorites</li>
        <li><strong>Terminals:</strong> save multi-pane workspaces with clickable links, quick snippets, and project file preview</li>
        <li><strong>Scheduled jobs:</strong> run saved tasks once, daily, or on a repeating timer while Luremo is open (or tucked in the tray)</li>
      </ul>
    </td>
  </tr>
</table>

---

## Desktop Pill

Turn on **Desktop Pill** in **Settings → Desktop Pill** (or from the tray icon) to keep a tiny floating bar near your taskbar.

<p align="center">
  <img src="./assets/desktop-pill.svg" alt="Luremo Floating Desktop Pill with 8 built-in styles: Cosmic, Dark, Light, Sky, Ocean, Sunset, Forest, and App Theme" width="100%" />
</p>

- **Pick what it shows:** clock (12- or 24-hour), local weather (°C or °F, auto-detected or custom city), sound/activity visualizer, CPU, GPU, memory, upload/download speed, storage, uptime, and AI usage.
- **8 built-in styles:** `Cosmic`, `Dark`, `Light`, `Sky`, `Ocean`, `Sunset`, `Forest`, or `App Theme` (follows Luremo's theme).
- **Easy to live with:** drag it anywhere on screen, hover for a detailed view, double-click to open Luremo, or right-click for quick actions.

---

## Built-in Tools

Open **Tools** from the left menu (or drag and drop a file right onto the window) for quick everyday jobs:

| Tool | What it helps you do |
| :--- | :--- |
| **Image Converter** | Convert and resize photos or graphics between **PNG, JPEG, WebP, BMP, TIFF, and GIF** with quality controls — completely offline. |
| **Audio Extractor** | Pull sound out of videos (`MP4`, `MOV`, `WebM`, `MKV`) or convert audio into **MP3, M4A, WAV, OGG, or FLAC**. *(Powered by a built-in pure-Rust audio engine — no FFmpeg install required.)* |
| **Quick Utilities** | Handy text helpers for formatting JSON, checking timestamps, encoding/decoding Base64 or URLs, inspecting JWTs, testing text patterns, and creating UUIDs or checksums. |
| **Clipboard History** | Keep a temporary list of recent items you copied so you can search, pin, and reuse them. Pause recording anytime, and choose to **skip** or **mask** sensitive text automatically. |

---

## Optional GitHub Sync

<p align="center">
  <img src="./assets/sync-flow.svg" alt="Optional private backup and sync between your computer and your private GitHub repository" width="100%" />
</p>

Want your notes and preferences backed up or shared between your Windows PC and Mac? Luremo can sync directly to a **private repository on your own GitHub account** — no extra Git software to install.

1. Open **GitHub Sync** in the left menu.
2. Sign in using a **GitHub Personal Access Token** *(it is stored safely in your computer's built-in password manager — Windows Credential Manager or macOS Keychain).*
3. Create a new private backup in one click, or pick one you already have.
4. Choose how often to sync automatically and what to do if the same note changed on two devices (by default, Luremo **asks you first**).

> **Note:** Browser sign-in for GitHub is temporarily turned off right now, so please use a Personal Access Token to connect.

---

## Everyday Shortcuts

### Quick Search (`Ctrl+K` or `Ctrl+P`)

Press **`Ctrl+K`** anywhere in Luremo to find things fast. You can also type a symbol at the start to narrow your search:

| Type | Jumps to |
| :--- | :--- |
| **`#`** | Search and open your notes |
| **`@`** | Preview a file in your active project folder |
| **`=`** | Open a built-in utility or Clipboard History |
| **`>`** | Run an app command, switch theme, or sync now |
| **`!`** | Run a command inside a saved folder |

### Code Editor

In the main window, press **Ctrl+K** and choose **Open Code Editor** for a standalone scratch tab. Drop a file into the editor or use **Ctrl+O**. To work in a project, choose **Open code editor** on a folder in Terminals.

| In the editor | Action |
| :--- | :--- |
| **Ctrl+N** | Start a scratch tab. You can also right-click selected code and choose **Open Selection in Scratch Tab**. |
| **Ctrl+P** | Reopen a recent file or jump to a project location like `src/main.tsx:87`. |
| **Ctrl+G** | Go to a line in the current document. |
| **Ctrl+F** / **Ctrl+H** | Find text or replace matches in the current document. |
| **Ctrl+S** / **Ctrl+Shift+S** | Save or choose a new filename. |
| **Ctrl+R** / **F5** | Refresh files from disk. Unsaved edits stay intact. Background tabs refresh when you return to them. |
| **Ctrl+W** | Close the tab. The last view of a modified document prompts you to save, discard, or cancel. |

Use **Format JSON** on a selection or the whole document. Changes stay in memory until you save. The editor supports local UTF-8 text up to 4 MiB with consistent LF or CRLF line endings. Unsupported and incomplete previews stay read-only.

### Helpful Keys in the Main Window

| Shortcut | What it does |
| :--- | :--- |
| **`Ctrl+K`** / **`Ctrl+P`** | Open Quick Search |
| **`Ctrl+Shift+Space`** | Show or hide the floating Quick Scratchpad *(works anywhere)* |
| **`Ctrl+N`** | Create a new note |
| **`Ctrl+Shift+F`** | Search text across all notes |
| **`Ctrl+E`** | Switch between Edit, Split, and Preview |
| **`Ctrl+B`** | Show or hide the sidebar |
| **`Ctrl+S`** | Save the current note right now |
| **`Ctrl+Shift+S`** | Sync with GitHub right now |
| **`Ctrl+W`** | Close the current note tab |
| **`Ctrl+=`** / **`Ctrl+-`** / **`Ctrl+0`** | Zoom in, zoom out, or reset size |
| **``Ctrl+` ``** | Jump between Notes Vault and Terminals |

> On macOS, use **`Cmd`** instead of **`Ctrl`**.

---

## Make It Yours

Open **Settings** at the bottom of the left menu to tailor Luremo to your liking:

- **Appearance & Editor:** pick from 5 themes (**Dark**, **Light**, **Ocean**, **Forest**, **Paper**), 4 one-click looks (**Classic**, **Developer**, **Reader**, **Focus**), your preferred font, spacing, reading width, and window zoom (`50%–200%`).
- **Top Toolbar:** show or hide the Home button, your pinned AI usage badge, and the refresh button.
- **Left Menu:** drag items to reorder them or hide the ones you do not use (you can still reach them anytime from `Ctrl+K`).
- **Desktop Pill:** turn it on or off, pick which stats appear, choose a style, or reset its position.
- **Workspace & OS:** see your notes folder, pick your favorite code editor, customize the Scratchpad shortcut, toggle notifications, set Clipboard privacy mode, turn on **Launch at login**, and choose what happens when you close the window (**Close to tray**, **Save & close**, or **Close without saving**).
- **GitHub Sync:** turn auto-sync on/off, pick a sync interval, and choose how conflicts are handled.

---

## Your Privacy Comes First

- **Your notes stay local** on your computer as regular `.md` / `.mdx` files.
- **No hidden uploads** — converting images and extracting audio runs right on your PC.
- **Private items stay private** — Clipboard History and saved terminal snippets never sync to GitHub, and you can tell Luremo to skip or mask sensitive copied text.
- **Passwords stay protected** — any GitHub token or AI provider API key you add is kept inside **Windows Credential Manager** or **macOS Keychain**. You can remove a key anytime.

---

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
bun test tests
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
