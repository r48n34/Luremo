use super::{
    copy_rgba_to_clipboard, encode_image, is_unc_or_device_path, is_valid_entry_id,
    load_history_raw_from_meta, read_screenshot, screenshot_thumb_path, write_bytes_atomic,
    PngCompression, ScreenshotFormat,
};
use crate::AppState;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::RgbaImage;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const PIN_WINDOW_PREFIX: &str = "pin-shot-";
const MAX_OPEN_PINS: usize = 20;

struct PinnedShotEntry {
    id: String,
    order: u64,
    png_bytes: Vec<u8>,
    width: u32,
    height: u32,
    title: String,
    initial_width: f64,
    initial_height: f64,
    screenshot_id: Option<String>,
    file_path: Option<String>,
}

#[derive(Default)]
struct PinnedStore {
    next_order: u64,
    entries: HashMap<String, PinnedShotEntry>,
}

#[derive(Default)]
pub struct PinnedShots {
    inner: Mutex<PinnedStore>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PinnedScreenshotPayload {
    pub pin_id: String,
    pub data_url: String,
    pub width: u32,
    pub height: u32,
    pub initial_width: f64,
    pub initial_height: f64,
    pub title: String,
    pub screenshot_id: Option<String>,
    pub file_path: Option<String>,
}

fn pin_window_label(pin_id: &str) -> String {
    let short: String = pin_id.chars().take(8).collect();
    format!("{PIN_WINDOW_PREFIX}{short}")
}

fn require_pin_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label().starts_with(PIN_WINDOW_PREFIX) {
        Ok(())
    } else {
        Err("Command is only permitted from a pinned screenshot window.".to_string())
    }
}

fn require_pin_window_for(window: &WebviewWindow, pin_id: &str) -> Result<(), String> {
    if window.label() == pin_window_label(pin_id) {
        Ok(())
    } else {
        Err("Command is only permitted from the matching pinned screenshot window.".to_string())
    }
}

fn compute_initial_logical_size(img_w: u32, img_h: u32, scale_factor: f64) -> (f64, f64) {
    let scale = scale_factor.clamp(1.0, 4.0);
    let max_w = 1200.0_f64;
    let max_h = 800.0_f64;
    let min_w = 160.0_f64;
    let min_h = 100.0_f64;

    let mut w = (img_w.max(1) as f64) / scale;
    let mut h = (img_h.max(1) as f64) / scale;

    if w > max_w || h > max_h {
        let fit = (max_w / w).min(max_h / h);
        w *= fit;
        h *= fit;
    }
    if w < min_w || h < min_h {
        let fit = (min_w / w).max(min_h / h);
        w = (w * fit).min(max_w);
        h = (h * fit).min(max_h);
    }
    (w.round(), h.round())
}

fn monitor_scale_factor_for_origin(app: &AppHandle, screen_origin: Option<(i32, i32)>) -> f64 {
    if let Some((px, py)) = screen_origin {
        if let Ok(monitors) = app.available_monitors() {
            for mon in monitors {
                let pos = mon.position();
                let size = mon.size();
                if px >= pos.x
                    && px < pos.x.saturating_add(size.width as i32)
                    && py >= pos.y
                    && py < pos.y.saturating_add(size.height as i32)
                {
                    return mon.scale_factor();
                }
            }
        }
    }
    app.primary_monitor()
        .ok()
        .flatten()
        .map(|m| m.scale_factor())
        .unwrap_or(1.0)
}

pub fn open_pinned_window_from_rgba(
    app: &AppHandle,
    img: &RgbaImage,
    title: String,
    screenshot_id: Option<String>,
    file_path: Option<String>,
    screen_origin: Option<(i32, i32)>,
) -> Result<String, String> {
    let (width, height) = img.dimensions();
    let png_bytes = encode_image(img, ScreenshotFormat::Png, 90, PngCompression::Fast)?;
    let pin_id = uuid::Uuid::new_v4().to_string();
    let label = pin_window_label(&pin_id);

    let scale_factor = monitor_scale_factor_for_origin(app, screen_origin);
    let (win_w, win_h) = compute_initial_logical_size(width, height, scale_factor);

    let evicted_label = {
        let pins = app.state::<PinnedShots>();
        let mut store = pins.inner.lock().unwrap_or_else(|e| e.into_inner());
        let evicted = if store.entries.len() >= MAX_OPEN_PINS {
            store
                .entries
                .values()
                .min_by_key(|e| e.order)
                .map(|e| e.id.clone())
                .map(|oldest_id| {
                    store.entries.remove(&oldest_id);
                    pin_window_label(&oldest_id)
                })
        } else {
            None
        };
        let order = store.next_order;
        store.next_order = store.next_order.saturating_add(1);
        store.entries.insert(
            pin_id.clone(),
            PinnedShotEntry {
                id: pin_id.clone(),
                order,
                png_bytes,
                width,
                height,
                title: title.clone(),
                initial_width: win_w,
                initial_height: win_h,
                screenshot_id,
                file_path,
            },
        );
        evicted
    };

    if let Some(old_label) = evicted_label {
        if let Some(old_win) = app.get_webview_window(&old_label) {
            let _ = old_win.close();
        }
    }

    let init_script = format!(
        "window.__RBOX_WINDOW__ = 'pin'; window.__RBOX_PIN_ID__ = {};",
        serde_json::to_string(&pin_id).map_err(|e| e.to_string())?
    );

    let mut builder = WebviewWindowBuilder::new(
        app,
        &label,
        WebviewUrl::App(format!("index.html?window=pin&pinId={pin_id}").into()),
    )
    .title(format!("Pinned — {title}"))
    .inner_size(win_w, win_h)
    .min_inner_size(80.0, 60.0)
    .decorations(false)
    .transparent(true)
    .shadow(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(true)
    .initialization_script(&init_script);

    if screen_origin.is_none() {
        builder = builder.center();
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

    let win = match builder.build() {
        Ok(w) => w,
        Err(err) => {
            let pins = app.state::<PinnedShots>();
            pins.inner
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .entries
                .remove(&pin_id);
            return Err(format!("Could not create pinned window: {err}"));
        }
    };

    if let Some((px, py)) = screen_origin {
        let _ = win.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(
            px, py,
        )));
    }
    let _ = win.show();
    Ok(pin_id)
}

pub fn cleanup_pinned_shot_by_label(app: &AppHandle, label: &str) {
    let pins = app.state::<PinnedShots>();
    let mut store = pins.inner.lock().unwrap_or_else(|e| e.into_inner());
    store.entries.retain(|id, _| pin_window_label(id) != label);
}

pub fn close_all_pinned_windows(app: &AppHandle) {
    let labels: Vec<String> = app
        .webview_windows()
        .keys()
        .filter(|k| k.starts_with(PIN_WINDOW_PREFIX))
        .cloned()
        .collect();
    for label in labels {
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.close();
        }
    }
}

#[tauri::command]
pub async fn pin_screenshot_entry(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<String, String> {
    crate::require_main_or_screenshot_aux_window(&window)?;
    if !is_valid_entry_id(&id) {
        return Err("Invalid screenshot ID.".to_string());
    }
    let meta_dir = state.storage.meta_dir();
    let app_clone = app.clone();
    let id_clone = id.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let item = load_history_raw_from_meta(&meta_dir)?
            .into_iter()
            .find(|e| e.id == id_clone)
            .ok_or_else(|| "Screenshot entry not found.".to_string())?;
        let (img, file_path) = match read_screenshot(&meta_dir, &id_clone) {
            Ok((bytes, _)) => {
                let decoded = image::load_from_memory(&bytes)
                    .map_err(|e| format!("Could not decode screenshot: {e}"))?
                    .into_rgba8();
                (decoded, item.file_path.clone())
            }
            Err(_) => {
                let thumb_path = screenshot_thumb_path(&meta_dir, &id_clone);
                let bytes = fs::read(&thumb_path)
                    .map_err(|_| "Screenshot image and thumbnail are no longer available.")?;
                let decoded = image::load_from_memory(&bytes)
                    .map_err(|e| format!("Could not decode thumbnail: {e}"))?
                    .into_rgba8();
                (decoded, None)
            }
        };
        open_pinned_window_from_rgba(
            &app_clone,
            &img,
            item.file_name,
            Some(item.id),
            file_path,
            None,
        )
    })
    .await
    .map_err(|_| "Pin screenshot task failed.".to_string())?
}

#[tauri::command]
pub async fn get_pinned_screenshot(
    window: WebviewWindow,
    pins: State<'_, PinnedShots>,
    pin_id: String,
) -> Result<PinnedScreenshotPayload, String> {
    require_pin_window_for(&window, &pin_id)?;
    let (
        id,
        png_bytes,
        width,
        height,
        initial_width,
        initial_height,
        title,
        screenshot_id,
        file_path,
    ) = {
        let store = pins.inner.lock().unwrap_or_else(|e| e.into_inner());
        let entry = store
            .entries
            .get(&pin_id)
            .ok_or_else(|| "Pinned screenshot is no longer available.".to_string())?;
        (
            entry.id.clone(),
            entry.png_bytes.clone(),
            entry.width,
            entry.height,
            entry.initial_width,
            entry.initial_height,
            entry.title.clone(),
            entry.screenshot_id.clone(),
            entry.file_path.clone(),
        )
    };
    let encoded = tauri::async_runtime::spawn_blocking(move || BASE64.encode(&png_bytes))
        .await
        .map_err(|_| "Failed encoding pinned screenshot.".to_string())?;
    Ok(PinnedScreenshotPayload {
        pin_id: id,
        data_url: format!("data:image/png;base64,{encoded}"),
        width,
        height,
        initial_width,
        initial_height,
        title,
        screenshot_id,
        file_path,
    })
}

#[tauri::command]
pub async fn copy_pinned_screenshot(
    window: WebviewWindow,
    pins: State<'_, PinnedShots>,
    pin_id: String,
) -> Result<(), String> {
    require_pin_window_for(&window, &pin_id)?;
    let bytes = {
        let store = pins.inner.lock().unwrap_or_else(|e| e.into_inner());
        store
            .entries
            .get(&pin_id)
            .map(|e| e.png_bytes.clone())
            .ok_or_else(|| "Pinned screenshot is no longer available.".to_string())?
    };
    tauri::async_runtime::spawn_blocking(move || {
        let img = image::load_from_memory(&bytes)
            .map_err(|e| format!("Could not decode pinned image: {e}"))?
            .into_rgba8();
        copy_rgba_to_clipboard(window.app_handle(), &img)
    })
    .await
    .map_err(|_| "Copy pinned screenshot task failed.".to_string())?
}

#[tauri::command]
pub async fn copy_pinned_screenshot_beautified(
    window: WebviewWindow,
    app: AppHandle,
    pins: State<'_, PinnedShots>,
    pin_id: String,
) -> Result<(), String> {
    require_pin_window_for(&window, &pin_id)?;
    let bytes = {
        let store = pins.inner.lock().unwrap_or_else(|e| e.into_inner());
        store
            .entries
            .get(&pin_id)
            .map(|e| e.png_bytes.clone())
            .ok_or_else(|| "Pinned screenshot is no longer available.".to_string())?
    };
    let cfg = super::load_config(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let img = image::load_from_memory(&bytes)
            .map_err(|e| format!("Could not decode pinned image: {e}"))?
            .into_rgba8();
        let framed = super::beautify_rgba(img, &cfg.beautify)?;
        copy_rgba_to_clipboard(&app, &framed)
    })
    .await
    .map_err(|_| "Copy beautified pinned screenshot task failed.".to_string())?
}

#[tauri::command]
pub async fn save_pinned_screenshot_as(
    window: WebviewWindow,
    pins: State<'_, PinnedShots>,
    pin_id: String,
    dest_path: String,
) -> Result<(), String> {
    require_pin_window_for(&window, &pin_id)?;
    let trimmed = dest_path.trim().to_string();
    if trimmed.is_empty() {
        return Err("Destination path is empty.".to_string());
    }
    if is_unc_or_device_path(&trimmed) {
        return Err("Network/UNC destination paths are not allowed.".to_string());
    }
    let path = Path::new(&trimmed);
    if !path.is_absolute() {
        return Err("Destination path must be absolute.".to_string());
    }
    let bytes = {
        let store = pins.inner.lock().unwrap_or_else(|e| e.into_inner());
        store
            .entries
            .get(&pin_id)
            .map(|e| e.png_bytes.clone())
            .ok_or_else(|| "Pinned screenshot is no longer available.".to_string())?
    };
    let dest = path.to_path_buf();
    tauri::async_runtime::spawn_blocking(move || write_bytes_atomic(&dest, &bytes, false))
        .await
        .map_err(|_| "Save pinned screenshot task failed.".to_string())?
}

#[tauri::command]
pub fn resize_pinned_window(window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    require_pin_window(&window)?;
    if !width.is_finite() || !height.is_finite() {
        return Err("Invalid pinned window dimensions.".to_string());
    }
    let w = width.clamp(80.0, 2400.0).round();
    let h = height.clamp(60.0, 2400.0).round();
    window
        .set_size(tauri::Size::Logical(tauri::LogicalSize::new(w, h)))
        .map_err(|e| format!("Could not resize pinned window: {e}"))
}

#[tauri::command]
pub async fn edit_pinned_screenshot(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    pins: State<'_, PinnedShots>,
    pin_id: String,
) -> Result<(), String> {
    require_pin_window_for(&window, &pin_id)?;
    if !is_valid_entry_id(&pin_id) {
        return Err("Invalid pin ID.".to_string());
    }
    let (existing_path, bytes) = {
        let store = pins.inner.lock().unwrap_or_else(|e| e.into_inner());
        let entry = store
            .entries
            .get(&pin_id)
            .ok_or_else(|| "Pinned screenshot is no longer available.".to_string())?;
        (entry.file_path.clone(), entry.png_bytes.clone())
    };
    let app_data_dir = state.storage.app_data_dir().to_path_buf();
    let path_to_edit = tauri::async_runtime::spawn_blocking(move || {
        if let Some(p) = existing_path {
            if Path::new(&p).is_file() {
                return Ok(p);
            }
        }
        let temp_dir = app_data_dir.join("temp-editor");
        let temp_path = temp_dir.join(format!("pinned-{pin_id}.png"));
        write_bytes_atomic(&temp_path, &bytes, false)?;
        Ok::<_, String>(temp_path.to_string_lossy().to_string())
    })
    .await
    .map_err(|_| "Prepare pinned edit task failed.".to_string())??;

    let _ = crate::pill::focus_main_window(&app, None);
    let _ = app.emit("screenshot-open-editor", &path_to_edit);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compute_initial_logical_size_respects_dpi_and_bounds() {
        // 1.0x DPI normal
        assert_eq!(compute_initial_logical_size(600, 400, 1.0), (600.0, 400.0));
        // 1.0x DPI small scales up so both dimensions meet minimum 160x100
        assert_eq!(compute_initial_logical_size(80, 40, 1.0), (200.0, 100.0));
        // 1.0x DPI oversized scales down to fit within 1200x800
        assert_eq!(
            compute_initial_logical_size(2400, 1600, 1.0),
            (1200.0, 800.0)
        );

        // 1.5x DPI normal divides physical dimensions
        assert_eq!(compute_initial_logical_size(900, 600, 1.5), (600.0, 400.0));
        // 1.5x DPI small (120x60 physical -> 80x40 logical -> scaled up to min 160x100)
        assert_eq!(compute_initial_logical_size(120, 60, 1.5), (200.0, 100.0));
        // 1.5x DPI oversized (3600x2400 physical -> 2400x1600 logical -> clamped)
        assert_eq!(
            compute_initial_logical_size(3600, 2400, 1.5),
            (1200.0, 800.0)
        );
    }
}
