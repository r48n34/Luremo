use crate::app_icons::is_unc_or_device_path;
use crate::gif_tools::{
    encode_frames_to_file, GifDither, GifEncodeOptions, GifPlayback, GifQuantizer, GifResizeFilter,
    RawFrame,
};
use crate::screenshot::{
    load_config, platform, resolve_base_save_dir, select_region_for_recording, DisplayBounds,
    SavedRegion, ScreenshotConfig,
};
use crate::storage::write_atomic;
use crate::AppState;
use chrono::{Local, Utc};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const RECORDER_LABEL: &str = "screen-recorder";
pub const RECORDER_STATE_EVENT: &str = "screen-recorder-state";
pub const RECORDING_SAVED_EVENT: &str = "screen-recording-saved";
pub const RECORDER_ERROR_EVENT: &str = "screen-recorder-error";

const SETTINGS_FILE: &str = "screen-recorder-settings.json";
// Saves and deletes both read and replace the same history file.
static HISTORY_WRITE: Mutex<()> = Mutex::new(());
const HISTORY_FILE: &str = "screen-recordings.json";

const BAR_WIDTH: f64 = 416.0;
const BAR_HEIGHT: f64 = 64.0;

const MIN_REGION_DIM: u32 = 64;
const MAX_GIF_FRAMES: usize = 600;
const MAX_GIF_BYTES: usize = 512 * 1024 * 1024;
const MAX_RECORDING_SECS: u32 = 600;
const MAX_RECORDINGS_HISTORY: usize = 200;
const MAX_PREVIEW_BYTES: u64 = 100 * 1024 * 1024;

fn default_true() -> bool {
    true
}

fn default_fps() -> u32 {
    24
}

fn default_max_duration() -> u32 {
    180
}

fn default_filename_pattern() -> String {
    "recording_%y-%mo-%d_%h-%mi-%s".to_string()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ScreenRecordFormat {
    #[default]
    Mp4,
    Webm,
    Gif,
}

impl ScreenRecordFormat {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Mp4 => "mp4",
            Self::Webm => "webm",
            Self::Gif => "gif",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenRecorderSettings {
    #[serde(default)]
    pub format: ScreenRecordFormat,
    #[serde(default = "default_fps")]
    pub fps: u32,
    #[serde(default = "default_true")]
    pub include_cursor: bool,
    #[serde(default = "default_max_duration")]
    pub max_duration_secs: u32,
    #[serde(default = "default_filename_pattern")]
    pub filename_pattern: String,
}

impl Default for ScreenRecorderSettings {
    fn default() -> Self {
        Self {
            format: ScreenRecordFormat::Mp4,
            fps: default_fps(),
            include_cursor: true,
            max_duration_secs: default_max_duration(),
            filename_pattern: default_filename_pattern(),
        }
    }
}

impl ScreenRecorderSettings {
    pub fn normalized(mut self) -> Self {
        let max_fps = if self.format == ScreenRecordFormat::Gif {
            20
        } else {
            30
        };
        self.fps = self.fps.clamp(5, max_fps);
        self.max_duration_secs = self.max_duration_secs.clamp(5, MAX_RECORDING_SECS);
        let pat = self.filename_pattern.trim();
        self.filename_pattern = if pat.is_empty() {
            default_filename_pattern()
        } else {
            pat.chars().take(120).collect()
        };
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenRecordingItem {
    pub id: String,
    pub file_path: String,
    pub file_name: String,
    pub format: ScreenRecordFormat,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub duration_ms: u64,
    pub size_bytes: u64,
    pub created_at: String,
    #[serde(default = "default_true")]
    pub file_exists: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveRecorderSessionInfo {
    pub session_id: String,
    pub format: ScreenRecordFormat,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub max_duration_secs: u32,
    pub paused: bool,
    pub started_at_ms: u64,
    pub elapsed_ms: u64,
    pub frame_count: usize,
    pub encoding: bool,
}

pub(crate) fn snap_record_region(region: SavedRegion) -> Result<SavedRegion, String> {
    let w = region.width & !1;
    let h = region.height & !1;
    if w < MIN_REGION_DIM || h < MIN_REGION_DIM {
        return Err(format!(
            "Selected region is too small ({w}×{h}). Choose at least {MIN_REGION_DIM}×{MIN_REGION_DIM}."
        ));
    }
    Ok(SavedRegion {
        x: region.x,
        y: region.y,
        width: w,
        height: h,
    })
}

pub(crate) fn expand_recording_filename(pattern: &str, format: ScreenRecordFormat) -> String {
    let now = Local::now();
    let stem = pattern
        .replace("%mo", &format!("{:02}", now.format("%m")))
        .replace("%mi", &format!("{:02}", now.format("%M")))
        .replace("%y", &now.format("%Y").to_string())
        .replace("%d", &format!("{:02}", now.format("%d")))
        .replace("%h", &format!("{:02}", now.format("%H")))
        .replace("%s", &format!("{:02}", now.format("%S")));
    let cleaned: String = stem
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let base = cleaned.trim().trim_matches('.');
    let final_stem = if base.is_empty() {
        format!("recording_{}", now.format("%Y-%m-%d_%H-%M-%S"))
    } else {
        base.to_string()
    };
    format!("{final_stem}.{}", format.extension())
}

fn require_main_or_recorder(window: &WebviewWindow) -> Result<(), String> {
    let label = window.label();
    if label == "main" || label == RECORDER_LABEL {
        Ok(())
    } else {
        Err("Command is not permitted from this window.".to_string())
    }
}

fn require_recorder_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == RECORDER_LABEL {
        Ok(())
    } else {
        Err("Command is only permitted from the screen recorder bar.".to_string())
    }
}

fn settings_path(app: &AppHandle) -> PathBuf {
    app.state::<AppState>()
        .storage
        .meta_dir()
        .join(SETTINGS_FILE)
}

fn history_path(app: &AppHandle) -> PathBuf {
    app.state::<AppState>()
        .storage
        .meta_dir()
        .join(HISTORY_FILE)
}

fn load_settings(app: &AppHandle) -> ScreenRecorderSettings {
    fs::read(settings_path(app))
        .ok()
        .and_then(|b| serde_json::from_slice::<ScreenRecorderSettings>(&b).ok())
        .map(ScreenRecorderSettings::normalized)
        .unwrap_or_default()
}

fn save_settings_inner(app: &AppHandle, settings: &ScreenRecorderSettings) -> Result<(), String> {
    let json = serde_json::to_vec_pretty(settings).map_err(|e| e.to_string())?;
    write_atomic(&settings_path(app), &json, false, false).map_err(|e| e.to_string())
}

fn load_history(app: &AppHandle) -> Vec<ScreenRecordingItem> {
    let mut items: Vec<ScreenRecordingItem> = fs::read(history_path(app))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    for item in &mut items {
        item.file_exists = Path::new(&item.file_path).is_file();
    }
    items
}

fn save_history(app: &AppHandle, items: &[ScreenRecordingItem]) -> Result<(), String> {
    let bounded = if items.len() > MAX_RECORDINGS_HISTORY {
        &items[..MAX_RECORDINGS_HISTORY]
    } else {
        items
    };
    let json = serde_json::to_vec_pretty(bounded).map_err(|e| e.to_string())?;
    write_atomic(&history_path(app), &json, false, false).map_err(|e| e.to_string())
}

fn resolve_unique_dest(dir: &Path, filename: &str) -> PathBuf {
    let candidate = dir.join(filename);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(filename);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("recording");
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("mp4");
    for n in 2..1000 {
        let next = dir.join(format!("{stem}_{n}.{ext}"));
        if !next.exists() {
            return next;
        }
    }
    dir.join(format!("{stem}_{}.{ext}", uuid::Uuid::new_v4().simple()))
}

type LatestFrame = Arc<Mutex<Option<(u64, Vec<u8>)>>>;

struct ActiveSession {
    id: String,
    format: ScreenRecordFormat,
    region: SavedRegion,
    fps: u32,
    max_duration_secs: u32,
    started_at_ms: u64,
    output_dest: PathBuf,
    tmp_file: Option<std::io::BufWriter<tempfile::NamedTempFile>>,
    bytes_written: u64,
    stop_flag: Arc<AtomicBool>,
    pause_flag: Arc<AtomicBool>,
    cancel_flag: Arc<AtomicBool>,
    latest_frame: LatestFrame,
    gif_frames: Arc<Mutex<Vec<RawFrame>>>,
    frame_count: Arc<AtomicUsize>,
    active_elapsed_ms: Arc<AtomicU64>,
    encoding: bool,
    worker: Option<JoinHandle<()>>,
}

impl ActiveSession {
    fn info(&self) -> ActiveRecorderSessionInfo {
        ActiveRecorderSessionInfo {
            session_id: self.id.clone(),
            format: self.format,
            x: self.region.x,
            y: self.region.y,
            width: self.region.width,
            height: self.region.height,
            fps: self.fps,
            max_duration_secs: self.max_duration_secs,
            paused: self.pause_flag.load(Ordering::Relaxed),
            started_at_ms: self.started_at_ms,
            elapsed_ms: self.active_elapsed_ms.load(Ordering::Relaxed),
            frame_count: self.frame_count.load(Ordering::Relaxed),
            encoding: self.encoding,
        }
    }
}

#[derive(Default)]
pub struct ScreenRecorderState {
    starting: Mutex<()>,
    inner: Mutex<Option<ActiveSession>>,
    finishing: Mutex<Option<Arc<AtomicBool>>>,
}

impl ScreenRecorderState {
    pub fn cancel_and_cleanup(&self, app: &AppHandle) {
        let session = self.inner.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(flag) = self
            .finishing
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
        {
            flag.store(true, Ordering::SeqCst);
        }
        if let Some(mut s) = session {
            s.cancel_flag.store(true, Ordering::SeqCst);
            s.stop_flag.store(true, Ordering::SeqCst);
            drop(s.tmp_file.take());
            if let Some(handle) = s.worker.take() {
                let _ = handle.join();
            }
        }
        close_recorder_bar_window(app);
    }
}

fn close_recorder_bar_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(RECORDER_LABEL) {
        let _ = win.close();
    }
}

#[cfg(windows)]
fn exclude_window_from_capture(win: &WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE,
    };
    if let Ok(hwnd) = win.hwnd() {
        unsafe {
            let _ = SetWindowDisplayAffinity(HWND(hwnd.0), WDA_EXCLUDEFROMCAPTURE);
        }
    }
}

#[cfg(not(windows))]
fn exclude_window_from_capture(_win: &WebviewWindow) {}

#[cfg(windows)]
fn apply_recorder_window_chrome(win: &WebviewWindow) {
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

#[cfg(not(windows))]
fn apply_recorder_window_chrome(_win: &WebviewWindow) {}

pub(crate) fn pack_frame_packet(seq: u64, width: u32, height: u32, rgba: &[u8]) -> Vec<u8> {
    // 16-byte aligned binary header: [u64 LE seq][u32 LE width][u32 LE height][RGBA...]
    let mut packet = Vec::with_capacity(16 + rgba.len());
    packet.extend_from_slice(&seq.to_le_bytes());
    packet.extend_from_slice(&width.to_le_bytes());
    packet.extend_from_slice(&height.to_le_bytes());
    packet.extend_from_slice(rgba);
    packet
}

fn find_monitor_for_region(app: &AppHandle, region: &SavedRegion) -> Option<tauri::Monitor> {
    let cx = region.x.saturating_add(region.width as i32 / 2);
    let cy = region.y.saturating_add(region.height as i32 / 2);
    if let Ok(monitors) = app.available_monitors() {
        if let Some(found) = monitors.into_iter().find(|m| {
            let pos = m.position();
            let size = m.size();
            let max_x = pos.x.saturating_add(size.width as i32);
            let max_y = pos.y.saturating_add(size.height as i32);
            cx >= pos.x && cx < max_x && cy >= pos.y && cy < max_y
        }) {
            return Some(found);
        }
    }
    app.primary_monitor().ok().flatten()
}

fn open_recorder_bar_window(app: &AppHandle, region: &SavedRegion) -> Result<(), String> {
    let target_mon = find_monitor_for_region(app, region);
    let scale = target_mon
        .as_ref()
        .map(|m| m.scale_factor())
        .unwrap_or(1.0)
        .clamp(1.0, 4.0);
    let phys_w = (BAR_WIDTH * scale).round() as i32;
    let phys_h = (BAR_HEIGHT * scale).round() as i32;
    let gap = (10.0 * scale).round() as i32;

    let mut px = region.x + (region.width as i32 - phys_w) / 2;
    let mut py = region.y + region.height as i32 + gap;
    if let Some(mon) = target_mon {
        let mpos = mon.position();
        let msize = mon.size();
        let max_x = mpos.x + msize.width as i32 - phys_w - 8;
        let max_y = mpos.y + msize.height as i32 - phys_h - 48;
        px = px.clamp(mpos.x + 8, max_x.max(mpos.x + 8));
        if py > max_y {
            py = (region.y - phys_h - gap).clamp(mpos.y + 8, max_y.max(mpos.y + 8));
        } else {
            py = py.max(mpos.y + 8);
        }
    }

    let mut builder = WebviewWindowBuilder::new(
        app,
        RECORDER_LABEL,
        WebviewUrl::App("index.html?window=screen-recorder".into()),
    )
    .title("Screen Recorder")
    .inner_size(BAR_WIDTH, BAR_HEIGHT)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .initialization_script("window.__RBOX_WINDOW__ = 'screen-recorder';");

    #[cfg(windows)]
    {
        builder = builder.no_redirection_bitmap(true);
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

    let win = builder
        .build()
        .map_err(|e| format!("Could not open screen recorder bar: {e}"))?;

    let _ = win.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(
        px, py,
    )));
    apply_recorder_window_chrome(&win);
    exclude_window_from_capture(&win);
    let _ = win.show();
    let _ = win.set_focus();
    Ok(())
}

fn start_recording_inner(
    app: &AppHandle,
    format_override: Option<ScreenRecordFormat>,
    fps_override: Option<u32>,
    use_last_region: bool,
    from_main_ui: bool,
) -> Result<Option<ActiveRecorderSessionInfo>, String> {
    let rec_state = app.state::<ScreenRecorderState>();
    // Hotkeys and UI requests can overlap while the region picker is open.
    let _starting = rec_state
        .starting
        .try_lock()
        .map_err(|_| "A screen recording is already starting.".to_string())?;
    // The bar still belongs to the previous session while its file is encoding.
    if rec_state
        .finishing
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_some()
        || app.get_webview_window(RECORDER_LABEL).is_some()
        || rec_state
            .inner
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_some()
    {
        return Err("A screen recording is already in progress.".to_string());
    }

    let mut rec_settings = load_settings(app);
    if let Some(fmt) = format_override {
        rec_settings.format = fmt;
    }
    if let Some(fps) = fps_override {
        rec_settings.fps = fps;
    }
    rec_settings = rec_settings.normalized();

    let shot_cfg = load_config(app)?;
    let (selected, capture_rect_override) = if use_last_region {
        #[cfg(target_os = "macos")]
        {
            return Err(
                "Recording the last region is not yet supported on macOS. Select a region to record."
                    .to_string(),
            );
        }
        #[cfg(not(target_os = "macos"))]
        {
            let last = shot_cfg.last_region.clone().ok_or_else(|| {
                "No previous region saved yet. Select a region first.".to_string()
            })?;
            (last, None)
        }
    } else {
        let displays: Vec<DisplayBounds> = app
            .available_monitors()
            .unwrap_or_default()
            .into_iter()
            .map(|m| {
                let pos = m.position();
                let size = m.size();
                let scale = m.scale_factor();
                let logical_pos = pos.to_logical::<i32>(scale);
                DisplayBounds {
                    origin_px: (pos.x, pos.y),
                    origin_logical: (logical_pos.x, logical_pos.y),
                    size_px: (size.width, size.height),
                    scale,
                }
            })
            .collect();
        let hidden = app.get_webview_window("main").filter(|win| {
            shot_cfg.hide_main_window
                && win.is_visible().unwrap_or(false)
                && !win.is_minimized().unwrap_or(false)
        });
        if let Some(win) = &hidden {
            let _ = win.hide();
            platform::wait_for_compositor();
        }
        let mut select_cfg: ScreenshotConfig = shot_cfg.clone();
        select_cfg.region_confirm_selection = false;
        let pick_res = select_region_for_recording(&select_cfg, &displays);
        if let Some(win) = hidden {
            let _ = win.show();
            if from_main_ui {
                let _ = win.set_focus();
            }
        }
        let Some(picked) = pick_res? else {
            return Ok(None);
        };
        (picked.region, picked.logical_rect)
    };

    let region = snap_record_region(selected)?;
    let capture_bounds =
        capture_rect_override.unwrap_or((region.x, region.y, region.width, region.height));

    let base_dir = resolve_base_save_dir(app, &shot_cfg)?;
    let save_dir = base_dir.join("Recordings");
    fs::create_dir_all(&save_dir)
        .map_err(|e| format!("Could not create recordings folder: {e}"))?;
    let file_name = expand_recording_filename(&rec_settings.filename_pattern, rec_settings.format);
    let output_dest = resolve_unique_dest(&save_dir, &file_name);

    let session_id = uuid::Uuid::new_v4().to_string();
    let tmp_file = if rec_settings.format != ScreenRecordFormat::Gif {
        Some(std::io::BufWriter::with_capacity(
            256 * 1024,
            tempfile::Builder::new()
                .prefix(".luremo-rec-")
                .rand_bytes(24)
                .suffix(".tmp")
                .tempfile_in(&save_dir)
                .map_err(|e| format!("Could not create temporary recording file: {e}"))?,
        ))
    } else {
        None
    };

    let stop_flag = Arc::new(AtomicBool::new(false));
    let pause_flag = Arc::new(AtomicBool::new(false));
    let cancel_flag = Arc::new(AtomicBool::new(false));
    let latest_frame: LatestFrame = Arc::new(Mutex::new(None));
    let gif_frames: Arc<Mutex<Vec<RawFrame>>> = Arc::new(Mutex::new(Vec::new()));
    let frame_count = Arc::new(AtomicUsize::new(0));
    let active_elapsed_ms = Arc::new(AtomicU64::new(0));

    let stop_t = stop_flag.clone();
    let pause_t = pause_flag.clone();
    let cancel_t = cancel_flag.clone();
    let latest_t = latest_frame.clone();
    let gif_t = gif_frames.clone();
    let count_t = frame_count.clone();
    let elapsed_t = active_elapsed_ms.clone();
    let app_t = app.clone();
    let fps = rec_settings.fps;
    let fmt = rec_settings.format;
    let include_cursor = rec_settings.include_cursor;
    let max_ms = u64::from(rec_settings.max_duration_secs) * 1000;
    let delay_ms = (1000u32 / fps.max(1)).max(16);

    let worker = std::thread::spawn(move || {
        let interval = Duration::from_micros((1_000_000u64) / u64::from(fps.max(1)));
        let mut seq = 0u64;
        let mut gif_bytes = 0usize;
        let mut last_tick = Instant::now();

        while !stop_t.load(Ordering::Relaxed) && !cancel_t.load(Ordering::Relaxed) {
            let now = Instant::now();
            let dt = now.saturating_duration_since(last_tick);
            last_tick = now;

            if pause_t.load(Ordering::Relaxed) {
                std::thread::sleep(Duration::from_millis(40));
                continue;
            }

            let cur_elapsed = elapsed_t
                .fetch_add(dt.as_millis() as u64, Ordering::Relaxed)
                .saturating_add(dt.as_millis() as u64);
            if cur_elapsed >= max_ms {
                stop_t.store(true, Ordering::SeqCst);
                let _ = app_t.emit(RECORDER_STATE_EVENT, "max-duration");
                break;
            }

            if let Ok(rgba) = platform::capture_rect(
                capture_bounds.0,
                capture_bounds.1,
                capture_bounds.2,
                capture_bounds.3,
                include_cursor,
            ) {
                if fmt == ScreenRecordFormat::Gif {
                    let frame_len = rgba.as_raw().len();
                    let mut list = gif_t.lock().unwrap_or_else(|e| e.into_inner());
                    if list.len() >= MAX_GIF_FRAMES
                        || gif_bytes.saturating_add(frame_len) > MAX_GIF_BYTES
                    {
                        stop_t.store(true, Ordering::SeqCst);
                        let _ = app_t.emit(RECORDER_STATE_EVENT, "max-frames");
                        break;
                    }
                    gif_bytes = gif_bytes.saturating_add(frame_len);
                    list.push(RawFrame { rgba, delay_ms });
                    count_t.fetch_add(1, Ordering::Relaxed);
                } else {
                    seq += 1;
                    let packet = pack_frame_packet(seq, rgba.width(), rgba.height(), rgba.as_raw());
                    *latest_t.lock().unwrap_or_else(|e| e.into_inner()) = Some((seq, packet));
                    count_t.fetch_add(1, Ordering::Relaxed);
                }
            }

            let spent = now.elapsed();
            if spent < interval {
                std::thread::sleep(interval - spent);
            }
        }
    });

    let started_at_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let session = ActiveSession {
        id: session_id,
        format: rec_settings.format,
        region: region.clone(),
        fps: rec_settings.fps,
        max_duration_secs: rec_settings.max_duration_secs,
        started_at_ms,
        output_dest,
        tmp_file,
        bytes_written: 0,
        stop_flag,
        pause_flag,
        cancel_flag,
        latest_frame,
        gif_frames,
        frame_count,
        active_elapsed_ms,
        encoding: false,
        worker: Some(worker),
    };
    let info = session.info();
    *rec_state.inner.lock().unwrap_or_else(|e| e.into_inner()) = Some(session);

    if let Err(err) = open_recorder_bar_window(app, &region) {
        rec_state.cancel_and_cleanup(app);
        return Err(err);
    }

    Ok(Some(info))
}

pub fn trigger_hotkey_record_region(app: &AppHandle) {
    let app_handle = app.clone();
    std::thread::spawn(move || {
        if let Err(err) = start_recording_inner(&app_handle, None, None, false, false) {
            eprintln!("Screen recording hotkey failed: {err}");
        }
    });
}

#[tauri::command]
pub fn get_screen_recorder_settings(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<ScreenRecorderSettings, String> {
    crate::require_main_window(&window)?;
    Ok(load_settings(&app))
}

#[tauri::command]
pub fn save_screen_recorder_settings(
    window: WebviewWindow,
    app: AppHandle,
    settings: ScreenRecorderSettings,
) -> Result<ScreenRecorderSettings, String> {
    crate::require_main_window(&window)?;
    let norm = settings.normalized();
    save_settings_inner(&app, &norm)?;
    Ok(norm)
}

#[tauri::command]
pub async fn start_screen_recording(
    window: WebviewWindow,
    app: AppHandle,
    format_override: Option<ScreenRecordFormat>,
    fps_override: Option<u32>,
    use_last_region: Option<bool>,
) -> Result<Option<ActiveRecorderSessionInfo>, String> {
    crate::require_main_window(&window)?;
    let use_last = use_last_region.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        start_recording_inner(&app, format_override, fps_override, use_last, true)
    })
    .await
    .map_err(|_| "Failed to start screen recording.".to_string())?
}

#[tauri::command]
pub fn get_active_screen_recording(
    window: WebviewWindow,
    state: State<'_, ScreenRecorderState>,
) -> Result<Option<ActiveRecorderSessionInfo>, String> {
    require_main_or_recorder(&window)?;
    let guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    Ok(guard.as_ref().map(ActiveSession::info))
}

#[tauri::command]
pub fn toggle_pause_screen_recording(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, ScreenRecorderState>,
) -> Result<ActiveRecorderSessionInfo, String> {
    require_main_or_recorder(&window)?;
    let info = {
        let guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
        let s = guard
            .as_ref()
            .ok_or_else(|| "No active screen recording.".to_string())?;
        let next = !s.pause_flag.load(Ordering::Relaxed);
        s.pause_flag.store(next, Ordering::SeqCst);
        s.info()
    };
    let _ = app.emit(
        RECORDER_STATE_EVENT,
        if info.paused { "paused" } else { "recording" },
    );
    Ok(info)
}

#[tauri::command]
pub fn recorder_take_latest_frame(
    window: WebviewWindow,
    state: State<'_, ScreenRecorderState>,
    session_id: String,
    after_seq: u64,
) -> Result<Response, String> {
    require_recorder_window(&window)?;
    let guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    let Some(s) = guard.as_ref() else {
        return Ok(Response::new(Vec::new()));
    };
    if s.id != session_id || s.pause_flag.load(Ordering::Relaxed) {
        return Ok(Response::new(Vec::new()));
    }
    let mut slot = s.latest_frame.lock().unwrap_or_else(|e| e.into_inner());
    let has_newer = slot
        .as_ref()
        .map(|(seq, _)| *seq > after_seq)
        .unwrap_or(false);
    if !has_newer {
        return Ok(Response::new(Vec::new()));
    }
    let Some((_, packet)) = slot.take() else {
        return Ok(Response::new(Vec::new()));
    };
    Ok(Response::new(packet))
}

#[tauri::command]
pub fn recorder_append_chunk(
    window: WebviewWindow,
    state: State<'_, ScreenRecorderState>,
    request: Request<'_>,
) -> Result<u64, String> {
    require_recorder_window(&window)?;
    let session_id = request
        .headers()
        .get("x-session-id")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "Missing x-session-id header.".to_string())?;
    let raw_bytes = match request.body() {
        InvokeBody::Raw(bytes) => bytes,
        InvokeBody::Json(_) => return Err("Expected binary chunk body.".to_string()),
    };
    let mut guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    let s = guard
        .as_mut()
        .ok_or_else(|| "No active screen recording.".to_string())?;
    if s.id != session_id {
        return Err("Session mismatch.".to_string());
    }
    if let Some(file) = s.tmp_file.as_mut() {
        file.write_all(raw_bytes)
            .map_err(|e| format!("Failed writing recording chunk: {e}"))?;
        s.bytes_written = s.bytes_written.saturating_add(raw_bytes.len() as u64);
    }
    Ok(s.bytes_written)
}

#[tauri::command]
pub async fn finish_screen_recording(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, ScreenRecorderState>,
    session_id: String,
    duration_ms: Option<u64>,
    frame_count: Option<usize>,
) -> Result<ScreenRecordingItem, String> {
    require_main_or_recorder(&window)?;
    let mut session = {
        let mut guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
        let matches = guard.as_ref().map(|s| s.id == session_id).unwrap_or(false);
        if !matches {
            return Err("Active screen recording session not found.".to_string());
        }
        if let Some(s) = guard.as_mut() {
            *state.finishing.lock().unwrap_or_else(|e| e.into_inner()) =
                Some(s.cancel_flag.clone());
            s.encoding = true;
            s.stop_flag.store(true, Ordering::SeqCst);
        }
        guard.take().unwrap()
    };

    let app_for_task = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        if let Some(handle) = session.worker.take() {
            let _ = handle.join();
        }
        let elapsed_ms = duration_ms
            .unwrap_or_else(|| session.active_elapsed_ms.load(Ordering::Relaxed))
            .max(100);
        let frames_captured =
            frame_count.unwrap_or_else(|| session.frame_count.load(Ordering::Relaxed));

        let size_bytes = if session.format == ScreenRecordFormat::Gif {
            let frames = {
                let mut g = session.gif_frames.lock().unwrap_or_else(|e| e.into_inner());
                std::mem::take(&mut *g)
            };
            if frames.is_empty() {
                return Err("No frames were captured.".to_string());
            }
            let opts = GifEncodeOptions {
                max_width: None,
                fps: session.fps as f32,
                sequence_delay_ms: None,
                speed_multiplier: 1.0,
                max_colors: 128,
                quantizer: GifQuantizer::Balanced,
                encode_speed: 10,
                dither: GifDither::Ordered,
                resize_filter: GifResizeFilter::Bilinear,
                delta_optimize: true,
                fuzz_tolerance: 4,
                playback: GifPlayback::Forward,
                loop_count: 0,
                trim_start_secs: None,
                trim_end_secs: None,
            };
            let (sz, _fc, _w, _h, _dur) = encode_frames_to_file(
                frames,
                &session.output_dest,
                false,
                &opts,
                &session.cancel_flag,
                |_, _| {},
            )?;
            sz
        } else {
            let file = session
                .tmp_file
                .take()
                .ok_or("Recording output missing.")?
                .into_inner()
                .map_err(|e| format!("Failed flushing recording file: {e}"))?;
            let meta = file.as_file().metadata().map_err(|e| e.to_string())?;
            if meta.len() == 0 {
                return Err("No video data was encoded.".to_string());
            }
            if session.cancel_flag.load(Ordering::SeqCst) {
                return Err("Cancelled".into());
            }
            file.persist_noclobber(&session.output_dest)
                .map_err(|e| format!("Could not finalize recording file: {e}"))?;
            meta.len()
        };

        let file_name = session
            .output_dest
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("recording")
            .to_string();
        let item = ScreenRecordingItem {
            id: uuid::Uuid::new_v4().to_string(),
            file_path: session.output_dest.to_string_lossy().to_string(),
            file_name,
            format: session.format,
            width: session.region.width,
            height: session.region.height,
            fps: session.fps,
            duration_ms: elapsed_ms,
            size_bytes,
            created_at: Utc::now().to_rfc3339(),
            file_exists: true,
        };
        let _ = frames_captured;

        let _history = HISTORY_WRITE.lock().unwrap_or_else(|e| e.into_inner());
        let mut hist = load_history(&app_for_task);
        hist.insert(0, item.clone());
        save_history(&app_for_task, &hist)?;
        Ok::<_, String>(item)
    })
    .await
    .unwrap_or_else(|_| Err("Finish recording task failed.".to_string()));

    close_recorder_bar_window(&app);
    state
        .finishing
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take();

    match result {
        Ok(ref item) => {
            let _ = app.emit(RECORDING_SAVED_EVENT, item);
        }
        Err(ref err) if err == "__CANCELLED__" || err == "Cancelled" => {}
        Err(ref err) => {
            let _ = app.emit(RECORDER_ERROR_EVENT, err);
        }
    }
    result
}

#[tauri::command]
pub fn cancel_screen_recording(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, ScreenRecorderState>,
) -> Result<(), String> {
    require_main_or_recorder(&window)?;
    state.cancel_and_cleanup(&app);
    Ok(())
}

#[tauri::command]
pub async fn get_screen_recordings_history(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<Vec<ScreenRecordingItem>, String> {
    crate::require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || Ok(load_history(&app)))
        .await
        .map_err(|_| "Failed loading screen recording history.".to_string())?
}

#[tauri::command]
pub async fn delete_screen_recording(
    window: WebviewWindow,
    app: AppHandle,
    id: String,
    delete_file: bool,
) -> Result<(), String> {
    crate::require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _history = HISTORY_WRITE.lock().unwrap_or_else(|e| e.into_inner());
        let mut hist = load_history(&app);
        let Some(idx) = hist.iter().position(|e| e.id == id) else {
            return Ok(());
        };
        if delete_file {
            let path = &hist[idx].file_path;
            if is_unc_or_device_path(path) {
                return Err("Invalid recording path.".to_string());
            }
            if let Err(err) = fs::remove_file(path) {
                if err.kind() != std::io::ErrorKind::NotFound {
                    return Err(format!("Could not delete recording: {err}"));
                }
            }
        }
        hist.remove(idx);
        save_history(&app, &hist)
    })
    .await
    .map_err(|_| "Failed deleting screen recording.".to_string())?
}

#[tauri::command]
pub async fn read_screen_recording_bytes(
    window: WebviewWindow,
    app: AppHandle,
    id: String,
) -> Result<Response, String> {
    crate::require_main_window(&window)?;
    let item = load_history(&app)
        .into_iter()
        .find(|e| e.id == id)
        .ok_or_else(|| "Recording not found.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        if is_unc_or_device_path(&item.file_path) {
            return Err("Invalid recording path.".to_string());
        }
        let meta = fs::metadata(&item.file_path)
            .map_err(|_| "Recording file no longer exists on disk.".to_string())?;
        if meta.len() > MAX_PREVIEW_BYTES {
            return Err("Recording exceeds the 100 MiB inline preview limit.".to_string());
        }
        let bytes =
            fs::read(&item.file_path).map_err(|e| format!("Could not read recording: {e}"))?;
        Ok(Response::new(bytes))
    })
    .await
    .map_err(|_| "Read recording task failed.".to_string())?
}

#[tauri::command]
pub fn reveal_screen_recording_in_os(
    window: WebviewWindow,
    app: AppHandle,
    id: String,
) -> Result<(), String> {
    crate::require_main_window(&window)?;
    let item = load_history(&app)
        .into_iter()
        .find(|e| e.id == id)
        .ok_or_else(|| "Recording not found.".to_string())?;
    crate::os_nav::reveal_in_explorer(&item.file_path)
}

#[tauri::command]
pub async fn copy_screen_recording_path(
    window: WebviewWindow,
    app: AppHandle,
    id: String,
) -> Result<(), String> {
    crate::require_main_window(&window)?;
    let item = load_history(&app)
        .into_iter()
        .find(|e| e.id == id)
        .ok_or_else(|| "Recording not found.".to_string())?;
    crate::screenshot::copy_screenshot_text(window, item.file_path).await
}

pub(crate) fn cleanup_stale_outputs(app: &AppHandle) {
    if let Ok(dir) = app.path().download_dir() {
        crate::fs_util::sweep_media_temps(&dir);
    }
    if let Ok(dir) = load_config(app).and_then(|cfg| resolve_base_save_dir(app, &cfg)) {
        crate::fs_util::sweep_media_temps(&dir.join("Recordings"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snaps_odd_dimensions_to_even_and_rejects_tiny_regions() {
        let ok = snap_record_region(SavedRegion {
            x: 10,
            y: 20,
            width: 801,
            height: 603,
        })
        .unwrap();
        assert_eq!(ok.width, 800);
        assert_eq!(ok.height, 602);
        assert_eq!(ok.x, 10);
        assert_eq!(ok.y, 20);

        assert!(snap_record_region(SavedRegion {
            x: 0,
            y: 0,
            width: 40,
            height: 100,
        })
        .is_err());
    }

    #[test]
    fn normalizes_recorder_settings_bounds() {
        let gif = ScreenRecorderSettings {
            format: ScreenRecordFormat::Gif,
            fps: 60,
            include_cursor: false,
            max_duration_secs: 9999,
            filename_pattern: "   ".to_string(),
        }
        .normalized();
        assert_eq!(gif.fps, 20);
        assert_eq!(gif.max_duration_secs, MAX_RECORDING_SECS);
        assert_eq!(gif.filename_pattern, "recording_%y-%mo-%d_%h-%mi-%s");

        let mp4 = ScreenRecorderSettings {
            format: ScreenRecordFormat::Mp4,
            fps: 1,
            max_duration_secs: 1,
            ..Default::default()
        }
        .normalized();
        assert_eq!(mp4.fps, 5);
        assert_eq!(mp4.max_duration_secs, 5);
    }

    #[test]
    fn expands_recording_filename_with_extension() {
        let name = expand_recording_filename("clip:test_%y", ScreenRecordFormat::Webm);
        assert!(name.starts_with("clip_test_"));
        assert!(name.ends_with(".webm"));
    }

    #[test]
    fn packs_aligned_frame_packet_header_and_payload() {
        let rgba = [1u8, 2, 3, 255, 4, 5, 6, 255];
        let packet = pack_frame_packet(42, 2, 1, &rgba);
        assert_eq!(packet.len(), 16 + rgba.len());
        assert_eq!(u64::from_le_bytes(packet[0..8].try_into().unwrap()), 42);
        assert_eq!(u32::from_le_bytes(packet[8..12].try_into().unwrap()), 2);
        assert_eq!(u32::from_le_bytes(packet[12..16].try_into().unwrap()), 1);
        assert_eq!(&packet[16..], &rgba);
    }
}
