# Luremo Feature Guide

A detailed look at everything built into Luremo, organized by section. For a quick overview, see the [README](../README.md). For keybindings, see [Keyboard Shortcuts](./SHORTCUTS.md).

> **Note on disabled features:** GitHub browser sign-in (OAuth Device Flow), AI Usage tracking, and Scheduled Jobs are currently disabled.

---

## Notes Vault

- **Plain local files:** Notes are stored as standard `.md` / `.mdx` files in your chosen vault folder on disk.
- **Auto-save:** Changes save automatically as you type.
- **Three writing modes:** Switch between **Edit**, **Split**, and **Preview** views (with toggleable syntax highlighting and a resizable split divider).
- **Internal links & MDX:** Connect notes using `[[note-name]]` links, insert Markdown blocks/tables/frontmatter or MDX components (`<Callout>`, `<Details>`, `<Badge />`) from the **Insert** menu, and format selections via the right-click menu.
- **Templates:** 6 built-in templates (`Blank Markdown`, `Meeting Notes`, `Technical Spec`, `Daily Journal`, `Blank MDX`, `MDX Doc`).
- **Organization & views:** Pin notes (with pinned-only filter and Pill Notes card integration), drag-and-drop custom reordering, Tree/Compact/List views, `.md`/`.mdx` filtering, sorting (name, modified, custom), and full-text vault search (`Ctrl+Shift+F`).
- **Floating notes & live sync:** Drag any note tab outside the main window to pop it out into its own floating window with real-time in-memory draft syncing across windows.
- **Export:** Export any note to **PDF (`.pdf`)**, **Word (`.docx`)**, or **Plain Text (`.txt`)**.
- **Reading comfort:** Customize font family, line spacing, reading width, border radius, and UI density in **Settings → Appearance & Editor**.

## Quick Scratchpad

- Press **`Ctrl+Shift+Space`** (customizable in **Settings → Workspace & OS**) from anywhere to show or hide a floating scratchpad.
- Pin or unpin **Always on top** so it stays visible while you work.
- One-click buttons to copy, **Format JSON**, **Decode Base64**, clear, or save the draft straight into your Notes Vault.

---

## Screenshots & Screen Recorder

Open **Screenshots** from the left menu to browse your capture history, record silent region clips, and customize how captures work.

- **Region capture (`Ctrl+Alt+S`):** On **Windows**, freezes the screen with a full custom overlay (crosshair, pixel magnifier, dimmed backdrop, window snapping, inline annotation toolbar, and selection confirmation). On **macOS**, invokes native `/usr/sbin/screencapture -i` (no custom overlay, window snap, or Last Region). Not yet implemented on Linux.
- **Screen Recorder (`Ctrl+Alt+R`):** Record a screen region to **MP4**, **WebM** *(OS codec dependent)*, or **GIF** with configurable FPS, cursor visibility, and max duration. Use the floating control bar to pause/resume, stop & save, or press `Esc` to discard. Browse, preview, copy path, reveal, or delete clips in **Screenshots → Recordings**. Recordings have no audio. On macOS, grant Screen Recording permission; region matching recovers the selected area from a pre-selection snapshot and requires distinct static content *(recording the last region is Windows-only)*. Not yet implemented on Linux.
- **Last region capture (Windows):** Optional hotkey to re-capture the exact bounds of your previous region shot.
- **Capture options:** Include/exclude cursor, add a delay (`0–10 s`), hide the main window while capturing, and auto-copy the image or file path.
- **Pop-up preview toast:** After capturing, a quick toast lets you copy, pin to screen, open in the Image Editor, scan QR codes, reveal the file, or delete — with configurable duration (`3 s`, `5 s`, `8 s`, `12 s`, or stay until closed).
- **Pinned screenshots:** Keep any screenshot floating on top of other windows with zoom, opacity adjustment, copy, save, and close controls.
- **History & Lightbox:** Switch between grid and list views, search and filter captures, star favorites, inspect details, scan QR codes inside saved shots, pin, edit, or delete.
- **Output settings:** Save as **PNG** (Fast / Balanced / Best compression), **JPEG** (adjustable quality), **WebP**, **BMP**, **GIF**, or **TIFF**. Organize into subfolders (`None`, `YYYY-MM`, `YYYY/MM`, `YYYY-MM-DD`) using custom filename tokens (`%y`, `%mo`, `%d`, `%h`, `%mi`, `%s`, `%mode`, `%w`, `%hpx`, `%rand`), optional multi-format saving, and duplicate handling.

---

## Desktop Pill

Enable **Desktop Pill** in **Settings → Desktop Pill** (or from the system tray icon) to keep an always-on-top floating readout anywhere on your screen.

- **What you can display (and reorder):** Clock (12h or 24h), CPU, GPU, RAM, Upload speed, Download speed, Storage, Uptime, and **Now Playing** media (Windows).
- **Order presets:** Time first, Performance first, Media first — or drag items into your own order.
- **3 built-in UI designs:** `Obsidian Instrument`, `Liquid Glass`, and `Adaptive Minimal`.
- **6 shapes:** Capsule, Rounded, Squircle, Sharp, Chamfer, and Split Chips.
- **Layout & look:** Horizontal or Vertical orientation, 3 sizes (Compact, Standard, Large), 4 border styles (Subtle, Glow, Accent, None), 3 font styles (Sans, Mono, Display), optional dividers, and mini utilization bars.
- **7 ambient animations:** Static, Aurora Flow, Shimmer, Breathe, Border Beam, Starlight, and Load Pulse (reacts to CPU usage) — with Calm, Normal, or Lively speed.
- **Now Playing & system volume (Windows):** Shows track title, artist, album art, progress bar (with seeking when supported), play/pause/previous/next controls, plus a mute toggle and vertical system volume slider inside the Media hover card.
- **Customizable hover panel:** Choose and reorder cards shown on hover — System monitor (with **Top 3 CPU & Memory** live stacks and Overview/Details toggle), Media, Notes Vault, Bookmarks, Terminals, Applications, Tools, and GitHub Sync.
- **Positioning:** Drag anywhere, lock position, or snap to 9 dock presets (`Top Left`, `Top Center`, `Top Right`, `Left Edge`, `Taskbar`, `Right Edge`, `Bottom Left`, `Bottom Center`, `Bottom Right`).

---

## Built-in Tools

All **12** tools run locally on your computer with no file uploads. Filter by category (**All**, **Images**, **PDF**, **Audio & video**, **Everyday**, **Developer**), search by name or format, pin favorite tools to the top, or drop supported files directly onto the Tools hub to jump right into the matching tool.

### File Converter (Images)
- Batch-convert and resize images between **JPEG**, **WebP**, **PNG**, **BMP**, **GIF**, **TIFF**, and **ICO** (multi-size favicon pack 16–256 px).
- Adjust JPEG quality, resize dimensions, and process files locally with no file size limit.

### Image Editor (Images)
- Open from disk, paste from clipboard, drag & drop, or send directly from a Screenshot.
- **Transforms:** Crop (free or `1:1`, `4:3`, `16:9`, `9:16`, `3:2` presets), rotate, and flip.
- **Adjustments:** Brightness, contrast, saturation, grayscale, sepia, and quick original preview.
- **Annotations & Redaction:** Pen, arrow, rectangle, oval, text, numbered step badges, pixelate, blur, and solid mask.
- **Frames:** Clean gradient background frames with padding and shadow presets.
- Undo/redo history and full-resolution Rust export to PNG, JPEG, WebP, BMP, GIF, TIFF, or ICO.

### Image Optimizer & EXIF Scrubber (Images)
- TinyPNG-style palette quantization with `oxipng`, target file-size KB binary search, interactive before/after comparison slider, and lossless EXIF/GPS metadata scrubbing.

### GIF Studio (Images)
- Convert videos (`MP4`, `MOV`, `WebM`, `MKV`), animated GIFs, or image sequences into compact GIFs locally.
- Includes one-click presets, trim controls, playback modes, delta optimization, palette/dither controls, and safe memory limits (`512 MiB` per video session).

### PDF Studio (PDF)
8 built-in offline tabs:
- **Merge:** Combine multiple PDFs with per-file page ranges and optional bookmarks.
- **Split:** Split each page individually, every *N* pages, or by custom page ranges.
- **Organize:** Visual thumbnail grid to reorder, rotate, delete, or insert blank pages.
- **Images → PDF:** Bundle images into a PDF with page size (`A4`, `Letter`, `Fit`), orientation (`Auto`, `Portrait`, `Landscape`), and margin controls.
- **Export:** Render pages to PNG/JPEG/WebP (`72–300 DPI`) or extract plain text (`.txt`).
- **Sign & Mark:** Add drawn, typed, or uploaded signatures, diagonal/header/footer watermarks, and custom page numbering.
- **Compress:** Recompress embedded images (`Stream`, `Light`, `Balanced`, `Compact`, or `Custom` max-edge & quality) and edit or strip metadata.
- **Security:** Lock PDFs with AES-256 / AES-128 user/owner passwords and permissions, or unlock/decrypt protected PDFs.

### Audio Extractor (Audio & video)
- Pull audio from video files (**MP4**, **MOV**, **WebM**, **MKV**) or re-encode audio (**MP3**, **WAV**, **OGG**, **FLAC**).
- Export stereo 48 kHz audio to **MP3**, **M4A (AAC)**, **WAV**, **OGG (Vorbis)**, or **FLAC** with bitrate choices (`96`–`320 kbps`).
- Powered by a built-in pure-Rust audio engine — no FFmpeg install required.

### Sound Recorder (Audio & video)
- Record directly from any connected microphone to **WAV**, **WebM**, **OGG**, or **M4A** (WAV is always supported via PCM; WebM/OGG/M4A depend on OS WebView codec support).
- Live input level meter, pause/resume, selectable sample rate and bitrate, custom output folder, and recent recordings list.

### Color Studio (Everyday)
- Screen eyedropper with native Rust pixel loupe on **Windows** (other platforms use `window.EyeDropper` when available).
- Convert between HEX, RGB, HSL, OKLCH, CMYK, and nearest Tailwind token; check or auto-fix WCAG AA/AAA contrast; generate shade scales and gradients; extract dominant palettes from images.

### Archive Studio & Encryptor (Everyday)
- Inspect and selectively extract `ZIP` / `TAR.GZ` archives with Zip-Slip and symlink-traversal protection (including standard `./` tarballs).
- Create compressed or AES-256 password-protected `ZIP` archives, and `TAR.GZ` archives.
- Encrypt and decrypt individual files with streaming AES-256-GCM + Argon2id (`.lenc`).

### QR Studio (Everyday)
- **Create:** Generate QR codes for **URL**, **Text**, **Wi-Fi**, **Contact (vCard)**, **Email**, **SMS**, and **Phone**, customize error correction/size/margin/colors/logo, and copy or export as **SVG** or **PNG**.
- **Batch generate:** Turn multiple lines into PNG or SVG QR codes in one go.
- **Scan:** Decode QR codes from image files, clipboard paste, screen region capture, or webcam, with a quick scan history.

### Local API Client (Developer)
- Send `GET`, `POST`, `PUT`, `PATCH`, and `DELETE` requests via Rust `reqwest` with zero CORS restrictions.
- Manage collections, environments, and request history; import/export `cURL` and `fetch` snippets; store secret environment variables in the OS credential store (raw auth fields and sensitive headers are stripped before saving to disk).

### Dev utilities & Clipboard History (Developer)
- **Text transforms:** JSON formatter/minifier, JWT decoder, Base64 encode/decode, URL encode/decode, Unix/ISO timestamp converter, Regex tester, and UUID / SHA-256 hash generator.
- **Clipboard History:** Search and pin recent copied items, pause recording anytime, and choose to **skip** or **mask** sensitive text automatically (**Settings → Workspace & OS**). Clipboard History stays in memory and never syncs.

---

## Applications & Bookmarks

### Applications
- Browse installed desktop apps with native icons, search, filter by folder group, and switch between **Grid** and **List** views (Windows & macOS).
- Pin favorite apps for instant launching (with quick Undo on pin/unpin changes).

### Bookmarks
- Save, edit, search, and pin frequently visited websites.
- Automatically fetches page titles when adding a URL, and offers one-click open or copy link.
- Syncs with GitHub when GitHub Sync is enabled.

---

## System Monitor

- Live view of **CPU**, **GPU** (busiest engine on Windows; total via `ioreg` on macOS), **Memory**, **Network** (download/upload), and **Storage**.
- Live **Top 5 CPU, Memory, and GPU** consumers table (grouped by App or individual Process) with pause/resume, detail inspection, and copy info.
- **Ports Inspector:** View listening **TCP** and **UDP** ports, filter and inspect the owning process (PID, command line, executable path, CPU/memory), open local URLs in your browser or API Client, reveal the executable, or terminate non-protected processes.
- Pin your preferred stats to the bottom Status Bar (left or right side).

---

## Terminals, Git Panel & Code Editor

### Terminals
- Multi-pane terminal sessions with saved workspaces/profiles.
- Organize project folders into **nested directory groups & subgroups** (drag to nest or reorder, search across collapsed folders), bulk-import multiple folders, pin favorites, and switch workspaces quickly.
- Clickable URLs and file path links (`file:line`), quick command snippets bar, and one-click launchers for external IDEs/editors and AI agents (**Codex CLI**, **Claude Code**, **Antigravity**, plus custom launchers).
- Terminal snippets stay local and never sync to GitHub.

### Git Panel & Detached Git Window
- Open the **Git panel** inside **Terminals** or pop it out into a dedicated **Git window** that supports switching across multiple repositories.
- Review changed files with side-by-side and inline diffs (including image diff two-up/swipe preview), stage/unstage files or individual hunks/lines, discard changes, add literal files to `.gitignore` (root-anchored, symlink-safe), commit, undo the last commit, browse commit history, manage branches, fetch/pull/push, and handle stashes.
- Operates on your selected project repositories separately from Luremo's optional GitHub Sync workspace backup.

### Built-in Code Editor
- Open any folder from **Terminals → Open code editor**, or press `Ctrl+K` → **Open Code Editor** for a standalone scratch tab.
- Features tabs, horizontal/vertical split panes, file tree, project-wide search, symbol outline, find & replace, go-to-line, Format JSON, syntax highlighting, word wrap, and an integrated terminal when opened on a project folder.
- Supports local UTF-8 text files up to **4 MiB** with consistent `LF` or `CRLF` line endings. Unsupported or incomplete previews remain read-only.

---

## Appearance, Updates & OS Integration

- **36 Built-in Themes:**
  - *Dark (22):* Dark, Ocean, Forest, Midnight, Nord, Dracula, Sunset, Rosé Pine, Tokyo Night, Catppuccin Mocha, Gruvbox Dark, Monokai Pro, Solarized Dark, Noir Gold, Everforest, Kanagawa, One Dark, Ayu Mirage, Synthwave, Espresso, Graphite, Crimson Velvet.
  - *Light (14):* Light, Paper, Sakura, Sage, Solarized Light, Catppuccin Latte, Arctic Sky, Warm Sand, Matcha Cream, Lavender Mist, Peach Dawn, Mint Frost, Alabaster, Rosé Dawn.
- **Border Radius:** 4 presets (`Sharp`, `Subtle`, `Default`, `Rounded`).
- **Custom Background:** Upload or drop an image (Cover, Contain, or Tile) with adjustable opacity (`10%–100%`) and blur (`0–24 px`).
- **14 Ambient Light Animations:** Aurora Drift, Ambient Orbs, Prism Beams, Starlight, Silk Mesh, Soft Halo, Horizon Glow, Nebula Swirl, Caustic Ripples, Corner Wash, Grid Shimmer, Firefly Drift, Prism Arc, and Light Curtain (plus `None`).
- **Window Opacity & Zoom:** Adjust app translucency (`45%–100%`) and interface zoom (`50%–200%`).
- **Workspace & OS:** Restore open note tabs, reorder/hide left menu items, customize external Code IDEs and AI CLI launchers, toggle background OS notifications, configure Clipboard Secret Handling (`Skip` vs `Mask`), and choose close behavior (**Close to system tray**, **Save & close**, or **Close without saving**).
- **Windows Integration:** Launch at login and optional **"Open in Luremo"** entry for the classic File Explorer context menu.
- **Updates:** Check for new stable GitHub Releases in **Settings → Updates** (check-only link to GitHub Releases).

---

## GitHub Sync

- Optional private backup and sync using a **private repository on your own GitHub account** — no external Git installation needed.
- **What syncs globally:** Notes, theme, default editor mode, terminal profiles, and bookmarks.
- **What syncs per OS** (`settings/desktop-preferences.{windows|macos|linux}.json`): Window opacity, interface zoom, border radius, typography/reading style, backdrop animation/fit/opacity/blur, restore-tabs preference, and Desktop Pill layout/style.
- **What stays local:** Vault folder path, uploaded wallpaper image file, Clipboard History, terminal snippets, API Client raw auth fields, and OS-keyring tokens/secrets.
- **History & portability:** Switch branches, inspect commit history, restore settings selectively from any commit, push settings manually, or export/import local JSON settings.
- **Conflict safety:** Choose **Ask on conflict** (default — pick Local, Cloud, or Keep Both for notes), **Always use local**, or **Always use cloud**.
- **Sign-in recommendation:** Create a **fine-grained single-repo PAT** (`github_pat_...`) with `Contents: Read and write` and connect via **Connect Existing Repo** (stored safely in Windows Credential Manager or macOS Keychain).

---

## Platform Support Matrix

| Feature | Windows | macOS | Linux |
| :--- | :--- | :--- | :--- |
| Notes, MDX, Templates, Live Sync, Export (PDF/DOCX/TXT) | Full | Full | Full |
| Release Installers (CI) | Prebuilt x64 (`.msi`/`.exe`) | Prebuilt Apple Silicon (`.dmg`) | Build from source |
| Region Screenshot Overlay & Last Region | Full custom overlay | Native `screencapture -i` | Not yet supported |
| Screen Recorder (MP4/WebM/GIF) | Full | Snapshot-matched region *(no Last Region)* | Not yet supported |
| Desktop Pill: Now Playing & System Volume | Full (GSMTC + WASAPI) | Stubbed / unavailable | Stubbed / unavailable |
| Color Studio: Rust Screen Pixel Loupe | Full | Browser `EyeDropper` only | Browser `EyeDropper` only |
| Installed Applications & Native Icons | Full | Full | Not yet supported |
| GPU Utilization Telemetry | Total + per-process | Total only (`ioreg`) | Unavailable |
| Explorer Context Menu ("Open in Luremo") | Classic HKCU toggle | N/A | N/A |
