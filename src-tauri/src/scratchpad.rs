use crate::models::NoteDocument;
use crate::AppState;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const SCRATCHPAD_LABEL: &str = "scratchpad";
pub const DEFAULT_SCRATCHPAD_SHORTCUT: &str = "CmdOrCtrl+Shift+Space";
const MAX_SCRATCHPAD_BYTES: usize = 2 * 1024 * 1024;

#[derive(Default)]
pub struct ScratchpadRuntime {
    current_shortcut: Mutex<Option<String>>,
    shortcut_error: Mutex<Option<String>>,
}

impl ScratchpadRuntime {
    pub fn shortcut_status(&self) -> (Option<String>, Option<String>) {
        let current = self.current_shortcut.lock().ok().and_then(|g| g.clone());
        let err = self.shortcut_error.lock().ok().and_then(|g| g.clone());
        (current, err)
    }

    pub fn set_status(&self, current: Option<String>, err: Option<String>) {
        if let Ok(mut g) = self.current_shortcut.lock() {
            *g = current;
        }
        if let Ok(mut g) = self.shortcut_error.lock() {
            *g = err;
        }
    }
}

fn scratchpad_file_path(app_data_dir: &std::path::Path) -> PathBuf {
    app_data_dir.join("scratchpad.md")
}

fn read_scratchpad_file(path: &std::path::Path) -> Result<String, String> {
    if !path.exists() {
        return Ok(String::new());
    }
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    if meta.len() as usize > MAX_SCRATCHPAD_BYTES {
        return Err("Scratchpad file exceeds 2 MiB limit.".to_string());
    }
    fs::read_to_string(path).map_err(|e| e.to_string())
}

fn save_scratchpad_file(path: &std::path::Path, content: &str) -> Result<(), String> {
    if content.len() > MAX_SCRATCHPAD_BYTES {
        return Err("Scratchpad content exceeds 2 MiB limit.".to_string());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("md.tmp");
    fs::write(&tmp, content.as_bytes()).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

pub fn toggle_window_inner(app: &AppHandle) -> Result<bool, String> {
    if let Some(existing) = app.get_webview_window(SCRATCHPAD_LABEL) {
        let visible = existing.is_visible().unwrap_or(false);
        let focused = existing.is_focused().unwrap_or(false);
        if visible && focused {
            let _ = existing.hide();
            return Ok(false);
        }
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(true);
    }

    let mut builder = WebviewWindowBuilder::new(
        app,
        SCRATCHPAD_LABEL,
        WebviewUrl::App("index.html?window=scratchpad".into()),
    )
    .title("Scratchpad — Luremo")
    .inner_size(560.0, 420.0)
    .min_inner_size(360.0, 240.0)
    .resizable(true)
    .decorations(false)
    .always_on_top(true)
    .center()
    .initialization_script("window.__RBOX_WINDOW__ = 'scratchpad';");

    if let Some(args) = app
        .config()
        .app
        .windows
        .first()
        .and_then(|w| w.additional_browser_args.as_deref())
    {
        builder = builder.additional_browser_args(args);
    }

    builder.build().map_err(|e| e.to_string())?;
    Ok(true)
}

#[cfg(desktop)]
pub fn register_shortcut(app: &AppHandle, shortcut_str: &str) -> Result<String, String> {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

    let runtime = app.state::<ScratchpadRuntime>();
    let manager = app.global_shortcut();
    let _ = manager.unregister_all();

    let trimmed = shortcut_str.trim();
    if trimmed.is_empty() {
        runtime.set_status(None, None);
        return Ok(String::new());
    }

    let parsed: Shortcut = trimmed
        .parse()
        .map_err(|e| format!("Invalid shortcut '{}': {}", trimmed, e))?;

    let app_handle = app.clone();
    match manager.on_shortcut(parsed, move |_app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            let _ = toggle_window_inner(&app_handle);
        }
    }) {
        Ok(()) => {
            runtime.set_status(Some(trimmed.to_string()), None);
            Ok(trimmed.to_string())
        }
        Err(err) => {
            let msg = format!("Could not register global hotkey '{}': {}", trimmed, err);
            runtime.set_status(None, Some(msg.clone()));
            Err(msg)
        }
    }
}

#[tauri::command]
pub fn toggle_scratchpad_window(window: WebviewWindow, app: AppHandle) -> Result<bool, String> {
    crate::require_main_or_scratchpad_window(&window)?;
    toggle_window_inner(&app)
}

#[tauri::command]
pub fn read_scratchpad(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<String, String> {
    crate::require_main_or_scratchpad_window(&window)?;
    let path = scratchpad_file_path(state.storage.app_data_dir());
    read_scratchpad_file(&path)
}

#[tauri::command]
pub fn save_scratchpad(
    window: WebviewWindow,
    state: State<'_, AppState>,
    content: String,
) -> Result<(), String> {
    crate::require_main_or_scratchpad_window(&window)?;
    let path = scratchpad_file_path(state.storage.app_data_dir());
    save_scratchpad_file(&path, &content)
}

#[tauri::command]
pub fn set_scratchpad_pin(window: WebviewWindow, pinned: bool) -> Result<(), String> {
    if window.label() != SCRATCHPAD_LABEL {
        return Err("Command is only permitted from the scratchpad window.".to_string());
    }
    window.set_always_on_top(pinned).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn send_scratchpad_to_vault(
    window: WebviewWindow,
    state: State<'_, AppState>,
    title: String,
    content: String,
) -> Result<NoteDocument, String> {
    crate::require_main_or_scratchpad_window(&window)?;
    let clean_title = title.trim();
    if clean_title.is_empty() {
        return Err("Note title is empty.".to_string());
    }
    let rel_path = if clean_title.to_ascii_lowercase().ends_with(".md")
        || clean_title.to_ascii_lowercase().ends_with(".mdx")
    {
        clean_title.to_string()
    } else {
        format!("{}.md", clean_title)
    };
    state
        .storage
        .create_note(&rel_path, Some(&content))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_scratchpad_shortcut_status(
    window: WebviewWindow,
    runtime: State<'_, ScratchpadRuntime>,
) -> Result<(Option<String>, Option<String>), String> {
    crate::require_main_window(&window)?;
    Ok(runtime.shortcut_status())
}

#[tauri::command]
pub fn set_scratchpad_shortcut(
    window: WebviewWindow,
    app: AppHandle,
    shortcut: String,
) -> Result<String, String> {
    crate::require_main_window(&window)?;
    #[cfg(desktop)]
    {
        register_shortcut(&app, &shortcut)
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Ok(shortcut)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scratchpad_file_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let file = scratchpad_file_path(dir.path());
        assert_eq!(read_scratchpad_file(&file).unwrap(), "");
        save_scratchpad_file(&file, "quick note\nline 2").unwrap();
        assert_eq!(read_scratchpad_file(&file).unwrap(), "quick note\nline 2");
        save_scratchpad_file(&file, "updated").unwrap();
        assert_eq!(read_scratchpad_file(&file).unwrap(), "updated");
    }
}
