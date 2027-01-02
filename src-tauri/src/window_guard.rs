use crate::{
    editor, editor_window_label, pill, project_fs, resolve_editor_root, scratchpad,
    screen_recorder, screenshot,
};
use tauri::Manager;

pub(crate) fn require_main_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Command is only permitted from the main window.".to_string())
    }
}

pub(crate) fn require_main_or_note_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    let label = window.label();
    if label == "main" || label.starts_with("note-") {
        Ok(())
    } else {
        Err("Command is not permitted from this window.".to_string())
    }
}

pub(crate) fn require_main_or_pill_panel(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == pill::panel::LABEL {
        return Ok(());
    }
    require_main_window(window)
}

pub(crate) fn require_main_or_pill_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    let label = window.label();
    if label == "main" || label == pill::PILL_LABEL {
        Ok(())
    } else {
        Err("Command is not permitted from this window.".to_string())
    }
}

pub(crate) fn require_pill_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == pill::PILL_LABEL {
        Ok(())
    } else {
        Err("Command is only permitted from the desktop pill window.".to_string())
    }
}

pub(crate) fn require_main_or_scratchpad_window(
    window: &tauri::WebviewWindow,
) -> Result<(), String> {
    let label = window.label();
    if label == "main" || label == scratchpad::SCRATCHPAD_LABEL {
        Ok(())
    } else {
        Err("Command is not permitted from this window.".to_string())
    }
}

pub(crate) fn require_main_or_editor_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    let label = window.label();
    if label == "main" || label.starts_with("editor-") || label.starts_with("git-") {
        Ok(())
    } else {
        Err("Command is not permitted from this window.".to_string())
    }
}

pub(crate) fn require_project_root_access(
    window: &tauri::WebviewWindow,
    root: &str,
) -> Result<(), String> {
    require_main_or_editor_window(window)?;
    if window.label().starts_with("editor-") {
        let (display_root, _) = resolve_editor_root(root)?;
        if window.label() != editor_window_label(&display_root) {
            return Err(
                "Command is restricted to this editor window's workspace root.".to_string(),
            );
        }
    }
    Ok(())
}

pub(crate) fn require_media_preview_access(
    window: &tauri::WebviewWindow,
    root: &str,
    rel_path: &str,
) -> Result<(), String> {
    require_main_or_editor_window(window)?;
    if require_project_root_access(window, root).is_ok() {
        return Ok(());
    }
    if window.label().starts_with("editor-") {
        let (_root_canon, target, _) = project_fs::resolve_contained_path(root, rel_path)?;
        if window
            .state::<editor::Editors>()
            .is_file_granted(window.label(), &target)
        {
            return Ok(());
        }
    }
    Err("Command is restricted to this editor window's workspace root.".to_string())
}

pub(crate) fn require_main_or_screenshot_aux_window(
    window: &tauri::WebviewWindow,
) -> Result<(), String> {
    let label = window.label();
    if label == "main"
        || label == screenshot::toast::TOAST_LABEL
        || label == screen_recorder::RECORDER_LABEL
        || label.starts_with(screenshot::pin::PIN_WINDOW_PREFIX)
    {
        Ok(())
    } else {
        Err("Command is not permitted from this window.".to_string())
    }
}

pub(crate) fn require_any_known_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    let label = window.label();
    if label == "main"
        || label == pill::PILL_LABEL
        || label == pill::panel::LABEL
        || label == scratchpad::SCRATCHPAD_LABEL
        || label == screenshot::toast::TOAST_LABEL
        || label == screen_recorder::RECORDER_LABEL
        || label.starts_with(screenshot::pin::PIN_WINDOW_PREFIX)
        || label.starts_with("note-")
        || label.starts_with("editor-")
        || label.starts_with("git-")
    {
        Ok(())
    } else {
        Err("Command is not permitted from this window.".to_string())
    }
}
