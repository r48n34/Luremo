mod api_client;
mod app_icons;
mod appearance;
mod archive_tools;
mod audio_engine;
mod auth;
mod bookmarks;
mod clipboard;
mod color_tools;
mod context_menu;
mod desktop;
mod editor;
mod gif_tools;
mod github_sync;
mod hotkeys;
mod image_editor;
mod image_optimizer;
mod media;
mod models;
mod note_broker;
mod note_export;
mod note_pdf;
mod now_playing;
mod os_nav;
mod pdf_tools;
mod pill;
mod ports;
mod project_fs;
mod project_git;
mod qr_tools;
mod scratchpad;
mod screen_recorder;
mod screenshot;
mod storage;
mod terminal;
mod updater;
mod usage;
mod vault_guard;

use crate::models::{
    AppSettings, CommitSettingsPreview, ConflictResolution, DesktopPreferences, DeviceCodeStart,
    DevicePollResult, GitBranchInfo, GitCommitInfo, GitHubRepo, GitHubUser, NoteDocument,
    NoteSearchRequest, NoteSearchResult, OsKind, SyncRepoTarget, SyncReport, SyncStatusSummary,
    VaultEntry,
};
use crate::storage::StorageManager;
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};

static EXIT_CONFIRMED: AtomicBool = AtomicBool::new(false);
static MAIN_EVER_SHOWN: AtomicBool = AtomicBool::new(false);

pub(crate) fn mark_main_shown() {
    MAIN_EVER_SHOWN.store(true, Ordering::SeqCst);
}

pub(crate) struct AppState {
    pub(crate) storage: StorageManager,
    cached_user: Mutex<Option<GitHubUser>>,
    auth_gen: AtomicU64,
    sync_lock: tokio::sync::Mutex<()>,
    pending_terminal_focus: Mutex<Option<String>>,
}

pub(crate) fn require_main_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Command is only permitted from the main window.".to_string())
    }
}

pub(crate) fn require_main_or_note_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    let label = window.label();
    if label == "main" || label.starts_with("note-") {
        Ok(())
    } else {
        Err("Command is not permitted from this window.".to_string())
    }
}

pub(crate) fn require_main_or_pill_panel(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == pill::panel::LABEL {
        return Ok(());
    }
    require_main_window(window)
}

pub(crate) fn require_main_or_pill_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    let label = window.label();
    if label == "main" || label == pill::PILL_LABEL {
        Ok(())
    } else {
        Err("Command is not permitted from this window.".to_string())
    }
}

pub(crate) fn require_pill_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == pill::PILL_LABEL {
        Ok(())
    } else {
        Err("Command is only permitted from the desktop pill window.".to_string())
    }
}

pub(crate) fn require_main_or_scratchpad_window(
    window: &tauri::WebviewWindow,
) -> Result<(), String> {
    let label = window.label();
    if label == "main" || label == scratchpad::SCRATCHPAD_LABEL {
        Ok(())
    } else {
        Err("Command is not permitted from this window.".to_string())
    }
}

pub(crate) fn require_main_or_editor_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    let label = window.label();
    if label == "main" || label.starts_with("editor-") || label.starts_with("git-") {
        Ok(())
    } else {
        Err("Command is not permitted from this window.".to_string())
    }
}

pub(crate) fn require_project_root_access(
    window: &tauri::WebviewWindow,
    root: &str,
) -> Result<(), String> {
    require_main_or_editor_window(window)?;
    if window.label().starts_with("editor-") {
        let (display_root, _) = resolve_editor_root(root)?;
        if window.label() != editor_window_label(&display_root) {
            return Err("Command is restricted to this editor window's workspace root.".to_string());
        }
    }
    Ok(())
}

pub(crate) fn require_media_preview_access(
    window: &tauri::WebviewWindow,
    root: &str,
    rel_path: &str,
) -> Result<(), String> {
    require_main_or_editor_window(window)?;
    if require_project_root_access(window, root).is_ok() {
        return Ok(());
    }
    if window.label().starts_with("editor-") {
        let (_root_canon, target, _) = project_fs::resolve_contained_path(root, rel_path)?;
        if window
            .state::<editor::Editors>()
            .is_file_granted(window.label(), &target)
        {
            return Ok(());
        }
    }
    Err("Command is restricted to this editor window's workspace root.".to_string())
}

pub(crate) fn require_main_or_screenshot_aux_window(
    window: &tauri::WebviewWindow,
) -> Result<(), String> {
    let label = window.label();
    if label == "main"
        || label == screenshot::toast::TOAST_LABEL
        || label == screen_recorder::RECORDER_LABEL
        || label.starts_with(screenshot::pin::PIN_WINDOW_PREFIX)
    {
        Ok(())
    } else {
        Err("Command is not permitted from this window.".to_string())
    }
}

fn require_any_known_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    let label = window.label();
    if label == "main"
        || label == pill::PILL_LABEL
        || label == pill::panel::LABEL
        || label == scratchpad::SCRATCHPAD_LABEL
        || label == screenshot::toast::TOAST_LABEL
        || label == screen_recorder::RECORDER_LABEL
        || label.starts_with(screenshot::pin::PIN_WINDOW_PREFIX)
        || label.starts_with("note-")
        || label.starts_with("editor-")
        || label.starts_with("git-")
    {
        Ok(())
    } else {
        Err("Command is not permitted from this window.".to_string())
    }
}

#[tauri::command]
fn get_vault_dir(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<String, String> {
    require_main_window(&window)?;
    Ok(state
        .storage
        .active_vault_dir()
        .to_string_lossy()
        .into_owned())
}

#[tauri::command]
async fn get_vault_tree(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<VaultEntry>, String> {
    require_main_or_note_window(&window)?;
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        storage.list_vault_tree().map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Failed to read vault".to_string())?
}

#[tauri::command]
async fn read_note(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    path: String,
) -> Result<NoteDocument, String> {
    require_main_or_note_window(&window)?;
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || storage.read_note(&path).map_err(|e| e.to_string()))
        .await
        .map_err(|_| "Failed to read note".to_string())?
}

#[tauri::command]
fn note_dirty(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    path: String,
    dirty: bool,
) -> Result<(), String> {
    require_main_or_note_window(&window)?;
    let file = state
        .storage
        .resolve_vault_path(&path)
        .map_err(|e| e.to_string())?;
    vault_guard::commit().mark(window.label(), &file, dirty);
    Ok(())
}

#[tauri::command]
fn sync_note_draft(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
    content: String,
    base_version: String,
    dirty: bool,
) -> Result<note_broker::NoteDraftEvent, String> {
    require_main_or_note_window(&window)?;
    let file = state
        .storage
        .resolve_vault_path(&path)
        .map_err(|e| e.to_string())?;
    let name = file
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&path)
        .to_string();
    let source_window = window.label().to_string();
    vault_guard::commit().mark(&source_window, &file, dirty);
    let event = note_broker::update_draft(
        &file,
        path,
        name,
        content,
        base_version,
        dirty,
        source_window.clone(),
    );
    // Emit only to peer note windows ("main" and "note-*") so auxiliary windows
    // (pill, scratchpad, editor, git, toast, pin) are not woken on every keystroke.
    for target in app.webview_windows().keys() {
        if target != &source_window && (target == "main" || target.starts_with("note-")) {
            let _ = app.emit_to(target, "rbox-note-draft", &event);
        }
    }
    Ok(event)
}

#[tauri::command]
fn get_live_note_draft(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    path: String,
) -> Result<Option<note_broker::NoteDraftEvent>, String> {
    require_main_or_note_window(&window)?;
    let file = state
        .storage
        .resolve_vault_path(&path)
        .map_err(|e| e.to_string())?;
    Ok(note_broker::get_draft(&file))
}

#[tauri::command]
async fn save_note(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
    content: String,
    expected_version: String,
) -> Result<NoteDocument, String> {
    require_main_or_note_window(&window)?;
    let storage = state.storage.clone();
    let source_window = window.label().to_string();
    let app_handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = vault_guard::commit();
        let file = storage.resolve_vault_path(&path).map_err(|e| e.to_string())?;
        let current = storage.read_note(&path).map_err(|e| e.to_string())?;
        if current.version != expected_version {
            if current.content == content {
                guard.mark(&source_window, &file, false);
                if note_broker::get_draft(&file).is_some() {
                    let event = note_broker::record_save(&file, current.clone(), source_window);
                    let _ = app_handle.emit("rbox-note-updated", event);
                }
                return Ok(current);
            }
            return Err("This note changed on disk. Your draft is still open. Copy your changes before reloading.".into());
        }
        let saved = storage.save_note(&path, &content).map_err(|e| e.to_string())?;
        guard.mark(&source_window, &file, false);
        let had_draft = note_broker::get_draft(&file).is_some();
        if saved.version != current.version || had_draft {
            let event = note_broker::record_save(&file, saved.clone(), source_window);
            let _ = app_handle.emit("rbox-note-updated", event);
        }
        Ok(saved)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn create_note(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    path: String,
    content: Option<String>,
) -> Result<NoteDocument, String> {
    require_main_window(&window)?;
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _write = vault_guard::commit();
        storage
            .create_note(&path, content.as_deref())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Failed to create note".to_string())?
}

#[tauri::command]
fn create_note_folder(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    path: String,
) -> Result<String, String> {
    require_main_window(&window)?;
    state
        .storage
        .create_folder(&path)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn rename_note_entry(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    old_path: String,
    new_path: String,
) -> Result<String, String> {
    require_main_window(&window)?;
    let storage = state.storage.clone();
    let app_handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let guard = vault_guard::commit();
        let file = storage
            .resolve_vault_path(&old_path)
            .map_err(|e| e.to_string())?;
        guard.ensure_saved(&file)?;
        let broker_key = note_broker::canonical_key(&file);
        let renamed = storage
            .rename_entry(&old_path, &new_path)
            .map_err(|e| e.to_string())?;
        drop(guard);
        note_broker::remove_by_key(&broker_key);
        let _ = app_handle.emit(
            "rbox-note-renamed",
            serde_json::json!({ "oldPath": old_path, "newPath": renamed }),
        );
        Ok(renamed)
    })
    .await
    .map_err(|_| "Failed to rename note entry".to_string())?
}

#[tauri::command]
async fn delete_note_entry(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<(), String> {
    require_main_window(&window)?;
    let storage = state.storage.clone();
    let app_handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let guard = vault_guard::commit();
        let file = storage
            .resolve_vault_path(&path)
            .map_err(|e| e.to_string())?;
        guard.ensure_saved(&file)?;
        let broker_key = note_broker::canonical_key(&file);
        storage.delete_entry(&path).map_err(|e| e.to_string())?;
        drop(guard);
        note_broker::remove_by_key(&broker_key);
        let _ = app_handle.emit("rbox-note-deleted", serde_json::json!({ "path": path }));
        Ok(())
    })
    .await
    .map_err(|_| "Failed to delete note entry".to_string())?
}

#[tauri::command]
async fn search_notes(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    request: NoteSearchRequest,
) -> Result<Vec<NoteSearchResult>, String> {
    require_main_window(&window)?;
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        storage.search_notes(&request).map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Note search task failed".to_string())?
}

#[tauri::command]
fn reveal_note_in_os(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    path: String,
) -> Result<(), String> {
    require_main_or_note_window(&window)?;
    let full = state
        .storage
        .resolve_vault_path(&path)
        .map_err(|e| e.to_string())?;
    os_nav::reveal_in_explorer(&full.to_string_lossy())
}

fn note_window_label(rel_path: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(rel_path.to_lowercase().as_bytes());
    let digest = hex::encode(hasher.finalize());
    format!("note-{}", &digest[..12])
}

fn shutdown_app(app: &tauri::AppHandle) {
    continue_shutdown(app, None);
}

fn continue_shutdown(app: &tauri::AppHandle, closed: Option<&str>) {
    let unsaved = vault_guard::commit().unsaved_window();
    if let Some(note) = unsaved.and_then(|label| app.get_webview_window(&label)) {
        let _ = note.show();
        let _ = note.set_focus();
        let _ = note.emit("rbox-quit-pending", ());
        return;
    }
    if editor::request_quit(app, closed) {
        return;
    }
    {
        // Wait only for the current disk operation. Later sync writes will defer.
        let _write = vault_guard::commit();
        EXIT_CONFIRMED.store(true, Ordering::SeqCst);
    }
    app.state::<clipboard::ClipboardState>().stop();
    app.state::<pill::PillRuntime>().stop_all();
    app.state::<media::MediaState>().stop_all();
    app.state::<gif_tools::GifState>().stop_all();
    app.state::<pdf_tools::PdfState>().stop_all();
    app.state::<image_optimizer::ImageOptimizerState>()
        .stop_all();
    app.state::<archive_tools::ArchiveState>().stop_all();
    app.state::<api_client::ApiClientState>().stop_all();
    app.state::<terminal::Sessions>().close_all();
    screenshot::pin::close_all_pinned_windows(app);
    app.state::<screen_recorder::ScreenRecorderState>()
        .cancel_and_cleanup(app);
    if let Some(toast_win) = app.get_webview_window(screenshot::toast::TOAST_LABEL) {
        let _ = toast_win.close();
    }
    app.exit(0);
}

#[tauri::command]
fn confirm_exit_app(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<(), String> {
    require_main_window(&window)?;
    shutdown_app(&app);
    Ok(())
}

#[tauri::command]
fn set_window_zoom(window: tauri::WebviewWindow, scale_factor: f64) -> Result<(), String> {
    let label = window.label();
    if label != "main"
        && !label.starts_with("note-")
        && !label.starts_with("editor-")
        && !label.starts_with("git-")
    {
        return Err("Command is not permitted from this window.".to_string());
    }
    if !scale_factor.is_finite() {
        return Err("Invalid zoom factor.".to_string());
    }
    window
        .set_zoom(scale_factor.clamp(0.5, 2.0))
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn open_note_window(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<(), String> {
    require_main_or_note_window(&window)?;
    let storage = state.storage.clone();
    let doc = tauri::async_runtime::spawn_blocking(move || {
        storage.read_note(&path).map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Failed reading note".to_string())??;
    let label = note_window_label(&doc.path);

    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let init_script = format!(
        "window.__RBOX_NOTE_PATH__ = {};",
        serde_json::to_string(&doc.path).map_err(|e| e.to_string())?
    );

    let mut builder = WebviewWindowBuilder::new(&app, label, WebviewUrl::App("index.html".into()))
        .title(format!("{} — Luremo", doc.name))
        .inner_size(760.0, 620.0)
        .min_inner_size(420.0, 320.0)
        .resizable(true)
        .transparent(true)
        .decorations(false)
        .initialization_script(&init_script);

    // Let WebView2 compose the transparent note directly, without a second
    // backing bitmap or the frameless DWM shadow retaining the old bounds.
    #[cfg(windows)]
    {
        builder = builder.no_redirection_bitmap(true).shadow(false);
    }

    if let Some(args) = app
        .config()
        .app
        .windows
        .first()
        .and_then(|w| w.additional_browser_args.as_deref())
    {
        builder = builder.additional_browser_args(args);
    }

    if let (Some(px), Some(py)) = (x, y) {
        if px.is_finite() && py.is_finite() {
            builder = builder.position(px - 120.0, py - 24.0);
        } else {
            builder = builder.center();
        }
    } else {
        builder = builder.center();
    }

    builder.build().map_err(|e| e.to_string())?;
    Ok(())
}

fn editor_window_label(root: &str) -> String {
    if root.is_empty() {
        return "editor-standalone".to_owned();
    }
    let normalized = root
        .trim()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_lowercase();
    let mut hasher = Sha256::new();
    hasher.update(normalized.as_bytes());
    let digest = hex::encode(hasher.finalize());
    format!("editor-{}", &digest[..12])
}

fn git_window_label(root: &str) -> String {
    if root.is_empty() {
        return "git-standalone".to_owned();
    }
    let normalized = root
        .trim()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_lowercase();
    let mut hasher = Sha256::new();
    hasher.update(normalized.as_bytes());
    let digest = hex::encode(hasher.finalize());
    format!("git-{}", &digest[..12])
}

pub(crate) fn parse_open_editor_arg<I, S>(args: I) -> Option<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut iter = args.into_iter();
    while let Some(arg) = iter.next() {
        let s = arg.as_ref();
        if s == "--open-editor" {
            let next = iter.next()?;
            let trimmed = next.as_ref().trim();
            if !trimmed.is_empty() && trimmed != "--" {
                return Some(trimmed.to_string());
            }
            return None;
        }
        if let Some(rest) = s.strip_prefix("--open-editor=") {
            let trimmed = rest.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
            return None;
        }
    }
    None
}

fn strip_matching_quotes(raw: &str) -> &str {
    if raw.len() >= 2 && raw.starts_with('"') && raw.ends_with('"') {
        raw[1..raw.len() - 1].trim()
    } else {
        raw
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct EditorTarget {
    pub(crate) display_root: String,
    pub(crate) folder_name: String,
    pub(crate) initial_file: Option<String>,
}

fn format_display_path(path: &std::path::Path) -> String {
    let s = path.to_string_lossy().into_owned();
    #[cfg(windows)]
    {
        s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
    }
    #[cfg(not(windows))]
    {
        s
    }
}

fn folder_name_for_root(display_root: &str) -> String {
    std::path::Path::new(display_root)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| display_root.to_string())
}

pub(crate) fn resolve_editor_target(raw: &str) -> Result<EditorTarget, String> {
    let trimmed = strip_matching_quotes(raw.trim());
    if trimmed.is_empty() {
        return Err("Project root is empty.".to_string());
    }
    if app_icons::is_unc_or_device_path(trimmed) {
        return Err("Network/UNC project roots are not allowed.".to_string());
    }
    let path = std::path::Path::new(trimmed);
    if !path.is_absolute() {
        return Err("Selected project root folder or file does not exist.".to_string());
    }
    if path.is_dir() {
        let root_canon = std::fs::canonicalize(path)
            .map_err(|_| "Selected project root folder could not be resolved.".to_string())?;
        let display_root = format_display_path(&root_canon);
        let folder_name = folder_name_for_root(&display_root);
        return Ok(EditorTarget {
            display_root,
            folder_name,
            initial_file: None,
        });
    }
    if path.is_file() {
        let file_canon = std::fs::canonicalize(path)
            .map_err(|_| "Selected file could not be resolved.".to_string())?;
        let parent = file_canon
            .parent()
            .ok_or_else(|| "Selected file has no parent folder.".to_string())?;
        let display_root = format_display_path(parent);
        let folder_name = folder_name_for_root(&display_root);
        let initial_file = Some(format_display_path(&file_canon));
        return Ok(EditorTarget {
            display_root,
            folder_name,
            initial_file,
        });
    }
    Err("Selected project root folder or file does not exist.".to_string())
}

pub(crate) fn resolve_editor_root(raw: &str) -> Result<(String, String), String> {
    let trimmed = strip_matching_quotes(raw.trim());
    if trimmed.is_empty() {
        return Err("Project root is empty.".to_string());
    }
    if app_icons::is_unc_or_device_path(trimmed) {
        return Err("Network/UNC project roots are not allowed.".to_string());
    }
    let root_path = std::path::Path::new(trimmed);
    if !root_path.is_absolute() || !root_path.is_dir() {
        return Err("Selected project root folder does not exist.".to_string());
    }
    let root_canon = std::fs::canonicalize(root_path)
        .map_err(|_| "Selected project root folder could not be resolved.".to_string())?;
    let display_root = format_display_path(&root_canon);
    let folder_name = folder_name_for_root(&display_root);
    Ok((display_root, folder_name))
}

pub(crate) fn build_main_window(
    app: &tauri::AppHandle,
    visible: bool,
) -> Result<tauri::WebviewWindow, String> {
    let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Luremo")
        .inner_size(1200.0, 780.0)
        .min_inner_size(820.0, 540.0)
        .center()
        .resizable(true)
        .transparent(true)
        .decorations(false)
        .visible(visible);

    if let Some(cfg) = app.config().app.windows.first() {
        if let Some(args) = cfg.additional_browser_args.as_deref() {
            builder = builder.additional_browser_args(args);
        }
        if let Some(bg) = cfg.background_color {
            builder = builder.background_color(bg);
        }
    }

    builder.build().map_err(|e| e.to_string())
}

pub(crate) fn open_or_focus_code_editor(app: &tauri::AppHandle, root: &str) -> Result<(), String> {
    let target = if root.is_empty() {
        EditorTarget {
            display_root: String::new(),
            folder_name: "Code".to_owned(),
            initial_file: None,
        }
    } else {
        resolve_editor_target(root)?
    };
    let display_root = target.display_root;
    let folder_name = target.folder_name;
    let initial_files: Vec<String> = target.initial_file.into_iter().collect();
    let label = editor_window_label(&display_root);
    if let Some(existing) = app.get_webview_window(&label) {
        if !initial_files.is_empty() {
            editor::queue_pending_files(app, existing.label(), &initial_files);
            let _ = existing.emit_to(existing.label(), "editor-files", initial_files);
        }
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let init_script = format!(
        "window.__RBOX_WINDOW__ = 'editor'; window.__RBOX_EDITOR_ROOT__ = {}; window.__RBOX_EDITOR_FILES__ = {};",
        serde_json::to_string(&display_root).map_err(|e| e.to_string())?,
        serde_json::to_string(&initial_files).map_err(|e| e.to_string())?,
    );

    let mut builder = WebviewWindowBuilder::new(
        app,
        label,
        WebviewUrl::App("index.html?window=editor".into()),
    )
    .title(format!("{} — Luremo Editor", folder_name))
    .inner_size(1280.0, 800.0)
    .min_inner_size(720.0, 480.0)
    .resizable(true)
    .transparent(true)
    .decorations(false)
    .center()
    .initialization_script(&init_script);

    if let Some(args) = app
        .config()
        .app
        .windows
        .first()
        .and_then(|w| w.additional_browser_args.as_deref())
    {
        builder = builder.additional_browser_args(args);
    }

    let win = builder.build().map_err(|e| e.to_string())?;
    let _ = win.set_focus();
    Ok(())
}

fn ensure_main_window_and_focus_terminal(app: &tauri::AppHandle, root: &str) -> Result<(), String> {
    let (display_root, _) = resolve_editor_root(root)?;
    let state = app.state::<AppState>();
    if let Ok(mut guard) = state.pending_terminal_focus.lock() {
        *guard = Some(display_root.clone());
    }
    mark_main_shown();
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
        let _ = main_win.emit("rbox-focus-terminal-root", &display_root);
    } else {
        let win = build_main_window(app, true)?;
        let _ = win.set_focus();
    }
    Ok(())
}

#[tauri::command]
async fn open_code_editor_window(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    root: String,
) -> Result<(), String> {
    require_main_or_editor_window(&window)?;
    open_or_focus_code_editor(&app, &root)
}

pub(crate) fn open_or_focus_git_window(
    app: &tauri::AppHandle,
    root: &str,
    roots: Vec<String>,
) -> Result<(), String> {
    let (display_root, folder_name) = resolve_editor_root(root)?;
    let mut roots_list: Vec<String> = Vec::new();
    let mut push_unique = |candidate: &str| {
        let trimmed = candidate.trim();
        if trimmed.is_empty() {
            return;
        }
        let norm = trimmed
            .replace('\\', "/")
            .trim_end_matches('/')
            .to_lowercase();
        let exists = roots_list.iter().any(|existing| {
            existing
                .replace('\\', "/")
                .trim_end_matches('/')
                .to_lowercase()
                == norm
        });
        if !exists {
            roots_list.push(trimmed.to_string());
        }
    };
    push_unique(&display_root);
    for item in &roots {
        push_unique(item);
    }

    let label = git_window_label(&display_root);
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.emit_to(existing.label(), "git-window-roots", &roots_list);
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let init_script = format!(
        "window.__RBOX_WINDOW__ = 'git'; window.__RBOX_GIT_ROOT__ = {}; window.__RBOX_GIT_ROOTS__ = {};",
        serde_json::to_string(&display_root).map_err(|e| e.to_string())?,
        serde_json::to_string(&roots_list).map_err(|e| e.to_string())?,
    );

    let mut builder = WebviewWindowBuilder::new(
        app,
        label,
        WebviewUrl::App("index.html?window=git".into()),
    )
    .title(format!("{} — Luremo Git", folder_name))
    .inner_size(1160.0, 760.0)
    .min_inner_size(760.0, 500.0)
    .resizable(true)
    .transparent(true)
    .decorations(false)
    .center()
    .initialization_script(&init_script);

    #[cfg(windows)]
    {
        builder = builder.no_redirection_bitmap(true).shadow(false);
    }

    if let Some(args) = app
        .config()
        .app
        .windows
        .first()
        .and_then(|w| w.additional_browser_args.as_deref())
    {
        builder = builder.additional_browser_args(args);
    }

    let win = builder.build().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::Graphics::Dwm::{
            DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE,
            DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DWM_WINDOW_CORNER_PREFERENCE,
        };
        if let Ok(hwnd) = win.hwnd() {
            let hwnd = HWND(hwnd.0);
            let corner = DWMWCP_DONOTROUND;
            let border_color: u32 = DWMWA_COLOR_NONE;
            unsafe {
                let _ = DwmSetWindowAttribute(
                    hwnd,
                    DWMWA_WINDOW_CORNER_PREFERENCE,
                    &corner as *const DWM_WINDOW_CORNER_PREFERENCE as *const core::ffi::c_void,
                    std::mem::size_of::<DWM_WINDOW_CORNER_PREFERENCE>() as u32,
                );
                let _ = DwmSetWindowAttribute(
                    hwnd,
                    DWMWA_BORDER_COLOR,
                    &border_color as *const u32 as *const core::ffi::c_void,
                    std::mem::size_of::<u32>() as u32,
                );
            }
        }
    }
    let _ = win.set_focus();
    Ok(())
}

#[tauri::command]
async fn open_git_window(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    root: String,
    roots: Option<Vec<String>>,
) -> Result<(), String> {
    require_main_or_editor_window(&window)?;
    open_or_focus_git_window(&app, &root, roots.unwrap_or_default())
}

#[tauri::command]
async fn open_main_terminal_for_root(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    root: String,
) -> Result<(), String> {
    require_main_or_editor_window(&window)?;
    ensure_main_window_and_focus_terminal(&app, &root)
}

#[tauri::command]
fn consume_pending_terminal_focus(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    require_main_window(&window)?;
    Ok(state
        .pending_terminal_focus
        .lock()
        .ok()
        .and_then(|mut g| g.take()))
}

#[tauri::command]
fn get_settings(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<AppSettings, String> {
    require_any_known_window(&window)?;
    state.storage.get_settings().map_err(|e| e.to_string())
}

#[tauri::command]
fn save_settings(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    require_main_window(&window)?;
    let current = state.storage.get_settings().map_err(|e| e.to_string())?;
    let _switch = if settings.vault_path != current.vault_path {
        Some(
            state
                .sync_lock
                .try_lock()
                .map_err(|_| "Wait for sync to finish before switching vaults.")?,
        )
    } else {
        None
    };
    let _write = vault_guard::commit();
    if _switch.is_some() {
        if _write.has_any_dirty() {
            return Err("Save open drafts before switching vaults.".into());
        }
        if window
            .app_handle()
            .webview_windows()
            .keys()
            .any(|k| k.starts_with("note-"))
        {
            return Err("Close detached notes before switching vaults.".into());
        }
        let mut sync = state.storage.load_sync_state().map_err(|e| e.to_string())?;
        if sync.repo.is_some() && sync.vault_dir.is_none() {
            sync.vault_dir = Some(
                state
                    .storage
                    .active_vault_dir()
                    .to_string_lossy()
                    .into_owned(),
            );
            state
                .storage
                .save_sync_state(&sync)
                .map_err(|e| e.to_string())?;
        }
    }
    let saved = state
        .storage
        .save_settings(&settings)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("rbox-theme-updated", &saved.theme);
    Ok(saved)
}

#[tauri::command]
fn get_desktop_preferences(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<DesktopPreferences, String> {
    require_main_window(&window)?;
    state
        .storage
        .get_desktop_preferences()
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_desktop_preferences(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    preferences: DesktopPreferences,
) -> Result<DesktopPreferences, String> {
    require_main_window(&window)?;
    let has_pill = preferences.pill.is_some();
    let storage = state.storage.clone();
    let saved = tauri::async_runtime::spawn_blocking(move || {
        storage
            .save_desktop_preferences(&preferences, true)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Failed to save desktop preferences".to_string())??;
    if has_pill {
        if let Some(ref cfg) = saved.pill {
            let _ = pill::apply_pill_config(&app, cfg);
            let _ = app.emit("pill-config-updated", cfg);
        }
    }
    Ok(saved)
}

#[tauri::command]
fn get_terminal_profiles(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<serde_json::Value>, String> {
    require_main_window(&window)?;
    state
        .storage
        .get_terminal_profiles()
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_terminal_profiles(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    profiles: serde_json::Value,
) -> Result<serde_json::Value, String> {
    require_main_window(&window)?;
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _write = vault_guard::commit();
        storage
            .save_terminal_profiles(&profiles)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Failed to save terminal profiles".to_string())?
}

#[tauri::command]
fn get_bookmarks(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<serde_json::Value>, String> {
    require_main_window(&window)?;
    state.storage.get_bookmarks().map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_bookmarks(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    bookmarks: serde_json::Value,
) -> Result<serde_json::Value, String> {
    require_main_window(&window)?;
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _write = vault_guard::commit();
        storage.save_bookmarks(&bookmarks).map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Failed to save bookmarks".to_string())?
}

#[tauri::command]
fn get_autostart(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<bool, String> {
    require_main_window(&window)?;
    #[cfg(desktop)]
    {
        use tauri_plugin_autostart::ManagerExt;
        app.autolaunch().is_enabled().map_err(|e| e.to_string())
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Ok(false)
    }
}

#[tauri::command]
fn set_autostart(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    enabled: bool,
) -> Result<bool, String> {
    require_main_window(&window)?;
    #[cfg(desktop)]
    {
        use tauri_plugin_autostart::ManagerExt;
        let manager = app.autolaunch();
        if enabled {
            manager.enable().map_err(|e| e.to_string())?;
        } else {
            manager.disable().map_err(|e| e.to_string())?;
        }
        manager.is_enabled().map_err(|e| e.to_string())
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, enabled);
        Err("Autostart is only supported on desktop platforms.".to_string())
    }
}

#[tauri::command]
fn open_folder_in_explorer(window: tauri::WebviewWindow, path: String) -> Result<(), String> {
    require_main_or_editor_window(&window)?;
    os_nav::open_folder_in_explorer(&path)
}

#[tauri::command]
async fn detect_installed_ides(
    window: tauri::WebviewWindow,
) -> Result<Vec<os_nav::DetectedIde>, String> {
    require_main_window(&window)?;
    Ok(
        tauri::async_runtime::spawn_blocking(os_nav::detect_installed_ides)
            .await
            .unwrap_or_default(),
    )
}

#[tauri::command]
async fn open_folder_in_ide(
    window: tauri::WebviewWindow,
    folder: String,
    command: String,
    args: Option<String>,
) -> Result<(), String> {
    require_main_or_editor_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        os_nav::open_folder_in_ide(&folder, &command, args.as_deref())
    })
    .await
    .map_err(|_| "Failed to launch IDE".to_string())?
}

#[tauri::command]
async fn open_project_file_in_ide(
    window: tauri::WebviewWindow,
    root: String,
    rel_path: String,
    command: String,
    args: Option<String>,
) -> Result<(), String> {
    require_main_or_editor_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        os_nav::open_project_file_in_ide(&root, &rel_path, &command, args.as_deref())
    })
    .await
    .map_err(|_| "Failed to launch IDE".to_string())?
}

#[tauri::command]
async fn open_external_terminal(
    window: tauri::WebviewWindow,
    path: String,
    shell: Option<String>,
) -> Result<(), String> {
    require_main_or_editor_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        os_nav::open_external_terminal(&path, shell.as_deref())
    })
    .await
    .map_err(|_| "Failed to open external terminal".to_string())?
}

// Temporarily disable GitHub browser (Device Flow OAuth) sign-in.
const GITHUB_BROWSER_SIGN_IN_ENABLED: bool = false;
const GITHUB_BROWSER_SIGN_IN_DISABLED_MSG: &str =
    "GitHub browser sign-in is temporarily disabled. Please connect with a GitHub personal access token instead.";

#[tauri::command]
async fn github_device_flow_start(
    window: tauri::WebviewWindow,
    client_id: String,
) -> Result<DeviceCodeStart, String> {
    require_main_window(&window)?;
    if !GITHUB_BROWSER_SIGN_IN_ENABLED {
        return Err(GITHUB_BROWSER_SIGN_IN_DISABLED_MSG.to_string());
    }
    auth::device_flow_start(&client_id).await
}

#[tauri::command]
async fn github_device_flow_poll(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    client_id: String,
    device_code: String,
) -> Result<DevicePollResult, String> {
    require_main_window(&window)?;
    let _account = state.sync_lock.lock().await;
    if !GITHUB_BROWSER_SIGN_IN_ENABLED {
        return Err(GITHUB_BROWSER_SIGN_IN_DISABLED_MSG.to_string());
    }
    let res = auth::device_flow_poll(&client_id, &device_code).await?;
    if let Some(ref user) = res.user {
        state.auth_gen.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut guard) = state.cached_user.lock() {
            *guard = Some(user.clone());
        }
    }
    Ok(res)
}

#[tauri::command]
async fn github_login_with_token(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    token: String,
) -> Result<GitHubUser, String> {
    require_main_window(&window)?;
    let _account = state.sync_lock.lock().await;
    let user = auth::login_with_token(&token).await?;
    state.auth_gen.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut guard) = state.cached_user.lock() {
        *guard = Some(user.clone());
    }
    Ok(user)
}

#[tauri::command]
async fn github_logout(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), String> {
    require_main_window(&window)?;
    let _account = state.sync_lock.lock().await;
    state.auth_gen.fetch_add(1, Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(auth::delete_token)
        .await
        .map_err(|_| "Failed clearing token".to_string())??;
    if let Ok(mut guard) = state.cached_user.lock() {
        *guard = None;
    }
    state.auth_gen.fetch_add(1, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
async fn github_list_repos(window: tauri::WebviewWindow) -> Result<Vec<GitHubRepo>, String> {
    require_main_window(&window)?;
    github_sync::list_repos().await
}

#[tauri::command]
async fn github_create_sync_repo(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    name: String,
    is_private: bool,
    description: Option<String>,
) -> Result<SyncRepoTarget, String> {
    require_main_window(&window)?;
    let _guard = state.sync_lock.lock().await;
    github_sync::create_sync_repo(&state.storage, &name, is_private, description.as_deref()).await
}

#[tauri::command]
async fn github_select_sync_repo(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    target: SyncRepoTarget,
) -> Result<SyncRepoTarget, String> {
    require_main_window(&window)?;
    let _guard = state.sync_lock.lock().await;
    github_sync::select_sync_repo(&state.storage, target)
}

#[tauri::command]
async fn sync_now(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<SyncReport, String> {
    require_main_window(&window)?;
    let _guard = state
        .sync_lock
        .try_lock()
        .map_err(|_| "Another sync operation is active.")?;
    let os_prefs_path = OsKind::current().desktop_preferences_repo_path();
    let mut desktop_updated = false;
    let report = github_sync::sync_with_updates(&state.storage, |paths| {
        if paths.iter().any(|p| p == os_prefs_path) {
            desktop_updated = true;
        }
        let _ = window.emit("vault-files-updated", paths);
    })
    .await?;
    if desktop_updated {
        if let Ok(cfg) = state.storage.get_pill_config() {
            let _ = pill::apply_pill_config(&app, &cfg);
            let _ = app.emit("pill-config-updated", &cfg);
        }
    }
    Ok(report)
}

#[tauri::command]
async fn github_list_branches(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<GitBranchInfo>, String> {
    require_main_window(&window)?;
    github_sync::list_branches(&state.storage).await
}

#[tauri::command]
async fn github_list_commits(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    branch: Option<String>,
) -> Result<Vec<GitCommitInfo>, String> {
    require_main_window(&window)?;
    github_sync::list_commits(&state.storage, branch.as_deref()).await
}

#[tauri::command]
async fn github_preview_commit_settings(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    commit_sha: String,
) -> Result<CommitSettingsPreview, String> {
    require_main_window(&window)?;
    github_sync::preview_commit_settings(&state.storage, &commit_sha).await
}

#[tauri::command]
async fn github_push_settings_now(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<String, String> {
    require_main_window(&window)?;
    let _guard = state.sync_lock.lock().await;
    github_sync::push_settings_now(&state.storage).await
}

#[tauri::command]
async fn resolve_sync_conflict(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    repo_path: String,
    resolution: ConflictResolution,
    local_hash: String,
    remote_hash: String,
) -> Result<(), String> {
    require_main_window(&window)?;
    let _guard = state.sync_lock.lock().await;
    github_sync::resolve_conflict(
        &state.storage,
        &repo_path,
        resolution,
        &local_hash,
        &remote_hash,
    )
    .await?;
    if resolution != ConflictResolution::KeepLocal {
        if OsKind::from_desktop_preferences_repo_path(&repo_path) == Some(OsKind::current()) {
            if let Ok(cfg) = state.storage.get_pill_config() {
                let _ = pill::apply_pill_config(&app, &cfg);
                let _ = app.emit("pill-config-updated", &cfg);
            }
        }
        let _ = window.emit("vault-files-updated", vec![repo_path]);
    }
    Ok(())
}

#[tauri::command]
async fn get_sync_status(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<SyncStatusSummary, String> {
    require_main_window(&window)?;
    let storage = state.storage.clone();
    let req_auth_gen = state.auth_gen.load(Ordering::SeqCst);
    let (sync_state, token, pending, vault_dir) = tauri::async_runtime::spawn_blocking(move || {
        let sync_state = storage.load_sync_state().map_err(|e| e.to_string())?;
        let token = auth::load_token().map_err(|e| e.to_string())?;
        let pending = github_sync::count_pending_local_changes(&storage, &sync_state);
        let vault_dir = storage.active_vault_dir().to_string_lossy().to_string();
        Ok::<_, String>((sync_state, token, pending, vault_dir))
    })
    .await
    .map_err(|_| "Failed reading sync status".to_string())??;

    if req_auth_gen != state.auth_gen.load(Ordering::SeqCst) {
        return Err("Account changed during status check".into());
    }
    let user = if let Some(tok) = token {
        let cached = state.cached_user.lock().ok().and_then(|g| g.clone());
        if cached.is_some() {
            cached
        } else {
            match auth::fetch_authenticated_user(&tok).await {
                Ok(u) => {
                    if let Ok(mut guard) = state.cached_user.lock() {
                        if state.auth_gen.load(Ordering::SeqCst) == req_auth_gen {
                            *guard = Some(u.clone());
                        }
                    }
                    Some(u)
                }
                Err(error) => return Err(error.to_string()),
            }
        }
    } else {
        None
    };

    let os = OsKind::current();

    if req_auth_gen != state.auth_gen.load(Ordering::SeqCst) {
        return Err("Account changed during status check".into());
    }
    let current = state.storage.load_sync_state().map_err(|e| e.to_string())?;
    if vault_dir != state.storage.active_vault_dir().to_string_lossy()
        || current
            .repo
            .as_ref()
            .map(|r| (&r.owner, &r.repo, &r.branch))
            != sync_state
                .repo
                .as_ref()
                .map(|r| (&r.owner, &r.repo, &r.branch))
    {
        return Err("Sync destination changed during status check".into());
    }
    Ok(SyncStatusSummary {
        connected: user.is_some(),
        user,
        repo: sync_state.repo,
        last_synced_at: sync_state.last_synced_at,
        pending_local_changes: pending.unwrap_or_default(),
        scan_failed: pending.is_none(),
        pending_reviews: sync_state.pending_reviews.len(),
        history: sync_state.history,
        current_os: os,
        current_os_label: os.label().to_string(),
        vault_dir,
    })
}

fn setup_tray(app: &tauri::App, pill_enabled: bool) -> tauri::Result<()> {
    let open_item = MenuItem::with_id(app, "open", "Open Luremo", true, None::<&str>)?;
    let toggle_pill_item = CheckMenuItem::with_id(
        app,
        "toggle_pill",
        "Show Desktop Pill",
        true,
        pill_enabled,
        None::<&str>,
    )?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_item, &toggle_pill_item, &sep, &quit_item])?;

    app.state::<pill::PillRuntime>()
        .set_tray_toggle_item(toggle_pill_item);

    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("Luremo")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => {
                let _ = pill::focus_main_window(app, None);
            }
            "toggle_pill" => {
                let app_clone = app.clone();
                tauri::async_runtime::spawn(async move {
                    let storage = app_clone.state::<AppState>().storage.clone();
                    let updated = tauri::async_runtime::spawn_blocking(move || {
                        storage
                            .update_pill_config(|cfg| {
                                cfg.enabled = !cfg.enabled;
                                true
                            })
                            .ok()
                            .flatten()
                    })
                    .await
                    .ok()
                    .flatten();
                    if let Some(saved) = updated {
                        let _ = pill::apply_pill_config(&app_clone, &saved);
                        let _ = app_clone.emit("pill-config-updated", &saved);
                    }
                });
            }
            "quit" => {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.show();
                    let _ = main.set_focus();
                    let _ = main.emit("rbox-close-save-request", ());
                } else {
                    shutdown_app(app);
                }
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let _ = pill::focus_main_window(tray.app_handle(), None);
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    let _ = builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default().manage(editor::Editors::default());

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(root) = parse_open_editor_arg(argv.iter().skip(1)) {
                let app_handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(err) = open_or_focus_code_editor(&app_handle, &root) {
                        eprintln!("Failed to open code editor from CLI args: {err}");
                    }
                });
                return;
            }
            if argv.iter().any(|a| a == "--autostart") {
                return;
            }
            let _ = pill::focus_main_window(app, None);
        }));
    }

    builder = builder
        .manage(project_fs::Searches::default())
        .manage(terminal::Sessions::default())
        .manage(desktop::Monitor::default())
        .manage(pill::PillRuntime::default())
        .manage(now_playing::NowPlayingState::default())
        .manage(clipboard::ClipboardState::default())
        .manage(hotkeys::HotkeyRegistry::default())
        .manage(scratchpad::ScratchpadRuntime)
        .manage(screenshot::ScreenshotRuntime::default())
        .manage(screenshot::pin::PinnedShots::default())
        .manage(screenshot::toast::ToastState::default())
        .manage(screen_recorder::ScreenRecorderState::default())
        .manage(ports::PortsState::default())
        .manage(media::MediaState::default())
        .manage(gif_tools::GifState::default())
        .manage(pdf_tools::PdfState::default())
        .manage(image_optimizer::ImageOptimizerState::default())
        .manage(archive_tools::ArchiveState::default())
        .manage(api_client::ApiClientState::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init());

    #[cfg(desktop)]
    {
        builder = builder
            .plugin(
                tauri_plugin_autostart::Builder::new()
                    .args(["--autostart"])
                    .build(),
            )
            .plugin(tauri_plugin_global_shortcut::Builder::new().build())
            .plugin(tauri_plugin_notification::init());
    }

    builder
        .on_menu_event(|app, event| {
            pill::handle_menu_event(app, event.id.as_ref());
        })
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve application data directory");
            let storage =
                StorageManager::new(data_dir).expect("failed to initialize Luremo local storage");
            let pill_cfg = storage.get_pill_config().unwrap_or_default();

            app.manage(AppState {
                storage,
                cached_user: Mutex::new(None),
                auth_gen: AtomicU64::new(0),
                sync_lock: tokio::sync::Mutex::new(()),
                pending_terminal_focus: Mutex::new(None),
            });

            if let Err(err) = setup_tray(app, pill_cfg.enabled) {
                eprintln!("Failed to initialize system tray: {err}");
            }

            app.state::<clipboard::ClipboardState>().start_watcher();

            #[cfg(desktop)]
            {
                // The main webview registers the user's locally saved Scratchpad binding.
                screenshot::register_configured_hotkeys(app.handle());
            }

            let open_editor_root = parse_open_editor_arg(std::env::args().skip(1));
            let launched_at_login = std::env::args().any(|a| a == "--autostart");
            if let Some(root) = open_editor_root {
                let app_handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(err) = open_or_focus_code_editor(&app_handle, &root) {
                        eprintln!("Failed to open code editor from launch args: {err}");
                        let _ = pill::focus_main_window(&app_handle, None);
                    }
                });
            } else if !launched_at_login {
                mark_main_shown();
                if let Some(main_win) = app.get_webview_window("main") {
                    let _ = main_win.show();
                    let _ = main_win.set_focus();
                }
            }

            if pill_cfg.enabled {
                let app_handle = app.handle().clone();
                let cfg_clone = pill_cfg.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(err) = pill::open_pill_window(&app_handle, &cfg_clone) {
                        eprintln!("Failed to open desktop pill window: {err}");
                    }
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            let label = window.label();
            if matches!(event, WindowEvent::Destroyed) {
                vault_guard::commit().forget(label);
                note_broker::forget_window(label);
                window.state::<project_fs::Searches>().cancel(label);
            }
            if label == scratchpad::SCRATCHPAD_LABEL {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    if !EXIT_CONFIRMED.load(Ordering::SeqCst) {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
                return;
            }

            if label == screenshot::toast::TOAST_LABEL {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    if !EXIT_CONFIRMED.load(Ordering::SeqCst) {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
                return;
            }

            if label == screen_recorder::RECORDER_LABEL {
                if let WindowEvent::Destroyed = event {
                    window
                        .state::<screen_recorder::ScreenRecorderState>()
                        .cancel_and_cleanup(window.app_handle());
                }
                return;
            }

            if label.starts_with(screenshot::pin::PIN_WINDOW_PREFIX) {
                if let WindowEvent::Destroyed = event {
                    screenshot::pin::cleanup_pinned_shot_by_label(window.app_handle(), label);
                }
                return;
            }

            if label == pill::panel::LABEL {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    if !EXIT_CONFIRMED.load(Ordering::SeqCst) {
                        api.prevent_close();
                        pill::panel::stop_watch(window.app_handle());
                        let _ = window.hide();
                        let _ = window.app_handle().emit_to(
                            pill::PILL_LABEL,
                            "pill-panel-closed",
                            (),
                        );
                    }
                }
                return;
            }
            if label == pill::PILL_LABEL {
                match event {
                    WindowEvent::Moved(pos) => {
                        pill::handle_pill_moved(window.app_handle(), *pos);
                    }
                    WindowEvent::CloseRequested { api, .. }
                        if !EXIT_CONFIRMED.load(Ordering::SeqCst) =>
                    {
                        api.prevent_close();
                    }
                    _ => {}
                }
                return;
            }

            if label.starts_with("git-") {
                return;
            }

            if label.starts_with("editor-") {
                if let WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                    editor::accept_drop(window, paths);
                }
                if let WindowEvent::Destroyed = event {
                    let sessions = window.state::<terminal::Sessions>().inner().clone();
                    let owner = label.to_string();
                    std::thread::spawn(move || sessions.close_for_window(&owner));

                    if editor::closed(window.app_handle(), label) {
                        continue_shutdown(window.app_handle(), Some(label));
                        return;
                    }
                    if !MAIN_EVER_SHOWN.load(Ordering::SeqCst) {
                        let app_handle = window.app_handle();
                        let other_editors_open = app_handle
                            .webview_windows()
                            .keys()
                            .any(|k| k.starts_with("editor-") && k != label);
                        if !other_editors_open {
                            let state = app_handle.state::<AppState>();
                            let pill_enabled = state
                                .storage
                                .get_pill_config()
                                .map(|c| c.enabled)
                                .unwrap_or(false);
                            let close_behavior = state
                                .storage
                                .get_settings()
                                .map(|s| s.effective_close_behavior().to_string())
                                .unwrap_or_else(|_| "saveAndClose".to_string());
                            if !pill_enabled && close_behavior != "tray" {
                                continue_shutdown(app_handle, Some(label));
                            }
                        }
                    }
                }
                return;
            }

            if let WindowEvent::CloseRequested { api, .. } = event {
                if label != "main" {
                    return;
                }
                if EXIT_CONFIRMED.load(Ordering::SeqCst) {
                    return;
                }
                let state = window.state::<AppState>();
                let behavior = state
                    .storage
                    .get_settings()
                    .map(|s| s.effective_close_behavior().to_string())
                    .unwrap_or_else(|_| "saveAndClose".to_string());
                match behavior.as_str() {
                    "tray" => {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    "saveAndClose" => {
                        api.prevent_close();
                        let _ = window.emit("rbox-close-save-request", ());
                    }
                    _ => {
                        // "closeWithoutSaving": exit entire app cleanly including any pill window
                        shutdown_app(window.app_handle());
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            usage::usage_keys,
            usage::set_usage_key,
            usage::read_usage,
            desktop::machine_stats,
            desktop::machine_processes,
            ports::machine_listening_ports,
            ports::terminate_local_process,
            ports::reveal_process_executable,
            desktop::installed_apps,
            desktop::launch_app,
            app_icons::app_icons,
            app_icons::clear_app_icon_cache,
            terminal::start_terminal,
            terminal::terminal_input,
            terminal::resize_terminal,
            terminal::close_terminal,
            pill::get_pill_config,
            pill::save_pill_config,
            pill::set_pill_show_top_apps,
            get_desktop_preferences,
            save_desktop_preferences,
            pill::reset_pill_position,
            pill::snap_pill_position,
            pill::panel::set_pill_panel_visible,
            pill::resize_pill_window,
            pill::drag_pill_window,
            pill::end_pill_drag,
            pill::get_pill_media,
            pill::pill_media_control,
            pill::pill_media_seek,
            now_playing::pill_output_volume,
            pill::publish_ai_usage_summary,
            pill::get_ai_usage_summary,
            pill::get_pill_panel_snapshot,
            pill::emit_pill_notice,
            pill::send_os_notification,
            pill::open_main_window,
            pill::show_pill_context_menu,
            project_fs::list_project_dir,
            project_fs::list_project_files_index,
            project_fs::read_project_file_preview,
            project_fs::read_project_media_preview,
            project_fs::reveal_project_entry_in_os,
            project_fs::delete_project_entry,
            project_fs::compare_env_files,
            project_fs::search_project_text,
            project_fs::cancel_project_search,
            project_fs::search_project_global,
            project_fs::get_project_git_blame_line,
            project_git::git_init_repo,
            project_git::git_inspect_repos,
            project_git::git_workspace_snapshot,
            project_git::git_repo_overview,
            project_git::git_status,
            project_git::git_working_diff,
            project_git::git_image_diff,
            project_git::git_set_files_staged,
            project_git::git_apply_patch,
            project_git::git_discard_files,
            project_git::git_ignore_pattern,
            project_git::git_commit,
            project_git::git_undo_last_commit,
            project_git::git_history,
            project_git::git_commit_files,
            project_git::git_commit_file_diff,
            project_git::git_list_branches,
            project_git::git_checkout_branch,
            project_git::git_create_branch,
            project_git::git_delete_branch,
            project_git::git_fetch,
            project_git::git_pull,
            project_git::git_push,
            project_git::git_stash_list,
            project_git::git_stash_push,
            project_git::git_stash_apply,
            project_git::git_stash_drop,
            clipboard::get_clipboard_history,
            clipboard::get_clipboard_paused,
            clipboard::set_clipboard_paused,
            clipboard::set_clipboard_secret_mode,
            clipboard::pin_clipboard_entry,
            clipboard::delete_clipboard_entry,
            clipboard::clear_clipboard_history,
            clipboard::copy_clipboard_entry,
            scratchpad::toggle_scratchpad_window,
            scratchpad::read_scratchpad,
            scratchpad::save_scratchpad,
            scratchpad::set_scratchpad_pin,
            scratchpad::send_scratchpad_to_vault,
            scratchpad::get_scratchpad_shortcut_status,
            scratchpad::set_scratchpad_shortcut,
            screenshot::get_screenshot_config,
            screenshot::save_screenshot_config,
            screenshot::get_default_screenshot_dir,
            screenshot::get_screenshot_history,
            screenshot::get_screenshot_thumbnail,
            screenshot::get_screenshot_preview,
            screenshot::delete_screenshot_entry,
            screenshot::clear_screenshot_history,
            screenshot::toggle_screenshot_pin,
            screenshot::set_screenshots_pinned,
            screenshot::rename_screenshot_entry,
            screenshot::scan_screenshot_qr,
            screenshot::copy_screenshot_text,
            screenshot::copy_screenshot_image,
            screenshot::copy_screenshot_beautified,
            screenshot::copy_screenshot_path,
            screenshot::reveal_screenshot_in_os,
            screenshot::open_screenshot_dir,
            screenshot::trigger_screenshot_capture,
            screenshot::get_screenshot_hotkey_statuses,
            screenshot::set_screenshot_hotkey,
            screenshot::pin::pin_screenshot_entry,
            screenshot::pin::get_pinned_screenshot,
            screenshot::pin::copy_pinned_screenshot,
            screenshot::pin::copy_pinned_screenshot_beautified,
            screenshot::pin::save_pinned_screenshot_as,
            screenshot::pin::resize_pinned_window,
            screenshot::pin::edit_pinned_screenshot,
            screenshot::toast::get_latest_screenshot_toast,
            screenshot::toast::hide_screenshot_toast,
            screenshot::toast::open_screenshot_in_editor,
            screenshot::toast::open_screenshot_in_history,
            screen_recorder::get_screen_recorder_settings,
            screen_recorder::save_screen_recorder_settings,
            screen_recorder::start_screen_recording,
            screen_recorder::get_active_screen_recording,
            screen_recorder::toggle_pause_screen_recording,
            screen_recorder::recorder_take_latest_frame,
            screen_recorder::recorder_append_chunk,
            screen_recorder::finish_screen_recording,
            screen_recorder::cancel_screen_recording,
            screen_recorder::get_screen_recordings_history,
            screen_recorder::delete_screen_recording,
            screen_recorder::read_screen_recording_bytes,
            screen_recorder::reveal_screen_recording_in_os,
            screen_recorder::copy_screen_recording_path,
            media::probe_media_files,
            media::get_default_media_output_dir,
            media::check_audio_runtime,
            media::convert_images,
            media::extract_audio,
            media::cancel_media_job,
            media::start_recording_file,
            media::append_recording_chunk,
            media::finish_recording_file,
            media::discard_recording_file,
            media::reveal_media_in_os,
            gif_tools::probe_gif_media,
            gif_tools::convert_media_to_gif,
            gif_tools::read_media_video_bytes,
            gif_tools::read_gif_preview_bytes,
            gif_tools::gif_video_session_start,
            gif_tools::gif_video_session_push_frame,
            gif_tools::gif_video_session_finish,
            gif_tools::gif_video_session_cancel,
            gif_tools::cancel_gif_job,
            image_editor::load_image_editor_source,
            image_editor::load_image_editor_clipboard,
            image_editor::cleanup_image_editor_temp,
            image_editor::export_edited_image,
            pdf_tools::probe_pdf_files,
            pdf_tools::read_pdf_for_preview,
            pdf_tools::merge_pdfs,
            pdf_tools::split_pdf,
            pdf_tools::organize_pdf,
            pdf_tools::images_to_pdf,
            pdf_tools::update_pdf_metadata,
            pdf_tools::save_pdf_exported_pages,
            pdf_tools::save_pdf_extracted_text,
            pdf_tools::stamp_pdf,
            pdf_tools::compress_pdf_images,
            pdf_tools::encrypt_pdf,
            pdf_tools::decrypt_pdf,
            pdf_tools::cancel_pdf_job,
            qr_tools::generate_qr_code,
            qr_tools::save_qr_batch,
            qr_tools::decode_qr_from_file,
            qr_tools::decode_qr_from_bytes,
            qr_tools::decode_qr_from_clipboard,
            color_tools::get_cursor_pixel,
            color_tools::extract_image_palette,
            image_optimizer::inspect_image_metadata,
            image_optimizer::preview_optimized_image,
            image_optimizer::optimize_images_batch,
            image_optimizer::cancel_image_optimizer_job,
            archive_tools::inspect_archive,
            archive_tools::extract_archive,
            archive_tools::create_archive,
            archive_tools::inspect_vault_file,
            archive_tools::encrypt_file_vault,
            archive_tools::decrypt_file_vault,
            archive_tools::cancel_archive_job,
            api_client::api_client_load_workspace,
            api_client::api_client_save_workspace,
            api_client::api_client_set_env_secret,
            api_client::api_client_list_env_secret_ids,
            api_client::api_client_send,
            api_client::api_client_cancel,
            api_client::api_client_save_response,
            get_autostart,
            set_autostart,
            set_window_zoom,
            appearance::get_app_background_image,
            appearance::save_app_background_image_from_path,
            appearance::save_app_background_image_bytes,
            appearance::clear_app_background_image,
            appearance::set_window_glass,
            appearance::set_window_radius,
            get_vault_dir,
            get_vault_tree,
            read_note,
            note_dirty,
            sync_note_draft,
            get_live_note_draft,
            save_note,
            create_note,
            create_note_folder,
            rename_note_entry,
            delete_note_entry,
            search_notes,
            reveal_note_in_os,
            note_pdf::export_note_pdf,
            note_export::export_note_txt,
            note_export::export_note_docx,
            open_note_window,
            open_code_editor_window,
            open_git_window,
            editor::editor_pick_files,
            editor::editor_take_pending_files,
            editor::editor_pick_save,
            editor::read_editor_file,
            editor::save_editor_file,
            editor::editor_cancel_quit,
            editor::editor_recent_files,
            editor::editor_set_dirty,
            open_main_terminal_for_root,
            consume_pending_terminal_focus,
            context_menu::get_context_menu_status,
            context_menu::set_classic_context_menu,
            context_menu::set_file_context_menu,
            context_menu::register_modern_context_menu,
            context_menu::unregister_modern_context_menu,
            confirm_exit_app,
            get_settings,
            save_settings,
            get_terminal_profiles,
            save_terminal_profiles,
            get_bookmarks,
            save_bookmarks,
            bookmarks::fetch_bookmark_title,
            open_folder_in_explorer,
            detect_installed_ides,
            open_folder_in_ide,
            open_project_file_in_ide,
            open_external_terminal,
            github_device_flow_start,
            github_device_flow_poll,
            github_login_with_token,
            github_logout,
            github_list_repos,
            github_create_sync_repo,
            github_select_sync_repo,
            github_list_branches,
            github_list_commits,
            github_preview_commit_settings,
            github_push_settings_now,
            sync_now,
            resolve_sync_conflict,
            get_sync_status,
            updater::get_updater_info,
            updater::check_app_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Luremo");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_open_editor_arg_variants() {
        assert_eq!(parse_open_editor_arg(["--autostart"]), None);
        assert_eq!(parse_open_editor_arg(["--open-editor"]), None);
        assert_eq!(parse_open_editor_arg(["--open-editor", "  "]), None);
        assert_eq!(
            parse_open_editor_arg(["--open-editor", r"D:\Github\dev-rbox"]),
            Some(r"D:\Github\dev-rbox".to_string())
        );
        assert_eq!(
            parse_open_editor_arg(["--foo", "--open-editor", r"D:\My Folder\."]),
            Some(r"D:\My Folder\.".to_string())
        );
        assert_eq!(
            parse_open_editor_arg([r"--open-editor=C:\."]),
            Some(r"C:\.".to_string())
        );
    }

    #[test]
    fn resolve_editor_root_validates_and_normalizes() {
        assert!(resolve_editor_root("").is_err());
        assert!(resolve_editor_root("relative/path").is_err());
        assert!(resolve_editor_root(r"\\server\share\repo").is_err());

        let dir = tempfile::tempdir().expect("tempdir");
        let with_dot = dir.path().join(".");
        let (display, name) =
            resolve_editor_root(&with_dot.to_string_lossy()).expect("resolve dir/.");
        assert!(!display.ends_with('.'));
        assert!(!name.is_empty());

        let file = dir.path().join("file.txt");
        std::fs::write(&file, "x").expect("write file");
        assert!(resolve_editor_root(&file.to_string_lossy()).is_err());
    }

    #[test]
    fn resolve_editor_target_supports_files_and_dirs() {
        assert!(resolve_editor_target("").is_err());
        assert!(resolve_editor_target("relative/file.rs").is_err());
        assert!(resolve_editor_target(r"\\server\share\file.rs").is_err());

        let dir = tempfile::tempdir().expect("tempdir");
        let dir_target = resolve_editor_target(&dir.path().to_string_lossy()).expect("dir target");
        assert!(dir_target.initial_file.is_none());
        assert!(!dir_target.folder_name.is_empty());

        let file = dir.path().join("hello.md");
        std::fs::write(&file, "# hi").expect("write file");
        let file_target = resolve_editor_target(&file.to_string_lossy()).expect("file target");
        assert_eq!(file_target.display_root, dir_target.display_root);
        assert_eq!(file_target.folder_name, dir_target.folder_name);
        let initial = file_target.initial_file.expect("initial file");
        assert!(initial.ends_with("hello.md"));
    }
}
