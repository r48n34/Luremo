use crate::app_icons::is_unc_or_device_path;
use crate::hotkeys::HotkeyStatus;
use crate::AppState;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::{DateTime, Local, Utc};
use image::codecs::bmp::BmpEncoder;
use image::codecs::gif::GifEncoder;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{
    CompressionType as PngCompressionType, FilterType as PngFilterType, PngEncoder,
};
use image::codecs::tiff::TiffEncoder;
use image::codecs::webp::WebPEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, ExtendedColorType, Frame, ImageEncoder, Rgb, RgbImage, RgbaImage};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

mod history;
pub mod pin;
#[cfg_attr(not(windows), allow(dead_code))]
mod render;
pub mod toast;
#[cfg(windows)]
mod win_clipboard;
#[cfg_attr(not(windows), allow(dead_code))]
mod win_snap;
use history::{load_history_from_meta, load_history_raw_from_meta};

pub const CAPTURED_EVENT: &str = "screenshot-captured";

pub const HOTKEY_REGION: &str = "screenshot.region";
pub const HOTKEY_LAST_REGION: &str = "screenshot.lastRegion";
pub const HOTKEY_RECORD_REGION: &str = "screenshot.recordRegion";

pub const ALL_SCREENSHOT_HOTKEYS: &[&str] =
    &[HOTKEY_REGION, HOTKEY_LAST_REGION, HOTKEY_RECORD_REGION];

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

fn default_preview_popup_duration_secs() -> u32 {
    5
}

fn default_filename_pattern() -> String {
    "screenshot_%y-%mo-%d_%h-%mi-%s".to_string()
}

fn default_beautify_preset_id() -> String {
    "ocean".to_string()
}

fn default_beautify_padding() -> u32 {
    48
}

fn default_beautify_radius() -> u32 {
    14
}

fn default_beautify_bg() -> String {
    "#2563eb".to_string()
}

fn default_beautify_gradient_end() -> Option<String> {
    Some("#7c3aed".to_string())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotBeautifyConfig {
    #[serde(default = "default_beautify_preset_id")]
    pub preset_id: String,
    #[serde(default = "default_beautify_padding")]
    pub padding: u32,
    #[serde(default = "default_beautify_radius")]
    pub radius: u32,
    #[serde(default = "default_true")]
    pub shadow: bool,
    #[serde(default = "default_beautify_bg")]
    pub background: String,
    #[serde(default = "default_beautify_gradient_end")]
    pub gradient_end: Option<String>,
}

impl Default for ScreenshotBeautifyConfig {
    fn default() -> Self {
        Self {
            preset_id: default_beautify_preset_id(),
            padding: default_beautify_padding(),
            radius: default_beautify_radius(),
            shadow: true,
            background: default_beautify_bg(),
            gradient_end: default_beautify_gradient_end(),
        }
    }
}

impl ScreenshotBeautifyConfig {
    pub fn normalized(mut self) -> Self {
        self.padding = self.padding.min(400);
        self.radius = self.radius.min(128);
        let preset = self.preset_id.trim();
        self.preset_id = if preset.is_empty() {
            default_beautify_preset_id()
        } else {
            preset.chars().take(32).collect()
        };
        let bg = self.background.trim();
        self.background = if bg.is_empty() {
            default_beautify_bg()
        } else {
            bg.chars().take(16).collect()
        };
        self.gradient_end = self
            .gradient_end
            .map(|s| s.trim().chars().take(16).collect::<String>())
            .filter(|s| !s.is_empty());
        self
    }

    pub fn to_frame_options(&self) -> crate::image_editor::EditorFrameOptions {
        crate::image_editor::EditorFrameOptions {
            enabled: true,
            padding: self.padding,
            radius: self.radius,
            shadow: self.shadow,
            background: self.background.clone(),
            gradient_end: self.gradient_end.clone(),
        }
    }
}

pub(crate) fn beautify_rgba(
    img: RgbaImage,
    cfg: &ScreenshotBeautifyConfig,
) -> Result<RgbaImage, String> {
    let (w, h) = img.dimensions();
    let max_edge = crate::image_editor::MAX_EDITOR_EDGE;
    if w > max_edge || h > max_edge {
        return Err("Screenshot exceeds maximum beautify dimensions.".to_string());
    }
    let norm = cfg.clone().normalized();
    let max_pad_w = max_edge.saturating_sub(w) / 2;
    let max_pad_h = max_edge.saturating_sub(h) / 2;
    let safe_pad = norm.padding.min(max_pad_w).min(max_pad_h);
    let mut frame_opts = norm.to_frame_options();
    frame_opts.padding = safe_pad;
    Ok(crate::image_editor::apply_frame(img, &frame_opts))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum PngCompression {
    #[default]
    Fast,
    Balanced,
    Best,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OverlayAction {
    Default,
    CopyOnly,
    PinToScreen,
    OpenInEditor,
    ScanQr,
}

fn default_hotkey_region() -> HotkeyBinding {
    HotkeyBinding {
        enabled: true,
        shortcut: "CmdOrCtrl+Alt+S".to_string(),
    }
}

fn default_hotkey_record_region() -> HotkeyBinding {
    HotkeyBinding {
        enabled: true,
        shortcut: "CmdOrCtrl+Alt+R".to_string(),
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
    #[serde(default = "default_hotkey_record_region")]
    pub record_region: HotkeyBinding,
}

impl Default for ScreenshotHotkeys {
    fn default() -> Self {
        Self {
            region: default_hotkey_region(),
            last_region: HotkeyBinding::default(),
            record_region: default_hotkey_record_region(),
        }
    }
}

impl ScreenshotHotkeys {
    pub fn binding(&self, action_id: &str) -> Option<&HotkeyBinding> {
        match action_id {
            HOTKEY_REGION => Some(&self.region),
            HOTKEY_LAST_REGION => Some(&self.last_region),
            HOTKEY_RECORD_REGION => Some(&self.record_region),
            _ => None,
        }
    }

    pub fn binding_mut(&mut self, action_id: &str) -> Option<&mut HotkeyBinding> {
        match action_id {
            HOTKEY_REGION => Some(&mut self.region),
            HOTKEY_LAST_REGION => Some(&mut self.last_region),
            HOTKEY_RECORD_REGION => Some(&mut self.record_region),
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
    #[serde(default = "default_true")]
    pub region_window_snap: bool,
    #[serde(default = "default_true")]
    pub region_confirm_selection: bool,
    // Post-capture UX
    #[serde(default = "default_true")]
    pub show_preview_popup: bool,
    #[serde(default = "default_preview_popup_duration_secs")]
    pub preview_popup_duration_secs: u32,
    #[serde(default)]
    pub open_in_editor_after_capture: bool,
    // Destinations & naming
    #[serde(default)]
    pub save_dir: Option<String>,
    #[serde(default)]
    pub subfolder_pattern: SubfolderPattern,
    #[serde(default = "default_filename_pattern")]
    pub filename_pattern: String,
    #[serde(default)]
    pub format: ScreenshotFormat,
    #[serde(default)]
    pub png_compression: PngCompression,
    #[serde(default = "default_jpeg_quality")]
    pub jpeg_quality: u8,
    #[serde(default)]
    pub multi_format_enabled: bool,
    #[serde(default)]
    pub additional_formats: Vec<ScreenshotFormat>,
    #[serde(default)]
    pub duplicate_action: DuplicateAction,
    // Beautify preset for one-click copy
    #[serde(default)]
    pub beautify: ScreenshotBeautifyConfig,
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
            region_window_snap: true,
            region_confirm_selection: true,
            show_preview_popup: true,
            preview_popup_duration_secs: default_preview_popup_duration_secs(),
            open_in_editor_after_capture: false,
            save_dir: None,
            subfolder_pattern: SubfolderPattern::YearMonth,
            filename_pattern: default_filename_pattern(),
            format: ScreenshotFormat::Png,
            png_compression: PngCompression::Fast,
            jpeg_quality: default_jpeg_quality(),
            multi_format_enabled: false,
            additional_formats: Vec::new(),
            duplicate_action: DuplicateAction::AppendNumber,
            beautify: ScreenshotBeautifyConfig::default(),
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
        self.preview_popup_duration_secs = self.preview_popup_duration_secs.min(15);
        self.jpeg_quality = self.jpeg_quality.clamp(10, 100);
        self.additional_formats =
            normalized_additional_formats(self.format, self.additional_formats);
        self.beautify = self.beautify.normalized();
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
    #[serde(default)]
    pub pinned: bool,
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
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub qr_codes: Vec<crate::qr_tools::QrDecodedItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumbnail_data_url: Option<String>,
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

fn write_bytes_atomic_opts(
    path: &Path,
    bytes: &[u8],
    create_only: bool,
    sync_disk: bool,
) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("Invalid destination path: {}", path.display()))?;
    fs::create_dir_all(parent).map_err(|e| format!("Could not create folder: {e}"))?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|e| format!("Could not create temp file: {e}"))?;
    tmp.write_all(bytes)
        .map_err(|e| format!("Could not write file: {e}"))?;
    if sync_disk {
        tmp.as_file()
            .sync_all()
            .map_err(|e| format!("Could not flush file: {e}"))?;
    }
    if create_only {
        tmp.persist_noclobber(path)
            .map_err(|e| format!("Could not save file: {}", e.error))?;
    } else {
        replace_file(tmp, path).map_err(|e| format!("Could not save file: {e}"))?;
    }
    Ok(())
}

fn write_bytes_atomic(path: &Path, bytes: &[u8], create_only: bool) -> Result<(), String> {
    write_bytes_atomic_opts(path, bytes, create_only, true)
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

pub(crate) fn load_config(app: &AppHandle) -> Result<ScreenshotConfig, String> {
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

pub(crate) fn resolve_base_save_dir(
    app: &AppHandle,
    config: &ScreenshotConfig,
) -> Result<PathBuf, String> {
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
    png_compression: PngCompression,
) -> Result<Vec<u8>, String> {
    let (w, h) = img.dimensions();
    let mut out = Vec::new();
    match format {
        ScreenshotFormat::Png => {
            let (comp, filter) = match png_compression {
                PngCompression::Fast => (PngCompressionType::Fast, PngFilterType::Sub),
                PngCompression::Balanced => (PngCompressionType::Default, PngFilterType::Adaptive),
                PngCompression::Best => (PngCompressionType::Best, PngFilterType::Adaptive),
            };
            PngEncoder::new_with_quality(&mut out, comp, filter)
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

fn resize_thumbnail_rgba_simd(img: &RgbaImage, tw: u32, th: u32) -> RgbaImage {
    use fast_image_resize::images::{Image as FirImage, ImageRef as FirImageRef};
    use fast_image_resize::{
        FilterType as FirFilterType, PixelType, ResizeAlg, ResizeOptions, Resizer,
    };
    let (w, h) = img.dimensions();
    if let Ok(src) = FirImageRef::new(w, h, img.as_raw(), PixelType::U8x4) {
        let mut dst = FirImage::new(tw, th, PixelType::U8x4);
        let mut resizer = Resizer::new();
        let options = ResizeOptions::new()
            .resize_alg(ResizeAlg::Convolution(FirFilterType::Bilinear))
            .use_alpha(false);
        if resizer.resize(&src, &mut dst, &options).is_ok() {
            if let Some(out) = RgbaImage::from_raw(tw, th, dst.into_vec()) {
                return out;
            }
        }
    }
    image::imageops::resize(img, tw, th, FilterType::Triangle)
}

fn write_thumbnail(
    meta_dir: &Path,
    id: &str,
    img: &RgbaImage,
) -> Result<(bool, Option<String>), String> {
    let (w, h) = img.dimensions();
    let resized;
    let thumb = if w > THUMB_MAX_WIDTH || h > THUMB_MAX_HEIGHT {
        let scale = (THUMB_MAX_WIDTH as f64 / w as f64).min(THUMB_MAX_HEIGHT as f64 / h as f64);
        let tw = ((w as f64 * scale).round() as u32).max(1);
        let th = ((h as f64 * scale).round() as u32).max(1);
        resized = resize_thumbnail_rgba_simd(img, tw, th);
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
    // Thumbnails are replaceable cache files; skip fsync for faster capture completion.
    write_bytes_atomic_opts(&screenshot_thumb_path(meta_dir, id), &out, false, false)?;
    let data_url = format!("data:image/jpeg;base64,{}", BASE64.encode(&out));
    Ok((true, Some(data_url)))
}

fn copy_rgba_to_clipboard(_app: &AppHandle, img: &RgbaImage) -> Result<(), String> {
    #[cfg(windows)]
    {
        win_clipboard::copy_image(_app, img)
    }
    #[cfg(not(any(windows, target_os = "android", target_os = "ios")))]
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
        let body = if let Some(first_qr) = result.qr_codes.first() {
            let preview: String = first_qr.text.chars().take(80).collect();
            let suffix = if first_qr.text.chars().count() > 80 {
                "…"
            } else {
                ""
            };
            format!("QR copied: {preview}{suffix}")
        } else if item.copied_to_clipboard && item.file_path.is_some() {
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
    action: OverlayAction,
    screen_origin: Option<(i32, i32)>,
    mut warnings: Vec<String>,
) -> Result<ScreenshotCaptureResult, String> {
    let runtime = app.state::<ScreenshotRuntime>();
    let meta_dir = app.state::<AppState>().storage.meta_dir();
    let app_data_dir = app.state::<AppState>().storage.app_data_dir().to_path_buf();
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

    let effective_save_to_file = match action {
        OverlayAction::CopyOnly => false,
        _ => config.save_to_file,
    };
    let effective_copy_image = match action {
        OverlayAction::CopyOnly => true,
        OverlayAction::ScanQr => false,
        _ => config.copy_image_to_clipboard,
    };
    let target_formats = config.effective_formats();
    let jpeg_quality = config.jpeg_quality;
    let png_compression = config.png_compression;
    let scan_qr = action == OverlayAction::ScanQr;

    // Parallel finalize: clipboard copy starts immediately alongside encoding, SIMD thumbnail, and optional QR decode.
    let img_ref = &img;
    let formats_ref = &target_formats;
    let meta_ref = &meta_dir;
    let id_ref = id.as_str();
    let (clip_res, encoded_res, thumb_res, qr_codes) = std::thread::scope(|s| {
        let clip_handle = if effective_copy_image {
            Some(s.spawn(move || copy_rgba_to_clipboard(app, img_ref)))
        } else {
            None
        };

        let encode_handle = if effective_save_to_file {
            Some(s.spawn(move || {
                if formats_ref.len() > 1 {
                    let per_fmt: Vec<_> = std::thread::scope(|inner| {
                        let handles: Vec<_> = formats_ref
                            .iter()
                            .copied()
                            .map(|fmt| {
                                inner.spawn(move || {
                                    (
                                        fmt,
                                        encode_image(img_ref, fmt, jpeg_quality, png_compression),
                                    )
                                })
                            })
                            .collect();
                        handles.into_iter().map(|h| h.join().unwrap()).collect()
                    });
                    per_fmt
                } else {
                    formats_ref
                        .iter()
                        .copied()
                        .map(|fmt| {
                            (
                                fmt,
                                encode_image(img_ref, fmt, jpeg_quality, png_compression),
                            )
                        })
                        .collect()
                }
            }))
        } else {
            None
        };

        let thumb_handle = s.spawn(move || write_thumbnail(meta_ref, id_ref, img_ref));

        let qr_handle = if scan_qr {
            Some(s.spawn(move || {
                let dyn_img = DynamicImage::ImageRgba8(img_ref.clone());
                crate::qr_tools::decode_qr_from_dynamic_image(&dyn_img)
            }))
        } else {
            None
        };

        let clip_res = clip_handle.map(|h| {
            h.join()
                .unwrap_or_else(|_| Err("Clipboard task panicked.".into()))
        });
        let encoded_res = encode_handle.map(|h| h.join().unwrap_or_default());
        let thumb_res = thumb_handle
            .join()
            .unwrap_or_else(|_| Err("Thumbnail task panicked.".into()));
        let qr_codes = qr_handle.and_then(|h| h.join().ok()).unwrap_or_default();

        (clip_res, encoded_res, thumb_res, qr_codes)
    });

    let saved_files = if let Some(encoded_list) = encoded_res {
        let mut encoded_files: Vec<(ScreenshotFormat, Vec<u8>)> =
            Vec::with_capacity(encoded_list.len());
        let mut encode_errors = Vec::new();
        for (fmt, res) in encoded_list {
            match res {
                Ok(bytes) => encoded_files.push((fmt, bytes)),
                Err(err) => encode_errors.push(format!("{}: {err}", fmt.label())),
            }
        }
        if encoded_files.is_empty() {
            warnings.push(format!(
                "Screenshot was not saved: {}",
                encode_errors.join("; ")
            ));
            Vec::new()
        } else {
            let persist_result =
                (|| -> Result<Vec<(ScreenshotFormat, String, String, u64)>, String> {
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
                        .map(|(fmt, path, name, size)| {
                            (fmt, path.to_string_lossy().to_string(), name, size)
                        })
                        .collect())
                })();
            match persist_result {
                Ok(result) => {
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

    let (has_thumbnail, thumb_data_url) = match thumb_res {
        Ok(pair) => pair,
        Err(err) => {
            warnings.push(err);
            (false, None)
        }
    };

    let mut copied_to_clipboard = false;
    if scan_qr {
        if let Some(first_qr) = qr_codes.first() {
            match copy_text_to_clipboard(&first_qr.text) {
                Ok(()) => copied_to_clipboard = true,
                Err(err) => warnings.push(err),
            }
        } else {
            warnings.push("No QR code found in the selected region.".to_string());
        }
    } else if let Some(res) = clip_res {
        match res {
            Ok(()) => copied_to_clipboard = true,
            Err(err) => warnings.push(err),
        }
        if copied_to_clipboard
            && action != OverlayAction::CopyOnly
            && config.copy_file_path_to_clipboard
            && saved_path.is_some()
        {
            warnings.push(
                "Both image and file path copy were enabled; image was kept on the clipboard."
                    .to_string(),
            );
        }
    }
    if !scan_qr
        && !copied_to_clipboard
        && action != OverlayAction::CopyOnly
        && config.copy_file_path_to_clipboard
    {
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
        id: id.clone(),
        file_exists: saved_path.is_some(),
        file_path: saved_path.clone(),
        file_name: file_name.clone(),
        mode,
        width,
        height,
        size_bytes,
        format: primary_format,
        created_at: now_utc,
        copied_to_clipboard,
        has_thumbnail,
        pinned: false,
        extra_files,
    };

    let removed_ids = history::record_capture(&runtime, &meta_dir, &item).map_err(|err| {
        let _ = fs::remove_file(screenshot_thumb_path(&meta_dir, &item.id));
        format!("Could not update screenshot history: {err}")
    })?;

    let open_editor = action == OverlayAction::OpenInEditor
        || (action == OverlayAction::Default && config.open_in_editor_after_capture);
    if action == OverlayAction::PinToScreen {
        if let Err(err) = pin::open_pinned_window_from_rgba(
            app,
            &img,
            file_name,
            Some(id),
            saved_path.clone(),
            screen_origin,
        ) {
            warnings.push(err);
        }
    } else if open_editor {
        let editor_path = match saved_path {
            Some(p) => Ok(p),
            None => encode_image(&img, ScreenshotFormat::Png, 90, PngCompression::Fast).and_then(
                |png| {
                    let temp = app_data_dir
                        .join("temp-editor")
                        .join(format!("shot-{id}.png"));
                    write_bytes_atomic(&temp, &png, false)?;
                    Ok(temp.to_string_lossy().to_string())
                },
            ),
        };
        match editor_path {
            Ok(path) => {
                let _ = crate::pill::focus_main_window(app, None);
                let _ = app.emit("screenshot-open-editor", &path);
            }
            Err(err) => warnings.push(format!("Could not open in editor: {err}")),
        }
    }

    let result = ScreenshotCaptureResult {
        item: item.clone(),
        removed_ids,
        last_region: config.last_region.clone(),
        qr_codes: qr_codes.clone(),
        thumbnail_data_url: thumb_data_url.clone(),
        warning: if warnings.is_empty() {
            None
        } else {
            Some(warnings.join(" "))
        },
    };

    if action != OverlayAction::PinToScreen && !open_editor {
        if config.show_preview_popup {
            toast::show_capture_toast(
                app,
                toast::ScreenshotToastPayload {
                    seq: 0,
                    item,
                    thumbnail_data_url: thumb_data_url,
                    qr_codes,
                    warning: result.warning.clone(),
                    duration_ms: config.preview_popup_duration_secs.saturating_mul(1000),
                },
            );
        } else if config.show_notification {
            send_capture_notification(app, &result);
        }
    }

    let _ = app.emit(CAPTURED_EVENT, &result);
    Ok(result)
}

/// Pixelate a rectangle in the current canvas, preserving earlier redactions.
#[cfg(test)]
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
#[cfg_attr(not(windows), allow(dead_code))]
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

#[cfg_attr(not(windows), allow(dead_code))]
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
#[cfg_attr(not(windows), allow(dead_code))]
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
#[cfg_attr(not(windows), allow(dead_code))]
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

/// Dim tightly-packed 32-bit BGRA pixels in place by 50% using word-level bit masking.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn dim_bgra_rect_in_place(
    buf: &mut [u8],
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
    if buf.len() < y_end * row_bytes {
        return;
    }
    for y in ry..y_end {
        let start = y * row_bytes + rx * 4;
        let end = y * row_bytes + x_end * 4;
        let (pixels, _) = buf[start..end].as_chunks_mut::<4>();
        for p in pixels.iter_mut() {
            let px = u32::from_ne_bytes(*p);
            let dimmed = ((px >> 1) & 0x007F_7F7F) | 0xFF00_0000;
            *p = dimmed.to_ne_bytes();
        }
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum ConfirmExitBtn {
    Stay,
    Leave,
}

#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct ConfirmExitLayout {
    card: (i32, i32, i32, i32),
    icon_box: (i32, i32, i32, i32),
    stay_btn: (i32, i32, i32, i32),
    leave_btn: (i32, i32, i32, i32),
}

#[cfg_attr(not(windows), allow(dead_code))]
fn should_prompt_exit_confirmation(annotation_count: usize) -> bool {
    annotation_count > 0
}

#[cfg_attr(not(windows), allow(dead_code))]
fn confirm_exit_message(annotation_count: usize) -> String {
    if annotation_count == 1 {
        "You have 1 item in this capture region. Leaving now will discard it.".to_string()
    } else {
        format!(
            "You have {annotation_count} items in this capture region. Leaving now will discard them."
        )
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
fn compute_confirm_exit_layout(monitor: (i32, i32, i32, i32), scale: f32) -> ConfirmExitLayout {
    let sc = |px: i32| (px as f32 * scale).round().max(1.0) as i32;
    let (ml, mt, mr, mb) = monitor;
    let mon_w = (mr - ml).max(1);
    let mon_h = (mb - mt).max(1);

    let card_w = sc(384).min((mon_w - sc(24)).max(1)).min(mon_w);
    let card_h = sc(158).min((mon_h - sc(24)).max(1)).min(mon_h);
    let left = ml + (mon_w - card_w) / 2;
    let top = mt + (mon_h - card_h) / 2;
    let right = left + card_w;
    let bottom = top + card_h;

    let pad_x = sc(20).min((card_w / 10).max(4));
    let pad_top = sc(20).min((card_h / 8).max(4));
    let pad_bottom = sc(18).min((card_h / 8).max(4));

    let icon_sz = sc(34).min((card_h / 3).max(16));
    let icon_box = (
        left + pad_x,
        top + pad_top,
        left + pad_x + icon_sz,
        top + pad_top + icon_sz,
    );

    let btn_h = sc(30).min((card_h / 3).max(20));
    let gap = sc(8).min((card_w / 24).max(4));
    let avail_btns_w = (card_w - pad_x * 2 - gap).max(2);
    let raw_leave_w = sc(122);
    let raw_stay_w = sc(102);
    let (stay_w, leave_w) = if raw_stay_w + raw_leave_w <= avail_btns_w {
        (raw_stay_w, raw_leave_w)
    } else {
        let leave_w = (avail_btns_w * 54 / 100).max(1);
        let stay_w = (avail_btns_w - leave_w).max(1);
        (stay_w, leave_w)
    };

    let btn_bottom = bottom - pad_bottom;
    let btn_top = btn_bottom - btn_h;
    let leave_right = right - pad_x;
    let leave_left = leave_right - leave_w;
    let stay_right = leave_left - gap;
    let stay_left = stay_right - stay_w;

    ConfirmExitLayout {
        card: (left, top, right, bottom),
        icon_box,
        stay_btn: (stay_left, btn_top, stay_right, btn_bottom),
        leave_btn: (leave_left, btn_top, leave_right, btn_bottom),
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
fn rect_contains(r: (i32, i32, i32, i32), px: i32, py: i32) -> bool {
    px >= r.0 && px < r.2 && py >= r.1 && py < r.3
}

#[cfg_attr(not(windows), allow(dead_code))]
fn confirm_exit_hit_test(layout: &ConfirmExitLayout, px: i32, py: i32) -> Option<ConfirmExitBtn> {
    if rect_contains(layout.stay_btn, px, py) {
        Some(ConfirmExitBtn::Stay)
    } else if rect_contains(layout.leave_btn, px, py) {
        Some(ConfirmExitBtn::Leave)
    } else {
        None
    }
}

/// Dim a full tightly-packed 32-bit BGRA buffer in parallel across up to 4 horizontal bands.
#[cfg(any(target_os = "windows", test))]
pub fn dim_bgra_full_parallel(src: &[u8], dst: &mut [u8], full_w: usize, full_h: usize) {
    let row_bytes = full_w * 4;
    let total_bytes = row_bytes.saturating_mul(full_h);
    if row_bytes == 0 || full_h == 0 || src.len() < total_bytes || dst.len() < total_bytes {
        return;
    }
    if full_w.saturating_mul(full_h) <= 1_000_000 {
        dim_bgra_rect_into(src, dst, full_w, full_h, (0, 0, full_w, full_h));
        return;
    }
    let bands = 4.min(full_h);
    let rows_per_band = full_h.div_ceil(bands);
    let chunk_bytes = rows_per_band * row_bytes;
    std::thread::scope(|s| {
        for (src_band, dst_band) in src[..total_bytes]
            .chunks(chunk_bytes)
            .zip(dst[..total_bytes].chunks_mut(chunk_bytes))
        {
            s.spawn(move || {
                let (src_px, _) = src_band.as_chunks::<4>();
                let (dst_px, _) = dst_band.as_chunks_mut::<4>();
                for (sp, dp) in src_px.iter().zip(dst_px.iter_mut()) {
                    let px = u32::from_ne_bytes(*sp);
                    let dimmed = ((px >> 1) & 0x007F_7F7F) | 0xFF00_0000;
                    *dp = dimmed.to_ne_bytes();
                }
            });
        }
    });
}

#[cfg(test)]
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
#[cfg(test)]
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
pub(crate) mod platform {
    use super::render::{self, BgraSurface, ShadowStyle};
    use super::win_snap::{enumerate_snap_windows, hit_test_snap_window, SnapWindow};
    use super::{
        apply_ellipse_mask, apply_polygon_mask, compute_confirm_exit_layout, confirm_exit_hit_test,
        confirm_exit_message, dim_bgra_full_parallel, dim_bgra_rect_in_place, dim_bgra_rect_into,
        polygon_has_pixels, rect_contains, should_prompt_exit_confirmation, ConfirmExitBtn,
        ConfirmExitLayout, OverlayAction, SavedRegion, ScreenshotConfig,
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
        CreatePolygonRgn, DeleteDC, DeleteObject, DrawTextW, EndPaint, GdiFlush, GetDC,
        GetDeviceCaps, GetMonitorInfoW, GetTextExtentPoint32W, IntersectClipRect, InvalidateRect,
        MonitorFromPoint, ReleaseDC, RestoreDC, SaveDC, SelectClipRgn, SelectObject, SetBkMode,
        SetTextColor, StretchBlt, ALTERNATE, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT,
        CLEARTYPE_QUALITY, CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, DEFAULT_PITCH, DIB_RGB_COLORS,
        DT_CENTER, DT_LEFT, DT_NOPREFIX, DT_SINGLELINE, DT_VCENTER, DT_WORDBREAK, FF_SWISS,
        FW_BOLD, FW_SEMIBOLD, HBITMAP, HDC, HFONT, HGDIOBJ, LOGPIXELSX, MONITORINFO,
        MONITOR_DEFAULTTONEAREST, OUT_DEFAULT_PRECIS, PAINTSTRUCT, SRCCOPY, TRANSPARENT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, DrawIconEx,
        GetCursorInfo, GetCursorPos, GetIconInfo, GetMessageW, GetSystemMetrics, GetWindowLongPtrW,
        LoadCursorW, PostMessageW, PostQuitMessage, RegisterClassExW, SetCursor,
        SetForegroundWindow, SetWindowLongPtrW, ShowWindow, TranslateMessage, UnregisterClassW,
        CS_DBLCLKS, CURSORINFO, CURSOR_SHOWING, DI_NORMAL, GWLP_USERDATA, HCURSOR, ICONINFO,
        IDC_ARROW, IDC_CROSS, IDC_SIZEALL, IDC_SIZENESW, IDC_SIZENS, IDC_SIZENWSE, IDC_SIZEWE, MSG,
        SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SW_SHOW,
        WM_CLOSE, WM_CREATE, WM_DESTROY, WM_ERASEBKGND, WM_KEYDOWN, WM_KEYUP, WM_LBUTTONDBLCLK,
        WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE, WM_NCDESTROY, WM_PAINT, WM_RBUTTONDOWN,
        WM_RBUTTONUP, WM_SETCURSOR, WNDCLASSEXW, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
    };

    const VK_TAB_CODE: u16 = 0x09;
    const VK_ESCAPE_CODE: u16 = 0x1B;
    const VK_RETURN_CODE: u16 = 0x0D;
    const VK_SPACE_CODE: u16 = 0x20;
    const VK_DELETE_CODE: u16 = 0x2E;
    const VK_SHIFT_CODE: i32 = 0x10;
    const VK_CONTROL_CODE: i32 = 0x11;
    const VK_MENU_CODE: i32 = 0x12; // Alt
    const VK_LEFT_CODE: u16 = 0x25;
    const VK_UP_CODE: u16 = 0x26;
    const VK_RIGHT_CODE: u16 = 0x27;
    const VK_DOWN_CODE: u16 = 0x28;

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

    fn annotation_bounds(
        ann: &Annotation,
        vw: i32,
        vh: i32,
        scale: f32,
    ) -> Option<(i32, i32, i32, i32)> {
        let sh_pad = scale_px(10, scale);
        let (mut min_x, mut min_y, mut max_x, mut max_y) = match ann {
            Annotation::Pen { points, width, .. } => {
                if points.is_empty() {
                    return None;
                }
                let pad = (*width).max(2) + sh_pad;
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
                let r = (*width * 2).max(8) + scale_px(4, scale);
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
                let pad = (*width).max(2) + sh_pad;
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
                let pad = ((*width as f32 * 4.2).max(16.0 * scale).ceil() as i32) + sh_pad;
                (
                    (*x0).min(*x1) - pad,
                    (*y0).min(*y1) - pad,
                    (*x0).max(*x1) + pad,
                    (*y0).max(*y1) + pad,
                )
            }
            Annotation::SolidMask { x0, y0, x1, y1, .. }
            | Annotation::Pixelate { x0, y0, x1, y1, .. } => (
                (*x0).min(*x1) - 2,
                (*y0).min(*y1) - 2,
                (*x0).max(*x1) + 2,
                (*y0).max(*y1) + 2,
            ),
            Annotation::Step { x, y, number, .. } => {
                let (hx, hy) = render::step_badge_metrics(*number, scale);
                let pad_x = hx.ceil() as i32 + sh_pad + 4;
                let pad_y = hy.ceil() as i32 + sh_pad + 4;
                (x - pad_x, y - pad_y, x + pad_x, y + pad_y)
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

    struct RenderCtx {
        dc: HDC,
        dst_bits: *mut u8,
        vw: i32,
        vh: i32,
        step_font: HFONT,
        scale: f32,
    }

    unsafe fn render_annotation(ctx: &RenderCtx, ann: &Annotation) {
        let RenderCtx {
            dc,
            dst_bits,
            vw,
            vh,
            step_font,
            scale,
        } = *ctx;
        if dst_bits.is_null() || vw <= 0 || vh <= 0 {
            return;
        }
        let _ = GdiFlush();
        let byte_len = vw as usize * vh as usize * 4;
        let slice = std::slice::from_raw_parts_mut(dst_bits, byte_len);
        let mut surf = BgraSurface::new(slice, vw as usize, vh as usize);
        let stroke_shadow = ShadowStyle::stroke(scale);

        match ann {
            Annotation::Pen {
                color,
                width,
                points,
            } => {
                if points.is_empty() {
                    return;
                }
                let smoothed = render::smooth_polyline(points, false);
                let r = ((*width as f32) * 0.5 * scale.sqrt()).max(1.0);
                render::draw_aa_polyline(
                    &mut surf,
                    &smoothed,
                    r,
                    *color,
                    1.0,
                    stroke_shadow,
                    false,
                );
            }
            Annotation::Highlighter {
                color,
                width,
                points,
            } => {
                if points.is_empty() {
                    return;
                }
                let smoothed = render::smooth_polyline(points, false);
                let r = ((*width * 2).max(8) as f32) * scale.sqrt();
                render::draw_aa_polyline(
                    &mut surf,
                    &smoothed,
                    r,
                    *color,
                    0.44,
                    ShadowStyle::NONE,
                    true,
                );
            }
            Annotation::Line {
                color,
                width,
                x0,
                y0,
                x1,
                y1,
            } => {
                let r = ((*width as f32) * 0.5 * scale.sqrt()).max(1.0);
                render::draw_aa_capsule(
                    &mut surf,
                    *x0 as f32,
                    *y0 as f32,
                    *x1 as f32,
                    *y1 as f32,
                    r,
                    *color,
                    1.0,
                    stroke_shadow,
                );
            }
            Annotation::Arrow {
                color,
                width,
                x0,
                y0,
                x1,
                y1,
            } => {
                let w = (*width as f32 * scale.sqrt()).max(2.0);
                render::draw_aa_arrow(
                    &mut surf,
                    *x0 as f32,
                    *y0 as f32,
                    *x1 as f32,
                    *y1 as f32,
                    w,
                    scale,
                    *color,
                    1.0,
                    stroke_shadow,
                );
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
                if rw > 0 && rh > 0 {
                    let radius = render::rect_outline_radius(rw as f32, rh as f32, scale);
                    let sw = (*width as f32 * scale.sqrt()).max(1.5);
                    render::draw_aa_rounded_rect_stroke(
                        &mut surf,
                        lx as f32,
                        ly as f32,
                        (lx + rw) as f32,
                        (ly + rh) as f32,
                        radius,
                        sw,
                        *color,
                        1.0,
                        stroke_shadow,
                    );
                }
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
                if rw > 0 && rh > 0 {
                    let sw = (*width as f32 * scale.sqrt()).max(1.5);
                    render::draw_aa_ellipse_stroke(
                        &mut surf,
                        lx as f32,
                        ly as f32,
                        (lx + rw) as f32,
                        (ly + rh) as f32,
                        sw,
                        *color,
                        1.0,
                        stroke_shadow,
                    );
                }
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
                    let radius = render::mask_corner_radius(rw as f32, rh as f32, scale);
                    render::draw_aa_rounded_rect_card(
                        &mut surf,
                        lx as f32,
                        ly as f32,
                        (lx + rw) as f32,
                        (ly + rh) as f32,
                        radius,
                        *color,
                        1.0,
                        None,
                        ShadowStyle::NONE,
                    );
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
                let cw = ((lx + rw).clamp(0, vw) - cx).max(0) as usize;
                let ch = ((ly + rh).clamp(0, vh) - cy).max(0) as usize;
                if cw > 0 && ch > 0 {
                    let radius = render::mask_corner_radius(cw as f32, ch as f32, scale);
                    render::pixelate_bgra_rounded(
                        &mut surf,
                        (cx as usize, cy as usize, cw, ch),
                        *block,
                        radius,
                    );
                }
            }
            Annotation::Step {
                color,
                number,
                x,
                y,
            } => {
                let (bl, bt, br, bb) = render::draw_aa_step_badge(
                    &mut surf, *x as f32, *y as f32, *number, *color, scale,
                );

                let lum = color.0 as u32 * 299 + color.1 as u32 * 587 + color.2 as u32 * 114;
                let text_color = if lum > 155_000 {
                    rgb(20, 20, 24)
                } else {
                    rgb(255, 255, 255)
                };
                let prev_font = SelectObject(dc, HGDIOBJ(step_font.0));
                SetBkMode(dc, TRANSPARENT);
                SetTextColor(dc, text_color);
                let mut wide: Vec<u16> = number.to_string().encode_utf16().collect();
                let mut tr = RECT {
                    left: bl,
                    top: bt - scale_px(1, scale),
                    right: br,
                    bottom: bb,
                };
                let _ = DrawTextW(
                    dc,
                    &mut wide,
                    &mut tr,
                    DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
                );
                SelectObject(dc, prev_font);
            }
        }
    }

    struct CaptureOutcome {
        rect: (i32, i32, u32, u32),
        shape: CaptureShape,
        polygon: Vec<(i32, i32)>,
        action: OverlayAction,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum SelectionPhase {
        Idle,
        Dragging,
        Adjusting,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum DragHandle {
        Move,
        NW,
        N,
        NE,
        E,
        SE,
        S,
        SW,
        W,
    }

    #[derive(Clone, Copy)]
    struct ActionBtnDef {
        action: Option<OverlayAction>, // None = Cancel
        label: &'static str,
        shortcut: &'static str,
        width_px: i32,
        is_primary: bool,
    }

    const ACTION_BAR_ITEMS: &[ActionBtnDef] = &[
        ActionBtnDef {
            action: Some(OverlayAction::Default),
            label: "Save",
            shortcut: "Save / Done (Enter)",
            width_px: 54,
            is_primary: true,
        },
        ActionBtnDef {
            action: Some(OverlayAction::CopyOnly),
            label: "Copy",
            shortcut: "Copy image only (Ctrl+C)",
            width_px: 52,
            is_primary: false,
        },
        ActionBtnDef {
            action: Some(OverlayAction::PinToScreen),
            label: "Pin",
            shortcut: "Pin to screen (Ctrl+P)",
            width_px: 42,
            is_primary: false,
        },
        ActionBtnDef {
            action: Some(OverlayAction::OpenInEditor),
            label: "Edit",
            shortcut: "Open in Image Editor (Ctrl+E)",
            width_px: 44,
            is_primary: false,
        },
        ActionBtnDef {
            action: Some(OverlayAction::ScanQr),
            label: "QR",
            shortcut: "Scan QR code (Q)",
            width_px: 38,
            is_primary: false,
        },
        ActionBtnDef {
            action: None,
            label: "Cancel",
            shortcut: "Cancel (Esc)",
            width_px: 56,
            is_primary: false,
        },
    ];

    const AB_HEIGHT: i32 = 32;
    const AB_PAD_X: i32 = 5;
    const AB_BTN_H: i32 = 24;
    const AB_GAP: i32 = 3;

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
        step_font: HFONT,
        cross_cursor: HCURSOR,
        arrow_cursor: HCURSOR,
        size_all_cursor: HCURSOR,
        size_nwse_cursor: HCURSOR,
        size_nesw_cursor: HCURSOR,
        size_we_cursor: HCURSOR,
        size_ns_cursor: HCURSOR,
        show_crosshair: bool,
        show_magnifier: bool,
        dim_background: bool,
        window_snap: bool,
        confirm_selection: bool,
        snap_windows: Vec<SnapWindow>,
        hovered_snap: Option<(i32, i32, i32, i32)>,
        snap_on_down: Option<(i32, i32, i32, i32)>,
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
        hover_action: Option<usize>,
        hover_handle: Option<DragHandle>,
        // Tool & annotation state
        active_tool: Tool,
        color_idx: usize,
        stroke_idx: usize,
        step_counter: u32,
        annotations: Vec<Annotation>,
        active_annotation: Option<Annotation>,
        // Region drag / adjust state
        phase: SelectionPhase,
        dragging: bool,
        locked_rect: Option<(i32, i32, i32, i32)>,
        locked_shape: CaptureShape,
        locked_polygon: Vec<(i32, i32)>,
        active_handle: Option<DragHandle>,
        handle_drag_origin: (i32, i32),
        handle_orig_rect: (i32, i32, i32, i32),
        right_click_cancel_exit: bool,
        // Exit confirmation modal state (shown on Esc / right-click when annotations exist)
        confirm_exit_open: bool,
        confirm_exit_hover: Option<ConfirmExitBtn>,
        confirm_exit_focus: ConfirmExitBtn,
        confirm_exit_monitor: RECT,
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

        fn action_bar_total_width(&self) -> i32 {
            let mut w = self.sc(AB_PAD_X) * 2;
            let gap = self.sc(AB_GAP);
            for (i, def) in ACTION_BAR_ITEMS.iter().enumerate() {
                w += self.sc(def.width_px);
                if i + 1 < ACTION_BAR_ITEMS.len() {
                    w += gap;
                }
            }
            w
        }

        fn action_bar_rect(&self) -> Option<RECT> {
            if self.phase != SelectionPhase::Adjusting {
                return None;
            }
            let (sx, sy, sw, sh) = self.locked_rect?;
            let ab_w = self.action_bar_total_width();
            let ab_h = self.sc(AB_HEIGHT);
            let gap = self.sc(8);
            let mon = self
                .monitor_client_rect(sx + sw / 2, sy + sh / 2)
                .unwrap_or(RECT {
                    left: 0,
                    top: 0,
                    right: self.vw,
                    bottom: self.vh,
                });
            let left =
                (sx + sw - ab_w).clamp(mon.left + 4, (mon.right - ab_w - 4).max(mon.left + 4));
            let top = if sy + sh + gap + ab_h <= mon.bottom - 4 {
                sy + sh + gap
            } else if sy - gap - ab_h >= mon.top + 4 {
                sy - gap - ab_h
            } else {
                (sy + sh - ab_h - gap).clamp(mon.top + 4, (mon.bottom - ab_h - 4).max(mon.top + 4))
            };
            Some(RECT {
                left,
                top,
                right: left + ab_w,
                bottom: top + ab_h,
            })
        }

        fn action_bar_item_rect(&self, index: usize) -> Option<RECT> {
            let ab = self.action_bar_rect()?;
            let pad_x = self.sc(AB_PAD_X);
            let btn_h = self.sc(AB_BTN_H);
            let gap = self.sc(AB_GAP);
            let mut x = ab.left + pad_x;
            let top = ab.top + ((ab.bottom - ab.top) - btn_h) / 2;
            for (i, def) in ACTION_BAR_ITEMS.iter().enumerate() {
                let bw = self.sc(def.width_px);
                if i == index {
                    return Some(RECT {
                        left: x,
                        top,
                        right: x + bw,
                        bottom: top + btn_h,
                    });
                }
                x += bw + gap;
            }
            None
        }

        fn hit_test_action_bar(&self, px: i32, py: i32) -> Option<usize> {
            let ab = self.action_bar_rect()?;
            if px < ab.left || px >= ab.right || py < ab.top || py >= ab.bottom {
                return None;
            }
            for i in 0..ACTION_BAR_ITEMS.len() {
                if let Some(r) = self.action_bar_item_rect(i) {
                    if px >= r.left && px < r.right && py >= r.top && py < r.bottom {
                        return Some(i);
                    }
                }
            }
            None
        }

        fn is_over_action_bar(&self, px: i32, py: i32) -> bool {
            self.action_bar_rect()
                .is_some_and(|ab| px >= ab.left && px < ab.right && py >= ab.top && py < ab.bottom)
        }

        fn handle_centers(sx: i32, sy: i32, sw: i32, sh: i32) -> [(DragHandle, i32, i32); 8] {
            let mx = sx + sw / 2;
            let my = sy + sh / 2;
            let rx = sx + sw;
            let by = sy + sh;
            [
                (DragHandle::NW, sx, sy),
                (DragHandle::N, mx, sy),
                (DragHandle::NE, rx, sy),
                (DragHandle::E, rx, my),
                (DragHandle::SE, rx, by),
                (DragHandle::S, mx, by),
                (DragHandle::SW, sx, by),
                (DragHandle::W, sx, my),
            ]
        }

        fn hit_test_adjust_handle(&self, px: i32, py: i32) -> Option<DragHandle> {
            if self.phase != SelectionPhase::Adjusting {
                return None;
            }
            let (sx, sy, sw, sh) = self.locked_rect?;
            if self.locked_shape != CaptureShape::Freehand {
                let corner_tol = self.sc(8);
                let pill_long = self.sc(12);
                let pill_short = self.sc(7);
                for (handle, hx, hy) in Self::handle_centers(sx, sy, sw, sh) {
                    let hit = match handle {
                        DragHandle::N | DragHandle::S => {
                            (px - hx).abs() <= pill_long && (py - hy).abs() <= pill_short
                        }
                        DragHandle::E | DragHandle::W => {
                            (px - hx).abs() <= pill_short && (py - hy).abs() <= pill_long
                        }
                        _ => (px - hx).abs() <= corner_tol && (py - hy).abs() <= corner_tol,
                    };
                    if hit {
                        return Some(handle);
                    }
                }
            }
            if px >= sx && px < sx + sw && py >= sy && py < sy + sh {
                return Some(DragHandle::Move);
            }
            None
        }

        fn handle_index(handle: DragHandle) -> Option<usize> {
            match handle {
                DragHandle::NW => Some(0),
                DragHandle::N => Some(1),
                DragHandle::NE => Some(2),
                DragHandle::E => Some(3),
                DragHandle::SE => Some(4),
                DragHandle::S => Some(5),
                DragHandle::SW => Some(6),
                DragHandle::W => Some(7),
                DragHandle::Move => None,
            }
        }

        fn cursor_for_handle(&self, handle: DragHandle) -> HCURSOR {
            match handle {
                DragHandle::Move => self.size_all_cursor,
                DragHandle::NW | DragHandle::SE => self.size_nwse_cursor,
                DragHandle::NE | DragHandle::SW => self.size_nesw_cursor,
                DragHandle::E | DragHandle::W => self.size_we_cursor,
                DragHandle::N | DragHandle::S => self.size_ns_cursor,
            }
        }

        fn loupe_dirty_rect(&self, cx: i32, cy: i32) -> RECT {
            let mon = self.monitor_client_rect(cx, cy).unwrap_or(RECT {
                left: 0,
                top: 0,
                right: self.vw,
                bottom: self.vh,
            });
            let loupe_size = self.sc(120);
            let footer_h = self.sc(22);
            let offset = self.sc(22);
            let lx = if cx + offset + loupe_size + 6 > mon.right {
                (cx - offset - loupe_size).max(mon.left + 6)
            } else {
                cx + offset
            };
            let ly = if cy + offset + loupe_size + footer_h + 6 > mon.bottom {
                (cy - offset - loupe_size - footer_h).max(mon.top + 6)
            } else {
                cy + offset
            };
            let pad = self.sc(16);
            RECT {
                left: (lx - pad).clamp(0, self.vw),
                top: (ly - pad).clamp(0, self.vh),
                right: (lx + loupe_size + pad).clamp(0, self.vw),
                bottom: (ly + loupe_size + footer_h + pad).clamp(0, self.vh),
            }
        }

        fn apply_handle_drag(&mut self, x: i32, y: i32) {
            let Some(handle) = self.active_handle else {
                return;
            };
            let (ox, oy, ow, oh) = self.handle_orig_rect;
            let dx = x - self.handle_drag_origin.0;
            let dy = y - self.handle_drag_origin.1;
            let min_sz = 4;

            if handle == DragHandle::Move {
                let nx = (ox + dx).clamp(0, (self.vw - ow).max(0));
                let ny = (oy + dy).clamp(0, (self.vh - oh).max(0));
                let move_dx = nx - ox;
                let move_dy = ny - oy;
                if self.locked_shape == CaptureShape::Freehand && !self.locked_polygon.is_empty() {
                    if let Some((cur_x, cur_y, _, _)) = self.locked_rect {
                        let sdx = nx - cur_x;
                        let sdy = ny - cur_y;
                        for pt in &mut self.locked_polygon {
                            pt.0 += sdx;
                            pt.1 += sdy;
                        }
                    }
                }
                let _ = (move_dx, move_dy);
                self.locked_rect = Some((nx, ny, ow, oh));
                return;
            }

            let mut left = ox;
            let mut top = oy;
            let mut right = ox + ow;
            let mut bottom = oy + oh;

            match handle {
                DragHandle::NW => {
                    left = (ox + dx).clamp(0, right - min_sz);
                    top = (oy + dy).clamp(0, bottom - min_sz);
                }
                DragHandle::N => {
                    top = (oy + dy).clamp(0, bottom - min_sz);
                }
                DragHandle::NE => {
                    right = (ox + ow + dx).clamp(left + min_sz, self.vw);
                    top = (oy + dy).clamp(0, bottom - min_sz);
                }
                DragHandle::E => {
                    right = (ox + ow + dx).clamp(left + min_sz, self.vw);
                }
                DragHandle::SE => {
                    right = (ox + ow + dx).clamp(left + min_sz, self.vw);
                    bottom = (oy + oh + dy).clamp(top + min_sz, self.vh);
                }
                DragHandle::S => {
                    bottom = (oy + oh + dy).clamp(top + min_sz, self.vh);
                }
                DragHandle::SW => {
                    left = (ox + dx).clamp(0, right - min_sz);
                    bottom = (oy + oh + dy).clamp(top + min_sz, self.vh);
                }
                DragHandle::W => {
                    left = (ox + dx).clamp(0, right - min_sz);
                }
                DragHandle::Move => {}
            }
            self.locked_rect = Some((
                left,
                top,
                (right - left).max(min_sz),
                (bottom - top).max(min_sz),
            ));
        }

        fn nudge_locked_rect(&mut self, dx: i32, dy: i32, resize: bool) {
            if resize && self.locked_shape == CaptureShape::Freehand {
                return;
            }
            let Some((sx, sy, sw, sh)) = self.locked_rect else {
                return;
            };
            if resize {
                let nw = (sw + dx).clamp(4, (self.vw - sx).max(4));
                let nh = (sh + dy).clamp(4, (self.vh - sy).max(4));
                self.locked_rect = Some((sx, sy, nw, nh));
            } else {
                let nx = (sx + dx).clamp(0, (self.vw - sw).max(0));
                let ny = (sy + dy).clamp(0, (self.vh - sh).max(0));
                let sdx = nx - sx;
                let sdy = ny - sy;
                if self.locked_shape == CaptureShape::Freehand && !self.locked_polygon.is_empty() {
                    for pt in &mut self.locked_polygon {
                        pt.0 += sdx;
                        pt.1 += sdy;
                    }
                }
                self.locked_rect = Some((nx, ny, sw, sh));
            }
        }

        unsafe fn commit_locked_with_action(&mut self, hwnd: HWND, action: OverlayAction) {
            let Some((rx, ry, rw, rh)) = self.locked_rect else {
                return;
            };
            if rw < 4 || rh < 4 {
                return;
            }
            let polygon = if self.locked_shape == CaptureShape::Freehand {
                self.locked_polygon
                    .iter()
                    .map(|&(px, py)| (px - rx, py - ry))
                    .collect()
            } else {
                Vec::new()
            };
            if self.locked_shape == CaptureShape::Freehand
                && !polygon_has_pixels(&polygon, rh as usize)
            {
                return;
            }
            self.result = Some(CaptureOutcome {
                rect: (rx, ry, rw as u32, rh as u32),
                shape: self.locked_shape,
                polygon,
                action,
            });
            let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
        }

        fn update_drag(&mut self, x: i32, y: i32) {
            let shift = unsafe { (GetKeyState(VK_SHIFT_CODE) as u16 & 0x8000) != 0 };
            if shift && matches!(self.active_tool, Tool::RegionRect | Tool::RegionEllipse) {
                let (cx, cy) = render::constrain_square(self.start_x, self.start_y, x, y);
                self.end_x = cx.clamp(0, self.vw);
                self.end_y = cy.clamp(0, self.vh);
            } else {
                self.end_x = x;
                self.end_y = y;
            }
            let (points, spacing) = match &mut self.active_annotation {
                Some(Annotation::Pen { points, .. } | Annotation::Highlighter { points, .. }) => {
                    (points, 2)
                }
                Some(
                    Annotation::Line { x0, y0, x1, y1, .. }
                    | Annotation::Arrow { x0, y0, x1, y1, .. },
                ) => {
                    if shift {
                        let (sx, sy) = render::snap_angle_15(*x0, *y0, x, y);
                        *x1 = sx.clamp(0, self.vw);
                        *y1 = sy.clamp(0, self.vh);
                    } else {
                        *x1 = x;
                        *y1 = y;
                    }
                    return;
                }
                Some(
                    Annotation::RectOutline { x0, y0, x1, y1, .. }
                    | Annotation::EllipseOutline { x0, y0, x1, y1, .. }
                    | Annotation::SolidMask { x0, y0, x1, y1, .. }
                    | Annotation::Pixelate { x0, y0, x1, y1, .. },
                ) => {
                    if shift {
                        let (sx, sy) = render::constrain_square(*x0, *y0, x, y);
                        *x1 = sx.clamp(0, self.vw);
                        *y1 = sy.clamp(0, self.vh);
                    } else {
                        *x1 = x;
                        *y1 = y;
                    }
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
            if self.phase == SelectionPhase::Adjusting {
                return self.locked_rect;
            }
            if !self.dragging || !self.active_tool.is_region() {
                return self.locked_rect;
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

        fn update_hover_snap(&mut self) {
            let alt_down = unsafe { (GetKeyState(VK_MENU_CODE) as u16 & 0x8000) != 0 };
            if self.window_snap
                && self.phase == SelectionPhase::Idle
                && self.active_tool == Tool::RegionRect
                && !self.dragging
                && !self.tb_dragging
                && !self.is_over_toolbar(self.cursor_x, self.cursor_y)
                && !alt_down
            {
                self.hovered_snap =
                    hit_test_snap_window(&self.snap_windows, self.cursor_x, self.cursor_y);
            } else {
                self.hovered_snap = None;
            }
        }

        fn active_shape_and_poly(&self) -> (CaptureShape, &[(i32, i32)]) {
            if self.dragging && self.active_tool.is_region() {
                (self.active_tool.capture_shape(), &self.freehand_pts)
            } else if self.locked_rect.is_some() {
                (self.locked_shape, &self.locked_polygon)
            } else {
                (CaptureShape::Rect, &[])
            }
        }

        fn commit_annotation(&mut self, ann: Annotation) {
            unsafe {
                let ctx = RenderCtx {
                    dc: self.work_dc,
                    dst_bits: self.work_bits,
                    vw: self.vw,
                    vh: self.vh,
                    step_font: self.step_font,
                    scale: self.scale,
                };
                render_annotation(&ctx, &ann);
                let _ = GdiFlush();
                if self.dim_background {
                    if let Some((bx, by, bw, bh)) =
                        annotation_bounds(&ann, self.vw, self.vh, self.scale)
                    {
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
                    step_font: self.step_font,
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
                    dim_bgra_full_parallel(src, dst, full_w, full_h);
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

        fn confirm_exit_layout(&self) -> ConfirmExitLayout {
            let m = self.confirm_exit_monitor;
            compute_confirm_exit_layout((m.left, m.top, m.right, m.bottom), self.scale)
        }

        unsafe fn invalidate_confirm_exit_card(&self, hwnd: HWND) {
            let layout = self.confirm_exit_layout();
            let pad = self.sc(18);
            invalidate_rect_clamped(
                hwnd,
                RECT {
                    left: layout.card.0 - pad,
                    top: layout.card.1 - pad,
                    right: layout.card.2 + pad,
                    bottom: layout.card.3 + pad,
                },
                self.vw,
                self.vh,
            );
        }

        unsafe fn open_confirm_exit(&mut self, hwnd: HWND) {
            let _ = ReleaseCapture();
            self.dragging = false;
            self.tb_dragging = false;
            self.active_handle = None;
            self.active_annotation = None;
            self.freehand_pts.clear();
            self.snap_on_down = None;
            self.right_click_cancel_exit = false;
            self.hover_item = None;
            self.hover_action = None;
            self.hovered_snap = None;
            self.phase = if self.locked_rect.is_some() {
                SelectionPhase::Adjusting
            } else {
                SelectionPhase::Idle
            };
            self.confirm_exit_open = true;
            self.confirm_exit_hover = None;
            self.confirm_exit_focus = ConfirmExitBtn::Stay;
            self.confirm_exit_monitor = self.active_monitor_client_rect();
            let _ = InvalidateRect(Some(hwnd), None, false);
        }

        unsafe fn close_confirm_exit(&mut self, hwnd: HWND) {
            self.confirm_exit_open = false;
            self.confirm_exit_hover = None;
            self.confirm_exit_focus = ConfirmExitBtn::Stay;
            self.right_click_cancel_exit = false;
            self.hover_item = self.hit_test_toolbar(self.cursor_x, self.cursor_y);
            self.hover_action = self.hit_test_action_bar(self.cursor_x, self.cursor_y);
            self.update_hover_snap();
            let _ = InvalidateRect(Some(hwnd), None, false);
        }

        unsafe fn discard_and_exit(&mut self, hwnd: HWND) {
            let _ = ReleaseCapture();
            self.result = None;
            let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
        }

        unsafe fn request_exit(&mut self, hwnd: HWND) {
            if should_prompt_exit_confirmation(self.annotations.len()) {
                self.open_confirm_exit(hwnd);
            } else {
                self.discard_and_exit(hwnd);
            }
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
                    action: OverlayAction::Default,
                });
                let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
            }
        }
    }

    fn low_word_i16(lp: LPARAM) -> i32 {
        (lp.0 as i32 as i16) as i32
    }

    fn high_word_i16(lp: LPARAM) -> i32 {
        ((lp.0 as usize >> 16) as i16) as i32
    }

    unsafe fn back_surface(st: &SelectorState) -> BgraSurface<'static> {
        let byte_len = st.vw as usize * st.vh as usize * 4;
        let slice = std::slice::from_raw_parts_mut(st.back_bits, byte_len);
        BgraSurface::new(slice, st.vw as usize, st.vh as usize)
    }

    unsafe fn draw_pill_text(st: &SelectorState, dc: HDC, mut rect: RECT, text: &str, font: HFONT) {
        let _ = GdiFlush();
        let mut surf = back_surface(st);
        let radius = ((rect.bottom - rect.top) as f32 * 0.42).min(8.0 * st.scale);
        render::draw_aa_rounded_rect_card(
            &mut surf,
            rect.left as f32,
            rect.top as f32,
            rect.right as f32,
            rect.bottom as f32,
            radius,
            (22, 22, 28),
            0.94,
            Some(((82, 82, 96), 1.0, 0.9)),
            ShadowStyle::pill(st.scale),
        );

        let prev_font = SelectObject(dc, HGDIOBJ(font.0));
        SetBkMode(dc, TRANSPARENT);
        SetTextColor(dc, rgb(244, 244, 245));
        let mut wide: Vec<u16> = text.encode_utf16().collect();
        let _ = DrawTextW(
            dc,
            &mut wide,
            &mut rect,
            DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
        );
        SelectObject(dc, prev_font);
    }

    unsafe fn invalidate_rect_clamped(hwnd: HWND, r: RECT, vw: i32, vh: i32) {
        let clamped = RECT {
            left: r.left.clamp(0, vw),
            top: r.top.clamp(0, vh),
            right: r.right.clamp(0, vw),
            bottom: r.bottom.clamp(0, vh),
        };
        if clamped.right > clamped.left && clamped.bottom > clamped.top {
            let _ = InvalidateRect(Some(hwnd), Some(&clamped), false);
        }
    }

    unsafe fn invalidate_window_border(
        hwnd: HWND,
        rect: (i32, i32, i32, i32),
        vw: i32,
        vh: i32,
        pad: i32,
        min_pill_w: i32,
    ) {
        let (rx, ry, rw, rh) = rect;
        invalidate_rect_clamped(
            hwnd,
            RECT {
                left: rx - pad,
                top: ry - pad - 36,
                right: rx + rw.max(min_pill_w) + pad,
                bottom: ry + rh + pad + 36,
            },
            vw,
            vh,
        );
    }

    #[allow(clippy::too_many_arguments)]
    unsafe fn invalidate_motion_dirty(
        hwnd: HWND,
        st: &SelectorState,
        old_x: i32,
        old_y: i32,
        old_hover: Option<usize>,
        old_snap: Option<(i32, i32, i32, i32)>,
        old_hover_action: Option<usize>,
        old_hover_handle: Option<DragHandle>,
    ) {
        let vw = st.vw;
        let vh = st.vh;
        if st.show_crosshair {
            for (cx, cy) in [(old_x, old_y), (st.cursor_x, st.cursor_y)] {
                invalidate_rect_clamped(
                    hwnd,
                    RECT {
                        left: 0,
                        top: cy - 1,
                        right: vw,
                        bottom: cy + 2,
                    },
                    vw,
                    vh,
                );
                invalidate_rect_clamped(
                    hwnd,
                    RECT {
                        left: cx - 1,
                        top: 0,
                        right: cx + 2,
                        bottom: vh,
                    },
                    vw,
                    vh,
                );
            }
        }
        if st.show_magnifier {
            invalidate_rect_clamped(hwnd, st.loupe_dirty_rect(old_x, old_y), vw, vh);
            invalidate_rect_clamped(hwnd, st.loupe_dirty_rect(st.cursor_x, st.cursor_y), vw, vh);
        }
        if old_snap != st.hovered_snap {
            let min_pill_w = st.sc(260);
            let pad = st.sc(14);
            if let Some(r) = old_snap {
                invalidate_window_border(hwnd, r, vw, vh, pad, min_pill_w);
            }
            if let Some(r) = st.hovered_snap {
                invalidate_window_border(hwnd, r, vw, vh, pad, min_pill_w);
            }
        }
        if old_hover != st.hover_item {
            let tr = st.toolbar_rect();
            let tip_pad = st.sc(38);
            invalidate_rect_clamped(
                hwnd,
                RECT {
                    left: tr.left - 80,
                    top: tr.top - tip_pad,
                    right: tr.right + 80,
                    bottom: tr.bottom + tip_pad,
                },
                vw,
                vh,
            );
        }
        if old_hover_action != st.hover_action {
            if let Some(ab) = st.action_bar_rect() {
                let tip_pad = st.sc(34);
                invalidate_rect_clamped(
                    hwnd,
                    RECT {
                        left: ab.left - 80,
                        top: ab.top - tip_pad,
                        right: ab.right + 80,
                        bottom: ab.bottom + tip_pad,
                    },
                    vw,
                    vh,
                );
            }
        }
        if old_hover_handle != st.hover_handle {
            if let Some((sx, sy, sw, sh)) = st.locked_rect {
                let pad = st.sc(18);
                invalidate_rect_clamped(
                    hwnd,
                    RECT {
                        left: sx - pad,
                        top: sy - pad,
                        right: sx + sw + pad,
                        bottom: sy + sh + pad,
                    },
                    vw,
                    vh,
                );
            }
        }
    }

    unsafe fn paint_action_bar(st: &SelectorState, target_dc: HDC) {
        let Some(ab) = st.action_bar_rect() else {
            return;
        };
        let _ = GdiFlush();
        {
            let mut surf = back_surface(st);
            render::draw_aa_rounded_rect_card(
                &mut surf,
                ab.left as f32,
                ab.top as f32,
                ab.right as f32,
                ab.bottom as f32,
                9.0 * st.scale,
                (24, 24, 30),
                0.96,
                Some(((76, 76, 88), 1.0, 0.95)),
                ShadowStyle::card(st.scale),
            );

            for (i, def) in ACTION_BAR_ITEMS.iter().enumerate() {
                let Some(r) = st.action_bar_item_rect(i) else {
                    continue;
                };
                let hovered = st.hover_action == Some(i);
                if def.is_primary || hovered {
                    let (fill, border) = if def.is_primary {
                        (
                            if hovered {
                                (59, 130, 246)
                            } else {
                                (37, 99, 235)
                            },
                            Some(((96, 165, 250), 1.0, 0.9)),
                        )
                    } else {
                        ((52, 52, 64), Some(((86, 86, 100), 1.0, 0.85)))
                    };
                    render::draw_aa_rounded_rect_card(
                        &mut surf,
                        r.left as f32,
                        r.top as f32,
                        r.right as f32,
                        r.bottom as f32,
                        6.0 * st.scale,
                        fill,
                        1.0,
                        border,
                        ShadowStyle::NONE,
                    );
                }
            }
        }

        let prev_font = SelectObject(target_dc, HGDIOBJ(st.small_font.0));
        SetBkMode(target_dc, TRANSPARENT);
        for (i, def) in ACTION_BAR_ITEMS.iter().enumerate() {
            let Some(mut r) = st.action_bar_item_rect(i) else {
                continue;
            };
            let txt_color = if def.is_primary {
                rgb(255, 255, 255)
            } else if def.action.is_none() {
                rgb(248, 113, 113)
            } else {
                rgb(244, 244, 245)
            };
            SetTextColor(target_dc, txt_color);
            let mut wide: Vec<u16> = def.label.encode_utf16().collect();
            let _ = DrawTextW(
                target_dc,
                &mut wide,
                &mut r,
                DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
            );
        }
        SelectObject(target_dc, prev_font);

        if let Some(idx) = st.hover_action {
            let def = ACTION_BAR_ITEMS[idx];
            if let Some(ir) = st.action_bar_item_rect(idx) {
                let tip = def.shortcut;
                let tip_w = (measure_text_width(target_dc, tip, st.small_font) + st.sc(16))
                    .clamp(st.sc(80), st.sc(240));
                let tip_h = st.sc(20);
                let tip_gap = st.sc(5);
                let tip_cx = (ir.left + ir.right) / 2;
                let tip_left = (tip_cx - tip_w / 2).clamp(4, (st.vw - tip_w - 4).max(4));
                let tip_top = if ab.bottom + tip_h + tip_gap + 2 < st.vh {
                    ab.bottom + tip_gap
                } else {
                    (ab.top - tip_h - tip_gap).max(4)
                };
                draw_pill_text(
                    st,
                    target_dc,
                    RECT {
                        left: tip_left,
                        top: tip_top,
                        right: tip_left + tip_w,
                        bottom: tip_top + tip_h,
                    },
                    tip,
                    st.small_font,
                );
            }
        }
    }

    unsafe fn draw_toolbar_icon(
        dc: HDC,
        surf: &mut BgraSurface<'_>,
        item: ToolbarItem,
        r: RECT,
        active: bool,
        st: &SelectorState,
    ) {
        let cx = (r.left + r.right) as f32 * 0.5;
        let cy = (r.top + r.bottom) as f32 * 0.5;
        let sc = st.scale;
        let fg: (u8, u8, u8) = if active {
            (255, 255, 255)
        } else {
            (228, 228, 234)
        };
        let accent: (u8, u8, u8) = if active {
            (191, 219, 254)
        } else {
            (96, 165, 250)
        };
        let sw = (1.5 * sc).max(1.25);
        let sr = sw * 0.5;

        match item {
            ToolbarItem::Grip => {
                for gy in [-4.5f32, 0.0, 4.5] {
                    for gx in [-2.0f32, 2.0] {
                        render::draw_aa_circle(
                            surf,
                            cx + gx * sc,
                            cy + gy * sc,
                            1.1 * sc,
                            (113, 113, 126),
                            0.95,
                            None,
                            ShadowStyle::NONE,
                        );
                    }
                }
            }
            ToolbarItem::Sep => {
                let pad = 5.0 * sc;
                render::draw_aa_capsule(
                    surf,
                    cx,
                    r.top as f32 + pad,
                    cx,
                    r.bottom as f32 - pad,
                    0.55 * sc,
                    (72, 72, 84),
                    0.9,
                    ShadowStyle::NONE,
                );
            }
            ToolbarItem::ColorSwatch(idx) => {
                let c = COLOR_PALETTE[idx];
                let selected = st.color_idx == idx;
                if selected {
                    render::draw_aa_circle(
                        surf,
                        cx,
                        cy,
                        7.8 * sc,
                        (0, 0, 0),
                        0.0,
                        Some(((96, 165, 250), 1.8 * sc, 1.0)),
                        ShadowStyle::NONE,
                    );
                }
                render::draw_aa_circle(
                    surf,
                    cx,
                    cy,
                    5.0 * sc,
                    (c.0, c.1, c.2),
                    1.0,
                    Some(((255, 255, 255), 0.9 * sc, 0.25)),
                    ShadowStyle::NONE,
                );
            }
            ToolbarItem::StrokeCycle => {
                let d = ((st.current_stroke() as f32 * 0.45 + 2.0).clamp(2.2, 6.2)) * sc;
                render::draw_aa_circle(surf, cx, cy, d, fg, 1.0, None, ShadowStyle::NONE);
            }
            ToolbarItem::ToolBtn(tool, _) => match tool {
                Tool::RegionRect => {
                    render::draw_aa_rounded_rect_stroke(
                        surf,
                        cx - 6.5 * sc,
                        cy - 4.8 * sc,
                        cx + 6.5 * sc,
                        cy + 4.8 * sc,
                        1.8 * sc,
                        sw,
                        fg,
                        0.95,
                        ShadowStyle::NONE,
                    );
                    for (hx, hy) in [(-6.5, -4.8), (6.5, -4.8), (-6.5, 4.8), (6.5, 4.8)] {
                        render::draw_aa_circle(
                            surf,
                            cx + hx * sc,
                            cy + hy * sc,
                            1.8 * sc,
                            accent,
                            1.0,
                            None,
                            ShadowStyle::NONE,
                        );
                    }
                }
                Tool::RegionEllipse => {
                    render::draw_aa_ellipse_stroke(
                        surf,
                        cx - 6.8 * sc,
                        cy - 5.0 * sc,
                        cx + 6.8 * sc,
                        cy + 5.0 * sc,
                        sw,
                        fg,
                        0.95,
                        ShadowStyle::NONE,
                    );
                    for (hx, hy) in [(0.0, -5.0), (0.0, 5.0), (-6.8, 0.0), (6.8, 0.0)] {
                        render::draw_aa_circle(
                            surf,
                            cx + hx * sc,
                            cy + hy * sc,
                            1.7 * sc,
                            accent,
                            1.0,
                            None,
                            ShadowStyle::NONE,
                        );
                    }
                }
                Tool::RegionFreehand => {
                    let raw = [
                        (cx - 5.5 * sc, cy + 4.2 * sc),
                        (cx - 6.8 * sc, cy - 2.4 * sc),
                        (cx - 0.8 * sc, cy - 5.8 * sc),
                        (cx + 6.2 * sc, cy - 2.2 * sc),
                        (cx + 2.8 * sc, cy + 1.8 * sc),
                        (cx + 5.8 * sc, cy + 4.8 * sc),
                    ];
                    render::draw_aa_polygon_stroke(
                        surf,
                        &raw,
                        true,
                        sw,
                        fg,
                        0.95,
                        ShadowStyle::NONE,
                    );
                }
                Tool::Pen => {
                    let wave = [
                        (cx - 6.5 * sc, cy + 4.5 * sc),
                        (cx - 3.0 * sc, cy + 1.5 * sc),
                        (cx + 0.5 * sc, cy + 5.0 * sc),
                        (cx + 4.5 * sc, cy + 2.0 * sc),
                    ];
                    render::draw_aa_polyline(
                        surf,
                        &wave,
                        sr * 0.9,
                        accent,
                        0.95,
                        ShadowStyle::NONE,
                        false,
                    );
                    render::draw_aa_capsule(
                        surf,
                        cx - 2.0 * sc,
                        cy + 1.0 * sc,
                        cx + 5.5 * sc,
                        cy - 6.0 * sc,
                        1.4 * sc,
                        fg,
                        1.0,
                        ShadowStyle::NONE,
                    );
                }
                Tool::Highlighter => {
                    render::draw_aa_capsule(
                        surf,
                        cx - 5.5 * sc,
                        cy + 4.5 * sc,
                        cx + 5.5 * sc,
                        cy + 4.5 * sc,
                        2.1 * sc,
                        (250, 204, 21),
                        0.9,
                        ShadowStyle::NONE,
                    );
                    render::draw_aa_capsule(
                        surf,
                        cx - 2.5 * sc,
                        cy + 2.5 * sc,
                        cx + 4.5 * sc,
                        cy - 4.8 * sc,
                        1.8 * sc,
                        fg,
                        1.0,
                        ShadowStyle::NONE,
                    );
                }
                Tool::Line => {
                    render::draw_aa_capsule(
                        surf,
                        cx - 5.5 * sc,
                        cy + 4.8 * sc,
                        cx + 5.5 * sc,
                        cy - 4.8 * sc,
                        sr * 1.1,
                        fg,
                        1.0,
                        ShadowStyle::NONE,
                    );
                    render::draw_aa_circle(
                        surf,
                        cx - 5.5 * sc,
                        cy + 4.8 * sc,
                        1.6 * sc,
                        accent,
                        1.0,
                        None,
                        ShadowStyle::NONE,
                    );
                    render::draw_aa_circle(
                        surf,
                        cx + 5.5 * sc,
                        cy - 4.8 * sc,
                        1.6 * sc,
                        accent,
                        1.0,
                        None,
                        ShadowStyle::NONE,
                    );
                }
                Tool::Arrow => {
                    render::draw_aa_arrow(
                        surf,
                        cx - 5.8 * sc,
                        cy + 5.2 * sc,
                        cx + 6.0 * sc,
                        cy - 5.4 * sc,
                        1.8 * sc,
                        sc * 0.55,
                        fg,
                        1.0,
                        ShadowStyle::NONE,
                    );
                }
                Tool::RectOutline => {
                    render::draw_aa_rounded_rect_stroke(
                        surf,
                        cx - 6.2 * sc,
                        cy - 4.8 * sc,
                        cx + 6.2 * sc,
                        cy + 4.8 * sc,
                        2.5 * sc,
                        1.8 * sc,
                        fg,
                        1.0,
                        ShadowStyle::NONE,
                    );
                }
                Tool::EllipseOutline => {
                    render::draw_aa_ellipse_stroke(
                        surf,
                        cx - 6.4 * sc,
                        cy - 4.8 * sc,
                        cx + 6.4 * sc,
                        cy + 4.8 * sc,
                        1.8 * sc,
                        fg,
                        1.0,
                        ShadowStyle::NONE,
                    );
                }
                Tool::StepNumber => {
                    let badge_fill = if active {
                        (255, 255, 255)
                    } else {
                        (59, 130, 246)
                    };
                    let badge_ring = if active {
                        (191, 219, 254)
                    } else {
                        (255, 255, 255)
                    };
                    render::draw_aa_circle(
                        surf,
                        cx,
                        cy,
                        7.0 * sc,
                        badge_fill,
                        1.0,
                        Some((badge_ring, 1.3 * sc, 0.95)),
                        ShadowStyle::NONE,
                    );
                    let pf = SelectObject(dc, HGDIOBJ(st.small_font.0));
                    SetBkMode(dc, TRANSPARENT);
                    SetTextColor(
                        dc,
                        if active {
                            rgb(37, 99, 235)
                        } else {
                            rgb(255, 255, 255)
                        },
                    );
                    let mut wide: Vec<u16> = "1".encode_utf16().collect();
                    let ir = (7.0 * sc).ceil() as i32;
                    let mut tr = RECT {
                        left: cx as i32 - ir,
                        top: cy as i32 - ir,
                        right: cx as i32 + ir,
                        bottom: cy as i32 + ir,
                    };
                    let _ = DrawTextW(
                        dc,
                        &mut wide,
                        &mut tr,
                        DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
                    );
                    SelectObject(dc, pf);
                }
                Tool::PixelateMask => {
                    let cell = 3.8 * sc;
                    let ox = cx - cell * 1.5;
                    let oy = cy - cell * 1.5;
                    for gy in 0..3 {
                        for gx in 0..3 {
                            let c = if (gx + gy) % 2 == 0 {
                                (224, 224, 232)
                            } else {
                                (92, 92, 104)
                            };
                            let l = ox + gx as f32 * cell + 0.4 * sc;
                            let t = oy + gy as f32 * cell + 0.4 * sc;
                            render::draw_aa_rounded_rect_card(
                                surf,
                                l,
                                t,
                                l + cell - 0.8 * sc,
                                t + cell - 0.8 * sc,
                                0.8 * sc,
                                c,
                                1.0,
                                None,
                                ShadowStyle::NONE,
                            );
                        }
                    }
                }
                Tool::SolidMask => {
                    render::draw_aa_rounded_rect_card(
                        surf,
                        cx - 6.2 * sc,
                        cy - 4.8 * sc,
                        cx + 6.2 * sc,
                        cy + 4.8 * sc,
                        2.2 * sc,
                        fg,
                        0.95,
                        None,
                        ShadowStyle::NONE,
                    );
                }
            },
            ToolbarItem::Undo => {
                let pts = [
                    (cx + 4.2 * sc, cy + 4.2 * sc),
                    (cx + 5.2 * sc, cy + 0.5 * sc),
                    (cx + 2.5 * sc, cy - 2.2 * sc),
                    (cx - 4.8 * sc, cy - 2.2 * sc),
                ];
                render::draw_aa_polyline(surf, &pts, sr, fg, 1.0, ShadowStyle::NONE, false);
                render::draw_aa_capsule(
                    surf,
                    cx - 4.8 * sc,
                    cy - 2.2 * sc,
                    cx - 1.5 * sc,
                    cy - 5.4 * sc,
                    sr,
                    fg,
                    1.0,
                    ShadowStyle::NONE,
                );
                render::draw_aa_capsule(
                    surf,
                    cx - 4.8 * sc,
                    cy - 2.2 * sc,
                    cx - 1.5 * sc,
                    cy + 1.0 * sc,
                    sr,
                    fg,
                    1.0,
                    ShadowStyle::NONE,
                );
            }
            ToolbarItem::Clear => {
                render::draw_aa_capsule(
                    surf,
                    cx - 5.8 * sc,
                    cy - 3.6 * sc,
                    cx + 5.8 * sc,
                    cy - 3.6 * sc,
                    sr,
                    fg,
                    1.0,
                    ShadowStyle::NONE,
                );
                render::draw_aa_capsule(
                    surf,
                    cx - 2.2 * sc,
                    cy - 5.8 * sc,
                    cx + 2.2 * sc,
                    cy - 5.8 * sc,
                    sr,
                    fg,
                    1.0,
                    ShadowStyle::NONE,
                );
                let body = [
                    (cx - 4.0 * sc, cy - 3.2 * sc),
                    (cx - 3.2 * sc, cy + 5.4 * sc),
                    (cx + 3.2 * sc, cy + 5.4 * sc),
                    (cx + 4.0 * sc, cy - 3.2 * sc),
                ];
                render::draw_aa_polyline(surf, &body, sr, fg, 1.0, ShadowStyle::NONE, false);
            }
            ToolbarItem::CaptureMonitor => {
                let pts = [
                    (cx - 5.5 * sc, cy + 0.2 * sc),
                    (cx - 1.6 * sc, cy + 4.2 * sc),
                    (cx + 5.8 * sc, cy - 4.2 * sc),
                ];
                render::draw_aa_polyline(
                    surf,
                    &pts,
                    1.1 * sc,
                    (74, 222, 128),
                    1.0,
                    ShadowStyle::NONE,
                    false,
                );
            }
            ToolbarItem::Cancel => {
                let c = (248, 113, 113);
                render::draw_aa_capsule(
                    surf,
                    cx - 4.6 * sc,
                    cy - 4.6 * sc,
                    cx + 4.6 * sc,
                    cy + 4.6 * sc,
                    1.05 * sc,
                    c,
                    1.0,
                    ShadowStyle::NONE,
                );
                render::draw_aa_capsule(
                    surf,
                    cx + 4.6 * sc,
                    cy - 4.6 * sc,
                    cx - 4.6 * sc,
                    cy + 4.6 * sc,
                    1.05 * sc,
                    c,
                    1.0,
                    ShadowStyle::NONE,
                );
            }
        }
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
            ToolbarItem::CaptureMonitor => {
                if st.phase == SelectionPhase::Adjusting {
                    Some("Confirm selection (Enter)".to_string())
                } else {
                    Some("Capture full monitor (Enter)".to_string())
                }
            }
            ToolbarItem::Cancel => Some("Cancel (Esc)".to_string()),
        }
    }

    unsafe fn paint_toolbar(st: &SelectorState, target_dc: HDC) {
        let tr = st.toolbar_rect();
        let _ = GdiFlush();
        {
            let mut surf = back_surface(st);
            render::draw_aa_rounded_rect_card(
                &mut surf,
                tr.left as f32,
                tr.top as f32,
                tr.right as f32,
                tr.bottom as f32,
                11.0 * st.scale,
                (24, 24, 30),
                0.96,
                Some(((76, 76, 88), 1.0, 0.95)),
                ShadowStyle::card(st.scale),
            );

            for (i, &item) in TOOLBAR_ITEMS.iter().enumerate() {
                let r = st.toolbar_item_rect(i);
                let active = matches!(item, ToolbarItem::ToolBtn(t, _) if t == st.active_tool);
                let hovered = st.hover_item == Some(i)
                    && !matches!(item, ToolbarItem::Sep | ToolbarItem::Grip);

                if active || hovered {
                    let (fill, border) = if active {
                        ((37, 99, 235), Some(((96, 165, 250), 1.0, 0.95)))
                    } else {
                        ((52, 52, 64), Some(((86, 86, 100), 1.0, 0.85)))
                    };
                    render::draw_aa_rounded_rect_card(
                        &mut surf,
                        r.left as f32,
                        r.top as f32,
                        r.right as f32,
                        r.bottom as f32,
                        7.0 * st.scale,
                        fill,
                        1.0,
                        border,
                        ShadowStyle::NONE,
                    );
                }

                draw_toolbar_icon(target_dc, &mut surf, item, r, active, st);
            }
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
                    st,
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

    unsafe fn paint_selector(st: &SelectorState, target_dc: HDC, clip: RECT) {
        let base_dc = if st.dim_background {
            st.dim_dc
        } else {
            st.work_dc
        };
        let cw = (clip.right - clip.left).max(0);
        let ch = (clip.bottom - clip.top).max(0);
        if cw > 0 && ch > 0 {
            let _ = BitBlt(
                target_dc,
                clip.left,
                clip.top,
                cw,
                ch,
                Some(base_dc),
                clip.left,
                clip.top,
                SRCCOPY,
            );
        }

        // Live preview of an in-progress annotation/mask before mouse release.
        if let Some(ref active_ann) = st.active_annotation {
            let ctx = RenderCtx {
                dc: target_dc,
                dst_bits: st.back_bits,
                vw: st.vw,
                vh: st.vh,
                step_font: st.step_font,
                scale: st.scale,
            };
            render_annotation(&ctx, active_ann);
        }

        let sel = st.selection_rect();
        if let Some((sx, sy, sw, sh)) = sel {
            let (shape, poly_pts) = st.active_shape_and_poly();
            match shape {
                CaptureShape::Ellipse => {
                    let rgn = CreateEllipticRgn(sx, sy, sx + sw, sy + sh);
                    if !rgn.is_invalid() {
                        let saved_clip = SaveDC(target_dc);
                        SelectClipRgn(target_dc, Some(rgn));
                        let _ =
                            BitBlt(target_dc, sx, sy, sw, sh, Some(st.work_dc), sx, sy, SRCCOPY);
                        let _ = RestoreDC(target_dc, saved_clip);
                        let _ = DeleteObject(HGDIOBJ(rgn.0));
                    }
                    let _ = GdiFlush();
                    let mut surf = back_surface(st);
                    render::draw_aa_selection_border_ellipse(&mut surf, sx, sy, sw, sh, st.scale);
                }
                CaptureShape::Freehand if poly_pts.len() >= 2 => {
                    let pts: Vec<POINT> = poly_pts
                        .iter()
                        .map(|&(px, py)| POINT { x: px, y: py })
                        .collect();
                    if pts.len() >= 3 {
                        let rgn = CreatePolygonRgn(&pts, ALTERNATE);
                        if !rgn.is_invalid() {
                            let saved_clip = SaveDC(target_dc);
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
                            let _ = RestoreDC(target_dc, saved_clip);
                            let _ = DeleteObject(HGDIOBJ(rgn.0));
                        }
                    }
                    let _ = GdiFlush();
                    let mut surf = back_surface(st);
                    let closed = pts.len() >= 3;
                    let smoothed = render::smooth_polyline(poly_pts, closed);
                    let sw_inner = (2.0 * st.scale).max(2.0);
                    render::draw_aa_polygon_stroke(
                        &mut surf,
                        &smoothed,
                        closed,
                        sw_inner + 2.0,
                        (10, 12, 18),
                        0.5,
                        ShadowStyle::NONE,
                    );
                    render::draw_aa_polygon_stroke(
                        &mut surf,
                        &smoothed,
                        closed,
                        sw_inner,
                        (96, 165, 250),
                        1.0,
                        ShadowStyle::NONE,
                    );
                }
                _ => {
                    let _ = BitBlt(target_dc, sx, sy, sw, sh, Some(st.work_dc), sx, sy, SRCCOPY);
                    let _ = GdiFlush();
                    let mut surf = back_surface(st);
                    render::draw_aa_selection_border_rect(&mut surf, sx, sy, sw, sh, 0.0, st.scale);
                }
            }

            // Draw modern circular corner knobs + pill edge handles in Adjusting phase.
            if st.phase == SelectionPhase::Adjusting && shape != CaptureShape::Freehand {
                let _ = GdiFlush();
                let mut surf = back_surface(st);
                let hovered_idx = st.hover_handle.and_then(SelectorState::handle_index);
                render::draw_aa_selection_handles(&mut surf, sx, sy, sw, sh, hovered_idx, st.scale);
            }

            let label = format!("{sw} × {sh}");
            let pill_w =
                (measure_text_width(target_dc, &label, st.font) + st.sc(20)).max(st.sc(96));
            let pill_h = st.sc(24);
            let pill_gap = st.sc(8);
            let pill_top = if sy >= pill_h + pill_gap {
                sy - pill_h - pill_gap
            } else {
                sy + pill_gap
            };
            let pill_left = sx.clamp(4, (st.vw - pill_w - 4).max(4));
            draw_pill_text(
                st,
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
        } else if let Some((sx, sy, sw, sh)) = st.hovered_snap {
            // Smart window hover-snap preview: bright un-dimmed window + anti-aliased border + pill.
            let _ = BitBlt(target_dc, sx, sy, sw, sh, Some(st.work_dc), sx, sy, SRCCOPY);
            let _ = GdiFlush();
            {
                let mut surf = back_surface(st);
                let r = (6.0 * st.scale).min(sw.min(sh) as f32 * 0.25);
                render::draw_aa_selection_border_rect(&mut surf, sx, sy, sw, sh, r, st.scale);
            }

            let label = format!("{sw} × {sh}  ·  Click to snap");
            let pill_w =
                (measure_text_width(target_dc, &label, st.small_font) + st.sc(18)).max(st.sc(120));
            let pill_h = st.sc(22);
            let pill_gap = st.sc(8);
            let pill_top = if sy >= pill_h + pill_gap {
                sy - pill_h - pill_gap
            } else {
                sy + pill_gap
            };
            let pill_left = sx.clamp(4, (st.vw - pill_w - 4).max(4));
            draw_pill_text(
                st,
                target_dc,
                RECT {
                    left: pill_left,
                    top: pill_top,
                    right: pill_left + pill_w,
                    bottom: pill_top + pill_h,
                },
                &label,
                st.small_font,
            );
        } else if !st.confirm_exit_open
            && st.show_crosshair
            && !st.is_over_toolbar(st.cursor_x, st.cursor_y)
            && !st.tb_dragging
        {
            let _ = GdiFlush();
            let mut surf = back_surface(st);
            render::draw_aa_hairline_h(
                &mut surf,
                st.cursor_y,
                clip.left,
                clip.right,
                (147, 197, 253),
                0.62,
            );
            render::draw_aa_hairline_v(
                &mut surf,
                st.cursor_x,
                clip.top,
                clip.bottom,
                (147, 197, 253),
                0.62,
            );
        }

        // Paint magnifier loupe when cursor isn't over the toolbar or action bar, and not in idle adjust hover.
        let show_loupe_now = !st.confirm_exit_open
            && st.show_magnifier
            && !st.is_over_toolbar(st.cursor_x, st.cursor_y)
            && !st.is_over_action_bar(st.cursor_x, st.cursor_y)
            && !st.tb_dragging
            && (st.phase != SelectionPhase::Adjusting
                || st.active_handle.is_some()
                || !st.active_tool.is_region());
        if show_loupe_now {
            let mon = st.active_monitor_client_rect();
            let loupe_size = st.sc(120);
            let footer_h = st.sc(24);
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

            let _ = GdiFlush();
            {
                let mut surf = back_surface(st);
                render::draw_aa_rounded_rect_card(
                    &mut surf,
                    (lx - 2) as f32,
                    (ly - 2) as f32,
                    (lx + loupe_size + 2) as f32,
                    (ly + loupe_size + footer_h + 2) as f32,
                    8.0 * st.scale,
                    (20, 20, 26),
                    0.96,
                    None,
                    ShadowStyle::card(st.scale),
                );
            }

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

            let _ = GdiFlush();
            {
                let mut surf = back_surface(st);
                let mid_x = lx + loupe_size / 2;
                let mid_y = ly + loupe_size / 2;
                render::draw_aa_hairline_v(
                    &mut surf,
                    mid_x,
                    ly,
                    ly + loupe_size,
                    (96, 165, 250),
                    0.78,
                );
                render::draw_aa_hairline_h(
                    &mut surf,
                    mid_y,
                    lx,
                    lx + loupe_size,
                    (96, 165, 250),
                    0.78,
                );
                render::draw_aa_rounded_rect_stroke(
                    &mut surf,
                    (lx - 2) as f32,
                    (ly - 2) as f32,
                    (lx + loupe_size + 2) as f32,
                    (ly + loupe_size + footer_h + 2) as f32,
                    8.0 * st.scale,
                    1.2 * st.scale,
                    (86, 86, 100),
                    0.95,
                    ShadowStyle::NONE,
                );
            }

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
                DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
            );
            SelectObject(target_dc, prev_font);
        }

        // Floating action bar and top toolbar always painted on top (never written into work_dc).
        paint_action_bar(st, target_dc);
        paint_toolbar(st, target_dc);

        if st.confirm_exit_open {
            let _ = GdiFlush();
            let cw = (clip.right - clip.left).max(0) as usize;
            let ch = (clip.bottom - clip.top).max(0) as usize;
            if cw > 0 && ch > 0 {
                let byte_len = st.vw as usize * st.vh as usize * 4;
                let back_slice = std::slice::from_raw_parts_mut(st.back_bits, byte_len);
                dim_bgra_rect_in_place(
                    back_slice,
                    st.vw as usize,
                    st.vh as usize,
                    (clip.left as usize, clip.top as usize, cw, ch),
                );
            }
            paint_confirm_exit_modal(st, target_dc);
        }
    }

    unsafe fn paint_confirm_exit_modal(st: &SelectorState, target_dc: HDC) {
        let layout = st.confirm_exit_layout();
        let (cl, ct, cr, cb) = layout.card;
        let (il, it, ir, ib) = layout.icon_box;
        let sc = st.scale;

        let _ = GdiFlush();
        {
            let mut surf = back_surface(st);

            // Modal card container with soft shadow and crisp dark-glass border.
            render::draw_aa_rounded_rect_card(
                &mut surf,
                cl as f32,
                ct as f32,
                cr as f32,
                cb as f32,
                12.0 * sc,
                (26, 26, 33),
                0.98,
                Some(((76, 76, 88), 1.0, 0.95)),
                ShadowStyle::card(sc),
            );

            // Warning icon badge.
            render::draw_aa_rounded_rect_card(
                &mut surf,
                il as f32,
                it as f32,
                ir as f32,
                ib as f32,
                8.0 * sc,
                (69, 44, 15),
                1.0,
                Some(((217, 119, 6), 1.0, 0.95)),
                ShadowStyle::NONE,
            );

            // Anti-aliased amber alert triangle + exclamation mark.
            let icx = (il + ir) as f32 * 0.5;
            let icy = (it + ib) as f32 * 0.5;
            let tri = [
                (icx, icy - 7.5 * sc),
                (icx + 7.5 * sc, icy + 6.5 * sc),
                (icx - 7.5 * sc, icy + 6.5 * sc),
            ];
            let amber = (251, 191, 36);
            render::draw_aa_polygon_stroke(
                &mut surf,
                &tri,
                true,
                1.8 * sc,
                amber,
                1.0,
                ShadowStyle::NONE,
            );
            render::draw_aa_capsule(
                &mut surf,
                icx,
                icy - 2.2 * sc,
                icx,
                icy + 1.6 * sc,
                0.9 * sc,
                amber,
                1.0,
                ShadowStyle::NONE,
            );
            render::draw_aa_circle(
                &mut surf,
                icx,
                icy + 4.2 * sc,
                1.1 * sc,
                amber,
                1.0,
                None,
                ShadowStyle::NONE,
            );

            // Buttons: "Keep editing" and "Discard & leave".
            let btn_radius = 7.0 * sc;
            for (btn, rect) in [
                (ConfirmExitBtn::Stay, layout.stay_btn),
                (ConfirmExitBtn::Leave, layout.leave_btn),
            ] {
                let hovered = st.confirm_exit_hover == Some(btn);
                let focused = st.confirm_exit_focus == btn;
                let (fill, border_col, border_w) = match btn {
                    ConfirmExitBtn::Stay => (
                        if hovered { (54, 54, 66) } else { (42, 42, 52) },
                        if focused {
                            (96, 165, 250)
                        } else if hovered {
                            (92, 92, 106)
                        } else {
                            (72, 72, 84)
                        },
                        if focused { 1.8 * sc } else { 1.0 },
                    ),
                    ConfirmExitBtn::Leave => (
                        if hovered {
                            (185, 28, 28)
                        } else {
                            (153, 27, 27)
                        },
                        if focused {
                            (252, 165, 165)
                        } else if hovered {
                            (248, 113, 113)
                        } else {
                            (220, 38, 38)
                        },
                        if focused { 1.8 * sc } else { 1.0 },
                    ),
                };
                render::draw_aa_rounded_rect_card(
                    &mut surf,
                    rect.0 as f32,
                    rect.1 as f32,
                    rect.2 as f32,
                    rect.3 as f32,
                    btn_radius,
                    fill,
                    1.0,
                    Some((border_col, border_w, 1.0)),
                    ShadowStyle::NONE,
                );
            }
        }

        // Title and subtitle text.
        let text_left = ir + st.sc(14);
        let text_right = cr - st.sc(20);
        SetBkMode(target_dc, TRANSPARENT);

        let prev_font = SelectObject(target_dc, HGDIOBJ(st.font.0));
        SetTextColor(target_dc, rgb(244, 244, 245));
        let mut title_w: Vec<u16> = "Leave capture region?".encode_utf16().collect();
        let mut title_rect = RECT {
            left: text_left,
            top: it - st.sc(1),
            right: text_right,
            bottom: it + st.sc(22),
        };
        let _ = DrawTextW(
            target_dc,
            &mut title_w,
            &mut title_rect,
            DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
        );

        SelectObject(target_dc, HGDIOBJ(st.small_font.0));
        SetTextColor(target_dc, rgb(161, 161, 170));
        let msg = confirm_exit_message(st.annotations.len());
        let mut msg_w: Vec<u16> = msg.encode_utf16().collect();
        let mut msg_rect = RECT {
            left: text_left,
            top: it + st.sc(24),
            right: text_right,
            bottom: layout.stay_btn.1 - st.sc(12),
        };
        let _ = DrawTextW(
            target_dc,
            &mut msg_w,
            &mut msg_rect,
            DT_LEFT | DT_WORDBREAK | DT_NOPREFIX,
        );

        // Subtle left-aligned keyboard hint aligned with buttons when space permits.
        let hint_left = cl + st.sc(20);
        let hint_right = layout.stay_btn.0 - st.sc(8);
        if hint_right - hint_left >= st.sc(64) {
            SetTextColor(target_dc, rgb(113, 113, 122));
            let mut hint_w: Vec<u16> = "Esc to stay".encode_utf16().collect();
            let mut hint_rect = RECT {
                left: hint_left,
                top: layout.stay_btn.1,
                right: hint_right,
                bottom: layout.stay_btn.3,
            };
            let _ = DrawTextW(
                target_dc,
                &mut hint_w,
                &mut hint_rect,
                DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
            );
        }

        // Button labels.
        for (btn, rect, label) in [
            (ConfirmExitBtn::Stay, layout.stay_btn, "Keep editing"),
            (ConfirmExitBtn::Leave, layout.leave_btn, "Discard & leave"),
        ] {
            SetTextColor(
                target_dc,
                match btn {
                    ConfirmExitBtn::Stay => rgb(244, 244, 245),
                    ConfirmExitBtn::Leave => rgb(255, 255, 255),
                },
            );
            let mut label_w: Vec<u16> = label.encode_utf16().collect();
            let mut br = RECT {
                left: rect.0,
                top: rect.1,
                right: rect.2,
                bottom: rect.3,
            };
            let _ = DrawTextW(
                target_dc,
                &mut label_w,
                &mut br,
                DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
            );
        }

        SelectObject(target_dc, prev_font);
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
                if st.phase == SelectionPhase::Adjusting {
                    st.commit_locked_with_action(hwnd, OverlayAction::Default);
                } else {
                    st.capture_monitor(hwnd, st.cursor_x, st.cursor_y);
                }
            }
            ToolbarItem::Cancel => {
                st.result = None;
                let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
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

        if msg == WM_CLOSE {
            let _ = DestroyWindow(hwnd);
            return LRESULT(0);
        }

        if msg == WM_NCDESTROY {
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
            return DefWindowProcW(hwnd, msg, wparam, lparam);
        }

        let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut SelectorState;
        if ptr.is_null() {
            return DefWindowProcW(hwnd, msg, wparam, lparam);
        }
        let st = &mut *ptr;

        match msg {
            WM_ERASEBKGND => LRESULT(1),
            WM_SETCURSOR => {
                let cur = if st.confirm_exit_open
                    || st.is_over_toolbar(st.cursor_x, st.cursor_y)
                    || st.is_over_action_bar(st.cursor_x, st.cursor_y)
                    || st.tb_dragging
                {
                    st.arrow_cursor
                } else if let Some(handle) = st.active_handle {
                    st.cursor_for_handle(handle)
                } else if st.phase == SelectionPhase::Adjusting && st.active_tool.is_region() {
                    if let Some(handle) = st.hit_test_adjust_handle(st.cursor_x, st.cursor_y) {
                        st.cursor_for_handle(handle)
                    } else {
                        st.cross_cursor
                    }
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
                    let clip = RECT {
                        left: ps.rcPaint.left.clamp(0, st.vw),
                        top: ps.rcPaint.top.clamp(0, st.vh),
                        right: ps.rcPaint.right.clamp(0, st.vw),
                        bottom: ps.rcPaint.bottom.clamp(0, st.vh),
                    };
                    let pw = clip.right - clip.left;
                    let ph = clip.bottom - clip.top;
                    if pw > 0 && ph > 0 {
                        let saved = SaveDC(st.back_dc);
                        let _ = IntersectClipRect(
                            st.back_dc,
                            clip.left,
                            clip.top,
                            clip.right,
                            clip.bottom,
                        );
                        paint_selector(st, st.back_dc, clip);
                        let _ = RestoreDC(st.back_dc, saved);
                        let _ = BitBlt(
                            hdc,
                            clip.left,
                            clip.top,
                            pw,
                            ph,
                            Some(st.back_dc),
                            clip.left,
                            clip.top,
                            SRCCOPY,
                        );
                    }
                }
                let _ = EndPaint(hwnd, &ps);
                LRESULT(0)
            }
            WM_MOUSEMOVE => {
                let x = low_word_i16(lparam).clamp(0, st.vw);
                let y = high_word_i16(lparam).clamp(0, st.vh);
                let old_x = st.cursor_x;
                let old_y = st.cursor_y;
                let old_hover = st.hover_item;
                let old_snap = st.hovered_snap;
                let old_hover_action = st.hover_action;
                let old_hover_handle = st.hover_handle;
                st.cursor_x = x;
                st.cursor_y = y;

                if st.confirm_exit_open {
                    let layout = st.confirm_exit_layout();
                    let next_hover = confirm_exit_hit_test(&layout, x, y);
                    if next_hover != st.confirm_exit_hover {
                        st.confirm_exit_hover = next_hover;
                        st.invalidate_confirm_exit_card(hwnd);
                    }
                    return LRESULT(0);
                }

                if st.tb_dragging {
                    let pad = st.sc(16);
                    let old_tr = st.toolbar_rect();
                    st.tb_x = (x - st.tb_drag_off_x).clamp(4, (st.vw - st.tb_w - 4).max(4));
                    st.tb_y = (y - st.tb_drag_off_y).clamp(4, (st.vh - st.tb_h - 4).max(4));
                    let new_tr = st.toolbar_rect();
                    for r in [old_tr, new_tr] {
                        invalidate_rect_clamped(
                            hwnd,
                            RECT {
                                left: r.left - pad,
                                top: r.top - pad,
                                right: r.right + pad,
                                bottom: r.bottom + pad,
                            },
                            st.vw,
                            st.vh,
                        );
                    }
                    return LRESULT(0);
                }

                if st.active_handle.is_some() {
                    st.apply_handle_drag(x, y);
                    let _ = InvalidateRect(Some(hwnd), None, false);
                    return LRESULT(0);
                }

                if !st.dragging {
                    st.hover_item = st.hit_test_toolbar(x, y);
                    st.hover_action = st.hit_test_action_bar(x, y);
                    st.hover_handle =
                        if st.phase == SelectionPhase::Adjusting && st.active_tool.is_region() {
                            st.hit_test_adjust_handle(x, y)
                                .filter(|&h| h != DragHandle::Move)
                        } else {
                            None
                        };
                    st.update_hover_snap();
                    invalidate_motion_dirty(
                        hwnd,
                        st,
                        old_x,
                        old_y,
                        old_hover,
                        old_snap,
                        old_hover_action,
                        old_hover_handle,
                    );
                } else {
                    st.hovered_snap = None;
                    st.hover_handle = None;
                    st.update_drag(x, y);
                    let _ = InvalidateRect(Some(hwnd), None, false);
                }

                LRESULT(0)
            }
            WM_LBUTTONDOWN => {
                let x = low_word_i16(lparam).clamp(0, st.vw);
                let y = high_word_i16(lparam).clamp(0, st.vh);
                st.cursor_x = x;
                st.cursor_y = y;

                if st.confirm_exit_open {
                    let layout = st.confirm_exit_layout();
                    match confirm_exit_hit_test(&layout, x, y) {
                        Some(ConfirmExitBtn::Stay) => st.close_confirm_exit(hwnd),
                        Some(ConfirmExitBtn::Leave) => st.discard_and_exit(hwnd),
                        None if !rect_contains(layout.card, x, y) => {
                            st.close_confirm_exit(hwnd);
                        }
                        None => {}
                    }
                    return LRESULT(0);
                }

                if let Some(idx) = st.hit_test_toolbar(x, y) {
                    handle_toolbar_click(st, hwnd, idx);
                    let _ = InvalidateRect(Some(hwnd), None, false);
                    return LRESULT(0);
                }

                if let Some(idx) = st.hit_test_action_bar(x, y) {
                    match ACTION_BAR_ITEMS[idx].action {
                        Some(action) => st.commit_locked_with_action(hwnd, action),
                        None => {
                            st.result = None;
                            let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
                        }
                    }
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

                // In Adjusting phase with a region tool: check resize handles / interior move first.
                if st.phase == SelectionPhase::Adjusting && st.active_tool.is_region() {
                    if let Some(handle) = st.hit_test_adjust_handle(x, y) {
                        st.active_handle = Some(handle);
                        st.handle_drag_origin = (x, y);
                        st.handle_orig_rect = st.locked_rect.unwrap_or((0, 0, 0, 0));
                        SetCapture(hwnd.0);
                        let _ = InvalidateRect(Some(hwnd), None, false);
                        return LRESULT(0);
                    }
                    // Clicking outside the locked region starts a brand-new selection drag.
                    st.phase = SelectionPhase::Idle;
                    st.locked_rect = None;
                    st.locked_polygon.clear();
                    st.hover_action = None;
                }

                st.snap_on_down = st.hovered_snap;
                st.dragging = true;
                if st.active_tool.is_region() {
                    st.phase = SelectionPhase::Dragging;
                }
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
                if st.confirm_exit_open {
                    return LRESULT(0);
                }
                if st.tb_dragging {
                    st.tb_dragging = false;
                    let _ = ReleaseCapture();
                    let _ = InvalidateRect(Some(hwnd), None, false);
                    return LRESULT(0);
                }
                if st.active_handle.is_some() {
                    st.active_handle = None;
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
                    let drag_dist = (x - st.start_x).abs().max((y - st.start_y).abs());
                    let snap_click = if st.active_tool == Tool::RegionRect && drag_dist < 4 {
                        st.snap_on_down.take()
                    } else {
                        st.snap_on_down = None;
                        None
                    };
                    let chosen_rect = snap_click.or_else(|| st.selection_rect());
                    st.dragging = false;
                    if let Some((rx, ry, rw, rh)) = chosen_rect {
                        if rw >= 4 && rh >= 4 {
                            if shape == CaptureShape::Freehand {
                                let rel_poly: Vec<(i32, i32)> = st
                                    .freehand_pts
                                    .iter()
                                    .map(|&(px, py)| (px - rx, py - ry))
                                    .collect();
                                if !polygon_has_pixels(&rel_poly, rh as usize) {
                                    st.phase = SelectionPhase::Idle;
                                    st.freehand_pts.clear();
                                    let _ = InvalidateRect(Some(hwnd), None, false);
                                    return LRESULT(0);
                                }
                            }
                            if st.confirm_selection {
                                st.phase = SelectionPhase::Adjusting;
                                st.locked_rect = Some((rx, ry, rw, rh));
                                st.locked_shape = shape;
                                st.locked_polygon = if shape == CaptureShape::Freehand {
                                    st.freehand_pts.clone()
                                } else {
                                    Vec::new()
                                };
                                st.freehand_pts.clear();
                                st.hovered_snap = None;
                                let _ = InvalidateRect(Some(hwnd), None, false);
                                return LRESULT(0);
                            }
                            let polygon = if shape == CaptureShape::Freehand {
                                st.freehand_pts
                                    .iter()
                                    .map(|&(px, py)| (px - rx, py - ry))
                                    .collect()
                            } else {
                                Vec::new()
                            };
                            st.result = Some(CaptureOutcome {
                                rect: (rx, ry, rw as u32, rh as u32),
                                shape,
                                polygon,
                                action: OverlayAction::Default,
                            });
                            let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
                            return LRESULT(0);
                        }
                    }
                    st.phase = SelectionPhase::Idle;
                    st.freehand_pts.clear();
                } else {
                    st.dragging = false;
                    st.snap_on_down = None;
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
                if st.confirm_exit_open {
                    return LRESULT(0);
                }
                let x = low_word_i16(lparam).clamp(0, st.vw);
                let y = high_word_i16(lparam).clamp(0, st.vh);
                if st.is_over_toolbar(x, y)
                    || st.is_over_action_bar(x, y)
                    || !st.active_tool.is_region()
                {
                    return LRESULT(0);
                }
                if st.phase == SelectionPhase::Adjusting {
                    if let Some((sx, sy, sw, sh)) = st.locked_rect {
                        if x >= sx && x < sx + sw && y >= sy && y < sy + sh {
                            st.commit_locked_with_action(hwnd, OverlayAction::Default);
                            return LRESULT(0);
                        }
                    }
                }
                st.capture_monitor(hwnd, x, y);
                LRESULT(0)
            }
            WM_RBUTTONDOWN => {
                if st.confirm_exit_open {
                    let x = low_word_i16(lparam).clamp(0, st.vw);
                    let y = high_word_i16(lparam).clamp(0, st.vh);
                    let layout = st.confirm_exit_layout();
                    if !rect_contains(layout.card, x, y) {
                        st.close_confirm_exit(hwnd);
                    }
                    st.right_click_cancel_exit = false;
                    return LRESULT(0);
                }
                if st.dragging || st.active_handle.is_some() {
                    let _ = ReleaseCapture();
                    st.dragging = false;
                    st.active_handle = None;
                    st.active_annotation = None;
                    st.freehand_pts.clear();
                    if st.locked_rect.is_none() {
                        st.phase = SelectionPhase::Idle;
                    }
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
                if st.phase == SelectionPhase::Adjusting {
                    st.phase = SelectionPhase::Idle;
                    st.locked_rect = None;
                    st.locked_polygon.clear();
                    st.hover_action = None;
                    st.right_click_cancel_exit = false;
                    st.update_hover_snap();
                    let _ = InvalidateRect(Some(hwnd), None, false);
                    return LRESULT(0);
                }
                st.right_click_cancel_exit = true;
                LRESULT(0)
            }
            WM_RBUTTONUP => {
                if st.confirm_exit_open {
                    st.right_click_cancel_exit = false;
                    return LRESULT(0);
                }
                let should_exit = st.right_click_cancel_exit;
                st.right_click_cancel_exit = false;
                if should_exit {
                    st.request_exit(hwnd);
                }
                LRESULT(0)
            }
            WM_KEYUP => {
                if wparam.0 as i32 == VK_MENU_CODE {
                    let old_snap = st.hovered_snap;
                    st.update_hover_snap();
                    if old_snap != st.hovered_snap {
                        let _ = InvalidateRect(Some(hwnd), None, false);
                    }
                }
                LRESULT(0)
            }
            WM_KEYDOWN => {
                let vk = wparam.0 as u16;
                if st.confirm_exit_open {
                    match vk {
                        VK_ESCAPE_CODE => {
                            st.close_confirm_exit(hwnd);
                        }
                        VK_TAB_CODE | VK_LEFT_CODE | VK_RIGHT_CODE => {
                            st.confirm_exit_focus = match st.confirm_exit_focus {
                                ConfirmExitBtn::Stay => ConfirmExitBtn::Leave,
                                ConfirmExitBtn::Leave => ConfirmExitBtn::Stay,
                            };
                            st.invalidate_confirm_exit_card(hwnd);
                        }
                        VK_RETURN_CODE | VK_SPACE_CODE => match st.confirm_exit_focus {
                            ConfirmExitBtn::Stay => st.close_confirm_exit(hwnd),
                            ConfirmExitBtn::Leave => st.discard_and_exit(hwnd),
                        },
                        _ => {}
                    }
                    return LRESULT(0);
                }
                let ctrl = (GetKeyState(VK_CONTROL_CODE) as u16 & 0x8000) != 0;
                let shift = (GetKeyState(VK_SHIFT_CODE) as u16 & 0x8000) != 0;
                if vk as i32 == VK_MENU_CODE {
                    let old_snap = st.hovered_snap;
                    st.update_hover_snap();
                    if old_snap != st.hovered_snap {
                        let _ = InvalidateRect(Some(hwnd), None, false);
                    }
                    return LRESULT(0);
                }
                if vk == VK_ESCAPE_CODE {
                    st.request_exit(hwnd);
                    return LRESULT(0);
                }
                if st.dragging || st.tb_dragging || st.active_handle.is_some() {
                    return LRESULT(0);
                }
                if st.phase == SelectionPhase::Adjusting {
                    let step = if shift { 10 } else { 1 };
                    match vk {
                        VK_RETURN_CODE => {
                            st.commit_locked_with_action(hwnd, OverlayAction::Default);
                            return LRESULT(0);
                        }
                        VK_LEFT_CODE => {
                            st.nudge_locked_rect(-step, 0, ctrl);
                            let _ = InvalidateRect(Some(hwnd), None, false);
                            return LRESULT(0);
                        }
                        VK_RIGHT_CODE => {
                            st.nudge_locked_rect(step, 0, ctrl);
                            let _ = InvalidateRect(Some(hwnd), None, false);
                            return LRESULT(0);
                        }
                        VK_UP_CODE => {
                            st.nudge_locked_rect(0, -step, ctrl);
                            let _ = InvalidateRect(Some(hwnd), None, false);
                            return LRESULT(0);
                        }
                        VK_DOWN_CODE => {
                            st.nudge_locked_rect(0, step, ctrl);
                            let _ = InvalidateRect(Some(hwnd), None, false);
                            return LRESULT(0);
                        }
                        k if ctrl && k == b'C' as u16 => {
                            st.commit_locked_with_action(hwnd, OverlayAction::CopyOnly);
                            return LRESULT(0);
                        }
                        k if ctrl && k == b'P' as u16 => {
                            st.commit_locked_with_action(hwnd, OverlayAction::PinToScreen);
                            return LRESULT(0);
                        }
                        k if ctrl && k == b'E' as u16 => {
                            st.commit_locked_with_action(hwnd, OverlayAction::OpenInEditor);
                            return LRESULT(0);
                        }
                        k if !ctrl && k == b'Q' as u16 => {
                            st.commit_locked_with_action(hwnd, OverlayAction::ScanQr);
                            return LRESULT(0);
                        }
                        _ => {}
                    }
                } else if vk == VK_RETURN_CODE {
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
                let alt = (GetKeyState(VK_MENU_CODE) as u16 & 0x8000) != 0;
                if !ctrl && !alt {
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
                        st.update_hover_snap();
                        let _ = InvalidateRect(Some(hwnd), None, false);
                    }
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

    /// ShareX-style instant native Win32 region selector with floating toolbar,
    /// DWM hover-snap, post-select adjust handles & action bar, and dirty-rect repaint.
    pub fn select_region_native(
        config: &ScreenshotConfig,
    ) -> Result<Option<(RgbaImage, SavedRegion, OverlayAction)>, String> {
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

            // 1. Freeze desktop instantly in a DIB section, overlapping window enumeration on a worker thread.
            let snap_thread = if config.region_window_snap {
                let my_pid = std::process::id();
                Some(std::thread::spawn(move || {
                    enumerate_snap_windows(vx, vy, vw, vh, Some(my_pid))
                }))
            } else {
                None
            };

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

            // 3. Dimmed working DIB section (~50% brightness via parallel word-level bit shift).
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
            let step_font = OwnedFont(CreateFontW(
                scale_px(16, scale),
                0,
                0,
                0,
                FW_BOLD.0 as i32,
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
            let size_all_cursor = LoadCursorW(None, IDC_SIZEALL).unwrap_or_default();
            let size_nwse_cursor = LoadCursorW(None, IDC_SIZENWSE).unwrap_or_default();
            let size_nesw_cursor = LoadCursorW(None, IDC_SIZENESW).unwrap_or_default();
            let size_we_cursor = LoadCursorW(None, IDC_SIZEWE).unwrap_or_default();
            let size_ns_cursor = LoadCursorW(None, IDC_SIZENS).unwrap_or_default();

            let mut cur_pt = POINT::default();
            let _ = GetCursorPos(&mut cur_pt);
            let cx = (cur_pt.x - vx).clamp(0, vw);
            let cy = (cur_pt.y - vy).clamp(0, vh);

            if config.region_dim_background {
                dim_bgra_full_parallel(
                    work_dib.as_slice(),
                    dim_dib.as_slice_mut(),
                    vw as usize,
                    vh as usize,
                );
            }

            let snap_windows = snap_thread.and_then(|h| h.join().ok()).unwrap_or_default();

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
                step_font: step_font.0,
                cross_cursor,
                arrow_cursor,
                size_all_cursor,
                size_nwse_cursor,
                size_nesw_cursor,
                size_we_cursor,
                size_ns_cursor,
                show_crosshair: config.region_show_crosshair,
                show_magnifier: config.region_show_magnifier,
                dim_background: config.region_dim_background,
                window_snap: config.region_window_snap,
                confirm_selection: config.region_confirm_selection,
                snap_windows,
                hovered_snap: None,
                snap_on_down: None,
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
                hover_action: None,
                hover_handle: None,
                active_tool: Tool::RegionRect,
                color_idx: 0,
                stroke_idx: 1, // 4px default
                step_counter: 1,
                annotations: Vec::new(),
                active_annotation: None,
                phase: SelectionPhase::Idle,
                dragging: false,
                locked_rect: None,
                locked_shape: CaptureShape::Rect,
                locked_polygon: Vec::new(),
                active_handle: None,
                handle_drag_origin: (0, 0),
                handle_orig_rect: (0, 0, 0, 0),
                right_click_cancel_exit: false,
                confirm_exit_open: false,
                confirm_exit_hover: None,
                confirm_exit_focus: ConfirmExitBtn::Stay,
                confirm_exit_monitor: RECT::default(),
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
            state.update_hover_snap();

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
                Ok(Some((img, saved, outcome.action)))
            } else {
                Ok(None)
            }
        }
    }
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Debug, Clone, Copy)]
pub(crate) struct DisplayBounds {
    pub origin_px: (i32, i32),
    pub origin_logical: (i32, i32),
    pub size_px: (u32, u32),
    pub scale: f64,
}

#[derive(Debug, Clone)]
pub(crate) struct CaptureRegionResult {
    pub region: SavedRegion,
    /// On macOS, logical point bounds suitable for `/usr/sbin/screencapture -R`.
    pub logical_rect: Option<(i32, i32, u32, u32)>,
}

/// Converts a matched physical-pixel region on a monitor into global logical
/// points suitable for macOS `/usr/sbin/screencapture -R x,y,w,h`.
#[cfg(any(target_os = "macos", test))]
pub(crate) fn physical_to_logical_rect(
    region: SavedRegion,
    monitor_origin_px: (i32, i32),
    monitor_origin_logical: (i32, i32),
    monitor_scale: f64,
) -> (i32, i32, u32, u32) {
    let scale = if monitor_scale.is_finite() && monitor_scale > 0.0 {
        monitor_scale
    } else {
        1.0
    };
    let offset_x = f64::from(region.x.saturating_sub(monitor_origin_px.0));
    let offset_y = f64::from(region.y.saturating_sub(monitor_origin_px.1));
    let lx = monitor_origin_logical
        .0
        .saturating_add((offset_x / scale).round() as i32);
    let ly = monitor_origin_logical
        .1
        .saturating_add((offset_y / scale).round() as i32);
    let lw = (f64::from(region.width) / scale).round().max(1.0) as u32;
    let lh = (f64::from(region.height) / scale).round().max(1.0) as u32;
    (lx, ly, lw, lh)
}

#[cfg(any(target_os = "macos", test))]
#[inline]
fn rgb_l1_dist(a: [u8; 3], b: [u8; 3]) -> u32 {
    u32::from(a[0].abs_diff(b[0])) + u32::from(a[1].abs_diff(b[1])) + u32::from(a[2].abs_diff(b[2]))
}

/// Recovers the pixel `(x, y)` origin of `crop` inside `full` using sampled
/// RGB points with tolerance for small changes (e.g. cursor/caret/clock).
/// Returns `None` if `crop` is larger than `full`, visually uniform (ambiguous
/// location), or matches multiple distant locations identically.
#[cfg(any(target_os = "macos", test))]
pub(crate) fn locate_crop_in_snapshot(full: &RgbaImage, crop: &RgbaImage) -> Option<(u32, u32)> {
    const ANCHOR_TOL: u32 = 16;
    const MIN_CONTRAST: u32 = 18;
    const GRID_SIDE: usize = 8;

    let (fw, fh) = full.dimensions();
    let (cw, ch) = crop.dimensions();
    if cw == 0 || ch == 0 || cw > fw || ch > fh {
        return None;
    }

    let crop_raw = crop.as_raw();
    let full_raw = full.as_raw();
    let cw_usize = cw as usize;
    let fw_usize = fw as usize;

    let pad_x = (cw / 16).min(cw.saturating_sub(1) / 2);
    let pad_y = (ch / 16).min(ch.saturating_sub(1) / 2);
    let span_x = cw.saturating_sub(pad_x * 2).max(1);
    let span_y = ch.saturating_sub(pad_y * 2).max(1);

    let nx = (span_x as usize).min(GRID_SIDE);
    let ny = (span_y as usize).min(GRID_SIDE);

    let mut samples: Vec<(u32, u32, [u8; 3])> = Vec::with_capacity(nx * ny);
    let mut sum_r = 0u64;
    let mut sum_g = 0u64;
    let mut sum_b = 0u64;
    for iy in 0..ny {
        let sy = if ny == 1 {
            pad_y
        } else {
            pad_y + ((span_y - 1) as u64 * iy as u64 / (ny - 1) as u64) as u32
        };
        for ix in 0..nx {
            let sx = if nx == 1 {
                pad_x
            } else {
                pad_x + ((span_x - 1) as u64 * ix as u64 / (nx - 1) as u64) as u32
            };
            let idx = (sy as usize * cw_usize + sx as usize) * 4;
            let rgb = [crop_raw[idx], crop_raw[idx + 1], crop_raw[idx + 2]];
            sum_r += u64::from(rgb[0]);
            sum_g += u64::from(rgb[1]);
            sum_b += u64::from(rgb[2]);
            samples.push((sx, sy, rgb));
        }
    }
    let total = samples.len();
    if total < 2 {
        return None;
    }

    let mean = [
        (sum_r / total as u64) as u8,
        (sum_g / total as u64) as u8,
        (sum_b / total as u64) as u8,
    ];

    let mut anchor0_idx = 0usize;
    let mut best_d0 = 0u32;
    for (i, &(_, _, rgb)) in samples.iter().enumerate() {
        let d = rgb_l1_dist(rgb, mean);
        if d > best_d0 {
            best_d0 = d;
            anchor0_idx = i;
        }
    }
    if best_d0 < MIN_CONTRAST / 2 {
        return None;
    }

    let a0 = samples[anchor0_idx];
    let mut anchor1_idx = anchor0_idx;
    let mut best_d1 = 0u32;
    for (i, &(_, _, rgb)) in samples.iter().enumerate() {
        if i == anchor0_idx {
            continue;
        }
        let d = rgb_l1_dist(rgb, a0.2);
        if d > best_d1 {
            best_d1 = d;
            anchor1_idx = i;
        }
    }
    if best_d1 < MIN_CONTRAST {
        return None;
    }
    let a1 = samples[anchor1_idx];
    let min_matches = (total * 9).div_ceil(10);

    let max_x = fw - cw;
    let max_y = fh - ch;

    let mut best: Option<(u32, u32, usize, u64)> = None;
    let mut ambiguous = false;

    for fy in 0..=max_y {
        let row0 = (fy + a0.1) as usize * fw_usize;
        let row1 = (fy + a1.1) as usize * fw_usize;
        for fx in 0..=max_x {
            let idx0 = (row0 + (fx + a0.0) as usize) * 4;
            let p0 = [full_raw[idx0], full_raw[idx0 + 1], full_raw[idx0 + 2]];
            let m0 = rgb_l1_dist(p0, a0.2) <= ANCHOR_TOL;
            let m1 = if m0 {
                true
            } else {
                let idx1 = (row1 + (fx + a1.0) as usize) * 4;
                let p1 = [full_raw[idx1], full_raw[idx1 + 1], full_raw[idx1 + 2]];
                rgb_l1_dist(p1, a1.2) <= ANCHOR_TOL
            };
            if !m0 && !m1 {
                continue;
            }

            let mut matched = 0usize;
            let mut total_err = 0u64;
            let max_misses = total - min_matches;
            let mut misses = 0usize;
            for &(sx, sy, rgb) in &samples {
                let fidx = ((fy + sy) as usize * fw_usize + (fx + sx) as usize) * 4;
                let fpix = [full_raw[fidx], full_raw[fidx + 1], full_raw[fidx + 2]];
                let d = rgb_l1_dist(fpix, rgb);
                total_err += u64::from(d);
                if d <= ANCHOR_TOL {
                    matched += 1;
                } else {
                    misses += 1;
                    if misses > max_misses {
                        break;
                    }
                }
            }
            if matched < min_matches {
                continue;
            }

            match best {
                None => {
                    best = Some((fx, fy, matched, total_err));
                    ambiguous = false;
                }
                Some((bx, by, bmatched, berr)) => {
                    let far = fx.abs_diff(bx) > 4 || fy.abs_diff(by) > 4;
                    if matched > bmatched || (matched == bmatched && total_err < berr) {
                        ambiguous = false;
                        best = Some((fx, fy, matched, total_err));
                    } else if far && matched == bmatched && total_err == berr {
                        ambiguous = true;
                    }
                }
            }
        }
    }

    if ambiguous {
        return None;
    }
    best.map(|(x, y, _, _)| (x, y))
}

#[cfg(target_os = "macos")]
pub(crate) mod platform {
    use super::{
        locate_crop_in_snapshot, physical_to_logical_rect, CaptureRegionResult, DisplayBounds,
        OverlayAction, SavedRegion, ScreenshotConfig,
    };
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

    fn capture_display_snapshot(display_index: usize) -> Option<RgbaImage> {
        let tmp = tempfile::Builder::new().suffix(".png").tempfile().ok()?;
        let tmp_path = tmp.path().to_string_lossy().to_string();
        let output = Command::new("/usr/sbin/screencapture")
            .arg("-D")
            .arg(display_index.to_string())
            .arg("-x")
            .arg("-t")
            .arg("png")
            .arg(&tmp_path)
            .output()
            .ok()?;
        if !output.status.success() {
            return None;
        }
        let bytes = std::fs::read(tmp.path()).ok()?;
        if bytes.is_empty() {
            return None;
        }
        image::load_from_memory(&bytes)
            .ok()
            .map(|img| img.to_rgba8())
    }

    fn match_region_to_snapshots(
        crop: &RgbaImage,
        snapshots: &[(usize, RgbaImage)],
        displays: &[DisplayBounds],
    ) -> Option<(SavedRegion, (i32, i32, u32, u32))> {
        for (idx, snap) in snapshots {
            let Some((mx, my)) = locate_crop_in_snapshot(snap, crop) else {
                continue;
            };
            let snap_dims = snap.dimensions();
            let display = displays
                .get(idx.saturating_sub(1))
                .filter(|d| d.size_px == snap_dims)
                .or_else(|| displays.iter().find(|d| d.size_px == snap_dims))
                .or_else(|| displays.get(idx.saturating_sub(1)))
                .copied()
                .unwrap_or(DisplayBounds {
                    origin_px: (0, 0),
                    origin_logical: (0, 0),
                    size_px: snap_dims,
                    scale: 1.0,
                });
            let region = SavedRegion {
                x: display.origin_px.0.saturating_add(mx as i32),
                y: display.origin_px.1.saturating_add(my as i32),
                width: crop.width(),
                height: crop.height(),
            };
            let logical = physical_to_logical_rect(
                region.clone(),
                display.origin_px,
                display.origin_logical,
                display.scale,
            );
            return Some((region, logical));
        }
        None
    }

    pub fn select_region_for_recording(
        config: &ScreenshotConfig,
        displays: &[DisplayBounds],
    ) -> Result<Option<CaptureRegionResult>, String> {
        let count = displays.len().max(1);
        let mut snapshots: Vec<(usize, RgbaImage)> = Vec::with_capacity(count);
        for idx in 1..=count {
            if let Some(snap) = capture_display_snapshot(idx) {
                snapshots.push((idx, snap));
            }
        }
        let Some((img, _fallback_region, _action)) = select_region_native(config)? else {
            return Ok(None);
        };
        let Some((region, logical_rect)) = match_region_to_snapshots(&img, &snapshots, displays)
        else {
            return Err(
                "Could not determine the selected screen region on macOS. Select an area with distinct static content and try again."
                    .to_string(),
            );
        };
        Ok(Some(CaptureRegionResult {
            region,
            logical_rect: Some(logical_rect),
        }))
    }

    pub fn select_region_native(
        config: &ScreenshotConfig,
    ) -> Result<Option<(RgbaImage, SavedRegion, OverlayAction)>, String> {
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
        Ok(Some((img, saved, OverlayAction::Default)))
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

#[cfg(target_os = "windows")]
pub(crate) fn select_region_for_recording(
    config: &ScreenshotConfig,
    _displays: &[DisplayBounds],
) -> Result<Option<CaptureRegionResult>, String> {
    Ok(
        platform::select_region_native(config)?.map(|(_image, region, _action)| {
            CaptureRegionResult {
                region,
                logical_rect: None,
            }
        }),
    )
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn select_region_for_recording(
    config: &ScreenshotConfig,
    displays: &[DisplayBounds],
) -> Result<Option<CaptureRegionResult>, String> {
    platform::select_region_for_recording(config, displays)
}

#[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
pub(crate) mod platform {
    use super::{CaptureRegionResult, DisplayBounds, OverlayAction, SavedRegion, ScreenshotConfig};
    use image::RgbaImage;

    pub fn wait_for_compositor() {}

    pub fn select_region_for_recording(
        _config: &ScreenshotConfig,
        _displays: &[DisplayBounds],
    ) -> Result<Option<CaptureRegionResult>, String> {
        Err("Screen capture is currently supported on Windows and macOS.".to_string())
    }

    pub fn select_region_native(
        _config: &ScreenshotConfig,
    ) -> Result<Option<(RgbaImage, SavedRegion, OverlayAction)>, String> {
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

#[cfg(windows)]
pub(crate) fn capture_screen_rect(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    include_cursor: bool,
) -> Result<RgbaImage, String> {
    platform::capture_rect(x, y, width, height, include_cursor)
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
        .map(|img| Some((img, region.clone(), OverlayAction::Default))),
        None => platform::select_region_native(&config),
    };
    if let Some(win) = hidden {
        let _ = win.show();
        if from_main_ui {
            let _ = win.set_focus();
        }
    }
    let Some((img, region, action)) = captured? else {
        return Ok(None);
    };
    let screen_origin = if cfg!(target_os = "windows") {
        Some((region.x, region.y))
    } else {
        None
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
    finalize_capture(app, &config, img, mode, action, screen_origin, warnings).map(Some)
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
            if action_id == HOTKEY_RECORD_REGION {
                if let Err(err) = crate::hotkeys::register_action(
                    app,
                    action_id,
                    &binding.shortcut,
                    crate::screen_recorder::trigger_hotkey_record_region,
                ) {
                    eprintln!("{err}");
                }
            } else if let Some(mode) = mode_for_hotkey_id(action_id) {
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
    tauri::async_runtime::spawn_blocking(move || {
        if !path.is_file() {
            return Ok(None);
        }
        let bytes = fs::read(&path).map_err(|e| format!("Failed reading thumbnail: {e}"))?;
        Ok(Some(format!(
            "data:image/jpeg;base64,{}",
            BASE64.encode(bytes)
        )))
    })
    .await
    .map_err(|_| "Thumbnail task failed.".to_string())?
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
            let png = encode_image(&decoded, ScreenshotFormat::Png, 90, PngCompression::Fast)?;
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
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    delete_file: bool,
) -> Result<(), String> {
    crate::require_main_or_screenshot_aux_window(&window)?;
    if !is_valid_entry_id(&id) {
        return Err("Invalid screenshot ID.".to_string());
    }
    let meta_dir = state.storage.meta_dir();
    let app_clone = app.clone();
    let id_clone = id.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app_clone.state::<ScreenshotRuntime>();
        history::remove_entries(
            &runtime,
            &meta_dir,
            Some(vec![id_clone]),
            delete_file,
            false,
        )
    })
    .await
    .map_err(|_| "Delete screenshot task failed.".to_string())??;
    let _ = app.emit("screenshot-deleted", &id);
    Ok(())
}

#[tauri::command]
pub async fn clear_screenshot_history(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    delete_files: bool,
    ids: Option<Vec<String>>,
    keep_pinned: Option<bool>,
) -> Result<Vec<String>, String> {
    crate::require_main_window(&window)?;
    let meta_dir = state.storage.meta_dir();
    let keep = keep_pinned.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<ScreenshotRuntime>();
        history::remove_entries(&runtime, &meta_dir, ids, delete_files, keep)
    })
    .await
    .map_err(|_| "Clear history task failed.".to_string())?
}

#[tauri::command]
pub async fn toggle_screenshot_pin(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    pinned: bool,
) -> Result<(), String> {
    crate::require_main_window(&window)?;
    if !is_valid_entry_id(&id) {
        return Err("Invalid screenshot ID.".to_string());
    }
    let meta_dir = state.storage.meta_dir();
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<ScreenshotRuntime>();
        history::set_entries_pinned(&runtime, &meta_dir, &[id], pinned).map(|_| ())
    })
    .await
    .map_err(|_| "Toggle pin task failed.".to_string())?
}

#[tauri::command]
pub async fn set_screenshots_pinned(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    ids: Vec<String>,
    pinned: bool,
) -> Result<Vec<String>, String> {
    crate::require_main_window(&window)?;
    if ids.iter().any(|id| !is_valid_entry_id(id)) {
        return Err("Invalid screenshot ID.".to_string());
    }
    let meta_dir = state.storage.meta_dir();
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<ScreenshotRuntime>();
        history::set_entries_pinned(&runtime, &meta_dir, &ids, pinned)
    })
    .await
    .map_err(|_| "Batch pin task failed.".to_string())?
}

#[tauri::command]
pub async fn rename_screenshot_entry(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    new_stem: String,
) -> Result<ScreenshotHistoryItem, String> {
    crate::require_main_window(&window)?;
    if !is_valid_entry_id(&id) {
        return Err("Invalid screenshot ID.".to_string());
    }
    let meta_dir = state.storage.meta_dir();
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<ScreenshotRuntime>();
        history::rename_entry(&runtime, &meta_dir, &id, &new_stem)
    })
    .await
    .map_err(|_| "Rename screenshot task failed.".to_string())?
}

#[tauri::command]
pub async fn copy_screenshot_text(window: WebviewWindow, text: String) -> Result<(), String> {
    crate::require_main_or_screenshot_aux_window(&window)?;
    if text.len() > 64 * 1024 {
        return Err("Text is too large to copy.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || copy_text_to_clipboard(&text))
        .await
        .map_err(|_| "Copy text task failed.".to_string())?
}

#[tauri::command]
pub async fn scan_screenshot_qr(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<crate::qr_tools::QrDecodedItem>, String> {
    crate::require_main_or_screenshot_aux_window(&window)?;
    if !is_valid_entry_id(&id) {
        return Err("Invalid screenshot ID.".to_string());
    }
    let meta_dir = state.storage.meta_dir();
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = match read_screenshot(&meta_dir, &id) {
            Ok((b, _)) => b,
            Err(_) => {
                let thumb_path = screenshot_thumb_path(&meta_dir, &id);
                fs::read(&thumb_path)
                    .map_err(|_| "Screenshot image is no longer available.".to_string())?
            }
        };
        let dyn_img = image::load_from_memory(&bytes)
            .map_err(|e| format!("Could not decode screenshot image: {e}"))?;
        Ok(crate::qr_tools::decode_qr_from_dynamic_image(&dyn_img))
    })
    .await
    .map_err(|_| "QR scan task failed.".to_string())?
}

#[tauri::command]
pub async fn copy_screenshot_image(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    crate::require_main_or_screenshot_aux_window(&window)?;
    if !is_valid_entry_id(&id) {
        return Err("Invalid screenshot ID.".to_string());
    }
    let meta_dir = state.storage.meta_dir();
    tauri::async_runtime::spawn_blocking(move || {
        let (bytes, _) = read_screenshot(&meta_dir, &id)?;
        let rgba = image::load_from_memory(&bytes)
            .map_err(|e| format!("Could not decode screenshot image: {e}"))?
            .into_rgba8();
        copy_rgba_to_clipboard(window.app_handle(), &rgba)
    })
    .await
    .map_err(|_| "Copy image task failed.".to_string())?
}

#[tauri::command]
pub async fn copy_screenshot_beautified(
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
    let cfg = load_config(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (bytes, _) = read_screenshot(&meta_dir, &id)?;
        let rgba = image::load_from_memory(&bytes)
            .map_err(|e| format!("Could not decode screenshot image: {e}"))?
            .into_rgba8();
        let framed = beautify_rgba(rgba, &cfg.beautify)?;
        copy_rgba_to_clipboard(&app, &framed)
    })
    .await
    .map_err(|_| "Copy beautified image task failed.".to_string())?
}

#[tauri::command]
pub fn copy_screenshot_path(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
    format: Option<ScreenshotFormat>,
) -> Result<(), String> {
    crate::require_main_or_screenshot_aux_window(&window)?;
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
    crate::require_main_or_screenshot_aux_window(&window)?;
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
    let is_record = action_id == HOTKEY_RECORD_REGION;
    let mode_opt = mode_for_hotkey_id(&action_id);
    if !is_record && mode_opt.is_none() {
        return Err(format!("Unknown screenshot hotkey action: {action_id}"));
    }

    let trimmed = shortcut.trim().to_string();
    if enabled && trimmed.is_empty() {
        return Err("Record or enter a shortcut before enabling it.".into());
    }
    let registry = app.state::<crate::hotkeys::HotkeyRegistry>();
    let previous = registry.status(&action_id);
    let apply = |shortcut: Option<&str>| {
        if let Some(key) = shortcut {
            if is_record {
                crate::hotkeys::register_action(
                    &app,
                    &action_id,
                    key,
                    crate::screen_recorder::trigger_hotkey_record_region,
                )?;
            } else if let Some(mode) = mode_opt {
                crate::hotkeys::register_action(&app, &action_id, key, move |handle| {
                    spawn_hotkey_capture(handle, mode)
                })?;
            }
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
        let png = encode_image(&img, ScreenshotFormat::Png, 90, PngCompression::Fast).unwrap();
        assert!(png.starts_with(&[137, 80, 78, 71]));
        let jpg = encode_image(&img, ScreenshotFormat::Jpeg, 85, PngCompression::Fast).unwrap();
        assert!(jpg.starts_with(&[0xFF, 0xD8]));
        let webp = encode_image(&img, ScreenshotFormat::Webp, 90, PngCompression::Fast).unwrap();
        assert!(webp.starts_with(b"RIFF"));
        let bmp = encode_image(&img, ScreenshotFormat::Bmp, 90, PngCompression::Fast).unwrap();
        assert!(bmp.starts_with(b"BM"));
        let gif = encode_image(&img, ScreenshotFormat::Gif, 90, PngCompression::Fast).unwrap();
        assert!(gif.starts_with(b"GIF8"));
        let tiff = encode_image(&img, ScreenshotFormat::Tiff, 90, PngCompression::Fast).unwrap();
        assert!(tiff.starts_with(b"II*\0") || tiff.starts_with(b"MM\0*"));
    }

    #[test]
    fn fast_png_encoding_and_simd_thumbnail_generation() {
        let dir = tempfile::tempdir().unwrap();
        let img = RgbaImage::from_fn(960, 640, |x, y| {
            image::Rgba([(x % 255) as u8, (y % 255) as u8, ((x + y) % 255) as u8, 255])
        });
        let fast = encode_image(&img, ScreenshotFormat::Png, 90, PngCompression::Fast).unwrap();
        let bal = encode_image(&img, ScreenshotFormat::Png, 90, PngCompression::Balanced).unwrap();
        let best = encode_image(&img, ScreenshotFormat::Png, 90, PngCompression::Best).unwrap();
        assert!(fast.starts_with(&[137, 80, 78, 71]));
        assert!(bal.starts_with(&[137, 80, 78, 71]));
        assert!(best.starts_with(&[137, 80, 78, 71]));

        let (ok, data_url) = write_thumbnail(dir.path(), "simd-shot", &img).unwrap();
        assert!(ok);
        let url = data_url.expect("data URL returned");
        assert!(url.starts_with("data:image/jpeg;base64,"));
        let thumb_bytes = fs::read(screenshot_thumb_path(dir.path(), "simd-shot")).unwrap();
        let decoded = image::load_from_memory(&thumb_bytes).unwrap();
        assert!(decoded.width() <= THUMB_MAX_WIDTH);
        assert!(decoded.height() <= THUMB_MAX_HEIGHT);
    }

    #[test]
    fn scan_qr_from_captured_rgba() {
        let code = qrcode::QrCode::new("https://luremo.dev/qr-test").unwrap();
        let w = code.width();
        let scale = 6usize;
        let margin = 4usize;
        let side = (w + margin * 2) * scale;
        let mut img =
            RgbaImage::from_pixel(side as u32, side as u32, image::Rgba([255, 255, 255, 255]));
        for my in 0..w {
            for mx in 0..w {
                if code[(mx, my)] == qrcode::Color::Dark {
                    for dy in 0..scale {
                        for dx in 0..scale {
                            let px = ((mx + margin) * scale + dx) as u32;
                            let py = ((my + margin) * scale + dy) as u32;
                            img.put_pixel(px, py, image::Rgba([0, 0, 0, 255]));
                        }
                    }
                }
            }
        }
        let decoded = crate::qr_tools::decode_qr_from_dynamic_image(&DynamicImage::ImageRgba8(img));
        assert_eq!(decoded.len(), 1);
        assert_eq!(decoded[0].text, "https://luremo.dev/qr-test");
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

    #[test]
    fn dim_bgra_full_parallel_matches_single_threaded_dim() {
        let w = 1200usize;
        let h = 900usize; // > 1M pixels to exercise parallel band path
        let src: Vec<u8> = (0..(w * h * 4)).map(|i| (i % 256) as u8).collect();
        let mut seq_dst = vec![0u8; w * h * 4];
        let mut par_dst = vec![0u8; w * h * 4];
        dim_bgra_rect_into(&src, &mut seq_dst, w, h, (0, 0, w, h));
        dim_bgra_full_parallel(&src, &mut par_dst, w, h);
        assert_eq!(seq_dst, par_dst);
    }

    #[test]
    fn dim_bgra_rect_in_place_matches_out_of_place_dim() {
        let mut in_place: Vec<u8> = (0..(6 * 6 * 4)).map(|i| (i * 7 % 256) as u8).collect();
        let mut out_of_place = in_place.clone();
        dim_bgra_rect_into(&in_place, &mut out_of_place, 6, 6, (1, 1, 3, 4));
        dim_bgra_rect_in_place(&mut in_place, 6, 6, (1, 1, 3, 4));
        assert_eq!(in_place, out_of_place);
    }

    #[test]
    fn confirm_exit_triggers_only_when_items_exist_and_formats_message() {
        assert!(!should_prompt_exit_confirmation(0));
        assert!(should_prompt_exit_confirmation(1));
        assert!(should_prompt_exit_confirmation(4));
        assert!(confirm_exit_message(1).contains("1 item"));
        assert!(confirm_exit_message(1).contains("discard it"));
        assert!(confirm_exit_message(3).contains("3 items"));
        assert!(confirm_exit_message(3).contains("discard them"));
    }

    #[test]
    fn confirm_exit_layout_centers_and_hit_tests_buttons() {
        let layout = compute_confirm_exit_layout((100, 50, 1380, 770), 1.0);
        // Card centered within monitor (100..1380, 50..770).
        let cx = (layout.card.0 + layout.card.2) / 2;
        let cy = (layout.card.1 + layout.card.3) / 2;
        assert!((cx - 740).abs() <= 1);
        assert!((cy - 410).abs() <= 1);
        // Buttons sit inside card and do not overlap.
        assert!(layout.stay_btn.2 < layout.leave_btn.0);
        assert!(rect_contains(
            layout.card,
            layout.stay_btn.0,
            layout.stay_btn.1
        ));
        assert!(rect_contains(
            layout.card,
            layout.leave_btn.2 - 1,
            layout.leave_btn.3 - 1
        ));
        // Hit testing returns expected buttons and None outside.
        assert_eq!(
            confirm_exit_hit_test(
                &layout,
                (layout.stay_btn.0 + layout.stay_btn.2) / 2,
                (layout.stay_btn.1 + layout.stay_btn.3) / 2
            ),
            Some(ConfirmExitBtn::Stay)
        );
        assert_eq!(
            confirm_exit_hit_test(
                &layout,
                (layout.leave_btn.0 + layout.leave_btn.2) / 2,
                (layout.leave_btn.1 + layout.leave_btn.3) / 2
            ),
            Some(ConfirmExitBtn::Leave)
        );
        assert_eq!(
            confirm_exit_hit_test(&layout, layout.card.0, layout.card.1),
            None
        );
        assert_eq!(confirm_exit_hit_test(&layout, 0, 0), None);
    }

    #[test]
    fn confirm_exit_layout_clamps_on_small_monitor() {
        let layout = compute_confirm_exit_layout((0, 0, 320, 200), 1.5);
        assert!(layout.card.0 >= 0 && layout.card.1 >= 0);
        assert!(layout.card.2 <= 320 && layout.card.3 <= 200);
        assert!(layout.stay_btn.0 >= layout.card.0);
        assert!(layout.leave_btn.2 <= layout.card.2);
    }

    #[test]
    fn legacy_screenshot_config_defaults_beautify_preset() {
        let cfg: ScreenshotConfig = serde_json::from_str("{}").unwrap();
        assert_eq!(cfg.beautify, ScreenshotBeautifyConfig::default());
        assert_eq!(cfg.beautify.preset_id, "ocean");
        assert_eq!(cfg.beautify.padding, 48);
        assert_eq!(cfg.beautify.radius, 14);
        assert!(cfg.beautify.shadow);
    }

    #[test]
    fn beautify_config_normalizes_bounds_and_blank_strings() {
        let raw = ScreenshotBeautifyConfig {
            preset_id: "   ".to_string(),
            padding: 999,
            radius: 500,
            shadow: false,
            background: " ".to_string(),
            gradient_end: Some("  ".to_string()),
        };
        let norm = raw.normalized();
        assert_eq!(norm.preset_id, "ocean");
        assert_eq!(norm.padding, 400);
        assert_eq!(norm.radius, 128);
        assert!(!norm.shadow);
        assert_eq!(norm.background, "#2563eb");
        assert_eq!(norm.gradient_end, None);
    }

    #[test]
    fn beautify_rgba_applies_frame_padding_and_clamps_edge_limit() {
        let img = RgbaImage::new(80, 40);
        let cfg = ScreenshotBeautifyConfig {
            padding: 12,
            radius: 6,
            shadow: true,
            ..Default::default()
        };
        let framed = beautify_rgba(img, &cfg).unwrap();
        assert_eq!(framed.dimensions(), (104, 64));

        // Near MAX_EDITOR_EDGE: padding clamps safely so output never exceeds MAX_EDITOR_EDGE.
        let near_edge = RgbaImage::new(crate::image_editor::MAX_EDITOR_EDGE - 6, 4);
        let clamped_cfg = ScreenshotBeautifyConfig {
            padding: 40,
            radius: 0,
            shadow: false,
            ..Default::default()
        };
        let clamped = beautify_rgba(near_edge, &clamped_cfg).unwrap();
        assert_eq!(clamped.width(), crate::image_editor::MAX_EDITOR_EDGE);
        assert_eq!(clamped.height(), 10);
    }

    #[test]
    fn locate_crop_in_snapshot_recovers_origin_and_tolerates_small_changes() {
        let mut full = RgbaImage::from_fn(240, 160, |x, y| {
            image::Rgba([
                ((x * 3 + y) % 256) as u8,
                ((x + y * 5) % 256) as u8,
                (((x * 7) ^ (y * 3)) % 256) as u8,
                255,
            ])
        });
        let (ox, oy, cw, ch) = (93u32, 47u32, 64u32, 48u32);
        let mut crop = RgbaImage::new(cw, ch);
        for y in 0..ch {
            for x in 0..cw {
                crop.put_pixel(x, y, *full.get_pixel(ox + x, oy + y));
            }
        }
        assert_eq!(locate_crop_in_snapshot(&full, &crop), Some((ox, oy)));

        // Simulate a small cursor/caret change inside the crop.
        for y in 20..24 {
            for x in 20..24 {
                crop.put_pixel(x, y, image::Rgba([255, 255, 255, 255]));
            }
        }
        assert_eq!(locate_crop_in_snapshot(&full, &crop), Some((ox, oy)));

        // Uniform solid regions are ambiguous and must return None rather than (0, 0).
        let solid = RgbaImage::from_pixel(64, 48, image::Rgba([240, 240, 240, 255]));
        full = RgbaImage::from_pixel(240, 160, image::Rgba([240, 240, 240, 255]));
        assert_eq!(locate_crop_in_snapshot(&full, &solid), None);
    }

    #[test]
    fn physical_to_logical_rect_handles_retina_and_offsets() {
        let region = SavedRegion {
            x: 200,
            y: 100,
            width: 800,
            height: 600,
        };
        assert_eq!(
            physical_to_logical_rect(region.clone(), (0, 0), (0, 0), 2.0),
            (100, 50, 400, 300)
        );
        // Secondary monitor with logical origin offset and non-zero physical origin.
        let secondary = SavedRegion {
            x: 3080,
            y: 120,
            width: 400,
            height: 300,
        };
        assert_eq!(
            physical_to_logical_rect(secondary, (2880, 0), (1440, 0), 2.0),
            (1540, 60, 200, 150)
        );
        // Invalid scale safely falls back to 1.0.
        assert_eq!(
            physical_to_logical_rect(region, (0, 0), (0, 0), 0.0),
            (200, 100, 800, 600)
        );
    }
}
