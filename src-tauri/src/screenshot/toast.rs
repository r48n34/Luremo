use super::{
    encode_image, is_valid_entry_id, load_history_raw_from_meta, screenshot_thumb_path,
    write_bytes_atomic, PngCompression, ScreenshotFormat, ScreenshotHistoryItem,
};
use crate::qr_tools::QrDecodedItem;
use crate::AppState;
use serde::Serialize;
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const TOAST_LABEL: &str = "screenshot-toast";
pub const TOAST_EVENT: &str = "screenshot-toast-show";
const TOAST_WIDTH: f64 = 348.0;
const TOAST_HEIGHT: f64 = 136.0;
const TOAST_MARGIN: i32 = 16;

#[derive(Default)]
struct ToastStore {
    seq: u64,
    latest: Option<ScreenshotToastPayload>,
}

#[derive(Default)]
pub struct ToastState {
    inner: Mutex<ToastStore>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotToastPayload {
    pub seq: u64,
    pub item: ScreenshotHistoryItem,
    pub thumbnail_data_url: Option<String>,
    pub qr_codes: Vec<QrDecodedItem>,
    pub warning: Option<String>,
    pub duration_ms: u32,
}

fn require_toast_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == TOAST_LABEL {
        Ok(())
    } else {
        Err("Command is only permitted from the screenshot toast window.".to_string())
    }
}

fn compute_toast_physical_pos(app: &AppHandle, scale_factor: f64) -> Option<(i32, i32)> {
    let win_w = (TOAST_WIDTH * scale_factor).round() as i32;
    let win_h = (TOAST_HEIGHT * scale_factor).round() as i32;
    let margin = (TOAST_MARGIN as f64 * scale_factor).round() as i32;

    #[cfg(target_os = "windows")]
    {
        use std::ffi::c_void;
        use windows::Win32::Foundation::RECT;
        use windows::Win32::UI::WindowsAndMessaging::{
            SystemParametersInfoW, SPI_GETWORKAREA, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
        };
        let mut work = RECT::default();
        let ok = unsafe {
            SystemParametersInfoW(
                SPI_GETWORKAREA,
                0,
                Some(&mut work as *mut RECT as *mut c_void),
                SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
            )
        };
        if ok.is_ok() {
            let x = (work.right - win_w - margin).max(work.left);
            let y = (work.bottom - win_h - margin).max(work.top);
            return Some((x, y));
        }
    }

    if let Ok(Some(mon)) = app.primary_monitor() {
        let size = mon.size();
        let pos = mon.position();
        let x = pos.x + size.width as i32 - win_w - margin;
        let y = pos.y + size.height as i32 - win_h - margin - (48.0 * scale_factor).round() as i32;
        return Some((x.max(pos.x), y.max(pos.y)));
    }
    None
}

fn show_no_activate(win: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, ShowWindow, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
            SW_SHOWNOACTIVATE,
        };
        if let Ok(raw) = win.hwnd() {
            unsafe {
                let hwnd = HWND(raw.0 as *mut _);
                let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                let _ = SetWindowPos(
                    hwnd,
                    Some(HWND_TOPMOST),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
                );
            }
            return;
        }
    }
    let _ = win.show();
}

pub fn show_capture_toast(app: &AppHandle, mut payload: ScreenshotToastPayload) {
    {
        let state = app.state::<ToastState>();
        let mut store = state.inner.lock().unwrap_or_else(|e| e.into_inner());
        store.seq = store.seq.saturating_add(1);
        payload.seq = store.seq;
        store.latest = Some(payload.clone());
    }

    let win = if let Some(existing) = app.get_webview_window(TOAST_LABEL) {
        existing
    } else {
        let mut builder = WebviewWindowBuilder::new(
            app,
            TOAST_LABEL,
            WebviewUrl::App("index.html?window=screenshot-toast".into()),
        )
        .title("Screenshot Captured")
        .inner_size(TOAST_WIDTH, TOAST_HEIGHT)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .focused(false)
        .visible(false)
        .initialization_script("window.__RBOX_WINDOW__ = 'screenshot-toast';");

        if let Some(args) = app
            .config()
            .app
            .windows
            .first()
            .and_then(|w| w.additional_browser_args.as_deref())
        {
            builder = builder.additional_browser_args(args);
        }

        match builder.build() {
            Ok(w) => w,
            Err(err) => {
                eprintln!("Could not create screenshot toast window: {err}");
                return;
            }
        }
    };

    let scale = win
        .scale_factor()
        .ok()
        .or_else(|| {
            app.primary_monitor()
                .ok()
                .flatten()
                .map(|m| m.scale_factor())
        })
        .unwrap_or(1.0);
    if let Some((px, py)) = compute_toast_physical_pos(app, scale) {
        let _ = win.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(
            px, py,
        )));
    }
    let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize::new(
        TOAST_WIDTH,
        TOAST_HEIGHT,
    )));
    let _ = win.emit(TOAST_EVENT, &payload);
    show_no_activate(&win);
}

#[tauri::command]
pub fn get_latest_screenshot_toast(
    window: WebviewWindow,
    toast_state: State<'_, ToastState>,
) -> Result<Option<ScreenshotToastPayload>, String> {
    require_toast_window(&window)?;
    Ok(toast_state
        .inner
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .latest
        .clone())
}

#[tauri::command]
pub fn hide_screenshot_toast(
    window: WebviewWindow,
    toast_state: State<'_, ToastState>,
) -> Result<(), String> {
    require_toast_window(&window)?;
    toast_state
        .inner
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .latest = None;
    let _ = window.hide();
    Ok(())
}

#[tauri::command]
pub async fn open_screenshot_in_editor(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    crate::require_main_or_screenshot_aux_window(&window)?;
    if !is_valid_entry_id(&id) {
        return Err("Invalid screenshot ID.".to_string());
    }
    let meta_dir = state.storage.meta_dir();
    let app_data_dir = state.storage.app_data_dir().to_path_buf();
    let path_to_edit = tauri::async_runtime::spawn_blocking(move || {
        let item = load_history_raw_from_meta(&meta_dir)?
            .into_iter()
            .find(|e| e.id == id)
            .ok_or_else(|| "Screenshot entry not found.".to_string())?;
        if let Some(p) = item.file_path {
            if Path::new(&p).is_file() {
                return Ok(p);
            }
        }
        // Fall back to converting the stored thumbnail to a temporary PNG for editing.
        let thumb_path = screenshot_thumb_path(&meta_dir, &id);
        let bytes = fs::read(&thumb_path)
            .map_err(|_| "No saved image or thumbnail is available to edit.".to_string())?;
        let rgba = image::load_from_memory(&bytes)
            .map_err(|e| format!("Could not decode thumbnail: {e}"))?
            .into_rgba8();
        let png = encode_image(&rgba, ScreenshotFormat::Png, 90, PngCompression::Fast)?;
        let temp_path = app_data_dir
            .join("temp-editor")
            .join(format!("shot-{id}.png"));
        write_bytes_atomic(&temp_path, &png, false)?;
        Ok::<_, String>(temp_path.to_string_lossy().to_string())
    })
    .await
    .map_err(|_| "Open screenshot in editor task failed.".to_string())??;

    let _ = crate::pill::focus_main_window(&app, None);
    let _ = app.emit("screenshot-open-editor", &path_to_edit);
    Ok(())
}

#[tauri::command]
pub fn open_screenshot_in_history(
    window: WebviewWindow,
    app: AppHandle,
    id: String,
) -> Result<(), String> {
    crate::require_main_or_screenshot_aux_window(&window)?;
    if !is_valid_entry_id(&id) {
        return Err("Invalid screenshot ID.".to_string());
    }
    let _ = crate::pill::focus_main_window(&app, None);
    let _ = app.emit("screenshot-open-history", &id);
    Ok(())
}
