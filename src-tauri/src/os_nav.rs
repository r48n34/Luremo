use crate::models::{FolderBookmark, FolderBookmarkStatus, OsKind};
use std::path::Path;
use std::process::Command;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn open_folder_in_explorer(path: &str) -> Result<(), String> {
    let target = validate_existing_path(path)?;

    #[cfg(target_os = "windows")]
    {
        Command::new("explorer.exe")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Failed to open Windows Explorer: {}", e))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {}", e))?;
        return Ok(());
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {}", e))?;
        Ok(())
    }
}

pub fn reveal_in_explorer(path: &str) -> Result<(), String> {
    let target = validate_existing_path(path)?;

    #[cfg(target_os = "windows")]
    {
        Command::new("explorer.exe")
            .arg(format!("/select,{}", target))
            .spawn()
            .map_err(|e| format!("Failed to reveal item in Explorer: {}", e))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg("-R")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Failed to reveal item in Finder: {}", e))?;
        return Ok(());
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        let parent = Path::new(&target)
            .parent()
            .unwrap_or_else(|| Path::new(&target));
        Command::new("xdg-open")
            .arg(parent)
            .spawn()
            .map_err(|e| format!("Failed to reveal item: {}", e))?;
        Ok(())
    }
}

pub fn open_folder_in_terminal(path: &str) -> Result<(), String> {
    let target = validate_existing_path(path)?;

    #[cfg(target_os = "windows")]
    {
        // Prefer modern Windows Terminal if installed; gracefully fall back to PowerShell
        if Command::new("wt.exe")
            .args(["-d", &target])
            .spawn()
            .is_ok()
        {
            return Ok(());
        }

        let escaped = target.replace('\'', "''");
        Command::new("powershell.exe")
            .args([
                "-NoExit",
                "-Command",
                &format!("Set-Location -LiteralPath '{}'", escaped),
            ])
            .spawn()
            .map_err(|e| format!("Failed to open terminal: {}", e))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-a", "Terminal", &target])
            .spawn()
            .map_err(|e| format!("Failed to open Terminal: {}", e))?;
        return Ok(());
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        Command::new("x-terminal-emulator")
            .current_dir(&target)
            .spawn()
            .map_err(|e| format!("Failed to open terminal: {}", e))?;
        Ok(())
    }
}

pub fn open_folder_in_editor(path: &str, editor_cmd: &str) -> Result<(), String> {
    let target = validate_existing_path(path)?;
    let cmd = editor_cmd.trim();
    if cmd.is_empty() {
        return Err("No editor command configured in Settings.".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        // Use cmd /C with CREATE_NO_WINDOW so .cmd shims (e.g. code.cmd, cursor.cmd) resolve seamlessly
        Command::new("cmd.exe")
            .args(["/C", cmd, &target])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to launch '{}': {}", cmd, e))?;
        return Ok(());
    }

    #[cfg(not(target_os = "windows"))]
    {
        Command::new(cmd)
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Failed to launch '{}': {}", cmd, e))?;
        Ok(())
    }
}

pub fn check_bookmark_paths(bookmarks: &[FolderBookmark]) -> Vec<FolderBookmarkStatus> {
    let os = OsKind::current();
    bookmarks
        .iter()
        .map(|b| {
            let resolved = b.paths.resolve_for(os).map(|s| s.to_string());
            let exists = resolved
                .as_deref()
                .map(|p| Path::new(p).exists())
                .unwrap_or(false);
            FolderBookmarkStatus {
                id: b.id.clone(),
                resolved_path: resolved,
                exists,
            }
        })
        .collect()
}

fn validate_existing_path(path: &str) -> Result<String, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Folder path is empty for this OS. Click Edit to assign a local path.".to_string());
    }
    let p = Path::new(trimmed);
    if !p.exists() {
        return Err(format!("Path does not exist on this machine: {}", trimmed));
    }
    Ok(trimmed.to_string())
}
