use crate::models::NoteDocument;
use crate::AppState;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const SCRATCHPAD_LABEL: &str = "scratchpad";
pub const SCRATCHPAD_HOTKEY_ID: &str = "scratchpad";
const MAX_SCRATCHPAD_BYTES: usize = 2 * 1024 * 1024;
static SCRATCHPAD_LOCK: Mutex<()> = Mutex::new(());

#[derive(Default)]
pub struct ScratchpadRuntime;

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
    let _guard = SCRATCHPAD_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    crate::storage::write_atomic(path, content.as_bytes(), false, true).map_err(|e| e.to_string())
}

fn scratchpad_is_focused(window: &WebviewWindow) -> bool {
    // WebView2 can own keyboard focus in a child HWND while Scratchpad is foreground.
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        return hwnd.0
            == unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() };
    }
    window.is_focused().unwrap_or(false)
}

pub fn toggle_window_inner(app: &AppHandle) -> Result<bool, String> {
    if let Some(existing) = app.get_webview_window(SCRATCHPAD_LABEL) {
        let visible = existing.is_visible().unwrap_or(false);
        if visible && scratchpad_is_focused(&existing) {
            tauri::Emitter::emit_to(&existing, SCRATCHPAD_LABEL, "scratchpad-hide", ())
                .map_err(|e| e.to_string())?;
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
    .transparent(true)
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
    crate::hotkeys::register_action(app, SCRATCHPAD_HOTKEY_ID, shortcut_str, |app_handle| {
        // WebView2 cannot create a window synchronously inside a native event handler.
        let app = app_handle.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(err) = toggle_window_inner(&app) {
                eprintln!("Could not toggle Scratchpad: {err}");
            }
        });
    })
}

#[tauri::command]
pub async fn toggle_scratchpad_window(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<bool, String> {
    crate::require_main_or_scratchpad_window(&window)?;
    toggle_window_inner(&app)
}

#[tauri::command]
pub async fn read_scratchpad(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<String, String> {
    crate::require_main_or_scratchpad_window(&window)?;
    let path = scratchpad_file_path(state.storage.app_data_dir());
    tauri::async_runtime::spawn_blocking(move || read_scratchpad_file(&path))
        .await
        .map_err(|_| "Failed reading scratchpad.".to_string())?
}

#[tauri::command]
pub async fn save_scratchpad(
    window: WebviewWindow,
    state: State<'_, AppState>,
    content: String,
) -> Result<(), String> {
    crate::require_main_or_scratchpad_window(&window)?;
    let path = scratchpad_file_path(state.storage.app_data_dir());
    tauri::async_runtime::spawn_blocking(move || save_scratchpad_file(&path, &content))
        .await
        .map_err(|_| "Failed saving scratchpad.".to_string())?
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
    let _write = crate::vault_guard::commit();
    state
        .storage
        .create_note(&rel_path, Some(&content))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_scratchpad_shortcut_status(
    window: WebviewWindow,
    registry: State<'_, crate::hotkeys::HotkeyRegistry>,
) -> Result<(Option<String>, Option<String>), String> {
    crate::require_main_or_scratchpad_window(&window)?;
    Ok(registry.active_shortcut_and_error(SCRATCHPAD_HOTKEY_ID))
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
        let previous = app
            .state::<crate::hotkeys::HotkeyRegistry>()
            .status(SCRATCHPAD_HOTKEY_ID);
        if previous.active && previous.shortcut.as_deref() == Some(shortcut.trim()) {
            return Ok(shortcut.trim().to_owned());
        }
        match register_shortcut(&app, &shortcut) {
            Err(err) if previous.active => {
                if let Some(old) = previous.shortcut {
                    register_shortcut(&app, &old).map_err(|restore| {
                        format!("{err} Could not restore previous shortcut: {restore}")
                    })?;
                }
                Err(err)
            }
            result => result,
        }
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
