use crate::project_fs::{
    has_git_repo, resolve_contained_path, strip_windows_extended_prefix, trash_or_remove_path,
};
use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const MAX_DIFF_BYTES: usize = 512 * 1024;
const MAX_DIFF_LINES: usize = 5_000;
const MAX_IMAGE_BYTES: usize = 10 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GitMergeState {
    None,
    Merging,
    Rebasing,
    CherryPicking,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitLastCommitInfo {
    pub sha: String,
    pub short_sha: String,
    pub summary: String,
    pub body: String,
    pub unpushed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRepoOverview {
    pub is_git_repo: bool,
    pub git_available: bool,
    pub repo_root: String,
    pub branch: String,
    pub detached_head: bool,
    pub unborn_head: bool,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub has_origin: bool,
    pub merge_state: GitMergeState,
    pub stash_count: usize,
    pub last_commit: Option<GitLastCommitInfo>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GitFileStatus {
    Modified,
    Added,
    Deleted,
    Renamed,
    Untracked,
    Conflicted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GitStageState {
    All,
    Partial,
    None,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitChangedFile {
    pub path: String,
    pub old_path: Option<String>,
    pub status: GitFileStatus,
    pub staged: GitStageState,
    pub index_code: String,
    pub worktree_code: String,
    pub is_binary_hint: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum GitDiffLineKind {
    Context,
    Add,
    Del,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDiffLine {
    pub kind: GitDiffLineKind,
    pub old_line: Option<u32>,
    pub new_line: Option<u32>,
    pub content: String,
    pub staged: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDiffHunk {
    pub header: String,
    pub old_start: u32,
    pub old_lines: u32,
    pub new_start: u32,
    pub new_lines: u32,
    pub lines: Vec<GitDiffLine>,
    pub staged: GitStageState,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileDiff {
    pub path: String,
    pub old_path: Option<String>,
    pub status: GitFileStatus,
    pub is_binary: bool,
    pub is_image: bool,
    pub is_too_large: bool,
    pub additions: usize,
    pub deletions: usize,
    pub hunks: Vec<GitDiffHunk>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitImageDiff {
    pub path: String,
    pub mime_type: String,
    pub before_base64: Option<String>,
    pub after_base64: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitEntry {
    pub sha: String,
    pub short_sha: String,
    pub summary: String,
    pub body: String,
    pub author: String,
    pub email: String,
    pub timestamp: i64,
    pub unpushed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitFile {
    pub path: String,
    pub old_path: Option<String>,
    pub status: GitFileStatus,
    pub additions: Option<usize>,
    pub deletions: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchEntry {
    pub name: String,
    pub is_current: bool,
    pub is_remote: bool,
    pub upstream: Option<String>,
    pub last_commit_date: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStashEntry {
    pub index: usize,
    pub reference: String,
    pub message: String,
    pub branch: Option<String>,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitUndoResult {
    pub summary: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitWorkspaceSnapshot {
    pub overview: GitRepoOverview,
    pub files: Vec<GitChangedFile>,
    pub branches: Vec<GitBranchEntry>,
    pub stashes: Vec<GitStashEntry>,
    pub commits: Vec<GitCommitEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRepoSummary {
    pub path: String,
    pub name: String,
    pub is_git_repo: bool,
    pub owner: Option<String>,
    pub has_remote: bool,
    pub has_changes: bool,
}

struct GitOutput {
    ok: bool,
    stdout: Vec<u8>,
    stderr: String,
}

fn configure_git_cmd(cwd: &Path, args: &[&str]) -> Command {
    let mut cmd = crate::proc_util::hidden("git");
    cmd.env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_LITERAL_PATHSPECS", "1")
        .env("LC_ALL", "C")
        .args(["-c", "core.quotepath=false", "-c", "color.ui=never"])
        .args(args)
        .current_dir(cwd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    cmd
}

fn run_git(cwd: &Path, args: &[&str], stdin_data: Option<&[u8]>) -> Result<GitOutput, String> {
    let mut cmd = configure_git_cmd(cwd, args);
    if stdin_data.is_some() {
        cmd.stdin(Stdio::piped());
    } else {
        cmd.stdin(Stdio::null());
    }
    let mut child = cmd.spawn().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "Git executable was not found on PATH.".to_string()
        } else {
            format!("Failed to start git: {e}")
        }
    })?;
    let mut stdin_err: Option<std::io::Error> = None;
    let output = if let Some(bytes) = stdin_data {
        let pipe = child.stdin.take();
        std::thread::scope(|scope| {
            let writer = pipe.map(|mut stdin| scope.spawn(move || stdin.write_all(bytes)));
            let out = child
                .wait_with_output()
                .map_err(|e| format!("Failed waiting for git: {e}"));
            if let Some(handle) = writer {
                if let Ok(Err(err)) = handle.join() {
                    if err.kind() != std::io::ErrorKind::BrokenPipe {
                        stdin_err = Some(err);
                    }
                }
            }
            out
        })?
    } else {
        child
            .wait_with_output()
            .map_err(|e| format!("Failed waiting for git: {e}"))?
    };
    if let Some(err) = stdin_err {
        return Err(format!("Failed writing input to git: {err}"));
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Ok(GitOutput {
        ok: output.status.success(),
        stdout: output.stdout,
        stderr,
    })
}

fn run_git_with_timeout(
    cwd: &Path,
    args: &[&str],
    timeout: std::time::Duration,
) -> Result<String, String> {
    use std::io::Read;
    let mut cmd = crate::proc_util::hidden("git");
    cmd.current_dir(cwd)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("GIT_TERMINAL_PROMPT", "0");

    let mut child = cmd.spawn().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "Git executable was not found on PATH.".to_string()
        } else {
            format!("Failed to start git: {e}")
        }
    })?;
    let mut stdout_pipe = child.stdout.take();
    let mut stderr_pipe = child.stderr.take();
    let (stdout_res, stderr_res, status_res) = std::thread::scope(|scope| {
        let out_h = scope.spawn(move || {
            let mut buf = Vec::new();
            if let Some(ref mut p) = stdout_pipe {
                let _ = p.read_to_end(&mut buf);
            }
            buf
        });
        let err_h = scope.spawn(move || {
            let mut buf = Vec::new();
            if let Some(ref mut p) = stderr_pipe {
                let _ = p.read_to_end(&mut buf);
            }
            buf
        });
        let deadline = std::time::Instant::now() + timeout;
        let status = loop {
            match child.try_wait() {
                Ok(Some(s)) => break Ok(s),
                Ok(None) => {
                    if std::time::Instant::now() >= deadline {
                        let _ = child.kill();
                        let _ = child.wait();
                        break Err(format!(
                            "git {} timed out after {}s.",
                            args.first().copied().unwrap_or(""),
                            timeout.as_secs()
                        ));
                    }
                    std::thread::sleep(std::time::Duration::from_millis(50));
                }
                Err(e) => break Err(format!("Failed waiting for git: {e}")),
            }
        };
        (
            out_h.join().unwrap_or_default(),
            err_h.join().unwrap_or_default(),
            status,
        )
    });
    let status = status_res?;
    if !status.success() {
        let stderr = String::from_utf8_lossy(&stderr_res).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("git {} failed.", args.first().copied().unwrap_or(""))
        } else {
            stderr
        });
    }
    Ok(String::from_utf8_lossy(&stdout_res).into_owned())
}

fn git_ok(cwd: &Path, args: &[&str]) -> Result<String, String> {
    let out = run_git(cwd, args, None)?;
    if !out.ok {
        return Err(if out.stderr.is_empty() {
            format!("git {} failed.", args.first().copied().unwrap_or(""))
        } else {
            out.stderr
        });
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn is_git_available() -> bool {
    let mut cmd = crate::proc_util::hidden("git");
    cmd.arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    cmd.status().map(|s| s.success()).unwrap_or(false)
}

fn validate_repo_root(root: &str) -> Result<PathBuf, String> {
    let (root_canon, _, _) = resolve_contained_path(root, "")?;
    let out = run_git(&root_canon, &["rev-parse", "--show-toplevel"], None)?;
    if !out.ok {
        return Err("Selected folder is not a Git repository.".to_string());
    }
    let top = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if top.is_empty() {
        return Err("Could not determine Git repository root.".to_string());
    }
    let top_path = PathBuf::from(&top);
    Ok(fs::canonicalize(&top_path).unwrap_or(top_path))
}

fn validate_rel_git_path(raw: &str) -> Result<String, String> {
    // Git reports exact names. Trimming can redirect an action to a different file.
    let normalized = raw.replace(std::path::MAIN_SEPARATOR, "/");
    if normalized.is_empty()
        || normalized.contains('\0')
        || normalized.contains('\r')
        || normalized.contains('\n')
    {
        return Err("Invalid repository file path.".to_string());
    }
    if cfg!(windows) && normalized.contains(':') {
        return Err("Invalid repository file path.".to_string());
    }
    if normalized.starts_with('/') || normalized.starts_with('-') {
        return Err("Invalid repository file path.".to_string());
    }
    for part in normalized.split('/') {
        if part == ".." || part.is_empty() {
            return Err("Path traversal is not allowed.".to_string());
        }
    }
    Ok(normalized)
}

/// Ensures `repo_root.join(clean_rel)` stays inside `repo_root` without following
/// an escaping symlink/reparse point. For deletion (`allow_symlink = true`), allows
/// a symlink whose parent directory is contained inside `repo_root`.
fn resolve_repo_file_no_escape(
    repo_root: &Path,
    clean_rel: &str,
    allow_symlink: bool,
) -> Result<PathBuf, String> {
    let candidate = repo_root.join(clean_rel);
    let parent = candidate
        .parent()
        .ok_or_else(|| "Invalid repository file path.".to_string())?;
    let parent_canon =
        fs::canonicalize(parent).map_err(|_| "Could not resolve parent directory.".to_string())?;
    if !parent_canon.starts_with(repo_root) {
        return Err("Target path escapes the Git repository.".to_string());
    }
    let meta =
        fs::symlink_metadata(&candidate).map_err(|e| format!("Could not inspect file: {e}"))?;
    if crate::project_fs::is_reparse_or_symlink(&meta) {
        if allow_symlink {
            return Ok(candidate);
        }
        let resolved = fs::canonicalize(&candidate)
            .map_err(|_| "Symlink target could not be resolved.".to_string())?;
        if !resolved.starts_with(repo_root) {
            return Err("Refusing to follow symlink outside Git repository.".to_string());
        }
        return Ok(resolved);
    }
    let resolved =
        fs::canonicalize(&candidate).map_err(|_| "File could not be resolved.".to_string())?;
    if !resolved.starts_with(repo_root) {
        return Err("Target path escapes the Git repository.".to_string());
    }
    Ok(resolved)
}

fn remove_untracked_or_symlink(repo_root: &Path, clean_rel: &str) -> Result<(), String> {
    let Ok(target) = resolve_repo_file_no_escape(repo_root, clean_rel, true) else {
        return Ok(());
    };
    let Ok(meta) = fs::symlink_metadata(&target) else {
        return Ok(());
    };
    if crate::project_fs::is_reparse_or_symlink(&meta) {
        if meta.is_dir() {
            fs::remove_dir(&target)
                .or_else(|_| fs::remove_file(&target))
                .map_err(|e| format!("Failed to remove symlink: {e}"))
        } else {
            fs::remove_file(&target).map_err(|e| format!("Failed to remove symlink: {e}"))
        }
    } else {
        trash_or_remove_path(&target)
    }
}

pub(crate) fn validate_branch_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Branch name cannot be empty.".to_string());
    }
    if trimmed.starts_with('-')
        || trimmed.starts_with('/')
        || trimmed.ends_with('/')
        || trimmed.ends_with('.')
        || trimmed.ends_with(".lock")
        || trimmed.contains("..")
        || trimmed.contains("//")
        || trimmed.contains("@{")
        || trimmed
            .chars()
            .any(|c| c.is_control() || matches!(c, ' ' | '~' | '^' | ':' | '?' | '*' | '[' | '\\'))
    {
        return Err("Branch name contains invalid characters.".to_string());
    }
    Ok(trimmed.to_string())
}

fn validate_commit_sha(sha: &str) -> Result<String, String> {
    let trimmed = sha.trim();
    if trimmed.len() < 4 || trimmed.len() > 64 || !trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid commit hash.".to_string());
    }
    Ok(trimmed.to_string())
}

pub(crate) fn build_commit_message(summary: &str, description: &str) -> Result<String, String> {
    let sum = summary.trim();
    if sum.is_empty() {
        return Err("Commit summary is required.".to_string());
    }
    let desc = description.replace("\r\n", "\n").trim_end().to_string();
    if desc.is_empty() {
        Ok(sum.to_string())
    } else {
        Ok(format!("{sum}\n\n{desc}"))
    }
}

fn image_mime_for_path(path: &str) -> Option<&'static str> {
    let ext = Path::new(path)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())?;
    match ext.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "bmp" => Some("image/bmp"),
        "ico" => Some("image/x-icon"),
        "svg" => Some("image/svg+xml"),
        _ => None,
    }
}

fn is_binary_ext(path: &str) -> bool {
    let Some(ext) = Path::new(path)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
    else {
        return false;
    };
    matches!(
        ext.as_str(),
        "png"
            | "jpg"
            | "jpeg"
            | "webp"
            | "gif"
            | "bmp"
            | "ico"
            | "pdf"
            | "zip"
            | "gz"
            | "tar"
            | "exe"
            | "dll"
            | "wasm"
            | "mp3"
            | "mp4"
            | "mov"
            | "webm"
            | "woff"
            | "woff2"
            | "ttf"
            | "otf"
            | "sqlite"
            | "db"
    )
}

fn detect_merge_state(repo_root: &Path) -> GitMergeState {
    let git_dir = repo_root.join(".git");
    let actual_dir = if git_dir.is_file() {
        fs::read_to_string(&git_dir)
            .ok()
            .and_then(|s| {
                s.trim()
                    .strip_prefix("gitdir:")
                    .map(|p| p.trim().to_string())
            })
            .map(|p| {
                let pb = PathBuf::from(&p);
                if pb.is_absolute() {
                    pb
                } else {
                    repo_root.join(pb)
                }
            })
            .unwrap_or(git_dir)
    } else {
        git_dir
    };
    if actual_dir.join("MERGE_HEAD").exists() {
        GitMergeState::Merging
    } else if actual_dir.join("rebase-merge").exists() || actual_dir.join("rebase-apply").exists() {
        GitMergeState::Rebasing
    } else if actual_dir.join("CHERRY_PICK_HEAD").exists() {
        GitMergeState::CherryPicking
    } else {
        GitMergeState::None
    }
}

fn parse_status_code(index_c: char, wt_c: char) -> (GitFileStatus, GitStageState) {
    let status = if index_c == 'A' {
        GitFileStatus::Added
    } else if index_c == 'D' || wt_c == 'D' {
        GitFileStatus::Deleted
    } else {
        GitFileStatus::Modified
    };
    let has_staged = index_c != '.';
    let has_unstaged = wt_c != '.';
    let staged = match (has_staged, has_unstaged) {
        (true, false) => GitStageState::All,
        (true, true) => GitStageState::Partial,
        _ => GitStageState::None,
    };
    (status, staged)
}

pub(crate) fn parse_porcelain_v2_z(bytes: &[u8]) -> Vec<GitChangedFile> {
    let tokens: Vec<String> = bytes
        .split(|&b| b == 0)
        .filter(|s| !s.is_empty())
        .map(|s| String::from_utf8_lossy(s).into_owned())
        .collect();
    let mut files = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        let entry = &tokens[i];
        i += 1;
        if entry.starts_with("# ") {
            continue;
        }
        if let Some(rest) = entry.strip_prefix("? ") {
            if !rest.is_empty() {
                files.push(GitChangedFile {
                    is_binary_hint: is_binary_ext(rest),
                    path: rest.to_string(),
                    old_path: None,
                    status: GitFileStatus::Untracked,
                    staged: GitStageState::None,
                    index_code: "?".to_string(),
                    worktree_code: "?".to_string(),
                });
            }
            continue;
        }
        if let Some(rest) = entry.strip_prefix("1 ") {
            // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
            let parts: Vec<&str> = rest.splitn(8, ' ').collect();
            if parts.len() == 8 {
                let xy = parts[0];
                let path = parts[7];
                let mut chars = xy.chars();
                let ix = chars.next().unwrap_or('.');
                let wt = chars.next().unwrap_or('.');
                let (status, staged) = parse_status_code(ix, wt);
                files.push(GitChangedFile {
                    is_binary_hint: is_binary_ext(path),
                    path: path.to_string(),
                    old_path: None,
                    status,
                    staged,
                    index_code: ix.to_string(),
                    worktree_code: wt.to_string(),
                });
            }
            continue;
        }
        if let Some(rest) = entry.strip_prefix("2 ") {
            // 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>\0
            let parts: Vec<&str> = rest.splitn(9, ' ').collect();
            let orig_path = tokens.get(i).cloned();
            if orig_path.is_some() {
                i += 1;
            }
            if parts.len() == 9 {
                let xy = parts[0];
                let path = parts[8];
                let mut chars = xy.chars();
                let ix = chars.next().unwrap_or('.');
                let wt = chars.next().unwrap_or('.');
                let (_, staged) = parse_status_code(ix, wt);
                files.push(GitChangedFile {
                    is_binary_hint: is_binary_ext(path),
                    path: path.to_string(),
                    old_path: orig_path,
                    status: GitFileStatus::Renamed,
                    staged,
                    index_code: ix.to_string(),
                    worktree_code: wt.to_string(),
                });
            }
            continue;
        }
        if let Some(rest) = entry.strip_prefix("u ") {
            // u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
            let parts: Vec<&str> = rest.splitn(10, ' ').collect();
            if parts.len() == 10 {
                let xy = parts[0];
                let path = parts[9];
                let mut chars = xy.chars();
                let ix = chars.next().unwrap_or('U');
                let wt = chars.next().unwrap_or('U');
                files.push(GitChangedFile {
                    is_binary_hint: is_binary_ext(path),
                    path: path.to_string(),
                    old_path: None,
                    status: GitFileStatus::Conflicted,
                    staged: GitStageState::None,
                    index_code: ix.to_string(),
                    worktree_code: wt.to_string(),
                });
            }
        }
    }
    files.sort_by(|a, b| {
        a.path
            .to_ascii_lowercase()
            .cmp(&b.path.to_ascii_lowercase())
    });
    files
}

fn parse_hunk_header(line: &str) -> Option<(u32, u32, u32, u32)> {
    // @@ -oldStart,oldCount +newStart,newCount @@
    let rest = line.strip_prefix("@@ -")?;
    let (old_part, tail) = rest.split_once(" +")?;
    let (new_part, _) = tail.split_once(" @@")?;
    let parse_range = |s: &str| -> Option<(u32, u32)> {
        if let Some((a, b)) = s.split_once(',') {
            Some((a.parse().ok()?, b.parse().ok()?))
        } else {
            Some((s.parse().ok()?, 1))
        }
    };
    let (old_start, old_lines) = parse_range(old_part)?;
    let (new_start, new_lines) = parse_range(new_part)?;
    Some((old_start, old_lines, new_start, new_lines))
}

pub(crate) fn parse_unified_diff(
    raw: &str,
    staged_flag: bool,
) -> (Vec<GitDiffHunk>, bool, bool, usize, usize) {
    if raw.len() > MAX_DIFF_BYTES {
        return (Vec::new(), false, true, 0, 0);
    }
    let mut is_binary = false;
    let mut hunks = Vec::new();
    let mut current: Option<GitDiffHunk> = None;
    let mut old_no = 0u32;
    let mut new_no = 0u32;
    let mut additions = 0usize;
    let mut deletions = 0usize;
    let mut total_lines = 0usize;

    for line in raw.lines() {
        if line.starts_with("Binary files ") || line == "GIT binary patch" {
            is_binary = true;
            continue;
        }
        if line.starts_with("@@ -") {
            if let Some(h) = current.take() {
                hunks.push(h);
            }
            if let Some((os, ol, ns, nl)) = parse_hunk_header(line) {
                old_no = os;
                new_no = ns;
                current = Some(GitDiffHunk {
                    header: line.to_string(),
                    old_start: os,
                    old_lines: ol,
                    new_start: ns,
                    new_lines: nl,
                    lines: Vec::new(),
                    staged: if staged_flag {
                        GitStageState::All
                    } else {
                        GitStageState::None
                    },
                });
            }
            continue;
        }
        if let Some(h) = current.as_mut() {
            if line.starts_with('\\') {
                continue;
            }
            total_lines += 1;
            if total_lines > MAX_DIFF_LINES {
                return (Vec::new(), false, true, additions, deletions);
            }
            if let Some(content) = line.strip_prefix('+') {
                additions += 1;
                h.lines.push(GitDiffLine {
                    kind: GitDiffLineKind::Add,
                    old_line: None,
                    new_line: Some(new_no),
                    content: content.to_string(),
                    staged: staged_flag,
                });
                new_no += 1;
            } else if let Some(content) = line.strip_prefix('-') {
                deletions += 1;
                h.lines.push(GitDiffLine {
                    kind: GitDiffLineKind::Del,
                    old_line: Some(old_no),
                    new_line: None,
                    content: content.to_string(),
                    staged: staged_flag,
                });
                old_no += 1;
            } else if let Some(content) = line.strip_prefix(' ') {
                h.lines.push(GitDiffLine {
                    kind: GitDiffLineKind::Context,
                    old_line: Some(old_no),
                    new_line: Some(new_no),
                    content: content.to_string(),
                    staged: staged_flag,
                });
                old_no += 1;
                new_no += 1;
            }
        }
    }
    if let Some(h) = current.take() {
        hunks.push(h);
    }
    (hunks, is_binary, false, additions, deletions)
}

fn unpushed_shas(repo_root: &Path, has_upstream: bool) -> std::collections::HashSet<String> {
    let mut set = std::collections::HashSet::new();
    let args: &[&str] = if has_upstream {
        &["log", "@{u}..HEAD", "--format=%H"]
    } else {
        &["log", "HEAD", "--not", "--remotes", "--format=%H"]
    };
    let out = run_git(repo_root, args, None);
    if let Ok(res) = out {
        if res.ok {
            for line in String::from_utf8_lossy(&res.stdout).lines() {
                let s = line.trim();
                if !s.is_empty() {
                    set.insert(s.to_string());
                }
            }
        }
    }
    set
}

// Avoid a separate git --version on the normal path. A .git directory alone
// does not mean Git is installed, so preserve the installation prompt on failure.
fn probe_repo(root: &str, canonical: &Path) -> Result<Option<PathBuf>, String> {
    if !has_git_repo(canonical) {
        return Ok(None);
    }
    match validate_repo_root(root) {
        Ok(repo) => Ok(Some(repo)),
        Err(_) if !is_git_available() => Ok(None),
        Err(error) => Err(error),
    }
}

fn overview_inner(root: &str) -> Result<GitRepoOverview, String> {
    let (root_canon, _, _) = resolve_contained_path(root, "")?;
    let display_root = strip_windows_extended_prefix(&root_canon);
    let Some(repo_root) = probe_repo(root, &root_canon)? else {
        return Ok(GitRepoOverview {
            is_git_repo: false,
            git_available: is_git_available(),
            repo_root: display_root,
            branch: String::new(),
            detached_head: false,
            unborn_head: false,
            upstream: None,
            ahead: 0,
            behind: 0,
            has_origin: false,
            merge_state: GitMergeState::None,
            stash_count: 0,
            last_commit: None,
        });
    };
    let repo_display = strip_windows_extended_prefix(&repo_root);
    let merge_state = detect_merge_state(&repo_root);

    let mut branch = String::new();
    let mut detached_head = false;
    let mut unborn_head = false;
    let mut upstream = None;
    let mut ahead = 0u32;
    let mut behind = 0u32;

    let status_out = run_git(
        &repo_root,
        &["status", "--porcelain=v2", "--branch", "-z"],
        None,
    )?;
    if status_out.ok {
        for raw_line in status_out.stdout.split(|&b| b == 0) {
            let line = String::from_utf8_lossy(raw_line);
            if let Some(oid) = line.strip_prefix("# branch.oid ") {
                if oid == "(initial)" {
                    unborn_head = true;
                }
            } else if let Some(head) = line.strip_prefix("# branch.head ") {
                if head == "(detached)" {
                    detached_head = true;
                    branch = "DETACHED HEAD".to_string();
                } else {
                    branch = head.to_string();
                }
            } else if let Some(up) = line.strip_prefix("# branch.upstream ") {
                upstream = Some(up.to_string());
            } else if let Some(ab) = line.strip_prefix("# branch.ab ") {
                for tok in ab.split_whitespace() {
                    if let Some(n) = tok.strip_prefix('+') {
                        ahead = n.parse().unwrap_or(0);
                    } else if let Some(n) = tok.strip_prefix('-') {
                        behind = n.parse().unwrap_or(0);
                    }
                }
            }
        }
    }

    if branch.is_empty() {
        branch = git_ok(&repo_root, &["rev-parse", "--abbrev-ref", "HEAD"])
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|_| "HEAD".to_string());
    }

    let has_origin = run_git(&repo_root, &["remote"], None)
        .map(|o| {
            o.ok && String::from_utf8_lossy(&o.stdout)
                .lines()
                .any(|l| l.trim() == "origin")
        })
        .unwrap_or(false);

    let stash_count = run_git(&repo_root, &["stash", "list"], None)
        .map(|o| {
            if o.ok {
                String::from_utf8_lossy(&o.stdout)
                    .lines()
                    .filter(|l| !l.trim().is_empty())
                    .count()
            } else {
                0
            }
        })
        .unwrap_or(0);

    let last_commit = if unborn_head {
        None
    } else {
        let out = run_git(
            &repo_root,
            &["log", "-1", "--format=%H%x1f%h%x1f%s%x1f%b"],
            None,
        )?;
        if out.ok {
            let text = String::from_utf8_lossy(&out.stdout);
            let parts: Vec<&str> = text.splitn(4, '\x1f').collect();
            if parts.len() >= 3 && !parts[0].trim().is_empty() {
                let sha = parts[0].trim().to_string();
                let unpushed = if upstream.is_some() {
                    ahead > 0 && unpushed_shas(&repo_root, true).contains(&sha)
                } else {
                    unpushed_shas(&repo_root, false).contains(&sha)
                };
                Some(GitLastCommitInfo {
                    sha,
                    short_sha: parts[1].trim().to_string(),
                    summary: parts[2].trim().to_string(),
                    body: parts.get(3).copied().unwrap_or("").trim_end().to_string(),
                    unpushed,
                })
            } else {
                None
            }
        } else {
            None
        }
    };

    Ok(GitRepoOverview {
        is_git_repo: true,
        git_available: true,
        repo_root: repo_display,
        branch,
        detached_head,
        unborn_head,
        upstream,
        ahead,
        behind,
        has_origin,
        merge_state,
        stash_count,
        last_commit,
    })
}

fn working_diff_inner(root: &str, rel_path: &str, ignore_ws: bool) -> Result<GitFileDiff, String> {
    let repo_root = validate_repo_root(root)?;
    let clean_rel = validate_rel_git_path(rel_path)?;
    let is_image = image_mime_for_path(&clean_rel).is_some();

    let status_out = run_git(
        &repo_root,
        &["status", "--porcelain=v2", "-z", "--", &clean_rel],
        None,
    )?;
    let matched = parse_porcelain_v2_z(&status_out.stdout)
        .into_iter()
        .find(|f| f.path == clean_rel);
    let status = matched
        .as_ref()
        .map(|f| f.status)
        .unwrap_or(GitFileStatus::Modified);
    let old_path = matched.and_then(|f| f.old_path);

    if status == GitFileStatus::Untracked {
        let full = resolve_repo_file_no_escape(&repo_root, &clean_rel, false)?;
        let meta =
            fs::symlink_metadata(&full).map_err(|e| format!("Could not inspect file: {e}"))?;
        if is_image {
            return Ok(GitFileDiff {
                path: clean_rel,
                old_path,
                status,
                is_binary: true,
                is_image: true,
                is_too_large: false,
                additions: 0,
                deletions: 0,
                hunks: Vec::new(),
            });
        }
        if meta.len() as usize > MAX_DIFF_BYTES {
            return Ok(GitFileDiff {
                path: clean_rel,
                old_path,
                status,
                is_binary: false,
                is_image: false,
                is_too_large: true,
                additions: 0,
                deletions: 0,
                hunks: Vec::new(),
            });
        }
        let bytes = fs::read(&full).map_err(|e| format!("Could not read untracked file: {e}"))?;
        if bytes.iter().take(8192).any(|&b| b == 0) {
            return Ok(GitFileDiff {
                path: clean_rel,
                old_path,
                status,
                is_binary: true,
                is_image: false,
                is_too_large: false,
                additions: 0,
                deletions: 0,
                hunks: Vec::new(),
            });
        }
        let text = String::from_utf8_lossy(&bytes);
        let raw_lines: Vec<&str> = text.lines().collect();
        if raw_lines.len() > MAX_DIFF_LINES {
            return Ok(GitFileDiff {
                path: clean_rel,
                old_path,
                status,
                is_binary: false,
                is_image: false,
                is_too_large: true,
                additions: raw_lines.len(),
                deletions: 0,
                hunks: Vec::new(),
            });
        }
        let lines: Vec<GitDiffLine> = raw_lines
            .iter()
            .enumerate()
            .map(|(idx, line)| GitDiffLine {
                kind: GitDiffLineKind::Add,
                old_line: None,
                new_line: Some((idx + 1) as u32),
                content: (*line).to_string(),
                staged: false,
            })
            .collect();
        let count = lines.len();
        let hunks = if count == 0 {
            Vec::new()
        } else {
            vec![GitDiffHunk {
                header: format!("@@ -0,0 +1,{count} @@"),
                old_start: 0,
                old_lines: 0,
                new_start: 1,
                new_lines: count as u32,
                lines,
                staged: GitStageState::None,
            }]
        };
        return Ok(GitFileDiff {
            path: clean_rel,
            old_path,
            status,
            is_binary: false,
            is_image: false,
            is_too_large: false,
            additions: count,
            deletions: 0,
            hunks,
        });
    }

    let mut cached_args = vec!["diff", "--cached", "--no-ext-diff", "-M", "-U3"];
    let mut work_args = vec!["diff", "--no-ext-diff", "-U3"];
    if ignore_ws {
        cached_args.push("-w");
        work_args.push("-w");
    }
    cached_args.push("--");
    if let Some(ref op) = old_path {
        cached_args.push(op.as_str());
    }
    cached_args.push(&clean_rel);
    work_args.extend(["--", &clean_rel]);

    let cached_out = run_git(&repo_root, &cached_args, None)?;
    let work_out = run_git(&repo_root, &work_args, None)?;

    let (mut hunks, bin_c, large_c, add_c, del_c) =
        parse_unified_diff(&String::from_utf8_lossy(&cached_out.stdout), true);
    let (hunks_w, bin_w, large_w, add_w, del_w) =
        parse_unified_diff(&String::from_utf8_lossy(&work_out.stdout), false);
    hunks.extend(hunks_w);

    Ok(GitFileDiff {
        path: clean_rel,
        old_path,
        status,
        is_binary: is_image || bin_c || bin_w,
        is_image,
        is_too_large: large_c || large_w,
        additions: add_c + add_w,
        deletions: del_c + del_w,
        hunks,
    })
}

fn read_git_blob(repo_root: &Path, spec: &str) -> Option<String> {
    let out = run_git(repo_root, &["show", spec], None).ok()?;
    if !out.ok || out.stdout.len() > MAX_IMAGE_BYTES {
        return None;
    }
    Some(BASE64_STANDARD.encode(&out.stdout))
}

fn parse_status_header_line(
    line: &str,
    branch: &mut String,
    detached_head: &mut bool,
    unborn_head: &mut bool,
    upstream: &mut Option<String>,
    ahead: &mut u32,
    behind: &mut u32,
) {
    if let Some(oid) = line.strip_prefix("# branch.oid ") {
        if oid == "(initial)" {
            *unborn_head = true;
        }
    } else if let Some(head) = line.strip_prefix("# branch.head ") {
        if head == "(detached)" {
            *detached_head = true;
            *branch = "DETACHED HEAD".to_string();
        } else {
            *branch = head.to_string();
        }
    } else if let Some(up) = line.strip_prefix("# branch.upstream ") {
        *upstream = Some(up.to_string());
    } else if let Some(ab) = line.strip_prefix("# branch.ab ") {
        for tok in ab.split_whitespace() {
            if let Some(n) = tok.strip_prefix('+') {
                *ahead = n.parse().unwrap_or(0);
            } else if let Some(n) = tok.strip_prefix('-') {
                *behind = n.parse().unwrap_or(0);
            }
        }
    }
}

fn parse_for_each_ref_branches(raw: &str) -> Vec<GitBranchEntry> {
    let mut branches = Vec::new();
    for line in raw.lines() {
        let cols: Vec<&str> = line.split('\x1f').collect();
        if cols.len() >= 5 {
            let name = cols[0].trim();
            let refname = cols[2].trim();
            if refname.ends_with("/HEAD") || name.ends_with("/HEAD") || name.is_empty() {
                continue;
            }
            let is_remote = refname.starts_with("refs/remotes/");
            branches.push(GitBranchEntry {
                name: name.to_string(),
                is_current: cols[1].trim() == "*",
                is_remote,
                upstream: {
                    let u = cols[3].trim();
                    if u.is_empty() {
                        None
                    } else {
                        Some(u.to_string())
                    }
                },
                last_commit_date: cols[4].trim().parse::<i64>().ok(),
            });
        }
    }
    branches
}

fn list_branches_inner(repo_root: &Path) -> Result<Vec<GitBranchEntry>, String> {
    let out = run_git(
        repo_root,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(refname:short)%1f%(HEAD)%1f%(refname)%1f%(upstream:short)%1f%(committerdate:unix)",
            "refs/heads",
            "refs/remotes",
        ],
        None,
    )?;
    if !out.ok {
        return Err(out.stderr);
    }
    Ok(parse_for_each_ref_branches(&String::from_utf8_lossy(
        &out.stdout,
    )))
}

fn list_stashes_inner(repo_root: &Path) -> Vec<GitStashEntry> {
    let Ok(out) = run_git(
        repo_root,
        &["stash", "list", "--format=%gd%x1f%gs%x1f%at"],
        None,
    ) else {
        return Vec::new();
    };
    if !out.ok {
        return Vec::new();
    }
    let mut items = Vec::new();
    for (idx, line) in String::from_utf8_lossy(&out.stdout).lines().enumerate() {
        let cols: Vec<&str> = line.split('\x1f').collect();
        if cols.len() >= 3 {
            let msg = cols[1].trim().to_string();
            let branch = msg
                .strip_prefix("WIP on ")
                .or_else(|| msg.strip_prefix("On "))
                .and_then(|rest| rest.split_once(':').map(|(b, _)| b.to_string()));
            items.push(GitStashEntry {
                index: idx,
                reference: cols[0].trim().to_string(),
                message: msg,
                branch,
                timestamp: cols[2].trim().parse::<i64>().unwrap_or(0),
            });
        }
    }
    items
}

fn list_history_inner(
    repo_root: &Path,
    unborn_head: bool,
    unpushed: &std::collections::HashSet<String>,
    limit: usize,
    skip: usize,
) -> Result<Vec<GitCommitEntry>, String> {
    if unborn_head {
        return Ok(Vec::new());
    }
    let lim_arg = format!("-n{limit}");
    let skip_arg = format!("--skip={skip}");
    let out = run_git(
        repo_root,
        &[
            "log",
            &lim_arg,
            &skip_arg,
            "--format=%H%x1f%h%x1f%s%x1f%b%x1f%an%x1f%ae%x1f%at%x1e",
        ],
        None,
    )?;
    if !out.ok {
        return Err(out.stderr);
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    let mut commits = Vec::new();
    for rec in raw.split('\x1e') {
        let trimmed = rec.trim_start_matches(['\r', '\n']);
        if trimmed.is_empty() {
            continue;
        }
        let cols: Vec<&str> = trimmed.split('\x1f').collect();
        if cols.len() >= 7 {
            let sha = cols[0].trim().to_string();
            let is_unpushed = unpushed.contains(&sha);
            commits.push(GitCommitEntry {
                sha,
                short_sha: cols[1].trim().to_string(),
                summary: cols[2].trim().to_string(),
                body: cols[3].trim_end().to_string(),
                author: cols[4].trim().to_string(),
                email: cols[5].trim().to_string(),
                timestamp: cols[6].trim().parse::<i64>().unwrap_or(0),
                unpushed: is_unpushed,
            });
        }
    }
    Ok(commits)
}

fn workspace_snapshot_inner(
    root: &str,
    history_limit: usize,
) -> Result<GitWorkspaceSnapshot, String> {
    let (root_canon, _, _) = resolve_contained_path(root, "")?;
    let display_root = strip_windows_extended_prefix(&root_canon);
    let Some(repo_root) = probe_repo(root, &root_canon)? else {
        let git_available = is_git_available();
        return Ok(GitWorkspaceSnapshot {
            overview: GitRepoOverview {
                is_git_repo: false,
                git_available,
                repo_root: display_root,
                branch: String::new(),
                detached_head: false,
                unborn_head: false,
                upstream: None,
                ahead: 0,
                behind: 0,
                has_origin: false,
                merge_state: GitMergeState::None,
                stash_count: 0,
                last_commit: None,
            },
            files: Vec::new(),
            branches: Vec::new(),
            stashes: Vec::new(),
            commits: Vec::new(),
        });
    };
    let repo_display = strip_windows_extended_prefix(&repo_root);
    let merge_state = detect_merge_state(&repo_root);

    let mut branch = String::new();
    let mut detached_head = false;
    let mut unborn_head = false;
    let mut upstream = None;
    let mut ahead = 0u32;
    let mut behind = 0u32;

    let status_out = run_git(
        &repo_root,
        &["status", "--porcelain=v2", "--branch", "-z", "-uall"],
        None,
    )?;
    if !status_out.ok {
        return Err(status_out.stderr);
    }
    for raw_line in status_out.stdout.split(|&b| b == 0) {
        if raw_line.starts_with(b"# ") {
            let line = String::from_utf8_lossy(raw_line);
            parse_status_header_line(
                &line,
                &mut branch,
                &mut detached_head,
                &mut unborn_head,
                &mut upstream,
                &mut ahead,
                &mut behind,
            );
        }
    }
    let files = parse_porcelain_v2_z(&status_out.stdout);

    if branch.is_empty() {
        branch = git_ok(&repo_root, &["rev-parse", "--abbrev-ref", "HEAD"])
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|_| "HEAD".to_string());
    }

    let has_origin = run_git(&repo_root, &["remote"], None)
        .map(|o| {
            o.ok && String::from_utf8_lossy(&o.stdout)
                .lines()
                .any(|l| l.trim() == "origin")
        })
        .unwrap_or(false);

    let stashes = list_stashes_inner(&repo_root);
    let stash_count = stashes.len();
    let branches = list_branches_inner(&repo_root)?;
    let unpushed = if unborn_head || (upstream.is_some() && ahead == 0) {
        std::collections::HashSet::new()
    } else {
        unpushed_shas(&repo_root, upstream.is_some())
    };
    let commits = list_history_inner(&repo_root, unborn_head, &unpushed, history_limit, 0)?;
    let last_commit = commits.first().map(|c| GitLastCommitInfo {
        sha: c.sha.clone(),
        short_sha: c.short_sha.clone(),
        summary: c.summary.clone(),
        body: c.body.clone(),
        unpushed: if upstream.is_some() {
            ahead > 0 && unpushed.contains(&c.sha)
        } else {
            unpushed.contains(&c.sha)
        },
    });

    Ok(GitWorkspaceSnapshot {
        overview: GitRepoOverview {
            is_git_repo: true,
            git_available: true,
            repo_root: repo_display,
            branch,
            detached_head,
            unborn_head,
            upstream,
            ahead,
            behind,
            has_origin,
            merge_state,
            stash_count,
            last_commit,
        },
        files,
        branches,
        stashes,
        commits,
    })
}

fn image_diff_inner(
    root: &str,
    rel_path: &str,
    commit_sha: Option<&str>,
    old_path: Option<&str>,
) -> Result<GitImageDiff, String> {
    let repo_root = validate_repo_root(root)?;
    let clean_rel = validate_rel_git_path(rel_path)?;
    let clean_old = old_path
        .map(validate_rel_git_path)
        .transpose()?
        .unwrap_or_else(|| clean_rel.clone());
    let mime_type = image_mime_for_path(&clean_rel)
        .ok_or_else(|| "File is not a supported image format.".to_string())?
        .to_string();

    if let Some(raw_sha) = commit_sha {
        let sha = validate_commit_sha(raw_sha)?;
        let before = read_git_blob(&repo_root, &format!("{sha}^:{clean_old}"));
        let after = read_git_blob(&repo_root, &format!("{sha}:{clean_rel}"));
        return Ok(GitImageDiff {
            path: clean_rel,
            mime_type,
            before_base64: before,
            after_base64: after,
        });
    }

    let before = read_git_blob(&repo_root, &format!("HEAD:{clean_old}"));
    let after = resolve_repo_file_no_escape(&repo_root, &clean_rel, false)
        .ok()
        .and_then(|full| fs::read(&full).ok())
        .filter(|b| b.len() <= MAX_IMAGE_BYTES)
        .map(|b| BASE64_STANDARD.encode(&b));
    Ok(GitImageDiff {
        path: clean_rel,
        mime_type,
        before_base64: before,
        after_base64: after,
    })
}

pub(crate) fn parse_numstat_z(bytes: &[u8]) -> HashMap<String, (Option<usize>, Option<usize>)> {
    let tokens: Vec<String> = bytes
        .split(|&b| b == 0)
        .map(|s| String::from_utf8_lossy(s).into_owned())
        .collect();
    let mut stats = HashMap::new();
    let mut i = 0;
    while i < tokens.len() {
        let tok = &tokens[i];
        i += 1;
        if tok.is_empty() {
            continue;
        }
        let mut cols = tok.splitn(3, '\t');
        let (Some(add_s), Some(del_s), Some(rest)) = (cols.next(), cols.next(), cols.next()) else {
            continue;
        };
        let add = add_s.parse::<usize>().ok();
        let del = del_s.parse::<usize>().ok();
        if rest.is_empty() {
            // Rename/copy entry in -z mode: next two NUL tokens are old_path, new_path.
            let _old = tokens.get(i);
            let new_path = tokens.get(i + 1).cloned();
            i += 2;
            if let Some(np) = new_path {
                if !np.is_empty() {
                    stats.insert(np, (add, del));
                }
            }
        } else {
            stats.insert(rest.to_string(), (add, del));
        }
    }
    stats
}

fn parse_commit_status_token(tok: &str) -> GitFileStatus {
    match tok.chars().next().unwrap_or('M') {
        'A' => GitFileStatus::Added,
        'D' => GitFileStatus::Deleted,
        'R' | 'C' => GitFileStatus::Renamed,
        'U' => GitFileStatus::Conflicted,
        _ => GitFileStatus::Modified,
    }
}

fn commit_files_inner(root: &str, sha: &str) -> Result<Vec<GitCommitFile>, String> {
    let repo_root = validate_repo_root(root)?;
    let valid_sha = validate_commit_sha(sha)?;

    let ns_out = run_git(
        &repo_root,
        &[
            "diff-tree",
            "--no-commit-id",
            "--name-status",
            "-r",
            "-M",
            "--root",
            "-z",
            &valid_sha,
        ],
        None,
    )?;
    if !ns_out.ok {
        return Err(ns_out.stderr);
    }

    let num_out = run_git(
        &repo_root,
        &[
            "diff-tree",
            "--no-commit-id",
            "--numstat",
            "-r",
            "-M",
            "--root",
            "-z",
            &valid_sha,
        ],
        None,
    )?;
    let stats = if num_out.ok {
        parse_numstat_z(&num_out.stdout)
    } else {
        HashMap::new()
    };

    let tokens: Vec<String> = ns_out
        .stdout
        .split(|&b| b == 0)
        .filter(|s| !s.is_empty())
        .map(|s| String::from_utf8_lossy(s).into_owned())
        .collect();
    let mut files = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        let code = &tokens[i];
        i += 1;
        let status = parse_commit_status_token(code);
        if matches!(status, GitFileStatus::Renamed) {
            let old_path = tokens.get(i).cloned();
            let new_path = tokens.get(i + 1).cloned().unwrap_or_default();
            i += 2;
            if !new_path.is_empty() {
                let (add, del) = stats.get(&new_path).copied().unwrap_or((None, None));
                files.push(GitCommitFile {
                    path: new_path,
                    old_path,
                    status,
                    additions: add,
                    deletions: del,
                });
            }
        } else if let Some(path) = tokens.get(i).cloned() {
            i += 1;
            let (add, del) = stats.get(&path).copied().unwrap_or((None, None));
            files.push(GitCommitFile {
                path,
                old_path: None,
                status,
                additions: add,
                deletions: del,
            });
        }
    }
    Ok(files)
}

#[tauri::command]
pub async fn git_init_repo(window: tauri::WebviewWindow, root: String) -> Result<(), String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (root_canon, _, _) = resolve_contained_path(&root, "")?;
        git_ok(&root_canon, &["init"]).map(|_| ())
    })
    .await
    .map_err(|_| "Git init task failed.".to_string())?
}

#[tauri::command]
pub async fn git_repo_overview(
    window: tauri::WebviewWindow,
    root: String,
) -> Result<GitRepoOverview, String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || overview_inner(&root))
        .await
        .map_err(|_| "Git overview task failed.".to_string())?
}

#[tauri::command]
pub async fn git_status(
    window: tauri::WebviewWindow,
    root: String,
) -> Result<Vec<GitChangedFile>, String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        let out = run_git(
            &repo_root,
            &["status", "--porcelain=v2", "-z", "-uall"],
            None,
        )?;
        if !out.ok {
            return Err(out.stderr);
        }
        Ok(parse_porcelain_v2_z(&out.stdout))
    })
    .await
    .map_err(|_| "Git status task failed.".to_string())?
}

#[tauri::command]
pub async fn git_working_diff(
    window: tauri::WebviewWindow,
    root: String,
    rel_path: String,
    ignore_whitespace: Option<bool>,
) -> Result<GitFileDiff, String> {
    crate::require_main_or_editor_window(&window)?;
    let ws = ignore_whitespace.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || working_diff_inner(&root, &rel_path, ws))
        .await
        .map_err(|_| "Git diff task failed.".to_string())?
}

#[tauri::command]
pub async fn git_workspace_snapshot(
    window: tauri::WebviewWindow,
    root: String,
    history_limit: Option<usize>,
) -> Result<GitWorkspaceSnapshot, String> {
    crate::require_main_or_editor_window(&window)?;
    let lim = history_limit.unwrap_or(50).clamp(1, 200);
    tauri::async_runtime::spawn_blocking(move || workspace_snapshot_inner(&root, lim))
        .await
        .map_err(|_| "Git snapshot task failed.".to_string())?
}

#[tauri::command]
pub async fn git_image_diff(
    window: tauri::WebviewWindow,
    root: String,
    rel_path: String,
    commit_sha: Option<String>,
    old_path: Option<String>,
) -> Result<GitImageDiff, String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        image_diff_inner(&root, &rel_path, commit_sha.as_deref(), old_path.as_deref())
    })
    .await
    .map_err(|_| "Git image diff task failed.".to_string())?
}

#[tauri::command]
pub async fn git_set_files_staged(
    window: tauri::WebviewWindow,
    root: String,
    paths: Vec<String>,
    staged: bool,
) -> Result<(), String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        if paths.is_empty() {
            return Ok(());
        }
        let repo_root = validate_repo_root(&root)?;
        let clean: Vec<String> = paths
            .iter()
            .map(|p| validate_rel_git_path(p))
            .collect::<Result<Vec<_>, _>>()?;
        if staged {
            git_path_batch(&repo_root, &["add"], &clean)?;
        } else {
            let has_head = run_git(&repo_root, &["rev-parse", "--verify", "HEAD"], None)
                .map(|o| o.ok)
                .unwrap_or(false);
            let args = if has_head {
                &["reset", "-q", "HEAD"][..]
            } else {
                &["rm", "--cached", "-q", "-f"][..]
            };
            git_path_batch(&repo_root, args, &clean)?;
        }
        Ok(())
    })
    .await
    .map_err(|_| "Git stage task failed.".to_string())?
}

#[tauri::command]
pub async fn git_apply_patch(
    window: tauri::WebviewWindow,
    root: String,
    patch: String,
    cached: bool,
    reverse: bool,
) -> Result<(), String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        let mut args = vec!["apply", "--unidiff-zero", "--whitespace=nowarn"];
        if cached {
            args.push("--cached");
        }
        if reverse {
            args.push("--reverse");
        }
        args.push("-");
        let out = run_git(&repo_root, &args, Some(patch.as_bytes()))?;
        if !out.ok {
            return Err(if out.stderr.is_empty() {
                "Failed to apply patch.".to_string()
            } else {
                out.stderr
            });
        }
        Ok(())
    })
    .await
    .map_err(|_| "Git apply patch task failed.".to_string())?
}

fn git_path_batch(repo: &Path, command: &[&str], paths: &[String]) -> Result<(), String> {
    let mut args = command.to_vec();
    args.extend(["--pathspec-from-file=-", "--pathspec-file-nul"]);
    let input = paths.join("\0");
    let out = run_git(repo, &args, Some(input.as_bytes()))?;
    if out.ok {
        Ok(())
    } else {
        Err(out.stderr)
    }
}

#[tauri::command]
pub async fn git_discard_files(
    window: tauri::WebviewWindow,
    root: String,
    paths: Vec<String>,
) -> Result<(), String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        if paths.is_empty() {
            return Ok(());
        }
        let repo_root = validate_repo_root(&root)?;
        discard_paths(&repo_root, paths)
    })
    .await
    .map_err(|_| "Git discard task failed.".to_string())?
}

fn discard_paths(repo_root: &Path, paths: Vec<String>) -> Result<(), String> {
    let status_out = run_git(
        repo_root,
        &["status", "--porcelain=v2", "-z", "-uall"],
        None,
    )?;
    if !status_out.ok {
        return Err(status_out.stderr);
    }
    let status_map: HashMap<String, GitChangedFile> = parse_porcelain_v2_z(&status_out.stdout)
        .into_iter()
        .map(|f| (f.path.clone(), f))
        .collect();
    let has_head = run_git(repo_root, &["rev-parse", "--verify", "HEAD"], None)
        .map(|o| o.ok)
        .unwrap_or(false);

    let mut reset = Vec::new();
    let mut restore = Vec::new();
    let mut remove = Vec::new();
    for raw in paths {
        let path = validate_rel_git_path(&raw)?;
        let Some(entry) = status_map.get(&path) else {
            continue;
        };
        if entry.status == GitFileStatus::Untracked {
            remove.push(path);
            continue;
        }
        reset.push(path.clone());
        match entry.status {
            GitFileStatus::Added => remove.push(path),
            // A copy has a source path too, but discarding it must never reset the source.
            GitFileStatus::Renamed if entry.index_code == "C" => remove.push(path),
            GitFileStatus::Renamed if has_head && entry.old_path.is_some() => {
                let old = validate_rel_git_path(entry.old_path.as_deref().unwrap_or_default())?;
                let case_only =
                    cfg!(any(windows, target_os = "macos")) && old.eq_ignore_ascii_case(&path);
                if status_map.contains_key(&old)
                    || (!case_only && repo_root.join(&old).symlink_metadata().is_ok())
                {
                    return Err(format!("Cannot discard rename: {old} has other changes."));
                }
                reset.push(old.clone());
                if old != path {
                    remove.push(path);
                }
                restore.push(old);
            }
            _ => restore.push(path),
        }
    }
    if !reset.is_empty() {
        let args = if has_head {
            &["reset", "-q", "HEAD"][..]
        } else {
            &["rm", "--cached", "-f"][..]
        };
        git_path_batch(repo_root, args, &reset)?;
    }
    for path in remove {
        remove_untracked_or_symlink(repo_root, &path)?;
    }
    if !restore.is_empty() {
        git_path_batch(repo_root, &["checkout"], &restore)?;
    }
    Ok(())
}

/// Formats a validated repo-relative literal file path as an anchored
/// `.gitignore` entry so it only matches that exact path at the repo root.
fn format_anchored_gitignore_entry(clean_rel: &str) -> String {
    let mut out = String::with_capacity(clean_rel.len() + 4);
    out.push('/');
    let chars: Vec<char> = clean_rel.chars().collect();
    for (i, &ch) in chars.iter().enumerate() {
        match ch {
            '\\' | '*' | '?' | '[' | ']' => {
                out.push('\\');
                out.push(ch);
            }
            ' ' if i + 1 == chars.len() => {
                out.push('\\');
                out.push(ch);
            }
            _ => out.push(ch),
        }
    }
    out
}

fn append_gitignore_entry(repo_root: &Path, pattern: &str) -> Result<(), String> {
    let clean = validate_rel_git_path(pattern)?;
    let entry = format_anchored_gitignore_entry(&clean);
    let gitignore = repo_root.join(".gitignore");
    let existing = match fs::symlink_metadata(&gitignore) {
        Ok(meta) => {
            if crate::project_fs::is_reparse_or_symlink(&meta) {
                return Err("Refusing to modify .gitignore because it is a symlink.".to_string());
            }
            if !meta.is_file() {
                return Err(".gitignore is not a regular file.".to_string());
            }
            fs::read_to_string(&gitignore).map_err(|e| format!("Failed reading .gitignore: {e}"))?
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(format!("Failed inspecting .gitignore: {e}")),
    };
    if existing.lines().any(|l| {
        let line = l.trim_end_matches('\r');
        line == entry || line == clean
    }) {
        return Ok(());
    }
    let mut next = existing;
    if !next.is_empty() && !next.ends_with('\n') {
        next.push('\n');
    }
    next.push_str(&entry);
    next.push('\n');
    crate::storage::write_atomic(&gitignore, next.as_bytes(), false, false)
        .map_err(|e| format!("Failed updating .gitignore: {e}"))
}

#[tauri::command]
pub async fn git_ignore_pattern(
    window: tauri::WebviewWindow,
    root: String,
    pattern: String,
) -> Result<(), String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        append_gitignore_entry(&repo_root, &pattern)
    })
    .await
    .map_err(|_| "Git ignore task failed.".to_string())?
}

#[tauri::command]
pub async fn git_commit(
    window: tauri::WebviewWindow,
    root: String,
    summary: String,
    description: String,
    amend: bool,
) -> Result<String, String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        let message = build_commit_message(&summary, &description)?;
        let mut args = vec!["commit", "-m", &message];
        if amend {
            args.push("--amend");
        }
        git_ok(&repo_root, &args)
    })
    .await
    .map_err(|_| "Git commit task failed.".to_string())?
}

#[tauri::command]
pub async fn git_undo_last_commit(
    window: tauri::WebviewWindow,
    root: String,
) -> Result<GitUndoResult, String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        let msg_out = git_ok(&repo_root, &["log", "-1", "--format=%s%x1f%b"])?;
        let mut parts = msg_out.splitn(2, '\x1f');
        let summary = parts.next().unwrap_or("").trim().to_string();
        let description = parts.next().unwrap_or("").trim_end().to_string();
        let has_parent = run_git(&repo_root, &["rev-parse", "--verify", "HEAD~1"], None)
            .map(|o| o.ok)
            .unwrap_or(false);
        if has_parent {
            git_ok(&repo_root, &["reset", "--soft", "HEAD~1"])?;
        } else {
            git_ok(&repo_root, &["update-ref", "-d", "HEAD"])?;
        }
        Ok(GitUndoResult {
            summary,
            description,
        })
    })
    .await
    .map_err(|_| "Git undo task failed.".to_string())?
}

#[tauri::command]
pub async fn git_history(
    window: tauri::WebviewWindow,
    root: String,
    limit: Option<usize>,
    skip: Option<usize>,
) -> Result<Vec<GitCommitEntry>, String> {
    crate::require_main_or_editor_window(&window)?;
    let lim = limit.unwrap_or(50).clamp(1, 200);
    let sk = skip.unwrap_or(0);
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        let has_head = run_git(&repo_root, &["rev-parse", "--verify", "HEAD"], None)
            .map(|o| o.ok)
            .unwrap_or(false);
        if !has_head {
            return Ok(Vec::new());
        }
        let has_upstream = run_git(
            &repo_root,
            &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
            None,
        )
        .map(|o| o.ok)
        .unwrap_or(false);
        let unpushed = unpushed_shas(&repo_root, has_upstream);
        let lim_arg = format!("-n{lim}");
        let skip_arg = format!("--skip={sk}");
        let out = run_git(
            &repo_root,
            &[
                "log",
                &lim_arg,
                &skip_arg,
                "--format=%H%x1f%h%x1f%s%x1f%b%x1f%an%x1f%ae%x1f%at%x1e",
            ],
            None,
        )?;
        if !out.ok {
            return Err(out.stderr);
        }
        let raw = String::from_utf8_lossy(&out.stdout);
        let mut commits = Vec::new();
        for rec in raw.split('\x1e') {
            let trimmed = rec.trim_start_matches(['\r', '\n']);
            if trimmed.is_empty() {
                continue;
            }
            let cols: Vec<&str> = trimmed.split('\x1f').collect();
            if cols.len() >= 7 {
                let sha = cols[0].trim().to_string();
                let is_unpushed = unpushed.contains(&sha);
                commits.push(GitCommitEntry {
                    sha,
                    short_sha: cols[1].trim().to_string(),
                    summary: cols[2].trim().to_string(),
                    body: cols[3].trim_end().to_string(),
                    author: cols[4].trim().to_string(),
                    email: cols[5].trim().to_string(),
                    timestamp: cols[6].trim().parse::<i64>().unwrap_or(0),
                    unpushed: is_unpushed,
                });
            }
        }
        Ok(commits)
    })
    .await
    .map_err(|_| "Git history task failed.".to_string())?
}

#[tauri::command]
pub async fn git_commit_files(
    window: tauri::WebviewWindow,
    root: String,
    sha: String,
) -> Result<Vec<GitCommitFile>, String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || commit_files_inner(&root, &sha))
        .await
        .map_err(|_| "Git commit files task failed.".to_string())?
}

#[tauri::command]
pub async fn git_commit_file_diff(
    window: tauri::WebviewWindow,
    root: String,
    sha: String,
    rel_path: String,
    ignore_whitespace: Option<bool>,
    status: Option<GitFileStatus>,
    old_path: Option<String>,
) -> Result<GitFileDiff, String> {
    crate::require_main_or_editor_window(&window)?;
    let ws = ignore_whitespace.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        let valid_sha = validate_commit_sha(&sha)?;
        let clean_rel = validate_rel_git_path(&rel_path)?;
        let clean_old = old_path.as_deref().map(validate_rel_git_path).transpose()?;
        let is_image = image_mime_for_path(&clean_rel).is_some();
        let mut args = vec!["show", "--format=", "--no-ext-diff", "-M", "-U3"];
        if ws {
            args.push("-w");
        }
        args.extend([&valid_sha, "--"]);
        if let Some(ref op) = clean_old {
            args.push(op.as_str());
        }
        args.push(&clean_rel);
        let out = run_git(&repo_root, &args, None)?;
        if !out.ok {
            return Err(out.stderr);
        }
        let (hunks, is_binary, is_too_large, additions, deletions) =
            parse_unified_diff(&String::from_utf8_lossy(&out.stdout), false);
        Ok(GitFileDiff {
            path: clean_rel,
            old_path: clean_old,
            status: status.unwrap_or(GitFileStatus::Modified),
            is_binary: is_image || is_binary,
            is_image,
            is_too_large,
            additions,
            deletions,
            hunks,
        })
    })
    .await
    .map_err(|_| "Git commit diff task failed.".to_string())?
}

#[tauri::command]
pub async fn git_list_branches(
    window: tauri::WebviewWindow,
    root: String,
) -> Result<Vec<GitBranchEntry>, String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        list_branches_inner(&repo_root)
    })
    .await
    .map_err(|_| "Git branches task failed.".to_string())?
}

#[tauri::command]
pub async fn git_checkout_branch(
    window: tauri::WebviewWindow,
    root: String,
    name: String,
    is_remote: Option<bool>,
) -> Result<(), String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        let branch = validate_branch_name(&name)?;
        if is_remote.unwrap_or(false) {
            let local_name = branch
                .split_once('/')
                .map(|(_, rest)| rest)
                .unwrap_or(&branch);
            let local = validate_branch_name(local_name)?;
            let exists = run_git(
                &repo_root,
                &[
                    "show-ref",
                    "--verify",
                    "--quiet",
                    &format!("refs/heads/{local}"),
                ],
                None,
            )
            .map(|o| o.ok)
            .unwrap_or(false);
            if exists {
                git_ok(&repo_root, &["checkout", &local]).map(|_| ())
            } else {
                git_ok(&repo_root, &["checkout", "--track", &branch]).map(|_| ())
            }
        } else {
            git_ok(&repo_root, &["checkout", &branch]).map(|_| ())
        }
    })
    .await
    .map_err(|_| "Git checkout task failed.".to_string())?
}

#[tauri::command]
pub async fn git_create_branch(
    window: tauri::WebviewWindow,
    root: String,
    name: String,
    from_ref: Option<String>,
) -> Result<(), String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        let branch = validate_branch_name(&name)?;
        let mut args = vec!["checkout", "-b", &branch];
        let base_owned;
        if let Some(base) = from_ref.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            base_owned = validate_branch_name(base)?;
            args.push(&base_owned);
        }
        git_ok(&repo_root, &args).map(|_| ())
    })
    .await
    .map_err(|_| "Git create branch task failed.".to_string())?
}

#[tauri::command]
pub async fn git_delete_branch(
    window: tauri::WebviewWindow,
    root: String,
    name: String,
    force: bool,
) -> Result<(), String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        let branch = validate_branch_name(&name)?;
        let flag = if force { "-D" } else { "-d" };
        git_ok(&repo_root, &["branch", flag, &branch]).map(|_| ())
    })
    .await
    .map_err(|_| "Git delete branch task failed.".to_string())?
}

#[tauri::command]
pub async fn git_fetch(window: tauri::WebviewWindow, root: String) -> Result<String, String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        run_git_with_timeout(
            &repo_root,
            &["fetch", "--prune"],
            std::time::Duration::from_secs(120),
        )
    })
    .await
    .map_err(|_| "Git fetch task failed.".to_string())?
}

#[tauri::command]
pub async fn git_pull(window: tauri::WebviewWindow, root: String) -> Result<String, String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        run_git_with_timeout(&repo_root, &["pull"], std::time::Duration::from_secs(120))
    })
    .await
    .map_err(|_| "Git pull task failed.".to_string())?
}

#[tauri::command]
pub async fn git_push(
    window: tauri::WebviewWindow,
    root: String,
    set_upstream: bool,
) -> Result<String, String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        let timeout = std::time::Duration::from_secs(120);
        if set_upstream {
            let branch = git_ok(&repo_root, &["rev-parse", "--abbrev-ref", "HEAD"])?;
            let b = validate_branch_name(&branch)?;
            run_git_with_timeout(&repo_root, &["push", "-u", "origin", &b], timeout)
        } else {
            run_git_with_timeout(&repo_root, &["push"], timeout)
        }
    })
    .await
    .map_err(|_| "Git push task failed.".to_string())?
}

#[tauri::command]
pub async fn git_stash_list(
    window: tauri::WebviewWindow,
    root: String,
) -> Result<Vec<GitStashEntry>, String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        Ok(list_stashes_inner(&repo_root))
    })
    .await
    .map_err(|_| "Git stash list task failed.".to_string())?
}

#[tauri::command]
pub async fn git_stash_push(
    window: tauri::WebviewWindow,
    root: String,
    message: Option<String>,
    include_untracked: bool,
) -> Result<(), String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        let mut args = vec!["stash", "push"];
        if include_untracked {
            args.push("-u");
        }
        let msg_clean = message.unwrap_or_default().trim().to_string();
        if !msg_clean.is_empty() {
            args.push("-m");
            args.push(&msg_clean);
        }
        git_ok(&repo_root, &args).map(|_| ())
    })
    .await
    .map_err(|_| "Git stash push task failed.".to_string())?
}

#[tauri::command]
pub async fn git_stash_apply(
    window: tauri::WebviewWindow,
    root: String,
    index: usize,
    pop: bool,
) -> Result<(), String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        let spec = format!("stash@{{{index}}}");
        let sub = if pop { "pop" } else { "apply" };
        git_ok(&repo_root, &["stash", sub, &spec]).map(|_| ())
    })
    .await
    .map_err(|_| "Git stash apply task failed.".to_string())?
}

fn resolve_git_dir(repo_root: &Path) -> PathBuf {
    let git_dir = repo_root.join(".git");
    if git_dir.is_file() {
        fs::read_to_string(&git_dir)
            .ok()
            .and_then(|s| {
                s.trim()
                    .strip_prefix("gitdir:")
                    .map(|p| p.trim().to_string())
            })
            .map(|p| {
                let pb = PathBuf::from(&p);
                if pb.is_absolute() {
                    pb
                } else {
                    repo_root.join(pb)
                }
            })
            .unwrap_or(git_dir)
    } else {
        git_dir
    }
}

pub(crate) fn extract_git_remote_owner(url: &str) -> Option<String> {
    let trimmed = url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return None;
    }
    let path_part = if let Some((_, after_scheme)) = trimmed.split_once("://") {
        let (_, rest) = after_scheme.split_once('/')?;
        rest
    } else if let Some((left, right)) = trimmed.split_once(':') {
        // SCP-style SSH URL: git@github.com:owner/repo.git (ignore Windows drive letters like C:\...)
        if left.len() <= 1 || right.starts_with('\\') || !left.contains('@') && !left.contains('.')
        {
            return None;
        }
        right
    } else {
        return None;
    };
    let clean = path_part.trim_matches('/').trim_end_matches(".git");
    let parts: Vec<&str> = clean.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() < 2 {
        return None;
    }
    let owner = parts[parts.len() - 2].trim();
    if owner.is_empty() {
        None
    } else {
        Some(owner.to_string())
    }
}

fn read_origin_url_from_git_dir(repo_root: &Path) -> Option<String> {
    let config_path = resolve_git_dir(repo_root).join("config");
    let text = fs::read_to_string(config_path).ok()?;
    let mut section = String::new();
    let mut origin_url: Option<String> = None;
    let mut first_remote_url: Option<String> = None;
    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if let Some(rest) = line.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
            section = rest.trim().to_string();
            continue;
        }
        if section.starts_with("remote ") {
            if let Some((key, val)) = line.split_once('=') {
                if key.trim().eq_ignore_ascii_case("url") {
                    let url = val.trim().to_string();
                    if !url.is_empty() {
                        if section.contains("\"origin\"") {
                            origin_url = Some(url);
                            break;
                        }
                        if first_remote_url.is_none() {
                            first_remote_url = Some(url);
                        }
                    }
                }
            }
        }
    }
    origin_url.or(first_remote_url)
}

fn inspect_single_repo(raw_root: &str) -> GitRepoSummary {
    let trimmed = raw_root.trim();
    let fallback_name = Path::new(trimmed)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(trimmed)
        .to_string();
    let Ok((root_canon, _, _)) = resolve_contained_path(trimmed, "") else {
        return GitRepoSummary {
            path: trimmed.to_string(),
            name: fallback_name,
            is_git_repo: false,
            owner: None,
            has_remote: false,
            has_changes: false,
        };
    };
    let display_path = strip_windows_extended_prefix(&root_canon);
    let name = Path::new(&display_path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(&fallback_name)
        .to_string();
    if !has_git_repo(&root_canon) {
        return GitRepoSummary {
            path: display_path,
            name,
            is_git_repo: false,
            owner: None,
            has_remote: false,
            has_changes: false,
        };
    }
    let remote_url = read_origin_url_from_git_dir(&root_canon);
    let has_remote = remote_url.is_some();
    let owner = remote_url.as_deref().and_then(extract_git_remote_owner);
    let has_changes = run_git(&root_canon, &["status", "--porcelain=v1"], None)
        .map(|out| out.ok && !out.stdout.is_empty())
        .unwrap_or(false);
    GitRepoSummary {
        path: display_path,
        name,
        is_git_repo: true,
        owner,
        has_remote,
        has_changes,
    }
}

#[tauri::command]
pub async fn git_inspect_repos(
    window: tauri::WebviewWindow,
    roots: Vec<String>,
) -> Result<Vec<GitRepoSummary>, String> {
    crate::require_main_or_editor_window(&window)?;
    if window.label().starts_with("editor-") {
        for r in &roots {
            crate::require_project_root_access(&window, r)?;
        }
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut seen = std::collections::HashSet::new();
        let mut unique = Vec::new();
        for raw in roots {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                continue;
            }
            let key = trimmed
                .replace('\\', "/")
                .trim_end_matches('/')
                .to_lowercase();
            if seen.insert(key) {
                unique.push(trimmed.to_string());
                if unique.len() >= 64 {
                    break;
                }
            }
        }
        let mut summaries = Vec::with_capacity(unique.len());
        for batch in unique.chunks(4) {
            std::thread::scope(|scope| {
                let workers: Vec<_> = batch
                    .iter()
                    .map(|root| scope.spawn(move || inspect_single_repo(root)))
                    .collect();
                summaries.extend(workers.into_iter().filter_map(|w| w.join().ok()));
            });
        }
        summaries
    })
    .await
    .map_err(|_| "Git inspect repos task failed.".to_string())
}

#[tauri::command]
pub async fn git_stash_drop(
    window: tauri::WebviewWindow,
    root: String,
    index: usize,
) -> Result<(), String> {
    crate::require_project_root_access(&window, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let repo_root = validate_repo_root(&root)?;
        let spec = format!("stash@{{{index}}}");
        git_ok(&repo_root, &["stash", "drop", &spec]).map(|_| ())
    })
    .await
    .map_err(|_| "Git stash drop task failed.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_porcelain_v2_z_with_renames_untracked_and_conflicts() {
        let raw = b"# branch.head main\0\
1 MM N... 100644 100644 100644 abcdef1 abcdef2 src/app.ts\0\
2 R. N... 100644 100644 100644 abcdef1 abcdef2 R100 src/new name.ts\0src/old name.ts\0\
u UU N... 100644 100644 100644 100644 a b c src/conflict.rs\0\
? notes/draft.md\0";
        let files = parse_porcelain_v2_z(raw);
        assert_eq!(files.len(), 4);

        let app = files.iter().find(|f| f.path == "src/app.ts").unwrap();
        assert_eq!(app.status, GitFileStatus::Modified);
        assert_eq!(app.staged, GitStageState::Partial);

        let renamed = files.iter().find(|f| f.path == "src/new name.ts").unwrap();
        assert_eq!(renamed.status, GitFileStatus::Renamed);
        assert_eq!(renamed.staged, GitStageState::All);
        assert_eq!(renamed.old_path.as_deref(), Some("src/old name.ts"));

        let conflict = files.iter().find(|f| f.path == "src/conflict.rs").unwrap();
        assert_eq!(conflict.status, GitFileStatus::Conflicted);

        let untracked = files.iter().find(|f| f.path == "notes/draft.md").unwrap();
        assert_eq!(untracked.status, GitFileStatus::Untracked);
        assert_eq!(untracked.staged, GitStageState::None);
    }

    #[test]
    fn parses_unified_diff_hunks_and_line_numbers() {
        let diff = "\
diff --git a/src/a.rs b/src/a.rs
--- a/src/a.rs
+++ b/src/a.rs
@@ -1,3 +1,4 @@
 fn main() {
-    let x = 1;
+    let x = 2;
+    let y = 3;
 }
";
        let (hunks, is_bin, is_large, adds, dels) = parse_unified_diff(diff, false);
        assert!(!is_bin && !is_large);
        assert_eq!(adds, 2);
        assert_eq!(dels, 1);
        assert_eq!(hunks.len(), 1);
        assert_eq!(hunks[0].lines.len(), 5);
        assert_eq!(hunks[0].lines[1].old_line, Some(2));
        assert_eq!(hunks[0].lines[1].new_line, None);
        assert_eq!(hunks[0].lines[2].new_line, Some(2));
        assert_eq!(hunks[0].lines[3].new_line, Some(3));
    }

    #[test]
    fn validates_branch_names_and_builds_commit_message() {
        assert_eq!(
            validate_branch_name("feat/git-pane").unwrap(),
            "feat/git-pane"
        );
        assert!(validate_branch_name("-bad").is_err());
        assert!(validate_branch_name("a..b").is_err());
        assert!(validate_branch_name("bad branch").is_err());

        assert_eq!(build_commit_message("Fix bug", "").unwrap(), "Fix bug");
        assert_eq!(
            build_commit_message("Fix bug", "Details line 1\r\n").unwrap(),
            "Fix bug\n\nDetails line 1"
        );
        assert!(build_commit_message("   ", "desc").is_err());
    }

    #[test]
    fn parses_numstat_z_with_normal_binary_and_renamed_entries() {
        let raw =
            b"12\t4\tsrc/app.ts\0-\t-\tassets/logo.png\08\t2\t\0src/old name.ts\0src/new name.ts\0";
        let stats = parse_numstat_z(raw);
        assert_eq!(stats.get("src/app.ts"), Some(&(Some(12), Some(4))));
        assert_eq!(stats.get("assets/logo.png"), Some(&(None, None)));
        assert_eq!(stats.get("src/new name.ts"), Some(&(Some(8), Some(2))));
    }

    #[test]
    fn extracts_owner_from_https_and_ssh_git_remotes() {
        assert_eq!(
            extract_git_remote_owner("https://github.com/r48n34/Luremo.git"),
            Some("r48n34".to_string())
        );
        assert_eq!(
            extract_git_remote_owner("http://git.local/team/app"),
            Some("team".to_string())
        );
        assert_eq!(
            extract_git_remote_owner("git@github.com:Big-null/big-null.github.io.git"),
            Some("Big-null".to_string())
        );
        assert_eq!(
            extract_git_remote_owner("ssh://git@github.com/acme/widget.git"),
            Some("acme".to_string())
        );
        assert_eq!(extract_git_remote_owner(r"C:\Users\dev\repo"), None);
        assert_eq!(extract_git_remote_owner(""), None);
    }

    #[test]
    fn parses_for_each_ref_branches_and_skips_symbolic_head() {
        let raw = "\
dev\x1f*\x1frefs/heads/dev\x1forigin/dev\x1f1798706950
origin/dev\x1f \x1frefs/remotes/origin/dev\x1f\x1f1798706950
main\x1f \x1frefs/heads/main\x1forigin/main\x1f1798622032
origin\x1f \x1frefs/remotes/origin/HEAD\x1f\x1f1798622032
origin/main\x1f \x1frefs/remotes/origin/main\x1f\x1f1798622032
";
        let branches = parse_for_each_ref_branches(raw);
        let names: Vec<&str> = branches.iter().map(|b| b.name.as_str()).collect();
        assert_eq!(names, vec!["dev", "origin/dev", "main", "origin/main"]);
        assert!(branches[0].is_current);
        assert!(!branches[0].is_remote);
        assert_eq!(branches[0].upstream.as_deref(), Some("origin/dev"));
        assert!(branches[1].is_remote);
        assert!(!branches[2].is_current);
        assert!(!branches[2].is_remote);
    }

    #[test]
    fn discard_rename_preserves_recreated_source_and_index() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        git_ok(root, &["init"]).unwrap();
        fs::write(root.join("original"), "committed").unwrap();
        git_path_batch(root, &["add"], &["original".into()]).unwrap();
        git_ok(
            root,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "-c",
                "commit.gpgSign=false",
                "commit",
                "-m",
                "base",
            ],
        )
        .unwrap();
        git_ok(root, &["config", "status.renames", "true"]).unwrap();
        git_ok(root, &["mv", "original", "renamed"]).unwrap();
        fs::write(root.join("original"), "new work").unwrap();
        let before = git_ok(root, &["write-tree"]).unwrap();
        assert!(discard_paths(root, vec!["renamed".into()]).is_err());
        assert_eq!(git_ok(root, &["write-tree"]).unwrap(), before);
        assert_eq!(fs::read(root.join("original")).unwrap(), b"new work");
        assert_eq!(fs::read(root.join("renamed")).unwrap(), b"committed");

        fs::write(root.join("renamed"), "edited").unwrap();
        git_path_batch(
            root,
            &["reset", "-q", "HEAD"],
            &["original".into(), "renamed".into()],
        )
        .unwrap();
        git_path_batch(root, &["checkout"], &["original".into()]).unwrap();
        assert_eq!(fs::read(root.join("original")).unwrap(), b"committed");
        assert_eq!(fs::read(root.join("renamed")).unwrap(), b"edited");
    }

    #[test]
    fn discard_path_batch_accepts_spaces_and_literal_brackets() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        git_ok(root, &["init"]).unwrap();
        let paths = vec![String::from("with spaces"), String::from("[ab]")];
        for name in ["with spaces", "[ab]", "a"] {
            std::fs::write(root.join(name), "content").unwrap();
        }
        git_ok(root, &["add", "--", "."]).unwrap();
        git_path_batch(root, &["rm", "--cached", "-f"], &paths).unwrap();
        assert_eq!(
            run_git(root, &["ls-files", "-z"], None).unwrap().stdout,
            b"a\0"
        );
    }

    #[test]
    fn stages_only_the_selected_literal_path() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        git_ok(root, &["init"]).unwrap();
        for name in [" report.txt", "report.txt"] {
            std::fs::write(root.join(name), "content").unwrap();
        }
        let path = validate_rel_git_path(" report.txt").unwrap();
        git_ok(root, &["add", "--", &path]).unwrap();
        let staged = run_git(root, &["ls-files", "-z"], None).unwrap();
        assert_eq!(staged.stdout, b" report.txt\0");
    }

    #[test]
    fn lists_real_repo_branches_with_for_each_ref() {
        let dir = tempfile::tempdir().unwrap();
        let repo_root = dir.path();
        git_ok(repo_root, &["init", "-b", "main"]).unwrap();
        git_ok(
            repo_root,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "-c",
                "commit.gpgSign=false",
                "commit",
                "--allow-empty",
                "-m",
                "fixture",
            ],
        )
        .unwrap();
        git_ok(repo_root, &["branch", "dev"]).unwrap();
        let branches = list_branches_inner(repo_root).expect("list branches");
        let local_names: Vec<&str> = branches
            .iter()
            .filter(|b| !b.is_remote)
            .map(|b| b.name.as_str())
            .collect();
        assert!(local_names.contains(&"main"));
        assert!(local_names.contains(&"dev"));
        assert!(!branches
            .iter()
            .any(|b| b.name == "origin" || b.name.ends_with("/HEAD")));
    }

    #[test]
    fn validate_rel_git_path_rejects_newlines_and_windows_colons() {
        assert!(validate_rel_git_path("a\nb").is_err());
        assert!(validate_rel_git_path("a\rb").is_err());
        #[cfg(windows)]
        {
            assert!(validate_rel_git_path("file:stream").is_err());
            assert!(validate_rel_git_path("C:/Windows/win.ini").is_err());
        }
    }

    #[test]
    fn run_git_handles_large_stdin_without_deadlock() {
        let dir = tempfile::tempdir().unwrap();
        let payload = vec![b'a'; 256 * 1024];
        let out = run_git(dir.path(), &["hash-object", "--stdin"], Some(&payload)).unwrap();
        assert!(out.ok);
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim().len(), 40);
    }

    #[test]
    fn append_gitignore_entry_anchors_escapes_and_deduplicates() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();

        append_gitignore_entry(root, "foo.txt").unwrap();
        append_gitignore_entry(root, "foo.txt").unwrap();
        append_gitignore_entry(root, "dir/file [1].log").unwrap();
        append_gitignore_entry(root, "trailing ").unwrap();

        let content = fs::read_to_string(root.join(".gitignore")).unwrap();
        assert_eq!(content, "/foo.txt\n/dir/file \\[1\\].log\n/trailing\\ \n");
    }

    #[test]
    fn append_gitignore_entry_refuses_symlink() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let target = dir.path().join("outside.txt");
        fs::write(&target, "keep").unwrap();
        let link = root.join(".gitignore");

        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(&target, &link).is_ok();
        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_file(&target, &link).is_ok();

        if linked {
            assert!(append_gitignore_entry(root, "secret.env").is_err());
            assert_eq!(fs::read_to_string(&target).unwrap(), "keep");
        }
    }
}
