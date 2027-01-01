use super::*;
use tauri::ipc::InvokeResponseBody;

struct LiveTerminal {
    state: Sessions,
    key: String,
    output: Arc<Mutex<Vec<u8>>>,
    exit: mpsc::Receiver<String>,
}

impl LiveTerminal {
    async fn start(pane: Pane, job: bool) -> Self {
        let state = Sessions::default();
        let output = Arc::new(Mutex::new(Vec::<u8>::new()));
        let buffer = output.clone();
        let (tx, rx) = mpsc::channel();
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
                    let _ = tx.send(s);
                }
                Ok(())
            }),
        )
        .await
        .unwrap();

        Self {
            state,
            key,
            output,
            exit: rx,
        }
    }

    fn send(&self, data: &str) {
        let sessions = self.state.0.lock().unwrap();
        let session = owned_session(&sessions, &self.key, "test")
            .unwrap()
            .expect("live terminal");
        session.send_input(data.into()).unwrap();
    }

    fn text(&self) -> String {
        String::from_utf8_lossy(&self.output.lock().unwrap()).into_owned()
    }

    async fn wait_for(&self, expected: &str) {
        for _ in 0..200 {
            if self.text().contains(expected) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
        panic!("missing {expected:?} in terminal output: {}", self.text());
    }

    fn expect_exit(&self, code: &str) {
        assert_eq!(
            self.exit
                .recv_timeout(Duration::from_secs(12))
                .expect("shell did not exit"),
            code
        );
        assert!(self.state.0.lock().unwrap().is_empty());
    }
}

impl Drop for LiveTerminal {
    fn drop(&mut self) {
        self.state.close_all();
    }
}

fn test_pane(command: &str) -> Pane {
    Pane {
        cwd: std::env::current_dir().unwrap().display().to_string(),
        root: None,
        shell: "powershell".into(),
        command: command.into(),
        env: HashMap::new(),
        steps: Vec::new(),
        execution_mode: "sequential".into(),
    }
}

#[tokio::test]
async fn live_terminal() {
    for job in [true, false] {
        let pane = Pane {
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
            ..test_pane("")
        };
        let shell = LiveTerminal::start(pane, job).await;
        shell.wait_for("hello-rbox secondstep").await;
        if !job {
            {
                let map = shell.state.0.lock().unwrap();
                assert!(owned_session(&map, &shell.key, "other-window").is_err());
                assert!(owned_session(&map, "missing", "test").unwrap().is_none());
                map[&shell.key]
                    .master
                    .lock()
                    .unwrap()
                    .resize(size(90, 25))
                    .unwrap();
            }
            shell.send("Write-Output (6*7); exit 0\r");
        }
        shell.expect_exit("0");
        assert!(shell.text().contains("firststep"));
        if !job {
            assert!(shell.text().contains("42"));
        }
    }
}

#[tokio::test]
async fn interactive_typing_reaches_command_and_job() {
    for job in [true, false] {
        let pane = test_pane("$v = Read-Host 'RBOX_INPUT'; Write-Output \"GOT_$v\"; exit 0");
        let shell = LiveTerminal::start(pane, job).await;
        shell.wait_for("RBOX_INPUT").await;
        shell.send("hello_rbox\r");
        shell.expect_exit("0");
        assert!(shell.text().contains("GOT_hello_rbox"), "{}", shell.text());
    }
}

#[tokio::test]
async fn cmd_keeps_accepting_input_when_another_window_closes() {
    let pane = Pane {
        shell: "cmd".into(),
        ..test_pane("echo CMD_READY")
    };
    let shell = LiveTerminal::start(pane, false).await;
    shell.wait_for("CMD_READY").await;
    shell.state.close_for_window("other-window");
    shell.send("set /a 456*123\r");
    shell.wait_for("56088").await;
    shell.state.close_for_window("test");
    assert!(shell.state.0.lock().unwrap().is_empty());
    shell
        .exit
        .recv_timeout(Duration::from_secs(12))
        .expect("window close left the shell running");
}

#[tokio::test]
async fn ctrl_c_works_even_when_parent_ignores_ctrl_c() {
    // Test normal and inherited ignore modes. Don't depend on the user's prompt theme.
    for ignore in [0, 1] {
        let pane = test_pane("function global:prompt { 'RBOX_PROMPT>' }; Write-Output READY_CTRLC; Start-Sleep 30; Write-Output AFTER_SLEEP");
        unsafe {
            windows_sys::Win32::System::Console::SetConsoleCtrlHandler(None, ignore);
        }
        let shell = LiveTerminal::start(pane, false).await;
        shell.wait_for("READY_CTRLC").await;
        shell.send("\x03");
        shell.wait_for("RBOX_PROMPT>").await;
        shell.send("Write-Output (456*123); exit 0\r");
        shell.expect_exit("0");
        let text = shell.text();
        assert!(
            text.contains("56088") && !text.contains("AFTER_SLEEP"),
            "{text}"
        );
    }
}

#[tokio::test]
async fn closing_a_window_terminates_its_terminal_descendants() {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::{
        Foundation::WAIT_OBJECT_0,
        System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE},
    };

    let shell = LiveTerminal::start(test_pane(
        "$p = Start-Process powershell -ArgumentList '-NoProfile -Command Start-Sleep 30' -WindowStyle Hidden -PassThru; Write-Output ('childpid=' + $p.Id + '!'); Wait-Process -Id $p.Id"
    ), true).await;
    shell.wait_for("childpid=").await;
    let text = shell.text();
    let pid = text
        .split("childpid=")
        .find_map(|tail| tail.split_once('!')?.0.parse::<u32>().ok())
        .expect("child PID");
    let raw = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
    assert!(!raw.is_null());
    let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
    shell.state.close_for_window("test");
    assert_eq!(
        unsafe { WaitForSingleObject(handle.as_raw_handle(), 5000) },
        WAIT_OBJECT_0
    );
}
