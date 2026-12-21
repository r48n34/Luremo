use crate::auth::APP_USER_AGENT;
use crate::models::PillWeatherSnapshot;
use chrono::Utc;
use serde_json::Value;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const CACHE_TTL: Duration = Duration::from_secs(15 * 60);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

fn weather_http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(REQUEST_TIMEOUT)
                .user_agent(APP_USER_AGENT)
                .build()
                .map_err(|_| "Could not initialize weather client.".to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}

struct CachedWeather {
    fetched_at: Instant,
    query_key: String,
    snapshot: PillWeatherSnapshot,
}

#[derive(Default)]
pub struct WeatherState {
    cache: Mutex<Option<CachedWeather>>,
    request_seq: AtomicU64,
}

impl WeatherState {
    pub fn cached_for(&self, city: &str) -> Option<PillWeatherSnapshot> {
        let key = city.trim().to_lowercase();
        let guard = self.cache.lock().ok()?;
        guard.as_ref().and_then(|c| {
            if c.query_key == key && c.fetched_at.elapsed() < CACHE_TTL {
                Some(c.snapshot.clone())
            } else {
                None
            }
        })
    }

    pub fn last_known_for(&self, city: &str) -> Option<PillWeatherSnapshot> {
        let key = city.trim().to_lowercase();
        let guard = self.cache.lock().ok()?;
        guard
            .as_ref()
            .filter(|c| c.query_key == key)
            .map(|c| c.snapshot.clone())
    }

    pub async fn fetch(&self, city: &str, force: bool) -> PillWeatherSnapshot {
        let trimmed = city.trim().to_string();
        let key = trimmed.to_lowercase();

        if !force {
            if let Some(hit) = self.cached_for(&trimmed) {
                return hit;
            }
        }

        let req_id = self.request_seq.fetch_add(1, Ordering::SeqCst) + 1;
        let result = fetch_weather_remote(&trimmed).await;
        match result {
            Ok(snapshot) => {
                if self.request_seq.load(Ordering::SeqCst) == req_id {
                    if let Ok(mut guard) = self.cache.lock() {
                        *guard = Some(CachedWeather {
                            fetched_at: Instant::now(),
                            query_key: key,
                            snapshot: snapshot.clone(),
                        });
                    }
                }
                snapshot
            }
            Err(err) => {
                if let Some(mut stale) = self.last_known_for(&trimmed) {
                    stale.error = Some(err);
                    return stale;
                }
                PillWeatherSnapshot {
                    temp_c: 0.0,
                    weather_code: -1,
                    is_day: true,
                    location: if trimmed.is_empty() {
                        "Location unavailable".to_string()
                    } else {
                        trimmed
                    },
                    fetched_at: Utc::now().to_rfc3339(),
                    error: Some(err),
                }
            }
        }
    }
}

async fn fetch_weather_remote(city: &str) -> Result<PillWeatherSnapshot, String> {
    let client = weather_http_client()?;

    let (lat, lon, location) = if !city.is_empty() {
        resolve_city(client, city).await?
    } else {
        resolve_ip_location(client).await?
    };

    let lat_s = format!("{lat:.4}");
    let lon_s = format!("{lon:.4}");
    let resp = client
        .get("https://api.open-meteo.com/v1/forecast")
        .query(&[
            ("latitude", lat_s.as_str()),
            ("longitude", lon_s.as_str()),
            ("current", "temperature_2m,weather_code,is_day"),
            ("timezone", "auto"),
        ])
        .send()
        .await
        .map_err(|_| "Weather service unreachable.".to_string())?;

    if !resp.status().is_success() {
        return Err(format!(
            "Weather API returned HTTP {}.",
            resp.status().as_u16()
        ));
    }

    let body: Value = resp
        .json()
        .await
        .map_err(|_| "Unexpected weather response.".to_string())?;

    parse_open_meteo_current(&body, &location)
}

async fn resolve_city(client: &reqwest::Client, city: &str) -> Result<(f64, f64, String), String> {
    let resp = client
        .get("https://geocoding-api.open-meteo.com/v1/search")
        .query(&[
            ("name", city),
            ("count", "1"),
            ("language", "en"),
            ("format", "json"),
        ])
        .send()
        .await
        .map_err(|_| "Could not reach geocoding service.".to_string())?;

    if !resp.status().is_success() {
        return Err(format!(
            "Geocoding returned HTTP {}.",
            resp.status().as_u16()
        ));
    }

    let body: Value = resp
        .json()
        .await
        .map_err(|_| "Unexpected geocoding response.".to_string())?;

    parse_geocoding_result(&body)
}

async fn resolve_ip_location(client: &reqwest::Client) -> Result<(f64, f64, String), String> {
    if let Ok(resp) = client
        .get("https://get.geojs.io/v1/ip/geo.json")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(body) = resp.json::<Value>().await {
                if let Ok(coords) = parse_geojs_result(&body) {
                    return Ok(coords);
                }
            }
        }
    }

    let resp = client.get("https://ipwho.is/").send().await.map_err(|_| {
        "Could not detect location automatically. Set a city in Settings.".to_string()
    })?;

    if !resp.status().is_success() {
        return Err("Could not detect location automatically. Set a city in Settings.".to_string());
    }

    let body: Value = resp
        .json()
        .await
        .map_err(|_| "Unexpected location response.".to_string())?;

    parse_ipwho_result(&body)
}

pub fn parse_geocoding_result(body: &Value) -> Result<(f64, f64, String), String> {
    let first = body["results"]
        .as_array()
        .and_then(|arr| arr.first())
        .ok_or_else(|| "City not found. Try a different spelling.".to_string())?;
    let lat = first["latitude"]
        .as_f64()
        .filter(|v| v.is_finite())
        .ok_or_else(|| "Geocoding response missing latitude.".to_string())?;
    let lon = first["longitude"]
        .as_f64()
        .filter(|v| v.is_finite())
        .ok_or_else(|| "Geocoding response missing longitude.".to_string())?;
    let name = first["name"].as_str().unwrap_or("").trim();
    let country = first["country_code"].as_str().unwrap_or("").trim();
    let label = match (name.is_empty(), country.is_empty()) {
        (false, false) => format!("{name}, {country}"),
        (false, true) => name.to_string(),
        _ => "Unknown".to_string(),
    };
    Ok((lat, lon, label))
}

pub fn parse_geojs_result(body: &Value) -> Result<(f64, f64, String), String> {
    let lat = body["latitude"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .or_else(|| body["latitude"].as_f64())
        .filter(|v| v.is_finite())
        .ok_or_else(|| "Location response missing latitude.".to_string())?;
    let lon = body["longitude"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .or_else(|| body["longitude"].as_f64())
        .filter(|v| v.is_finite())
        .ok_or_else(|| "Location response missing longitude.".to_string())?;
    let city = body["city"].as_str().unwrap_or("").trim();
    let country = body["country_code"].as_str().unwrap_or("").trim();
    let label = match (city.is_empty(), country.is_empty()) {
        (false, false) => format!("{city}, {country}"),
        (false, true) => city.to_string(),
        (true, false) => country.to_string(),
        (true, true) => "Local".to_string(),
    };
    Ok((lat, lon, label))
}

pub fn parse_ipwho_result(body: &Value) -> Result<(f64, f64, String), String> {
    if body["success"].as_bool() == Some(false) {
        return Err("Automatic location lookup failed. Set a city in Settings.".to_string());
    }
    let lat = body["latitude"]
        .as_f64()
        .filter(|v| v.is_finite())
        .ok_or_else(|| "Location response missing latitude.".to_string())?;
    let lon = body["longitude"]
        .as_f64()
        .filter(|v| v.is_finite())
        .ok_or_else(|| "Location response missing longitude.".to_string())?;
    let city = body["city"].as_str().unwrap_or("").trim();
    let country = body["country_code"].as_str().unwrap_or("").trim();
    let label = match (city.is_empty(), country.is_empty()) {
        (false, false) => format!("{city}, {country}"),
        (false, true) => city.to_string(),
        (true, false) => country.to_string(),
        (true, true) => "Local".to_string(),
    };
    Ok((lat, lon, label))
}

pub fn parse_open_meteo_current(
    body: &Value,
    location: &str,
) -> Result<PillWeatherSnapshot, String> {
    let current = &body["current"];
    let temp_c = current["temperature_2m"]
        .as_f64()
        .filter(|v| v.is_finite())
        .ok_or_else(|| "Weather response missing temperature.".to_string())?;
    let weather_code = current["weather_code"].as_i64().unwrap_or(0) as i32;
    let is_day = current["is_day"].as_i64().unwrap_or(1) != 0;
    Ok(PillWeatherSnapshot {
        temp_c,
        weather_code,
        is_day,
        location: location.to_string(),
        fetched_at: Utc::now().to_rfc3339(),
        error: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_open_meteo_and_location_payloads() {
        let weather = parse_open_meteo_current(
            &json!({
                "current": {
                    "temperature_2m": 12.4,
                    "weather_code": 2,
                    "is_day": 0
                }
            }),
            "Taipei, TW",
        )
        .unwrap();
        assert_eq!(weather.temp_c, 12.4);
        assert_eq!(weather.weather_code, 2);
        assert!(!weather.is_day);
        assert_eq!(weather.location, "Taipei, TW");
        assert!(weather.error.is_none());

        assert!(parse_open_meteo_current(&json!({"current": {}}), "X").is_err());

        let (lat, lon, name) = parse_geocoding_result(&json!({
            "results": [{
                "name": "Taipei",
                "country_code": "TW",
                "latitude": 25.0478,
                "longitude": 121.5319
            }]
        }))
        .unwrap();
        assert!((lat - 25.0478).abs() < 0.001);
        assert!((lon - 121.5319).abs() < 0.001);
        assert_eq!(name, "Taipei, TW");

        let (glat, glon, glabel) = parse_geojs_result(&json!({
            "latitude": "35.6895",
            "longitude": "139.6917",
            "city": "Tokyo",
            "country_code": "JP"
        }))
        .unwrap();
        assert!((glat - 35.6895).abs() < 0.001);
        assert!((glon - 139.6917).abs() < 0.001);
        assert_eq!(glabel, "Tokyo, JP");
    }
}
