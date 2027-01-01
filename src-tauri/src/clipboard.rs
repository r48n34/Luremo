use crate::models::ClipboardEntry;
use chrono::Utc;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::State;

const MAX_HISTORY_ITEMS: usize = 100;
const MAX_ITEM_BYTES: usize = 64 * 1024;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum SecretMode {
    Skip,
    Mask,
}

impl SecretMode {
    fn from_str(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "mask" => Self::Mask,
            _ => Self::Skip,
        }
    }
}

struct Inner {
    entries: VecDeque<ClipboardEntry>,
    last_written: Option<String>,
    last_seen: Option<String>,
    secret_mode: SecretMode,
}

#[derive(Clone)]
pub struct ClipboardState {
    inner: Arc<Mutex<Inner>>,
    paused: Arc<AtomicBool>,
    skip_on_resume: Arc<AtomicBool>,
    stop: Arc<AtomicBool>,
}

impl Default for ClipboardState {
    fn default() -> Self {
        Self {
            inner: Arc::new(Mutex::new(Inner {
                entries: VecDeque::new(),
                last_written: None,
                last_seen: None,
                secret_mode: SecretMode::Skip,
            })),
            paused: Arc::new(AtomicBool::new(false)),
            skip_on_resume: Arc::new(AtomicBool::new(false)),
            stop: Arc::new(AtomicBool::new(false)),
        }
    }
}

impl ClipboardState {
    pub fn stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
    }

    pub fn push_text(&self, raw: &str) {
        if raw.is_empty() || raw.trim().is_empty() {
            return;
        }
        let truncated = truncate_utf8(raw, MAX_ITEM_BYTES);
        let char_count = truncated.chars().count();
        let is_secret = is_likely_secret(truncated);

        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if self.paused.load(Ordering::SeqCst) {
            return;
        }
        if self.skip_on_resume.swap(false, Ordering::SeqCst) {
            guard.last_seen = Some(truncated.to_owned());
            return;
        }
        if guard.last_seen.as_deref() == Some(truncated) {
            return;
        }
        if guard.last_written.as_deref() == Some(truncated) {
            guard.last_written = None;
            guard.last_seen = Some(truncated.to_string());
            return;
        }
        guard.last_seen = Some(truncated.to_string());
        if is_secret && guard.secret_mode == SecretMode::Skip {
            return;
        }

        let (stored_text, redacted) = if is_secret {
            ("[redacted sensitive clipboard item]".to_string(), true)
        } else {
            (truncated.to_string(), false)
        };

        let now = Utc::now().to_rfc3339();
        if let Some(pos) = guard
            .entries
            .iter()
            .position(|e| e.text == stored_text && !redacted)
        {
            if let Some(mut existing) = guard.entries.remove(pos) {
                existing.created_at = now;
                guard.entries.push_front(existing);
            }
            return;
        }

        let preview = make_preview(&stored_text);
        guard.entries.push_front(ClipboardEntry {
            id: uuid::Uuid::new_v4().to_string(),
            text: stored_text,
            preview,
            created_at: now,
            pinned: false,
            redacted,
            char_count,
        });

        while guard.entries.len() > MAX_HISTORY_ITEMS {
            if let Some(idx) = guard.entries.iter().rposition(|e| !e.pinned) {
                guard.entries.remove(idx);
            } else {
                guard.entries.pop_back();
            }
        }
    }

    pub fn start_watcher(&self) {
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let state = self.clone();
            std::thread::spawn(move || {
                #[cfg(windows)]
                let mut last_seq = windows_clipboard_seq();
                while !state.stop.load(Ordering::SeqCst) {
                    let interval = if cfg!(windows) { 700 } else { 1000 };
                    std::thread::sleep(Duration::from_millis(interval));
                    if state.stop.load(Ordering::SeqCst) {
                        break;
                    }
                    if state.paused.load(Ordering::SeqCst) {
                        continue;
                    }
                    #[cfg(windows)]
                    {
                        let seq = windows_clipboard_seq();
                        if state.skip_on_resume.swap(false, Ordering::SeqCst) {
                            last_seq = seq;
                            continue;
                        }
                        if seq == last_seq {
                            continue;
                        }
                        last_seq = seq;
                    }
                    if let Ok(mut cb) = arboard::Clipboard::new() {
                        if let Ok(text) = cb.get_text() {
                            state.push_text(&text);
                        }
                    }
                }
            });
        }
    }
}

#[cfg(windows)]
fn windows_clipboard_seq() -> u32 {
    unsafe extern "system" {
        fn GetClipboardSequenceNumber() -> u32;
    }
    unsafe { GetClipboardSequenceNumber() }
}

fn truncate_utf8(s: &str, max_bytes: usize) -> &str {
    if s.len() <= max_bytes {
        return s;
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}

fn make_preview(s: &str) -> String {
    let single = s.replace(['\r', '\n', '\t'], " ");
    let compact = single.split_whitespace().collect::<Vec<_>>().join(" ");
    let chars: Vec<char> = compact.chars().collect();
    if chars.len() > 140 {
        format!("{}…", chars[..140].iter().collect::<String>())
    } else {
        compact
    }
}

pub fn is_likely_secret(raw: &str) -> bool {
    let s = raw.trim();
    if s.contains("-----BEGIN ") && s.contains("PRIVATE KEY-----") {
        return true;
    }
    let prefixes = [
        "sk-",
        "ghp_",
        "gho_",
        "ghs_",
        "ghu_",
        "github_pat_",
        "glpat-",
        "npm_",
        "xai-",
        "gsk_",
        "hf_",
        "AKIA",
        "ASIA",
        "xoxb-",
        "xoxp-",
        "xoxa-",
        "xoxr-",
        "xoxs-",
        "AIza",
    ];
    for word in s.split(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '=' | ':' | ',')) {
        if let Some(p) = prefixes.iter().find(|p| word.starts_with(**p)) {
            if word.len() >= p.len() + 14 {
                return true;
            }
        }
    }
    if let Some(pos) = s.to_ascii_lowercase().find("bearer ") {
        let token = s[pos + 7..].split_whitespace().next().unwrap_or("");
        if token.len() >= 20 {
            return true;
        }
    }
    false
}

#[tauri::command]
pub fn get_clipboard_history(
    window: tauri::WebviewWindow,
    state: State<'_, ClipboardState>,
) -> Result<Vec<ClipboardEntry>, String> {
    crate::require_main_or_scratchpad_window(&window)?;
    let guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    Ok(guard.entries.iter().cloned().collect())
}

#[tauri::command]
pub fn get_clipboard_paused(
    window: tauri::WebviewWindow,
    state: State<'_, ClipboardState>,
) -> Result<bool, String> {
    crate::require_main_or_scratchpad_window(&window)?;
    Ok(state.paused.load(Ordering::SeqCst))
}

#[tauri::command]
pub fn set_clipboard_paused(
    window: tauri::WebviewWindow,
    state: State<'_, ClipboardState>,
    paused: bool,
) -> Result<bool, String> {
    crate::require_main_or_scratchpad_window(&window)?;
    let _guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    if paused {
        state.skip_on_resume.store(true, Ordering::SeqCst);
    }
    state.paused.store(paused, Ordering::SeqCst);
    Ok(paused)
}

#[tauri::command]
pub fn set_clipboard_secret_mode(
    window: tauri::WebviewWindow,
    state: State<'_, ClipboardState>,
    mode: String,
) -> Result<String, String> {
    crate::require_main_window(&window)?;
    let parsed = SecretMode::from_str(&mode);
    let mut guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    guard.secret_mode = parsed;
    Ok(match parsed {
        SecretMode::Skip => "skip".to_string(),
        SecretMode::Mask => "mask".to_string(),
    })
}

#[tauri::command]
pub fn pin_clipboard_entry(
    window: tauri::WebviewWindow,
    state: State<'_, ClipboardState>,
    id: String,
    pinned: bool,
) -> Result<(), String> {
    crate::require_main_or_scratchpad_window(&window)?;
    let mut guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(item) = guard.entries.iter_mut().find(|e| e.id == id) {
        item.pinned = pinned;
    }
    Ok(())
}

#[tauri::command]
pub fn delete_clipboard_entry(
    window: tauri::WebviewWindow,
    state: State<'_, ClipboardState>,
    id: String,
) -> Result<(), String> {
    crate::require_main_or_scratchpad_window(&window)?;
    let mut guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(pos) = guard.entries.iter().position(|e| e.id == id) {
        if let Some(removed) = guard.entries.remove(pos) {
            if guard.last_seen.as_deref() == Some(removed.text.as_str()) {
                guard.last_seen = None;
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub fn clear_clipboard_history(
    window: tauri::WebviewWindow,
    state: State<'_, ClipboardState>,
    keep_pinned: bool,
) -> Result<(), String> {
    crate::require_main_or_scratchpad_window(&window)?;
    let mut guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    if keep_pinned {
        guard.entries.retain(|e| e.pinned);
    } else {
        guard.entries.clear();
    }
    guard.last_seen = None;
    Ok(())
}

#[tauri::command]
pub fn copy_clipboard_entry(
    window: tauri::WebviewWindow,
    state: State<'_, ClipboardState>,
    id: String,
) -> Result<(), String> {
    crate::require_main_or_scratchpad_window(&window)?;
    let text = {
        let mut guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
        let Some(entry) = guard.entries.iter().find(|e| e.id == id) else {
            return Err("Clipboard entry not found.".to_string());
        };
        if entry.redacted {
            return Err("Sensitive redacted entry cannot be copied back.".to_string());
        }
        let cloned = entry.text.clone();
        guard.last_written = Some(cloned.clone());
        cloned
    };
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let mut cb = arboard::Clipboard::new().map_err(|e| format!("Clipboard error: {}", e))?;
        cb.set_text(text)
            .map_err(|e| format!("Failed writing clipboard: {}", e))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skips_paused_text_and_deduplicates_long_entries() {
        let state = ClipboardState::default();
        state.paused.store(true, Ordering::SeqCst);
        state.skip_on_resume.store(true, Ordering::SeqCst);
        state.push_text("private");
        state.paused.store(false, Ordering::SeqCst);
        state.push_text("private");
        state.push_text("private");
        assert!(state.inner.lock().unwrap().entries.is_empty());
        let long = "word ".repeat(MAX_ITEM_BYTES);
        state.push_text(&long);
        let id = state.inner.lock().unwrap().entries[0].id.clone();
        state.push_text(&long);
        let guard = state.inner.lock().unwrap();
        assert_eq!(guard.entries.len(), 1);
        assert_eq!(guard.entries[0].id, id);
        assert!(guard.entries[0].text.len() <= MAX_ITEM_BYTES);
    }

    #[test]
    fn detects_common_secrets() {
        assert!(is_likely_secret("ghp_123456789012345678901234"));
        assert!(is_likely_secret("sk-proj-abcdefghijklmnopqrstuvwxyz"));
        assert!(is_likely_secret("glpat-1234567890abcdef1234"));
        assert!(is_likely_secret("npm_1234567890abcdef1234"));
        assert!(is_likely_secret("AKIAIOSFODNN7EXAMPLE"));
        assert!(is_likely_secret(
            "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"
        ));
        assert!(is_likely_secret("-----BEGIN RSA PRIVATE KEY-----\nabc"));
        assert!(!is_likely_secret("bun test tests"));
        assert!(!is_likely_secret("https://localhost:5173/dashboard"));
    }

    #[test]
    fn re_copy_after_clear_is_not_blocked_by_last_seen() {
        let state = ClipboardState::default();
        state.push_text("hello world");
        assert_eq!(state.inner.lock().unwrap().entries.len(), 1);
        {
            let mut guard = state.inner.lock().unwrap();
            guard.entries.clear();
            guard.last_seen = None;
        }
        state.push_text("hello world");
        assert_eq!(state.inner.lock().unwrap().entries.len(), 1);
    }

    #[test]
    fn deduplicates_caps_and_skips_secrets() {
        let state = ClipboardState::default();
        state.push_text("first");
        state.push_text("ghp_123456789012345678901234");
        state.push_text("second");
        state.push_text("first");

        let guard = state.inner.lock().unwrap();
        assert_eq!(guard.entries.len(), 2);
        assert_eq!(guard.entries[0].text, "first");
        assert_eq!(guard.entries[1].text, "second");
        drop(guard);

        // Pin item and exceed ring cap
        let pin_id = state.inner.lock().unwrap().entries[1].id.clone();
        state.inner.lock().unwrap().entries[1].pinned = true;
        for i in 0..120 {
            state.push_text(&format!("item-{i}"));
        }
        let guard = state.inner.lock().unwrap();
        assert_eq!(guard.entries.len(), MAX_HISTORY_ITEMS);
        assert!(guard.entries.iter().any(|e| e.id == pin_id && e.pinned));
    }

    #[test]
    fn mask_mode_stores_redacted_placeholder() {
        let state = ClipboardState::default();
        state.inner.lock().unwrap().secret_mode = SecretMode::Mask;
        state.push_text("sk-123456789012345678901234");
        let guard = state.inner.lock().unwrap();
        assert_eq!(guard.entries.len(), 1);
        assert!(guard.entries[0].redacted);
        assert!(!guard.entries[0].text.contains("sk-"));
    }
}
