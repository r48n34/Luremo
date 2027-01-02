use crate::{
    api_client, app_icons, archive_tools, clipboard, editor, gif_tools, image_optimizer,
    mark_main_shown, media, pdf_tools, pill, require_main_or_editor_window,
    require_main_or_note_window, require_main_window, screen_recorder, screenshot, terminal,
    vault_guard, AppState, EXIT_CONFIRMED,
};
use sha2::{Digest, Sha256};
use std::sync::atomic::Ordering;
use tauri::{Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

fn note_window_label(rel_path: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(rel_path.to_lowercase().as_bytes());
    let digest = hex::encode(hasher.finalize());
    format!("note-{}", &digest[..12])
}

pub(crate) fn shutdown_app(app: &tauri::AppHandle) {
    continue_shutdown(app, None);
}

pub(crate) fn continue_shutdown(app: &tauri::AppHandle, closed: Option<&str>) {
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
pub(crate) fn confirm_exit_app(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<(), String> {
    require_main_window(&window)?;
    shutdown_app(&app);
    Ok(())
}

#[tauri::command]
pub(crate) fn set_window_zoom(
    window: tauri::WebviewWindow,
    scale_factor: f64,
) -> Result<(), String> {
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
pub(crate) async fn open_note_window(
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

pub(crate) fn editor_window_label(root: &str) -> String {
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
pub(crate) async fn open_code_editor_window(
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

    let mut builder =
        WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html?window=git".into()))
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
pub(crate) async fn open_git_window(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    root: String,
    roots: Option<Vec<String>>,
) -> Result<(), String> {
    require_main_or_editor_window(&window)?;
    open_or_focus_git_window(&app, &root, roots.unwrap_or_default())
}

#[tauri::command]
pub(crate) async fn open_main_terminal_for_root(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    root: String,
) -> Result<(), String> {
    require_main_or_editor_window(&window)?;
    ensure_main_window_and_focus_terminal(&app, &root)
}

#[tauri::command]
pub(crate) fn consume_pending_terminal_focus(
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
