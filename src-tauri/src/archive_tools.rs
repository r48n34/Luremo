use crate::app_icons::is_unc_or_device_path;
use crate::require_main_window;
use aes_gcm::aead::{Aead, Payload};
use aes_gcm::{Aes256Gcm, KeyInit, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression as GzCompression;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, State, WebviewWindow};
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::{AesMode, CompressionMethod, ZipArchive, ZipWriter};

const ARCHIVE_PROGRESS_EVENT: &str = "archive-job-progress";
const MAX_EXTRACT_BYTES: u64 = 4 * 1024 * 1024 * 1024; // 4 GiB safety cap

const LENC_MAGIC: &[u8; 4] = b"LENC";
const LENC_VERSION: u8 = 1;
const LENC_KDF_MEM_KIB: u32 = 65_536;
const LENC_KDF_TIME: u32 = 3;
const LENC_KDF_PAR: u32 = 1;
const LENC_CHUNK_SIZE: usize = 65_536;
const LENC_HEADER_PREFIX_LEN: usize = 4 + 1 + 4 + 4 + 4 + 16 + 12 + 4; // 49 bytes

#[derive(Default)]
pub struct ArchiveState {
    active_jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl ArchiveState {
    fn register_job(&self, job_id: &str) -> Result<Arc<AtomicBool>, String> {
        let mut map = self
            .active_jobs
            .lock()
            .map_err(|_| "Archive job lock failed.".to_string())?;
        if map.contains_key(job_id) {
            return Err("An archive job with this ID is already running.".to_string());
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

struct ArchiveJobGuard<'a> {
    state: &'a ArchiveState,
    job_id: String,
}

impl Drop for ArchiveJobGuard<'_> {
    fn drop(&mut self) {
        self.state.finish_job(&self.job_id);
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveProgressEvent {
    job_id: String,
    progress: f32,
    message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveEntryInfo {
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
    pub compressed_bytes: u64,
    pub encrypted: bool,
    pub modified: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveInspectResult {
    pub path: String,
    pub name: String,
    pub format: String,
    pub total_files: usize,
    pub total_uncompressed: u64,
    pub total_compressed: u64,
    pub has_encrypted_entries: bool,
    pub entries: Vec<ArchiveEntryInfo>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveExtractRequest {
    pub job_id: String,
    pub path: String,
    pub output_dir: String,
    #[serde(default)]
    pub selected_entries: Option<Vec<String>>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub overwrite: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveCreateRequest {
    pub job_id: String,
    pub inputs: Vec<String>,
    pub output_path: String,
    /// "zip" | "tar.gz"
    pub format: String,
    /// "store" | "fast" | "balanced" | "best"
    #[serde(default = "default_balanced")]
    pub compression_level: String,
    #[serde(default)]
    pub password: Option<String>,
}

fn default_balanced() -> String {
    "balanced".to_string()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveOperationResult {
    pub output_path: String,
    pub item_count: usize,
    pub output_size_bytes: u64,
    pub cancelled: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultFileInfo {
    pub path: String,
    pub name: String,
    pub file_size_bytes: u64,
    pub valid_lenc: bool,
    pub version: u8,
    pub kdf_mem_kib: u32,
    pub kdf_iterations: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultEncryptRequest {
    pub job_id: String,
    pub path: String,
    pub output_path: String,
    pub password: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultDecryptRequest {
    pub job_id: String,
    pub path: String,
    pub output_dir: String,
    pub password: String,
    #[serde(default)]
    pub overwrite: bool,
}

#[derive(Debug, Serialize, Deserialize)]
struct VaultMetaBlock {
    name: String,
    size: u64,
}

fn emit_progress(app: &tauri::AppHandle, job_id: &str, progress: f32, message: impl Into<String>) {
    let _ = app.emit_to(
        "main",
        ARCHIVE_PROGRESS_EVENT,
        ArchiveProgressEvent {
            job_id: job_id.to_string(),
            progress,
            message: message.into(),
        },
    );
}

fn validate_abs_path(raw: &str) -> Result<PathBuf, String> {
    let t = raw.trim();
    if t.is_empty() {
        return Err("Path is empty.".to_string());
    }
    if is_unc_or_device_path(t) {
        return Err("Network/UNC paths are not allowed.".to_string());
    }
    let p = PathBuf::from(t);
    if !p.is_absolute() {
        return Err("Path must be absolute.".to_string());
    }
    Ok(p)
}

/// Strictly rejects Zip-Slip traversal, absolute paths, drive prefixes, and null bytes.
pub(crate) fn sanitize_archive_member_path(raw: &str) -> Result<PathBuf, String> {
    if raw.contains('\0') {
        return Err("Archive entry contains a null byte.".to_string());
    }
    let normalized = raw.replace('\\', "/");
    if normalized.starts_with('/') || normalized.starts_with("//") {
        return Err(format!("Blocked absolute archive path: {raw}"));
    }
    // Reject Windows drive prefixes like C:/...
    let bytes = normalized.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(format!("Blocked drive-prefixed archive path: {raw}"));
    }
    let mut clean = PathBuf::new();
    for comp in Path::new(&normalized).components() {
        match comp {
            Component::Normal(part) => clean.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("Blocked unsafe archive path: {raw}"));
            }
        }
    }
    if clean.as_os_str().is_empty() {
        return Err("Archive entry path is empty.".to_string());
    }
    Ok(clean)
}

fn is_curdir_only_path(raw: &str) -> bool {
    if raw.contains('\0') {
        return false;
    }
    let normalized = raw.replace('\\', "/");
    if normalized.starts_with('/') || normalized.starts_with("//") {
        return false;
    }
    let bytes = normalized.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return false;
    }
    let mut saw_cur = false;
    for comp in Path::new(&normalized).components() {
        match comp {
            Component::CurDir => saw_cur = true,
            _ => return false,
        }
    }
    saw_cur
}

fn ensure_safe_extract_dir(
    out_root_canon: &Path,
    out_dir: &Path,
    target_dir: &Path,
) -> Result<(), String> {
    let rel = target_dir
        .strip_prefix(out_dir)
        .map_err(|_| "Blocked extraction path outside output directory.".to_string())?;
    let mut cur = out_dir.to_path_buf();
    for comp in rel.components() {
        match comp {
            Component::Normal(part) => cur.push(part),
            Component::CurDir => continue,
            _ => return Err("Blocked unsafe extraction directory component.".to_string()),
        }
        match fs::symlink_metadata(&cur) {
            Ok(meta) => {
                if is_symlink_or_reparse(&meta) {
                    return Err(
                        "Blocked extraction through a symlink or junction directory.".to_string(),
                    );
                }
                if !meta.is_dir() {
                    return Err("Extraction target collides with an existing file.".to_string());
                }
                let canon = fs::canonicalize(&cur)
                    .map_err(|e| format!("Could not resolve extraction directory: {e}"))?;
                if !canon.starts_with(out_root_canon) {
                    return Err("Blocked extraction directory escaping output root.".to_string());
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir(&cur).map_err(|err| format!("Could not create dir: {err}"))?;
                let canon = fs::canonicalize(&cur)
                    .map_err(|err| format!("Could not resolve created directory: {err}"))?;
                if !canon.starts_with(out_root_canon) {
                    return Err("Blocked extraction directory escaping output root.".to_string());
                }
            }
            Err(e) => return Err(format!("Could not inspect extraction directory: {e}")),
        }
    }
    Ok(())
}

fn detect_archive_format(path: &Path) -> Result<&'static str, String> {
    let lower = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if lower.ends_with(".tar.gz") || lower.ends_with(".tgz") {
        Ok("tar.gz")
    } else if lower.ends_with(".tar") {
        Ok("tar")
    } else if lower.ends_with(".zip") {
        Ok("zip")
    } else {
        Err("Unsupported archive format. Supported: .zip, .tar, .tar.gz, .tgz".to_string())
    }
}

fn is_symlink_or_reparse(meta: &fs::Metadata) -> bool {
    let is_symlink = meta.file_type().is_symlink();
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        is_symlink || ((meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0)
    }
    #[cfg(not(windows))]
    {
        is_symlink
    }
}

#[tauri::command]
pub async fn inspect_archive(
    window: WebviewWindow,
    path: String,
) -> Result<ArchiveInspectResult, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || inspect_archive_inner(&path))
        .await
        .map_err(|_| "Archive inspect failed.".to_string())?
}

fn inspect_archive_inner(raw_path: &str) -> Result<ArchiveInspectResult, String> {
    let p = validate_abs_path(raw_path)?;
    if !p.is_file() {
        return Err("Archive path is not a regular file.".to_string());
    }
    let fmt = detect_archive_format(&p)?;
    let name = p
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(raw_path)
        .to_string();
    let file_size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);

    let mut entries = Vec::new();
    let mut total_uncompressed = 0u64;
    let mut total_compressed = 0u64;
    let mut total_files = 0usize;
    let mut has_encrypted = false;

    if fmt == "zip" {
        let f = File::open(&p).map_err(|e| format!("Could not open ZIP: {e}"))?;
        let mut archive =
            ZipArchive::new(BufReader::new(f)).map_err(|e| format!("Invalid ZIP archive: {e}"))?;
        for i in 0..archive.len() {
            let entry = archive
                .by_index_raw(i)
                .map_err(|e| format!("Could not read ZIP entry {i}: {e}"))?;
            let is_dir = entry.is_dir();
            let size = entry.size();
            let comp = entry.compressed_size();
            let encrypted = entry.encrypted();
            if encrypted {
                has_encrypted = true;
            }
            if !is_dir {
                total_files += 1;
                total_uncompressed = total_uncompressed.saturating_add(size);
                total_compressed = total_compressed.saturating_add(comp);
            }
            let modified = entry.last_modified().map(|dt| {
                format!(
                    "{:04}-{:02}-{:02} {:02}:{:02}",
                    dt.year(),
                    dt.month(),
                    dt.day(),
                    dt.hour(),
                    dt.minute()
                )
            });
            entries.push(ArchiveEntryInfo {
                path: entry.name().to_string(),
                is_dir,
                size_bytes: size,
                compressed_bytes: comp,
                encrypted,
                modified,
            });
        }
    } else {
        let f = File::open(&p).map_err(|e| format!("Could not open archive: {e}"))?;
        let reader: Box<dyn Read> = if fmt == "tar.gz" {
            Box::new(GzDecoder::new(BufReader::new(f)).take(MAX_EXTRACT_BYTES + 1))
        } else {
            Box::new(BufReader::new(f))
        };
        let mut archive = tar::Archive::new(reader);
        for item in archive
            .entries()
            .map_err(|e| format!("Invalid TAR archive: {e}"))?
        {
            let entry = item.map_err(|e| format!("Failed reading TAR entry: {e}"))?;
            let path_str = entry
                .path()
                .map_err(|_| "Invalid TAR entry path encoding.".to_string())?
                .to_string_lossy()
                .to_string();
            let header = entry.header();
            let is_dir = header.entry_type().is_dir();
            let size = header.size().unwrap_or(0);
            if !is_dir {
                total_files += 1;
                total_uncompressed = total_uncompressed.saturating_add(size);
            }
            entries.push(ArchiveEntryInfo {
                path: path_str,
                is_dir,
                size_bytes: size,
                compressed_bytes: size,
                encrypted: false,
                modified: None,
            });
        }
        total_compressed = file_size;
    }

    Ok(ArchiveInspectResult {
        path: p.to_string_lossy().to_string(),
        name,
        format: fmt.to_string(),
        total_files,
        total_uncompressed,
        total_compressed,
        has_encrypted_entries: has_encrypted,
        entries,
    })
}

fn extract_archive_inner(
    req: &ArchiveExtractRequest,
    cancel_flag: &AtomicBool,
    mut on_progress: impl FnMut(f32, &str),
) -> Result<ArchiveOperationResult, String> {
    let src = validate_abs_path(&req.path)?;
    let out_dir = validate_abs_path(&req.output_dir)?;
    if !out_dir.exists() {
        fs::create_dir_all(&out_dir).map_err(|e| format!("Could not create output folder: {e}"))?;
    }
    let out_root_canon =
        fs::canonicalize(&out_dir).map_err(|e| format!("Could not resolve output folder: {e}"))?;
    let fmt = detect_archive_format(&src)?;
    let selected: Option<HashSet<String>> = req
        .selected_entries
        .as_ref()
        .filter(|v| !v.is_empty())
        .map(|v| v.iter().cloned().collect());

    let mut extracted_count = 0usize;
    let mut total_bytes = 0u64;

    if fmt == "zip" {
        let f = File::open(&src).map_err(|e| format!("Could not open ZIP: {e}"))?;
        let mut archive =
            ZipArchive::new(BufReader::new(f)).map_err(|e| format!("Invalid ZIP archive: {e}"))?;
        let len = archive.len();
        for i in 0..len {
            if cancel_flag.load(Ordering::SeqCst) {
                return Ok(ArchiveOperationResult {
                    output_path: out_dir.to_string_lossy().to_string(),
                    item_count: extracted_count,
                    output_size_bytes: total_bytes,
                    cancelled: true,
                });
            }
            let (entry_name, is_dir, is_encrypted) = {
                let meta = archive
                    .by_index_raw(i)
                    .map_err(|e| format!("ZIP entry error: {e}"))?;
                (meta.name().to_string(), meta.is_dir(), meta.encrypted())
            };
            if let Some(ref set) = selected {
                if !set.contains(&entry_name) {
                    continue;
                }
            }
            if is_dir && is_curdir_only_path(&entry_name) {
                continue;
            }
            let rel = sanitize_archive_member_path(&entry_name)?;
            let dest = out_dir.join(&rel);
            if is_dir {
                ensure_safe_extract_dir(&out_root_canon, &out_dir, &dest)?;
                continue;
            }
            if dest.exists() && !req.overwrite {
                continue;
            }
            if let Some(parent) = dest.parent() {
                ensure_safe_extract_dir(&out_root_canon, &out_dir, parent)?;
            }
            let mut file = if is_encrypted {
                let pw = req
                    .password
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        "This archive is password-protected. Enter the password first.".to_string()
                    })?;
                archive.by_index_decrypt(i, pw.as_bytes()).map_err(|_| {
                    "Incorrect archive password or unsupported encryption.".to_string()
                })?
            } else {
                archive
                    .by_index(i)
                    .map_err(|e| format!("Failed reading ZIP entry: {e}"))?
            };
            let mut tmp = tempfile::NamedTempFile::new_in(dest.parent().unwrap_or(&out_dir))
                .map_err(|e| format!("Could not create temp file: {e}"))?;
            let mut buf = [0u8; 32_768];
            loop {
                if cancel_flag.load(Ordering::SeqCst) {
                    return Ok(ArchiveOperationResult {
                        output_path: out_dir.to_string_lossy().to_string(),
                        item_count: extracted_count,
                        output_size_bytes: total_bytes,
                        cancelled: true,
                    });
                }
                let n = file
                    .read(&mut buf)
                    .map_err(|e| format!("Extraction read error (check password): {e}"))?;
                if n == 0 {
                    break;
                }
                total_bytes = total_bytes.saturating_add(n as u64);
                if total_bytes > MAX_EXTRACT_BYTES {
                    return Err(
                        "Extraction stopped: archive exceeds 4 GiB safety limit.".to_string()
                    );
                }
                tmp.write_all(&buf[..n])
                    .map_err(|e| format!("Extraction write error: {e}"))?;
            }
            let guard = crate::vault_guard::commit();
            guard.ensure_saved(&dest)?;
            tmp.persist(&dest)
                .map_err(|e| format!("Could not save extracted file: {e}"))?;
            drop(guard);
            extracted_count += 1;
            on_progress(((i + 1) as f32 / len.max(1) as f32) * 100.0, &entry_name);
        }
    } else {
        let f = File::open(&src).map_err(|e| format!("Could not open archive: {e}"))?;
        let reader: Box<dyn Read> = if fmt == "tar.gz" {
            Box::new(GzDecoder::new(BufReader::new(f)).take(MAX_EXTRACT_BYTES + 1))
        } else {
            Box::new(BufReader::new(f))
        };
        let archive_file_size = fs::metadata(&src).map(|m| m.len()).unwrap_or(1).max(1);
        let mut last_emit = Instant::now() - Duration::from_secs(1);
        let mut archive = tar::Archive::new(reader);
        for item in archive
            .entries()
            .map_err(|e| format!("Invalid TAR archive: {e}"))?
        {
            if cancel_flag.load(Ordering::SeqCst) {
                return Ok(ArchiveOperationResult {
                    output_path: out_dir.to_string_lossy().to_string(),
                    item_count: extracted_count,
                    output_size_bytes: total_bytes,
                    cancelled: true,
                });
            }
            let mut entry = item.map_err(|e| format!("Failed reading TAR entry: {e}"))?;
            let entry_name = entry
                .path()
                .map_err(|_| "Invalid TAR path encoding.".to_string())?
                .to_string_lossy()
                .to_string();
            if let Some(ref set) = selected {
                if !set.contains(&entry_name) {
                    continue;
                }
            }
            let etype = entry.header().entry_type();
            if etype.is_dir() && is_curdir_only_path(&entry_name) {
                continue;
            }
            let rel = sanitize_archive_member_path(&entry_name)?;
            let dest = out_dir.join(&rel);
            if etype.is_dir() {
                ensure_safe_extract_dir(&out_root_canon, &out_dir, &dest)?;
                continue;
            }
            if !etype.is_file() {
                // Skip symlinks/hardlinks/device nodes safely
                continue;
            }
            if dest.exists() && !req.overwrite {
                continue;
            }
            if let Some(parent) = dest.parent() {
                ensure_safe_extract_dir(&out_root_canon, &out_dir, parent)?;
            }
            let mut tmp = tempfile::NamedTempFile::new_in(dest.parent().unwrap_or(&out_dir))
                .map_err(|e| format!("Could not create temp file: {e}"))?;
            let mut buf = [0u8; 32_768];
            loop {
                if cancel_flag.load(Ordering::SeqCst) {
                    return Ok(ArchiveOperationResult {
                        output_path: out_dir.to_string_lossy().to_string(),
                        item_count: extracted_count,
                        output_size_bytes: total_bytes,
                        cancelled: true,
                    });
                }
                let n = entry
                    .read(&mut buf)
                    .map_err(|e| format!("TAR read error: {e}"))?;
                if n == 0 {
                    break;
                }
                total_bytes = total_bytes.saturating_add(n as u64);
                if total_bytes > MAX_EXTRACT_BYTES {
                    return Err(
                        "Extraction stopped: archive exceeds 4 GiB safety limit.".to_string()
                    );
                }
                tmp.write_all(&buf[..n])
                    .map_err(|e| format!("TAR write error: {e}"))?;
            }
            let guard = crate::vault_guard::commit();
            guard.ensure_saved(&dest)?;
            tmp.persist(&dest)
                .map_err(|e| format!("Could not save extracted file: {e}"))?;
            drop(guard);
            extracted_count += 1;
            if last_emit.elapsed() >= Duration::from_millis(40) {
                let pct = ((total_bytes as f32 / archive_file_size as f32) * 95.0).min(95.0);
                on_progress(pct, &entry_name);
                last_emit = Instant::now();
            }
        }
    }

    on_progress(100.0, "Done");
    Ok(ArchiveOperationResult {
        output_path: out_dir.to_string_lossy().to_string(),
        item_count: extracted_count,
        output_size_bytes: total_bytes,
        cancelled: false,
    })
}

#[tauri::command]
pub async fn extract_archive(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, ArchiveState>,
    request: ArchiveExtractRequest,
) -> Result<ArchiveOperationResult, String> {
    require_main_window(&window)?;
    let cancel_flag = state.register_job(&request.job_id)?;
    let _guard = ArchiveJobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };
    let job_id = request.job_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        extract_archive_inner(&request, &cancel_flag, |pct, msg| {
            emit_progress(&app, &job_id, pct, msg);
        })
    })
    .await
    .map_err(|_| "Archive extraction failed.".to_string())?
}

fn collect_archive_sources(
    inputs: &[String],
    exclude_output: Option<&Path>,
) -> Result<Vec<(PathBuf, String)>, String> {
    let excluded_canon = exclude_output
        .and_then(|p| fs::canonicalize(p).ok())
        .or_else(|| exclude_output.map(Path::to_path_buf));
    let mut files = Vec::new();
    for raw in inputs {
        let p = validate_abs_path(raw)?;
        let meta = fs::symlink_metadata(&p).map_err(|e| format!("Cannot read {raw}: {e}"))?;
        if is_symlink_or_reparse(&meta) {
            continue;
        }
        let base_name = p
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("item")
            .to_string();
        if meta.is_file() {
            if let Some(ref ex) = excluded_canon {
                let cand = fs::canonicalize(&p).unwrap_or_else(|_| p.clone());
                if &cand == ex {
                    continue;
                }
            }
            files.push((p, base_name));
        } else if meta.is_dir() {
            for entry in WalkDir::new(&p).follow_links(false).into_iter().flatten() {
                let Ok(em) = fs::symlink_metadata(entry.path()) else {
                    continue;
                };
                if is_symlink_or_reparse(&em) || !em.is_file() {
                    continue;
                }
                if let Some(ref ex) = excluded_canon {
                    let cand = fs::canonicalize(entry.path())
                        .unwrap_or_else(|_| entry.path().to_path_buf());
                    if &cand == ex {
                        continue;
                    }
                }
                if let Ok(rel) = entry.path().strip_prefix(&p) {
                    let arc_name =
                        format!("{}/{}", base_name, rel.to_string_lossy().replace('\\', "/"));
                    files.push((entry.path().to_path_buf(), arc_name));
                }
            }
        }
    }
    Ok(files)
}

fn create_archive_inner(
    req: &ArchiveCreateRequest,
    cancel_flag: &AtomicBool,
    mut on_progress: impl FnMut(f32, &str),
) -> Result<ArchiveOperationResult, String> {
    let dest = validate_abs_path(&req.output_path)?;
    let parent = dest
        .parent()
        .ok_or("Output path has no parent directory.")?;
    if !parent.exists() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create folder: {e}"))?;
    }
    let sources = collect_archive_sources(&req.inputs, Some(&dest))?;
    if sources.is_empty() {
        return Err("No valid files found to archive.".to_string());
    }

    let tmp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|e| format!("Could not create staging archive: {e}"))?;
    let total = sources.len();
    let mut last_emit = Instant::now() - Duration::from_secs(1);

    if req.format == "tar.gz" {
        if req.password.as_deref().is_some_and(|p| !p.is_empty()) {
            return Err(
                "Password encryption is only supported for ZIP archives. Use File Encryptor (.lenc) to encrypt a TAR.GZ archive."
                    .to_string(),
            );
        }
        let level = match req.compression_level.as_str() {
            "store" => GzCompression::none(),
            "fast" => GzCompression::fast(),
            "best" => GzCompression::best(),
            _ => GzCompression::default(),
        };
        let gz = GzEncoder::new(BufWriter::new(tmp.as_file()), level);
        let mut tar_builder = tar::Builder::new(gz);
        for (idx, (src, name)) in sources.iter().enumerate() {
            if cancel_flag.load(Ordering::SeqCst) {
                return Ok(ArchiveOperationResult {
                    output_path: dest.to_string_lossy().to_string(),
                    item_count: idx,
                    output_size_bytes: 0,
                    cancelled: true,
                });
            }
            tar_builder
                .append_path_with_name(src, name)
                .map_err(|e| format!("TAR append failed ({name}): {e}"))?;
            if idx + 1 == total || last_emit.elapsed() >= Duration::from_millis(40) {
                on_progress(((idx + 1) as f32 / total as f32) * 100.0, name);
                last_emit = Instant::now();
            }
        }
        let gz_inner = tar_builder
            .into_inner()
            .map_err(|e| format!("TAR finalize failed: {e}"))?;
        gz_inner
            .finish()
            .map_err(|e| format!("Gzip finalize failed: {e}"))?;
    } else {
        let (method, level) = match req.compression_level.as_str() {
            "store" => (CompressionMethod::Stored, None),
            "fast" => (CompressionMethod::Deflated, Some(1)),
            "best" => (CompressionMethod::Deflated, Some(9)),
            _ => (CompressionMethod::Deflated, Some(6)),
        };
        let mut writer = ZipWriter::new(BufWriter::new(tmp.as_file()));
        let password = req.password.as_deref().filter(|s| !s.is_empty());

        for (idx, (src, name)) in sources.iter().enumerate() {
            if cancel_flag.load(Ordering::SeqCst) {
                return Ok(ArchiveOperationResult {
                    output_path: dest.to_string_lossy().to_string(),
                    item_count: idx,
                    output_size_bytes: 0,
                    cancelled: true,
                });
            }
            let mut opts = SimpleFileOptions::default()
                .compression_method(method)
                .compression_level(level);
            if let Some(pw) = password {
                opts = opts.with_aes_encryption(AesMode::Aes256, pw);
            }
            writer
                .start_file(name, opts)
                .map_err(|e| format!("ZIP entry start failed: {e}"))?;
            let mut f = File::open(src).map_err(|e| format!("Read failed ({name}): {e}"))?;
            let mut copy_buf = [0u8; 64 * 1024];
            loop {
                if cancel_flag.load(Ordering::SeqCst) {
                    return Ok(ArchiveOperationResult {
                        output_path: dest.to_string_lossy().to_string(),
                        item_count: idx,
                        output_size_bytes: 0,
                        cancelled: true,
                    });
                }
                let n = f
                    .read(&mut copy_buf)
                    .map_err(|e| format!("Read failed ({name}): {e}"))?;
                if n == 0 {
                    break;
                }
                writer
                    .write_all(&copy_buf[..n])
                    .map_err(|e| format!("ZIP write failed: {e}"))?;
            }
            if idx + 1 == total || last_emit.elapsed() >= Duration::from_millis(40) {
                on_progress(((idx + 1) as f32 / total as f32) * 100.0, name);
                last_emit = Instant::now();
            }
        }
        writer
            .finish()
            .map_err(|e| format!("ZIP finalize failed: {e}"))?;
    }

    let persisted = tmp
        .persist(&dest)
        .map_err(|e| format!("Could not finalize archive: {e}"))?;
    let out_size = persisted.metadata().map(|m| m.len()).unwrap_or(0);
    on_progress(100.0, "Done");
    Ok(ArchiveOperationResult {
        output_path: dest.to_string_lossy().to_string(),
        item_count: total,
        output_size_bytes: out_size,
        cancelled: false,
    })
}

#[tauri::command]
pub async fn create_archive(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, ArchiveState>,
    request: ArchiveCreateRequest,
) -> Result<ArchiveOperationResult, String> {
    require_main_window(&window)?;
    if request.inputs.is_empty() {
        return Err("Add at least one file or folder to archive.".to_string());
    }
    let cancel_flag = state.register_job(&request.job_id)?;
    let _guard = ArchiveJobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };
    let job_id = request.job_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        create_archive_inner(&request, &cancel_flag, |pct, msg| {
            emit_progress(&app, &job_id, pct, msg);
        })
    })
    .await
    .map_err(|_| "Archive creation failed.".to_string())?
}

fn derive_lenc_key(
    password: &str,
    salt: &[u8],
    m_kib: u32,
    t: u32,
    p: u32,
) -> Result<[u8; 32], String> {
    let params =
        Params::new(m_kib, t, p, Some(32)).map_err(|e| format!("Invalid KDF parameters: {e}"))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = [0u8; 32];
    argon2
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| format!("Key derivation failed: {e}"))?;
    Ok(key)
}

fn derive_chunk_nonce(base_nonce: &[u8; 12], chunk_idx: u64) -> [u8; 12] {
    let mut nonce = *base_nonce;
    let idx_bytes = chunk_idx.to_be_bytes();
    for i in 0..8 {
        nonce[4 + i] ^= idx_bytes[i];
    }
    nonce
}

fn chunk_aad(chunk_idx: u64, is_final: bool) -> [u8; 9] {
    let mut aad = [0u8; 9];
    aad[..8].copy_from_slice(&chunk_idx.to_be_bytes());
    aad[8] = if is_final { 1 } else { 0 };
    aad
}

fn encrypt_vault_inner(
    src: &Path,
    dest: &Path,
    password: &str,
    cancel_flag: &AtomicBool,
    mut on_progress: impl FnMut(f32, &str),
) -> Result<ArchiveOperationResult, String> {
    if password.is_empty() {
        return Err("Enter an encryption password.".to_string());
    }
    if !src.is_file() {
        return Err("Source path must be a regular file.".to_string());
    }
    let parent = dest
        .parent()
        .ok_or("Output path has no parent directory.")?;
    if !parent.exists() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create folder: {e}"))?;
    }

    let orig_name = src
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file")
        .to_string();
    let orig_size = fs::metadata(src).map(|m| m.len()).unwrap_or(0);

    let mut salt = [0u8; 16];
    let mut base_nonce = [0u8; 12];
    let mut rng = rand::thread_rng();
    rng.fill_bytes(&mut salt);
    rng.fill_bytes(&mut base_nonce);

    on_progress(5.0, "Deriving key with Argon2id…");
    let key = derive_lenc_key(
        password,
        &salt,
        LENC_KDF_MEM_KIB,
        LENC_KDF_TIME,
        LENC_KDF_PAR,
    )?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| "Cipher init failed.".to_string())?;

    let mut header_prefix = Vec::with_capacity(LENC_HEADER_PREFIX_LEN);
    header_prefix.extend_from_slice(LENC_MAGIC);
    header_prefix.push(LENC_VERSION);
    header_prefix.extend_from_slice(&LENC_KDF_MEM_KIB.to_le_bytes());
    header_prefix.extend_from_slice(&LENC_KDF_TIME.to_le_bytes());
    header_prefix.extend_from_slice(&LENC_KDF_PAR.to_le_bytes());
    header_prefix.extend_from_slice(&salt);
    header_prefix.extend_from_slice(&base_nonce);
    header_prefix.extend_from_slice(&(LENC_CHUNK_SIZE as u32).to_le_bytes());

    let meta_json = serde_json::to_vec(&VaultMetaBlock {
        name: orig_name,
        size: orig_size,
    })
    .map_err(|e| format!("Metadata encode failed: {e}"))?;
    let meta_nonce = derive_chunk_nonce(&base_nonce, 0);
    let meta_ct = cipher
        .encrypt(
            Nonce::from_slice(&meta_nonce),
            Payload {
                msg: &meta_json,
                aad: &header_prefix,
            },
        )
        .map_err(|_| "Metadata encryption failed.".to_string())?;
    let meta_len = u16::try_from(meta_ct.len())
        .map_err(|_| "Original filename is too long for .lenc header.".to_string())?;

    let mut tmp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|e| format!("Could not stage encrypted file: {e}"))?;
    let mut writer = BufWriter::new(tmp.as_file_mut());
    writer
        .write_all(&header_prefix)
        .and_then(|_| writer.write_all(&meta_len.to_le_bytes()))
        .and_then(|_| writer.write_all(&meta_ct))
        .map_err(|e| format!("Header write failed: {e}"))?;

    fn read_full_chunk(reader: &mut impl Read, buf: &mut [u8]) -> Result<usize, String> {
        let mut filled = 0usize;
        while filled < buf.len() {
            let n = reader
                .read(&mut buf[filled..])
                .map_err(|e| format!("Read failed: {e}"))?;
            if n == 0 {
                break;
            }
            filled += n;
        }
        Ok(filled)
    }

    let mut reader = BufReader::new(File::open(src).map_err(|e| format!("Open failed: {e}"))?);
    let mut buf = vec![0u8; LENC_CHUNK_SIZE];
    let mut next_buf = vec![0u8; LENC_CHUNK_SIZE];
    let mut cur_len = read_full_chunk(&mut reader, &mut buf)?;
    let mut chunk_idx = 1u64;
    let mut bytes_done = 0u64;
    let mut last_emit = Instant::now();

    loop {
        if cancel_flag.load(Ordering::SeqCst) {
            return Ok(ArchiveOperationResult {
                output_path: dest.to_string_lossy().to_string(),
                item_count: 0,
                output_size_bytes: 0,
                cancelled: true,
            });
        }
        let next_len = read_full_chunk(&mut reader, &mut next_buf)?;
        let is_final = next_len == 0;
        let nonce = derive_chunk_nonce(&base_nonce, chunk_idx);
        let aad = chunk_aad(chunk_idx, is_final);
        let ct = cipher
            .encrypt(
                Nonce::from_slice(&nonce),
                Payload {
                    msg: &buf[..cur_len],
                    aad: &aad,
                },
            )
            .map_err(|_| "Chunk encryption failed.".to_string())?;
        writer
            .write_all(&(ct.len() as u32).to_le_bytes())
            .and_then(|_| writer.write_all(&ct))
            .map_err(|e| format!("Write failed: {e}"))?;

        bytes_done = bytes_done.saturating_add(cur_len as u64);
        if orig_size > 0 && (is_final || last_emit.elapsed() >= Duration::from_millis(40)) {
            let pct = 10.0 + ((bytes_done as f32 / orig_size as f32) * 88.0).min(88.0);
            on_progress(pct, "Encrypting chunks…");
            last_emit = Instant::now();
        }
        if is_final {
            break;
        }
        std::mem::swap(&mut buf, &mut next_buf);
        cur_len = next_len;
        chunk_idx += 1;
    }

    writer.flush().map_err(|e| format!("Flush failed: {e}"))?;
    drop(writer);
    let persisted = tmp
        .persist(dest)
        .map_err(|e| format!("Could not finalize .lenc file: {e}"))?;
    let out_size = persisted.metadata().map(|m| m.len()).unwrap_or(0);
    on_progress(100.0, "Done");
    Ok(ArchiveOperationResult {
        output_path: dest.to_string_lossy().to_string(),
        item_count: 1,
        output_size_bytes: out_size,
        cancelled: false,
    })
}

fn decrypt_vault_inner(
    src: &Path,
    out_dir: &Path,
    password: &str,
    overwrite: bool,
    cancel_flag: &AtomicBool,
    mut on_progress: impl FnMut(f32, &str),
) -> Result<ArchiveOperationResult, String> {
    if password.is_empty() {
        return Err("Enter the decryption password.".to_string());
    }
    if !out_dir.exists() {
        fs::create_dir_all(out_dir).map_err(|e| format!("Could not create output folder: {e}"))?;
    }
    let file_size = fs::metadata(src).map(|m| m.len()).unwrap_or(0);
    let mut reader = BufReader::new(File::open(src).map_err(|e| format!("Open failed: {e}"))?);
    let mut header_prefix = [0u8; LENC_HEADER_PREFIX_LEN];
    reader
        .read_exact(&mut header_prefix)
        .map_err(|_| "Not a valid .lenc encrypted file (truncated header).".to_string())?;
    if &header_prefix[..4] != LENC_MAGIC || header_prefix[4] != LENC_VERSION {
        return Err("Invalid or unsupported .lenc file format.".to_string());
    }
    let kdf_m = u32::from_le_bytes(header_prefix[5..9].try_into().unwrap());
    let kdf_t = u32::from_le_bytes(header_prefix[9..13].try_into().unwrap());
    let kdf_p = u32::from_le_bytes(header_prefix[13..17].try_into().unwrap());
    let mut salt = [0u8; 16];
    salt.copy_from_slice(&header_prefix[17..33]);
    let mut base_nonce = [0u8; 12];
    base_nonce.copy_from_slice(&header_prefix[33..45]);
    let _chunk_size = u32::from_le_bytes(header_prefix[45..49].try_into().unwrap());

    if !(8_192..=524_288).contains(&kdf_m)
        || !(1..=20).contains(&kdf_t)
        || !(1..=16).contains(&kdf_p)
    {
        return Err("Unsupported or unsafe Argon2id parameters in .lenc header.".to_string());
    }

    let mut meta_len_buf = [0u8; 2];
    reader
        .read_exact(&mut meta_len_buf)
        .map_err(|_| "Corrupted .lenc metadata length.".to_string())?;
    let meta_len = u16::from_le_bytes(meta_len_buf) as usize;
    let mut meta_ct = vec![0u8; meta_len];
    reader
        .read_exact(&mut meta_ct)
        .map_err(|_| "Corrupted .lenc metadata block.".to_string())?;

    on_progress(8.0, "Verifying password with Argon2id…");
    let key = derive_lenc_key(password, &salt, kdf_m, kdf_t, kdf_p)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| "Cipher init failed.".to_string())?;
    let meta_nonce = derive_chunk_nonce(&base_nonce, 0);
    let meta_plain = cipher
        .decrypt(
            Nonce::from_slice(&meta_nonce),
            Payload {
                msg: &meta_ct,
                aad: &header_prefix,
            },
        )
        .map_err(|_| "Incorrect password or tampered .lenc header.".to_string())?;
    let meta: VaultMetaBlock = serde_json::from_slice(&meta_plain)
        .map_err(|_| "Invalid .lenc metadata block.".to_string())?;
    let safe_name = sanitize_archive_member_path(&meta.name)?;
    let single_name = match safe_name.file_name() {
        Some(name) if safe_name.components().count() == 1 => name,
        _ => {
            return Err(
                "Encrypted file metadata must contain a single filename without directories."
                    .to_string(),
            )
        }
    };
    let mut dest = out_dir.join(single_name);
    if !overwrite && dest.exists() {
        let stem = dest
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("decrypted");
        let ext = dest.extension().and_then(|s| s.to_str());
        let mut found_slot = false;
        for n in 1..=9999 {
            let candidate = match ext {
                Some(e) => out_dir.join(format!("{stem} ({n}).{e}")),
                None => out_dir.join(format!("{stem} ({n})")),
            };
            if !candidate.exists() {
                dest = candidate;
                found_slot = true;
                break;
            }
        }
        if !found_slot {
            return Err(
                "Could not find an unused output filename; enable Overwrite or choose an empty folder."
                    .to_string(),
            );
        }
    }

    let mut tmp = tempfile::NamedTempFile::new_in(out_dir)
        .map_err(|e| format!("Could not stage decrypted output: {e}"))?;
    let mut writer = BufWriter::new(tmp.as_file_mut());
    let mut chunk_idx = 1u64;
    let mut bytes_read = (LENC_HEADER_PREFIX_LEN + 2 + meta_len) as u64;
    let mut total_decrypted = 0u64;
    let mut saw_final = false;
    let mut last_emit = Instant::now();

    loop {
        if cancel_flag.load(Ordering::SeqCst) {
            return Ok(ArchiveOperationResult {
                output_path: dest.to_string_lossy().to_string(),
                item_count: 0,
                output_size_bytes: 0,
                cancelled: true,
            });
        }
        let mut len_buf = [0u8; 4];
        match reader.read_exact(&mut len_buf) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(format!("Corrupted chunk length: {e}")),
        }
        let ct_len = u32::from_le_bytes(len_buf) as usize;
        if !(16..=LENC_CHUNK_SIZE * 4 + 1024).contains(&ct_len) {
            return Err("Invalid chunk size in .lenc file.".to_string());
        }
        let mut ct = vec![0u8; ct_len];
        reader
            .read_exact(&mut ct)
            .map_err(|_| "Truncated encrypted chunk — file may be damaged.".to_string())?;
        bytes_read = bytes_read.saturating_add(4 + ct_len as u64);

        let is_final = bytes_read >= file_size;
        let nonce = derive_chunk_nonce(&base_nonce, chunk_idx);
        let aad = chunk_aad(chunk_idx, is_final);
        let pt = cipher
            .decrypt(
                Nonce::from_slice(&nonce),
                Payload {
                    msg: &ct,
                    aad: &aad,
                },
            )
            .map_err(|_| {
                "Authentication failed: file was tampered with or truncated.".to_string()
            })?;
        total_decrypted = total_decrypted.saturating_add(pt.len() as u64);
        writer
            .write_all(&pt)
            .map_err(|e| format!("Write failed: {e}"))?;
        if file_size > 0 && (is_final || last_emit.elapsed() >= Duration::from_millis(40)) {
            on_progress(
                10.0 + ((bytes_read as f32 / file_size as f32) * 88.0).min(88.0),
                "Decrypting & verifying chunks…",
            );
            last_emit = Instant::now();
        }
        if is_final {
            let mut trailing = [0u8; 1];
            if reader.read(&mut trailing).unwrap_or(1) != 0 {
                return Err("Encrypted file has unexpected trailing bytes.".to_string());
            }
            saw_final = true;
            break;
        }
        chunk_idx += 1;
    }

    if !saw_final {
        return Err(
            "Encrypted file appears truncated (missing final authenticated chunk).".to_string(),
        );
    }
    if total_decrypted != meta.size {
        return Err("Decrypted size mismatch: file may be incomplete or tampered.".to_string());
    }
    writer.flush().map_err(|e| format!("Flush failed: {e}"))?;
    drop(writer);
    let guard = crate::vault_guard::commit();
    guard.ensure_saved(&dest)?;
    let persisted = tmp
        .persist(&dest)
        .map_err(|e| format!("Could not finalize decrypted file: {e}"))?;
    drop(guard);
    let out_size = persisted.metadata().map(|m| m.len()).unwrap_or(0);
    on_progress(100.0, "Done");
    Ok(ArchiveOperationResult {
        output_path: dest.to_string_lossy().to_string(),
        item_count: 1,
        output_size_bytes: out_size,
        cancelled: false,
    })
}

#[tauri::command]
pub async fn inspect_vault_file(
    window: WebviewWindow,
    path: String,
) -> Result<VaultFileInfo, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let p = validate_abs_path(&path)?;
        let name = p
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(&path)
            .to_string();
        let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
        let mut f = File::open(&p).map_err(|e| format!("Could not open file: {e}"))?;
        let mut prefix = [0u8; LENC_HEADER_PREFIX_LEN];
        let valid = f.read_exact(&mut prefix).is_ok()
            && &prefix[..4] == LENC_MAGIC
            && prefix[4] == LENC_VERSION;
        Ok(VaultFileInfo {
            path: p.to_string_lossy().to_string(),
            name,
            file_size_bytes: size,
            valid_lenc: valid,
            version: if valid { prefix[4] } else { 0 },
            kdf_mem_kib: if valid {
                u32::from_le_bytes(prefix[5..9].try_into().unwrap())
            } else {
                0
            },
            kdf_iterations: if valid {
                u32::from_le_bytes(prefix[9..13].try_into().unwrap())
            } else {
                0
            },
        })
    })
    .await
    .map_err(|_| "Failed inspecting .lenc file.".to_string())?
}

#[tauri::command]
pub async fn encrypt_file_vault(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, ArchiveState>,
    request: VaultEncryptRequest,
) -> Result<ArchiveOperationResult, String> {
    require_main_window(&window)?;
    let cancel_flag = state.register_job(&request.job_id)?;
    let _guard = ArchiveJobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };
    let job_id = request.job_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let src = validate_abs_path(&request.path)?;
        let dest = validate_abs_path(&request.output_path)?;
        encrypt_vault_inner(&src, &dest, &request.password, &cancel_flag, |pct, msg| {
            emit_progress(&app, &job_id, pct, msg);
        })
    })
    .await
    .map_err(|_| "File encryption failed.".to_string())?
}

#[tauri::command]
pub async fn decrypt_file_vault(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, ArchiveState>,
    request: VaultDecryptRequest,
) -> Result<ArchiveOperationResult, String> {
    require_main_window(&window)?;
    let cancel_flag = state.register_job(&request.job_id)?;
    let _guard = ArchiveJobGuard {
        state: &state,
        job_id: request.job_id.clone(),
    };
    let job_id = request.job_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let src = validate_abs_path(&request.path)?;
        let out_dir = validate_abs_path(&request.output_dir)?;
        decrypt_vault_inner(
            &src,
            &out_dir,
            &request.password,
            request.overwrite,
            &cancel_flag,
            |pct, msg| emit_progress(&app, &job_id, pct, msg),
        )
    })
    .await
    .map_err(|_| "File decryption failed.".to_string())?
}

#[tauri::command]
pub fn cancel_archive_job(
    window: WebviewWindow,
    state: State<'_, ArchiveState>,
    job_id: String,
) -> Result<bool, String> {
    require_main_window(&window)?;
    Ok(state.cancel(&job_id))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn blocks_zip_slip_and_unsafe_paths() {
        assert!(sanitize_archive_member_path("../evil.txt").is_err());
        assert!(sanitize_archive_member_path("foo/../../bar").is_err());
        assert!(sanitize_archive_member_path("/etc/passwd").is_err());
        assert!(sanitize_archive_member_path(r"C:\Windows\system32\cmd.exe").is_err());
        assert!(sanitize_archive_member_path(r"\\server\share\x").is_err());
        assert!(sanitize_archive_member_path("bad\0name.txt").is_err());
        assert_eq!(
            sanitize_archive_member_path("docs/sub/file.txt").unwrap(),
            PathBuf::from("docs/sub/file.txt")
        );
    }

    #[test]
    fn zip_create_inspect_selective_extract_round_trip() {
        let dir = tempdir().unwrap();
        let f1 = dir.path().join("alpha.txt");
        let f2 = dir.path().join("beta.txt");
        fs::write(&f1, "hello alpha").unwrap();
        fs::write(&f2, "hello beta").unwrap();
        let zip_path = dir.path().join("bundle.zip");

        let flag = AtomicBool::new(false);
        create_archive_inner(
            &ArchiveCreateRequest {
                job_id: "z1".into(),
                inputs: vec![f1.to_string_lossy().into(), f2.to_string_lossy().into()],
                output_path: zip_path.to_string_lossy().into(),
                format: "zip".into(),
                compression_level: "balanced".into(),
                password: Some("secret123".into()),
            },
            &flag,
            |_, _| {},
        )
        .unwrap();

        let info = inspect_archive_inner(&zip_path.to_string_lossy()).unwrap();
        assert_eq!(info.total_files, 2);
        assert!(info.has_encrypted_entries);

        let out_dir = dir.path().join("out");
        extract_archive_inner(
            &ArchiveExtractRequest {
                job_id: "z2".into(),
                path: zip_path.to_string_lossy().into(),
                output_dir: out_dir.to_string_lossy().into(),
                selected_entries: Some(vec!["beta.txt".into()]),
                password: Some("secret123".into()),
                overwrite: true,
            },
            &flag,
            |_, _| {},
        )
        .unwrap();
        assert!(!out_dir.join("alpha.txt").exists());
        assert_eq!(
            fs::read_to_string(out_dir.join("beta.txt")).unwrap(),
            "hello beta"
        );
    }

    #[test]
    fn tar_gz_round_trip() {
        let dir = tempdir().unwrap();
        let f1 = dir.path().join("notes.md");
        fs::write(&f1, "# Hello TAR.GZ").unwrap();
        let archive_path = dir.path().join("pack.tar.gz");
        let flag = AtomicBool::new(false);
        create_archive_inner(
            &ArchiveCreateRequest {
                job_id: "t1".into(),
                inputs: vec![f1.to_string_lossy().into()],
                output_path: archive_path.to_string_lossy().into(),
                format: "tar.gz".into(),
                compression_level: "fast".into(),
                password: None,
            },
            &flag,
            |_, _| {},
        )
        .unwrap();
        let info = inspect_archive_inner(&archive_path.to_string_lossy()).unwrap();
        assert_eq!(info.format, "tar.gz");
        assert_eq!(info.total_files, 1);

        let out = dir.path().join("tar_out");
        extract_archive_inner(
            &ArchiveExtractRequest {
                job_id: "t2".into(),
                path: archive_path.to_string_lossy().into(),
                output_dir: out.to_string_lossy().into(),
                selected_entries: None,
                password: None,
                overwrite: true,
            },
            &flag,
            |_, _| {},
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(out.join("notes.md")).unwrap(),
            "# Hello TAR.GZ"
        );
    }

    #[test]
    fn lenc_multi_chunk_encrypt_decrypt_and_tamper_detection() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("payload.bin");
        // >150 KiB so multiple 64 KiB chunks are exercised
        let original: Vec<u8> = (0..160_000).map(|i| (i % 251) as u8).collect();
        fs::write(&src, &original).unwrap();
        let enc = dir.path().join("payload.bin.lenc");
        let out_dir = dir.path().join("dec");
        let flag = AtomicBool::new(false);

        encrypt_vault_inner(&src, &enc, "correct-horse-battery", &flag, |_, _| {}).unwrap();

        // Wrong password must fail cleanly
        assert!(
            decrypt_vault_inner(&enc, &out_dir, "wrong-password", true, &flag, |_, _| {}).is_err()
        );

        // Correct password succeeds byte-for-byte
        let res = decrypt_vault_inner(
            &enc,
            &out_dir,
            "correct-horse-battery",
            true,
            &flag,
            |_, _| {},
        )
        .unwrap();
        assert_eq!(fs::read(&res.output_path).unwrap(), original);

        // Flip 1 byte near end of ciphertext — authentication MUST fail
        let mut tampered = fs::read(&enc).unwrap();
        let last = tampered.len() - 3;
        tampered[last] ^= 0xFF;
        let bad_enc = dir.path().join("tampered.lenc");
        fs::write(&bad_enc, &tampered).unwrap();
        let out_bad = dir.path().join("dec_bad");
        assert!(decrypt_vault_inner(
            &bad_enc,
            &out_bad,
            "correct-horse-battery",
            true,
            &flag,
            |_, _| {}
        )
        .is_err());
    }

    #[test]
    fn lenc_empty_and_exact_chunk_boundary_round_trips() {
        let dir = tempdir().unwrap();
        let flag = AtomicBool::new(false);

        for (label, size) in [("empty.bin", 0usize), ("exact.bin", LENC_CHUNK_SIZE)] {
            let src = dir.path().join(label);
            let data: Vec<u8> = (0..size).map(|i| (i % 251) as u8).collect();
            fs::write(&src, &data).unwrap();
            let enc = dir.path().join(format!("{label}.lenc"));
            let out_dir = dir.path().join(format!("dec_{label}"));
            encrypt_vault_inner(&src, &enc, "boundary-pw", &flag, |_, _| {}).unwrap();
            let res =
                decrypt_vault_inner(&enc, &out_dir, "boundary-pw", true, &flag, |_, _| {}).unwrap();
            assert_eq!(fs::read(&res.output_path).unwrap(), data);
        }
    }

    #[test]
    fn extract_tar_allows_curdir_root_entry() {
        let dir = tempdir().unwrap();
        let tar_path = dir.path().join("dot_root.tar");
        {
            let file = File::create(&tar_path).unwrap();
            let mut builder = tar::Builder::new(file);
            let mut root_hdr = tar::Header::new_gnu();
            root_hdr.set_entry_type(tar::EntryType::Directory);
            root_hdr.set_size(0);
            root_hdr.set_mode(0o755);
            root_hdr.set_cksum();
            builder
                .append_data(&mut root_hdr, "./", std::io::empty())
                .unwrap();

            let payload = b"hello tar";
            let mut file_hdr = tar::Header::new_gnu();
            file_hdr.set_size(payload.len() as u64);
            file_hdr.set_mode(0o644);
            file_hdr.set_cksum();
            builder
                .append_data(&mut file_hdr, "./nested/hello.txt", &payload[..])
                .unwrap();
            builder.finish().unwrap();
        }
        let out_dir = dir.path().join("out");
        let flag = AtomicBool::new(false);
        let req = ArchiveExtractRequest {
            job_id: "tar-curdir".into(),
            path: tar_path.to_string_lossy().into_owned(),
            output_dir: out_dir.to_string_lossy().into_owned(),
            selected_entries: None,
            password: None,
            overwrite: true,
        };
        let res = extract_archive_inner(&req, &flag, |_, _| {}).unwrap();
        assert_eq!(res.item_count, 1);
        assert_eq!(
            fs::read(out_dir.join("nested").join("hello.txt")).unwrap(),
            b"hello tar"
        );
    }

    #[test]
    fn create_tar_gz_rejects_password() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("sample.txt");
        fs::write(&src, b"data").unwrap();
        let out = dir.path().join("out.tar.gz");
        let flag = AtomicBool::new(false);
        let req = ArchiveCreateRequest {
            job_id: "tgz-pw".into(),
            inputs: vec![src.to_string_lossy().into_owned()],
            output_path: out.to_string_lossy().into_owned(),
            format: "tar.gz".into(),
            compression_level: "default".into(),
            password: Some("secret".into()),
        };
        let err = create_archive_inner(&req, &flag, |_, _| {}).unwrap_err();
        assert!(err.contains("only supported for ZIP"));
    }

    #[test]
    fn decrypt_vault_rejects_subdirectory_metadata_name() {
        let dir = tempdir().unwrap();
        let enc = dir.path().join("nested.lenc");
        let salt = [1u8; 16];
        let base_nonce = [2u8; 12];
        let key =
            derive_lenc_key("pw", &salt, LENC_KDF_MEM_KIB, LENC_KDF_TIME, LENC_KDF_PAR).unwrap();
        let cipher = Aes256Gcm::new_from_slice(&key).unwrap();
        let mut header_prefix = Vec::with_capacity(LENC_HEADER_PREFIX_LEN);
        header_prefix.extend_from_slice(LENC_MAGIC);
        header_prefix.push(LENC_VERSION);
        header_prefix.extend_from_slice(&LENC_KDF_MEM_KIB.to_le_bytes());
        header_prefix.extend_from_slice(&LENC_KDF_TIME.to_le_bytes());
        header_prefix.extend_from_slice(&LENC_KDF_PAR.to_le_bytes());
        header_prefix.extend_from_slice(&salt);
        header_prefix.extend_from_slice(&base_nonce);
        header_prefix.extend_from_slice(&(LENC_CHUNK_SIZE as u32).to_le_bytes());
        let meta_json = serde_json::to_vec(&VaultMetaBlock {
            name: "sub/file.txt".into(),
            size: 0,
        })
        .unwrap();
        let meta_ct = cipher
            .encrypt(
                Nonce::from_slice(&derive_chunk_nonce(&base_nonce, 0)),
                Payload {
                    msg: &meta_json,
                    aad: &header_prefix,
                },
            )
            .unwrap();
        let mut buf = header_prefix;
        buf.extend_from_slice(&(meta_ct.len() as u16).to_le_bytes());
        buf.extend_from_slice(&meta_ct);
        fs::write(&enc, buf).unwrap();

        let out_dir = dir.path().join("dec_out");
        let flag = AtomicBool::new(false);
        let err = decrypt_vault_inner(&enc, &out_dir, "pw", true, &flag, |_, _| {}).unwrap_err();
        assert!(err.contains("single filename"));
    }
}
