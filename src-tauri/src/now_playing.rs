use crate::auth::APP_USER_AGENT;
use crate::models::{PillLyricLine, PillLyricsResult, PillMediaSnapshot};
use reqwest::Client;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const LYRICS_TIMEOUT: Duration = Duration::from_secs(6);
const LYRICS_CACHE_MAX: usize = 32;
const LYRICS_NEG_TTL: Duration = Duration::from_secs(10 * 60);
#[cfg(windows)]
const MAX_THUMBNAIL_BYTES: usize = 4 * 1024 * 1024;
#[cfg(windows)]
const THUMBNAIL_DIM: u32 = 112;

fn lyrics_http_client() -> Result<&'static Client, String> {
    static CLIENT: OnceLock<Result<Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            Client::builder()
                .timeout(LYRICS_TIMEOUT)
                .user_agent(APP_USER_AGENT)
                .build()
                .map_err(|_| "Could not initialize lyrics client.".to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}

struct CachedLyrics {
    result: PillLyricsResult,
    cached_at: Instant,
    is_hit: bool,
}

#[derive(Default)]
pub struct NowPlayingState {
    #[cfg(windows)]
    thumb_cache: Mutex<Option<(String, Option<String>)>>,
    lyrics_cache: Mutex<HashMap<String, CachedLyrics>>,
}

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

    pub async fn fetch_lyrics(
        &self,
        title: &str,
        artist: &str,
        duration_ms: u64,
    ) -> PillLyricsResult {
        let trimmed_title = title.trim();
        let trimmed_artist = artist.trim();
        let track_key = make_track_key(trimmed_title, trimmed_artist, duration_ms);

        if trimmed_title.is_empty() {
            return PillLyricsResult {
                track_key,
                synced: Vec::new(),
                plain: None,
                error: None,
            };
        }

        if let Ok(guard) = self.lyrics_cache.lock() {
            if let Some(entry) = guard.get(&track_key) {
                if entry.is_hit || entry.cached_at.elapsed() < LYRICS_NEG_TTL {
                    return entry.result.clone();
                }
            }
        }

        let fetched = fetch_lrclib_lyrics(trimmed_title, trimmed_artist, duration_ms).await;
        let (result, is_hit) = match fetched {
            Ok((synced, plain)) => {
                let has_any = !synced.is_empty() || plain.is_some();
                (
                    PillLyricsResult {
                        track_key: track_key.clone(),
                        synced,
                        plain,
                        error: None,
                    },
                    has_any,
                )
            }
            Err(err) => (
                PillLyricsResult {
                    track_key: track_key.clone(),
                    synced: Vec::new(),
                    plain: None,
                    error: Some(err),
                },
                false,
            ),
        };

        if let Ok(mut guard) = self.lyrics_cache.lock() {
            if guard.len() >= LYRICS_CACHE_MAX {
                if let Some(oldest_key) = guard
                    .iter()
                    .min_by_key(|(_, v)| v.cached_at)
                    .map(|(k, _)| k.clone())
                {
                    guard.remove(&oldest_key);
                }
            }
            guard.insert(
                track_key,
                CachedLyrics {
                    result: result.clone(),
                    cached_at: Instant::now(),
                    is_hit,
                },
            );
        }

        result
    }
}

async fn fetch_lrclib_lyrics(
    title: &str,
    artist: &str,
    duration_ms: u64,
) -> Result<(Vec<PillLyricLine>, Option<String>), String> {
    let client = lyrics_http_client()?;
    let dur_secs = (duration_ms / 1000).to_string();
    let mut query: Vec<(&str, &str)> = vec![("track_name", title)];
    if !artist.is_empty() {
        query.push(("artist_name", artist));
    }
    if duration_ms >= 5_000 {
        query.push(("duration", dur_secs.as_str()));
    }

    let resp = client
        .get("https://lrclib.net/api/get")
        .query(&query)
        .send()
        .await
        .map_err(|_| "Lyrics service unreachable.".to_string())?;

    if resp.status().as_u16() == 404 {
        return Ok((Vec::new(), None));
    }
    if !resp.status().is_success() {
        return Err(format!(
            "Lyrics API returned HTTP {}.",
            resp.status().as_u16()
        ));
    }

    let body: Value = resp
        .json()
        .await
        .map_err(|_| "Unexpected lyrics response.".to_string())?;

    let synced = body["syncedLyrics"]
        .as_str()
        .map(parse_lrc)
        .unwrap_or_default();
    let plain = body["plainLyrics"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    Ok((synced, plain))
}

fn parse_lrc_timestamp(tag: &str) -> Option<u64> {
    let (mins_str, rest) = tag.split_once(':')?;
    let mins: u64 = mins_str.trim().parse().ok()?;
    let (secs_str, frac_str) = match rest.split_once('.') {
        Some((s, f)) => (s, Some(f)),
        None => (rest, None),
    };
    let secs: u64 = secs_str.trim().parse().ok()?;
    if secs >= 60 {
        return None;
    }
    let ms = match frac_str {
        Some(raw) => {
            let digits: String = raw.chars().take_while(|c| c.is_ascii_digit()).collect();
            if digits.is_empty() {
                0
            } else if digits.len() == 1 {
                digits.parse::<u64>().ok()? * 100
            } else if digits.len() == 2 {
                digits.parse::<u64>().ok()? * 10
            } else {
                digits[..3].parse::<u64>().ok()?
            }
        }
        None => 0,
    };
    Some(mins * 60_000 + secs * 1_000 + ms)
}

pub fn parse_lrc(raw: &str) -> Vec<PillLyricLine> {
    let mut lines = Vec::new();
    for raw_line in raw.lines() {
        let mut rest = raw_line.trim();
        let mut timestamps = Vec::new();
        while let Some(after_open) = rest.strip_prefix('[') {
            let Some(close_idx) = after_open.find(']') else {
                break;
            };
            let tag = &after_open[..close_idx];
            if let Some(ms) = parse_lrc_timestamp(tag) {
                timestamps.push(ms);
                rest = &after_open[close_idx + 1..];
            } else {
                // Metadata tag like [ar:...], [ti:...], [offset:...]
                timestamps.clear();
                rest = "";
                break;
            }
        }
        let text = rest.trim();
        if timestamps.is_empty() || text.is_empty() {
            continue;
        }
        for time_ms in timestamps {
            lines.push(PillLyricLine {
                time_ms,
                text: text.to_string(),
            });
        }
    }
    lines.sort_by_key(|line| line.time_ms);
    lines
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

        let img = image::load_from_memory(&buf).ok()?;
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_lrc_handles_timestamps_multi_tags_and_metadata() {
        let raw = "\
[ti:Sunday Morning]
[ar:Yunomi]
[00:12.50]First line
[00:38.120]Second line
[00:05.00][01:02.34]Repeated chorus
[bad]ignored
[00:40.00]
[00:59.9]End line";

        let lines = parse_lrc(raw);
        assert_eq!(lines.len(), 5);
        assert_eq!(lines[0].time_ms, 5_000);
        assert_eq!(lines[0].text, "Repeated chorus");
        assert_eq!(lines[1].time_ms, 12_500);
        assert_eq!(lines[1].text, "First line");
        assert_eq!(lines[2].time_ms, 38_120);
        assert_eq!(lines[2].text, "Second line");
        assert_eq!(lines[3].time_ms, 59_900);
        assert_eq!(lines[3].text, "End line");
        assert_eq!(lines[4].time_ms, 62_340);
        assert_eq!(lines[4].text, "Repeated chorus");
    }

    #[test]
    fn make_track_key_normalizes_case_whitespace_and_duration_bucket() {
        let a = make_track_key("  Song ", "Artist", 180_100);
        let b = make_track_key("song", " artist ", 181_500);
        assert_eq!(a, b);
    }
}
