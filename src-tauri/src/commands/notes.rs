use crate::models::{NoteDocument, NoteSearchRequest, NoteSearchResult, VaultEntry};
use crate::{
    note_broker, os_nav, require_main_or_note_window, require_main_window, vault_guard, AppState,
};
use tauri::{Emitter, Manager, State};

#[tauri::command]
pub(crate) fn get_vault_dir(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<String, String> {
    require_main_window(&window)?;
    Ok(state
        .storage
        .active_vault_dir()
        .to_string_lossy()
        .into_owned())
}

#[tauri::command]
pub(crate) async fn get_vault_tree(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<VaultEntry>, String> {
    require_main_or_note_window(&window)?;
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        storage.list_vault_tree().map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Failed to read vault".to_string())?
}

#[tauri::command]
pub(crate) async fn read_note(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    path: String,
) -> Result<NoteDocument, String> {
    require_main_or_note_window(&window)?;
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        storage.read_note(&path).map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Failed to read note".to_string())?
}

#[tauri::command]
pub(crate) fn note_dirty(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    path: String,
    dirty: bool,
) -> Result<(), String> {
    require_main_or_note_window(&window)?;
    let file = state
        .storage
        .resolve_vault_path(&path)
        .map_err(|e| e.to_string())?;
    vault_guard::commit().mark(window.label(), &file, dirty);
    Ok(())
}

#[tauri::command]
pub(crate) fn sync_note_draft(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
    content: String,
    base_version: String,
    dirty: bool,
) -> Result<note_broker::NoteDraftEvent, String> {
    require_main_or_note_window(&window)?;
    let file = state
        .storage
        .resolve_vault_path(&path)
        .map_err(|e| e.to_string())?;
    let name = file
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&path)
        .to_string();
    let source_window = window.label().to_string();
    vault_guard::commit().mark(&source_window, &file, dirty);
    let event = note_broker::update_draft(
        &file,
        path,
        name,
        content,
        base_version,
        dirty,
        source_window.clone(),
    );
    // Emit only to peer note windows ("main" and "note-*") so auxiliary windows
    // (pill, scratchpad, editor, git, toast, pin) are not woken on every keystroke.
    for target in app.webview_windows().keys() {
        if target != &source_window && (target == "main" || target.starts_with("note-")) {
            let _ = app.emit_to(target, "rbox-note-draft", &event);
        }
    }
    Ok(event)
}

#[tauri::command]
pub(crate) fn get_live_note_draft(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    path: String,
) -> Result<Option<note_broker::NoteDraftEvent>, String> {
    require_main_or_note_window(&window)?;
    let file = state
        .storage
        .resolve_vault_path(&path)
        .map_err(|e| e.to_string())?;
    Ok(note_broker::get_draft(&file))
}

#[tauri::command]
pub(crate) async fn save_note(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
    content: String,
    expected_version: String,
) -> Result<NoteDocument, String> {
    require_main_or_note_window(&window)?;
    let storage = state.storage.clone();
    let source_window = window.label().to_string();
    let app_handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = vault_guard::commit();
        let file = storage.resolve_vault_path(&path).map_err(|e| e.to_string())?;
        let current = storage.read_note(&path).map_err(|e| e.to_string())?;
        if current.version != expected_version {
            if current.content == content {
                guard.mark(&source_window, &file, false);
                if note_broker::get_draft(&file).is_some() {
                    let event = note_broker::record_save(&file, current.clone(), source_window);
                    let _ = app_handle.emit("rbox-note-updated", event);
                }
                return Ok(current);
            }
            return Err("This note changed on disk. Your draft is still open. Copy your changes before reloading.".into());
        }
        let saved = storage.save_note(&path, &content).map_err(|e| e.to_string())?;
        guard.mark(&source_window, &file, false);
        let had_draft = note_broker::get_draft(&file).is_some();
        if saved.version != current.version || had_draft {
            let event = note_broker::record_save(&file, saved.clone(), source_window);
            let _ = app_handle.emit("rbox-note-updated", event);
        }
        Ok(saved)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn create_note(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    path: String,
    content: Option<String>,
) -> Result<NoteDocument, String> {
    require_main_window(&window)?;
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _write = vault_guard::commit();
        storage
            .create_note(&path, content.as_deref())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Failed to create note".to_string())?
}

#[tauri::command]
pub(crate) async fn create_note_folder(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    path: String,
) -> Result<String, String> {
    require_main_window(&window)?;
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        storage.create_folder(&path).map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Failed creating note folder.".to_string())?
}

#[tauri::command]
pub(crate) async fn rename_note_entry(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    old_path: String,
    new_path: String,
) -> Result<String, String> {
    require_main_window(&window)?;
    let storage = state.storage.clone();
    let app_handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let guard = vault_guard::commit();
        let file = storage
            .resolve_vault_path(&old_path)
            .map_err(|e| e.to_string())?;
        guard.ensure_saved(&file)?;
        let broker_key = note_broker::canonical_key(&file);
        let renamed = storage
            .rename_entry(&old_path, &new_path)
            .map_err(|e| e.to_string())?;
        drop(guard);
        note_broker::remove_by_key(&broker_key);
        let _ = app_handle.emit(
            "rbox-note-renamed",
            serde_json::json!({ "oldPath": old_path, "newPath": renamed }),
        );
        Ok(renamed)
    })
    .await
    .map_err(|_| "Failed to rename note entry".to_string())?
}

#[tauri::command]
pub(crate) async fn delete_note_entry(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<(), String> {
    require_main_window(&window)?;
    let storage = state.storage.clone();
    let app_handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let guard = vault_guard::commit();
        let file = storage
            .resolve_vault_path(&path)
            .map_err(|e| e.to_string())?;
        guard.ensure_saved(&file)?;
        let broker_key = note_broker::canonical_key(&file);
        storage.delete_entry(&path).map_err(|e| e.to_string())?;
        drop(guard);
        note_broker::remove_by_key(&broker_key);
        let _ = app_handle.emit("rbox-note-deleted", serde_json::json!({ "path": path }));
        Ok(())
    })
    .await
    .map_err(|_| "Failed to delete note entry".to_string())?
}

#[tauri::command]
pub(crate) async fn search_notes(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    request: NoteSearchRequest,
) -> Result<Vec<NoteSearchResult>, String> {
    require_main_window(&window)?;
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        storage.search_notes(&request).map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Note search task failed".to_string())?
}

#[tauri::command]
pub(crate) fn reveal_note_in_os(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    path: String,
) -> Result<(), String> {
    require_main_or_note_window(&window)?;
    let full = state
        .storage
        .resolve_vault_path(&path)
        .map_err(|e| e.to_string())?;
    os_nav::reveal_in_explorer(&full.to_string_lossy())
}
