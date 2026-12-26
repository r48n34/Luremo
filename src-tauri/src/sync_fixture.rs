//! Exercise the actual sync pipeline without a GitHub account or network service.
use super::*;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

thread_local! {
    static ADDRESS: std::cell::Cell<u16> = const { std::cell::Cell::new(0) };
}
pub(super) struct LocalApi;
pub(super) const API_BASE: LocalApi = LocalApi;
impl std::fmt::Display for LocalApi {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "http://127.0.0.1:{}", ADDRESS.get())
    }
}

// A normal repository with a remote edit, a local edit and a simultaneous edit.
struct Repo {
    root: tempfile::TempDir,
    storage: StorageManager,
    stop: Arc<AtomicBool>,
    reject_push: Arc<AtomicBool>,
}

impl Drop for Repo {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

fn repo() -> Repo {
    repo_with_hook(|_, _| {})
}

// Mutate a temporary file at an exact network boundary, without timer races.
fn repo_with_hook(before_reply: impl Fn(&str, &StorageManager) + Send + 'static) -> Repo {
    let root = tempfile::tempdir().unwrap();
    let storage = StorageManager::new(root.path().to_path_buf()).unwrap();
    for name in ["Plan", "Tasks", "Ideas"] {
        storage.create_note(name, Some("base")).unwrap();
    }
    let mut state = storage.load_sync_state().unwrap();
    state.repo = Some(SyncRepoTarget {
        owner: "fixture".into(),
        repo: "fixture".into(),
        branch: "main".into(),
        private: true,
        html_url: String::new(),
    });
    state.last_synced_at = Some("before".into());
    let mut tree = Vec::new();
    for (path, bytes) in storage.collect_syncable_files().unwrap() {
        state.synced_hashes.insert(path.clone(), sha256_hex(&bytes));
        state.synced_remote_shas.insert(path.clone(), "aa".into());
        let sha = match path.as_str() {
            "notes/Tasks.md" => "bb",
            "notes/Plan.md" => "cc",
            _ => "aa",
        };
        tree.push(serde_json::json!({"path":path,"type":"blob","sha":sha}));
    }
    storage.save_sync_state(&state).unwrap();
    storage.save_note("Plan", "local").unwrap();
    storage.save_note("Ideas", "local").unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    ADDRESS.set(listener.local_addr().unwrap().port());
    listener.set_nonblocking(true).unwrap();
    let stop = Arc::new(AtomicBool::new(false));
    let reject_push = Arc::new(AtomicBool::new(false));
    let end = stop.clone();
    let reject = reject_push.clone();
    let files = storage.clone();
    std::thread::spawn(move || {
        while !end.load(Ordering::Relaxed) {
            let Ok((mut stream, _)) = listener.accept() else {
                std::thread::sleep(std::time::Duration::from_millis(2));
                continue;
            };
            stream.set_nonblocking(false).unwrap();
            let mut request = BufReader::new(&stream);
            let mut line = String::new();
            request.read_line(&mut line).unwrap();
            let mut len = 0;
            loop {
                let mut h = String::new();
                request.read_line(&mut h).unwrap();
                if h.trim().is_empty() {
                    break;
                }
                if let Some(n) = h.to_ascii_lowercase().strip_prefix("content-length: ") {
                    len = n.trim().parse().unwrap();
                }
            }
            request.read_exact(&mut vec![0; len]).unwrap();
            before_reply(&line, &files);
            let mut status = "200 OK";
            let json = if line.contains("/ref/heads/") {
                serde_json::json!({"object":{"sha":"a1"}})
            } else if line.contains("/commits/a1") {
                serde_json::json!({"sha":"a1","tree":{"sha":"f1"}})
            } else if line.contains("/trees/f1") {
                serde_json::json!({"tree":tree})
            } else if line.contains("/blobs/") {
                serde_json::json!({"content":BASE64.encode("remote"),"encoding":"base64"})
            } else {
                if line.starts_with("PATCH") && reject.load(Ordering::Relaxed) {
                    status = "409 Conflict";
                }
                serde_json::json!({"sha":"de","tree":{"sha":"fe"}})
            }
            .to_string();
            write!(
                stream,
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{json}",
                json.len()
            ).unwrap();
        }
    });
    Repo {
        root,
        storage,
        stop,
        reject_push,
    }
}

#[tokio::test]
async fn local_replacement_and_deletion_during_download_survive() {
    for delete in [false, true] {
        let fixture = repo_with_hook(move |line, s| {
            if line.contains("/blobs/bb ") {
                let _guard = crate::vault_guard::commit();
                if delete {
                    s.delete_entry("Tasks.md").unwrap();
                } else {
                    std::fs::write(s.resolve_vault_path("Tasks.md").unwrap(), "export").unwrap();
                }
            }
        });
        let s = &fixture.storage;
        let report = sync_now(s).await.unwrap();
        assert_eq!(report.deferred, vec!["notes/Tasks.md"]);
        assert_eq!((report.pushed_count, report.pulled_count), (1, 0));
        if delete {
            assert!(!s.resolve_vault_path("Tasks.md").unwrap().exists());
        } else {
            assert_eq!(s.read_note("Tasks.md").unwrap().content, "export");
        }
    }
}

#[tokio::test]
async fn edit_during_branch_update_stays_pending() {
    let fixture = repo_with_hook(|line, s| {
        if line.starts_with("PATCH ") {
            let _guard = crate::vault_guard::commit();
            s.save_note("Ideas", "typed during upload").unwrap();
        }
    });
    let s = &fixture.storage;
    let report = sync_now(s).await.unwrap();
    let state = s.load_sync_state().unwrap();
    assert_eq!(report.pushed_count, 1);
    assert_eq!(state.synced_hashes["notes/Ideas.md"], sha256_hex(b"local"));
    assert_eq!(
        s.read_note("Ideas.md").unwrap().content,
        "typed during upload"
    );
    // The edited upload and the independent unresolved conflict.
    assert_eq!(count_pending_local_changes(s, &state), Some(2));
}

#[tokio::test]
async fn independent_paths_sync_while_review_stays_pending() {
    let fixture = repo();
    let s = &fixture.storage;
    let report = sync_now(s).await.unwrap();
    assert_eq!(report.status, "conflicts");
    assert_eq!(
        (
            report.pushed_count,
            report.pulled_count,
            report.conflicts.len()
        ),
        (1, 1, 1)
    );
    assert_eq!(s.read_note("Tasks.md").unwrap().content, "remote");
    assert_eq!(s.read_note("Plan.md").unwrap().content, "local");
    let plan = &report.conflicts[0];
    let state = s.load_sync_state().unwrap();
    assert_eq!(state.synced_hashes["notes/Ideas.md"], sha256_hex(b"local"));
    assert_eq!(state.synced_hashes["notes/Plan.md"], sha256_hex(b"base"));
    assert!(state.pending_reviews.contains("notes/Plan.md"));
    s.save_note("Plan", "newer").unwrap();
    assert!(resolve_conflict(
        s,
        &plan.repo_path,
        ConflictResolution::KeepRemote,
        &plan.local_hash,
        &plan.remote_hash
    )
    .await
    .is_err());
    assert_eq!(s.read_note("Plan.md").unwrap().content, "newer");
}

#[tokio::test]
async fn failed_upload_preserves_download_checkpoint_and_retry() {
    let fixture = repo();
    fixture.reject_push.store(true, Ordering::Relaxed);
    assert!(sync_now(&fixture.storage).await.is_err());
    let reopened = StorageManager::new(fixture.root.path().to_owned()).unwrap();
    let state = reopened.load_sync_state().unwrap();
    assert_eq!(state.synced_hashes["notes/Tasks.md"], sha256_hex(b"remote"));
    assert_eq!(state.synced_hashes["notes/Ideas.md"], sha256_hex(b"base"));
    fixture.reject_push.store(false, Ordering::Relaxed);
    reopened.create_note("Fourth", Some("other")).unwrap();
    let report = sync_now(&reopened).await.unwrap();
    assert_eq!(
        (
            report.pushed_count,
            report.pulled_count,
            report.conflicts.len()
        ),
        (2, 0, 1)
    );
}

#[tokio::test]
async fn dirty_detached_note_defers_only_its_own_pull() {
    let fixture = repo();
    let s = &fixture.storage;
    let file = s.resolve_vault_path("Tasks.md").unwrap();
    crate::vault_guard::commit().mark("note-fixture", &file, true);
    let result = sync_now(s).await;
    crate::vault_guard::commit().forget("note-fixture");
    let report = result.unwrap();
    assert_eq!(report.deferred, vec!["notes/Tasks.md"]);
    assert_eq!(report.pushed_count, 1);
    assert_eq!(s.read_note("Tasks.md").unwrap().content, "base");
}

#[test]
fn missing_vault_is_never_interpreted_as_deletion() {
    let fixture = repo();
    std::fs::rename(
        fixture.storage.active_vault_dir(),
        fixture.root.path().join("unmounted"),
    )
    .unwrap();
    let reopened = StorageManager::new(fixture.root.path().to_owned()).unwrap();
    assert!(reopened.list_vault_tree().is_err());
    assert!(reopened.collect_syncable_files().is_err());
    assert_eq!(
        count_pending_local_changes(&reopened, &reopened.load_sync_state().unwrap()),
        None
    );
}

#[tokio::test]
async fn changed_vault_stops_the_run() {
    let fixture = repo();
    let s = &fixture.storage;
    let mut state = s.load_sync_state().unwrap();
    state.vault_dir = Some("different".into());
    s.save_sync_state(&state).unwrap();
    assert!(sync_now(s).await.unwrap_err().contains("Vault changed"));
}

#[test]
fn blocked_move_preserves_only_the_related_source() {
    let before = BTreeMap::from([
        ("src".to_owned(), "content".to_owned()),
        ("other".into(), "different".into()),
    ]);
    let after = BTreeMap::from([("dst".to_owned(), "content".to_owned())]);
    let pending = vec!["dst".into()];
    assert!(blocked_rename("src", &before, &after, &[], &pending));
    assert!(!blocked_rename("other", &before, &after, &[], &pending));
}
