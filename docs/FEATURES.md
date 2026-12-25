# Luremo Feature Guide

A detailed look at everything built into Luremo, organized by section. For a quick overview, see the [README](../README.md). For keybindings, see [Keyboard Shortcuts](./SHORTCUTS.md).

---

## Notes Vault

- **Plain local files:** Notes are stored as standard `.md` / `.mdx` files in your chosen vault folder on disk.
- **Auto-save:** Changes save automatically as you type.
- **Three writing modes:** Switch between **Edit**, **Split**, and **Preview** views.
- **Internal links:** Connect notes using `[[note-name]]` links.
- **Full-text search:** Search across every note in your vault with `Ctrl+Shift+F`.
- **Floating notes:** Drag any note tab outside the main window to pop it out into its own floating note window.
- **Reading comfort:** Customize font family, line spacing, reading width, and UI density in **Settings → Appearance & Editor**.

## Quick Scratchpad

- Press **`Ctrl+Shift+Space`** (customizable in **Settings → Workspace & OS**) from anywhere to show or hide a floating scratchpad.
- Pin or unpin **Always on top** so it stays visible while you work.
- One-click buttons to copy, clean up text, clear, or save the draft straight into your Notes Vault.

---

## Screenshots

Open **Screenshots** from the left menu to browse your capture history and customize how screenshots work.

- **Region capture (`Ctrl+Alt+S`):** Freeze the screen and drag-select an area with optional crosshair, pixel magnifier, dimmed backdrop, window snapping, and selection confirmation.
- **Last region capture:** Optional hotkey to re-capture the exact bounds of your previous region shot.
- **Capture options:** Include/exclude cursor, add a delay (`0–10 s`), hide the main window while capturing, and auto-copy the image or file path.
- **Pop-up preview toast:** After capturing, a quick toast lets you copy, pin to screen, open in the Image Editor, scan QR codes, reveal the file, or delete — with configurable duration (`3 s`, `5 s`, `8 s`, `12 s`, or stay until closed).
- **Pinned screenshots:** Keep any screenshot floating on top of other windows with zoom, opacity adjustment, copy, save, and close controls.
- **History & Lightbox:** Switch between grid and list views, search and filter captures, star favorites, inspect details, scan QR codes inside saved shots, pin, edit, or delete.
- **Output settings:** Save as **PNG** (Fast / Balanced / Best compression), **JPEG** (adjustable quality), **WebP**, **BMP**, **GIF**, or **TIFF**. Organize into subfolders (`None`, `YYYY-MM`, `YYYY/MM`, `YYYY-MM-DD`) using custom filename tokens (`%y`, `%mo`, `%d`, `%h`, `%mi`, `%s`, `%mode`, `%w`, `%hpx`, `%rand`), optional multi-format saving, and duplicate handling.

---

## Desktop Pill

Enable **Desktop Pill** in **Settings → Desktop Pill** (or from the system tray icon) to keep an always-on-top floating readout anywhere on your screen.

- **What you can display (and reorder):** Clock (12h or 24h), Weather (°C / °F, auto-detected or custom city), CPU, GPU, RAM, Upload speed, Download speed, Storage, Uptime, AI Usage, and **Now Playing** media.
- **Order presets:** Time first, Weather first, Performance first, Media first — or drag items into your own order.
- **16 built-in styles:** `Cosmic`, `Aurora`, `Cyberpunk`, `Sakura`, `Frosted Glass`, `Terminal`, `Ember`, `Lavender`, `Dark Mode`, `Light Mode`, `Sky Mode`, `Ocean Mode`, `Sunset Mode`, `Forest Mode`, `Minimal Slate`, and `App Theme` (follows Luremo's active theme).
- **6 shapes:** Capsule, Rounded, Squircle, Sharp, Chamfer, and Split Chips.
- **Layout & look:** Horizontal or Vertical orientation, 3 sizes (Compact, Standard, Large), 4 border styles (Subtle, Glow, Accent, None), 3 font styles (Sans, Mono, Display), adjustable opacity (`55%–100%`), optional dividers, and mini utilization bars.
- **7 ambient animations:** Static, Aurora Flow, Shimmer, Breathe, Border Beam, Starlight, and Load Pulse (reacts to CPU usage) — with Calm, Normal, or Lively speed.
- **Now Playing & synced lyrics:** Shows track title, artist, album art, progress bar (with seeking when supported), play/pause/previous/next controls, and optional synced lyrics in the hover card or directly on the pill.
- **Customizable hover panel:** Choose and reorder cards shown on hover — System monitor, Media, AI usage, Notes Vault, Bookmarks, Terminals, Applications, Scheduled jobs, Tools, and GitHub Sync.
- **Positioning:** Drag anywhere, lock position, or snap to 9 dock presets (`Top Left`, `Top Center`, `Top Right`, `Left Edge`, `Taskbar`, `Right Edge`, `Bottom Left`, `Bottom Center`, `Bottom Right`).

---

## Built-in Tools

All tools run locally on your computer with no file uploads. You can filter by category (**All**, **Images**, **PDF**, **Everyday**, **Audio & video**, **Developer**), search by name or format, pin favorite tools to the top, or drop supported files directly onto the Tools hub to jump right into the matching tool.

### File Converter (Images)
- Batch-convert and resize images between **JPEG**, **WebP**, **PNG**, **BMP**, **GIF**, **TIFF**, and **ICO** (multi-size favicon pack 16–256 px).
- Adjust JPEG quality, resize dimensions, and process files locally with no file size limit.

### Image Editor
- Open from disk, paste from clipboard, drag & drop, or send directly from a Screenshot.
- **Transforms:** Crop (free or `1:1`, `4:3`, `16:9`, `9:16`, `3:2` presets), rotate, and flip.
- **Adjustments:** Brightness, contrast, saturation, grayscale, sepia, and quick original preview.
- **Annotations & Redaction:** Pen, arrow, rectangle, oval, text, numbered step badges, pixelate, blur, and solid mask.
- **Frames:** Clean gradient background frames with padding and shadow presets.
- Undo/redo history and full-resolution Rust export to PNG, JPEG, WebP, BMP, GIF, TIFF, or ICO.

### PDF Studio
- **Merge:** Combine multiple PDFs with per-file page ranges and optional bookmarks.
- **Split:** Split each page individually, every *N* pages, or by custom page ranges.
- **Organize:** Visual thumbnail grid to reorder, rotate, delete, or insert blank pages.
- **Images → PDF:** Bundle images into a PDF with page size (`A4`, `Letter`, `Fit`), orientation (`Auto`, `Portrait`, `Landscape`), and margin controls.
- **Info & Optimize:** View and edit title, author, subject, and keywords, with optional stream compression.

### QR Studio
- **Create:** Generate QR codes for **URL**, **Text**, **Wi-Fi**, **Contact (vCard)**, **Email**, **SMS**, and **Phone**.
- **Customize:** Adjust error correction level, size, margin, foreground/background colors (with contrast check), or embed a center logo. Export as **SVG** or **PNG**.
- **Batch generate:** Turn multiple lines into PNG or SVG QR codes in one go.
- **Scan:** Decode QR codes from image files, clipboard paste, screen region capture, or webcam, with a quick scan history.

### Audio Extractor
- Pull audio from video files (**MP4**, **MOV**, **WebM**, **MKV**) or re-encode audio (**MP3**, **WAV**, **OGG**, **FLAC**).
- Export stereo 48 kHz audio to **MP3**, **M4A (AAC)**, **WAV**, **OGG (Vorbis)**, or **FLAC** with bitrate choices (`96`–`320 kbps`).
- Powered by a built-in pure-Rust audio engine — no FFmpeg install required.

### Sound Recorder
- Record directly from any connected microphone to **WAV**, **WebM**, **OGG**, or **M4A**.
- Live input level meter, pause/resume, selectable sample rate and bitrate, custom output folder, and recent recordings list.

### Quick Utilities & Clipboard History
- **Text transforms:** JSON formatter/minifier, JWT decoder, Base64 encode/decode, URL encode/decode, Unix/ISO timestamp converter, Regex tester, and UUID / SHA-256 hash generator.
- **Clipboard History:** Search and pin recent copied items, pause recording anytime, and choose to **skip** or **mask** sensitive text automatically. Clipboard History stays in memory and never syncs.

---

## Applications & Bookmarks

### Applications
- Browse installed desktop apps with native icons, search, filter by folder group, and switch between **Grid** and **List** views.
- Pin favorite apps for instant launching (with quick Undo on pin/unpin changes).

### Bookmarks
- Save, edit, search, and pin frequently visited websites.
- Automatically fetches page titles when adding a URL, and offers one-click open or copy link.
- Syncs with GitHub when GitHub Sync is enabled.

---

## System Monitor & AI Usage

### System Monitor
- Live view of **CPU**, **GPU** (busiest engine), **Memory**, **Network** (download/upload), and **Storage**.
- Pin your preferred stats to the bottom Status Bar (left or right side).

### AI Usage
- Track usage, quota percentages, costs, tokens, requests, and reset times across:
  - **Codex** (signed-in CLI)
  - **Antigravity** (signed-in `agy` CLI)
  - **OpenCode Go** (API key)
  - **Claude**
  - **Command Code**
  - **OpenAI API**
  - **OpenRouter**
- Receive notifications when usage hits warning/critical thresholds or resets.
- API keys are stored securely in your operating system's credential store.

---

## Terminals, Code Editor & Scheduled Jobs

### Terminals
- Multi-pane terminal sessions with saved workspaces/profiles.
- Organize project folders into custom **groups**, pin favorites, and drag-and-drop to reorder.
- Clickable URLs and file path links (`file:line`), quick command snippets bar, and one-click launchers for external IDEs/editors and AI agents (**Codex CLI**, **Claude Code**, **Antigravity**).
- Terminal snippets stay local and never sync to GitHub.

### Built-in Code Editor
- Open any folder from **Terminals → Open code editor**, or press `Ctrl+K` → **Open Code Editor** for a standalone scratch tab.
- Features tabs, horizontal/vertical split panes, file tree, project-wide search, symbol outline, find & replace, go-to-line, Format JSON, syntax highlighting, word wrap, and an integrated terminal when opened on a project folder.
- Supports local UTF-8 text files up to **4 MiB** with consistent `LF` or `CRLF` line endings. Unsupported or incomplete previews remain read-only.

### Scheduled Jobs
- Create saved tasks to run once, daily, or on a repeating timer while Luremo is open (or running in the system tray).

---

## Appearance & OS Integration

- **22 Built-in Themes:**
  - *Dark:* Dark, Ocean, Forest, Midnight, Nord, Dracula, Sunset, Rosé Pine, Tokyo Night, Catppuccin Mocha, Gruvbox Dark, Monokai Pro, Solarized Dark, Noir Gold.
  - *Light:* Light, Paper, Sakura, Sage, Solarized Light, Catppuccin Latte, Arctic Sky, Warm Sand.
- **Custom Background:** Upload or drop an image (Cover, Contain, or Tile) with adjustable opacity (`10%–100%`) and blur (`0–24 px`).
- **6 Ambient Light Animations:** Aurora Drift, Ambient Orbs, Prism Beams, Starlight, Silk Mesh, and Soft Halo (with speed and intensity controls).
- **Window Opacity & Zoom:** Adjust app translucency (`45%–100%`) and interface zoom (`50%–200%`).
- **Navigation Customization:** Reorder or hide items in the left menu, toggle top toolbar controls (Home, pinned AI usage badge, refresh), and choose your close behavior (**Close to system tray**, **Save & close**, or **Close without saving**).
- **Windows Integration:** Launch at login and optional **"Open in Luremo"** entries for both classic and Windows 11 top-level File Explorer context menus.

---

## GitHub Sync

- Optional private backup and sync using a **private repository on your own GitHub account** — no external Git installation needed.
- **What syncs:** Notes, app appearance/workspace preferences, terminal profiles, and bookmarks.
- **What stays local:** Vault folder path, Clipboard History, terminal snippets, background image, opacity, zoom, and API keys/tokens.
- **Conflict safety:** Choose **Ask on conflict** (default — pick Local, Cloud, or Keep Both for notes), **Always use local**, or **Always use cloud**.
- **Sign-in note:** Browser sign-in (OAuth Device Flow) is currently disabled; connect using a **GitHub Personal Access Token**, stored safely in Windows Credential Manager or macOS Keychain.
