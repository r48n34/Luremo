<div align="center">

<img src="./assets/banner.svg" alt="Dev-RBox — Fast, lightweight Rust + Tauri v2 desktop workspace" width="100%" />

<br />

**A fast, lightweight, keyboard-first desktop cockpit for Markdown notes, cross-OS folder navigation, Quick Command, and zero-CLI GitHub Sync.**

<br />

[![Version](https://img.shields.io/badge/version-0.1.0-2f6bff?style=flat-square&labelColor=161618)](./package.json)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri&logoColor=white&labelColor=161618)](https://v2.tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-2021-CE422B?style=flat-square&logo=rust&logoColor=white&labelColor=161618)](https://www.rust-lang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black&labelColor=161618)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white&labelColor=161618)](https://www.typescriptlang.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS-22c55e?style=flat-square&labelColor=161618)](#-development)
[![Bundle](https://img.shields.io/badge/frontend%20bundle-~117%20kB%20gzip-ededed?style=flat-square&labelColor=161618)](#-development)

<p>
  <a href="#-highlights">Highlights</a> •
  <a href="#-quick-command">Quick Command</a> •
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

- **Local-first plain Markdown** — your notes stay as real `.md` files you own forever.
- **Native speed & tiny footprint** — powered by **Rust + Tauri v2** (WebView2 on Windows), `~117 kB` gzipped frontend bundle, and optional **Minimize to System Tray** for instant reopen.
- **Built for daily dev workflows** — jump between notes, pinned OS project folders, your terminal, and your code editor without lifting your hands off the keyboard.
- **Calm Affect UI aesthetic** — luminance-stepped dark & light themes with restrained motion and zero visual clutter.

---

## ✨ Highlights

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>📝 Notes Vault (Obsidian-inspired)</h3>
      <ul>
        <li>Plain <code>.md</code> files stored locally in nested folders</li>
        <li>Multi-tab workspace with instant auto-save</li>
        <li><code>[[WikiLinks]]</code> for fast cross-note navigation</li>
        <li>Switch seamlessly between <strong>Edit</strong>, <strong>Split</strong>, and <strong>Read</strong> modes</li>
        <li>Sanitized Markdown rendering via <code>marked</code> + <code>DOMPurify</code></li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>📂 Cross-OS Folder Navigation</h3>
      <ul>
        <li>Pin project and system folders under a single synced bookmark</li>
        <li>Separate <strong>Windows</strong> and <strong>macOS</strong> paths per bookmark</li>
        <li>1-click launch into <strong>Explorer / Finder</strong></li>
        <li>1-click launch into <strong>Windows Terminal / PowerShell / Terminal</strong></li>
        <li>Open directly in <strong>VS Code</strong> (or custom editor) or copy path</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>⌨️ Quick Command Palette</h3>
      <ul>
        <li>Instant fuzzy jump with <code>Ctrl+K</code> / <code>Ctrl+P</code></li>
        <li>Filter scopes for notes (<code>#</code>), folders (<code>/</code>), and commands (<code>&gt;</code>)</li>
        <li><code>Shift+Enter</code> on a folder opens it in your terminal</li>
        <li><code>Alt+Enter</code> on a folder opens it in your code editor</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🔄 Pure-Rust GitHub Sync</h3>
      <ul>
        <li>3-way sync engine for notes &amp; settings — <strong>no Git CLI required</strong></li>
        <li>Browser <strong>Device Flow OAuth</strong> or guided 1-click Token Connect</li>
        <li>1-click private repository creation via the GitHub API</li>
        <li>Secrets stored in <strong>Windows Credential Manager / macOS Keychain</strong></li>
        <li>Live sync step trails &amp; 1-click conflict resolution cards</li>
      </ul>
    </td>
  </tr>
</table>

---

## ⌨️ Quick Command

Hit **`Ctrl+K`** or **`Ctrl+P`** anywhere in the workspace to jump without touching your mouse.

| Prefix / Shortcut | Action |
| :--- | :--- |
| **`#`** | Fuzzy search and open Markdown notes in your vault |
| **`/`** | Fuzzy search pinned OS folders (shows your current OS path) |
| **`>`** | Run workspace commands, theme switches, and GitHub sync actions |
| **`Enter`** | Open the selected note, run the command, or reveal folder in Explorer / Finder |
| **`Shift + Enter`** | Open the selected folder directly in **Terminal / PowerShell** |
| **`Alt + Enter`** | Open the selected folder directly in **VS Code** (or your configured editor) |

---

## Desktop tools

- **Applications** lists Windows Start menu shortcuts. Select one to pin it, or browse for an executable or shortcut. Launch pinned apps from this view or Quick Command.
- **Terminals** saves named profiles with up to four panes. Each pane has its own shell, working directory and optional startup commands. Enter one command per line. Switch between split view and tabs without restarting the shells. Interrupt sends Ctrl+C. Closing a session stops its terminals.
- **Quick Command** accepts `!command` followed by project selection. For example, type `!bun test`, select the repository with the arrow keys and press Enter. Use **Ctrl + backtick** to toggle between notes and terminals.
- **Scheduled jobs** runs scripts once, daily at local time or at a minute interval. Keep the app open or enable minimize to tray. If a trigger was missed, one run starts on reopening. Overlapping runs are skipped. Open **Output** to see the latest session. Closing the app ends the session.
- **System monitor** samples CPU, RAM, network transfer rates, disk space and the busiest Windows GPU engine every two seconds when the panel is visible. GPU data requires driver counters.
- **Settings** offers five palettes, four presets, editor fonts, line spacing, reading width and density. In the Markdown editor, use **Ctrl+F** for literal find and replace, **Ctrl+Enter** to toggle tasks and **Ctrl+I** for italics.

Shortcuts, profiles, job commands and typography preferences stay in the local webview profile. Treat command text as plain text and keep secrets out of it. Only run commands and shortcuts you trust.

### AI usage

Open **AI usage** and choose **Check** for a signed-in [Codex CLI](https://learn.chatgpt.com/docs/app-server) or [Antigravity CLI](https://antigravity.google/docs/cli/commands/usage/). Both commands must be on the application PATH for their respective cards. CLI quota and API usage are separate.

**Connect** accepts an [OpenCode Go key](https://opencode.ai/docs/console/go/), [Command Code key](https://commandcode.ai/docs/provider), [OpenRouter key](https://openrouter.ai/docs/api/reference/limits), [OpenAI organization admin key](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/completions/) or [Anthropic admin key](https://platform.claude.com/cookbook/observability-usage-cost-api). The Command Code adapter uses its [alpha summary endpoint](https://pkg.go.dev/github.com/janekbaraniewski/openusage%40v0.26.1/internal/providers/command_code), which may change. API keys go to the OS credential store on Windows and macOS. The app sends a key only to the selected provider when you check usage. Select **Key → Remove key** to disconnect.

## 🔄 GitHub Sync (No Git CLI)

<p align="center">
  <img src="./assets/sync-flow.svg" alt="Pure-Rust 3-Way GitHub Sync Architecture" width="100%" />
</p>

Dev-RBox includes a built-in **pure-Rust** sync engine (`reqwest` + `rustls` + `sha2` + `keyring`) that talks directly to the GitHub API — so you never have to install Git or resolve cryptic CLI merge errors.

<details>
<summary><b>Optional: Enable GitHub Browser Device Flow Sign-In</b></summary>

<br />

1. Go to GitHub **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Check **Enable Device Flow** (no client secret is required).
3. Paste the public **Client ID** into **Dev-RBox → Settings → GitHub OAuth App Client ID**, or set the `RBOX_GITHUB_CLIENT_ID` environment variable at build time.
4. Alternatively, use **Quick Connect with Token** inside the **Sync** tab for an immediate 2-step setup without creating an OAuth App.

</details>

---

## 🏗 Architecture

```text
dev-rbox/
├── assets/                   # README banners & visual diagrams
├── src/                      # React 19 + TypeScript + Vite frontend
│   ├── components/
│   │   ├── CommandPalette/   # Ctrl+K / Ctrl+P fuzzy launcher
│   │   ├── Folders/          # Cross-OS folder bookmarks & modal
│   │   ├── Layout/           # Activity ribbon & status bar
│   │   ├── Notes/            # Vault tree, tab bar & Edit/Split/Read editor
│   │   ├── Settings/         # Theme, editor, tray & OAuth configuration
│   │   └── Sync/             # Live sync trails & conflict resolution UI
│   ├── lib/                  # Fuzzy search, Markdown pipeline & Tauri IPC
│   ├── styles/               # Affect UI design tokens (dark & light)
│   └── types/                # Shared TypeScript interfaces
└── src-tauri/                # Rust + Tauri v2 native backend
    └── src/
        ├── auth.rs           # Device Flow OAuth & OS keyring storage
        ├── github_sync.rs    # Pure-Rust 3-way GitHub API sync engine
        ├── models.rs         # Serde data models
        ├── os_nav.rs         # Explorer/Finder, Terminal & Editor launchers
        └── storage.rs        # Local vault & settings persistence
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
# Frontend tests, typecheck and production bundle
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

- [x] Obsidian-inspired local `.md` vault with `[[WikiLinks]]` & Split view
- [x] Dual-path Windows / macOS folder bookmarks with 1-click Terminal & Editor launch
- [x] Quick Command palette (`Ctrl+K` / `Ctrl+P`) with fuzzy prefixes (`#`, `/`, `>`)
- [x] Pure-Rust 3-way GitHub Sync with Device Flow OAuth & OS Keychain storage
- [x] Affect UI dark & light themes + optional Minimize to System Tray
- [ ] Full-text search across all notes in the vault
- [ ] Prebuilt GitHub Releases binaries for Windows & macOS
- [ ] Automated Linux compatibility testing

---

<div align="center">

Built with **Rust**, **Tauri v2**, **React 19**, and calm **Affect UI** tokens.

If you find Dev-RBox useful, consider giving it a ⭐ on GitHub!

</div>
