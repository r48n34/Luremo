use crate::models::{
    AppSettings, DesktopPreferences, NoteDocument, NoteSearchLineMatch, NoteSearchRequest,
    NoteSearchResult, OsKind, PillConfig, SyncState, VaultEntry,
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use thiserror::Error;
use walkdir::WalkDir;

const MAX_TREE_DEPTH: usize = 32;
const MAX_TERMINAL_PROFILES: usize = 200;
const MAX_PANES_PER_PROFILE: usize = 16;
const MAX_STEPS_PER_PANE: usize = 100;
const MAX_BOOKMARKS: usize = 500;
const MAX_BOOKMARK_URL_LEN: usize = 2048;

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

pub const WELCOME_NOTE: &str = r#"# Welcome to Luremo

A fast, lightweight workspace for **Markdown notes**, **Quick Command**, and **GitHub Sync**.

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
- Open **Sync** to connect your GitHub account and create a private sync repository in one click—no `git` CLI required.
"#;

pub const QUICK_GUIDE_NOTE: &str = r#"# Quick Guide

## Notes & Wikilinks

All notes live as plain `.md` files in your local vault folder—100% compatible with Obsidian and any text editor.

- Link to another note using `[[Note Name]]`, like [[Welcome]].
- Organize notes in nested folders from the left sidebar.
- Edits auto-save automatically as you type.

## Quick Command Prefixes

Inside `Ctrl+K`:
- Type anything to fuzzy-search notes and commands.
- Start with `>` to search **commands** only.
- Start with `#` to search **notes** only.
"#;

pub fn is_seeded_default_note(repo_path: &str, bytes: &[u8]) -> bool {
    let Ok(text) = std::str::from_utf8(bytes) else {
        return false;
    };
    let normalized = text.replace("\r\n", "\n");
    match repo_path {
        "notes/Welcome.md" => normalized == WELCOME_NOTE.replace("\r\n", "\n"),
        "notes/Quick Guide.md" => normalized == QUICK_GUIDE_NOTE.replace("\r\n", "\n"),
        _ => false,
    }
}

#[derive(Debug, Clone)]
pub struct StorageManager {
    app_data_dir: PathBuf,
    config_lock: Arc<Mutex<()>>,
    settings_cache: Arc<std::sync::RwLock<Option<AppSettings>>>,
}

fn set_owner_only_file_permissions(file: &fs::File) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(fs::Permissions::from_mode(0o600))?;
    }
    #[cfg(not(unix))]
    {
        let _ = file;
    }
    Ok(())
}

fn set_owner_only_dir_permissions(dir: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
    }
}

fn is_reparse_or_symlink(meta: &fs::Metadata) -> bool {
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return true;
        }
    }
    false
}

// Stage on the same filesystem so readers never see a partial note.
pub(crate) fn write_atomic(
    path: &Path,
    bytes: &[u8],
    create_only: bool,
    owner_only: bool,
) -> StorageResult<()> {
    let parent = path
        .parent()
        .ok_or_else(|| StorageError::InvalidPath(path.display().to_string()))?;
    fs::create_dir_all(parent)?;
    persist_atomic(stage_atomic(parent, bytes)?, path, create_only, owner_only)
}

// The editor validates the destination after syncing the temporary file.
pub(crate) fn stage_atomic(parent: &Path, bytes: &[u8]) -> StorageResult<tempfile::NamedTempFile> {
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    tmp.write_all(bytes)?;
    tmp.as_file().sync_all()?;
    Ok(tmp)
}

pub(crate) fn persist_atomic(
    tmp: tempfile::NamedTempFile,
    path: &Path,
    create_only: bool,
    owner_only: bool,
) -> StorageResult<()> {
    if create_only {
        if owner_only {
            set_owner_only_file_permissions(tmp.as_file())?;
        }
        tmp.persist_noclobber(path).map_err(|e| e.error)?;
    } else {
        if let Ok(meta) = fs::metadata(path) {
            let permissions = meta.permissions();
            if permissions.readonly() {
                return Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied).into());
            }
            if !owner_only {
                tmp.as_file().set_permissions(permissions)?;
            }
        }
        if owner_only {
            set_owner_only_file_permissions(tmp.as_file())?;
        }
        tmp.persist(path).map_err(|e| e.error)?;
    }
    Ok(())
}

impl StorageManager {
    pub fn new(app_data_dir: PathBuf) -> StorageResult<Self> {
        let mgr = Self {
            app_data_dir,
            config_lock: Arc::new(Mutex::new(())),
            settings_cache: Arc::new(std::sync::RwLock::new(None)),
        };
        mgr.ensure_initialized()?;
        Ok(mgr)
    }

    pub fn app_data_dir(&self) -> &Path {
        &self.app_data_dir
    }

    pub fn meta_dir(&self) -> PathBuf {
        self.app_data_dir.join(".rbox")
    }

    pub fn settings_file(&self) -> PathBuf {
        self.meta_dir().join("settings.json")
    }

    pub fn pill_config_file(&self) -> PathBuf {
        self.meta_dir().join("pill-config.json")
    }

    pub fn desktop_preferences_file(&self) -> PathBuf {
        self.meta_dir().join("desktop-preferences.json")
    }

    pub fn terminal_profiles_file(&self) -> PathBuf {
        self.meta_dir().join("terminal-profiles.json")
    }

    pub fn bookmarks_file(&self) -> PathBuf {
        self.meta_dir().join("bookmarks.json")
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
        let meta = self.meta_dir();
        fs::create_dir_all(&meta)?;
        set_owner_only_dir_permissions(&meta);

        if !self.settings_file().exists() {
            let defaults = AppSettings::default();
            self.write_json_atomic(&self.settings_file(), &defaults)?;
        }

        let vault = self.active_vault_dir();
        let vault_existed = vault.try_exists()?;
        let init_marker = self.meta_dir().join(".bootstrapped");
        // Recreating a disconnected vault would make every synced note look deleted.
        if !vault_existed && init_marker.exists() {
            return Ok(());
        }
        fs::create_dir_all(&vault)?;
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
        fs::write(vault.join("Welcome.md"), WELCOME_NOTE)?;
        fs::write(vault.join("Quick Guide.md"), QUICK_GUIDE_NOTE)?;
        Ok(())
    }

    fn load_settings_raw(&self) -> StorageResult<AppSettings> {
        if let Some(cached) = self
            .settings_cache
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
        {
            return Ok(cached);
        }
        let path = self.settings_file();
        let loaded = if !path.try_exists()? {
            AppSettings::default()
        } else {
            let raw = fs::read_to_string(path)?;
            serde_json::from_str(&raw)?
        };
        *self
            .settings_cache
            .write()
            .unwrap_or_else(|e| e.into_inner()) = Some(loaded.clone());
        Ok(loaded)
    }

    #[allow(dead_code)]
    pub fn invalidate_settings_cache(&self) {
        *self
            .settings_cache
            .write()
            .unwrap_or_else(|e| e.into_inner()) = None;
    }

    pub fn get_settings(&self) -> StorageResult<AppSettings> {
        self.load_settings_raw()
    }

    pub fn save_settings(&self, settings: &AppSettings) -> StorageResult<AppSettings> {
        let _guard = self.config_lock.lock().unwrap_or_else(|e| e.into_inner());
        if self.load_settings_raw()?.vault_path != settings.vault_path {
            if let Some(ref custom) = settings.vault_path {
                let trimmed = custom.trim();
                if !trimmed.is_empty() {
                    if crate::app_icons::is_unc_or_device_path(trimmed)
                        || !Path::new(trimmed).is_absolute()
                    {
                        return Err(StorageError::InvalidPath(
                            "Vault path must be a local absolute path.".to_string(),
                        ));
                    }
                    fs::create_dir_all(trimmed)?;
                }
            }
        }
        self.write_json_atomic(&self.settings_file(), settings)?;
        *self
            .settings_cache
            .write()
            .unwrap_or_else(|e| e.into_inner()) = Some(settings.clone());
        Ok(settings.clone())
    }

    pub fn get_pill_config(&self) -> StorageResult<PillConfig> {
        let path = self.pill_config_file();
        if !path.exists() {
            return Ok(PillConfig::default());
        }
        let raw = fs::read_to_string(path)?;
        Ok(serde_json::from_str(&raw)?)
    }

    pub fn save_pill_config(&self, config: &PillConfig) -> StorageResult<PillConfig> {
        let _guard = self.config_lock.lock().unwrap_or_else(|e| e.into_inner());
        self.write_json_atomic(&self.pill_config_file(), config)?;
        Ok(config.clone())
    }

    pub fn update_pill_config<F>(&self, mutate: F) -> StorageResult<Option<PillConfig>>
    where
        F: FnOnce(&mut PillConfig) -> bool,
    {
        let _guard = self.config_lock.lock().unwrap_or_else(|e| e.into_inner());
        let path = self.pill_config_file();
        let mut cfg = if path.exists() {
            let raw = fs::read_to_string(&path)?;
            serde_json::from_str(&raw)?
        } else {
            PillConfig::default()
        };
        if !mutate(&mut cfg) {
            return Ok(None);
        }
        self.write_json_atomic(&path, &cfg)?;
        Ok(Some(cfg))
    }

    fn load_desktop_preferences_local(&self) -> StorageResult<DesktopPreferences> {
        let path = self.desktop_preferences_file();
        if !path.try_exists()? {
            return Ok(DesktopPreferences::default());
        }
        let raw = fs::read_to_string(path)?;
        let mut prefs: DesktopPreferences = serde_json::from_str(&raw)?;
        prefs.pill = None;
        Ok(prefs.normalized())
    }

    /// Returns the active desktop preferences composed from `.rbox/pill-config.json`
    /// and `.rbox/desktop-preferences.json`, keeping local pill coordinates intact.
    pub fn get_desktop_preferences(&self) -> StorageResult<DesktopPreferences> {
        let mut prefs = self.load_desktop_preferences_local()?;
        let pill = if self.pill_config_file().try_exists()? {
            self.get_pill_config()?
        } else {
            PillConfig::default()
        };
        prefs.pill = Some(pill);
        Ok(prefs.normalized())
    }

    /// Merges non-empty fields from `patch` into local `.rbox/desktop-preferences.json`
    /// and, when `patch.pill` is present, updates `.rbox/pill-config.json`.
    pub fn save_desktop_preferences(
        &self,
        patch: &DesktopPreferences,
        preserve_pill_position: bool,
    ) -> StorageResult<DesktopPreferences> {
        let _guard = self.config_lock.lock().unwrap_or_else(|e| e.into_inner());
        let incoming = patch.clone().normalized();

        let mut stored = self.load_desktop_preferences_local()?;
        if incoming.opacity.is_some() {
            stored.opacity = incoming.opacity;
        }
        if incoming.backdrop.is_some() {
            stored.backdrop = incoming.backdrop;
        }
        if incoming.look.is_some() {
            stored.look = incoming.look;
        }
        if incoming.zoom.is_some() {
            stored.zoom = incoming.zoom;
        }
        stored.pill = None;
        self.write_json_atomic(&self.desktop_preferences_file(), &stored)?;

        let pill = if let Some(mut next_pill) = incoming.pill {
            if preserve_pill_position {
                let current_pill = if self.pill_config_file().try_exists()? {
                    let raw = fs::read_to_string(self.pill_config_file())?;
                    serde_json::from_str::<PillConfig>(&raw)?
                } else {
                    PillConfig::default()
                };
                next_pill.x = current_pill.x;
                next_pill.y = current_pill.y;
            }
            self.write_json_atomic(&self.pill_config_file(), &next_pill)?;
            next_pill
        } else if self.pill_config_file().try_exists()? {
            let raw = fs::read_to_string(self.pill_config_file())?;
            serde_json::from_str::<PillConfig>(&raw)?
        } else {
            PillConfig::default()
        };

        stored.pill = Some(pill);
        Ok(stored.normalized())
    }

    pub fn has_desktop_preferences(&self) -> bool {
        self.desktop_preferences_file().is_file() || self.pill_config_file().is_file()
    }

    pub fn synced_desktop_preferences_bytes(&self) -> StorageResult<Vec<u8>> {
        let prefs = self
            .get_desktop_preferences()?
            .normalized()
            .strip_machine_local();
        Ok(serde_json::to_string_pretty(&prefs)?.into_bytes())
    }

    pub fn get_terminal_profiles(&self) -> StorageResult<Option<serde_json::Value>> {
        let path = self.terminal_profiles_file();
        if !path.try_exists()? {
            return Ok(None);
        }
        let raw = fs::read_to_string(path)?;
        let value: serde_json::Value = serde_json::from_str(&raw)?;
        validate_terminal_profiles_value(&value)?;
        Ok(Some(value))
    }

    pub fn save_terminal_profiles(
        &self,
        profiles: &serde_json::Value,
    ) -> StorageResult<serde_json::Value> {
        validate_terminal_profiles_value(profiles)?;
        let _guard = self.config_lock.lock().unwrap_or_else(|e| e.into_inner());
        self.write_json_atomic(&self.terminal_profiles_file(), profiles)?;
        Ok(profiles.clone())
    }

    pub fn get_bookmarks(&self) -> StorageResult<Option<serde_json::Value>> {
        let path = self.bookmarks_file();
        if !path.try_exists()? {
            return Ok(None);
        }
        let raw = fs::read_to_string(path)?;
        let value: serde_json::Value = serde_json::from_str(&raw)?;
        validate_bookmarks_value(&value)?;
        Ok(Some(value))
    }

    pub fn save_bookmarks(
        &self,
        bookmarks: &serde_json::Value,
    ) -> StorageResult<serde_json::Value> {
        validate_bookmarks_value(bookmarks)?;
        let _guard = self.config_lock.lock().unwrap_or_else(|e| e.into_inner());
        self.write_json_atomic(&self.bookmarks_file(), bookmarks)?;
        Ok(bookmarks.clone())
    }

    pub fn load_sync_state(&self) -> StorageResult<SyncState> {
        let path = self.sync_state_file();
        if !path.try_exists()? {
            return Ok(SyncState::default());
        }
        let raw = fs::read_to_string(path)?;
        Ok(serde_json::from_str(&raw)?)
    }

    pub fn save_sync_state(&self, state: &SyncState) -> StorageResult<()> {
        let _guard = self.config_lock.lock().unwrap_or_else(|e| e.into_inner());
        self.write_json_atomic(&self.sync_state_file(), state)
    }

    fn write_json_atomic<T: Serialize>(&self, path: &Path, value: &T) -> StorageResult<()> {
        write_atomic(path, &serde_json::to_vec_pretty(value)?, false, true)
    }

    pub fn resolve_vault_path(&self, rel_path: &str) -> StorageResult<PathBuf> {
        let normalized = sanitize_rel_path(rel_path)?;
        let vault = self.active_vault_dir();
        if !vault.is_dir() {
            return Err(StorageError::InvalidPath("Vault unavailable".into()));
        }
        let joined = vault.join(&normalized);
        ensure_within_vault(&vault, &joined)?;
        Ok(joined)
    }

    pub fn list_vault_tree(&self) -> StorageResult<Vec<VaultEntry>> {
        let vault = self.active_vault_dir();
        build_tree(&vault, &vault, 0)
    }

    pub fn read_note(&self, rel_path: &str) -> StorageResult<NoteDocument> {
        let clean_rel = sanitize_rel_path(rel_path)?;
        let full = self.resolve_vault_path(&clean_rel)?;
        let meta = fs::metadata(&full).map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                StorageError::NotFound(clean_rel.clone())
            } else {
                StorageError::Io(e)
            }
        })?;
        if !meta.is_file() {
            return Err(StorageError::NotFound(clean_rel));
        }
        let content = fs::read_to_string(&full)?;
        let modified_at = format_modified(&meta);
        let name = note_display_name(&clean_rel);

        Ok(NoteDocument {
            version: sha256_hex(content.as_bytes()),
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
        write_atomic(&full, content.as_bytes(), false, false)?;
        let meta = fs::metadata(&full)?;
        Ok(NoteDocument {
            version: sha256_hex(content.as_bytes()),
            path: clean_rel.clone(),
            name: note_display_name(&clean_rel),
            content: content.to_string(),
            modified_at: format_modified(&meta),
        })
    }

    pub fn create_note(
        &self,
        rel_path: &str,
        initial_content: Option<&str>,
    ) -> StorageResult<NoteDocument> {
        let clean_rel = ensure_note_extension(&sanitize_rel_path(rel_path)?, "md");
        let full = self.resolve_vault_path(&clean_rel)?;
        if full.exists() {
            return Err(StorageError::AlreadyExists(clean_rel));
        }
        let title = note_display_name(&clean_rel);
        let body = initial_content
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("# {}\n\n", title));
        write_atomic(&full, body.as_bytes(), true, false)?;
        let meta = fs::metadata(&full)?;
        Ok(NoteDocument {
            version: sha256_hex(body.as_bytes()),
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
        let is_case_only = cfg!(any(target_os = "windows", target_os = "macos"))
            && old_clean.eq_ignore_ascii_case(&new_clean);
        if new_full.exists() && old_full != new_full && !is_case_only {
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

    pub fn search_notes(&self, req: &NoteSearchRequest) -> StorageResult<Vec<NoteSearchResult>> {
        let raw_query = req.query.trim();
        if raw_query.is_empty() {
            return Ok(Vec::new());
        }
        let vault = self.active_vault_dir();
        if !vault.exists() {
            return Ok(Vec::new());
        }

        let max_results = req.max_results.unwrap_or(200).clamp(1, 1000);
        let max_per_note = req.max_matches_per_note.unwrap_or(40).clamp(1, 200);
        let query_needle = if req.match_case {
            raw_query.to_string()
        } else {
            raw_query.to_lowercase()
        };

        let scope_folders: Vec<String> = req
            .scope_folders
            .iter()
            .filter_map(|p| sanitize_rel_path(p).ok())
            .map(|p| p.to_lowercase())
            .collect();
        let scope_files: Vec<String> = req
            .scope_files
            .iter()
            .filter_map(|p| sanitize_rel_path(p).ok())
            .map(|p| p.to_lowercase())
            .collect();
        let has_scope = !scope_folders.is_empty() || !scope_files.is_empty();

        let mut results = Vec::new();
        for entry in WalkDir::new(&vault)
            .max_depth(MAX_TREE_DEPTH)
            .follow_links(false)
            .into_iter()
            .filter_entry(|e| {
                e.depth() == 0
                    || !fs::symlink_metadata(e.path())
                        .map(|m| is_reparse_or_symlink(&m))
                        .unwrap_or(true)
            })
            .filter_map(|e| e.ok())
        {
            if !entry.file_type().is_file() || !is_markdown_path(entry.path()) {
                continue;
            }
            let Ok(rel_os) = entry.path().strip_prefix(&vault) else {
                continue;
            };
            if has_hidden_component(rel_os) {
                continue;
            }
            let rel = path_to_unix_string(rel_os);
            if rel.is_empty() {
                continue;
            }
            if has_scope {
                let rel_low = rel.to_lowercase();
                let in_files = scope_files.iter().any(|f| f == &rel_low);
                let in_folders = scope_folders
                    .iter()
                    .any(|dir| rel_low.starts_with(&format!("{dir}/")));
                if !in_files && !in_folders {
                    continue;
                }
            }

            let name = note_display_name(&rel);
            let title_hay = if req.match_case {
                name.clone()
            } else {
                name.to_lowercase()
            };
            let title_matched = title_hay.contains(&query_needle);

            let content = match fs::read_to_string(entry.path()) {
                Ok(text) => text,
                Err(_) => {
                    if title_matched {
                        let parent_dir = rel
                            .rsplit_once('/')
                            .map(|(p, _)| p.to_string())
                            .unwrap_or_default();
                        results.push(NoteSearchResult {
                            path: rel,
                            name,
                            parent_dir,
                            title_matched: true,
                            match_count: 0,
                            matches: Vec::new(),
                        });
                    }
                    continue;
                }
            };

            let mut match_count = 0usize;
            let mut line_matches = Vec::new();
            for (idx, line) in content.lines().enumerate() {
                let (count, snippet) =
                    count_and_snippet(line, raw_query, &query_needle, req.match_case);
                if count > 0 {
                    match_count += count;
                    if line_matches.len() < max_per_note {
                        line_matches.push(NoteSearchLineMatch {
                            line: idx + 1,
                            text: snippet,
                        });
                    }
                }
            }

            if title_matched || match_count > 0 {
                let parent_dir = rel
                    .rsplit_once('/')
                    .map(|(p, _)| p.to_string())
                    .unwrap_or_default();
                results.push(NoteSearchResult {
                    path: rel,
                    name,
                    parent_dir,
                    title_matched,
                    match_count,
                    matches: line_matches,
                });
            }
        }

        results.sort_by(|a, b| {
            b.title_matched
                .cmp(&a.title_matched)
                .then_with(|| b.match_count.cmp(&a.match_count))
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        results.truncate(max_results);
        Ok(results)
    }

    /// Streams SHA-256 digests of syncable files without holding all file bytes in RAM.
    pub fn collect_syncable_hashes(&self) -> StorageResult<BTreeMap<String, String>> {
        let mut hashes = BTreeMap::new();
        let vault = self.active_vault_dir();
        if !vault.is_dir() {
            return Err(StorageError::NotFound(
                "Vault unavailable, sync paused".into(),
            ));
        }
        for entry in WalkDir::new(&vault).into_iter().filter_entry(|e| {
            e.depth() == 0 || !e.file_name().to_string_lossy().starts_with('.')
        }) {
            let entry = entry.map_err(std::io::Error::other)?;
            let path = entry.path();
            if entry.path_is_symlink()
                || (entry.file_type().is_dir()
                    && is_reparse_or_symlink(&fs::symlink_metadata(path)?))
            {
                return Err(StorageError::InvalidPath(
                    "Incomplete vault scan: linked entry".into(),
                ));
            }
            if entry.file_type().is_file() && is_markdown_path(path) {
                if let Ok(rel) = path.strip_prefix(&vault) {
                    if has_hidden_component(rel) {
                        continue;
                    }
                    let rel_str = path_to_unix_string(rel);
                    if rel_str.is_empty() {
                        continue;
                    }
                    let mut file = fs::File::open(path)?;
                    let mut hasher = Sha256::new();
                    let mut buf = [0u8; 32 * 1024];
                    loop {
                        let n = std::io::Read::read(&mut file, &mut buf)?;
                        if n == 0 {
                            break;
                        }
                        hasher.update(&buf[..n]);
                    }
                    hashes.insert(format!("notes/{}", rel_str), hex::encode(hasher.finalize()));
                }
            }
        }

        let settings_bytes = self.synced_settings_bytes()?;
        hashes.insert("settings/app-settings.json".to_string(), sha256_hex(&settings_bytes));

        if let Some(profiles) = self.get_terminal_profiles()? {
            let profile_bytes = serde_json::to_string_pretty(&profiles)?.into_bytes();
            hashes.insert("settings/terminal-profiles.json".to_string(), sha256_hex(&profile_bytes));
        }

        if let Some(bookmarks) = self.get_bookmarks()? {
            let bookmark_bytes = serde_json::to_string_pretty(&bookmarks)?.into_bytes();
            hashes.insert("settings/bookmarks.json".to_string(), sha256_hex(&bookmark_bytes));
        }

        if self.has_desktop_preferences() {
            let os_path = OsKind::current().desktop_preferences_repo_path().to_string();
            let desktop_bytes = self.synced_desktop_preferences_bytes()?;
            hashes.insert(os_path, sha256_hex(&desktop_bytes));
        }

        Ok(hashes)
    }

    /// Collects all files participating in GitHub Sync:
    /// - `notes/<rel_path>` for every `.md` / `.mdx` file in the vault
    /// - `settings/app-settings.json` for synced application settings (excluding machine-local vault_path)
    /// - `settings/terminal-profiles.json` for reusable terminal profiles (excluding local directory roots)
    /// - `settings/bookmarks.json` for saved website bookmarks
    pub fn collect_syncable_files(&self) -> StorageResult<BTreeMap<String, Vec<u8>>> {
        let mut files = BTreeMap::new();
        let vault = self.active_vault_dir();
        if !vault.is_dir() {
            return Err(StorageError::NotFound(
                "Vault unavailable, sync paused".into(),
            ));
        }
        {
            for entry in WalkDir::new(&vault).into_iter().filter_entry(|e| {
                e.depth() == 0 || !e.file_name().to_string_lossy().starts_with('.')
            }) {
                let entry = entry.map_err(std::io::Error::other)?;
                let path = entry.path();
                if entry.path_is_symlink()
                    || (entry.file_type().is_dir()
                        && is_reparse_or_symlink(&fs::symlink_metadata(path)?))
                {
                    return Err(StorageError::InvalidPath(
                        "Incomplete vault scan: linked entry".into(),
                    ));
                }
                if entry.file_type().is_file() && is_markdown_path(path) {
                    if let Ok(rel) = path.strip_prefix(&vault) {
                        if has_hidden_component(rel) {
                            continue;
                        }
                        let rel_str = path_to_unix_string(rel);
                        if !rel_str.is_empty() {
                            let bytes = fs::read(path)?;
                            files.insert(format!("notes/{}", rel_str), bytes);
                        }
                    }
                }
            }
        }

        let settings_bytes = self.synced_settings_bytes()?;
        files.insert("settings/app-settings.json".to_string(), settings_bytes);

        if let Some(profiles) = self.get_terminal_profiles()? {
            let profile_bytes = serde_json::to_string_pretty(&profiles)?.into_bytes();
            files.insert("settings/terminal-profiles.json".to_string(), profile_bytes);
        }

        if let Some(bookmarks) = self.get_bookmarks()? {
            let bookmark_bytes = serde_json::to_string_pretty(&bookmarks)?.into_bytes();
            files.insert("settings/bookmarks.json".to_string(), bookmark_bytes);
        }

        if self.has_desktop_preferences() {
            let os_path = OsKind::current().desktop_preferences_repo_path().to_string();
            let desktop_bytes = self.synced_desktop_preferences_bytes()?;
            files.insert(os_path, desktop_bytes);
        }

        Ok(files)
    }

    pub fn synced_settings_bytes(&self) -> StorageResult<Vec<u8>> {
        let mut synced_settings = self.get_settings()?;
        synced_settings.vault_path = None;
        synced_settings.github_client_id.clear();
        Ok(serde_json::to_string_pretty(&synced_settings)?.into_bytes())
    }

    pub fn read_synced_file_bytes(&self, repo_path: &str) -> StorageResult<Vec<u8>> {
        if repo_path == "settings/app-settings.json" {
            return self.synced_settings_bytes();
        }
        if repo_path == "settings/terminal-profiles.json" {
            let profiles = self
                .get_terminal_profiles()?
                .ok_or_else(|| StorageError::NotFound(repo_path.to_string()))?;
            return Ok(serde_json::to_string_pretty(&profiles)?.into_bytes());
        }
        if repo_path == "settings/bookmarks.json" {
            let bookmarks = self
                .get_bookmarks()?
                .ok_or_else(|| StorageError::NotFound(repo_path.to_string()))?;
            return Ok(serde_json::to_string_pretty(&bookmarks)?.into_bytes());
        }
        if let Some(path_os) = OsKind::from_desktop_preferences_repo_path(repo_path) {
            if path_os != OsKind::current() {
                return Err(StorageError::InvalidPath(format!(
                    "Desktop preferences for {} are not managed on {}.",
                    path_os.label(),
                    OsKind::current().label()
                )));
            }
            if !self.has_desktop_preferences() {
                return Err(StorageError::NotFound(repo_path.to_string()));
            }
            return self.synced_desktop_preferences_bytes();
        }
        if let Some(note_rel) = repo_path.strip_prefix("notes/") {
            let full = self.resolve_vault_path(note_rel)?;
            if !full.try_exists()? {
                return Err(StorageError::NotFound(repo_path.to_string()));
            }
            return Ok(fs::read(full)?);
        }
        Err(StorageError::NotFound(repo_path.to_string()))
    }

    pub fn write_synced_file(&self, repo_path: &str, bytes: &[u8]) -> StorageResult<()> {
        if repo_path == "settings/app-settings.json" {
            let mut incoming: AppSettings = serde_json::from_slice(bytes)?;
            let current = self.get_settings()?;
            // Always preserve machine-local and security-relevant preferences on sync pull
            incoming.vault_path = current.vault_path;
            incoming.github_client_id = current.github_client_id;
            incoming.sync_conflict_strategy = current.sync_conflict_strategy;
            incoming.close_behavior = current.close_behavior;
            incoming.minimize_to_tray = current.minimize_to_tray;
            self.save_settings(&incoming)?;
            return Ok(());
        }

        if repo_path == "settings/terminal-profiles.json" {
            let incoming: serde_json::Value = serde_json::from_slice(bytes)?;
            validate_terminal_profiles_value(&incoming)?;
            self.save_terminal_profiles(&incoming)?;
            return Ok(());
        }

        if repo_path == "settings/bookmarks.json" {
            let incoming: serde_json::Value = serde_json::from_slice(bytes)?;
            validate_bookmarks_value(&incoming)?;
            self.save_bookmarks(&incoming)?;
            return Ok(());
        }

        if let Some(path_os) = OsKind::from_desktop_preferences_repo_path(repo_path) {
            if path_os != OsKind::current() {
                return Err(StorageError::InvalidPath(format!(
                    "Cannot apply {} desktop preferences on {}.",
                    path_os.label(),
                    OsKind::current().label()
                )));
            }
            let incoming: DesktopPreferences = serde_json::from_slice(bytes)?;
            self.save_desktop_preferences(&incoming, true)?;
            return Ok(());
        }

        if let Some(note_rel) = repo_path.strip_prefix("notes/") {
            let full = self.resolve_vault_path(note_rel)?;
            write_atomic(&full, bytes, false, false)?;
        }
        Ok(())
    }

    pub fn delete_synced_file(&self, repo_path: &str) -> StorageResult<()> {
        if repo_path == "settings/terminal-profiles.json" {
            let path = self.terminal_profiles_file();
            if path.is_file() {
                fs::remove_file(&path)?;
            }
            return Ok(());
        }
        if repo_path == "settings/bookmarks.json" {
            let path = self.bookmarks_file();
            if path.is_file() {
                fs::remove_file(&path)?;
            }
            return Ok(());
        }
        if let Some(path_os) = OsKind::from_desktop_preferences_repo_path(repo_path) {
            if path_os != OsKind::current() {
                return Err(StorageError::InvalidPath(format!(
                    "Cannot delete {} desktop preferences from {}.",
                    path_os.label(),
                    OsKind::current().label()
                )));
            }
            let prefs_path = self.desktop_preferences_file();
            if prefs_path.is_file() {
                fs::remove_file(&prefs_path)?;
            }
            let pill_path = self.pill_config_file();
            if pill_path.is_file() {
                fs::remove_file(&pill_path)?;
            }
            return Ok(());
        }
        if let Some(note_rel) = repo_path.strip_prefix("notes/") {
            let full = self.resolve_vault_path(note_rel)?;
            if full.is_file() {
                fs::remove_file(&full)?;
            }
        }
        Ok(())
    }

    pub fn read_synced_file_text(&self, repo_path: &str) -> StorageResult<String> {
        let bytes = self.read_synced_file_bytes(repo_path)?;
        Ok(String::from_utf8_lossy(&bytes).to_string())
    }
}

pub fn has_hidden_component(path: &Path) -> bool {
    path.components().any(|c| match c {
        Component::Normal(s) => s.to_str().is_some_and(|name| name.starts_with('.')),
        _ => false,
    })
}

pub fn validate_terminal_profiles_value(value: &serde_json::Value) -> StorageResult<()> {
    let arr = value.as_array().ok_or_else(|| {
        StorageError::InvalidPath("Terminal profiles must be a JSON array.".to_string())
    })?;
    if arr.len() > MAX_TERMINAL_PROFILES {
        return Err(StorageError::InvalidPath(format!(
            "Too many terminal profiles (max {}).",
            MAX_TERMINAL_PROFILES
        )));
    }
    for (idx, item) in arr.iter().enumerate() {
        let obj = item.as_object().ok_or_else(|| {
            StorageError::InvalidPath(format!(
                "Terminal profile at index {} must be an object.",
                idx
            ))
        })?;
        let id = obj.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
        let name = obj
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if id.is_empty() || name.is_empty() {
            return Err(StorageError::InvalidPath(format!(
                "Terminal profile at index {} requires non-empty string 'id' and 'name'.",
                idx
            )));
        }
        let panes = obj.get("panes").and_then(|v| v.as_array()).ok_or_else(|| {
            StorageError::InvalidPath(format!(
                "Terminal profile '{}' must contain a 'panes' array.",
                name
            ))
        })?;
        if panes.len() > MAX_PANES_PER_PROFILE {
            return Err(StorageError::InvalidPath(format!(
                "Terminal profile '{}' has too many panes (max {}).",
                name, MAX_PANES_PER_PROFILE
            )));
        }
        for pane in panes {
            let pobj = pane.as_object().ok_or_else(|| {
                StorageError::InvalidPath(format!(
                    "Pane entry in profile '{}' must be an object.",
                    name
                ))
            })?;
            if let Some(shells) = pobj.get("shells") {
                let sobj = shells.as_object().ok_or_else(|| {
                    StorageError::InvalidPath(format!(
                        "Pane 'shells' in profile '{}' must be an object.",
                        name
                    ))
                })?;
                for (os_key, os_val) in sobj {
                    if !matches!(os_key.as_str(), "windows" | "macos" | "linux") {
                        return Err(StorageError::InvalidPath(format!(
                            "Pane 'shells' in profile '{}' has unsupported OS key '{}'.",
                            name, os_key
                        )));
                    }
                    if !os_val.is_string() {
                        return Err(StorageError::InvalidPath(format!(
                            "Pane 'shells.{}' in profile '{}' must be a string.",
                            os_key, name
                        )));
                    }
                }
            }
            if let Some(steps) = pobj.get("steps") {
                let sarr = steps.as_array().ok_or_else(|| {
                    StorageError::InvalidPath(format!(
                        "Pane 'steps' in profile '{}' must be an array.",
                        name
                    ))
                })?;
                if sarr.len() > MAX_STEPS_PER_PANE {
                    return Err(StorageError::InvalidPath(format!(
                        "Pane in profile '{}' has too many steps (max {}).",
                        name, MAX_STEPS_PER_PANE
                    )));
                }
            }
        }
    }
    Ok(())
}

pub fn validate_bookmarks_value(value: &serde_json::Value) -> StorageResult<()> {
    let arr = value
        .as_array()
        .ok_or_else(|| StorageError::InvalidPath("Bookmarks must be a JSON array.".to_string()))?;
    if arr.len() > MAX_BOOKMARKS {
        return Err(StorageError::InvalidPath(format!(
            "Too many bookmarks (max {}).",
            MAX_BOOKMARKS
        )));
    }
    for (idx, item) in arr.iter().enumerate() {
        let obj = item.as_object().ok_or_else(|| {
            StorageError::InvalidPath(format!("Bookmark at index {} must be an object.", idx))
        })?;
        let id = obj.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
        if id.is_empty() || id.len() > 128 {
            return Err(StorageError::InvalidPath(format!(
                "Bookmark at index {} requires a valid string 'id'.",
                idx
            )));
        }
        let url = obj.get("url").and_then(|v| v.as_str()).unwrap_or("").trim();
        if url.is_empty() || url.len() > MAX_BOOKMARK_URL_LEN {
            return Err(StorageError::InvalidPath(format!(
                "Bookmark at index {} requires a valid HTTP(S) 'url'.",
                idx
            )));
        }
        let parsed = reqwest::Url::parse(url).map_err(|_| {
            StorageError::InvalidPath(format!(
                "Bookmark at index {} has an invalid URL: '{}'.",
                idx, url
            ))
        })?;
        if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
            return Err(StorageError::InvalidPath(format!(
                "Bookmark at index {} must use http:// or https://.",
                idx
            )));
        }
        if let Some(title) = obj.get("title") {
            if !title.is_string() {
                return Err(StorageError::InvalidPath(format!(
                    "Bookmark '{}' field 'title' must be a string.",
                    id
                )));
            }
        }
        if let Some(group) = obj.get("group") {
            if !group.is_string() {
                return Err(StorageError::InvalidPath(format!(
                    "Bookmark '{}' field 'group' must be a string.",
                    id
                )));
            }
        }
        if let Some(note) = obj.get("note") {
            if !note.is_string() {
                return Err(StorageError::InvalidPath(format!(
                    "Bookmark '{}' field 'note' must be a string.",
                    id
                )));
            }
        }
        if let Some(pinned) = obj.get("pinned") {
            if !pinned.is_boolean() {
                return Err(StorageError::InvalidPath(format!(
                    "Bookmark '{}' field 'pinned' must be a boolean.",
                    id
                )));
            }
        }
    }
    Ok(())
}

/// Forces `askBeforeRun = true` and `askBeforeRunOnStartup = true` on any profile
/// that is newly added or changed compared to the existing local profiles.
pub fn enforce_confirm_on_changed_profiles(
    current: Option<&serde_json::Value>,
    incoming: &serde_json::Value,
) -> StorageResult<serde_json::Value> {
    validate_terminal_profiles_value(incoming)?;
    let mut existing_by_id: BTreeMap<String, &serde_json::Value> = BTreeMap::new();
    if let Some(serde_json::Value::Array(curr_arr)) = current {
        for item in curr_arr {
            if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                existing_by_id.insert(id.to_string(), item);
            }
        }
    }

    let arr = incoming.as_array().unwrap();
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let mut cloned = item.clone();
        let id = cloned
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or_default();
        let unchanged = existing_by_id.get(id).is_some_and(|prev| *prev == item);
        if !unchanged {
            if let Some(obj) = cloned.as_object_mut() {
                obj.insert("askBeforeRun".to_string(), serde_json::Value::Bool(true));
                obj.insert(
                    "askBeforeRunOnStartup".to_string(),
                    serde_json::Value::Bool(true),
                );
            }
        }
        out.push(cloned);
    }
    Ok(serde_json::Value::Array(out))
}

fn ensure_within_vault(vault: &Path, candidate: &Path) -> StorageResult<()> {
    let vault_canon = fs::canonicalize(vault).map_err(|_| {
        StorageError::InvalidPath("Vault directory is unavailable or invalid".to_string())
    })?;
    let mut probe = candidate;
    loop {
        if let Ok(meta) = fs::symlink_metadata(probe) {
            if is_reparse_or_symlink(&meta) {
                let target_canon = fs::canonicalize(probe).map_err(|_| {
                    StorageError::InvalidPath(
                        "Path traversal via symlink or junction outside vault is forbidden"
                            .to_string(),
                    )
                })?;
                if !target_canon.starts_with(&vault_canon) {
                    return Err(StorageError::InvalidPath(
                        "Path traversal outside vault is forbidden".to_string(),
                    ));
                }
            }
            let probe_canon = fs::canonicalize(probe).map_err(|_| {
                StorageError::InvalidPath(
                    "Unable to verify path containment within vault".to_string(),
                )
            })?;
            if !probe_canon.starts_with(&vault_canon) {
                return Err(StorageError::InvalidPath(
                    "Path traversal outside vault is forbidden".to_string(),
                ));
            }
            break;
        }
        match probe.parent() {
            Some(parent) if parent != probe => probe = parent,
            _ => break,
        }
    }
    Ok(())
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

pub fn sanitize_rel_path(input: &str) -> StorageResult<String> {
    let normalized = input.trim().replace('\\', "/");
    let trimmed = normalized.trim_start_matches('/');
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err(StorageError::InvalidPath(
            "Path cannot be empty".to_string(),
        ));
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
                    return Err(StorageError::InvalidPath(
                        "Drive prefixes are not allowed".to_string(),
                    ));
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
        return Err(StorageError::InvalidPath(
            "Path cannot be empty".to_string(),
        ));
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

fn count_and_snippet(
    line: &str,
    raw_query: &str,
    query_needle: &str,
    match_case: bool,
) -> (usize, String) {
    if query_needle.is_empty() {
        return (0, String::new());
    }
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return (0, String::new());
    }

    let (count, first_char_idx) = if match_case {
        let mut count = 0usize;
        let mut first_byte = None;
        for (pos, _) in trimmed.match_indices(raw_query) {
            if first_byte.is_none() {
                first_byte = Some(pos);
            }
            count += 1;
        }
        let first_char = first_byte
            .map(|b| trimmed[..b].chars().count())
            .unwrap_or(0);
        (count, first_char)
    } else {
        let hay_low = trimmed.to_lowercase();
        let mut count = 0usize;
        let mut first_byte = None;
        for (pos, _) in hay_low.match_indices(query_needle) {
            if first_byte.is_none() {
                first_byte = Some(pos);
            }
            count += 1;
        }
        let first_char = first_byte
            .map(|b| hay_low[..b].chars().count())
            .unwrap_or(0);
        (count, first_char)
    };

    if count == 0 {
        return (0, String::new());
    }

    let chars: Vec<char> = trimmed.chars().collect();
    let max_window = 132usize;
    if chars.len() <= max_window {
        return (count, trimmed.to_string());
    }

    let context_before = 38usize;
    let start = first_char_idx.saturating_sub(context_before);
    let end = (start + max_window).min(chars.len());
    let start = if end == chars.len() {
        end.saturating_sub(max_window)
    } else {
        start
    };
    let mut snippet = String::new();
    if start > 0 {
        snippet.push('…');
    }
    for ch in &chars[start..end] {
        snippet.push(*ch);
    }
    if end < chars.len() {
        snippet.push('…');
    }
    (count, snippet)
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

fn build_tree(root: &Path, current: &Path, depth: usize) -> StorageResult<Vec<VaultEntry>> {
    if depth >= MAX_TREE_DEPTH {
        return Ok(Vec::new());
    }
    let mut dirs = Vec::new();
    let mut files = Vec::new();

    let entries = match fs::read_dir(current) {
        Ok(it) => it,
        Err(err) if depth > 0 => {
            eprintln!(
                "Skipping unreadable vault directory {}: {err}",
                current.display()
            );
            return Ok(Vec::new());
        }
        Err(err) => return Err(err.into()),
    };

    for entry in entries {
        let Ok(entry) = entry else {
            continue;
        };
        let path = entry.path();
        let file_name = entry.file_name().to_string_lossy().to_string();
        if file_name.starts_with('.') {
            continue;
        }
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if is_reparse_or_symlink(&meta) {
            continue;
        }
        let rel = path
            .strip_prefix(root)
            .map(path_to_unix_string)
            .unwrap_or_else(|_| file_name.clone());

        if meta.is_dir() {
            let children = build_tree(root, &path, depth + 1)?;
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
    fn search_notes_supports_global_and_scoped_content_search() {
        let tmp = TempDir::new().unwrap();
        let mgr = StorageManager::new(tmp.path().to_path_buf()).unwrap();
        mgr.create_note("Recipes/Apple Pie", Some("# Pie\nBake with fresh apple."))
            .unwrap();
        mgr.create_note(
            "Work/Groceries",
            Some("Buy green Apple and bananas\nNo citrus"),
        )
        .unwrap();
        mgr.create_note("Archive/Old.mdx", Some("apple cider notes from last year"))
            .unwrap();
        mgr.create_note("Unrelated", Some("Nothing matches here"))
            .unwrap();

        let global = mgr
            .search_notes(&NoteSearchRequest {
                query: "apple".to_string(),
                match_case: false,
                scope_folders: vec![],
                scope_files: vec![],
                max_results: None,
                max_matches_per_note: None,
            })
            .unwrap();
        assert_eq!(global.len(), 3);
        assert_eq!(global[0].path, "Recipes/Apple Pie.md");
        assert!(global[0].title_matched);
        assert_eq!(global[0].match_count, 1);

        let folder_scoped = mgr
            .search_notes(&NoteSearchRequest {
                query: "apple".to_string(),
                match_case: true,
                scope_folders: vec!["Work".to_string()],
                scope_files: vec![],
                max_results: None,
                max_matches_per_note: None,
            })
            .unwrap();
        assert!(folder_scoped.is_empty());

        let file_scoped = mgr
            .search_notes(&NoteSearchRequest {
                query: "Apple".to_string(),
                match_case: true,
                scope_folders: vec![],
                scope_files: vec!["Work/Groceries.md".to_string()],
                max_results: None,
                max_matches_per_note: None,
            })
            .unwrap();
        assert_eq!(file_scoped.len(), 1);
        assert_eq!(file_scoped[0].path, "Work/Groceries.md");
        assert_eq!(file_scoped[0].matches[0].line, 1);
    }

    #[test]
    fn sanitize_blocks_path_traversal() {
        assert!(sanitize_rel_path("../secret.md").is_err());
        assert!(sanitize_rel_path("notes/../../etc/passwd").is_err());
        assert!(sanitize_rel_path("C:\\Windows\\System32").is_err());
        assert!(sanitize_rel_path("").is_err());
        assert_eq!(
            sanitize_rel_path("Work\\Daily.md").unwrap(),
            "Work/Daily.md"
        );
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

        let created = mgr
            .create_note("Projects/Roadmap", Some("# Roadmap\n- v1"))
            .unwrap();
        assert_eq!(created.path, "Projects/Roadmap.md");

        let read = mgr.read_note("Projects/Roadmap.md").unwrap();
        assert_eq!(read.content, "# Roadmap\n- v1");

        let renamed = mgr
            .rename_entry("Projects/Roadmap.md", "Projects/Plan")
            .unwrap();
        assert_eq!(renamed, "Projects/Plan.md");

        let syncable = mgr.collect_syncable_files().unwrap();
        assert!(syncable.contains_key("notes/Projects/Plan.md"));
        assert!(syncable.contains_key("settings/app-settings.json"));

        mgr.delete_entry("Projects/Plan.md").unwrap();
        assert!(mgr.read_note("Projects/Plan.md").is_err());
    }

    #[test]
    fn pill_config_round_trip_and_excluded_from_sync() {
        let tmp = TempDir::new().unwrap();
        let mgr = StorageManager::new(tmp.path().to_path_buf()).unwrap();

        let initial = mgr.get_pill_config().unwrap();
        assert!(!initial.enabled);
        assert!(!initial.items.clock);
        assert!(!initial.items.storage);

        let mut updated = initial.clone();
        updated.enabled = true;
        updated.items.storage = true;
        updated.x = Some(1200);
        updated.y = Some(1040);
        mgr.save_pill_config(&updated).unwrap();

        let reloaded = mgr.get_pill_config().unwrap();
        assert_eq!(reloaded, updated);

        let syncable = mgr.collect_syncable_files().unwrap();
        assert!(!syncable.keys().any(|k| k.contains("pill")));
        let os_path = OsKind::current().desktop_preferences_repo_path();
        assert!(syncable.contains_key(os_path));
        let exported: DesktopPreferences =
            serde_json::from_slice(&syncable[os_path]).unwrap();
        let exported_pill = exported.pill.expect("pill exported inside desktop prefs");
        assert!(exported_pill.enabled);
        assert!(exported_pill.items.storage);
        assert_eq!(exported_pill.x, None);
        assert_eq!(exported_pill.y, None);

        fs::write(
            mgr.pill_config_file(),
            r#"{"enabled":true,"itemOrder":["gpu","retired","clock"]}"#,
        )
        .unwrap();
        let legacy = mgr.get_pill_config().unwrap();
        assert!(legacy.enabled);
        use crate::models::PillItemId;
        assert_eq!(legacy.item_order, vec![PillItemId::Gpu, PillItemId::Clock]);

        // Partial JSON gracefully uses defaults for omitted fields
        fs::write(mgr.pill_config_file(), r#"{"enabled": true}"#).unwrap();
        let partial = mgr.get_pill_config().unwrap();
        assert!(partial.enabled);
        assert!(partial.items.cpu);
        assert!(partial.use_24_hour);
    }

    #[test]
    fn terminal_profiles_sync_round_trip_and_validate_array() {
        let tmp = TempDir::new().unwrap();
        let mgr = StorageManager::new(tmp.path().to_path_buf()).unwrap();

        assert!(mgr.get_terminal_profiles().unwrap().is_none());
        let initial_files = mgr.collect_syncable_files().unwrap();
        assert!(!initial_files.contains_key("settings/terminal-profiles.json"));

        let profiles = serde_json::json!([
            { "id": "p1", "name": "Open Frontend and Backend", "split": true, "panes": [] }
        ]);
        mgr.save_terminal_profiles(&profiles).unwrap();
        assert_eq!(mgr.get_terminal_profiles().unwrap(), Some(profiles.clone()));

        let syncable = mgr.collect_syncable_files().unwrap();
        assert!(syncable.contains_key("settings/terminal-profiles.json"));
        assert!(!syncable
            .keys()
            .any(|k| k.contains("Roots") || k.contains("directories")));

        let remote_profiles = serde_json::json!([
            { "id": "p2", "name": "Remote Stack", "split": false, "panes": [] }
        ]);
        mgr.write_synced_file(
            "settings/terminal-profiles.json",
            serde_json::to_string(&remote_profiles).unwrap().as_bytes(),
        )
        .unwrap();
        assert_eq!(mgr.get_terminal_profiles().unwrap(), Some(remote_profiles));

        assert!(mgr
            .save_terminal_profiles(&serde_json::json!({ "not": "array" }))
            .is_err());

        mgr.delete_synced_file("settings/terminal-profiles.json")
            .unwrap();
        assert!(mgr.get_terminal_profiles().unwrap().is_none());
    }

    #[test]
    fn bookmarks_sync_round_trip_and_validate_urls() {
        let tmp = TempDir::new().unwrap();
        let mgr = StorageManager::new(tmp.path().to_path_buf()).unwrap();

        assert!(mgr.get_bookmarks().unwrap().is_none());
        let initial_files = mgr.collect_syncable_files().unwrap();
        assert!(!initial_files.contains_key("settings/bookmarks.json"));

        let bookmarks = serde_json::json!([
            {
                "id": "b1",
                "title": "GitHub",
                "url": "https://github.com",
                "group": "Dev",
                "pinned": true
            }
        ]);
        mgr.save_bookmarks(&bookmarks).unwrap();
        assert_eq!(mgr.get_bookmarks().unwrap(), Some(bookmarks.clone()));

        let syncable = mgr.collect_syncable_files().unwrap();
        assert!(syncable.contains_key("settings/bookmarks.json"));

        let remote_bookmarks = serde_json::json!([
            {
                "id": "b2",
                "title": "Docs",
                "url": "http://localhost:3000/docs",
                "pinned": false
            }
        ]);
        mgr.write_synced_file(
            "settings/bookmarks.json",
            serde_json::to_string(&remote_bookmarks).unwrap().as_bytes(),
        )
        .unwrap();
        assert_eq!(mgr.get_bookmarks().unwrap(), Some(remote_bookmarks));

        // Reject non-array and non-HTTP(S) URLs
        assert!(mgr
            .save_bookmarks(&serde_json::json!({ "not": "array" }))
            .is_err());
        assert!(mgr
            .save_bookmarks(&serde_json::json!([
                { "id": "bad", "url": "javascript:alert(1)" }
            ]))
            .is_err());
        assert!(mgr
            .save_bookmarks(&serde_json::json!([
                { "id": "bad2", "url": "file:///etc/passwd" }
            ]))
            .is_err());

        mgr.delete_synced_file("settings/bookmarks.json").unwrap();
        assert!(mgr.get_bookmarks().unwrap().is_none());
    }

    #[test]
    fn hidden_nested_files_excluded_and_single_file_read_works() {
        let tmp = TempDir::new().unwrap();
        let mgr = StorageManager::new(tmp.path().to_path_buf()).unwrap();
        let hidden_dir = mgr.active_vault_dir().join("Work");
        fs::create_dir_all(&hidden_dir).unwrap();
        fs::write(hidden_dir.join(".draft.md"), "secret").unwrap();
        mgr.create_note("Work/Public", Some("hello")).unwrap();

        let syncable = mgr.collect_syncable_files().unwrap();
        assert!(!syncable.contains_key("notes/Work/.draft.md"));
        assert!(syncable.contains_key("notes/Work/Public.md"));
        assert_eq!(
            mgr.read_synced_file_text("notes/Work/Public.md").unwrap(),
            "hello"
        );
    }

    #[test]
    fn synced_settings_preserve_local_security_fields_and_profiles_require_confirm() {
        let tmp = TempDir::new().unwrap();
        let mgr = StorageManager::new(tmp.path().to_path_buf()).unwrap();
        let mut local = mgr.get_settings().unwrap();
        local.github_client_id = "local-client".to_string();
        local.sync_conflict_strategy = Some("ask".to_string());
        local.close_behavior = Some("saveAndClose".to_string());
        local.minimize_to_tray = false;
        mgr.save_settings(&local).unwrap();

        let exported = mgr.synced_settings_bytes().unwrap();
        let exported_val: serde_json::Value = serde_json::from_slice(&exported).unwrap();
        assert_eq!(exported_val["githubClientId"], "");
        assert_eq!(exported_val["restoreNoteTabs"], true);

        let incoming = serde_json::json!({
            "theme": "ocean",
            "editorMode": "preview",
            "fontSize": 16,
            "minimizeToTray": true,
            "closeBehavior": "closeWithoutSaving",
            "restoreNoteTabs": false,
            "syncConflictStrategy": "preferRemote",
            "githubClientId": "attacker-client"
        });
        mgr.write_synced_file(
            "settings/app-settings.json",
            serde_json::to_vec(&incoming).unwrap().as_slice(),
        )
        .unwrap();
        let after = mgr.get_settings().unwrap();
        assert_eq!(after.theme, "ocean");
        assert_eq!(after.github_client_id, "local-client");
        assert_eq!(after.sync_conflict_strategy.as_deref(), Some("ask"));
        assert_eq!(after.close_behavior.as_deref(), Some("saveAndClose"));
        assert!(!after.minimize_to_tray);
        assert!(!after.restore_note_tabs);

        let curr_profiles = serde_json::json!([
            { "id": "p1", "name": "Same", "askBeforeRun": false, "panes": [] }
        ]);
        let next_profiles = serde_json::json!([
            { "id": "p1", "name": "Same", "askBeforeRun": false, "panes": [] },
            { "id": "p2", "name": "New", "askBeforeRun": false, "askBeforeRunOnStartup": false, "panes": [] }
        ]);
        let hardened =
            enforce_confirm_on_changed_profiles(Some(&curr_profiles), &next_profiles).unwrap();
        assert_eq!(hardened[0]["askBeforeRun"], false);
        assert_eq!(hardened[1]["askBeforeRun"], true);
        assert_eq!(hardened[1]["askBeforeRunOnStartup"], true);

        let bad_profile = serde_json::json!([{ "id": "x" }]);
        assert!(validate_terminal_profiles_value(&bad_profile).is_err());

        let valid_shells = serde_json::json!([{
            "id": "p-shells",
            "name": "Cross OS",
            "panes": [{
                "name": "Dev",
                "cwd": "",
                "shell": "",
                "shells": { "windows": "pwsh", "macos": "zsh", "linux": "bash" },
                "command": ""
            }]
        }]);
        assert!(validate_terminal_profiles_value(&valid_shells).is_ok());

        let bad_shells_os = serde_json::json!([{
            "id": "p-bad-os",
            "name": "Bad OS",
            "panes": [{
                "name": "Dev",
                "shells": { "solaris": "sh" }
            }]
        }]);
        assert!(validate_terminal_profiles_value(&bad_shells_os).is_err());

        let bad_shells_type = serde_json::json!([{
            "id": "p-bad-type",
            "name": "Bad Type",
            "panes": [{
                "name": "Dev",
                "shells": { "macos": 123 }
            }]
        }]);
        assert!(validate_terminal_profiles_value(&bad_shells_type).is_err());

        // Missing vault directory must fail closed in ensure_within_vault
        let missing = tmp.path().join("missing-vault");
        assert!(ensure_within_vault(&missing, &tmp.path().join("outside.md")).is_err());
    }

    #[test]
    fn desktop_preferences_os_isolation_legacy_merge_and_clamping() {
        use crate::models::{BackdropPreferences, LookPreferences};
        let tmp = TempDir::new().unwrap();
        let mgr = StorageManager::new(tmp.path().to_path_buf()).unwrap();

        // Save local pill with monitor coordinates
        let mut pill = mgr.get_pill_config().unwrap();
        pill.enabled = true;
        pill.x = Some(1440);
        pill.y = Some(920);
        mgr.save_pill_config(&pill).unwrap();

        // Partial save preserves pill and normalizes out-of-range values
        let patch = DesktopPreferences {
            pill: None,
            opacity: Some(0.1), // clamped to 0.45
            backdrop: Some(BackdropPreferences {
                image_enabled: true,
                image_fit: "invalid-fit".to_string(),
                image_opacity: 2.5,
                image_blur: 99,
                animation: "future-preset".to_string(),
                animation_speed: "warp".to_string(),
                animation_intensity: -1.0,
            }),
            look: Some(LookPreferences {
                font: "ComicSans".to_string(),
                leading: 5.0,
                width: 10,
                density: "huge".to_string(),
                radius: "oval".to_string(),
            }),
            zoom: Some(9.0), // clamped to 2.0
        };
        let saved = mgr.save_desktop_preferences(&patch, true).unwrap();
        assert_eq!(saved.opacity, Some(0.45));
        assert_eq!(saved.zoom, Some(2.0));
        let b = saved.backdrop.unwrap();
        assert_eq!(b.image_fit, "cover");
        assert_eq!(b.image_opacity, 1.0);
        assert_eq!(b.image_blur, 24);
        assert_eq!(b.animation, "none");
        assert_eq!(b.animation_speed, "normal");
        assert_eq!(b.animation_intensity, 0.1);
        let l = saved.look.unwrap();
        assert_eq!(l.font, "Default");
        assert_eq!(l.leading, 2.6);
        assert_eq!(l.width, 40);
        assert_eq!(l.density, "normal");
        assert_eq!(l.radius, "default");
        assert_eq!(saved.pill.unwrap().x, Some(1440));

        // Incoming sync for current OS merges non-null fields, keeps local pill x/y, ignores unknown fields
        let current_path = OsKind::current().desktop_preferences_repo_path();
        let incoming = serde_json::json!({
            "pill": {
                "enabled": false,
                "style": "liquid-glass",
                "x": 10,
                "y": 20,
                "futureField": "ignored"
            },
            "opacity": 0.88,
            "unknownTopLevel": 42
        });
        mgr.write_synced_file(
            current_path,
            serde_json::to_vec(&incoming).unwrap().as_slice(),
        )
        .unwrap();
        let after = mgr.get_desktop_preferences().unwrap();
        assert_eq!(after.opacity, Some(0.88));
        assert_eq!(after.zoom, Some(2.0)); // untouched because omitted in incoming
        let after_pill = after.pill.unwrap();
        assert!(!after_pill.enabled);
        assert_eq!(after_pill.style, crate::models::PillStyle::LiquidGlass);
        assert_eq!(after_pill.x, Some(1440)); // local monitor coordinate preserved
        assert_eq!(after_pill.y, Some(920));

        // Synced bytes strip x/y so dragging the pill never triggers sync churn
        let exported: serde_json::Value =
            serde_json::from_slice(&mgr.synced_desktop_preferences_bytes().unwrap()).unwrap();
        assert!(exported["pill"].get("x").is_none());
        assert!(exported["pill"].get("y").is_none());

        // Other OS paths are strictly rejected on read, write, and delete
        for os in [OsKind::Windows, OsKind::Macos, OsKind::Linux] {
            if os == OsKind::current() {
                continue;
            }
            let other = os.desktop_preferences_repo_path();
            assert!(mgr.read_synced_file_bytes(other).is_err());
            assert!(mgr.write_synced_file(other, b"{}").is_err());
            assert!(mgr.delete_synced_file(other).is_err());
        }
    }

    #[test]
    fn settings_cache_and_streaming_hashes_stay_consistent() {
        let dir = tempfile::tempdir().unwrap();
        let mgr = StorageManager::new(dir.path().to_path_buf()).unwrap();
        let mut settings = mgr.get_settings().unwrap();
        assert_ne!(settings.theme, "nord");
        settings.theme = "nord".to_string();
        mgr.save_settings(&settings).unwrap();
        assert_eq!(mgr.get_settings().unwrap().theme, "nord");

        mgr.create_note("HashCheck.md", Some("hello streaming sha256"))
            .unwrap();
        let files = mgr.collect_syncable_files().unwrap();
        let expected: BTreeMap<String, String> = files
            .iter()
            .map(|(k, v)| (k.clone(), sha256_hex(v)))
            .collect();
        let actual = mgr.collect_syncable_hashes().unwrap();
        assert_eq!(actual, expected);
    }
}
