use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextMenuStatus {
    pub supported: bool,
    pub classic_registered: bool,
    pub file_registered: bool,
    pub directory_registered: bool,
    pub modern_registered: bool,
    pub modern_package_available: bool,
    pub exe_path: String,
}

#[allow(dead_code)]
const MENU_LABEL: &str = "Open in Luremo";
#[allow(dead_code)]
const FILE_KEY: &str = r"Software\Classes\*\shell\Luremo";
#[allow(dead_code)]
const BG_KEY: &str = r"Software\Classes\Directory\Background\shell\Luremo";
#[allow(dead_code)]
const DIR_KEY: &str = r"Software\Classes\Directory\shell\Luremo";
#[allow(dead_code)]
const MODERN_PKG_NAME: &str = "Luremo.ContextMenu";
#[allow(dead_code)]
const MODERN_PKG_PREFIX: &str = "luremo.contextmenu_";
#[allow(dead_code)]
const MODERN_MSIX_NAME: &str = "luremo-context-menu.msix";
#[allow(dead_code)]
const MODERN_DLL_NAME: &str = "luremo_shell_ext.dll";

#[cfg_attr(not(windows), allow(dead_code))]
pub fn format_context_menu_command(exe_path: &str, token: &str) -> String {
    let cleaned = exe_path.trim().trim_matches('"');
    format!("\"{cleaned}\" --open-editor \"{token}\"")
}

#[cfg_attr(not(windows), allow(dead_code))]
pub fn format_context_menu_icon(exe_path: &str) -> String {
    let cleaned = exe_path.trim().trim_matches('"');
    format!("\"{cleaned}\",0")
}

#[cfg(windows)]
mod imp {
    use super::*;
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::{Path, PathBuf};
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{ERROR_MORE_DATA, ERROR_NO_MORE_ITEMS, ERROR_SUCCESS};
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegDeleteTreeW, RegEnumKeyExW, RegOpenKeyExW,
        RegQueryValueExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_WRITE,
        REG_OPTION_NON_VOLATILE, REG_SZ,
    };

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(Some(0)).collect()
    }

    struct RegKeyGuard(HKEY);
    impl Drop for RegKeyGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = RegCloseKey(self.0);
            }
        }
    }

    fn current_exe_path() -> Result<PathBuf, String> {
        std::env::current_exe().map_err(|e| format!("Could not determine executable path: {e}"))
    }

    fn set_sz(hkey: HKEY, name: Option<&str>, value: &str) -> Result<(), String> {
        let name_w = name.map(to_wide);
        let val_w = to_wide(value);
        let bytes = unsafe {
            std::slice::from_raw_parts(val_w.as_ptr().cast::<u8>(), val_w.len() * size_of::<u16>())
        };
        let status = unsafe {
            RegSetValueExW(
                hkey,
                name_w
                    .as_ref()
                    .map_or(PCWSTR::null(), |v| PCWSTR(v.as_ptr())),
                None,
                REG_SZ,
                Some(bytes),
            )
        };
        if status == ERROR_SUCCESS {
            Ok(())
        } else {
            Err(format!("Registry write failed (code {}).", status.0))
        }
    }

    fn write_verb_key(subkey: &str, exe_str: &str, token: &str) -> Result<(), String> {
        let subkey_w = to_wide(subkey);
        let mut hkey = HKEY::default();
        let status = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey_w.as_ptr()),
                None,
                None,
                REG_OPTION_NON_VOLATILE,
                KEY_WRITE,
                None,
                &mut hkey,
                None,
            )
        };
        if status != ERROR_SUCCESS {
            return Err(format!(
                "Failed to create registry key '{subkey}' (code {}).",
                status.0
            ));
        }
        let _guard = RegKeyGuard(hkey);
        set_sz(hkey, None, MENU_LABEL)?;
        set_sz(hkey, Some("Icon"), &format_context_menu_icon(exe_str))?;

        let cmd_subkey = format!("{subkey}\\command");
        let cmd_subkey_w = to_wide(&cmd_subkey);
        let mut cmd_hkey = HKEY::default();
        let cmd_status = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(cmd_subkey_w.as_ptr()),
                None,
                None,
                REG_OPTION_NON_VOLATILE,
                KEY_WRITE,
                None,
                &mut cmd_hkey,
                None,
            )
        };
        if cmd_status != ERROR_SUCCESS {
            return Err(format!(
                "Failed to create registry command key '{cmd_subkey}' (code {}).",
                cmd_status.0
            ));
        }
        let _cmd_guard = RegKeyGuard(cmd_hkey);
        set_sz(cmd_hkey, None, &format_context_menu_command(exe_str, token))?;
        Ok(())
    }

    fn delete_tree(subkey: &str) -> Result<(), String> {
        let subkey_w = to_wide(subkey);
        let status = unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, PCWSTR(subkey_w.as_ptr())) };
        // ERROR_FILE_NOT_FOUND (2) means already absent.
        if status == ERROR_SUCCESS || status.0 == 2 {
            Ok(())
        } else {
            Err(format!(
                "Failed to remove registry key '{subkey}' (code {}).",
                status.0
            ))
        }
    }

    fn key_has_default_value(subkey: &str) -> bool {
        let subkey_w = to_wide(subkey);
        let mut hkey = HKEY::default();
        let status = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey_w.as_ptr()),
                None,
                KEY_READ,
                &mut hkey,
            )
        };
        if status != ERROR_SUCCESS {
            return false;
        }
        let _guard = RegKeyGuard(hkey);
        let mut len: u32 = 0;
        let q = unsafe { RegQueryValueExW(hkey, PCWSTR::null(), None, None, None, Some(&mut len)) };
        q == ERROR_SUCCESS && len > 2
    }

    fn is_modern_registered() -> bool {
        let repo_key = to_wide(
            r"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages",
        );
        let mut hkey = HKEY::default();
        let status = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(repo_key.as_ptr()),
                None,
                KEY_READ,
                &mut hkey,
            )
        };
        if status != ERROR_SUCCESS {
            return false;
        }
        let _guard = RegKeyGuard(hkey);
        let mut idx: u32 = 0;
        let mut buf = vec![0u16; 260];
        loop {
            let mut len = buf.len() as u32;
            let res = unsafe {
                RegEnumKeyExW(
                    hkey,
                    idx,
                    Some(PWSTR(buf.as_mut_ptr())),
                    &mut len,
                    None,
                    None,
                    None,
                    None,
                )
            };
            if res == ERROR_MORE_DATA && buf.len() < 32768 {
                buf.resize(buf.len() * 2, 0);
                continue;
            }
            if res == ERROR_NO_MORE_ITEMS {
                return false;
            }
            if res != ERROR_SUCCESS {
                return false;
            }
            let name = String::from_utf16_lossy(&buf[..len as usize]);
            if name.to_ascii_lowercase().starts_with(MODERN_PKG_PREFIX) {
                return true;
            }
            idx += 1;
        }
    }

    fn modern_artifacts(exe_path: &Path) -> Option<(PathBuf, PathBuf)> {
        let dir = exe_path.parent()?;
        let msix = dir.join(MODERN_MSIX_NAME);
        let dll = dir.join(MODERN_DLL_NAME);
        if msix.is_file() && dll.is_file() {
            Some((msix, dll))
        } else {
            None
        }
    }

    fn ps_single_quote(raw: &str) -> String {
        raw.replace('\'', "''")
    }

    pub fn get_status() -> ContextMenuStatus {
        let exe_path = current_exe_path().ok();
        let exe_str = exe_path
            .as_ref()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default();
        let file_registered = key_has_default_value(&format!("{FILE_KEY}\\command"));
        let directory_registered = key_has_default_value(&format!("{BG_KEY}\\command"))
            && key_has_default_value(&format!("{DIR_KEY}\\command"));
        let modern_registered = is_modern_registered();
        let modern_package_available = exe_path.as_deref().and_then(modern_artifacts).is_some();

        ContextMenuStatus {
            supported: true,
            classic_registered: directory_registered,
            file_registered,
            directory_registered,
            modern_registered,
            modern_package_available,
            exe_path: exe_str,
        }
    }

    pub fn set_file(enabled: bool) -> Result<ContextMenuStatus, String> {
        if enabled {
            let exe = current_exe_path()?;
            let exe_str = exe.to_string_lossy();
            write_verb_key(FILE_KEY, &exe_str, "%1")?;
        } else {
            delete_tree(FILE_KEY)?;
        }
        Ok(get_status())
    }

    pub fn set_classic(enabled: bool) -> Result<ContextMenuStatus, String> {
        if enabled {
            let exe = current_exe_path()?;
            let exe_str = exe.to_string_lossy();
            write_verb_key(BG_KEY, &exe_str, r"%V\.")?;
            write_verb_key(DIR_KEY, &exe_str, r"%1\.")?;
        } else {
            delete_tree(BG_KEY)?;
            delete_tree(DIR_KEY)?;
        }
        Ok(get_status())
    }

    pub fn register_modern() -> Result<ContextMenuStatus, String> {
        let exe = current_exe_path()?;
        let exe_dir = exe
            .parent()
            .ok_or_else(|| "Could not determine application directory.".to_string())?;
        let Some((msix, _dll)) = modern_artifacts(&exe) else {
            return Err(
                "Windows 11 context menu package files (luremo-context-menu.msix & luremo_shell_ext.dll) were not found next to the executable. Run scripts/install-context-menu.ps1 to build and register them."
                    .to_string(),
            );
        };
        let script = format!(
            "Add-AppxPackage -Path '{}' -ExternalLocation '{}' -ErrorAction Stop",
            ps_single_quote(&msix.to_string_lossy()),
            ps_single_quote(&exe_dir.to_string_lossy()),
        );
        let output = crate::proc_util::hidden("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .output()
            .map_err(|e| format!("Failed to invoke PowerShell: {e}"))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(format!(
                "Could not register Windows 11 modern context menu package. If the signing certificate is not yet trusted, run scripts/install-context-menu.ps1 once. Details: {stderr}"
            ));
        }
        // Remove duplicate classic HKCU entries so Show more options stays clean.
        let _ = delete_tree(BG_KEY);
        let _ = delete_tree(DIR_KEY);
        Ok(get_status())
    }

    pub fn unregister_modern() -> Result<ContextMenuStatus, String> {
        let script = format!(
            "Get-AppxPackage -Name '{MODERN_PKG_NAME}' | Remove-AppxPackage -ErrorAction Stop"
        );
        let output = crate::proc_util::hidden("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .output()
            .map_err(|e| format!("Failed to invoke PowerShell: {e}"))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(format!(
                "Failed to remove Windows 11 context menu package: {stderr}"
            ));
        }
        Ok(get_status())
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;

    pub fn get_status() -> ContextMenuStatus {
        ContextMenuStatus {
            supported: false,
            classic_registered: false,
            file_registered: false,
            directory_registered: false,
            modern_registered: false,
            modern_package_available: false,
            exe_path: String::new(),
        }
    }

    pub fn set_file(_enabled: bool) -> Result<ContextMenuStatus, String> {
        Err("Windows Explorer context menu integration is only supported on Windows.".to_string())
    }

    pub fn set_classic(_enabled: bool) -> Result<ContextMenuStatus, String> {
        Err("Windows Explorer context menu integration is only supported on Windows.".to_string())
    }

    pub fn register_modern() -> Result<ContextMenuStatus, String> {
        Err("Windows Explorer context menu integration is only supported on Windows.".to_string())
    }

    pub fn unregister_modern() -> Result<ContextMenuStatus, String> {
        Err("Windows Explorer context menu integration is only supported on Windows.".to_string())
    }
}

#[tauri::command]
pub async fn get_context_menu_status(
    window: tauri::WebviewWindow,
) -> Result<ContextMenuStatus, String> {
    crate::require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(imp::get_status)
        .await
        .map_err(|_| "Context menu status task failed.".to_string())
}

#[tauri::command]
pub async fn set_classic_context_menu(
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<ContextMenuStatus, String> {
    crate::require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || imp::set_classic(enabled))
        .await
        .map_err(|_| "Context menu task failed.".to_string())?
}

#[tauri::command]
pub async fn set_file_context_menu(
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<ContextMenuStatus, String> {
    crate::require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || imp::set_file(enabled))
        .await
        .map_err(|_| "Context menu task failed.".to_string())?
}

#[tauri::command]
pub async fn register_modern_context_menu(
    window: tauri::WebviewWindow,
) -> Result<ContextMenuStatus, String> {
    crate::require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(imp::register_modern)
        .await
        .map_err(|_| "Context menu registration task failed.".to_string())?
}

#[tauri::command]
pub async fn unregister_modern_context_menu(
    window: tauri::WebviewWindow,
) -> Result<ContextMenuStatus, String> {
    crate::require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(imp::unregister_modern)
        .await
        .map_err(|_| "Context menu removal task failed.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_context_menu_command_and_icon() {
        assert_eq!(
            format_context_menu_command(r"C:\Program Files\Luremo\luremo.exe", r"%V\."),
            r#""C:\Program Files\Luremo\luremo.exe" --open-editor "%V\.""#
        );
        assert_eq!(
            format_context_menu_command(r#""D:\Luremo\luremo.exe""#, r"%1\."),
            r#""D:\Luremo\luremo.exe" --open-editor "%1\.""#
        );
        assert_eq!(
            format_context_menu_command(r"C:\Program Files\Luremo\luremo.exe", "%1"),
            r#""C:\Program Files\Luremo\luremo.exe" --open-editor "%1""#
        );
        assert_eq!(
            format_context_menu_icon(r"C:\Program Files\Luremo\luremo.exe"),
            r#""C:\Program Files\Luremo\luremo.exe",0"#
        );
    }
}
