mod auth;
mod desktop;
mod github_sync;
mod models;
mod os_nav;
mod storage;
mod terminal;
mod usage;

use crate::models::{
    AppSettings, CommitSettingsPreview, ConflictResolution, DeviceCodeStart, DevicePollResult,
    FolderBookmark, FolderBookmarkStatus, GitBranchInfo, GitCommitInfo, GitHubRepo, GitHubUser,
    NoteDocument, OsKind, SyncRepoTarget, SyncReport, SyncStatusSummary, VaultEntry,
};
use crate::storage::StorageManager;
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};

static EXIT_CONFIRMED: AtomicBool = AtomicBool::new(false);

struct AppState {
    storage: StorageManager,
    cached_user: Mutex<Option<GitHubUser>>,
}

#[tauri::command]
fn get_vault_tree(state: State<'_, AppState>) -> Result<Vec<VaultEntry>, String> {
    state.storage.list_vault_tree().map_err(|e| e.to_string())
}

#[tauri::command]
fn read_note(state: State<'_, AppState>, path: String) -> Result<NoteDocument, String> {
    state.storage.read_note(&path).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_note(
    state: State<'_, AppState>,
    path: String,
    content: String,
) -> Result<NoteDocument, String> {
    state
        .storage
        .save_note(&path, &content)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn create_note(
    state: State<'_, AppState>,
    path: String,
    content: Option<String>,
) -> Result<NoteDocument, String> {
    state
        .storage
        .create_note(&path, content.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn create_note_folder(state: State<'_, AppState>, path: String) -> Result<String, String> {
    state.storage.create_folder(&path).map_err(|e| e.to_string())
}

#[tauri::command]
fn rename_note_entry(
    state: State<'_, AppState>,
    old_path: String,
    new_path: String,
) -> Result<String, String> {
    state
        .storage
        .rename_entry(&old_path, &new_path)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_note_entry(state: State<'_, AppState>, path: String) -> Result<(), String> {
    state.storage.delete_entry(&path).map_err(|e| e.to_string())
}

#[tauri::command]
fn reveal_note_in_os(state: State<'_, AppState>, path: String) -> Result<(), String> {
    let full = state
        .storage
        .resolve_vault_path(&path)
        .map_err(|e| e.to_string())?;
    os_nav::reveal_in_explorer(&full.to_string_lossy())
}

fn note_window_label(rel_path: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(rel_path.to_lowercase().as_bytes());
    let digest = hex::encode(hasher.finalize());
    format!("note-{}", &digest[..12])
}

#[tauri::command]
fn confirm_exit_app(app: tauri::AppHandle) {
    EXIT_CONFIRMED.store(true, Ordering::SeqCst);
    app.exit(0);
}

#[tauri::command]
async fn open_note_window(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<(), String> {
    let doc = state.storage.read_note(&path).map_err(|e| e.to_string())?;
    let label = note_window_label(&doc.path);

    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let init_script = format!(
        "window.__RBOX_NOTE_PATH__ = {};",
        serde_json::to_string(&doc.path).map_err(|e| e.to_string())?
    );

    let mut builder = WebviewWindowBuilder::new(
        &app,
        label,
        WebviewUrl::App("index.html".into()),
    )
    .title(format!("{} — Dev-RBox", doc.name))
    .inner_size(760.0, 620.0)
    .min_inner_size(420.0, 320.0)
    .resizable(true)
    .initialization_script(&init_script);

    if let (Some(px), Some(py)) = (x, y) {
        if px.is_finite() && py.is_finite() {
            builder = builder.position((px - 120.0).max(0.0), (py - 24.0).max(0.0));
        } else {
            builder = builder.center();
        }
    } else {
        builder = builder.center();
    }

    builder.build().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.storage.get_settings().map_err(|e| e.to_string())
}

#[tauri::command]
fn save_settings(state: State<'_, AppState>, settings: AppSettings) -> Result<AppSettings, String> {
    state
        .storage
        .save_settings(&settings)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn open_folder_in_explorer(path: String) -> Result<(), String> {
    os_nav::open_folder_in_explorer(&path)
}

#[tauri::command]
fn open_folder_in_terminal(path: String) -> Result<(), String> {
    os_nav::open_folder_in_terminal(&path)
}

#[tauri::command]
fn open_folder_in_editor(path: String, editor_cmd: String) -> Result<(), String> {
    os_nav::open_folder_in_editor(&path, &editor_cmd)
}

#[tauri::command]
fn check_bookmark_paths(bookmarks: Vec<FolderBookmark>) -> Vec<FolderBookmarkStatus> {
    os_nav::check_bookmark_paths(&bookmarks)
}

#[tauri::command]
async fn github_device_flow_start(client_id: String) -> Result<DeviceCodeStart, String> {
    auth::device_flow_start(&client_id).await
}

#[tauri::command]
async fn github_device_flow_poll(
    state: State<'_, AppState>,
    client_id: String,
    device_code: String,
) -> Result<DevicePollResult, String> {
    let res = auth::device_flow_poll(&client_id, &device_code).await?;
    if let Some(ref user) = res.user {
        if let Ok(mut guard) = state.cached_user.lock() {
            *guard = Some(user.clone());
        }
    }
    Ok(res)
}

#[tauri::command]
async fn github_login_with_token(
    state: State<'_, AppState>,
    token: String,
) -> Result<GitHubUser, String> {
    let user = auth::login_with_token(&token).await?;
    if let Ok(mut guard) = state.cached_user.lock() {
        *guard = Some(user.clone());
    }
    Ok(user)
}

#[tauri::command]
fn github_logout(state: State<'_, AppState>) -> Result<(), String> {
    auth::delete_token()?;
    if let Ok(mut guard) = state.cached_user.lock() {
        *guard = None;
    }
    Ok(())
}

#[tauri::command]
async fn github_list_repos() -> Result<Vec<GitHubRepo>, String> {
    github_sync::list_repos().await
}

#[tauri::command]
async fn github_create_sync_repo(
    state: State<'_, AppState>,
    name: String,
    is_private: bool,
    description: Option<String>,
) -> Result<SyncRepoTarget, String> {
    github_sync::create_sync_repo(&state.storage, &name, is_private, description.as_deref()).await
}

#[tauri::command]
fn github_select_sync_repo(
    state: State<'_, AppState>,
    target: SyncRepoTarget,
) -> Result<SyncRepoTarget, String> {
    github_sync::select_sync_repo(&state.storage, target)
}

#[tauri::command]
async fn sync_now(state: State<'_, AppState>) -> Result<SyncReport, String> {
    github_sync::sync_now(&state.storage).await
}

#[tauri::command]
async fn github_list_branches(state: State<'_, AppState>) -> Result<Vec<GitBranchInfo>, String> {
    github_sync::list_branches(&state.storage).await
}

#[tauri::command]
async fn github_list_commits(
    state: State<'_, AppState>,
    branch: Option<String>,
) -> Result<Vec<GitCommitInfo>, String> {
    github_sync::list_commits(&state.storage, branch.as_deref()).await
}

#[tauri::command]
async fn github_preview_commit_settings(
    state: State<'_, AppState>,
    commit_sha: String,
) -> Result<CommitSettingsPreview, String> {
    github_sync::preview_commit_settings(&state.storage, &commit_sha).await
}

#[tauri::command]
async fn github_push_settings_now(state: State<'_, AppState>) -> Result<String, String> {
    github_sync::push_settings_now(&state.storage).await
}

#[tauri::command]
async fn resolve_sync_conflict(
    state: State<'_, AppState>,
    repo_path: String,
    resolution: ConflictResolution,
    remote_content: String,
) -> Result<(), String> {
    github_sync::resolve_conflict(&state.storage, &repo_path, resolution, &remote_content).await
}

#[tauri::command]
async fn get_sync_status(state: State<'_, AppState>) -> Result<SyncStatusSummary, String> {
    let sync_state = state.storage.load_sync_state().map_err(|e| e.to_string())?;
    let token = auth::load_token().unwrap_or(None);

    let user = if let Some(tok) = token {
        let cached = state.cached_user.lock().ok().and_then(|g| g.clone());
        if cached.is_some() {
            cached
        } else {
            match auth::fetch_authenticated_user(&tok).await {
                Ok(u) => {
                    if let Ok(mut guard) = state.cached_user.lock() {
                        *guard = Some(u.clone());
                    }
                    Some(u)
                }
                Err(_) => None,
            }
        }
    } else {
        None
    };

    let os = OsKind::current();
    let pending = github_sync::count_pending_local_changes(&state.storage);

    Ok(SyncStatusSummary {
        connected: user.is_some(),
        user,
        repo: sync_state.repo,
        last_synced_at: sync_state.last_synced_at,
        pending_local_changes: pending,
        history: sync_state.history,
        current_os: os,
        current_os_label: os.label().to_string(),
        vault_dir: state.storage.active_vault_dir().to_string_lossy().to_string(),
    })
}

fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    let open_item = MenuItem::with_id(app, "open", "Open Dev-RBox", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_item, &quit_item])?;

    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("Dev-RBox")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                if let Some(win) = tray.app_handle().get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    let _ = builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(terminal::Sessions::default())
        .manage(desktop::Monitor::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve application data directory");
            let storage = StorageManager::new(data_dir)
                .expect("failed to initialize Dev-RBox local storage");

            app.manage(AppState {
                storage,
                cached_user: Mutex::new(None),
            });

            let _ = setup_tray(app);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() != "main" {
                    return;
                }
                if EXIT_CONFIRMED.load(Ordering::SeqCst) {
                    return;
                }
                let state = window.state::<AppState>();
                let behavior = state
                    .storage
                    .get_settings()
                    .map(|s| s.effective_close_behavior().to_string())
                    .unwrap_or_else(|_| "saveAndClose".to_string());
                match behavior.as_str() {
                    "tray" => {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    "saveAndClose" => {
                        api.prevent_close();
                        let _ = window.emit("rbox-close-save-request", ());
                    }
                    _ => {
                        // "closeWithoutSaving": allow immediate exit without flushing drafts
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            usage::usage_keys,
            usage::set_usage_key,
            usage::read_usage,
            desktop::machine_stats,
            desktop::installed_apps,
            desktop::launch_app,
            terminal::start_terminal,
            terminal::terminal_input,
            terminal::resize_terminal,
            terminal::close_terminal,
            get_vault_tree,
            read_note,
            save_note,
            create_note,
            create_note_folder,
            rename_note_entry,
            delete_note_entry,
            reveal_note_in_os,
            open_note_window,
            confirm_exit_app,
            get_settings,
            save_settings,
            open_folder_in_explorer,
            open_folder_in_terminal,
            open_folder_in_editor,
            check_bookmark_paths,
            github_device_flow_start,
            github_device_flow_poll,
            github_login_with_token,
            github_logout,
            github_list_repos,
            github_create_sync_repo,
            github_select_sync_repo,
            github_list_branches,
            github_list_commits,
            github_preview_commit_settings,
            github_push_settings_now,
            sync_now,
            resolve_sync_conflict,
            get_sync_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Dev-RBox");
}
