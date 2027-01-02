use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex, OnceLock,
    },
    time::UNIX_EPOCH,
};

const ICON_SIZE: u32 = 64;
const MAX_BATCH_PATHS: usize = 64;
const MAX_CACHE_ENTRIES: usize = 512;
const EVICT_BATCH: usize = 64;
const MAX_BITMAP_DIM: u32 = 1024;

#[derive(Clone)]
struct CacheEntry {
    modified: Option<u128>,
    data_url: Option<String>,
    last_used: u64,
}

static ICON_CACHE: OnceLock<Mutex<HashMap<String, CacheEntry>>> = OnceLock::new();
static ACCESS_SEQ: AtomicU64 = AtomicU64::new(1);

fn next_access_seq() -> u64 {
    ACCESS_SEQ.fetch_add(1, Ordering::Relaxed)
}

fn cache() -> &'static Mutex<HashMap<String, CacheEntry>> {
    ICON_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn insert_cache_entry(
    map: &mut HashMap<String, CacheEntry>,
    key: String,
    entry: CacheEntry,
    max_entries: usize,
    evict_batch: usize,
) {
    if max_entries == 0 {
        return;
    }
    if !map.contains_key(&key) && map.len() >= max_entries {
        let remove_count = evict_batch.max(1).min(map.len());
        let mut by_age: Vec<(String, u64)> =
            map.iter().map(|(k, v)| (k.clone(), v.last_used)).collect();
        by_age.sort_unstable_by_key(|(_, seq)| *seq);
        for (old_key, _) in by_age.into_iter().take(remove_count) {
            map.remove(&old_key);
        }
    }
    map.insert(key, entry);
}

pub fn is_unc_or_device_path(raw: &str) -> bool {
    let trimmed = raw.trim();
    let bytes = trimmed.as_bytes();
    let is_unc =
        bytes.len() >= 2 && matches!(bytes[0], b'\\' | b'/') && matches!(bytes[1], b'\\' | b'/');
    #[cfg(windows)]
    {
        if is_unc {
            return true;
        }
        if let Some(name) = Path::new(trimmed).file_name().and_then(|n| n.to_str()) {
            let base = name
                .split('.')
                .next()
                .unwrap_or(name)
                .trim_end()
                .to_ascii_uppercase();
            if matches!(
                base.as_str(),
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
                return true;
            }
        }
        false
    }
    #[cfg(not(windows))]
    {
        is_unc
    }
}

pub fn is_allowed_app_path(path: &Path) -> bool {
    let raw = path.to_string_lossy();
    if is_unc_or_device_path(&raw) {
        return false;
    }
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    path.is_absolute()
        && path.exists()
        && matches!(ext.as_str(), "exe" | "lnk" | "app" | "appref-ms")
}

fn file_modified_nanos(path: &Path) -> Option<u128> {
    path.metadata()
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
}

fn cache_key(path: &str) -> String {
    let trimmed = path
        .trim()
        .replace('/', if cfg!(windows) { "\\" } else { "/" });
    if cfg!(windows) {
        trimmed.to_ascii_lowercase()
    } else {
        trimmed
    }
}

pub fn clear_cache() {
    if let Ok(mut guard) = cache().lock() {
        guard.clear();
    }
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
fn extract_icon_cached(path_str: &str, extractor: Option<&IconExtractor>) -> Option<String> {
    let path = Path::new(path_str);
    if !is_allowed_app_path(path) {
        return None;
    }

    let key = cache_key(path_str);
    let modified = file_modified_nanos(path);

    if let Ok(mut guard) = cache().lock() {
        if let Some(entry) = guard.get_mut(&key) {
            if entry.modified == modified {
                entry.last_used = next_access_seq();
                return entry.data_url.clone();
            }
        }
    }

    let extracted = match extractor {
        Some(ext) => extract_icon_data_url_with(path, ext),
        None => extract_icon_data_url(path),
    };

    if let Ok(mut guard) = cache().lock() {
        insert_cache_entry(
            &mut guard,
            key,
            CacheEntry {
                modified,
                data_url: extracted.clone(),
                last_used: next_access_seq(),
            },
            MAX_CACHE_ENTRIES,
            EVICT_BATCH,
        );
    }

    extracted
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
fn extract_icon_data_url_with(path: &Path, extractor: &IconExtractor) -> Option<String> {
    let (rgba, width, height) = extractor.extract_rgba(path)?;
    rgba_to_png_data_url(rgba, width, height)
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
fn extract_icon_data_url(path: &Path) -> Option<String> {
    let (rgba, width, height) = extract_rgba(path)?;
    rgba_to_png_data_url(rgba, width, height)
}

fn rgba_to_png_data_url(rgba: Vec<u8>, width: u32, height: u32) -> Option<String> {
    if width == 0 || height == 0 || width > MAX_BITMAP_DIM || height > MAX_BITMAP_DIM {
        return None;
    }
    let expected_len = width.checked_mul(height)?.checked_mul(4)? as usize;
    if rgba.len() != expected_len {
        return None;
    }
    let (final_rgba, final_w, final_h) = if width > ICON_SIZE || height > ICON_SIZE {
        downsample_rgba(&rgba, width, height, ICON_SIZE)
    } else {
        (rgba, width, height)
    };
    let png_bytes = encode_png(&final_rgba, final_w, final_h)?;
    let mut url = String::with_capacity(22 + png_bytes.len() * 4 / 3 + 4);
    url.push_str("data:image/png;base64,");
    BASE64_STANDARD.encode_string(&png_bytes, &mut url);
    Some(url)
}

fn encode_png(rgba: &[u8], width: u32, height: u32) -> Option<Vec<u8>> {
    let mut buf = Vec::with_capacity(4096);
    {
        let mut encoder = png::Encoder::new(&mut buf, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);
        let mut writer = encoder.write_header().ok()?;
        writer.write_image_data(rgba).ok()?;
    }
    Some(buf)
}

fn downsample_rgba(src: &[u8], src_w: u32, src_h: u32, max_dim: u32) -> (Vec<u8>, u32, u32) {
    let scale = (max_dim as f64) / (src_w.max(src_h) as f64);
    let dst_w = ((src_w as f64 * scale).round() as u32).clamp(1, max_dim);
    let dst_h = ((src_h as f64 * scale).round() as u32).clamp(1, max_dim);

    let mut dst = vec![0u8; (dst_w * dst_h * 4) as usize];
    for dy in 0..dst_h {
        let y0 = (dy as f64 * src_h as f64 / dst_h as f64) as u32;
        let y1 = (((dy + 1) as f64 * src_h as f64 / dst_h as f64).ceil() as u32)
            .max(y0 + 1)
            .min(src_h);
        for dx in 0..dst_w {
            let x0 = (dx as f64 * src_w as f64 / dst_w as f64) as u32;
            let x1 = (((dx + 1) as f64 * src_w as f64 / dst_w as f64).ceil() as u32)
                .max(x0 + 1)
                .min(src_w);

            let mut r_sum = 0.0f64;
            let mut g_sum = 0.0f64;
            let mut b_sum = 0.0f64;
            let mut a_sum = 0.0f64;
            let mut count = 0.0f64;

            for sy in y0..y1 {
                for sx in x0..x1 {
                    let i = ((sy * src_w + sx) * 4) as usize;
                    let a = src[i + 3] as f64 / 255.0;
                    r_sum += src[i] as f64 * a;
                    g_sum += src[i + 1] as f64 * a;
                    b_sum += src[i + 2] as f64 * a;
                    a_sum += a;
                    count += 1.0;
                }
            }

            let out_i = ((dy * dst_w + dx) * 4) as usize;
            if a_sum > 0.0 && count > 0.0 {
                let avg_a = (a_sum / count).clamp(0.0, 1.0);
                dst[out_i] = (r_sum / a_sum).round().clamp(0.0, 255.0) as u8;
                dst[out_i + 1] = (g_sum / a_sum).round().clamp(0.0, 255.0) as u8;
                dst[out_i + 2] = (b_sum / a_sum).round().clamp(0.0, 255.0) as u8;
                dst[out_i + 3] = (avg_a * 255.0).round().clamp(0.0, 255.0) as u8;
            }
        }
    }
    (dst, dst_w, dst_h)
}

#[cfg(windows)]
mod win_extractor {
    use super::*;
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        core::{Interface, PCWSTR},
        Win32::{
            Foundation::{SIZE, S_FALSE, S_OK},
            Graphics::Gdi::{
                CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP,
                BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ,
            },
            Storage::FileSystem::{FILE_ATTRIBUTE_NORMAL, WIN32_FIND_DATAW},
            System::{
                Com::{
                    CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile,
                    CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STGM_READ,
                },
                Environment::ExpandEnvironmentStringsW,
            },
            UI::{
                Shell::{
                    IShellItemImageFactory, IShellLinkW, SHCreateItemFromParsingName,
                    SHGetFileInfoW, ShellLink, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON,
                    SIIGBF_ICONONLY,
                },
                WindowsAndMessaging::{
                    DestroyIcon, GetIconInfo, PrivateExtractIconsW, HICON, ICONINFO,
                },
            },
        },
    };

    struct ComGuard(bool);
    impl ComGuard {
        fn init() -> Self {
            let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
            Self(hr == S_OK || hr == S_FALSE)
        }
    }
    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    struct BitmapGuard(HBITMAP);
    impl Drop for BitmapGuard {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                unsafe {
                    let _ = DeleteObject(HGDIOBJ(self.0 .0));
                }
            }
        }
    }

    struct IconGuard(HICON);
    impl Drop for IconGuard {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                unsafe {
                    let _ = DestroyIcon(self.0);
                }
            }
        }
    }

    struct DcGuard(HDC);
    impl Drop for DcGuard {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                unsafe {
                    let _ = DeleteDC(self.0);
                }
            }
        }
    }

    fn to_wide_null(path: &Path) -> Vec<u16> {
        path.as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    fn wide_buf_to_string(buf: &[u16]) -> String {
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..len])
    }

    fn expand_env_wide(raw: &[u16]) -> Vec<u16> {
        let len = raw.iter().position(|&c| c == 0).unwrap_or(raw.len());
        let mut trimmed = raw[..len].to_vec();
        trimmed.push(0);
        let needed = unsafe { ExpandEnvironmentStringsW(PCWSTR(trimmed.as_ptr()), None) };
        if needed == 0 {
            return trimmed;
        }
        let mut out = vec![0u16; needed as usize];
        let written = unsafe {
            ExpandEnvironmentStringsW(PCWSTR(trimmed.as_ptr()), Some(out.as_mut_slice()))
        };
        if written == 0 {
            trimmed
        } else {
            let out_len = out.iter().position(|&c| c == 0).unwrap_or(out.len());
            out.truncate(out_len);
            out.push(0);
            out
        }
    }

    fn read_bitmap_bgra(hdc: HDC, hbm: HBITMAP) -> Option<(Vec<u8>, u32, u32)> {
        let mut bm = BITMAP::default();
        let got = unsafe {
            GetObjectW(
                HGDIOBJ(hbm.0),
                std::mem::size_of::<BITMAP>() as i32,
                Some((&mut bm as *mut BITMAP).cast()),
            )
        };
        if got == 0 || bm.bmWidth <= 0 || bm.bmHeight <= 0 {
            return None;
        }
        let width = bm.bmWidth as u32;
        let height = bm.bmHeight as u32;
        if width > MAX_BITMAP_DIM || height > MAX_BITMAP_DIM {
            return None;
        }
        let byte_len = width.checked_mul(height)?.checked_mul(4)? as usize;
        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: bm.bmWidth,
                biHeight: -bm.bmHeight, // top-down DIB
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bgra = vec![0u8; byte_len];
        let lines = unsafe {
            GetDIBits(
                hdc,
                hbm,
                0,
                height,
                Some(bgra.as_mut_ptr().cast()),
                &mut bmi,
                DIB_RGB_COLORS,
            )
        };
        if lines == 0 {
            return None;
        }
        Some((bgra, width, height))
    }

    fn bgra_to_rgba(bgra: &[u8], unpremultiply: bool) -> (Vec<u8>, bool) {
        let mut has_alpha = false;
        let mut all_premultiplied = true;
        let (pixels, _) = bgra.as_chunks::<4>();
        for &[b, g, r, a] in pixels {
            if a > 0 {
                has_alpha = true;
            }
            if r > a || g > a || b > a {
                all_premultiplied = false;
            }
        }

        let should_unpremultiply = unpremultiply && has_alpha && all_premultiplied;
        let mut rgba = Vec::with_capacity(bgra.len());
        for &[b, g, r, a] in pixels {
            if should_unpremultiply && a > 0 && a < 255 {
                let af = a as u32;
                let half = af / 2;
                rgba.push(((r as u32 * 255 + half) / af).min(255) as u8);
                rgba.push(((g as u32 * 255 + half) / af).min(255) as u8);
                rgba.push(((b as u32 * 255 + half) / af).min(255) as u8);
                rgba.push(a);
            } else {
                rgba.push(r);
                rgba.push(g);
                rgba.push(b);
                rgba.push(a);
            }
        }
        (rgba, has_alpha)
    }

    fn hicon_to_rgba(hdc: HDC, hicon: HICON) -> Option<(Vec<u8>, u32, u32)> {
        let mut info = ICONINFO::default();
        unsafe { GetIconInfo(hicon, &mut info).ok()? };
        let _color_guard = BitmapGuard(info.hbmColor);
        let _mask_guard = BitmapGuard(info.hbmMask);

        if info.hbmColor.is_invalid() {
            return None;
        }

        let (bgra, w, h) = read_bitmap_bgra(hdc, info.hbmColor)?;
        let (mut rgba, has_alpha) = bgra_to_rgba(&bgra, false);
        if !has_alpha {
            if info.hbmMask.is_invalid() {
                return None;
            }
            let (mask_bgra, mw, mh) = read_bitmap_bgra(hdc, info.hbmMask)?;
            if mw != w || mh < h {
                return None;
            }
            let mut any_opaque = false;
            for i in 0..(w * h) as usize {
                let is_transparent = mask_bgra[i * 4] > 127;
                let a = if is_transparent { 0 } else { 255 };
                rgba[i * 4 + 3] = a;
                if a > 0 {
                    any_opaque = true;
                }
            }
            if !any_opaque {
                return None;
            }
        }
        Some((rgba, w, h))
    }

    fn extract_via_private_extract_icons(
        hdc: HDC,
        wide: &[u16],
        index: i32,
    ) -> Option<(Vec<u8>, u32, u32)> {
        if wide.is_empty() || wide.len() > 260 {
            return None;
        }
        let mut path_buf = [0u16; 260];
        path_buf[..wide.len()].copy_from_slice(wide);
        let mut icons = [HICON::default(); 1];
        let mut icon_id = 0u32;
        let extracted = unsafe {
            PrivateExtractIconsW(
                &path_buf,
                index,
                ICON_SIZE as i32,
                ICON_SIZE as i32,
                Some(&mut icons),
                Some(&mut icon_id),
                0,
            )
        };
        if extracted == 0 || extracted == u32::MAX || icons[0].is_invalid() {
            return None;
        }
        let _icon_guard = IconGuard(icons[0]);
        hicon_to_rgba(hdc, icons[0])
    }

    fn extract_via_shell_item(hdc: HDC, wide: &[u16]) -> Option<(Vec<u8>, u32, u32)> {
        let factory: IShellItemImageFactory =
            unsafe { SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None).ok()? };
        let hbm = unsafe {
            factory
                .GetImage(
                    SIZE {
                        cx: ICON_SIZE as i32,
                        cy: ICON_SIZE as i32,
                    },
                    SIIGBF_ICONONLY,
                )
                .ok()?
        };
        let guard = BitmapGuard(hbm);
        let (bgra, w, h) = read_bitmap_bgra(hdc, guard.0)?;
        let (rgba, has_alpha) = bgra_to_rgba(&bgra, true);
        if !has_alpha {
            return None;
        }
        Some((rgba, w, h))
    }

    fn extract_via_shgetfileinfo(hdc: HDC, wide: &[u16]) -> Option<(Vec<u8>, u32, u32)> {
        let mut sfi = SHFILEINFOW::default();
        let res = unsafe {
            SHGetFileInfoW(
                PCWSTR(wide.as_ptr()),
                FILE_ATTRIBUTE_NORMAL,
                Some(&mut sfi),
                std::mem::size_of::<SHFILEINFOW>() as u32,
                SHGFI_ICON | SHGFI_LARGEICON,
            )
        };
        if res == 0 || sfi.hIcon.is_invalid() {
            return None;
        }
        let _icon_guard = IconGuard(sfi.hIcon);
        hicon_to_rgba(hdc, sfi.hIcon)
    }

    fn resolve_shortcut_icon(hdc: HDC, lnk_wide: &[u16]) -> Option<(Vec<u8>, u32, u32)> {
        let link: IShellLinkW =
            unsafe { CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()? };
        let persist: IPersistFile = link.cast().ok()?;
        unsafe { persist.Load(PCWSTR(lnk_wide.as_ptr()), STGM_READ).ok()? };

        // 1. Custom icon location embedded in the .lnk shortcut (supports .ico/.dll/.exe + index).
        let mut icon_buf = vec![0u16; 1024];
        let mut icon_idx = 0i32;
        if unsafe { link.GetIconLocation(&mut icon_buf, &mut icon_idx) }.is_ok() {
            let expanded = expand_env_wide(&icon_buf);
            let icon_str = wide_buf_to_string(&expanded);
            let icon_path = icon_str.trim();
            if !icon_path.is_empty()
                && !is_unc_or_device_path(icon_path)
                && Path::new(icon_path).is_file()
            {
                if let Some(img) = extract_via_private_extract_icons(hdc, &expanded, icon_idx) {
                    return Some(img);
                }
                if icon_idx == 0 {
                    if let Some(img) = extract_via_shell_item(hdc, &expanded) {
                        return Some(img);
                    }
                }
            }
        }

        // 2. Target executable referenced by the .lnk shortcut.
        let mut target_buf = vec![0u16; 1024];
        let mut find_data = WIN32_FIND_DATAW::default();
        if unsafe { link.GetPath(&mut target_buf, &mut find_data, 0) }.is_ok() {
            let expanded = expand_env_wide(&target_buf);
            let target_str = wide_buf_to_string(&expanded);
            let target_path = target_str.trim();
            if !target_path.is_empty()
                && !is_unc_or_device_path(target_path)
                && Path::new(target_path).is_file()
            {
                if let Some(img) = extract_via_private_extract_icons(hdc, &expanded, 0) {
                    return Some(img);
                }
                if let Some(img) = extract_via_shell_item(hdc, &expanded) {
                    return Some(img);
                }
            }
        }

        None
    }

    pub struct IconExtractor {
        _com: ComGuard,
        dc: DcGuard,
    }

    impl IconExtractor {
        pub fn new() -> Option<Self> {
            let com = ComGuard::init();
            let hdc = unsafe { CreateCompatibleDC(None) };
            if hdc.is_invalid() {
                return None;
            }
            Some(Self {
                _com: com,
                dc: DcGuard(hdc),
            })
        }

        pub fn extract_rgba(&self, path: &Path) -> Option<(Vec<u8>, u32, u32)> {
            let wide = to_wide_null(path);
            let hdc = self.dc.0;

            let is_lnk = path
                .extension()
                .and_then(|s| s.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("lnk"));

            if is_lnk {
                if let Some(img) = resolve_shortcut_icon(hdc, &wide) {
                    return Some(img);
                }
            } else if let Some(img) = extract_via_private_extract_icons(hdc, &wide, 0) {
                return Some(img);
            }

            extract_via_shell_item(hdc, &wide).or_else(|| extract_via_shgetfileinfo(hdc, &wide))
        }
    }
}

#[cfg(any(target_os = "macos", test))]
mod mac_helpers {
    use super::*;
    use std::path::Component;

    pub(super) fn png_bytes_to_data_url(bytes: &[u8]) -> Option<String> {
        let decoder = png::Decoder::new(std::io::Cursor::new(bytes));
        let reader = decoder.read_info().ok()?;
        let info = reader.info();
        let (width, height) = (info.width, info.height);
        if width == 0 || height == 0 || width > MAX_BITMAP_DIM || height > MAX_BITMAP_DIM {
            return None;
        }
        if width <= ICON_SIZE && height <= ICON_SIZE {
            let mut url = String::with_capacity(22 + bytes.len() * 4 / 3 + 4);
            url.push_str("data:image/png;base64,");
            BASE64_STANDARD.encode_string(bytes, &mut url);
            return Some(url);
        }
        let img = image::load_from_memory_with_format(bytes, image::ImageFormat::Png).ok()?;
        let rgba = img.to_rgba8();
        let (w, h) = rgba.dimensions();
        rgba_to_png_data_url(rgba.into_raw(), w, h)
    }

    pub(super) fn parse_macos_icon_batch_output(
        stdout: &str,
        requested_paths: &[String],
    ) -> HashMap<String, String> {
        let trimmed = stdout.trim();
        if trimmed.is_empty() {
            return HashMap::new();
        }
        let Ok(raw_map) = serde_json::from_str::<HashMap<String, String>>(trimmed) else {
            return HashMap::new();
        };
        let allowed: HashSet<&str> = requested_paths.iter().map(String::as_str).collect();
        let mut out = HashMap::new();
        for (path, b64) in raw_map {
            if !allowed.contains(path.as_str()) {
                continue;
            }
            let Ok(bytes) = BASE64_STANDARD.decode(b64.trim()) else {
                continue;
            };
            if let Some(url) = png_bytes_to_data_url(&bytes) {
                out.insert(path, url);
            }
        }
        out
    }

    pub(super) fn sanitize_bundle_icon_candidates(json: &str) -> Vec<String> {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(json) else {
            return Vec::new();
        };
        let mut candidates: Vec<String> = Vec::new();
        for key in ["CFBundleIconFile", "CFBundleIconName"] {
            let Some(raw) = value.get(key).and_then(|v| v.as_str()) else {
                continue;
            };
            let trimmed = raw.trim();
            if trimmed.is_empty() || trimmed.contains('\\') {
                continue;
            }
            let rel = Path::new(trimmed);
            if rel.is_absolute() || !rel.components().all(|c| matches!(c, Component::Normal(_))) {
                continue;
            }
            if !candidates.iter().any(|c| c.as_str() == trimmed) {
                candidates.push(trimmed.to_string());
            }
            if rel.extension().is_none() {
                let with_ext = format!("{trimmed}.icns");
                if !candidates.iter().any(|c| c.as_str() == with_ext.as_str()) {
                    candidates.push(with_ext);
                }
            }
        }
        candidates
    }
}

#[cfg(target_os = "macos")]
mod mac_extractor {
    use super::mac_helpers::{
        parse_macos_icon_batch_output, png_bytes_to_data_url, sanitize_bundle_icon_candidates,
    };
    use super::*;
    use std::process::Command;

    const JXA_EXTRACT_ICONS_SCRIPT: &str = r#"
ObjC.import("AppKit");
ObjC.import("Foundation");

function renderIconBase64(path, size) {
  var ws = $.NSWorkspace.sharedWorkspace;
  var img = ws.iconForFile(path);
  if (!img || img.isNil()) return null;

  try {
    var rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
      null,
      size,
      size,
      8,
      4,
      true,
      false,
      $.NSCalibratedRGBColorSpace,
      0,
      0
    );
    if (rep && !rep.isNil()) {
      rep.setSize($.NSMakeSize(size, size));
      $.NSGraphicsContext.saveGraphicsState();
      var ctx = null;
      try {
        ctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);
        if (ctx && !ctx.isNil()) {
          $.NSGraphicsContext.setCurrentContext(ctx);
          ctx.setImageInterpolation($.NSImageInterpolationHigh);
          img.drawInRectFromRectOperationFraction(
            $.NSMakeRect(0, 0, size, size),
            $.NSZeroRect,
            $.NSCompositingOperationCopy,
            1.0
          );
          ctx.flushGraphics();
        }
      } finally {
        $.NSGraphicsContext.restoreGraphicsState();
      }
      if (ctx && !ctx.isNil()) {
        var pngData = rep.representationUsingTypeProperties(
          $.NSBitmapImageFileTypePNG,
          $.NSDictionary.dictionary
        );
        if (pngData && !pngData.isNil()) {
          var b64 = pngData.base64EncodedStringWithOptions(0);
          if (b64 && !b64.isNil()) {
            return ObjC.unwrap(b64);
          }
        }
      }
    }
  } catch (_e) {}

  try {
    var tiff = img.TIFFRepresentation;
    if (!tiff || tiff.isNil()) return null;
    var fallbackRep = $.NSBitmapImageRep.imageRepWithData(tiff);
    if (!fallbackRep || fallbackRep.isNil()) return null;
    var fallbackPng = fallbackRep.representationUsingTypeProperties(
      $.NSBitmapImageFileTypePNG,
      $.NSDictionary.dictionary
    );
    if (!fallbackPng || fallbackPng.isNil()) return null;
    var fallbackB64 = fallbackPng.base64EncodedStringWithOptions(0);
    if (!fallbackB64 || fallbackB64.isNil()) return null;
    return ObjC.unwrap(fallbackB64);
  } catch (_e) {
    return null;
  }
}

function run(argv) {
  var size = 64;
  var out = {};
  for (var i = 0; i < argv.length; i++) {
    var p = argv[i];
    if (!p) continue;
    try {
      var b64 = renderIconBase64(p, size);
      if (b64) out[p] = b64;
    } catch (_e) {}
  }
  return JSON.stringify(out);
}
"#;

    pub fn extract_batch_data_urls(paths: &[String]) -> (HashMap<String, String>, bool) {
        if paths.is_empty() {
            return (HashMap::new(), true);
        }
        let mut cmd = Command::new("/usr/bin/osascript");
        cmd.arg("-l")
            .arg("JavaScript")
            .arg("-e")
            .arg(JXA_EXTRACT_ICONS_SCRIPT)
            .arg("--")
            .args(paths);
        let Ok(output) = cmd.output() else {
            return (HashMap::new(), false);
        };
        if !output.status.success() {
            return (HashMap::new(), false);
        }
        let stdout = String::from_utf8_lossy(&output.stdout);
        let parsed = parse_macos_icon_batch_output(&stdout, paths);
        let ok = !stdout.trim().is_empty();
        (parsed, ok)
    }

    pub fn extract_via_bundle_icns(app_path: &Path) -> Option<String> {
        let plist_path = app_path.join("Contents").join("Info.plist");
        if !plist_path.is_file() {
            return None;
        }
        let output = Command::new("/usr/bin/plutil")
            .args(["-convert", "json", "-o", "-"])
            .arg(&plist_path)
            .output()
            .ok()?;
        if !output.status.success() {
            return None;
        }
        let resources_dir = app_path.join("Contents").join("Resources");
        let plist_json = String::from_utf8_lossy(&output.stdout);
        let mut icon_path = None;
        for rel in sanitize_bundle_icon_candidates(&plist_json) {
            let candidate = resources_dir.join(rel);
            if candidate.is_file() {
                icon_path = Some(candidate);
                break;
            }
        }
        let icns_path = icon_path?;
        let tmp = tempfile::Builder::new().suffix(".png").tempfile().ok()?;
        let sips_status = Command::new("/usr/bin/sips")
            .args(["-s", "format", "png", "-Z"])
            .arg(ICON_SIZE.to_string())
            .arg(&icns_path)
            .arg("--out")
            .arg(tmp.path())
            .output()
            .ok()?;
        if !sips_status.status.success() {
            return None;
        }
        let bytes = std::fs::read(tmp.path()).ok()?;
        png_bytes_to_data_url(&bytes)
    }

    #[allow(dead_code)]
    pub struct IconExtractor;

    #[allow(dead_code)]
    impl IconExtractor {
        pub fn new() -> Option<Self> {
            Some(Self)
        }

        pub fn extract_rgba(&self, _path: &Path) -> Option<(Vec<u8>, u32, u32)> {
            None
        }
    }
}

#[cfg(windows)]
use win_extractor::IconExtractor;

#[cfg(target_os = "macos")]
use mac_extractor::IconExtractor;

#[cfg(all(not(windows), not(target_os = "macos")))]
struct IconExtractor;

#[cfg(all(not(windows), not(target_os = "macos")))]
impl IconExtractor {
    fn new() -> Option<Self> {
        Some(Self)
    }

    fn extract_rgba(&self, _path: &Path) -> Option<(Vec<u8>, u32, u32)> {
        None
    }
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
fn extract_rgba(path: &Path) -> Option<(Vec<u8>, u32, u32)> {
    IconExtractor::new()?.extract_rgba(path)
}

#[tauri::command]
pub async fn app_icons(
    window: tauri::WebviewWindow,
    paths: Vec<String>,
) -> Result<HashMap<String, String>, String> {
    crate::require_main_or_pill_panel(&window)?;
    Ok(tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "macos")]
        {
            let mut out = HashMap::new();
            let mut seen = HashSet::new();
            let mut uncached: Vec<(String, String, Option<u128>)> = Vec::new();

            for raw in paths.into_iter().take(MAX_BATCH_PATHS) {
                let path = Path::new(&raw);
                if !is_allowed_app_path(path) {
                    continue;
                }
                let key = cache_key(&raw);
                if !seen.insert(key.clone()) {
                    continue;
                }
                let modified = file_modified_nanos(path);
                let mut cached_hit = false;
                if let Ok(mut guard) = cache().lock() {
                    if let Some(entry) = guard.get_mut(&key) {
                        if entry.modified == modified {
                            entry.last_used = next_access_seq();
                            if let Some(url) = entry.data_url.clone() {
                                out.insert(raw.clone(), url);
                            }
                            cached_hit = true;
                        }
                    }
                }
                if !cached_hit {
                    uncached.push((raw, key, modified));
                }
            }

            if !uncached.is_empty() {
                let batch_paths: Vec<String> =
                    uncached.iter().map(|(raw, _, _)| raw.clone()).collect();
                let (mut extracted, batch_ok) =
                    mac_extractor::extract_batch_data_urls(&batch_paths);

                for (raw, key, modified) in uncached {
                    let data_url = extracted
                        .remove(&raw)
                        .or_else(|| mac_extractor::extract_via_bundle_icns(Path::new(&raw)));
                    if let Some(ref url) = data_url {
                        out.insert(raw, url.clone());
                    }
                    if batch_ok || data_url.is_some() {
                        if let Ok(mut guard) = cache().lock() {
                            insert_cache_entry(
                                &mut guard,
                                key,
                                CacheEntry {
                                    modified,
                                    data_url,
                                    last_used: next_access_seq(),
                                },
                                MAX_CACHE_ENTRIES,
                                EVICT_BATCH,
                            );
                        }
                    }
                }
            }

            out
        }

        #[cfg(not(target_os = "macos"))]
        {
            let extractor = IconExtractor::new();
            let mut out = HashMap::new();
            let mut seen = HashSet::new();
            for raw in paths.into_iter().take(MAX_BATCH_PATHS) {
                let key = cache_key(&raw);
                if !seen.insert(key) {
                    continue;
                }
                if let Some(data_url) = extract_icon_cached(&raw, extractor.as_ref()) {
                    out.insert(raw, data_url);
                }
            }
            out
        }
    })
    .await
    .unwrap_or_default())
}

#[tauri::command]
pub fn clear_app_icon_cache(window: tauri::WebviewWindow) -> Result<(), String> {
    crate::require_main_window(&window)?;
    clear_cache();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    use std::path::PathBuf;

    #[test]
    fn rejects_non_app_and_relative_paths() {
        assert!(!is_allowed_app_path(Path::new("relative.exe")));
        assert!(!is_allowed_app_path(Path::new(
            r"C:\does-not-exist-rbox.exe"
        )));
        let dir = tempfile::tempdir().expect("tempdir");
        let txt = dir.path().join("notes.txt");
        std::fs::write(&txt, "hi").expect("write");
        assert!(!is_allowed_app_path(&txt));
        assert!(extract_icon_cached(&txt.to_string_lossy(), None).is_none());
        assert!(is_unc_or_device_path(r"\\server\share\app.exe"));
        assert!(is_unc_or_device_path(r"\\?\UNC\server\share\app.exe"));
        assert!(is_unc_or_device_path("//server/share/app.exe"));
        assert!(!is_allowed_app_path(Path::new(r"\\server\share\app.exe")));
    }

    #[test]
    fn normalizes_cache_keys() {
        if cfg!(windows) {
            assert_eq!(
                cache_key("  C:/Program Files/App/App.EXE "),
                r"c:\program files\app\app.exe"
            );
        } else {
            assert_eq!(
                cache_key("  /Applications/Test.app  "),
                "/Applications/Test.app"
            );
        }
    }

    #[test]
    fn lru_eviction_removes_oldest_entries_only() {
        let mut map = HashMap::new();
        let make = |seq: u64, url: &str| CacheEntry {
            modified: None,
            data_url: Some(url.to_string()),
            last_used: seq,
        };
        insert_cache_entry(&mut map, "a".into(), make(1, "1"), 3, 2);
        insert_cache_entry(&mut map, "b".into(), make(2, "2"), 3, 2);
        insert_cache_entry(&mut map, "c".into(), make(3, "3"), 3, 2);
        // Simulate touching "a" so "b" and "c" become the oldest two.
        if let Some(entry) = map.get_mut("a") {
            entry.last_used = 10;
        }
        insert_cache_entry(&mut map, "d".into(), make(11, "4"), 3, 2);
        assert_eq!(map.len(), 2);
        assert!(map.contains_key("a"));
        assert!(map.contains_key("d"));
        assert!(!map.contains_key("b"));
        assert!(!map.contains_key("c"));
    }

    #[cfg(windows)]
    #[test]
    fn extracts_vscode_and_7zip_exe_icons_as_valid_png() {
        let mut candidates: Vec<PathBuf> = vec![
            PathBuf::from(r"C:\Program Files\Microsoft VS Code\Code.exe"),
            PathBuf::from(r"C:\Program Files\7-Zip\7zFM.exe"),
            PathBuf::from(r"C:\Windows\System32\notepad.exe"),
        ];
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            candidates.insert(
                0,
                PathBuf::from(local_app_data)
                    .join("Programs")
                    .join("Microsoft VS Code")
                    .join("Code.exe"),
            );
        }

        let mut extracted_count = 0usize;
        for target in candidates {
            if !target.is_file() {
                continue;
            }
            let (rgba, w, h) = extract_rgba(&target).expect("icon rgba");
            let mut opaque = 0usize;
            let mut unique_rgb = HashSet::new();
            for &[r, g, b, a] in rgba.as_chunks::<4>().0 {
                if a > 0 {
                    opaque += 1;
                    unique_rgb.insert((r, g, b));
                }
            }
            let url = extract_icon_data_url(&target).expect("icon data url");
            assert!(url.starts_with("data:image/png;base64,"));
            let bytes = BASE64_STANDARD
                .decode(&url["data:image/png;base64,".len()..])
                .expect("valid base64");
            let decoder = png::Decoder::new(std::io::Cursor::new(&bytes));
            let reader = decoder.read_info().expect("valid png");
            let info = reader.info();
            assert!(info.width > 0 && info.width <= ICON_SIZE);
            assert!(info.height > 0 && info.height <= ICON_SIZE);
            assert_eq!(info.color_type, png::ColorType::Rgba);
            assert!(
                opaque > 0,
                "Expected non-empty alpha for {}",
                target.display()
            );
            assert!(
                unique_rgb.len() >= 2,
                "Expected multi-color icon for {}",
                target.display()
            );
            println!(
                "OK: {} -> {}x{} ({} bytes, opaque={}/{}, colors={})",
                target.file_name().unwrap_or_default().to_string_lossy(),
                info.width,
                info.height,
                bytes.len(),
                opaque,
                (w * h) as usize,
                unique_rgb.len(),
            );
            extracted_count += 1;
        }
        assert!(
            extracted_count > 0,
            "Expected at least one local executable"
        );
    }

    #[test]
    fn macos_batch_parser_validates_keys_and_png_payloads() {
        let small_png = encode_png(&[255u8; 4 * 4 * 4], 4, 4).expect("small png");
        let small_b64 = BASE64_STANDARD.encode(&small_png);
        let large_png = encode_png(&vec![128u8; 128 * 128 * 4], 128, 128).expect("large png");
        let large_b64 = BASE64_STANDARD.encode(&large_png);

        let requested = vec![
            "/Applications/Safari.app".to_string(),
            "/Applications/Large.app".to_string(),
            "/Applications/Bad.app".to_string(),
        ];
        let stdout = serde_json::json!({
            "/Applications/Safari.app": small_b64,
            "/Applications/Large.app": large_b64,
            "/Applications/Bad.app": "not-a-valid-png",
            "/Applications/Unexpected.app": small_b64,
        })
        .to_string();

        let parsed = mac_helpers::parse_macos_icon_batch_output(&stdout, &requested);
        assert_eq!(parsed.len(), 2);
        assert!(!parsed.contains_key("/Applications/Bad.app"));
        assert!(!parsed.contains_key("/Applications/Unexpected.app"));

        let safari_url = &parsed["/Applications/Safari.app"];
        assert!(safari_url.starts_with("data:image/png;base64,"));

        let large_url = &parsed["/Applications/Large.app"];
        let large_bytes = BASE64_STANDARD
            .decode(&large_url["data:image/png;base64,".len()..])
            .expect("valid base64");
        let reader = png::Decoder::new(std::io::Cursor::new(&large_bytes))
            .read_info()
            .expect("valid png");
        assert_eq!(reader.info().width, ICON_SIZE);
        assert_eq!(reader.info().height, ICON_SIZE);

        assert!(mac_helpers::parse_macos_icon_batch_output("not json", &requested).is_empty());
    }

    #[test]
    fn macos_plist_icon_candidates_filter_traversal_and_add_extension() {
        let plist = r#"{
            "CFBundleIconFile": "AppIcon",
            "CFBundleIconName": "AltIcon.icns"
        }"#;
        assert_eq!(
            mac_helpers::sanitize_bundle_icon_candidates(plist),
            vec!["AppIcon", "AppIcon.icns", "AltIcon.icns"]
        );

        let unsafe_plist = r#"{
            "CFBundleIconFile": "../../etc/passwd",
            "CFBundleIconName": "/System/icon.icns"
        }"#;
        assert!(mac_helpers::sanitize_bundle_icon_candidates(unsafe_plist).is_empty());
    }

    #[cfg(windows)]
    #[test]
    fn resolves_lnk_shortcut_to_target_exe_icon() {
        use std::os::windows::ffi::OsStrExt;
        use windows::{
            core::{Interface, PCWSTR},
            Win32::{
                Foundation::{S_FALSE, S_OK},
                System::Com::{
                    CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile,
                    CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
                },
                UI::Shell::{IShellLinkW, ShellLink},
            },
        };

        let vscode_exe = [
            r"C:\Users\devre\AppData\Local\Programs\Microsoft VS Code\Code.exe",
            r"C:\Program Files\Microsoft VS Code\Code.exe",
        ]
        .into_iter()
        .map(Path::new)
        .find(|p| p.is_file());

        let Some(target_exe) = vscode_exe else {
            return;
        };

        let dir = tempfile::tempdir().expect("tempdir");
        let lnk_path = dir.path().join("Visual Studio Code.lnk");

        let to_wide = |p: &Path| -> Vec<u16> {
            p.as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect()
        };

        unsafe {
            let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let link: IShellLinkW =
                CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).expect("create ShellLink");
            let exe_w = to_wide(target_exe);
            link.SetPath(PCWSTR(exe_w.as_ptr())).expect("SetPath");
            let persist: IPersistFile = link.cast().expect("IPersistFile");
            let lnk_w = to_wide(&lnk_path);
            persist
                .Save(PCWSTR(lnk_w.as_ptr()), true)
                .expect("Save lnk");
            if hr == S_OK || hr == S_FALSE {
                CoUninitialize();
            }
        }

        let exe_url = extract_icon_data_url(target_exe).expect("exe icon");
        let lnk_url = extract_icon_data_url(&lnk_path).expect("lnk icon");
        assert_eq!(
            exe_url, lnk_url,
            "Shortcut icon should match target exe icon"
        );
    }

    #[test]
    fn rejects_mixed_slash_unc_and_dos_device_names() {
        assert!(is_unc_or_device_path(r"\\server\share"));
        assert!(is_unc_or_device_path("//server/share"));
        assert!(is_unc_or_device_path(r"\/server\share"));
        assert!(is_unc_or_device_path(r"/\server\share"));
        #[cfg(windows)]
        {
            assert!(is_unc_or_device_path(r"C:\temp\NUL"));
            assert!(is_unc_or_device_path(r"C:\temp\CON.txt"));
        }
    }
}
