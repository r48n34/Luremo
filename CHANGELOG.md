# Changelog

All notable changes to Luremo are documented in this file.

## [0.2.0] - 2027-01-02

### Added

- **Git Panel & Detached Git Window:** Side-by-side and inline diffs (including image diff two-up/swipe), hunk and line staging/unstaging, discard changes, literal `.gitignore` entries, commit and undo last commit, history browser, branch management, fetch/pull/push, stashes, and a detached multi-repo Git window.
- **Screen Recorder (`Ctrl+Alt+R`):** Silent region recording to MP4, WebM *(OS codec dependent)*, or GIF with configurable FPS, cursor visibility, max duration, floating control bar (pause/resume, stop, `Esc` to cancel), and Recordings history with preview, copy path, reveal, and delete.
- **Ports Inspector:** Live view of listening TCP and UDP ports in System Monitor with owning process details (PID, command line, executable path, CPU/memory), quick open in browser or API Client, reveal executable, and safe termination of non-protected processes.
- **Nested Terminal Subgroups & Bulk Import:** Multi-level directory groups and subgroups with drag-to-nest/reorder, search across collapsed folders, and bulk folder import.
- **Cross-Platform CI & Docs:** Expanded GitHub Actions checks to run Rust `fmt`, `clippy`, and `test --locked` on both Windows and macOS, plus website checks and build.

### Fixed

- **macOS Screen Recorder region & Retina scaling:** Recover true screen coordinates from pre-selection display snapshots (with change tolerance and identical dual-monitor handling), convert bounds to logical points for `screencapture -R`, pack actual frame dimensions in frame packets, and return clear errors instead of silently recording the top-left corner or reusing unlocated last regions.
- **`.gitignore` safety:** Anchor literal file paths added from the Git panel with `/`, escape glob/trailing-space characters, refuse symlink or non-regular `.gitignore` files, handle CRLF deduplication, and write atomically.
- **Stability & Responsiveness:** Hardened file, image, media, PDF, note, large-file, Screen Recorder, Git panel, Ports Inspector, GIF buffer arithmetic (`saturating_add`), and project header action workflows.

## [0.1.1] - 2026-12-30

### Fixed

- Fixed NSIS template compatibility with Tauri CLI 2.13.1.
- Fixed Windows installer tasks, file opening, and editor edge cases.
- Removed hardcoded version references across the app and website.

## [0.1.0] - 2026-12-30

### Added

- **Notes Vault:** Local Markdown and MDX notes with Edit, Split, and Preview modes, `[[wikilinks]]`, note templates, pinning, full-text search, live cross-window sync with detached note windows, and export to PDF, Word (`.docx`), and plain text (`.txt`).
- **Quick Scratchpad:** Always-on-top global floating scratchpad (`Ctrl+Shift+Space`) with quick transforms and one-click save to the Notes Vault.
- **Screenshots:** Region capture (`Ctrl+Alt+S`) with window snapping, magnifier, annotation toolbar, preview toast, floating pinned screenshots, searchable capture history, and configurable output formats and filenames.
- **Desktop Pill:** Optional floating bar with 3 UI designs (`Obsidian Instrument`, `Liquid Glass`, `Adaptive Minimal`), 6 shapes, ambient animations, live system stats, Now Playing media controls (Windows), and customizable hover cards.
- **12 Local Offline Tools:** File Converter, Image Editor, Image Optimizer & EXIF Scrubber, GIF Studio, PDF Studio (merge, split, organize, export, sign & watermark, compress, AES-256 security), Color Studio, Archive Studio & Encryptor (`.zip`, `.tar.gz`, `.lenc`), QR Studio, Audio Extractor, Sound Recorder, Local API Client, and Dev utilities (including in-memory Clipboard History).
- **Terminals & Code Editor:** Multi-pane terminals with saved profiles, directory groups, clickable links, snippets, and a built-in Code Editor with tabs, split panes, file tree, project search, symbol outline, and integrated terminal.
- **Applications & Bookmarks:** Installed app launcher with native icons, grid/list views, and pinned bookmarks with automatic title fetching.
- **System Monitor:** Live CPU, GPU, memory, network, storage, and top process monitoring with configurable status bar pinning.
- **GitHub Sync:** Optional private-repository backup and sync for notes, bookmarks, terminal profiles, and per-OS desktop preferences using a GitHub Personal Access Token stored in the OS credential store, with branch/commit history and conflict resolution.
- **Settings, Themes & Updates:** 36 built-in themes (22 dark, 14 light), border radius presets, custom backgrounds, 14 ambient light animations, window opacity and zoom controls, customizable sidebar menu, Windows launch at login and classic Explorer context menu, and in-app GitHub Releases version checker.
