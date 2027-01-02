use crate::app_icons::is_unc_or_device_path;
use crate::require_main_window;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use exoquant::{ditherer, optimizer, Color as ExoColor, Histogram, Remapper, SimpleColorSpace};
use fast_image_resize::images::Image as FirImage;
use fast_image_resize::{
    FilterType as FirFilterType, PixelType, ResizeAlg, ResizeOptions, Resizer,
};
use image::codecs::jpeg::JpegEncoder;
use image::codecs::webp::WebPEncoder;
use image::{DynamicImage, ExtendedColorType, GenericImageView, ImageEncoder, RgbaImage};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, State, WebviewWindow};

const OPTIMIZER_PROGRESS_EVENT: &str = "image-optimizer-progress";
const MAX_OPTIMIZER_WORKERS: usize = 4;
const MAX_PREVIEW_EDGE: u32 = 1600;
const PNG_COLOR_LADDER: &[usize] = &[16, 32, 48, 64, 96, 128, 192, 256];

#[derive(Default)]
pub struct ImageOptimizerState {
    active_jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl ImageOptimizerState {
    fn register_job(&self, job_id: &str) -> Result<Arc<AtomicBool>, String> {
        let mut map = self
            .active_jobs
            .lock()
            .map_err(|_| "Image optimizer lock failed.".to_string())?;
        if map.contains_key(job_id) {
            return Err("An optimizer job with this ID is already running.".to_string());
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
    }
}

struct OptimizerJobGuard<'a> {
    state: &'a ImageOptimizerState,
    job_id: String,
}

impl Drop for OptimizerJobGuard<'_> {
    fn drop(&mut self) {
        self.state.finish_job(&self.job_id);
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageMetadataEntry {
    pub key: String,
    pub value: String,
    pub source: String,
    /// "high" | "medium" | "low"
    pub privacy_risk: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageMetadataReport {
    pub path: String,
    pub file_name: String,
    pub width: u32,
    pub height: u32,
    pub format: String,
    pub size_bytes: u64,
    pub has_gps: bool,
    pub has_exif: bool,
    pub metadata_count: usize,
    pub entries: Vec<ImageMetadataEntry>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageOptimizeOptions {
    /// "smart" | "target" | "scrub"
    pub mode: String,
    #[serde(default = "default_true")]
    pub png_lossy: bool,
    #[serde(default = "default_png_colors")]
    pub png_colors: usize,
    #[serde(default = "default_oxipng_level")]
    pub oxipng_level: u8,
    #[serde(default = "default_jpeg_quality")]
    pub jpeg_quality: u8,
    #[serde(default = "default_true")]
    pub strip_metadata: bool,
    #[serde(default = "default_target_kb")]
    pub target_kb: u64,
    #[serde(default = "default_true")]
    pub allow_downscale: bool,
}

fn default_true() -> bool {
    true
}
fn default_png_colors() -> usize {
    128
}
fn default_oxipng_level() -> u8 {
    2
}
fn default_jpeg_quality() -> u8 {
    78
}
fn default_target_kb() -> u64 {
    250
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageOptimizePreviewRequest {
    pub path: String,
    pub options: ImageOptimizeOptions,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageOptimizePreviewResult {
    pub original_size: u64,
    pub optimized_size: u64,
    pub savings_pct: f32,
    pub applied_summary: String,
    pub original_data_url: String,
    pub optimized_data_url: String,
    pub output_format: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageOptimizeBatchRequest {
    pub job_id: String,
    pub paths: Vec<String>,
    pub output_dir: String,
    #[serde(default)]
    pub overwrite: bool,
    pub options: ImageOptimizeOptions,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizerItemResult {
    pub path: String,
    pub ok: bool,
    pub cancelled: bool,
    pub output_path: Option<String>,
    pub output_size: Option<u64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizerBatchResult {
    pub items: Vec<OptimizerItemResult>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OptimizerProgressEvent {
    job_id: String,
    path: String,
    status: String,
    progress: f32,
    output_path: Option<String>,
    output_size: Option<u64>,
    error: Option<String>,
}

fn validate_image_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Image path is empty.".to_string());
    }
    if is_unc_or_device_path(trimmed) {
        return Err("Network/UNC paths are not allowed.".to_string());
    }
    let p = PathBuf::from(trimmed);
    if !p.is_absolute() {
        return Err("Image path must be absolute.".to_string());
    }
    if !p.is_file() {
        return Err("Selected path is not a regular file.".to_string());
    }
    Ok(p)
}

fn classify_privacy_risk(tag_name: &str) -> &'static str {
    let lower = tag_name.to_ascii_lowercase();
    if lower.contains("gps")
        || lower.contains("artist")
        || lower.contains("copyright")
        || lower.contains("owner")
        || lower.contains("serial")
        || lower.contains("maker")
        || lower.contains("author")
        || lower.contains("usercomment")
        || lower.contains("parameters")
        || lower.contains("prompt")
    {
        "high"
    } else if lower.contains("make")
        || lower.contains("model")
        || lower.contains("lens")
        || lower.contains("datetime")
        || lower.contains("date")
        || lower.contains("software")
        || lower.contains("creator")
        || lower.contains("hostcomputer")
    {
        "medium"
    } else {
        "low"
    }
}

fn scan_png_text_chunks(bytes: &[u8]) -> Vec<ImageMetadataEntry> {
    const PNG_SIG: &[u8] = b"\x89PNG\r\n\x1a\n";
    let mut entries = Vec::new();
    if bytes.len() < 8 || &bytes[..8] != PNG_SIG {
        return entries;
    }
    let mut pos = 8usize;
    while pos + 8 <= bytes.len() {
        let len = u32::from_be_bytes([bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]])
            as usize;
        let kind = &bytes[pos + 4..pos + 8];
        let data_start = pos + 8;
        let data_end = data_start.saturating_add(len);
        if data_end + 4 > bytes.len() {
            break;
        }
        let data = &bytes[data_start..data_end];
        if kind == b"tEXt" || kind == b"iTXt" {
            if let Some(nul) = data.iter().position(|&b| b == 0) {
                let key = String::from_utf8_lossy(&data[..nul]).to_string();
                let val_raw = &data[nul + 1..];
                let val = String::from_utf8_lossy(val_raw)
                    .trim_matches('\0')
                    .chars()
                    .take(200)
                    .collect::<String>();
                if !key.is_empty() {
                    entries.push(ImageMetadataEntry {
                        privacy_risk: classify_privacy_risk(&key).to_string(),
                        key,
                        value: val,
                        source: format!("PNG {}", String::from_utf8_lossy(kind)),
                    });
                }
            }
        } else if kind == b"zTXt" {
            if let Some(nul) = data.iter().position(|&b| b == 0) {
                let key = String::from_utf8_lossy(&data[..nul]).to_string();
                entries.push(ImageMetadataEntry {
                    privacy_risk: classify_privacy_risk(&key).to_string(),
                    key,
                    value: "(compressed text chunk)".to_string(),
                    source: "PNG zTXt".to_string(),
                });
            }
        } else if kind == b"eXIf" {
            entries.push(ImageMetadataEntry {
                key: "EXIF Chunk".to_string(),
                value: format!("{} bytes embedded EXIF", len),
                source: "PNG eXIf".to_string(),
                privacy_risk: "medium".to_string(),
            });
        } else if kind == b"IEND" {
            break;
        }
        pos = data_end + 4;
    }
    entries
}

#[tauri::command]
pub async fn inspect_image_metadata(
    window: WebviewWindow,
    path: String,
) -> Result<ImageMetadataReport, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let p = validate_image_path(&path)?;
        let file_name = p
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(&path)
            .to_string();
        let ext = p
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let size_bytes = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
        let (width, height) = image::image_dimensions(&p).unwrap_or((0, 0));

        let mut entries = Vec::new();
        let mut has_exif = false;
        let mut has_gps = false;

        if let Ok(file) = File::open(&p) {
            let mut reader = BufReader::new(file);
            if let Ok(exif_data) = exif::Reader::new().read_from_container(&mut reader) {
                has_exif = true;
                for field in exif_data.fields() {
                    let key = field.tag.to_string();
                    let lower = key.to_ascii_lowercase();
                    if lower.contains("gps") {
                        has_gps = true;
                    }
                    let val = field
                        .display_value()
                        .with_unit(&exif_data)
                        .to_string()
                        .chars()
                        .take(180)
                        .collect();
                    entries.push(ImageMetadataEntry {
                        privacy_risk: classify_privacy_risk(&key).to_string(),
                        key,
                        value: val,
                        source: format!("EXIF ({})", field.ifd_num),
                    });
                }
            }
        }

        if ext == "png" {
            let mut f_bytes = Vec::new();
            if let Ok(f) = File::open(&p) {
                let _ = f.take(16 * 1024 * 1024).read_to_end(&mut f_bytes);
                let png_entries = scan_png_text_chunks(&f_bytes);
                if !png_entries.is_empty() {
                    entries.extend(png_entries);
                }
            }
        }

        // Sort high -> medium -> low
        entries.sort_by_key(|e| match e.privacy_risk.as_str() {
            "high" => 0,
            "medium" => 1,
            _ => 2,
        });

        Ok(ImageMetadataReport {
            path: p.to_string_lossy().to_string(),
            file_name,
            width,
            height,
            format: ext.to_ascii_uppercase(),
            size_bytes,
            has_gps,
            has_exif,
            metadata_count: entries.len(),
            entries,
        })
    })
    .await
    .map_err(|_| "Metadata inspection failed.".to_string())?
}

/// Losslessly removes JPEG APP1..APP15 (except JFIF APP0) and COM metadata segments without re-encoding pixels.
pub(crate) fn strip_jpeg_metadata_lossless(bytes: &[u8]) -> Result<Vec<u8>, String> {
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return Err("Not a valid JPEG stream.".to_string());
    }
    let mut out = Vec::with_capacity(bytes.len());
    out.extend_from_slice(&[0xFF, 0xD8]);
    let mut pos = 2usize;

    while pos < bytes.len() {
        if bytes[pos] != 0xFF {
            // Unexpected padding — copy remainder safely
            out.extend_from_slice(&bytes[pos..]);
            break;
        }
        while pos < bytes.len() && bytes[pos] == 0xFF {
            pos += 1;
        }
        if pos >= bytes.len() {
            break;
        }
        let marker = bytes[pos];
        pos += 1;

        if marker == 0xD9 {
            out.extend_from_slice(&[0xFF, 0xD9]);
            break;
        }
        if marker == 0xDA {
            // Start of Scan: copy header + entropy data verbatim to EOF
            out.extend_from_slice(&[0xFF, 0xDA]);
            out.extend_from_slice(&bytes[pos..]);
            break;
        }
        if marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            out.extend_from_slice(&[0xFF, marker]);
            continue;
        }
        if pos + 2 > bytes.len() {
            break;
        }
        let seg_len = u16::from_be_bytes([bytes[pos], bytes[pos + 1]]) as usize;
        if seg_len < 2 || pos + seg_len > bytes.len() {
            return Err("Truncated JPEG marker segment.".to_string());
        }
        let payload = &bytes[pos + 2..pos + seg_len];
        let color_info = (marker == 0xE2 && payload.starts_with(b"ICC_PROFILE\0"))
            || (marker == 0xEE && payload.starts_with(b"Adobe"));
        let drop_segment = !color_info && ((0xE1..=0xEF).contains(&marker) || marker == 0xFE);
        if !drop_segment {
            out.extend_from_slice(&[0xFF, marker]);
            out.extend_from_slice(&bytes[pos..pos + seg_len]);
        }
        pos += seg_len;
    }
    Ok(out)
}

pub(crate) fn optimize_png_lossy(
    rgba: &RgbaImage,
    max_colors: usize,
    oxipng_level: u8,
    strip_metadata: bool,
    profile: Option<&[u8]>,
) -> Result<Vec<u8>, String> {
    let (w, h) = (rgba.width() as usize, rgba.height() as usize);
    if w == 0 || h == 0 {
        return Err("Image has zero dimension.".to_string());
    }
    let exo_pixels: Vec<ExoColor> = rgba
        .pixels()
        .map(|p| ExoColor::new(p[0], p[1], p[2], p[3]))
        .collect();
    let hist: Histogram = exo_pixels.iter().copied().collect();
    let colors = max_colors.clamp(8, 256);
    let colorspace = SimpleColorSpace::default();
    let palette = exoquant::generate_palette(&hist, &colorspace, &optimizer::KMeans, colors);
    let dither = ditherer::FloydSteinberg::new();
    let remapper = Remapper::new(&palette, &colorspace, &dither);
    let indexed: Vec<u8> = remapper.remap(&exo_pixels, w);

    let mut rgb_pal = Vec::with_capacity(palette.len() * 3);
    let mut alpha_pal = Vec::with_capacity(palette.len());
    let mut has_alpha = false;
    for c in &palette {
        rgb_pal.push(c.r);
        rgb_pal.push(c.g);
        rgb_pal.push(c.b);
        alpha_pal.push(c.a);
        if c.a < 255 {
            has_alpha = true;
        }
    }

    let mut raw_png = Vec::new();
    {
        let mut info = png::Info::with_size(w as u32, h as u32);
        info.icc_profile = profile.map(std::borrow::Cow::Borrowed);
        let mut enc = png::Encoder::with_info(&mut raw_png, info).map_err(|e| e.to_string())?;
        enc.set_color(png::ColorType::Indexed);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_palette(rgb_pal);
        if has_alpha {
            enc.set_trns(alpha_pal);
        }
        let mut writer = enc
            .write_header()
            .map_err(|e| format!("PNG header write failed: {e}"))?;
        writer
            .write_image_data(&indexed)
            .map_err(|e| format!("PNG encode failed: {e}"))?;
    }

    optimize_png_lossless(&raw_png, oxipng_level, strip_metadata)
}

pub(crate) fn optimize_png_lossless(
    bytes: &[u8],
    level: u8,
    strip_metadata: bool,
) -> Result<Vec<u8>, String> {
    let mut opts = oxipng::Options::from_preset(level.clamp(0, 6));
    opts.strip = if strip_metadata {
        oxipng::StripChunks::Safe
    } else {
        oxipng::StripChunks::None
    };
    oxipng::optimize_from_memory(bytes, &opts).map_err(|e| format!("oxipng failed: {e}"))
}

fn encode_jpeg_clean(
    img: &DynamicImage,
    quality: u8,
    profile: Option<&[u8]>,
) -> Result<Vec<u8>, String> {
    let rgb = img.to_rgb8();
    let (w, h) = rgb.dimensions();
    let mut buf = Vec::new();
    let mut enc = JpegEncoder::new_with_quality(&mut buf, quality.clamp(15, 95));
    if let Some(icc) = profile {
        enc.set_icc_profile(icc.to_vec())
            .map_err(|e| e.to_string())?;
    }
    enc.encode(rgb.as_raw(), w, h, ExtendedColorType::Rgb8)
        .map_err(|e| format!("JPEG encode failed: {e}"))?;
    Ok(buf)
}

fn downscale_image(img: &DynamicImage, factor: f64) -> Result<DynamicImage, String> {
    let (w, h) = img.dimensions();
    let nw = ((w as f64 * factor).round() as u32).max(16);
    let nh = ((h as f64 * factor).round() as u32).max(16);
    let rgba = img.to_rgba8();
    let src = FirImage::from_vec_u8(w, h, rgba.into_raw(), PixelType::U8x4)
        .map_err(|e| format!("Resize buffer error: {e}"))?;
    let mut dst = FirImage::new(nw, nh, PixelType::U8x4);
    let mut resizer = Resizer::new();
    let opts = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FirFilterType::Lanczos3));
    resizer
        .resize(&src, &mut dst, &opts)
        .map_err(|e| format!("Resize failed: {e}"))?;
    let out_rgba =
        RgbaImage::from_raw(nw, nh, dst.into_vec()).ok_or("Failed assembling resized image.")?;
    Ok(DynamicImage::ImageRgba8(out_rgba))
}

fn optimize_single_bytes(
    raw_bytes: &[u8],
    ext: &str,
    opts: &ImageOptimizeOptions,
    cancel: &AtomicBool,
) -> Result<(Vec<u8>, String, String), String> {
    check_cancelled(cancel)?;
    let is_png = ext == "png";
    let is_jpg = matches!(ext, "jpg" | "jpeg");
    let is_webp = ext == "webp";

    if opts.mode == "scrub" {
        if is_jpg {
            let clean = strip_jpeg_metadata_lossless(raw_bytes)?;
            return Ok((clean, "jpg".into(), "Lossless EXIF/GPS scrub".into()));
        }
        if is_png {
            let clean = optimize_png_lossless(raw_bytes, opts.oxipng_level, true)?;
            return Ok((clean, "png".into(), "Lossless PNG scrub + oxipng".into()));
        }
        let (img, profile) = crate::appearance::load_image_with_profile(raw_bytes)
            .map_err(|e| format!("Could not decode image: {e}"))?;
        let mut buf = Vec::new();
        let mut enc = WebPEncoder::new_lossless(&mut buf);
        if let Some(icc) = profile {
            enc.set_icc_profile(icc).map_err(|e| e.to_string())?;
        }
        enc.encode(
            img.to_rgba8().as_raw(),
            img.width(),
            img.height(),
            ExtendedColorType::Rgba8,
        )
        .map_err(|e| format!("WebP re-encode failed: {e}"))?;
        return Ok((buf, "webp".into(), "Clean lossless WebP".into()));
    }

    let (img, profile) = crate::appearance::load_image_with_profile(raw_bytes)
        .map_err(|e| format!("Could not decode image: {e}"))?;

    check_cancelled(cancel)?;
    if opts.mode == "target" {
        let target_bytes = (opts.target_kb.max(10)) * 1024;
        let max_passes = if opts.allow_downscale { 5 } else { 1 };
        let mut working = img.clone();
        let mut best_bytes: Option<Vec<u8>> = None;
        let mut best_ext = if is_png { "png" } else { "jpg" };
        let mut summary = String::new();

        for pass in 0..max_passes {
            if is_png {
                // Binary search PNG palette ladder (3 steps instead of 8 linear scans)
                let rgba = working.to_rgba8();
                let mut lo = 0usize;
                let mut hi = PNG_COLOR_LADDER.len() - 1;
                let mut found: Option<(Vec<u8>, usize)> = None;
                let mut smallest: Option<(Vec<u8>, usize)> = None;
                while lo <= hi {
                    check_cancelled(cancel)?;
                    let mid = (lo + hi) / 2;
                    let colors = PNG_COLOR_LADDER[mid];
                    let cand = optimize_png_lossy(&rgba, colors, 1, true, profile.as_deref())?;
                    if smallest.as_ref().is_none_or(|(b, _)| cand.len() < b.len()) {
                        smallest = Some((cand.clone(), colors));
                    }
                    if cand.len() as u64 <= target_bytes {
                        found = Some((cand, colors));
                        lo = mid + 1;
                    } else {
                        if mid == 0 {
                            break;
                        }
                        hi = mid - 1;
                    }
                }
                if let Some((cand, colors)) = found {
                    summary = format!(
                        "{colors} colors{}",
                        if pass > 0 { " (resized)" } else { "" }
                    );
                    return Ok((cand, "png".into(), summary));
                }
                if let Some((cand, colors)) = smallest {
                    best_bytes = Some(cand);
                    best_ext = "png";
                    summary = format!(
                        "{colors} colors{}",
                        if pass > 0 { " (resized)" } else { "" }
                    );
                }
            } else {
                // Binary search JPEG quality
                let mut lo = 20u8;
                let mut hi = 92u8;
                let mut found: Option<(Vec<u8>, u8)> = None;
                while lo <= hi {
                    check_cancelled(cancel)?;
                    let mid = (lo + hi) / 2;
                    let cand = encode_jpeg_clean(&working, mid, profile.as_deref())?;
                    if cand.len() as u64 <= target_bytes {
                        found = Some((cand, mid));
                        lo = mid.saturating_add(1);
                    } else {
                        if mid == 0 {
                            break;
                        }
                        hi = mid.saturating_sub(1);
                    }
                }
                if let Some((cand, q)) = found {
                    summary = format!("JPEG Q{q}{}", if pass > 0 { " (resized)" } else { "" });
                    return Ok((cand, "jpg".into(), summary));
                }
                let fallback = encode_jpeg_clean(&working, 22, profile.as_deref())?;
                best_ext = "jpg";
                best_bytes = Some(fallback);
                summary = format!("JPEG Q22{}", if pass > 0 { " (resized)" } else { "" });
            }
            if opts.allow_downscale && pass + 1 < max_passes {
                working = downscale_image(&working, 0.85)?;
            }
        }
        return Ok((
            best_bytes.unwrap_or_else(|| raw_bytes.to_vec()),
            best_ext.into(),
            format!("Closest fit: {summary}"),
        ));
    }

    // Smart compress mode
    if is_png {
        let out = if opts.png_lossy {
            optimize_png_lossy(
                &img.to_rgba8(),
                opts.png_colors,
                opts.oxipng_level,
                opts.strip_metadata,
                profile.as_deref(),
            )?
        } else {
            optimize_png_lossless(raw_bytes, opts.oxipng_level, opts.strip_metadata)?
        };
        let label = if opts.png_lossy {
            format!("{} colors + oxipng L{}", opts.png_colors, opts.oxipng_level)
        } else {
            format!("Lossless oxipng L{}", opts.oxipng_level)
        };
        if out.len() < raw_bytes.len() || opts.strip_metadata {
            return Ok((out, "png".into(), label));
        }
        return Ok((raw_bytes.to_vec(), "png".into(), "Already optimal".into()));
    }

    if is_webp {
        let mut buf = Vec::new();
        let mut enc = WebPEncoder::new_lossless(&mut buf);
        if let Some(icc) = profile {
            enc.set_icc_profile(icc).map_err(|e| e.to_string())?;
        }
        enc.encode(
            img.to_rgba8().as_raw(),
            img.width(),
            img.height(),
            ExtendedColorType::Rgba8,
        )
        .map_err(|e| format!("WebP encode failed: {e}"))?;
        if buf.len() < raw_bytes.len() {
            return Ok((buf, "webp".into(), "Lossless WebP".into()));
        }
        return Ok((raw_bytes.to_vec(), "webp".into(), "Already optimal".into()));
    }

    let encoded = encode_jpeg_clean(&img, opts.jpeg_quality, profile.as_deref())?;
    if encoded.len() < raw_bytes.len() || opts.strip_metadata {
        Ok((
            encoded,
            "jpg".into(),
            format!("JPEG Q{}", opts.jpeg_quality),
        ))
    } else {
        Ok((raw_bytes.to_vec(), "jpg".into(), "Already optimal".into()))
    }
}

fn check_cancelled(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::SeqCst) {
        Err("Cancelled".into())
    } else {
        Ok(())
    }
}

fn write_atomic_bytes(
    dest: &Path,
    bytes: &[u8],
    overwrite: bool,
    cancel: &AtomicBool,
) -> Result<u64, String> {
    let parent = dest
        .parent()
        .ok_or("Output path has no parent directory.")?;
    if !parent.exists() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create folder: {e}"))?;
    }
    let mut tmp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|e| format!("Could not stage output file: {e}"))?;
    tmp.as_file_mut()
        .write_all(bytes)
        .map_err(|e| format!("Failed writing output: {e}"))?;
    check_cancelled(cancel)?;
    let persisted = crate::fs_util::persist_output(tmp, dest, overwrite)?;
    Ok(persisted.metadata().map(|m| m.len()).unwrap_or(0))
}

fn data_url_for(bytes: &[u8], ext: &str) -> String {
    let mime = match ext {
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        _ => "image/jpeg",
    };
    format!("data:{mime};base64,{}", BASE64.encode(bytes))
}

fn preview_thumbnail_data_url(bytes: &[u8], ext: &str) -> String {
    if let Ok(img) = crate::appearance::load_image_limited(bytes) {
        if img.width().max(img.height()) > MAX_PREVIEW_EDGE {
            let thumb = img.thumbnail(MAX_PREVIEW_EDGE, MAX_PREVIEW_EDGE);
            let mut buf = Vec::new();
            let thumb_ext = if ext == "png" || ext == "webp" || ext == "gif" {
                if thumb
                    .write_to(&mut std::io::Cursor::new(&mut buf), image::ImageFormat::Png)
                    .is_ok()
                {
                    "png"
                } else {
                    return data_url_for(bytes, ext);
                }
            } else if let Ok(jpg) = encode_jpeg_clean(&thumb, 84, None) {
                buf = jpg;
                "jpg"
            } else {
                return data_url_for(bytes, ext);
            };
            return data_url_for(&buf, thumb_ext);
        }
    }
    data_url_for(bytes, ext)
}

#[tauri::command]
pub async fn preview_optimized_image(
    window: WebviewWindow,
    request: ImageOptimizePreviewRequest,
) -> Result<ImageOptimizePreviewResult, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let p = validate_image_path(&request.path)?;
        let ext = p
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let raw_bytes = fs::read(&p).map_err(|e| format!("Could not read image: {e}"))?;
        let orig_size = raw_bytes.len() as u64;
        let (opt_bytes, out_ext, summary) =
            optimize_single_bytes(&raw_bytes, &ext, &request.options, &AtomicBool::new(false))?;
        let opt_size = opt_bytes.len() as u64;
        let savings_pct = if orig_size > 0 {
            ((orig_size as f64 - opt_size as f64) / orig_size as f64 * 100.0) as f32
        } else {
            0.0
        };
        Ok(ImageOptimizePreviewResult {
            original_size: orig_size,
            optimized_size: opt_size,
            savings_pct,
            applied_summary: summary,
            original_data_url: preview_thumbnail_data_url(&raw_bytes, &ext),
            optimized_data_url: preview_thumbnail_data_url(&opt_bytes, &out_ext),
            output_format: out_ext,
        })
    })
    .await
    .map_err(|_| "Preview optimization failed.".to_string())?
}

fn reserve_unique_output_path(
    out_dir: &Path,
    stem: &str,
    suffix: &str,
    out_ext: &str,
    overwrite: bool,
    reserved: &Mutex<HashSet<PathBuf>>,
) -> Result<PathBuf, String> {
    let mut set = reserved
        .lock()
        .map_err(|_| "Output reservation lock failed.".to_string())?;
    let base = out_dir.join(format!("{stem}_{suffix}.{out_ext}"));
    if overwrite && !set.contains(&base) {
        set.insert(base.clone());
        return Ok(base);
    }
    if !base.exists() && !set.contains(&base) {
        set.insert(base.clone());
        return Ok(base);
    }
    for n in 1..=9999 {
        let cand = out_dir.join(format!("{stem}_{suffix} ({n}).{out_ext}"));
        if !cand.exists() && !set.contains(&cand) {
            set.insert(cand.clone());
            return Ok(cand);
        }
    }
    Err("Could not allocate a unique output filename.".to_string())
}

#[tauri::command]
pub async fn optimize_images_batch(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, ImageOptimizerState>,
    request: ImageOptimizeBatchRequest,
) -> Result<OptimizerBatchResult, String> {
    require_main_window(&window)?;
    if request.paths.is_empty() {
        return Err("Add at least one image to optimize.".to_string());
    }
    let cancel_flag = state.register_job(&request.job_id)?;
    let _guard = OptimizerJobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };
    let job_id = request.job_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        if is_unc_or_device_path(&request.output_dir) {
            return Err("Network/UNC output paths are not allowed.".to_string());
        }
        let out_dir = PathBuf::from(request.output_dir.trim());
        if !out_dir.is_absolute() {
            return Err("Output folder must be absolute.".to_string());
        }
        if !out_dir.exists() {
            fs::create_dir_all(&out_dir)
                .map_err(|e| format!("Could not create output folder: {e}"))?;
        }

        let total = request.paths.len();
        let workers = total.clamp(1, MAX_OPTIMIZER_WORKERS);
        let next_idx = AtomicUsize::new(0);
        let reserved: Mutex<HashSet<PathBuf>> = Mutex::new(HashSet::new());
        let results: Mutex<Vec<Option<OptimizerItemResult>>> = Mutex::new(vec![None; total]);
        let options = &request.options;
        let paths = &request.paths;
        let overwrite = request.overwrite;

        std::thread::scope(|s| {
            for _ in 0..workers {
                let next_idx = &next_idx;
                let reserved = &reserved;
                let results = &results;
                let cancel_flag = &cancel_flag;
                let app = &app;
                let job_id = &job_id;
                let out_dir = &out_dir;

                s.spawn(move || loop {
                    let idx = next_idx.fetch_add(1, Ordering::Relaxed);
                    if idx >= total {
                        break;
                    }
                    let raw_path = &paths[idx];
                    if cancel_flag.load(Ordering::SeqCst) {
                        let item = OptimizerItemResult {
                            path: raw_path.clone(),
                            ok: false,
                            cancelled: true,
                            output_path: None,
                            output_size: None,
                            error: None,
                        };
                        if let Ok(mut guard) = results.lock() {
                            guard[idx] = Some(item);
                        }
                        let _ = app.emit_to(
                            "main",
                            OPTIMIZER_PROGRESS_EVENT,
                            OptimizerProgressEvent {
                                job_id: job_id.clone(),
                                path: raw_path.clone(),
                                status: "cancelled".into(),
                                progress: 0.0,
                                output_path: None,
                                output_size: None,
                                error: None,
                            },
                        );
                        continue;
                    }

                    let _ = app.emit_to(
                        "main",
                        OPTIMIZER_PROGRESS_EVENT,
                        OptimizerProgressEvent {
                            job_id: job_id.clone(),
                            path: raw_path.clone(),
                            status: "running".into(),
                            progress: 35.0,
                            output_path: None,
                            output_size: None,
                            error: None,
                        },
                    );

                    let res = (|| -> Result<(String, u64), String> {
                        let p = validate_image_path(raw_path)?;
                        let ext = p
                            .extension()
                            .and_then(|s| s.to_str())
                            .unwrap_or("")
                            .to_ascii_lowercase();
                        let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("image");
                        let raw_bytes = fs::read(&p).map_err(|e| format!("Read failed: {e}"))?;
                        let (opt_bytes, out_ext, _summary) =
                            optimize_single_bytes(&raw_bytes, &ext, options, cancel_flag)?;
                        check_cancelled(cancel_flag)?;
                        let suffix = if options.mode == "scrub" {
                            "clean"
                        } else {
                            "opt"
                        };
                        let dest = reserve_unique_output_path(
                            out_dir, stem, suffix, &out_ext, overwrite, reserved,
                        )?;
                        let size = write_atomic_bytes(&dest, &opt_bytes, overwrite, cancel_flag)?;
                        Ok((dest.to_string_lossy().to_string(), size))
                    })();

                    match res {
                        Ok((out_path, out_size)) => {
                            if let Ok(mut guard) = results.lock() {
                                guard[idx] = Some(OptimizerItemResult {
                                    path: raw_path.clone(),
                                    ok: true,
                                    cancelled: false,
                                    output_path: Some(out_path.clone()),
                                    output_size: Some(out_size),
                                    error: None,
                                });
                            }
                            let _ = app.emit_to(
                                "main",
                                OPTIMIZER_PROGRESS_EVENT,
                                OptimizerProgressEvent {
                                    job_id: job_id.clone(),
                                    path: raw_path.clone(),
                                    status: "done".into(),
                                    progress: 100.0,
                                    output_path: Some(out_path),
                                    output_size: Some(out_size),
                                    error: None,
                                },
                            );
                        }
                        Err(err) => {
                            if let Ok(mut guard) = results.lock() {
                                guard[idx] = Some(OptimizerItemResult {
                                    path: raw_path.clone(),
                                    ok: false,
                                    cancelled: err == "Cancelled",
                                    output_path: None,
                                    output_size: None,
                                    error: Some(err.clone()),
                                });
                            }
                            let _ = app.emit_to(
                                "main",
                                OPTIMIZER_PROGRESS_EVENT,
                                OptimizerProgressEvent {
                                    job_id: job_id.clone(),
                                    path: raw_path.clone(),
                                    status: if err == "Cancelled" {
                                        "cancelled"
                                    } else {
                                        "error"
                                    }
                                    .into(),
                                    progress: 0.0,
                                    output_path: None,
                                    output_size: None,
                                    error: Some(err),
                                },
                            );
                        }
                    }
                });
            }
        });

        let items = results
            .into_inner()
            .unwrap_or_default()
            .into_iter()
            .flatten()
            .collect();
        Ok(OptimizerBatchResult { items })
    })
    .await
    .map_err(|_| "Image optimizer batch task failed.".to_string())?
}

#[tauri::command]
pub fn cancel_image_optimizer_job(
    window: WebviewWindow,
    state: State<'_, ImageOptimizerState>,
    job_id: String,
) -> Result<bool, String> {
    require_main_window(&window)?;
    Ok(state.cancel(&job_id))
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    #[test]
    fn jpeg_scrub_preserves_icc_and_cancel_prevents_persist() {
        let img = DynamicImage::new_rgb8(8, 8);
        let encoded = encode_jpeg_clean(&img, 85, Some(b"test-profile")).unwrap();
        let scrubbed = strip_jpeg_metadata_lossless(&encoded).unwrap();
        assert!(scrubbed.windows(12).any(|w| w == b"test-profile"));
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("out.jpg");
        std::fs::write(&dest, b"original").unwrap();
        assert!(write_atomic_bytes(&dest, &scrubbed, true, &AtomicBool::new(true)).is_err());
        assert_eq!(std::fs::read(dest).unwrap(), b"original");
    }

    #[test]
    fn strips_jpeg_app1_and_com_segments_losslessly() {
        let img = DynamicImage::ImageRgb8(image::RgbImage::from_fn(32, 32, |x, y| {
            image::Rgb([(x * 7) as u8, (y * 7) as u8, 120])
        }));
        let base_jpg = encode_jpeg_clean(&img, 85, None).unwrap();
        // Inject a fake APP1 (EXIF) segment right after SOI
        let mut with_exif = Vec::new();
        with_exif.extend_from_slice(&base_jpg[..2]);
        let payload = b"Exif\0\0FAKE_GPS_DATA_123456";
        let seg_len = (payload.len() + 2) as u16;
        with_exif.extend_from_slice(&[0xFF, 0xE1]);
        with_exif.extend_from_slice(&seg_len.to_be_bytes());
        with_exif.extend_from_slice(payload);
        with_exif.extend_from_slice(&base_jpg[2..]);

        let stripped = strip_jpeg_metadata_lossless(&with_exif).unwrap();
        assert!(stripped.len() < with_exif.len());
        assert!(!stripped.windows(payload.len()).any(|w| w == payload));
        let decoded = image::load_from_memory(&stripped).unwrap();
        assert_eq!(decoded.dimensions(), (32, 32));
    }

    #[test]
    fn optimizes_png_with_quantization_and_oxipng() {
        let mut img = RgbaImage::new(128, 128);
        for y in 0..128 {
            for x in 0..128 {
                let r = ((x * 2) as u8).wrapping_add((y % 13) as u8);
                let g = ((y * 2) as u8).wrapping_add((x % 7) as u8);
                let b = ((x + y) as u8).wrapping_mul(3);
                img.put_pixel(x, y, Rgba([r, g, b, 255]));
            }
        }
        let mut orig_png = Vec::new();
        img.write_to(
            &mut std::io::Cursor::new(&mut orig_png),
            image::ImageFormat::Png,
        )
        .unwrap();
        let opt = optimize_png_lossy(&img, 64, 2, true, None).unwrap();
        assert!(
            opt.len() < orig_png.len(),
            "expected {} < {}",
            opt.len(),
            orig_png.len()
        );
        let decoded = image::load_from_memory(&opt).unwrap();
        assert_eq!(decoded.dimensions(), (128, 128));
    }

    #[test]
    fn target_kb_mode_converges_under_target() {
        let img = DynamicImage::ImageRgb8(image::RgbImage::from_fn(256, 256, |x, y| {
            image::Rgb([(x % 256) as u8, (y % 256) as u8, ((x ^ y) % 256) as u8])
        }));
        let mut raw = Vec::new();
        img.write_to(
            &mut std::io::Cursor::new(&mut raw),
            image::ImageFormat::Jpeg,
        )
        .unwrap();
        let opts = ImageOptimizeOptions {
            mode: "target".into(),
            png_lossy: true,
            png_colors: 128,
            oxipng_level: 1,
            jpeg_quality: 85,
            strip_metadata: true,
            target_kb: 15,
            allow_downscale: true,
        };
        let (out, ext, _) =
            optimize_single_bytes(&raw, "jpg", &opts, &AtomicBool::new(false)).unwrap();
        assert_eq!(ext, "jpg");
        assert!(out.len() as u64 <= 15 * 1024);
    }

    #[test]
    fn png_target_kb_binary_search_converges() {
        let mut img = RgbaImage::new(160, 160);
        for y in 0..160 {
            for x in 0..160 {
                let r = ((x * 5) as u8).wrapping_add((y % 17) as u8);
                let g = ((y * 3) as u8).wrapping_add((x % 11) as u8);
                let b = ((x ^ y) as u8).wrapping_mul(7);
                img.put_pixel(x, y, Rgba([r, g, b, 255]));
            }
        }
        let mut raw = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut raw), image::ImageFormat::Png)
            .unwrap();
        let opts = ImageOptimizeOptions {
            mode: "target".into(),
            png_lossy: true,
            png_colors: 256,
            oxipng_level: 1,
            jpeg_quality: 85,
            strip_metadata: true,
            target_kb: 20,
            allow_downscale: true,
        };
        let (out, ext, _) =
            optimize_single_bytes(&raw, "png", &opts, &AtomicBool::new(false)).unwrap();
        assert_eq!(ext, "png");
        assert!(out.len() as u64 <= 20 * 1024);
    }
}
