use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Deserialize;
use std::{
    collections::HashMap,
    io::{Read, Write},
    sync::{mpsc, Arc, Mutex},
    time::Duration,
};
use tauri::{
    ipc::{Channel, Response},
    Manager, State,
};

fn default_run_action() -> String {
    "run".to_string()
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CommandStep {
    #[serde(default = "default_run_action")]
    pub action: String,
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub delay_secs: f64,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Pane {
    cwd: String,
    #[serde(default)]
    root: Option<String>,
    shell: String,
    command: String,
    #[serde(default)]
    env: HashMap<String, String>,
    #[serde(default)]
    steps: Vec<CommandStep>,
    #[serde(default)]
    execution_mode: String,
}

const BLOCKED_ENV_KEYS: &[&str] = &[
    "PATH",
    "PATHEXT",
    "COMSPEC",
    "SYSTEMROOT",
    "WINDIR",
    "PSMODULEPATH",
    "LD_PRELOAD",
    "LD_LIBRARY_PATH",
    "LD_AUDIT",
    "DYLD_INSERT_LIBRARIES",
    "DYLD_LIBRARY_PATH",
    "DYLD_FRAMEWORK_PATH",
    "NODE_OPTIONS",
    "PYTHONPATH",
    "PYTHONSTARTUP",
    "RUBYOPT",
    "PERL5OPT",
    "BASH_ENV",
    "ENV",
    "PROMPT_COMMAND",
    "IFS",
    "GIT_SSH_COMMAND",
    "GIT_EXEC_PATH",
    "SHELL",
    "ZDOTDIR",
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "XDG_CONFIG_HOME",
    "TERM",
];

fn is_blocked_env_key(key: &str) -> bool {
    let upper = key.trim().to_ascii_uppercase();
    BLOCKED_ENV_KEYS.contains(&upper.as_str())
}

fn sanitize_type_step(input: &str) -> String {
    input
        .chars()
        .filter(|c| !matches!(c, '\r' | '\n' | '\0'))
        .collect()
}

struct Session {
    owner_window: String,
    writer: mpsc::SyncSender<String>,
    master: Box<dyn MasterPty + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    cancel_steps: Option<mpsc::SyncSender<()>>,
}

impl Drop for Session {
    fn drop(&mut self) {
        if let Some(tx) = self.cancel_steps.take() {
            let _ = tx.try_send(());
        }
        let _ = self.killer.kill();
    }
}

#[derive(Clone, Default)]
pub struct Sessions(Arc<Mutex<HashMap<String, Session>>>);

fn owned_session<'a>(
    sessions: &'a HashMap<String, Session>,
    id: &str,
    owner: &str,
) -> Result<Option<&'a Session>, String> {
    match sessions.get(id) {
        Some(session) if session.owner_window != owner => Err("Session ended".into()),
        session => Ok(session),
    }
}

impl Sessions {
    pub fn close_all(&self) {
        let sessions: Vec<Session> = {
            let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
            guard.drain().map(|(_, s)| s).collect()
        };
        drop(sessions);
    }

    pub fn close_for_window(&self, owner: &str) {
        let sessions: Vec<Session> = {
            let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
            let keys: Vec<String> = guard
                .iter()
                .filter(|(_, s)| s.owner_window == owner)
                .map(|(k, _)| k.clone())
                .collect();
            keys.into_iter().filter_map(|k| guard.remove(&k)).collect()
        };
        if !sessions.is_empty() {
            std::thread::spawn(move || drop(sessions));
        }
    }
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.clamp(2, 500),
        cols: cols.clamp(10, 1000),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn has_type_step(steps: &[CommandStep]) -> bool {
    steps
        .iter()
        .any(|s| s.action == "type" && !s.command.is_empty())
}

fn normalize_delay(secs: f64) -> f64 {
    if secs.is_finite() {
        secs.clamp(0.0, 3600.0)
    } else {
        0.0
    }
}

fn format_posix_secs(secs: f64) -> String {
    if (secs - secs.round()).abs() < 1e-6 {
        format!("{}", secs.round() as u64)
    } else {
        let s = format!("{:.2}", secs);
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

fn build_script_from_steps(shell: &str, steps: &[CommandStep], execution_mode: &str) -> String {
    let mut parts: Vec<String> = Vec::new();
    for step in steps {
        if step.action == "type" {
            continue;
        }
        let delay = normalize_delay(step.delay_secs);
        let cmd = step.command.trim();
        if delay > 0.0 {
            let sleep_cmd = match shell {
                "powershell" | "pwsh" => {
                    let ms = (delay * 1000.0).round() as u64;
                    format!("Start-Sleep -Milliseconds {}", ms)
                }
                "cmd" => {
                    let pings = delay.ceil() as u64 + 1;
                    format!("ping -n {} 127.0.0.1 >nul", pings)
                }
                _ => format!("sleep {}", format_posix_secs(delay)),
            };
            parts.push(sleep_cmd);
        }
        if !cmd.is_empty() {
            for line in cmd.lines() {
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    parts.push(trimmed.to_string());
                }
            }
        }
    }
    if parts.is_empty() {
        return String::new();
    }
    let keep_going = execution_mode == "continue";
    match shell {
        "cmd" => parts.join(if keep_going { " & " } else { " && " }),
        "powershell" | "pwsh" => parts.join(if keep_going {
            "\n"
        } else {
            "\nif (!$?) { throw 'Previous command failed' }\n"
        }),
        _ => parts.join(if keep_going { "\n" } else { " && " }),
    }
}

fn shell_command(
    pane: &Pane,
    job: bool,
    interactive_steps: bool,
) -> Result<CommandBuilder, String> {
    let cwd_path = std::path::Path::new(&pane.cwd);
    if cwd_path
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("Working directory cannot contain parent traversal ('..').".into());
    }
    if !cwd_path.is_dir() {
        return Err("Choose an existing project folder.".into());
    }
    if let Some(ref root) = pane.root {
        let trimmed_root = root.trim();
        if !trimmed_root.is_empty() {
            let root_canon = std::fs::canonicalize(trimmed_root)
                .map_err(|_| "Selected project root folder does not exist.".to_string())?;
            let cwd_canon = std::fs::canonicalize(cwd_path)
                .map_err(|_| "Working directory cannot be resolved.".to_string())?;
            if !cwd_canon.starts_with(&root_canon) {
                return Err("Working directory must stay inside the selected project root.".into());
            }
        }
    }
    let mut cmd = CommandBuilder::new(match pane.shell.as_str() {
        "powershell" => "powershell.exe",
        "pwsh" => "pwsh.exe",
        "cmd" => "cmd.exe",
        "bash" => "/bin/bash",
        "zsh" => "/bin/zsh",
        _ => return Err("Unsupported shell".into()),
    });
    cmd.cwd(&pane.cwd);
    cmd.env("TERM", "xterm-256color");
    for (key, value) in &pane.env {
        let trimmed = key.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.contains(['=', '\0'])
            || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
        {
            return Err(format!("Invalid environment variable name '{}'.", trimmed));
        }
        if is_blocked_env_key(trimmed) {
            return Err(format!(
                "Environment variable '{}' is blocked for security.",
                trimmed
            ));
        }
        cmd.env(trimmed, value);
    }
    if interactive_steps {
        return Ok(cmd);
    }
    let script = if !pane.steps.is_empty() {
        build_script_from_steps(&pane.shell, &pane.steps, &pane.execution_mode)
    } else {
        let raw = pane.command.trim();
        if raw.is_empty() {
            String::new()
        } else {
            let synthetic: Vec<CommandStep> = raw
                .lines()
                .filter(|s| !s.trim().is_empty())
                .map(|line| CommandStep {
                    action: "run".to_string(),
                    command: line.to_string(),
                    delay_secs: 0.0,
                })
                .collect();
            build_script_from_steps(&pane.shell, &synthetic, &pane.execution_mode)
        }
    };
    if !script.is_empty() {
        match pane.shell.as_str() {
            "cmd" => {
                cmd.arg(if job { "/C" } else { "/K" });
                cmd.arg(&script);
            }
            "powershell" | "pwsh" => {
                if !job {
                    cmd.arg("-NoExit");
                }
                cmd.args(["-Command", &script]);
            }
            _ => {
                cmd.arg("-c");
                cmd.arg(if job {
                    script
                } else {
                    format!("{{\n{}\n}}\nexec /bin/{} -i", script, pane.shell)
                });
            }
        }
    }
    Ok(cmd)
}

#[tauri::command]
pub async fn start_terminal(
    window: tauri::WebviewWindow,
    pane: Pane,
    job: bool,
    cols: u16,
    rows: u16,
    output: Channel<Response>,
    exit: Channel<u32>,
) -> Result<String, String> {
    crate::require_main_or_editor_window(&window)?;
    let sessions = window.state::<Sessions>().inner().clone();
    let owner_window = window.label().to_string();
    spawn(
        sessions,
        owner_window,
        pane,
        job,
        size(cols, rows),
        output,
        exit,
    )
    .await
}

async fn spawn(
    sessions: Sessions,
    owner_window: String,
    pane: Pane,
    job: bool,
    initial_size: PtySize,
    output: Channel<Response>,
    exit: Channel<u32>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let interactive_steps = !job && has_type_step(&pane.steps);
        let steps_to_play = if interactive_steps {
            pane.steps.clone()
        } else {
            Vec::new()
        };
        let command = shell_command(&pane, job, interactive_steps)?;
        let pair = native_pty_system()
            .openpty(initial_size)
            .map_err(|e| e.to_string())?;
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let mut input = pair.master.take_writer().map_err(|e| e.to_string())?;
        let mut child = pair
            .slave
            .spawn_command(command)
            .map_err(|e| e.to_string())?;
        drop(pair.slave);
        let (writer, requests) = mpsc::sync_channel::<String>(256);
        std::thread::spawn(move || {
            for data in requests {
                if input.write_all(data.as_bytes()).is_err() {
                    break;
                }
            }
        });
        let (ready_tx, ready_rx) = if interactive_steps {
            let (tx, rx) = mpsc::sync_channel::<()>(1);
            (Some(tx), Some(rx))
        } else {
            (None, None)
        };
        let (cancel_tx, cancel_rx) = if interactive_steps {
            let (tx, rx) = mpsc::sync_channel::<()>(1);
            (Some(tx), Some(rx))
        } else {
            (None, None)
        };
        let id = uuid::Uuid::new_v4().to_string();
        let step_writer = writer.clone();
        {
            let mut guard = sessions.0.lock().unwrap_or_else(|e| e.into_inner());
            guard.insert(
                id.clone(),
                Session {
                    owner_window,
                    writer,
                    master: pair.master,
                    killer: child.clone_killer(),
                    cancel_steps: cancel_tx,
                },
            );
        }
        let key = id.clone();
        let stream_sessions = sessions.clone();
        let stream_key = key.clone();
        let stream = std::thread::spawn(move || {
            let mut buf = [0u8; 16384];
            let mut signaled = false;
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                if !signaled {
                    signaled = true;
                    if let Some(ref tx) = ready_tx {
                        let _ = tx.try_send(());
                    }
                }
                if output.send(Response::new(buf[..n].to_vec())).is_err() {
                    let session = stream_sessions
                        .0
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .remove(&stream_key);
                    if let Some(session) = session {
                        // Drop outside the reader thread to avoid Windows ConPTY deadlocks.
                        std::thread::spawn(move || drop(session));
                    }
                    break;
                }
            }
        });
        if let (Some(rx), Some(cancel_rx)) = (ready_rx, cancel_rx) {
            std::thread::spawn(move || {
                let _ = rx.recv_timeout(Duration::from_millis(700));
                if !matches!(
                    cancel_rx.recv_timeout(Duration::from_millis(150)),
                    Err(mpsc::RecvTimeoutError::Timeout)
                ) {
                    return;
                }
                for step in steps_to_play {
                    let delay = normalize_delay(step.delay_secs);
                    if delay > 0.0
                        && !matches!(
                            cancel_rx.recv_timeout(Duration::from_secs_f64(delay)),
                            Err(mpsc::RecvTimeoutError::Timeout)
                        )
                    {
                        break;
                    }
                    if step.command.is_empty() {
                        continue;
                    }
                    let payload = if step.action == "type" {
                        let clean = sanitize_type_step(&step.command);
                        if clean.is_empty() {
                            continue;
                        }
                        clean
                    } else {
                        format!("{}\r", step.command)
                    };
                    if step_writer.send(payload).is_err() {
                        break;
                    }
                }
            });
        }
        std::thread::spawn(move || {
            let code = child.wait().map(|s| s.exit_code()).unwrap_or(1);
            let session = sessions
                .0
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .remove(&key);
            drop(session);
            let _ = stream.join();
            let _ = exit.send(code);
        });
        Ok(id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn terminal_input(
    window: tauri::WebviewWindow,
    state: State<'_, Sessions>,
    id: String,
    data: String,
) -> Result<(), String> {
    crate::require_main_or_editor_window(&window)?;
    let sessions = state
        .0
        .lock()
        .map_err(|_| "Terminal state unavailable".to_string())?;
    let session = owned_session(&sessions, &id, window.label())?.ok_or("Session ended")?;
    session.writer.try_send(data).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn resize_terminal(
    window: tauri::WebviewWindow,
    state: State<'_, Sessions>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    crate::require_main_or_editor_window(&window)?;
    let sessions = state.0.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(session) = owned_session(&sessions, &id, window.label())? {
        session
            .master
            .resize(size(cols, rows))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn close_terminal(
    window: tauri::WebviewWindow,
    state: State<'_, Sessions>,
    id: String,
) -> Result<(), String> {
    crate::require_main_or_editor_window(&window)?;
    let session = {
        let mut sessions = state.0.lock().unwrap_or_else(|e| e.into_inner());
        owned_session(&sessions, &id, window.label())?;
        sessions.remove(&id)
    };
    if let Some(session) = session {
        // Detach drop so Windows ConPTY teardown never blocks IPC or window close.
        std::thread::spawn(move || drop(session));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[tokio::test]
    async fn live_terminal() {
        use std::sync::mpsc;
        use tauri::ipc::InvokeResponseBody;
        for job in [true, false] {
            let state = Sessions::default();
            let output = Arc::new(Mutex::new(Vec::<u8>::new()));
            let buffer = output.clone();
            let (tx, rx) = mpsc::channel();
            let pane = Pane {
                cwd: std::env::current_dir().unwrap().display().to_string(),
                root: None,
                shell: "powershell".into(),
                command: "Write-Output firststep\nWrite-Output secondstep".into(),
                env: HashMap::from([("RBOX_TEST_ENV".to_string(), "hello-rbox".to_string())]),
                steps: vec![
                    CommandStep {
                        action: "run".into(),
                        command: "Write-Output firststep".into(),
                        delay_secs: 0.0,
                    },
                    CommandStep {
                        action: "run".into(),
                        command: "Write-Output \"$env:RBOX_TEST_ENV secondstep\"".into(),
                        delay_secs: 0.0,
                    },
                ],
                execution_mode: "sequential".into(),
            };
            let responder = state.clone();
            let key = spawn(
                state.clone(),
                "test".into(),
                pane,
                job,
                size(100, 32),
                Channel::new(move |v| {
                    if let InvokeResponseBody::Raw(raw) = v {
                        // ConPTY waits for the emulator to report its initial cursor.
                        if raw.windows(4).any(|bytes| bytes == b"\x1b[6n") {
                            let map = responder.0.lock().unwrap();
                            if let Some(session) = map.values().next() {
                                let _ = session.writer.send("\x1b[1;1R".into());
                            }
                        }
                        buffer.lock().unwrap().extend(raw)
                    }
                    Ok(())
                }),
                Channel::new(move |v| {
                    if let InvokeResponseBody::Json(s) = v {
                        tx.send(s).unwrap()
                    }
                    Ok(())
                }),
            )
            .await
            .unwrap();
            if !job {
                for _ in 0..100 {
                    if String::from_utf8_lossy(&output.lock().unwrap()).contains("secondstep") {
                        break;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                }
                let map = state.0.lock().unwrap();
                assert!(owned_session(&map, &key, "other-window").is_err());
                assert!(owned_session(&map, "missing", "test").unwrap().is_none());
                let session = owned_session(&map, &key, "test").unwrap().unwrap();
                session.master.resize(size(90, 25)).unwrap();
                session
                    .writer
                    .send("Write-Output (6*7); exit 0\r".into())
                    .unwrap();
            }
            assert_eq!(
                rx.recv_timeout(std::time::Duration::from_secs(12))
                    .expect("shell did not exit"),
                "0"
            );
            let text = String::from_utf8_lossy(&output.lock().unwrap()).into_owned();
            assert!(text.contains("firststep") && text.contains("secondstep"));
            assert!(text.contains("hello-rbox"));
            if !job {
                assert!(text.contains("42"))
            }
            assert!(state.0.lock().unwrap().is_empty());
        }
    }

    #[test]
    fn shell_guardrails() {
        let mut pane = Pane {
            cwd: ".".into(),
            root: None,
            shell: "invalid".into(),
            command: "echo 1".into(),
            env: HashMap::new(),
            steps: Vec::new(),
            execution_mode: String::new(),
        };
        assert!(shell_command(&pane, false, false).is_err());
        pane.shell = "powershell".into();
        assert!(shell_command(&pane, true, false).is_ok());
        assert_eq!(size(0, 0).rows, 2);
    }

    #[test]
    fn step_script_builder_respects_delay_and_execution_mode() {
        let steps = vec![
            CommandStep {
                action: "run".into(),
                command: "cd frontend".into(),
                delay_secs: 0.0,
            },
            CommandStep {
                action: "run".into(),
                command: "yarn dev".into(),
                delay_secs: 1.5,
            },
            CommandStep {
                action: "type".into(),
                command: "echo ignored".into(),
                delay_secs: 0.0,
            },
        ];
        let ps_seq = build_script_from_steps("powershell", &steps, "sequential");
        assert!(ps_seq.contains("cd frontend"));
        assert!(ps_seq.contains("Start-Sleep -Milliseconds 1500"));
        assert!(ps_seq.contains("throw 'Previous command failed'"));
        assert!(!ps_seq.contains("echo ignored"));

        let ps_cont = build_script_from_steps("powershell", &steps, "continue");
        assert!(!ps_cont.contains("throw 'Previous command failed'"));

        let cmd_seq = build_script_from_steps("cmd", &steps, "sequential");
        assert_eq!(
            cmd_seq,
            "cd frontend && ping -n 3 127.0.0.1 >nul && yarn dev"
        );

        let bash_cont = build_script_from_steps("bash", &steps, "continue");
        assert_eq!(bash_cont, "cd frontend\nsleep 1.5\nyarn dev");
    }

    #[test]
    fn shell_command_blocks_traversal_dangerous_env_and_type_newlines() {
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("sub");
        std::fs::create_dir_all(&sub).unwrap();
        let pane_trav = Pane {
            cwd: format!("{}/..", sub.to_string_lossy()),
            root: Some(dir.path().to_string_lossy().into_owned()),
            shell: "powershell".into(),
            command: String::new(),
            env: HashMap::new(),
            steps: Vec::new(),
            execution_mode: String::new(),
        };
        assert!(shell_command(&pane_trav, false, false).is_err());

        let sibling = tempfile::tempdir().unwrap();
        let pane_outside = Pane {
            cwd: sibling.path().to_string_lossy().into_owned(),
            root: Some(dir.path().to_string_lossy().into_owned()),
            shell: "powershell".into(),
            command: String::new(),
            env: HashMap::new(),
            steps: Vec::new(),
            execution_mode: String::new(),
        };
        assert!(shell_command(&pane_outside, false, false).is_err());

        let pane_bad_env = Pane {
            cwd: dir.path().to_string_lossy().into_owned(),
            root: Some(dir.path().to_string_lossy().into_owned()),
            shell: "powershell".into(),
            command: String::new(),
            env: HashMap::from([("NODE_OPTIONS".to_string(), "--inspect".to_string())]),
            steps: Vec::new(),
            execution_mode: String::new(),
        };
        assert!(shell_command(&pane_bad_env, false, false).is_err());

        assert_eq!(sanitize_type_step("echo hi\r\nwhoami\0"), "echo hiwhoami");
    }
}
