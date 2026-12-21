use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use tauri::AppHandle;

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PillAudioSample {
    pub active: bool,
    pub left: f32,
    pub right: f32,
    pub peak: f32,
}

#[derive(Default)]
struct WakeState {
    mutex: Mutex<bool>,
    cv: Condvar,
}

impl WakeState {
    fn notify(&self) {
        if let Ok(mut flag) = self.mutex.lock() {
            *flag = true;
            self.cv.notify_all();
        }
    }

    fn wait_timeout(&self, dur: std::time::Duration) {
        if let Ok(mut flag) = self.mutex.lock() {
            if !*flag {
                if let Ok((guard, _)) = self.cv.wait_timeout(flag, dur) {
                    flag = guard;
                } else {
                    return;
                }
            }
            *flag = false;
        }
    }
}

#[derive(Default)]
pub struct AudioMeterHandle {
    generation: Arc<AtomicU64>,
    running: Arc<AtomicBool>,
    wake: Arc<WakeState>,
}

impl AudioMeterHandle {
    pub fn set_enabled(&self, app: &AppHandle, enabled: bool) {
        if enabled {
            if self.running.swap(true, Ordering::SeqCst) {
                return;
            }
            let next_gen = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
            #[cfg(windows)]
            {
                let gen_ref = Arc::clone(&self.generation);
                let running_ref = Arc::clone(&self.running);
                let wake_ref = Arc::clone(&self.wake);
                let app_handle = app.clone();
                std::thread::spawn(move || {
                    run_windows_meter(app_handle, gen_ref, running_ref, wake_ref, next_gen);
                });
            }
            #[cfg(not(windows))]
            {
                use tauri::Emitter;
                let _ = app.emit_to(
                    "pill",
                    "pill-audio",
                    PillAudioSample {
                        active: false,
                        left: 0.0,
                        right: 0.0,
                        peak: 0.0,
                    },
                );
                self.running.store(false, Ordering::SeqCst);
                let _ = next_gen;
            }
        } else {
            self.stop();
        }
    }

    pub fn stop(&self) {
        self.running.store(false, Ordering::SeqCst);
        self.generation.fetch_add(1, Ordering::SeqCst);
        self.wake.notify();
    }
}

fn finite_unit(v: f32) -> f32 {
    if v.is_finite() {
        v.clamp(0.0, 1.0)
    } else {
        0.0
    }
}

#[cfg(windows)]
fn run_windows_meter(
    app: AppHandle,
    generation: Arc<AtomicU64>,
    running: Arc<AtomicBool>,
    wake: Arc<WakeState>,
    my_gen: u64,
) {
    use std::time::Duration;
    use tauri::Emitter;
    use windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation;
    use windows::Win32::Media::Audio::{
        eConsole, eRender, IMMDevice, IMMDeviceEnumerator, MMDeviceEnumerator,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
    };

    struct ComGuard(bool);
    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe {
                    CoUninitialize();
                }
            }
        }
    }

    let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
    let _guard = ComGuard(hr.is_ok());

    let mut meter: Option<IAudioMeterInformation> = None;
    let mut channel_buf: Vec<f32> = Vec::new();
    let mut last_emit_inactive = false;
    let mut last_emit_silent = false;

    while generation.load(Ordering::SeqCst) == my_gen {
        if meter.is_none() {
            let acquired: windows::core::Result<IAudioMeterInformation> = (|| unsafe {
                let enumerator: IMMDeviceEnumerator =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
                let device: IMMDevice = enumerator.GetDefaultAudioEndpoint(eRender, eConsole)?;
                device.Activate(CLSCTX_ALL, None)
            })();
            match acquired {
                Ok(m) => {
                    meter = Some(m);
                    last_emit_inactive = false;
                    last_emit_silent = false;
                }
                Err(_) => {
                    if !last_emit_inactive {
                        let _ = app.emit_to(
                            "pill",
                            "pill-audio",
                            PillAudioSample {
                                active: false,
                                left: 0.0,
                                right: 0.0,
                                peak: 0.0,
                            },
                        );
                        last_emit_inactive = true;
                    }
                    wake.wait_timeout(Duration::from_secs(2));
                    continue;
                }
            }
        }

        let sample = meter.as_ref().and_then(|m| unsafe {
            let peak = finite_unit(m.GetPeakValue().ok()?);
            let channels = m.GetMeteringChannelCount().unwrap_or(0) as usize;
            let (left, right) = if (2..=32).contains(&channels) {
                if channel_buf.len() != channels {
                    channel_buf.resize(channels, 0.0);
                }
                if m.GetChannelsPeakValues(&mut channel_buf).is_ok() {
                    (finite_unit(channel_buf[0]), finite_unit(channel_buf[1]))
                } else {
                    (peak, peak)
                }
            } else {
                (peak, peak)
            };
            Some(PillAudioSample {
                active: true,
                left,
                right,
                peak,
            })
        });

        match sample {
            Some(s) => {
                let is_silent = s.peak <= 0.0005 && s.left <= 0.0005 && s.right <= 0.0005;
                if !is_silent || !last_emit_silent {
                    let _ = app.emit_to("pill", "pill-audio", s);
                    last_emit_silent = is_silent;
                }
                wake.wait_timeout(Duration::from_millis(100));
            }
            None => {
                // Device likely disconnected or invalidated; re-acquire next loop
                meter = None;
                let _ = app.emit_to(
                    "pill",
                    "pill-audio",
                    PillAudioSample {
                        active: false,
                        left: 0.0,
                        right: 0.0,
                        peak: 0.0,
                    },
                );
                last_emit_inactive = true;
                last_emit_silent = false;
                wake.wait_timeout(Duration::from_secs(2));
            }
        }
    }

    if generation.load(Ordering::SeqCst) == my_gen {
        running.store(false, Ordering::SeqCst);
    }
}
