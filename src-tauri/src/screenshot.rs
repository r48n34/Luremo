use crate::app_icons::is_unc_or_device_path;
use crate::hotkeys::HotkeyStatus;
use crate::AppState;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::{DateTime, Local, Utc};
use image::codecs::bmp::BmpEncoder;
use image::codecs::gif::GifEncoder;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use image::codecs::tiff::TiffEncoder;
use image::codecs::webp::WebPEncoder;
use image::imageops::FilterType;
use image::{ExtendedColorType, Frame, ImageEncoder, Rgb, RgbImage, RgbaImage};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

mod history;
use history::{load_history_from_meta, load_history_raw_from_meta};

pub const CAPTURED_EVENT: &str = "screenshot-captured";

pub const HOTKEY_REGION: &str = "screenshot.region";
pub const HOTKEY_LAST_REGION: &str = "screenshot.lastRegion";

pub const ALL_SCREENSHOT_HOTKEYS: &[&str] = &[HOTKEY_REGION, HOTKEY_LAST_REGION];

const MAX_HISTORY_ITEMS: usize = 500;
const MAX_PREVIEW_BYTES: u64 = 25 * 1024 * 1024;
const THUMB_MAX_WIDTH: u32 = 480;
const THUMB_MAX_HEIGHT: u32 = 320;

fn default_true() -> bool {
    true
}

fn default_jpeg_quality() -> u8 {
    90
}

fn default_filename_pattern() -> String {
    "screenshot_%y-%mo-%d_%h-%mi-%s".to_string()
}

fn default_hotkey_region() -> HotkeyBinding {
    HotkeyBinding {
        enabled: true,
        shortcut: "CmdOrCtrl+Alt+S".to_string(),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ScreenshotMode {
    Region,
    LastRegion,
}

impl ScreenshotMode {
    pub fn token_name(self) -> &'static str {
        match self {
            Self::Region | Self::LastRegion => "region",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ScreenshotFormat {
    #[default]
    Png,
    Jpeg,
    Webp,
    Bmp,
    Gif,
    Tiff,
}

impl ScreenshotFormat {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::Webp => "webp",
            Self::Bmp => "bmp",
            Self::Gif => "gif",
            Self::Tiff => "tiff",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Png => "PNG",
            Self::Jpeg => "JPEG",
            Self::Webp => "WebP",
            Self::Bmp => "BMP",
            Self::Gif => "GIF",
            Self::Tiff => "TIFF",
        }
    }

    pub fn mime_type(self) -> &'static str {
        match self {
            Self::Png => "image/png",
            Self::Jpeg => "image/jpeg",
            Self::Webp => "image/webp",
            Self::Bmp => "image/bmp",
            Self::Gif => "image/gif",
            Self::Tiff => "image/tiff",
        }
    }
}

fn normalized_additional_formats(
    primary: ScreenshotFormat,
    additional: Vec<ScreenshotFormat>,
) -> Vec<ScreenshotFormat> {
    let mut out = Vec::new();
    for fmt in additional {
        if fmt != primary && !out.contains(&fmt) {
            out.push(fmt);
        }
    }
    out
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum SubfolderPattern {
    None,
    #[default]
    YearMonth,
    YearSlashMonth,
    YearMonthDay,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum DuplicateAction {
    #[default]
    AppendNumber,
    Overwrite,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedRegion {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyBinding {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub shortcut: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotHotkeys {
    #[serde(default = "default_hotkey_region")]
    pub region: HotkeyBinding,
    #[serde(default)]
    pub last_region: HotkeyBinding,
}

impl Default for ScreenshotHotkeys {
    fn default() -> Self {
        Self {
            region: default_hotkey_region(),
            last_region: HotkeyBinding::default(),
        }
    }
}

impl ScreenshotHotkeys {
    pub fn binding(&self, action_id: &str) -> Option<&HotkeyBinding> {
        match action_id {
            HOTKEY_REGION => Some(&self.region),
            HOTKEY_LAST_REGION => Some(&self.last_region),
            _ => None,
        }
    }

    pub fn binding_mut(&mut self, action_id: &str) -> Option<&mut HotkeyBinding> {
        match action_id {
            HOTKEY_REGION => Some(&mut self.region),
            HOTKEY_LAST_REGION => Some(&mut self.last_region),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotConfig {
    // After-capture tasks
    #[serde(default = "default_true")]
    pub copy_image_to_clipboard: bool,
    #[serde(default = "default_true")]
    pub save_to_file: bool,
    #[serde(default)]
    pub copy_file_path_to_clipboard: bool,
    #[serde(default = "default_true")]
    pub show_notification: bool,
    #[serde(default = "default_true")]
    pub hide_main_window: bool,
    // Capture options
    #[serde(default)]
    pub include_cursor: bool,
    #[serde(default)]
    pub delay_secs: u32,
    #[serde(default = "default_true")]
    pub region_show_crosshair: bool,
    #[serde(default = "default_true")]
    pub region_show_magnifier: bool,
    #[serde(default = "default_true")]
    pub region_dim_background: bool,
    // Destinations & naming
    #[serde(default)]
    pub save_dir: Option<String>,
    #[serde(default)]
    pub subfolder_pattern: SubfolderPattern,
    #[serde(default = "default_filename_pattern")]
    pub filename_pattern: String,
    #[serde(default)]
    pub format: ScreenshotFormat,
    #[serde(default = "default_jpeg_quality")]
    pub jpeg_quality: u8,
    #[serde(default)]
    pub multi_format_enabled: bool,
    #[serde(default)]
    pub additional_formats: Vec<ScreenshotFormat>,
    #[serde(default)]
    pub duplicate_action: DuplicateAction,
    // Last captured region
    #[serde(default)]
    pub last_region: Option<SavedRegion>,
    // Hotkeys
    #[serde(default)]
    pub hotkeys: ScreenshotHotkeys,
}

impl Default for ScreenshotConfig {
    fn default() -> Self {
        Self {
            copy_image_to_clipboard: true,
            save_to_file: true,
            copy_file_path_to_clipboard: false,
            show_notification: true,
            hide_main_window: true,
            include_cursor: false,
            delay_secs: 0,
            region_show_crosshair: true,
            region_show_magnifier: true,
            region_dim_background: true,
            save_dir: None,
            subfolder_pattern: SubfolderPattern::YearMonth,
            filename_pattern: default_filename_pattern(),
            format: ScreenshotFormat::Png,
            jpeg_quality: default_jpeg_quality(),
            multi_format_enabled: false,
            additional_formats: Vec::new(),
            duplicate_action: DuplicateAction::AppendNumber,
            last_region: None,
            hotkeys: ScreenshotHotkeys::default(),
        }
    }
}

impl ScreenshotConfig {
    pub fn effective_formats(&self) -> Vec<ScreenshotFormat> {
        let mut formats = vec![self.format];
        if self.multi_format_enabled {
            for &fmt in &self.additional_formats {
                if fmt != self.format && !formats.contains(&fmt) {
                    formats.push(fmt);
                }
            }
        }
        formats
    }

    pub fn normalized(mut self) -> Self {
        self.delay_secs = self.delay_secs.min(30);
        self.jpeg_quality = self.jpeg_quality.clamp(10, 100);
        self.additional_formats =
            normalized_additional_formats(self.format, self.additional_formats);
        if self.filename_pattern.trim().is_empty() {
            self.filename_pattern = default_filename_pattern();
        } else {
            self.filename_pattern = self.filename_pattern.trim().chars().take(120).collect();
        }
        if let Some(ref dir) = self.save_dir {
            let trimmed = dir.trim();
            if trimmed.is_empty() {
                self.save_dir = None;
            } else {
                self.save_dir = Some(trimmed.to_string());
            }
        }
        self
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotSavedFile {
    pub file_path: String,
    pub file_name: String,
    pub format: ScreenshotFormat,
    pub size_bytes: u64,
    #[serde(default = "default_true")]
    pub file_exists: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotHistoryItem {
    pub id: String,
    pub file_path: Option<String>,
    pub file_name: String,
    pub mode: ScreenshotMode,
    pub width: u32,
    pub height: u32,
    pub size_bytes: u64,
    pub format: ScreenshotFormat,
    pub created_at: String,
    pub copied_to_clipboard: bool,
    pub has_thumbnail: bool,
    #[serde(default = "default_true")]
    pub file_exists: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extra_files: Vec<ScreenshotSavedFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotCaptureResult {
    pub item: ScreenshotHistoryItem,
    pub warning: Option<String>,
    pub removed_ids: Vec<String>,
    pub last_region: Option<SavedRegion>,
}

#[derive(Default)]
pub struct ScreenshotRuntime {
    io_lock: Mutex<()>,
    capturing: AtomicBool,
}

fn screenshot_config_path(meta_dir: &Path) -> PathBuf {
    meta_dir.join("screenshot-config.json")
}

fn screenshot_history_path(meta_dir: &Path) -> PathBuf {
    meta_dir.join("screenshots-history.json")
}

fn screenshot_thumbs_dir(meta_dir: &Path) -> PathBuf {
    meta_dir.join("screenshot-thumbs")
}

fn screenshot_thumb_path(meta_dir: &Path, id: &str) -> PathBuf {
    screenshot_thumbs_dir(meta_dir).join(format!("{id}.jpg"))
}

fn is_valid_entry_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn replace_file(tmp: tempfile::NamedTempFile, path: &Path) -> std::io::Result<()> {
    // On Windows, a reader without FILE_SHARE_DELETE temporarily blocks atomic replacement.
    // Retry the rename only. Never truncate the destination or re-encode the image.
    #[cfg(windows)]
    let tmp = {
        use windows_sys::Win32::Foundation::{
            ERROR_ACCESS_DENIED, ERROR_LOCK_VIOLATION, ERROR_SHARING_VIOLATION,
        };
        let mut tmp = tmp;
        for delay in [10, 20, 40, 80] {
            match tmp.persist(path) {
                Ok(_) => return Ok(()),
                Err(e)
                    if matches!(
                        e.error.raw_os_error().map(|n| n as u32),
                        Some(ERROR_ACCESS_DENIED | ERROR_SHARING_VIOLATION | ERROR_LOCK_VIOLATION)
                    ) =>
                {
                    tmp = e.file;
                    std::thread::sleep(Duration::from_millis(delay));
                }
                Err(e) => return Err(e.error),
            }
        }
        tmp
    };
    tmp.persist(path).map(|_| ()).map_err(|e| e.error)
}

fn write_bytes_atomic(path: &Path, bytes: &[u8], create_only: bool) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("Invalid destination path: {}", path.display()))?;
    fs::create_dir_all(parent).map_err(|e| format!("Could not create folder: {e}"))?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|e| format!("Could not create temp file: {e}"))?;
    tmp.write_all(bytes)
        .map_err(|e| format!("Could not write file: {e}"))?;
    tmp.as_file()
        .sync_all()
        .map_err(|e| format!("Could not flush file: {e}"))?;
    if create_only {
        tmp.persist_noclobber(path)
            .map_err(|e| format!("Could not save file: {}", e.error))?;
    } else {
        replace_file(tmp, path).map_err(|e| format!("Could not save file: {e}"))?;
    }
    Ok(())
}

fn write_json_owner_only<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("Invalid path: {}", path.display()))?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    tmp.write_all(&bytes).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = tmp
            .as_file()
            .set_permissions(fs::Permissions::from_mode(0o600));
    }
    tmp.as_file().sync_all().map_err(|e| e.to_string())?;
    replace_file(tmp, path).map_err(|e| e.to_string())
}

fn load_config(app: &AppHandle) -> Result<ScreenshotConfig, String> {
    load_config_from_meta(&app.state::<AppState>().storage.meta_dir())
}

fn load_config_from_meta(meta_dir: &Path) -> Result<ScreenshotConfig, String> {
    match fs::read(screenshot_config_path(meta_dir)) {
        Ok(raw) => serde_json::from_slice::<ScreenshotConfig>(&raw)
            .map(ScreenshotConfig::normalized)
            .map_err(|e| format!("Invalid screenshot settings: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(ScreenshotConfig::default()),
        Err(e) => Err(format!("Could not load screenshot settings: {e}")),
    }
}

fn update_config(
    runtime: &ScreenshotRuntime,
    meta_dir: &Path,
    update: impl FnOnce(&mut ScreenshotConfig),
) -> Result<ScreenshotConfig, String> {
    let _guard = runtime.io_lock.lock().unwrap_or_else(|e| e.into_inner());
    let mut cfg = load_config_from_meta(meta_dir)?;
    update(&mut cfg);
    write_json_owner_only(&screenshot_config_path(meta_dir), &cfg)?;
    Ok(cfg)
}

fn save_config_to_meta(
    runtime: &ScreenshotRuntime,
    meta_dir: &Path,
    config: ScreenshotConfig,
) -> Result<ScreenshotConfig, String> {
    let normalized = config.normalized();
    if let Some(ref custom) = normalized.save_dir {
        if is_unc_or_device_path(custom) {
            return Err("Network/UNC save directories are not allowed.".to_string());
        }
        let p = Path::new(custom);
        if !p.is_absolute() {
            return Err("Save directory must be an absolute path.".to_string());
        }
    }
    // These fields have independent writers (native capture and the shortcut registry).
    update_config(runtime, meta_dir, |cfg| {
        *cfg = ScreenshotConfig {
            last_region: cfg.last_region.take(),
            hotkeys: std::mem::take(&mut cfg.hotkeys),
            ..normalized
        };
    })
}

pub fn default_screenshot_dir(app: &AppHandle) -> PathBuf {
    let base = app
        .path()
        .picture_dir()
        .ok()
        .or_else(|| app.path().download_dir().ok())
        .or_else(|| app.path().home_dir().ok())
        .unwrap_or_else(|| app.state::<AppState>().storage.app_data_dir().to_path_buf());
    base.join("Luremo").join("Screenshots")
}

fn resolve_base_save_dir(app: &AppHandle, config: &ScreenshotConfig) -> Result<PathBuf, String> {
    if let Some(ref custom) = config.save_dir {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            if is_unc_or_device_path(trimmed) {
                return Err("Network/UNC save directories are not allowed.".to_string());
            }
            let p = PathBuf::from(trimmed);
            if !p.is_absolute() {
                return Err("Save directory must be an absolute path.".to_string());
            }
            return Ok(p);
        }
    }
    Ok(default_screenshot_dir(app))
}

fn subfolder_for_time(pattern: SubfolderPattern, now: &DateTime<Local>) -> Option<PathBuf> {
    match pattern {
        SubfolderPattern::None => None,
        SubfolderPattern::YearMonth => Some(PathBuf::from(now.format("%Y-%m").to_string())),
        SubfolderPattern::YearSlashMonth => {
            Some(PathBuf::from(now.format("%Y").to_string()).join(now.format("%m").to_string()))
        }
        SubfolderPattern::YearMonthDay => Some(PathBuf::from(now.format("%Y-%m-%d").to_string())),
    }
}

pub fn sanitize_filename_segment(raw: &str, max_chars: usize) -> String {
    let mut out = String::new();
    for ch in raw.chars() {
        if ch.is_control() || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
            out.push('_');
        } else {
            out.push(ch);
        }
    }
    let collapsed = out.split_whitespace().collect::<Vec<_>>().join("_");
    let trimmed = collapsed.trim_matches(|c: char| c == '.' || c == ' ' || c == '_');
    let shortened: String = trimmed.chars().take(max_chars).collect();
    let final_str = shortened.trim_matches(|c: char| c == '.' || c == ' ' || c == '_');
    if final_str.is_empty() {
        return "screenshot".to_string();
    }
    let upper = final_str.to_ascii_uppercase();
    let stem = upper.split('.').next().unwrap_or(&upper);
    if matches!(
        stem,
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    ) {
        format!("_{final_str}")
    } else {
        final_str.to_string()
    }
}

pub fn expand_filename_pattern(
    pattern: &str,
    now: &DateTime<Local>,
    mode: ScreenshotMode,
    width: u32,
    height: u32,
    rand_hex: &str,
) -> String {
    let y = now.format("%Y").to_string();
    let mo = now.format("%m").to_string();
    let d = now.format("%d").to_string();
    let h = now.format("%H").to_string();
    let mi = now.format("%M").to_string();
    let s = now.format("%S").to_string();
    let w = width.to_string();
    let hpx = height.to_string();
    let mode_name = mode.token_name();

    // Single-pass longest-match expansion prevents token prefix collisions (%mo inside %mode).
    let tokens: &[(&str, &str)] = &[
        ("%mode", mode_name),
        ("%rand", rand_hex),
        ("%hpx", &hpx),
        ("%mo", &mo),
        ("%mi", &mi),
        ("%y", &y),
        ("%d", &d),
        ("%h", &h),
        ("%s", &s),
        ("%w", &w),
    ];

    let mut expanded = String::with_capacity(pattern.len() + 32);
    let mut rest = pattern;
    while !rest.is_empty() {
        if let Some((tok, val)) = tokens.iter().find(|(tok, _)| rest.starts_with(tok)) {
            expanded.push_str(val);
            rest = &rest[tok.len()..];
        } else {
            let ch = rest.chars().next().unwrap();
            expanded.push(ch);
            rest = &rest[ch.len_utf8()..];
        }
    }

    sanitize_filename_segment(&expanded, 120)
}

#[cfg(test)]
fn save_encoded_with_duplicate_policy(
    dir: &Path,
    stem: &str,
    ext: &str,
    bytes: &[u8],
    duplicate_action: DuplicateAction,
) -> Result<(PathBuf, String), String> {
    let saved = save_multi_encoded_with_duplicate_policy(
        dir,
        stem,
        &[(ScreenshotFormat::Png, ext, bytes)],
        duplicate_action,
    )?;
    let first = saved
        .into_iter()
        .next()
        .ok_or_else(|| "No encoded file to save.".to_string())?;
    Ok((first.1, first.2))
}

fn save_multi_encoded_with_duplicate_policy(
    dir: &Path,
    stem: &str,
    files: &[(ScreenshotFormat, &str, &[u8])],
    duplicate_action: DuplicateAction,
) -> Result<Vec<(ScreenshotFormat, PathBuf, String, u64)>, String> {
    if files.is_empty() {
        return Ok(Vec::new());
    }
    fs::create_dir_all(dir).map_err(|e| format!("Could not create save folder: {e}"))?;
    match duplicate_action {
        DuplicateAction::Overwrite => {
            let mut saved = Vec::with_capacity(files.len());
            for &(fmt, ext, bytes) in files {
                let name = format!("{stem}.{ext}");
                let full = dir.join(&name);
                write_bytes_atomic(&full, bytes, false)?;
                saved.push((fmt, full, name, bytes.len() as u64));
            }
            Ok(saved)
        }
        DuplicateAction::AppendNumber => {
            for attempt in 0..1000u32 {
                let candidate_stem = if attempt == 0 {
                    stem.to_string()
                } else {
                    format!("{stem}_{attempt}")
                };
                // Pick one shared stem that is free across every target format.
                let any_exists = files
                    .iter()
                    .any(|(_, ext, _)| dir.join(format!("{candidate_stem}.{ext}")).exists());
                if any_exists {
                    continue;
                }
                let mut saved = Vec::with_capacity(files.len());
                let mut collided = false;
                for &(fmt, ext, bytes) in files {
                    let name = format!("{candidate_stem}.{ext}");
                    let full = dir.join(&name);
                    match write_bytes_atomic(&full, bytes, true) {
                        Ok(()) => saved.push((fmt, full, name, bytes.len() as u64)),
                        Err(_) if full.exists() => {
                            // Clean up partial files from this racing attempt and retry next number.
                            for (_, p, _, _) in saved.drain(..) {
                                let _ = fs::remove_file(p);
                            }
                            collided = true;
                            break;
                        }
                        Err(e) => {
                            for (_, p, _, _) in saved.drain(..) {
                                let _ = fs::remove_file(p);
                            }
                            return Err(e);
                        }
                    }
                }
                if collided {
                    continue;
                }
                return Ok(saved);
            }
            Err("Could not find an available filename after 1000 attempts.".to_string())
        }
    }
}

fn flatten_rgba_to_rgb(img: &RgbaImage, bg: Rgb<u8>) -> RgbImage {
    let (w, h) = img.dimensions();
    let mut rgb = RgbImage::new(w, h);
    for (x, y, px) in img.enumerate_pixels() {
        let a = px[3] as u32;
        if a == 255 {
            rgb.put_pixel(x, y, Rgb([px[0], px[1], px[2]]));
        } else {
            let inv = 255 - a;
            let r = ((px[0] as u32 * a + bg[0] as u32 * inv + 127) / 255) as u8;
            let g = ((px[1] as u32 * a + bg[1] as u32 * inv + 127) / 255) as u8;
            let b = ((px[2] as u32 * a + bg[2] as u32 * inv + 127) / 255) as u8;
            rgb.put_pixel(x, y, Rgb([r, g, b]));
        }
    }
    rgb
}

fn encode_image(
    img: &RgbaImage,
    format: ScreenshotFormat,
    jpeg_quality: u8,
) -> Result<Vec<u8>, String> {
    let (w, h) = img.dimensions();
    let mut out = Vec::new();
    match format {
        ScreenshotFormat::Png => {
            PngEncoder::new(&mut out)
                .write_image(img.as_raw(), w, h, ExtendedColorType::Rgba8)
                .map_err(|e| format!("PNG encoding failed: {e}"))?;
        }
        ScreenshotFormat::Jpeg => {
            let rgb = flatten_rgba_to_rgb(img, Rgb([255, 255, 255]));
            JpegEncoder::new_with_quality(&mut out, jpeg_quality.clamp(10, 100))
                .write_image(rgb.as_raw(), w, h, ExtendedColorType::Rgb8)
                .map_err(|e| format!("JPEG encoding failed: {e}"))?;
        }
        ScreenshotFormat::Webp => {
            WebPEncoder::new_lossless(&mut out)
                .write_image(img.as_raw(), w, h, ExtendedColorType::Rgba8)
                .map_err(|e| format!("WebP encoding failed: {e}"))?;
        }
        ScreenshotFormat::Bmp => {
            let rgb = flatten_rgba_to_rgb(img, Rgb([255, 255, 255]));
            BmpEncoder::new(&mut out)
                .encode(rgb.as_raw(), w, h, ExtendedColorType::Rgb8)
                .map_err(|e| format!("BMP encoding failed: {e}"))?;
        }
        ScreenshotFormat::Gif => {
            let mut enc = GifEncoder::new(&mut out);
            enc.encode_frame(Frame::new(img.clone()))
                .map_err(|e| format!("GIF encoding failed: {e}"))?;
        }
        ScreenshotFormat::Tiff => {
            TiffEncoder::new(std::io::Cursor::new(&mut out))
                .write_image(img.as_raw(), w, h, ExtendedColorType::Rgba8)
                .map_err(|e| format!("TIFF encoding failed: {e}"))?;
        }
    }
    Ok(out)
}

fn write_thumbnail(meta_dir: &Path, id: &str, img: &RgbaImage) -> Result<bool, String> {
    let (w, h) = img.dimensions();
    let resized;
    let thumb = if w > THUMB_MAX_WIDTH || h > THUMB_MAX_HEIGHT {
        let scale = (THUMB_MAX_WIDTH as f64 / w as f64).min(THUMB_MAX_HEIGHT as f64 / h as f64);
        resized = image::imageops::resize(
            img,
            ((w as f64 * scale).round() as u32).max(1),
            ((h as f64 * scale).round() as u32).max(1),
            FilterType::Triangle,
        );
        &resized
    } else {
        img
    };
    let (tw, th) = thumb.dimensions();
    let rgb = flatten_rgba_to_rgb(thumb, Rgb([24, 24, 28]));
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, 80)
        .write_image(rgb.as_raw(), tw, th, ExtendedColorType::Rgb8)
        .map_err(|e| format!("Thumbnail encoding failed: {e}"))?;
    write_bytes_atomic(&screenshot_thumb_path(meta_dir, id), &out, false)?;
    Ok(true)
}

fn copy_rgba_to_clipboard(img: &RgbaImage) -> Result<(), String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let mut cb = arboard::Clipboard::new().map_err(|e| format!("Clipboard error: {e}"))?;
        let data = arboard::ImageData {
            width: img.width() as usize,
            height: img.height() as usize,
            bytes: std::borrow::Cow::Borrowed(img.as_raw()),
        };
        cb.set_image(data)
            .map_err(|e| format!("Failed copying image to clipboard: {e}"))?;
        Ok(())
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = img;
        Err("Clipboard image copy is not supported on this platform.".to_string())
    }
}

fn copy_text_to_clipboard(text: &str) -> Result<(), String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let mut cb = arboard::Clipboard::new().map_err(|e| format!("Clipboard error: {e}"))?;
        cb.set_text(text.to_string())
            .map_err(|e| format!("Failed copying path to clipboard: {e}"))?;
        Ok(())
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = text;
        Err("Clipboard copy is not supported on this platform.".to_string())
    }
}

fn send_capture_notification(app: &AppHandle, result: &ScreenshotCaptureResult) {
    let item = &result.item;
    #[cfg(desktop)]
    {
        use tauri_plugin_notification::NotificationExt;
        let count = 1 + item.extra_files.len();
        let format_summary = if count > 1 {
            let labels = std::iter::once(item.format.label())
                .chain(item.extra_files.iter().map(|f| f.format.label()))
                .collect::<Vec<_>>()
                .join(", ");
            Some(format!("{count} formats ({labels})"))
        } else {
            None
        };
        let body = if item.copied_to_clipboard && item.file_path.is_some() {
            match format_summary {
                Some(summary) => format!(
                    "{} ({}×{}) · {summary} · Saved & copied",
                    item.file_name, item.width, item.height
                ),
                None => format!(
                    "{} ({}×{}) · Saved & copied",
                    item.file_name, item.width, item.height
                ),
            }
        } else if item.copied_to_clipboard {
            format!("{}×{} · Copied to clipboard", item.width, item.height)
        } else if item.file_path.is_none() {
            "Only a thumbnail is available in history.".to_string()
        } else {
            match format_summary {
                Some(summary) => format!(
                    "{} ({}×{}) · {summary}",
                    item.file_name, item.width, item.height
                ),
                None => format!("{} ({}×{})", item.file_name, item.width, item.height),
            }
        };
        let _ = app
            .notification()
            .builder()
            .title("Screenshot captured")
            .body(match &result.warning {
                Some(warning) => format!("{body} · {warning}"),
                None => body,
            })
            .show();
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, item);
    }
}

fn finalize_capture(
    app: &AppHandle,
    config: &ScreenshotConfig,
    img: RgbaImage,
    mode: ScreenshotMode,
    mut warnings: Vec<String>,
) -> Result<ScreenshotCaptureResult, String> {
    let runtime = app.state::<ScreenshotRuntime>();
    let meta_dir = app.state::<AppState>().storage.meta_dir();
    let (width, height) = img.dimensions();
    let now_local = Local::now();
    let now_utc = Utc::now().to_rfc3339();
    let id = uuid::Uuid::new_v4().to_string();
    let rand_hex = &id[..4];

    let stem = expand_filename_pattern(
        &config.filename_pattern,
        &now_local,
        mode,
        width,
        height,
        rand_hex,
    );

    let target_formats = config.effective_formats();
    let save = || -> Result<Vec<(ScreenshotFormat, String, String, u64)>, String> {
        let mut encoded_files: Vec<(ScreenshotFormat, Vec<u8>)> =
            Vec::with_capacity(target_formats.len());
        let mut encode_errors = Vec::new();
        for &fmt in &target_formats {
            match encode_image(&img, fmt, config.jpeg_quality) {
                Ok(bytes) => encoded_files.push((fmt, bytes)),
                Err(err) => encode_errors.push(format!("{}: {err}", fmt.label())),
            }
        }
        if encoded_files.is_empty() {
            return Err(encode_errors.join("; "));
        }
        let mut dir = resolve_base_save_dir(app, config)?;
        if let Some(sub) = subfolder_for_time(config.subfolder_pattern, &now_local) {
            dir = dir.join(sub);
        }
        let file_refs: Vec<(ScreenshotFormat, &str, &[u8])> = encoded_files
            .iter()
            .map(|(fmt, bytes)| (*fmt, fmt.extension(), bytes.as_slice()))
            .collect();
        // Serialize replacement with deletion of a previous capture at these paths.
        let _guard = runtime.io_lock.lock().unwrap_or_else(|e| e.into_inner());
        let saved = save_multi_encoded_with_duplicate_policy(
            &dir,
            &stem,
            &file_refs,
            config.duplicate_action,
        )?;
        Ok(saved
            .into_iter()
            .map(|(fmt, path, name, size)| (fmt, path.to_string_lossy().to_string(), name, size))
            .collect())
    };
    let saved_files = if config.save_to_file {
        match save() {
            Ok(result) => {
                // Report if any individual format failed to encode while others succeeded.
                for &fmt in &target_formats {
                    if !result.iter().any(|(saved_fmt, _, _, _)| *saved_fmt == fmt) {
                        warnings.push(format!("Could not save {} copy.", fmt.label()));
                    }
                }
                result
            }
            Err(err) => {
                warnings.push(format!("Screenshot was not saved: {err}"));
                Vec::new()
            }
        }
    } else {
        Vec::new()
    };
    let mut iter = saved_files.into_iter();
    let (primary_format, saved_path, file_name, size_bytes) = match iter.next() {
        Some((fmt, path, name, size)) => (fmt, Some(path), name, size),
        None => (
            config.format,
            None,
            format!("{stem}.{}", config.format.extension()),
            0,
        ),
    };
    let extra_files: Vec<ScreenshotSavedFile> = iter
        .map(|(fmt, path, name, size)| ScreenshotSavedFile {
            file_path: path,
            file_name: name,
            format: fmt,
            size_bytes: size,
            file_exists: true,
        })
        .collect();

    let has_thumbnail = match write_thumbnail(&meta_dir, &id, &img) {
        Ok(ok) => ok,
        Err(err) => {
            warnings.push(err);
            false
        }
    };

    let mut copied_to_clipboard = false;
    if config.copy_image_to_clipboard {
        match copy_rgba_to_clipboard(&img) {
            Ok(()) => copied_to_clipboard = true,
            Err(err) => warnings.push(err),
        }
        if copied_to_clipboard && config.copy_file_path_to_clipboard && saved_path.is_some() {
            warnings.push(
                "Both image and file path copy were enabled; image was kept on the clipboard."
                    .to_string(),
            );
        }
    }
    if !copied_to_clipboard && config.copy_file_path_to_clipboard {
        if let Some(ref p) = saved_path {
            match copy_text_to_clipboard(p) {
                Ok(()) => copied_to_clipboard = true,
                Err(err) => warnings.push(err),
            }
        }
    }

    if saved_path.is_none() && !copied_to_clipboard && !has_thumbnail {
        return Err(warnings.join(" "));
    }
    let item = ScreenshotHistoryItem {
        id,
        file_exists: saved_path.is_some(),
        file_path: saved_path,
        file_name,
        mode,
        width,
        height,
        size_bytes,
        format: primary_format,
        created_at: now_utc,
        copied_to_clipboard,
        has_thumbnail,
        extra_files,
    };

    let removed_ids = history::record_capture(&runtime, &meta_dir, &item).map_err(|err| {
        let _ = fs::remove_file(screenshot_thumb_path(&meta_dir, &item.id));
        format!("Could not update screenshot history: {err}")
    })?;
    let result = ScreenshotCaptureResult {
        item,
        removed_ids,
        last_region: config.last_region.clone(),
        warning: if warnings.is_empty() {
            None
        } else {
            Some(warnings.join(" "))
        },
    };

    if config.show_notification {
        send_capture_notification(app, &result);
    }

    let _ = app.emit(CAPTURED_EVENT, &result);
    Ok(result)
}

/// Pixelate a rectangle in the current canvas, preserving earlier redactions.
pub fn pixelate_bgra_buffer(
    buf: &mut [u8],
    stride: usize,
    rect: (usize, usize, usize, usize),
    block: u32,
) {
    let (left, top, w, h) = rect;
    let step = block.max(2) as usize;
    if w == 0
        || h == 0
        || stride == 0
        || left.saturating_add(w) > stride
        || top.saturating_add(h) > buf.len() / 4 / stride
    {
        return;
    }
    let buf = &mut buf[(top * stride + left) * 4..];
    let mut by = 0usize;
    while by < h {
        let y_end = (by + step).min(h);
        let mut bx = 0usize;
        while bx < w {
            let x_end = (bx + step).min(w);
            let mut sum_b = 0u64;
            let mut sum_g = 0u64;
            let mut sum_r = 0u64;
            let mut count = 0u64;
            for y in by..y_end {
                let row = y * stride * 4;
                for x in bx..x_end {
                    let i = row + x * 4;
                    sum_b += buf[i] as u64;
                    sum_g += buf[i + 1] as u64;
                    sum_r += buf[i + 2] as u64;
                    count += 1;
                }
            }
            if count == 0 {
                bx += step;
                continue;
            }
            let avg_b = sum_b.checked_div(count).unwrap_or(0) as u8;
            let avg_g = sum_g.checked_div(count).unwrap_or(0) as u8;
            let avg_r = sum_r.checked_div(count).unwrap_or(0) as u8;
            for y in by..y_end {
                let row = y * stride * 4;
                for x in bx..x_end {
                    let i = row + x * 4;
                    buf[i] = avg_b;
                    buf[i + 1] = avg_g;
                    buf[i + 2] = avg_r;
                    buf[i + 3] = 255;
                }
            }
            bx += step;
        }
        by += step;
    }
}

/// Mask an RGBA image to an inscribed ellipse (transparent outside).
pub fn apply_ellipse_mask(img: &mut RgbaImage) {
    let (w, h) = img.dimensions();
    if w == 0 || h == 0 {
        return;
    }
    let cx = w as f64 / 2.0;
    let cy = h as f64 / 2.0;
    let rx = (w as f64 / 2.0).max(0.5);
    let ry = (h as f64 / 2.0).max(0.5);
    for (x, y, px) in img.enumerate_pixels_mut() {
        let dx = (x as f64 + 0.5 - cx) / rx;
        let dy = (y as f64 + 0.5 - cy) / ry;
        let dist_sq = dx * dx + dy * dy;
        if dist_sq > 1.0 {
            px.0 = [0; 4];
        }
    }
}

fn polygon_crossings(poly: &[(i32, i32)], y: usize, crossings: &mut Vec<usize>) {
    let py = y as f64 + 0.5;
    crossings.clear();
    for (&(x0, y0), &(x1, y1)) in poly.iter().zip(poly.iter().cycle().skip(1)) {
        let (y0, y1) = (y0 as f64, y1 as f64);
        if (y0 > py) != (y1 > py) {
            let x = x0 as f64 + (x1 as f64 - x0 as f64) * (py - y0) / (y1 - y0);
            crossings.push((x - 0.5).ceil() as usize);
        }
    }
    crossings.sort_unstable();
}

#[cfg(any(windows, test))]
fn polygon_has_pixels(poly: &[(i32, i32)], height: usize) -> bool {
    let mut crossings = Vec::new();
    (0..height).any(|y| {
        polygon_crossings(poly, y, &mut crossings);
        crossings
            .as_chunks::<2>()
            .0
            .iter()
            .any(|[left, right]| left < right)
    })
}

/// Use even-odd scanlines at pixel centers. Erase RGB as well as alpha so
/// transparent PNG pixels cannot disclose the desktop outside the selection.
pub fn apply_polygon_mask(img: &mut RgbaImage, poly: &[(i32, i32)]) {
    let mut crossings = Vec::new();
    for (y, row) in img.rows_mut().enumerate() {
        polygon_crossings(poly, y, &mut crossings);
        let mut edges = crossings.iter().peekable();
        let mut inside = false;
        for (x, px) in row.enumerate() {
            while edges.next_if(|&&edge| edge <= x).is_some() {
                inside = !inside;
            }
            if !inside {
                px.0 = [0; 4];
            }
        }
    }
}

/// Dim tightly-packed 32-bit BGRA pixels by 50% using word-level bit masking.
pub fn dim_bgra_rect_into(
    src: &[u8],
    dst: &mut [u8],
    full_w: usize,
    full_h: usize,
    rect: (usize, usize, usize, usize),
) {
    let (rx, ry, rw, rh) = rect;
    let x_end = (rx + rw).min(full_w);
    let y_end = (ry + rh).min(full_h);
    if rx >= x_end || ry >= y_end {
        return;
    }
    let row_bytes = full_w * 4;
    if src.len() < y_end * row_bytes || dst.len() < y_end * row_bytes {
        return;
    }
    for y in ry..y_end {
        let start = y * row_bytes + rx * 4;
        let end = y * row_bytes + x_end * 4;
        let (src_px, _) = src[start..end].as_chunks::<4>();
        let (dst_px, _) = dst[start..end].as_chunks_mut::<4>();
        for (s, d) in src_px.iter().zip(dst_px.iter_mut()) {
            let px = u32::from_ne_bytes(*s);
            let dimmed = ((px >> 1) & 0x007F_7F7F) | 0xFF00_0000;
            *d = dimmed.to_ne_bytes();
        }
    }
}

fn dist_to_segment_sq(px: f64, py: f64, x0: f64, y0: f64, x1: f64, y1: f64) -> f64 {
    let dx = x1 - x0;
    let dy = y1 - y0;
    let len_sq = dx * dx + dy * dy;
    if len_sq < 0.001 {
        let ex = px - x0;
        let ey = py - y0;
        return ex * ex + ey * ey;
    }
    let t = (((px - x0) * dx + (py - y0) * dy) / len_sq).clamp(0.0, 1.0);
    let cx = x0 + t * dx;
    let cy = y0 + t * dy;
    let ex = px - cx;
    let ey = py - cy;
    ex * ex + ey * ey
}

/// Rasterize capsule coverage for a polyline into a 1-byte-per-pixel mask in O(sum segment bbox).
pub fn rasterize_highlighter_mask(
    origin_x: i32,
    origin_y: i32,
    width: usize,
    height: usize,
    radius: i32,
    points: &[(i32, i32)],
) -> Vec<u8> {
    let mut mask = vec![0u8; width.saturating_mul(height)];
    if width == 0 || height == 0 || points.is_empty() {
        return mask;
    }
    let r = radius.max(1);
    let r_sq = (r as f64) * (r as f64);
    let w_i = width as i32;
    let h_i = height as i32;

    if points.len() == 1 {
        let (px, py) = points[0];
        let x0 = (px - r - origin_x).clamp(0, w_i - 1);
        let y0 = (py - r - origin_y).clamp(0, h_i - 1);
        let x1 = (px + r - origin_x).clamp(0, w_i - 1);
        let y1 = (py + r - origin_y).clamp(0, h_i - 1);
        for ly in y0..=y1 {
            let gy = (origin_y + ly) as f64;
            let dy = gy - py as f64;
            let row = ly as usize * width;
            for lx in x0..=x1 {
                let gx = (origin_x + lx) as f64;
                let dx = gx - px as f64;
                if dx * dx + dy * dy <= r_sq {
                    mask[row + lx as usize] = 1;
                }
            }
        }
        return mask;
    }

    for seg in points.windows(2) {
        let (ax, ay) = seg[0];
        let (bx, by) = seg[1];
        let x0 = (ax.min(bx) - r - origin_x).clamp(0, w_i - 1);
        let y0 = (ay.min(by) - r - origin_y).clamp(0, h_i - 1);
        let x1 = (ax.max(bx) + r - origin_x).clamp(0, w_i - 1);
        let y1 = (ay.max(by) + r - origin_y).clamp(0, h_i - 1);
        for ly in y0..=y1 {
            let gy = (origin_y + ly) as f64;
            let row = ly as usize * width;
            for lx in x0..=x1 {
                let idx = row + lx as usize;
                if mask[idx] != 0 {
                    continue;
                }
                let gx = (origin_x + lx) as f64;
                if dist_to_segment_sq(gx, gy, ax as f64, ay as f64, bx as f64, by as f64) <= r_sq {
                    mask[idx] = 1;
                }
            }
        }
    }
    mask
}

// =========================================================================
// Native ShareX-style region capture backends
// =========================================================================

#[cfg(target_os = "windows")]
mod platform {
    use super::{
        apply_ellipse_mask, apply_polygon_mask, dim_bgra_rect_into, pixelate_bgra_buffer,
        polygon_has_pixels, rasterize_highlighter_mask, SavedRegion, ScreenshotConfig,
    };
    use image::RgbaImage;
    use std::ffi::c_void;
    use std::ptr::null_mut;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{
        COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM,
    };
    use windows::Win32::Graphics::Dwm::DwmFlush;
    use windows::Win32::Graphics::Gdi::{
        BeginPaint, BitBlt, CreateCompatibleDC, CreateDIBSection, CreateEllipticRgn, CreateFontW,
        CreatePen, CreatePolygonRgn, CreateSolidBrush, DeleteDC, DeleteObject, DrawTextW, Ellipse,
        EndPaint, FillRect, GdiFlush, GetDC, GetDeviceCaps, GetMonitorInfoW, GetStockObject,
        GetTextExtentPoint32W, InvalidateRect, LineTo, MonitorFromPoint, MoveToEx, Polygon,
        Polyline, ReleaseDC, RoundRect, SelectClipRgn, SelectObject, SetBkMode, SetTextColor,
        StretchBlt, ALTERNATE, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, CLEARTYPE_QUALITY,
        CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, DEFAULT_PITCH, DIB_RGB_COLORS, DT_CENTER,
        DT_SINGLELINE, DT_VCENTER, FF_SWISS, FW_SEMIBOLD, HBITMAP, HDC, HFONT, HGDIOBJ,
        HOLLOW_BRUSH, LOGPIXELSX, MONITORINFO, MONITOR_DEFAULTTONEAREST, OUT_DEFAULT_PRECIS,
        PAINTSTRUCT, PS_SOLID, SRCCOPY, TRANSPARENT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, DrawIconEx,
        GetCursorInfo, GetCursorPos, GetIconInfo, GetMessageW, GetSystemMetrics, GetWindowLongPtrW,
        LoadCursorW, PostQuitMessage, RegisterClassExW, SetCursor, SetForegroundWindow,
        SetWindowLongPtrW, ShowWindow, TranslateMessage, UnregisterClassW, CS_DBLCLKS, CURSORINFO,
        CURSOR_SHOWING, DI_NORMAL, GWLP_USERDATA, HCURSOR, ICONINFO, IDC_ARROW, IDC_CROSS, MSG,
        SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SW_SHOW,
        WM_CREATE, WM_DESTROY, WM_ERASEBKGND, WM_KEYDOWN, WM_LBUTTONDBLCLK, WM_LBUTTONDOWN,
        WM_LBUTTONUP, WM_MOUSEMOVE, WM_PAINT, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_SETCURSOR,
        WNDCLASSEXW, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
    };

    const VK_ESCAPE_CODE: u16 = 0x1B;
    const VK_RETURN_CODE: u16 = 0x0D;
    const VK_DELETE_CODE: u16 = 0x2E;
    const VK_CONTROL_CODE: i32 = 0x11;

    unsafe extern "system" {
        fn GetModuleHandleW(lp_module_name: *const u16) -> *mut c_void;
        fn SetCapture(hwnd: *mut c_void) -> *mut c_void;
        fn ReleaseCapture() -> i32;
        fn GetKeyState(n_virt_key: i32) -> i16;
    }

    struct ScreenDc(HDC);
    impl Drop for ScreenDc {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                unsafe {
                    let _ = ReleaseDC(None, self.0);
                }
            }
        }
    }

    struct MemDc(HDC);
    impl Drop for MemDc {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                unsafe {
                    let _ = DeleteDC(self.0);
                }
            }
        }
    }

    struct OwnedFont(HFONT);
    impl Drop for OwnedFont {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                unsafe {
                    let _ = DeleteObject(HGDIOBJ(self.0 .0));
                }
            }
        }
    }

    struct SelectGuard {
        dc: HDC,
        prev: HGDIOBJ,
    }
    impl Drop for SelectGuard {
        fn drop(&mut self) {
            if !self.dc.is_invalid() && !self.prev.is_invalid() {
                unsafe {
                    let _ = SelectObject(self.dc, self.prev);
                }
            }
        }
    }

    struct OwnedDibSection {
        bmp: HBITMAP,
        bits: *mut u8,
        width: usize,
        height: usize,
    }
    impl OwnedDibSection {
        unsafe fn create(dc: HDC, width: i32, height: i32) -> Option<Self> {
            if width <= 0 || height <= 0 {
                return None;
            }
            let bmi = make_bmi(width, height);
            let mut ptr: *mut c_void = null_mut();
            let bmp = CreateDIBSection(Some(dc), &bmi, DIB_RGB_COLORS, &mut ptr, None, 0).ok()?;
            if bmp.is_invalid() || ptr.is_null() {
                if !bmp.is_invalid() {
                    let _ = DeleteObject(HGDIOBJ(bmp.0));
                }
                return None;
            }
            Some(Self {
                bmp,
                bits: ptr as *mut u8,
                width: width as usize,
                height: height as usize,
            })
        }

        fn byte_len(&self) -> usize {
            self.width * self.height * 4
        }

        unsafe fn as_slice(&self) -> &[u8] {
            std::slice::from_raw_parts(self.bits, self.byte_len())
        }

        unsafe fn as_slice_mut(&mut self) -> &mut [u8] {
            std::slice::from_raw_parts_mut(self.bits, self.byte_len())
        }
    }
    impl Drop for OwnedDibSection {
        fn drop(&mut self) {
            if !self.bmp.is_invalid() {
                unsafe {
                    let _ = DeleteObject(HGDIOBJ(self.bmp.0));
                }
            }
        }
    }

    pub fn wait_for_compositor() {
        unsafe {
            let _ = DwmFlush();
        }
    }

    unsafe fn copy_rect_from_dib(
        bits: *const u8,
        full_w: usize,
        full_h: usize,
        x: i32,
        y: i32,
        w: u32,
        h: u32,
    ) -> Option<Vec<u8>> {
        if bits.is_null() || w == 0 || h == 0 {
            return None;
        }
        let rx = x.clamp(0, full_w as i32) as usize;
        let ry = y.clamp(0, full_h as i32) as usize;
        let rw = (w as usize).min(full_w.saturating_sub(rx));
        let rh = (h as usize).min(full_h.saturating_sub(ry));
        if rw == 0 || rh == 0 {
            return None;
        }
        let src = std::slice::from_raw_parts(bits, full_w * full_h * 4);
        let mut out = vec![0u8; rw * rh * 4];
        let src_stride = full_w * 4;
        let dst_stride = rw * 4;
        for row in 0..rh {
            let s0 = (ry + row) * src_stride + rx * 4;
            let d0 = row * dst_stride;
            out[d0..d0 + dst_stride].copy_from_slice(&src[s0..s0 + dst_stride]);
        }
        Some(out)
    }

    unsafe fn blend_highlighter_into_dib(
        bits: *mut u8,
        full_w: usize,
        full_h: usize,
        bounds: (i32, i32, usize, usize),
        color: (u8, u8, u8),
        mask: &[u8],
    ) {
        let (bx, by, bw, bh) = bounds;
        if bits.is_null() || bw == 0 || bh == 0 {
            return;
        }
        let dst = std::slice::from_raw_parts_mut(bits, full_w * full_h * 4);
        let alpha = 96u32;
        let inv = 255 - alpha;
        let stride = full_w * 4;
        for y in 0..bh {
            let row_mask = y * bw;
            let row_dst = (by as usize + y) * stride + bx as usize * 4;
            for x in 0..bw {
                if mask[row_mask + x] != 0 {
                    let i = row_dst + x * 4;
                    dst[i] = ((dst[i] as u32 * inv + color.2 as u32 * alpha + 127) / 255) as u8;
                    dst[i + 1] =
                        ((dst[i + 1] as u32 * inv + color.1 as u32 * alpha + 127) / 255) as u8;
                    dst[i + 2] =
                        ((dst[i + 2] as u32 * inv + color.0 as u32 * alpha + 127) / 255) as u8;
                    dst[i + 3] = 255;
                }
            }
        }
    }

    fn draw_cursor_into_dc(mem_dc: HDC, origin_x: i32, origin_y: i32) {
        unsafe {
            let mut ci = CURSORINFO {
                cbSize: std::mem::size_of::<CURSORINFO>() as u32,
                ..Default::default()
            };
            if GetCursorInfo(&mut ci).is_ok()
                && (ci.flags.0 & CURSOR_SHOWING.0) != 0
                && !ci.hCursor.is_invalid()
            {
                let mut icon_info = ICONINFO::default();
                let (hx, hy) = if GetIconInfo(ci.hCursor.into(), &mut icon_info).is_ok() {
                    if !icon_info.hbmMask.is_invalid() {
                        let _ = DeleteObject(HGDIOBJ(icon_info.hbmMask.0));
                    }
                    if !icon_info.hbmColor.is_invalid() {
                        let _ = DeleteObject(HGDIOBJ(icon_info.hbmColor.0));
                    }
                    (icon_info.xHotspot as i32, icon_info.yHotspot as i32)
                } else {
                    (0, 0)
                };
                let _ = DrawIconEx(
                    mem_dc,
                    ci.ptScreenPos.x - origin_x - hx,
                    ci.ptScreenPos.y - origin_y - hy,
                    ci.hCursor.into(),
                    0,
                    0,
                    0,
                    None,
                    DI_NORMAL,
                );
            }
        }
    }

    fn make_bmi(width: i32, height: i32) -> BITMAPINFO {
        BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height, // top-down DIB
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        }
    }

    fn rgba_from_bgra(mut pixels: Vec<u8>, width: u32, height: u32) -> Result<RgbaImage, String> {
        for chunk in pixels.as_chunks_mut::<4>().0 {
            chunk.swap(0, 2);
            chunk[3] = 255;
        }
        RgbaImage::from_raw(width, height, pixels)
            .ok_or_else(|| "Failed assembling RGBA image buffer.".to_string())
    }

    pub fn capture_rect(
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        include_cursor: bool,
    ) -> Result<RgbaImage, String> {
        unsafe {
            let screen_dc = ScreenDc(GetDC(None));
            if screen_dc.0.is_invalid() {
                return Err("Could not acquire screen device context.".to_string());
            }
            let mem_dc = MemDc(CreateCompatibleDC(Some(screen_dc.0)));
            let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
            let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
            let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
            if width == 0
                || height == 0
                || x < vx
                || y < vy
                || i64::from(x) + i64::from(width) > i64::from(vx) + i64::from(vw)
                || i64::from(y) + i64::from(height) > i64::from(vy) + i64::from(vh)
            {
                return Err(
                    "Last region is outside the current desktop. Select a new region.".into(),
                );
            }
            if mem_dc.0.is_invalid() {
                return Err("Could not allocate capture DC.".into());
            }
            let bitmap = OwnedDibSection::create(mem_dc.0, width as i32, height as i32)
                .ok_or("Could not allocate capture bitmap.")?;
            let prev = SelectObject(mem_dc.0, HGDIOBJ(bitmap.bmp.0));
            if prev.is_invalid() {
                return Err("Could not select capture bitmap.".into());
            }
            let _sel = SelectGuard { dc: mem_dc.0, prev };
            BitBlt(
                mem_dc.0,
                0,
                0,
                width as i32,
                height as i32,
                Some(screen_dc.0),
                x,
                y,
                SRCCOPY | CAPTUREBLT,
            )
            .map_err(|e| format!("Screen BitBlt capture failed: {e}"))?;
            if include_cursor {
                draw_cursor_into_dc(mem_dc.0, x, y);
            }
            let _ = GdiFlush();
            rgba_from_bgra(bitmap.as_slice().to_vec(), width, height)
        }
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum CaptureShape {
        Rect,
        Ellipse,
        Freehand,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum Tool {
        RegionRect,
        RegionEllipse,
        RegionFreehand,
        Pen,
        Line,
        Arrow,
        RectOutline,
        EllipseOutline,
        Highlighter,
        PixelateMask,
        SolidMask,
        StepNumber,
    }

    impl Tool {
        fn is_region(self) -> bool {
            matches!(
                self,
                Self::RegionRect | Self::RegionEllipse | Self::RegionFreehand
            )
        }

        fn capture_shape(self) -> CaptureShape {
            match self {
                Self::RegionEllipse => CaptureShape::Ellipse,
                Self::RegionFreehand => CaptureShape::Freehand,
                _ => CaptureShape::Rect,
            }
        }
    }

    #[derive(Clone)]
    enum Annotation {
        Pen {
            color: (u8, u8, u8),
            width: i32,
            points: Vec<(i32, i32)>,
        },
        Highlighter {
            color: (u8, u8, u8),
            width: i32,
            points: Vec<(i32, i32)>,
        },
        Line {
            color: (u8, u8, u8),
            width: i32,
            x0: i32,
            y0: i32,
            x1: i32,
            y1: i32,
        },
        Arrow {
            color: (u8, u8, u8),
            width: i32,
            x0: i32,
            y0: i32,
            x1: i32,
            y1: i32,
        },
        RectOutline {
            color: (u8, u8, u8),
            width: i32,
            x0: i32,
            y0: i32,
            x1: i32,
            y1: i32,
        },
        EllipseOutline {
            color: (u8, u8, u8),
            width: i32,
            x0: i32,
            y0: i32,
            x1: i32,
            y1: i32,
        },
        SolidMask {
            color: (u8, u8, u8),
            x0: i32,
            y0: i32,
            x1: i32,
            y1: i32,
        },
        Pixelate {
            block: u32,
            x0: i32,
            y0: i32,
            x1: i32,
            y1: i32,
        },
        Step {
            color: (u8, u8, u8),
            number: u32,
            x: i32,
            y: i32,
        },
    }

    #[derive(Clone, Copy)]
    enum ToolbarItem {
        Grip,
        ToolBtn(Tool, &'static str),
        Sep,
        ColorSwatch(usize),
        StrokeCycle,
        Undo,
        Clear,
        CaptureMonitor,
        Cancel,
    }

    const COLOR_PALETTE: [(u8, u8, u8, &str); 6] = [
        (239, 68, 68, "Red"),
        (245, 158, 11, "Amber"),
        (34, 197, 94, "Green"),
        (59, 130, 246, "Blue"),
        (255, 255, 255, "White"),
        (24, 24, 27, "Dark"),
    ];
    const STROKE_WIDTHS: [i32; 4] = [2, 4, 6, 10];

    const TOOLBAR_ITEMS: &[ToolbarItem] = &[
        ToolbarItem::Grip,
        ToolbarItem::ToolBtn(Tool::RegionRect, "Rect Region (R)"),
        ToolbarItem::ToolBtn(Tool::RegionEllipse, "Ellipse Region (E)"),
        ToolbarItem::ToolBtn(Tool::RegionFreehand, "Freehand Region (F)"),
        ToolbarItem::Sep,
        ToolbarItem::ToolBtn(Tool::Pen, "Pen (P)"),
        ToolbarItem::ToolBtn(Tool::Highlighter, "Highlighter (H)"),
        ToolbarItem::ToolBtn(Tool::Line, "Line (L)"),
        ToolbarItem::ToolBtn(Tool::Arrow, "Arrow (A)"),
        ToolbarItem::ToolBtn(Tool::RectOutline, "Rectangle Outline (O)"),
        ToolbarItem::ToolBtn(Tool::EllipseOutline, "Ellipse Outline (C)"),
        ToolbarItem::ToolBtn(Tool::StepNumber, "Step Number (N)"),
        ToolbarItem::Sep,
        ToolbarItem::ToolBtn(Tool::PixelateMask, "Pixelate Mask (M)"),
        ToolbarItem::ToolBtn(Tool::SolidMask, "Solid Mask (X)"),
        ToolbarItem::Sep,
        ToolbarItem::ColorSwatch(0),
        ToolbarItem::ColorSwatch(1),
        ToolbarItem::ColorSwatch(2),
        ToolbarItem::ColorSwatch(3),
        ToolbarItem::ColorSwatch(4),
        ToolbarItem::ColorSwatch(5),
        ToolbarItem::StrokeCycle,
        ToolbarItem::Sep,
        ToolbarItem::Undo,
        ToolbarItem::Clear,
        ToolbarItem::CaptureMonitor,
        ToolbarItem::Cancel,
    ];

    const TB_HEIGHT: i32 = 38;
    const TB_PAD_X: i32 = 6;
    const TB_BTN_W: i32 = 28;
    const TB_BTN_H: i32 = 28;
    const TB_GAP: i32 = 2;

    fn scale_px(px: i32, scale: f32) -> i32 {
        (px as f32 * scale).round().max(1.0) as i32
    }

    fn item_width(item: ToolbarItem, scale: f32) -> i32 {
        let base = match item {
            ToolbarItem::Grip => 14,
            ToolbarItem::Sep => 9,
            ToolbarItem::ColorSwatch(_) => 20,
            _ => TB_BTN_W,
        };
        scale_px(base, scale)
    }

    fn toolbar_total_width(scale: f32) -> i32 {
        let mut w = scale_px(TB_PAD_X, scale) * 2;
        let gap = scale_px(TB_GAP, scale);
        for (i, item) in TOOLBAR_ITEMS.iter().enumerate() {
            w += item_width(*item, scale);
            if i + 1 < TOOLBAR_ITEMS.len() {
                w += gap;
            }
        }
        w
    }

    fn rgb(r: u8, g: u8, b: u8) -> COLORREF {
        COLORREF((r as u32) | ((g as u32) << 8) | ((b as u32) << 16))
    }

    fn norm_rect(x0: i32, y0: i32, x1: i32, y1: i32) -> (i32, i32, i32, i32) {
        let lx = x0.min(x1);
        let ly = y0.min(y1);
        let rx = x0.max(x1);
        let ry = y0.max(y1);
        (lx, ly, (rx - lx).max(0), (ry - ly).max(0))
    }

    fn annotation_bounds(ann: &Annotation, vw: i32, vh: i32) -> Option<(i32, i32, i32, i32)> {
        let (mut min_x, mut min_y, mut max_x, mut max_y) = match ann {
            Annotation::Pen { points, width, .. } => {
                if points.is_empty() {
                    return None;
                }
                let pad = (*width).max(2) + 4;
                let (mut x0, mut y0, mut x1, mut y1) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);
                for &(px, py) in points {
                    x0 = x0.min(px - pad);
                    y0 = y0.min(py - pad);
                    x1 = x1.max(px + pad);
                    y1 = y1.max(py + pad);
                }
                (x0, y0, x1, y1)
            }
            Annotation::Highlighter { points, width, .. } => {
                if points.is_empty() {
                    return None;
                }
                let r = (*width * 2).max(8) + 2;
                let (mut x0, mut y0, mut x1, mut y1) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);
                for &(px, py) in points {
                    x0 = x0.min(px - r);
                    y0 = y0.min(py - r);
                    x1 = x1.max(px + r);
                    y1 = y1.max(py + r);
                }
                (x0, y0, x1, y1)
            }
            Annotation::Line {
                x0,
                y0,
                x1,
                y1,
                width,
                ..
            }
            | Annotation::RectOutline {
                x0,
                y0,
                x1,
                y1,
                width,
                ..
            }
            | Annotation::EllipseOutline {
                x0,
                y0,
                x1,
                y1,
                width,
                ..
            } => {
                let pad = (*width).max(2) + 4;
                (
                    (*x0).min(*x1) - pad,
                    (*y0).min(*y1) - pad,
                    (*x0).max(*x1) + pad,
                    (*y0).max(*y1) + pad,
                )
            }
            Annotation::Arrow {
                x0,
                y0,
                x1,
                y1,
                width,
                ..
            } => {
                let pad = ((*width as f64 * 3.5).max(14.0).ceil() as i32) + 4;
                (
                    (*x0).min(*x1) - pad,
                    (*y0).min(*y1) - pad,
                    (*x0).max(*x1) + pad,
                    (*y0).max(*y1) + pad,
                )
            }
            Annotation::SolidMask { x0, y0, x1, y1, .. }
            | Annotation::Pixelate { x0, y0, x1, y1, .. } => (
                (*x0).min(*x1),
                (*y0).min(*y1),
                (*x0).max(*x1),
                (*y0).max(*y1),
            ),
            Annotation::Step { x, y, .. } => {
                let pad = 28;
                (x - pad, y - pad, x + pad, y + pad)
            }
        };
        min_x = min_x.clamp(0, vw);
        min_y = min_y.clamp(0, vh);
        max_x = max_x.clamp(0, vw);
        max_y = max_y.clamp(0, vh);
        let rw = (max_x - min_x).max(0);
        let rh = (max_y - min_y).max(0);
        if rw > 0 && rh > 0 {
            Some((min_x, min_y, rw, rh))
        } else {
            None
        }
    }

    unsafe fn draw_highlighter_fast(
        dst_bits: *mut u8,
        vw: i32,
        vh: i32,
        color: (u8, u8, u8),
        width: i32,
        points: &[(i32, i32)],
    ) {
        if points.is_empty() {
            return;
        }
        let r = (width * 2).max(8);
        let mut min_x = i32::MAX;
        let mut min_y = i32::MAX;
        let mut max_x = i32::MIN;
        let mut max_y = i32::MIN;
        for &(px, py) in points {
            min_x = min_x.min(px - r);
            min_y = min_y.min(py - r);
            max_x = max_x.max(px + r);
            max_y = max_y.max(py + r);
        }
        let bx = min_x.clamp(0, vw);
        let by = min_y.clamp(0, vh);
        let bw = (max_x.clamp(0, vw) - bx).max(0) as usize;
        let bh = (max_y.clamp(0, vh) - by).max(0) as usize;
        if bw == 0 || bh == 0 {
            return;
        }
        let mask = rasterize_highlighter_mask(bx, by, bw, bh, r, points);
        let _ = GdiFlush();
        blend_highlighter_into_dib(
            dst_bits,
            vw as usize,
            vh as usize,
            (bx, by, bw, bh),
            color,
            &mask,
        );
    }

    unsafe fn draw_arrow_gdi(
        dc: HDC,
        color: (u8, u8, u8),
        width: i32,
        x0: i32,
        y0: i32,
        x1: i32,
        y1: i32,
    ) {
        let cr = rgb(color.0, color.1, color.2);
        let pen = CreatePen(PS_SOLID, width.max(1), cr);
        let prev_pen = SelectObject(dc, HGDIOBJ(pen.0));
        let _ = MoveToEx(dc, x0, y0, None);
        let _ = LineTo(dc, x1, y1);
        SelectObject(dc, prev_pen);
        let _ = DeleteObject(HGDIOBJ(pen.0));

        let dx = (x1 - x0) as f64;
        let dy = (y1 - y0) as f64;
        let len = (dx * dx + dy * dy).sqrt();
        if len >= 6.0 {
            let ux = dx / len;
            let uy = dy / len;
            let head_len = (width as f64 * 3.5).max(12.0).min(len * 0.8);
            let head_w = head_len * 0.55;
            let bx = x1 as f64 - ux * head_len;
            let by = y1 as f64 - uy * head_len;
            let pts = [
                POINT { x: x1, y: y1 },
                POINT {
                    x: (bx - uy * head_w).round() as i32,
                    y: (by + ux * head_w).round() as i32,
                },
                POINT {
                    x: (bx + uy * head_w).round() as i32,
                    y: (by - ux * head_w).round() as i32,
                },
            ];
            let brush = CreateSolidBrush(cr);
            let pen2 = CreatePen(PS_SOLID, 1, cr);
            let pb = SelectObject(dc, HGDIOBJ(brush.0));
            let pp = SelectObject(dc, HGDIOBJ(pen2.0));
            let _ = Polygon(dc, &pts);
            SelectObject(dc, pb);
            SelectObject(dc, pp);
            let _ = DeleteObject(HGDIOBJ(brush.0));
            let _ = DeleteObject(HGDIOBJ(pen2.0));
        }
    }

    struct RenderCtx {
        dc: HDC,
        dst_bits: *mut u8,
        vw: i32,
        vh: i32,
        font: HFONT,
        scale: f32,
    }

    unsafe fn render_annotation(ctx: &RenderCtx, ann: &Annotation) {
        let RenderCtx {
            dc,
            dst_bits,
            vw,
            vh,
            font,
            scale,
        } = *ctx;
        match ann {
            Annotation::Pen {
                color,
                width,
                points,
            } => {
                if points.is_empty() {
                    return;
                }
                let pen = CreatePen(PS_SOLID, (*width).max(1), rgb(color.0, color.1, color.2));
                let prev = SelectObject(dc, HGDIOBJ(pen.0));
                if points.len() == 1 {
                    let (x, y) = points[0];
                    let _ = MoveToEx(dc, x, y, None);
                    let _ = LineTo(dc, x + 1, y);
                } else {
                    let _ = MoveToEx(dc, points[0].0, points[0].1, None);
                    for &(x, y) in &points[1..] {
                        let _ = LineTo(dc, x, y);
                    }
                }
                SelectObject(dc, prev);
                let _ = DeleteObject(HGDIOBJ(pen.0));
            }
            Annotation::Highlighter {
                color,
                width,
                points,
            } => {
                draw_highlighter_fast(dst_bits, vw, vh, *color, *width, points);
            }
            Annotation::Line {
                color,
                width,
                x0,
                y0,
                x1,
                y1,
            } => {
                let pen = CreatePen(PS_SOLID, (*width).max(1), rgb(color.0, color.1, color.2));
                let prev = SelectObject(dc, HGDIOBJ(pen.0));
                let _ = MoveToEx(dc, *x0, *y0, None);
                let _ = LineTo(dc, *x1, *y1);
                SelectObject(dc, prev);
                let _ = DeleteObject(HGDIOBJ(pen.0));
            }
            Annotation::Arrow {
                color,
                width,
                x0,
                y0,
                x1,
                y1,
            } => {
                draw_arrow_gdi(dc, *color, *width, *x0, *y0, *x1, *y1);
            }
            Annotation::RectOutline {
                color,
                width,
                x0,
                y0,
                x1,
                y1,
            } => {
                let (lx, ly, rw, rh) = norm_rect(*x0, *y0, *x1, *y1);
                let pen = CreatePen(PS_SOLID, (*width).max(1), rgb(color.0, color.1, color.2));
                let hollow = GetStockObject(HOLLOW_BRUSH);
                let pp = SelectObject(dc, HGDIOBJ(pen.0));
                let pb = SelectObject(dc, hollow);
                let _ = windows::Win32::Graphics::Gdi::Rectangle(dc, lx, ly, lx + rw, ly + rh);
                SelectObject(dc, pp);
                SelectObject(dc, pb);
                let _ = DeleteObject(HGDIOBJ(pen.0));
            }
            Annotation::EllipseOutline {
                color,
                width,
                x0,
                y0,
                x1,
                y1,
            } => {
                let (lx, ly, rw, rh) = norm_rect(*x0, *y0, *x1, *y1);
                let pen = CreatePen(PS_SOLID, (*width).max(1), rgb(color.0, color.1, color.2));
                let hollow = GetStockObject(HOLLOW_BRUSH);
                let pp = SelectObject(dc, HGDIOBJ(pen.0));
                let pb = SelectObject(dc, hollow);
                let _ = Ellipse(dc, lx, ly, lx + rw, ly + rh);
                SelectObject(dc, pp);
                SelectObject(dc, pb);
                let _ = DeleteObject(HGDIOBJ(pen.0));
            }
            Annotation::SolidMask {
                color,
                x0,
                y0,
                x1,
                y1,
            } => {
                let (lx, ly, rw, rh) = norm_rect(*x0, *y0, *x1, *y1);
                if rw > 0 && rh > 0 {
                    let brush = CreateSolidBrush(rgb(color.0, color.1, color.2));
                    let _ = FillRect(
                        dc,
                        &RECT {
                            left: lx,
                            top: ly,
                            right: lx + rw,
                            bottom: ly + rh,
                        },
                        brush,
                    );
                    let _ = DeleteObject(HGDIOBJ(brush.0));
                }
            }
            Annotation::Pixelate {
                block,
                x0,
                y0,
                x1,
                y1,
            } => {
                let (lx, ly, rw, rh) = norm_rect(*x0, *y0, *x1, *y1);
                let cx = lx.clamp(0, vw);
                let cy = ly.clamp(0, vh);
                let cw = ((lx + rw).clamp(0, vw) - cx).max(0) as u32;
                let ch = ((ly + rh).clamp(0, vh) - cy).max(0) as u32;
                if cw > 0 && ch > 0 {
                    let _ = GdiFlush();
                    let canvas =
                        std::slice::from_raw_parts_mut(dst_bits, vw as usize * vh as usize * 4);
                    pixelate_bgra_buffer(
                        canvas,
                        vw as usize,
                        (cx as usize, cy as usize, cw as usize, ch as usize),
                        *block,
                    );
                }
            }
            Annotation::Step {
                color,
                number,
                x,
                y,
            } => {
                let r = scale_px(14, scale);
                let brush = CreateSolidBrush(rgb(color.0, color.1, color.2));
                let pen = CreatePen(PS_SOLID, scale_px(2, scale), rgb(255, 255, 255));
                let pb = SelectObject(dc, HGDIOBJ(brush.0));
                let pp = SelectObject(dc, HGDIOBJ(pen.0));
                let _ = Ellipse(dc, x - r, y - r, x + r, y + r);
                SelectObject(dc, pb);
                SelectObject(dc, pp);
                let _ = DeleteObject(HGDIOBJ(brush.0));
                let _ = DeleteObject(HGDIOBJ(pen.0));

                let lum = color.0 as u32 * 299 + color.1 as u32 * 587 + color.2 as u32 * 114;
                let text_color = if lum > 155_000 {
                    rgb(20, 20, 24)
                } else {
                    rgb(255, 255, 255)
                };
                let prev_font = SelectObject(dc, HGDIOBJ(font.0));
                SetBkMode(dc, TRANSPARENT);
                SetTextColor(dc, text_color);
                let mut wide: Vec<u16> = number.to_string().encode_utf16().collect();
                let mut tr = RECT {
                    left: x - r,
                    top: y - r,
                    right: x + r,
                    bottom: y + r,
                };
                let _ = DrawTextW(
                    dc,
                    &mut wide,
                    &mut tr,
                    DT_CENTER | DT_VCENTER | DT_SINGLELINE,
                );
                SelectObject(dc, prev_font);
            }
        }
    }

    struct CaptureOutcome {
        rect: (i32, i32, u32, u32),
        shape: CaptureShape,
        polygon: Vec<(i32, i32)>,
    }

    struct SelectorState {
        vx: i32,
        vy: i32,
        vw: i32,
        vh: i32,
        scale: f32,
        bg_dc: HDC,
        work_dc: HDC,
        work_bits: *mut u8,
        dim_dc: HDC,
        dim_bits: *mut u8,
        back_dc: HDC,
        back_bits: *mut u8,
        font: HFONT,
        small_font: HFONT,
        cross_cursor: HCURSOR,
        arrow_cursor: HCURSOR,
        show_crosshair: bool,
        show_magnifier: bool,
        dim_background: bool,
        cursor_x: i32,
        cursor_y: i32,
        // Toolbar state
        tb_x: i32,
        tb_y: i32,
        tb_w: i32,
        tb_h: i32,
        tb_dragging: bool,
        tb_drag_off_x: i32,
        tb_drag_off_y: i32,
        hover_item: Option<usize>,
        // Tool & annotation state
        active_tool: Tool,
        color_idx: usize,
        stroke_idx: usize,
        step_counter: u32,
        annotations: Vec<Annotation>,
        active_annotation: Option<Annotation>,
        // Region drag state
        dragging: bool,
        right_click_cancel_exit: bool,
        start_x: i32,
        start_y: i32,
        end_x: i32,
        end_y: i32,
        freehand_pts: Vec<(i32, i32)>,
        result: Option<CaptureOutcome>,
    }

    impl SelectorState {
        fn sc(&self, px: i32) -> i32 {
            scale_px(px, self.scale)
        }

        fn current_color(&self) -> (u8, u8, u8) {
            let c = COLOR_PALETTE[self.color_idx];
            (c.0, c.1, c.2)
        }

        fn current_stroke(&self) -> i32 {
            STROKE_WIDTHS[self.stroke_idx]
        }

        fn toolbar_rect(&self) -> RECT {
            RECT {
                left: self.tb_x,
                top: self.tb_y,
                right: self.tb_x + self.tb_w,
                bottom: self.tb_y + self.tb_h,
            }
        }

        fn toolbar_item_rect(&self, index: usize) -> RECT {
            let pad_x = self.sc(TB_PAD_X);
            let btn_h = self.sc(TB_BTN_H);
            let gap = self.sc(TB_GAP);
            let mut x = self.tb_x + pad_x;
            let top = self.tb_y + (self.tb_h - btn_h) / 2;
            for (i, item) in TOOLBAR_ITEMS.iter().enumerate() {
                let iw = item_width(*item, self.scale);
                if i == index {
                    return RECT {
                        left: x,
                        top,
                        right: x + iw,
                        bottom: top + btn_h,
                    };
                }
                x += iw + gap;
            }
            RECT::default()
        }

        fn hit_test_toolbar(&self, px: i32, py: i32) -> Option<usize> {
            let tr = self.toolbar_rect();
            if px < tr.left || px >= tr.right || py < tr.top || py >= tr.bottom {
                return None;
            }
            for i in 0..TOOLBAR_ITEMS.len() {
                let r = self.toolbar_item_rect(i);
                if px >= r.left && px < r.right && py >= r.top && py < r.bottom {
                    return Some(i);
                }
            }
            None
        }

        fn is_over_toolbar(&self, px: i32, py: i32) -> bool {
            let tr = self.toolbar_rect();
            px >= tr.left && px < tr.right && py >= tr.top && py < tr.bottom
        }

        fn update_drag(&mut self, x: i32, y: i32) {
            self.end_x = x;
            self.end_y = y;
            let (points, spacing) = match &mut self.active_annotation {
                Some(Annotation::Pen { points, .. } | Annotation::Highlighter { points, .. }) => {
                    (points, 2)
                }
                Some(
                    Annotation::Line { x1, y1, .. }
                    | Annotation::Arrow { x1, y1, .. }
                    | Annotation::RectOutline { x1, y1, .. }
                    | Annotation::EllipseOutline { x1, y1, .. }
                    | Annotation::SolidMask { x1, y1, .. }
                    | Annotation::Pixelate { x1, y1, .. },
                ) => {
                    *x1 = x;
                    *y1 = y;
                    return;
                }
                None if self.active_tool == Tool::RegionFreehand => (&mut self.freehand_pts, 3),
                _ => return,
            };
            if points
                .last()
                .is_none_or(|&(lx, ly)| (lx - x).abs() + (ly - y).abs() >= spacing)
            {
                points.push((x, y));
            }
        }

        fn selection_rect(&self) -> Option<(i32, i32, i32, i32)> {
            if !self.dragging || !self.active_tool.is_region() {
                return None;
            }
            if self.active_tool == Tool::RegionFreehand {
                if self.freehand_pts.len() < 3 {
                    return None;
                }
                let mut min_x = i32::MAX;
                let mut min_y = i32::MAX;
                let mut max_x = i32::MIN;
                let mut max_y = i32::MIN;
                for &(px, py) in &self.freehand_pts {
                    min_x = min_x.min(px);
                    min_y = min_y.min(py);
                    max_x = max_x.max(px);
                    max_y = max_y.max(py);
                }
                let x0 = min_x.clamp(0, self.vw);
                let y0 = min_y.clamp(0, self.vh);
                let w = (max_x.clamp(0, self.vw) - x0).max(0);
                let h = (max_y.clamp(0, self.vh) - y0).max(0);
                return if w > 0 && h > 0 {
                    Some((x0, y0, w, h))
                } else {
                    None
                };
            }
            let (x0, y0, w, h) = norm_rect(
                self.start_x.clamp(0, self.vw),
                self.start_y.clamp(0, self.vh),
                self.end_x.clamp(0, self.vw),
                self.end_y.clamp(0, self.vh),
            );
            if w > 0 && h > 0 {
                Some((x0, y0, w, h))
            } else {
                None
            }
        }

        fn commit_annotation(&mut self, ann: Annotation) {
            unsafe {
                let ctx = RenderCtx {
                    dc: self.work_dc,
                    dst_bits: self.work_bits,
                    vw: self.vw,
                    vh: self.vh,
                    font: self.font,
                    scale: self.scale,
                };
                render_annotation(&ctx, &ann);
                let _ = GdiFlush();
                if self.dim_background {
                    if let Some((bx, by, bw, bh)) = annotation_bounds(&ann, self.vw, self.vh) {
                        let full_w = self.vw as usize;
                        let full_h = self.vh as usize;
                        let byte_len = full_w * full_h * 4;
                        let src = std::slice::from_raw_parts(self.work_bits, byte_len);
                        let dst = std::slice::from_raw_parts_mut(self.dim_bits, byte_len);
                        dim_bgra_rect_into(
                            src,
                            dst,
                            full_w,
                            full_h,
                            (bx as usize, by as usize, bw as usize, bh as usize),
                        );
                    }
                }
            }
            self.annotations.push(ann);
        }

        fn rebuild_work_layers(&self) {
            unsafe {
                let _ = BitBlt(
                    self.work_dc,
                    0,
                    0,
                    self.vw,
                    self.vh,
                    Some(self.bg_dc),
                    0,
                    0,
                    SRCCOPY,
                );
                let ctx = RenderCtx {
                    dc: self.work_dc,
                    dst_bits: self.work_bits,
                    vw: self.vw,
                    vh: self.vh,
                    font: self.font,
                    scale: self.scale,
                };
                for ann in &self.annotations {
                    render_annotation(&ctx, ann);
                }
                let _ = GdiFlush();
                if self.dim_background {
                    let full_w = self.vw as usize;
                    let full_h = self.vh as usize;
                    let byte_len = full_w * full_h * 4;
                    let src = std::slice::from_raw_parts(self.work_bits, byte_len);
                    let dst = std::slice::from_raw_parts_mut(self.dim_bits, byte_len);
                    dim_bgra_rect_into(src, dst, full_w, full_h, (0, 0, full_w, full_h));
                }
            }
        }

        fn monitor_client_rect(&self, x: i32, y: i32) -> Option<RECT> {
            let pt = POINT {
                x: self.vx + x,
                y: self.vy + y,
            };
            unsafe {
                let hmon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
                let mut info = MONITORINFO {
                    cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                    ..Default::default()
                };
                if GetMonitorInfoW(hmon, &mut info).as_bool() {
                    Some(RECT {
                        left: (info.rcMonitor.left - self.vx).clamp(0, self.vw),
                        top: (info.rcMonitor.top - self.vy).clamp(0, self.vh),
                        right: (info.rcMonitor.right - self.vx).clamp(0, self.vw),
                        bottom: (info.rcMonitor.bottom - self.vy).clamp(0, self.vh),
                    })
                } else {
                    None
                }
            }
        }

        fn active_monitor_client_rect(&self) -> RECT {
            self.monitor_client_rect(self.cursor_x, self.cursor_y)
                .unwrap_or(RECT {
                    left: 0,
                    top: 0,
                    right: self.vw,
                    bottom: self.vh,
                })
        }

        unsafe fn capture_monitor(&mut self, hwnd: HWND, x: i32, y: i32) {
            let Some(mon) = self.monitor_client_rect(x, y) else {
                return;
            };
            let (width, height) = (mon.right - mon.left, mon.bottom - mon.top);
            if width >= 4 && height >= 4 {
                self.result = Some(CaptureOutcome {
                    rect: (mon.left, mon.top, width as u32, height as u32),
                    shape: CaptureShape::Rect,
                    polygon: Vec::new(),
                });
                let _ = DestroyWindow(hwnd);
            }
        }
    }

    fn low_word_i16(lp: LPARAM) -> i32 {
        (lp.0 as i32 as i16) as i32
    }

    fn high_word_i16(lp: LPARAM) -> i32 {
        ((lp.0 as usize >> 16) as i16) as i32
    }

    unsafe fn draw_pill_text(dc: HDC, mut rect: RECT, text: &str, font: HFONT) {
        let bg = CreateSolidBrush(rgb(20, 20, 25));
        let border = CreatePen(PS_SOLID, 1, rgb(96, 165, 250));
        let prev_brush = SelectObject(dc, HGDIOBJ(bg.0));
        let prev_pen = SelectObject(dc, HGDIOBJ(border.0));
        let _ = RoundRect(dc, rect.left, rect.top, rect.right, rect.bottom, 8, 8);
        SelectObject(dc, prev_brush);
        SelectObject(dc, prev_pen);
        let _ = DeleteObject(HGDIOBJ(bg.0));
        let _ = DeleteObject(HGDIOBJ(border.0));

        let prev_font = SelectObject(dc, HGDIOBJ(font.0));
        SetBkMode(dc, TRANSPARENT);
        SetTextColor(dc, rgb(244, 244, 245));
        let mut wide: Vec<u16> = text.encode_utf16().collect();
        let _ = DrawTextW(
            dc,
            &mut wide,
            &mut rect,
            DT_CENTER | DT_VCENTER | DT_SINGLELINE,
        );
        SelectObject(dc, prev_font);
    }

    unsafe fn draw_toolbar_icon(
        dc: HDC,
        item: ToolbarItem,
        r: RECT,
        active: bool,
        st: &SelectorState,
    ) {
        let cx = (r.left + r.right) / 2;
        let cy = (r.top + r.bottom) / 2;
        let s = |px: i32| st.sc(px);
        let fg = if active {
            rgb(255, 255, 255)
        } else {
            rgb(228, 228, 231)
        };
        let pen = CreatePen(PS_SOLID, s(1), fg);
        let hollow = GetStockObject(HOLLOW_BRUSH);

        match item {
            ToolbarItem::Grip => {
                let dot = CreateSolidBrush(rgb(113, 113, 122));
                let dot_sz = s(2);
                for gy in [-6, 0, 6] {
                    for gx in [-2, 2] {
                        let ox = cx + (gx as f32 * st.scale).round() as i32;
                        let oy = cy + (gy as f32 * st.scale).round() as i32;
                        let _ = FillRect(
                            dc,
                            &RECT {
                                left: ox,
                                top: oy,
                                right: ox + dot_sz,
                                bottom: oy + dot_sz,
                            },
                            dot,
                        );
                    }
                }
                let _ = DeleteObject(HGDIOBJ(dot.0));
            }
            ToolbarItem::Sep => {
                let sep = CreateSolidBrush(rgb(63, 63, 70));
                let pad = s(4);
                let _ = FillRect(
                    dc,
                    &RECT {
                        left: cx,
                        top: r.top + pad,
                        right: cx + s(1),
                        bottom: r.bottom - pad,
                    },
                    sep,
                );
                let _ = DeleteObject(HGDIOBJ(sep.0));
            }
            ToolbarItem::ColorSwatch(idx) => {
                let c = COLOR_PALETTE[idx];
                let selected = st.color_idx == idx;
                if selected {
                    let ring_r = s(8);
                    let ring_pen = CreatePen(PS_SOLID, s(2), rgb(96, 165, 250));
                    let pr = SelectObject(dc, HGDIOBJ(ring_pen.0));
                    let pb = SelectObject(dc, hollow);
                    let _ = Ellipse(dc, cx - ring_r, cy - ring_r, cx + ring_r, cy + ring_r);
                    SelectObject(dc, pr);
                    SelectObject(dc, pb);
                    let _ = DeleteObject(HGDIOBJ(ring_pen.0));
                }
                let sw_r = s(5);
                let sw_brush = CreateSolidBrush(rgb(c.0, c.1, c.2));
                let sw_pen = CreatePen(PS_SOLID, 1, rgb(82, 82, 91));
                let pb = SelectObject(dc, HGDIOBJ(sw_brush.0));
                let pp = SelectObject(dc, HGDIOBJ(sw_pen.0));
                let _ = Ellipse(dc, cx - sw_r, cy - sw_r, cx + sw_r, cy + sw_r);
                SelectObject(dc, pb);
                SelectObject(dc, pp);
                let _ = DeleteObject(HGDIOBJ(sw_brush.0));
                let _ = DeleteObject(HGDIOBJ(sw_pen.0));
            }
            ToolbarItem::StrokeCycle => {
                let d = s((st.current_stroke() / 2 + 2).clamp(2, 7));
                let br = CreateSolidBrush(fg);
                let pb = SelectObject(dc, HGDIOBJ(br.0));
                let pp = SelectObject(dc, HGDIOBJ(pen.0));
                let _ = Ellipse(dc, cx - d, cy - d, cx + d, cy + d);
                SelectObject(dc, pb);
                SelectObject(dc, pp);
                let _ = DeleteObject(HGDIOBJ(br.0));
            }
            ToolbarItem::ToolBtn(tool, _) => {
                let pp = SelectObject(dc, HGDIOBJ(pen.0));
                let pb = SelectObject(dc, hollow);
                match tool {
                    Tool::RegionRect => {
                        let _ = windows::Win32::Graphics::Gdi::Rectangle(
                            dc,
                            cx - 7,
                            cy - 5,
                            cx + 7,
                            cy + 5,
                        );
                        let handle = CreateSolidBrush(rgb(96, 165, 250));
                        for (hx, hy) in [(-7, -5), (7, -5), (-7, 5), (7, 5)] {
                            let _ = FillRect(
                                dc,
                                &RECT {
                                    left: cx + hx - 1,
                                    top: cy + hy - 1,
                                    right: cx + hx + 2,
                                    bottom: cy + hy + 2,
                                },
                                handle,
                            );
                        }
                        let _ = DeleteObject(HGDIOBJ(handle.0));
                    }
                    Tool::RegionEllipse => {
                        let _ = Ellipse(dc, cx - 7, cy - 5, cx + 7, cy + 5);
                        let handle = CreateSolidBrush(rgb(96, 165, 250));
                        for (hx, hy) in [(0, -5), (0, 5), (-7, 0), (7, 0)] {
                            let _ = FillRect(
                                dc,
                                &RECT {
                                    left: cx + hx - 1,
                                    top: cy + hy - 1,
                                    right: cx + hx + 2,
                                    bottom: cy + hy + 2,
                                },
                                handle,
                            );
                        }
                        let _ = DeleteObject(HGDIOBJ(handle.0));
                    }
                    Tool::RegionFreehand => {
                        let pts = [
                            POINT {
                                x: cx - 6,
                                y: cy + 4,
                            },
                            POINT {
                                x: cx - 7,
                                y: cy - 3,
                            },
                            POINT {
                                x: cx - 1,
                                y: cy - 6,
                            },
                            POINT {
                                x: cx + 6,
                                y: cy - 2,
                            },
                            POINT {
                                x: cx + 2,
                                y: cy + 2,
                            },
                            POINT {
                                x: cx + 6,
                                y: cy + 5,
                            },
                        ];
                        let _ = Polygon(dc, &pts);
                    }
                    Tool::Pen => {
                        let _ = MoveToEx(dc, cx - 6, cy + 6, None);
                        let _ = LineTo(dc, cx - 2, cy + 5);
                        let _ = LineTo(dc, cx + 6, cy - 3);
                        let _ = LineTo(dc, cx + 3, cy - 6);
                        let _ = LineTo(dc, cx - 5, cy + 2);
                        let _ = LineTo(dc, cx - 6, cy + 6);
                    }
                    Tool::Highlighter => {
                        let hi = CreateSolidBrush(rgb(250, 204, 21));
                        let _ = FillRect(
                            dc,
                            &RECT {
                                left: cx - 6,
                                top: cy + 3,
                                right: cx + 6,
                                bottom: cy + 6,
                            },
                            hi,
                        );
                        let _ = DeleteObject(HGDIOBJ(hi.0));
                        let _ = MoveToEx(dc, cx - 4, cy + 2, None);
                        let _ = LineTo(dc, cx + 3, cy - 5);
                        let _ = LineTo(dc, cx + 6, cy - 2);
                        let _ = LineTo(dc, cx - 1, cy + 3);
                    }
                    Tool::Line => {
                        let _ = MoveToEx(dc, cx - 6, cy + 5, None);
                        let _ = LineTo(dc, cx + 6, cy - 5);
                    }
                    Tool::Arrow => {
                        let _ = MoveToEx(dc, cx - 6, cy + 5, None);
                        let _ = LineTo(dc, cx + 5, cy - 5);
                        let _ = MoveToEx(dc, cx, cy - 5, None);
                        let _ = LineTo(dc, cx + 5, cy - 5);
                        let _ = LineTo(dc, cx + 5, cy);
                    }
                    Tool::RectOutline => {
                        let thick = CreatePen(PS_SOLID, 2, fg);
                        let pt2 = SelectObject(dc, HGDIOBJ(thick.0));
                        let _ = windows::Win32::Graphics::Gdi::Rectangle(
                            dc,
                            cx - 6,
                            cy - 5,
                            cx + 6,
                            cy + 5,
                        );
                        SelectObject(dc, pt2);
                        let _ = DeleteObject(HGDIOBJ(thick.0));
                    }
                    Tool::EllipseOutline => {
                        let thick = CreatePen(PS_SOLID, 2, fg);
                        let pt2 = SelectObject(dc, HGDIOBJ(thick.0));
                        let _ = Ellipse(dc, cx - 6, cy - 5, cx + 6, cy + 5);
                        SelectObject(dc, pt2);
                        let _ = DeleteObject(HGDIOBJ(thick.0));
                    }
                    Tool::StepNumber => {
                        let badge = CreateSolidBrush(rgb(59, 130, 246));
                        let b2 = SelectObject(dc, HGDIOBJ(badge.0));
                        let _ = Ellipse(dc, cx - 7, cy - 7, cx + 7, cy + 7);
                        SelectObject(dc, b2);
                        let _ = DeleteObject(HGDIOBJ(badge.0));
                        let pf = SelectObject(dc, HGDIOBJ(st.small_font.0));
                        SetBkMode(dc, TRANSPARENT);
                        SetTextColor(dc, rgb(255, 255, 255));
                        let mut wide: Vec<u16> = "1".encode_utf16().collect();
                        let mut tr = RECT {
                            left: cx - 7,
                            top: cy - 7,
                            right: cx + 7,
                            bottom: cy + 7,
                        };
                        let _ = DrawTextW(
                            dc,
                            &mut wide,
                            &mut tr,
                            DT_CENTER | DT_VCENTER | DT_SINGLELINE,
                        );
                        SelectObject(dc, pf);
                    }
                    Tool::PixelateMask => {
                        let light = CreateSolidBrush(rgb(212, 212, 216));
                        let dark = CreateSolidBrush(rgb(82, 82, 91));
                        for gy in 0..3 {
                            for gx in 0..3 {
                                let br = if (gx + gy) % 2 == 0 { light } else { dark };
                                let _ = FillRect(
                                    dc,
                                    &RECT {
                                        left: cx - 6 + gx * 4,
                                        top: cy - 6 + gy * 4,
                                        right: cx - 2 + gx * 4,
                                        bottom: cy - 2 + gy * 4,
                                    },
                                    br,
                                );
                            }
                        }
                        let _ = DeleteObject(HGDIOBJ(light.0));
                        let _ = DeleteObject(HGDIOBJ(dark.0));
                    }
                    Tool::SolidMask => {
                        let br = CreateSolidBrush(fg);
                        let _ = FillRect(
                            dc,
                            &RECT {
                                left: cx - 6,
                                top: cy - 5,
                                right: cx + 6,
                                bottom: cy + 5,
                            },
                            br,
                        );
                        let _ = DeleteObject(HGDIOBJ(br.0));
                    }
                }
                SelectObject(dc, pp);
                SelectObject(dc, pb);
            }
            ToolbarItem::Undo => {
                let pp = SelectObject(dc, HGDIOBJ(pen.0));
                let _ = MoveToEx(dc, cx + 5, cy + 4, None);
                let _ = LineTo(dc, cx + 5, cy - 2);
                let _ = LineTo(dc, cx - 5, cy - 2);
                let _ = MoveToEx(dc, cx - 1, cy - 6, None);
                let _ = LineTo(dc, cx - 5, cy - 2);
                let _ = LineTo(dc, cx - 1, cy + 2);
                SelectObject(dc, pp);
            }
            ToolbarItem::Clear => {
                let pp = SelectObject(dc, HGDIOBJ(pen.0));
                let _ = MoveToEx(dc, cx - 6, cy - 4, None);
                let _ = LineTo(dc, cx + 6, cy - 4);
                let _ = MoveToEx(dc, cx - 4, cy - 4, None);
                let _ = LineTo(dc, cx - 3, cy + 6);
                let _ = LineTo(dc, cx + 3, cy + 6);
                let _ = LineTo(dc, cx + 4, cy - 4);
                let _ = MoveToEx(dc, cx - 2, cy - 6, None);
                let _ = LineTo(dc, cx + 2, cy - 6);
                SelectObject(dc, pp);
            }
            ToolbarItem::CaptureMonitor => {
                let ok_pen = CreatePen(PS_SOLID, 2, rgb(74, 222, 128));
                let pp = SelectObject(dc, HGDIOBJ(ok_pen.0));
                let _ = MoveToEx(dc, cx - 6, cy, None);
                let _ = LineTo(dc, cx - 2, cy + 4);
                let _ = LineTo(dc, cx + 6, cy - 4);
                SelectObject(dc, pp);
                let _ = DeleteObject(HGDIOBJ(ok_pen.0));
            }
            ToolbarItem::Cancel => {
                let x_pen = CreatePen(PS_SOLID, 2, rgb(248, 113, 113));
                let pp = SelectObject(dc, HGDIOBJ(x_pen.0));
                let _ = MoveToEx(dc, cx - 5, cy - 5, None);
                let _ = LineTo(dc, cx + 5, cy + 5);
                let _ = MoveToEx(dc, cx + 5, cy - 5, None);
                let _ = LineTo(dc, cx - 5, cy + 5);
                SelectObject(dc, pp);
                let _ = DeleteObject(HGDIOBJ(x_pen.0));
            }
        }
        let _ = DeleteObject(HGDIOBJ(pen.0));
    }

    unsafe fn measure_text_width(dc: HDC, text: &str, font: HFONT) -> i32 {
        let prev_font = SelectObject(dc, HGDIOBJ(font.0));
        let wide: Vec<u16> = text.encode_utf16().collect();
        let mut sz = SIZE::default();
        let _ = GetTextExtentPoint32W(dc, &wide, &mut sz);
        SelectObject(dc, prev_font);
        sz.cx
    }

    fn toolbar_item_tooltip(item: ToolbarItem, st: &SelectorState) -> Option<String> {
        match item {
            ToolbarItem::Grip => Some("Drag to move toolbar".to_string()),
            ToolbarItem::ToolBtn(_, label) => Some(label.to_string()),
            ToolbarItem::Sep => None,
            ToolbarItem::ColorSwatch(idx) => Some(format!("Color: {}", COLOR_PALETTE[idx].3)),
            ToolbarItem::StrokeCycle => Some(format!("Stroke width: {} px", st.current_stroke())),
            ToolbarItem::Undo => Some("Undo (Ctrl+Z)".to_string()),
            ToolbarItem::Clear => Some("Clear annotations (Del)".to_string()),
            ToolbarItem::CaptureMonitor => Some("Capture full monitor (Enter)".to_string()),
            ToolbarItem::Cancel => Some("Cancel (Esc)".to_string()),
        }
    }

    unsafe fn paint_toolbar(st: &SelectorState, target_dc: HDC) {
        let tr = st.toolbar_rect();
        let bg = CreateSolidBrush(rgb(26, 26, 31));
        let border = CreatePen(PS_SOLID, 1, rgb(70, 70, 80));
        let pb = SelectObject(target_dc, HGDIOBJ(bg.0));
        let pp = SelectObject(target_dc, HGDIOBJ(border.0));
        let radius = st.sc(10);
        let _ = RoundRect(
            target_dc, tr.left, tr.top, tr.right, tr.bottom, radius, radius,
        );
        SelectObject(target_dc, pb);
        SelectObject(target_dc, pp);
        let _ = DeleteObject(HGDIOBJ(bg.0));
        let _ = DeleteObject(HGDIOBJ(border.0));

        for (i, &item) in TOOLBAR_ITEMS.iter().enumerate() {
            let r = st.toolbar_item_rect(i);
            let active = matches!(item, ToolbarItem::ToolBtn(t, _) if t == st.active_tool);
            let hovered =
                st.hover_item == Some(i) && !matches!(item, ToolbarItem::Sep | ToolbarItem::Grip);

            if active || hovered {
                let fill = if active {
                    CreateSolidBrush(rgb(37, 99, 235))
                } else {
                    CreateSolidBrush(rgb(52, 52, 62))
                };
                let bp = if active {
                    CreatePen(PS_SOLID, 1, rgb(96, 165, 250))
                } else {
                    CreatePen(PS_SOLID, 1, rgb(82, 82, 94))
                };
                let fb = SelectObject(target_dc, HGDIOBJ(fill.0));
                let fp = SelectObject(target_dc, HGDIOBJ(bp.0));
                let br = st.sc(6);
                let _ = RoundRect(target_dc, r.left, r.top, r.right, r.bottom, br, br);
                SelectObject(target_dc, fb);
                SelectObject(target_dc, fp);
                let _ = DeleteObject(HGDIOBJ(fill.0));
                let _ = DeleteObject(HGDIOBJ(bp.0));
            }

            draw_toolbar_icon(target_dc, item, r, active, st);
        }

        if let Some(idx) = st.hover_item {
            if let Some(tip) = toolbar_item_tooltip(TOOLBAR_ITEMS[idx], st) {
                let ir = st.toolbar_item_rect(idx);
                let tip_w = (measure_text_width(target_dc, &tip, st.small_font) + st.sc(18))
                    .clamp(st.sc(80), st.sc(280));
                let tip_h = st.sc(22);
                let tip_gap = st.sc(6);
                let tip_cx = (ir.left + ir.right) / 2;
                let tip_left = (tip_cx - tip_w / 2).clamp(4, (st.vw - tip_w - 4).max(4));
                let tip_top = if tr.bottom + tip_h + tip_gap + 2 < st.vh {
                    tr.bottom + tip_gap
                } else {
                    (tr.top - tip_h - tip_gap).max(4)
                };
                draw_pill_text(
                    target_dc,
                    RECT {
                        left: tip_left,
                        top: tip_top,
                        right: tip_left + tip_w,
                        bottom: tip_top + tip_h,
                    },
                    &tip,
                    st.small_font,
                );
            }
        }
    }

    unsafe fn paint_selector(st: &SelectorState, target_dc: HDC) {
        let base_dc = if st.dim_background {
            st.dim_dc
        } else {
            st.work_dc
        };
        let _ = BitBlt(target_dc, 0, 0, st.vw, st.vh, Some(base_dc), 0, 0, SRCCOPY);

        // Live preview of an in-progress annotation/mask before mouse release.
        if let Some(ref active_ann) = st.active_annotation {
            let ctx = RenderCtx {
                dc: target_dc,
                dst_bits: st.back_bits,
                vw: st.vw,
                vh: st.vh,
                font: st.font,
                scale: st.scale,
            };
            render_annotation(&ctx, active_ann);
        }

        let sel = st.selection_rect();
        if let Some((sx, sy, sw, sh)) = sel {
            match st.active_tool {
                Tool::RegionEllipse => {
                    let rgn = CreateEllipticRgn(sx, sy, sx + sw, sy + sh);
                    if !rgn.is_invalid() {
                        SelectClipRgn(target_dc, Some(rgn));
                        let _ =
                            BitBlt(target_dc, sx, sy, sw, sh, Some(st.work_dc), sx, sy, SRCCOPY);
                        SelectClipRgn(target_dc, None);
                        let _ = DeleteObject(HGDIOBJ(rgn.0));
                    }
                    let pen = CreatePen(PS_SOLID, 2, rgb(96, 165, 250));
                    let hollow = GetStockObject(HOLLOW_BRUSH);
                    let pp = SelectObject(target_dc, HGDIOBJ(pen.0));
                    let pb = SelectObject(target_dc, hollow);
                    let _ = Ellipse(target_dc, sx, sy, sx + sw, sy + sh);
                    SelectObject(target_dc, pp);
                    SelectObject(target_dc, pb);
                    let _ = DeleteObject(HGDIOBJ(pen.0));
                }
                Tool::RegionFreehand if st.freehand_pts.len() >= 2 => {
                    let pts: Vec<POINT> = st
                        .freehand_pts
                        .iter()
                        .map(|&(px, py)| POINT { x: px, y: py })
                        .collect();
                    let pen = CreatePen(PS_SOLID, 2, rgb(96, 165, 250));
                    let hollow = GetStockObject(HOLLOW_BRUSH);
                    if pts.len() >= 3 {
                        let rgn = CreatePolygonRgn(&pts, ALTERNATE);
                        if !rgn.is_invalid() {
                            SelectClipRgn(target_dc, Some(rgn));
                            let _ = BitBlt(
                                target_dc,
                                sx,
                                sy,
                                sw,
                                sh,
                                Some(st.work_dc),
                                sx,
                                sy,
                                SRCCOPY,
                            );
                            SelectClipRgn(target_dc, None);
                            let _ = DeleteObject(HGDIOBJ(rgn.0));
                        }
                        let pp = SelectObject(target_dc, HGDIOBJ(pen.0));
                        let pb = SelectObject(target_dc, hollow);
                        let _ = Polygon(target_dc, &pts);
                        SelectObject(target_dc, pp);
                        SelectObject(target_dc, pb);
                    } else {
                        let pp = SelectObject(target_dc, HGDIOBJ(pen.0));
                        let _ = Polyline(target_dc, &pts);
                        SelectObject(target_dc, pp);
                    }
                    let _ = DeleteObject(HGDIOBJ(pen.0));
                }
                _ => {
                    let _ = BitBlt(target_dc, sx, sy, sw, sh, Some(st.work_dc), sx, sy, SRCCOPY);
                    let pen = CreatePen(PS_SOLID, 2, rgb(96, 165, 250));
                    let hollow = GetStockObject(HOLLOW_BRUSH);
                    let pp = SelectObject(target_dc, HGDIOBJ(pen.0));
                    let pb = SelectObject(target_dc, hollow);
                    let _ = windows::Win32::Graphics::Gdi::Rectangle(
                        target_dc,
                        sx,
                        sy,
                        sx + sw,
                        sy + sh,
                    );
                    SelectObject(target_dc, pp);
                    SelectObject(target_dc, pb);
                    let _ = DeleteObject(HGDIOBJ(pen.0));
                }
            }

            let label = format!("{sw} × {sh}");
            let pill_w =
                (measure_text_width(target_dc, &label, st.font) + st.sc(20)).max(st.sc(96));
            let pill_h = st.sc(24);
            let pill_gap = st.sc(6);
            let pill_top = if sy >= pill_h + pill_gap {
                sy - pill_h - pill_gap
            } else {
                sy + pill_gap
            };
            let pill_left = sx.clamp(4, (st.vw - pill_w - 4).max(4));
            draw_pill_text(
                target_dc,
                RECT {
                    left: pill_left,
                    top: pill_top,
                    right: pill_left + pill_w,
                    bottom: pill_top + pill_h,
                },
                &label,
                st.font,
            );
        } else if st.show_crosshair
            && !st.is_over_toolbar(st.cursor_x, st.cursor_y)
            && !st.tb_dragging
        {
            let guide_brush = CreateSolidBrush(rgb(96, 165, 250));
            let _ = FillRect(
                target_dc,
                &RECT {
                    left: 0,
                    top: st.cursor_y,
                    right: st.vw,
                    bottom: st.cursor_y + 1,
                },
                guide_brush,
            );
            let _ = FillRect(
                target_dc,
                &RECT {
                    left: st.cursor_x,
                    top: 0,
                    right: st.cursor_x + 1,
                    bottom: st.vh,
                },
                guide_brush,
            );
            let _ = DeleteObject(HGDIOBJ(guide_brush.0));
        }

        // Paint magnifier loupe when cursor isn't over the toolbar.
        if st.show_magnifier && !st.is_over_toolbar(st.cursor_x, st.cursor_y) && !st.tb_dragging {
            let mon = st.active_monitor_client_rect();
            let loupe_size = st.sc(120);
            let footer_h = st.sc(22);
            let sample = 30; // 4x zoom
            let offset = st.sc(22);
            let lx = if st.cursor_x + offset + loupe_size + 6 > mon.right {
                (st.cursor_x - offset - loupe_size).max(mon.left + 6)
            } else {
                st.cursor_x + offset
            };
            let ly = if st.cursor_y + offset + loupe_size + footer_h + 6 > mon.bottom {
                (st.cursor_y - offset - loupe_size - footer_h).max(mon.top + 6)
            } else {
                st.cursor_y + offset
            };

            let dark_bg = CreateSolidBrush(rgb(16, 16, 20));
            let _ = FillRect(
                target_dc,
                &RECT {
                    left: lx - 1,
                    top: ly - 1,
                    right: lx + loupe_size + 1,
                    bottom: ly + loupe_size + footer_h + 1,
                },
                dark_bg,
            );
            let _ = DeleteObject(HGDIOBJ(dark_bg.0));

            let _ = StretchBlt(
                target_dc,
                lx,
                ly,
                loupe_size,
                loupe_size,
                Some(st.work_dc),
                st.cursor_x - sample / 2,
                st.cursor_y - sample / 2,
                sample,
                sample,
                SRCCOPY,
            );

            let ret_brush = CreateSolidBrush(rgb(96, 165, 250));
            let mid_x = lx + loupe_size / 2;
            let mid_y = ly + loupe_size / 2;
            let _ = FillRect(
                target_dc,
                &RECT {
                    left: mid_x,
                    top: ly,
                    right: mid_x + 1,
                    bottom: ly + loupe_size,
                },
                ret_brush,
            );
            let _ = FillRect(
                target_dc,
                &RECT {
                    left: lx,
                    top: mid_y,
                    right: lx + loupe_size,
                    bottom: mid_y + 1,
                },
                ret_brush,
            );
            let _ = DeleteObject(HGDIOBJ(ret_brush.0));

            let border = CreatePen(PS_SOLID, 1, rgb(96, 165, 250));
            let hollow = GetStockObject(HOLLOW_BRUSH);
            let pp = SelectObject(target_dc, HGDIOBJ(border.0));
            let pb = SelectObject(target_dc, hollow);
            let _ = windows::Win32::Graphics::Gdi::Rectangle(
                target_dc,
                lx - 1,
                ly - 1,
                lx + loupe_size + 1,
                ly + loupe_size + footer_h + 1,
            );
            SelectObject(target_dc, pp);
            SelectObject(target_dc, pb);
            let _ = DeleteObject(HGDIOBJ(border.0));

            let meta_text = if let Some((_, _, sw, sh)) = sel {
                format!("{sw} × {sh}")
            } else {
                format!("{}, {}", st.vx + st.cursor_x, st.vy + st.cursor_y)
            };
            let prev_font = SelectObject(target_dc, HGDIOBJ(st.small_font.0));
            SetBkMode(target_dc, TRANSPARENT);
            SetTextColor(target_dc, rgb(244, 244, 245));
            let mut wide: Vec<u16> = meta_text.encode_utf16().collect();
            let mut frect = RECT {
                left: lx,
                top: ly + loupe_size,
                right: lx + loupe_size,
                bottom: ly + loupe_size + footer_h,
            };
            let _ = DrawTextW(
                target_dc,
                &mut wide,
                &mut frect,
                DT_CENTER | DT_VCENTER | DT_SINGLELINE,
            );
            SelectObject(target_dc, prev_font);
        }

        // Toolbar always painted on top (and NEVER written into work_dc!).
        paint_toolbar(st, target_dc);
    }

    unsafe fn handle_toolbar_click(st: &mut SelectorState, hwnd: HWND, idx: usize) {
        match TOOLBAR_ITEMS[idx] {
            ToolbarItem::Grip => {
                st.tb_dragging = true;
                st.tb_drag_off_x = st.cursor_x - st.tb_x;
                st.tb_drag_off_y = st.cursor_y - st.tb_y;
                SetCapture(hwnd.0);
            }
            ToolbarItem::ToolBtn(tool, _) => {
                st.active_tool = tool;
                st.dragging = false;
                st.active_annotation = None;
                st.freehand_pts.clear();
            }
            ToolbarItem::ColorSwatch(cidx) => {
                st.color_idx = cidx;
            }
            ToolbarItem::StrokeCycle => {
                st.stroke_idx = (st.stroke_idx + 1) % STROKE_WIDTHS.len();
            }
            ToolbarItem::Undo => {
                if let Some(removed) = st.annotations.pop() {
                    if matches!(removed, Annotation::Step { .. }) && st.step_counter > 1 {
                        st.step_counter -= 1;
                    }
                    st.rebuild_work_layers();
                }
            }
            ToolbarItem::Clear => {
                st.dragging = false;
                st.active_annotation = None;
                st.freehand_pts.clear();
                st.annotations.clear();
                st.step_counter = 1;
                st.rebuild_work_layers();
            }
            ToolbarItem::CaptureMonitor => {
                st.capture_monitor(hwnd, st.cursor_x, st.cursor_y);
            }
            ToolbarItem::Cancel => {
                st.result = None;
                let _ = DestroyWindow(hwnd);
            }
            ToolbarItem::Sep => {}
        }
    }

    unsafe extern "system" fn selector_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if msg == WM_CREATE {
            let cs = &*(lparam.0 as *const windows::Win32::UI::WindowsAndMessaging::CREATESTRUCTW);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, cs.lpCreateParams as isize);
            return LRESULT(0);
        }

        let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut SelectorState;
        if ptr.is_null() {
            return DefWindowProcW(hwnd, msg, wparam, lparam);
        }
        let st = &mut *ptr;

        match msg {
            WM_ERASEBKGND => LRESULT(1),
            WM_SETCURSOR => {
                let cur = if st.is_over_toolbar(st.cursor_x, st.cursor_y) || st.tb_dragging {
                    st.arrow_cursor
                } else {
                    st.cross_cursor
                };
                SetCursor(Some(cur));
                LRESULT(1)
            }
            WM_PAINT => {
                let mut ps = PAINTSTRUCT::default();
                let hdc = BeginPaint(hwnd, &mut ps);
                if !hdc.is_invalid() {
                    paint_selector(st, st.back_dc);
                    let _ = BitBlt(hdc, 0, 0, st.vw, st.vh, Some(st.back_dc), 0, 0, SRCCOPY);
                }
                let _ = EndPaint(hwnd, &ps);
                LRESULT(0)
            }
            WM_MOUSEMOVE => {
                let x = low_word_i16(lparam).clamp(0, st.vw);
                let y = high_word_i16(lparam).clamp(0, st.vh);
                st.cursor_x = x;
                st.cursor_y = y;

                if st.tb_dragging {
                    st.tb_x = (x - st.tb_drag_off_x).clamp(4, (st.vw - st.tb_w - 4).max(4));
                    st.tb_y = (y - st.tb_drag_off_y).clamp(4, (st.vh - st.tb_h - 4).max(4));
                    let _ = InvalidateRect(Some(hwnd), None, false);
                    return LRESULT(0);
                }

                if !st.dragging {
                    st.hover_item = st.hit_test_toolbar(x, y);
                } else {
                    st.update_drag(x, y);
                }

                let _ = InvalidateRect(Some(hwnd), None, false);
                LRESULT(0)
            }
            WM_LBUTTONDOWN => {
                let x = low_word_i16(lparam).clamp(0, st.vw);
                let y = high_word_i16(lparam).clamp(0, st.vh);
                st.cursor_x = x;
                st.cursor_y = y;

                if let Some(idx) = st.hit_test_toolbar(x, y) {
                    handle_toolbar_click(st, hwnd, idx);
                    let _ = InvalidateRect(Some(hwnd), None, false);
                    return LRESULT(0);
                }

                if st.active_tool == Tool::StepNumber {
                    let ann = Annotation::Step {
                        color: st.current_color(),
                        number: st.step_counter,
                        x,
                        y,
                    };
                    st.step_counter += 1;
                    st.commit_annotation(ann);
                    let _ = InvalidateRect(Some(hwnd), None, false);
                    return LRESULT(0);
                }

                st.dragging = true;
                st.start_x = x;
                st.start_y = y;
                st.end_x = x;
                st.end_y = y;
                SetCapture(hwnd.0);

                match st.active_tool {
                    Tool::RegionFreehand => {
                        st.freehand_pts.clear();
                        st.freehand_pts.push((x, y));
                    }
                    Tool::Pen => {
                        st.active_annotation = Some(Annotation::Pen {
                            color: st.current_color(),
                            width: st.current_stroke(),
                            points: vec![(x, y)],
                        });
                    }
                    Tool::Highlighter => {
                        st.active_annotation = Some(Annotation::Highlighter {
                            color: st.current_color(),
                            width: st.current_stroke(),
                            points: vec![(x, y)],
                        });
                    }
                    Tool::Line => {
                        st.active_annotation = Some(Annotation::Line {
                            color: st.current_color(),
                            width: st.current_stroke(),
                            x0: x,
                            y0: y,
                            x1: x,
                            y1: y,
                        });
                    }
                    Tool::Arrow => {
                        st.active_annotation = Some(Annotation::Arrow {
                            color: st.current_color(),
                            width: st.current_stroke(),
                            x0: x,
                            y0: y,
                            x1: x,
                            y1: y,
                        });
                    }
                    Tool::RectOutline => {
                        st.active_annotation = Some(Annotation::RectOutline {
                            color: st.current_color(),
                            width: st.current_stroke(),
                            x0: x,
                            y0: y,
                            x1: x,
                            y1: y,
                        });
                    }
                    Tool::EllipseOutline => {
                        st.active_annotation = Some(Annotation::EllipseOutline {
                            color: st.current_color(),
                            width: st.current_stroke(),
                            x0: x,
                            y0: y,
                            x1: x,
                            y1: y,
                        });
                    }
                    Tool::SolidMask => {
                        st.active_annotation = Some(Annotation::SolidMask {
                            color: st.current_color(),
                            x0: x,
                            y0: y,
                            x1: x,
                            y1: y,
                        });
                    }
                    Tool::PixelateMask => {
                        st.active_annotation = Some(Annotation::Pixelate {
                            block: 12,
                            x0: x,
                            y0: y,
                            x1: x,
                            y1: y,
                        });
                    }
                    Tool::RegionRect | Tool::RegionEllipse | Tool::StepNumber => {}
                }

                let _ = InvalidateRect(Some(hwnd), None, false);
                LRESULT(0)
            }
            WM_LBUTTONUP => {
                if st.tb_dragging {
                    st.tb_dragging = false;
                    let _ = ReleaseCapture();
                    let _ = InvalidateRect(Some(hwnd), None, false);
                    return LRESULT(0);
                }
                if !st.dragging {
                    return LRESULT(0);
                }

                let x = low_word_i16(lparam).clamp(0, st.vw);
                let y = high_word_i16(lparam).clamp(0, st.vh);
                st.update_drag(x, y);
                let _ = ReleaseCapture();

                if st.active_tool.is_region() {
                    let shape = st.active_tool.capture_shape();
                    if let Some((rx, ry, rw, rh)) = st.selection_rect() {
                        st.dragging = false;
                        if rw >= 4 && rh >= 4 {
                            let polygon = if shape == CaptureShape::Freehand {
                                st.freehand_pts
                                    .iter()
                                    .map(|&(px, py)| (px - rx, py - ry))
                                    .collect()
                            } else {
                                Vec::new()
                            };
                            if shape == CaptureShape::Freehand
                                && !polygon_has_pixels(&polygon, rh as usize)
                            {
                                st.freehand_pts.clear();
                                let _ = InvalidateRect(Some(hwnd), None, false);
                                return LRESULT(0);
                            }
                            st.result = Some(CaptureOutcome {
                                rect: (rx, ry, rw as u32, rh as u32),
                                shape,
                                polygon,
                            });
                            let _ = DestroyWindow(hwnd);
                            return LRESULT(0);
                        }
                    } else {
                        st.dragging = false;
                    }
                    st.freehand_pts.clear();
                } else {
                    st.dragging = false;
                    if let Some(ann) = st.active_annotation.take() {
                        let meaningful = match &ann {
                            Annotation::Pen { points, .. }
                            | Annotation::Highlighter { points, .. } => !points.is_empty(),
                            Annotation::Line { x0, y0, x1, y1, .. }
                            | Annotation::Arrow { x0, y0, x1, y1, .. }
                            | Annotation::RectOutline { x0, y0, x1, y1, .. }
                            | Annotation::EllipseOutline { x0, y0, x1, y1, .. }
                            | Annotation::SolidMask { x0, y0, x1, y1, .. }
                            | Annotation::Pixelate { x0, y0, x1, y1, .. } => {
                                (x1 - x0).abs() >= 2 || (y1 - y0).abs() >= 2
                            }
                            Annotation::Step { .. } => true,
                        };
                        if meaningful {
                            st.commit_annotation(ann);
                        }
                    }
                }

                let _ = InvalidateRect(Some(hwnd), None, false);
                LRESULT(0)
            }
            WM_LBUTTONDBLCLK => {
                let x = low_word_i16(lparam).clamp(0, st.vw);
                let y = high_word_i16(lparam).clamp(0, st.vh);
                if st.is_over_toolbar(x, y) || !st.active_tool.is_region() {
                    return LRESULT(0);
                }
                st.capture_monitor(hwnd, x, y);
                LRESULT(0)
            }
            WM_RBUTTONDOWN => {
                if st.dragging {
                    let _ = ReleaseCapture();
                    st.dragging = false;
                    st.active_annotation = None;
                    st.freehand_pts.clear();
                    st.right_click_cancel_exit = false;
                    let _ = InvalidateRect(Some(hwnd), None, false);
                    return LRESULT(0);
                }
                if !st.active_tool.is_region() {
                    st.active_tool = Tool::RegionRect;
                    st.right_click_cancel_exit = false;
                    let _ = InvalidateRect(Some(hwnd), None, false);
                    return LRESULT(0);
                }
                st.right_click_cancel_exit = true;
                LRESULT(0)
            }
            WM_RBUTTONUP => {
                let should_exit = st.right_click_cancel_exit;
                st.right_click_cancel_exit = false;
                if should_exit {
                    let _ = ReleaseCapture();
                    st.result = None;
                    let _ = DestroyWindow(hwnd);
                }
                LRESULT(0)
            }
            WM_KEYDOWN => {
                let vk = wparam.0 as u16;
                let ctrl = (GetKeyState(VK_CONTROL_CODE) as u16 & 0x8000) != 0;
                if vk == VK_ESCAPE_CODE {
                    let _ = ReleaseCapture();
                    st.result = None;
                    let _ = DestroyWindow(hwnd);
                    return LRESULT(0);
                }
                if st.dragging || st.tb_dragging {
                    return LRESULT(0);
                }
                if vk == VK_RETURN_CODE {
                    st.capture_monitor(hwnd, st.cursor_x, st.cursor_y);
                    return LRESULT(0);
                }
                if ctrl && vk == b'Z' as u16 {
                    if let Some(removed) = st.annotations.pop() {
                        if matches!(removed, Annotation::Step { .. }) && st.step_counter > 1 {
                            st.step_counter -= 1;
                        }
                        st.rebuild_work_layers();
                        let _ = InvalidateRect(Some(hwnd), None, false);
                    }
                    return LRESULT(0);
                }
                if vk == VK_DELETE_CODE {
                    let _ = ReleaseCapture();
                    st.dragging = false;
                    st.active_annotation = None;
                    st.freehand_pts.clear();
                    st.annotations.clear();
                    st.step_counter = 1;
                    st.rebuild_work_layers();
                    let _ = InvalidateRect(Some(hwnd), None, false);
                    return LRESULT(0);
                }
                let mapped = match vk {
                    k if k == b'R' as u16 => Some(Tool::RegionRect),
                    k if k == b'E' as u16 => Some(Tool::RegionEllipse),
                    k if k == b'F' as u16 => Some(Tool::RegionFreehand),
                    k if k == b'P' as u16 => Some(Tool::Pen),
                    k if k == b'H' as u16 => Some(Tool::Highlighter),
                    k if k == b'L' as u16 => Some(Tool::Line),
                    k if k == b'A' as u16 => Some(Tool::Arrow),
                    k if k == b'O' as u16 => Some(Tool::RectOutline),
                    k if k == b'C' as u16 => Some(Tool::EllipseOutline),
                    k if k == b'N' as u16 => Some(Tool::StepNumber),
                    k if k == b'M' as u16 => Some(Tool::PixelateMask),
                    k if k == b'X' as u16 => Some(Tool::SolidMask),
                    _ => None,
                };
                if let Some(tool) = mapped {
                    st.active_tool = tool;
                    st.dragging = false;
                    st.active_annotation = None;
                    st.freehand_pts.clear();
                    let _ = InvalidateRect(Some(hwnd), None, false);
                }
                LRESULT(0)
            }
            WM_DESTROY => {
                PostQuitMessage(0);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    /// ShareX-style instant native Win32 region selector with floating toolbar:
    /// Rect/Ellipse/Freehand shapes, Pen, Highlighter, Line, Arrow, Rect/Ellipse outlines,
    /// Step Numbers, Pixelate/Solid Masks, Color Swatches, Stroke Width, Undo, Clear, Capture, Cancel.
    pub fn select_region_native(
        config: &ScreenshotConfig,
    ) -> Result<Option<(RgbaImage, SavedRegion)>, String> {
        unsafe {
            let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
            let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
            let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
            if vw <= 0 || vh <= 0 {
                return Err("Could not determine virtual screen bounds.".to_string());
            }

            let screen_dc = ScreenDc(GetDC(None));
            if screen_dc.0.is_invalid() {
                return Err("Could not acquire screen device context.".to_string());
            }
            let dpi = GetDeviceCaps(Some(screen_dc.0), LOGPIXELSX);
            let scale = (dpi as f32 / 96.0).clamp(1.0, 3.0);

            // 1. Freeze desktop instantly in a DIB section (direct CPU read for Pixelate/Highlighter).
            let bg_dc = MemDc(CreateCompatibleDC(Some(screen_dc.0)));
            let bg_dib = OwnedDibSection::create(bg_dc.0, vw, vh)
                .ok_or_else(|| "Could not allocate screen snapshot buffer.".to_string())?;
            if bg_dc.0.is_invalid() {
                return Err("Could not allocate screen snapshot DC.".to_string());
            }
            let bg_prev = SelectObject(bg_dc.0, HGDIOBJ(bg_dib.bmp.0));
            let _bg_sel = SelectGuard {
                dc: bg_dc.0,
                prev: bg_prev,
            };
            BitBlt(
                bg_dc.0,
                0,
                0,
                vw,
                vh,
                Some(screen_dc.0),
                vx,
                vy,
                SRCCOPY | CAPTUREBLT,
            )
            .map_err(|e| format!("Screen BitBlt failed: {e}"))?;
            if config.include_cursor {
                draw_cursor_into_dc(bg_dc.0, vx, vy);
            }
            let _ = GdiFlush();

            // 2. Working canvas DIB section (frozen desktop + committed annotations/masks).
            let work_dc = MemDc(CreateCompatibleDC(Some(screen_dc.0)));
            let mut work_dib = OwnedDibSection::create(work_dc.0, vw, vh)
                .ok_or_else(|| "Could not allocate annotation buffer.".to_string())?;
            if work_dc.0.is_invalid() {
                return Err("Could not allocate annotation DC.".to_string());
            }
            let work_prev = SelectObject(work_dc.0, HGDIOBJ(work_dib.bmp.0));
            let _work_sel = SelectGuard {
                dc: work_dc.0,
                prev: work_prev,
            };
            work_dib.as_slice_mut().copy_from_slice(bg_dib.as_slice());

            // 3. Dimmed working DIB section (~50% brightness via word-level bit shift).
            let dim_dc = MemDc(CreateCompatibleDC(Some(screen_dc.0)));
            let mut dim_dib = OwnedDibSection::create(dim_dc.0, vw, vh)
                .ok_or_else(|| "Could not allocate dim overlay buffer.".to_string())?;
            if dim_dc.0.is_invalid() {
                return Err("Could not allocate dim overlay DC.".to_string());
            }
            let dim_prev = SelectObject(dim_dc.0, HGDIOBJ(dim_dib.bmp.0));
            let _dim_sel = SelectGuard {
                dc: dim_dc.0,
                prev: dim_prev,
            };

            // 4. Double-buffer back DIB section for zero-flicker 144Hz+ dragging.
            let back_dc = MemDc(CreateCompatibleDC(Some(screen_dc.0)));
            let back_dib = OwnedDibSection::create(back_dc.0, vw, vh)
                .ok_or_else(|| "Could not allocate back buffer.".to_string())?;
            if back_dc.0.is_invalid() {
                return Err("Could not allocate back DC.".to_string());
            }
            let back_prev = SelectObject(back_dc.0, HGDIOBJ(back_dib.bmp.0));
            let _back_sel = SelectGuard {
                dc: back_dc.0,
                prev: back_prev,
            };

            let font_name: Vec<u16> = "Segoe UI\0".encode_utf16().collect();
            let font = OwnedFont(CreateFontW(
                scale_px(15, scale),
                0,
                0,
                0,
                FW_SEMIBOLD.0 as i32,
                0,
                0,
                0,
                DEFAULT_CHARSET,
                OUT_DEFAULT_PRECIS,
                CLIP_DEFAULT_PRECIS,
                CLEARTYPE_QUALITY,
                (DEFAULT_PITCH.0 | FF_SWISS.0) as u32,
                PCWSTR(font_name.as_ptr()),
            ));
            let small_font = OwnedFont(CreateFontW(
                scale_px(13, scale),
                0,
                0,
                0,
                FW_SEMIBOLD.0 as i32,
                0,
                0,
                0,
                DEFAULT_CHARSET,
                OUT_DEFAULT_PRECIS,
                CLIP_DEFAULT_PRECIS,
                CLEARTYPE_QUALITY,
                (DEFAULT_PITCH.0 | FF_SWISS.0) as u32,
                PCWSTR(font_name.as_ptr()),
            ));
            let cross_cursor = LoadCursorW(None, IDC_CROSS).unwrap_or_default();
            let arrow_cursor = LoadCursorW(None, IDC_ARROW).unwrap_or_default();

            let mut cur_pt = POINT::default();
            let _ = GetCursorPos(&mut cur_pt);
            let cx = (cur_pt.x - vx).clamp(0, vw);
            let cy = (cur_pt.y - vy).clamp(0, vh);

            let tb_w = toolbar_total_width(scale);
            let tb_h = scale_px(TB_HEIGHT, scale);
            let mut state = SelectorState {
                vx,
                vy,
                vw,
                vh,
                scale,
                bg_dc: bg_dc.0,
                work_dc: work_dc.0,
                work_bits: work_dib.bits,
                dim_dc: dim_dc.0,
                dim_bits: dim_dib.bits,
                back_dc: back_dc.0,
                back_bits: back_dib.bits,
                font: font.0,
                small_font: small_font.0,
                cross_cursor,
                arrow_cursor,
                show_crosshair: config.region_show_crosshair,
                show_magnifier: config.region_show_magnifier,
                dim_background: config.region_dim_background,
                cursor_x: cx,
                cursor_y: cy,
                tb_x: 0,
                tb_y: scale_px(14, scale),
                tb_w,
                tb_h,
                tb_dragging: false,
                tb_drag_off_x: 0,
                tb_drag_off_y: 0,
                hover_item: None,
                active_tool: Tool::RegionRect,
                color_idx: 0,
                stroke_idx: 1, // 4px default
                step_counter: 1,
                annotations: Vec::new(),
                active_annotation: None,
                dragging: false,
                right_click_cancel_exit: false,
                start_x: 0,
                start_y: 0,
                end_x: 0,
                end_y: 0,
                freehand_pts: Vec::new(),
                result: None,
            };

            // Center toolbar on the monitor under the cursor.
            let mon = state.active_monitor_client_rect();
            state.tb_x =
                (mon.left + ((mon.right - mon.left) - tb_w) / 2).clamp(4, (vw - tb_w - 4).max(4));
            state.tb_y = (mon.top + scale_px(14, scale)).clamp(4, (vh - tb_h - 4).max(4));
            if state.dim_background {
                dim_bgra_rect_into(
                    work_dib.as_slice(),
                    dim_dib.as_slice_mut(),
                    vw as usize,
                    vh as usize,
                    (0, 0, vw as usize, vh as usize),
                );
            }

            let hinst = HINSTANCE(GetModuleHandleW(null_mut()));
            let cls_name: Vec<u16> = format!(
                "LuremoRegionOverlay_{}\0",
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_nanos())
                    .unwrap_or(0)
            )
            .encode_utf16()
            .collect();

            let wc = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                style: CS_DBLCLKS,
                lpfnWndProc: Some(selector_wnd_proc),
                hInstance: hinst,
                hCursor: cross_cursor,
                lpszClassName: PCWSTR(cls_name.as_ptr()),
                ..Default::default()
            };
            if RegisterClassExW(&wc) == 0 {
                return Err("Could not register native region selector window class.".to_string());
            }

            struct ClassGuard {
                name: Vec<u16>,
                hinst: HINSTANCE,
            }
            impl Drop for ClassGuard {
                fn drop(&mut self) {
                    unsafe {
                        let _ = UnregisterClassW(PCWSTR(self.name.as_ptr()), Some(self.hinst));
                    }
                }
            }
            let _class_guard = ClassGuard {
                name: cls_name.clone(),
                hinst,
            };

            let hwnd = CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
                PCWSTR(cls_name.as_ptr()),
                PCWSTR(PWSTR::null().0),
                WS_POPUP,
                vx,
                vy,
                vw,
                vh,
                None,
                None,
                Some(hinst),
                Some(&mut state as *mut _ as *const c_void),
            )
            .map_err(|e| format!("Could not create region selector window: {e}"))?;

            let _ = ShowWindow(hwnd, SW_SHOW);
            let _ = SetForegroundWindow(hwnd);
            SetCursor(Some(cross_cursor));

            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }

            if let Some(outcome) = state.result {
                let (rx, ry, rw, rh) = outcome.rect;
                let _ = GdiFlush();
                let pixels =
                    copy_rect_from_dib(work_dib.bits, vw as usize, vh as usize, rx, ry, rw, rh)
                        .ok_or_else(|| "Could not read captured bitmap pixels.".to_string())?;
                let mut img = rgba_from_bgra(pixels, rw, rh)?;
                match outcome.shape {
                    CaptureShape::Rect => {}
                    CaptureShape::Ellipse => apply_ellipse_mask(&mut img),
                    CaptureShape::Freehand => apply_polygon_mask(&mut img, &outcome.polygon),
                }
                let saved = SavedRegion {
                    x: vx + rx,
                    y: vy + ry,
                    width: rw,
                    height: rh,
                };
                Ok(Some((img, saved)))
            } else {
                Ok(None)
            }
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::{SavedRegion, ScreenshotConfig};
    use image::RgbaImage;
    use std::process::Command;

    pub fn wait_for_compositor() {
        std::thread::sleep(std::time::Duration::from_millis(60));
    }

    fn permission_hint(detail: &str) -> String {
        format!(
            "macOS screen capture failed ({detail}). Grant Screen Recording access in System Settings → Privacy & Security → Screen Recording, then restart Luremo."
        )
    }

    pub fn select_region_native(
        config: &ScreenshotConfig,
    ) -> Result<Option<(RgbaImage, SavedRegion)>, String> {
        let tmp = tempfile::Builder::new()
            .suffix(".png")
            .tempfile()
            .map_err(|e| format!("Could not create temp capture file: {e}"))?;
        let tmp_path = tmp.path().to_string_lossy().to_string();

        // Native macOS interactive region capture — instant WindowServer overlay!
        let mut cmd = Command::new("/usr/sbin/screencapture");
        cmd.arg("-i").arg("-x").arg("-t").arg("png");
        if config.include_cursor {
            cmd.arg("-C");
        }
        cmd.arg(&tmp_path);

        let output = cmd
            .output()
            .map_err(|e| format!("Could not run macOS screencapture: {e}"))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            if stderr.is_empty() {
                return Ok(None);
            }
            return Err(permission_hint(&stderr));
        }
        let Ok(bytes) = std::fs::read(tmp.path()) else {
            return Ok(None); // User pressed Escape
        };
        if bytes.is_empty() {
            return Ok(None);
        }
        let img = image::load_from_memory(&bytes)
            .map_err(|e| format!("Could not decode captured PNG: {e}"))?
            .to_rgba8();
        let saved = SavedRegion {
            x: 0,
            y: 0,
            width: img.width(),
            height: img.height(),
        };
        Ok(Some((img, saved)))
    }

    pub fn capture_rect(
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        include_cursor: bool,
    ) -> Result<RgbaImage, String> {
        let tmp = tempfile::Builder::new()
            .suffix(".png")
            .tempfile()
            .map_err(|e| format!("Could not create temp capture file: {e}"))?;
        let tmp_path = tmp.path().to_string_lossy().to_string();

        let mut cmd = Command::new("/usr/sbin/screencapture");
        cmd.arg("-x").arg("-t").arg("png");
        if include_cursor {
            cmd.arg("-C");
        }
        cmd.arg("-R")
            .arg(format!("{x},{y},{width},{height}"))
            .arg(&tmp_path);

        let output = cmd
            .output()
            .map_err(|e| format!("Could not run macOS screencapture: {e}"))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(permission_hint(if stderr.is_empty() {
                "cancelled or denied"
            } else {
                &stderr
            }));
        }
        let bytes = std::fs::read(tmp.path()).map_err(|_| "Capture failed.".to_string())?;
        image::load_from_memory(&bytes)
            .map_err(|e| format!("Could not decode captured PNG: {e}"))
            .map(|i| i.to_rgba8())
    }
}

#[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
mod platform {
    use super::{SavedRegion, ScreenshotConfig};
    use image::RgbaImage;

    pub fn wait_for_compositor() {}

    pub fn select_region_native(
        _config: &ScreenshotConfig,
    ) -> Result<Option<(RgbaImage, SavedRegion)>, String> {
        Err("Screen capture is currently supported on Windows and macOS.".to_string())
    }

    pub fn capture_rect(
        _x: i32,
        _y: i32,
        _width: u32,
        _height: u32,
        _include_cursor: bool,
    ) -> Result<RgbaImage, String> {
        Err("Screen capture is currently supported on Windows and macOS.".to_string())
    }
}

pub fn trigger_capture_inner(
    app: &AppHandle,
    mode: ScreenshotMode,
    delay_override_secs: Option<u32>,
    from_main_ui: bool,
) -> Result<Option<ScreenshotCaptureResult>, String> {
    let runtime = app.state::<ScreenshotRuntime>();
    if runtime
        .capturing
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("A screenshot capture is already in progress.".to_string());
    }

    struct CaptureGuard<'a>(&'a AtomicBool);
    impl Drop for CaptureGuard<'_> {
        fn drop(&mut self) {
            self.0.store(false, Ordering::SeqCst);
        }
    }
    let _guard = CaptureGuard(&runtime.capturing);

    let mut config = load_config(app)?;
    let delay_secs = delay_override_secs.unwrap_or(config.delay_secs).min(30);

    // The macOS interactive selector returns the image but no screen origin.
    // Never silently capture the top-left of the desktop as a substitute.
    let mode = if cfg!(target_os = "macos") {
        ScreenshotMode::Region
    } else {
        mode
    };
    let previous = match mode {
        ScreenshotMode::LastRegion => Some(
            config
                .last_region
                .as_ref()
                .ok_or("No previous region saved yet. Capture a region first.")?,
        ),
        ScreenshotMode::Region => None,
    };

    let hidden = app.get_webview_window("main").filter(|win| {
        config.hide_main_window
            && win.is_visible().unwrap_or(false)
            && !win.is_minimized().unwrap_or(false)
    });
    if let Some(win) = &hidden {
        win.hide()
            .map_err(|e| format!("Could not hide Luremo: {e}"))?;
    }
    if delay_secs > 0 {
        std::thread::sleep(Duration::from_secs(delay_secs.into()));
    } else if hidden.is_some() {
        platform::wait_for_compositor();
    }

    let captured = match previous {
        Some(region) => platform::capture_rect(
            region.x,
            region.y,
            region.width,
            region.height,
            config.include_cursor,
        )
        .map(|img| Some((img, region.clone()))),
        None => platform::select_region_native(&config),
    };
    if let Some(win) = hidden {
        let _ = win.show();
        if from_main_ui {
            let _ = win.set_focus();
        }
    }
    let Some((img, region)) = captured? else {
        return Ok(None);
    };
    let mut warnings = Vec::new();
    if mode == ScreenshotMode::Region && config.last_region.as_ref() != Some(&region) {
        let meta = app.state::<AppState>().storage.meta_dir();
        match update_config(&runtime, &meta, |cfg| {
            cfg.last_region = Some(region.clone())
        }) {
            Ok(_) => config.last_region = Some(region),
            Err(err) => warnings.push(format!("Could not remember region: {err}")),
        }
    }
    finalize_capture(app, &config, img, mode, warnings).map(Some)
}

fn spawn_hotkey_capture(app: &AppHandle, mode: ScreenshotMode) {
    let app_handle = app.clone();
    std::thread::spawn(move || {
        if let Err(err) = trigger_capture_inner(&app_handle, mode, None, false) {
            eprintln!("Screenshot hotkey capture failed ({:?}): {err}", mode);
            #[cfg(desktop)]
            {
                use tauri_plugin_notification::NotificationExt;
                let _ = app_handle
                    .notification()
                    .builder()
                    .title("Screenshot failed")
                    .body(err)
                    .show();
            }
        }
    });
}

fn mode_for_hotkey_id(action_id: &str) -> Option<ScreenshotMode> {
    match action_id {
        HOTKEY_REGION => Some(ScreenshotMode::Region),
        HOTKEY_LAST_REGION => Some(ScreenshotMode::LastRegion),
        _ => None,
    }
}

pub fn register_configured_hotkeys(app: &AppHandle) {
    let Ok(cfg) = load_config(app) else {
        return;
    };
    for &action_id in ALL_SCREENSHOT_HOTKEYS {
        let Some(binding) = cfg.hotkeys.binding(action_id) else {
            continue;
        };
        if binding.enabled && !binding.shortcut.trim().is_empty() {
            if let Some(mode) = mode_for_hotkey_id(action_id) {
                if let Err(err) = crate::hotkeys::register_action(
                    app,
                    action_id,
                    &binding.shortcut,
                    move |handle| spawn_hotkey_capture(handle, mode),
                ) {
                    eprintln!("{err}");
                }
            }
        }
    }
}

// =========================================================================
// Tauri Commands
// =========================================================================

#[tauri::command]
pub fn get_screenshot_config(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<ScreenshotConfig, String> {
    crate::require_main_window(&window)?;
    load_config_from_meta(&state.storage.meta_dir())
}

#[tauri::command]
pub fn save_screenshot_config(
    window: WebviewWindow,
    state: State<'_, AppState>,
    runtime: State<'_, ScreenshotRuntime>,
    config: ScreenshotConfig,
) -> Result<ScreenshotConfig, String> {
    crate::require_main_window(&window)?;
    save_config_to_meta(&runtime, &state.storage.meta_dir(), config)
}

#[tauri::command]
pub fn get_default_screenshot_dir(window: WebviewWindow, app: AppHandle) -> Result<String, String> {
    crate::require_main_window(&window)?;
    Ok(default_screenshot_dir(&app).to_string_lossy().to_string())
}

#[tauri::command]
pub async fn get_screenshot_history(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<ScreenshotHistoryItem>, String> {
    crate::require_main_window(&window)?;
    let meta_dir = state.storage.meta_dir();
    tauri::async_runtime::spawn_blocking(move || load_history_from_meta(&meta_dir))
        .await
        .map_err(|_| "History task failed.".to_string())?
}

#[tauri::command]
pub async fn get_screenshot_thumbnail(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<String>, String> {
    crate::require_main_window(&window)?;
    if !is_valid_entry_id(&id) {
        return Err("Invalid screenshot ID.".to_string());
    }
    let path = screenshot_thumb_path(&state.storage.meta_dir(), &id);
    if !path.is_file() {
        return Ok(None);
    }
    let bytes = fs::read(&path).map_err(|e| format!("Failed reading thumbnail: {e}"))?;
    Ok(Some(format!(
        "data:image/jpeg;base64,{}",
        BASE64.encode(bytes)
    )))
}

fn saved_screenshot(meta: &Path, id: &str) -> Result<(String, ScreenshotFormat), String> {
    saved_screenshot_for_format(meta, id, None)
}

fn saved_screenshot_for_format(
    meta: &Path,
    id: &str,
    format: Option<ScreenshotFormat>,
) -> Result<(String, ScreenshotFormat), String> {
    let item = load_history_raw_from_meta(meta)?
        .into_iter()
        .find(|e| e.id == id)
        .ok_or("Screenshot entry not found.")?;
    let (path, resolved_fmt) = match format {
        None => (
            item.file_path
                .ok_or("No saved file available for this screenshot.")?,
            item.format,
        ),
        Some(target) if target == item.format => (
            item.file_path
                .ok_or("No saved file available for this screenshot.")?,
            item.format,
        ),
        Some(target) => {
            let extra = item
                .extra_files
                .into_iter()
                .find(|ef| ef.format == target)
                .ok_or_else(|| format!("No saved {} file for this screenshot.", target.label()))?;
            (extra.file_path, extra.format)
        }
    };
    if !Path::new(&path).is_file() {
        return Err("Screenshot file no longer exists on disk.".into());
    }
    Ok((path, resolved_fmt))
}

fn read_screenshot(meta: &Path, id: &str) -> Result<(Vec<u8>, ScreenshotFormat), String> {
    let (path, format) = saved_screenshot(meta, id)?;
    let file = fs::File::open(path).map_err(|e| format!("Could not open screenshot: {e}"))?;
    let size = file.metadata().map_err(|e| e.to_string())?.len();
    let limit_error = "Screenshot exceeds the 25 MiB preview and copy limit. Reveal it in Explorer/Finder to view.";
    if size > MAX_PREVIEW_BYTES {
        return Err(limit_error.into());
    }
    let mut bytes = Vec::with_capacity(size as usize);
    file.take(MAX_PREVIEW_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("Could not read screenshot: {e}"))?;
    if bytes.len() as u64 > MAX_PREVIEW_BYTES {
        return Err(limit_error.into());
    }
    Ok((bytes, format))
}

#[tauri::command]
pub async fn get_screenshot_preview(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<String, String> {
    crate::require_main_window(&window)?;
    if !is_valid_entry_id(&id) {
        return Err("Invalid screenshot ID.".to_string());
    }
    let meta_dir = state.storage.meta_dir();
    tauri::async_runtime::spawn_blocking(move || {
        let (bytes, format) = read_screenshot(&meta_dir, &id)?;
        // Chromium/WebView2 cannot display TIFF natively in <img> tags.
        if format == ScreenshotFormat::Tiff {
            let decoded = image::load_from_memory(&bytes)
                .map_err(|e| format!("Could not decode TIFF preview: {e}"))?
                .into_rgba8();
            let png = encode_image(&decoded, ScreenshotFormat::Png, 90)?;
            return Ok(format!("data:image/png;base64,{}", BASE64.encode(png)));
        }
        Ok(format!(
            "data:{};base64,{}",
            format.mime_type(),
            BASE64.encode(bytes)
        ))
    })
    .await
    .map_err(|_| "Preview task failed.".to_string())?
}

#[tauri::command]
pub async fn delete_screenshot_entry(
    window: WebviewWindow,
    state: State<'_, AppState>,
    runtime: State<'_, ScreenshotRuntime>,
    id: String,
    delete_file: bool,
) -> Result<(), String> {
    crate::require_main_window(&window)?;
    if !is_valid_entry_id(&id) {
        return Err("Invalid screenshot ID.".to_string());
    }
    let meta_dir = state.storage.meta_dir();
    history::remove_entries(&runtime, &meta_dir, Some(vec![id]), delete_file)
}

#[tauri::command]
pub async fn clear_screenshot_history(
    window: WebviewWindow,
    state: State<'_, AppState>,
    runtime: State<'_, ScreenshotRuntime>,
    delete_files: bool,
    ids: Option<Vec<String>>,
) -> Result<(), String> {
    crate::require_main_window(&window)?;
    history::remove_entries(&runtime, &state.storage.meta_dir(), ids, delete_files)
}

#[tauri::command]
pub async fn copy_screenshot_image(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    crate::require_main_window(&window)?;
    if !is_valid_entry_id(&id) {
        return Err("Invalid screenshot ID.".to_string());
    }
    let meta_dir = state.storage.meta_dir();
    tauri::async_runtime::spawn_blocking(move || {
        let (bytes, _) = read_screenshot(&meta_dir, &id)?;
        let rgba = image::load_from_memory(&bytes)
            .map_err(|e| format!("Could not decode screenshot image: {e}"))?
            .into_rgba8();
        copy_rgba_to_clipboard(&rgba)
    })
    .await
    .map_err(|_| "Copy image task failed.".to_string())?
}

#[tauri::command]
pub fn copy_screenshot_path(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
    format: Option<ScreenshotFormat>,
) -> Result<(), String> {
    crate::require_main_window(&window)?;
    if !is_valid_entry_id(&id) {
        return Err("Invalid screenshot ID.".to_string());
    }
    let meta_dir = state.storage.meta_dir();
    let (file_path, _) = saved_screenshot_for_format(&meta_dir, &id, format)?;
    copy_text_to_clipboard(&file_path)
}

#[tauri::command]
pub fn reveal_screenshot_in_os(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
    format: Option<ScreenshotFormat>,
) -> Result<(), String> {
    crate::require_main_window(&window)?;
    if !is_valid_entry_id(&id) {
        return Err("Invalid screenshot ID.".to_string());
    }
    let meta_dir = state.storage.meta_dir();
    let (file_path, _) = saved_screenshot_for_format(&meta_dir, &id, format)?;
    crate::os_nav::reveal_in_explorer(&file_path)
}

#[tauri::command]
pub fn open_screenshot_dir(window: WebviewWindow, app: AppHandle) -> Result<(), String> {
    crate::require_main_window(&window)?;
    let cfg = load_config(&app)?;
    let dir = resolve_base_save_dir(&app, &cfg)?;
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create screenshot folder: {e}"))?;
    crate::os_nav::open_folder_in_explorer(&dir.to_string_lossy())
}

#[tauri::command]
pub async fn trigger_screenshot_capture(
    window: WebviewWindow,
    app: AppHandle,
    mode: ScreenshotMode,
    delay_override_secs: Option<u32>,
    from_main_ui: Option<bool>,
) -> Result<Option<ScreenshotCaptureResult>, String> {
    crate::require_main_window(&window)?;
    let from_ui = from_main_ui.unwrap_or(true);
    tauri::async_runtime::spawn_blocking(move || {
        trigger_capture_inner(&app, mode, delay_override_secs, from_ui)
    })
    .await
    .map_err(|_| "Screenshot capture task failed.".to_string())?
}

#[tauri::command]
pub fn get_screenshot_hotkey_statuses(
    window: WebviewWindow,
    registry: State<'_, crate::hotkeys::HotkeyRegistry>,
) -> Result<Vec<HotkeyStatus>, String> {
    crate::require_main_window(&window)?;
    Ok(registry.statuses_for(ALL_SCREENSHOT_HOTKEYS))
}

#[tauri::command]
pub fn set_screenshot_hotkey(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    runtime: State<'_, ScreenshotRuntime>,
    action_id: String,
    enabled: bool,
    shortcut: String,
) -> Result<HotkeyStatus, String> {
    crate::require_main_window(&window)?;
    let Some(mode) = mode_for_hotkey_id(&action_id) else {
        return Err(format!("Unknown screenshot hotkey action: {action_id}"));
    };

    let trimmed = shortcut.trim().to_string();
    if enabled && trimmed.is_empty() {
        return Err("Record or enter a shortcut before enabling it.".into());
    }
    let registry = app.state::<crate::hotkeys::HotkeyRegistry>();
    let previous = registry.status(&action_id);
    let apply = |shortcut: Option<&str>| {
        if let Some(key) = shortcut {
            crate::hotkeys::register_action(&app, &action_id, key, move |handle| {
                spawn_hotkey_capture(handle, mode)
            })?;
        } else {
            crate::hotkeys::unregister_action(&app, &action_id);
        }
        Ok::<_, String>(())
    };
    let result = apply(enabled.then_some(trimmed.as_str())).and_then(|_| {
        update_config(&runtime, &state.storage.meta_dir(), |cfg| {
            if let Some(binding) = cfg.hotkeys.binding_mut(&action_id) {
                *binding = HotkeyBinding {
                    enabled,
                    shortcut: trimmed,
                };
            }
        })
    });
    if let Err(err) = result {
        let old_key = previous.shortcut.as_deref().filter(|_| previous.active);
        apply(old_key)
            .map_err(|restore| format!("{err} Could not restore previous shortcut: {restore}"))?;
        return Err(err);
    }
    Ok(registry.status(&action_id))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn expands_filename_tokens_without_prefix_collision() {
        let now = Local.with_ymd_and_hms(2026, 12, 23, 15, 4, 9).unwrap();
        let name = expand_filename_pattern(
            "%y-%mo-%d_%h-%mi-%s_%mode_%wx%hpx_%rand",
            &now,
            ScreenshotMode::Region,
            1920,
            1080,
            "ab12",
        );
        assert_eq!(name, "2026-12-23_15-04-09_region_1920x1080_ab12");
    }

    #[test]
    fn sanitizes_reserved_and_invalid_filenames() {
        assert_eq!(sanitize_filename_segment("CON", 50), "_CON");
        assert_eq!(
            sanitize_filename_segment("a<b>c:d/e\\f|g?h*i", 50),
            "a_b_c_d_e_f_g_h_i"
        );
        assert_eq!(sanitize_filename_segment("   ...   ", 50), "screenshot");
    }

    #[test]
    fn subfolder_patterns_format_properly() {
        let now = Local.with_ymd_and_hms(2026, 5, 7, 10, 0, 0).unwrap();
        assert_eq!(subfolder_for_time(SubfolderPattern::None, &now), None);
        assert_eq!(
            subfolder_for_time(SubfolderPattern::YearMonth, &now),
            Some(PathBuf::from("2026-05"))
        );
        assert_eq!(
            subfolder_for_time(SubfolderPattern::YearSlashMonth, &now),
            Some(PathBuf::from("2026").join("05"))
        );
        assert_eq!(
            subfolder_for_time(SubfolderPattern::YearMonthDay, &now),
            Some(PathBuf::from("2026-05-07"))
        );
    }

    #[cfg(windows)]
    #[test]
    fn history_replacement_survives_a_brief_windows_reader_lock() {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{FILE_SHARE_READ, FILE_SHARE_WRITE};

        let dir = tempfile::tempdir().unwrap();
        let path = screenshot_history_path(dir.path());
        fs::write(&path, b"[]").unwrap();
        let reader = fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .open(&path)
            .unwrap();
        let release = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(50));
            drop(reader);
        });
        write_json_owner_only(&path, &["shot"]).unwrap();
        release.join().unwrap();
        let saved: Vec<String> = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
        assert_eq!(saved, ["shot"]);
    }

    #[test]
    fn appends_suffix_on_duplicate_or_overwrites() {
        let dir = tempfile::tempdir().unwrap();
        let (p1, n1) = save_encoded_with_duplicate_policy(
            dir.path(),
            "shot",
            "png",
            b"one",
            DuplicateAction::AppendNumber,
        )
        .unwrap();
        let (p2, n2) = save_encoded_with_duplicate_policy(
            dir.path(),
            "shot",
            "png",
            b"two",
            DuplicateAction::AppendNumber,
        )
        .unwrap();
        assert_eq!(n1, "shot.png");
        assert_eq!(n2, "shot_1.png");
        assert_eq!(fs::read(p1).unwrap(), b"one");
        assert_eq!(fs::read(p2).unwrap(), b"two");

        let (p3, n3) = save_encoded_with_duplicate_policy(
            dir.path(),
            "shot",
            "png",
            b"three",
            DuplicateAction::Overwrite,
        )
        .unwrap();
        assert_eq!(n3, "shot.png");
        assert_eq!(fs::read(p3).unwrap(), b"three");
    }

    #[test]
    fn encodes_all_supported_formats() {
        let img = RgbaImage::from_pixel(16, 12, image::Rgba([20, 120, 220, 128]));
        let png = encode_image(&img, ScreenshotFormat::Png, 90).unwrap();
        assert!(png.starts_with(&[137, 80, 78, 71]));
        let jpg = encode_image(&img, ScreenshotFormat::Jpeg, 85).unwrap();
        assert!(jpg.starts_with(&[0xFF, 0xD8]));
        let webp = encode_image(&img, ScreenshotFormat::Webp, 90).unwrap();
        assert!(webp.starts_with(b"RIFF"));
        let bmp = encode_image(&img, ScreenshotFormat::Bmp, 90).unwrap();
        assert!(bmp.starts_with(b"BM"));
        let gif = encode_image(&img, ScreenshotFormat::Gif, 90).unwrap();
        assert!(gif.starts_with(b"GIF8"));
        let tiff = encode_image(&img, ScreenshotFormat::Tiff, 90).unwrap();
        assert!(tiff.starts_with(b"II*\0") || tiff.starts_with(b"MM\0*"));
    }

    #[test]
    fn saves_multiple_formats_with_shared_stem() {
        let dir = tempfile::tempdir().unwrap();
        // Pre-occupy only the JPEG file; both PNG and JPEG should advance to _1.
        fs::write(dir.path().join("shot.jpg"), b"existing").unwrap();
        let saved = save_multi_encoded_with_duplicate_policy(
            dir.path(),
            "shot",
            &[
                (ScreenshotFormat::Png, "png", b"png-bytes"),
                (ScreenshotFormat::Jpeg, "jpg", b"jpg-bytes"),
                (ScreenshotFormat::Webp, "webp", b"webp-bytes"),
            ],
            DuplicateAction::AppendNumber,
        )
        .unwrap();
        let names: Vec<&str> = saved.iter().map(|(_, _, n, _)| n.as_str()).collect();
        assert_eq!(names, ["shot_1.png", "shot_1.jpg", "shot_1.webp"]);
        assert_eq!(fs::read(dir.path().join("shot.jpg")).unwrap(), b"existing");
        assert_eq!(
            fs::read(dir.path().join("shot_1.png")).unwrap(),
            b"png-bytes"
        );
        assert_eq!(
            fs::read(dir.path().join("shot_1.jpg")).unwrap(),
            b"jpg-bytes"
        );
        assert_eq!(
            fs::read(dir.path().join("shot_1.webp")).unwrap(),
            b"webp-bytes"
        );

        let overwritten = save_multi_encoded_with_duplicate_policy(
            dir.path(),
            "shot",
            &[
                (ScreenshotFormat::Png, "png", b"new-png"),
                (ScreenshotFormat::Jpeg, "jpg", b"new-jpg"),
            ],
            DuplicateAction::Overwrite,
        )
        .unwrap();
        let ow_names: Vec<&str> = overwritten.iter().map(|(_, _, n, _)| n.as_str()).collect();
        assert_eq!(ow_names, ["shot.png", "shot.jpg"]);
        assert_eq!(fs::read(dir.path().join("shot.png")).unwrap(), b"new-png");
        assert_eq!(fs::read(dir.path().join("shot.jpg")).unwrap(), b"new-jpg");
    }

    #[test]
    fn config_normalization_clamps_values_and_deduplicates_formats() {
        let cfg = ScreenshotConfig {
            delay_secs: 99,
            jpeg_quality: 2,
            format: ScreenshotFormat::Png,
            multi_format_enabled: true,
            additional_formats: vec![
                ScreenshotFormat::Png,
                ScreenshotFormat::Jpeg,
                ScreenshotFormat::Jpeg,
                ScreenshotFormat::Webp,
            ],
            filename_pattern: "   ".to_string(),
            save_dir: Some("   ".to_string()),
            ..ScreenshotConfig::default()
        }
        .normalized();
        assert_eq!(cfg.delay_secs, 30);
        assert_eq!(cfg.jpeg_quality, 10);
        assert_eq!(cfg.filename_pattern, "screenshot_%y-%mo-%d_%h-%mi-%s");
        assert_eq!(cfg.save_dir, None);
        assert_eq!(
            cfg.additional_formats,
            vec![ScreenshotFormat::Jpeg, ScreenshotFormat::Webp]
        );
        assert_eq!(
            cfg.effective_formats(),
            vec![
                ScreenshotFormat::Png,
                ScreenshotFormat::Jpeg,
                ScreenshotFormat::Webp
            ]
        );
        let single = ScreenshotConfig {
            multi_format_enabled: false,
            ..cfg
        };
        assert_eq!(single.effective_formats(), vec![ScreenshotFormat::Png]);
    }

    #[test]
    fn preview_and_copy_reject_oversized_files() {
        let dir = tempfile::tempdir().unwrap();
        let meta = dir.path();
        let path = meta.join("shot.png");
        let item = serde_json::json!([{
            "id": "test-shot", "filePath": path, "fileName": "shot.png", "mode": "region",
            "width": 1,"height": 1, "sizeBytes": 1, "format": "png",
            "createdAt": "", "copiedToClipboard": false,"hasThumbnail": false
        }]);
        write_json_owner_only(&screenshot_history_path(meta), &item).unwrap();
        fs::write(&path, b"ok").unwrap();
        assert_eq!(read_screenshot(meta, "test-shot").unwrap().0, b"ok");
        fs::File::create(path)
            .unwrap()
            .set_len(MAX_PREVIEW_BYTES + 1)
            .unwrap();
        assert!(read_screenshot(meta, "test-shot")
            .unwrap_err()
            .contains("25 MiB"));
    }

    #[test]
    fn stale_settings_preserve_hotkeys_and_region() {
        let dir = tempfile::tempdir().unwrap();
        let runtime = ScreenshotRuntime::default();
        let original = update_config(&runtime, dir.path(), |cfg| {
            cfg.hotkeys.region.shortcut = "F9".into();
            cfg.last_region = Some(SavedRegion {
                x: -22,
                y: 1,
                width: 10,
                height: 10,
            });
        })
        .unwrap();
        let saved = save_config_to_meta(
            &runtime,
            dir.path(),
            ScreenshotConfig {
                delay_secs: 3,
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(saved.delay_secs, 3);
        assert_eq!(saved.hotkeys, original.hotkeys);
        assert_eq!(saved.last_region, original.last_region);
    }

    #[test]
    fn legacy_history_modes_load_safely_as_region() {
        let dir = tempfile::tempdir().unwrap();
        let legacy = serde_json::json!([
            {
                "id": "abc-123",
                "filePath": null,
                "fileName": "old.png",
                "mode": "fullscreen",
                "width": 1920,
                "height": 1080,
                "sizeBytes": 123,
                "format": "png",
                "createdAt": "2026-12-23T00:00:00Z",
                "copiedToClipboard": true,
                "hasThumbnail": false
            }
        ]);
        write_json_owner_only(&screenshot_history_path(dir.path()), &legacy).unwrap();
        let loaded = load_history_from_meta(dir.path()).unwrap();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].mode, ScreenshotMode::Region);
    }

    #[test]
    fn pixelate_bgra_averages_blocks_and_preserves_alpha() {
        // 4x4 buffer with distinct 2x2 quadrants
        let mut buf = vec![0u8; 4 * 4 * 4];
        for y in 0..4usize {
            for x in 0..4usize {
                let i = (y * 4 + x) * 4;
                if x < 2 && y < 2 {
                    let v = ((x + y) * 50) as u8;
                    buf[i] = v;
                    buf[i + 1] = v;
                    buf[i + 2] = v;
                    buf[i + 3] = 100;
                } else {
                    buf[i] = 200;
                    buf[i + 1] = 100;
                    buf[i + 2] = 50;
                    buf[i + 3] = 255;
                }
            }
        }
        pixelate_bgra_buffer(&mut buf, 4, (0, 0, 4, 4), 2);
        // Top-left 2x2 values: 0, 50, 50, 100 -> average 50
        assert_eq!(&buf[0..4], &[50, 50, 50, 255]);
        assert_eq!(&buf[4..8], &[50, 50, 50, 255]);
        // Bottom-right stays unchanged
        let br = (3 * 4 + 3) * 4;
        assert_eq!(&buf[br..br + 4], &[200, 100, 50, 255]);
    }

    #[test]
    fn pixelate_respects_canvas_stride_and_prior_masks() {
        let mut buf = [42; 4 * 3 * 4];
        for start in [20, 36] {
            buf[start..start + 8].fill(0);
        }
        pixelate_bgra_buffer(&mut buf, 4, (1, 1, 2, 2), 2);
        for (i, pixel) in buf.as_chunks::<4>().0.iter().enumerate() {
            if [5, 6, 9, 10].contains(&i) {
                assert_eq!(*pixel, [0, 0, 0, 255]);
            } else {
                assert_eq!(*pixel, [42; 4]);
            }
        }
    }

    #[test]
    fn ellipse_and_polygon_masks_erase_outside_pixels() {
        let mut ell = RgbaImage::from_pixel(20, 20, image::Rgba([255, 0, 0, 255]));
        apply_ellipse_mask(&mut ell);
        assert_eq!(ell.get_pixel(0, 0).0, [0; 4]);
        assert_eq!(ell.get_pixel(10, 10)[3], 255);

        let mut poly_img = RgbaImage::from_pixel(20, 20, image::Rgba([0, 255, 0, 255]));
        let tri = vec![(10, 2), (18, 18), (2, 18)];
        apply_polygon_mask(&mut poly_img, &tri);
        assert_eq!(poly_img.get_pixel(0, 0).0, [0; 4]);
        assert_eq!(poly_img.get_pixel(10, 14)[3], 255);
    }

    #[test]
    fn freehand_rejects_empty_paths_but_accepts_crossed_loops() {
        assert!(!polygon_has_pixels(&[(0, 0), (100, 100), (200, 200)], 200));
        assert!(!polygon_has_pixels(
            &[(0, 0), (40, 10), (30, 20), (40, 10)],
            20
        ));
        assert!(polygon_has_pixels(
            &[(0, 0), (20, 20), (20, 0), (0, 20)],
            20
        ));
    }

    #[test]
    fn freehand_mask_handles_concave_shapes_and_incomplete_drags() {
        let mut img = RgbaImage::from_pixel(6, 6, image::Rgba([42; 4]));
        apply_polygon_mask(
            &mut img,
            &[
                (0, 0),
                (6, 0),
                (6, 6),
                (4, 6),
                (4, 2),
                (2, 2),
                (2, 6),
                (0, 6),
            ],
        );
        for (x, y, pixel) in img.enumerate_pixels() {
            let excluded = y >= 2 && (2..4).contains(&x);
            assert_eq!(pixel.0, if excluded { [0; 4] } else { [42; 4] });
        }
        apply_polygon_mask(&mut img, &[(0, 0), (6, 6)]);
        assert!(img.as_raw().iter().all(|&b| b == 0));
    }

    #[test]
    fn dim_bgra_rect_dims_only_requested_region() {
        let mut src = vec![200u8; 4 * 4 * 4];
        let mut dst = vec![200u8; 4 * 4 * 4];
        src[0..4].copy_from_slice(&[200, 100, 50, 255]);
        dim_bgra_rect_into(&src, &mut dst, 4, 4, (0, 0, 2, 2));
        // Inside dimmed rect
        assert_eq!(&dst[0..4], &[100, 50, 25, 255]);
        // Outside dimmed rect remains untouched
        let outside = (3 * 4 + 3) * 4;
        assert_eq!(&dst[outside..outside + 4], &[200, 200, 200, 200]);
    }

    #[test]
    fn rasterize_highlighter_mask_covers_segment_without_corners() {
        let mask = rasterize_highlighter_mask(0, 0, 20, 20, 3, &[(2, 10), (17, 10)]);
        assert_eq!(mask[10 * 20 + 10], 1);
        assert_eq!(mask[10 * 20 + 2], 1);
        assert_eq!(mask[10 * 20 + 17], 1);
        assert_eq!(mask[0], 0);
        assert_eq!(mask[19 * 20 + 19], 0);
    }
}
