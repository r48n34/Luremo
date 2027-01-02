use crate::models::PillMediaSnapshot;
#[cfg(windows)]
use std::sync::Mutex;

#[cfg(windows)]
const MAX_THUMBNAIL_BYTES: usize = 4 * 1024 * 1024;
#[cfg(windows)]
const THUMBNAIL_DIM: u32 = 112;

#[derive(Default)]
pub struct NowPlayingState {
    #[cfg(windows)]
    thumb_cache: Mutex<Option<(String, Option<String>)>>,
}

#[cfg_attr(not(windows), allow(dead_code))]
pub fn make_track_key(title: &str, artist: &str, duration_ms: u64) -> String {
    let dur_bucket = duration_ms / 2000;
    format!(
        "{}|{}|{}",
        title.trim().to_lowercase(),
        artist.trim().to_lowercase(),
        dur_bucket
    )
}

impl NowPlayingState {
    pub fn sample_media(&self) -> PillMediaSnapshot {
        #[cfg(windows)]
        {
            sample_windows_media(&self.thumb_cache)
        }
        #[cfg(not(windows))]
        {
            PillMediaSnapshot::default()
        }
    }

    pub fn control(&self, action: &str) -> Result<bool, String> {
        #[cfg(windows)]
        {
            control_windows_media(action)
        }
        #[cfg(not(windows))]
        {
            let _ = action;
            Ok(false)
        }
    }

    pub fn seek(&self, position_ms: u64) -> Result<bool, String> {
        #[cfg(windows)]
        {
            seek_windows_media(position_ms)
        }
        #[cfg(not(windows))]
        {
            let _ = position_ms;
            Ok(false)
        }
    }
}

#[cfg(windows)]
mod win_media {
    use super::{make_track_key, MAX_THUMBNAIL_BYTES, THUMBNAIL_DIM};
    use crate::models::PillMediaSnapshot;
    use base64::engine::general_purpose::STANDARD as BASE64;
    use base64::Engine;
    use chrono::Utc;
    use std::io::Cursor;
    use std::sync::Mutex;
    use windows::Foundation::TimeSpan;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    };
    use windows::Storage::Streams::{DataReader, IRandomAccessStreamReference};
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};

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

    fn init_com() -> ComGuard {
        let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        ComGuard(hr.is_ok())
    }

    pub(super) fn output_volume(
        level: Option<u8>,
        muted: Option<bool>,
    ) -> windows::core::Result<(u8, bool)> {
        use windows::Win32::Media::Audio::{
            eMultimedia, eRender, Endpoints::IAudioEndpointVolume, IMMDeviceEnumerator,
            MMDeviceEnumerator,
        };
        use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};

        let _com = init_com();
        // Resolve the current endpoint each time so switching speakers works mid-panel.
        unsafe {
            let devices: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let device = devices.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
            let output: IAudioEndpointVolume = device.Activate(CLSCTX_ALL, None)?;
            if let Some(percent) = level {
                output.SetMasterVolumeLevelScalar(f32::from(percent) / 100.0, std::ptr::null())?;
            }
            if let Some(mute) = muted {
                output.SetMute(mute, std::ptr::null())?;
            }
            let percent = (output.GetMasterVolumeLevelScalar()? * 100.0).round() as u8;
            Ok((percent, output.GetMute()?.as_bool()))
        }
    }

    fn timespan_to_ms(ts: TimeSpan) -> u64 {
        if ts.Duration <= 0 {
            0
        } else {
            (ts.Duration as u64) / 10_000
        }
    }

    fn pretty_source_app(raw: &str) -> String {
        let base = raw
            .rsplit(['\\', '/'])
            .next()
            .unwrap_or(raw)
            .split('!')
            .next()
            .unwrap_or(raw);
        let stripped = base
            .strip_suffix(".exe")
            .or_else(|| base.strip_suffix(".EXE"))
            .unwrap_or(base)
            .trim();
        if stripped.is_empty() {
            "Media".to_string()
        } else {
            stripped.to_string()
        }
    }

    fn read_thumbnail_data_url(thumb_ref: &IRandomAccessStreamReference) -> Option<String> {
        let stream = thumb_ref.OpenReadAsync().ok()?.get().ok()?;
        let size = stream.Size().ok()? as usize;
        if size == 0 || size > MAX_THUMBNAIL_BYTES {
            return None;
        }
        let reader = DataReader::CreateDataReader(&stream).ok()?;
        let loaded = reader.LoadAsync(size as u32).ok()?.get().ok()? as usize;
        if loaded == 0 {
            return None;
        }
        let mut buf = vec![0u8; loaded];
        reader.ReadBytes(&mut buf).ok()?;

        let img = crate::appearance::load_image_limited(&buf).ok()?;
        let resized = img.thumbnail(THUMBNAIL_DIM, THUMBNAIL_DIM);
        let mut out = Cursor::new(Vec::new());
        resized.write_to(&mut out, image::ImageFormat::Png).ok()?;
        let encoded = BASE64.encode(out.into_inner());
        Some(format!("data:image/png;base64,{encoded}"))
    }

    pub fn sample_windows_media(
        thumb_cache: &Mutex<Option<(String, Option<String>)>>,
    ) -> PillMediaSnapshot {
        let _com = init_com();
        let Ok(manager) = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .and_then(|op| op.get())
        else {
            return PillMediaSnapshot::default();
        };

        let Ok(session) = manager.GetCurrentSession() else {
            return PillMediaSnapshot::default();
        };

        let Ok(props) = session.TryGetMediaPropertiesAsync().and_then(|op| op.get()) else {
            return PillMediaSnapshot::default();
        };

        let title = props
            .Title()
            .map(|s| s.to_string_lossy().trim().to_string())
            .unwrap_or_default();
        let artist = props
            .Artist()
            .map(|s| s.to_string_lossy().trim().to_string())
            .unwrap_or_default();
        let album = props
            .AlbumTitle()
            .map(|s| s.to_string_lossy().trim().to_string())
            .unwrap_or_default();

        if title.is_empty() && artist.is_empty() {
            return PillMediaSnapshot::default();
        }

        let source_app = session
            .SourceAppUserModelId()
            .map(|s| pretty_source_app(&s.to_string_lossy()))
            .unwrap_or_else(|_| "Media".to_string());

        let (is_playing, can_seek, can_skip_next, can_skip_prev) = session
            .GetPlaybackInfo()
            .map(|info| {
                let playing = info
                    .PlaybackStatus()
                    .map(|st| {
                        st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing
                    })
                    .unwrap_or(false);
                let (seek, next, prev) = info
                    .Controls()
                    .map(|c| {
                        (
                            c.IsPlaybackPositionEnabled().unwrap_or(false),
                            c.IsNextEnabled().unwrap_or(true),
                            c.IsPreviousEnabled().unwrap_or(true),
                        )
                    })
                    .unwrap_or((false, true, true));
                (playing, seek, next, prev)
            })
            .unwrap_or((false, false, true, true));

        let (position_ms, duration_ms, last_updated_ms) = session
            .GetTimelineProperties()
            .map(|tl| {
                let start = tl.StartTime().map(timespan_to_ms).unwrap_or(0);
                let end = tl.EndTime().map(timespan_to_ms).unwrap_or(0);
                let raw_pos = tl.Position().map(timespan_to_ms).unwrap_or(0);
                let dur = end.saturating_sub(start);
                let mut pos = raw_pos.saturating_sub(start);
                // Extrapolate using GSMTC LastUpdatedTime if actively playing
                let now_ms = Utc::now().timestamp_millis().max(0) as u64;
                let updated_ms = tl
                    .LastUpdatedTime()
                    .map(|dt| {
                        // Windows DateTime UniversalTime is 100ns ticks since 1601-01-01
                        const EPOCH_DIFF_MS: i64 = 11_644_473_600_000;
                        let unix_ms = dt.UniversalTime / 10_000 - EPOCH_DIFF_MS;
                        unix_ms.max(0) as u64
                    })
                    .unwrap_or(now_ms);
                if is_playing && now_ms > updated_ms {
                    let drift = (now_ms - updated_ms).min(15_000);
                    pos = pos.saturating_add(drift);
                }
                if dur > 0 {
                    pos = pos.min(dur);
                }
                (pos, dur, now_ms)
            })
            .unwrap_or_else(|_| (0, 0, Utc::now().timestamp_millis().max(0) as u64));

        let track_key = make_track_key(&title, &artist, duration_ms);
        let thumbnail_data_url = {
            let cached = thumb_cache.lock().ok().and_then(|g| {
                g.as_ref()
                    .filter(|(k, _)| k == &track_key)
                    .map(|(_, v)| v.clone())
            });
            if let Some(hit) = cached {
                hit
            } else {
                let loaded = props
                    .Thumbnail()
                    .ok()
                    .and_then(|t| read_thumbnail_data_url(&t));
                if let Ok(mut g) = thumb_cache.lock() {
                    *g = Some((track_key, loaded.clone()));
                }
                loaded
            }
        };

        PillMediaSnapshot {
            active: true,
            title,
            artist,
            album,
            source_app,
            is_playing,
            position_ms,
            duration_ms,
            last_updated_ms,
            thumbnail_data_url,
            can_seek: can_seek && duration_ms > 0,
            can_skip_next,
            can_skip_prev,
        }
    }

    pub fn control_windows_media(action: &str) -> Result<bool, String> {
        let _com = init_com();
        let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .and_then(|op| op.get())
            .map_err(|_| "Media controller unavailable.".to_string())?;
        let Ok(session) = manager.GetCurrentSession() else {
            return Ok(false);
        };
        let ok = match action {
            "toggle" => session
                .TryTogglePlayPauseAsync()
                .and_then(|op| op.get())
                .unwrap_or(false),
            "next" => session
                .TrySkipNextAsync()
                .and_then(|op| op.get())
                .unwrap_or(false),
            "previous" => session
                .TrySkipPreviousAsync()
                .and_then(|op| op.get())
                .unwrap_or(false),
            _ => return Err(format!("Unknown media action: {action}")),
        };
        Ok(ok)
    }

    pub fn seek_windows_media(position_ms: u64) -> Result<bool, String> {
        let _com = init_com();
        let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .and_then(|op| op.get())
            .map_err(|_| "Media controller unavailable.".to_string())?;
        let Ok(session) = manager.GetCurrentSession() else {
            return Ok(false);
        };
        let start_ticks = session
            .GetTimelineProperties()
            .and_then(|tl| tl.StartTime())
            .map(|t| t.Duration.max(0))
            .unwrap_or(0);
        let target_ticks = start_ticks.saturating_add((position_ms as i64).saturating_mul(10_000));
        let ok = session
            .TryChangePlaybackPositionAsync(target_ticks)
            .and_then(|op| op.get())
            .unwrap_or(false);
        Ok(ok)
    }
}

#[cfg(windows)]
use win_media::{control_windows_media, sample_windows_media, seek_windows_media};

#[tauri::command]
pub async fn pill_output_volume(
    window: tauri::WebviewWindow,
    level: Option<u8>,
    muted: Option<bool>,
) -> Result<(u8, bool), String> {
    if window.label() != crate::pill::panel::LABEL {
        return Err("Volume control is only available in the pill panel.".into());
    }
    if level.is_some_and(|value| value > 100) {
        return Err("Volume must be between 0 and 100.".into());
    }
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || win_media::output_volume(level, muted))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = muted;
        Err("System volume requires Windows.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn make_track_key_normalizes_case_whitespace_and_duration_bucket() {
        let a = make_track_key("  Song ", "Artist", 180_100);
        let b = make_track_key("song", " artist ", 181_500);
        assert_eq!(a, b);
    }
}
