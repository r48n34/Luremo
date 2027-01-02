//! Serialize the final version check and local write, never a network request.
use crate::storage::{sha256_hex, StorageError, StorageManager};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

#[derive(Default)]
pub struct Drafts(BTreeMap<String, BTreeSet<PathBuf>>);

static COMMITS: Mutex<Drafts> = Mutex::new(Drafts(BTreeMap::new()));

pub fn commit() -> MutexGuard<'static, Drafts> {
    COMMITS.lock().unwrap_or_else(|error| error.into_inner())
}

fn key(path: &Path) -> PathBuf {
    let path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    #[cfg(windows)]
    let path = PathBuf::from(
        path.to_string_lossy()
            .trim_start_matches(r"\\?\")
            .to_lowercase(),
    );
    path
}

impl Drafts {
    pub fn mark(&mut self, owner: &str, path: &Path, dirty: bool) {
        let paths = self.0.entry(owner.into()).or_default();
        if dirty {
            paths.insert(key(path));
        } else {
            paths.remove(&key(path));
        }
        if paths.is_empty() {
            self.forget(owner);
        }
    }
    pub fn forget(&mut self, owner: &str) {
        self.0.remove(owner);
    }
    pub fn unsaved_window(&self) -> Option<String> {
        self.0.keys().find(|s| s.starts_with("note-")).cloned()
    }
    pub fn has_any_dirty(&self) -> bool {
        !self.0.is_empty()
    }
    pub fn dirty(&self, path: &Path) -> bool {
        let k = key(path);
        self.0
            .values()
            .any(|paths| paths.iter().any(|p| p.starts_with(&k)))
    }
    pub fn ensure_saved(&self, path: &Path) -> Result<(), String> {
        if self.dirty(path) {
            return Err("Save open drafts before changing this path.".into());
        }
        Ok(())
    }

    pub fn unchanged(
        &self,
        storage: &StorageManager,
        path: &str,
        expected: Option<&str>,
    ) -> Result<bool, String> {
        if crate::EXIT_CONFIRMED.load(std::sync::atomic::Ordering::SeqCst) {
            return Ok(false);
        }
        if let Some(note) = path.strip_prefix("notes/") {
            let file = storage
                .resolve_vault_path(note)
                .map_err(|e| e.to_string())?;
            if self.dirty(&file) {
                return Ok(false);
            }
        }
        match storage.read_synced_file_bytes(path) {
            Ok(bytes) => Ok(Some(sha256_hex(&bytes).as_str()) == expected),
            Err(StorageError::NotFound(_)) => Ok(expected.is_none()),
            Err(err) => Err(err.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_changed_deleted_or_unsaved_files_across_windows() {
        let tmp = tempfile::tempdir().unwrap();
        let storage = StorageManager::new(tmp.path().to_owned()).unwrap();
        let note = storage.create_note("Draft", Some("v1")).unwrap();
        let path = storage.resolve_vault_path(&note.path).unwrap();
        let mut guards = Drafts::default();
        let check = |g: &Drafts| {
            g.unchanged(&storage, "notes/Draft.md", Some(&note.version))
                .unwrap()
        };
        assert!(check(&guards));
        guards.mark("note-1", &path, true);
        guards.mark("main", &path, true);
        assert!(guards.has_any_dirty());
        assert!(!check(&guards));
        guards.forget("note-1");
        assert!(guards.has_any_dirty());
        assert!(!check(&guards));
        guards.mark("main", &path, false);
        assert!(!guards.has_any_dirty());
        assert!(check(&guards));
        storage.save_note("Draft", "v2").unwrap();
        assert!(!check(&guards));
        storage.delete_entry("Draft.md").unwrap();
        assert!(!check(&guards));
        assert!(guards.unchanged(&storage, "notes/Draft.md", None).unwrap());
    }
}
