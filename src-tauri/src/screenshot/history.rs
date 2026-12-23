use super::{
    is_unc_or_device_path, is_valid_entry_id, screenshot_history_path, screenshot_thumb_path,
    write_json_owner_only, ScreenshotHistoryItem, ScreenshotRuntime, MAX_HISTORY_ITEMS,
};
use std::collections::HashSet;
use std::fs;
use std::io::ErrorKind;
use std::path::Path;

fn path_key(path: &str) -> String {
    #[cfg(windows)]
    return path.replace('/', "\\").to_lowercase();
    #[cfg(not(windows))]
    path.to_owned()
}

fn is_valid_saved_path(p: &str, file_name: &str, ext: &str) -> bool {
    let path = Path::new(p);
    !is_unc_or_device_path(p)
        && path.is_absolute()
        && path.file_name().and_then(|name| name.to_str()) == Some(file_name)
        && path.extension().and_then(|e| e.to_str()) == Some(ext)
}

pub(super) fn load_history_raw_from_meta(
    meta: &Path,
) -> Result<Vec<ScreenshotHistoryItem>, String> {
    let raw = match fs::read(screenshot_history_path(meta)) {
        Ok(raw) => raw,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("Could not read screenshot history: {e}")),
    };
    let mut values: Vec<serde_json::Value> =
        serde_json::from_slice(&raw).map_err(|e| format!("Invalid screenshot history: {e}"))?;
    let mut paths = HashSet::new();
    let mut ids = HashSet::new();
    let mut items = Vec::with_capacity(values.len());
    for val in &mut values {
        // Older builds supported fullscreen, monitor and window modes.
        if let Some(mode) = val.get("mode").and_then(|m| m.as_str()) {
            if mode != "region" && mode != "lastRegion" {
                val["mode"] = serde_json::json!("region");
            }
        }
        let Ok(mut item) = serde_json::from_value::<ScreenshotHistoryItem>(val.take()) else {
            continue;
        };
        if !is_valid_entry_id(&item.id) || !ids.insert(item.id.clone()) {
            continue;
        }
        // Older overwrites retain their thumbnail but must never operate on the new file.
        if let Some(p) = &item.file_path {
            if !is_valid_saved_path(p, &item.file_name, item.format.extension())
                || !paths.insert(path_key(p))
            {
                item.file_path = None;
                item.file_exists = false;
            }
        }
        item.extra_files.retain(|ef| {
            ef.format != item.format
                && is_valid_saved_path(&ef.file_path, &ef.file_name, ef.format.extension())
                && paths.insert(path_key(&ef.file_path))
        });
        items.push(item);
    }
    Ok(items)
}

pub(super) fn load_history_from_meta(meta: &Path) -> Result<Vec<ScreenshotHistoryItem>, String> {
    let mut items = load_history_raw_from_meta(meta)?;
    for item in &mut items {
        item.file_exists = item
            .file_path
            .as_deref()
            .is_some_and(|p| Path::new(p).is_file());
        for ef in &mut item.extra_files {
            ef.file_exists = Path::new(&ef.file_path).is_file();
        }
        item.has_thumbnail = screenshot_thumb_path(meta, &item.id).is_file();
    }
    Ok(items)
}

fn save_history(
    meta: &Path,
    items: &[ScreenshotHistoryItem],
    removed: &[String],
) -> Result<(), String> {
    write_json_owner_only(&screenshot_history_path(meta), &items)?;
    for id in removed {
        let _ = fs::remove_file(screenshot_thumb_path(meta, id));
    }
    Ok(())
}

pub(super) fn record_capture(
    runtime: &ScreenshotRuntime,
    meta: &Path,
    item: &ScreenshotHistoryItem,
) -> Result<Vec<String>, String> {
    let _guard = runtime.io_lock.lock().unwrap_or_else(|e| e.into_inner());
    let mut history = load_history_raw_from_meta(meta)?;
    let mut removed = Vec::new();
    let mut new_paths = HashSet::new();
    if let Some(path) = &item.file_path {
        new_paths.insert(path_key(path));
    }
    for ef in &item.extra_files {
        new_paths.insert(path_key(&ef.file_path));
    }
    if !new_paths.is_empty() {
        history.retain_mut(|old| {
            old.extra_files
                .retain(|ef| !new_paths.contains(&path_key(&ef.file_path)));
            if old
                .file_path
                .as_deref()
                .is_some_and(|p| new_paths.contains(&path_key(p)))
            {
                removed.push(old.id.clone());
                return false;
            }
            true
        });
    }
    history.insert(0, item.clone());
    if history.len() > MAX_HISTORY_ITEMS {
        removed.extend(history.drain(MAX_HISTORY_ITEMS..).map(|old| old.id));
    }
    save_history(meta, &history, &removed)?;
    Ok(removed)
}

pub(super) fn remove_entries(
    runtime: &ScreenshotRuntime,
    meta: &Path,
    ids: Option<Vec<String>>,
    delete_files: bool,
) -> Result<(), String> {
    let _guard = runtime.io_lock.lock().unwrap_or_else(|e| e.into_inner());
    if delete_files && runtime.capturing.load(std::sync::atomic::Ordering::SeqCst) {
        return Err("Wait for the current screenshot to finish before deleting files.".into());
    }
    let ids = ids.map(|ids| ids.into_iter().collect::<HashSet<_>>());
    let mut history = load_history_raw_from_meta(meta)?;
    let mut removed = Vec::new();
    let mut failures = Vec::new();
    history.retain(|item| {
        if ids.as_ref().is_some_and(|ids| !ids.contains(&item.id)) {
            return true;
        }
        if delete_files {
            let mut item_failed = false;
            if let Some(p) = item.file_path.as_ref() {
                if let Err(err) = fs::remove_file(p) {
                    if err.kind() != ErrorKind::NotFound {
                        failures.push(format!("{}: {err}", item.file_name));
                        item_failed = true;
                    }
                }
            }
            for ef in &item.extra_files {
                if let Err(err) = fs::remove_file(&ef.file_path) {
                    if err.kind() != ErrorKind::NotFound {
                        failures.push(format!("{}: {err}", ef.file_name));
                        item_failed = true;
                    }
                }
            }
            if item_failed {
                return true;
            }
        }
        removed.push(item.id.clone());
        false
    });
    if !removed.is_empty() {
        save_history(meta, &history, &removed)?;
    }
    if let Some(first) = failures.first() {
        return Err(format!(
            "Could not delete {} file(s). Kept failed entries in history. {first}",
            failures.len()
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::screenshot::{screenshot_thumbs_dir, ScreenshotFormat, ScreenshotMode};

    fn entry(meta: &Path, id: &str) -> ScreenshotHistoryItem {
        let file_name = format!("{id}.png");
        ScreenshotHistoryItem {
            id: id.into(),
            file_path: Some(meta.join(&file_name).to_string_lossy().into_owned()),
            file_name,
            mode: ScreenshotMode::Region,
            width: 100,
            height: 100,
            size_bytes: 1,
            format: ScreenshotFormat::Png,
            created_at: "2026-12-23T00:00:00Z".into(),
            copied_to_clipboard: false,
            has_thumbnail: true,
            file_exists: true,
            extra_files: Vec::new(),
        }
    }

    #[test]
    fn overwrite_retires_old_id_without_deleting_replacement() {
        let dir = tempfile::tempdir().unwrap();
        let meta = dir.path();
        let runtime = ScreenshotRuntime::default();
        let old = entry(meta, "old");
        fs::create_dir(screenshot_thumbs_dir(meta)).unwrap();
        let thumb = screenshot_thumb_path(meta, &old.id);
        fs::write(&thumb, b"old").unwrap();
        record_capture(&runtime, meta, &old).unwrap();
        let new = ScreenshotHistoryItem {
            id: "new".into(),
            ..old
        };
        fs::write(meta.join("old.png"), b"new").unwrap();
        assert_eq!(record_capture(&runtime, meta, &new).unwrap(), ["old"]);
        assert!(!thumb.exists());
        remove_entries(&runtime, meta, Some(vec!["old".into()]), true).unwrap();
        assert_eq!(fs::read(meta.join("old.png")).unwrap(), b"new");
        assert_eq!(load_history_from_meta(meta).unwrap()[0].id, "new");
    }

    #[test]
    fn partial_clear_keeps_failed_entries_and_unconfirmed_captures() {
        let dir = tempfile::tempdir().unwrap();
        let meta = dir.path();
        let runtime = ScreenshotRuntime::default();
        let items = ["late", "locked", "missing", "saved"].map(|id| entry(meta, id));
        save_history(meta, &items, &[]).unwrap();
        fs::create_dir(meta.join("locked.png")).unwrap();
        fs::write(meta.join("saved.png"), b"saved").unwrap();
        let ids = items[1..].iter().map(|item| item.id.clone()).collect();
        let err = remove_entries(&runtime, meta, Some(ids), true).unwrap_err();
        assert!(err.contains("locked.png"));
        let kept = load_history_from_meta(meta).unwrap();
        assert_eq!(
            kept.iter().map(|item| item.id.as_str()).collect::<Vec<_>>(),
            ["late", "locked"]
        );
        assert!(!meta.join("saved.png").exists());
    }

    #[test]
    fn unreadable_history_is_never_replaced_with_empty_history() {
        let dir = tempfile::tempdir().unwrap();
        let meta = dir.path();
        let runtime = ScreenshotRuntime::default();
        let path = screenshot_history_path(meta);
        fs::write(&path, b"broken").unwrap();
        assert!(record_capture(&runtime, meta, &entry(meta, "new")).is_err());
        assert!(remove_entries(&runtime, meta, None, false).is_err());
        assert_eq!(fs::read(path).unwrap(), b"broken");
    }

    #[test]
    fn invalid_ids_and_mismatched_paths_do_not_delete_other_files() {
        let dir = tempfile::tempdir().unwrap();
        let meta = dir.path();
        let mut other = entry(meta, "other");
        other.file_path = Some(meta.join("important.txt").to_string_lossy().into_owned());
        fs::write(meta.join("important.txt"), b"keep").unwrap();
        fs::create_dir(screenshot_thumbs_dir(meta)).unwrap();
        fs::write(meta.join("escape.jpg"), b"keep").unwrap();
        save_history(meta, &[entry(meta, "../escape"), other], &[]).unwrap();
        remove_entries(&ScreenshotRuntime::default(), meta, None, true).unwrap();
        assert!(meta.join("important.txt").exists());
        assert!(meta.join("escape.jpg").exists());
    }

    #[test]
    fn multi_format_entries_delete_all_files_and_strip_overwritten_extras() {
        use crate::screenshot::ScreenshotSavedFile;

        let dir = tempfile::tempdir().unwrap();
        let meta = dir.path();
        let runtime = ScreenshotRuntime::default();

        let mut first = entry(meta, "first");
        let extra_jpg = meta.join("first.jpg");
        let extra_webp = meta.join("first.webp");
        fs::write(meta.join("first.png"), b"png").unwrap();
        fs::write(&extra_jpg, b"jpg").unwrap();
        fs::write(&extra_webp, b"webp").unwrap();
        first.extra_files = vec![
            ScreenshotSavedFile {
                file_path: extra_jpg.to_string_lossy().into_owned(),
                file_name: "first.jpg".into(),
                format: ScreenshotFormat::Jpeg,
                size_bytes: 3,
                file_exists: true,
            },
            ScreenshotSavedFile {
                file_path: extra_webp.to_string_lossy().into_owned(),
                file_name: "first.webp".into(),
                format: ScreenshotFormat::Webp,
                size_bytes: 4,
                file_exists: true,
            },
        ];
        record_capture(&runtime, meta, &first).unwrap();

        // A new capture overwrites only first.jpg; first should drop ownership of first.jpg.
        let second = ScreenshotHistoryItem {
            id: "second".into(),
            file_path: Some(extra_jpg.to_string_lossy().into_owned()),
            file_name: "first.jpg".into(),
            format: ScreenshotFormat::Jpeg,
            ..entry(meta, "second")
        };
        fs::write(&extra_jpg, b"new-jpg").unwrap();
        record_capture(&runtime, meta, &second).unwrap();

        let loaded = load_history_from_meta(meta).unwrap();
        let kept_first = loaded.iter().find(|i| i.id == "first").unwrap();
        assert_eq!(kept_first.extra_files.len(), 1);
        assert_eq!(kept_first.extra_files[0].file_name, "first.webp");

        // Deleting `first` with delete_files must delete first.png and first.webp, not new first.jpg.
        remove_entries(&runtime, meta, Some(vec!["first".into()]), true).unwrap();
        assert!(!meta.join("first.png").exists());
        assert!(!extra_webp.exists());
        assert_eq!(fs::read(&extra_jpg).unwrap(), b"new-jpg");
    }
}
