use crate::models::{AppSettings, NoteDocument, SyncState, VaultEntry};
use chrono::{DateTime, Utc};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use thiserror::Error;
use walkdir::WalkDir;

#[derive(Debug, Error)]
pub enum StorageError {
    #[error("Invalid path: {0}")]
    InvalidPath(String),
    #[error("Not found: {0}")]
    NotFound(String),
    #[error("Already exists: {0}")]
    AlreadyExists(String),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("Serialization error: {0}")]
    Json(#[from] serde_json::Error),
}

pub type StorageResult<T> = Result<T, StorageError>;

#[derive(Debug, Clone)]
pub struct StorageManager {
    app_data_dir: PathBuf,
}

// Stage on the same filesystem so readers never see a partial note.
fn write_atomic(path: &Path, bytes: &[u8], create_only: bool) -> StorageResult<()> {
    let parent = path.parent().ok_or_else(|| StorageError::InvalidPath(path.display().to_string()))?;
    fs::create_dir_all(parent)?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    tmp.write_all(bytes)?;
    if create_only {
        tmp.persist_noclobber(path).map_err(|e| e.error)?;
    } else {
        if let Ok(meta) = fs::metadata(path) {
            let permissions = meta.permissions();
            if permissions.readonly() {
                return Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied).into());
            }
            tmp.as_file().set_permissions(permissions)?;
        }
        tmp.persist(path).map_err(|e| e.error)?;
    }
    Ok(())
}

impl StorageManager {
    pub fn new(app_data_dir: PathBuf) -> StorageResult<Self> {
        let mgr = Self { app_data_dir };
        mgr.ensure_initialized()?;
        Ok(mgr)
    }

    pub fn meta_dir(&self) -> PathBuf {
        self.app_data_dir.join(".rbox")
    }

    pub fn settings_file(&self) -> PathBuf {
        self.meta_dir().join("settings.json")
    }

    pub fn sync_state_file(&self) -> PathBuf {
        self.meta_dir().join("sync-state.json")
    }

    pub fn default_vault_dir(&self) -> PathBuf {
        self.app_data_dir.join("vault")
    }

    pub fn active_vault_dir(&self) -> PathBuf {
        if let Ok(settings) = self.load_settings_raw() {
            if let Some(custom) = settings.vault_path {
                let trimmed = custom.trim();
                if !trimmed.is_empty() {
                    return PathBuf::from(trimmed);
                }
            }
        }
        self.default_vault_dir()
    }

    fn ensure_initialized(&self) -> StorageResult<()> {
        fs::create_dir_all(self.meta_dir())?;

        if !self.settings_file().exists() {
            let defaults = AppSettings::default();
            self.write_json_atomic(&self.settings_file(), &defaults)?;
        }

        let vault = self.active_vault_dir();
        let vault_existed = vault.exists();
        fs::create_dir_all(&vault)?;

        let init_marker = self.meta_dir().join(".bootstrapped");
        if !init_marker.exists() && !vault_existed {
            self.seed_welcome_notes(&vault)?;
            fs::write(&init_marker, Utc::now().to_rfc3339())?;
        } else if !init_marker.exists() {
            let has_md = WalkDir::new(&vault)
                .into_iter()
                .filter_map(|e| e.ok())
                .any(|e| e.file_type().is_file() && is_markdown_path(e.path()));
            if !has_md {
                self.seed_welcome_notes(&vault)?;
            }
            fs::write(&init_marker, Utc::now().to_rfc3339())?;
        }

        Ok(())
    }

    fn seed_welcome_notes(&self, vault: &Path) -> StorageResult<()> {
        let welcome = r#"# Welcome to Dev-RBox

A fast, lightweight workspace for **Markdown notes**, **OS folder navigation**, **Quick Command**, and **GitHub Sync**.

## Quick Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+K` or `Ctrl+P` | Open **Quick Command** palette |
| `Ctrl+N` | Create a new note |
| `Ctrl+B` | Toggle the sidebar |
| `Ctrl+E` | Switch Edit / Split / Reading mode |
| `Ctrl+Shift+S` | Sync notes & settings with GitHub |

## Try These First

- Click [[Quick Guide]] to test Obsidian-style wikilinks.
- Open the **Folders** icon on the left ribbon to pin your Windows / macOS project directories and launch Explorer, Terminal, or VS Code in one click.
- Open **Sync** to connect your GitHub account and create a private sync repository in one click—no `git` CLI required.
"#;

        let guide = r#"# Quick Guide

## Notes & Wikilinks

All notes live as plain `.md` files in your local vault folder—100% compatible with Obsidian and any text editor.

- Link to another note using `[[Note Name]]`, like [[Welcome]].
- Organize notes in nested folders from the left sidebar.
- Edits auto-save automatically as you type.

## Cross-OS Folder Bookmarks

Each pinned folder stores separate paths for **Windows** and **macOS**, so syncing your settings across machines never overwrites your Windows paths.

## Quick Command Prefixes

Inside `Ctrl+K`:
- Type anything to fuzzy-search notes, folders, and commands.
- Start with `/` to search **OS folders** only.
- Start with `>` to search **commands** only.
- Start with `#` to search **notes** only.
"#;

        fs::write(vault.join("Welcome.md"), welcome)?;
        fs::write(vault.join("Quick Guide.md"), guide)?;
        Ok(())
    }

    fn load_settings_raw(&self) -> StorageResult<AppSettings> {
        let path = self.settings_file();
        if !path.exists() {
            return Ok(AppSettings::default());
        }
        let raw = fs::read_to_string(path)?;
        Ok(serde_json::from_str(&raw)?)
    }

    pub fn get_settings(&self) -> StorageResult<AppSettings> {
        self.load_settings_raw()
    }

    pub fn save_settings(&self, settings: &AppSettings) -> StorageResult<AppSettings> {
        if let Some(ref custom) = settings.vault_path {
            let trimmed = custom.trim();
            if !trimmed.is_empty() {
                fs::create_dir_all(trimmed)?;
            }
        }
        self.write_json_atomic(&self.settings_file(), settings)?;
        Ok(settings.clone())
    }

    pub fn load_sync_state(&self) -> StorageResult<SyncState> {
        let path = self.sync_state_file();
        if !path.exists() {
            return Ok(SyncState::default());
        }
        let raw = fs::read_to_string(path)?;
        Ok(serde_json::from_str(&raw)?)
    }

    pub fn save_sync_state(&self, state: &SyncState) -> StorageResult<()> {
        self.write_json_atomic(&self.sync_state_file(), state)
    }

    fn write_json_atomic<T: Serialize>(&self, path: &Path, value: &T) -> StorageResult<()> {
        write_atomic(path, &serde_json::to_vec_pretty(value)?, false)
    }

    pub fn resolve_vault_path(&self, rel_path: &str) -> StorageResult<PathBuf> {
        let normalized = sanitize_rel_path(rel_path)?;
        let vault = self.active_vault_dir();
        Ok(vault.join(&normalized))
    }

    pub fn list_vault_tree(&self) -> StorageResult<Vec<VaultEntry>> {
        let vault = self.active_vault_dir();
        fs::create_dir_all(&vault)?;
        build_tree(&vault, &vault)
    }

    pub fn read_note(&self, rel_path: &str) -> StorageResult<NoteDocument> {
        let full = self.resolve_vault_path(rel_path)?;
        if !full.is_file() {
            return Err(StorageError::NotFound(rel_path.to_string()));
        }
        let content = fs::read_to_string(&full)?;
        let meta = fs::metadata(&full)?;
        let modified_at = format_modified(&meta);
        let clean_rel = sanitize_rel_path(rel_path)?;
        let name = note_display_name(&clean_rel);

        Ok(NoteDocument {
            path: clean_rel,
            name,
            content,
            modified_at,
        })
    }

    pub fn save_note(&self, rel_path: &str, content: &str) -> StorageResult<NoteDocument> {
        let clean_rel = ensure_note_extension(&sanitize_rel_path(rel_path)?, "md");
        let full = self.resolve_vault_path(&clean_rel)?;
        if !full.is_file() {
            return Err(StorageError::NotFound(clean_rel));
        }
        write_atomic(&full, content.as_bytes(), false)?;
        let meta = fs::metadata(&full)?;
        Ok(NoteDocument {
            path: clean_rel.clone(),
            name: note_display_name(&clean_rel),
            content: content.to_string(),
            modified_at: format_modified(&meta),
        })
    }

    pub fn create_note(&self, rel_path: &str, initial_content: Option<&str>) -> StorageResult<NoteDocument> {
        let clean_rel = ensure_note_extension(&sanitize_rel_path(rel_path)?, "md");
        let full = self.resolve_vault_path(&clean_rel)?;
        if full.exists() {
            return Err(StorageError::AlreadyExists(clean_rel));
        }
        let title = note_display_name(&clean_rel);
        let body = initial_content
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("# {}\n\n", title));
        write_atomic(&full, body.as_bytes(), true)?;
        let meta = fs::metadata(&full)?;
        Ok(NoteDocument {
            path: clean_rel,
            name: title,
            content: body,
            modified_at: format_modified(&meta),
        })
    }

    pub fn create_folder(&self, rel_path: &str) -> StorageResult<String> {
        let clean_rel = sanitize_rel_path(rel_path)?;
        let full = self.resolve_vault_path(&clean_rel)?;
        fs::create_dir_all(&full)?;
        Ok(clean_rel)
    }

    pub fn rename_entry(&self, old_rel: &str, new_rel: &str) -> StorageResult<String> {
        let old_clean = sanitize_rel_path(old_rel)?;
        let old_full = self.resolve_vault_path(&old_clean)?;
        if !old_full.exists() {
            return Err(StorageError::NotFound(old_clean));
        }
        let mut new_clean = sanitize_rel_path(new_rel)?;
        if old_full.is_file() {
            let fallback_ext = old_full
                .extension()
                .and_then(|e| e.to_str())
                .filter(|e| e.eq_ignore_ascii_case("mdx"))
                .unwrap_or("md");
            new_clean = ensure_note_extension(&new_clean, fallback_ext);
        }
        let new_full = self.resolve_vault_path(&new_clean)?;
        if new_full.exists() && old_full != new_full {
            return Err(StorageError::AlreadyExists(new_clean));
        }
        if let Some(parent) = new_full.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::rename(&old_full, &new_full)?;
        Ok(new_clean)
    }

    pub fn delete_entry(&self, rel_path: &str) -> StorageResult<()> {
        let clean_rel = sanitize_rel_path(rel_path)?;
        let full = self.resolve_vault_path(&clean_rel)?;
        if !full.exists() {
            return Err(StorageError::NotFound(clean_rel));
        }
        if full.is_dir() {
            fs::remove_dir_all(&full)?;
        } else {
            fs::remove_file(&full)?;
        }
        Ok(())
    }

    /// Collects all files participating in GitHub Sync:
    /// - `notes/<rel_path>` for every `.md` / `.mdx` file in the vault
    /// - `settings/app-settings.json` for synced application settings (excluding machine-local vault_path)
    pub fn collect_syncable_files(&self) -> StorageResult<BTreeMap<String, Vec<u8>>> {
        let mut files = BTreeMap::new();
        let vault = self.active_vault_dir();
        if vault.exists() {
            for entry in WalkDir::new(&vault).into_iter().filter_map(|e| e.ok()) {
                let path = entry.path();
                if entry.file_type().is_file() && is_markdown_path(path) {
                    if let Ok(rel) = path.strip_prefix(&vault) {
                        let rel_str = path_to_unix_string(rel);
                        if !rel_str.starts_with('.') {
                            let bytes = fs::read(path)?;
                            files.insert(format!("notes/{}", rel_str), bytes);
                        }
                    }
                }
            }
        }

        let mut synced_settings = self.get_settings()?;
        synced_settings.vault_path = None;
        let settings_bytes = serde_json::to_string_pretty(&synced_settings)?.into_bytes();
        files.insert("settings/app-settings.json".to_string(), settings_bytes);

        Ok(files)
    }

    pub fn write_synced_file(&self, repo_path: &str, bytes: &[u8]) -> StorageResult<()> {
        if repo_path == "settings/app-settings.json" {
            let mut incoming: AppSettings = serde_json::from_slice(bytes)?;
            let current = self.get_settings().unwrap_or_default();
            // Preserve machine-local vault_path and local OAuth client_id if incoming is empty
            incoming.vault_path = current.vault_path;
            if incoming.github_client_id.trim().is_empty() && !current.github_client_id.trim().is_empty() {
                incoming.github_client_id = current.github_client_id;
            }
            self.save_settings(&incoming)?;
            return Ok(());
        }

        if let Some(note_rel) = repo_path.strip_prefix("notes/") {
            let full = self.resolve_vault_path(note_rel)?;
            write_atomic(&full, bytes, false)?;
        }
        Ok(())
    }

    pub fn delete_synced_file(&self, repo_path: &str) -> StorageResult<()> {
        if let Some(note_rel) = repo_path.strip_prefix("notes/") {
            let full = self.resolve_vault_path(note_rel)?;
            if full.is_file() {
                fs::remove_file(&full)?;
            }
        }
        Ok(())
    }

    pub fn read_synced_file_text(&self, repo_path: &str) -> StorageResult<String> {
        let files = self.collect_syncable_files()?;
        let bytes = files
            .get(repo_path)
            .ok_or_else(|| StorageError::NotFound(repo_path.to_string()))?;
        Ok(String::from_utf8_lossy(bytes).to_string())
    }
}

use serde::Serialize;

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

pub fn sanitize_rel_path(input: &str) -> StorageResult<String> {
    let normalized = input.trim().replace('\\', "/");
    let trimmed = normalized.trim_start_matches('/');
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err(StorageError::InvalidPath("Path cannot be empty".to_string()));
    }

    let path = Path::new(trimmed);
    let mut parts = Vec::new();
    for comp in path.components() {
        match comp {
            Component::Normal(os_str) => {
                let s = os_str
                    .to_str()
                    .ok_or_else(|| StorageError::InvalidPath("Invalid UTF-8 path".to_string()))?;
                if s.contains(':') {
                    return Err(StorageError::InvalidPath("Drive prefixes are not allowed".to_string()));
                }
                parts.push(s);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(StorageError::InvalidPath(
                    "Path traversal outside vault is forbidden".to_string(),
                ));
            }
        }
    }

    if parts.is_empty() {
        return Err(StorageError::InvalidPath("Path cannot be empty".to_string()));
    }

    Ok(parts.join("/"))
}

fn has_note_extension(rel_path: &str) -> bool {
    let lower = rel_path.to_ascii_lowercase();
    lower.ends_with(".md") || lower.ends_with(".mdx")
}

fn ensure_note_extension(rel_path: &str, default_ext: &str) -> String {
    if has_note_extension(rel_path) {
        rel_path.to_string()
    } else {
        format!("{}.{}", rel_path, default_ext)
    }
}

fn note_display_name(rel_path: &str) -> String {
    let file_name = rel_path.rsplit('/').next().unwrap_or(rel_path);
    let lower = file_name.to_ascii_lowercase();
    if lower.ends_with(".mdx") {
        file_name[..file_name.len() - 4].to_string()
    } else if lower.ends_with(".md") {
        file_name[..file_name.len() - 3].to_string()
    } else {
        file_name.to_string()
    }
}

fn is_markdown_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("mdx"))
        .unwrap_or(false)
}

fn path_to_unix_string(path: &Path) -> String {
    path.components()
        .filter_map(|c| match c {
            Component::Normal(s) => s.to_str(),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn format_modified(meta: &fs::Metadata) -> String {
    meta.modified()
        .ok()
        .map(|st| {
            let dt: DateTime<Utc> = st.into();
            dt.to_rfc3339()
        })
        .unwrap_or_else(|| Utc::now().to_rfc3339())
}

fn build_tree(root: &Path, current: &Path) -> StorageResult<Vec<VaultEntry>> {
    let mut dirs = Vec::new();
    let mut files = Vec::new();

    for entry in fs::read_dir(current)? {
        let entry = entry?;
        let path = entry.path();
        let file_name = entry.file_name().to_string_lossy().to_string();
        if file_name.starts_with('.') {
            continue;
        }
        let meta = entry.metadata()?;
        let rel = path
            .strip_prefix(root)
            .map(path_to_unix_string)
            .unwrap_or_else(|_| file_name.clone());

        if meta.is_dir() {
            let children = build_tree(root, &path)?;
            dirs.push(VaultEntry {
                path: rel,
                name: file_name,
                is_dir: true,
                modified_at: format_modified(&meta),
                size: 0,
                children,
            });
        } else if is_markdown_path(&path) {
            files.push(VaultEntry {
                path: rel.clone(),
                name: note_display_name(&rel),
                is_dir: false,
                modified_at: format_modified(&meta),
                size: meta.len(),
                children: Vec::new(),
            });
        }
    }

    dirs.sort_by_cached_key(|entry| entry.name.to_lowercase());
    files.sort_by_cached_key(|entry| entry.name.to_lowercase());
    dirs.extend(files);
    Ok(dirs)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn sanitize_blocks_path_traversal() {
        assert!(sanitize_rel_path("../secret.md").is_err());
        assert!(sanitize_rel_path("notes/../../etc/passwd").is_err());
        assert!(sanitize_rel_path("C:\\Windows\\System32").is_err());
        assert!(sanitize_rel_path("").is_err());
        assert_eq!(sanitize_rel_path("Work\\Daily.md").unwrap(), "Work/Daily.md");
    }

    #[test]
    fn stale_saves_and_duplicate_creates_preserve_notes() {
        let tmp = TempDir::new().unwrap();
        let mgr = StorageManager::new(tmp.path().to_path_buf()).unwrap();
        mgr.create_note("Work/A", Some("original")).unwrap();
        mgr.save_note("Work/A", "edited").unwrap();
        assert!(mgr.create_note("Work/A", Some("duplicate")).is_err());
        mgr.rename_entry("Work", "Done").unwrap();
        assert!(mgr.save_note("Work/A", "stale").is_err());
        assert!(!mgr.resolve_vault_path("Work").unwrap().exists());
        assert_eq!(mgr.read_note("Done/A.md").unwrap().content, "edited");
        mgr.delete_entry("Done/A.md").unwrap();
        assert!(mgr.save_note("Done/A", "stale").is_err());
        assert!(!mgr.resolve_vault_path("Done/A.md").unwrap().exists());
    }

    #[test]
    fn vault_bootstrap_and_crud() {
        let tmp = TempDir::new().unwrap();
        let mgr = StorageManager::new(tmp.path().to_path_buf()).unwrap();

        let tree = mgr.list_vault_tree().unwrap();
        assert!(tree.iter().any(|e| e.path == "Welcome.md"));

        let created = mgr.create_note("Projects/Roadmap", Some("# Roadmap\n- v1")).unwrap();
        assert_eq!(created.path, "Projects/Roadmap.md");

        let read = mgr.read_note("Projects/Roadmap.md").unwrap();
        assert_eq!(read.content, "# Roadmap\n- v1");

        let renamed = mgr.rename_entry("Projects/Roadmap.md", "Projects/Plan").unwrap();
        assert_eq!(renamed, "Projects/Plan.md");

        let syncable = mgr.collect_syncable_files().unwrap();
        assert!(syncable.contains_key("notes/Projects/Plan.md"));
        assert!(syncable.contains_key("settings/app-settings.json"));

        mgr.delete_entry("Projects/Plan.md").unwrap();
        assert!(mgr.read_note("Projects/Plan.md").is_err());
    }
}
