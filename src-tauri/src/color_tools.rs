use crate::app_icons::is_unc_or_device_path;
use crate::require_main_window;
#[cfg(windows)]
use crate::screenshot::capture_screen_rect;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::DynamicImage;
#[cfg(test)]
use image::RgbaImage;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::WebviewWindow;

#[cfg(windows)]
const LOUPE_SIZE: u32 = 11;
#[cfg(windows)]
const LOUPE_RADIUS: i32 = (LOUPE_SIZE as i32) / 2;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorPixelSample {
    pub x: i32,
    pub y: i32,
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub hex: String,
    pub patch_size: u32,
    pub patch_rgba: Vec<u8>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractedSwatch {
    pub hex: String,
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub percent: f32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractPaletteRequest {
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub image_base64: Option<String>,
    #[serde(default)]
    pub count: Option<usize>,
}

#[cfg(target_os = "windows")]
fn cursor_and_virtual_bounds() -> Result<(i32, i32, i32, i32, i32, i32), String> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN,
    };
    unsafe {
        let mut pt = POINT { x: 0, y: 0 };
        if GetCursorPos(&mut pt) == 0 {
            return Err("Could not read cursor position.".to_string());
        }
        let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        Ok((pt.x, pt.y, vx, vy, vw, vh))
    }
}

#[tauri::command]
pub async fn get_cursor_pixel(window: WebviewWindow) -> Result<CursorPixelSample, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            let (cx, cy, vx, vy, vw, vh) = cursor_and_virtual_bounds()?;
            if vw <= 0 || vh <= 0 {
                return Err("Invalid virtual screen dimensions.".to_string());
            }
            let max_x = vx + vw - LOUPE_SIZE as i32;
            let max_y = vy + vh - LOUPE_SIZE as i32;
            let rx = (cx - LOUPE_RADIUS).clamp(vx, max_x.max(vx));
            let ry = (cy - LOUPE_RADIUS).clamp(vy, max_y.max(vy));
            let w = (LOUPE_SIZE as i32).min(vw) as u32;
            let h = (LOUPE_SIZE as i32).min(vh) as u32;
            let img = capture_screen_rect(rx, ry, w, h, false)?;
            let lx = (cx - rx).clamp(0, (w as i32) - 1) as u32;
            let ly = (cy - ry).clamp(0, (h as i32) - 1) as u32;
            let p = img.get_pixel(lx, ly);
            let hex = format!("#{:02x}{:02x}{:02x}", p[0], p[1], p[2]);
            Ok(CursorPixelSample {
                x: cx,
                y: cy,
                r: p[0],
                g: p[1],
                b: p[2],
                hex,
                patch_size: w,
                patch_rgba: img.into_raw(),
            })
        }
        #[cfg(not(target_os = "windows"))]
        {
            Err("Rust loupe picker is currently only available on Windows; use the built-in Eyedropper button.".to_string())
        }
    })
    .await
    .map_err(|_| "Cursor pixel sampling failed.".to_string())?
}

fn strip_data_url(raw: &str) -> &str {
    match raw.find("base64,") {
        Some(idx) => &raw[idx + 7..],
        None => raw,
    }
}

fn color_distance_sq(a: [u8; 3], b: [u8; 3]) -> i32 {
    let dr = i32::from(a[0]) - i32::from(b[0]);
    let dg = i32::from(a[1]) - i32::from(b[1]);
    let db = i32::from(a[2]) - i32::from(b[2]);
    dr * dr + dg * dg + db * db
}

#[derive(Clone)]
struct ColorBox {
    pixels: Vec<[u8; 3]>,
}

impl ColorBox {
    fn channel_ranges(&self) -> (u8, u8, u8) {
        let (mut rmin, mut rmax) = (255u8, 0u8);
        let (mut gmin, mut gmax) = (255u8, 0u8);
        let (mut bmin, mut bmax) = (255u8, 0u8);
        for p in &self.pixels {
            rmin = rmin.min(p[0]);
            rmax = rmax.max(p[0]);
            gmin = gmin.min(p[1]);
            gmax = gmax.max(p[1]);
            bmin = bmin.min(p[2]);
            bmax = bmax.max(p[2]);
        }
        (rmax - rmin, gmax - gmin, bmax - bmin)
    }

    fn max_range(&self) -> u8 {
        let (r, g, b) = self.channel_ranges();
        r.max(g).max(b)
    }

    fn split(mut self) -> (ColorBox, ColorBox) {
        let (rr, gr, br) = self.channel_ranges();
        let ch = if rr >= gr && rr >= br {
            0
        } else if gr >= rr && gr >= br {
            1
        } else {
            2
        };
        self.pixels.sort_unstable_by_key(|p| p[ch]);
        let mid = self.pixels.len() / 2;
        let right = self.pixels.split_off(mid);
        (
            ColorBox {
                pixels: self.pixels,
            },
            ColorBox { pixels: right },
        )
    }

    fn average(&self) -> [u8; 3] {
        let mut r = 0u64;
        let mut g = 0u64;
        let mut b = 0u64;
        for p in &self.pixels {
            r += u64::from(p[0]);
            g += u64::from(p[1]);
            b += u64::from(p[2]);
        }
        let n = self.pixels.len().max(1) as u64;
        [(r / n) as u8, (g / n) as u8, (b / n) as u8]
    }
}

const MAX_PALETTE_BASE64_BYTES: usize = 40 * 1024 * 1024;

pub(crate) fn extract_palette_from_image(
    img: &DynamicImage,
    max_colors: usize,
) -> Vec<ExtractedSwatch> {
    let target = max_colors.clamp(2, 12);
    let scaled = if img.width().max(img.height()) > 200 {
        img.thumbnail(200, 200).to_rgba8()
    } else {
        img.to_rgba8()
    };

    let pixels: Vec<[u8; 3]> = scaled
        .pixels()
        .filter(|p| p[3] >= 128)
        .map(|p| [p[0], p[1], p[2]])
        .collect();
    if pixels.is_empty() {
        return Vec::new();
    }
    let total = pixels.len() as f32;

    let mut boxes = vec![ColorBox { pixels }];
    while boxes.len() < target {
        let split_idx = boxes
            .iter()
            .enumerate()
            .filter(|(_, b)| b.pixels.len() > 1 && b.max_range() > 6)
            .max_by_key(|(_, b)| (b.max_range() as usize) * (b.pixels.len().max(1)))
            .map(|(i, _)| i);
        let Some(idx) = split_idx else {
            break;
        };
        let b = boxes.swap_remove(idx);
        let (a, c) = b.split();
        if !a.pixels.is_empty() {
            boxes.push(a);
        }
        if !c.pixels.is_empty() {
            boxes.push(c);
        }
    }

    let mut raw_swatches: Vec<([u8; 3], usize)> = boxes
        .into_iter()
        .map(|b| (b.average(), b.pixels.len()))
        .collect();
    raw_swatches.sort_by_key(|a| std::cmp::Reverse(a.1));

    // Perceptual deduplication to avoid near-identical shades
    let mut merged: Vec<([u8; 3], usize)> = Vec::new();
    for (rgb, count) in raw_swatches {
        if let Some(existing) = merged
            .iter_mut()
            .find(|(er, _)| color_distance_sq(*er, rgb) < 28 * 28)
        {
            existing.1 += count;
        } else {
            merged.push((rgb, count));
        }
    }
    merged.sort_by_key(|a| std::cmp::Reverse(a.1));
    merged.truncate(target);

    merged
        .into_iter()
        .map(|([r, g, b], count)| ExtractedSwatch {
            hex: format!("#{r:02x}{g:02x}{b:02x}"),
            r,
            g,
            b,
            percent: ((count as f32 / total) * 1000.0).round() / 10.0,
        })
        .collect()
}

#[cfg(test)]
pub(crate) fn extract_palette_from_rgba(
    rgba: &RgbaImage,
    max_colors: usize,
) -> Vec<ExtractedSwatch> {
    extract_palette_from_image(&DynamicImage::ImageRgba8(rgba.clone()), max_colors)
}

#[tauri::command]
pub async fn extract_image_palette(
    window: WebviewWindow,
    request: ExtractPaletteRequest,
) -> Result<Vec<ExtractedSwatch>, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let count = request.count.unwrap_or(8).clamp(2, 12);
        let img = if let Some(raw_path) = request
            .path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if is_unc_or_device_path(raw_path) {
                return Err("Network/UNC paths are not allowed.".to_string());
            }
            let p = PathBuf::from(raw_path);
            if !p.is_absolute() {
                return Err("Image path must be absolute.".to_string());
            }
            crate::appearance::open_image_limited(&p)
                .map_err(|e| format!("Could not open image: {e}"))?
        } else if let Some(b64) = request
            .image_base64
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let stripped = strip_data_url(b64);
            if stripped.len() > MAX_PALETTE_BASE64_BYTES {
                return Err("Image payload exceeds 40 MiB limit.".to_string());
            }
            let bytes = BASE64
                .decode(stripped)
                .map_err(|e| format!("Invalid image data: {e}"))?;
            crate::appearance::load_image_limited(&bytes)
                .map_err(|e| format!("Could not decode image: {e}"))?
        } else {
            return Err("Provide an image path or image data.".to_string());
        };
        Ok(extract_palette_from_image(&img, count))
    })
    .await
    .map_err(|_| "Palette extraction failed.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    #[test]
    fn extracts_dominant_bands_in_frequency_order() {
        let mut img = RgbaImage::new(100, 100);
        for y in 0..100 {
            for x in 0..100 {
                let color = if y < 60 {
                    Rgba([220, 40, 40, 255]) // 60% red
                } else if y < 90 {
                    Rgba([30, 120, 230, 255]) // 30% blue
                } else {
                    Rgba([34, 197, 94, 255]) // 10% green
                };
                img.put_pixel(x, y, color);
            }
        }
        let swatches = extract_palette_from_rgba(&img, 6);
        assert!(swatches.len() >= 3);
        assert!(swatches[0].r > 180 && swatches[0].g < 80);
        assert!(swatches[0].percent >= 55.0);
        assert!(swatches[1].b > 180);
    }
}
