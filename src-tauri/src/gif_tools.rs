use crate::app_icons::is_unc_or_device_path;
use crate::media::resolve_output_path_reserved;
use crate::require_main_window;
use exoquant::{ditherer, optimizer, Color as ExoColor, Histogram, Remapper, SimpleColorSpace};
use fast_image_resize::images::Image as FirImage;
use fast_image_resize::{
    FilterType as FirFilterType, PixelType, ResizeAlg, ResizeOptions, Resizer,
};
use gif::{DisposalMethod, Encoder as GifEncoder, Frame as GifFrame, Repeat};
use image::codecs::gif::GifDecoder;
use image::{AnimationDecoder, DynamicImage, RgbaImage};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Emitter, Manager, State, WebviewWindow};

const GIF_PROGRESS_EVENT: &str = "gif-job-progress";
const MAX_GIF_DIMENSION: u32 = 1920;
const MAX_FRAMES_LIMIT: usize = 600;
const MAX_VIDEO_IPC_BYTES: u64 = 256 * 1024 * 1024;
const MAX_PREVIEW_GIF_BYTES: u64 = 50 * 1024 * 1024;

pub const GIF_IMAGE_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff", "gif", "ico",
];
pub const GIF_VIDEO_EXTS: &[&str] = &["mp4", "mov", "webm", "mkv", "m4v", "avi", "ogv"];

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum GifQuantizer {
    Fast,
    Balanced,
    Quality,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum GifDither {
    None,
    Ordered,
    Floyd,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum GifResizeFilter {
    Nearest,
    Bilinear,
    Lanczos3,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum GifPlayback {
    Forward,
    Reverse,
    Boomerang,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum GifBatchMode {
    Batch,
    Sequence,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GifEncodeOptions {
    /// Max width in pixels (`None` keeps source width, capped at MAX_GIF_DIMENSION).
    #[serde(default)]
    pub max_width: Option<u32>,
    /// Target frames per second for animated GIFs and image sequences (1..=30).
    #[serde(default = "default_fps")]
    pub fps: f32,
    /// Per-frame delay in milliseconds for still-image sequences (overrides `fps` if set).
    #[serde(default)]
    pub sequence_delay_ms: Option<u32>,
    /// Playback speed multiplier (0.25..=4.0).
    #[serde(default = "default_speed_multiplier")]
    pub speed_multiplier: f32,
    /// Max colors per frame palette (16..=256).
    #[serde(default = "default_max_colors")]
    pub max_colors: usize,
    /// Color quantization engine.
    #[serde(default = "default_quantizer")]
    pub quantizer: GifQuantizer,
    /// NeuQuant speed (1 = best quality / slowest, 30 = fastest / rougher).
    #[serde(default = "default_encode_speed")]
    pub encode_speed: i32,
    /// Dithering algorithm.
    #[serde(default = "default_dither")]
    pub dither: GifDither,
    /// Resize filter algorithm.
    #[serde(default = "default_resize_filter")]
    pub resize_filter: GifResizeFilter,
    /// Enable dirty-rect cropping + unchanged-pixel transparency between frames.
    #[serde(default = "default_true")]
    pub delta_optimize: bool,
    /// Max per-channel RGB difference treated as unchanged during delta optimization (0..=24).
    #[serde(default = "default_fuzz")]
    pub fuzz_tolerance: u8,
    /// Playback order.
    #[serde(default = "default_playback")]
    pub playback: GifPlayback,
    /// 0 = loop forever, 1 = play once, >1 = repeat N times.
    #[serde(default)]
    pub loop_count: u16,
    /// Optional trim start in seconds (for animated GIF inputs).
    #[serde(default)]
    pub trim_start_secs: Option<f64>,
    /// Optional trim end in seconds (for animated GIF inputs).
    #[serde(default)]
    pub trim_end_secs: Option<f64>,
}

fn default_fps() -> f32 {
    12.0
}
fn default_speed_multiplier() -> f32 {
    1.0
}
fn default_max_colors() -> usize {
    128
}
fn default_quantizer() -> GifQuantizer {
    GifQuantizer::Balanced
}
fn default_encode_speed() -> i32 {
    10
}
fn default_dither() -> GifDither {
    GifDither::Ordered
}
fn default_resize_filter() -> GifResizeFilter {
    GifResizeFilter::Bilinear
}
fn default_true() -> bool {
    true
}
fn default_fuzz() -> u8 {
    4
}
fn default_playback() -> GifPlayback {
    GifPlayback::Forward
}

impl Default for GifEncodeOptions {
    fn default() -> Self {
        Self {
            max_width: Some(480),
            fps: default_fps(),
            sequence_delay_ms: None,
            speed_multiplier: default_speed_multiplier(),
            max_colors: default_max_colors(),
            quantizer: default_quantizer(),
            encode_speed: default_encode_speed(),
            dither: default_dither(),
            resize_filter: default_resize_filter(),
            delta_optimize: true,
            fuzz_tolerance: default_fuzz(),
            playback: default_playback(),
            loop_count: 0,
            trim_start_secs: None,
            trim_end_secs: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GifMediaInfo {
    pub path: String,
    pub name: String,
    pub ext: String,
    pub kind: String, // "image" | "gif" | "video"
    pub size_bytes: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub frame_count: Option<usize>,
    pub duration_secs: Option<f64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GifConvertRequest {
    pub job_id: String,
    pub paths: Vec<String>,
    pub mode: GifBatchMode,
    #[serde(default)]
    pub output_name: Option<String>,
    pub options: GifEncodeOptions,
    pub output_dir: Option<String>,
    pub overwrite: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GifJobProgressEvent {
    pub job_id: String,
    pub path: String,
    pub status: String, // "running" | "done" | "error" | "cancelled"
    pub progress: f32,
    pub detail: Option<String>,
    pub output_path: Option<String>,
    pub output_size: Option<u64>,
    pub frame_count: Option<usize>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_ms: Option<u64>,
    pub elapsed_ms: Option<u64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GifItemResult {
    pub path: String,
    pub ok: bool,
    pub cancelled: bool,
    pub output_path: Option<String>,
    pub output_size: Option<u64>,
    pub frame_count: usize,
    pub width: u32,
    pub height: u32,
    pub duration_ms: u64,
    pub elapsed_ms: u64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GifBatchResult {
    pub job_id: String,
    pub succeeded: usize,
    pub failed: usize,
    pub cancelled: bool,
    pub items: Vec<GifItemResult>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GifVideoSessionStartRequest {
    pub session_id: String,
    pub source_name: String,
    pub width: u32,
    pub height: u32,
    pub options: GifEncodeOptions,
    pub output_dir: Option<String>,
    pub overwrite: bool,
}

const MAX_ACTIVE_VIDEO_SESSIONS: usize = 4;
const MAX_VIDEO_SESSION_BYTES: usize = 512 * 1024 * 1024;

struct ActiveVideoSession {
    source_name: String,
    width: u32,
    height: u32,
    options: GifEncodeOptions,
    output_dir: Option<PathBuf>,
    overwrite: bool,
    cancel_flag: Arc<AtomicBool>,
    frames: Vec<RawFrame>,
    last_activity: Instant,
    total_bytes: usize,
}

#[derive(Default)]
pub struct GifState {
    eviction: std::sync::OnceLock<()>,
    active_jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
    video_sessions: Arc<Mutex<HashMap<String, ActiveVideoSession>>>,
}

impl GifState {
    fn register_job(&self, job_id: &str) -> Result<Arc<AtomicBool>, String> {
        let mut map = self
            .active_jobs
            .lock()
            .map_err(|_| "GIF job registry lock failed.".to_string())?;
        if map.contains_key(job_id) {
            return Err("A GIF job with this ID is already running.".to_string());
        }
        let flag = Arc::new(AtomicBool::new(false));
        map.insert(job_id.to_string(), Arc::clone(&flag));
        Ok(flag)
    }

    fn finish_job(&self, job_id: &str) {
        if let Ok(mut map) = self.active_jobs.lock() {
            map.remove(job_id);
        }
    }

    pub fn cancel(&self, job_id: &str) -> bool {
        // Finish moves a session into active_jobs while holding video_sessions.
        // Look in the same order so cancellation cannot miss that handoff.
        let session = self
            .video_sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(job_id);
        if let Some(ref session) = session {
            session.cancel_flag.store(true, Ordering::SeqCst);
        }
        let jobs = self.active_jobs.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(flag) = jobs.get(job_id) {
            flag.store(true, Ordering::SeqCst);
            return true;
        }
        session.is_some()
    }

    pub fn stop_all(&self) {
        if let Ok(mut sessions) = self.video_sessions.lock() {
            for (_, sess) in sessions.drain() {
                sess.cancel_flag.store(true, Ordering::SeqCst);
            }
        }
        if let Ok(map) = self.active_jobs.lock() {
            for flag in map.values() {
                flag.store(true, Ordering::SeqCst);
            }
        }
    }
}

struct GifJobGuard<'a> {
    state: &'a GifState,
    job_id: String,
}

impl Drop for GifJobGuard<'_> {
    fn drop(&mut self) {
        self.state.finish_job(&self.job_id);
    }
}

#[derive(Clone)]
pub(crate) struct RawFrame {
    pub(crate) rgba: RgbaImage,
    pub(crate) delay_ms: u32,
}

fn path_key(path: &Path) -> String {
    if cfg!(windows) {
        path.to_string_lossy().to_ascii_lowercase()
    } else {
        path.to_string_lossy().to_string()
    }
}

fn ext_of(path: &Path) -> String {
    path.extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn is_image_ext(ext: &str) -> bool {
    GIF_IMAGE_EXTS.contains(&ext)
}

fn is_video_ext(ext: &str) -> bool {
    GIF_VIDEO_EXTS.contains(&ext)
}

fn validate_media_path(raw: &str, allow_video: bool) -> Result<(PathBuf, String, u64), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("File path is empty.".to_string());
    }
    if is_unc_or_device_path(trimmed) {
        return Err("Network/UNC paths are not allowed.".to_string());
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err("File path must be absolute.".to_string());
    }
    let meta = fs::metadata(&path).map_err(|e| format!("Cannot read file metadata: {e}"))?;
    if !meta.is_file() {
        return Err("Selected path is not a regular file.".to_string());
    }
    let ext = ext_of(&path);
    if !is_image_ext(&ext) && !(allow_video && is_video_ext(&ext)) {
        return Err(format!("Unsupported media format: .{ext}"));
    }
    Ok((path, ext, meta.len()))
}

fn resolve_output_dir(
    app: &tauri::AppHandle,
    raw: Option<&str>,
) -> Result<Option<PathBuf>, String> {
    let candidate = raw
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| app.path().download_dir().ok());
    let Some(dir) = candidate else {
        return Ok(None);
    };
    let dir_str = dir.to_string_lossy();
    if is_unc_or_device_path(&dir_str) {
        return Err("Network/UNC output paths are not allowed.".to_string());
    }
    if !dir.is_absolute() {
        return Err("Output folder must be an absolute path.".to_string());
    }
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| format!("Could not create output folder: {e}"))?;
    } else if !dir.is_dir() {
        return Err("Output destination is not a directory.".to_string());
    }
    Ok(Some(dir))
}

fn sanitize_output_stem(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            c if c.is_control() => '-',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim_matches(|c: char| c == ' ' || c == '.');
    let without_ext = trimmed
        .strip_suffix(".gif")
        .or_else(|| trimmed.strip_suffix(".GIF"))
        .unwrap_or(trimmed);
    if without_ext.is_empty() {
        "animation".to_string()
    } else {
        without_ext.chars().take(120).collect()
    }
}

fn compute_gif_dimensions(width: u32, height: u32, max_width: Option<u32>) -> (u32, u32) {
    let w = width.max(1);
    let h = height.max(1);
    let limit = max_width
        .filter(|&m| m > 0)
        .map(|m| m.clamp(32, MAX_GIF_DIMENSION))
        .unwrap_or(MAX_GIF_DIMENSION);
    if w <= limit && h <= MAX_GIF_DIMENSION {
        return (w, h);
    }
    let scale = (f64::from(limit) / f64::from(w)).min(f64::from(MAX_GIF_DIMENSION) / f64::from(h));
    let nw = (f64::from(w) * scale).round().max(1.0) as u32;
    let nh = (f64::from(h) * scale).round().max(1.0) as u32;
    (nw.min(MAX_GIF_DIMENSION), nh.min(MAX_GIF_DIMENSION))
}

fn resize_rgba(
    img: &RgbaImage,
    target_w: u32,
    target_h: u32,
    filter: GifResizeFilter,
) -> RgbaImage {
    let target_w = target_w.max(1);
    let target_h = target_h.max(1);
    if img.width() == target_w && img.height() == target_h {
        return img.clone();
    }
    let fir_filter = match filter {
        GifResizeFilter::Nearest => ResizeAlg::Nearest,
        GifResizeFilter::Bilinear => ResizeAlg::Convolution(FirFilterType::Bilinear),
        GifResizeFilter::Lanczos3 => ResizeAlg::Convolution(FirFilterType::Lanczos3),
    };
    let src = match FirImage::from_vec_u8(
        img.width(),
        img.height(),
        img.as_raw().clone(),
        PixelType::U8x4,
    ) {
        Ok(s) => s,
        Err(_) => {
            return image::imageops::resize(
                img,
                target_w,
                target_h,
                image::imageops::FilterType::Triangle,
            );
        }
    };
    let mut dst = FirImage::new(target_w, target_h, PixelType::U8x4);
    let mut resizer = Resizer::new();
    let opts = ResizeOptions::new().resize_alg(fir_filter).use_alpha(true);
    if resizer.resize(&src, &mut dst, &opts).is_ok() {
        if let Some(out) = RgbaImage::from_raw(target_w, target_h, dst.into_vec()) {
            return out;
        }
    }
    image::imageops::resize(
        img,
        target_w,
        target_h,
        image::imageops::FilterType::Triangle,
    )
}

fn fit_contain_rgba(
    img: &RgbaImage,
    canvas_w: u32,
    canvas_h: u32,
    filter: GifResizeFilter,
) -> RgbaImage {
    if img.width() == canvas_w && img.height() == canvas_h {
        return img.clone();
    }
    let ratio = (f64::from(canvas_w) / f64::from(img.width().max(1)))
        .min(f64::from(canvas_h) / f64::from(img.height().max(1)));
    let rw = (f64::from(img.width()) * ratio).round().max(1.0) as u32;
    let rh = (f64::from(img.height()) * ratio).round().max(1.0) as u32;
    let resized = resize_rgba(img, rw, rh, filter);
    let mut canvas = RgbaImage::new(canvas_w, canvas_h);
    let ox = i64::from(canvas_w.saturating_sub(rw) / 2);
    let oy = i64::from(canvas_h.saturating_sub(rh) / 2);
    image::imageops::overlay(&mut canvas, &resized, ox, oy);
    canvas
}

fn apply_playback(frames: Vec<RawFrame>, playback: GifPlayback) -> Vec<RawFrame> {
    if frames.len() <= 1 {
        return frames;
    }
    match playback {
        GifPlayback::Forward => frames,
        GifPlayback::Reverse => {
            let mut rev = frames;
            rev.reverse();
            rev
        }
        GifPlayback::Boomerang => {
            if frames.len() < 3 {
                return frames;
            }
            let mut out = frames.clone();
            for i in (1..frames.len() - 1).rev() {
                out.push(frames[i].clone());
            }
            out
        }
    }
}

fn delay_ms_to_cs(delay_ms: u32, speed_multiplier: f32, is_single_frame: bool) -> u16 {
    if is_single_frame {
        return 0;
    }
    let speed = if speed_multiplier.is_finite() && speed_multiplier > 0.0 {
        f64::from(speed_multiplier.clamp(0.25, 4.0))
    } else {
        1.0
    };
    let adjusted = (f64::from(delay_ms.max(10)) / speed).round();
    let cs = (adjusted / 10.0).round();
    // Browsers clamp GIF delays < 2 centiseconds (20ms) to 100ms, so enforce >= 2.
    cs.clamp(2.0, 6550.0) as u16
}

fn quantize_with_exoquant(
    pixels: &[u8], // RGBA bytes, len = w * h * 4
    width: usize,
    has_transparent_mask: &[bool],
    max_colors: usize,
    use_kmeans: bool,
    dither: GifDither,
) -> (Vec<u8>, Vec<u8>, Option<u8>) {
    let pixel_count = pixels.len() / 4;
    let mut has_transparent = false;
    let mut opaque_colors: Vec<ExoColor> = Vec::with_capacity(pixel_count);
    for i in 0..pixel_count {
        let is_t = has_transparent_mask.get(i).copied().unwrap_or(false) || pixels[i * 4 + 3] == 0;
        if is_t {
            has_transparent = true;
        } else {
            let p = i * 4;
            opaque_colors.push(ExoColor::new(pixels[p], pixels[p + 1], pixels[p + 2], 255));
        }
    }

    if opaque_colors.is_empty() {
        // Fully transparent rect
        let pal = vec![0u8, 0, 0, 0, 0, 0];
        return (pal, vec![0u8; pixel_count], Some(0));
    }

    let usable_colors = if has_transparent {
        max_colors.clamp(2, 255)
    } else {
        max_colors.clamp(2, 256)
    };

    let hist: Histogram = opaque_colors.iter().copied().collect();
    let colorspace = SimpleColorSpace::default();
    let palette = if use_kmeans {
        exoquant::generate_palette(&hist, &colorspace, &optimizer::KMeans, usable_colors)
    } else {
        exoquant::generate_palette(&hist, &colorspace, &optimizer::None, usable_colors)
    };

    let transparent_idx = if has_transparent {
        Some(palette.len() as u8)
    } else {
        None
    };

    let mut rgb_pal = Vec::with_capacity((palette.len() + usize::from(has_transparent)) * 3);
    for c in &palette {
        rgb_pal.push(c.r);
        rgb_pal.push(c.g);
        rgb_pal.push(c.b);
    }
    if has_transparent {
        rgb_pal.push(0);
        rgb_pal.push(0);
        rgb_pal.push(0);
    }

    // Build full RGBA array for remapping (substituting palette[0] for transparent pixels so they don't bleed error during Floyd-Steinberg)
    let filler = palette[0];
    let exo_all: Vec<ExoColor> = (0..pixel_count)
        .map(|i| {
            let is_t =
                has_transparent_mask.get(i).copied().unwrap_or(false) || pixels[i * 4 + 3] == 0;
            if is_t {
                filler
            } else {
                let p = i * 4;
                ExoColor::new(pixels[p], pixels[p + 1], pixels[p + 2], 255)
            }
        })
        .collect();

    let mut indices: Vec<u8> = match dither {
        GifDither::None => {
            let remapper = Remapper::new(&palette, &colorspace, &ditherer::None);
            remapper.remap(&exo_all, width)
        }
        GifDither::Ordered => {
            let remapper = Remapper::new(&palette, &colorspace, &ditherer::Ordered);
            remapper.remap(&exo_all, width)
        }
        GifDither::Floyd => {
            let d = ditherer::FloydSteinberg::new();
            let remapper = Remapper::new(&palette, &colorspace, &d);
            remapper.remap(&exo_all, width)
        }
    };

    if let Some(t_idx) = transparent_idx {
        for (i, idx) in indices.iter_mut().enumerate() {
            let is_t =
                has_transparent_mask.get(i).copied().unwrap_or(false) || pixels[i * 4 + 3] == 0;
            if is_t {
                *idx = t_idx;
            }
        }
    }

    (rgb_pal, indices, transparent_idx)
}

#[derive(Debug)]
struct PendingGifFrame {
    left: u16,
    top: u16,
    width: u16,
    height: u16,
    delay_cs: u16,
    dispose: DisposalMethod,
    transparent: Option<u8>,
    palette: Option<Vec<u8>>,
    buffer: Vec<u8>,
}

struct DeltaResult {
    min_x: u32,
    min_y: u32,
    max_x: u32,
    max_y: u32,
    /// True if all pixels are unchanged.
    identical: bool,
    /// True if an opaque pixel became transparent (requires Background disposal on full frame).
    needs_clear: bool,
    /// Per-pixel unchanged flags across the FULL canvas (when not identical and not needs_clear).
    unchanged: Vec<bool>,
}

fn compute_frame_delta(prev: &RgbaImage, curr: &RgbaImage, fuzz: u8) -> DeltaResult {
    let w = curr.width();
    let h = curr.height();
    let prev_raw = prev.as_raw();
    let curr_raw = curr.as_raw();
    let pixel_count = (w as usize) * (h as usize);
    let mut unchanged = vec![true; pixel_count];

    let mut min_x = w;
    let mut min_y = h;
    let mut max_x = 0u32;
    let mut max_y = 0u32;
    let mut any_changed = false;
    let mut needs_clear = false;

    for y in 0..h {
        let row_off = (y as usize) * (w as usize);
        for x in 0..w {
            let i = row_off + (x as usize);
            let p = i * 4;
            let pa = prev_raw[p + 3];
            let ca = curr_raw[p + 3];
            let changed = if pa == 0 && ca == 0 {
                false
            } else if ca == 0 && pa > 0 {
                needs_clear = true;
                true
            } else if pa == 0 && ca > 0 {
                true
            } else {
                let dr = prev_raw[p].abs_diff(curr_raw[p]);
                let dg = prev_raw[p + 1].abs_diff(curr_raw[p + 1]);
                let db = prev_raw[p + 2].abs_diff(curr_raw[p + 2]);
                dr > fuzz || dg > fuzz || db > fuzz
            };
            if changed {
                unchanged[i] = false;
                any_changed = true;
                if x < min_x {
                    min_x = x;
                }
                if y < min_y {
                    min_y = y;
                }
                if x > max_x {
                    max_x = x;
                }
                if y > max_y {
                    max_y = y;
                }
            }
        }
    }

    DeltaResult {
        min_x,
        min_y,
        max_x,
        max_y,
        identical: !any_changed,
        needs_clear,
        unchanged,
    }
}

#[allow(clippy::too_many_arguments)]
fn encode_pending_frame(
    rgba_rect: &[u8],
    rect_w: u16,
    rect_h: u16,
    left: u16,
    top: u16,
    transparent_mask: &[bool],
    delay_cs: u16,
    dispose: DisposalMethod,
    opts: &GifEncodeOptions,
) -> PendingGifFrame {
    let max_colors = opts.max_colors.clamp(16, 256);
    let use_neuquant = opts.quantizer == GifQuantizer::Fast && max_colors >= 128;

    if use_neuquant {
        let mut buf = rgba_rect.to_vec();
        for (i, &is_t) in transparent_mask.iter().enumerate() {
            if is_t {
                let p = i * 4;
                buf[p] = 0;
                buf[p + 1] = 0;
                buf[p + 2] = 0;
                buf[p + 3] = 0;
            }
        }
        let speed = opts.encode_speed.clamp(1, 30);
        let frame = GifFrame::from_rgba_speed(rect_w, rect_h, &mut buf, speed);
        PendingGifFrame {
            left,
            top,
            width: rect_w,
            height: rect_h,
            delay_cs,
            dispose,
            transparent: frame.transparent,
            palette: frame.palette,
            buffer: frame.buffer.into_owned(),
        }
    } else {
        let use_kmeans = opts.quantizer == GifQuantizer::Quality;
        let (palette, buffer, transparent) = quantize_with_exoquant(
            rgba_rect,
            rect_w as usize,
            transparent_mask,
            max_colors,
            use_kmeans,
            opts.dither,
        );
        PendingGifFrame {
            left,
            top,
            width: rect_w,
            height: rect_h,
            delay_cs,
            dispose,
            transparent,
            palette: Some(palette),
            buffer,
        }
    }
}

pub(crate) fn encode_frames_to_file<F>(
    raw_frames: Vec<RawFrame>,
    dest: &Path,
    overwrite: bool,
    opts: &GifEncodeOptions,
    cancel_flag: &AtomicBool,
    mut on_progress: F,
) -> Result<(u64, usize, u32, u32, u64), String>
where
    F: FnMut(f32, &str),
{
    if raw_frames.is_empty() {
        return Err("No frames to encode.".to_string());
    }
    let canvas_w = raw_frames[0].rgba.width();
    let canvas_h = raw_frames[0].rgba.height();
    if canvas_w == 0 || canvas_h == 0 || canvas_w > u16::MAX as u32 || canvas_h > u16::MAX as u32 {
        return Err("Invalid GIF canvas dimensions.".to_string());
    }

    let ordered = apply_playback(raw_frames, opts.playback);
    let total = ordered.len();
    let is_single = total == 1;
    let fuzz = opts.fuzz_tolerance.min(24);

    let mut encoded: Vec<PendingGifFrame> = Vec::with_capacity(total);
    let mut prev_canvas: Option<RgbaImage> = None;
    let mut total_duration_ms: u64 = 0;

    for (idx, frame) in ordered.iter().enumerate() {
        if cancel_flag.load(Ordering::SeqCst) {
            return Err("__CANCELLED__".to_string());
        }
        let delay_cs = delay_ms_to_cs(frame.delay_ms, opts.speed_multiplier, is_single);
        if !is_single {
            total_duration_ms += u64::from(delay_cs) * 10;
        }

        let current = if frame.rgba.width() == canvas_w && frame.rgba.height() == canvas_h {
            Cow::Borrowed(&frame.rgba)
        } else {
            Cow::Owned(fit_contain_rgba(
                &frame.rgba,
                canvas_w,
                canvas_h,
                opts.resize_filter,
            ))
        };

        if let (true, Some(prev)) = (opts.delta_optimize && !is_single, prev_canvas.as_ref()) {
            let delta = compute_frame_delta(prev, current.as_ref(), fuzz);
            if delta.identical {
                if let Some(last) = encoded.last_mut() {
                    last.delay_cs = last.delay_cs.saturating_add(delay_cs);
                }
                let pct = 15.0 + 75.0 * ((idx + 1) as f32 / total as f32);
                on_progress(pct, &format!("Optimizing frame {}/{}", idx + 1, total));
                continue;
            }
            if delta.needs_clear {
                // In GIF89a, disposal applies to the previous frame before drawing the next frame.
                if let Some(last) = encoded.last_mut() {
                    last.dispose = DisposalMethod::Background;
                }
            } else {
                let rx = delta.min_x;
                let ry = delta.min_y;
                let rw = delta.max_x - delta.min_x + 1;
                let rh = delta.max_y - delta.min_y + 1;
                let mut rect_rgba = Vec::with_capacity((rw as usize) * (rh as usize) * 4);
                let mut mask = Vec::with_capacity((rw as usize) * (rh as usize));
                let curr_raw = current.as_raw();
                for y in ry..=delta.max_y {
                    for x in rx..=delta.max_x {
                        let i = (y as usize) * (canvas_w as usize) + (x as usize);
                        let p = i * 4;
                        rect_rgba.extend_from_slice(&curr_raw[p..p + 4]);
                        mask.push(delta.unchanged[i]);
                    }
                }
                let pending = encode_pending_frame(
                    &rect_rgba,
                    rw as u16,
                    rh as u16,
                    rx as u16,
                    ry as u16,
                    &mask,
                    delay_cs,
                    DisposalMethod::Keep,
                    opts,
                );
                encoded.push(pending);
                // Keep exact reference for changed pixels only so fuzz doesn't cause drift
                if let Some(prev_mut) = prev_canvas.as_mut() {
                    let prev_raw = prev_mut.as_mut();
                    for y in ry..=delta.max_y {
                        for x in rx..=delta.max_x {
                            let i = (y as usize) * (canvas_w as usize) + (x as usize);
                            if !delta.unchanged[i] {
                                let p = i * 4;
                                prev_raw[p..p + 4].copy_from_slice(&curr_raw[p..p + 4]);
                            }
                        }
                    }
                }
                let pct = 15.0 + 75.0 * ((idx + 1) as f32 / total as f32);
                on_progress(pct, &format!("Encoding frame {}/{}", idx + 1, total));
                continue;
            }
        }

        // Full frame (first frame, delta disabled, or opaque->transparent clear)
        let curr_raw = current.as_raw();
        let has_any_transparency = curr_raw.as_chunks::<4>().0.iter().any(|px| px[3] == 0);
        let dispose = if has_any_transparency {
            DisposalMethod::Background
        } else {
            DisposalMethod::Keep
        };
        let mask = vec![false; (canvas_w as usize) * (canvas_h as usize)];
        let pending = encode_pending_frame(
            curr_raw,
            canvas_w as u16,
            canvas_h as u16,
            0,
            0,
            &mask,
            delay_cs,
            dispose,
            opts,
        );
        encoded.push(pending);
        prev_canvas = Some(current.into_owned());
        let pct = 15.0 + 75.0 * ((idx + 1) as f32 / total as f32);
        on_progress(pct, &format!("Encoding frame {}/{}", idx + 1, total));
    }

    if cancel_flag.load(Ordering::SeqCst) {
        return Err("__CANCELLED__".to_string());
    }
    on_progress(92.0, "Writing GIF file…");

    let parent = dest
        .parent()
        .ok_or_else(|| "Output path has no parent directory.".to_string())?;
    let staged = tempfile::Builder::new()
        .prefix(".luremo-gif-")
        .rand_bytes(24)
        .suffix(".tmp")
        .tempfile_in(parent)
        .map_err(|e| format!("Failed to stage output file: {e}"))?;
    let mut writer = BufWriter::new(staged);

    {
        let mut encoder = GifEncoder::new(&mut writer, canvas_w as u16, canvas_h as u16, &[])
            .map_err(|e| format!("Failed to initialize GIF encoder: {e}"))?;
        if !is_single {
            let repeat = match opts.loop_count {
                0 => Repeat::Infinite,
                1 => Repeat::Finite(0),
                n => Repeat::Finite(n.saturating_sub(1)),
            };
            let _ = encoder.set_repeat(repeat);
        }
        for pf in &encoded {
            if cancel_flag.load(Ordering::SeqCst) {
                return Err("__CANCELLED__".into());
            }
            let frame = GifFrame {
                delay: pf.delay_cs,
                dispose: pf.dispose,
                transparent: pf.transparent,
                needs_user_input: false,
                top: pf.top,
                left: pf.left,
                width: pf.width,
                height: pf.height,
                interlaced: false,
                palette: pf.palette.clone(),
                buffer: Cow::Borrowed(&pf.buffer),
            };
            encoder
                .write_frame(&frame)
                .map_err(|e| format!("Failed to write GIF frame: {e}"))?;
        }
    }

    writer
        .flush()
        .map_err(|e| format!("Failed to flush GIF output: {e}"))?;
    let staged = writer
        .into_inner()
        .map_err(|e| format!("Failed to flush GIF output: {e}"))?;
    if cancel_flag.load(Ordering::SeqCst) {
        return Err("__CANCELLED__".into());
    }
    let output = crate::fs_util::persist_output(staged, dest, overwrite)?;
    let size = output
        .metadata()
        .map(|m| m.len())
        .map_err(|e| format!("Failed to read GIF output size: {e}"))?;

    Ok((size, encoded.len(), canvas_w, canvas_h, total_duration_ms))
}

fn load_gif_frames(
    path: &Path,
    opts: &GifEncodeOptions,
    cancel: &AtomicBool,
) -> Result<Vec<RawFrame>, String> {
    const MAX_INSPECTED_GIF_FRAMES: usize = 4_000;
    let file = File::open(path).map_err(|e| format!("Failed to open GIF: {e}"))?;
    let decoder =
        GifDecoder::new(BufReader::new(file)).map_err(|e| format!("Failed to decode GIF: {e}"))?;

    let trim_start_ms = opts
        .trim_start_secs
        .filter(|v| v.is_finite() && *v > 0.0)
        .map(|v| v * 1000.0)
        .unwrap_or(0.0);
    let trim_end_ms = opts
        .trim_end_secs
        .filter(|v| v.is_finite() && *v > 0.0)
        .map(|v| v * 1000.0)
        .unwrap_or(f64::INFINITY);

    let target_fps = opts.fps.clamp(1.0, 30.0);
    let min_interval_ms = 1000.0 / f64::from(target_fps);

    let mut target_dims: Option<(u32, u32)> = None;
    let mut out = Vec::new();
    let mut elapsed_ms = 0.0f64;
    let mut acc_delay_ms = 0.0f64;
    let mut pending_rgba: Option<RgbaImage> = None;
    let mut seen_any = false;

    for (idx, frame_res) in decoder.into_frames().enumerate() {
        if cancel.load(Ordering::SeqCst) {
            return Err("__CANCELLED__".into());
        }
        if idx >= MAX_INSPECTED_GIF_FRAMES {
            break;
        }
        let frame = frame_res.map_err(|e| format!("Failed to read GIF frames: {e}"))?;
        seen_any = true;
        let (target_w, target_h) = *target_dims.get_or_insert_with(|| {
            let src_w = frame.buffer().width();
            let src_h = frame.buffer().height();
            compute_gif_dimensions(src_w, src_h, opts.max_width)
        });

        let (num, den) = frame.delay().numer_denom_ms();
        let delay_ms = if den == 0 {
            100.0
        } else {
            f64::from(num) / f64::from(den)
        }
        .max(10.0);

        let frame_start = elapsed_ms;
        elapsed_ms += delay_ms;

        if frame_start >= trim_end_ms {
            break;
        }
        if elapsed_ms <= trim_start_ms {
            continue;
        }

        let buf = frame.into_buffer();
        if let Some(prev) = pending_rgba.take() {
            if acc_delay_ms >= min_interval_ms {
                out.push(RawFrame {
                    rgba: prev,
                    delay_ms: acc_delay_ms.round() as u32,
                });
                pending_rgba = Some(resize_rgba(&buf, target_w, target_h, opts.resize_filter));
                acc_delay_ms = delay_ms;
            } else {
                pending_rgba = Some(prev);
                acc_delay_ms += delay_ms;
            }
        } else {
            pending_rgba = Some(resize_rgba(&buf, target_w, target_h, opts.resize_filter));
            acc_delay_ms = delay_ms;
        }
        if out.len() >= MAX_FRAMES_LIMIT {
            break;
        }
    }
    if !seen_any {
        return Err("GIF contains no frames.".to_string());
    }

    if let Some(last) = pending_rgba.take() {
        if out.len() < MAX_FRAMES_LIMIT {
            out.push(RawFrame {
                rgba: last,
                delay_ms: acc_delay_ms.max(20.0).round() as u32,
            });
        }
    }

    Ok(out)
}

fn load_static_image_frame(
    path: &Path,
    opts: &GifEncodeOptions,
    delay_ms: u32,
) -> Result<RawFrame, String> {
    let img: DynamicImage = crate::appearance::open_image_limited(path)
        .map_err(|e| format!("Failed to open image: {e}"))?;
    let rgba = img.to_rgba8();
    let (target_w, target_h) = compute_gif_dimensions(rgba.width(), rgba.height(), opts.max_width);
    let resized = resize_rgba(&rgba, target_w, target_h, opts.resize_filter);
    Ok(RawFrame {
        rgba: resized,
        delay_ms,
    })
}

fn probe_single_gif_media(raw: String) -> GifMediaInfo {
    let path_obj = Path::new(&raw);
    let name = path_obj
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(&raw)
        .to_string();
    let ext = ext_of(path_obj);

    match validate_media_path(&raw, true) {
        Ok((valid_path, valid_ext, size_bytes)) => {
            if valid_ext == "gif" {
                let mut frame_count = None;
                let mut duration_secs = None;
                let mut width = None;
                let mut height = None;
                if let Ok(file) = File::open(&valid_path) {
                    let mut options = gif::DecodeOptions::new();
                    options.skip_frame_decoding(true);
                    if let Ok(mut decoder) = options.read_info(BufReader::new(file)) {
                        width = Some(u32::from(decoder.width()));
                        height = Some(u32::from(decoder.height()));
                        let mut count = 0;
                        let mut ticks = 0u64;
                        while count < 2000 {
                            let Ok(Some(frame)) = decoder.next_frame_info() else {
                                break;
                            };
                            ticks += u64::from(frame.delay);
                            count += 1;
                        }
                        frame_count = (count > 0).then_some(count);
                        duration_secs = (count > 1).then_some(ticks as f64 / 100.0);
                    }
                }
                GifMediaInfo {
                    path: valid_path.to_string_lossy().to_string(),
                    name,
                    ext: valid_ext,
                    kind: "gif".to_string(),
                    size_bytes,
                    width,
                    height,
                    frame_count,
                    duration_secs,
                    error: None,
                }
            } else if is_video_ext(&valid_ext) {
                GifMediaInfo {
                    path: valid_path.to_string_lossy().to_string(),
                    name,
                    ext: valid_ext,
                    kind: "video".to_string(),
                    size_bytes,
                    width: None,
                    height: None,
                    frame_count: None,
                    duration_secs: None,
                    error: None,
                }
            } else {
                let (width, height) = image::image_dimensions(&valid_path)
                    .map(|(w, h)| (Some(w), Some(h)))
                    .unwrap_or((None, None));
                GifMediaInfo {
                    path: valid_path.to_string_lossy().to_string(),
                    name,
                    ext: valid_ext,
                    kind: "image".to_string(),
                    size_bytes,
                    width,
                    height,
                    frame_count: Some(1),
                    duration_secs: None,
                    error: None,
                }
            }
        }
        Err(err) => GifMediaInfo {
            path: raw,
            name,
            ext,
            kind: "image".to_string(),
            size_bytes: 0,
            width: None,
            height: None,
            frame_count: None,
            duration_secs: None,
            error: Some(err),
        },
    }
}

fn emit_gif_progress(app: &tauri::AppHandle, event: GifJobProgressEvent) {
    let _ = app.emit_to("main", GIF_PROGRESS_EVENT, event);
}

#[tauri::command]
pub async fn probe_gif_media(
    window: WebviewWindow,
    paths: Vec<String>,
) -> Result<Vec<GifMediaInfo>, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut seen = HashSet::new();
        let mut out = Vec::with_capacity(paths.len());
        for raw in paths {
            let key = path_key(Path::new(raw.trim()));
            if key.is_empty() || !seen.insert(key) {
                continue;
            }
            out.push(probe_single_gif_media(raw));
        }
        out
    })
    .await
    .map_err(|_| "Failed to inspect media files.".to_string())
}

#[tauri::command]
pub async fn convert_media_to_gif(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, GifState>,
    request: GifConvertRequest,
) -> Result<GifBatchResult, String> {
    require_main_window(&window)?;
    if request.job_id.trim().is_empty() {
        return Err("Missing job ID.".to_string());
    }
    if request.paths.is_empty() {
        return Err("No media files selected.".to_string());
    }
    let output_dir = resolve_output_dir(&app, request.output_dir.as_deref())?;
    let cancel_flag = state.register_job(&request.job_id)?;
    let _guard = GifJobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };

    let job_id = request.job_id.clone();
    let app_handle = app.clone();
    let opts = request.options.clone();
    let overwrite = request.overwrite;
    let mode = request.mode;
    let output_name = request.output_name.clone();
    let paths = request.paths.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let reserved = Mutex::new(HashSet::new());

        if mode == GifBatchMode::Sequence {
            let started = Instant::now();
            let first_raw = paths[0].clone();
            emit_gif_progress(
                &app_handle,
                GifJobProgressEvent {
                    job_id: job_id.clone(),
                    path: first_raw.clone(),
                    status: "running".to_string(),
                    progress: 5.0,
                    detail: Some("Loading images…".to_string()),
                    output_path: None,
                    output_size: None,
                    frame_count: None,
                    width: None,
                    height: None,
                    duration_ms: None,
                    elapsed_ms: None,
                    error: None,
                },
            );

            let delay_ms = opts
                .sequence_delay_ms
                .unwrap_or_else(|| (1000.0 / f64::from(opts.fps.clamp(0.5, 30.0))).round() as u32)
                .clamp(20, 60_000);

            let mut frames: Vec<RawFrame> = Vec::new();
            let mut first_src: Option<PathBuf> = None;

            for (idx, raw) in paths.iter().enumerate() {
                if cancel_flag.load(Ordering::SeqCst) {
                    return GifBatchResult {
                        job_id,
                        succeeded: 0,
                        failed: 0,
                        cancelled: true,
                        items: vec![GifItemResult {
                            path: first_raw,
                            ok: false,
                            cancelled: true,
                            output_path: None,
                            output_size: None,
                            frame_count: 0,
                            width: 0,
                            height: 0,
                            duration_ms: 0,
                            elapsed_ms: started.elapsed().as_millis() as u64,
                            error: Some("Cancelled".to_string()),
                        }],
                    };
                }
                let (src, ext, _) = match validate_media_path(raw, false) {
                    Ok(v) => v,
                    Err(err) => {
                        return GifBatchResult {
                            job_id,
                            succeeded: 0,
                            failed: 1,
                            cancelled: false,
                            items: vec![GifItemResult {
                                path: raw.clone(),
                                ok: false,
                                cancelled: false,
                                output_path: None,
                                output_size: None,
                                frame_count: 0,
                                width: 0,
                                height: 0,
                                duration_ms: 0,
                                elapsed_ms: started.elapsed().as_millis() as u64,
                                error: Some(err),
                            }],
                        };
                    }
                };
                if first_src.is_none() {
                    first_src = Some(src.clone());
                }
                let loaded = if ext == "gif" {
                    load_gif_frames(&src, &opts, &cancel_flag)
                } else {
                    load_static_image_frame(&src, &opts, delay_ms).map(|f| vec![f])
                };
                match loaded {
                    Ok(mut list) => frames.append(&mut list),
                    Err(err) => {
                        return GifBatchResult {
                            job_id,
                            succeeded: 0,
                            failed: 1,
                            cancelled: false,
                            items: vec![GifItemResult {
                                path: raw.clone(),
                                ok: false,
                                cancelled: false,
                                output_path: None,
                                output_size: None,
                                frame_count: 0,
                                width: 0,
                                height: 0,
                                duration_ms: 0,
                                elapsed_ms: started.elapsed().as_millis() as u64,
                                error: Some(err),
                            }],
                        };
                    }
                }
                if frames.len() >= MAX_FRAMES_LIMIT {
                    frames.truncate(MAX_FRAMES_LIMIT);
                    break;
                }
                let pct = 5.0 + 10.0 * ((idx + 1) as f32 / paths.len() as f32);
                emit_gif_progress(
                    &app_handle,
                    GifJobProgressEvent {
                        job_id: job_id.clone(),
                        path: first_raw.clone(),
                        status: "running".to_string(),
                        progress: pct,
                        detail: Some(format!("Loaded {}/{}", idx + 1, paths.len())),
                        output_path: None,
                        output_size: None,
                        frame_count: None,
                        width: None,
                        height: None,
                        duration_ms: None,
                        elapsed_ms: None,
                        error: None,
                    },
                );
            }

            let stem = output_name
                .as_deref()
                .map(sanitize_output_stem)
                .unwrap_or_else(|| "slideshow".to_string());
            let base_src = first_src.unwrap_or_else(|| PathBuf::from(&first_raw));
            let fake_src = base_src
                .parent()
                .map(|p| p.join(format!("{stem}.png")))
                .unwrap_or_else(|| PathBuf::from(format!("{stem}.png")));
            let dest = match resolve_output_path_reserved(
                &fake_src,
                output_dir.as_deref(),
                "gif",
                overwrite,
                &reserved,
            ) {
                Ok(p) => p,
                Err(err) => {
                    return GifBatchResult {
                        job_id,
                        succeeded: 0,
                        failed: 1,
                        cancelled: false,
                        items: vec![GifItemResult {
                            path: first_raw,
                            ok: false,
                            cancelled: false,
                            output_path: None,
                            output_size: None,
                            frame_count: 0,
                            width: 0,
                            height: 0,
                            duration_ms: 0,
                            elapsed_ms: started.elapsed().as_millis() as u64,
                            error: Some(err),
                        }],
                    };
                }
            };

            let res = encode_frames_to_file(
                frames,
                &dest,
                overwrite,
                &opts,
                &cancel_flag,
                |pct, detail| {
                    emit_gif_progress(
                        &app_handle,
                        GifJobProgressEvent {
                            job_id: job_id.clone(),
                            path: first_raw.clone(),
                            status: "running".to_string(),
                            progress: pct,
                            detail: Some(detail.to_string()),
                            output_path: None,
                            output_size: None,
                            frame_count: None,
                            width: None,
                            height: None,
                            duration_ms: None,
                            elapsed_ms: None,
                            error: None,
                        },
                    );
                },
            );
            let elapsed_ms = started.elapsed().as_millis() as u64;
            return match res {
                Ok((size, frame_count, width, height, duration_ms)) => {
                    let out_str = dest.to_string_lossy().to_string();
                    emit_gif_progress(
                        &app_handle,
                        GifJobProgressEvent {
                            job_id: job_id.clone(),
                            path: first_raw.clone(),
                            status: "done".to_string(),
                            progress: 100.0,
                            detail: None,
                            output_path: Some(out_str.clone()),
                            output_size: Some(size),
                            frame_count: Some(frame_count),
                            width: Some(width),
                            height: Some(height),
                            duration_ms: Some(duration_ms),
                            elapsed_ms: Some(elapsed_ms),
                            error: None,
                        },
                    );
                    GifBatchResult {
                        job_id,
                        succeeded: 1,
                        failed: 0,
                        cancelled: false,
                        items: vec![GifItemResult {
                            path: first_raw,
                            ok: true,
                            cancelled: false,
                            output_path: Some(out_str),
                            output_size: Some(size),
                            frame_count,
                            width,
                            height,
                            duration_ms,
                            elapsed_ms,
                            error: None,
                        }],
                    }
                }
                Err(err) if err == "__CANCELLED__" => GifBatchResult {
                    job_id,
                    succeeded: 0,
                    failed: 0,
                    cancelled: true,
                    items: vec![GifItemResult {
                        path: first_raw,
                        ok: false,
                        cancelled: true,
                        output_path: None,
                        output_size: None,
                        frame_count: 0,
                        width: 0,
                        height: 0,
                        duration_ms: 0,
                        elapsed_ms,
                        error: Some("Cancelled".to_string()),
                    }],
                },
                Err(err) => {
                    emit_gif_progress(
                        &app_handle,
                        GifJobProgressEvent {
                            job_id: job_id.clone(),
                            path: first_raw.clone(),
                            status: "error".to_string(),
                            progress: 0.0,
                            detail: None,
                            output_path: None,
                            output_size: None,
                            frame_count: None,
                            width: None,
                            height: None,
                            duration_ms: None,
                            elapsed_ms: Some(elapsed_ms),
                            error: Some(err.clone()),
                        },
                    );
                    GifBatchResult {
                        job_id,
                        succeeded: 0,
                        failed: 1,
                        cancelled: false,
                        items: vec![GifItemResult {
                            path: first_raw,
                            ok: false,
                            cancelled: false,
                            output_path: None,
                            output_size: None,
                            frame_count: 0,
                            width: 0,
                            height: 0,
                            duration_ms: 0,
                            elapsed_ms,
                            error: Some(err),
                        }],
                    }
                }
            };
        }

        // Batch mode: each image/GIF -> its own GIF
        let worker_count = {
            let cores = std::thread::available_parallelism()
                .map(|n| n.get())
                .unwrap_or(2);
            (cores / 2).clamp(1, 3).min(paths.len().max(1))
        };
        let next_idx = AtomicUsize::new(0);
        let results: Vec<Mutex<Option<GifItemResult>>> =
            (0..paths.len()).map(|_| Mutex::new(None)).collect();

        std::thread::scope(|scope| {
            for _ in 0..worker_count {
                scope.spawn(|| {
                    while let Some(idx) = {
                        let i = next_idx.fetch_add(1, Ordering::Relaxed);
                        (i < paths.len()).then_some(i)
                    } {
                        let raw = paths[idx].clone();
                        let started = Instant::now();
                        let item = if cancel_flag.load(Ordering::SeqCst) {
                            GifItemResult {
                                path: raw,
                                ok: false,
                                cancelled: true,
                                output_path: None,
                                output_size: None,
                                frame_count: 0,
                                width: 0,
                                height: 0,
                                duration_ms: 0,
                                elapsed_ms: 0,
                                error: Some("Cancelled".to_string()),
                            }
                        } else {
                            emit_gif_progress(
                                &app_handle,
                                GifJobProgressEvent {
                                    job_id: job_id.clone(),
                                    path: raw.clone(),
                                    status: "running".to_string(),
                                    progress: 10.0,
                                    detail: Some("Decoding…".to_string()),
                                    output_path: None,
                                    output_size: None,
                                    frame_count: None,
                                    width: None,
                                    height: None,
                                    duration_ms: None,
                                    elapsed_ms: None,
                                    error: None,
                                },
                            );

                            let outcome =
                                validate_media_path(&raw, false).and_then(|(src, ext, _)| {
                                    let frames = if ext == "gif" {
                                        load_gif_frames(&src, &opts, &cancel_flag)?
                                    } else {
                                        vec![load_static_image_frame(&src, &opts, 0)?]
                                    };
                                    let dest = resolve_output_path_reserved(
                                        &src,
                                        output_dir.as_deref(),
                                        "gif",
                                        overwrite,
                                        &reserved,
                                    )?;
                                    let (size, fc, w, h, dur) = encode_frames_to_file(
                                        frames,
                                        &dest,
                                        overwrite,
                                        &opts,
                                        &cancel_flag,
                                        |pct, detail| {
                                            emit_gif_progress(
                                                &app_handle,
                                                GifJobProgressEvent {
                                                    job_id: job_id.clone(),
                                                    path: raw.clone(),
                                                    status: "running".to_string(),
                                                    progress: pct,
                                                    detail: Some(detail.to_string()),
                                                    output_path: None,
                                                    output_size: None,
                                                    frame_count: None,
                                                    width: None,
                                                    height: None,
                                                    duration_ms: None,
                                                    elapsed_ms: None,
                                                    error: None,
                                                },
                                            );
                                        },
                                    )?;
                                    Ok((dest, size, fc, w, h, dur))
                                });
                            let elapsed_ms = started.elapsed().as_millis() as u64;
                            match outcome {
                                Ok((dest, size, fc, w, h, dur)) => {
                                    let out_str = dest.to_string_lossy().to_string();
                                    emit_gif_progress(
                                        &app_handle,
                                        GifJobProgressEvent {
                                            job_id: job_id.clone(),
                                            path: raw.clone(),
                                            status: "done".to_string(),
                                            progress: 100.0,
                                            detail: None,
                                            output_path: Some(out_str.clone()),
                                            output_size: Some(size),
                                            frame_count: Some(fc),
                                            width: Some(w),
                                            height: Some(h),
                                            duration_ms: Some(dur),
                                            elapsed_ms: Some(elapsed_ms),
                                            error: None,
                                        },
                                    );
                                    GifItemResult {
                                        path: raw,
                                        ok: true,
                                        cancelled: false,
                                        output_path: Some(out_str),
                                        output_size: Some(size),
                                        frame_count: fc,
                                        width: w,
                                        height: h,
                                        duration_ms: dur,
                                        elapsed_ms,
                                        error: None,
                                    }
                                }
                                Err(err) if err == "__CANCELLED__" => {
                                    emit_gif_progress(
                                        &app_handle,
                                        GifJobProgressEvent {
                                            job_id: job_id.clone(),
                                            path: raw.clone(),
                                            status: "cancelled".to_string(),
                                            progress: 0.0,
                                            detail: None,
                                            output_path: None,
                                            output_size: None,
                                            frame_count: None,
                                            width: None,
                                            height: None,
                                            duration_ms: None,
                                            elapsed_ms: Some(elapsed_ms),
                                            error: Some("Cancelled".to_string()),
                                        },
                                    );
                                    GifItemResult {
                                        path: raw,
                                        ok: false,
                                        cancelled: true,
                                        output_path: None,
                                        output_size: None,
                                        frame_count: 0,
                                        width: 0,
                                        height: 0,
                                        duration_ms: 0,
                                        elapsed_ms,
                                        error: Some("Cancelled".to_string()),
                                    }
                                }
                                Err(err) => {
                                    emit_gif_progress(
                                        &app_handle,
                                        GifJobProgressEvent {
                                            job_id: job_id.clone(),
                                            path: raw.clone(),
                                            status: "error".to_string(),
                                            progress: 0.0,
                                            detail: None,
                                            output_path: None,
                                            output_size: None,
                                            frame_count: None,
                                            width: None,
                                            height: None,
                                            duration_ms: None,
                                            elapsed_ms: Some(elapsed_ms),
                                            error: Some(err.clone()),
                                        },
                                    );
                                    GifItemResult {
                                        path: raw,
                                        ok: false,
                                        cancelled: false,
                                        output_path: None,
                                        output_size: None,
                                        frame_count: 0,
                                        width: 0,
                                        height: 0,
                                        duration_ms: 0,
                                        elapsed_ms,
                                        error: Some(err),
                                    }
                                }
                            }
                        };
                        if let Ok(mut slot) = results[idx].lock() {
                            *slot = Some(item);
                        }
                    }
                });
            }
        });

        let items: Vec<GifItemResult> = results
            .into_iter()
            .filter_map(|m| m.into_inner().ok().flatten())
            .collect();
        let succeeded = items.iter().filter(|i| i.ok).count();
        let failed = items.iter().filter(|i| !i.ok && !i.cancelled).count();
        let cancelled = cancel_flag.load(Ordering::SeqCst) || items.iter().any(|i| i.cancelled);
        GifBatchResult {
            job_id,
            succeeded,
            failed,
            cancelled,
            items,
        }
    })
    .await
    .map_err(|_| "GIF conversion worker failed.".to_string())
}

#[tauri::command]
pub async fn read_media_video_bytes(
    window: WebviewWindow,
    path: String,
) -> Result<Response, String> {
    require_main_window(&window)?;
    let (valid_path, ext, size) = validate_media_path(&path, true)?;
    if !is_video_ext(&ext) {
        return Err("Selected file is not a supported video.".to_string());
    }
    if size > MAX_VIDEO_IPC_BYTES {
        return Err(
            "Video exceeds 256 MB direct-load limit. Use \"Open large video…\" to stream directly from disk."
                .to_string(),
        );
    }
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        fs::read(&valid_path).map_err(|e| format!("Failed to read video file: {e}"))
    })
    .await
    .map_err(|_| "Video read task failed.".to_string())??;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn read_gif_preview_bytes(
    window: WebviewWindow,
    path: String,
) -> Result<Response, String> {
    require_main_window(&window)?;
    let (valid_path, ext, size) = validate_media_path(&path, false)?;
    if ext != "gif" {
        return Err("Preview file must be a GIF.".to_string());
    }
    if size > MAX_PREVIEW_GIF_BYTES {
        return Err(
            "GIF is larger than 50 MB preview limit. Use Reveal to open externally.".to_string(),
        );
    }
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        fs::read(&valid_path).map_err(|e| format!("Failed to read GIF preview: {e}"))
    })
    .await
    .map_err(|_| "Preview read task failed.".to_string())??;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub fn gif_video_session_start(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, GifState>,
    request: GifVideoSessionStartRequest,
) -> Result<String, String> {
    require_main_window(&window)?;
    if request.session_id.trim().is_empty() {
        return Err("Missing session ID.".to_string());
    }
    if request.width == 0
        || request.height == 0
        || request.width > MAX_GIF_DIMENSION
        || request.height > MAX_GIF_DIMENSION
    {
        return Err("Invalid frame dimensions.".to_string());
    }
    let output_dir = resolve_output_dir(&app, request.output_dir.as_deref())?;
    let mut sessions = state
        .video_sessions
        .lock()
        .map_err(|_| "GIF session lock failed.".to_string())?;
    if sessions.contains_key(&request.session_id) {
        return Err("A video GIF session with this ID already exists.".to_string());
    }
    if sessions.len() >= MAX_ACTIVE_VIDEO_SESSIONS {
        return Err(
            "Too many active video GIF sessions. Finish or cancel an existing session first."
                .to_string(),
        );
    }
    state.eviction.get_or_init(|| {
        let registry = Arc::downgrade(&state.video_sessions);
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(std::time::Duration::from_secs(60)).await;
                let Some(sessions) = registry.upgrade() else {
                    break;
                };
                sessions
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .retain(|_, session| session.last_activity.elapsed().as_secs() < 300);
            }
        });
    });
    sessions.insert(
        request.session_id.clone(),
        ActiveVideoSession {
            source_name: sanitize_output_stem(&request.source_name),
            width: request.width,
            height: request.height,
            options: request.options,
            output_dir,
            overwrite: request.overwrite,
            cancel_flag: Arc::new(AtomicBool::new(false)),
            frames: Vec::new(),
            last_activity: Instant::now(),
            total_bytes: 0,
        },
    );
    Ok(request.session_id)
}

#[tauri::command]
pub fn gif_video_session_push_frame(
    window: WebviewWindow,
    state: State<'_, GifState>,
    request: Request<'_>,
) -> Result<usize, String> {
    require_main_window(&window)?;
    let headers = request.headers();
    let session_id = headers
        .get("x-session-id")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "Missing x-session-id header.".to_string())?;
    let delay_ms: u32 = headers
        .get("x-delay-ms")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse().ok())
        .unwrap_or(83);
    let width: u32 = headers
        .get("x-width")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let height: u32 = headers
        .get("x-height")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);

    let raw_bytes = match request.body() {
        InvokeBody::Raw(bytes) => bytes.clone(),
        InvokeBody::Json(_) => return Err("Expected raw RGBA bytes for video frame.".to_string()),
    };

    let mut sessions = state
        .video_sessions
        .lock()
        .map_err(|_| "GIF session lock failed.".to_string())?;
    let session = sessions
        .get_mut(session_id)
        .ok_or_else(|| "Video GIF session not found.".to_string())?;
    if session.cancel_flag.load(Ordering::SeqCst) {
        return Err("__CANCELLED__".to_string());
    }
    if session.frames.len() >= MAX_FRAMES_LIMIT {
        return Err(format!("Maximum frame limit ({MAX_FRAMES_LIMIT}) reached."));
    }
    let fw = if width > 0 { width } else { session.width };
    let fh = if height > 0 { height } else { session.height };
    if fw == 0 || fh == 0 || fw > MAX_GIF_DIMENSION || fh > MAX_GIF_DIMENSION {
        return Err("Invalid frame dimensions.".to_string());
    }
    let expected = (fw as usize)
        .checked_mul(fh as usize)
        .and_then(|n| n.checked_mul(4))
        .ok_or_else(|| "Frame dimensions overflow.".to_string())?;
    if raw_bytes.len() != expected {
        return Err(format!(
            "RGBA byte length mismatch (got {}, expected {}).",
            raw_bytes.len(),
            expected
        ));
    }
    let next_bytes = session.total_bytes.saturating_add(raw_bytes.len());
    if next_bytes > MAX_VIDEO_SESSION_BYTES {
        return Err(
            "Video GIF session memory limit (512 MiB) reached. Lower the resolution, FPS, or clip duration."
                .to_string(),
        );
    }
    let rgba = RgbaImage::from_raw(fw, fh, raw_bytes)
        .ok_or_else(|| "Failed to build frame image buffer.".to_string())?;
    session.last_activity = Instant::now();
    session.total_bytes = next_bytes;
    session.frames.push(RawFrame { rgba, delay_ms });
    Ok(session.frames.len())
}

#[tauri::command]
pub async fn gif_video_session_finish(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, GifState>,
    session_id: String,
    source_path: String,
) -> Result<GifItemResult, String> {
    require_main_window(&window)?;
    // Install the encoding flag before releasing the session lock so cancellation
    // always finds the job during the handoff to the blocking worker.
    let session = {
        let mut sessions = state
            .video_sessions
            .lock()
            .map_err(|_| "GIF session lock failed.")?;
        let mut session = sessions
            .remove(&session_id)
            .ok_or("Video GIF session not found.")?;
        if session.cancel_flag.load(Ordering::SeqCst) {
            return Err("Cancelled".into());
        }
        session.cancel_flag = state.register_job(&session_id)?;
        session
    };
    let _job = GifJobGuard {
        state: &state,
        job_id: session_id.clone(),
    };

    let started = Instant::now();
    let app_handle = app.clone();
    let sid = session_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        if session.cancel_flag.load(Ordering::SeqCst) {
            return Ok(GifItemResult {
                path: source_path,
                ok: false,
                cancelled: true,
                output_path: None,
                output_size: None,
                frame_count: 0,
                width: 0,
                height: 0,
                duration_ms: 0,
                elapsed_ms: 0,
                error: Some("Cancelled".to_string()),
            });
        }
        let reserved = Mutex::new(HashSet::new());
        let src_dummy = PathBuf::from(&source_path);
        let fallback_dir = session.output_dir.clone().or_else(|| {
            src_dummy
                .is_absolute()
                .then(|| src_dummy.parent().map(Path::to_path_buf))
                .flatten()
        });
        let fake_src = PathBuf::from(format!("{}.mp4", session.source_name));
        let dest = resolve_output_path_reserved(
            &fake_src,
            fallback_dir.as_deref(),
            "gif",
            session.overwrite,
            &reserved,
        )?;
        let res = encode_frames_to_file(
            session.frames,
            &dest,
            session.overwrite,
            &session.options,
            &session.cancel_flag,
            |pct, detail| {
                emit_gif_progress(
                    &app_handle,
                    GifJobProgressEvent {
                        job_id: sid.clone(),
                        path: source_path.clone(),
                        status: "running".to_string(),
                        progress: pct,
                        detail: Some(detail.to_string()),
                        output_path: None,
                        output_size: None,
                        frame_count: None,
                        width: None,
                        height: None,
                        duration_ms: None,
                        elapsed_ms: None,
                        error: None,
                    },
                );
            },
        );
        let elapsed_ms = started.elapsed().as_millis() as u64;
        match res {
            Ok((size, fc, w, h, dur)) => {
                let out_str = dest.to_string_lossy().to_string();
                emit_gif_progress(
                    &app_handle,
                    GifJobProgressEvent {
                        job_id: sid,
                        path: source_path.clone(),
                        status: "done".to_string(),
                        progress: 100.0,
                        detail: None,
                        output_path: Some(out_str.clone()),
                        output_size: Some(size),
                        frame_count: Some(fc),
                        width: Some(w),
                        height: Some(h),
                        duration_ms: Some(dur),
                        elapsed_ms: Some(elapsed_ms),
                        error: None,
                    },
                );
                Ok(GifItemResult {
                    path: source_path,
                    ok: true,
                    cancelled: false,
                    output_path: Some(out_str),
                    output_size: Some(size),
                    frame_count: fc,
                    width: w,
                    height: h,
                    duration_ms: dur,
                    elapsed_ms,
                    error: None,
                })
            }
            Err(err) if err == "__CANCELLED__" => Ok(GifItemResult {
                path: source_path,
                ok: false,
                cancelled: true,
                output_path: None,
                output_size: None,
                frame_count: 0,
                width: 0,
                height: 0,
                duration_ms: 0,
                elapsed_ms,
                error: Some("Cancelled".to_string()),
            }),
            Err(err) => Ok(GifItemResult {
                path: source_path,
                ok: false,
                cancelled: false,
                output_path: None,
                output_size: None,
                frame_count: 0,
                width: 0,
                height: 0,
                duration_ms: 0,
                elapsed_ms,
                error: Some(err),
            }),
        }
    })
    .await
    .map_err(|_| "Video GIF encoding failed.".to_string())?
}

#[tauri::command]
pub fn gif_video_session_cancel(
    window: WebviewWindow,
    state: State<'_, GifState>,
    session_id: String,
) -> bool {
    if require_main_window(&window).is_err() {
        return false;
    }
    state.cancel(&session_id)
}

#[tauri::command]
pub fn cancel_gif_job(window: WebviewWindow, state: State<'_, GifState>, job_id: String) -> bool {
    if require_main_window(&window).is_err() {
        return false;
    }
    state.cancel(&job_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_solid_frame(w: u32, h: u32, rgba: [u8; 4], delay_ms: u32) -> RawFrame {
        let mut img = RgbaImage::new(w, h);
        for px in img.pixels_mut() {
            *px = image::Rgba(rgba);
        }
        RawFrame {
            rgba: img,
            delay_ms,
        }
    }

    #[test]
    fn concurrent_output_is_preserved_unless_overwrite_is_enabled() {
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("output.gif");
        let encode = |overwrite| {
            encode_frames_to_file(
                vec![make_solid_frame(8, 8, [0, 0, 0, 255], 100)],
                &dest,
                overwrite,
                &GifEncodeOptions::default(),
                &AtomicBool::new(false),
                |_, stage| {
                    if stage.starts_with("Writing") {
                        fs::write(&dest, b"other job").unwrap();
                    }
                },
            )
        };
        assert!(encode(false).is_err());
        assert_eq!(fs::read(&dest).unwrap(), b"other job");
        encode(true).unwrap();
        assert!(fs::read(&dest).unwrap().starts_with(b"GIF8"));
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn cancellation_during_final_write_preserves_destination() {
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("output.gif");
        fs::write(&dest, b"original").unwrap();
        let state = GifState::default();
        let flag = state.register_job("test").unwrap();
        let frame = make_solid_frame(8, 8, [0, 0, 0, 255], 100);
        let result = encode_frames_to_file(
            vec![frame],
            &dest,
            true,
            &GifEncodeOptions::default(),
            &flag,
            |_, stage| {
                if stage.starts_with("Writing") {
                    assert!(state.cancel("test"));
                }
            },
        );
        assert_eq!(result.unwrap_err(), "__CANCELLED__");
        assert_eq!(fs::read(dest).unwrap(), b"original");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn compute_gif_dimensions_scales_down_and_preserves_aspect() {
        assert_eq!(compute_gif_dimensions(1920, 1080, Some(480)), (480, 270));
        assert_eq!(compute_gif_dimensions(400, 300, Some(800)), (400, 300));
        assert_eq!(compute_gif_dimensions(3840, 2160, None), (1920, 1080));
    }

    #[test]
    fn apply_playback_variants() {
        let frames = vec![
            make_solid_frame(4, 4, [255, 0, 0, 255], 100),
            make_solid_frame(4, 4, [0, 255, 0, 255], 100),
            make_solid_frame(4, 4, [0, 0, 255, 255], 100),
        ];
        let rev = apply_playback(frames.clone(), GifPlayback::Reverse);
        assert_eq!(rev[0].rgba.get_pixel(0, 0).0, [0, 0, 255, 255]);
        assert_eq!(rev[2].rgba.get_pixel(0, 0).0, [255, 0, 0, 255]);

        let boom = apply_playback(frames, GifPlayback::Boomerang);
        assert_eq!(boom.len(), 4);
        assert_eq!(boom[3].rgba.get_pixel(0, 0).0, [0, 255, 0, 255]);
    }

    #[test]
    fn encode_delta_collapses_identical_frames_and_crops_dirty_rect() {
        let dir = tempfile::tempdir().expect("tempdir");
        let dest_delta = dir.path().join("delta.gif");
        let dest_full = dir.path().join("full.gif");

        let f1 = make_solid_frame(64, 64, [20, 30, 40, 255], 100);
        let f2 = f1.clone(); // Identical -> should collapse into f1 delay!
        let mut f3 = f1.clone();
        for y in 10..18 {
            for x in 10..18 {
                f3.rgba.put_pixel(x, y, image::Rgba([240, 80, 60, 255]));
            }
        }
        let cancel = AtomicBool::new(false);

        let mut opts = GifEncodeOptions {
            quantizer: GifQuantizer::Balanced,
            dither: GifDither::None,
            max_colors: 32,
            delta_optimize: true,
            fuzz_tolerance: 2,
            ..Default::default()
        };

        let (sz_delta, fc_delta, w, h, dur) = encode_frames_to_file(
            vec![f1.clone(), f2.clone(), f3.clone()],
            &dest_delta,
            false,
            &opts,
            &cancel,
            |_, _| {},
        )
        .expect("encode delta gif");
        assert_eq!((w, h), (64, 64));
        assert_eq!(fc_delta, 2, "identical frame should merge into prior frame");
        assert_eq!(dur, 300);
        assert!(sz_delta > 0);

        opts.delta_optimize = false;
        let (sz_full, fc_full, _, _, _) = encode_frames_to_file(
            vec![f1, f2, f3],
            &dest_full,
            false,
            &opts,
            &cancel,
            |_, _| {},
        )
        .expect("encode full gif");
        assert_eq!(fc_full, 3);
        assert!(
            sz_delta <= sz_full,
            "delta GIF ({sz_delta}) should be <= full GIF ({sz_full})"
        );

        let bytes = fs::read(&dest_delta).expect("read delta gif");
        assert!(bytes.starts_with(b"GIF8"));
    }

    #[test]
    fn encode_supports_all_quantizers_and_dithers() {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut gradient = RgbaImage::new(32, 32);
        for y in 0..32 {
            for x in 0..32 {
                gradient.put_pixel(x, y, image::Rgba([(x * 8) as u8, (y * 8) as u8, 128, 255]));
            }
        }
        let frame = RawFrame {
            rgba: gradient,
            delay_ms: 80,
        };
        let cancel = AtomicBool::new(false);

        for (q, d, c, sp) in [
            (GifQuantizer::Fast, GifDither::None, 256, 25),
            (GifQuantizer::Balanced, GifDither::Ordered, 64, 10),
            (GifQuantizer::Quality, GifDither::Floyd, 16, 1),
        ] {
            let dest = dir.path().join(format!("{q:?}_{d:?}_{c}.gif"));
            let opts = GifEncodeOptions {
                quantizer: q,
                dither: d,
                max_colors: c,
                encode_speed: sp,
                ..Default::default()
            };
            let (sz, fc, _, _, _) =
                encode_frames_to_file(vec![frame.clone()], &dest, false, &opts, &cancel, |_, _| {})
                    .expect("encode variant");
            assert!(sz > 0);
            assert_eq!(fc, 1);
        }
    }

    #[test]
    fn roundtrip_animated_gif_and_transparency_clear() {
        let dir = tempfile::tempdir().expect("tempdir");
        let src = dir.path().join("src.gif");
        let out = dir.path().join("out.gif");
        let f1 = make_solid_frame(20, 20, [255, 0, 0, 255], 100);
        let f2 = make_solid_frame(20, 20, [0, 0, 0, 0], 100); // opaque -> transparent clear!
        let cancel = AtomicBool::new(false);
        let opts = GifEncodeOptions {
            delta_optimize: true,
            max_colors: 32,
            ..Default::default()
        };
        encode_frames_to_file(vec![f1, f2], &src, false, &opts, &cancel, |_, _| {})
            .expect("write src gif");

        let info = probe_single_gif_media(src.to_string_lossy().to_string());
        assert_eq!(info.frame_count, Some(2));
        assert_eq!(info.duration_secs, Some(0.2));
        let loaded = load_gif_frames(&src, &opts, &cancel).expect("reload animated gif");
        assert_eq!(loaded.len(), 2);

        let (sz, fc, _, _, _) =
            encode_frames_to_file(loaded, &out, false, &opts, &cancel, |_, _| {})
                .expect("re-encode gif");
        assert!(sz > 0);
        assert_eq!(fc, 2);
    }
}
