use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OsKind {
    Windows,
    Macos,
    Linux,
}

impl OsKind {
    pub fn current() -> Self {
        #[cfg(target_os = "windows")]
        {
            Self::Windows
        }
        #[cfg(target_os = "macos")]
        {
            Self::Macos
        }
        #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
        {
            Self::Linux
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Windows => "Windows",
            Self::Macos => "macOS",
            Self::Linux => "Linux",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultEntry {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub modified_at: String,
    pub size: u64,
    #[serde(default)]
    pub children: Vec<VaultEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteDocument {
    pub path: String,
    pub name: String,
    pub content: String,
    pub modified_at: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OsPaths {
    pub windows: Option<String>,
    pub macos: Option<String>,
}

impl OsPaths {
    pub fn resolve_for(&self, os: OsKind) -> Option<&str> {
        match os {
            OsKind::Windows => self.windows.as_deref().filter(|s| !s.trim().is_empty()),
            OsKind::Macos => self.macos.as_deref().filter(|s| !s.trim().is_empty()),
            OsKind::Linux => self
                .macos
                .as_deref()
                .or(self.windows.as_deref())
                .filter(|s| !s.trim().is_empty()),
        }
    }

    #[cfg(test)]
    pub fn set_for(&mut self, os: OsKind, path: String) {
        let trimmed = path.trim().to_string();
        let val = if trimmed.is_empty() { None } else { Some(trimmed) };
        match os {
            OsKind::Windows => self.windows = val,
            OsKind::Macos | OsKind::Linux => self.macos = val,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderBookmark {
    pub id: String,
    pub name: String,
    #[serde(default = "default_category")]
    pub category: String,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub paths: OsPaths,
    pub preferred_editor: Option<String>,
    pub last_opened_at: Option<String>,
}

fn default_category() -> String {
    "General".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderBookmarkStatus {
    pub id: String,
    pub resolved_path: Option<String>,
    pub exists: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_editor_mode")]
    pub editor_mode: String,
    #[serde(default = "default_font_size")]
    pub font_size: u16,
    #[serde(default = "default_editor_cmd")]
    pub default_editor: String,
    #[serde(default)]
    pub vault_path: Option<String>,
    #[serde(default)]
    pub minimize_to_tray: bool,
    #[serde(default)]
    pub close_behavior: Option<String>,
    #[serde(default)]
    pub auto_sync_on_start: bool,
    #[serde(default = "default_auto_sync_interval")]
    pub auto_sync_interval_secs: u64,
    #[serde(default)]
    pub sync_conflict_strategy: Option<String>,
    #[serde(default)]
    pub github_client_id: String,
    #[serde(default)]
    pub bookmarks: Vec<FolderBookmark>,
}

fn default_theme() -> String {
    "dark".to_string()
}

fn default_editor_mode() -> String {
    "split".to_string()
}

fn default_font_size() -> u16 {
    15
}

fn default_editor_cmd() -> String {
    "code".to_string()
}

fn default_auto_sync_interval() -> u64 {
    0
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: default_theme(),
            editor_mode: default_editor_mode(),
            font_size: default_font_size(),
            default_editor: default_editor_cmd(),
            vault_path: None,
            minimize_to_tray: false,
            close_behavior: None,
            auto_sync_on_start: false,
            auto_sync_interval_secs: default_auto_sync_interval(),
            sync_conflict_strategy: None,
            github_client_id: option_env!("RBOX_GITHUB_CLIENT_ID")
                .unwrap_or("")
                .to_string(),
            bookmarks: Vec::new(),
        }
    }
}

impl AppSettings {
    pub fn effective_close_behavior(&self) -> &str {
        match self.close_behavior.as_deref() {
            Some("tray") => "tray",
            Some("closeWithoutSaving") => "closeWithoutSaving",
            Some("saveAndClose") => "saveAndClose",
            _ if self.minimize_to_tray => "tray",
            _ => "saveAndClose",
        }
    }

    pub fn effective_sync_strategy(&self) -> &str {
        match self.sync_conflict_strategy.as_deref() {
            Some("preferLocal") => "preferLocal",
            Some("preferRemote") => "preferRemote",
            _ => "ask",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubUser {
    pub login: String,
    pub name: Option<String>,
    pub avatar_url: String,
    pub html_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubRepo {
    pub id: u64,
    pub name: String,
    pub full_name: String,
    pub owner_login: String,
    pub private: bool,
    pub default_branch: String,
    pub html_url: String,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCodeStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevicePollResult {
    pub status: String,
    pub user: Option<GitHubUser>,
    pub message: Option<String>,
    pub interval: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRepoTarget {
    pub owner: String,
    pub repo: String,
    pub branch: String,
    pub private: bool,
    pub html_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncHistoryEntry {
    pub id: String,
    pub timestamp: String,
    pub status: String,
    pub summary: String,
    pub pushed_count: usize,
    pub pulled_count: usize,
    pub commit_sha: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncState {
    pub repo: Option<SyncRepoTarget>,
    pub last_commit_sha: Option<String>,
    pub last_synced_at: Option<String>,
    #[serde(default)]
    pub synced_hashes: BTreeMap<String, String>,
    #[serde(default)]
    pub synced_remote_shas: BTreeMap<String, String>,
    #[serde(default)]
    pub history: Vec<SyncHistoryEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStep {
    pub label: String,
    pub status: String,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictItem {
    pub repo_path: String,
    pub display_name: String,
    pub local_content: String,
    pub remote_content: String,
    pub local_hash: String,
    pub remote_hash: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ConflictResolution {
    KeepLocal,
    KeepRemote,
    KeepBoth,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub status: String,
    pub message: String,
    pub pushed_count: usize,
    pub pulled_count: usize,
    pub deleted_local_count: usize,
    pub deleted_remote_count: usize,
    pub commit_sha: Option<String>,
    pub steps: Vec<SyncStep>,
    pub conflicts: Vec<ConflictItem>,
    pub synced_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatusSummary {
    pub connected: bool,
    pub user: Option<GitHubUser>,
    pub repo: Option<SyncRepoTarget>,
    pub last_synced_at: Option<String>,
    pub pending_local_changes: usize,
    pub history: Vec<SyncHistoryEntry>,
    pub current_os: OsKind,
    pub current_os_label: String,
    pub vault_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchInfo {
    pub name: String,
    pub sha: String,
    pub is_current: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitInfo {
    pub sha: String,
    pub short_sha: String,
    pub message: String,
    pub author: String,
    pub date: String,
    pub html_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitSettingsPreview {
    pub sha: String,
    pub has_settings: bool,
    pub settings_json: Option<String>,
    pub settings: Option<AppSettings>,
    pub note_count: usize,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn os_paths_resolve_per_platform() {
        let mut paths = OsPaths::default();
        paths.set_for(OsKind::Windows, "  D:\\Github\\dev-rbox  ".to_string());
        paths.set_for(OsKind::Macos, "/Users/dev/Github/dev-rbox".to_string());

        assert_eq!(paths.resolve_for(OsKind::Windows), Some("D:\\Github\\dev-rbox"));
        assert_eq!(paths.resolve_for(OsKind::Macos), Some("/Users/dev/Github/dev-rbox"));

        paths.set_for(OsKind::Windows, "   ".to_string());
        assert_eq!(paths.resolve_for(OsKind::Windows), None);
    }

    #[test]
    fn default_settings_are_valid() {
        let settings = AppSettings::default();
        assert_eq!(settings.theme, "dark");
        assert_eq!(settings.editor_mode, "split");
        assert_eq!(settings.default_editor, "code");
        assert!(settings.bookmarks.is_empty());
    }
}
