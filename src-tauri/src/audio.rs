use serde::Serialize;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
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
pub struct AudioMeterHandle {
    generation: Arc<AtomicU64>,
}

impl AudioMeterHandle {
    pub fn set_enabled(&self, app: &AppHandle, enabled: bool) {
        let next_gen = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        if !enabled {
            return;
        }
        #[cfg(windows)]
        {
            let gen_ref = Arc::clone(&self.generation);
            let app_handle = app.clone();
            std::thread::spawn(move || {
                run_windows_meter(app_handle, gen_ref, next_gen);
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
        }
    }

    pub fn stop(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
    }
}

#[cfg(windows)]
fn run_windows_meter(app: AppHandle, generation: Arc<AtomicU64>, my_gen: u64) {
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
    let mut last_emit_inactive = false;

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
                    std::thread::sleep(Duration::from_secs(2));
                    continue;
                }
            }
        }

        let sample = meter.as_ref().and_then(|m| unsafe {
            let peak = m.GetPeakValue().ok()?.clamp(0.0, 1.0);
            let channels = m.GetMeteringChannelCount().unwrap_or(0);
            let (left, right) = if channels >= 2 {
                let mut values = [0.0f32; 2];
                if m.GetChannelsPeakValues(&mut values).is_ok() {
                    (values[0].clamp(0.0, 1.0), values[1].clamp(0.0, 1.0))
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
                let _ = app.emit_to("pill", "pill-audio", s);
                std::thread::sleep(Duration::from_millis(100));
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
                std::thread::sleep(Duration::from_secs(2));
            }
        }
    }
}
