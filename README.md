# Dev-RBox

A fast, lightweight **Rust + Tauri v2** desktop application (Windows primary, macOS supported) for **Obsidian-style Markdown notes**, **OS folder navigation**, **Quick Command**, and **non-developer-friendly GitHub Sync**, styled with an **Affect UI** design language.

## Core Features

- **Notes Vault (Obsidian-inspired)**: Plain `.md` files stored locally, nested folders, tabs, auto-save, `[[WikiLinks]]`, and Edit / Split / Reading preview modes.
- **OS Folder Navigation**: Pin project or system folders with separate Windows and macOS paths under one synced bookmark; 1-click launch into **Windows Explorer / macOS Finder**, **Windows Terminal / PowerShell / Terminal**, **VS Code (or custom editor)**, or copy path.
- **Quick Command Palette (`Ctrl+K` / `Ctrl+P`)**: Instant fuzzy jump across notes (`#`), OS folders (`/`), sync actions, and workspace commands (`>`). Press `Shift+Enter` on a folder to open Terminal or `Alt+Enter` to open your code editor.
- **GitHub Sync (No Git CLI Required)**: Pure-Rust GitHub API 3-way sync engine for notes and settings. Includes browser **Device Flow OAuth** (with optional GitHub OAuth Client ID), a **Guided 1-Click Token Connect** fallback, 1-click private repository creation, OS credential manager storage (Windows Credential Manager / macOS Keychain), live sync step trails, and 1-click conflict resolution cards.
- **Fast Open & Lightweight**: Native WebView2 on Windows, ~117 kB gzipped frontend bundle, optional **Minimize to System Tray** for instant reopen.

## Development

### Prerequisites
- [Rust](https://rustup.rs/) (MSVC toolchain + Visual Studio Build Tools on Windows)
- [Bun](https://bun.sh/) (or Node.js)

### Run in Development Mode
```powershell
bun install
bun run tauri dev
```

### Run Tests & Production Build
```powershell
# Frontend typecheck & bundle
bun run build

# Rust unit tests
cargo test --manifest-path src-tauri/Cargo.toml

# Production desktop installer / executable
bun run tauri build
```

### Optional: Enabling GitHub Browser Device Flow Sign-In
1. Go to GitHub **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Check **Enable Device Flow** (no client secret is required).
3. Paste the public **Client ID** into **Dev-RBox → Settings → GitHub OAuth App Client ID** (or set `RBOX_GITHUB_CLIENT_ID` at build time).
4. Alternatively, use **Quick Connect with Token** inside the Sync tab for immediate 2-step setup without creating an OAuth App.
