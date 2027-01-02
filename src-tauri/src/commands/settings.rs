use crate::models::{AppSettings, DesktopPreferences};
use crate::{
    os_nav, pill, require_any_known_window, require_main_or_editor_window, require_main_window,
    vault_guard, AppState,
};
use tauri::{Emitter, Manager, State};

#[tauri::command]
pub(crate) fn get_settings(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<AppSettings, String> {
    require_any_known_window(&window)?;
    state.storage.get_settings().map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn save_settings(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    require_main_window(&window)?;
    let current = state.storage.get_settings().map_err(|e| e.to_string())?;
    let _switch = if settings.vault_path != current.vault_path {
        Some(
            state
                .sync_lock
                .try_lock()
                .map_err(|_| "Wait for sync to finish before switching vaults.")?,
        )
    } else {
        None
    };
    let _write = vault_guard::commit();
    if _switch.is_some() {
        if _write.has_any_dirty() {
            return Err("Save open drafts before switching vaults.".into());
        }
        if window
            .app_handle()
            .webview_windows()
            .keys()
            .any(|k| k.starts_with("note-"))
        {
            return Err("Close detached notes before switching vaults.".into());
        }
        let mut sync = state.storage.load_sync_state().map_err(|e| e.to_string())?;
        if sync.repo.is_some() && sync.vault_dir.is_none() {
            sync.vault_dir = Some(
                state
                    .storage
                    .active_vault_dir()
                    .to_string_lossy()
                    .into_owned(),
            );
            state
                .storage
                .save_sync_state(&sync)
                .map_err(|e| e.to_string())?;
        }
    }
    let saved = state
        .storage
        .save_settings(&settings)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("rbox-theme-updated", &saved.theme);
    Ok(saved)
}

#[tauri::command]
pub(crate) fn get_desktop_preferences(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<DesktopPreferences, String> {
    require_main_window(&window)?;
    state
        .storage
        .get_desktop_preferences()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) async fn save_desktop_preferences(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    preferences: DesktopPreferences,
) -> Result<DesktopPreferences, String> {
    require_main_window(&window)?;
    let has_pill = preferences.pill.is_some();
    let storage = state.storage.clone();
    let saved = tauri::async_runtime::spawn_blocking(move || {
        storage
            .save_desktop_preferences(&preferences, true)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Failed to save desktop preferences".to_string())??;
    if has_pill {
        if let Some(ref cfg) = saved.pill {
            let _ = pill::apply_pill_config(&app, cfg);
            let _ = app.emit("pill-config-updated", cfg);
        }
    }
    Ok(saved)
}

#[tauri::command]
pub(crate) fn get_terminal_profiles(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<serde_json::Value>, String> {
    require_main_window(&window)?;
    state
        .storage
        .get_terminal_profiles()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) async fn save_terminal_profiles(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    profiles: serde_json::Value,
) -> Result<serde_json::Value, String> {
    require_main_window(&window)?;
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _write = vault_guard::commit();
        storage
            .save_terminal_profiles(&profiles)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Failed to save terminal profiles".to_string())?
}

#[tauri::command]
pub(crate) fn get_bookmarks(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<serde_json::Value>, String> {
    require_main_window(&window)?;
    state.storage.get_bookmarks().map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) async fn save_bookmarks(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    bookmarks: serde_json::Value,
) -> Result<serde_json::Value, String> {
    require_main_window(&window)?;
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _write = vault_guard::commit();
        storage
            .save_bookmarks(&bookmarks)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Failed to save bookmarks".to_string())?
}

#[tauri::command]
pub(crate) fn get_autostart(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    require_main_window(&window)?;
    #[cfg(desktop)]
    {
        use tauri_plugin_autostart::ManagerExt;
        app.autolaunch().is_enabled().map_err(|e| e.to_string())
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Ok(false)
    }
}

#[tauri::command]
pub(crate) fn set_autostart(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    enabled: bool,
) -> Result<bool, String> {
    require_main_window(&window)?;
    #[cfg(desktop)]
    {
        use tauri_plugin_autostart::ManagerExt;
        let manager = app.autolaunch();
        if enabled {
            manager.enable().map_err(|e| e.to_string())?;
        } else {
            manager.disable().map_err(|e| e.to_string())?;
        }
        manager.is_enabled().map_err(|e| e.to_string())
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, enabled);
        Err("Autostart is only supported on desktop platforms.".to_string())
    }
}

#[tauri::command]
pub(crate) fn open_folder_in_explorer(
    window: tauri::WebviewWindow,
    path: String,
) -> Result<(), String> {
    require_main_or_editor_window(&window)?;
    os_nav::open_folder_in_explorer(&path)
}

#[tauri::command]
pub(crate) async fn detect_installed_ides(
    window: tauri::WebviewWindow,
) -> Result<Vec<os_nav::DetectedIde>, String> {
    require_main_window(&window)?;
    Ok(
        tauri::async_runtime::spawn_blocking(os_nav::detect_installed_ides)
            .await
            .unwrap_or_default(),
    )
}

#[tauri::command]
pub(crate) async fn open_folder_in_ide(
    window: tauri::WebviewWindow,
    folder: String,
    command: String,
    args: Option<String>,
) -> Result<(), String> {
    require_main_or_editor_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        os_nav::open_folder_in_ide(&folder, &command, args.as_deref())
    })
    .await
    .map_err(|_| "Failed to launch IDE".to_string())?
}

#[tauri::command]
pub(crate) async fn open_project_file_in_ide(
    window: tauri::WebviewWindow,
    root: String,
    rel_path: String,
    command: String,
    args: Option<String>,
) -> Result<(), String> {
    require_main_or_editor_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        os_nav::open_project_file_in_ide(&root, &rel_path, &command, args.as_deref())
    })
    .await
    .map_err(|_| "Failed to launch IDE".to_string())?
}

#[tauri::command]
pub(crate) async fn open_external_terminal(
    window: tauri::WebviewWindow,
    path: String,
    shell: Option<String>,
) -> Result<(), String> {
    require_main_or_editor_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        os_nav::open_external_terminal(&path, shell.as_deref())
    })
    .await
    .map_err(|_| "Failed to open external terminal".to_string())?
}
