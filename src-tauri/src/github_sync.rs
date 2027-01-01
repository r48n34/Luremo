use crate::auth::{extract_github_message, http_client, APP_USER_AGENT};
use crate::models::{
    AppSettings, CommitSettingsPreview, ConflictItem, ConflictResolution, DesktopPreferences,
    GitBranchInfo, GitCommitInfo, GitHubRepo, OsKind, SyncHistoryEntry, SyncRepoTarget, SyncReport,
    SyncStep,
};
use crate::storage::{
    enforce_confirm_on_changed_profiles, has_hidden_component, is_seeded_default_note, sha256_hex,
    validate_terminal_profiles_value, StorageManager,
};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::Utc;
use reqwest::header::{ACCEPT, AUTHORIZATION, USER_AGENT};
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use uuid::Uuid;

#[cfg(test)]
#[path = "sync_fixture.rs"]
mod sync_fixture;
#[cfg(test)]
use sync_fixture::API_BASE;
#[cfg(not(test))]
const API_BASE: &str = "https://api.github.com";

fn short_sha(sha: &str) -> String {
    sha.chars().take(7).collect()
}

fn validate_github_slug(value: &str, label: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(format!("Invalid GitHub {} name.", label));
    }
    Ok(trimmed.to_string())
}

fn validate_branch_name(value: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('/')
        || trimmed.ends_with('/')
        || trimmed.contains("..")
        || trimmed.contains("//")
        || trimmed
            .chars()
            .any(|c| c.is_control() || matches!(c, '?' | '#' | '\\' | ' '))
    {
        return Err(format!("Invalid Git branch name '{}'.", trimmed));
    }
    Ok(trimmed.to_string())
}

fn encode_branch_path(branch: &str) -> Result<String, String> {
    let clean = validate_branch_name(branch)?;
    let encoded: Vec<String> = clean
        .split('/')
        .map(|seg| {
            let mut out = String::with_capacity(seg.len());
            for b in seg.bytes() {
                if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
                    out.push(b as char);
                } else {
                    out.push_str(&format!("%{:02X}", b));
                }
            }
            out
        })
        .collect();
    Ok(encoded.join("/"))
}

fn validate_sha(value: &str, label: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > 64 || !trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(format!("Invalid Git {} SHA.", label));
    }
    Ok(trimmed.to_string())
}

fn compute_written_hash(storage: &StorageManager, repo_path: &str, bytes: &[u8]) -> String {
    if repo_path == "settings/app-settings.json" {
        storage
            .synced_settings_bytes()
            .map(|b| sha256_hex(&b))
            .unwrap_or_else(|_| sha256_hex(bytes))
    } else if repo_path == "settings/terminal-profiles.json"
        || repo_path == "settings/bookmarks.json"
        || OsKind::from_desktop_preferences_repo_path(repo_path).is_some()
    {
        storage
            .read_synced_file_bytes(repo_path)
            .map(|b| sha256_hex(&b))
            .unwrap_or_else(|_| sha256_hex(bytes))
    } else {
        sha256_hex(bytes)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SyncAction {
    Noop,
    PushLocal,
    PullRemote,
    DeleteLocal,
    DeleteRemote,
    CheckContentConflict,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DiffPlan {
    pub actions: BTreeMap<String, SyncAction>,
}

/// Pure 3-way diff algorithm between current local hashes, remote Git blob SHAs,
/// and last-synced baseline maps, scoped to the specified OS.
pub fn compute_sync_plan_for_os(
    local_hashes: &BTreeMap<String, String>,
    remote_shas: &BTreeMap<String, String>,
    last_local_hashes: &BTreeMap<String, String>,
    last_remote_shas: &BTreeMap<String, String>,
    os: OsKind,
) -> DiffPlan {
    let mut all_paths = BTreeSet::new();
    for k in local_hashes.keys() {
        all_paths.insert(k.clone());
    }
    for k in remote_shas.keys() {
        all_paths.insert(k.clone());
    }
    for k in last_local_hashes.keys() {
        all_paths.insert(k.clone());
    }

    let mut actions = BTreeMap::new();

    for path in all_paths {
        if !is_managed_repo_path_for_os(&path, os) {
            continue;
        }
        let local_hash = local_hashes.get(&path);
        let remote_sha = remote_shas.get(&path);
        let prev_local = last_local_hashes.get(&path);
        let prev_remote = last_remote_shas.get(&path);
        let was_synced = prev_local.is_some() || prev_remote.is_some();

        let action = match (local_hash, remote_sha) {
            (Some(lh), Some(rs)) => {
                if !was_synced {
                    SyncAction::CheckContentConflict
                } else {
                    let local_changed = prev_local.map(|p| p != lh).unwrap_or(true);
                    let remote_changed = prev_remote.map(|p| p != rs).unwrap_or(true);
                    match (local_changed, remote_changed) {
                        (false, false) => SyncAction::Noop,
                        (true, false) => SyncAction::PushLocal,
                        (false, true) => SyncAction::PullRemote,
                        (true, true) => SyncAction::CheckContentConflict,
                    }
                }
            }
            (Some(lh), None) => {
                if !was_synced {
                    SyncAction::PushLocal
                } else {
                    let local_changed = prev_local.map(|p| p != lh).unwrap_or(true);
                    if local_changed {
                        // Preserve local edits over remote deletion
                        SyncAction::PushLocal
                    } else {
                        SyncAction::DeleteLocal
                    }
                }
            }
            (None, Some(rs)) => {
                if !was_synced {
                    SyncAction::PullRemote
                } else {
                    let remote_changed = prev_remote.map(|p| p != rs).unwrap_or(true);
                    if remote_changed {
                        // Preserve remote edits over local deletion
                        SyncAction::PullRemote
                    } else {
                        SyncAction::DeleteRemote
                    }
                }
            }
            (None, None) => SyncAction::Noop,
        };

        actions.insert(path, action);
    }

    DiffPlan { actions }
}

pub fn compute_sync_plan(
    local_hashes: &BTreeMap<String, String>,
    remote_shas: &BTreeMap<String, String>,
    last_local_hashes: &BTreeMap<String, String>,
    last_remote_shas: &BTreeMap<String, String>,
) -> DiffPlan {
    compute_sync_plan_for_os(
        local_hashes,
        remote_shas,
        last_local_hashes,
        last_remote_shas,
        OsKind::current(),
    )
}

pub fn is_managed_repo_path_for_os(path: &str, os: OsKind) -> bool {
    let lower = path.to_ascii_lowercase();
    if path == "settings/app-settings.json"
        || path == "settings/terminal-profiles.json"
        || path == "settings/bookmarks.json"
        || path == os.desktop_preferences_repo_path()
    {
        return true;
    }
    if let Some(rel) = path.strip_prefix("notes/") {
        return !rel.is_empty()
            && !has_hidden_component(Path::new(rel))
            && (lower.ends_with(".md") || lower.ends_with(".mdx"));
    }
    false
}

pub fn is_managed_repo_path(path: &str) -> bool {
    is_managed_repo_path_for_os(path, OsKind::current())
}

/// On the very first sync against an existing remote repository, untouched fresh-install
/// defaults should yield to the remote repository instead of triggering conflict prompts
/// or resurrecting deleted starter notes.
pub fn resolve_initial_sync_action(
    path: &str,
    action: SyncAction,
    local_bytes: Option<&[u8]>,
    remote_has_notes: bool,
    local_settings_are_default: bool,
) -> SyncAction {
    if path == "settings/app-settings.json"
        && action == SyncAction::CheckContentConflict
        && local_settings_are_default
    {
        return SyncAction::PullRemote;
    }

    if OsKind::from_desktop_preferences_repo_path(path).is_some()
        && action == SyncAction::CheckContentConflict
    {
        let local_default = local_bytes
            .and_then(|bytes| serde_json::from_slice::<DesktopPreferences>(bytes).ok())
            .map(|p| p.normalized().is_default_syncable())
            .unwrap_or(false);
        if local_default {
            return SyncAction::PullRemote;
        }
    }

    if (path == "settings/terminal-profiles.json" || path == "settings/bookmarks.json")
        && action == SyncAction::CheckContentConflict
    {
        let local_empty = local_bytes
            .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(bytes).ok())
            .and_then(|v| v.as_array().map(|arr| arr.is_empty()))
            .unwrap_or(false);
        if local_empty {
            return SyncAction::PullRemote;
        }
    }

    if let Some(bytes) = local_bytes {
        if is_seeded_default_note(path, bytes) {
            match action {
                SyncAction::CheckContentConflict => return SyncAction::PullRemote,
                SyncAction::PushLocal if remote_has_notes => return SyncAction::DeleteLocal,
                _ => {}
            }
        }
    }

    action
}

pub fn count_pending_local_changes(
    storage: &StorageManager,
    state: &crate::models::SyncState,
) -> Option<usize> {
    if state
        .vault_dir
        .as_deref()
        .is_some_and(|v| v != storage.active_vault_dir().to_string_lossy())
    {
        return None;
    }
    if state.repo.is_none() {
        return Some(0);
    }
    let local_hashes = storage.collect_syncable_hashes().ok()?;

    let mut count = 0usize;
    for (k, h) in &local_hashes {
        if !is_managed_repo_path(k) {
            continue;
        }
        if state.synced_hashes.get(k) != Some(h) {
            count += 1;
        }
    }
    for k in state.synced_hashes.keys() {
        if !is_managed_repo_path(k) {
            continue;
        }
        if !local_hashes.contains_key(k) {
            count += 1;
        }
    }
    Some(count)
}

#[cfg(test)]
fn require_token() -> Result<String, String> {
    Ok("fixture".into())
}

#[cfg(not(test))]
fn require_token() -> Result<String, String> {
    crate::auth::load_token()?
        .ok_or_else(|| "Not signed in to GitHub. Please sign in first.".to_string())
}

#[derive(Debug, Deserialize)]
struct RepoApiItem {
    id: u64,
    name: String,
    full_name: String,
    owner: RepoOwnerApi,
    private: bool,
    default_branch: Option<String>,
    html_url: String,
    updated_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RepoOwnerApi {
    login: String,
}

pub async fn list_repos() -> Result<Vec<GitHubRepo>, String> {
    let token = require_token()?;
    let client = http_client()?;
    let resp = client
        .get(format!(
            "{}/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator",
            API_BASE
        ))
        .header(ACCEPT, "application/vnd.github+json")
        .header(AUTHORIZATION, format!("Bearer {}", token))
        .header(USER_AGENT, APP_USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("Failed to fetch repositories: {}", e))?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Could not list repos: {}",
            extract_github_message(&body)
        ));
    }

    let items: Vec<RepoApiItem> = resp
        .json()
        .await
        .map_err(|e| format!("Invalid repo list payload: {}", e))?;

    Ok(items
        .into_iter()
        .map(|r| GitHubRepo {
            id: r.id,
            name: r.name,
            full_name: r.full_name,
            owner_login: r.owner.login,
            private: r.private,
            default_branch: r.default_branch.unwrap_or_else(|| "main".to_string()),
            html_url: r.html_url,
            updated_at: r.updated_at,
        })
        .collect())
}

pub async fn create_sync_repo(
    storage: &StorageManager,
    name: &str,
    is_private: bool,
    description: Option<&str>,
) -> Result<SyncRepoTarget, String> {
    let repo_name = name.trim();
    if repo_name.is_empty() {
        return Err("Repository name cannot be empty.".to_string());
    }

    let token = require_token()?;
    let client = http_client()?;
    let desc = description
        .map(|d| d.trim())
        .filter(|d| !d.is_empty())
        .unwrap_or("Personal notes and settings synced by Luremo");

    let resp = client
        .post(format!("{}/user/repos", API_BASE))
        .header(ACCEPT, "application/vnd.github+json")
        .header(AUTHORIZATION, format!("Bearer {}", token))
        .header(USER_AGENT, APP_USER_AGENT)
        .json(&serde_json::json!({
            "name": repo_name,
            "private": is_private,
            "description": desc,
            "auto_init": true
        }))
        .send()
        .await
        .map_err(|e| format!("Network error creating repository: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Failed to create repository (HTTP {}): {}",
            status.as_u16(),
            extract_github_message(&body)
        ));
    }

    let created: RepoApiItem = resp
        .json()
        .await
        .map_err(|e| format!("Invalid created repository response: {}", e))?;

    let target = SyncRepoTarget {
        owner: created.owner.login,
        repo: created.name,
        branch: created.default_branch.unwrap_or_else(|| "main".to_string()),
        private: created.private,
        html_url: created.html_url,
    };

    select_sync_repo(storage, target.clone())?;
    Ok(target)
}

pub fn select_sync_repo(
    storage: &StorageManager,
    mut target: SyncRepoTarget,
) -> Result<SyncRepoTarget, String> {
    target.owner = validate_github_slug(&target.owner, "owner")?;
    target.repo = validate_github_slug(&target.repo, "repository")?;
    target.branch = validate_branch_name(&target.branch)?;
    let mut state = storage.load_sync_state().map_err(|e| e.to_string())?;
    let changed_repo = state
        .repo
        .as_ref()
        .map(|r| r.owner != target.owner || r.repo != target.repo || r.branch != target.branch)
        .unwrap_or(true);
    state.repo = Some(target.clone());
    if changed_repo
        || state
            .vault_dir
            .as_deref()
            .is_some_and(|v| v != storage.active_vault_dir().to_string_lossy())
    {
        state.pending_reviews.clear();
        state.vault_dir = None;
        state.last_synced_at = None;
        state.last_commit_sha = None;
        state.synced_hashes.clear();
        state.synced_remote_shas.clear();
    }
    storage.save_sync_state(&state).map_err(|e| e.to_string())?;
    Ok(target)
}

#[derive(Debug, Deserialize)]
struct GitRefResponse {
    object: GitRefObject,
}

#[derive(Debug, Deserialize)]
struct GitRefObject {
    sha: String,
}

#[derive(Debug, Deserialize)]
struct GitCommitResponse {
    sha: String,
    tree: GitTreeRef,
}

#[derive(Debug, Deserialize)]
struct GitTreeRef {
    sha: String,
}

#[derive(Debug, Deserialize)]
struct GitTreeResponse {
    tree: Vec<GitTreeItem>,
    #[serde(default)]
    truncated: bool,
}

#[derive(Debug, Deserialize)]
struct GitTreeItem {
    path: String,
    #[serde(rename = "type")]
    item_type: String,
    sha: String,
}

#[derive(Debug, Deserialize)]
struct GitBlobResponse {
    content: String,
    encoding: String,
}

#[derive(Debug, Deserialize)]
struct CreateBlobResponse {
    sha: String,
}

#[derive(Debug, Deserialize)]
struct CreateTreeResponse {
    sha: String,
}

// A rename appears as a delete plus an addition. Preserve the source when
// the other side of that move still needs review.
fn blocked_rename(
    path: &str,
    baseline: &BTreeMap<String, String>,
    current: &BTreeMap<String, String>,
    conflicts: &[ConflictItem],
    deferred: &[String],
) -> bool {
    let Some(hash) = baseline.get(path) else {
        return false;
    };
    conflicts
        .iter()
        .map(|item| &item.repo_path)
        .chain(deferred)
        .any(|dest| current.get(dest) == Some(hash))
}

#[cfg(test)]
async fn sync_now(storage: &StorageManager) -> Result<SyncReport, String> {
    sync_with_updates(storage, |_| {}).await
}

pub async fn sync_with_updates(
    storage: &StorageManager,
    updated: impl FnOnce(&[String]),
) -> Result<SyncReport, String> {
    let token = require_token()?;
    let client = http_client()?;
    let mut state = storage.load_sync_state().map_err(|e| e.to_string())?;
    let target = state.repo.clone().ok_or_else(|| {
        "No sync repository selected yet. Create or select a repository first.".to_string()
    })?;

    let mut steps = Vec::new();

    let vault = storage.active_vault_dir().to_string_lossy().into_owned();
    if state
        .vault_dir
        .as_ref()
        .is_some_and(|previous| previous != &vault)
    {
        return Err("Vault changed. Select the repository again before syncing.".into());
    }
    state.vault_dir = Some(vault);
    let mut deferred = Vec::new();
    let mut changed_paths = Vec::new();

    // 1. Scan local vault + settings
    let local_files = storage
        .collect_syncable_files()
        .map_err(|e| format!("Failed reading local vault: {}", e))?;
    let local_hashes: BTreeMap<String, String> = local_files
        .iter()
        .map(|(k, v)| (k.clone(), sha256_hex(v)))
        .collect();
    steps.push(SyncStep {
        label: "Scanned local vault & settings".to_string(),
        status: "done".to_string(),
        detail: Some(format!("{} files indexed", local_files.len())),
    });

    // 2. Fetch remote HEAD commit (auto-seed empty repo if needed)
    let (head_commit_sha, base_tree_sha) =
        ensure_remote_branch_head(client, &token, &target).await?;

    let remote_tree = fetch_recursive_tree(client, &token, &target, &base_tree_sha).await?;
    let mut remote_shas = BTreeMap::new();
    for item in remote_tree.tree {
        if item.item_type == "blob" && is_managed_repo_path(&item.path) {
            remote_shas.insert(item.path, item.sha);
        }
    }
    steps.push(SyncStep {
        label: "Fetched GitHub repository state".to_string(),
        status: "done".to_string(),
        detail: Some(format!(
            "{}/{} ({})",
            target.owner,
            target.repo,
            short_sha(&head_commit_sha)
        )),
    });

    // 3. Compute 3-way diff plan
    let plan = compute_sync_plan(
        &local_hashes,
        &remote_shas,
        &state.synced_hashes,
        &state.synced_remote_shas,
    );

    let mut to_push: Vec<String> = Vec::new();
    let mut to_pull: Vec<String> = Vec::new();
    let mut to_delete_local: Vec<String> = Vec::new();
    let mut to_delete_remote: Vec<String> = Vec::new();
    let mut conflicts: Vec<ConflictItem> = Vec::new();

    let local_settings = storage.get_settings().ok();
    let sync_strategy = local_settings
        .as_ref()
        .map(|s| s.effective_sync_strategy().to_string())
        .unwrap_or_else(|| "ask".to_string());
    let is_initial_sync = state.last_synced_at.is_none();
    let remote_has_notes = remote_shas.keys().any(|p| p.starts_with("notes/"));
    let local_settings_are_default = local_settings
        .as_ref()
        .map(|s| s.is_default_syncable_settings())
        .unwrap_or(false);

    // Resolve CheckContentConflict by fetching remote blobs & comparing actual content hashes
    let mut fetched_remote_bytes: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    // Do not let two repository paths target a single local file.
    #[cfg(any(windows, target_os = "macos"))]
    let mut aliases = BTreeMap::new();
    #[cfg(any(windows, target_os = "macos"))]
    for path in plan.actions.keys() {
        *aliases.entry(path.to_lowercase()).or_insert(0usize) += 1;
    }
    for (path, planned_action) in &plan.actions {
        #[cfg(any(windows, target_os = "macos"))]
        if aliases[&path.to_lowercase()] > 1 {
            deferred.push(path.clone());
            continue;
        }
        let action = if is_initial_sync
            && !remote_shas.is_empty()
            && !state.synced_hashes.contains_key(path)
        {
            resolve_initial_sync_action(
                path,
                planned_action.clone(),
                local_files.get(path).map(|v| v.as_slice()),
                remote_has_notes,
                local_settings_are_default,
            )
        } else {
            planned_action.clone()
        };
        match action {
            SyncAction::Noop => {
                // Both sides independently deleted this file.
                if !local_hashes.contains_key(path) && !remote_shas.contains_key(path) {
                    state.synced_hashes.remove(path);
                    state.synced_remote_shas.remove(path);
                }
            }
            SyncAction::PushLocal => to_push.push(path.clone()),
            SyncAction::PullRemote => {
                if path == "settings/terminal-profiles.json" {
                    if let Some(remote_sha) = remote_shas.get(path) {
                        let remote_bytes =
                            fetch_blob_bytes(client, &token, &target, remote_sha).await?;
                        let remote_val: serde_json::Value = serde_json::from_slice(&remote_bytes)
                            .map_err(|_| {
                            "Remote terminal-profiles.json is invalid JSON.".to_string()
                        })?;
                        validate_terminal_profiles_value(&remote_val).map_err(|e| e.to_string())?;
                        let local_bytes = local_files.get(path).map(|v| v.as_slice());
                        let local_text = local_bytes
                            .map(|b| String::from_utf8_lossy(b).to_string())
                            .unwrap_or_else(|| "[]".to_string());
                        let remote_pretty = serde_json::to_string_pretty(&remote_val)
                            .unwrap_or_else(|_| String::from_utf8_lossy(&remote_bytes).to_string());
                        let lh = local_bytes.map(sha256_hex).unwrap_or_default();
                        let rh = sha256_hex(&remote_bytes);
                        if local_bytes.is_some() && lh == rh {
                            state.synced_hashes.insert(path.clone(), lh);
                            state
                                .synced_remote_shas
                                .insert(path.clone(), remote_sha.clone());
                        } else {
                            conflicts.push(ConflictItem {
                                repo_path: path.clone(),
                                display_name: "Terminal Profiles (Review Remote Update)"
                                    .to_string(),
                                local_content: local_text,
                                remote_content: remote_pretty,
                                local_hash: lh,
                                remote_hash: rh,
                            });
                        }
                    }
                } else {
                    to_pull.push(path.clone());
                }
            }
            SyncAction::DeleteLocal => to_delete_local.push(path.clone()),
            SyncAction::DeleteRemote => to_delete_remote.push(path.clone()),
            SyncAction::CheckContentConflict => {
                if let (Some(local_bytes), Some(remote_sha)) =
                    (local_files.get(path), remote_shas.get(path))
                {
                    let remote_bytes =
                        fetch_blob_bytes(client, &token, &target, remote_sha).await?;
                    let lh = sha256_hex(local_bytes);
                    let rh = sha256_hex(&remote_bytes);
                    if lh == rh {
                        // Content matches byte-for-byte; record baseline without conflict
                        state.synced_hashes.insert(path.clone(), lh);
                        state
                            .synced_remote_shas
                            .insert(path.clone(), remote_sha.clone());
                    } else if path == "settings/terminal-profiles.json" {
                        let remote_val: serde_json::Value = serde_json::from_slice(&remote_bytes)
                            .map_err(|_| {
                            "Remote terminal-profiles.json is invalid JSON.".to_string()
                        })?;
                        validate_terminal_profiles_value(&remote_val).map_err(|e| e.to_string())?;
                        let remote_pretty = serde_json::to_string_pretty(&remote_val)
                            .unwrap_or_else(|_| String::from_utf8_lossy(&remote_bytes).to_string());
                        // Always require explicit user review before applying remote terminal profiles
                        conflicts.push(ConflictItem {
                            repo_path: path.clone(),
                            display_name: "Terminal Profiles (Review Remote Update)".to_string(),
                            local_content: String::from_utf8_lossy(local_bytes).to_string(),
                            remote_content: remote_pretty,
                            local_hash: lh,
                            remote_hash: rh,
                        });
                    } else if sync_strategy == "preferLocal" {
                        to_push.push(path.clone());
                    } else if sync_strategy == "preferRemote" {
                        to_pull.push(path.clone());
                        fetched_remote_bytes.insert(path.clone(), remote_bytes);
                    } else {
                        conflicts.push(ConflictItem {
                            repo_path: path.clone(),
                            display_name: display_name_for_repo_path(path),
                            local_content: String::from_utf8_lossy(local_bytes).to_string(),
                            remote_content: String::from_utf8_lossy(&remote_bytes).to_string(),
                            local_hash: lh,
                            remote_hash: rh,
                        });
                    }
                }
            }
        }
    }

    state.pending_reviews = conflicts.iter().map(|c| c.repo_path.clone()).collect();
    state.pending_reviews.extend(deferred.iter().cloned());
    if !conflicts.is_empty() {
        steps.push(SyncStep {
            label: "Review needed".to_string(),
            status: "error".to_string(),
            detail: Some(format!(
                "{} files need review. Other files can still sync.",
                conflicts.len()
            )),
        });
    }
    // Record the review list without persisting either document's contents.
    storage.save_sync_state(&state).map_err(|e| e.to_string())?;

    // 4. Apply remote pulls & local deletions
    let mut pulled_count = 0usize;
    let mut deleted_local_count = 0usize;
    let apply = async {
        for path in &to_pull {
            if let Some(remote_sha) = remote_shas.get(path) {
                let bytes = match fetched_remote_bytes.remove(path) {
                    Some(bytes) => bytes,
                    None => fetch_blob_bytes(client, &token, &target, remote_sha).await?,
                };
                let guard = crate::vault_guard::commit();
                if !guard.unchanged(storage, path, local_hashes.get(path).map(String::as_str))? {
                    deferred.push(path.clone());
                    continue;
                }
                storage
                    .write_synced_file(path, &bytes)
                    .map_err(|e| format!("Failed writing pulled file {}: {}", path, e))?;
                if let Some(note_rel) = path.strip_prefix("notes/") {
                    if let Ok(file) = storage.resolve_vault_path(note_rel) {
                        crate::note_broker::remove_by_key(&crate::note_broker::canonical_key(
                            &file,
                        ));
                    }
                }
                // Recompute stored local hash (important for settings.json which preserves local vault_path stripped during collect)
                let updated_hash = compute_written_hash(storage, path, &bytes);
                state.synced_hashes.insert(path.clone(), updated_hash);
                state
                    .synced_remote_shas
                    .insert(path.clone(), remote_sha.clone());
                changed_paths.push(path.clone());
                pulled_count += 1;
            }
        }

        for path in &to_delete_local {
            let guard = crate::vault_guard::commit();
            if !guard.unchanged(storage, path, local_hashes.get(path).map(String::as_str))?
                || blocked_rename(
                    path,
                    &state.synced_remote_shas,
                    &remote_shas,
                    &conflicts,
                    &deferred,
                )
            {
                deferred.push(path.clone());
                continue;
            }
            let broker_key = path
                .strip_prefix("notes/")
                .and_then(|note_rel| storage.resolve_vault_path(note_rel).ok())
                .map(|file| crate::note_broker::canonical_key(&file));
            storage
                .delete_synced_file(path)
                .map_err(|e| format!("Failed deleting local file {}: {}", path, e))?;
            if let Some(key) = broker_key {
                crate::note_broker::remove_by_key(&key);
            }
            state.synced_hashes.remove(path);
            state.synced_remote_shas.remove(path);
            changed_paths.push(path.clone());
            deleted_local_count += 1;
        }

        Ok::<(), String>(())
    }
    .await;
    if !changed_paths.is_empty() {
        updated(&changed_paths);
    }
    state.pending_reviews.extend(deferred.iter().cloned());
    if !deferred.is_empty() || pulled_count > 0 || deleted_local_count > 0 {
        // Persist baseline immediately so a failure during step 5 cannot cause churn on retry.
        storage.save_sync_state(&state).map_err(|e| e.to_string())?;
        steps.push(SyncStep {
            label: "Applied updates from GitHub".to_string(),
            status: "done".to_string(),
            detail: Some(format!(
                "{} updated, {} removed locally",
                pulled_count, deleted_local_count
            )),
        });
    }

    apply?;
    // 5. Push local changes in one atomic commit
    let mut pushed_count = 0usize;
    let mut deleted_remote_count = 0usize;
    let mut final_commit_sha = head_commit_sha.clone();

    // Do not publish a pre-edit snapshot if the local file is already newer.
    let mut confirmed_pushes = Vec::new();
    for path in to_push {
        if crate::vault_guard::commit().unchanged(
            storage,
            &path,
            local_hashes.get(&path).map(String::as_str),
        )? {
            confirmed_pushes.push(path);
        } else {
            deferred.push(path);
        }
    }
    let to_push = confirmed_pushes;
    // If a file was recreated locally, a previously planned delete is stale.
    let mut confirmed_deletes = Vec::new();
    for path in to_delete_remote {
        if crate::vault_guard::commit().unchanged(storage, &path, None)?
            && !blocked_rename(
                &path,
                &state.synced_hashes,
                &local_hashes,
                &conflicts,
                &deferred,
            )
        {
            confirmed_deletes.push(path);
        } else {
            deferred.push(path);
        }
    }
    let to_delete_remote = confirmed_deletes;
    let previous_count = state.pending_reviews.len();
    state.pending_reviews.extend(deferred.iter().cloned());
    if state.pending_reviews.len() != previous_count {
        storage.save_sync_state(&state).map_err(|e| e.to_string())?;
    }
    if !to_push.is_empty() || !to_delete_remote.is_empty() {
        let mut tree_entries = Vec::new();
        let mut new_blob_shas: BTreeMap<String, String> = BTreeMap::new();

        let upload_items: Vec<(String, Vec<u8>)> = to_push
            .iter()
            .filter_map(|path| local_files.get(path).map(|b| (path.clone(), b.clone())))
            .collect();
        let semaphore = std::sync::Arc::new(tokio::sync::Semaphore::new(6));
        let mut join_set = tokio::task::JoinSet::new();
        for (path, bytes) in upload_items {
            let permit = semaphore
                .clone()
                .acquire_owned()
                .await
                .map_err(|_| "Upload semaphore closed.".to_string())?;
            let client = client.clone();
            let token = token.clone();
            let target = target.clone();
            join_set.spawn(async move {
                let _permit = permit;
                let blob_sha = create_blob(&client, &token, &target, &bytes).await?;
                Ok::<(String, String), String>((path, blob_sha))
            });
        }
        while let Some(res) = join_set.join_next().await {
            let (path, blob_sha) = res.map_err(|e| format!("Upload task failed: {e}"))??;
            tree_entries.push(serde_json::json!({
                "path": path,
                "mode": "100644",
                "type": "blob",
                "sha": blob_sha
            }));
            new_blob_shas.insert(path, blob_sha);
            pushed_count += 1;
        }

        for path in &to_delete_remote {
            tree_entries.push(serde_json::json!({
                "path": path,
                "mode": "100644",
                "type": "blob",
                "sha": serde_json::Value::Null
            }));
            deleted_remote_count += 1;
        }

        let new_tree_sha =
            create_tree(client, &token, &target, &base_tree_sha, tree_entries).await?;
        let commit_msg = format!(
            "Luremo sync ({} updated, {} removed)",
            pushed_count, deleted_remote_count
        );
        let new_commit_sha = create_commit(
            client,
            &token,
            &target,
            &commit_msg,
            &new_tree_sha,
            &head_commit_sha,
        )
        .await?;
        update_branch_ref(client, &token, &target, &new_commit_sha).await?;
        final_commit_sha = new_commit_sha;

        for (path, blob_sha) in new_blob_shas {
            if let Some(lh) = local_hashes.get(&path) {
                state.synced_hashes.insert(path.clone(), lh.clone());
            }
            state.synced_remote_shas.insert(path, blob_sha);
        }
        for path in &to_delete_remote {
            state.synced_hashes.remove(path);
            state.synced_remote_shas.remove(path);
        }

        steps.push(SyncStep {
            label: "Pushed changes to GitHub".to_string(),
            status: "done".to_string(),
            detail: Some(format!(
                "{} pushed, {} removed ({})",
                pushed_count,
                deleted_remote_count,
                short_sha(&final_commit_sha)
            )),
        });
    }

    let now = Utc::now().to_rfc3339();
    state.last_commit_sha = Some(final_commit_sha.clone());
    let complete = conflicts.is_empty() && deferred.is_empty();
    if complete {
        state.last_synced_at = Some(now.clone());
    }

    let any_changes =
        pushed_count > 0 || pulled_count > 0 || deleted_local_count > 0 || deleted_remote_count > 0;
    let status = if !complete {
        "conflicts"
    } else if any_changes {
        "synced"
    } else {
        "up_to_date"
    };
    let message = if !complete {
        format!(
            "{} synced, {} need review, {} deferred.",
            pushed_count + pulled_count + deleted_local_count + deleted_remote_count,
            conflicts.len(),
            deferred.len()
        )
    } else if any_changes {
        format!("{} pushed, {} pulled.", pushed_count, pulled_count)
    } else {
        "Everything is already up to date.".to_string()
    };

    steps.push(SyncStep {
        label: if !complete {
            "Sync incomplete"
        } else if any_changes {
            "Sync completed"
        } else {
            "Already up to date"
        }
        .to_string(),
        status: "done".to_string(),
        detail: Some(message.clone()),
    });

    state.history.insert(
        0,
        SyncHistoryEntry {
            id: Uuid::new_v4().to_string(),
            timestamp: now.clone(),
            status: status.to_string(),
            summary: message.clone(),
            pushed_count,
            pulled_count,
            commit_sha: Some(final_commit_sha.clone()),
        },
    );
    state.history.truncate(20);
    storage.save_sync_state(&state).map_err(|e| e.to_string())?;

    Ok(SyncReport {
        status: status.to_string(),
        message,
        pushed_count,
        pulled_count,
        deleted_local_count,
        deleted_remote_count,
        commit_sha: Some(final_commit_sha),
        steps,
        conflicts,
        deferred,
        changed_paths,
        synced_at: now,
    })
}

pub async fn resolve_conflict(
    storage: &StorageManager,
    repo_path: &str,
    resolution: ConflictResolution,
    local_hash: &str,
    remote_hash: &str,
) -> Result<(), String> {
    if !is_managed_repo_path(repo_path) {
        return Err(format!("Unsupported sync path '{}'.", repo_path));
    }
    if resolution == ConflictResolution::KeepBoth && !repo_path.starts_with("notes/") {
        return Err(
            "Keeping both copies is only supported for notes. Choose Keep Local or Keep Remote for settings."
                .to_string(),
        );
    }

    let mut state = storage.load_sync_state().map_err(|e| e.to_string())?;
    let target = state
        .repo
        .clone()
        .ok_or_else(|| "No sync repository configured.".to_string())?;
    let token = require_token()?;
    let client = http_client()?;

    // Fetch current remote blob SHA so our baseline aligns cleanly for the next sync_now()
    let (_head_sha, base_tree_sha) = ensure_remote_branch_head(client, &token, &target).await?;
    let remote_tree = fetch_recursive_tree(client, &token, &target, &base_tree_sha).await?;
    let current_remote_sha = remote_tree
        .tree
        .into_iter()
        .find(|i| i.path == repo_path && i.item_type == "blob")
        .map(|i| i.sha);

    if state
        .vault_dir
        .as_deref()
        .is_some_and(|v| v != storage.active_vault_dir().to_string_lossy())
    {
        return Err("Vault changed. Refresh sync before resolving.".into());
    }
    if !state.pending_reviews.contains(repo_path) {
        return Err("This conflict is no longer current. Refresh sync.".into());
    }
    let rsha = current_remote_sha.ok_or("Remote file no longer exists. Refresh sync.")?;
    let bytes = fetch_blob_bytes(client, &token, &target, &rsha).await?;
    let guard = crate::vault_guard::commit();
    if sha256_hex(&bytes) != remote_hash
        || !guard.unchanged(
            storage,
            repo_path,
            (!local_hash.is_empty()).then_some(local_hash),
        )?
    {
        return Err(
            "A version changed during review. Sync again to compare the latest copies.".into(),
        );
    }
    match resolution {
        ConflictResolution::KeepLocal => {
            // Mark baseline remote_sha as current remote so next sync treats only local as modified
            state.synced_remote_shas.insert(repo_path.to_string(), rsha);
            state
                .synced_hashes
                .insert(repo_path.to_string(), "__force_push__".to_string());
        }
        ConflictResolution::KeepRemote => {
            if repo_path == "settings/terminal-profiles.json" {
                let incoming: serde_json::Value = serde_json::from_slice(&bytes)
                    .map_err(|_| "Remote terminal-profiles.json is invalid JSON.".to_string())?;
                let current = storage.get_terminal_profiles().ok().flatten();
                let hardened = enforce_confirm_on_changed_profiles(current.as_ref(), &incoming)
                    .map_err(|e| e.to_string())?;
                storage
                    .save_terminal_profiles(&hardened)
                    .map_err(|e| e.to_string())?;
            } else {
                storage
                    .write_synced_file(repo_path, &bytes)
                    .map_err(|e| e.to_string())?;
                if let Some(note_rel) = repo_path.strip_prefix("notes/") {
                    if let Ok(file) = storage.resolve_vault_path(note_rel) {
                        crate::note_broker::remove_by_key(&crate::note_broker::canonical_key(
                            &file,
                        ));
                    }
                }
            }
            let local_hash = compute_written_hash(storage, repo_path, &bytes);
            state
                .synced_hashes
                .insert(repo_path.to_string(), local_hash);
            state.synced_remote_shas.insert(repo_path.to_string(), rsha);
        }
        ConflictResolution::KeepBoth => {
            // Save local copy alongside, then adopt remote version at original path
            if let Some(note_rel) = repo_path.strip_prefix("notes/") {
                let local_text = storage
                    .read_synced_file_text(repo_path)
                    .map_err(|e| e.to_string())?;
                let lower = note_rel.to_ascii_lowercase();
                let (stem, ext) = if lower.ends_with(".mdx") {
                    (&note_rel[..note_rel.len() - 4], "mdx")
                } else if lower.ends_with(".md") {
                    (&note_rel[..note_rel.len() - 3], "md")
                } else {
                    (note_rel, "md")
                };
                let stamp = Utc::now().format("%Y-%m-%d-%H%M%S-%3f");
                let conflict_note = format!("{} (local copy {}).{}", stem, stamp, ext);
                storage
                    .create_note(&conflict_note, Some(&local_text))
                    .map_err(|e| e.to_string())?;
            }
            storage
                .write_synced_file(repo_path, &bytes)
                .map_err(|e| e.to_string())?;
            if let Some(note_rel) = repo_path.strip_prefix("notes/") {
                if let Ok(file) = storage.resolve_vault_path(note_rel) {
                    crate::note_broker::remove_by_key(&crate::note_broker::canonical_key(&file));
                }
            }
            let local_hash = compute_written_hash(storage, repo_path, &bytes);
            state
                .synced_hashes
                .insert(repo_path.to_string(), local_hash);
            state.synced_remote_shas.insert(repo_path.to_string(), rsha);
        }
    }

    state.pending_reviews.remove(repo_path);
    storage.save_sync_state(&state).map_err(|e| e.to_string())?;
    Ok(())
}

async fn ensure_remote_branch_head(
    client: &reqwest::Client,
    token: &str,
    target: &SyncRepoTarget,
) -> Result<(String, String), String> {
    let owner = validate_github_slug(&target.owner, "owner")?;
    let repo = validate_github_slug(&target.repo, "repository")?;
    let branch_enc = encode_branch_path(&target.branch)?;
    let ref_url = format!(
        "{}/repos/{}/{}/git/ref/heads/{}",
        API_BASE, owner, repo, branch_enc
    );
    let resp = client
        .get(&ref_url)
        .header(ACCEPT, "application/vnd.github+json")
        .header(AUTHORIZATION, format!("Bearer {}", token))
        .header(USER_AGENT, APP_USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("Network error contacting GitHub: {}", e))?;

    if resp.status().as_u16() == 404 || resp.status().as_u16() == 409 {
        // Initialize an empty repository automatically so non-developers never hit empty-repo errors
        let readme_b64 =
            BASE64.encode(b"# Luremo Sync Repository\n\nManaged automatically by Luremo.\n");
        let init_resp = client
            .put(format!(
                "{}/repos/{}/{}/contents/README.md",
                API_BASE, target.owner, target.repo
            ))
            .header(ACCEPT, "application/vnd.github+json")
            .header(AUTHORIZATION, format!("Bearer {}", token))
            .header(USER_AGENT, APP_USER_AGENT)
            .json(&serde_json::json!({
                "message": "Initialize Luremo sync repository",
                "content": readme_b64,
                "branch": target.branch
            }))
            .send()
            .await
            .map_err(|e| format!("Failed to initialize empty repo: {}", e))?;

        if !init_resp.status().is_success() {
            let body = init_resp.text().await.unwrap_or_default();
            return Err(format!(
                "Could not initialize repository: {}",
                extract_github_message(&body)
            ));
        }

        let retry = client
            .get(&ref_url)
            .header(ACCEPT, "application/vnd.github+json")
            .header(AUTHORIZATION, format!("Bearer {}", token))
            .header(USER_AGENT, APP_USER_AGENT)
            .send()
            .await
            .map_err(|e| format!("Failed reading branch ref: {}", e))?;
        if !retry.status().is_success() {
            let body = retry.text().await.unwrap_or_default();
            return Err(format!(
                "Failed reading initialized branch ref: {}",
                extract_github_message(&body)
            ));
        }
        let git_ref: GitRefResponse = retry
            .json()
            .await
            .map_err(|e| format!("Invalid branch ref response: {}", e))?;
        let commit = fetch_commit(client, token, target, &git_ref.object.sha).await?;
        return Ok((commit.sha, commit.tree.sha));
    }

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Failed to access repository branch '{}': {}",
            target.branch,
            extract_github_message(&body)
        ));
    }

    let git_ref: GitRefResponse = resp
        .json()
        .await
        .map_err(|e| format!("Invalid branch ref payload: {}", e))?;
    let commit = fetch_commit(client, token, target, &git_ref.object.sha).await?;
    Ok((commit.sha, commit.tree.sha))
}

async fn fetch_commit(
    client: &reqwest::Client,
    token: &str,
    target: &SyncRepoTarget,
    commit_sha: &str,
) -> Result<GitCommitResponse, String> {
    let owner = validate_github_slug(&target.owner, "owner")?;
    let repo = validate_github_slug(&target.repo, "repository")?;
    let sha = validate_sha(commit_sha, "commit")?;
    let resp = client
        .get(format!(
            "{}/repos/{}/{}/git/commits/{}",
            API_BASE, owner, repo, sha
        ))
        .header(ACCEPT, "application/vnd.github+json")
        .header(AUTHORIZATION, format!("Bearer {}", token))
        .header(USER_AGENT, APP_USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("Failed fetching commit: {}", e))?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Could not read commit: {}",
            extract_github_message(&body)
        ));
    }
    resp.json()
        .await
        .map_err(|e| format!("Invalid commit payload: {}", e))
}

async fn fetch_recursive_tree(
    client: &reqwest::Client,
    token: &str,
    target: &SyncRepoTarget,
    tree_sha: &str,
) -> Result<GitTreeResponse, String> {
    let owner = validate_github_slug(&target.owner, "owner")?;
    let repo = validate_github_slug(&target.repo, "repository")?;
    let sha = validate_sha(tree_sha, "tree")?;
    let resp = client
        .get(format!(
            "{}/repos/{}/{}/git/trees/{}?recursive=1",
            API_BASE, owner, repo, sha
        ))
        .header(ACCEPT, "application/vnd.github+json")
        .header(AUTHORIZATION, format!("Bearer {}", token))
        .header(USER_AGENT, APP_USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("Failed fetching repository tree: {}", e))?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Could not read repo tree: {}",
            extract_github_message(&body)
        ));
    }
    let tree: GitTreeResponse = resp
        .json()
        .await
        .map_err(|e| format!("Invalid tree payload: {}", e))?;
    if tree.truncated {
        return Err(
            "Repository tree was truncated by GitHub. Aborting sync to avoid deleting local files."
                .to_string(),
        );
    }
    Ok(tree)
}

async fn fetch_blob_bytes(
    client: &reqwest::Client,
    token: &str,
    target: &SyncRepoTarget,
    blob_sha: &str,
) -> Result<Vec<u8>, String> {
    let owner = validate_github_slug(&target.owner, "owner")?;
    let repo = validate_github_slug(&target.repo, "repository")?;
    let sha = validate_sha(blob_sha, "blob")?;
    let resp = client
        .get(format!(
            "{}/repos/{}/{}/git/blobs/{}",
            API_BASE, owner, repo, sha
        ))
        .header(ACCEPT, "application/vnd.github+json")
        .header(AUTHORIZATION, format!("Bearer {}", token))
        .header(USER_AGENT, APP_USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("Failed downloading remote file: {}", e))?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Could not download file: {}",
            extract_github_message(&body)
        ));
    }
    let blob: GitBlobResponse = resp
        .json()
        .await
        .map_err(|e| format!("Invalid blob payload: {}", e))?;

    if blob.encoding == "base64" {
        let compact: String = blob
            .content
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect();
        BASE64
            .decode(compact)
            .map_err(|e| format!("Failed decoding remote file content: {}", e))
    } else {
        Ok(blob.content.into_bytes())
    }
}

async fn create_blob(
    client: &reqwest::Client,
    token: &str,
    target: &SyncRepoTarget,
    bytes: &[u8],
) -> Result<String, String> {
    let owner = validate_github_slug(&target.owner, "owner")?;
    let repo = validate_github_slug(&target.repo, "repository")?;
    let encoded = BASE64.encode(bytes);
    let resp = client
        .post(format!("{}/repos/{}/{}/git/blobs", API_BASE, owner, repo))
        .header(ACCEPT, "application/vnd.github+json")
        .header(AUTHORIZATION, format!("Bearer {}", token))
        .header(USER_AGENT, APP_USER_AGENT)
        .json(&serde_json::json!({
            "content": encoded,
            "encoding": "base64"
        }))
        .send()
        .await
        .map_err(|e| format!("Failed uploading file blob: {}", e))?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Upload blob failed: {}",
            extract_github_message(&body)
        ));
    }
    let out: CreateBlobResponse = resp
        .json()
        .await
        .map_err(|e| format!("Invalid blob creation response: {}", e))?;
    Ok(out.sha)
}

async fn create_tree(
    client: &reqwest::Client,
    token: &str,
    target: &SyncRepoTarget,
    base_tree_sha: &str,
    entries: Vec<serde_json::Value>,
) -> Result<String, String> {
    let owner = validate_github_slug(&target.owner, "owner")?;
    let repo = validate_github_slug(&target.repo, "repository")?;
    let resp = client
        .post(format!("{}/repos/{}/{}/git/trees", API_BASE, owner, repo))
        .header(ACCEPT, "application/vnd.github+json")
        .header(AUTHORIZATION, format!("Bearer {}", token))
        .header(USER_AGENT, APP_USER_AGENT)
        .json(&serde_json::json!({
            "base_tree": base_tree_sha,
            "tree": entries
        }))
        .send()
        .await
        .map_err(|e| format!("Failed creating Git tree: {}", e))?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Create tree failed: {}",
            extract_github_message(&body)
        ));
    }
    let out: CreateTreeResponse = resp
        .json()
        .await
        .map_err(|e| format!("Invalid tree response: {}", e))?;
    Ok(out.sha)
}

async fn create_commit(
    client: &reqwest::Client,
    token: &str,
    target: &SyncRepoTarget,
    message: &str,
    tree_sha: &str,
    parent_sha: &str,
) -> Result<String, String> {
    let owner = validate_github_slug(&target.owner, "owner")?;
    let repo = validate_github_slug(&target.repo, "repository")?;
    let resp = client
        .post(format!("{}/repos/{}/{}/git/commits", API_BASE, owner, repo))
        .header(ACCEPT, "application/vnd.github+json")
        .header(AUTHORIZATION, format!("Bearer {}", token))
        .header(USER_AGENT, APP_USER_AGENT)
        .json(&serde_json::json!({
            "message": message,
            "tree": tree_sha,
            "parents": [parent_sha]
        }))
        .send()
        .await
        .map_err(|e| format!("Failed creating sync commit: {}", e))?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Create commit failed: {}",
            extract_github_message(&body)
        ));
    }
    let out: GitCommitResponse = resp
        .json()
        .await
        .map_err(|e| format!("Invalid commit response: {}", e))?;
    Ok(out.sha)
}

async fn update_branch_ref(
    client: &reqwest::Client,
    token: &str,
    target: &SyncRepoTarget,
    commit_sha: &str,
) -> Result<(), String> {
    let owner = validate_github_slug(&target.owner, "owner")?;
    let repo = validate_github_slug(&target.repo, "repository")?;
    let branch_enc = encode_branch_path(&target.branch)?;
    let resp = client
        .patch(format!(
            "{}/repos/{}/{}/git/refs/heads/{}",
            API_BASE, owner, repo, branch_enc
        ))
        .header(ACCEPT, "application/vnd.github+json")
        .header(AUTHORIZATION, format!("Bearer {}", token))
        .header(USER_AGENT, APP_USER_AGENT)
        .json(&serde_json::json!({
            "sha": commit_sha,
            "force": false
        }))
        .send()
        .await
        .map_err(|e| format!("Failed updating branch ref: {}", e))?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Failed updating GitHub branch (remote may have changed during sync—please retry): {}",
            extract_github_message(&body)
        ));
    }
    Ok(())
}

pub async fn list_branches(storage: &StorageManager) -> Result<Vec<GitBranchInfo>, String> {
    let state = storage.load_sync_state().map_err(|e| e.to_string())?;
    let target = state
        .repo
        .clone()
        .ok_or_else(|| "No sync repository configured.".to_string())?;
    let owner = validate_github_slug(&target.owner, "owner")?;
    let repo = validate_github_slug(&target.repo, "repository")?;
    let token = require_token()?;
    let client = http_client()?;

    #[derive(Debug, Deserialize)]
    struct BranchApiItem {
        name: String,
        commit: GitRefObject,
    }

    let resp = client
        .get(format!(
            "{}/repos/{}/{}/branches?per_page=100",
            API_BASE, owner, repo
        ))
        .header(ACCEPT, "application/vnd.github+json")
        .header(AUTHORIZATION, format!("Bearer {}", token))
        .header(USER_AGENT, APP_USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("Failed fetching branches: {}", e))?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Could not list branches: {}",
            extract_github_message(&body)
        ));
    }

    let items: Vec<BranchApiItem> = resp
        .json()
        .await
        .map_err(|e| format!("Invalid branches payload: {}", e))?;

    Ok(items
        .into_iter()
        .map(|b| GitBranchInfo {
            is_current: b.name == target.branch,
            name: b.name,
            sha: b.commit.sha,
        })
        .collect())
}

pub async fn list_commits(
    storage: &StorageManager,
    branch: Option<&str>,
) -> Result<Vec<GitCommitInfo>, String> {
    let state = storage.load_sync_state().map_err(|e| e.to_string())?;
    let target = state
        .repo
        .clone()
        .ok_or_else(|| "No sync repository configured.".to_string())?;
    let owner = validate_github_slug(&target.owner, "owner")?;
    let repo = validate_github_slug(&target.repo, "repository")?;
    let token = require_token()?;
    let client = http_client()?;
    let sha_ref = branch
        .map(|b| b.trim())
        .filter(|b| !b.is_empty())
        .unwrap_or(target.branch.as_str());

    #[derive(Debug, Deserialize)]
    struct CommitApiAuthor {
        name: Option<String>,
        date: Option<String>,
    }
    #[derive(Debug, Deserialize)]
    struct CommitApiDetails {
        message: String,
        author: Option<CommitApiAuthor>,
    }
    #[derive(Debug, Deserialize)]
    struct CommitApiItem {
        sha: String,
        commit: CommitApiDetails,
        html_url: String,
    }

    let resp = client
        .get(format!("{}/repos/{}/{}/commits", API_BASE, owner, repo))
        .query(&[("sha", sha_ref), ("per_page", "25")])
        .header(ACCEPT, "application/vnd.github+json")
        .header(AUTHORIZATION, format!("Bearer {}", token))
        .header(USER_AGENT, APP_USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("Failed fetching commits: {}", e))?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Could not list commits: {}",
            extract_github_message(&body)
        ));
    }

    let items: Vec<CommitApiItem> = resp
        .json()
        .await
        .map_err(|e| format!("Invalid commits payload: {}", e))?;

    Ok(items
        .into_iter()
        .map(|c| {
            let short_sha = short_sha(&c.sha);
            let message = c.commit.message.lines().next().unwrap_or("").to_string();
            let author = c
                .commit
                .author
                .as_ref()
                .and_then(|a| a.name.clone())
                .unwrap_or_else(|| "Unknown".to_string());
            let date = c
                .commit
                .author
                .as_ref()
                .and_then(|a| a.date.clone())
                .unwrap_or_default();
            GitCommitInfo {
                sha: c.sha,
                short_sha,
                message,
                author,
                date,
                html_url: c.html_url,
            }
        })
        .collect())
}

pub async fn preview_commit_settings(
    storage: &StorageManager,
    commit_sha: &str,
) -> Result<CommitSettingsPreview, String> {
    let state = storage.load_sync_state().map_err(|e| e.to_string())?;
    let target = state
        .repo
        .clone()
        .ok_or_else(|| "No sync repository configured.".to_string())?;
    let token = require_token()?;
    let client = http_client()?;

    let commit = fetch_commit(client, &token, &target, commit_sha).await?;
    let tree = fetch_recursive_tree(client, &token, &target, &commit.tree.sha).await?;

    let current_os = OsKind::current();
    let desktop_prefs_path = current_os.desktop_preferences_repo_path();
    let mut note_count = 0usize;
    let mut settings_blob: Option<String> = None;
    let mut desktop_blob: Option<String> = None;
    for item in tree.tree {
        if item.item_type != "blob" {
            continue;
        }
        if item.path == "settings/app-settings.json" {
            settings_blob = Some(item.sha);
        } else if item.path == desktop_prefs_path {
            desktop_blob = Some(item.sha);
        } else if item.path.starts_with("notes/") && is_managed_repo_path(&item.path) {
            note_count += 1;
        }
    }

    let (has_desktop_preferences, desktop_preferences_json, desktop_preferences) =
        if let Some(blob_sha) = desktop_blob {
            let bytes = fetch_blob_bytes(client, &token, &target, &blob_sha).await?;
            let text = String::from_utf8_lossy(&bytes).to_string();
            let parsed: Option<DesktopPreferences> = serde_json::from_slice(&bytes)
                .ok()
                .map(|p: DesktopPreferences| p.normalized().strip_machine_local());
            let pretty = parsed
                .as_ref()
                .and_then(|p| serde_json::to_string_pretty(p).ok())
                .unwrap_or(text);
            (parsed.is_some(), Some(pretty), parsed)
        } else {
            (false, None, None)
        };

    if let Some(blob_sha) = settings_blob {
        let bytes = fetch_blob_bytes(client, &token, &target, &blob_sha).await?;
        let text = String::from_utf8_lossy(&bytes).to_string();
        let parsed: Option<AppSettings> = serde_json::from_slice(&bytes).ok();
        let pretty = parsed
            .as_ref()
            .and_then(|s| serde_json::to_string_pretty(s).ok())
            .unwrap_or(text);
        Ok(CommitSettingsPreview {
            sha: commit.sha,
            has_settings: parsed.is_some(),
            settings_json: Some(pretty),
            settings: parsed,
            has_desktop_preferences,
            desktop_preferences_json,
            desktop_preferences,
            note_count,
        })
    } else {
        Ok(CommitSettingsPreview {
            sha: commit.sha,
            has_settings: false,
            settings_json: None,
            settings: None,
            has_desktop_preferences,
            desktop_preferences_json,
            desktop_preferences,
            note_count,
        })
    }
}

pub async fn push_settings_now(storage: &StorageManager) -> Result<String, String> {
    let mut state = storage.load_sync_state().map_err(|e| e.to_string())?;
    let target = state
        .repo
        .clone()
        .ok_or_else(|| "No sync repository configured.".to_string())?;
    let token = require_token()?;
    let client = http_client()?;

    if state
        .vault_dir
        .as_deref()
        .is_some_and(|v| v != storage.active_vault_dir().to_string_lossy())
    {
        return Err("Vault changed. Select the repository again before syncing.".into());
    }
    let bytes = storage.synced_settings_bytes().map_err(|e| e.to_string())?;
    let local_hash = sha256_hex(&bytes);
    let desktop_prefs_path = OsKind::current().desktop_preferences_repo_path();
    let desktop_bytes = if storage.has_desktop_preferences() {
        Some(
            storage
                .synced_desktop_preferences_bytes()
                .map_err(|e| e.to_string())?,
        )
    } else {
        None
    };

    let (head_commit_sha, base_tree_sha) =
        ensure_remote_branch_head(client, &token, &target).await?;
    let blob_sha = create_blob(client, &token, &target, &bytes).await?;
    let mut tree_entries = vec![serde_json::json!({
        "path": "settings/app-settings.json",
        "mode": "100644",
        "type": "blob",
        "sha": blob_sha
    })];
    let mut pushed_desktop: Option<(String, String)> = None;
    if let Some(ref dbytes) = desktop_bytes {
        let dsha = create_blob(client, &token, &target, dbytes).await?;
        tree_entries.push(serde_json::json!({
            "path": desktop_prefs_path,
            "mode": "100644",
            "type": "blob",
            "sha": dsha
        }));
        pushed_desktop = Some((sha256_hex(dbytes), dsha));
    }
    let new_tree_sha = create_tree(client, &token, &target, &base_tree_sha, tree_entries).await?;
    let new_commit_sha = create_commit(
        client,
        &token,
        &target,
        "Luremo settings sync",
        &new_tree_sha,
        &head_commit_sha,
    )
    .await?;
    update_branch_ref(client, &token, &target, &new_commit_sha).await?;

    let now = Utc::now().to_rfc3339();
    state.last_commit_sha = Some(new_commit_sha.clone());
    state.pending_reviews.remove("settings/app-settings.json");
    if pushed_desktop.is_some() {
        state.pending_reviews.remove(desktop_prefs_path);
    }
    if state.pending_reviews.is_empty() {
        state.last_synced_at = Some(now.clone());
    }
    state
        .synced_hashes
        .insert("settings/app-settings.json".to_string(), local_hash);
    state
        .synced_remote_shas
        .insert("settings/app-settings.json".to_string(), blob_sha);
    let mut pushed_count = 1usize;
    if let Some((dhash, dsha)) = pushed_desktop {
        state
            .synced_hashes
            .insert(desktop_prefs_path.to_string(), dhash);
        state
            .synced_remote_shas
            .insert(desktop_prefs_path.to_string(), dsha);
        pushed_count += 1;
    }
    state.history.insert(
        0,
        SyncHistoryEntry {
            id: Uuid::new_v4().to_string(),
            timestamp: now,
            status: "synced".to_string(),
            summary: if pushed_count > 1 {
                format!(
                    "Pushed app settings & {} desktop preferences to GitHub.",
                    OsKind::current().label()
                )
            } else {
                "Pushed app settings to GitHub.".to_string()
            },
            pushed_count,
            pulled_count: 0,
            commit_sha: Some(new_commit_sha.clone()),
        },
    );
    state.history.truncate(20);
    storage.save_sync_state(&state).map_err(|e| e.to_string())?;

    Ok(new_commit_sha)
}

fn display_name_for_repo_path(repo_path: &str) -> String {
    if repo_path == "settings/app-settings.json" {
        "App Settings".to_string()
    } else if repo_path == "settings/terminal-profiles.json" {
        "Terminal Profiles".to_string()
    } else if repo_path == "settings/bookmarks.json" {
        "Bookmarks".to_string()
    } else if let Some(os) = OsKind::from_desktop_preferences_repo_path(repo_path) {
        format!("Desktop Preferences ({})", os.label())
    } else if let Some(rel) = repo_path.strip_prefix("notes/") {
        rel.to_string()
    } else {
        repo_path.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn map(entries: &[(&str, &str)]) -> BTreeMap<String, String> {
        entries
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn three_way_diff_handles_all_cases() {
        let local = map(&[
            ("notes/unchanged.md", "h1"),
            ("notes/local_edit.md", "h2_new"),
            ("notes/remote_edit.md", "h3"),
            ("notes/both_edit.md", "h4_local"),
            ("notes/new_local.md", "h5"),
            ("notes/remote_deleted.md", "h6"),
            ("notes/local_edit_vs_remote_del.md", "h7_new"),
            ("README.md", "ignored"),
        ]);

        let remote = map(&[
            ("notes/unchanged.md", "r1"),
            ("notes/local_edit.md", "r2"),
            ("notes/remote_edit.md", "r3_new"),
            ("notes/both_edit.md", "r4_remote"),
            ("notes/new_remote.md", "r8"),
            ("notes/local_deleted.md", "r9"),
            ("notes/remote_edit_vs_local_del.md", "r10_new"),
            ("README.md", "r_ignored"),
        ]);

        let prev_local = map(&[
            ("notes/unchanged.md", "h1"),
            ("notes/local_edit.md", "h2"),
            ("notes/remote_edit.md", "h3"),
            ("notes/both_edit.md", "h4"),
            ("notes/remote_deleted.md", "h6"),
            ("notes/local_edit_vs_remote_del.md", "h7"),
            ("notes/local_deleted.md", "h9"),
            ("notes/remote_edit_vs_local_del.md", "h10"),
        ]);

        let prev_remote = map(&[
            ("notes/unchanged.md", "r1"),
            ("notes/local_edit.md", "r2"),
            ("notes/remote_edit.md", "r3"),
            ("notes/both_edit.md", "r4"),
            ("notes/remote_deleted.md", "r6"),
            ("notes/local_edit_vs_remote_del.md", "r7"),
            ("notes/local_deleted.md", "r9"),
            ("notes/remote_edit_vs_local_del.md", "r10"),
        ]);

        let plan = compute_sync_plan(&local, &remote, &prev_local, &prev_remote);

        assert_eq!(
            plan.actions.get("notes/unchanged.md"),
            Some(&SyncAction::Noop)
        );
        assert_eq!(
            plan.actions.get("notes/local_edit.md"),
            Some(&SyncAction::PushLocal)
        );
        assert_eq!(
            plan.actions.get("notes/remote_edit.md"),
            Some(&SyncAction::PullRemote)
        );
        assert_eq!(
            plan.actions.get("notes/both_edit.md"),
            Some(&SyncAction::CheckContentConflict)
        );
        assert_eq!(
            plan.actions.get("notes/new_local.md"),
            Some(&SyncAction::PushLocal)
        );
        assert_eq!(
            plan.actions.get("notes/new_remote.md"),
            Some(&SyncAction::PullRemote)
        );
        assert_eq!(
            plan.actions.get("notes/remote_deleted.md"),
            Some(&SyncAction::DeleteLocal)
        );
        assert_eq!(
            plan.actions.get("notes/local_deleted.md"),
            Some(&SyncAction::DeleteRemote)
        );
        assert_eq!(
            plan.actions.get("notes/local_edit_vs_remote_del.md"),
            Some(&SyncAction::PushLocal)
        );
        assert_eq!(
            plan.actions.get("notes/remote_edit_vs_local_del.md"),
            Some(&SyncAction::PullRemote)
        );
        assert!(!plan.actions.contains_key("README.md"));
    }

    #[test]
    fn initial_sync_prefers_remote_over_untouched_defaults() {
        let welcome = crate::storage::WELCOME_NOTE.as_bytes();
        let welcome_crlf = crate::storage::WELCOME_NOTE.replace('\n', "\r\n");

        // Fresh default settings yield to remote settings on conflict
        assert_eq!(
            resolve_initial_sync_action(
                "settings/app-settings.json",
                SyncAction::CheckContentConflict,
                None,
                true,
                true,
            ),
            SyncAction::PullRemote
        );
        // Customized local settings still check conflicts
        assert_eq!(
            resolve_initial_sync_action(
                "settings/app-settings.json",
                SyncAction::CheckContentConflict,
                None,
                true,
                false,
            ),
            SyncAction::CheckContentConflict
        );
        // Untouched seeded Welcome.md pulls remote version on conflict (LF or CRLF)
        assert_eq!(
            resolve_initial_sync_action(
                "notes/Welcome.md",
                SyncAction::CheckContentConflict,
                Some(welcome),
                true,
                true,
            ),
            SyncAction::PullRemote
        );
        assert_eq!(
            resolve_initial_sync_action(
                "notes/Welcome.md",
                SyncAction::CheckContentConflict,
                Some(welcome_crlf.as_bytes()),
                true,
                true,
            ),
            SyncAction::PullRemote
        );
        // Untouched seeded Welcome.md is not pushed back if remote already has notes
        assert_eq!(
            resolve_initial_sync_action(
                "notes/Welcome.md",
                SyncAction::PushLocal,
                Some(welcome),
                true,
                true,
            ),
            SyncAction::DeleteLocal
        );
        // Untouched seeded Welcome.md is kept/pushed if remote has no notes yet
        assert_eq!(
            resolve_initial_sync_action(
                "notes/Welcome.md",
                SyncAction::PushLocal,
                Some(welcome),
                false,
                true,
            ),
            SyncAction::PushLocal
        );
        // User-edited Welcome.md is never silently overwritten or deleted
        assert_eq!(
            resolve_initial_sync_action(
                "notes/Welcome.md",
                SyncAction::CheckContentConflict,
                Some(b"# My custom welcome note\n"),
                true,
                true,
            ),
            SyncAction::CheckContentConflict
        );
        assert_eq!(
            resolve_initial_sync_action(
                "notes/Welcome.md",
                SyncAction::PushLocal,
                Some(b"# My custom welcome note\n"),
                true,
                true,
            ),
            SyncAction::PushLocal
        );
        assert!(is_managed_repo_path("settings/terminal-profiles.json"));
        assert_eq!(
            display_name_for_repo_path("settings/terminal-profiles.json"),
            "Terminal Profiles"
        );
        assert_eq!(
            resolve_initial_sync_action(
                "settings/terminal-profiles.json",
                SyncAction::CheckContentConflict,
                Some(b"[]"),
                true,
                false,
            ),
            SyncAction::PullRemote
        );
        assert_eq!(
            resolve_initial_sync_action(
                "settings/terminal-profiles.json",
                SyncAction::CheckContentConflict,
                Some(br#"[{"id":"p1","name":"Dev","split":true,"panes":[]}]"#),
                true,
                false,
            ),
            SyncAction::CheckContentConflict
        );
        assert!(is_managed_repo_path("settings/bookmarks.json"));
        assert_eq!(
            display_name_for_repo_path("settings/bookmarks.json"),
            "Bookmarks"
        );
        assert_eq!(
            resolve_initial_sync_action(
                "settings/bookmarks.json",
                SyncAction::CheckContentConflict,
                Some(b"[]"),
                true,
                false,
            ),
            SyncAction::PullRemote
        );
        assert_eq!(
            resolve_initial_sync_action(
                "settings/bookmarks.json",
                SyncAction::CheckContentConflict,
                Some(br#"[{"id":"b1","url":"https://example.com"}]"#),
                true,
                false,
            ),
            SyncAction::CheckContentConflict
        );
    }

    #[test]
    fn validates_github_identifiers_and_hidden_paths() {
        assert!(validate_github_slug("octocat", "owner").is_ok());
        assert!(validate_github_slug("../evil", "owner").is_err());
        assert!(validate_github_slug("a?b=1", "repo").is_err());
        assert_eq!(encode_branch_path("feat/notes").unwrap(), "feat/notes");
        assert!(validate_branch_name("main?foo=bar").is_err());
        assert!(validate_branch_name("a..b").is_err());
        assert!(validate_sha("abcdef0123456789", "commit").is_ok());
        assert!(validate_sha("abc/../def", "commit").is_err());
        assert!(!is_managed_repo_path("notes/sub/.hidden.md"));
        assert!(is_managed_repo_path("notes/sub/visible.md"));
        assert_eq!(short_sha("éééééééé"), "ééééééé");
    }

    #[test]
    fn desktop_preferences_are_strictly_isolated_per_os() {
        let win_path = OsKind::Windows.desktop_preferences_repo_path();
        let mac_path = OsKind::Macos.desktop_preferences_repo_path();
        let linux_path = OsKind::Linux.desktop_preferences_repo_path();
        assert_eq!(win_path, "settings/desktop-preferences.windows.json");
        assert_eq!(mac_path, "settings/desktop-preferences.macos.json");
        assert_eq!(linux_path, "settings/desktop-preferences.linux.json");

        assert!(is_managed_repo_path_for_os(win_path, OsKind::Windows));
        assert!(!is_managed_repo_path_for_os(mac_path, OsKind::Windows));
        assert!(!is_managed_repo_path_for_os(linux_path, OsKind::Windows));

        assert!(is_managed_repo_path_for_os(mac_path, OsKind::Macos));
        assert!(!is_managed_repo_path_for_os(win_path, OsKind::Macos));
        assert!(!is_managed_repo_path_for_os(linux_path, OsKind::Macos));

        assert!(is_managed_repo_path_for_os(linux_path, OsKind::Linux));
        assert!(!is_managed_repo_path_for_os(win_path, OsKind::Linux));
        assert!(!is_managed_repo_path_for_os(mac_path, OsKind::Linux));

        // On Windows, remote macOS and Linux configs are ignored (never pulled or deleted)
        let local = map(&[(win_path, "w_local")]);
        let remote = map(&[
            (win_path, "w_remote"),
            (mac_path, "m_remote"),
            (linux_path, "l_remote"),
        ]);
        let plan_win =
            compute_sync_plan_for_os(&local, &remote, &map(&[]), &map(&[]), OsKind::Windows);
        assert_eq!(
            plan_win.actions.get(win_path),
            Some(&SyncAction::CheckContentConflict)
        );
        assert!(!plan_win.actions.contains_key(mac_path));
        assert!(!plan_win.actions.contains_key(linux_path));

        // Display names identify each OS clearly
        assert_eq!(
            display_name_for_repo_path(win_path),
            "Desktop Preferences (Windows)"
        );
        assert_eq!(
            display_name_for_repo_path(mac_path),
            "Desktop Preferences (macOS)"
        );
        assert_eq!(
            display_name_for_repo_path(linux_path),
            "Desktop Preferences (Linux)"
        );

        // Fresh default local desktop preferences yield to remote on initial sync
        let default_bytes = serde_json::to_vec(&DesktopPreferences::default()).unwrap();
        assert_eq!(
            resolve_initial_sync_action(
                win_path,
                SyncAction::CheckContentConflict,
                Some(&default_bytes),
                true,
                false,
            ),
            SyncAction::PullRemote
        );
        let custom_bytes = serde_json::to_vec(&DesktopPreferences {
            opacity: Some(0.8),
            ..DesktopPreferences::default()
        })
        .unwrap();
        assert_eq!(
            resolve_initial_sync_action(
                win_path,
                SyncAction::CheckContentConflict,
                Some(&custom_bytes),
                true,
                false,
            ),
            SyncAction::CheckContentConflict
        );
    }
}
