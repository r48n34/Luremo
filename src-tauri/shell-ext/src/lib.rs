#![cfg(windows)]

use std::ffi::c_void;
use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicPtr, AtomicUsize, Ordering};
use std::sync::Mutex;
use windows::core::{
    implement, Error, IUnknown, Interface, Ref, Result, BOOL, GUID, HRESULT, PCWSTR, PWSTR,
};
use windows::Win32::Foundation::{
    CloseHandle, CLASS_E_CLASSNOTAVAILABLE, CLASS_E_NOAGGREGATION, E_FAIL, E_NOTIMPL, E_POINTER,
    HINSTANCE, S_FALSE, S_OK,
};
use windows::Win32::System::Com::{
    CoTaskMemAlloc, CoTaskMemFree, IBindCtx, IClassFactory, IClassFactory_Impl, IServiceProvider,
};
use windows::Win32::System::LibraryLoader::GetModuleFileNameW;
use windows::Win32::System::Ole::{IObjectWithSite, IObjectWithSite_Impl};
use windows::Win32::System::SystemServices::DLL_PROCESS_ATTACH;
use windows::Win32::System::Threading::{
    CreateProcessW, DETACHED_PROCESS, PROCESS_INFORMATION, STARTUPINFOW,
};
use windows::Win32::UI::Shell::{
    IEnumExplorerCommand, IExplorerCommand, IExplorerCommand_Impl, IFolderView, IShellBrowser,
    IShellItem, IShellItemArray, SID_STopLevelBrowser, ECF_DEFAULT, ECS_ENABLED, SIGDN_FILESYSPATH,
};

// {B7F04296-90A1-4A36-93D8-6F9330AB4C47}
const CLSID_LUREMO_COMMAND: GUID = GUID::from_u128(0xB7F04296_90A1_4A36_93D8_6F9330AB4C47);
// {724AF0DA-8CFB-433A-AE5B-42E747B0C67D}
const CANONICAL_NAME_GUID: GUID = GUID::from_u128(0x724AF0DA_8CFB_433A_AE5B_42E747B0C67D);

static DLL_HMODULE: AtomicPtr<c_void> = AtomicPtr::new(std::ptr::null_mut());
static SERVER_LOCKS: AtomicUsize = AtomicUsize::new(0);

fn alloc_co_string(text: &str) -> Result<PWSTR> {
    let wide: Vec<u16> = OsStr::new(text).encode_wide().chain(Some(0)).collect();
    let byte_len = wide.len() * size_of::<u16>();
    unsafe {
        let mem = CoTaskMemAlloc(byte_len).cast::<u16>();
        if mem.is_null() {
            return Err(Error::from(E_FAIL));
        }
        std::ptr::copy_nonoverlapping(wide.as_ptr(), mem, wide.len());
        Ok(PWSTR(mem))
    }
}

fn luremo_exe_path() -> Option<PathBuf> {
    let hmod = HINSTANCE(DLL_HMODULE.load(Ordering::Relaxed));
    let mut buf = vec![0u16; 1024];
    let len = unsafe { GetModuleFileNameW(Some(hmod.into()), &mut buf) };
    if len == 0 || (len as usize) >= buf.len() {
        return None;
    }
    let dll_path = PathBuf::from(String::from_utf16_lossy(&buf[..len as usize]));
    let dir = dll_path.parent()?;
    let exe = dir.join("luremo.exe");
    if exe.is_file() {
        Some(exe)
    } else {
        // Fallback: uppercase Luremo.exe
        let alt = dir.join("Luremo.exe");
        alt.is_file().then_some(alt)
    }
}

fn path_from_shell_item(item: &IShellItem) -> Option<String> {
    unsafe {
        let raw = item.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
        let s = raw.to_string().ok();
        CoTaskMemFree(Some(raw.0.cast::<c_void>()));
        s.filter(|p| !p.trim().is_empty())
    }
}

fn folder_from_item_array(items: Option<&IShellItemArray>) -> Option<String> {
    let arr = items?;
    let count = unsafe { arr.GetCount().ok()? };
    if count == 0 {
        return None;
    }
    let item = unsafe { arr.GetItemAt(0).ok()? };
    let path_str = path_from_shell_item(&item)?;
    let p = Path::new(&path_str);
    if p.is_dir() {
        Some(path_str)
    } else {
        p.parent()
            .map(|parent| parent.to_string_lossy().into_owned())
    }
}

fn folder_from_site(site: Option<&IUnknown>) -> Option<String> {
    let unk = site?;
    let sp: IServiceProvider = unk.cast().ok()?;
    let browser: IShellBrowser = unsafe { sp.QueryService(&SID_STopLevelBrowser).ok()? };
    let shell_view = unsafe { browser.QueryActiveShellView().ok()? };
    let folder_view: IFolderView = shell_view.cast().ok()?;
    let item: IShellItem = unsafe { folder_view.GetFolder().ok()? };
    let path_str = path_from_shell_item(&item)?;
    let p = Path::new(&path_str);
    p.is_dir().then_some(path_str)
}

fn launch_luremo_editor(folder: &str) -> Result<()> {
    let exe = luremo_exe_path().ok_or_else(|| Error::from(E_FAIL))?;
    let normalized = folder.trim().trim_end_matches('"');
    let cmdline = format!(
        "\"{}\" --open-editor \"{}\"",
        exe.to_string_lossy(),
        if normalized.ends_with('\\') {
            format!("{normalized}.")
        } else {
            normalized.to_string()
        }
    );
    let mut wide_cmd: Vec<u16> = OsStr::new(&cmdline).encode_wide().chain(Some(0)).collect();
    let si = STARTUPINFOW {
        cb: size_of::<STARTUPINFOW>() as u32,
        ..Default::default()
    };
    let mut pi = PROCESS_INFORMATION::default();
    unsafe {
        CreateProcessW(
            PCWSTR::null(),
            Some(PWSTR(wide_cmd.as_mut_ptr())),
            None,
            None,
            false,
            DETACHED_PROCESS,
            None,
            None,
            &si,
            &mut pi,
        )?;
        if !pi.hThread.is_invalid() {
            let _ = CloseHandle(pi.hThread);
        }
        if !pi.hProcess.is_invalid() {
            let _ = CloseHandle(pi.hProcess);
        }
    }
    Ok(())
}

#[implement(IExplorerCommand, IObjectWithSite)]
struct LuremoExplorerCommand {
    site: Mutex<Option<IUnknown>>,
}

impl LuremoExplorerCommand {
    fn new() -> Self {
        Self {
            site: Mutex::new(None),
        }
    }
}

impl IExplorerCommand_Impl for LuremoExplorerCommand_Impl {
    fn GetTitle(&self, _psiitemarray: Ref<IShellItemArray>) -> Result<PWSTR> {
        alloc_co_string("Open in Luremo")
    }

    fn GetIcon(&self, _psiitemarray: Ref<IShellItemArray>) -> Result<PWSTR> {
        if let Some(exe) = luremo_exe_path() {
            alloc_co_string(&format!("{},0", exe.to_string_lossy()))
        } else {
            Err(Error::from(E_FAIL))
        }
    }

    fn GetToolTip(&self, _psiitemarray: Ref<IShellItemArray>) -> Result<PWSTR> {
        alloc_co_string("Open folder in Luremo code editor")
    }

    fn GetCanonicalName(&self) -> Result<GUID> {
        Ok(CANONICAL_NAME_GUID)
    }

    fn GetState(&self, _psiitemarray: Ref<IShellItemArray>, _foktobeslow: BOOL) -> Result<u32> {
        Ok(ECS_ENABLED.0 as u32)
    }

    fn Invoke(&self, psiitemarray: Ref<IShellItemArray>, _pbc: Ref<IBindCtx>) -> Result<()> {
        let folder = folder_from_item_array(psiitemarray.as_ref()).or_else(|| {
            let guard = self.site.lock().ok()?;
            folder_from_site(guard.as_ref())
        });
        if let Some(dir) = folder {
            launch_luremo_editor(&dir)?;
        }
        Ok(())
    }

    fn GetFlags(&self) -> Result<u32> {
        Ok(ECF_DEFAULT.0 as u32)
    }

    fn EnumSubCommands(&self) -> Result<IEnumExplorerCommand> {
        Err(Error::from(E_NOTIMPL))
    }
}

impl IObjectWithSite_Impl for LuremoExplorerCommand_Impl {
    fn SetSite(&self, punksite: Ref<IUnknown>) -> Result<()> {
        if let Ok(mut guard) = self.site.lock() {
            *guard = punksite.as_ref().cloned();
        }
        Ok(())
    }

    fn GetSite(&self, riid: *const GUID, ppvsite: *mut *mut c_void) -> Result<()> {
        if riid.is_null() || ppvsite.is_null() {
            return Err(Error::from(E_POINTER));
        }
        unsafe {
            *ppvsite = std::ptr::null_mut();
        }
        let guard = self.site.lock().map_err(|_| Error::from(E_FAIL))?;
        let Some(ref site) = *guard else {
            return Err(Error::from(E_FAIL));
        };
        let hr = unsafe { site.query(riid, ppvsite) };
        if hr.is_ok() {
            Ok(())
        } else {
            Err(Error::from(hr))
        }
    }
}

#[implement(IClassFactory)]
struct LuremoCommandFactory;

impl IClassFactory_Impl for LuremoCommandFactory_Impl {
    fn CreateInstance(
        &self,
        punkouter: Ref<IUnknown>,
        riid: *const GUID,
        ppvobject: *mut *mut c_void,
    ) -> Result<()> {
        if ppvobject.is_null() || riid.is_null() {
            return Err(Error::from(E_POINTER));
        }
        unsafe {
            *ppvobject = std::ptr::null_mut();
        }
        if punkouter.is_some() {
            return Err(Error::from(CLASS_E_NOAGGREGATION));
        }
        let obj: IUnknown = LuremoExplorerCommand::new().into();
        let hr = unsafe { obj.query(riid, ppvobject) };
        if hr.is_ok() {
            Ok(())
        } else {
            Err(Error::from(hr))
        }
    }

    fn LockServer(&self, flock: BOOL) -> Result<()> {
        if flock.as_bool() {
            SERVER_LOCKS.fetch_add(1, Ordering::SeqCst);
        } else {
            SERVER_LOCKS.fetch_sub(1, Ordering::SeqCst);
        }
        Ok(())
    }
}

#[no_mangle]
pub unsafe extern "system" fn DllMain(
    hinst_dll: HINSTANCE,
    fdw_reason: u32,
    _lpv_reserved: *mut c_void,
) -> BOOL {
    if fdw_reason == DLL_PROCESS_ATTACH {
        DLL_HMODULE.store(hinst_dll.0, Ordering::Relaxed);
    }
    BOOL(1)
}

#[no_mangle]
pub unsafe extern "system" fn DllGetClassObject(
    rclsid: *const GUID,
    riid: *const GUID,
    ppv: *mut *mut c_void,
) -> HRESULT {
    if ppv.is_null() || rclsid.is_null() || riid.is_null() {
        return E_POINTER;
    }
    *ppv = std::ptr::null_mut();
    if *rclsid != CLSID_LUREMO_COMMAND {
        return CLASS_E_CLASSNOTAVAILABLE;
    }
    let factory: IClassFactory = LuremoCommandFactory.into();
    factory.query(riid, ppv)
}

#[no_mangle]
pub extern "system" fn DllCanUnloadNow() -> HRESULT {
    if SERVER_LOCKS.load(Ordering::SeqCst) == 0 {
        S_OK
    } else {
        S_FALSE
    }
}
