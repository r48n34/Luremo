use crate::app_icons::is_unc_or_device_path;
use crate::os_nav::resolve_command_path;
use crate::require_main_window;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::codecs::bmp::BmpEncoder;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use image::codecs::webp::WebPEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, ExtendedColorType, ImageEncoder, RgbaImage};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufWriter, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;

const MAX_IMAGE_OUTPUT_EDGE: u32 = 16_384;
const MAX_IMAGE_WORKERS: usize = 4;
const PROGRESS_EVENT: &str = "media-job-progress";
const FFPROBE_ARGS: &[&str] = &[
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
];

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

struct ActiveRecording {
    path: PathBuf,
    file: BufWriter<File>,
    bytes_written: u64,
}

#[derive(Default)]
pub struct MediaState {
    active_jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
    active_recordings: Mutex<HashMap<String, ActiveRecording>>,
}

impl MediaState {
    fn register_job(&self, job_id: &str) -> Result<Arc<AtomicBool>, String> {
        let mut map = self
            .active_jobs
            .lock()
            .map_err(|_| "Media job registry lock failed.".to_string())?;
        if map.contains_key(job_id) {
            return Err("A media job with this ID is already running.".to_string());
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
        if let Ok(map) = self.active_jobs.lock() {
            if let Some(flag) = map.get(job_id) {
                flag.store(true, Ordering::SeqCst);
                return true;
            }
        }
        false
    }

    pub fn stop_all(&self) {
        if let Ok(map) = self.active_jobs.lock() {
            for flag in map.values() {
                flag.store(true, Ordering::SeqCst);
            }
        }
        if let Ok(mut recs) = self.active_recordings.lock() {
            for (_, mut rec) in recs.drain() {
                let _ = rec.file.flush();
            }
        }
    }
}

struct JobGuard<'a> {
    state: &'a MediaState,
    job_id: String,
}

impl Drop for JobGuard<'_> {
    fn drop(&mut self) {
        self.state.finish_job(&self.job_id);
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum MediaKind {
    Image,
    AudioVideo,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ImageOutputFormat {
    Jpeg,
    Webp,
    Png,
    Bmp,
}

impl ImageOutputFormat {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Jpeg => "jpg",
            Self::Webp => "webp",
            Self::Png => "png",
            Self::Bmp => "bmp",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AudioOutputFormat {
    Mp3,
    M4a,
    Wav,
    Ogg,
    Flac,
}

impl AudioOutputFormat {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Mp3 => "mp3",
            Self::M4a => "m4a",
            Self::Wav => "wav",
            Self::Ogg => "ogg",
            Self::Flac => "flac",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaFileInfo {
    pub path: String,
    pub name: String,
    pub ext: String,
    pub size_bytes: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_secs: Option<f64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageConvertRequest {
    pub job_id: String,
    pub paths: Vec<String>,
    pub format: ImageOutputFormat,
    pub quality: u8,
    pub scale: f32,
    pub output_dir: Option<String>,
    pub overwrite: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioExtractRequest {
    pub job_id: String,
    pub paths: Vec<String>,
    pub format: AudioOutputFormat,
    pub bitrate_kbps: u32,
    pub output_dir: Option<String>,
    pub overwrite: bool,
    pub custom_ffmpeg_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioRuntimeStatus {
    pub available: bool,
    pub ffmpeg_path: Option<String>,
    pub ffprobe_path: Option<String>,
    pub version: Option<String>,
    pub custom_path_error: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaJobProgressEvent {
    pub job_id: String,
    pub path: String,
    pub status: String, // "running" | "done" | "error" | "cancelled"
    pub progress: f32,  // 0..100
    pub output_path: Option<String>,
    pub output_size: Option<u64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaItemResult {
    pub path: String,
    pub ok: bool,
    pub cancelled: bool,
    pub output_path: Option<String>,
    pub output_size: Option<u64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStartRequest {
    pub id: String,
    pub file_name: String,
    pub ext: String,
    pub output_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStartResponse {
    pub id: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingFileResult {
    pub path: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaBatchResult {
    pub job_id: String,
    pub succeeded: usize,
    pub failed: usize,
    pub cancelled: bool,
    pub items: Vec<MediaItemResult>,
}

fn path_key(path: &Path) -> String {
    if cfg!(windows) {
        path.to_string_lossy().to_ascii_lowercase()
    } else {
        path.to_string_lossy().to_string()
    }
}

fn dedupe_paths(paths: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::with_capacity(paths.len());
    for raw in paths {
        let key = path_key(Path::new(raw.trim()));
        if !key.is_empty() && seen.insert(key) {
            out.push(raw);
        }
    }
    out
}

fn is_supported_image_ext(ext: &str) -> bool {
    matches!(
        ext,
        "png" | "jpg" | "jpeg" | "bmp" | "tif" | "tiff" | "gif" | "webp"
    )
}

fn is_supported_audio_video_ext(ext: &str) -> bool {
    matches!(
        ext,
        "mp4" | "mov" | "webm" | "mkv" | "mp3" | "wav" | "ogg" | "flac"
    )
}

pub(crate) fn validate_input_file(raw: &str, kind: MediaKind) -> Result<(PathBuf, u64), String> {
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
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match kind {
        MediaKind::Image => {
            if !is_supported_image_ext(&ext) {
                return Err(format!("Unsupported image format: .{ext}"));
            }
        }
        MediaKind::AudioVideo => {
            if !is_supported_audio_video_ext(&ext) {
                return Err(format!("Unsupported media format: .{ext}"));
            }
        }
    }
    Ok((path, meta.len()))
}

fn validate_output_dir(raw: Option<&str>) -> Result<Option<PathBuf>, String> {
    let Some(dir_str) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if is_unc_or_device_path(dir_str) {
        return Err("Network/UNC output paths are not allowed.".to_string());
    }
    let dir = PathBuf::from(dir_str);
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

fn paths_equal(a: &Path, b: &Path) -> bool {
    path_key(a) == path_key(b)
}

/// Allocates a collision-free output path and reserves it in `reserved` so
/// concurrent batch workers (e.g. `banner.png` + `banner.webp` -> `banner.jpg`)
/// never overwrite one another.
pub(crate) fn resolve_output_path_reserved(
    src: &Path,
    output_dir: Option<&Path>,
    target_ext: &str,
    overwrite: bool,
    reserved: &Mutex<HashSet<String>>,
) -> Result<PathBuf, String> {
    let parent = match output_dir {
        Some(dir) => dir.to_path_buf(),
        None => src
            .parent()
            .ok_or_else(|| "Could not determine source directory.".to_string())?
            .to_path_buf(),
    };
    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("output");

    let mut guard = reserved
        .lock()
        .map_err(|_| "Output path reservation lock failed.".to_string())?;

    let candidate = parent.join(format!("{stem}.{target_ext}"));
    let candidate_key = path_key(&candidate);
    if !paths_equal(&candidate, src)
        && !guard.contains(&candidate_key)
        && (overwrite || !candidate.exists())
    {
        guard.insert(candidate_key);
        return Ok(candidate);
    }

    for idx in 1..=9999 {
        let next = parent.join(format!("{stem} ({idx}).{target_ext}"));
        let key = path_key(&next);
        if !paths_equal(&next, src) && !guard.contains(&key) && !next.exists() {
            guard.insert(key);
            return Ok(next);
        }
    }
    Err("Could not allocate a unique output file name.".to_string())
}

#[cfg(test)]
pub(crate) fn resolve_output_path(
    src: &Path,
    output_dir: Option<&Path>,
    target_ext: &str,
    overwrite: bool,
) -> Result<PathBuf, String> {
    let reserved = Mutex::new(HashSet::new());
    resolve_output_path_reserved(src, output_dir, target_ext, overwrite, &reserved)
}

/// Flattens an RGBA image onto a solid white background for opaque output formats (JPEG/BMP).
fn flatten_rgba_on_white(rgba: &RgbaImage) -> Vec<u8> {
    let mut rgb = Vec::with_capacity((rgba.width() as usize) * (rgba.height() as usize) * 3);
    for px in rgba.pixels() {
        let a = u16::from(px[3]);
        let inv = 255u16.saturating_sub(a);
        let r = ((u16::from(px[0]) * a + 255 * inv + 127) / 255) as u8;
        let g = ((u16::from(px[1]) * a + 255 * inv + 127) / 255) as u8;
        let b = ((u16::from(px[2]) * a + 255 * inv + 127) / 255) as u8;
        rgb.push(r);
        rgb.push(g);
        rgb.push(b);
    }
    rgb
}

fn compute_scaled_dimensions(width: u32, height: u32, scale: f32) -> Result<(u32, u32), String> {
    if !scale.is_finite() || scale <= 0.0 {
        return Err("Scale multiplier must be a positive number.".to_string());
    }
    let clamped = scale.clamp(0.1, 8.0);
    if (clamped - 1.0).abs() < 0.001 {
        return Ok((width, height));
    }
    let new_w = (f64::from(width) * f64::from(clamped)).round().max(1.0);
    let new_h = (f64::from(height) * f64::from(clamped)).round().max(1.0);
    if new_w > f64::from(MAX_IMAGE_OUTPUT_EDGE) || new_h > f64::from(MAX_IMAGE_OUTPUT_EDGE) {
        return Err(format!(
            "Scaled output exceeds maximum dimension ({MAX_IMAGE_OUTPUT_EDGE}px)."
        ));
    }
    Ok((new_w as u32, new_h as u32))
}

fn convert_single_image(
    src: &Path,
    dest: &Path,
    format: ImageOutputFormat,
    quality: u8,
    scale: f32,
) -> Result<u64, String> {
    let decoded = image::open(src).map_err(|e| format!("Failed to decode image: {e}"))?;
    let (target_w, target_h) = compute_scaled_dimensions(decoded.width(), decoded.height(), scale)?;
    let img: DynamicImage = if target_w != decoded.width() || target_h != decoded.height() {
        decoded.resize_exact(target_w, target_h, FilterType::Lanczos3)
    } else {
        decoded
    };

    let file = File::create(dest).map_err(|e| format!("Failed to create output file: {e}"))?;
    let mut writer = BufWriter::new(file);

    let encode_result = match format {
        ImageOutputFormat::Jpeg => {
            let mut enc = JpegEncoder::new_with_quality(&mut writer, quality.clamp(1, 100));
            if img.color().has_alpha() {
                let rgb = flatten_rgba_on_white(&img.to_rgba8());
                enc.encode(&rgb, img.width(), img.height(), ExtendedColorType::Rgb8)
            } else {
                let rgb = img.to_rgb8();
                enc.encode(
                    rgb.as_raw(),
                    rgb.width(),
                    rgb.height(),
                    ExtendedColorType::Rgb8,
                )
            }
        }
        ImageOutputFormat::Webp => {
            let enc = WebPEncoder::new_lossless(&mut writer);
            if img.color().has_alpha() {
                let rgba = img.to_rgba8();
                enc.encode(
                    rgba.as_raw(),
                    rgba.width(),
                    rgba.height(),
                    ExtendedColorType::Rgba8,
                )
            } else {
                let rgb = img.to_rgb8();
                enc.encode(
                    rgb.as_raw(),
                    rgb.width(),
                    rgb.height(),
                    ExtendedColorType::Rgb8,
                )
            }
        }
        ImageOutputFormat::Png => {
            let enc = PngEncoder::new(&mut writer);
            if img.color().has_alpha() {
                let rgba = img.to_rgba8();
                enc.write_image(
                    rgba.as_raw(),
                    rgba.width(),
                    rgba.height(),
                    ExtendedColorType::Rgba8,
                )
            } else {
                let rgb = img.to_rgb8();
                enc.write_image(
                    rgb.as_raw(),
                    rgb.width(),
                    rgb.height(),
                    ExtendedColorType::Rgb8,
                )
            }
        }
        ImageOutputFormat::Bmp => {
            let mut enc = BmpEncoder::new(&mut writer);
            if img.color().has_alpha() {
                let rgb = flatten_rgba_on_white(&img.to_rgba8());
                enc.encode(&rgb, img.width(), img.height(), ExtendedColorType::Rgb8)
            } else {
                let rgb = img.to_rgb8();
                enc.encode(
                    rgb.as_raw(),
                    rgb.width(),
                    rgb.height(),
                    ExtendedColorType::Rgb8,
                )
            }
        }
    };

    if let Err(err) = encode_result {
        drop(writer);
        let _ = fs::remove_file(dest);
        return Err(format!("Failed to encode image: {err}"));
    }

    if let Err(err) = writer.flush() {
        drop(writer);
        let _ = fs::remove_file(dest);
        return Err(format!("Failed to flush output file: {err}"));
    }
    drop(writer);

    fs::metadata(dest)
        .map(|m| m.len())
        .map_err(|e| format!("Failed to read output size: {e}"))
}

struct ResolvedFfmpeg {
    ffmpeg: Option<PathBuf>,
    ffprobe: Option<PathBuf>,
    custom_path_error: Option<String>,
}

fn resolve_ffmpeg_binaries(custom_ffmpeg: Option<&str>) -> ResolvedFfmpeg {
    let mut custom_path_error = None;
    let custom = match custom_ffmpeg.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) if is_unc_or_device_path(raw) => {
            custom_path_error = Some("Custom FFmpeg path cannot be a network/UNC path.".into());
            None
        }
        Some(raw) => {
            let path = PathBuf::from(raw);
            if !path.is_absolute() {
                custom_path_error = Some("Custom FFmpeg path must be absolute.".into());
                None
            } else if !path.is_file() {
                custom_path_error = Some(format!("Custom FFmpeg binary not found: {raw}"));
                None
            } else {
                Some(path)
            }
        }
        None => None,
    };

    let ffmpeg = custom.or_else(|| resolve_command_path("ffmpeg"));
    let ffprobe = ffmpeg
        .as_ref()
        .and_then(|bin| {
            let probe_name = if cfg!(windows) {
                "ffprobe.exe"
            } else {
                "ffprobe"
            };
            bin.parent()
                .map(|dir| dir.join(probe_name))
                .filter(|p| p.is_file())
        })
        .or_else(|| resolve_command_path("ffprobe"));

    ResolvedFfmpeg {
        ffmpeg,
        ffprobe,
        custom_path_error,
    }
}

fn build_audio_extract_args(
    src: &Path,
    dest: &Path,
    format: AudioOutputFormat,
    bitrate_kbps: u32,
) -> Vec<String> {
    let safe_bitrate = bitrate_kbps.clamp(64, 320);
    let mut args = vec![
        "-nostdin".to_string(),
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
        "-y".to_string(),
        "-progress".to_string(),
        "pipe:1".to_string(),
        "-i".to_string(),
        src.to_string_lossy().to_string(),
        "-map".to_string(),
        "0:a:0".to_string(),
        "-vn".to_string(),
        "-ac".to_string(),
        "2".to_string(),
        "-ar".to_string(),
        "48000".to_string(),
    ];

    match format {
        AudioOutputFormat::Mp3 => args.extend([
            "-c:a".to_string(),
            "libmp3lame".to_string(),
            "-b:a".to_string(),
            format!("{safe_bitrate}k"),
        ]),
        AudioOutputFormat::M4a => args.extend([
            "-c:a".to_string(),
            "aac".to_string(),
            "-b:a".to_string(),
            format!("{safe_bitrate}k"),
            "-movflags".to_string(),
            "+faststart".to_string(),
        ]),
        AudioOutputFormat::Wav => args.extend(["-c:a".to_string(), "pcm_s16le".to_string()]),
        AudioOutputFormat::Ogg => args.extend([
            "-c:a".to_string(),
            "libvorbis".to_string(),
            "-b:a".to_string(),
            format!("{safe_bitrate}k"),
        ]),
        AudioOutputFormat::Flac => args.extend(["-c:a".to_string(), "flac".to_string()]),
    }

    args.push(dest.to_string_lossy().to_string());
    args
}

fn friendly_ffmpeg_error(stderr: &str) -> String {
    let trimmed = stderr.trim();
    if trimmed.is_empty() {
        return "Audio extraction failed.".to_string();
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.contains("matches no streams") || lower.contains("does not contain any stream") {
        return "No audio track found in this file.".to_string();
    }
    trimmed.to_string()
}

fn parse_progress_time_us(line: &str) -> Option<f64> {
    let trimmed = line.trim();
    let val = trimmed
        .strip_prefix("out_time_us=")
        .or_else(|| trimmed.strip_prefix("out_time_ms="))?;
    // FFmpeg reports both keys in microseconds.
    val.trim()
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite() && *v >= 0.0)
}

fn parse_duration_output(stdout: &[u8]) -> Option<f64> {
    String::from_utf8_lossy(stdout)
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|d| d.is_finite() && *d > 0.0)
}

async fn probe_duration_secs(ffprobe: &Path, src: &Path) -> Option<f64> {
    let mut cmd = Command::new(ffprobe);
    cmd.args(FFPROBE_ARGS)
        .arg(src)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd.output().await.ok()?;
    output
        .status
        .success()
        .then(|| parse_duration_output(&output.stdout))
        .flatten()
}

fn probe_duration_secs_sync(ffprobe: &Path, src: &Path) -> Option<f64> {
    let mut cmd = std::process::Command::new(ffprobe);
    cmd.args(FFPROBE_ARGS)
        .arg(src)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd.output().ok()?;
    output
        .status
        .success()
        .then(|| parse_duration_output(&output.stdout))
        .flatten()
}

fn read_ffmpeg_version(ffmpeg: &Path) -> Option<String> {
    let mut cmd = std::process::Command::new(ffmpeg);
    cmd.arg("-version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd.output().ok()?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .next()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn emit_running(app: &tauri::AppHandle, job_id: &str, path: &str, progress: f32) {
    let _ = app.emit_to(
        "main",
        PROGRESS_EVENT,
        MediaJobProgressEvent {
            job_id: job_id.to_string(),
            path: path.to_string(),
            status: "running".to_string(),
            progress,
            output_path: None,
            output_size: None,
            error: None,
        },
    );
}

fn emit_event(app: &tauri::AppHandle, event: MediaJobProgressEvent) {
    let _ = app.emit_to("main", PROGRESS_EVENT, event);
}

fn record_cancelled(app: &tauri::AppHandle, job_id: &str, path: String) -> MediaItemResult {
    let msg = "Cancelled".to_string();
    emit_event(
        app,
        MediaJobProgressEvent {
            job_id: job_id.to_string(),
            path: path.clone(),
            status: "cancelled".to_string(),
            progress: 0.0,
            output_path: None,
            output_size: None,
            error: Some(msg.clone()),
        },
    );
    MediaItemResult {
        path,
        ok: false,
        cancelled: true,
        output_path: None,
        output_size: None,
        error: Some(msg),
    }
}

fn record_error(
    app: &tauri::AppHandle,
    job_id: &str,
    path: String,
    error: String,
) -> MediaItemResult {
    emit_event(
        app,
        MediaJobProgressEvent {
            job_id: job_id.to_string(),
            path: path.clone(),
            status: "error".to_string(),
            progress: 0.0,
            output_path: None,
            output_size: None,
            error: Some(error.clone()),
        },
    );
    MediaItemResult {
        path,
        ok: false,
        cancelled: false,
        output_path: None,
        output_size: None,
        error: Some(error),
    }
}

fn record_done(
    app: &tauri::AppHandle,
    job_id: &str,
    path: String,
    output_path: String,
    output_size: u64,
) -> MediaItemResult {
    emit_event(
        app,
        MediaJobProgressEvent {
            job_id: job_id.to_string(),
            path: path.clone(),
            status: "done".to_string(),
            progress: 100.0,
            output_path: Some(output_path.clone()),
            output_size: Some(output_size),
            error: None,
        },
    );
    MediaItemResult {
        path,
        ok: true,
        cancelled: false,
        output_path: Some(output_path),
        output_size: Some(output_size),
        error: None,
    }
}

fn image_worker_count(item_count: usize) -> usize {
    if item_count <= 1 {
        return 1;
    }
    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2);
    // Use half the logical cores (capped at 4) so batch jobs stay responsive without saturating RAM/CPU.
    (cores / 2).clamp(1, MAX_IMAGE_WORKERS).min(item_count)
}

#[tauri::command]
pub async fn probe_media_files(
    window: tauri::WebviewWindow,
    paths: Vec<String>,
    kind: MediaKind,
    custom_ffmpeg_path: Option<String>,
) -> Result<Vec<MediaFileInfo>, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let ffprobe = if kind == MediaKind::AudioVideo {
            resolve_ffmpeg_binaries(custom_ffmpeg_path.as_deref()).ffprobe
        } else {
            None
        };

        dedupe_paths(paths)
            .into_iter()
            .map(|raw| {
                let path_obj = Path::new(&raw);
                let name = path_obj
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or(&raw)
                    .to_string();
                let ext = path_obj
                    .extension()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();

                match validate_input_file(&raw, kind) {
                    Ok((valid_path, size_bytes)) => {
                        let (width, height) = if kind == MediaKind::Image {
                            image::image_dimensions(&valid_path)
                                .map(|(w, h)| (Some(w), Some(h)))
                                .unwrap_or((None, None))
                        } else {
                            (None, None)
                        };
                        let duration_secs = if kind == MediaKind::AudioVideo {
                            ffprobe
                                .as_deref()
                                .and_then(|probe| probe_duration_secs_sync(probe, &valid_path))
                        } else {
                            None
                        };
                        MediaFileInfo {
                            path: valid_path.to_string_lossy().to_string(),
                            name,
                            ext,
                            size_bytes,
                            width,
                            height,
                            duration_secs,
                            error: None,
                        }
                    }
                    Err(err) => MediaFileInfo {
                        path: raw,
                        name,
                        ext,
                        size_bytes: 0,
                        width: None,
                        height: None,
                        duration_secs: None,
                        error: Some(err),
                    },
                }
            })
            .collect()
    })
    .await
    .map_err(|_| "Failed to inspect selected files.".to_string())
}

#[tauri::command]
pub async fn check_audio_runtime(
    window: tauri::WebviewWindow,
    custom_ffmpeg_path: Option<String>,
) -> Result<AudioRuntimeStatus, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let resolved = resolve_ffmpeg_binaries(custom_ffmpeg_path.as_deref());
        match resolved.ffmpeg {
            Some(bin) => {
                let version = read_ffmpeg_version(&bin);
                AudioRuntimeStatus {
                    available: true,
                    ffmpeg_path: Some(bin.to_string_lossy().to_string()),
                    ffprobe_path: resolved.ffprobe.map(|p| p.to_string_lossy().to_string()),
                    version,
                    custom_path_error: resolved.custom_path_error,
                    error: None,
                }
            }
            None => AudioRuntimeStatus {
                available: false,
                ffmpeg_path: None,
                ffprobe_path: None,
                version: None,
                custom_path_error: resolved.custom_path_error,
                error: Some(
                    "FFmpeg was not found in PATH or the selected custom path.".to_string(),
                ),
            },
        }
    })
    .await
    .map_err(|_| "Failed to check audio runtime.".to_string())
}

fn resolve_effective_output_dir(
    app: &tauri::AppHandle,
    raw: Option<&str>,
) -> Result<Option<PathBuf>, String> {
    if let Some(custom) = validate_output_dir(raw)? {
        return Ok(Some(custom));
    }
    let Ok(downloads) = app.path().download_dir() else {
        return Ok(None);
    };
    validate_output_dir(Some(&downloads.to_string_lossy()))
}

#[tauri::command]
pub fn get_default_media_output_dir(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Option<String>, String> {
    require_main_window(&window)?;
    Ok(app
        .path()
        .download_dir()
        .ok()
        .map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn convert_images(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, MediaState>,
    request: ImageConvertRequest,
) -> Result<MediaBatchResult, String> {
    require_main_window(&window)?;
    if request.job_id.trim().is_empty() {
        return Err("Missing job ID.".to_string());
    }
    let paths = dedupe_paths(request.paths);
    if paths.is_empty() {
        return Err("No images selected.".to_string());
    }
    let output_dir = resolve_effective_output_dir(&app, request.output_dir.as_deref())?;
    let cancel_flag = state.register_job(&request.job_id)?;
    let _guard = JobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };

    let job_id = request.job_id.clone();
    let app_handle = app.clone();
    let format = request.format;
    let quality = request.quality;
    let scale = request.scale;
    let overwrite = request.overwrite;

    tauri::async_runtime::spawn_blocking(move || {
        let worker_count = image_worker_count(paths.len());
        let next_idx = AtomicUsize::new(0);
        let reserved = Mutex::new(HashSet::new());
        let results: Vec<Mutex<Option<MediaItemResult>>> =
            (0..paths.len()).map(|_| Mutex::new(None)).collect();

        std::thread::scope(|scope| {
            for _ in 0..worker_count {
                scope.spawn(|| {
                    while let Some(idx) = {
                        let i = next_idx.fetch_add(1, Ordering::Relaxed);
                        (i < paths.len()).then_some(i)
                    } {
                        let raw = paths[idx].clone();
                        let item = if cancel_flag.load(Ordering::SeqCst) {
                            record_cancelled(&app_handle, &job_id, raw)
                        } else {
                            emit_running(&app_handle, &job_id, &raw, 15.0);
                            let res =
                                validate_input_file(&raw, MediaKind::Image).and_then(|(src, _)| {
                                    let dest = resolve_output_path_reserved(
                                        &src,
                                        output_dir.as_deref(),
                                        format.extension(),
                                        overwrite,
                                        &reserved,
                                    )?;
                                    let size =
                                        convert_single_image(&src, &dest, format, quality, scale)?;
                                    if cancel_flag.load(Ordering::SeqCst) {
                                        let _ = fs::remove_file(&dest);
                                        return Err("__CANCELLED__".to_string());
                                    }
                                    Ok((dest, size))
                                });
                            match res {
                                Ok((dest, size)) => record_done(
                                    &app_handle,
                                    &job_id,
                                    raw,
                                    dest.to_string_lossy().to_string(),
                                    size,
                                ),
                                Err(err) if err == "__CANCELLED__" => {
                                    record_cancelled(&app_handle, &job_id, raw)
                                }
                                Err(err) => record_error(&app_handle, &job_id, raw, err),
                            }
                        };
                        if let Ok(mut slot) = results[idx].lock() {
                            *slot = Some(item);
                        }
                    }
                });
            }
        });

        let mut items = Vec::with_capacity(paths.len());
        let mut succeeded = 0usize;
        let mut failed = 0usize;
        let mut cancelled = false;
        for slot in results {
            if let Ok(mut guard) = slot.lock() {
                if let Some(item) = guard.take() {
                    if item.ok {
                        succeeded += 1;
                    } else if item.cancelled {
                        cancelled = true;
                    } else {
                        failed += 1;
                    }
                    items.push(item);
                }
            }
        }

        MediaBatchResult {
            job_id,
            succeeded,
            failed,
            cancelled,
            items,
        }
    })
    .await
    .map_err(|_| "Image conversion task failed.".to_string())
}

#[tauri::command]
pub async fn extract_audio(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, MediaState>,
    request: AudioExtractRequest,
) -> Result<MediaBatchResult, String> {
    require_main_window(&window)?;
    if request.job_id.trim().is_empty() {
        return Err("Missing job ID.".to_string());
    }
    let paths = dedupe_paths(request.paths);
    if paths.is_empty() {
        return Err("No media files selected.".to_string());
    }
    let output_dir = resolve_effective_output_dir(&app, request.output_dir.as_deref())?;
    let resolved = resolve_ffmpeg_binaries(request.custom_ffmpeg_path.as_deref());
    let ffmpeg = resolved.ffmpeg.ok_or_else(|| {
        resolved.custom_path_error.unwrap_or_else(|| {
            "FFmpeg is required to extract audio. Install FFmpeg or locate ffmpeg executable first."
                .to_string()
        })
    })?;

    let cancel_flag = state.register_job(&request.job_id)?;
    let _guard = JobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };

    let reserved = Mutex::new(HashSet::new());
    let mut items = Vec::with_capacity(paths.len());
    let mut succeeded = 0usize;
    let mut failed = 0usize;
    let mut was_cancelled = false;

    for raw in paths {
        if cancel_flag.load(Ordering::SeqCst) {
            was_cancelled = true;
            items.push(record_cancelled(&app, &request.job_id, raw));
            continue;
        }

        let validated = validate_input_file(&raw, MediaKind::AudioVideo).and_then(|(src, _)| {
            let dest = resolve_output_path_reserved(
                &src,
                output_dir.as_deref(),
                request.format.extension(),
                request.overwrite,
                &reserved,
            )?;
            Ok((src, dest))
        });

        let (src, dest) = match validated {
            Ok(pair) => pair,
            Err(err) => {
                failed += 1;
                items.push(record_error(&app, &request.job_id, raw, err));
                continue;
            }
        };

        let duration_secs = match resolved.ffprobe.as_deref() {
            Some(probe) => probe_duration_secs(probe, &src).await,
            None => None,
        };

        emit_running(&app, &request.job_id, &raw, 0.0);

        let args = build_audio_extract_args(&src, &dest, request.format, request.bitrate_kbps);
        let mut cmd = Command::new(&ffmpeg);
        cmd.args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(err) => {
                failed += 1;
                items.push(record_error(
                    &app,
                    &request.job_id,
                    raw,
                    format!("Failed to start FFmpeg: {err}"),
                ));
                continue;
            }
        };

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let stderr_task = tokio::spawn(async move {
            let mut text = String::new();
            if let Some(err_stream) = stderr {
                let mut reader = BufReader::new(err_stream).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    if text.len() < 2048 {
                        if !text.is_empty() {
                            text.push('\n');
                        }
                        text.push_str(&line);
                    }
                }
            }
            text
        });

        let mut cancelled_this = false;
        let mut last_reported: i32 = -1;
        let mut poll = tokio::time::interval(Duration::from_millis(120));
        poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        if let Some(out_stream) = stdout {
            let mut lines = BufReader::new(out_stream).lines();
            loop {
                tokio::select! {
                    biased;
                    _ = poll.tick() => {
                        if cancel_flag.load(Ordering::SeqCst) {
                            cancelled_this = true;
                            let _ = child.kill().await;
                            break;
                        }
                    }
                    line_res = lines.next_line() => {
                        if cancel_flag.load(Ordering::SeqCst) {
                            cancelled_this = true;
                            let _ = child.kill().await;
                            break;
                        }
                        match line_res {
                            Ok(Some(line)) => {
                                if let (Some(total_s), Some(us)) = (duration_secs, parse_progress_time_us(&line)) {
                                    let pct = ((us / (total_s * 1_000_000.0)) * 100.0).clamp(0.0, 99.0);
                                    let bucket = pct as i32;
                                    if bucket > last_reported {
                                        last_reported = bucket;
                                        emit_running(&app, &request.job_id, &raw, pct as f32);
                                    }
                                }
                            }
                            _ => break,
                        }
                    }
                }
            }
        }

        let status = loop {
            tokio::select! {
                biased;
                res = child.wait() => break res,
                _ = poll.tick() => {
                    if !cancelled_this && cancel_flag.load(Ordering::SeqCst) {
                        cancelled_this = true;
                        let _ = child.kill().await;
                    }
                }
            }
        };
        let stderr_text = stderr_task.await.unwrap_or_default();

        if cancelled_this || cancel_flag.load(Ordering::SeqCst) {
            was_cancelled = true;
            let _ = fs::remove_file(&dest);
            items.push(record_cancelled(&app, &request.job_id, raw));
            continue;
        }

        match status {
            Ok(exit) if exit.success() => {
                let size = fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
                succeeded += 1;
                items.push(record_done(
                    &app,
                    &request.job_id,
                    raw,
                    dest.to_string_lossy().to_string(),
                    size,
                ));
            }
            _ => {
                let _ = fs::remove_file(&dest);
                failed += 1;
                items.push(record_error(
                    &app,
                    &request.job_id,
                    raw,
                    friendly_ffmpeg_error(&stderr_text),
                ));
            }
        }
    }

    Ok(MediaBatchResult {
        job_id: request.job_id,
        succeeded,
        failed,
        cancelled: was_cancelled,
        items,
    })
}

#[tauri::command]
pub fn cancel_media_job(
    window: tauri::WebviewWindow,
    state: State<'_, MediaState>,
    job_id: String,
) -> Result<bool, String> {
    require_main_window(&window)?;
    Ok(state.cancel(&job_id))
}

fn is_supported_recording_ext(ext: &str) -> bool {
    matches!(ext, "wav" | "webm" | "ogg" | "m4a")
}

pub(crate) fn sanitize_recording_stem(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_control()
                || matches!(
                    c,
                    '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'
                )
            {
                '-'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "Recording".to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

fn allocate_unique_file_path(dir: &Path, stem: &str, ext: &str) -> Result<PathBuf, String> {
    let candidate = dir.join(format!("{stem}.{ext}"));
    if !candidate.exists() {
        return Ok(candidate);
    }
    for idx in 1..=9999 {
        let next = dir.join(format!("{stem} ({idx}).{ext}"));
        if !next.exists() {
            return Ok(next);
        }
    }
    Err("Could not allocate a unique recording file name.".to_string())
}

#[tauri::command]
pub fn start_recording_file(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, MediaState>,
    request: RecordingStartRequest,
) -> Result<RecordingStartResponse, String> {
    require_main_window(&window)?;
    let id = request.id.trim().to_string();
    if id.is_empty() {
        return Err("Missing recording session ID.".to_string());
    }
    let ext = request.ext.trim().to_ascii_lowercase();
    if !is_supported_recording_ext(&ext) {
        return Err(format!("Unsupported recording format: .{ext}"));
    }
    let output_dir = resolve_effective_output_dir(&app, request.output_dir.as_deref())?
        .ok_or_else(|| "Could not determine Downloads folder. Please choose a folder first.".to_string())?;
    let stem = sanitize_recording_stem(&request.file_name);
    let path = allocate_unique_file_path(&output_dir, &stem, &ext)?;

    let mut recs = state
        .active_recordings
        .lock()
        .map_err(|_| "Recording registry lock failed.".to_string())?;
    if recs.contains_key(&id) {
        return Err("A recording with this ID is already active.".to_string());
    }
    let file = File::create(&path).map_err(|e| format!("Could not create recording file: {e}"))?;
    let path_str = path.to_string_lossy().to_string();
    recs.insert(
        id.clone(),
        ActiveRecording {
            path,
            file: BufWriter::new(file),
            bytes_written: 0,
        },
    );
    Ok(RecordingStartResponse { id, path: path_str })
}

#[tauri::command]
pub fn append_recording_chunk(
    window: tauri::WebviewWindow,
    state: State<'_, MediaState>,
    id: String,
    data_base64: String,
) -> Result<u64, String> {
    require_main_window(&window)?;
    let bytes = BASE64
        .decode(data_base64.as_bytes())
        .map_err(|e| format!("Invalid audio chunk encoding: {e}"))?;
    let mut recs = state
        .active_recordings
        .lock()
        .map_err(|_| "Recording registry lock failed.".to_string())?;
    let rec = recs
        .get_mut(id.trim())
        .ok_or_else(|| "Recording session is not active.".to_string())?;
    rec.file
        .write_all(&bytes)
        .map_err(|e| format!("Failed writing audio data: {e}"))?;
    rec.bytes_written = rec.bytes_written.saturating_add(bytes.len() as u64);
    Ok(rec.bytes_written)
}

#[tauri::command]
pub fn finish_recording_file(
    window: tauri::WebviewWindow,
    state: State<'_, MediaState>,
    id: String,
    header_base64: Option<String>,
) -> Result<RecordingFileResult, String> {
    require_main_window(&window)?;
    let mut rec = {
        let mut recs = state
            .active_recordings
            .lock()
            .map_err(|_| "Recording registry lock failed.".to_string())?;
        recs.remove(id.trim())
            .ok_or_else(|| "Recording session is not active.".to_string())?
    };

    if let Some(encoded) = header_base64 {
        let header = BASE64
            .decode(encoded.as_bytes())
            .map_err(|e| format!("Invalid audio header encoding: {e}"))?;
        if (header.len() as u64) > rec.bytes_written {
            let path = rec.path.clone();
            drop(rec);
            let _ = fs::remove_file(&path);
            return Err("Recorded file is shorter than its header.".to_string());
        }
        rec.file
            .flush()
            .map_err(|e| format!("Failed flushing audio data: {e}"))?;
        rec.file
            .seek(SeekFrom::Start(0))
            .map_err(|e| format!("Failed seeking to audio header: {e}"))?;
        rec.file
            .write_all(&header)
            .map_err(|e| format!("Failed writing audio header: {e}"))?;
    }

    rec.file
        .flush()
        .map_err(|e| format!("Failed flushing recording file: {e}"))?;
    let path = rec.path.clone();
    let fallback_size = rec.bytes_written;
    drop(rec);

    let size_bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(fallback_size);
    Ok(RecordingFileResult {
        path: path.to_string_lossy().to_string(),
        size_bytes,
    })
}

#[tauri::command]
pub fn discard_recording_file(
    window: tauri::WebviewWindow,
    state: State<'_, MediaState>,
    id: String,
) -> Result<(), String> {
    require_main_window(&window)?;
    let rec = state
        .active_recordings
        .lock()
        .ok()
        .and_then(|mut recs| recs.remove(id.trim()));
    if let Some(rec) = rec {
        let path = rec.path.clone();
        drop(rec);
        let _ = fs::remove_file(&path);
    }
    Ok(())
}

#[tauri::command]
pub fn reveal_media_in_os(window: tauri::WebviewWindow, path: String) -> Result<(), String> {
    require_main_window(&window)?;
    let trimmed = path.trim();
    if trimmed.is_empty() || is_unc_or_device_path(trimmed) {
        return Err("Invalid file path.".to_string());
    }
    crate::os_nav::reveal_in_explorer(trimmed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat, Rgba};
    use tempfile::tempdir;

    fn make_alpha_png(dir: &Path, name: &str, w: u32, h: u32) -> PathBuf {
        let mut img = RgbaImage::new(w, h);
        for (x, y, px) in img.enumerate_pixels_mut() {
            if x < w / 2 {
                // Fully transparent left half — should flatten to white for JPEG/BMP.
                *px = Rgba([0, 0, 0, 0]);
            } else {
                *px = Rgba([(x * 10) as u8, (y * 10) as u8, 220, 255]);
            }
        }
        let path = dir.join(name);
        img.save_with_format(&path, ImageFormat::Png).unwrap();
        path
    }

    #[test]
    fn converts_transparent_png_to_all_supported_formats() {
        let dir = tempdir().unwrap();
        let src = make_alpha_png(dir.path(), "sample.png", 16, 12);

        for fmt in [
            ImageOutputFormat::Jpeg,
            ImageOutputFormat::Webp,
            ImageOutputFormat::Png,
            ImageOutputFormat::Bmp,
        ] {
            let dest = resolve_output_path(&src, None, fmt.extension(), false).unwrap();
            let size = convert_single_image(&src, &dest, fmt, 85, 1.0).unwrap();
            assert!(size > 0, "expected non-empty output for {:?}", fmt);
            assert!(dest.exists());

            let reopened = image::open(&dest).unwrap();
            assert_eq!((reopened.width(), reopened.height()), (16, 12));

            if matches!(fmt, ImageOutputFormat::Jpeg | ImageOutputFormat::Bmp) {
                let rgb = reopened.to_rgb8();
                let corner = rgb.get_pixel(0, 0);
                // Transparent pixel must flatten near white, not black.
                assert!(
                    corner[0] > 235 && corner[1] > 235 && corner[2] > 235,
                    "expected white background for {:?}, got {:?}",
                    fmt,
                    corner
                );
            }
        }
    }

    #[test]
    fn scales_image_output_dimensions() {
        let dir = tempdir().unwrap();
        let src = make_alpha_png(dir.path(), "scale.png", 20, 10);
        let dest = dir.path().join("scaled.png");
        convert_single_image(&src, &dest, ImageOutputFormat::Png, 85, 0.5).unwrap();
        let reopened = image::open(&dest).unwrap();
        assert_eq!((reopened.width(), reopened.height()), (10, 5));
    }

    #[test]
    fn resolves_collision_free_output_names_and_reserves_concurrent_targets() {
        let dir = tempdir().unwrap();
        let src_a = dir.path().join("photo.png");
        let src_b = dir.path().join("photo.webp");
        fs::write(&src_a, b"stub").unwrap();
        fs::write(&src_b, b"stub").unwrap();

        let reserved = Mutex::new(HashSet::new());
        let first = resolve_output_path_reserved(&src_a, None, "jpg", false, &reserved).unwrap();
        let second = resolve_output_path_reserved(&src_b, None, "jpg", false, &reserved).unwrap();
        assert_eq!(first.file_name().unwrap(), "photo.jpg");
        assert_eq!(second.file_name().unwrap(), "photo (1).jpg");

        // Even with overwrite=true, two distinct sources with the same stem must not collide.
        let reserved_ow = Mutex::new(HashSet::new());
        let ow_a = resolve_output_path_reserved(&src_a, None, "jpg", true, &reserved_ow).unwrap();
        let ow_b = resolve_output_path_reserved(&src_b, None, "jpg", true, &reserved_ow).unwrap();
        assert_eq!(ow_a.file_name().unwrap(), "photo.jpg");
        assert_eq!(ow_b.file_name().unwrap(), "photo (1).jpg");
    }

    #[test]
    fn never_overwrites_source_file_in_place() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("same.png");
        fs::write(&src, b"stub").unwrap();
        let dest = resolve_output_path(&src, None, "png", true).unwrap();
        assert_ne!(dest, src);
        assert_eq!(dest.file_name().unwrap(), "same (1).png");
    }

    #[test]
    fn dedupes_input_paths_and_rejects_duplicate_active_jobs() {
        let deduped = dedupe_paths(vec![
            "C:\\a\\Pic.png".to_string(),
            "C:\\a\\pic.PNG".to_string(),
            "   ".to_string(),
            "C:\\a\\other.png".to_string(),
        ]);
        if cfg!(windows) {
            assert_eq!(deduped.len(), 2);
        } else {
            assert_eq!(deduped.len(), 3);
        }

        let state = MediaState::default();
        assert!(state.register_job("job-1").is_ok());
        assert!(state.register_job("job-1").is_err());
        assert!(state.cancel("job-1"));
        state.finish_job("job-1");
        assert!(state.register_job("job-1").is_ok());
    }

    #[test]
    fn rejects_unc_relative_and_unsupported_paths() {
        assert!(validate_input_file(r"\\server\share\a.png", MediaKind::Image).is_err());
        assert!(validate_input_file("relative/a.png", MediaKind::Image).is_err());
        let dir = tempdir().unwrap();
        let txt = dir.path().join("notes.txt");
        fs::write(&txt, b"hello").unwrap();
        assert!(validate_input_file(&txt.to_string_lossy(), MediaKind::Image).is_err());
        assert!(validate_input_file(&txt.to_string_lossy(), MediaKind::AudioVideo).is_err());
    }

    #[test]
    fn builds_expected_ffmpeg_args_parses_progress_and_maps_errors() {
        let args = build_audio_extract_args(
            Path::new("C:/in/video.mp4"),
            Path::new("C:/out/video.mp3"),
            AudioOutputFormat::Mp3,
            192,
        );
        assert!(args.contains(&"-map".to_string()));
        assert!(args.contains(&"0:a:0".to_string()));
        assert!(args.contains(&"libmp3lame".to_string()));
        assert!(args.contains(&"192k".to_string()));
        assert!(args.contains(&"48000".to_string()));
        assert!(args.contains(&"2".to_string()));

        assert_eq!(
            parse_progress_time_us("out_time_us=1250000"),
            Some(1_250_000.0)
        );
        assert_eq!(
            parse_progress_time_us("out_time_ms=2500000"),
            Some(2_500_000.0)
        );
        assert_eq!(parse_progress_time_us("progress=continue"), None);
        assert_eq!(parse_progress_time_us("out_time_us=N/A"), None);
        assert_eq!(parse_duration_output(b"123.45\n"), Some(123.45));
        assert_eq!(parse_duration_output(b"0\n"), None);

        assert_eq!(
            friendly_ffmpeg_error("Stream map '0:a:0' matches no streams."),
            "No audio track found in this file."
        );
        assert_eq!(friendly_ffmpeg_error("   "), "Audio extraction failed.");
    }

    #[test]
    fn reports_invalid_custom_ffmpeg_path() {
        let res = resolve_ffmpeg_binaries(Some(r"\\server\share\ffmpeg.exe"));
        assert!(res.custom_path_error.is_some());
        let rel = resolve_ffmpeg_binaries(Some("relative/ffmpeg.exe"));
        assert!(rel.custom_path_error.is_some());
    }

    #[test]
    fn rejects_invalid_scale_values() {
        assert!(compute_scaled_dimensions(100, 100, f32::NAN).is_err());
        assert!(compute_scaled_dimensions(100, 100, 0.0).is_err());
        assert!(compute_scaled_dimensions(4000, 4000, 8.0).is_err());
    }

    #[test]
    fn sanitizes_recording_names_and_allocates_unique_paths() {
        assert_eq!(sanitize_recording_stem("My/Take:1*?"), "My-Take-1--");
        assert_eq!(sanitize_recording_stem("   ...   "), "Recording");
        assert_eq!(sanitize_recording_stem("Voice note"), "Voice note");

        let dir = tempdir().unwrap();
        let first = allocate_unique_file_path(dir.path(), "note", "wav").unwrap();
        assert_eq!(first.file_name().unwrap(), "note.wav");
        fs::write(&first, b"wav").unwrap();
        let second = allocate_unique_file_path(dir.path(), "note", "wav").unwrap();
        assert_eq!(second.file_name().unwrap(), "note (1).wav");
    }
}
