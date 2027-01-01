use crate::models::{
    CommitSettingsPreview, ConflictResolution, DeviceCodeStart, DevicePollResult, GitBranchInfo,
    GitCommitInfo, GitHubRepo, GitHubUser, OsKind, SyncRepoTarget, SyncReport, SyncStatusSummary,
};
use crate::{auth, github_sync, pill, require_main_window, AppState};
use std::sync::atomic::Ordering;
use tauri::{Emitter, Manager, State};

// Temporarily disable GitHub browser (Device Flow OAuth) sign-in.
const GITHUB_BROWSER_SIGN_IN_ENABLED: bool = false;
const GITHUB_BROWSER_SIGN_IN_DISABLED_MSG: &str =
    "GitHub browser sign-in is temporarily disabled. Please connect with a GitHub personal access token instead.";

#[tauri::command]
pub(crate) async fn github_device_flow_start(
    window: tauri::WebviewWindow,
    client_id: String,
) -> Result<DeviceCodeStart, String> {
    require_main_window(&window)?;
    if !GITHUB_BROWSER_SIGN_IN_ENABLED {
        return Err(GITHUB_BROWSER_SIGN_IN_DISABLED_MSG.to_string());
    }
    auth::device_flow_start(&client_id).await
}

#[tauri::command]
pub(crate) async fn github_device_flow_poll(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    client_id: String,
    device_code: String,
) -> Result<DevicePollResult, String> {
    require_main_window(&window)?;
    let _account = state.sync_lock.lock().await;
    if !GITHUB_BROWSER_SIGN_IN_ENABLED {
        return Err(GITHUB_BROWSER_SIGN_IN_DISABLED_MSG.to_string());
    }
    let res = auth::device_flow_poll(&client_id, &device_code).await?;
    if let Some(ref user) = res.user {
        state.auth_gen.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut guard) = state.cached_user.lock() {
            *guard = Some(user.clone());
        }
    }
    Ok(res)
}

#[tauri::command]
pub(crate) async fn github_login_with_token(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    token: String,
) -> Result<GitHubUser, String> {
    require_main_window(&window)?;
    let _account = state.sync_lock.lock().await;
    let user = auth::login_with_token(&token).await?;
    state.auth_gen.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut guard) = state.cached_user.lock() {
        *guard = Some(user.clone());
    }
    Ok(user)
}

#[tauri::command]
pub(crate) async fn github_logout(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), String> {
    require_main_window(&window)?;
    let _account = state.sync_lock.lock().await;
    state.auth_gen.fetch_add(1, Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(auth::delete_token)
        .await
        .map_err(|_| "Failed clearing token".to_string())??;
    if let Ok(mut guard) = state.cached_user.lock() {
        *guard = None;
    }
    state.auth_gen.fetch_add(1, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub(crate) async fn github_list_repos(
    window: tauri::WebviewWindow,
) -> Result<Vec<GitHubRepo>, String> {
    require_main_window(&window)?;
    github_sync::list_repos().await
}

#[tauri::command]
pub(crate) async fn github_create_sync_repo(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    name: String,
    is_private: bool,
    description: Option<String>,
) -> Result<SyncRepoTarget, String> {
    require_main_window(&window)?;
    let _guard = state.sync_lock.lock().await;
    github_sync::create_sync_repo(&state.storage, &name, is_private, description.as_deref()).await
}

#[tauri::command]
pub(crate) async fn github_select_sync_repo(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    target: SyncRepoTarget,
) -> Result<SyncRepoTarget, String> {
    require_main_window(&window)?;
    let _guard = state.sync_lock.lock().await;
    github_sync::select_sync_repo(&state.storage, target)
}

#[tauri::command]
pub(crate) async fn sync_now(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<SyncReport, String> {
    require_main_window(&window)?;
    let _guard = state
        .sync_lock
        .try_lock()
        .map_err(|_| "Another sync operation is active.")?;
    let os_prefs_path = OsKind::current().desktop_preferences_repo_path();
    let mut desktop_updated = false;
    let report = github_sync::sync_with_updates(&state.storage, |paths| {
        if paths.iter().any(|p| p == os_prefs_path) {
            desktop_updated = true;
        }
        let _ = window.emit("vault-files-updated", paths);
    })
    .await?;
    if desktop_updated {
        if let Ok(cfg) = state.storage.get_pill_config() {
            let _ = pill::apply_pill_config(&app, &cfg);
            let _ = app.emit("pill-config-updated", &cfg);
        }
    }
    Ok(report)
}

#[tauri::command]
pub(crate) async fn github_list_branches(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<GitBranchInfo>, String> {
    require_main_window(&window)?;
    github_sync::list_branches(&state.storage).await
}

#[tauri::command]
pub(crate) async fn github_list_commits(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    branch: Option<String>,
) -> Result<Vec<GitCommitInfo>, String> {
    require_main_window(&window)?;
    github_sync::list_commits(&state.storage, branch.as_deref()).await
}

#[tauri::command]
pub(crate) async fn github_preview_commit_settings(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    commit_sha: String,
) -> Result<CommitSettingsPreview, String> {
    require_main_window(&window)?;
    github_sync::preview_commit_settings(&state.storage, &commit_sha).await
}

#[tauri::command]
pub(crate) async fn github_push_settings_now(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<String, String> {
    require_main_window(&window)?;
    let _guard = state.sync_lock.lock().await;
    github_sync::push_settings_now(&state.storage).await
}

#[tauri::command]
pub(crate) async fn resolve_sync_conflict(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    repo_path: String,
    resolution: ConflictResolution,
    local_hash: String,
    remote_hash: String,
) -> Result<(), String> {
    require_main_window(&window)?;
    let _guard = state.sync_lock.lock().await;
    github_sync::resolve_conflict(
        &state.storage,
        &repo_path,
        resolution,
        &local_hash,
        &remote_hash,
    )
    .await?;
    if resolution != ConflictResolution::KeepLocal {
        if OsKind::from_desktop_preferences_repo_path(&repo_path) == Some(OsKind::current()) {
            if let Ok(cfg) = state.storage.get_pill_config() {
                let _ = pill::apply_pill_config(&app, &cfg);
                let _ = app.emit("pill-config-updated", &cfg);
            }
        }
        // The caller reloads the completed batch once. Only notify detached notes here.
        for (label, peer) in app.webview_windows() {
            if label.starts_with("note-") {
                let _ = peer.emit_to(label, "vault-files-updated", vec![&repo_path]);
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn get_sync_status(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<SyncStatusSummary, String> {
    require_main_window(&window)?;
    let storage = state.storage.clone();
    let req_auth_gen = state.auth_gen.load(Ordering::SeqCst);
    let (sync_state, token, pending, vault_dir) = tauri::async_runtime::spawn_blocking(move || {
        let sync_state = storage.load_sync_state().map_err(|e| e.to_string())?;
        let token = auth::load_token().map_err(|e| e.to_string())?;
        let pending = github_sync::count_pending_local_changes(&storage, &sync_state);
        let vault_dir = storage.active_vault_dir().to_string_lossy().to_string();
        Ok::<_, String>((sync_state, token, pending, vault_dir))
    })
    .await
    .map_err(|_| "Failed reading sync status".to_string())??;

    if req_auth_gen != state.auth_gen.load(Ordering::SeqCst) {
        return Err("Account changed during status check".into());
    }
    let user = if let Some(tok) = token {
        let cached = state.cached_user.lock().ok().and_then(|g| g.clone());
        if cached.is_some() {
            cached
        } else {
            match auth::fetch_authenticated_user(&tok).await {
                Ok(u) => {
                    if let Ok(mut guard) = state.cached_user.lock() {
                        if state.auth_gen.load(Ordering::SeqCst) == req_auth_gen {
                            *guard = Some(u.clone());
                        }
                    }
                    Some(u)
                }
                Err(error) => return Err(error.to_string()),
            }
        }
    } else {
        None
    };

    let os = OsKind::current();

    if req_auth_gen != state.auth_gen.load(Ordering::SeqCst) {
        return Err("Account changed during status check".into());
    }
    let current = state.storage.load_sync_state().map_err(|e| e.to_string())?;
    if vault_dir != state.storage.active_vault_dir().to_string_lossy()
        || current
            .repo
            .as_ref()
            .map(|r| (&r.owner, &r.repo, &r.branch))
            != sync_state
                .repo
                .as_ref()
                .map(|r| (&r.owner, &r.repo, &r.branch))
    {
        return Err("Sync destination changed during status check".into());
    }
    Ok(SyncStatusSummary {
        connected: user.is_some(),
        user,
        repo: sync_state.repo,
        last_synced_at: sync_state.last_synced_at,
        pending_local_changes: pending.unwrap_or_default(),
        scan_failed: pending.is_none(),
        pending_reviews: sync_state.pending_reviews.len(),
        history: sync_state.history,
        current_os: os,
        current_os_label: os.label().to_string(),
        vault_dir,
    })
}
