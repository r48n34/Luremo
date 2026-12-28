use serde_json::{json, Value};
#[cfg(not(windows))]
use std::process::Stdio;
use std::time::Duration;
#[cfg(not(windows))]
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
};

// Temporarily disable AI usage tracking.
pub(crate) const AI_USAGE_ENABLED: bool = false;
const AI_USAGE_DISABLED_MSG: &str = "AI usage is temporarily disabled.";

// Temporarily disable Scheduled jobs navigation target from the desktop pill.
pub(crate) const SCHEDULED_JOBS_ENABLED: bool = false;

const PROVIDERS: [&str; 5] = ["go", "command", "claude", "openai", "router"];
fn entry(provider: &str) -> Result<keyring::Entry, String> {
    if !PROVIDERS.contains(&provider) {
        return Err("Unknown credential".into());
    }
    #[cfg(not(test))]
    let service = "dev-rbox";
    #[cfg(test)]
    let service = &format!("dev-rbox-test-{}", std::process::id());
    keyring::Entry::new(service, &format!("usage_{provider}"))
        .map_err(|_| "Credential store unavailable".into())
}

#[tauri::command]
pub async fn usage_keys(window: tauri::WebviewWindow) -> Result<Vec<String>, String> {
    crate::require_main_window(&window)?;
    if !AI_USAGE_ENABLED {
        return Err(AI_USAGE_DISABLED_MSG.to_string());
    }
    Ok(usage_keys_inner().await)
}

async fn usage_keys_inner() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(|| {
        PROVIDERS
            .iter()
            .filter(|p| entry(p).ok().is_some_and(|e| e.get_password().is_ok()))
            .map(|s| s.to_string())
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn set_usage_key(
    window: tauri::WebviewWindow,
    provider: String,
    key: Option<String>,
) -> Result<(), String> {
    crate::require_main_window(&window)?;
    if !AI_USAGE_ENABLED {
        return Err(AI_USAGE_DISABLED_MSG.to_string());
    }
    set_usage_key_inner(provider, key).await
}

async fn set_usage_key_inner(provider: String, key: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let store = entry(&provider)?;
        match key {
            Some(k) if !k.trim().is_empty() => store.set_password(k.trim()),
            Some(_) => return Err("Enter an API key".into()),
            None => store.delete_credential(),
        }
        .map_err(|_| "Could not update the OS credential store".into())
    })
    .await
    .map_err(|_| "Credential store task failed".to_string())?
}

const MAX_CLI_OUTPUT_BYTES: u64 = 4 * 1024 * 1024;

fn usage_http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: std::sync::OnceLock<Result<reqwest::Client, String>> =
        std::sync::OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(20))
                .build()
                .map_err(|_| "Could not initialize client".to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}

#[cfg(not(windows))]
fn cli(name: &str) -> Command {
    let mut cmd = Command::new(name);
    cmd.kill_on_drop(true)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped());
    cmd
}

#[cfg(windows)]
mod win_cli {
    use std::{
        fs::File,
        io::{BufRead, BufReader, Read, Write},
        os::windows::io::FromRawHandle,
        path::{Path, PathBuf},
        ptr::{null, null_mut},
        sync::{Arc, Mutex},
    };
    use windows_sys::Win32::{
        Foundation::{
            CloseHandle, SetHandleInformation, HANDLE, HANDLE_FLAG_INHERIT, INVALID_HANDLE_VALUE,
            WAIT_OBJECT_0,
        },
        Security::SECURITY_ATTRIBUTES,
        Storage::FileSystem::{
            CreateFileW, FILE_GENERIC_READ, FILE_GENERIC_WRITE, FILE_SHARE_READ, FILE_SHARE_WRITE,
            OPEN_EXISTING,
        },
        System::{
            JobObjects::{
                AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
                SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
                JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            },
            Pipes::CreatePipe,
            Threading::{
                CreateProcessW, DeleteProcThreadAttributeList, GetExitCodeProcess,
                InitializeProcThreadAttributeList, ResumeThread, TerminateProcess,
                UpdateProcThreadAttribute, WaitForSingleObject, CREATE_NO_WINDOW, CREATE_SUSPENDED,
                EXTENDED_STARTUPINFO_PRESENT, LPPROC_THREAD_ATTRIBUTE_LIST, PROCESS_INFORMATION,
                PROC_THREAD_ATTRIBUTE_HANDLE_LIST, STARTF_USESHOWWINDOW, STARTF_USESTDHANDLES,
                STARTUPINFOEXW, STARTUPINFOW,
            },
        },
        UI::WindowsAndMessaging::SW_HIDE,
    };

    struct ProcessHandles {
        process: usize,
        job: Option<usize>,
    }

    struct ProcessGuard(Arc<Mutex<Option<ProcessHandles>>>);

    impl ProcessGuard {
        fn new(handle: HANDLE, job: Option<HANDLE>) -> Self {
            Self(Arc::new(Mutex::new(Some(ProcessHandles {
                process: handle as usize,
                job: job.map(|j| j as usize),
            }))))
        }

        fn wait_exit_code(&self, timeout_ms: u32) -> Option<u32> {
            let deadline =
                std::time::Instant::now() + std::time::Duration::from_millis(timeout_ms as u64);
            loop {
                let guard = self.0.lock().ok()?;
                let handles = guard.as_ref()?;
                let h = handles.process as HANDLE;
                let waited = unsafe { WaitForSingleObject(h, 0) };
                if waited == WAIT_OBJECT_0 {
                    let mut code: u32 = 1;
                    let ok = unsafe { GetExitCodeProcess(h, &mut code) };
                    return (ok != 0).then_some(code);
                }
                drop(guard);
                if std::time::Instant::now() >= deadline {
                    return None;
                }
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
        }

        fn kill_and_close(&self) {
            if let Ok(mut guard) = self.0.lock() {
                if let Some(handles) = guard.take() {
                    unsafe {
                        // Terminate via Job Object first so .cmd/.bat shim child trees cannot leak.
                        if let Some(j) = handles.job {
                            TerminateJobObject(j as HANDLE, 1);
                            CloseHandle(j as HANDLE);
                        }
                        TerminateProcess(handles.process as HANDLE, 1);
                        CloseHandle(handles.process as HANDLE);
                    }
                }
            }
        }

        fn handle_clone(&self) -> Self {
            Self(self.0.clone())
        }
    }

    fn create_kill_on_close_job() -> Option<RawHandleGuard> {
        unsafe {
            let job = CreateJobObjectW(null(), null());
            if job.is_null() {
                return None;
            }
            let guard = RawHandleGuard(job);
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const std::ffi::c_void,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            if ok == 0 {
                return None;
            }
            Some(guard)
        }
    }

    impl Drop for ProcessGuard {
        fn drop(&mut self) {
            if Arc::strong_count(&self.0) == 1 {
                self.kill_and_close();
            }
        }
    }

    struct RawHandleGuard(HANDLE);

    impl Drop for RawHandleGuard {
        fn drop(&mut self) {
            if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
                unsafe { CloseHandle(self.0) };
            }
        }
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn quote_arg(arg: &str) -> String {
        if !arg.is_empty() && !arg.chars().any(|c| matches!(c, ' ' | '\t' | '"')) {
            return arg.to_string();
        }
        let mut out = String::from("\"");
        let mut backslashes = 0usize;
        for ch in arg.chars() {
            match ch {
                '\\' => {
                    backslashes += 1;
                    out.push('\\');
                }
                '"' => {
                    out.extend(std::iter::repeat_n('\\', backslashes + 1));
                    out.push('"');
                    backslashes = 0;
                }
                _ => {
                    backslashes = 0;
                    out.push(ch);
                }
            }
        }
        out.extend(std::iter::repeat_n('\\', backslashes));
        out.push('"');
        out
    }

    pub(super) fn quote_cmd_arg(arg: &str) -> Result<String, String> {
        if arg.contains(['\r', '\n', '\0', '%', '!']) {
            return Err("Unsafe characters in command invocation".into());
        }
        if !arg.is_empty()
            && !arg.chars().any(|c| {
                matches!(
                    c,
                    ' ' | '\t' | '"' | '&' | '|' | '<' | '>' | '^' | '(' | ')'
                )
            })
        {
            return Ok(arg.to_string());
        }
        Ok(quote_arg(arg))
    }

    fn trusted_cmd_exe() -> String {
        if let Some(sysroot) = std::env::var_os("SystemRoot") {
            let candidate = PathBuf::from(sysroot).join(r"System32\cmd.exe");
            if candidate.is_file() {
                return candidate.to_string_lossy().into_owned();
            }
        }
        std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".into())
    }

    fn resolve_program(name: &str) -> Option<PathBuf> {
        let candidate = Path::new(name);
        if candidate.is_absolute() || name.contains(['\\', '/']) {
            return candidate.is_file().then(|| candidate.to_path_buf());
        }
        let pathext = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into());
        let exts: Vec<String> = pathext
            .split(';')
            .map(|e| e.trim().to_ascii_lowercase())
            .filter(|e| !e.is_empty())
            .collect();
        let has_ext = candidate.extension().is_some();
        let path_var = std::env::var_os("PATH")?;
        for dir in std::env::split_paths(&path_var) {
            if dir.as_os_str().is_empty() || !dir.is_absolute() {
                continue;
            }
            if has_ext {
                let p = dir.join(name);
                if p.is_file() {
                    return Some(p);
                }
            } else {
                for ext in &exts {
                    let p = dir.join(format!("{name}{ext}"));
                    if p.is_file() {
                        return Some(p);
                    }
                }
            }
        }
        None
    }

    fn build_invocation(name: &str, args: &[&str]) -> Option<(Vec<u16>, Vec<u16>)> {
        let resolved = resolve_program(name)?;
        let resolved_str = resolved.to_string_lossy().into_owned();
        if resolved_str.contains(['\r', '\n', '\0']) {
            return None;
        }
        let ext = resolved
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if ext == "cmd" || ext == "bat" {
            let comspec = trusted_cmd_exe();
            let mut inner = quote_cmd_arg(&resolved_str).ok()?;
            for arg in args {
                inner.push(' ');
                inner.push_str(&quote_cmd_arg(arg).ok()?);
            }
            let cmdline = format!("{} /d /s /c \"{inner}\"", quote_arg(&comspec));
            Some((to_wide(&comspec), to_wide(&cmdline)))
        } else {
            let mut cmdline = quote_arg(&resolved_str);
            for arg in args {
                if arg.contains(['\r', '\n', '\0']) {
                    return None;
                }
                cmdline.push(' ');
                cmdline.push_str(&quote_arg(arg));
            }
            Some((to_wide(&resolved_str), to_wide(&cmdline)))
        }
    }

    struct SpawnedHidden {
        process: ProcessGuard,
        stdout: File,
        stdin: Option<File>,
    }

    fn spawn_hidden(name: &str, args: &[&str], pipe_stdin: bool) -> Result<SpawnedHidden, String> {
        let (app_w, mut cmd_w) =
            build_invocation(name, args).ok_or_else(|| "Not found".to_string())?;
        let sa = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: null_mut(),
            bInheritHandle: 1,
        };

        let nul_path = to_wide("NUL");
        let nul_raw = unsafe {
            CreateFileW(
                nul_path.as_ptr(),
                FILE_GENERIC_READ | FILE_GENERIC_WRITE,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                &sa,
                OPEN_EXISTING,
                0,
                null_mut(),
            )
        };
        if nul_raw == INVALID_HANDLE_VALUE {
            return Err("Could not open NUL device".into());
        }
        let nul_guard = RawHandleGuard(nul_raw);

        let mut stdout_read: HANDLE = null_mut();
        let mut stdout_write: HANDLE = null_mut();
        if unsafe { CreatePipe(&mut stdout_read, &mut stdout_write, &sa, 0) } == 0 {
            return Err("Could not create stdout pipe".into());
        }
        let stdout_read_guard = RawHandleGuard(stdout_read);
        let stdout_write_guard = RawHandleGuard(stdout_write);
        unsafe { SetHandleInformation(stdout_read, HANDLE_FLAG_INHERIT, 0) };

        let (stdin_read_guard, stdin_write_guard) = if pipe_stdin {
            let mut r: HANDLE = null_mut();
            let mut w: HANDLE = null_mut();
            if unsafe { CreatePipe(&mut r, &mut w, &sa, 0) } == 0 {
                return Err("Could not create stdin pipe".into());
            }
            let rg = RawHandleGuard(r);
            let wg = RawHandleGuard(w);
            unsafe { SetHandleInformation(w, HANDLE_FLAG_INHERIT, 0) };
            (Some(rg), Some(wg))
        } else {
            (None, None)
        };

        let h_stdin = stdin_read_guard.as_ref().map_or(nul_guard.0, |g| g.0);
        let h_stdout = stdout_write_guard.0;
        let h_stderr = nul_guard.0;
        let mut inherit_list: Vec<HANDLE> = vec![h_stdout];
        if !inherit_list.contains(&h_stdin) {
            inherit_list.push(h_stdin);
        }
        if !inherit_list.contains(&h_stderr) {
            inherit_list.push(h_stderr);
        }

        let mut attr_size: usize = 0;
        unsafe {
            InitializeProcThreadAttributeList(null_mut(), 1, 0, &mut attr_size);
        }
        let mut attr_buf = vec![0u64; attr_size.div_ceil(std::mem::size_of::<u64>())];
        let attr_list = attr_buf.as_mut_ptr() as LPPROC_THREAD_ATTRIBUTE_LIST;
        if unsafe { InitializeProcThreadAttributeList(attr_list, 1, 0, &mut attr_size) } == 0 {
            return Err("Could not initialize process attribute list".into());
        }
        struct AttrListGuard(LPPROC_THREAD_ATTRIBUTE_LIST);
        impl Drop for AttrListGuard {
            fn drop(&mut self) {
                unsafe { DeleteProcThreadAttributeList(self.0) };
            }
        }
        let _attr_guard = AttrListGuard(attr_list);

        if unsafe {
            UpdateProcThreadAttribute(
                attr_list,
                0,
                PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize,
                inherit_list.as_mut_ptr() as *mut std::ffi::c_void,
                std::mem::size_of_val(inherit_list.as_slice()),
                null_mut(),
                null_mut(),
            )
        } == 0
        {
            return Err("Could not configure inherited handles".into());
        }

        let si = STARTUPINFOEXW {
            StartupInfo: STARTUPINFOW {
                cb: std::mem::size_of::<STARTUPINFOEXW>() as u32,
                dwFlags: STARTF_USESHOWWINDOW | STARTF_USESTDHANDLES,
                wShowWindow: SW_HIDE as u16,
                hStdInput: h_stdin,
                hStdOutput: h_stdout,
                hStdError: h_stderr,
                ..Default::default()
            },
            lpAttributeList: attr_list,
        };

        let mut pi = PROCESS_INFORMATION::default();
        let ok = unsafe {
            CreateProcessW(
                app_w.as_ptr(),
                cmd_w.as_mut_ptr(),
                null(),
                null(),
                1,
                CREATE_NO_WINDOW | CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT,
                null(),
                null(),
                &si.StartupInfo,
                &mut pi,
            )
        };
        if ok == 0 {
            return Err("Could not start process".into());
        }

        let job = create_kill_on_close_job().and_then(|g| {
            let assigned = unsafe { AssignProcessToJobObject(g.0, pi.hProcess) } != 0;
            if assigned {
                let h = g.0;
                std::mem::forget(g);
                Some(h)
            } else {
                None
            }
        });
        unsafe {
            ResumeThread(pi.hThread);
            CloseHandle(pi.hThread);
        }

        // Parent closes child-side pipe ends so reads reach EOF when child exits.
        drop(stdout_write_guard);
        drop(stdin_read_guard);
        drop(nul_guard);

        let stdout_handle = stdout_read_guard.0;
        std::mem::forget(stdout_read_guard);
        let stdout = unsafe { File::from_raw_handle(stdout_handle as _) };

        let stdin = stdin_write_guard.map(|g| {
            let h = g.0;
            std::mem::forget(g);
            unsafe { File::from_raw_handle(h as _) }
        });

        Ok(SpawnedHidden {
            process: ProcessGuard::new(pi.hProcess, job),
            stdout,
            stdin,
        })
    }

    pub async fn run_capture(
        name: &'static str,
        args: &'static [&'static str],
    ) -> Result<(bool, Vec<u8>), String> {
        let proc = spawn_hidden(name, args, false)?;
        let killer = proc.process.handle_clone();
        struct KillOnCancel(Option<ProcessGuard>);
        impl Drop for KillOnCancel {
            fn drop(&mut self) {
                if let Some(g) = self.0.take() {
                    g.kill_and_close();
                }
            }
        }
        let mut cancel_guard = KillOnCancel(Some(killer));
        let result = tokio::task::spawn_blocking(move || {
            let mut stdout = proc.stdout.take(super::MAX_CLI_OUTPUT_BYTES);
            let mut buf = Vec::new();
            let _ = stdout.read_to_end(&mut buf);
            let code = proc.process.wait_exit_code(5000).unwrap_or(1);
            (code == 0, buf)
        })
        .await
        .map_err(|_| "CLI task failed".to_string())?;
        cancel_guard.0.take();
        Ok(result)
    }

    pub async fn run_codex_rpc() -> Result<serde_json::Value, String> {
        let proc = spawn_hidden("codex", &["app-server"], true)?;
        let killer = proc.process.handle_clone();
        struct KillOnCancel(Option<ProcessGuard>);
        impl Drop for KillOnCancel {
            fn drop(&mut self) {
                if let Some(g) = self.0.take() {
                    g.kill_and_close();
                }
            }
        }
        let mut cancel_guard = KillOnCancel(Some(killer));
        let result = tokio::task::spawn_blocking(move || {
            let mut input = proc.stdin.ok_or_else(|| "Missing stdin".to_string())?;
            let reader = BufReader::new(proc.stdout.take(super::MAX_CLI_OUTPUT_BYTES));
            input
                .write_all(b"{\"id\":1,\"method\":\"initialize\",\"params\":{\"clientInfo\":{\"name\":\"luremo\",\"version\":\"1\"}}}\n")
                .map_err(|_| "Codex initialization failed".to_string())?;
            let _ = input.flush();
            for line in reader.lines().map_while(Result::ok) {
                let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else {
                    continue;
                };
                if v["id"] == 1 {
                    input
                        .write_all(b"{\"method\":\"initialized\"}\n{\"id\":2,\"method\":\"account/rateLimits/read\"}\n")
                        .map_err(|_| "Could not request rate limits".to_string())?;
                    let _ = input.flush();
                } else if v["id"] == 2 {
                    proc.process.kill_and_close();
                    return Ok(v["result"]["rateLimits"].clone());
                }
            }
            proc.process.kill_and_close();
            Err("Sign in with the Codex CLI to view limits".into())
        })
        .await
        .map_err(|_| "Codex task failed".to_string())?;
        cancel_guard.0.take();
        result
    }
}

#[cfg(windows)]
async fn codex() -> Result<Value, String> {
    win_cli::run_codex_rpc().await.map_err(|e| {
        if e == "Not found" {
            "Install Codex CLI and sign in first".into()
        } else {
            e
        }
    })
}

#[cfg(not(windows))]
async fn codex() -> Result<Value, String> {
    use tokio::io::AsyncReadExt;
    let mut child = cli("codex")
        .arg("app-server")
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|_| "Install Codex CLI and sign in first")?;
    let mut input = child.stdin.take().ok_or("Missing stdin")?;
    let mut lines = BufReader::new(
        child
            .stdout
            .take()
            .ok_or("Missing stdout")?
            .take(MAX_CLI_OUTPUT_BYTES),
    )
    .lines();
    input.write_all(b"{\"id\":1,\"method\":\"initialize\",\"params\":{\"clientInfo\":{\"name\":\"luremo\",\"version\":\"1\"}}}\n").await.map_err(|_|"Codex initialization failed")?;
    while let Ok(Some(line)) = lines.next_line().await {
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if v["id"] == 1 {
            input.write_all(b"{\"method\":\"initialized\"}\n{\"id\":2,\"method\":\"account/rateLimits/read\"}\n").await.map_err(|_|"Could not request rate limits")?;
        } else if v["id"] == 2 {
            let _ = child.start_kill();
            return Ok(v["result"]["rateLimits"].clone());
        }
    }
    let _ = child.start_kill();
    Err("Sign in with the Codex CLI to view limits".into())
}

async fn run_agy() -> Result<Value, String> {
    #[cfg(windows)]
    let (ok, stdout) = win_cli::run_capture("agy", &["usage", "--json"])
        .await
        .map_err(|_| "Install Antigravity CLI to view quota")?;
    #[cfg(not(windows))]
    let (ok, stdout) = {
        use tokio::io::AsyncReadExt;
        let mut child = cli("agy")
            .args(["usage", "--json"])
            .spawn()
            .map_err(|_| "Install Antigravity CLI to view quota")?;
        let mut buf = Vec::new();
        if let Some(out) = child.stdout.take() {
            let _ = out.take(MAX_CLI_OUTPUT_BYTES).read_to_end(&mut buf).await;
        }
        let status = child
            .wait()
            .await
            .map_err(|_| "Install Antigravity CLI to view quota")?;
        (status.success(), buf)
    };
    if !ok {
        return Err("Sign in with agy and try again".into());
    }
    serde_json::from_slice(&stdout)
        .map_err(|_| "Update agy to a version supporting usage --json".into())
}

async fn fetch(provider: &str) -> Result<Value, String> {
    if provider == "codex" {
        return codex().await;
    }
    if provider == "agy" {
        return run_agy().await;
    }
    let key = tauri::async_runtime::spawn_blocking({
        let provider = provider.to_string();
        move || {
            entry(&provider)?
                .get_password()
                .map_err(|_| "Save a key to connect this provider".to_string())
        }
    })
    .await
    .map_err(|_| "Credential store task failed".to_string())??;
    let today = chrono::Utc::now()
        .date_naive()
        .and_hms_opt(0, 0, 0)
        .unwrap()
        .and_utc();
    let url = match provider {
        "go" => "https://opencode.ai/inference/go/v1/usage".to_string(),
        "command" => "https://api.commandcode.ai/alpha/usage/summary".to_string(),
        "router" => "https://openrouter.ai/api/v1/key".to_string(),
        "openai" => format!(
            "https://api.openai.com/v1/organization/usage/completions?start_time={}&bucket_width=1d",
            today.timestamp()
        ),
        "claude" => format!(
            "https://api.anthropic.com/v1/organizations/usage_report/messages?starting_at={}&bucket_width=1d",
            today.format("%Y-%m-%dT00:00:00Z")
        ),
        _ => return Err("Unknown provider".into()),
    };
    let client = usage_http_client()?;
    let req = client.get(url);
    let req = if provider == "claude" {
        req.header("x-api-key", key)
            .header("anthropic-version", "2023-06-01")
    } else {
        req.bearer_auth(key)
    };
    let res = req
        .send()
        .await
        .map_err(|_| "Provider unreachable. Check your connection.")?;
    if !res.status().is_success() {
        return Err(format!(
            "Provider returned HTTP {}. Check key permissions and account access.",
            res.status().as_u16()
        ));
    }
    res.json()
        .await
        .map_err(|_| "Unexpected usage response".into())
}

fn array(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn metrics(p: &str, v: &Value) -> Vec<Value> {
    let mut rows = vec![];
    let mut add = |label: &str, value: Option<f64>, unit: &str, reset: &Value| {
        if let Some(value) = value {
            rows.push(json!({"label":label,"value":value,"unit":unit,"reset":reset}));
        }
    };
    match p {
        "go" => {
            for k in ["rolling", "weekly", "monthly"] {
                let m = &v["usage"][k];
                add(k, m["percent"].as_f64(), "%", &m["resetsAt"]);
            }
        }
        "codex" => {
            for k in ["primary", "secondary"] {
                let m = &v[k];
                let label = match m["windowDurationMins"].as_i64() {
                    Some(300) => "5 hours",
                    Some(10080) => "Weekly",
                    _ => k,
                };
                add(label, m["usedPercent"].as_f64(), "%", &m["resetsAt"]);
            }
        }
        "agy" => {
            for group in array(&v["command"]["data"]["groups"]) {
                for b in array(&group["buckets"]) {
                    let label = format!(
                        "{} · {}",
                        group["name"].as_str().unwrap_or("Model"),
                        b["name"].as_str().unwrap_or("Quota")
                    );
                    add(
                        &label,
                        b["remaining_fraction"]
                            .as_f64()
                            .filter(|n| n.is_finite())
                            .map(|n| (100. * (1. - n)).clamp(0., 100.)),
                        "%",
                        &b["reset_time"],
                    );
                }
            }
        }
        "router" => {
            add(
                "Total spend",
                v["data"]["usage"].as_f64(),
                "USD",
                &Value::Null,
            );
            add(
                "Remaining",
                v["data"]["limit_remaining"].as_f64(),
                "USD",
                &Value::Null,
            );
        }
        "command" => {
            add(
                "Period tokens",
                v["totalTokens"].as_f64(),
                "tokens",
                &Value::Null,
            );
            add(
                "Period requests",
                v["totalCount"].as_f64(),
                "requests",
                &Value::Null,
            );
            add("Period cost", v["totalCost"].as_f64(), "USD", &Value::Null);
        }
        "claude" | "openai" => {
            if !v["data"].is_array() {
                return rows;
            }
            let mut input = 0.;
            let mut output = 0.;
            for r in array(&v["data"]).iter().flat_map(|d| array(&d["results"])) {
                input += r["input_tokens"].as_f64().unwrap_or_default()
                    + r["uncached_input_tokens"].as_f64().unwrap_or_default()
                    + r["cache_read_input_tokens"].as_f64().unwrap_or_default()
                    + r["cache_creation"]["ephemeral_5m_input_tokens"]
                        .as_f64()
                        .unwrap_or_default()
                    + r["cache_creation"]["ephemeral_1h_input_tokens"]
                        .as_f64()
                        .unwrap_or_default();
                output += r["output_tokens"].as_f64().unwrap_or_default();
            }
            add("Input today (UTC)", Some(input), "tokens", &Value::Null);
            add("Output today (UTC)", Some(output), "tokens", &Value::Null);
        }
        _ => {}
    }
    rows
}

#[tauri::command]
pub async fn read_usage(
    window: tauri::WebviewWindow,
    provider: String,
) -> Result<Vec<Value>, String> {
    crate::require_main_window(&window)?;
    if !AI_USAGE_ENABLED {
        return Err(AI_USAGE_DISABLED_MSG.to_string());
    }
    read_usage_inner(provider).await
}

async fn read_usage_inner(provider: String) -> Result<Vec<Value>, String> {
    let data = tokio::time::timeout(Duration::from_secs(20), fetch(&provider))
        .await
        .map_err(|_| "Usage request timed out")??;
    let rows = metrics(&provider, &data);
    if rows.is_empty() {
        return Err("No usage data available. Check your subscription or CLI sign-in.".into());
    }
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[tokio::test]
    async fn local_credential_lifecycle() {
        let token = uuid::Uuid::new_v4().to_string();
        set_usage_key_inner("go".into(), Some(token.clone()))
            .await
            .unwrap();
        let listed = usage_keys_inner().await;
        let stored = entry("go").unwrap().get_password();
        set_usage_key_inner("go".into(), None).await.unwrap();
        assert_eq!(listed, ["go"]);
        assert_eq!(stored.unwrap(), token);
        assert!(usage_keys_inner().await.is_empty());
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn hidden_cli_capture_works() {
        let (ok, out) = win_cli::run_capture("cmd", &["/c", "echo", "rbox-ok"])
            .await
            .unwrap();
        assert!(ok);
        assert_eq!(String::from_utf8_lossy(&out).trim(), "rbox-ok");
    }

    #[test]
    fn provider_shapes() {
        assert_eq!(
            metrics("go", &json!({"usage":{"weekly":{"percent":13}}}))[0]["value"],
            13.
        );
        assert_eq!(
            metrics("router", &json!({"data":{"usage":23}}))[0]["value"],
            23.
        );
        assert_eq!(
            metrics("command", &json!({"totalCount":33}))[0]["value"],
            33.
        );
        for p in ["openai", "claude"] {
            assert_eq!(
                metrics(
                    p,
                    &json!({"data":[{"results":[{"output_tokens":40},{"output_tokens":10}]}]})
                )[1]["value"],
                50.
            );
        }
        assert!(entry("github").is_err());
        #[cfg(windows)]
        {
            assert!(win_cli::quote_cmd_arg("safe-arg").is_ok());
            assert!(win_cli::quote_cmd_arg("%COMSPEC%").is_err());
            assert!(win_cli::quote_cmd_arg("a!b").is_err());
            assert!(win_cli::quote_cmd_arg("a\nb").is_err());
        }
    }
    #[tokio::test]
    #[ignore = "requires local CLI sign-in"]
    async fn live_cli() {
        for p in ["agy", "codex"] {
            let rows = read_usage_inner(p.into()).await.unwrap();
            assert!(!rows.is_empty());
            println!("{p}: {} usage windows", rows.len());
        }
    }
}
