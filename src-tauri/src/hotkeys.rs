use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyStatus {
    pub action_id: String,
    pub shortcut: Option<String>,
    pub active: bool,
    pub error: Option<String>,
}

#[derive(Default)]
pub struct HotkeyRegistry {
    updating: Mutex<()>,
    entries: Mutex<HashMap<String, RegisteredEntry>>,
}

struct RegisteredEntry {
    shortcut: String,
    normalized: String,
    #[cfg(desktop)]
    parsed: Option<tauri_plugin_global_shortcut::Shortcut>,
    active: bool,
    error: Option<String>,
}

pub fn normalize_shortcut_key(raw: &str) -> String {
    let mut has_ctrl = false;
    let mut has_alt = false;
    let mut has_shift = false;
    let mut keys = Vec::new();

    for part in raw.split('+') {
        let trimmed = part.trim().to_ascii_lowercase();
        if trimmed.is_empty() {
            continue;
        }
        match trimmed.as_str() {
            "ctrl" | "control" | "cmd" | "command" | "super" | "cmdorctrl" | "commandorcontrol" => {
                has_ctrl = true;
            }
            "option" | "alt" => has_alt = true,
            "shift" => has_shift = true,
            other => keys.push(other.to_string()),
        }
    }

    let mut out = Vec::with_capacity(3 + keys.len());
    if has_ctrl {
        out.push("cmdorctrl".to_string());
    }
    if has_alt {
        out.push("alt".to_string());
    }
    if has_shift {
        out.push("shift".to_string());
    }
    keys.sort();
    out.extend(keys);
    out.join("+")
}

impl HotkeyRegistry {
    pub fn status(&self, action_id: &str) -> HotkeyStatus {
        let guard = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        match guard.get(action_id) {
            Some(entry) => HotkeyStatus {
                action_id: action_id.to_string(),
                shortcut: if entry.shortcut.is_empty() {
                    None
                } else {
                    Some(entry.shortcut.clone())
                },
                active: entry.active,
                error: entry.error.clone(),
            },
            None => HotkeyStatus {
                action_id: action_id.to_string(),
                shortcut: None,
                active: false,
                error: None,
            },
        }
    }

    pub fn active_shortcut_and_error(&self, action_id: &str) -> (Option<String>, Option<String>) {
        let st = self.status(action_id);
        let active = if st.active { st.shortcut } else { None };
        (active, st.error)
    }

    pub fn find_conflict(&self, action_id: &str, shortcut_str: &str) -> Option<String> {
        let norm = normalize_shortcut_key(shortcut_str);
        if norm.is_empty() {
            return None;
        }
        let guard = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        for (other_id, entry) in guard.iter() {
            if other_id != action_id && entry.active && entry.normalized == norm {
                return Some(other_id.clone());
            }
        }
        None
    }

    pub fn statuses_for(&self, action_ids: &[&str]) -> Vec<HotkeyStatus> {
        action_ids.iter().map(|id| self.status(id)).collect()
    }
}

pub fn action_display_name(action_id: &str) -> &str {
    match action_id {
        "scratchpad" => "Global Scratchpad",
        "screenshot.region" => "Screenshot: Region",
        "screenshot.lastRegion" => "Screenshot: Last Region",
        other => other,
    }
}

#[cfg(desktop)]
pub fn unregister_action(app: &AppHandle, action_id: &str) {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;

    let registry = app.state::<HotkeyRegistry>();
    let previous = {
        let mut guard = registry.entries.lock().unwrap_or_else(|e| e.into_inner());
        guard.remove(action_id).and_then(|entry| entry.parsed)
    };
    if let Some(parsed) = previous {
        let _ = app.global_shortcut().unregister(parsed);
    }
}

#[cfg(desktop)]
pub fn register_action<F>(
    app: &AppHandle,
    action_id: &str,
    shortcut_str: &str,
    callback: F,
) -> Result<String, String>
where
    F: Fn(&AppHandle) + Send + Sync + 'static,
{
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

    let registry = app.state::<HotkeyRegistry>();
    let manager = app.global_shortcut();

    let _updating = registry
        .updating
        .try_lock()
        .map_err(|_| "Another shortcut is being configured.")?;
    let trimmed = shortcut_str.trim();
    let previous = registry
        .entries
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(action_id)
        .and_then(|entry| entry.parsed);
    if trimmed.is_empty() {
        if let Some(old) = previous {
            manager.unregister(old).map_err(|e| e.to_string())?;
        }
        registry
            .entries
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(action_id);
        return Ok(String::new());
    }

    let norm = normalize_shortcut_key(trimmed);
    if let Some(conflict_id) = registry.find_conflict(action_id, trimmed) {
        let msg = format!(
            "Shortcut '{}' is already used by {}.",
            trimmed,
            action_display_name(&conflict_id)
        );
        if previous.is_some() {
            return Err(msg);
        }
        let mut guard = registry.entries.lock().unwrap_or_else(|e| e.into_inner());
        guard.insert(
            action_id.to_string(),
            RegisteredEntry {
                shortcut: trimmed.to_string(),
                normalized: norm,
                parsed: None,
                active: false,
                error: Some(msg.clone()),
            },
        );
        return Err(msg);
    }

    let parsed: Shortcut = match trimmed.parse() {
        Ok(sc) => sc,
        Err(e) => {
            let msg = format!("Invalid shortcut '{}': {}", trimmed, e);
            if previous.is_some() {
                return Err(msg);
            }
            let mut guard = registry.entries.lock().unwrap_or_else(|e| e.into_inner());
            guard.insert(
                action_id.to_string(),
                RegisteredEntry {
                    shortcut: trimmed.to_string(),
                    normalized: norm,
                    parsed: None,
                    active: false,
                    error: Some(msg.clone()),
                },
            );
            return Err(msg);
        }
    };

    if previous == Some(parsed) {
        return Ok(trimmed.to_string());
    }
    let app_handle = app.clone();
    match manager.on_shortcut(parsed, move |_app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            callback(&app_handle);
        }
    }) {
        Ok(()) => {
            if let Some(old) = previous {
                if let Err(error) = manager.unregister(old) {
                    let _ = manager.unregister(parsed);
                    return Err(error.to_string());
                }
            }
            let mut guard = registry.entries.lock().unwrap_or_else(|e| e.into_inner());
            guard.insert(
                action_id.to_string(),
                RegisteredEntry {
                    shortcut: trimmed.to_string(),
                    normalized: norm,
                    parsed: Some(parsed),
                    active: true,
                    error: None,
                },
            );
            Ok(trimmed.to_string())
        }
        Err(err) => {
            let msg = format!("Could not register global hotkey '{}': {}", trimmed, err);
            if previous.is_some() {
                return Err(msg);
            }
            let mut guard = registry.entries.lock().unwrap_or_else(|e| e.into_inner());
            guard.insert(
                action_id.to_string(),
                RegisteredEntry {
                    shortcut: trimmed.to_string(),
                    normalized: norm,
                    parsed: None,
                    active: false,
                    error: Some(msg.clone()),
                },
            );
            Err(msg)
        }
    }
}

#[cfg(not(desktop))]
pub fn unregister_action(_app: &AppHandle, _action_id: &str) {}

#[cfg(not(desktop))]
pub fn register_action<F>(
    _app: &AppHandle,
    _action_id: &str,
    shortcut_str: &str,
    _callback: F,
) -> Result<String, String>
where
    F: Fn(&AppHandle) + Send + Sync + 'static,
{
    Ok(shortcut_str.trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_shortcut_aliases() {
        assert_eq!(
            normalize_shortcut_key("Ctrl+Alt+S"),
            normalize_shortcut_key("CmdOrCtrl + Option + s")
        );
        assert_eq!(
            normalize_shortcut_key("Alt+Ctrl+S"),
            normalize_shortcut_key("Ctrl+Alt+S")
        );
        assert_eq!(
            normalize_shortcut_key("Shift+Option+Control+S"),
            "cmdorctrl+alt+shift+s"
        );
        assert_eq!(
            normalize_shortcut_key("Control+Shift+Space"),
            "cmdorctrl+shift+space"
        );
    }

    #[test]
    fn detects_conflicts_only_with_other_active_actions() {
        let reg = HotkeyRegistry::default();
        {
            let mut guard = reg.entries.lock().unwrap();
            guard.insert(
                "scratchpad".to_string(),
                RegisteredEntry {
                    shortcut: "CmdOrCtrl+Shift+Space".to_string(),
                    normalized: normalize_shortcut_key("CmdOrCtrl+Shift+Space"),
                    #[cfg(desktop)]
                    parsed: None,
                    active: true,
                    error: None,
                },
            );
            guard.insert(
                "screenshot.lastRegion".to_string(),
                RegisteredEntry {
                    shortcut: "CmdOrCtrl+Alt+W".to_string(),
                    normalized: normalize_shortcut_key("CmdOrCtrl+Alt+W"),
                    #[cfg(desktop)]
                    parsed: None,
                    active: false,
                    error: Some("failed".to_string()),
                },
            );
        }
        assert_eq!(
            reg.find_conflict("screenshot.region", "Shift+Ctrl+Space"),
            Some("scratchpad".to_string())
        );
        assert_eq!(reg.find_conflict("scratchpad", "Ctrl+Shift+Space"), None);
        assert_eq!(reg.find_conflict("screenshot.region", "Ctrl+Alt+W"), None);
    }
}
