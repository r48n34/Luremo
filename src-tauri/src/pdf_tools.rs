use crate::app_icons::is_unc_or_device_path;
use crate::require_main_window;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use fast_image_resize::images::Image as FirImage;
use fast_image_resize::{
    FilterType as FirFilterType, PixelType, ResizeAlg, ResizeOptions, Resizer,
};
use image::codecs::jpeg::JpegEncoder;
use image::{GenericImageView, ImageFormat};
use lopdf::content::{Content, Operation};
use lopdf::encryption::crypt_filters::{Aes128CryptFilter, Aes256CryptFilter, CryptFilter};
use lopdf::encryption::{EncryptionState, EncryptionVersion, Permissions};
use lopdf::{dictionary, Bookmark, Document, Object, ObjectId, Stream};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, State, WebviewWindow};

const PDF_PROGRESS_EVENT: &str = "pdf-job-progress";
const MAX_PDF_PREVIEW_BYTES: u64 = 40 * 1024 * 1024;
const A4_WIDTH_PT: f64 = 595.28;
const A4_HEIGHT_PT: f64 = 841.89;
const LETTER_WIDTH_PT: f64 = 612.0;
const LETTER_HEIGHT_PT: f64 = 792.0;

#[derive(Default)]
pub struct PdfState {
    active_jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl PdfState {
    fn register_job(&self, job_id: &str) -> Result<Arc<AtomicBool>, String> {
        let mut map = self
            .active_jobs
            .lock()
            .map_err(|_| "PDF job registry lock failed.".to_string())?;
        if map.contains_key(job_id) {
            return Err("A PDF job with this ID is already running.".to_string());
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

struct PdfJobGuard<'a> {
    state: &'a PdfState,
    job_id: String,
}

impl Drop for PdfJobGuard<'_> {
    fn drop(&mut self) {
        self.state.finish_job(&self.job_id);
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfProgressEvent {
    pub job_id: String,
    pub progress: f32,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfFileInfo {
    pub path: String,
    pub name: String,
    pub size_bytes: u64,
    pub page_count: u32,
    pub pdf_version: String,
    pub title: Option<String>,
    pub author: Option<String>,
    pub subject: Option<String>,
    pub keywords: Option<String>,
    pub encrypted: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfMergeInput {
    pub path: String,
    #[serde(default)]
    pub page_range: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfMergeRequest {
    pub job_id: String,
    pub inputs: Vec<PdfMergeInput>,
    pub output_path: String,
    #[serde(default = "default_true")]
    pub add_bookmarks: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfSplitRequest {
    pub job_id: String,
    pub path: String,
    pub output_dir: String,
    /// "eachPage" | "everyN" | "ranges"
    pub mode: String,
    #[serde(default)]
    pub every_n: Option<u32>,
    #[serde(default)]
    pub ranges: Option<String>, // e.g. "1-3; 4-6; 7-end"
    #[serde(default)]
    pub prefix: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfPageSpec {
    /// 1-indexed page number from the source PDF, or `None` to insert a blank page.
    pub source_page: Option<u32>,
    /// Rotation delta in degrees (0, 90, 180, 270).
    #[serde(default)]
    pub rotate_deg: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfOrganizeRequest {
    pub job_id: String,
    pub path: String,
    pub pages: Vec<PdfPageSpec>,
    pub output_path: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfImagesRequest {
    pub job_id: String,
    pub paths: Vec<String>,
    pub output_path: String,
    /// "a4" | "letter" | "fit"
    #[serde(default = "default_page_size")]
    pub page_size: String,
    /// "auto" | "portrait" | "landscape"
    #[serde(default = "default_orientation")]
    pub orientation: String,
    #[serde(default)]
    pub margin_pt: f64,
}

fn default_page_size() -> String {
    "a4".to_string()
}

fn default_orientation() -> String {
    "auto".to_string()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfMetadataRequest {
    pub job_id: String,
    pub path: String,
    pub output_path: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub subject: Option<String>,
    #[serde(default)]
    pub keywords: Option<String>,
    #[serde(default = "default_true")]
    pub compress: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfOperationResult {
    pub output_paths: Vec<String>,
    pub page_count: u32,
    pub input_size_bytes: u64,
    pub output_size_bytes: u64,
    pub cancelled: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfExportPageImage {
    pub page_number: u32,
    pub image_base64: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfExportPagesRequest {
    pub job_id: String,
    pub output_dir: String,
    #[serde(default)]
    pub prefix: String,
    /// "png" | "jpeg" | "webp"
    #[serde(default = "default_png_fmt")]
    pub format: String,
    pub pages: Vec<PdfExportPageImage>,
    #[serde(default)]
    pub overwrite: bool,
}

fn default_png_fmt() -> String {
    "png".to_string()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfSaveTextRequest {
    pub output_path: String,
    pub text: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfImageStampSpec {
    pub image_base64: String,
    /// 1-indexed page number, or 0 to apply to all selected pages.
    #[serde(default)]
    pub page_number: u32,
    pub x_ratio: f64,
    pub y_ratio: f64,
    pub width_ratio: f64,
    pub height_ratio: f64,
    #[serde(default = "default_one_f32")]
    pub opacity: f32,
}

fn default_one_f32() -> f32 {
    1.0
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfTextWatermarkSpec {
    pub text: String,
    #[serde(default = "default_wm_opacity")]
    pub opacity: f32,
    #[serde(default = "default_wm_angle")]
    pub angle_deg: f64,
    #[serde(default = "default_wm_size")]
    pub font_size: f64,
    #[serde(default = "default_wm_color")]
    pub color_hex: String,
    /// "diagonal" | "header" | "footer"
    #[serde(default = "default_wm_pos")]
    pub position: String,
}

fn default_wm_opacity() -> f32 {
    0.25
}
fn default_wm_angle() -> f64 {
    45.0
}
fn default_wm_size() -> f64 {
    42.0
}
fn default_wm_color() -> String {
    "#64748b".to_string()
}
fn default_wm_pos() -> String {
    "diagonal".to_string()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfPageNumbersSpec {
    /// Template supporting `{n}` and `{total}` placeholders.
    #[serde(default = "default_pg_fmt")]
    pub format: String,
    /// "bottom-right" | "bottom-center" | "top-right"
    #[serde(default = "default_pg_pos")]
    pub position: String,
    #[serde(default = "default_pg_size")]
    pub font_size: f64,
    #[serde(default = "default_pg_opacity")]
    pub opacity: f32,
    #[serde(default = "default_wm_color")]
    pub color_hex: String,
}

fn default_pg_fmt() -> String {
    "Page {n} of {total}".to_string()
}
fn default_pg_pos() -> String {
    "bottom-center".to_string()
}
fn default_pg_size() -> f64 {
    10.0
}
fn default_pg_opacity() -> f32 {
    0.75
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfStampRequest {
    pub job_id: String,
    pub path: String,
    pub output_path: String,
    #[serde(default)]
    pub page_range: String,
    #[serde(default)]
    pub image_stamp: Option<PdfImageStampSpec>,
    #[serde(default)]
    pub text_watermark: Option<PdfTextWatermarkSpec>,
    #[serde(default)]
    pub page_numbers: Option<PdfPageNumbersSpec>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfCompressRequest {
    pub job_id: String,
    pub path: String,
    pub output_path: String,
    /// "stream" | "light" | "balanced" | "compact" | "custom"
    #[serde(default = "default_balanced")]
    pub preset: String,
    #[serde(default)]
    pub max_image_edge: Option<u32>,
    #[serde(default)]
    pub jpeg_quality: Option<u8>,
    #[serde(default)]
    pub strip_metadata: bool,
}

fn default_balanced() -> String {
    "balanced".to_string()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfEncryptRequest {
    pub job_id: String,
    pub path: String,
    pub output_path: String,
    pub user_password: String,
    #[serde(default)]
    pub owner_password: Option<String>,
    /// "aes256" | "aes128"
    #[serde(default = "default_aes256")]
    pub algorithm: String,
    #[serde(default = "default_true")]
    pub allow_print: bool,
    #[serde(default = "default_true")]
    pub allow_copy: bool,
    #[serde(default)]
    pub allow_modify: bool,
}

fn default_aes256() -> String {
    "aes256".to_string()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfDecryptRequest {
    pub job_id: String,
    pub path: String,
    pub output_path: String,
    pub password: String,
}

fn validate_path(raw: &str) -> Result<PathBuf, String> {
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
    Ok(path)
}

fn emit_progress(app: &tauri::AppHandle, job_id: &str, progress: f32, message: impl Into<String>) {
    let _ = app.emit_to(
        "main",
        PDF_PROGRESS_EVENT,
        PdfProgressEvent {
            job_id: job_id.to_string(),
            progress,
            message: message.into(),
        },
    );
}

fn save_document_atomic(doc: &mut Document, dest: &Path) -> Result<u64, String> {
    let parent = dest
        .parent()
        .ok_or_else(|| "Output path has no parent directory.".to_string())?;
    if !parent.exists() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create output folder: {e}"))?;
    }
    let mut staged = tempfile::NamedTempFile::new_in(parent)
        .map_err(|e| format!("Could not create temporary PDF file: {e}"))?;
    doc.save_to(staged.as_file_mut())
        .map_err(|e| format!("Failed saving PDF: {e}"))?;
    let persisted = staged
        .persist(dest)
        .map_err(|e| format!("Could not finalize PDF output: {e}"))?;
    let size = persisted.metadata().map(|m| m.len()).unwrap_or(0);
    Ok(size)
}

fn decode_pdf_text(obj: &Object) -> Option<String> {
    match obj {
        Object::String(bytes, _) => {
            if bytes.len() >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF {
                let u16s: Vec<u16> = bytes[2..]
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|c| u16::from_be_bytes([c[0], c[1]]))
                    .collect();
                Some(String::from_utf16_lossy(&u16s))
            } else {
                Some(String::from_utf8_lossy(bytes).to_string())
            }
        }
        _ => None,
    }
}

fn get_info_field(doc: &Document, key: &[u8]) -> Option<String> {
    let info_id = doc.trailer.get(b"Info").ok()?.as_reference().ok()?;
    let dict = doc.get_dictionary(info_id).ok()?;
    let obj = dict.get(key).ok()?;
    decode_pdf_text(obj).filter(|s| !s.is_empty())
}

fn set_info_field(doc: &mut Document, key: &[u8], value: Option<&str>) {
    let info_id = match doc
        .trailer
        .get(b"Info")
        .ok()
        .and_then(|o| o.as_reference().ok())
    {
        Some(id) => id,
        None => {
            let id = doc.add_object(dictionary! {});
            doc.trailer.set("Info", id);
            id
        }
    };
    if let Ok(dict) = doc.get_dictionary_mut(info_id) {
        match value.map(str::trim).filter(|s| !s.is_empty()) {
            Some(v) => dict.set(key, Object::string_literal(v)),
            None => {
                dict.remove(key);
            }
        }
    }
}

/// Parses 1-indexed page ranges like `"1-3, 5, 8-end"` into an ordered Vec of page numbers.
pub(crate) fn parse_page_ranges(raw: &str, total_pages: u32) -> Result<Vec<u32>, String> {
    if total_pages == 0 {
        return Err("PDF has no pages.".to_string());
    }
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok((1..=total_pages).collect());
    }
    let mut out = Vec::new();
    for part in trimmed.split(',') {
        let token = part.trim();
        if token.is_empty() {
            continue;
        }
        if let Some((a, b)) = token.split_once('-') {
            let start: u32 = a
                .trim()
                .parse()
                .map_err(|_| format!("Invalid page number in range: '{token}'"))?;
            let end: u32 = if b.trim().eq_ignore_ascii_case("end") {
                total_pages
            } else {
                b.trim()
                    .parse()
                    .map_err(|_| format!("Invalid page number in range: '{token}'"))?
            };
            if start < 1 || end < 1 || start > total_pages || end > total_pages {
                return Err(format!(
                    "Range '{token}' is out of bounds (1–{total_pages})."
                ));
            }
            if start <= end {
                out.extend(start..=end);
            } else {
                out.extend((end..=start).rev());
            }
        } else {
            let page: u32 = if token.eq_ignore_ascii_case("end") {
                total_pages
            } else {
                token
                    .parse()
                    .map_err(|_| format!("Invalid page number: '{token}'"))?
            };
            if page < 1 || page > total_pages {
                return Err(format!("Page {page} is out of bounds (1–{total_pages})."));
            }
            out.push(page);
        }
    }
    if out.is_empty() {
        return Err("No valid pages specified.".to_string());
    }
    Ok(out)
}

fn remap_object_refs(
    obj: &mut Object,
    src_doc: &Document,
    out_doc: &mut Document,
    id_map: &mut HashMap<ObjectId, ObjectId>,
    stack: &mut Vec<(ObjectId, ObjectId)>,
) {
    match obj {
        Object::Reference(rid) => {
            if !src_doc.objects.contains_key(rid) {
                return;
            }
            let new_id = if let Some(&mapped) = id_map.get(rid) {
                mapped
            } else {
                let nid = out_doc.new_object_id();
                id_map.insert(*rid, nid);
                stack.push((*rid, nid));
                nid
            };
            *rid = new_id;
        }
        Object::Array(arr) => {
            for item in arr.iter_mut() {
                remap_object_refs(item, src_doc, out_doc, id_map, stack);
            }
        }
        Object::Dictionary(dict) => {
            for (k, v) in dict.iter_mut() {
                if k == b"Parent" {
                    continue;
                }
                remap_object_refs(v, src_doc, out_doc, id_map, stack);
            }
        }
        Object::Stream(stream) => {
            for (k, v) in stream.dict.iter_mut() {
                if k == b"Parent" {
                    continue;
                }
                remap_object_refs(v, src_doc, out_doc, id_map, stack);
            }
        }
        _ => {}
    }
}

fn copy_page_subgraph(
    src_doc: &Document,
    src_page_map: &BTreeMap<u32, ObjectId>,
    pnum: u32,
    rotate_override: Option<i64>,
    pages_id: ObjectId,
    out_doc: &mut Document,
    id_map: &mut HashMap<ObjectId, ObjectId>,
) -> Result<(ObjectId, [f64; 4]), String> {
    let Some(&src_pid) = src_page_map.get(&pnum) else {
        return Err(format!("Page {pnum} does not exist in source PDF."));
    };
    let mut page_dict = src_doc
        .get_dictionary(src_pid)
        .map_err(|e| format!("Failed reading page {pnum}: {e}"))?
        .clone();
    let mbox = page_media_box(src_doc, src_pid);
    if !page_dict.has(b"MediaBox") {
        page_dict.set(
            "MediaBox",
            vec![
                Object::Real(mbox[0]),
                Object::Real(mbox[1]),
                Object::Real(mbox[2]),
                Object::Real(mbox[3]),
            ],
        );
    }
    page_dict.set("Parent", pages_id);
    if let Some(rot_delta) = rotate_override {
        let base_rot = get_page_rotation(src_doc, src_pid);
        let next_rot = (base_rot + rot_delta).rem_euclid(360);
        if next_rot != 0 {
            page_dict.set("Rotate", next_rot);
        } else {
            page_dict.remove(b"Rotate");
        }
    }

    let mut page_obj = Object::Dictionary(page_dict);
    let mut stack: Vec<(ObjectId, ObjectId)> = Vec::new();
    remap_object_refs(&mut page_obj, src_doc, out_doc, id_map, &mut stack);
    let new_pid = out_doc.add_object(page_obj);

    while let Some((orig_id, mapped_id)) = stack.pop() {
        if let Ok(mut dep_obj) = src_doc.get_object(orig_id).cloned() {
            remap_object_refs(&mut dep_obj, src_doc, out_doc, id_map, &mut stack);
            out_doc.objects.insert(mapped_id, dep_obj);
        }
    }
    Ok((new_pid, mbox))
}

fn build_pdf_from_selected_pages(
    sources: &[(Document, Vec<u32>, Option<String>)],
    add_bookmarks: bool,
) -> Result<(Document, u32), String> {
    let mut max_id: u32 = 1;
    let mut all_documents_objects: BTreeMap<ObjectId, Object> = BTreeMap::new();
    let mut ordered_page_entries: Vec<(ObjectId, Object, Option<String>)> = Vec::new();
    let mut catalog_template: Option<Object> = None;

    for (src_doc, pages, bookmark_title) in sources {
        let mut doc = src_doc.clone();
        doc.renumber_objects_with(max_id);
        max_id = doc.max_id + 1;

        let page_map = doc.get_pages();
        let mut added_for_source = false;
        for &pnum in pages {
            let Some(&pid) = page_map.get(&pnum) else {
                return Err(format!("Page {pnum} does not exist in source PDF."));
            };
            let page_obj = doc
                .get_object(pid)
                .map_err(|e| format!("Failed reading page {pnum}: {e}"))?
                .clone();
            let bm = if !added_for_source {
                added_for_source = true;
                bookmark_title.clone()
            } else {
                None
            };
            ordered_page_entries.push((pid, page_obj, bm));
        }

        if catalog_template.is_none() {
            if let Ok(cat_id) = doc.trailer.get(b"Root").and_then(Object::as_reference) {
                if let Ok(cat_obj) = doc.get_object(cat_id) {
                    catalog_template = Some(cat_obj.clone());
                }
            }
        }

        for (id, obj) in doc.objects {
            all_documents_objects.insert(id, obj);
        }
    }

    let mut out = Document::with_version("1.5");
    out.max_id = max_id;
    out.objects = all_documents_objects;

    let pages_id = out.new_object_id();
    let catalog_id = out.new_object_id();

    let mut kids = Vec::with_capacity(ordered_page_entries.len());
    let mut bookmarks_to_add: Vec<(String, ObjectId)> = Vec::new();

    for (page_id, mut page_obj, bm) in ordered_page_entries {
        if let Ok(dict) = page_obj.as_dict_mut() {
            dict.set("Parent", pages_id);
        }
        out.objects.insert(page_id, page_obj);
        kids.push(Object::Reference(page_id));
        if add_bookmarks {
            if let Some(title) = bm {
                bookmarks_to_add.push((title, page_id));
            }
        }
    }

    let total_pages = kids.len() as u32;
    let pages_dict = dictionary! {
        "Type" => "Pages",
        "Kids" => kids,
        "Count" => total_pages,
    };
    out.objects.insert(pages_id, Object::Dictionary(pages_dict));

    let mut catalog_dict = match catalog_template {
        Some(Object::Dictionary(d)) => d,
        _ => dictionary! {},
    };
    catalog_dict.set("Type", "Catalog");
    catalog_dict.set("Pages", pages_id);
    catalog_dict.remove(b"Outlines");
    out.objects
        .insert(catalog_id, Object::Dictionary(catalog_dict));
    out.trailer.set("Root", catalog_id);

    if add_bookmarks && !bookmarks_to_add.is_empty() {
        for (title, pid) in bookmarks_to_add {
            let bm = Bookmark::new(title, [0.0, 0.0, 0.0], 0, pid);
            out.add_bookmark(bm, None);
        }
        out.adjust_zero_pages();
        out.build_outline();
    }

    out.prune_objects();
    out.renumber_objects();
    out.max_id = out.objects.keys().map(|(id, _)| *id).max().unwrap_or(0);
    Ok((out, total_pages))
}

fn load_pdf(path: &Path) -> Result<Document, String> {
    let doc = Document::load(path).map_err(|e| format!("Could not read PDF: {e}"))?;
    if doc.is_encrypted() {
        return Err("Encrypted/password-protected PDFs are not supported yet.".to_string());
    }
    Ok(doc)
}

fn sanitize_stem(raw: &str) -> String {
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
    let t = cleaned.trim().trim_matches('.');
    if t.is_empty() {
        "output".to_string()
    } else {
        t.chars().take(100).collect()
    }
}

fn allocate_unique_pdf_path(dir: &Path, stem: &str) -> PathBuf {
    let candidate = dir.join(format!("{stem}.pdf"));
    if !candidate.exists() {
        return candidate;
    }
    for idx in 1..=9999 {
        let next = dir.join(format!("{stem} ({idx}).pdf"));
        if !next.exists() {
            return next;
        }
    }
    candidate
}

#[tauri::command]
pub async fn probe_pdf_files(
    window: WebviewWindow,
    paths: Vec<String>,
) -> Result<Vec<PdfFileInfo>, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        paths
            .into_iter()
            .map(|raw| {
                let p = Path::new(&raw);
                let name = p
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or(&raw)
                    .to_string();
                let valid = match validate_path(&raw) {
                    Ok(v) => v,
                    Err(e) => {
                        return PdfFileInfo {
                            path: raw,
                            name,
                            size_bytes: 0,
                            page_count: 0,
                            pdf_version: String::new(),
                            title: None,
                            author: None,
                            subject: None,
                            keywords: None,
                            encrypted: false,
                            error: Some(e),
                        };
                    }
                };
                let size_bytes = fs::metadata(&valid).map(|m| m.len()).unwrap_or(0);
                match Document::load(&valid) {
                    Ok(doc) => {
                        let encrypted = doc.is_encrypted();
                        let page_count = doc.get_pages().len() as u32;
                        PdfFileInfo {
                            path: valid.to_string_lossy().to_string(),
                            name,
                            size_bytes,
                            page_count,
                            pdf_version: doc.version.clone(),
                            title: get_info_field(&doc, b"Title"),
                            author: get_info_field(&doc, b"Author"),
                            subject: get_info_field(&doc, b"Subject"),
                            keywords: get_info_field(&doc, b"Keywords"),
                            encrypted,
                            error: None,
                        }
                    }
                    Err(err) => PdfFileInfo {
                        path: valid.to_string_lossy().to_string(),
                        name,
                        size_bytes,
                        page_count: 0,
                        pdf_version: String::new(),
                        title: None,
                        author: None,
                        subject: None,
                        keywords: None,
                        encrypted: false,
                        error: Some(format!("Invalid PDF: {err}")),
                    },
                }
            })
            .collect()
    })
    .await
    .map_err(|_| "Failed probing PDF files.".to_string())
}

#[tauri::command]
pub async fn merge_pdfs(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, PdfState>,
    request: PdfMergeRequest,
) -> Result<PdfOperationResult, String> {
    require_main_window(&window)?;
    if request.inputs.is_empty() {
        return Err("Add at least one PDF file to merge.".to_string());
    }
    let cancel_flag = state.register_job(&request.job_id)?;
    let _guard = PdfJobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };
    let job_id = request.job_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let dest = validate_path(&request.output_path)?;
        let mut sources = Vec::with_capacity(request.inputs.len());
        let mut total_in_bytes = 0u64;
        let len = request.inputs.len().max(1);

        for (idx, item) in request.inputs.iter().enumerate() {
            if cancel_flag.load(Ordering::SeqCst) {
                return Ok(PdfOperationResult {
                    output_paths: vec![],
                    page_count: 0,
                    input_size_bytes: total_in_bytes,
                    output_size_bytes: 0,
                    cancelled: true,
                });
            }
            let p = validate_path(&item.path)?;
            total_in_bytes =
                total_in_bytes.saturating_add(fs::metadata(&p).map(|m| m.len()).unwrap_or(0));
            emit_progress(
                &app,
                &job_id,
                (idx as f32 / len as f32) * 65.0,
                format!(
                    "Loading {}…",
                    p.file_name().and_then(|s| s.to_str()).unwrap_or("PDF")
                ),
            );
            let doc = load_pdf(&p)?;
            let total_pages = doc.get_pages().len() as u32;
            let selected = match item.page_range.as_deref() {
                Some(raw) => parse_page_ranges(raw, total_pages)?,
                None => (1..=total_pages).collect(),
            };
            let title = p
                .file_stem()
                .and_then(|s| s.to_str())
                .map(ToString::to_string);
            sources.push((doc, selected, title));
        }

        if cancel_flag.load(Ordering::SeqCst) {
            return Ok(PdfOperationResult {
                output_paths: vec![],
                page_count: 0,
                input_size_bytes: total_in_bytes,
                output_size_bytes: 0,
                cancelled: true,
            });
        }

        emit_progress(&app, &job_id, 80.0, "Merging pages…");
        let (mut merged, page_count) =
            build_pdf_from_selected_pages(&sources, request.add_bookmarks)?;
        let out_size = save_document_atomic(&mut merged, &dest)?;
        emit_progress(&app, &job_id, 100.0, "Done");

        Ok(PdfOperationResult {
            output_paths: vec![dest.to_string_lossy().to_string()],
            page_count,
            input_size_bytes: total_in_bytes,
            output_size_bytes: out_size,
            cancelled: false,
        })
    })
    .await
    .map_err(|_| "PDF merge task failed.".to_string())?
}

#[tauri::command]
pub async fn split_pdf(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, PdfState>,
    request: PdfSplitRequest,
) -> Result<PdfOperationResult, String> {
    require_main_window(&window)?;
    let cancel_flag = state.register_job(&request.job_id)?;
    let _guard = PdfJobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };
    let job_id = request.job_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let src_path = validate_path(&request.path)?;
        let out_dir = validate_path(&request.output_dir)?;
        if !out_dir.exists() {
            fs::create_dir_all(&out_dir)
                .map_err(|e| format!("Could not create output folder: {e}"))?;
        }
        let in_size = fs::metadata(&src_path).map(|m| m.len()).unwrap_or(0);
        let doc = load_pdf(&src_path)?;
        let total = doc.get_pages().len() as u32;
        if total == 0 {
            return Err("PDF contains no pages.".to_string());
        }

        let groups: Vec<Vec<u32>> = match request.mode.as_str() {
            "everyN" => {
                let n = request.every_n.unwrap_or(1).max(1);
                (1..=total)
                    .collect::<Vec<_>>()
                    .chunks(n as usize)
                    .map(|c| c.to_vec())
                    .collect()
            }
            "ranges" => {
                let raw = request.ranges.as_deref().unwrap_or("");
                let mut out = Vec::new();
                for seg in raw.split(';') {
                    let s = seg.trim();
                    if s.is_empty() {
                        continue;
                    }
                    out.push(parse_page_ranges(s, total)?);
                }
                if out.is_empty() {
                    return Err("Enter at least one range (e.g. 1-3; 4-6).".to_string());
                }
                out
            }
            _ => (1..=total).map(|p| vec![p]).collect(),
        };

        let stem = sanitize_stem(
            request
                .prefix
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| {
                    src_path
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("split")
                }),
        );

        let mut outputs = Vec::with_capacity(groups.len());
        let mut total_out_bytes = 0u64;
        let mut total_out_pages = 0u32;
        let group_count = groups.len().max(1);

        for (idx, pages) in groups.iter().enumerate() {
            if cancel_flag.load(Ordering::SeqCst) {
                return Ok(PdfOperationResult {
                    output_paths: outputs,
                    page_count: total_out_pages,
                    input_size_bytes: in_size,
                    output_size_bytes: total_out_bytes,
                    cancelled: true,
                });
            }
            emit_progress(
                &app,
                &job_id,
                (idx as f32 / group_count as f32) * 95.0,
                format!("Writing part {} of {}…", idx + 1, group_count),
            );
            let src_page_map = doc.get_pages();
            let mut part_doc = Document::with_version("1.5");
            let pages_id = part_doc.new_object_id();
            let catalog_id = part_doc.new_object_id();
            let mut id_map = HashMap::new();
            let mut kids = Vec::with_capacity(pages.len());
            for &pnum in pages {
                let (new_pid, _) = copy_page_subgraph(
                    &doc,
                    &src_page_map,
                    pnum,
                    None,
                    pages_id,
                    &mut part_doc,
                    &mut id_map,
                )?;
                kids.push(Object::Reference(new_pid));
            }
            let pcount = kids.len() as u32;
            part_doc.objects.insert(
                pages_id,
                Object::Dictionary(dictionary! {
                    "Type" => "Pages",
                    "Kids" => kids,
                    "Count" => pcount,
                }),
            );
            part_doc.objects.insert(
                catalog_id,
                Object::Dictionary(dictionary! {
                    "Type" => "Catalog",
                    "Pages" => pages_id,
                }),
            );
            part_doc.trailer.set("Root", catalog_id);
            let label = if pages.len() == 1 {
                format!("{stem}_p{:03}", pages[0])
            } else {
                format!("{stem}_part{:02}", idx + 1)
            };
            let dest = allocate_unique_pdf_path(&out_dir, &label);
            let sz = save_document_atomic(&mut part_doc, &dest)?;
            total_out_bytes = total_out_bytes.saturating_add(sz);
            total_out_pages += pcount;
            outputs.push(dest.to_string_lossy().to_string());
        }

        emit_progress(&app, &job_id, 100.0, "Done");
        Ok(PdfOperationResult {
            output_paths: outputs,
            page_count: total_out_pages,
            input_size_bytes: in_size,
            output_size_bytes: total_out_bytes,
            cancelled: false,
        })
    })
    .await
    .map_err(|_| "PDF split task failed.".to_string())?
}

fn extract_media_box_from_dict(dict: &lopdf::Dictionary) -> Option<[f64; 4]> {
    if let Ok(Object::Array(arr)) = dict.get(b"MediaBox") {
        if arr.len() == 4 {
            let vals: Vec<f64> = arr
                .iter()
                .filter_map(|o| match o {
                    Object::Integer(i) => Some(*i as f64),
                    Object::Real(f) => Some(*f),
                    _ => None,
                })
                .collect();
            if vals.len() == 4 {
                return Some([vals[0], vals[1], vals[2], vals[3]]);
            }
        }
    }
    None
}

fn page_media_box(doc: &Document, page_id: ObjectId) -> [f64; 4] {
    let mut current = Some(page_id);
    let mut depth = 0;
    while let Some(id) = current {
        if depth > 16 {
            break;
        }
        depth += 1;
        let Ok(dict) = doc.get_dictionary(id) else {
            break;
        };
        if let Some(mbox) = extract_media_box_from_dict(dict) {
            return mbox;
        }
        current = dict.get(b"Parent").ok().and_then(|o| o.as_reference().ok());
    }
    [0.0, 0.0, A4_WIDTH_PT, A4_HEIGHT_PT]
}

fn get_page_rotation(doc: &Document, page_id: ObjectId) -> i64 {
    doc.get_dictionary(page_id)
        .ok()
        .and_then(|d| d.get(b"Rotate").ok())
        .and_then(|o| o.as_i64().ok())
        .unwrap_or(0)
}

#[tauri::command]
pub async fn organize_pdf(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, PdfState>,
    request: PdfOrganizeRequest,
) -> Result<PdfOperationResult, String> {
    require_main_window(&window)?;
    if request.pages.is_empty() {
        return Err("Keep at least one page in the PDF.".to_string());
    }
    let cancel_flag = state.register_job(&request.job_id)?;
    let _guard = PdfJobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };
    let job_id = request.job_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let src_path = validate_path(&request.path)?;
        let dest = validate_path(&request.output_path)?;
        let in_size = fs::metadata(&src_path).map(|m| m.len()).unwrap_or(0);
        let src_doc = load_pdf(&src_path)?;
        let src_pages = src_doc.get_pages();

        emit_progress(&app, &job_id, 30.0, "Rebuilding page tree…");

        let mut out = Document::with_version("1.5");
        let pages_id = out.new_object_id();
        let catalog_id = out.new_object_id();
        let mut id_map = HashMap::new();
        let mut kids_ids: Vec<ObjectId> = Vec::with_capacity(request.pages.len());
        let mut last_box = [0.0, 0.0, A4_WIDTH_PT, A4_HEIGHT_PT];

        for (idx, spec) in request.pages.iter().enumerate() {
            if cancel_flag.load(Ordering::SeqCst) {
                return Ok(PdfOperationResult {
                    output_paths: vec![],
                    page_count: 0,
                    input_size_bytes: in_size,
                    output_size_bytes: 0,
                    cancelled: true,
                });
            }
            emit_progress(
                &app,
                &job_id,
                30.0 + (idx as f32 / request.pages.len().max(1) as f32) * 55.0,
                format!("Arranging page {}…", idx + 1),
            );

            match spec.source_page {
                None => {
                    let content_id = out.add_object(Stream::new(dictionary! {}, Vec::new()));
                    let blank_id = out.add_object(dictionary! {
                        "Type" => "Page",
                        "Parent" => pages_id,
                        "MediaBox" => vec![
                            Object::Real(last_box[0]),
                            Object::Real(last_box[1]),
                            Object::Real(last_box[2]),
                            Object::Real(last_box[3]),
                        ],
                        "Contents" => content_id,
                        "Resources" => dictionary! {},
                    });
                    kids_ids.push(blank_id);
                }
                Some(pnum) => {
                    let (pid, mbox) = copy_page_subgraph(
                        &src_doc,
                        &src_pages,
                        pnum,
                        Some(spec.rotate_deg),
                        pages_id,
                        &mut out,
                        &mut id_map,
                    )?;
                    last_box = mbox;
                    kids_ids.push(pid);
                }
            }
        }

        let count = kids_ids.len() as u32;
        out.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => kids_ids.into_iter().map(Object::Reference).collect::<Vec<_>>(),
                "Count" => count,
            }),
        );
        out.objects.insert(
            catalog_id,
            Object::Dictionary(dictionary! {
                "Type" => "Catalog",
                "Pages" => pages_id,
            }),
        );
        out.trailer.set("Root", catalog_id);
        out.prune_objects();
        out.renumber_objects();
        out.max_id = out.objects.keys().map(|(id, _)| *id).max().unwrap_or(0);

        let out_size = save_document_atomic(&mut out, &dest)?;
        emit_progress(&app, &job_id, 100.0, "Done");

        Ok(PdfOperationResult {
            output_paths: vec![dest.to_string_lossy().to_string()],
            page_count: count,
            input_size_bytes: in_size,
            output_size_bytes: out_size,
            cancelled: false,
        })
    })
    .await
    .map_err(|_| "PDF organize task failed.".to_string())?
}

fn zlib_compress(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut stream = Stream::new(dictionary! {}, data.to_vec());
    stream
        .compress()
        .map_err(|e| format!("Stream compression failed: {e}"))?;
    Ok(stream.content)
}

#[tauri::command]
pub async fn images_to_pdf(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, PdfState>,
    request: PdfImagesRequest,
) -> Result<PdfOperationResult, String> {
    require_main_window(&window)?;
    if request.paths.is_empty() {
        return Err("Select at least one image.".to_string());
    }
    let cancel_flag = state.register_job(&request.job_id)?;
    let _guard = PdfJobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };
    let job_id = request.job_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let dest = validate_path(&request.output_path)?;
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let catalog_id = doc.new_object_id();
        let mut kids = Vec::with_capacity(request.paths.len());
        let mut in_bytes = 0u64;
        let count = request.paths.len();

        for (idx, raw) in request.paths.iter().enumerate() {
            if cancel_flag.load(Ordering::SeqCst) {
                return Ok(PdfOperationResult {
                    output_paths: vec![],
                    page_count: 0,
                    input_size_bytes: in_bytes,
                    output_size_bytes: 0,
                    cancelled: true,
                });
            }
            let p = validate_path(raw)?;
            in_bytes = in_bytes.saturating_add(fs::metadata(&p).map(|m| m.len()).unwrap_or(0));
            emit_progress(
                &app,
                &job_id,
                (idx as f32 / count.max(1) as f32) * 90.0,
                format!("Adding image {} of {}…", idx + 1, count),
            );

            let ext = p
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let img = crate::appearance::open_image_limited(&p)
                .map_err(|e| format!("Failed decoding image: {e}"))?;
            let (iw, ih) = img.dimensions();
            if iw == 0 || ih == 0 {
                return Err("Image has zero dimension.".to_string());
            }

            let raw_jpeg_info = if matches!(ext.as_str(), "jpg" | "jpeg") {
                let raw_jpeg =
                    fs::read(&p).map_err(|e| format!("Failed reading JPEG bytes: {e}"))?;
                let color_space = match img.color() {
                    image::ColorType::Rgb8 => Some("DeviceRGB"),
                    image::ColorType::L8 => Some("DeviceGray"),
                    _ => None,
                };
                if raw_jpeg.starts_with(&[0xFF, 0xD8, 0xFF]) {
                    color_space.map(|cs| (raw_jpeg, cs))
                } else {
                    None
                }
            } else {
                None
            };

            let image_id = if let Some((raw_jpeg, color_space)) = raw_jpeg_info {
                doc.add_object(Stream::new(
                    dictionary! {
                        "Type" => "XObject",
                        "Subtype" => "Image",
                        "Width" => iw as i64,
                        "Height" => ih as i64,
                        "ColorSpace" => color_space,
                        "BitsPerComponent" => 8,
                        "Filter" => "DCTDecode",
                    },
                    raw_jpeg,
                ))
            } else {
                let rgba = img.to_rgba8();
                let mut rgb = Vec::with_capacity((iw as usize) * (ih as usize) * 3);
                let mut alpha = Vec::with_capacity((iw as usize) * (ih as usize));
                let mut has_transparency = false;
                for px in rgba.pixels() {
                    rgb.push(px[0]);
                    rgb.push(px[1]);
                    rgb.push(px[2]);
                    alpha.push(px[3]);
                    if px[3] < 255 {
                        has_transparency = true;
                    }
                }
                let rgb_compressed = zlib_compress(&rgb)?;
                let mut img_dict = dictionary! {
                    "Type" => "XObject",
                    "Subtype" => "Image",
                    "Width" => iw as i64,
                    "Height" => ih as i64,
                    "ColorSpace" => "DeviceRGB",
                    "BitsPerComponent" => 8,
                    "Filter" => "FlateDecode",
                };
                if has_transparency {
                    let alpha_compressed = zlib_compress(&alpha)?;
                    let smask_id = doc.add_object(Stream::new(
                        dictionary! {
                            "Type" => "XObject",
                            "Subtype" => "Image",
                            "Width" => iw as i64,
                            "Height" => ih as i64,
                            "ColorSpace" => "DeviceGray",
                            "BitsPerComponent" => 8,
                            "Filter" => "FlateDecode",
                        },
                        alpha_compressed,
                    ));
                    img_dict.set("SMask", smask_id);
                }
                doc.add_object(Stream::new(img_dict, rgb_compressed))
            };

            let margin = request.margin_pt.clamp(0.0, 144.0);
            let (pw, ph, dw, dh, ox, oy) = if request.page_size == "fit" {
                let w = f64::from(iw) * 0.75 + margin * 2.0;
                let h = f64::from(ih) * 0.75 + margin * 2.0;
                (w, h, w - margin * 2.0, h - margin * 2.0, margin, margin)
            } else {
                let (base_w, base_h) = if request.page_size == "letter" {
                    (LETTER_WIDTH_PT, LETTER_HEIGHT_PT)
                } else {
                    (A4_WIDTH_PT, A4_HEIGHT_PT)
                };
                let is_landscape = match request.orientation.as_str() {
                    "landscape" => true,
                    "portrait" => false,
                    _ => iw > ih,
                };
                let (pw, ph) = if is_landscape {
                    (base_h, base_w)
                } else {
                    (base_w, base_h)
                };
                let avail_w = (pw - margin * 2.0).max(10.0);
                let avail_h = (ph - margin * 2.0).max(10.0);
                let scale = (avail_w / f64::from(iw)).min(avail_h / f64::from(ih));
                let dw = f64::from(iw) * scale;
                let dh = f64::from(ih) * scale;
                (pw, ph, dw, dh, (pw - dw) / 2.0, (ph - dh) / 2.0)
            };

            let content = Content {
                operations: vec![
                    Operation::new("q", vec![]),
                    Operation::new(
                        "cm",
                        vec![
                            (dw as f32).into(),
                            0.into(),
                            0.into(),
                            (dh as f32).into(),
                            (ox as f32).into(),
                            (oy as f32).into(),
                        ],
                    ),
                    Operation::new("Do", vec!["Im0".into()]),
                    Operation::new("Q", vec![]),
                ],
            };
            let content_id = doc.add_object(Stream::new(
                dictionary! {},
                content
                    .encode()
                    .map_err(|e| format!("Failed encoding PDF page content: {e}"))?,
            ));
            let resources = dictionary! {
                "XObject" => dictionary! {
                    "Im0" => image_id,
                },
            };
            let page_id = doc.add_object(dictionary! {
                "Type" => "Page",
                "Parent" => pages_id,
                "MediaBox" => vec![0.into(), 0.into(), (pw as f32).into(), (ph as f32).into()],
                "Resources" => resources,
                "Contents" => content_id,
            });
            kids.push(Object::Reference(page_id));
        }

        let page_count = kids.len() as u32;
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => kids,
                "Count" => page_count,
            }),
        );
        doc.objects.insert(
            catalog_id,
            Object::Dictionary(dictionary! {
                "Type" => "Catalog",
                "Pages" => pages_id,
            }),
        );
        doc.trailer.set("Root", catalog_id);
        doc.compress();
        let out_size = save_document_atomic(&mut doc, &dest)?;
        emit_progress(&app, &job_id, 100.0, "Done");

        Ok(PdfOperationResult {
            output_paths: vec![dest.to_string_lossy().to_string()],
            page_count,
            input_size_bytes: in_bytes,
            output_size_bytes: out_size,
            cancelled: false,
        })
    })
    .await
    .map_err(|_| "Images to PDF task failed.".to_string())?
}

#[tauri::command]
pub async fn update_pdf_metadata(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, PdfState>,
    request: PdfMetadataRequest,
) -> Result<PdfOperationResult, String> {
    require_main_window(&window)?;
    let _cancel = state.register_job(&request.job_id)?;
    let _guard = PdfJobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };
    let job_id = request.job_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let src_path = validate_path(&request.path)?;
        let dest = validate_path(&request.output_path)?;
        let in_size = fs::metadata(&src_path).map(|m| m.len()).unwrap_or(0);
        emit_progress(&app, &job_id, 30.0, "Loading PDF…");
        let mut doc = load_pdf(&src_path)?;
        let page_count = doc.get_pages().len() as u32;

        set_info_field(&mut doc, b"Title", request.title.as_deref());
        set_info_field(&mut doc, b"Author", request.author.as_deref());
        set_info_field(&mut doc, b"Subject", request.subject.as_deref());
        set_info_field(&mut doc, b"Keywords", request.keywords.as_deref());

        if request.compress {
            emit_progress(&app, &job_id, 70.0, "Optimizing and compressing streams…");
            doc.prune_objects();
            doc.renumber_objects();
            doc.compress();
        }
        let out_size = save_document_atomic(&mut doc, &dest)?;
        emit_progress(&app, &job_id, 100.0, "Done");

        Ok(PdfOperationResult {
            output_paths: vec![dest.to_string_lossy().to_string()],
            page_count,
            input_size_bytes: in_size,
            output_size_bytes: out_size,
            cancelled: false,
        })
    })
    .await
    .map_err(|_| "PDF metadata task failed.".to_string())?
}

fn write_bytes_atomic(dest: &Path, bytes: &[u8]) -> Result<u64, String> {
    let parent = dest
        .parent()
        .ok_or_else(|| "Output path has no parent directory.".to_string())?;
    if !parent.exists() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create output folder: {e}"))?;
    }
    let mut staged = tempfile::NamedTempFile::new_in(parent)
        .map_err(|e| format!("Could not create temporary file: {e}"))?;
    std::io::Write::write_all(staged.as_file_mut(), bytes)
        .map_err(|e| format!("Failed writing output: {e}"))?;
    let persisted = staged
        .persist(dest)
        .map_err(|e| format!("Could not finalize output file: {e}"))?;
    Ok(persisted.metadata().map(|m| m.len()).unwrap_or(0))
}

fn parse_hex_rgb(raw: &str) -> (f32, f32, f32) {
    let s = raw.trim().trim_start_matches('#');
    if s.len() == 6 {
        let r = u8::from_str_radix(&s[0..2], 16).unwrap_or(100);
        let g = u8::from_str_radix(&s[2..4], 16).unwrap_or(116);
        let b = u8::from_str_radix(&s[4..6], 16).unwrap_or(139);
        return (r as f32 / 255.0, g as f32 / 255.0, b as f32 / 255.0);
    }
    if s.len() == 3 {
        let r = u8::from_str_radix(&s[0..1].repeat(2), 16).unwrap_or(100);
        let g = u8::from_str_radix(&s[1..2].repeat(2), 16).unwrap_or(116);
        let b = u8::from_str_radix(&s[2..3].repeat(2), 16).unwrap_or(139);
        return (r as f32 / 255.0, g as f32 / 255.0, b as f32 / 255.0);
    }
    (0.39, 0.45, 0.55)
}

fn escape_pdf_string(raw: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(raw.len() + 8);
    for ch in raw.chars() {
        let code = ch as u32;
        if code > 0xFF {
            out.push(b'?');
            continue;
        }
        let b = code as u8;
        match b {
            b'(' | b')' | b'\\' => {
                out.push(b'\\');
                out.push(b);
            }
            b'\r' | b'\n' => out.push(b' '),
            _ => out.push(b),
        }
    }
    out
}

fn get_page_mediabox(doc: &Document, page_id: ObjectId) -> (f64, f64, f64, f64) {
    let mut cur = Some(page_id);
    let mut visited = HashSet::new();
    while let Some(id) = cur {
        if !visited.insert(id) || visited.len() > 64 {
            break;
        }
        if let Ok(dict) = doc.get_dictionary(id) {
            if let Ok(mb) = dict.get(b"MediaBox").and_then(|o| o.as_array()) {
                if mb.len() == 4 {
                    let num = |o: &Object, fb: f64| match o {
                        Object::Integer(i) => *i as f64,
                        Object::Real(f) => *f,
                        _ => fb,
                    };
                    let x0 = num(&mb[0], 0.0);
                    let y0 = num(&mb[1], 0.0);
                    let x1 = num(&mb[2], A4_WIDTH_PT);
                    let y1 = num(&mb[3], A4_HEIGHT_PT);
                    return (x0, y0, (x1 - x0).abs().max(1.0), (y1 - y0).abs().max(1.0));
                }
            }
            cur = dict.get(b"Parent").ok().and_then(|o| o.as_reference().ok());
        } else {
            break;
        }
    }
    (0.0, 0.0, A4_WIDTH_PT, A4_HEIGHT_PT)
}

fn ensure_page_resources_dict(doc: &mut Document, page_id: ObjectId) -> ObjectId {
    let existing = doc
        .get_dictionary(page_id)
        .ok()
        .and_then(|d| d.get(b"Resources").ok().cloned());
    match existing {
        Some(Object::Reference(rid)) => rid,
        Some(Object::Dictionary(dict)) => {
            let rid = doc.add_object(Object::Dictionary(dict));
            if let Ok(page_dict) = doc.get_dictionary_mut(page_id) {
                page_dict.set("Resources", Object::Reference(rid));
            }
            rid
        }
        _ => {
            // Walk parent to inherit resources if present
            let inherited = doc
                .get_dictionary(page_id)
                .ok()
                .and_then(|d| d.get(b"Parent").ok().and_then(|o| o.as_reference().ok()))
                .and_then(|pid| doc.get_dictionary(pid).ok())
                .and_then(|pd| pd.get(b"Resources").ok().cloned());
            let base = match inherited {
                Some(Object::Dictionary(d)) => d,
                Some(Object::Reference(r)) => doc
                    .get_dictionary(r)
                    .cloned()
                    .unwrap_or_else(|_| dictionary! {}),
                _ => dictionary! {},
            };
            let rid = doc.add_object(Object::Dictionary(base));
            if let Ok(page_dict) = doc.get_dictionary_mut(page_id) {
                page_dict.set("Resources", Object::Reference(rid));
            }
            rid
        }
    }
}

fn set_nested_resource(
    doc: &mut Document,
    res_id: ObjectId,
    category: &[u8],
    name: &[u8],
    value: Object,
) {
    let cat_existing = doc
        .get_dictionary(res_id)
        .ok()
        .and_then(|d| d.get(category).ok().cloned());
    match cat_existing {
        Some(Object::Reference(cid)) => {
            if let Ok(cat_dict) = doc.get_dictionary_mut(cid) {
                cat_dict.set(name, value);
            }
        }
        Some(Object::Dictionary(mut dict)) => {
            dict.set(name, value);
            if let Ok(res_dict) = doc.get_dictionary_mut(res_id) {
                res_dict.set(category, Object::Dictionary(dict));
            }
        }
        _ => {
            let mut dict = lopdf::Dictionary::new();
            dict.set(name, value);
            if let Ok(res_dict) = doc.get_dictionary_mut(res_id) {
                res_dict.set(category, Object::Dictionary(dict));
            }
        }
    }
}

fn append_page_content_stream(doc: &mut Document, page_id: ObjectId, stream_bytes: Vec<u8>) {
    let new_stream_id = doc.add_object(Stream::new(dictionary! {}, stream_bytes));
    let existing = doc
        .get_dictionary(page_id)
        .ok()
        .and_then(|d| d.get(b"Contents").ok().cloned());
    let new_contents = match existing {
        Some(Object::Reference(old_id)) => Object::Array(vec![
            Object::Reference(old_id),
            Object::Reference(new_stream_id),
        ]),
        Some(Object::Array(mut arr)) => {
            arr.push(Object::Reference(new_stream_id));
            Object::Array(arr)
        }
        _ => Object::Reference(new_stream_id),
    };
    if let Ok(page_dict) = doc.get_dictionary_mut(page_id) {
        page_dict.set("Contents", new_contents);
    }
}

fn embed_png_xobject(doc: &mut Document, png_bytes: &[u8]) -> Result<ObjectId, String> {
    let img = crate::appearance::load_image_limited(png_bytes)
        .map_err(|e| format!("Could not decode stamp image: {e}"))?;
    let (iw, ih) = img.dimensions();
    if iw == 0 || ih == 0 {
        return Err("Stamp image has zero dimensions.".to_string());
    }
    let rgba = img.to_rgba8();
    let mut rgb = Vec::with_capacity((iw as usize) * (ih as usize) * 3);
    let mut alpha = Vec::with_capacity((iw as usize) * (ih as usize));
    let mut has_alpha = false;
    for px in rgba.pixels() {
        rgb.push(px[0]);
        rgb.push(px[1]);
        rgb.push(px[2]);
        alpha.push(px[3]);
        if px[3] < 255 {
            has_alpha = true;
        }
    }
    let rgb_compressed = zlib_compress(&rgb)?;
    let mut img_dict = dictionary! {
        "Type" => "XObject",
        "Subtype" => "Image",
        "Width" => iw as i64,
        "Height" => ih as i64,
        "ColorSpace" => "DeviceRGB",
        "BitsPerComponent" => 8,
        "Filter" => "FlateDecode",
    };
    if has_alpha {
        let alpha_compressed = zlib_compress(&alpha)?;
        let smask_id = doc.add_object(Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => iw as i64,
                "Height" => ih as i64,
                "ColorSpace" => "DeviceGray",
                "BitsPerComponent" => 8,
                "Filter" => "FlateDecode",
            },
            alpha_compressed,
        ));
        img_dict.set("SMask", smask_id);
    }
    Ok(doc.add_object(Stream::new(img_dict, rgb_compressed)))
}

fn strip_data_url_prefix(raw: &str) -> &str {
    match raw.find("base64,") {
        Some(idx) => &raw[idx + 7..],
        None => raw,
    }
}

#[tauri::command]
pub async fn save_pdf_exported_pages(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, PdfState>,
    request: PdfExportPagesRequest,
) -> Result<PdfOperationResult, String> {
    require_main_window(&window)?;
    if request.pages.is_empty() {
        return Err("No rendered pages provided for export.".to_string());
    }
    let cancel_flag = state.register_job(&request.job_id)?;
    let _guard = PdfJobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };
    let job_id = request.job_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let out_dir = validate_path(&request.output_dir)?;
        if !out_dir.exists() {
            fs::create_dir_all(&out_dir)
                .map_err(|e| format!("Could not create output folder: {e}"))?;
        }
        let ext = match request.format.trim().to_ascii_lowercase().as_str() {
            "jpeg" | "jpg" => "jpg",
            "webp" => "webp",
            _ => "png",
        };
        let prefix = sanitize_stem(if request.prefix.trim().is_empty() {
            "page"
        } else {
            &request.prefix
        });
        let total = request.pages.len();
        let mut output_paths = Vec::with_capacity(total);
        let mut total_bytes = 0u64;

        for (idx, item) in request.pages.iter().enumerate() {
            if cancel_flag.load(Ordering::SeqCst) {
                return Ok(PdfOperationResult {
                    output_paths,
                    page_count: idx as u32,
                    input_size_bytes: 0,
                    output_size_bytes: total_bytes,
                    cancelled: true,
                });
            }
            let raw_b64 = strip_data_url_prefix(item.image_base64.trim());
            let bytes = BASE64
                .decode(raw_b64)
                .map_err(|e| format!("Invalid image data for page {}: {e}", item.page_number))?;
            let stem = format!("{prefix}_page_{:03}", item.page_number);
            let mut dest = out_dir.join(format!("{stem}.{ext}"));
            if !request.overwrite && dest.exists() {
                let mut found_slot = false;
                for n in 1..=9999 {
                    let next = out_dir.join(format!("{stem} ({n}).{ext}"));
                    if !next.exists() {
                        dest = next;
                        found_slot = true;
                        break;
                    }
                }
                if !found_slot {
                    return Err(format!(
                        "Could not find an unused filename for {stem}.{ext}; enable Overwrite or choose another folder."
                    ));
                }
            }
            total_bytes += write_bytes_atomic(&dest, &bytes)?;
            output_paths.push(dest.to_string_lossy().to_string());
            let pct = ((idx + 1) as f32 / total as f32) * 100.0;
            emit_progress(
                &app,
                &job_id,
                pct,
                format!("Saved page {}…", item.page_number),
            );
        }

        emit_progress(&app, &job_id, 100.0, "Done");
        Ok(PdfOperationResult {
            page_count: output_paths.len() as u32,
            output_paths,
            input_size_bytes: 0,
            output_size_bytes: total_bytes,
            cancelled: false,
        })
    })
    .await
    .map_err(|_| "PDF export pages task failed.".to_string())?
}

#[tauri::command]
pub async fn save_pdf_extracted_text(
    window: WebviewWindow,
    request: PdfSaveTextRequest,
) -> Result<PdfOperationResult, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let dest = validate_path(&request.output_path)?;
        let out_size = write_bytes_atomic(&dest, request.text.as_bytes())?;
        Ok(PdfOperationResult {
            output_paths: vec![dest.to_string_lossy().to_string()],
            page_count: 0,
            input_size_bytes: 0,
            output_size_bytes: out_size,
            cancelled: false,
        })
    })
    .await
    .map_err(|_| "Failed saving extracted PDF text.".to_string())?
}

fn stamp_pdf_document(
    doc: &mut Document,
    request: &PdfStampRequest,
    cancel_flag: &AtomicBool,
) -> Result<(u32, bool), String> {
    let pages = doc.get_pages();
    let total_pages = pages.len() as u32;
    if total_pages == 0 {
        return Err("PDF has no pages.".to_string());
    }
    let target_pages = parse_page_ranges(&request.page_range, total_pages)?;
    let target_set: HashSet<u32> = target_pages.iter().copied().collect();

    let stamp_xobj = if let Some(ref img_spec) = request.image_stamp {
        let raw_b64 = strip_data_url_prefix(img_spec.image_base64.trim());
        let png_bytes = BASE64
            .decode(raw_b64)
            .map_err(|e| format!("Invalid signature/stamp image data: {e}"))?;
        let xobj_id = embed_png_xobject(doc, &png_bytes)?;
        let gs_id = doc.add_object(dictionary! {
            "Type" => "ExtGState",
            "ca" => img_spec.opacity.clamp(0.05, 1.0),
            "CA" => img_spec.opacity.clamp(0.05, 1.0),
        });
        Some((xobj_id, gs_id, img_spec))
    } else {
        None
    };

    let wm_gs_id = request.text_watermark.as_ref().map(|wm| {
        doc.add_object(dictionary! {
            "Type" => "ExtGState",
            "ca" => wm.opacity.clamp(0.03, 1.0),
            "CA" => wm.opacity.clamp(0.03, 1.0),
        })
    });

    let pn_gs_id = request.page_numbers.as_ref().map(|pn| {
        doc.add_object(dictionary! {
            "Type" => "ExtGState",
            "ca" => pn.opacity.clamp(0.05, 1.0),
            "CA" => pn.opacity.clamp(0.05, 1.0),
        })
    });

    let font_id = if request.text_watermark.is_some() || request.page_numbers.is_some() {
        Some(doc.add_object(dictionary! {
            "Type" => "Font",
            "Subtype" => "Type1",
            "BaseFont" => "Helvetica",
        }))
    } else {
        None
    };

    let mut stamped = 0u32;
    for (&page_num, &page_id) in &pages {
        if cancel_flag.load(Ordering::SeqCst) {
            return Ok((stamped, true));
        }
        if !target_set.contains(&page_num) {
            continue;
        }
        let (x0, y0, pw, ph) = get_page_mediabox(doc, page_id);
        let res_id = ensure_page_resources_dict(doc, page_id);
        let mut ops: Vec<Operation> = Vec::new();

        if let Some((xobj_id, gs_id, img_spec)) = &stamp_xobj {
            if img_spec.page_number == 0 || img_spec.page_number == page_num {
                set_nested_resource(
                    doc,
                    res_id,
                    b"XObject",
                    b"ImLuremoStamp",
                    Object::Reference(*xobj_id),
                );
                set_nested_resource(
                    doc,
                    res_id,
                    b"ExtGState",
                    b"GSLuremoImg",
                    Object::Reference(*gs_id),
                );
                let sw = (img_spec.width_ratio.clamp(0.02, 1.0) * pw) as f32;
                let sh = (img_spec.height_ratio.clamp(0.02, 1.0) * ph) as f32;
                let sx = (x0 + img_spec.x_ratio.clamp(0.0, 1.0) * pw) as f32;
                // Convert top-left normalized Y ratio into PDF bottom-left origin
                let sy = (y0
                    + (1.0
                        - img_spec.y_ratio.clamp(0.0, 1.0)
                        - img_spec.height_ratio.clamp(0.02, 1.0))
                        * ph) as f32;
                ops.push(Operation::new("q", vec![]));
                ops.push(Operation::new("gs", vec!["GSLuremoImg".into()]));
                ops.push(Operation::new(
                    "cm",
                    vec![
                        sw.into(),
                        0.into(),
                        0.into(),
                        sh.into(),
                        sx.into(),
                        sy.into(),
                    ],
                ));
                ops.push(Operation::new("Do", vec!["ImLuremoStamp".into()]));
                ops.push(Operation::new("Q", vec![]));
            }
        }

        if let (Some(ref wm), Some(gs_id), Some(fid)) = (&request.text_watermark, wm_gs_id, font_id)
        {
            let text = wm.text.trim();
            if !text.is_empty() {
                set_nested_resource(
                    doc,
                    res_id,
                    b"Font",
                    b"FLuremoStamp",
                    Object::Reference(fid),
                );
                set_nested_resource(
                    doc,
                    res_id,
                    b"ExtGState",
                    b"GSLuremoWm",
                    Object::Reference(gs_id),
                );
                let (r, g, b) = parse_hex_rgb(&wm.color_hex);
                let size = wm.font_size.clamp(6.0, 180.0);
                let est_w = text.chars().count() as f64 * size * 0.52;
                let rad = wm.angle_deg.to_radians();
                let (cos_a, sin_a) = (rad.cos(), rad.sin());
                let (tx, ty) = match wm.position.as_str() {
                    "header" => (x0 + (pw - est_w).max(16.0) / 2.0, y0 + ph - size - 24.0),
                    "footer" => (x0 + (pw - est_w).max(16.0) / 2.0, y0 + 24.0),
                    _ => {
                        let cx = x0 + pw / 2.0;
                        let cy = y0 + ph / 2.0;
                        (cx - (est_w / 2.0) * cos_a, cy - (est_w / 2.0) * sin_a)
                    }
                };
                let (a, bb, c, d) = if wm.position == "diagonal" {
                    (cos_a as f32, sin_a as f32, (-sin_a) as f32, cos_a as f32)
                } else {
                    (1.0, 0.0, 0.0, 1.0)
                };
                ops.push(Operation::new("q", vec![]));
                ops.push(Operation::new("gs", vec!["GSLuremoWm".into()]));
                ops.push(Operation::new("BT", vec![]));
                ops.push(Operation::new(
                    "Tf",
                    vec!["FLuremoStamp".into(), (size as f32).into()],
                ));
                ops.push(Operation::new("rg", vec![r.into(), g.into(), b.into()]));
                ops.push(Operation::new(
                    "Tm",
                    vec![
                        a.into(),
                        bb.into(),
                        c.into(),
                        d.into(),
                        (tx as f32).into(),
                        (ty as f32).into(),
                    ],
                ));
                ops.push(Operation::new(
                    "Tj",
                    vec![Object::string_literal(escape_pdf_string(text))],
                ));
                ops.push(Operation::new("ET", vec![]));
                ops.push(Operation::new("Q", vec![]));
            }
        }

        if let (Some(ref pn), Some(gs_id), Some(fid)) = (&request.page_numbers, pn_gs_id, font_id) {
            set_nested_resource(
                doc,
                res_id,
                b"Font",
                b"FLuremoStamp",
                Object::Reference(fid),
            );
            set_nested_resource(
                doc,
                res_id,
                b"ExtGState",
                b"GSLuremoPn",
                Object::Reference(gs_id),
            );
            let label = pn
                .format
                .replace("{n}", &page_num.to_string())
                .replace("{total}", &total_pages.to_string());
            let (r, g, b) = parse_hex_rgb(&pn.color_hex);
            let size = pn.font_size.clamp(6.0, 48.0);
            let est_w = label.chars().count() as f64 * size * 0.5;
            let (tx, ty) = match pn.position.as_str() {
                "bottom-right" => (x0 + (pw - est_w - 28.0).max(12.0), y0 + 20.0),
                "top-right" => (x0 + (pw - est_w - 28.0).max(12.0), y0 + ph - size - 20.0),
                _ => (x0 + (pw - est_w).max(12.0) / 2.0, y0 + 20.0),
            };
            ops.push(Operation::new("q", vec![]));
            ops.push(Operation::new("gs", vec!["GSLuremoPn".into()]));
            ops.push(Operation::new("BT", vec![]));
            ops.push(Operation::new(
                "Tf",
                vec!["FLuremoStamp".into(), (size as f32).into()],
            ));
            ops.push(Operation::new("rg", vec![r.into(), g.into(), b.into()]));
            ops.push(Operation::new(
                "Tm",
                vec![
                    1.into(),
                    0.into(),
                    0.into(),
                    1.into(),
                    (tx as f32).into(),
                    (ty as f32).into(),
                ],
            ));
            ops.push(Operation::new(
                "Tj",
                vec![Object::string_literal(escape_pdf_string(&label))],
            ));
            ops.push(Operation::new("ET", vec![]));
            ops.push(Operation::new("Q", vec![]));
        }

        if !ops.is_empty() {
            let content = Content { operations: ops };
            let encoded = content
                .encode()
                .map_err(|e| format!("Failed encoding stamp stream: {e}"))?;
            append_page_content_stream(doc, page_id, encoded);
            stamped += 1;
        }
    }

    Ok((stamped, false))
}

#[tauri::command]
pub async fn stamp_pdf(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, PdfState>,
    request: PdfStampRequest,
) -> Result<PdfOperationResult, String> {
    require_main_window(&window)?;
    let cancel_flag = state.register_job(&request.job_id)?;
    let _guard = PdfJobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };
    let job_id = request.job_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let src = validate_path(&request.path)?;
        let dest = validate_path(&request.output_path)?;
        let in_size = fs::metadata(&src).map(|m| m.len()).unwrap_or(0);
        emit_progress(&app, &job_id, 20.0, "Loading PDF…");
        let mut doc = load_pdf(&src)?;
        emit_progress(&app, &job_id, 55.0, "Applying signature & watermark…");
        let (stamped, cancelled) = stamp_pdf_document(&mut doc, &request, &cancel_flag)?;
        if cancelled {
            return Ok(PdfOperationResult {
                output_paths: Vec::new(),
                page_count: stamped,
                input_size_bytes: in_size,
                output_size_bytes: 0,
                cancelled: true,
            });
        }
        doc.compress();
        let out_size = save_document_atomic(&mut doc, &dest)?;
        emit_progress(&app, &job_id, 100.0, "Done");
        Ok(PdfOperationResult {
            output_paths: vec![dest.to_string_lossy().to_string()],
            page_count: stamped,
            input_size_bytes: in_size,
            output_size_bytes: out_size,
            cancelled: false,
        })
    })
    .await
    .map_err(|_| "PDF stamp task failed.".to_string())?
}

fn is_name_match(obj: &Object, expected: &[u8]) -> bool {
    matches!(obj, Object::Name(n) if n.as_slice() == expected)
}

fn filter_matches(obj: &Object, expected: &[u8]) -> bool {
    match obj {
        Object::Name(n) => n.as_slice() == expected,
        Object::Array(arr) if arr.len() == 1 => is_name_match(&arr[0], expected),
        _ => false,
    }
}

fn resize_rgb_if_needed(
    rgb: &[u8],
    w: u32,
    h: u32,
    max_edge: u32,
) -> Result<(Vec<u8>, u32, u32), String> {
    let largest = w.max(h);
    if largest <= max_edge || max_edge == 0 {
        return Ok((rgb.to_vec(), w, h));
    }
    let scale = max_edge as f64 / largest as f64;
    let nw = ((w as f64 * scale).round() as u32).max(1);
    let nh = ((h as f64 * scale).round() as u32).max(1);
    let src = FirImage::from_vec_u8(w, h, rgb.to_vec(), PixelType::U8x3)
        .map_err(|e| format!("Resize buffer error: {e}"))?;
    let mut dst = FirImage::new(nw, nh, PixelType::U8x3);
    let mut resizer = Resizer::new();
    let opts = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FirFilterType::Lanczos3));
    resizer
        .resize(&src, &mut dst, &opts)
        .map_err(|e| format!("Resize failed: {e}"))?;
    Ok((dst.into_vec(), nw, nh))
}

fn compress_pdf_document(
    doc: &mut Document,
    max_edge: u32,
    quality: u8,
    recompress_images: bool,
    strip_metadata: bool,
    cancel_flag: &AtomicBool,
) -> bool {
    if recompress_images {
        let obj_ids: Vec<ObjectId> = doc.objects.keys().copied().collect();
        for id in obj_ids {
            if cancel_flag.load(Ordering::SeqCst) {
                return true;
            }
            let Some(Object::Stream(stream)) = doc.objects.get(&id) else {
                continue;
            };
            let is_image = stream
                .dict
                .get(b"Subtype")
                .ok()
                .is_some_and(|o| is_name_match(o, b"Image"));
            if !is_image {
                continue;
            }
            if stream.dict.has(b"SMask") || stream.dict.has(b"Mask") {
                continue;
            }
            if matches!(stream.dict.get(b"ImageMask"), Ok(Object::Boolean(true))) {
                continue;
            }
            let bpc = stream
                .dict
                .get(b"BitsPerComponent")
                .ok()
                .and_then(|o| o.as_i64().ok())
                .unwrap_or(8);
            if bpc != 8 {
                continue;
            }
            let w = stream
                .dict
                .get(b"Width")
                .ok()
                .and_then(|o| o.as_i64().ok())
                .unwrap_or(0) as u32;
            let h = stream
                .dict
                .get(b"Height")
                .ok()
                .and_then(|o| o.as_i64().ok())
                .unwrap_or(0) as u32;
            if w == 0 || h == 0 {
                continue;
            }
            let cs = stream.dict.get(b"ColorSpace").ok();
            let is_rgb = cs.is_some_and(|o| is_name_match(o, b"DeviceRGB"));
            let is_gray = cs.is_some_and(|o| is_name_match(o, b"DeviceGray"));
            if !is_rgb && !is_gray {
                continue;
            }

            let filter = stream.dict.get(b"Filter").ok();
            let orig_len = stream.content.len();
            let decoded_rgb: Option<(Vec<u8>, u32, u32)> =
                if filter.is_some_and(|o| filter_matches(o, b"DCTDecode")) {
                    image::load_from_memory_with_format(&stream.content, ImageFormat::Jpeg)
                        .ok()
                        .map(|img| {
                            let (iw, ih) = img.dimensions();
                            (img.to_rgb8().into_raw(), iw, ih)
                        })
                } else {
                    let raw_res = if filter.is_none() {
                        (stream.content.len() <= 64 * 1024 * 1024).then(|| stream.content.clone())
                    } else if filter.is_some_and(|o| filter_matches(o, b"FlateDecode")) {
                        let expected_bytes = (w as u64)
                            .saturating_mul(h as u64)
                            .saturating_mul(if is_rgb { 3 } else { 1 });
                        if expected_bytes > 64 * 1024 * 1024 {
                            None
                        } else {
                            use std::io::Read;
                            let mut decoder =
                                flate2::read::ZlibDecoder::new(stream.content.as_slice());
                            let mut buf = Vec::new();
                            let cap = expected_bytes.saturating_add(1);
                            match decoder.by_ref().take(cap).read_to_end(&mut buf) {
                                Ok(_) if (buf.len() as u64) <= expected_bytes => Some(buf),
                                _ => None,
                            }
                        }
                    } else {
                        None
                    };
                    raw_res.and_then(|raw| {
                        let pixels = (w as usize).saturating_mul(h as usize);
                        if is_rgb && raw.len() == pixels * 3 {
                            Some((raw, w, h))
                        } else if is_gray && raw.len() == pixels {
                            let mut rgb = Vec::with_capacity(pixels * 3);
                            for v in raw {
                                rgb.push(v);
                                rgb.push(v);
                                rgb.push(v);
                            }
                            Some((rgb, w, h))
                        } else {
                            None
                        }
                    })
                };

            let Some((rgb, iw, ih)) = decoded_rgb else {
                continue;
            };
            let Ok((resized_rgb, nw, nh)) = resize_rgb_if_needed(&rgb, iw, ih, max_edge) else {
                continue;
            };
            let mut jpg_buf = Vec::new();
            let mut enc = JpegEncoder::new_with_quality(&mut jpg_buf, quality.clamp(30, 95));
            if enc
                .encode(&resized_rgb, nw, nh, image::ExtendedColorType::Rgb8)
                .is_err()
            {
                continue;
            }
            if jpg_buf.len() < orig_len {
                if let Some(Object::Stream(mut_stream)) = doc.objects.get_mut(&id) {
                    mut_stream.dict.set("Width", nw as i64);
                    mut_stream.dict.set("Height", nh as i64);
                    mut_stream.dict.set("ColorSpace", "DeviceRGB");
                    mut_stream.dict.set("BitsPerComponent", 8);
                    mut_stream.dict.set("Filter", "DCTDecode");
                    mut_stream.dict.remove(b"DecodeParms");
                    mut_stream.dict.set("Length", jpg_buf.len() as i64);
                    mut_stream.content = jpg_buf;
                }
            }
        }
    }

    if strip_metadata {
        if let Some(Object::Reference(info_id)) = doc.trailer.remove(b"Info") {
            doc.objects.remove(&info_id);
        }
        if let Ok(catalog) = doc.catalog_mut() {
            catalog.remove(b"Metadata");
        }
    }

    doc.prune_objects();
    doc.renumber_objects();
    doc.compress();
    false
}

#[tauri::command]
pub async fn compress_pdf_images(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, PdfState>,
    request: PdfCompressRequest,
) -> Result<PdfOperationResult, String> {
    require_main_window(&window)?;
    let cancel_flag = state.register_job(&request.job_id)?;
    let _guard = PdfJobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };
    let job_id = request.job_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let src = validate_path(&request.path)?;
        let dest = validate_path(&request.output_path)?;
        let in_size = fs::metadata(&src).map(|m| m.len()).unwrap_or(0);
        emit_progress(&app, &job_id, 20.0, "Loading PDF…");
        let mut doc = load_pdf(&src)?;
        let page_count = doc.get_pages().len() as u32;

        let (recompress, max_edge, quality) = match request.preset.as_str() {
            "stream" => (false, 0u32, 85u8),
            "light" => (true, 1800, 82),
            "compact" => (true, 960, 60),
            "custom" => (
                true,
                request.max_image_edge.unwrap_or(1350).clamp(320, 4096),
                request.jpeg_quality.unwrap_or(72).clamp(30, 95),
            ),
            _ => (true, 1350, 72),
        };

        emit_progress(&app, &job_id, 55.0, "Compressing images and streams…");
        let cancelled = compress_pdf_document(
            &mut doc,
            max_edge,
            quality,
            recompress,
            request.strip_metadata,
            &cancel_flag,
        );
        if cancelled {
            return Ok(PdfOperationResult {
                output_paths: Vec::new(),
                page_count,
                input_size_bytes: in_size,
                output_size_bytes: 0,
                cancelled: true,
            });
        }
        let out_size = save_document_atomic(&mut doc, &dest)?;
        emit_progress(&app, &job_id, 100.0, "Done");
        Ok(PdfOperationResult {
            output_paths: vec![dest.to_string_lossy().to_string()],
            page_count,
            input_size_bytes: in_size,
            output_size_bytes: out_size,
            cancelled: false,
        })
    })
    .await
    .map_err(|_| "PDF compression task failed.".to_string())?
}

fn ensure_pdf_trailer_id(doc: &mut Document) {
    let has_valid_id = doc
        .trailer
        .get(b"ID")
        .ok()
        .and_then(|o| o.as_array().ok())
        .is_some_and(|arr| arr.len() >= 2);
    if !has_valid_id {
        let id_bytes = uuid::Uuid::new_v4().into_bytes().to_vec();
        doc.trailer.set(
            "ID",
            Object::Array(vec![
                Object::string_literal(id_bytes.clone()),
                Object::string_literal(id_bytes),
            ]),
        );
    }
}

fn encrypt_pdf_document(doc: &mut Document, request: &PdfEncryptRequest) -> Result<(), String> {
    if request.user_password.is_empty() {
        return Err("Enter a password to lock this PDF.".to_string());
    }
    let owner_pw = request
        .owner_password
        .as_deref()
        .filter(|s| !s.is_empty())
        .unwrap_or(&request.user_password);

    let mut perms = Permissions::COPYABLE_FOR_ACCESSIBILITY;
    if request.allow_print {
        perms |= Permissions::PRINTABLE | Permissions::PRINTABLE_IN_HIGH_QUALITY;
    }
    if request.allow_copy {
        perms |= Permissions::COPYABLE;
    }
    if request.allow_modify {
        perms |= Permissions::MODIFIABLE
            | Permissions::ANNOTABLE
            | Permissions::FILLABLE
            | Permissions::ASSEMBLABLE;
    }

    ensure_pdf_trailer_id(doc);

    let state = if request.algorithm == "aes128" {
        let filter: Arc<dyn CryptFilter> = Arc::new(Aes128CryptFilter);
        let mut filters = BTreeMap::new();
        filters.insert(b"StdCF".to_vec(), filter);
        EncryptionState::try_from(EncryptionVersion::V4 {
            document: doc,
            encrypt_metadata: true,
            crypt_filters: filters,
            stream_filter: b"StdCF".to_vec(),
            string_filter: b"StdCF".to_vec(),
            owner_password: owner_pw,
            user_password: &request.user_password,
            permissions: perms,
        })
        .map_err(|e| format!("Failed configuring AES-128 encryption: {e}"))?
    } else {
        use rand::RngCore;
        let mut key = [0u8; 32];
        rand::rngs::OsRng.fill_bytes(&mut key);
        let filter: Arc<dyn CryptFilter> = Arc::new(Aes256CryptFilter);
        let mut filters = BTreeMap::new();
        filters.insert(b"StdCF".to_vec(), filter);
        EncryptionState::try_from(EncryptionVersion::V5 {
            encrypt_metadata: true,
            crypt_filters: filters,
            file_encryption_key: &key,
            stream_filter: b"StdCF".to_vec(),
            string_filter: b"StdCF".to_vec(),
            owner_password: owner_pw,
            user_password: &request.user_password,
            permissions: perms,
        })
        .map_err(|e| format!("Failed configuring AES-256 encryption: {e}"))?
    };

    doc.encrypt(&state)
        .map_err(|e| format!("Failed encrypting PDF: {e}"))
}

#[tauri::command]
pub async fn encrypt_pdf(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, PdfState>,
    request: PdfEncryptRequest,
) -> Result<PdfOperationResult, String> {
    require_main_window(&window)?;
    let _cancel = state.register_job(&request.job_id)?;
    let _guard = PdfJobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };
    let job_id = request.job_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let src = validate_path(&request.path)?;
        let dest = validate_path(&request.output_path)?;
        let in_size = fs::metadata(&src).map(|m| m.len()).unwrap_or(0);
        emit_progress(&app, &job_id, 25.0, "Loading PDF…");
        let mut doc = load_pdf(&src)?;
        let page_count = doc.get_pages().len() as u32;
        emit_progress(&app, &job_id, 65.0, "Encrypting PDF…");
        encrypt_pdf_document(&mut doc, &request)?;
        let out_size = save_document_atomic(&mut doc, &dest)?;
        emit_progress(&app, &job_id, 100.0, "Done");
        Ok(PdfOperationResult {
            output_paths: vec![dest.to_string_lossy().to_string()],
            page_count,
            input_size_bytes: in_size,
            output_size_bytes: out_size,
            cancelled: false,
        })
    })
    .await
    .map_err(|_| "PDF encryption task failed.".to_string())?
}

#[tauri::command]
pub async fn decrypt_pdf(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, PdfState>,
    request: PdfDecryptRequest,
) -> Result<PdfOperationResult, String> {
    require_main_window(&window)?;
    let _cancel = state.register_job(&request.job_id)?;
    let _guard = PdfJobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };
    let job_id = request.job_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let src = validate_path(&request.path)?;
        let dest = validate_path(&request.output_path)?;
        let in_size = fs::metadata(&src).map(|m| m.len()).unwrap_or(0);
        emit_progress(&app, &job_id, 25.0, "Loading encrypted PDF…");
        let mut doc = Document::load_with_password(&src, &request.password)
            .map_err(|_| "Incorrect password or unsupported PDF encryption.".to_string())?;
        if doc.is_encrypted() {
            doc.decrypt(&request.password)
                .map_err(|_| "Incorrect password or unsupported PDF encryption.".to_string())?;
        }
        doc.trailer.remove(b"Encrypt");
        let page_count = doc.get_pages().len() as u32;
        let out_size = save_document_atomic(&mut doc, &dest)?;
        emit_progress(&app, &job_id, 100.0, "Done");
        Ok(PdfOperationResult {
            output_paths: vec![dest.to_string_lossy().to_string()],
            page_count,
            input_size_bytes: in_size,
            output_size_bytes: out_size,
            cancelled: false,
        })
    })
    .await
    .map_err(|_| "PDF unlock task failed.".to_string())?
}

#[tauri::command]
pub async fn read_pdf_for_preview(
    window: WebviewWindow,
    path: String,
) -> Result<tauri::ipc::Response, String> {
    require_main_window(&window)?;
    let valid_path = validate_path(&path)?;
    tauri::async_runtime::spawn_blocking(move || {
        let ext = valid_path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if ext != "pdf" {
            return Err("Only PDF files can be previewed.".to_string());
        }
        let meta = fs::metadata(&valid_path).map_err(|e| format!("Cannot read PDF info: {e}"))?;
        if !meta.is_file() {
            return Err("Selected path is not a regular file.".to_string());
        }
        if meta.len() > MAX_PDF_PREVIEW_BYTES {
            return Err(format!(
                "PDF is too large for thumbnail preview ({:.1} MiB; limit is 40 MiB).",
                meta.len() as f64 / (1024.0 * 1024.0)
            ));
        }
        let bytes = fs::read(&valid_path).map_err(|e| format!("Could not read PDF: {e}"))?;
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|_| "Failed reading PDF preview bytes.".to_string())?
}

#[tauri::command]
pub fn cancel_pdf_job(
    window: WebviewWindow,
    state: State<'_, PdfState>,
    job_id: String,
) -> Result<bool, String> {
    require_main_window(&window)?;
    Ok(state.cancel(&job_id))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn make_test_pdf(dir: &Path, name: &str, pages: usize) -> PathBuf {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let catalog_id = doc.new_object_id();
        let mut kids = Vec::new();
        for _ in 0..pages {
            let content_id = doc.add_object(Stream::new(dictionary! {}, b"q Q".to_vec()));
            let page_id = doc.add_object(dictionary! {
                "Type" => "Page",
                "Parent" => pages_id,
                "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
                "Contents" => content_id,
            });
            kids.push(Object::Reference(page_id));
        }
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => kids,
                "Count" => pages as u32,
            }),
        );
        doc.objects.insert(
            catalog_id,
            Object::Dictionary(dictionary! {
                "Type" => "Catalog",
                "Pages" => pages_id,
            }),
        );
        doc.trailer.set("Root", catalog_id);
        let path = dir.join(name);
        doc.save(&path).unwrap();
        path
    }

    #[test]
    fn parses_page_ranges_correctly() {
        assert_eq!(
            parse_page_ranges("1-3, 5, 7-end", 8).unwrap(),
            vec![1, 2, 3, 5, 7, 8]
        );
        assert_eq!(parse_page_ranges("", 3).unwrap(), vec![1, 2, 3]);
        assert_eq!(parse_page_ranges("3-1", 4).unwrap(), vec![3, 2, 1]);
        assert!(parse_page_ranges("0", 5).is_err());
        assert!(parse_page_ranges("1-9", 5).is_err());
    }

    #[test]
    fn merges_two_pdfs_and_preserves_page_count() {
        let dir = tempdir().unwrap();
        let a = load_pdf(&make_test_pdf(dir.path(), "a.pdf", 2)).unwrap();
        let b = load_pdf(&make_test_pdf(dir.path(), "b.pdf", 3)).unwrap();
        let (mut merged, count) = build_pdf_from_selected_pages(
            &[
                (a, vec![1, 2], Some("A".to_string())),
                (b, vec![1, 3], Some("B".to_string())),
            ],
            true,
        )
        .unwrap();
        assert_eq!(count, 4);
        let out = dir.path().join("merged.pdf");
        let size = save_document_atomic(&mut merged, &out).unwrap();
        assert!(size > 0);
        let reopened = load_pdf(&out).unwrap();
        assert_eq!(reopened.get_pages().len(), 4);
    }

    #[test]
    fn rejects_unc_paths() {
        assert!(validate_path(r"\\server\share\doc.pdf").is_err());
        assert!(validate_path("relative.pdf").is_err());
    }

    #[test]
    fn compresses_embedded_uncompressed_image_pdf() {
        let dir = tempdir().unwrap();
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let catalog_id = doc.new_object_id();
        let w = 240u32;
        let h = 240u32;
        let mut raw = Vec::with_capacity((w * h * 3) as usize);
        for y in 0..h {
            for x in 0..w {
                raw.push((x % 255) as u8);
                raw.push((y % 255) as u8);
                raw.push(((x + y) / 2 % 255) as u8);
            }
        }
        let img_id = doc.add_object(Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => w as i64,
                "Height" => h as i64,
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
            },
            raw,
        ));
        let content = Stream::new(dictionary! {}, b"q 200 0 0 200 20 20 cm /Im0 Do Q".to_vec());
        let content_id = doc.add_object(content);
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            "Resources" => dictionary! { "XObject" => dictionary! { "Im0" => img_id } },
            "Contents" => content_id,
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![Object::Reference(page_id)],
                "Count" => 1,
            }),
        );
        doc.objects.insert(
            catalog_id,
            Object::Dictionary(dictionary! {
                "Type" => "Catalog",
                "Pages" => pages_id,
            }),
        );
        doc.trailer.set("Root", catalog_id);
        let src = dir.path().join("big.pdf");
        let before = save_document_atomic(&mut doc, &src).unwrap();
        let flag = AtomicBool::new(false);
        assert!(!compress_pdf_document(&mut doc, 180, 70, true, true, &flag));
        let out = dir.path().join("small.pdf");
        let after = save_document_atomic(&mut doc, &out).unwrap();
        assert!(after < before, "expected {after} < {before}");
        let reopened = load_pdf(&out).unwrap();
        assert_eq!(reopened.get_pages().len(), 1);
    }

    #[test]
    fn compresses_array_filter_image_pdf() {
        let dir = tempdir().unwrap();
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let catalog_id = doc.new_object_id();
        let w = 160u32;
        let h = 160u32;
        let mut raw = Vec::with_capacity((w * h * 3) as usize);
        for y in 0..h {
            for x in 0..w {
                raw.push(((x * 3) % 255) as u8);
                raw.push(((y * 5) % 255) as u8);
                raw.push(((x ^ y) % 255) as u8);
            }
        }
        let flate = zlib_compress(&raw).unwrap();
        let flate_len = flate.len();
        let img_id = doc.add_object(Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => w as i64,
                "Height" => h as i64,
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
                "Filter" => vec![Object::Name(b"FlateDecode".to_vec())],
            },
            flate,
        ));
        let content_id = doc.add_object(Stream::new(
            dictionary! {},
            b"q 100 0 0 100 0 0 cm /Im0 Do Q".to_vec(),
        ));
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            "Resources" => dictionary! { "XObject" => dictionary! { "Im0" => img_id } },
            "Contents" => content_id,
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![Object::Reference(page_id)],
                "Count" => 1,
            }),
        );
        doc.objects.insert(
            catalog_id,
            Object::Dictionary(dictionary! {
                "Type" => "Catalog",
                "Pages" => pages_id,
            }),
        );
        doc.trailer.set("Root", catalog_id);
        let flag = AtomicBool::new(false);
        assert!(!compress_pdf_document(
            &mut doc, 120, 65, true, false, &flag
        ));
        let Some(Object::Stream(s)) = doc.objects.get(&img_id) else {
            panic!("expected stream object");
        };
        assert!(
            s.content.len() < flate_len,
            "expected {} < {}",
            s.content.len(),
            flate_len
        );
        let out = dir.path().join("arr_filter.pdf");
        save_document_atomic(&mut doc, &out).unwrap();
    }

    #[test]
    fn stamps_pdf_with_watermark_and_page_numbers() {
        let dir = tempdir().unwrap();
        let src = make_test_pdf(dir.path(), "plain.pdf", 2);
        let mut doc = load_pdf(&src).unwrap();
        let req = PdfStampRequest {
            job_id: "t1".into(),
            path: src.to_string_lossy().into(),
            output_path: dir.path().join("stamped.pdf").to_string_lossy().into(),
            page_range: String::new(),
            image_stamp: None,
            text_watermark: Some(PdfTextWatermarkSpec {
                text: "CONFIDENTIAL".into(),
                opacity: 0.25,
                angle_deg: 45.0,
                font_size: 40.0,
                color_hex: "#ef4444".into(),
                position: "diagonal".into(),
            }),
            page_numbers: Some(PdfPageNumbersSpec {
                format: "Page {n} of {total}".into(),
                position: "bottom-center".into(),
                font_size: 10.0,
                opacity: 0.8,
                color_hex: "#334155".into(),
            }),
        };
        let flag = AtomicBool::new(false);
        let (count, cancelled) = stamp_pdf_document(&mut doc, &req, &flag).unwrap();
        assert!(!cancelled);
        assert_eq!(count, 2);
        let out = dir.path().join("stamped.pdf");
        save_document_atomic(&mut doc, &out).unwrap();
        let reopened = load_pdf(&out).unwrap();
        assert_eq!(reopened.get_pages().len(), 2);
    }

    #[test]
    fn encrypts_and_decrypts_pdf_round_trip_aes256() {
        let dir = tempdir().unwrap();
        let src = make_test_pdf(dir.path(), "secret.pdf", 2);
        let mut doc = load_pdf(&src).unwrap();
        let req = PdfEncryptRequest {
            job_id: "e1".into(),
            path: src.to_string_lossy().into(),
            output_path: dir.path().join("locked.pdf").to_string_lossy().into(),
            user_password: "mypassword123".into(),
            owner_password: Some("owner456".into()),
            algorithm: "aes256".into(),
            allow_print: true,
            allow_copy: false,
            allow_modify: false,
        };
        encrypt_pdf_document(&mut doc, &req).unwrap();
        let locked = dir.path().join("locked.pdf");
        save_document_atomic(&mut doc, &locked).unwrap();

        let locked_probe = Document::load(&locked).unwrap();
        assert!(locked_probe.is_encrypted());
        assert!(Document::load_with_password(&locked, "wrong-pw").is_err());

        let mut loaded_locked = Document::load_with_password(&locked, "mypassword123").unwrap();
        if loaded_locked.is_encrypted() {
            loaded_locked.decrypt("mypassword123").unwrap();
        }
        loaded_locked.trailer.remove(b"Encrypt");
        assert!(!loaded_locked.is_encrypted());
        assert_eq!(loaded_locked.get_pages().len(), 2);
    }

    #[test]
    fn get_page_mediabox_terminates_on_cyclic_parent() {
        let mut doc = Document::with_version("1.5");
        let a = doc.new_object_id();
        let b = doc.new_object_id();
        doc.objects.insert(
            a,
            Object::Dictionary(dictionary! { "Parent" => Object::Reference(b) }),
        );
        doc.objects.insert(
            b,
            Object::Dictionary(dictionary! { "Parent" => Object::Reference(a) }),
        );
        assert_eq!(get_page_mediabox(&doc, a), (0.0, 0.0, A4_WIDTH_PT, A4_HEIGHT_PT));
    }
}
