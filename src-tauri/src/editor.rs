use crate::project_fs::{detect_language, resolve_contained_path, strip_windows_extended_prefix};
use crate::storage::{persist_atomic, stage_atomic, write_atomic};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Emitter, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::project_fs::MAX_PREVIEW_BYTES as PREVIEW;

const MAX_EDIT: u64 = 4 * 1024 * 1024;

// Only native file choices, drops, and files resolved inside the actual project
// grant write access. The webview cannot supply a different root to save into.
#[derive(Default)]
struct Access {
    paths: HashSet<PathBuf>,
    dirty: HashSet<PathBuf>,
}

#[derive(Default)]
pub struct Editors {
    windows: Mutex<HashMap<String, Access>>,
    pending_files: Mutex<HashMap<String, Vec<String>>>,
    quitting: Mutex<Option<String>>,
    saves: Mutex<()>,
    recents: Mutex<()>,
}

impl Editors {
    pub(crate) fn is_file_granted(&self, label: &str, path: &Path) -> bool {
        let Ok(canon) = fs::canonicalize(path) else {
            return false;
        };
        let target_key = display(&canon).to_lowercase();
        let windows = self.windows.lock().unwrap_or_else(|e| e.into_inner());
        windows.get(label).is_some_and(|ws| {
            ws.paths.iter().any(|p| {
                if cfg!(windows) {
                    display(p).to_lowercase() == target_key
                } else {
                    p == &canon
                }
            })
        })
    }
}

fn check(window: &WebviewWindow) -> Result<(), String> {
    if !window.label().starts_with("editor-") {
        return Err("Only an editor can access code documents.".into());
    }
    Ok(())
}

// Close one window at a time so the normal Save / Discard / Cancel flow also
// handles tray Quit and requests from the main window.
pub fn request_quit(app: &tauri::AppHandle, closed: Option<&str>) -> bool {
    let state = app.state::<Editors>();
    let mut pending = state.quitting.lock().unwrap_or_else(|e| e.into_inner());
    if pending.is_some() {
        return true;
    }
    if let Some((label, win)) = app
        .webview_windows()
        .into_iter()
        .find(|(l, _)| l.starts_with("editor-") && Some(l.as_str()) != closed)
    {
        *pending = Some(label);
        drop(pending);
        if win.close().is_err() {
            *state.quitting.lock().unwrap_or_else(|e| e.into_inner()) = None;
        }
        return true;
    }
    false
}

pub fn closed(app: &tauri::AppHandle, label: &str) -> bool {
    let state = app.state::<Editors>();
    state
        .windows
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(label);
    state
        .pending_files
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(label);
    let mut pending = state.quitting.lock().unwrap_or_else(|e| e.into_inner());
    if pending.as_deref() == Some(label) {
        *pending = None;
        return true;
    }
    false
}

pub fn queue_pending_files(app: &tauri::AppHandle, label: &str, files: &[String]) {
    if files.is_empty() {
        return;
    }
    let state = app.state::<Editors>();
    let mut pending = state
        .pending_files
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let entry = pending.entry(label.to_owned()).or_default();
    for file in files {
        if !entry.contains(file) {
            entry.push(file.clone());
        }
    }
}

#[tauri::command]
pub fn editor_take_pending_files(window: WebviewWindow) -> Result<Vec<String>, String> {
    check(&window)?;
    let state = window.state::<Editors>();
    let mut pending = state
        .pending_files
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    Ok(pending.remove(window.label()).unwrap_or_default())
}

#[tauri::command]
pub fn editor_cancel_quit(window: WebviewWindow) {
    let state = window.state::<Editors>();
    let mut pending = state.quitting.lock().unwrap_or_else(|e| e.into_inner());
    if pending.as_deref() == Some(window.label()) {
        *pending = None;
    }
}

fn local_path(raw: &str) -> Result<PathBuf, String> {
    let path = Path::new(raw);
    if !path.is_absolute() || crate::app_icons::is_unc_or_device_path(raw) {
        return Err("Select a local file.".into());
    }
    if path.exists() {
        return fs::canonicalize(path).map_err(|e| e.to_string());
    }
    let parent = path
        .parent()
        .ok_or("Missing parent folder.")?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if !parent.is_dir() {
        return Err("Select a valid folder.".into());
    }
    Ok(parent.join(path.file_name().ok_or("Missing file name.")?))
}

fn display(path: &Path) -> String {
    let value = strip_windows_extended_prefix(path);
    if cfg!(windows) {
        value.replace('\\', "/")
    } else {
        value
    }
}

fn grant(state: &Editors, label: &str, paths: &[PathBuf]) -> Vec<String> {
    let files: Vec<_> = paths
        .iter()
        .filter_map(|p| local_path(&display(p)).ok())
        .filter(|p| p.is_file())
        .collect();
    let names = files.iter().map(|p| display(p)).collect();
    state
        .windows
        .lock()
        .unwrap()
        .entry(label.to_owned())
        .or_default()
        .paths
        .extend(files);
    names
}

pub fn accept_drop(window: &tauri::Window, paths: &[PathBuf]) {
    let files = grant(&window.state::<Editors>(), window.label(), paths);
    let _ = window.emit_to(window.label(), "editor-files", files);
}

#[tauri::command]
pub async fn editor_pick_files(window: WebviewWindow) -> Result<Vec<String>, String> {
    check(&window)?;
    let files = window
        .dialog()
        .file()
        .set_parent(&window)
        .blocking_pick_files()
        .unwrap_or_default();
    let paths = files
        .into_iter()
        .filter_map(|f| f.into_path().ok())
        .collect::<Vec<_>>();
    Ok(grant(&window.state::<Editors>(), window.label(), &paths))
}

fn recent_path(window: &WebviewWindow) -> Result<PathBuf, String> {
    Ok(window
        .app_handle()
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("recent-code.json"))
}

#[tauri::command]
pub fn editor_recent_files(window: WebviewWindow) -> Result<Vec<String>, String> {
    check(&window)?;
    let files: Vec<String> = fs::read(recent_path(&window)?)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    Ok(files)
}

fn remember(window: &WebviewWindow, path: &Path) {
    if window.label() != crate::editor_window_label("") {
        return;
    }
    let state = window.state::<Editors>();
    let _guard = state.recents.lock().unwrap_or_else(|e| e.into_inner());
    if let (Ok(dest), Ok(mut files)) = (recent_path(window), editor_recent_files(window.clone())) {
        let file = display(path);
        if files.first() == Some(&file) {
            return;
        }
        files.retain(|f| f != &file);
        files.insert(0, file);
        files.truncate(30);
        if let Ok(data) = serde_json::to_vec(&files) {
            let _ = write_atomic(&dest, &data, false, true);
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    path: String,
    language: String,
    content: String,
    size: u64,
    version: Option<String>,
    reason: Option<String>,
    truncated: bool,
    is_binary: bool,
    rel_path: String,
    line_count: usize,
}

fn version(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn mixed_endings(bytes: &[u8]) -> bool {
    // Most files contain no carriage returns.
    if !bytes.contains(&b'\r') {
        return false;
    }
    bytes.iter().enumerate().any(|(i, &b)| match b {
        b'\r' => bytes.get(i + 1) != Some(&b'\n'),
        b'\n' => i == 0 || bytes[i - 1] != b'\r',
        _ => false,
    })
}

fn load(path: &Path) -> Result<Document, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("Expected a file.".into());
    }
    let size = meta.len();
    let limit = if size > MAX_EDIT {
        PREVIEW as u64
    } else {
        MAX_EDIT + 1
    };
    let mut bytes = Vec::with_capacity(size.min(limit) as usize);
    file.take(limit)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    let truncated = size > MAX_EDIT || bytes.len() as u64 != size;
    let is_binary = bytes.contains(&0);
    let decoded = String::from_utf8(bytes);
    let reason = if truncated {
        Some("Incomplete preview")
    } else if is_binary || decoded.is_err() {
        Some("Unsupported encoding")
    } else if meta.permissions().readonly() {
        Some("Read-only file")
    } else if mixed_endings(decoded.as_deref().unwrap_or_default().as_bytes()) {
        Some("Mixed or legacy line endings")
    } else {
        None
    };
    let content = if is_binary {
        String::new()
    } else {
        decoded.unwrap_or_else(|err| String::from_utf8_lossy(err.as_bytes()).into_owned())
    };
    let path = display(path);
    Ok(Document {
        rel_path: path.clone(),
        language: detect_language(&path),
        path,
        line_count: content.lines().count(),
        version: reason.is_none().then(|| version(content.as_bytes())),
        content,
        size,
        reason: reason.map(str::to_owned),
        truncated,
        is_binary,
    })
}

#[tauri::command]
pub async fn read_editor_file(
    window: WebviewWindow,
    root: String,
    rel_path: String,
) -> Result<Document, String> {
    check(&window)?;
    let state = window.state::<Editors>();
    let path = if Path::new(&rel_path).is_absolute() {
        let path = local_path(&rel_path)?;
        let granted = state
            .windows
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(window.label())
            .is_some_and(|a| a.paths.contains(&path));
        if !granted
            && !(window.label() == crate::editor_window_label("")
                && editor_recent_files(window.clone())?.contains(&display(&path)))
        {
            return Err("Reopen this file using Open File.".into());
        }
        path
    } else {
        if root.is_empty() || window.label() != crate::editor_window_label(&root) {
            return Err("Invalid project.".into());
        }
        resolve_contained_path(&root, &rel_path)?.1
    };
    let path_for_load = path.clone();
    let mut doc = tauri::async_runtime::spawn_blocking(move || load(&path_for_load))
        .await
        .map_err(|_| "Failed reading file.".to_string())??;
    doc.rel_path = rel_path;
    if doc.version.is_some() {
        state
            .windows
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entry(window.label().into())
            .or_default()
            .paths
            .insert(path.clone());
    }
    remember(&window, &path);
    Ok(doc)
}

#[derive(Serialize)]
pub struct Destination {
    path: String,
    version: Option<String>,
    language: String,
}

#[tauri::command]
pub async fn editor_pick_save(
    window: WebviewWindow,
    name: String,
) -> Result<Option<Destination>, String> {
    check(&window)?;
    let Some(file) = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(name)
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = local_path(&display(&file.into_path().map_err(|e| e.to_string())?))?;
    let version = if path.exists() {
        Some(
            load(&path)?
                .version
                .ok_or("Choose a different destination. The file cannot be safely replaced.")?,
        )
    } else {
        None
    };
    window
        .state::<Editors>()
        .windows
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .entry(window.label().into())
        .or_default()
        .paths
        .insert(path.clone());
    Ok(Some(Destination {
        path: display(&path),
        version,
        language: detect_language(&display(&path)),
    }))
}

#[tauri::command]
pub fn editor_set_dirty(window: WebviewWindow, path: String, dirty: bool) -> Result<(), String> {
    check(&window)?;
    let state = window.state::<Editors>();
    let mut drafts = crate::vault_guard::commit();
    let mut windows = state.windows.lock().unwrap_or_else(|e| e.into_inner());
    let access = windows.entry(window.label().into()).or_default();
    if let Some(key) = access.paths.iter().find(|p| display(p) == path) {
        drafts.mark(window.label(), key, dirty);
        if dirty {
            access.dirty.insert(key.clone());
        } else {
            access.dirty.remove(key);
        }
    }
    Ok(())
}

pub fn ensure_deletable(window: &WebviewWindow, path: &Path) -> Result<(), String> {
    if window
        .state::<Editors>()
        .windows
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .values()
        .any(|a| a.dirty.iter().any(|p| p.starts_with(path)))
    {
        return Err("Save or discard open edits before deleting this item.".into());
    }
    Ok(())
}

fn save(
    state: &Editors,
    label: &str,
    path: &Path,
    content: &str,
    expected: Option<&str>,
) -> Result<String, String> {
    if content.len() as u64 > MAX_EDIT || content.contains('\0') {
        return Err("Save supports text files up to 4 MiB.".into());
    }
    if !state
        .windows
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(label)
        .is_some_and(|a| a.paths.contains(path))
    {
        return Err("Use Save As to choose a file.".into());
    }
    let parent = path.parent().ok_or("Missing parent folder.")?;
    let tmp = stage_atomic(parent, content.as_bytes()).map_err(|e| e.to_string())?;
    let new_version = version(content.as_bytes());
    // Serialize editor commits, without blocking drops or dirty-state updates during disk I/O.
    let _commit = state.saves.lock().unwrap_or_else(|e| e.into_inner());
    let _write = crate::vault_guard::commit();
    if let Some(expected) = expected {
        if load(path).ok().and_then(|doc| doc.version).as_deref() != Some(expected) {
            return Err(
                "The file changed or is no longer writable. Use Save As to keep your edits.".into(),
            );
        }
    }
    let windows = state.windows.lock().unwrap_or_else(|e| e.into_inner());
    if !windows.contains_key(label) {
        return Err("Editor closed.".into());
    }
    if windows
        .iter()
        .any(|(other, a)| other != label && a.dirty.contains(path))
    {
        return Err("Another window has unsaved edits. Use Save As.".into());
    }
    persist_atomic(tmp, path, expected.is_none(), false).map_err(|e| e.to_string())?;
    Ok(new_version)
}

#[tauri::command]
pub async fn save_editor_file(
    window: WebviewWindow,
    path: String,
    content: String,
    version: Option<String>,
) -> Result<Destination, String> {
    check(&window)?;
    let path = local_path(&path)?;
    let app_handle = window.app_handle().clone();
    let label = window.label().to_owned();
    let path_for_save = path.clone();
    let saved = tauri::async_runtime::spawn_blocking(move || {
        let state = app_handle.state::<Editors>();
        save(&state, &label, &path_for_save, &content, version.as_deref())
    })
    .await
    .map_err(|_| "Failed saving file.".to_string())??;
    remember(&window, &path);
    Ok(Destination {
        path: display(&path),
        version: Some(saved),
        language: detect_language(&display(&path)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn saves_only_the_version_that_was_opened() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.ts");
        let state = Editors::default();
        state
            .windows
            .lock()
            .unwrap()
            .entry("editor".into())
            .or_default()
            .paths
            .insert(path.clone());
        let save = |path: &Path, content: &str, v: Option<&str>| {
            super::save(&state, "editor", path, content, v)
        };
        let v = save(&path, "\u{feff}hello\r\n", None).unwrap();
        assert!(save(&path, "oops", None).is_err());
        let doc = load(&path).unwrap();
        assert_eq!(doc.content, "\u{feff}hello\r\n");
        assert_eq!(v, doc.version.unwrap());
        save(&path, "updated\r\n", Some(&v)).unwrap();
        assert!(save(&path, "stale", Some(&v)).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "updated\r\n");
    }
    #[test]
    fn cannot_overwrite_dirty_or_deleted_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.txt");
        let state = Editors::default();
        assert!(save(&state, "one", &path, "ungranted", None).is_err());
        state
            .windows
            .lock()
            .unwrap()
            .entry("one".into())
            .or_default()
            .paths
            .insert(path.clone());
        let v = save(&state, "one", &path, "original", None).unwrap();
        state
            .windows
            .lock()
            .unwrap()
            .entry("two".into())
            .or_default()
            .dirty
            .insert(path.clone());
        assert!(save(&state, "one", &path, "conflict", Some(&v)).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "original");
        state
            .windows
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove("two");
        fs::remove_file(&path).unwrap();
        assert!(save(&state, "one", &path, "lost", Some(&v)).is_err());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn concurrent_saves_cannot_both_replace_the_same_version() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.txt");
        let state = Editors::default();
        state
            .windows
            .lock()
            .unwrap()
            .entry("editor".into())
            .or_default()
            .paths
            .insert(path.clone());
        let v = save(&state, "editor", &path, "before", None).unwrap();
        std::thread::scope(|s| {
            let a = s.spawn(|| save(&state, "editor", &path, "first", Some(&v)));
            let b = s.spawn(|| save(&state, "editor", &path, "second", Some(&v)));
            assert_ne!(a.join().unwrap().is_ok(), b.join().unwrap().is_ok());
        });
    }

    #[test]
    fn never_edits_partial_or_lossy_text() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a");
        for bytes in [
            vec![0xff],
            vec![0],
            b"a\r\nb\n".to_vec(),
            b"a\nb\r\n".to_vec(),
            b"a\rb".to_vec(),
            vec![65; MAX_EDIT as usize + 1],
        ] {
            fs::write(&path, bytes).unwrap();
            assert!(load(&path).unwrap().version.is_none());
        }
        fs::write(&path, vec![65; PREVIEW + 1]).unwrap();
        assert!(load(&path).unwrap().version.is_some());
    }
}
