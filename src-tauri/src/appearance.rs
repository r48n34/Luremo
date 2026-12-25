use crate::storage::write_atomic;
use crate::AppState;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{ColorType, ImageEncoder, ImageFormat, ImageReader, Limits};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Cursor;
use std::path::Path;
use std::sync::Mutex;
use tauri::{Emitter, Manager, State};

static BG_STORE_LOCK: Mutex<()> = Mutex::new(());

const MAX_INPUT_BYTES: usize = 25 * 1024 * 1024;
const MAX_PASSTHROUGH_BYTES: usize = 4 * 1024 * 1024;
const MAX_GIF_BYTES: usize = 8 * 1024 * 1024;
const MAX_DIMENSION: u32 = 2560;
const MAX_DECODE_DIMENSION: u32 = 16384;
const MAX_DECODE_ALLOC: u64 = 256 * 1024 * 1024;

pub const MIN_WINDOW_OPACITY: f64 = 0.45;
pub const MAX_WINDOW_OPACITY: f64 = 1.0;

const META_FILE: &str = "app-background.json";
const STORED_PREFIX: &str = "app-background.";
const IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "webp", "gif"];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppBackgroundImage {
    pub data_url: String,
    pub file_name: String,
    pub width: u32,
    pub height: u32,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredBackgroundMeta {
    file_name: String,
    stored_file: String,
    mime_type: String,
    width: u32,
    height: u32,
    size_bytes: u64,
}

fn require_appearance_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    let label = window.label();
    if label == "main" || label.starts_with("note-") || label.starts_with("editor-") {
        Ok(())
    } else {
        Err("Command is not permitted from this window.".to_string())
    }
}

pub(crate) fn clamp_window_opacity(opacity: f64) -> Result<f64, String> {
    if !opacity.is_finite() {
        return Err("Invalid window opacity value.".to_string());
    }
    Ok(opacity.clamp(MIN_WINDOW_OPACITY, MAX_WINDOW_OPACITY))
}

fn sanitize_file_name(raw: &str) -> String {
    let base = raw
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>();
    if base.is_empty() {
        return "background".to_string();
    }
    base.chars().take(120).collect()
}

fn is_allowed_mime(mime: &str) -> bool {
    matches!(
        mime,
        "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/bmp"
    )
}

fn is_safe_stored_file(name: &str) -> bool {
    !name.is_empty()
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains("..")
        && name.starts_with(STORED_PREFIX)
        && name != META_FILE
}

fn is_reparse_or_symlink(meta: &fs::Metadata) -> bool {
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return true;
        }
    }
    false
}

fn remove_stale_images(meta_dir: &Path, keep_file: Option<&str>) {
    for ext in IMAGE_EXTS {
        let name = format!("{STORED_PREFIX}{ext}");
        if keep_file == Some(name.as_str()) {
            continue;
        }
        let candidate = meta_dir.join(name);
        if candidate.exists() {
            let _ = fs::remove_file(candidate);
        }
    }
}

fn make_reader(bytes: &[u8], format: ImageFormat) -> ImageReader<Cursor<&[u8]>> {
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_DECODE_DIMENSION);
    limits.max_image_height = Some(MAX_DECODE_DIMENSION);
    limits.max_alloc = Some(MAX_DECODE_ALLOC);

    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    reader.limits(limits);
    reader
}

pub(crate) fn process_and_store_image(
    meta_dir: &Path,
    raw_name: &str,
    bytes: &[u8],
) -> Result<AppBackgroundImage, String> {
    if bytes.is_empty() {
        return Err("Selected image file is empty.".to_string());
    }
    if bytes.len() > MAX_INPUT_BYTES {
        return Err("Background image must be 25 MB or smaller.".to_string());
    }

    let file_name = sanitize_file_name(raw_name);
    let format = image::guess_format(bytes).map_err(|_| {
        "Unsupported or invalid image file. Use PNG, JPEG, WebP, GIF, or BMP.".to_string()
    })?;

    if !matches!(
        format,
        ImageFormat::Png
            | ImageFormat::Jpeg
            | ImageFormat::WebP
            | ImageFormat::Gif
            | ImageFormat::Bmp
    ) {
        return Err("Unsupported image format. Use PNG, JPEG, WebP, GIF, or BMP.".to_string());
    }

    let (width, height) = make_reader(bytes, format)
        .into_dimensions()
        .map_err(|_| "Could not read image dimensions.".to_string())?;

    if width == 0 || height == 0 {
        return Err("Image dimensions must be greater than zero.".to_string());
    }

    let (stored_file, mime_type, out_bytes, out_width, out_height) = if format == ImageFormat::Gif
        && bytes.len() <= MAX_GIF_BYTES
        && width <= MAX_DIMENSION
        && height <= MAX_DIMENSION
    {
        (
            "app-background.gif".to_string(),
            "image/gif".to_string(),
            bytes.to_vec(),
            width,
            height,
        )
    } else if matches!(
        format,
        ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP
    ) && bytes.len() <= MAX_PASSTHROUGH_BYTES
        && width <= MAX_DIMENSION
        && height <= MAX_DIMENSION
    {
        let (ext, mime) = match format {
            ImageFormat::Png => ("png", "image/png"),
            ImageFormat::WebP => ("webp", "image/webp"),
            _ => ("jpg", "image/jpeg"),
        };
        (
            format!("{STORED_PREFIX}{ext}"),
            mime.to_string(),
            bytes.to_vec(),
            width,
            height,
        )
    } else {
        let decoded = make_reader(bytes, format)
            .decode()
            .map_err(|e| format!("Could not decode image: {e}"))?;
        let processed = if decoded.width() > MAX_DIMENSION || decoded.height() > MAX_DIMENSION {
            decoded.resize(MAX_DIMENSION, MAX_DIMENSION, FilterType::Lanczos3)
        } else {
            decoded
        };
        let pw = processed.width();
        let ph = processed.height();

        if processed.color().has_alpha() {
            let rgba = processed.into_rgba8();
            if rgba.pixels().any(|p| p[3] < 255) {
                let mut buf = Vec::new();
                image::codecs::png::PngEncoder::new(&mut buf)
                    .write_image(rgba.as_raw(), pw, ph, ColorType::Rgba8.into())
                    .map_err(|e| format!("Failed encoding PNG background: {e}"))?;
                (
                    "app-background.png".to_string(),
                    "image/png".to_string(),
                    buf,
                    pw,
                    ph,
                )
            } else {
                let rgb = image::DynamicImage::ImageRgba8(rgba).into_rgb8();
                let mut buf = Vec::new();
                let encoder = JpegEncoder::new_with_quality(&mut buf, 88);
                encoder
                    .write_image(rgb.as_raw(), pw, ph, ColorType::Rgb8.into())
                    .map_err(|e| format!("Failed encoding JPEG background: {e}"))?;
                (
                    "app-background.jpg".to_string(),
                    "image/jpeg".to_string(),
                    buf,
                    pw,
                    ph,
                )
            }
        } else {
            let rgb = processed.into_rgb8();
            let mut buf = Vec::new();
            let encoder = JpegEncoder::new_with_quality(&mut buf, 88);
            encoder
                .write_image(rgb.as_raw(), pw, ph, ColorType::Rgb8.into())
                .map_err(|e| format!("Failed encoding JPEG background: {e}"))?;
            (
                "app-background.jpg".to_string(),
                "image/jpeg".to_string(),
                buf,
                pw,
                ph,
            )
        }
    };

    let size_bytes = out_bytes.len() as u64;
    let meta = StoredBackgroundMeta {
        file_name: file_name.clone(),
        stored_file: stored_file.clone(),
        mime_type: mime_type.clone(),
        width: out_width,
        height: out_height,
        size_bytes,
    };
    let meta_json = serde_json::to_vec_pretty(&meta).map_err(|e| e.to_string())?;

    {
        let _guard = BG_STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        fs::create_dir_all(meta_dir).map_err(|e| e.to_string())?;
        remove_stale_images(meta_dir, Some(&stored_file));
        write_atomic(&meta_dir.join(&stored_file), &out_bytes, false, true)
            .map_err(|e| e.to_string())?;
        write_atomic(&meta_dir.join(META_FILE), &meta_json, false, true)
            .map_err(|e| e.to_string())?;
    }

    let data_url = format!("data:{mime_type};base64,{}", STANDARD.encode(&out_bytes));
    Ok(AppBackgroundImage {
        data_url,
        file_name,
        width: out_width,
        height: out_height,
        size_bytes,
    })
}

pub(crate) fn load_stored_background(
    meta_dir: &Path,
) -> Result<Option<AppBackgroundImage>, String> {
    let _guard = BG_STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let meta_path = meta_dir.join(META_FILE);
    if !meta_path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&meta_path).map_err(|e| e.to_string())?;
    let meta: StoredBackgroundMeta = match serde_json::from_str(&raw) {
        Ok(m) => m,
        Err(_) => return Ok(None),
    };
    if !is_safe_stored_file(&meta.stored_file) || !is_allowed_mime(&meta.mime_type) {
        return Ok(None);
    }
    let img_path = meta_dir.join(&meta.stored_file);
    if !img_path.exists() {
        return Ok(None);
    }
    let bytes = fs::read(&img_path).map_err(|e| e.to_string())?;
    let data_url = format!("data:{};base64,{}", meta.mime_type, STANDARD.encode(&bytes));
    Ok(Some(AppBackgroundImage {
        data_url,
        file_name: meta.file_name,
        width: meta.width,
        height: meta.height,
        size_bytes: meta.size_bytes,
    }))
}

pub(crate) fn clear_stored_background(meta_dir: &Path) -> Result<(), String> {
    let _guard = BG_STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let meta_path = meta_dir.join(META_FILE);
    if meta_path.exists() {
        fs::remove_file(meta_path).map_err(|e| e.to_string())?;
    }
    remove_stale_images(meta_dir, None);
    Ok(())
}

#[cfg(windows)]
fn apply_win_opacity(app: &tauri::AppHandle, win: &tauri::WebviewWindow, opacity: f64) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetLayeredWindowAttributes, SetWindowLongPtrW, SetWindowPos,
        GWL_EXSTYLE, LWA_ALPHA, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        SWP_NOZORDER, WS_EX_LAYERED,
    };

    let alpha = (opacity * 255.0).round().clamp(115.0, 255.0) as u8;
    if let Ok(raw_hwnd) = win.hwnd() {
        let hwnd_val = raw_hwnd.0 as usize;
        let _ = app.run_on_main_thread(move || {
            let hwnd = hwnd_val as HWND;
            let layered = WS_EX_LAYERED as isize;
            unsafe {
                let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                let has_layered = (ex_style & layered) != 0;
                if alpha == 255 {
                    if has_layered {
                        SetLayeredWindowAttributes(hwnd, 0, 255, LWA_ALPHA);
                        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style & !layered);
                        SetWindowPos(
                            hwnd,
                            std::ptr::null_mut(),
                            0,
                            0,
                            0,
                            0,
                            SWP_FRAMECHANGED
                                | SWP_NOMOVE
                                | SWP_NOSIZE
                                | SWP_NOZORDER
                                | SWP_NOACTIVATE,
                        );
                    }
                } else {
                    if !has_layered {
                        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style | layered);
                        SetWindowPos(
                            hwnd,
                            std::ptr::null_mut(),
                            0,
                            0,
                            0,
                            0,
                            SWP_FRAMECHANGED
                                | SWP_NOMOVE
                                | SWP_NOSIZE
                                | SWP_NOZORDER
                                | SWP_NOACTIVATE,
                        );
                    }
                    SetLayeredWindowAttributes(hwnd, 0, alpha, LWA_ALPHA);
                }
            }
        });
    }
}

#[tauri::command]
pub async fn get_app_background_image(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<AppBackgroundImage>, String> {
    require_appearance_window(&window)?;
    let meta_dir = state.storage.meta_dir();
    tauri::async_runtime::spawn_blocking(move || load_stored_background(&meta_dir))
        .await
        .map_err(|_| "Failed loading background image.".to_string())?
}

#[tauri::command]
pub async fn save_app_background_image_from_path(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    path: String,
) -> Result<AppBackgroundImage, String> {
    crate::require_main_window(&window)?;
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("No image path was provided.".to_string());
    }
    if crate::app_icons::is_unc_or_device_path(trimmed) {
        return Err("Network or device image paths are not supported.".to_string());
    }

    let path_buf = std::path::PathBuf::from(trimmed);
    let meta_dir = state.storage.meta_dir();
    tauri::async_runtime::spawn_blocking(move || {
        let sym_meta = fs::symlink_metadata(&path_buf)
            .map_err(|_| "Could not access the selected image file.".to_string())?;
        if is_reparse_or_symlink(&sym_meta) {
            return Err("Symlinks and reparse points are not allowed.".to_string());
        }
        if !sym_meta.is_file() {
            return Err("Selected path is not a regular file.".to_string());
        }
        if sym_meta.len() > MAX_INPUT_BYTES as u64 {
            return Err("Background image must be 25 MB or smaller.".to_string());
        }
        let bytes = fs::read(&path_buf).map_err(|e| format!("Failed reading image file: {e}"))?;
        let raw_name = path_buf
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("background");
        process_and_store_image(&meta_dir, raw_name, &bytes)
    })
    .await
    .map_err(|_| "Failed saving background image.".to_string())?
}

#[tauri::command]
pub async fn save_app_background_image_bytes(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    file_name: String,
    data_base64: String,
) -> Result<AppBackgroundImage, String> {
    crate::require_main_window(&window)?;
    let max_b64 = MAX_INPUT_BYTES * 4 / 3 + 16;
    if data_base64.len() > max_b64 {
        return Err("Background image must be 25 MB or smaller.".to_string());
    }
    let meta_dir = state.storage.meta_dir();
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = STANDARD
            .decode(data_base64.trim())
            .map_err(|_| "Invalid base64 image data.".to_string())?;
        process_and_store_image(&meta_dir, &file_name, &bytes)
    })
    .await
    .map_err(|_| "Failed saving background image.".to_string())?
}

#[tauri::command]
pub async fn clear_app_background_image(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), String> {
    crate::require_main_window(&window)?;
    let meta_dir = state.storage.meta_dir();
    tauri::async_runtime::spawn_blocking(move || clear_stored_background(&meta_dir))
        .await
        .map_err(|_| "Failed clearing background image.".to_string())?
}

#[tauri::command]
pub fn set_window_opacity(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    opacity: f64,
) -> Result<f64, String> {
    require_appearance_window(&window)?;
    let clamped = clamp_window_opacity(opacity)?;

    #[cfg(windows)]
    apply_win_opacity(&app, &window, clamped);

    if window.label() == "main" {
        for (label, other) in app.webview_windows() {
            if label.starts_with("note-") || label.starts_with("editor-") {
                #[cfg(windows)]
                apply_win_opacity(&app, &other, clamped);
                let _ = other.emit("rbox-opacity-updated", clamped);
            }
        }
    }

    Ok(clamped)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgba};

    fn make_png_bytes(width: u32, height: u32) -> Vec<u8> {
        let img: ImageBuffer<Rgba<u8>, Vec<u8>> = ImageBuffer::from_fn(width, height, |x, y| {
            Rgba([(x % 256) as u8, (y % 256) as u8, 128, 255])
        });
        let mut out = Vec::new();
        image::codecs::png::PngEncoder::new(&mut out)
            .write_image(img.as_raw(), width, height, ColorType::Rgba8.into())
            .expect("encode png");
        out
    }

    #[test]
    fn clamp_opacity_enforces_bounds_and_rejects_non_finite() {
        assert_eq!(clamp_window_opacity(0.1).unwrap(), MIN_WINDOW_OPACITY);
        assert_eq!(clamp_window_opacity(0.45).unwrap(), 0.45);
        assert_eq!(clamp_window_opacity(0.82).unwrap(), 0.82);
        assert_eq!(clamp_window_opacity(1.5).unwrap(), MAX_WINDOW_OPACITY);
        assert!(clamp_window_opacity(f64::NAN).is_err());
        assert!(clamp_window_opacity(f64::INFINITY).is_err());
        assert!(clamp_window_opacity(f64::NEG_INFINITY).is_err());
    }

    #[test]
    fn store_load_and_clear_background_image() {
        let dir = tempfile::tempdir().expect("tempdir");
        let meta_dir = dir.path().join(".rbox");
        let png = make_png_bytes(32, 20);

        let saved =
            process_and_store_image(&meta_dir, r"C:\walls\my-wall.png", &png).expect("save png");
        assert_eq!(saved.file_name, "my-wall.png");
        assert_eq!(saved.width, 32);
        assert_eq!(saved.height, 20);
        assert!(saved.data_url.starts_with("data:image/png;base64,"));

        let loaded = load_stored_background(&meta_dir)
            .expect("load png")
            .expect("image present");
        assert_eq!(loaded.file_name, "my-wall.png");
        assert_eq!(loaded.width, 32);
        assert_eq!(loaded.height, 20);
        assert_eq!(loaded.data_url, saved.data_url);

        clear_stored_background(&meta_dir).expect("clear");
        assert!(load_stored_background(&meta_dir)
            .expect("load after clear")
            .is_none());
    }

    #[test]
    fn rejects_invalid_non_image_bytes() {
        let dir = tempfile::tempdir().expect("tempdir");
        let meta_dir = dir.path().join(".rbox");
        let err = process_and_store_image(&meta_dir, "fake.png", b"not an image at all");
        assert!(err.is_err());
    }

    #[test]
    fn downscales_oversized_image_preserving_aspect_ratio() {
        let dir = tempfile::tempdir().expect("tempdir");
        let meta_dir = dir.path().join(".rbox");
        let big = make_png_bytes(3000, 1500);

        let saved = process_and_store_image(&meta_dir, "big.png", &big).expect("save oversized");
        assert_eq!(saved.width, MAX_DIMENSION);
        assert_eq!(saved.height, MAX_DIMENSION / 2);
        assert!(saved.data_url.starts_with("data:image/jpeg;base64,"));
    }

    #[test]
    fn downscales_oversized_transparent_image_as_png() {
        let dir = tempfile::tempdir().expect("tempdir");
        let meta_dir = dir.path().join(".rbox");
        let width = 2600u32;
        let height = 1300u32;
        let img: ImageBuffer<Rgba<u8>, Vec<u8>> = ImageBuffer::from_fn(width, height, |x, y| {
            let alpha = if x < 100 && y < 100 { 128 } else { 255 };
            Rgba([80, 140, 220, alpha])
        });
        let mut png = Vec::new();
        image::codecs::png::PngEncoder::new(&mut png)
            .write_image(img.as_raw(), width, height, ColorType::Rgba8.into())
            .expect("encode transparent png");

        let saved =
            process_and_store_image(&meta_dir, "alpha.png", &png).expect("save transparent");
        assert_eq!(saved.width, MAX_DIMENSION);
        assert_eq!(saved.height, MAX_DIMENSION / 2);
        assert!(saved.data_url.starts_with("data:image/png;base64,"));
    }

    #[test]
    fn load_rejects_tampered_mime_type() {
        let dir = tempfile::tempdir().expect("tempdir");
        let meta_dir = dir.path().join(".rbox");
        let png = make_png_bytes(8, 8);
        process_and_store_image(&meta_dir, "ok.png", &png).expect("save png");

        let meta_path = meta_dir.join(META_FILE);
        let tampered = serde_json::json!({
            "fileName": "ok.png",
            "storedFile": "app-background.png",
            "mimeType": "image/svg+xml",
            "width": 8,
            "height": 8,
            "sizeBytes": png.len()
        });
        fs::write(&meta_path, serde_json::to_vec(&tampered).unwrap()).expect("write tampered meta");

        assert!(load_stored_background(&meta_dir)
            .expect("load returns ok")
            .is_none());
    }
}
