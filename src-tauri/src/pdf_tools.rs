use crate::app_icons::is_unc_or_device_path;
use crate::require_main_window;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::GenericImageView;
use lopdf::content::{Content, Operation};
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
                            error: encrypted.then(|| {
                                "Encrypted/password-protected PDF is not supported yet.".to_string()
                            }),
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
            let (mut part_doc, pcount) =
                build_pdf_from_selected_pages(&[(doc.clone(), pages.clone(), None)], false)?;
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

        // Build base output with cloned objects for each occurrence (allows duplicate pages too!).
        let mut max_id = 1u32;
        let mut out_objects = BTreeMap::new();
        let mut kids_ids: Vec<ObjectId> = Vec::with_capacity(request.pages.len());
        let mut last_box = [0.0, 0.0, A4_WIDTH_PT, A4_HEIGHT_PT];

        // Track which source pages have already used the original cloned object IDs
        let mut used_pages = HashSet::new();
        let mut first_clone = src_doc.clone();
        first_clone.renumber_objects_with(max_id);
        max_id = first_clone.max_id + 1;
        let first_page_map = first_clone.get_pages();
        for (id, obj) in first_clone.objects {
            out_objects.insert(id, obj);
        }

        let mut out = Document::with_version("1.5");
        out.max_id = max_id;
        out.objects = out_objects;
        let pages_id = out.new_object_id();
        let catalog_id = out.new_object_id();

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
                    if !src_pages.contains_key(&pnum) {
                        return Err(format!("Source page {pnum} does not exist."));
                    }
                    let pid = if used_pages.insert(pnum) {
                        *first_page_map.get(&pnum).ok_or("Missing cloned page ID.")?
                    } else {
                        // Duplicate page occurrence: clone an isolated copy of the source doc
                        let mut dup = src_doc.clone();
                        dup.renumber_objects_with(out.max_id + 1);
                        out.max_id = dup.max_id + 1;
                        let dup_pid = *dup
                            .get_pages()
                            .get(&pnum)
                            .ok_or("Missing duplicate page ID.")?;
                        for (id, obj) in dup.objects {
                            out.objects.insert(id, obj);
                        }
                        dup_pid
                    };

                    last_box = page_media_box(&out, pid);
                    let base_rot = get_page_rotation(&out, pid);
                    let next_rot = (base_rot + spec.rotate_deg).rem_euclid(360);
                    if let Ok(dict) = out.get_dictionary_mut(pid) {
                        dict.set("Parent", pages_id);
                        if next_rot != 0 {
                            dict.set("Rotate", next_rot);
                        } else {
                            dict.remove(b"Rotate");
                        }
                    }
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
            let img = image::open(&p).map_err(|e| format!("Failed decoding image: {e}"))?;
            let (iw, ih) = img.dimensions();
            if iw == 0 || ih == 0 {
                return Err("Image has zero dimension.".to_string());
            }

            let image_id = if matches!(ext.as_str(), "jpg" | "jpeg") {
                let raw_jpeg =
                    fs::read(&p).map_err(|e| format!("Failed reading JPEG bytes: {e}"))?;
                doc.add_object(Stream::new(
                    dictionary! {
                        "Type" => "XObject",
                        "Subtype" => "Image",
                        "Width" => iw as i64,
                        "Height" => ih as i64,
                        "ColorSpace" => "DeviceRGB",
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

#[tauri::command]
pub async fn read_pdf_for_preview(window: WebviewWindow, path: String) -> Result<String, String> {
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
        Ok(BASE64.encode(bytes))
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
}
