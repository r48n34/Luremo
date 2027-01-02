use crate::app_icons::is_unc_or_device_path;
use crate::media::resize_dynamic_image_simd;
use crate::require_main_window;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::codecs::png::PngEncoder;
use image::{imageops, DynamicImage, ExtendedColorType, ImageEncoder, Luma, Rgba, RgbaImage};
use qrcode::{EcLevel, QrCode};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::WebviewWindow;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QrGenerateRequest {
    pub content: String,
    /// "L" | "M" | "Q" | "H"
    #[serde(default = "default_ec")]
    pub ec_level: String,
    #[serde(default = "default_qr_size")]
    pub size: u32,
    #[serde(default = "default_margin")]
    pub margin: u32,
    #[serde(default = "default_fg")]
    pub fg_color: String,
    #[serde(default = "default_bg")]
    pub bg_color: String,
    #[serde(default)]
    pub logo_path: Option<String>,
}

fn default_ec() -> String {
    "M".to_string()
}
fn default_qr_size() -> u32 {
    512
}
fn default_margin() -> u32 {
    4
}
fn default_fg() -> String {
    "#111111".to_string()
}
fn default_bg() -> String {
    "#ffffff".to_string()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QrGenerateResult {
    pub svg: String,
    pub png_data_url: String,
    pub png_base64: String,
    pub ec_level: String,
    pub module_count: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QrBatchItem {
    pub label: String,
    pub content: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QrBatchRequest {
    pub items: Vec<QrBatchItem>,
    pub output_dir: String,
    /// "png" | "svg"
    #[serde(default = "default_batch_format")]
    pub format: String,
    #[serde(default = "default_ec")]
    pub ec_level: String,
    #[serde(default = "default_qr_size")]
    pub size: u32,
    #[serde(default = "default_margin")]
    pub margin: u32,
    #[serde(default = "default_fg")]
    pub fg_color: String,
    #[serde(default = "default_bg")]
    pub bg_color: String,
    #[serde(default)]
    pub logo_path: Option<String>,
}

fn default_batch_format() -> String {
    "png".to_string()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QrBatchResult {
    pub saved: usize,
    pub output_paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QrDecodedItem {
    pub text: String,
    pub version: usize,
    pub ec_level: u16,
}

fn parse_hex_rgba(raw: &str, fallback: [u8; 4]) -> [u8; 4] {
    let s = raw.trim().trim_start_matches('#');
    if s.len() != 6 {
        return fallback;
    }
    let r = u8::from_str_radix(&s[0..2], 16).ok();
    let g = u8::from_str_radix(&s[2..4], 16).ok();
    let b = u8::from_str_radix(&s[4..6], 16).ok();
    match (r, g, b) {
        (Some(r), Some(g), Some(b)) => [r, g, b, 255],
        _ => fallback,
    }
}

fn normalize_hex(raw: &str, fallback: &str) -> String {
    let s = raw.trim().trim_start_matches('#');
    if s.len() == 6 && s.chars().all(|c| c.is_ascii_hexdigit()) {
        format!("#{s}")
    } else {
        fallback.to_string()
    }
}

fn parse_ec_level(raw: &str, has_logo: bool) -> (EcLevel, &'static str) {
    if has_logo {
        // Embedding a centered logo requires High error correction so phones decode reliably.
        return (EcLevel::H, "H");
    }
    match raw.trim().to_ascii_uppercase().as_str() {
        "L" => (EcLevel::L, "L"),
        "Q" => (EcLevel::Q, "Q"),
        "H" => (EcLevel::H, "H"),
        _ => (EcLevel::M, "M"),
    }
}

fn validate_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Path is empty.".to_string());
    }
    if is_unc_or_device_path(trimmed) {
        return Err("Network/UNC paths are not allowed.".to_string());
    }
    let p = PathBuf::from(trimmed);
    if !p.is_absolute() {
        return Err("Path must be absolute.".to_string());
    }
    Ok(p)
}

fn build_exact_qr_svg(
    colors: &[qrcode::Color],
    module_count: usize,
    margin: usize,
    size: u32,
    fg_hex: &str,
    bg_hex: &str,
) -> String {
    let total = module_count + margin * 2;
    let mut path_data = String::new();
    for y in 0..module_count {
        for x in 0..module_count {
            if colors[y * module_count + x] == qrcode::Color::Dark {
                let mx = x + margin;
                let my = y + margin;
                path_data.push_str(&format!("M{mx},{my}h1v1h-1z"));
            }
        }
    }
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {total} {total}" width="{size}" height="{size}" shape-rendering="crispEdges"><rect width="{total}" height="{total}" fill="{bg_hex}"/><path d="{path_data}" fill="{fg_hex}"/></svg>"##
    )
}

fn build_qr_output(req: &QrGenerateRequest) -> Result<QrGenerateResult, String> {
    if req.content.is_empty() {
        return Err("Enter text or a URL to generate a QR code.".to_string());
    }
    let logo_path = req
        .logo_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(validate_path)
        .transpose()?;

    let (ec, ec_label) = parse_ec_level(&req.ec_level, logo_path.is_some());
    let code = QrCode::with_error_correction_level(req.content.as_bytes(), ec)
        .map_err(|e| format!("Could not encode QR code (text may be too long): {e}"))?;

    let size = req.size.clamp(128, 2048);
    let margin = req.margin.clamp(0, 12) as usize;
    let fg_hex = normalize_hex(&req.fg_color, "#111111");
    let bg_hex = normalize_hex(&req.bg_color, "#ffffff");
    let fg_rgba = Rgba(parse_hex_rgba(&fg_hex, [17, 17, 17, 255]));
    let bg_rgba = Rgba(parse_hex_rgba(&bg_hex, [255, 255, 255, 255]));

    let module_count = code.width();
    let colors = code.to_colors();
    let svg_str = build_exact_qr_svg(&colors, module_count, margin, size, &fg_hex, &bg_hex);

    // Keep QR modules razor-sharp with integer module pixels centered on exact target canvas.
    let total_modules = module_count + margin * 2;
    let module_px = ((size as usize) / total_modules.max(1)).max(1);
    let qr_px = (total_modules * module_px) as u32;
    let canvas_px = qr_px.max(size);
    let offset_x = (canvas_px - qr_px) / 2;
    let offset_y = (canvas_px - qr_px) / 2;

    let mut rgba = RgbaImage::from_pixel(canvas_px, canvas_px, bg_rgba);
    for y in 0..module_count {
        for x in 0..module_count {
            if colors[y * module_count + x] == qrcode::Color::Dark {
                let px_x = offset_x + ((x + margin) * module_px) as u32;
                let px_y = offset_y + ((y + margin) * module_px) as u32;
                for dy in 0..module_px as u32 {
                    for dx in 0..module_px as u32 {
                        rgba.put_pixel(px_x + dx, px_y + dy, fg_rgba);
                    }
                }
            }
        }
    }

    if let Some(logo) = logo_path {
        let logo_img = crate::appearance::open_image_limited(&logo)
            .map_err(|e| format!("Failed opening logo image: {e}"))?;
        let box_px = (qr_px as f32 * 0.22).round().max(16.0) as u32;
        let pad_px = (box_px as f32 * 0.14).round().max(4.0) as u32;
        let outer = box_px + pad_px * 2;
        let ox = (canvas_px.saturating_sub(outer)) / 2;
        let oy = (canvas_px.saturating_sub(outer)) / 2;
        for py in oy..(oy + outer).min(canvas_px) {
            for px in ox..(ox + outer).min(canvas_px) {
                rgba.put_pixel(px, py, bg_rgba);
            }
        }
        let resized = resize_dynamic_image_simd(&logo_img, box_px, box_px)?.to_rgba8();
        imageops::overlay(
            &mut rgba,
            &resized,
            i64::from(ox + pad_px),
            i64::from(oy + pad_px),
        );
    }

    // Never blur QR modules with Lanczos3; if qr_px exceeded requested size, use Nearest.
    let final_img = if rgba.width() != size || rgba.height() != size {
        imageops::resize(&rgba, size, size, imageops::FilterType::Nearest)
    } else {
        rgba
    };

    let mut png_bytes = Vec::new();
    PngEncoder::new(&mut png_bytes)
        .write_image(
            final_img.as_raw(),
            final_img.width(),
            final_img.height(),
            ExtendedColorType::Rgba8,
        )
        .map_err(|e| format!("Failed encoding QR PNG: {e}"))?;

    let png_base64 = BASE64.encode(&png_bytes);
    let png_data_url = format!("data:image/png;base64,{png_base64}");

    Ok(QrGenerateResult {
        svg: svg_str,
        png_data_url,
        png_base64,
        ec_level: ec_label.to_string(),
        module_count,
    })
}

fn try_decode_gray(gray: &image::GrayImage) -> Vec<QrDecodedItem> {
    let mut prepared = rqrr::PreparedImage::prepare(gray.clone());
    let mut results = Vec::new();
    let mut seen = HashSet::new();
    for grid in prepared.detect_grids() {
        if let Ok((meta, content)) = grid.decode() {
            if seen.insert(content.clone()) {
                results.push(QrDecodedItem {
                    text: content,
                    version: meta.version.0,
                    ec_level: meta.ecc_level,
                });
            }
        }
    }
    results
}

pub(crate) fn decode_qr_from_dynamic_image(img: &DynamicImage) -> Vec<QrDecodedItem> {
    let gray = img.to_luma8();

    // Pass 1: direct grayscale decode
    let mut found = try_decode_gray(&gray);
    if !found.is_empty() {
        return found;
    }

    // Pass 2: inverted (supports light-on-dark QR codes)
    let mut inverted = gray.clone();
    for p in inverted.pixels_mut() {
        *p = Luma([255u8.saturating_sub(p[0])]);
    }
    found = try_decode_gray(&inverted);
    if !found.is_empty() {
        return found;
    }

    // Pass 3: downscale very large photos (> 1600px) so finder patterns stay crisp
    let (w, h) = gray.dimensions();
    if w.max(h) > 1600 {
        let ratio = 1200.0 / f64::from(w.max(h));
        let nw = (f64::from(w) * ratio).round().max(1.0) as u32;
        let nh = (f64::from(h) * ratio).round().max(1.0) as u32;
        let small = imageops::resize(&gray, nw, nh, imageops::FilterType::Triangle);
        found = try_decode_gray(&small);
        if !found.is_empty() {
            return found;
        }
    }

    // Pass 4: upscale tiny images (< 300px)
    if w.max(h) < 300 {
        let big = imageops::resize(&gray, w * 2, h * 2, imageops::FilterType::Nearest);
        found = try_decode_gray(&big);
        if !found.is_empty() {
            return found;
        }
    }

    Vec::new()
}

fn sanitize_qr_stem(raw: &str, idx: usize) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                '-'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        format!("qr-{}", idx + 1)
    } else {
        trimmed.chars().take(80).collect()
    }
}

fn unique_file(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let first = dir.join(format!("{stem}.{ext}"));
    if !first.exists() {
        return first;
    }
    for i in 1..=9999 {
        let next = dir.join(format!("{stem} ({i}).{ext}"));
        if !next.exists() {
            return next;
        }
    }
    first
}

#[tauri::command]
pub async fn generate_qr_code(
    window: WebviewWindow,
    request: QrGenerateRequest,
) -> Result<QrGenerateResult, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || build_qr_output(&request))
        .await
        .map_err(|_| "QR generation task failed.".to_string())?
}

#[tauri::command]
pub async fn save_qr_batch(
    window: WebviewWindow,
    request: QrBatchRequest,
) -> Result<QrBatchResult, String> {
    require_main_window(&window)?;
    if request.items.is_empty() {
        return Err("Provide at least one item to generate.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let out_dir = validate_path(&request.output_dir)?;
        if !out_dir.exists() {
            fs::create_dir_all(&out_dir)
                .map_err(|e| format!("Could not create output folder: {e}"))?;
        }
        let ext = if request.format.eq_ignore_ascii_case("svg") {
            "svg"
        } else {
            "png"
        };
        let mut output_paths = Vec::with_capacity(request.items.len());
        for (idx, item) in request.items.iter().enumerate() {
            let content = item.content.trim();
            if content.is_empty() {
                continue;
            }
            let generated = build_qr_output(&QrGenerateRequest {
                content: content.to_string(),
                ec_level: request.ec_level.clone(),
                size: request.size,
                margin: request.margin,
                fg_color: request.fg_color.clone(),
                bg_color: request.bg_color.clone(),
                logo_path: request.logo_path.clone(),
            })?;
            let stem = sanitize_qr_stem(&item.label, idx);
            let dest = unique_file(&out_dir, &stem, ext);
            if ext == "svg" {
                fs::write(&dest, generated.svg.as_bytes())
                    .map_err(|e| format!("Failed writing SVG: {e}"))?;
            } else {
                let bytes = BASE64
                    .decode(generated.png_base64.as_bytes())
                    .map_err(|e| format!("Failed decoding QR PNG: {e}"))?;
                fs::write(&dest, bytes).map_err(|e| format!("Failed writing PNG: {e}"))?;
            }
            output_paths.push(dest.to_string_lossy().to_string());
        }
        Ok(QrBatchResult {
            saved: output_paths.len(),
            output_paths,
        })
    })
    .await
    .map_err(|_| "QR batch task failed.".to_string())?
}

#[tauri::command]
pub async fn decode_qr_from_file(
    window: WebviewWindow,
    path: String,
) -> Result<Vec<QrDecodedItem>, String> {
    require_main_window(&window)?;
    let valid_path = validate_path(&path)?;
    tauri::async_runtime::spawn_blocking(move || {
        let img = crate::appearance::open_image_limited(&valid_path)
            .map_err(|e| format!("Failed reading image: {e}"))?;
        Ok(decode_qr_from_dynamic_image(&img))
    })
    .await
    .map_err(|_| "QR decode task failed.".to_string())?
}

#[tauri::command]
pub async fn decode_qr_from_bytes(
    window: WebviewWindow,
    image_base64: String,
) -> Result<Vec<QrDecodedItem>, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let raw = image_base64
            .split_once(',')
            .map(|(_, b)| b)
            .unwrap_or(&image_base64)
            .trim();
        let bytes = BASE64
            .decode(raw.as_bytes())
            .map_err(|e| format!("Invalid image data: {e}"))?;
        let img = crate::appearance::load_image_limited(&bytes)
            .map_err(|e| format!("Failed decoding image: {e}"))?;
        Ok(decode_qr_from_dynamic_image(&img))
    })
    .await
    .map_err(|_| "QR decode task failed.".to_string())?
}

#[tauri::command]
pub async fn decode_qr_from_clipboard(window: WebviewWindow) -> Result<Vec<QrDecodedItem>, String> {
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
            .ok_or_else(|| "Clipboard image had invalid dimensions.".to_string())?;
            Ok(decode_qr_from_dynamic_image(&DynamicImage::ImageRgba8(
                rgba,
            )))
        }
        #[cfg(any(target_os = "android", target_os = "ios"))]
        {
            Err("Clipboard scanning is only supported on desktop.".to_string())
        }
    })
    .await
    .map_err(|_| "QR clipboard decode failed.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_qr_code_generate_and_decode() {
        let payload = "https://luremo.local/hello?x=42";
        let gen = build_qr_output(&QrGenerateRequest {
            content: payload.to_string(),
            ec_level: "M".to_string(),
            size: 384,
            margin: 4,
            fg_color: "#111111".to_string(),
            bg_color: "#ffffff".to_string(),
            logo_path: None,
        })
        .unwrap();
        assert!(gen.svg.contains("<svg"));
        let png_bytes = BASE64.decode(gen.png_base64.as_bytes()).unwrap();
        let img = image::load_from_memory(&png_bytes).unwrap();
        let decoded = decode_qr_from_dynamic_image(&img);
        assert_eq!(decoded.len(), 1);
        assert_eq!(decoded[0].text, payload);
    }

    #[test]
    fn decodes_inverted_dark_mode_qr() {
        let payload = "WIFI:T:WPA;S:Studio;P:secret123;;";
        let gen = build_qr_output(&QrGenerateRequest {
            content: payload.to_string(),
            ec_level: "Q".to_string(),
            size: 320,
            margin: 4,
            fg_color: "#f8fafc".to_string(),
            bg_color: "#0f172a".to_string(),
            logo_path: None,
        })
        .unwrap();
        let png_bytes = BASE64.decode(gen.png_base64.as_bytes()).unwrap();
        let img = image::load_from_memory(&png_bytes).unwrap();
        let decoded = decode_qr_from_dynamic_image(&img);
        assert_eq!(decoded.len(), 1);
        assert_eq!(decoded[0].text, payload);
    }

    #[test]
    fn rejects_empty_content() {
        let err = build_qr_output(&QrGenerateRequest {
            content: "".to_string(),
            ec_level: "M".to_string(),
            size: 256,
            margin: 4,
            fg_color: "#000000".to_string(),
            bg_color: "#ffffff".to_string(),
            logo_path: None,
        });
        assert!(err.is_err());
    }
}
