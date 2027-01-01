//! Coordinates live in-memory note buffers across main and detached note windows
//! (modeled after VS Code's shared TextModel across floating editor windows).
use crate::models::NoteDocument;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NoteDraftEvent {
    pub path: String,
    pub name: String,
    pub content: String,
    pub base_version: String,
    pub dirty: bool,
    pub rev: u64,
    pub source_window: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteUpdatedEvent {
    pub doc: NoteDocument,
    pub rev: u64,
    pub source_window: String,
}

struct DraftEntry {
    event: NoteDraftEvent,
    dirty_windows: BTreeSet<String>,
}

#[derive(Default)]
struct BrokerState {
    next_rev: u64,
    drafts: BTreeMap<PathBuf, DraftEntry>,
}

static BROKER: Mutex<BrokerState> = Mutex::new(BrokerState {
    next_rev: 0,
    drafts: BTreeMap::new(),
});

fn lock() -> std::sync::MutexGuard<'static, BrokerState> {
    BROKER.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn canonical_key(path: &Path) -> PathBuf {
    let path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    #[cfg(windows)]
    let path = PathBuf::from(
        path.to_string_lossy()
            .trim_start_matches(r"\\?\")
            .to_lowercase(),
    );
    path
}

fn path_key(path: &Path) -> PathBuf {
    canonical_key(path)
}

impl BrokerState {
    fn bump_rev(&mut self) -> u64 {
        self.next_rev = self.next_rev.saturating_add(1);
        self.next_rev
    }

    #[allow(clippy::too_many_arguments)]
    fn update_draft(
        &mut self,
        file: &Path,
        path: String,
        name: String,
        content: String,
        base_version: String,
        dirty: bool,
        source_window: String,
    ) -> NoteDraftEvent {
        let key = path_key(file);
        let rev = self.bump_rev();
        let event = NoteDraftEvent {
            path,
            name,
            content,
            base_version,
            dirty,
            rev,
            source_window: source_window.clone(),
        };
        if dirty {
            let entry = self.drafts.entry(key).or_insert_with(|| DraftEntry {
                event: event.clone(),
                dirty_windows: BTreeSet::new(),
            });
            entry.event = event.clone();
            entry.dirty_windows.insert(source_window);
        } else if let Some(entry) = self.drafts.get_mut(&key) {
            entry.dirty_windows.remove(&source_window);
            if entry.dirty_windows.is_empty() {
                self.drafts.remove(&key);
            } else {
                entry.event = event.clone();
            }
        }
        event
    }

    fn record_save(
        &mut self,
        file: &Path,
        doc: NoteDocument,
        source_window: String,
    ) -> NoteUpdatedEvent {
        let key = path_key(file);
        let rev = self.bump_rev();
        if let Some(existing) = self.drafts.get_mut(&key) {
            if existing.event.content == doc.content {
                self.drafts.remove(&key);
            } else {
                // Keep the newer live draft and rebase it onto the newly saved disk version.
                existing.event.base_version = doc.version.clone();
                existing.dirty_windows.remove(&source_window);
            }
        }
        NoteUpdatedEvent {
            doc,
            rev,
            source_window,
        }
    }

    fn get_draft(&self, file: &Path) -> Option<NoteDraftEvent> {
        self.drafts.get(&path_key(file)).map(|e| e.event.clone())
    }

    fn remove_by_key(&mut self, key: &Path) {
        self.drafts.retain(|k, _| !k.starts_with(key));
    }

    fn forget_window(&mut self, label: &str) {
        self.drafts.retain(|_, entry| {
            entry.dirty_windows.remove(label);
            !entry.dirty_windows.is_empty()
        });
    }
}

pub fn update_draft(
    file: &Path,
    path: String,
    name: String,
    content: String,
    base_version: String,
    dirty: bool,
    source_window: String,
) -> NoteDraftEvent {
    lock().update_draft(
        file,
        path,
        name,
        content,
        base_version,
        dirty,
        source_window,
    )
}

pub fn record_save(file: &Path, doc: NoteDocument, source_window: String) -> NoteUpdatedEvent {
    lock().record_save(file, doc, source_window)
}

pub fn get_draft(file: &Path) -> Option<NoteDraftEvent> {
    lock().get_draft(file)
}

pub fn remove_by_key(key: &Path) {
    lock().remove_by_key(key);
}

#[allow(dead_code)]
pub fn remove(file: &Path) {
    remove_by_key(&path_key(file));
}

pub fn forget_window(label: &str) {
    lock().forget_window(label);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(path: &str, content: &str, version: &str) -> NoteDocument {
        NoteDocument {
            path: path.to_string(),
            name: "Plan".to_string(),
            content: content.to_string(),
            version: version.to_string(),
            modified_at: "2026-12-29T00:00:00Z".to_string(),
        }
    }

    #[test]
    fn broker_orders_drafts_and_rebases_newer_draft_on_save() {
        let mut broker = BrokerState::default();
        let file = PathBuf::from("/vault/Work/Plan.md");

        let d1 = broker.update_draft(
            &file,
            "Work/Plan.md".into(),
            "Plan".into(),
            "hello".into(),
            "v1".into(),
            true,
            "main".into(),
        );
        assert_eq!(d1.rev, 1);
        assert_eq!(broker.get_draft(&file).unwrap().content, "hello");

        let d2 = broker.update_draft(
            &file,
            "Work/Plan.md".into(),
            "Plan".into(),
            "hello world".into(),
            "v1".into(),
            true,
            "note-1".into(),
        );
        assert_eq!(d2.rev, 2);
        assert_eq!(broker.get_draft(&file).unwrap().source_window, "note-1");

        // Saving older text rebases the live draft onto v2 instead of clearing it.
        let saved_old =
            broker.record_save(&file, doc("Work/Plan.md", "hello", "v2"), "main".into());
        assert_eq!(saved_old.rev, 3);
        let live = broker.get_draft(&file).unwrap();
        assert_eq!(live.content, "hello world");
        assert_eq!(live.base_version, "v2");

        // Saving matching text clears the draft.
        let saved_match = broker.record_save(
            &file,
            doc("Work/Plan.md", "hello world", "v3"),
            "note-1".into(),
        );
        assert_eq!(saved_match.rev, 4);
        assert!(broker.get_draft(&file).is_none());
    }

    #[test]
    fn broker_clears_clean_drafts_removed_paths_and_closed_windows() {
        let mut broker = BrokerState::default();
        let dir = PathBuf::from("/vault/Work");
        let file = dir.join("Note.md");

        broker.update_draft(
            &file,
            "Work/Note.md".into(),
            "Note".into(),
            "dirty".into(),
            "v1".into(),
            true,
            "note-a".into(),
        );
        assert!(broker.get_draft(&file).is_some());

        // Reverting to clean clears the live draft.
        broker.update_draft(
            &file,
            "Work/Note.md".into(),
            "Note".into(),
            "clean".into(),
            "v1".into(),
            false,
            "note-a".into(),
        );
        assert!(broker.get_draft(&file).is_none());

        // Removing a parent directory clears descendant drafts.
        broker.update_draft(
            &file,
            "Work/Note.md".into(),
            "Note".into(),
            "dirty again".into(),
            "v1".into(),
            true,
            "note-b".into(),
        );
        broker.remove_by_key(&path_key(&dir));
        assert!(broker.get_draft(&file).is_none());

        // Forgetting a window removes only that window's ownership; shared drafts survive.
        let other = PathBuf::from("/vault/Other.md");
        broker.update_draft(
            &file,
            "Work/Note.md".into(),
            "Note".into(),
            "a".into(),
            "v1".into(),
            true,
            "note-a".into(),
        );
        broker.update_draft(
            &other,
            "Other.md".into(),
            "Other".into(),
            "b".into(),
            "v1".into(),
            true,
            "note-b".into(),
        );
        broker.forget_window("note-a");
        assert!(broker.get_draft(&file).is_none());
        assert!(broker.get_draft(&other).is_some());

        // Shared draft edited by main and note-b survives closing note-b.
        broker.update_draft(
            &other,
            "Other.md".into(),
            "Other".into(),
            "bc".into(),
            "v1".into(),
            true,
            "main".into(),
        );
        broker.update_draft(
            &other,
            "Other.md".into(),
            "Other".into(),
            "bcd".into(),
            "v1".into(),
            true,
            "note-b".into(),
        );
        broker.forget_window("note-b");
        assert!(broker.get_draft(&other).is_some());
        broker.forget_window("main");
        assert!(broker.get_draft(&other).is_none());
    }
}
