use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DetectedIde {
    pub name: String,
    pub command: String,
}

pub fn open_folder_in_explorer(path: &str) -> Result<(), String> {
    let target = validate_existing_path(path)?;

    #[cfg(target_os = "windows")]
    {
        Command::new("explorer.exe")
            .arg(&target)
            .spawn()
            .map(crate::proc_util::reap)
            .map_err(|e| format!("Failed to open Windows Explorer: {}", e))?;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&target)
            .spawn()
            .map(crate::proc_util::reap)
            .map_err(|e| format!("Failed to open Finder: {}", e))?;
        return Ok(());
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&target)
            .spawn()
            .map(crate::proc_util::reap)
            .map_err(|e| format!("Failed to open file manager: {}", e))?;
        Ok(())
    }
}

pub fn open_external_terminal(path: &str, shell: Option<&str>) -> Result<(), String> {
    let target = validate_existing_path(path)?;
    if !Path::new(&target).is_dir() {
        return Err(format!("Path is not a directory: {}", target));
    }

    let requested = shell
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_default();

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;

        // Skip wt.exe when the directory path contains ';', since Windows Terminal
        // re-parses semicolons as subcommand separators even within a single argv entry.
        if !target.contains(';') {
            if let Some(wt) = resolve_command_path("wt.exe") {
                let mut cmd = crate::proc_util::hidden(wt);
                cmd.arg("-w").arg("new").arg("-d").arg(&target);
                match requested.as_str() {
                    "cmd" => {
                        cmd.arg("cmd.exe");
                    }
                    "pwsh" => {
                        cmd.arg("pwsh.exe");
                    }
                    "powershell" => {
                        cmd.arg("powershell.exe");
                    }
                    _ => {}
                }
                if cmd.spawn().map(crate::proc_util::reap).is_ok() {
                    return Ok(());
                }
            }
        }

        let (exe, args): (&str, &[&str]) = match requested.as_str() {
            "cmd" => ("cmd.exe", &[]),
            "pwsh" if resolve_command_path("pwsh.exe").is_some() => ("pwsh.exe", &["-NoExit"]),
            _ => ("powershell.exe", &["-NoExit"]),
        };
        Command::new(exe)
            .args(args)
            .current_dir(&target)
            .creation_flags(CREATE_NEW_CONSOLE)
            .spawn()
            .map(crate::proc_util::reap)
            .map_err(|e| format!("Failed to open external terminal ({}): {}", exe, e))?;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        let _ = requested;
        Command::new("open")
            .arg("-a")
            .arg("Terminal")
            .arg(&target)
            .spawn()
            .map(crate::proc_util::reap)
            .map_err(|e| format!("Failed to open Terminal: {}", e))?;
        return Ok(());
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        let _ = requested;
        let candidates: &[(&str, &[&str])] = &[
            ("x-terminal-emulator", &[]),
            ("gnome-terminal", &[]),
            ("konsole", &[]),
            ("alacritty", &[]),
            ("kitty", &[]),
            ("xterm", &[]),
        ];
        for (term, base_args) in candidates {
            if let Some(bin) = resolve_command_path(term) {
                let mut cmd = Command::new(bin);
                cmd.args(*base_args).current_dir(&target);
                if cmd.spawn().map(crate::proc_util::reap).is_ok() {
                    return Ok(());
                }
            }
        }
        Err("No supported terminal emulator found on PATH.".to_string())
    }
}

pub fn reveal_in_explorer(path: &str) -> Result<(), String> {
    let target = validate_existing_path(path)?;

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        if target.contains(['"', ',', '\r', '\n']) {
            return Err("Path contains characters unsupported by Explorer /select.".to_string());
        }
        Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{}\"", target))
            .spawn()
            .map(crate::proc_util::reap)
            .map_err(|e| format!("Failed to reveal item in Explorer: {}", e))?;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg("-R")
            .arg(&target)
            .spawn()
            .map(crate::proc_util::reap)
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
            .map(crate::proc_util::reap)
            .map_err(|e| format!("Failed to reveal item: {}", e))?;
        Ok(())
    }
}

pub fn open_folder_in_ide(folder: &str, command: &str, args: Option<&str>) -> Result<(), String> {
    let target = validate_existing_path(folder)?;
    if !Path::new(&target).is_dir() {
        return Err(format!("Path is not a directory: {}", target));
    }

    launch_ide(target, command, args)
}

fn project_file_target(root: &str, rel_path: &str) -> Result<String, String> {
    let (_, target, _) = crate::project_fs::resolve_contained_path(root, rel_path)?;
    if !target.is_file() {
        return Err("Target path is not a file.".to_string());
    }
    Ok(crate::project_fs::strip_windows_extended_prefix(&target))
}

pub fn open_project_file_in_ide(
    root: &str,
    rel_path: &str,
    command: &str,
    args: Option<&str>,
) -> Result<(), String> {
    launch_ide(project_file_target(root, rel_path)?, command, args)
}

fn launch_ide(target: String, command: &str, args: Option<&str>) -> Result<(), String> {
    let cleaned_cmd = strip_outer_quotes(command.trim());
    if cleaned_cmd.is_empty() {
        return Err("IDE command or executable path is empty.".to_string());
    }
    if crate::app_icons::is_unc_or_device_path(cleaned_cmd) {
        return Err("Network/UNC IDE executable paths are not allowed.".to_string());
    }
    if is_disallowed_ide_command(cleaned_cmd) {
        return Err(format!(
            "Refusing to launch shell or scripting host '{}' as an IDE.",
            cleaned_cmd
        ));
    }

    let parsed_args = args.map(split_args).unwrap_or_default();
    let resolved = resolve_command_path(cleaned_cmd).unwrap_or_else(|| PathBuf::from(cleaned_cmd));

    #[cfg(target_os = "macos")]
    {
        if cleaned_cmd.to_ascii_lowercase().ends_with(".app") {
            let mut cmd = Command::new("open");
            cmd.arg("-a").arg(cleaned_cmd).arg(&target);
            if !parsed_args.is_empty() {
                cmd.arg("--args").args(&parsed_args);
            }
            cmd.spawn()
                .map(crate::proc_util::reap)
                .map_err(|e| format!("Failed to open IDE '{}': {}", cleaned_cmd, e))?;
            return Ok(());
        }
    }

    let mut cmd = crate::proc_util::hidden(&resolved);
    cmd.args(&parsed_args).arg(&target);

    cmd.spawn().map(crate::proc_util::reap).map_err(|e| {
        format!(
            "Failed to launch IDE '{}'. Check the path or command in Settings → Workspace & OS: {}",
            cleaned_cmd, e
        )
    })?;
    Ok(())
}

pub fn detect_installed_ides() -> Vec<DetectedIde> {
    let mut found = Vec::new();
    let mut seen_names = HashSet::new();

    let mut push = |name: &str, command: PathBuf| {
        let key = name.to_ascii_lowercase();
        if seen_names.insert(key) {
            found.push(DetectedIde {
                name: name.to_string(),
                command: command.to_string_lossy().to_string(),
            });
        }
    };

    #[cfg(target_os = "windows")]
    {
        let local_app = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
        let program_files = std::env::var_os("ProgramFiles").map(PathBuf::from);
        let program_files_x86 = std::env::var_os("ProgramFiles(x86)").map(PathBuf::from);

        let candidates: Vec<(&str, Vec<PathBuf>, &[&str])> = vec![
            (
                "VS Code",
                [
                    local_app
                        .as_ref()
                        .map(|p| p.join(r"Programs\Microsoft VS Code\Code.exe")),
                    program_files
                        .as_ref()
                        .map(|p| p.join(r"Microsoft VS Code\Code.exe")),
                ]
                .into_iter()
                .flatten()
                .collect(),
                &["code"],
            ),
            (
                "VS Code Insiders",
                [
                    local_app.as_ref().map(|p| {
                        p.join(r"Programs\Microsoft VS Code Insiders\Code - Insiders.exe")
                    }),
                    program_files
                        .as_ref()
                        .map(|p| p.join(r"Microsoft VS Code Insiders\Code - Insiders.exe")),
                ]
                .into_iter()
                .flatten()
                .collect(),
                &["code-insiders"],
            ),
            (
                "Cursor",
                [
                    local_app
                        .as_ref()
                        .map(|p| p.join(r"Programs\cursor\Cursor.exe")),
                    program_files.as_ref().map(|p| p.join(r"Cursor\Cursor.exe")),
                ]
                .into_iter()
                .flatten()
                .collect(),
                &["cursor"],
            ),
            (
                "Windsurf",
                [
                    local_app
                        .as_ref()
                        .map(|p| p.join(r"Programs\Windsurf\Windsurf.exe")),
                    program_files
                        .as_ref()
                        .map(|p| p.join(r"Windsurf\Windsurf.exe")),
                ]
                .into_iter()
                .flatten()
                .collect(),
                &["windsurf"],
            ),
            (
                "Antigravity",
                [
                    local_app
                        .as_ref()
                        .map(|p| p.join(r"Programs\Antigravity\Antigravity.exe")),
                    program_files
                        .as_ref()
                        .map(|p| p.join(r"Antigravity\Antigravity.exe")),
                ]
                .into_iter()
                .flatten()
                .collect(),
                &["antigravity", "agy"],
            ),
            (
                "Zed",
                [
                    local_app.as_ref().map(|p| p.join(r"Programs\Zed\Zed.exe")),
                    program_files.as_ref().map(|p| p.join(r"Zed\Zed.exe")),
                ]
                .into_iter()
                .flatten()
                .collect(),
                &["zed"],
            ),
            (
                "VSCodium",
                [
                    local_app
                        .as_ref()
                        .map(|p| p.join(r"Programs\VSCodium\VSCodium.exe")),
                    program_files
                        .as_ref()
                        .map(|p| p.join(r"VSCodium\VSCodium.exe")),
                ]
                .into_iter()
                .flatten()
                .collect(),
                &["codium"],
            ),
            (
                "Sublime Text",
                [
                    program_files
                        .as_ref()
                        .map(|p| p.join(r"Sublime Text\sublime_text.exe")),
                    program_files_x86
                        .as_ref()
                        .map(|p| p.join(r"Sublime Text\sublime_text.exe")),
                ]
                .into_iter()
                .flatten()
                .collect(),
                &["subl"],
            ),
        ];

        for (name, paths, cli_names) in candidates {
            if let Some(hit) = paths.into_iter().find(|p| p.is_file()) {
                push(name, hit);
            } else if let Some(hit) = cli_names.iter().find_map(|c| resolve_command_path(c)) {
                push(name, hit);
            }
        }

        // Shallow scan for JetBrains IDEs under Program Files\JetBrains and LocalAppData\Programs
        let jetbrains_roots: Vec<PathBuf> = [
            program_files.as_ref().map(|p| p.join("JetBrains")),
            local_app.as_ref().map(|p| p.join("Programs")),
        ]
        .into_iter()
        .flatten()
        .collect();
        let jb_targets: &[(&str, &str, &str)] = &[
            ("IntelliJ IDEA", "intellij idea", "bin\\idea64.exe"),
            ("WebStorm", "webstorm", "bin\\webstorm64.exe"),
            ("PyCharm", "pycharm", "bin\\pycharm64.exe"),
            ("RustRover", "rustrover", "bin\\rustrover64.exe"),
            ("GoLand", "goland", "bin\\goland64.exe"),
            ("Rider", "rider", "bin\\rider64.exe"),
            ("CLion", "clion", "bin\\clion64.exe"),
        ];
        for root in jetbrains_roots {
            if let Ok(entries) = std::fs::read_dir(root) {
                for entry in entries.flatten() {
                    let dir = entry.path();
                    if !dir.is_dir() {
                        continue;
                    }
                    let dir_name = dir
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .to_ascii_lowercase();
                    for (label, prefix, rel_exe) in jb_targets {
                        if dir_name.starts_with(prefix) {
                            let exe = dir.join(rel_exe);
                            if exe.is_file() {
                                push(label, exe);
                            }
                        }
                    }
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let apps: &[(&str, &str, &[&str])] = &[
            ("VS Code", "/Applications/Visual Studio Code.app", &["code"]),
            (
                "VS Code Insiders",
                "/Applications/Visual Studio Code - Insiders.app",
                &["code-insiders"],
            ),
            ("Cursor", "/Applications/Cursor.app", &["cursor"]),
            ("Windsurf", "/Applications/Windsurf.app", &["windsurf"]),
            (
                "Antigravity",
                "/Applications/Antigravity.app",
                &["antigravity", "agy"],
            ),
            ("Zed", "/Applications/Zed.app", &["zed"]),
            ("VSCodium", "/Applications/VSCodium.app", &["codium"]),
            ("Sublime Text", "/Applications/Sublime Text.app", &["subl"]),
            (
                "IntelliJ IDEA",
                "/Applications/IntelliJ IDEA.app",
                &["idea"],
            ),
            ("WebStorm", "/Applications/WebStorm.app", &["webstorm"]),
            ("PyCharm", "/Applications/PyCharm.app", &["pycharm"]),
            ("RustRover", "/Applications/RustRover.app", &["rustrover"]),
            ("GoLand", "/Applications/GoLand.app", &["goland"]),
            ("Rider", "/Applications/Rider.app", &["rider"]),
        ];
        for (name, app_path, cli_names) in apps {
            let p = PathBuf::from(app_path);
            if p.exists() {
                push(name, p);
            } else if let Some(hit) = cli_names.iter().find_map(|c| resolve_command_path(c)) {
                push(name, hit);
            }
        }
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        let bins: &[(&str, &[&str])] = &[
            ("VS Code", &["code"]),
            ("VS Code Insiders", &["code-insiders"]),
            ("Cursor", &["cursor"]),
            ("Windsurf", &["windsurf"]),
            ("Antigravity", &["antigravity", "agy"]),
            ("Zed", &["zed", "zeditor"]),
            ("VSCodium", &["codium"]),
            ("Sublime Text", &["subl"]),
            ("IntelliJ IDEA", &["idea"]),
            ("WebStorm", &["webstorm"]),
            ("PyCharm", &["pycharm"]),
            ("RustRover", &["rustrover"]),
            ("GoLand", &["goland"]),
            ("Rider", &["rider"]),
        ];
        for (name, cli_names) in bins {
            if let Some(hit) = cli_names.iter().find_map(|c| resolve_command_path(c)) {
                push(name, hit);
            }
        }
    }

    found
}

fn is_disallowed_ide_command(command: &str) -> bool {
    let base = Path::new(command)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(command)
        .to_ascii_lowercase();
    let stem = base
        .strip_suffix(".exe")
        .or_else(|| base.strip_suffix(".cmd"))
        .or_else(|| base.strip_suffix(".bat"))
        .or_else(|| base.strip_suffix(".com"))
        .unwrap_or(&base);
    matches!(
        stem,
        "cmd"
            | "powershell"
            | "pwsh"
            | "bash"
            | "sh"
            | "zsh"
            | "fish"
            | "wscript"
            | "cscript"
            | "mshta"
            | "rundll32"
            | "regsvr32"
    )
}

fn strip_outer_quotes(raw: &str) -> &str {
    if raw.len() >= 2
        && ((raw.starts_with('"') && raw.ends_with('"'))
            || (raw.starts_with('\'') && raw.ends_with('\'')))
    {
        raw[1..raw.len() - 1].trim()
    } else {
        raw
    }
}

fn split_args(raw: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;

    for ch in raw.trim().chars() {
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            } else {
                current.push(ch);
            }
            continue;
        }
        if ch == '"' || ch == '\'' {
            quote = Some(ch);
            continue;
        }
        if ch.is_whitespace() {
            if !current.is_empty() {
                args.push(std::mem::take(&mut current));
            }
            continue;
        }
        current.push(ch);
    }
    if !current.is_empty() {
        args.push(current);
    }
    args
}

pub(crate) fn resolve_command_path(command: &str) -> Option<PathBuf> {
    let candidate = Path::new(command);
    if candidate.is_absolute() || command.contains('/') || command.contains('\\') {
        return candidate.exists().then(|| candidate.to_path_buf());
    }

    let path_var = std::env::var_os("PATH")?;
    #[cfg(target_os = "windows")]
    let exts: Vec<String> = {
        let raw = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".to_string());
        raw.split(';')
            .map(|e| e.trim().to_string())
            .filter(|e| !e.is_empty())
            .collect()
    };

    for dir in std::env::split_paths(&path_var) {
        if dir.as_os_str().is_empty() || !dir.is_absolute() {
            continue;
        }
        #[cfg(target_os = "windows")]
        {
            if candidate.extension().is_none() {
                for ext in &exts {
                    let with_ext = dir.join(format!("{}{}", command, ext));
                    if with_ext.is_file() {
                        return Some(with_ext);
                    }
                }
            } else {
                let direct = dir.join(command);
                if direct.is_file() {
                    return Some(direct);
                }
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            let direct = dir.join(command);
            if direct.is_file() {
                return Some(direct);
            }
        }
    }
    None
}

fn validate_existing_path(path: &str) -> Result<String, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Folder path is empty.".to_string());
    }
    if crate::app_icons::is_unc_or_device_path(trimmed) {
        return Err("Network/UNC paths are not allowed.".to_string());
    }
    let p = Path::new(trimmed);
    if !p.is_absolute() {
        return Err("Path must be absolute.".to_string());
    }
    if !p.exists() {
        return Err(format!("Path does not exist on this machine: {}", trimmed));
    }
    Ok(trimmed.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_args_handles_quotes_and_spaces() {
        assert_eq!(split_args(""), Vec::<String>::new());
        assert_eq!(
            split_args("--reuse-window --profile \"My Profile\" 'foo bar'"),
            vec!["--reuse-window", "--profile", "My Profile", "foo bar"]
        );
    }

    #[test]
    fn strip_outer_quotes_trims_matching_quotes() {
        assert_eq!(strip_outer_quotes("\"C:\\Code.exe\""), "C:\\Code.exe");
        assert_eq!(strip_outer_quotes("'code'"), "code");
        assert_eq!(strip_outer_quotes("\"mismatch'"), "\"mismatch'");
    }

    #[test]
    fn ide_file_target_resolves_only_project_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        let file = dir.path().join("src").join("my script.sh");
        std::fs::create_dir(dir.path().join("src")).unwrap();
        std::fs::write(&file, "echo hello").unwrap();
        let target = project_file_target(root, "src/my script.sh").unwrap();
        assert_eq!(
            std::fs::canonicalize(target).unwrap(),
            file.canonicalize().unwrap()
        );
        for invalid in ["", "src", "missing.txt", "../outside.txt"] {
            assert!(project_file_target(root, invalid).is_err());
        }
    }

    #[test]
    fn open_folder_in_ide_rejects_empty_and_missing_targets() {
        assert!(open_folder_in_ide("", "code", None).is_err());
        let dir = tempfile::tempdir().expect("tempdir");
        assert!(open_folder_in_ide(&dir.path().to_string_lossy(), "   ", None).is_err());
        let file = dir.path().join("note.md");
        std::fs::write(&file, "hi").expect("write file");
        assert!(open_folder_in_ide(&file.to_string_lossy(), "code", None).is_err());
    }

    #[test]
    fn open_external_terminal_rejects_empty_and_file_targets() {
        assert!(open_external_terminal("", None).is_err());
        let dir = tempfile::tempdir().expect("tempdir");
        let file = dir.path().join("note.md");
        std::fs::write(&file, "hi").expect("write file");
        assert!(open_external_terminal(&file.to_string_lossy(), None).is_err());
        assert!(open_external_terminal(".", None).is_err());
        assert!(open_folder_in_ide(&dir.path().to_string_lossy(), "powershell.exe", None).is_err());
        assert!(open_folder_in_ide(
            &dir.path().to_string_lossy(),
            r"\\server\share\ide.exe",
            None
        )
        .is_err());
    }
}
