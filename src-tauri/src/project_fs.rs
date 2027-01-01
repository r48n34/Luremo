use crate::models::{
    EnvComparison, EnvKeyDiff, ProjectFileEntry, ProjectFilePreview, ProjectGitBlameLine,
    ProjectGlobalSearchRequest, ProjectGlobalSearchResult, ProjectTextMatch,
};
use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use chrono::DateTime;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use walkdir::WalkDir;

const MAX_DIR_ENTRIES: usize = 1_500;
// Quick Open and the terminal filter only enumerate names. Content search also
// reads files, so keep its separate, smaller I/O budget.
const MAX_INDEX_FILES: usize = 20_000;
const MAX_SEARCH_FILES: usize = 5_000;
pub(crate) const MAX_PREVIEW_BYTES: usize = 512 * 1024;
const MAX_MEDIA_PREVIEW_BYTES: u64 = 25 * 1024 * 1024;
const MAX_INDEX_DEPTH: usize = 16;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectMediaPreview {
    pub rel_path: String,
    pub kind: String,
    pub mime_type: String,
    pub size: u64,
    pub data_base64: String,
}

fn detect_media_kind_and_mime(rel_path: &str) -> Option<(&'static str, &'static str)> {
    let ext = Path::new(rel_path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())?;
    match ext.as_str() {
        "png" => Some(("image", "image/png")),
        "jpg" | "jpeg" => Some(("image", "image/jpeg")),
        "webp" => Some(("image", "image/webp")),
        "gif" => Some(("image", "image/gif")),
        "bmp" => Some(("image", "image/bmp")),
        "ico" => Some(("image", "image/x-icon")),
        "tif" | "tiff" => Some(("image", "image/tiff")),
        "avif" => Some(("image", "image/avif")),
        "svg" => Some(("image", "image/svg+xml")),
        "pdf" => Some(("pdf", "application/pdf")),
        _ => None,
    }
}

fn read_media_preview_inner(root: &str, rel_path: &str) -> Result<ProjectMediaPreview, String> {
    let (_, target, clean_rel) = resolve_contained_path(root, rel_path)?;
    if !target.is_file() {
        return Err(format!("Not a file: {}", clean_rel));
    }
    let Some((kind, mime_type)) = detect_media_kind_and_mime(&clean_rel) else {
        return Err("Unsupported media file type.".to_string());
    };
    let meta = fs::metadata(&target).map_err(|e| format!("Could not read file info: {}", e))?;
    let size = meta.len();
    if size > MAX_MEDIA_PREVIEW_BYTES {
        return Err(format!(
            "File is too large to preview ({:.1} MiB; limit is 25 MiB).",
            size as f64 / (1024.0 * 1024.0)
        ));
    }
    let bytes = fs::read(&target).map_err(|e| format!("Could not read file: {}", e))?;
    Ok(ProjectMediaPreview {
        rel_path: clean_rel,
        kind: kind.to_string(),
        mime_type: mime_type.to_string(),
        size,
        data_base64: BASE64_STANDARD.encode(&bytes),
    })
}
const DEFAULT_TEXT_SEARCH_RESULTS: usize = 300;
const MAX_TEXT_SEARCH_RESULTS: usize = 600;
const DEFAULT_FILE_SEARCH_RESULTS: usize = 100;
const MAX_FILE_SEARCH_RESULTS: usize = 300;
const MAX_SEARCH_LINE_CHARS: usize = 240;

const NOISY_CONTENT_FILES: &[&str] = &[
    "package-lock.json",
    "bun.lock",
    "bun.lockb",
    "yarn.lock",
    "pnpm-lock.yaml",
    "cargo.lock",
    "poetry.lock",
    "uv.lock",
];

fn is_word_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn find_match_in_line(
    line: &str,
    needle: &str,
    match_case: bool,
    whole_word: bool,
) -> Option<(usize, usize)> {
    if needle.is_empty() {
        return None;
    }
    if match_case {
        let mut offset = 0;
        while let Some(pos) = line[offset..].find(needle) {
            let start = offset + pos;
            let end = start + needle.len();
            if !whole_word {
                let col = line[..start].chars().count() + 1;
                return Some((col, needle.chars().count()));
            }
            let left_ok = start == 0 || !is_word_byte(line.as_bytes()[start - 1]);
            let right_ok = end == line.len() || !is_word_byte(line.as_bytes()[end]);
            if left_ok && right_ok {
                let col = line[..start].chars().count() + 1;
                return Some((col, needle.chars().count()));
            }
            offset = end.min(line.len());
            if !line.is_char_boundary(offset) {
                offset = line[offset..]
                    .char_indices()
                    .next()
                    .map(|(i, _)| offset + i)
                    .unwrap_or(line.len());
            }
        }
        None
    } else {
        // Fast ASCII-friendly scan using lowercase copy when needed.
        let lowered = line.to_ascii_lowercase();
        let bytes = lowered.as_bytes();
        let nlen = needle.len();
        let mut offset = 0;
        while let Some(pos) = lowered[offset..].find(needle) {
            let start = offset + pos;
            let end = start + nlen;
            if !whole_word {
                let col = lowered[..start].chars().count() + 1;
                return Some((col, needle.chars().count()));
            }
            let left_ok = start == 0 || !is_word_byte(bytes[start - 1]);
            let right_ok = end == bytes.len() || !is_word_byte(bytes[end]);
            if left_ok && right_ok {
                let col = lowered[..start].chars().count() + 1;
                return Some((col, needle.chars().count()));
            }
            offset = end.min(lowered.len());
            if !lowered.is_char_boundary(offset) {
                offset = lowered[offset..]
                    .char_indices()
                    .next()
                    .map(|(i, _)| offset + i)
                    .unwrap_or(lowered.len());
            }
        }
        None
    }
}

fn parse_glob_patterns(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(|s| s.trim().replace('\\', "/").to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect()
}

fn matches_simple_glob(pattern: &str, rel_lower: &str, name_lower: &str) -> bool {
    if let Some(ext) = pattern.strip_prefix("*.") {
        return name_lower.ends_with(&format!(".{}", ext));
    }
    if pattern.ends_with('/') {
        let prefix = pattern.trim_start_matches('/');
        return rel_lower.starts_with(prefix) || rel_lower.contains(&format!("/{}", prefix));
    }
    if !pattern.contains('*') {
        return rel_lower.contains(pattern);
    }
    // Single/multi '*' wildcard match against rel_lower
    let parts: Vec<&str> = pattern.split('*').collect();
    let mut pos = 0usize;
    for (idx, part) in parts.iter().enumerate() {
        if part.is_empty() {
            continue;
        }
        if idx == 0 && !pattern.starts_with('*') {
            if !rel_lower.starts_with(part) {
                return false;
            }
            pos = part.len();
        } else if idx == parts.len() - 1 && !pattern.ends_with('*') {
            return rel_lower[pos..].ends_with(part);
        } else if let Some(found) = rel_lower[pos..].find(part) {
            pos += found + part.len();
        } else {
            return false;
        }
    }
    true
}

fn should_include_rel(
    rel_path: &str,
    include_patterns: &[String],
    exclude_patterns: &[String],
) -> bool {
    let rel_lower = rel_path.to_ascii_lowercase();
    let name_lower = rel_lower.rsplit('/').next().unwrap_or(&rel_lower);
    if !include_patterns.is_empty()
        && !include_patterns
            .iter()
            .any(|p| matches_simple_glob(p, &rel_lower, name_lower))
    {
        return false;
    }
    if exclude_patterns
        .iter()
        .any(|p| matches_simple_glob(p, &rel_lower, name_lower))
    {
        return false;
    }
    true
}

fn is_noisy_content_file(rel_path: &str) -> bool {
    let name_lower = rel_path
        .rsplit('/')
        .next()
        .unwrap_or(rel_path)
        .to_ascii_lowercase();
    NOISY_CONTENT_FILES.contains(&name_lower.as_str())
        || name_lower.ends_with(".min.js")
        || name_lower.ends_with(".min.css")
}

pub(crate) fn has_git_repo(start_dir: &Path) -> bool {
    let mut cur = Some(start_dir);
    while let Some(dir) = cur {
        if dir.join(".git").exists() {
            return true;
        }
        cur = dir.parent();
    }
    false
}

const IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".svelte-kit",
    ".venv",
    "venv",
    "__pycache__",
    ".cache",
    ".turbo",
    "coverage",
];

fn is_ignored_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    IGNORED_DIRS.contains(&lower.as_str())
}

pub(crate) fn is_reparse_or_symlink(meta: &fs::Metadata) -> bool {
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return true;
        }
    }
    false
}

fn validate_rel_path(rel_path: &str) -> Result<String, String> {
    let normalized = rel_path.replace('\\', "/").trim().to_string();
    let trimmed = normalized.trim_matches('/');
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.contains('\0') {
        return Err("Path contains invalid null byte.".to_string());
    }
    let p = Path::new(trimmed);
    for comp in p.components() {
        match comp {
            Component::Normal(_) | Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err("Path must stay inside the selected project root.".to_string());
            }
        }
    }
    Ok(trimmed.to_string())
}

pub(crate) fn resolve_contained_path(
    root: &str,
    rel_path: &str,
) -> Result<(PathBuf, PathBuf, String), String> {
    let trimmed_root = root.trim();
    if trimmed_root.is_empty() {
        return Err("Project root is empty.".to_string());
    }
    if crate::app_icons::is_unc_or_device_path(trimmed_root) {
        return Err("Network/UNC project roots are not allowed.".to_string());
    }
    let root_path = Path::new(trimmed_root);
    if !root_path.is_absolute() || !root_path.is_dir() {
        return Err("Selected project root folder does not exist.".to_string());
    }
    let clean_rel = validate_rel_path(rel_path)?;
    let root_canon = fs::canonicalize(root_path)
        .map_err(|_| "Selected project root folder could not be resolved.".to_string())?;
    if clean_rel.is_empty() {
        return Ok((root_canon.clone(), root_canon, String::new()));
    }
    let candidate = root_canon.join(&clean_rel);
    if let Ok(sym_meta) = fs::symlink_metadata(&candidate) {
        if is_reparse_or_symlink(&sym_meta) {
            let resolved = fs::canonicalize(&candidate)
                .map_err(|_| "Symlink target could not be resolved.".to_string())?;
            if !resolved.starts_with(&root_canon) {
                return Err("Refusing to follow symlink outside project root.".to_string());
            }
            return Ok((root_canon, resolved, clean_rel));
        }
    }
    let target_canon = fs::canonicalize(&candidate)
        .map_err(|_| format!("File or folder not found: {}", clean_rel))?;
    if !target_canon.starts_with(&root_canon) {
        return Err("Target path escapes the selected project root.".to_string());
    }
    Ok((root_canon, target_canon, clean_rel))
}

pub(crate) fn detect_language(rel_path: &str) -> String {
    let file_name = Path::new(rel_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if file_name == ".env" || file_name.starts_with(".env.") || file_name.ends_with(".env") {
        return "env".to_string();
    }
    if file_name == "dockerfile" || file_name == "makefile" || file_name == "justfile" {
        return "sh".to_string();
    }
    let ext = Path::new(&file_name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    match ext {
        "ts" | "mts" | "cts" => "ts",
        "tsx" => "tsx",
        "js" | "mjs" | "cjs" => "js",
        "jsx" => "jsx",
        "json" | "jsonc" => "json",
        "rs" => "rs",
        "py" | "pyi" => "py",
        "css" | "scss" | "less" => "css",
        "html" | "htm" | "svg" | "xml" => "html",
        "md" | "mdx" => "md",
        "yaml" | "yml" => "yaml",
        "toml" | "ini" | "cfg" => "toml",
        "sh" | "bash" | "zsh" | "ps1" | "bat" | "cmd" => "sh",
        "sql" => "sql",
        "go" => "go",
        "diff" | "patch" => "diff",
        _ => "plain",
    }
    .to_string()
}

fn mask_env_value(value: &str) -> String {
    let len = value.chars().count();
    if len == 0 {
        return String::new();
    }
    "•".repeat(len.clamp(4, 10))
}

fn parse_env_entries(content: &str) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    for raw_line in content.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let body = trimmed.strip_prefix("export ").unwrap_or(trimmed);
        let Some(eq) = body.find('=') else {
            continue;
        };
        let key = body[..eq].trim();
        if key.is_empty() || key.chars().any(|c| c.is_whitespace()) {
            continue;
        }
        let val = body[eq + 1..].trim();
        let unquoted = if val.len() >= 2
            && ((val.starts_with('"') && val.ends_with('"'))
                || (val.starts_with('\'') && val.ends_with('\'')))
        {
            &val[1..val.len() - 1]
        } else {
            val
        };
        map.insert(key.to_string(), unquoted.to_string());
    }
    map
}

fn looks_like_placeholder(value: &str) -> bool {
    let lower = value.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return true;
    }
    let markers = [
        "your_",
        "your-",
        "example",
        "placeholder",
        "changeme",
        "change_me",
        "todo",
        "replace",
        "<",
        "xxx",
        "dummy",
        "test",
    ];
    markers.iter().any(|m| lower.contains(m))
}

fn list_dir_inner(
    root: &str,
    rel_dir: &str,
    include_ignored: bool,
) -> Result<Vec<ProjectFileEntry>, String> {
    let (_root_canon, dir_canon, clean_rel) = resolve_contained_path(root, rel_dir)?;
    if !dir_canon.is_dir() {
        return Err("Target path is not a directory.".to_string());
    }
    let mut entries = Vec::new();
    let rd = fs::read_dir(&dir_canon).map_err(|e| format!("Could not read directory: {}", e))?;
    for item in rd.flatten() {
        if entries.len() >= MAX_DIR_ENTRIES {
            break;
        }
        let name = item.file_name().to_string_lossy().to_string();
        if !include_ignored && is_ignored_name(&name) {
            continue;
        }
        let Ok(meta) = fs::symlink_metadata(item.path()) else {
            continue;
        };
        let is_dir = meta.is_dir();
        if is_dir && !include_ignored && is_ignored_name(&name) {
            continue;
        }
        let rel_path = if clean_rel.is_empty() {
            name.clone()
        } else {
            format!("{}/{}", clean_rel, name)
        };
        let ext = if is_dir {
            String::new()
        } else {
            Path::new(&name)
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase()
        };
        entries.push(ProjectFileEntry {
            name,
            rel_path,
            is_dir,
            size: if is_dir { 0 } else { meta.len() },
            ext,
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir.cmp(&a.is_dir).then_with(|| {
            a.name
                .to_ascii_lowercase()
                .cmp(&b.name.to_ascii_lowercase())
        })
    });
    Ok(entries)
}

fn list_index_inner(root: &str) -> Result<Vec<String>, String> {
    let (root_canon, _, _) = resolve_contained_path(root, "")?;
    let mut files = Vec::new();
    let walker = WalkDir::new(&root_canon)
        .max_depth(MAX_INDEX_DEPTH)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            if entry.file_type().is_dir() {
                let name = entry.file_name().to_string_lossy();
                return !is_ignored_name(&name);
            }
            true
        });
    for entry in walker.flatten() {
        if files.len() >= MAX_INDEX_FILES {
            break;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        if let Ok(rel) = entry.path().strip_prefix(&root_canon) {
            let s = rel.to_string_lossy().replace('\\', "/");
            if !s.is_empty() {
                files.push(s);
            }
        }
    }
    files.sort_by_cached_key(|a| a.to_ascii_lowercase());
    Ok(files)
}

fn decode_truncated_utf8(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(err) => {
            if err.error_len().is_none() {
                // Incomplete multibyte sequence right at the truncation boundary.
                String::from_utf8_lossy(&bytes[..err.valid_up_to()]).into_owned()
            } else {
                String::from_utf8_lossy(bytes).into_owned()
            }
        }
    }
}

fn read_preview_inner(root: &str, rel_path: &str) -> Result<ProjectFilePreview, String> {
    let (_root_canon, target_canon, clean_rel) = resolve_contained_path(root, rel_path)?;
    if clean_rel.is_empty() || !target_canon.is_file() {
        return Err("Target path is not a file.".to_string());
    }
    let meta = fs::metadata(&target_canon).map_err(|e| e.to_string())?;
    let size = meta.len();
    let truncated = size as usize > MAX_PREVIEW_BYTES;
    let mut file = File::open(&target_canon).map_err(|e| e.to_string())?;
    let read_cap = (MAX_PREVIEW_BYTES + 1).min(size as usize);
    let mut buf = vec![0u8; read_cap];
    let n = file.read(&mut buf).map_err(|e| e.to_string())?;
    buf.truncate(n);
    let sniff_len = buf.len().min(8192);
    let is_binary = buf[..sniff_len].contains(&0);
    let language = detect_language(&clean_rel);
    if is_binary {
        return Ok(ProjectFilePreview {
            rel_path: clean_rel,
            content: String::new(),
            size,
            line_count: 0,
            truncated: false,
            is_binary: true,
            language,
        });
    }
    let slice = if buf.len() > MAX_PREVIEW_BYTES {
        &buf[..MAX_PREVIEW_BYTES]
    } else {
        &buf[..]
    };
    let text = if truncated {
        decode_truncated_utf8(slice)
    } else {
        String::from_utf8_lossy(slice).into_owned()
    };
    let line_count = if text.is_empty() {
        0
    } else {
        text.lines().count()
    };
    Ok(ProjectFilePreview {
        rel_path: clean_rel,
        content: text,
        size,
        line_count,
        truncated,
        is_binary: false,
        language,
    })
}

fn read_small_text_optional(root: &str, rel_path: &str) -> Result<Option<String>, String> {
    let trimmed = rel_path.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    match resolve_contained_path(root, trimmed) {
        Ok((_, target, _)) if target.is_file() => {
            let meta = fs::metadata(&target).map_err(|e| e.to_string())?;
            if meta.len() as usize > MAX_PREVIEW_BYTES {
                return Err(format!("{} is too large to inspect.", trimmed));
            }
            let bytes = fs::read(&target).map_err(|e| e.to_string())?;
            Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
        }
        Ok(_) => Ok(None),
        Err(e) if e.contains("not found") => Ok(None),
        Err(e) => Err(e),
    }
}

fn compare_env_inner(
    root: &str,
    env_rel: &str,
    example_rel: &str,
) -> Result<EnvComparison, String> {
    let env_text = read_small_text_optional(root, env_rel)?;
    let example_text = read_small_text_optional(root, example_rel)?;
    let env_map = env_text
        .as_deref()
        .map(parse_env_entries)
        .unwrap_or_default();
    let example_map = example_text
        .as_deref()
        .map(parse_env_entries)
        .unwrap_or_default();

    let mut all_keys = BTreeSet::new();
    all_keys.extend(env_map.keys().cloned());
    all_keys.extend(example_map.keys().cloned());

    let mut keys = Vec::with_capacity(all_keys.len());
    for key in all_keys {
        let env_val = env_map.get(&key);
        let ex_val = example_map.get(&key);
        let in_env = env_val.is_some();
        let in_example = ex_val.is_some();
        let is_empty_in_env = env_val.is_some_and(|v| v.trim().is_empty());
        let masked_value = env_val.map(|v| mask_env_value(v));
        let example_hint = ex_val.and_then(|v| {
            if v.trim().is_empty() {
                None
            } else if looks_like_placeholder(v) {
                Some(v.chars().take(48).collect())
            } else {
                Some(mask_env_value(v))
            }
        });
        keys.push(EnvKeyDiff {
            key,
            in_env,
            in_example,
            is_empty_in_env,
            example_hint,
            masked_value,
        });
    }

    Ok(EnvComparison {
        env_rel: env_rel.trim().to_string(),
        example_rel: example_rel.trim().to_string(),
        env_exists: env_text.is_some(),
        example_exists: example_text.is_some(),
        keys,
    })
}

fn search_text_inner(
    root: &str,
    query: &str,
    match_case: bool,
    max_results: usize,
) -> Result<Vec<ProjectTextMatch>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let (root_canon, _, _) = resolve_contained_path(root, "")?;
    let limit = max_results.clamp(1, MAX_TEXT_SEARCH_RESULTS);
    let needle = if match_case {
        trimmed.to_string()
    } else {
        trimmed.to_ascii_lowercase()
    };

    let mut matches = Vec::new();
    let mut visited_files = 0usize;
    let walker = WalkDir::new(&root_canon)
        .max_depth(MAX_INDEX_DEPTH)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            if entry.file_type().is_dir() {
                let name = entry.file_name().to_string_lossy();
                return !is_ignored_name(&name);
            }
            true
        });

    for entry in walker.flatten() {
        if matches.len() >= limit || visited_files >= MAX_SEARCH_FILES {
            break;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.len() as usize > MAX_PREVIEW_BYTES {
            continue;
        }
        visited_files += 1;
        let Ok(bytes) = fs::read(entry.path()) else {
            continue;
        };
        let sniff_len = bytes.len().min(8192);
        if bytes[..sniff_len].contains(&0) {
            continue;
        }
        let Ok(rel) = entry.path().strip_prefix(&root_canon) else {
            continue;
        };
        let rel_path = rel.to_string_lossy().replace('\\', "/");
        if rel_path.is_empty() {
            continue;
        }
        let text = String::from_utf8_lossy(&bytes);
        for (idx, line) in text.lines().enumerate() {
            let hit = if match_case {
                line.contains(&needle)
            } else {
                line.to_ascii_lowercase().contains(&needle)
            };
            if hit {
                let snippet: String = line.trim().chars().take(MAX_SEARCH_LINE_CHARS).collect();
                matches.push(ProjectTextMatch {
                    rel_path: rel_path.clone(),
                    line: idx + 1,
                    col: 1,
                    match_len: needle.chars().count(),
                    text: snippet,
                });
                if matches.len() >= limit {
                    break;
                }
            }
        }
    }
    Ok(matches)
}

#[cfg(test)]
fn search_global_inner(
    req: &ProjectGlobalSearchRequest,
) -> Result<ProjectGlobalSearchResult, String> {
    search_global(req, || false)
}

fn search_global(
    req: &ProjectGlobalSearchRequest,
    cancelled: impl Fn() -> bool,
) -> Result<ProjectGlobalSearchResult, String> {
    let trimmed = req.query.trim();
    if trimmed.is_empty() {
        return Ok(ProjectGlobalSearchResult {
            file_matches: Vec::new(),
            content_matches: Vec::new(),
            total_files_scanned: 0,
            truncated: false,
        });
    }
    let (root_canon, _, _) = resolve_contained_path(&req.root, "")?;
    let content_limit = req
        .max_results
        .unwrap_or(DEFAULT_TEXT_SEARCH_RESULTS)
        .clamp(1, MAX_TEXT_SEARCH_RESULTS);
    let file_limit = req
        .max_file_results
        .unwrap_or(DEFAULT_FILE_SEARCH_RESULTS)
        .clamp(1, MAX_FILE_SEARCH_RESULTS);
    let include_patterns = parse_glob_patterns(&req.include_pattern);
    let exclude_patterns = parse_glob_patterns(&req.exclude_pattern);
    let needle = if req.match_case {
        trimmed.to_string()
    } else {
        trimmed.to_ascii_lowercase()
    };

    let mut file_matches = Vec::new();
    let mut content_matches = Vec::new();
    let mut total_files_scanned = 0usize;
    let mut truncated = false;

    let walker = WalkDir::new(&root_canon)
        .max_depth(MAX_INDEX_DEPTH)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            if entry.file_type().is_dir() {
                let name = entry.file_name().to_string_lossy();
                if name == ".git" {
                    return false;
                }
                return req.include_ignored || !is_ignored_name(&name);
            }
            true
        });

    for entry in walker.flatten() {
        if cancelled() {
            return Err("Search superseded".into());
        }
        if total_files_scanned >= MAX_SEARCH_FILES {
            truncated = true;
            break;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        let Ok(rel) = entry.path().strip_prefix(&root_canon) else {
            continue;
        };
        let rel_path = rel.to_string_lossy().replace('\\', "/");
        if rel_path.is_empty() {
            continue;
        }
        if !should_include_rel(&rel_path, &include_patterns, &exclude_patterns) {
            continue;
        }
        total_files_scanned += 1;

        // 1. Match file path / name
        let rel_cmp = if req.match_case {
            rel_path.as_str()
        } else {
            ""
        };
        let path_hit = if req.match_case {
            rel_cmp.contains(&needle)
        } else {
            rel_path.to_ascii_lowercase().contains(&needle)
        };
        if path_hit {
            if file_matches.len() < file_limit {
                file_matches.push(rel_path.clone());
            } else {
                truncated = true;
            }
        }

        // 2. Match inside file content
        if content_matches.len() >= content_limit {
            truncated = true;
            continue;
        }
        if !req.include_ignored && include_patterns.is_empty() && is_noisy_content_file(&rel_path) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.len() as usize > MAX_PREVIEW_BYTES {
            continue;
        }
        let Ok(bytes) = fs::read(entry.path()) else {
            continue;
        };
        let sniff_len = bytes.len().min(8192);
        if bytes[..sniff_len].contains(&0) {
            continue;
        }
        let text = String::from_utf8_lossy(&bytes);
        for (idx, line) in text.lines().enumerate() {
            if let Some((col, match_len)) =
                find_match_in_line(line, &needle, req.match_case, req.whole_word)
            {
                let snippet: String = line.trim().chars().take(MAX_SEARCH_LINE_CHARS).collect();
                let trim_delta = line.len().saturating_sub(line.trim_start().len());
                let trimmed_col = col
                    .saturating_sub(line[..trim_delta].chars().count())
                    .max(1);
                content_matches.push(ProjectTextMatch {
                    rel_path: rel_path.clone(),
                    line: idx + 1,
                    col: trimmed_col,
                    match_len,
                    text: snippet,
                });
                if content_matches.len() >= content_limit {
                    truncated = true;
                    break;
                }
            }
        }
    }

    Ok(ProjectGlobalSearchResult {
        file_matches,
        content_matches,
        total_files_scanned,
        truncated,
    })
}

fn parse_git_blame_porcelain(output: &str) -> Option<ProjectGitBlameLine> {
    let mut lines = output.lines();
    let header = lines.next()?;
    let sha_full = header.split_whitespace().next()?;
    if sha_full.len() < 7 || sha_full.chars().all(|c| c == '0') {
        return None;
    }
    let commit_sha = sha_full[..7].to_string();
    let mut author = String::new();
    let mut author_time: Option<i64> = None;
    let mut summary = String::new();

    for line in lines {
        if let Some(rest) = line.strip_prefix("author ") {
            author = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("author-time ") {
            author_time = rest.trim().parse::<i64>().ok();
        } else if let Some(rest) = line.strip_prefix("summary ") {
            summary = rest.trim().to_string();
        } else if line.starts_with('\t') {
            break;
        }
    }

    if author.eq_ignore_ascii_case("Not Committed Yet") || author.is_empty() {
        return None;
    }

    let date = author_time
        .and_then(|secs| DateTime::from_timestamp(secs, 0))
        .map(|dt| dt.format("%b %-d").to_string())
        .unwrap_or_default();

    Some(ProjectGitBlameLine {
        author,
        date,
        summary,
        commit_sha,
    })
}

fn git_blame_line_inner(
    root: &str,
    rel_path: &str,
    line: usize,
) -> Result<Option<ProjectGitBlameLine>, String> {
    if line == 0 {
        return Ok(None);
    }
    let (root_canon, target_canon, clean_rel) = resolve_contained_path(root, rel_path)?;
    if clean_rel.is_empty() || !target_canon.is_file() || !has_git_repo(&root_canon) {
        return Ok(None);
    }

    let range = format!("{},{}", line, line);
    let mut cmd = Command::new("git");
    cmd.args(["blame", "-L", &range, "--porcelain", "--", &clean_rel])
        .current_dir(&root_canon);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let Ok(output) = cmd.output() else {
        return Ok(None);
    };
    if !output.status.success() {
        return Ok(None);
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    Ok(parse_git_blame_porcelain(&stdout))
}

#[tauri::command]
pub async fn list_project_dir(
    window: tauri::WebviewWindow,
    root: String,
    rel_dir: String,
    include_ignored: bool,
) -> Result<Vec<ProjectFileEntry>, String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || list_dir_inner(&root, &rel_dir, include_ignored))
        .await
        .map_err(|_| "Failed reading directory.".to_string())?
}

#[tauri::command]
pub async fn list_project_files_index(
    window: tauri::WebviewWindow,
    root: String,
) -> Result<Vec<String>, String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || list_index_inner(&root))
        .await
        .map_err(|_| "Project file indexing failed.".to_string())?
}

#[tauri::command]
pub async fn read_project_file_preview(
    window: tauri::WebviewWindow,
    root: String,
    rel_path: String,
) -> Result<ProjectFilePreview, String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || read_preview_inner(&root, &rel_path))
        .await
        .map_err(|_| "Failed reading file preview.".to_string())?
}

#[tauri::command]
pub async fn read_project_media_preview(
    window: tauri::WebviewWindow,
    root: String,
    rel_path: String,
) -> Result<ProjectMediaPreview, String> {
    crate::require_media_preview_access(&window, &root, &rel_path)?;
    tauri::async_runtime::spawn_blocking(move || read_media_preview_inner(&root, &rel_path))
        .await
        .map_err(|_| "Media preview task failed.".to_string())?
}

pub(crate) fn strip_windows_extended_prefix(path: &Path) -> String {
    let s = path.to_string_lossy().into_owned();
    #[cfg(windows)]
    {
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            format!(r"\\{rest}")
        } else {
            s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
        }
    }
    #[cfg(not(windows))]
    {
        s
    }
}

#[cfg(windows)]
fn move_to_trash_win(target: &str) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::UI::Shell::{
        SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE,
        SHFILEOPSTRUCTW,
    };

    // SHFileOperationW requires a double-null-terminated UTF-16 string.
    let wide: Vec<u16> = OsStr::new(target)
        .encode_wide()
        .chain([0u16, 0u16])
        .collect();
    let mut op = SHFILEOPSTRUCTW {
        wFunc: FO_DELETE,
        pFrom: PCWSTR(wide.as_ptr()),
        fFlags: (FOF_ALLOWUNDO.0 | FOF_NOCONFIRMATION.0 | FOF_NOERRORUI.0 | FOF_SILENT.0) as u16,
        ..Default::default()
    };
    let rc = unsafe { SHFileOperationW(&mut op) };
    if rc != 0 || op.fAnyOperationsAborted.as_bool() {
        return Err(format!("Could not move item to Recycle Bin (code {rc})."));
    }
    Ok(())
}

fn validate_deletable_target(root: &str, rel_path: &str) -> Result<(PathBuf, String), String> {
    let trimmed_root = root.trim();
    if trimmed_root.is_empty() {
        return Err("Project root is empty.".to_string());
    }
    if crate::app_icons::is_unc_or_device_path(trimmed_root) {
        return Err("Network/UNC project roots are not allowed.".to_string());
    }
    let root_path = Path::new(trimmed_root);
    if !root_path.is_absolute() || !root_path.is_dir() {
        return Err("Selected project root folder does not exist.".to_string());
    }
    let clean_rel = validate_rel_path(rel_path)?;
    if clean_rel.is_empty() {
        return Err("Cannot delete the project root folder.".to_string());
    }
    let root_canon = fs::canonicalize(root_path)
        .map_err(|_| "Selected project root folder could not be resolved.".to_string())?;
    let candidate = root_canon.join(&clean_rel);
    let sym_meta = fs::symlink_metadata(&candidate)
        .map_err(|_| format!("Item does not exist: {clean_rel}"))?;
    if is_reparse_or_symlink(&sym_meta) {
        // Delete the symlink itself rather than resolving and deleting its target.
        let parent = candidate
            .parent()
            .ok_or_else(|| "Cannot delete the project root folder.".to_string())?;
        let parent_canon = fs::canonicalize(parent)
            .map_err(|_| "Parent directory could not be resolved.".to_string())?;
        if !parent_canon.starts_with(&root_canon) {
            return Err("Refusing to delete a path outside the project root.".to_string());
        }
        return Ok((candidate, clean_rel));
    }
    let target = fs::canonicalize(&candidate)
        .map_err(|_| format!("Item does not exist: {clean_rel}"))?;
    if target == root_canon {
        return Err("Cannot delete the project root folder.".to_string());
    }
    if !target.starts_with(&root_canon) {
        return Err("Refusing to delete a path outside the project root.".to_string());
    }
    Ok((target, clean_rel))
}

pub(crate) fn trash_or_remove_path(target: &Path) -> Result<(), String> {
    if let Ok(meta) = fs::symlink_metadata(target) {
        if is_reparse_or_symlink(&meta) {
            return if meta.is_dir() {
                fs::remove_dir(target)
                    .or_else(|_| fs::remove_file(target))
                    .map_err(|e| format!("Failed to delete symlink: {e}"))
            } else {
                fs::remove_file(target).map_err(|e| format!("Failed to delete symlink: {e}"))
            };
        }
    }
    #[cfg(windows)]
    {
        let display_target = strip_windows_extended_prefix(target);
        move_to_trash_win(&display_target)
    }
    #[cfg(not(windows))]
    {
        let meta = fs::symlink_metadata(target)
            .map_err(|e| format!("Failed to inspect item before deleting: {e}"))?;
        if meta.is_dir() {
            fs::remove_dir_all(target).map_err(|e| format!("Failed to delete folder: {e}"))
        } else {
            fs::remove_file(target).map_err(|e| format!("Failed to delete file: {e}"))
        }
    }
}

fn delete_project_entry_inner(root: &str, rel_path: &str) -> Result<(), String> {
    let (target, _clean_rel) = validate_deletable_target(root, rel_path)?;
    {
        let guard = crate::vault_guard::commit();
        guard.ensure_saved(&target)?;
    }
    trash_or_remove_path(&target)
}

#[tauri::command]
pub fn reveal_project_entry_in_os(
    window: tauri::WebviewWindow,
    root: String,
    rel_path: String,
) -> Result<(), String> {
    crate::require_project_root_access(&window, &root)?;
    let (_, target, _) = resolve_contained_path(&root, &rel_path)?;
    let display_target = strip_windows_extended_prefix(&target);
    crate::os_nav::reveal_in_explorer(&display_target)
}

#[tauri::command]
pub async fn delete_project_entry(
    window: tauri::WebviewWindow,
    root: String,
    rel_path: String,
) -> Result<(), String> {
    crate::require_project_root_access(&window, &root)?;
    crate::editor::ensure_deletable(&window, &validate_deletable_target(&root, &rel_path)?.0)?;
    tauri::async_runtime::spawn_blocking(move || delete_project_entry_inner(&root, &rel_path))
        .await
        .map_err(|_| "Delete task failed.".to_string())?
}

#[tauri::command]
pub async fn compare_env_files(
    window: tauri::WebviewWindow,
    root: String,
    env_rel: String,
    example_rel: String,
) -> Result<EnvComparison, String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || compare_env_inner(&root, &env_rel, &example_rel))
        .await
        .map_err(|_| "Failed comparing env files.".to_string())?
}

#[tauri::command]
pub async fn search_project_text(
    window: tauri::WebviewWindow,
    root: String,
    query: String,
    match_case: Option<bool>,
    max_results: Option<usize>,
) -> Result<Vec<ProjectTextMatch>, String> {
    crate::require_project_root_access(&window, &root)?;
    let case_sensitive = match_case.unwrap_or(false);
    let limit = max_results.unwrap_or(DEFAULT_TEXT_SEARCH_RESULTS);
    tauri::async_runtime::spawn_blocking(move || {
        search_text_inner(&root, &query, case_sensitive, limit)
    })
    .await
    .map_err(|_| "Project text search failed.".to_string())?
}

// Searches belong to a window. Replacing its ticket never cancels a sibling editor.
#[derive(Default)]
pub struct Searches(Mutex<BTreeMap<String, Arc<AtomicBool>>>);

impl Searches {
    fn start(&self, window: &str) -> Arc<AtomicBool> {
        let ticket = Arc::new(AtomicBool::new(false));
        if let Some(old) = self
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(window.to_owned(), ticket.clone())
        {
            old.store(true, Ordering::Relaxed);
        }
        ticket
    }
    pub fn cancel(&self, window: &str) {
        if let Some(old) = self.0.lock().unwrap_or_else(|e| e.into_inner()).remove(window) {
            old.store(true, Ordering::Relaxed);
        }
    }
}

#[tauri::command]
pub fn cancel_project_search(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Searches>,
) -> Result<(), String> {
    crate::require_main_or_editor_window(&window)?;
    state.cancel(window.label());
    Ok(())
}

#[tauri::command]
pub async fn search_project_global(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Searches>,
    request: ProjectGlobalSearchRequest,
) -> Result<ProjectGlobalSearchResult, String> {
    crate::require_project_root_access(&window, &request.root)?;
    let ticket = state.start(window.label());
    tauri::async_runtime::spawn_blocking(move || {
        search_global(&request, || ticket.load(Ordering::Relaxed))
    })
    .await
    .map_err(|_| "Global project search failed.".to_string())?
}

#[tauri::command]
pub async fn get_project_git_blame_line(
    window: tauri::WebviewWindow,
    root: String,
    rel_path: String,
    line: usize,
) -> Result<Option<ProjectGitBlameLine>, String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || git_blame_line_inner(&root, &rel_path, line))
        .await
        .map_err(|_| "Git blame lookup failed.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_traversal_and_unc_paths() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().to_string();
        assert!(resolve_contained_path(&root, "../secret.txt").is_err());
        assert!(resolve_contained_path(&root, "a/../../secret.txt").is_err());
        assert!(resolve_contained_path(r"\\server\share\repo", "a.txt").is_err());
    }

    #[test]
    fn detects_binary_and_truncates_large_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().to_string();
        fs::write(dir.path().join("bin.dat"), b"abc\0def").unwrap();
        let bin = read_preview_inner(&root, "bin.dat").unwrap();
        assert!(bin.is_binary);
        assert!(bin.content.is_empty());

        let big = "x".repeat(MAX_PREVIEW_BYTES + 128);
        fs::write(dir.path().join("big.ts"), big).unwrap();
        let preview = read_preview_inner(&root, "big.ts").unwrap();
        assert!(preview.truncated);
        assert!(!preview.is_binary);
        assert_eq!(preview.language, "ts");
        assert_eq!(preview.content.len(), MAX_PREVIEW_BYTES);
    }

    #[test]
    fn compares_env_files_and_masks_values() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().to_string();
        fs::write(
            dir.path().join(".env"),
            "API_KEY=super-secret-value\nEMPTY_VAR=\nEXTRA_ONLY=12345\n",
        )
        .unwrap();
        fs::write(
            dir.path().join(".env.example"),
            "API_KEY=your_api_key_here\nMISSING_IN_ENV=placeholder\nEMPTY_VAR=\n",
        )
        .unwrap();

        let cmp = compare_env_inner(&root, ".env", ".env.example").unwrap();
        assert!(cmp.env_exists && cmp.example_exists);

        let api = cmp.keys.iter().find(|k| k.key == "API_KEY").unwrap();
        assert!(api.in_env && api.in_example && !api.is_empty_in_env);
        assert!(!api.masked_value.as_deref().unwrap().contains("secret"));
        assert_eq!(api.example_hint.as_deref(), Some("your_api_key_here"));

        let missing = cmp.keys.iter().find(|k| k.key == "MISSING_IN_ENV").unwrap();
        assert!(!missing.in_env && missing.in_example);

        let extra = cmp.keys.iter().find(|k| k.key == "EXTRA_ONLY").unwrap();
        assert!(extra.in_env && !extra.in_example);

        let empty = cmp.keys.iter().find(|k| k.key == "EMPTY_VAR").unwrap();
        assert!(empty.is_empty_in_env);
    }

    #[test]
    fn list_dir_skips_ignored_by_default() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().to_string();
        fs::create_dir_all(dir.path().join("node_modules")).unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::write(dir.path().join("README.md"), "# Hi").unwrap();

        let visible = list_dir_inner(&root, "", false).unwrap();
        assert!(!visible.iter().any(|e| e.name == "node_modules"));
        assert!(visible.iter().any(|e| e.name == "src" && e.is_dir));
        assert!(visible.iter().any(|e| e.name == "README.md" && !e.is_dir));

        let all = list_dir_inner(&root, "", true).unwrap();
        assert!(all.iter().any(|e| e.name == "node_modules"));
    }

    #[test]
    fn decode_truncated_utf8_drops_split_trailing_char() {
        let s = "abc🚀"; // 🚀 is 4 bytes
        let cut = &s.as_bytes()[..5]; // "abc" + first 2 bytes of 🚀
        assert_eq!(decode_truncated_utf8(cut), "abc");
    }

    #[test]
    fn search_text_skips_ignored_and_binary() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().to_string();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::create_dir_all(dir.path().join("node_modules/pkg")).unwrap();
        fs::write(
            dir.path().join("src/main.rs"),
            "fn main() {\n    println!(\"needle\");\n}\n",
        )
        .unwrap();
        fs::write(dir.path().join("node_modules/pkg/index.js"), "needle").unwrap();
        fs::write(dir.path().join("bin.dat"), b"needle\0bytes").unwrap();

        let hits = search_text_inner(&root, "NEEDLE", false, 50).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].rel_path, "src/main.rs");
        assert_eq!(hits[0].line, 2);

        let case_hits = search_text_inner(&root, "NEEDLE", true, 50).unwrap();
        assert!(case_hits.is_empty());
    }

    #[test]
    fn parses_git_blame_porcelain_output() {
        let sample = "\
84c9b7442e1234567890abcdef1234567890abcdef 19 19 1
author tlit-hku
author-mail <dev@example.com>
author-time 1768262400
author-tz +0000
summary Initial commit
filename push.bash
\t# Add tags
";
        let blame = parse_git_blame_porcelain(sample).expect("should parse blame");
        assert_eq!(blame.commit_sha, "84c9b74");
        assert_eq!(blame.author, "tlit-hku");
        assert_eq!(blame.summary, "Initial commit");
        assert_eq!(blame.date, "Jan 13");

        let uncommitted = "\
0000000000000000000000000000000000000000 1 1 1
author Not Committed Yet
\tlocal line
";
        assert!(parse_git_blame_porcelain(uncommitted).is_none());
    }

    #[test]
    fn global_search_matches_files_and_content_with_filters() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().to_string();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::write(
            dir.path().join("src/widgetHelper.ts"),
            "export const widget = 1;\nexport const widgets = 2;\n",
        )
        .unwrap();
        fs::write(dir.path().join("src/notes.md"), "About widgetHelper docs").unwrap();
        fs::write(dir.path().join("package-lock.json"), "{\"widget\": true}").unwrap();
        fs::write(dir.path().join("bin.dat"), b"widget\0binary").unwrap();

        let res = search_global_inner(&ProjectGlobalSearchRequest {
            root: root.clone(),
            query: "widget".into(),
            match_case: false,
            whole_word: true,
            include_ignored: false,
            include_pattern: String::new(),
            exclude_pattern: String::new(),
            max_results: Some(50),
            max_file_results: Some(50),
        })
        .unwrap();

        assert_eq!(res.file_matches, vec!["src/widgetHelper.ts"]);
        // Whole word matches `widget`, skips `widgets` and `widgetHelper`, skips lockfile & binary.
        assert_eq!(res.content_matches.len(), 1);
        assert_eq!(res.content_matches[0].rel_path, "src/widgetHelper.ts");
        assert_eq!(res.content_matches[0].line, 1);
        assert!(!res.truncated);

        // Include filter restricts to *.md
        let md_only = search_global_inner(&ProjectGlobalSearchRequest {
            root,
            query: "widgetHelper".into(),
            match_case: true,
            whole_word: false,
            include_ignored: false,
            include_pattern: "*.md".into(),
            exclude_pattern: String::new(),
            max_results: Some(50),
            max_file_results: Some(50),
        })
        .unwrap();
        assert!(md_only.file_matches.is_empty());
        assert_eq!(md_only.content_matches.len(), 1);
        assert_eq!(md_only.content_matches[0].rel_path, "src/notes.md");
    }

    #[test]
    fn reads_image_and_pdf_media_previews_and_rejects_invalid() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().to_string();

        let png_bytes = b"\x89PNG\r\n\x1a\nfake";
        fs::write(dir.path().join("logo.png"), png_bytes).unwrap();
        let png = read_media_preview_inner(&root, "logo.png").unwrap();
        assert_eq!(png.kind, "image");
        assert_eq!(png.mime_type, "image/png");
        assert_eq!(png.size, png_bytes.len() as u64);
        assert_eq!(png.data_base64, BASE64_STANDARD.encode(png_bytes));

        let svg_bytes = br#"<svg xmlns="http://www.w3.org/2000/svg"></svg>"#;
        fs::write(dir.path().join("icon.svg"), svg_bytes).unwrap();
        let svg = read_media_preview_inner(&root, "icon.svg").unwrap();
        assert_eq!(svg.kind, "image");
        assert_eq!(svg.mime_type, "image/svg+xml");

        let pdf_bytes = b"%PDF-1.7\n";
        fs::write(dir.path().join("doc.PDF"), pdf_bytes).unwrap();
        let pdf = read_media_preview_inner(&root, "doc.PDF").unwrap();
        assert_eq!(pdf.kind, "pdf");
        assert_eq!(pdf.mime_type, "application/pdf");

        fs::write(dir.path().join("notes.txt"), b"hello").unwrap();
        assert!(read_media_preview_inner(&root, "notes.txt").is_err());
        assert!(read_media_preview_inner(&root, "../escape.png").is_err());
    }

    #[test]
    fn validates_deletable_target_and_strips_extended_prefix() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().to_string();
        assert!(validate_deletable_target(&root, "").is_err());
        assert!(validate_deletable_target(&root, "../outside").is_err());
        assert!(validate_deletable_target(&root, "missing.txt").is_err());

        let file = dir.path().join("sample.txt");
        fs::write(&file, "x").unwrap();
        let (target, clean) = validate_deletable_target(&root, "sample.txt").unwrap();
        assert_eq!(clean, "sample.txt");
        let display = strip_windows_extended_prefix(&target);
        #[cfg(windows)]
        assert!(!display.starts_with(r"\\?\"));
        assert!(Path::new(&display).exists());
    }

    #[test]
    fn delete_target_returns_symlink_itself_not_target() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().to_string();
        let target_file = dir.path().join("real.txt");
        fs::write(&target_file, "keep me").unwrap();
        let link_path = dir.path().join("link.txt");
        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(&target_file, &link_path).is_ok();
        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_file(&target_file, &link_path).is_ok();
        if !linked {
            return;
        }
        let (resolved, clean) = validate_deletable_target(&root, "link.txt").unwrap();
        assert_eq!(clean, "link.txt");
        assert!(is_reparse_or_symlink(&fs::symlink_metadata(&resolved).unwrap()));
        trash_or_remove_path(&resolved).unwrap();
        assert!(!link_path.exists());
        assert!(target_file.exists());
    }
}

#[test]
fn searches_are_cancelled_only_in_the_owning_window() {
    use std::sync::atomic::Ordering;
    let state = Searches::default();
    let a = state.start("left");
    let b = state.start("right");
    let c = state.start("left");
    assert!(a.load(Ordering::Relaxed));
    assert!(!b.load(Ordering::Relaxed));
    state.cancel("left");
    assert!(c.load(Ordering::Relaxed));
    assert!(!b.load(Ordering::Relaxed));
}
