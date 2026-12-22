use crate::models::{EnvComparison, EnvKeyDiff, ProjectFileEntry, ProjectFilePreview};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use walkdir::WalkDir;

const MAX_DIR_ENTRIES: usize = 1_500;
const MAX_SEARCH_FILES: usize = 5_000;
const MAX_PREVIEW_BYTES: usize = 512 * 1024;
const MAX_INDEX_DEPTH: usize = 16;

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

fn is_reparse_or_symlink(meta: &fs::Metadata) -> bool {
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

fn resolve_contained_path(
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

fn detect_language(rel_path: &str) -> String {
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
        let Ok(meta) = item.metadata() else {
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
        if files.len() >= MAX_SEARCH_FILES {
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
    files.sort_by_key(|a| a.to_ascii_lowercase());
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

#[tauri::command]
pub fn list_project_dir(
    window: tauri::WebviewWindow,
    root: String,
    rel_dir: String,
    include_ignored: bool,
) -> Result<Vec<ProjectFileEntry>, String> {
    crate::require_main_window(&window)?;
    list_dir_inner(&root, &rel_dir, include_ignored)
}

#[tauri::command]
pub async fn list_project_files_index(
    window: tauri::WebviewWindow,
    root: String,
) -> Result<Vec<String>, String> {
    crate::require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || list_index_inner(&root))
        .await
        .map_err(|_| "Project file indexing failed.".to_string())?
}

#[tauri::command]
pub fn read_project_file_preview(
    window: tauri::WebviewWindow,
    root: String,
    rel_path: String,
) -> Result<ProjectFilePreview, String> {
    crate::require_main_window(&window)?;
    read_preview_inner(&root, &rel_path)
}

#[tauri::command]
pub fn compare_env_files(
    window: tauri::WebviewWindow,
    root: String,
    env_rel: String,
    example_rel: String,
) -> Result<EnvComparison, String> {
    crate::require_main_window(&window)?;
    compare_env_inner(&root, &env_rel, &example_rel)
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
}
