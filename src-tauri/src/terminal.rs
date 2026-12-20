use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Deserialize;
use std::{
    collections::HashMap,
    io::{Read, Write},
    sync::{Arc, Mutex},
};
use tauri::{
    ipc::{Channel, Response},
    State,
};

#[derive(Deserialize)]
pub struct Pane {
    cwd: String,
    shell: String,
    command: String,
}

struct Session {
    writer: std::sync::mpsc::SyncSender<String>,
    master: Box<dyn MasterPty + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.killer.kill();
    }
}

#[derive(Clone, Default)]
pub struct Sessions(Arc<Mutex<HashMap<String, Session>>>);

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.clamp(2, 500),
        cols: cols.clamp(10, 1000),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn shell_command(pane: &Pane, job: bool) -> Result<CommandBuilder, String> {
    if !std::path::Path::new(&pane.cwd).is_dir() {
        return Err("Choose an existing project folder.".into());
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
    let script = pane.command.trim();
    if !script.is_empty() {
        match pane.shell.as_str() {
            "cmd" => {
                cmd.arg(if job { "/C" } else { "/K" });
                cmd.arg(script.lines().collect::<Vec<_>>().join(" && "));
            }
            "powershell" | "pwsh" => {
                if !job {
                    cmd.arg("-NoExit");
                }
                let steps = script
                    .lines()
                    .filter(|s| !s.trim().is_empty())
                    .collect::<Vec<_>>()
                    .join("\nif (!$?) { throw 'Previous command failed' }\n");
                cmd.args(["-Command", &steps]);
            }
            _ => {
                cmd.arg("-c");
                cmd.arg(if job {
                    script.to_string()
                } else {
                    format!("{}\nexec /bin/{} -i", script, pane.shell)
                });
            }
        }
    }
    Ok(cmd)
}

#[tauri::command]
pub async fn start_terminal(
    state: State<'_, Sessions>,
    pane: Pane,
    job: bool,
    cols: u16,
    rows: u16,
    output: Channel<Response>,
    exit: Channel<u32>,
) -> Result<String, String> {
    let sessions = state.inner().clone();
    spawn(sessions, pane, job, cols, rows, output, exit).await
}

async fn spawn(
    sessions: Sessions,
    pane: Pane,
    job: bool,
    cols: u16,
    rows: u16,
    output: Channel<Response>,
    exit: Channel<u32>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let command = shell_command(&pane, job)?;
        let pair = native_pty_system()
            .openpty(size(cols, rows))
            .map_err(|e| e.to_string())?;
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let mut input = pair.master.take_writer().map_err(|e| e.to_string())?;
        let mut child = pair
            .slave
            .spawn_command(command)
            .map_err(|e| e.to_string())?;
        drop(pair.slave);
        let (writer, requests) = std::sync::mpsc::sync_channel::<String>(256);
        std::thread::spawn(move || {
            for data in requests {
                if input.write_all(data.as_bytes()).is_err() {
                    break;
                }
            }
        });
        let id = uuid::Uuid::new_v4().to_string();
        sessions.0.lock().unwrap().insert(
            id.clone(),
            Session {
                writer,
                master: pair.master,
                killer: child.clone_killer(),
            },
        );
        let key = id.clone();
        let stream = std::thread::spawn(move || {
            let mut buf = [0u8; 16384];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 || output.send(Response::new(buf[..n].to_vec())).is_err() {
                    break;
                }
            }
        });
        std::thread::spawn(move || {
            let code = child.wait().map(|s| s.exit_code()).unwrap_or(1);
            let session = sessions.0.lock().unwrap().remove(&key);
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
pub fn terminal_input(state: State<'_, Sessions>, id: String, data: String) -> Result<(), String> {
    let mut sessions = state.0.lock().unwrap();
    let session = sessions.get_mut(&id).ok_or("Session ended")?;
    session.writer.try_send(data).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn resize_terminal(state: State<'_, Sessions>, id: String, cols: u16, rows: u16) {
    if let Some(session) = state.0.lock().unwrap().get(&id) {
        let _ = session.master.resize(size(cols, rows));
    }
}

#[tauri::command]
pub async fn close_terminal(state: State<'_, Sessions>, id: String) -> Result<(), String> {
    let session = state.0.lock().unwrap().remove(&id);
    drop(session);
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
                shell: "powershell".into(),
                command: "Write-Output firststep\nWrite-Output secondstep".into(),
            };
            let responder = state.clone();
            let key = spawn(
                state.clone(),
                pane,
                job,
                100,
                32,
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
                let session = &map[&key];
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
            shell: "invalid".into(),
            command: "echo 1".into(),
        };
        assert!(shell_command(&pane, false).is_err());
        pane.shell = "powershell".into();
        assert!(shell_command(&pane, true).is_ok());
        assert_eq!(size(0, 0).rows, 2);
    }
}
