use crate::app_icons::is_unc_or_device_path;
use crate::media::{encode_image_to_file, resize_dynamic_image_simd, ImageOutputFormat};
use crate::require_main_window;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::codecs::png::PngEncoder;
use image::{
    imageops, DynamicImage, ExtendedColorType, GenericImageView, ImageEncoder, Rgba, RgbaImage,
};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::WebviewWindow;

const MAX_PREVIEW_EDGE: u32 = 2200;
pub(crate) const MAX_EDITOR_EDGE: u32 = 16_384;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageEditorSource {
    pub path: String,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub size_bytes: u64,
    pub preview_data_url: String,
    pub is_temp: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorCropRect {
    /// Normalized 0..1 coordinates relative to the original image dimensions.
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorRedaction {
    /// Normalized 0..1 coordinates relative to the post-transform image.
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub kind: String, // "pixelate" | "blur" | "solid"
    #[serde(default)]
    pub strength: u32,
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorAdjustments {
    #[serde(default)]
    pub brightness: f32, // -100..100
    #[serde(default)]
    pub contrast: f32, // -100..100
    #[serde(default)]
    pub saturation: f32, // -100..100
    #[serde(default)]
    pub blur: f32, // 0..20
    #[serde(default)]
    pub grayscale: bool,
    #[serde(default)]
    pub sepia: bool,
    #[serde(default)]
    pub invert: bool,
}

impl Default for EditorAdjustments {
    fn default() -> Self {
        Self {
            brightness: 0.0,
            contrast: 0.0,
            saturation: 0.0,
            blur: 0.0,
            grayscale: false,
            sepia: false,
            invert: false,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorFrameOptions {
    pub enabled: bool,
    #[serde(default)]
    pub padding: u32,
    #[serde(default)]
    pub radius: u32,
    #[serde(default)]
    pub shadow: bool,
    #[serde(default)]
    pub background: String, // hex "#rrggbb"
    #[serde(default)]
    pub gradient_end: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageEditorExportRequest {
    pub source_path: String,
    pub crop: Option<EditorCropRect>,
    /// 0, 90, 180, or 270 degrees clockwise.
    #[serde(default)]
    pub rotate_deg: i32,
    #[serde(default)]
    pub flip_h: bool,
    #[serde(default)]
    pub flip_v: bool,
    #[serde(default)]
    pub target_width: Option<u32>,
    #[serde(default)]
    pub target_height: Option<u32>,
    #[serde(default)]
    pub adjustments: EditorAdjustments,
    #[serde(default)]
    pub redactions: Vec<EditorRedaction>,
    /// Optional PNG data URL or raw base64 overlay drawn on top of the post-transform image.
    #[serde(default)]
    pub overlay_png_base64: Option<String>,
    #[serde(default)]
    pub frame: Option<EditorFrameOptions>,
    pub format: ImageOutputFormat,
    #[serde(default = "default_quality")]
    pub quality: u8,
    #[serde(default)]
    pub output_path: Option<String>,
    #[serde(default)]
    pub copy_to_clipboard: bool,
}

fn default_quality() -> u8 {
    90
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageEditorExportResult {
    pub output_path: Option<String>,
    pub size_bytes: u64,
    pub width: u32,
    pub height: u32,
    pub copied_to_clipboard: bool,
}

fn validate_image_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Image path is empty.".to_string());
    }
    if is_unc_or_device_path(trimmed) {
        return Err("Network/UNC paths are not allowed.".to_string());
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err("Image path must be absolute.".to_string());
    }
    Ok(path)
}

fn encode_png_data_url(img: &DynamicImage) -> Result<String, String> {
    let rgba = img.to_rgba8();
    let mut buf = Vec::new();
    let enc = PngEncoder::new(&mut buf);
    enc.write_image(
        rgba.as_raw(),
        rgba.width(),
        rgba.height(),
        ExtendedColorType::Rgba8,
    )
    .map_err(|e| format!("Failed encoding preview PNG: {e}"))?;
    Ok(format!("data:image/png;base64,{}", BASE64.encode(buf)))
}

fn build_editor_source(path: &Path, is_temp: bool) -> Result<ImageEditorSource, String> {
    let meta = fs::metadata(path).map_err(|e| format!("Cannot read image file: {e}"))?;
    if !meta.is_file() {
        return Err("Selected path is not a regular file.".to_string());
    }
    let img = crate::appearance::open_image_limited(path)
        .map_err(|e| format!("Failed to decode image: {e}"))?;
    let (width, height) = img.dimensions();
    let max_edge = width.max(height);
    let preview = if max_edge > MAX_PREVIEW_EDGE {
        let ratio = f64::from(MAX_PREVIEW_EDGE) / f64::from(max_edge);
        let pw = (f64::from(width) * ratio).round().max(1.0) as u32;
        let ph = (f64::from(height) * ratio).round().max(1.0) as u32;
        resize_dynamic_image_simd(&img, pw, ph)?
    } else {
        img
    };
    let preview_data_url = encode_png_data_url(&preview)?;
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("image.png")
        .to_string();
    Ok(ImageEditorSource {
        path: path.to_string_lossy().to_string(),
        name,
        width,
        height,
        size_bytes: meta.len(),
        preview_data_url,
        is_temp,
    })
}

fn parse_hex_rgb(raw: &str, fallback: [u8; 3]) -> [u8; 3] {
    let s = raw.trim().trim_start_matches('#');
    if s.len() != 6 {
        return fallback;
    }
    let r = u8::from_str_radix(&s[0..2], 16).ok();
    let g = u8::from_str_radix(&s[2..4], 16).ok();
    let b = u8::from_str_radix(&s[4..6], 16).ok();
    match (r, g, b) {
        (Some(r), Some(g), Some(b)) => [r, g, b],
        _ => fallback,
    }
}

fn clamp_u8(val: f32) -> u8 {
    val.round().clamp(0.0, 255.0) as u8
}

fn apply_adjustments(img: &mut RgbaImage, adj: &EditorAdjustments) {
    let b_shift = adj.brightness.clamp(-100.0, 100.0) * 2.55;
    let c_val = adj.contrast.clamp(-100.0, 100.0) * 2.55;
    let c_factor = (259.0 * (c_val + 255.0)) / (255.0 * (259.0 - c_val));
    let sat_factor = (1.0 + adj.saturation.clamp(-100.0, 100.0) / 100.0).max(0.0);

    let has_pixel_ops = b_shift.abs() > 0.01
        || (c_factor - 1.0).abs() > 0.001
        || (sat_factor - 1.0).abs() > 0.001
        || adj.grayscale
        || adj.sepia
        || adj.invert;

    if has_pixel_ops {
        for px in img.pixels_mut() {
            let mut r = f32::from(px[0]);
            let mut g = f32::from(px[1]);
            let mut b = f32::from(px[2]);

            if b_shift.abs() > 0.01 {
                r += b_shift;
                g += b_shift;
                b += b_shift;
            }
            if (c_factor - 1.0).abs() > 0.001 {
                r = c_factor * (r - 128.0) + 128.0;
                g = c_factor * (g - 128.0) + 128.0;
                b = c_factor * (b - 128.0) + 128.0;
            }
            if (sat_factor - 1.0).abs() > 0.001 {
                let luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
                r = luma + (r - luma) * sat_factor;
                g = luma + (g - luma) * sat_factor;
                b = luma + (b - luma) * sat_factor;
            }
            if adj.grayscale {
                let luma = 0.299 * r + 0.587 * g + 0.114 * b;
                r = luma;
                g = luma;
                b = luma;
            }
            if adj.sepia {
                let nr = 0.393 * r + 0.769 * g + 0.189 * b;
                let ng = 0.349 * r + 0.686 * g + 0.168 * b;
                let nb = 0.272 * r + 0.534 * g + 0.131 * b;
                r = nr;
                g = ng;
                b = nb;
            }
            if adj.invert {
                r = 255.0 - r;
                g = 255.0 - g;
                b = 255.0 - b;
            }

            px[0] = clamp_u8(r);
            px[1] = clamp_u8(g);
            px[2] = clamp_u8(b);
        }
    }
}

fn apply_redaction(img: &mut RgbaImage, r: &EditorRedaction) {
    let (iw, ih) = img.dimensions();
    if iw == 0 || ih == 0 {
        return;
    }
    let x0 = (r.x.clamp(0.0, 1.0) * f64::from(iw)).floor() as u32;
    let y0 = (r.y.clamp(0.0, 1.0) * f64::from(ih)).floor() as u32;
    let x1 = ((r.x + r.width).clamp(0.0, 1.0) * f64::from(iw)).ceil() as u32;
    let y1 = ((r.y + r.height).clamp(0.0, 1.0) * f64::from(ih)).ceil() as u32;
    let rw = x1.saturating_sub(x0).min(iw.saturating_sub(x0));
    let rh = y1.saturating_sub(y0).min(ih.saturating_sub(y0));
    if rw == 0 || rh == 0 {
        return;
    }

    match r.kind.as_str() {
        "solid" => {
            let rgb = r
                .color
                .as_deref()
                .map(|c| parse_hex_rgb(c, [17, 24, 39]))
                .unwrap_or([17, 24, 39]);
            let fill = Rgba([rgb[0], rgb[1], rgb[2], 255]);
            for y in y0..(y0 + rh) {
                for x in x0..(x0 + rw) {
                    img.put_pixel(x, y, fill);
                }
            }
        }
        "blur" => {
            let sigma = (r.strength.max(4) as f32).clamp(2.0, 40.0);
            let sub = imageops::crop_imm(img, x0, y0, rw, rh).to_image();
            let blurred = imageops::blur(&sub, sigma);
            imageops::replace(img, &blurred, i64::from(x0), i64::from(y0));
        }
        _ => {
            // Default: pixelate mosaic
            let block = r.strength.max(10).clamp(4, 120);
            let mut by = y0;
            while by < y0 + rh {
                let bh = block.min(y0 + rh - by);
                let mut bx = x0;
                while bx < x0 + rw {
                    let bw = block.min(x0 + rw - bx);
                    let mut sum = [0u64; 4];
                    let count = u64::from(bw) * u64::from(bh);
                    for py in by..(by + bh) {
                        for px in bx..(bx + bw) {
                            let p = img.get_pixel(px, py);
                            sum[0] += u64::from(p[0]);
                            sum[1] += u64::from(p[1]);
                            sum[2] += u64::from(p[2]);
                            sum[3] += u64::from(p[3]);
                        }
                    }
                    let avg = Rgba([
                        (sum[0] / count) as u8,
                        (sum[1] / count) as u8,
                        (sum[2] / count) as u8,
                        (sum[3] / count) as u8,
                    ]);
                    for py in by..(by + bh) {
                        for px in bx..(bx + bw) {
                            img.put_pixel(px, py, avg);
                        }
                    }
                    bx += block;
                }
                by += block;
            }
        }
    }
}

fn round_corners(img: &mut RgbaImage, radius: u32) {
    let (w, h) = img.dimensions();
    let r = radius.min(w / 2).min(h / 2);
    if r == 0 {
        return;
    }
    let rf = f32::from(r as u16);
    for y in 0..h {
        let dy = if y < r {
            rf - (y as f32 + 0.5)
        } else if y >= h - r {
            (y as f32 + 0.5) - (h - r) as f32
        } else {
            continue;
        };
        for x in 0..w {
            let dx = if x < r {
                rf - (x as f32 + 0.5)
            } else if x >= w - r {
                (x as f32 + 0.5) - (w - r) as f32
            } else {
                continue;
            };
            let dist = (dx * dx + dy * dy).sqrt();
            if dist > rf + 0.5 {
                let p = img.get_pixel_mut(x, y);
                p[3] = 0;
            } else if dist > rf - 0.5 {
                let cov = (rf + 0.5 - dist).clamp(0.0, 1.0);
                let p = img.get_pixel_mut(x, y);
                p[3] = (f32::from(p[3]) * cov).round() as u8;
            }
        }
    }
}

pub(crate) fn apply_frame(inner: RgbaImage, opts: &EditorFrameOptions) -> RgbaImage {
    let pad = opts.padding.min(400);
    let (iw, ih) = inner.dimensions();
    let out_w = iw.saturating_add(pad * 2).min(MAX_EDITOR_EDGE);
    let out_h = ih.saturating_add(pad * 2).min(MAX_EDITOR_EDGE);

    let start_rgb = parse_hex_rgb(&opts.background, [24, 28, 38]);
    let end_rgb = opts
        .gradient_end
        .as_deref()
        .map(|s| parse_hex_rgb(s, start_rgb))
        .unwrap_or(start_rgb);

    let mut canvas = RgbaImage::new(out_w, out_h);
    let denom = (out_w.saturating_add(out_h).saturating_sub(2)).max(1) as f32;
    let inv_denom = 1.0 / denom;
    let sr = f32::from(start_rgb[0]);
    let sg = f32::from(start_rgb[1]);
    let sb = f32::from(start_rgb[2]);
    let dr = f32::from(end_rgb[0]) - sr;
    let dg = f32::from(end_rgb[1]) - sg;
    let db = f32::from(end_rgb[2]) - sb;
    let canvas_buf = canvas.as_mut();
    let row_stride = out_w as usize * 4;
    for y in 0..out_h {
        let row = &mut canvas_buf[(y as usize * row_stride)..((y as usize + 1) * row_stride)];
        let y_f = y as f32;
        for (x, px) in row.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            let t = ((x as f32 + y_f) * inv_denom).clamp(0.0, 1.0);
            px[0] = (sr + dr * t).round() as u8;
            px[1] = (sg + dg * t).round() as u8;
            px[2] = (sb + db * t).round() as u8;
            px[3] = 255;
        }
    }

    let mut rounded = inner;
    if opts.radius > 0 {
        round_corners(&mut rounded, opts.radius);
    }

    if opts.shadow && pad > 0 {
        let mut shadow_mask = RgbaImage::new(out_w, out_h);
        let sy_offset = (pad / 5).min(18) as i64;
        let src_buf = rounded.as_raw();
        let src_stride = iw as usize * 4;
        let dst_buf = shadow_mask.as_mut();
        let pad_x = pad as usize;
        let copy_w = (iw as usize).min((out_w as usize).saturating_sub(pad_x));
        let copy_h = ih.min(out_h.saturating_sub(pad));
        for y in 0..copy_h {
            let ty = i64::from(pad + y) + sy_offset;
            if ty < 0 || ty >= i64::from(out_h) {
                continue;
            }
            let src_row =
                &src_buf[(y as usize * src_stride)..(y as usize * src_stride + copy_w * 4)];
            let dst_row = &mut dst_buf[(ty as usize * row_stride + pad_x * 4)
                ..(ty as usize * row_stride + (pad_x + copy_w) * 4)];
            for (src_px, dst_px) in src_row
                .as_chunks::<4>()
                .0
                .iter()
                .zip(dst_row.as_chunks_mut::<4>().0)
            {
                let a = src_px[3];
                if a > 0 {
                    dst_px[3] = (f32::from(a) * 0.42) as u8;
                }
            }
        }
        // Downscale shadow mask 4x before blurring for ~16x faster soft drop shadows on large photos.
        let blur_sigma = (pad as f32 * 0.35).clamp(4.0, 28.0);
        let blurred_shadow = if out_w >= 64 && out_h >= 64 {
            let sw = (out_w / 4).max(16);
            let sh = (out_h / 4).max(16);
            let dyn_shadow = DynamicImage::ImageRgba8(shadow_mask);
            let small = resize_dynamic_image_simd(&dyn_shadow, sw, sh)
                .map(|d| d.to_rgba8())
                .unwrap_or_else(|_| {
                    imageops::resize(
                        dyn_shadow.as_rgba8().unwrap(),
                        sw,
                        sh,
                        imageops::FilterType::Triangle,
                    )
                });
            let dyn_small_blur =
                DynamicImage::ImageRgba8(imageops::blur(&small, (blur_sigma / 4.0).max(1.0)));
            resize_dynamic_image_simd(&dyn_small_blur, out_w, out_h)
                .map(|d| d.to_rgba8())
                .unwrap_or_else(|_| {
                    imageops::resize(
                        dyn_small_blur.as_rgba8().unwrap(),
                        out_w,
                        out_h,
                        imageops::FilterType::Triangle,
                    )
                })
        } else {
            imageops::blur(&shadow_mask, blur_sigma)
        };
        imageops::overlay(&mut canvas, &blurred_shadow, 0, 0);
    }

    imageops::overlay(&mut canvas, &rounded, i64::from(pad), i64::from(pad));
    canvas
}

fn strip_data_url_prefix(raw: &str) -> &str {
    raw.split_once(',').map(|(_, b)| b).unwrap_or(raw).trim()
}

pub(crate) fn render_edited_image(
    request: &ImageEditorExportRequest,
) -> Result<DynamicImage, String> {
    let src_path = validate_image_path(&request.source_path)?;
    let mut img = crate::appearance::open_image_limited(&src_path)
        .map_err(|e| format!("Failed to decode source image: {e}"))?;

    // 1. Crop (normalized coordinates against source orientation)
    if let Some(crop) = &request.crop {
        let (w, h) = img.dimensions();
        let x0 = (crop.x.clamp(0.0, 1.0) * f64::from(w)).floor() as u32;
        let y0 = (crop.y.clamp(0.0, 1.0) * f64::from(h)).floor() as u32;
        let cw = (crop.width.clamp(0.01, 1.0) * f64::from(w))
            .round()
            .max(1.0) as u32;
        let ch = (crop.height.clamp(0.01, 1.0) * f64::from(h))
            .round()
            .max(1.0) as u32;
        let cw = cw.min(w.saturating_sub(x0)).max(1);
        let ch = ch.min(h.saturating_sub(y0)).max(1);
        img = img.crop_imm(x0, y0, cw, ch);
    }

    // 2. Rotate & flip
    let norm_rot = request.rotate_deg.rem_euclid(360);
    img = match norm_rot {
        90 => img.rotate90(),
        180 => img.rotate180(),
        270 => img.rotate270(),
        _ => img,
    };
    if request.flip_h {
        img = img.fliph();
    }
    if request.flip_v {
        img = img.flipv();
    }

    // 3. Resize (optional exact pixels)
    if let (Some(tw), Some(th)) = (
        request.target_width.filter(|&w| w > 0),
        request.target_height.filter(|&h| h > 0),
    ) {
        img = resize_dynamic_image_simd(&img, tw.min(MAX_EDITOR_EDGE), th.min(MAX_EDITOR_EDGE))?;
    }

    // 4. Adjustments & redactions
    let mut rgba = img.to_rgba8();
    apply_adjustments(&mut rgba, &request.adjustments);
    if request.adjustments.blur > 0.1 {
        rgba = imageops::blur(&rgba, request.adjustments.blur.clamp(0.1, 20.0));
    }
    for red in &request.redactions {
        apply_redaction(&mut rgba, red);
    }

    // 5. Optional Canvas annotation overlay PNG (resized cleanly to match full res)
    if let Some(overlay_raw) = request
        .overlay_png_base64
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let bytes = BASE64
            .decode(strip_data_url_prefix(overlay_raw))
            .map_err(|e| format!("Invalid annotation overlay encoding: {e}"))?;
        let overlay_img = crate::appearance::load_image_limited(&bytes)
            .map_err(|e| format!("Failed decoding annotation overlay: {e}"))?;
        let fitted = if overlay_img.width() != rgba.width() || overlay_img.height() != rgba.height()
        {
            resize_dynamic_image_simd(&overlay_img, rgba.width(), rgba.height())?.to_rgba8()
        } else {
            overlay_img.to_rgba8()
        };
        imageops::overlay(&mut rgba, &fitted, 0, 0);
    }

    // 6. Optional frame / rounded corners / shadow
    if let Some(frame) = &request.frame {
        if frame.enabled {
            rgba = apply_frame(rgba, frame);
        }
    }

    Ok(DynamicImage::ImageRgba8(rgba))
}

#[tauri::command]
pub async fn load_image_editor_source(
    window: WebviewWindow,
    path: String,
) -> Result<ImageEditorSource, String> {
    require_main_window(&window)?;
    let valid_path = validate_image_path(&path)?;
    tauri::async_runtime::spawn_blocking(move || build_editor_source(&valid_path, false))
        .await
        .map_err(|_| "Failed loading image source.".to_string())?
}

#[tauri::command]
pub async fn load_image_editor_clipboard(
    window: WebviewWindow,
) -> Result<ImageEditorSource, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let mut cb = arboard::Clipboard::new()
                .map_err(|e| format!("Could not access clipboard: {e}"))?;
            let clip_img = cb
                .get_image()
                .map_err(|_| "No image found on the clipboard.".to_string())?;
            let rgba = RgbaImage::from_raw(
                clip_img.width as u32,
                clip_img.height as u32,
                clip_img.bytes.into_owned(),
            )
            .ok_or_else(|| "Clipboard image buffer had invalid dimensions.".to_string())?;
            let tmp_path = std::env::temp_dir()
                .join(format!("luremo-editor-clip-{}.png", uuid::Uuid::new_v4()));
            rgba.save(&tmp_path)
                .map_err(|e| format!("Failed caching clipboard image: {e}"))?;
            build_editor_source(&tmp_path, true)
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            Err("Clipboard image loading is only supported on desktop.".to_string())
        }
    })
    .await
    .map_err(|_| "Failed loading clipboard image.".to_string())?
}

#[tauri::command]
pub fn cleanup_image_editor_temp(window: WebviewWindow, path: String) -> Result<(), String> {
    require_main_window(&window)?;
    let trimmed = path.trim();
    if trimmed.is_empty() || is_unc_or_device_path(trimmed) {
        return Ok(());
    }
    let target = PathBuf::from(trimmed);
    let temp_dir = std::env::temp_dir();
    let file_name = target.file_name().and_then(|s| s.to_str()).unwrap_or("");
    let is_owned_temp = file_name.starts_with("luremo-editor-clip-")
        && file_name.ends_with(".png")
        && target.parent().is_some_and(|p| p == temp_dir);
    if is_owned_temp && target.is_file() {
        let _ = fs::remove_file(&target);
    }
    Ok(())
}

#[tauri::command]
pub async fn export_edited_image(
    window: WebviewWindow,
    request: ImageEditorExportRequest,
) -> Result<ImageEditorExportResult, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let rendered = render_edited_image(&request)?;
        let (width, height) = rendered.dimensions();

        let mut copied = false;
        if request.copy_to_clipboard {
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            {
                let rgba = rendered.to_rgba8();
                let mut cb = arboard::Clipboard::new()
                    .map_err(|e| format!("Could not access clipboard: {e}"))?;
                cb.set_image(arboard::ImageData {
                    width: rgba.width() as usize,
                    height: rgba.height() as usize,
                    bytes: Cow::Owned(rgba.into_raw()),
                })
                .map_err(|e| format!("Could not copy image to clipboard: {e}"))?;
                copied = true;
            }
        }

        let mut out_path_str = None;
        let mut size_bytes = 0u64;

        if let Some(raw_out) = request
            .output_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let dest = validate_image_path(raw_out)?;
            let parent = dest
                .parent()
                .ok_or_else(|| "Output path has no parent directory.".to_string())?;
            if !parent.exists() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Could not create output folder: {e}"))?;
            }
            let tmp = tempfile::NamedTempFile::new_in(parent)
                .map_err(|e| format!("Could not stage output image: {e}"))?
                .into_temp_path();
            size_bytes = encode_image_to_file(&rendered, &tmp, request.format, request.quality)?;
            tmp.persist(&dest)
                .map_err(|e| format!("Could not finalize output image: {e}"))?;
            out_path_str = Some(dest.to_string_lossy().to_string());
        }

        Ok(ImageEditorExportResult {
            output_path: out_path_str,
            size_bytes,
            width,
            height,
            copied_to_clipboard: copied,
        })
    })
    .await
    .map_err(|_| "Image export worker failed.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn renders_crop_rotate_redaction_and_frame() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("src.png");
        let mut img = RgbaImage::new(100, 60);
        for (x, y, px) in img.enumerate_pixels_mut() {
            *px = Rgba([(x * 2) as u8, (y * 4) as u8, 180, 255]);
        }
        img.save(&src).unwrap();

        let req = ImageEditorExportRequest {
            source_path: src.to_string_lossy().to_string(),
            crop: Some(EditorCropRect {
                x: 0.1,
                y: 0.1,
                width: 0.8,
                height: 0.8,
            }),
            rotate_deg: 90,
            flip_h: false,
            flip_v: false,
            target_width: None,
            target_height: None,
            adjustments: EditorAdjustments {
                grayscale: true,
                ..Default::default()
            },
            redactions: vec![EditorRedaction {
                x: 0.2,
                y: 0.2,
                width: 0.3,
                height: 0.3,
                kind: "pixelate".to_string(),
                strength: 8,
                color: None,
            }],
            overlay_png_base64: None,
            frame: Some(EditorFrameOptions {
                enabled: true,
                padding: 10,
                radius: 6,
                shadow: true,
                background: "#1e293b".to_string(),
                gradient_end: Some("#0f172a".to_string()),
            }),
            format: ImageOutputFormat::Png,
            quality: 90,
            output_path: None,
            copy_to_clipboard: false,
        };

        let rendered = render_edited_image(&req).unwrap();
        // Original 100x60 -> crop 80x48 -> rotate90 48x80 -> frame +10 each side = 68x100
        assert_eq!(rendered.dimensions(), (68, 100));
    }

    #[test]
    fn rejects_unc_paths() {
        assert!(validate_image_path(r"\\server\share\pic.png").is_err());
        assert!(validate_image_path("relative/pic.png").is_err());
    }

    #[test]
    fn apply_frame_clamps_wide_image_with_shadow_without_panic() {
        let wide = RgbaImage::new(MAX_EDITOR_EDGE, 4);
        let opts = EditorFrameOptions {
            enabled: true,
            padding: 40,
            radius: 0,
            shadow: true,
            background: "#000000".to_string(),
            gradient_end: None,
        };
        let framed = apply_frame(wide, &opts);
        assert_eq!(framed.dimensions(), (MAX_EDITOR_EDGE, 84));
    }
}
