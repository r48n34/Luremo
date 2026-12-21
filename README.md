<div align="center">

<img src="./assets/banner.svg" alt="Dev-RBox — Fast, lightweight Rust + Tauri v2 desktop workspace" width="100%" />

<br />

**A fast, lightweight, keyboard-first desktop cockpit for Markdown/MDX notes, terminal workspaces, a floating Desktop Pill, AI usage tracking, and zero-CLI GitHub Sync.**

<br />

[![Version](https://img.shields.io/badge/version-0.1.0-2f6bff?style=flat-square&labelColor=161618)](./package.json)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri&logoColor=white&labelColor=161618)](https://v2.tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-2021-CE422B?style=flat-square&logo=rust&logoColor=white&labelColor=161618)](https://www.rust-lang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black&labelColor=161618)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white&labelColor=161618)](https://www.typescriptlang.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS-22c55e?style=flat-square&labelColor=161618)](#-development)
[![Bundle](https://img.shields.io/badge/entry%20bundle-~87%20kB%20gzip-ededed?style=flat-square&labelColor=161618)](#-development)

<p>
  <a href="#-highlights">Highlights</a> •
  <a href="#-desktop-pill">Desktop Pill</a> •
  <a href="#-keyboard-shortcuts">Shortcuts</a> •
  <a href="#-desktop-tools">Desktop Tools</a> •
  <a href="#-github-sync-no-git-cli">GitHub Sync</a> •
  <a href="#-architecture">Architecture</a> •
  <a href="#-development">Development</a> •
  <a href="#-roadmap">Roadmap</a>
</p>

</div>

---

<p align="center">
  <img src="./assets/showcase.svg" alt="Dev-RBox Affect UI Workspace Preview" width="100%" />
</p>

## ⚡ Why Dev-RBox?

Most developer knowledge tools are either **heavy Electron apps** that take seconds to open, or **cloud-locked SaaS** that bury your notes behind proprietary formats. **Dev-RBox** takes the opposite route:

- **Local-first plain Markdown & MDX** — your notes stay as real `.md` and `.mdx` files you own forever.
- **Native speed & lean footprint** — powered by **Rust + Tauri v2** (WebView2 on Windows) with code-split lazy loading (`~87 kB` gzipped entry bundle; heavy views like terminals load on demand), optional **Launch at Login**, and **Minimize to System Tray**.
- **Built for daily dev workflows** — jump between notes, multi-pane terminals, IDEs, desktop apps, scheduled scripts, AI quotas, and live system stats from one calm window.
- **Tailorable Affect UI aesthetic** — five palettes, four quick presets, reorderable navigation ribbon, customizable top toolbar, and window zoom (`50%–200%`).

---

## ✨ Highlights

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>📝 Notes Vault (Markdown &amp; MDX)</h3>
      <ul>
        <li>Plain <code>.md</code> and <code>.mdx</code> files stored locally in nested folders</li>
        <li>Multi-tab workspace with auto-save and <code>[[WikiLinks]]</code></li>
        <li><strong>Edit</strong>, <strong>Split</strong> (resizable), and <strong>Preview</strong> modes with sanitized rendering via <code>marked</code> + <code>DOMPurify</code></li>
        <li>Quick insert menu for Markdown, tables, code blocks, and MDX blocks (<code>&lt;Callout&gt;</code>, <code>&lt;Details&gt;</code>, <code>&lt;Badge /&gt;</code>, YAML frontmatter)</li>
        <li><strong>Full-text vault search</strong> (<code>Ctrl+Shift+F</code>) with case sensitivity, folder/file scope filters, live unsaved-tab matches, and line jump</li>
        <li><strong>Drag-and-drop</strong> to move notes in the tree, or drag outside the window to detach into a standalone floating note window</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>⌨️ Quick Command &amp; Projects</h3>
      <ul>
        <li>Instant fuzzy launcher with <code>Ctrl+K</code> / <code>Ctrl+P</code></li>
        <li>Scopes for notes (<code>#</code>), commands (<code>&gt;</code>), and shell execution in a selected project (<code>!</code>)</li>
        <li>Create notes directly from your search query</li>
        <li>Project roots sidebar with pinning, drag-to-reorder, Explorer reveal, external terminal, and detected/custom IDE launching</li>
        <li>Launch pinned apps, terminal profiles, and scheduled jobs in seconds</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>💊 Floating Desktop Pill</h3>
      <ul>
        <li>Optional always-on-top mini bar toggled from Settings or the system tray</li>
        <li>Draggable with saved position and one-click reset</li>
        <li>Pick what shows: clock (12/24h), live weather (Open-Meteo, °C/°F), visualizer, CPU, GPU, RAM, network ↑/↓, storage, uptime, and AI usage</li>
        <li><strong>8 visual styles</strong>: <code>Cosmic</code>, <code>Dark</code>, <code>Light</code>, <code>Sky</code>, <code>Ocean</code>, <code>Sunset</code>, <code>Forest</code>, and <code>Theme</code></li>
        <li>Hover detail panel with automatic above/below screen placement</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🔄 Pure-Rust GitHub Sync</h3>
      <ul>
        <li>3-way sync engine for notes, app settings, and terminal profiles — <strong>no Git CLI required</strong></li>
        <li>Connect with a <strong>Personal Access Token</strong> stored in <strong>Windows Credential Manager / macOS Keychain</strong></li>
        <li>1-click private repository creation or connect an existing repo</li>
        <li>Auto-sync on launch, configurable interval, and conflict strategy (<code>ask</code>, <code>preferLocal</code>, <code>preferRemote</code>)</li>
        <li>Live sync step trails, 1-click conflict resolution modal, and branch/commit history with settings preview</li>
      </ul>
    </td>
  </tr>
</table>

---

## 💊 Desktop Pill

Enable **Show Desktop Pill** in **Settings → Desktop Pill** or from the system tray menu for glanceable stats without switching windows:

- **Live readouts:** Clock (12/24h), weather (auto-located or custom city via [Open-Meteo](https://open-meteo.com/), °C/°F), CPU, busiest Windows GPU engine, memory, network ↑/↓, storage, uptime, and your active top-bar **AI usage** summary.
- **Visualizer:** Reacts to live **system audio** (Windows loopback capture) or switches to an **activity pulse** mode.
- **Styles & placement:** Choose from 8 styles (`Cosmic`, `Dark`, `Light`, `Sky`, `Ocean`, `Sunset`, `Forest`, `Theme`). Drag anywhere on screen; the hover panel automatically opens above or below based on available space.

---

## ⌨️ Keyboard Shortcuts

### Quick Command Prefixes

Hit **`Ctrl+K`** or **`Ctrl+P`** anywhere in the workspace to jump without touching your mouse.

| Prefix / Key | Action |
| :--- | :--- |
| **`#`** | Fuzzy search and open notes in your vault |
| **`>`** | Run workspace commands, theme switches, and GitHub sync actions |
| **`!`** | Run a shell command in a chosen project directory (e.g. `!bun test`) |
| **`Enter`** | Open the selected note, run the command, or launch in the selected project |

### Global & Editor Shortcuts

| Shortcut | Scope | Action |
| :--- | :--- | :--- |
| **`Ctrl+K`** / **`Ctrl+P`** | Global | Open or close Quick Command palette |
| **``Ctrl+` ``** | Global | Toggle between Notes Vault and Terminals |
| **`Ctrl+B`** | Notes / Terminals | Toggle the active sidebar |
| **`Ctrl+Shift+F`** | Global | Open full-text search across the vault |
| **`Ctrl+N`** | Global | Create a new note |
| **`Ctrl+E`** | Global | Cycle editor mode (Edit / Split / Preview) |
| **`Ctrl+S`** | Global | Flush/save the active note |
| **`Ctrl+Shift+S`** | Global | Run GitHub Sync now |
| **`Ctrl+W`** | Notes | Close the active note tab |
| **`Ctrl+=`** / **`Ctrl+-`** / **`Ctrl+0`** | Global | Zoom in, zoom out, or reset zoom (`50%–200%`) |
| **`Ctrl+F`** | Editor | Literal find and replace in the active note |
| **`Ctrl+I`** | Editor | Toggle italics (`*text*`) |
| **`Ctrl+Shift+X`** | Editor | Toggle strikethrough (`~~text~~`) |
| **`Ctrl+Shift+H`** | Editor | Toggle highlight (`==text==`) |
| **`Ctrl+Shift+K`** | Editor | Wrap selection in a fenced code block |
| **`Ctrl+Enter`** | Editor | Toggle Markdown task checkbox |

> On macOS, `Cmd` works in place of `Ctrl` for these shortcuts.

---

## 🧰 Desktop Tools

- **Applications** lists Windows Start menu shortcuts with cached 64 px extracted app icons. Browse in **grouped folder** or **grid** views, filter by folder or starting letter, search, pin favorites, or browse to add any `.exe`, `.lnk`, `.appref-ms`, or `.app`. Launch pinned apps from this view or Quick Command.
- **Terminals & Projects** pairs a pinnable, drag-reorderable project sidebar (open in Explorer, external terminal, or detected/custom IDEs) with named terminal profiles of up to four panes. Each pane supports its own shell, working directory, icon, color, environment variables, and ordered command steps (`run` or `type`) with optional delays and sequential/continue execution modes. Toggle between split and tab views without restarting shells, and optionally require confirmation before running profiles. Terminal profiles are also included in GitHub Sync (`settings/terminal-profiles.json`).
- **Scheduled jobs** runs scripts once, daily at local time, or at a minute interval. Keep the app open or enable minimize to tray. If a trigger was missed, one run starts on reopening; overlapping runs are skipped. Open **Output** to inspect the latest session (closing the app ends the session).
- **System monitor** samples CPU, RAM, network transfer rates, disk space, and the busiest Windows GPU engine every two seconds (can be paused when needed). Choose which metrics appear on the page and in the status bar, and dock the status bar readout on the **left** or **right**.
- **Settings** is organized into **Appearance & Editor**, **Top Toolbar**, **Left Menu**, **Desktop Pill**, **Workspace & OS**, and **GitHub Sync** — featuring five palettes (`dark`, `light`, `ocean`, `forest`, `paper`), four presets (`Classic`, `Developer`, `Reader`, `Focus`), editor fonts, line spacing, reading width, density, custom IDE entries, reorderable/toggleable navigation menu, configurable Home target, **Launch at login (Autostart)**, and **Close behavior** (`tray`, `saveAndClose`, `closeWithoutSaving`).

Shortcuts, profiles, job commands, and UI preferences stay in the local webview profile (with terminal profiles additionally persisted for optional GitHub Sync). Treat command text as plain text and keep secrets out of it. Only run commands and shortcuts you trust.

### AI usage

Open **AI usage** and choose **Check** for a signed-in [Codex CLI](https://learn.chatgpt.com/docs/app-server) or [Antigravity CLI](https://antigravity.google/docs/cli/commands/usage/). Both commands must be on the application `PATH` for their respective cards. CLI quota and API usage are separate.

**Connect** accepts an [OpenCode Go key](https://opencode.ai/docs/console/go/), [Command Code key](https://commandcode.ai/docs/provider), [OpenRouter key](https://openrouter.ai/docs/api/reference/limits), [OpenAI organization admin key](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/completions/), or [Anthropic admin key](https://platform.claude.com/cookbook/observability-usage-cost-api). The Command Code adapter uses its [alpha summary endpoint](https://pkg.go.dev/github.com/janekbaraniewski/openusage%40v0.26.1/internal/providers/command_code), which may change.

- API keys are stored in the OS credential store on Windows and macOS and sent only to the selected provider when checking usage. Select **Key → Remove key** to disconnect.
- Toggle which providers and metric fields (`tokens`, `cost`, `quota %`, `requests`, `reset time`) are visible, and pin any provider to the **Top Toolbar** (automatically mirrored to the **Desktop Pill** when enabled).

---

## 🔄 GitHub Sync (No Git CLI)

<p align="center">
  <img src="./assets/sync-flow.svg" alt="Pure-Rust 3-Way GitHub Sync Architecture" width="100%" />
</p>

Dev-RBox includes a built-in **pure-Rust** sync engine (`reqwest` + `rustls` + `sha2` + `keyring`) that talks directly to the GitHub API — syncing your Markdown/MDX notes, app settings (`settings/app-settings.json`), and terminal profiles (`settings/terminal-profiles.json`) without requiring Git on your machine.

- **Auto-sync & conflict control:** Enable auto-sync on app launch and/or on a custom interval, and choose a default conflict strategy (`ask`, `preferLocal`, or `preferRemote`).
- **Branch & Commit History:** Browse branches, inspect recent commits, preview the settings snapshot stored at a commit, and push local settings on demand.

<details>
<summary><b>Connecting to GitHub (Token Sign-In &amp; OAuth Status)</b></summary>

<br />

1. Open the **Sync** panel and connect using a **GitHub Personal Access Token** (stored securely in Windows Credential Manager / macOS Keychain).
2. Create a new private sync repository in one click or select an existing repository and branch.
3. **Note on Browser Device Flow OAuth:** Device Flow OAuth support exists in the codebase but is currently **temporarily disabled** (`GITHUB_BROWSER_SIGN_IN_ENABLED = false`). Use a Personal Access Token until browser sign-in is re-enabled.

</details>

---

## 🏗 Architecture

```text
dev-rbox/
├── assets/                          # README banners & visual diagrams
├── src/                             # React 19 + TypeScript + Vite frontend
│   ├── components/
│   │   ├── CommandPalette/          # Ctrl+K / Ctrl+P fuzzy launcher (#, >, !)
│   │   ├── Layout/                  # Top bar, activity ribbon, status bar & exit modal
│   │   ├── Notes/                   # Tree, full-text search, tabs, MDX editor, context menu & detached window
│   │   ├── Pill/                    # Floating always-on-top Desktop Pill window
│   │   ├── Settings/                # Appearance, toolbar, menu, pill, OS/IDE & sync settings
│   │   ├── Sync/                    # Sync panel, branch/commit history & conflict resolver
│   │   └── Tools/                   # Apps, terminals, project sidebar, jobs, monitor & AI usage
│   ├── lib/                         # Markdown/MDX, search, drag/detach, icons, pill, IDEs, zoom & IPC
│   ├── styles/                      # Affect UI design tokens, app, tools & pill styles
│   └── types/                       # Shared TypeScript interfaces
├── tests/                           # Bun unit tests (notes, pill, workbench, zoom)
└── src-tauri/                       # Rust + Tauri v2 native backend
    └── src/
        ├── app_icons.rs             # Cached OS app icon extraction & PNG encoding
        ├── audio.rs                 # Windows system audio meter for Desktop Pill
        ├── auth.rs                  # GitHub auth & OS keyring storage
        ├── desktop.rs               # System stats, installed apps & launcher
        ├── github_sync.rs           # Pure-Rust 3-way GitHub API sync engine
        ├── lib.rs                   # Tauri commands, tray, autostart & window lifecycle
        ├── main.rs                  # Application entry point
        ├── models.rs                # Serde data models
        ├── os_nav.rs                # Explorer/Finder reveal, IDE detection & external terminals
        ├── pill.rs                  # Desktop Pill window management, config & placement
        ├── storage.rs               # Local vault, note search, settings & profile persistence
        ├── terminal.rs              # Embedded PTY sessions (portable-pty)
        ├── usage.rs                 # AI CLI & API usage adapters
        └── weather.rs               # Open-Meteo weather fetcher & cache
```

---

## 🚀 Development

### Prerequisites

- **[Rust](https://rustup.rs/)** — stable toolchain (MSVC + Visual Studio Build Tools on Windows)
- **[Bun](https://bun.sh/)** — or Node.js for frontend scripts

### Run Locally

```powershell
# Install frontend dependencies
bun install

# Launch Dev-RBox in development mode (hot reload)
bun run tauri dev
```

### Test & Build

```powershell
# Frontend unit tests, typecheck and production bundle
bun test tests
bun run build

# Rust backend unit tests
cargo test --manifest-path src-tauri/Cargo.toml

# Production desktop installer / executable (LTO + size-optimized)
bun run tauri build
```

> **Note:** Release builds in [`src-tauri/Cargo.toml`](./src-tauri/Cargo.toml) enable `opt-level = "s"`, `lto = true`, `codegen-units = 1`, `strip = true`, and `panic = "abort"` for a lean native binary.

---

## 🗺 Roadmap

- [x] Obsidian-inspired local `.md` / `.mdx` vault with `[[WikiLinks]]`, split view & detached note windows
- [x] Full-text search across the vault with scope filters & live unsaved-tab matches
- [x] Quick Command palette (`Ctrl+K` / `Ctrl+P`) with fuzzy prefixes (`#`, `>`, `!`)
- [x] Desktop tools: Apps launcher (with icons), multi-pane Terminals & Projects, Scheduled jobs, System monitor & AI usage
- [x] Floating Desktop Pill with weather, audio/activity visualizer, system metrics & 8 styles
- [x] Pure-Rust 3-way GitHub Sync for notes, settings & terminal profiles with history preview & OS Keychain storage
- [x] Affect UI palettes/presets, customizable ribbon & toolbar, window zoom, autostart & tray close modes
- [ ] Re-enable GitHub browser Device Flow OAuth sign-in
- [ ] Prebuilt GitHub Releases binaries for Windows & macOS
- [ ] Automated Linux compatibility testing

---

<div align="center">

Built with **Rust**, **Tauri v2**, **React 19**, and calm **Affect UI** tokens.

If you find Dev-RBox useful, consider giving it a ⭐ on GitHub!

</div>
