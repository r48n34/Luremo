use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::time::Duration;
use tauri::WebviewWindow;

pub const REPO_SLUG: &str = "r48n34/Luremo";
pub const RELEASES_URL: &str = "https://github.com/r48n34/Luremo/releases";
pub const LATEST_MANIFEST_URL: &str =
    "https://github.com/r48n34/Luremo/releases/latest/download/latest.json";
pub const LATEST_API_URL: &str = "https://api.github.com/repos/r48n34/Luremo/releases/latest";

const REQUEST_TIMEOUT_SECS: u64 = 10;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterInfo {
    pub current_version: String,
    pub releases_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    /// "upToDate" | "available" | "noReleases"
    pub state: String,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub body: Option<String>,
    pub published_at: Option<String>,
    pub release_url: String,
    pub releases_url: String,
    /// "manifest" | "api" | null
    pub source: Option<String>,
}

#[derive(Debug, Deserialize)]
struct LatestManifest {
    version: String,
    #[serde(default)]
    notes: Option<String>,
    #[serde(default)]
    pub_date: Option<String>,
    #[serde(default)]
    url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    #[serde(default)]
    html_url: Option<String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    published_at: Option<String>,
}

pub(crate) fn current_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

pub(crate) fn normalize_version(raw: &str) -> String {
    raw.trim()
        .trim_start_matches(['v', 'V'])
        .split('+')
        .next()
        .unwrap_or("")
        .trim()
        .to_string()
}

#[derive(Debug, PartialEq, Eq)]
struct ParsedVersion {
    major: u64,
    minor: u64,
    patch: u64,
    pre: Option<Vec<PreId>>,
}

#[derive(Debug, PartialEq, Eq)]
enum PreId {
    Num(u64),
    Text(String),
}

fn parse_version(raw: &str) -> Option<ParsedVersion> {
    let clean = normalize_version(raw);
    if clean.is_empty() {
        return None;
    }
    let (core, pre_raw) = match clean.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (clean.as_str(), None),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    let pre = match pre_raw {
        Some(p) if !p.is_empty() => {
            let ids = p
                .split('.')
                .map(|part| match part.parse::<u64>() {
                    Ok(n) => PreId::Num(n),
                    Err(_) => PreId::Text(part.to_ascii_lowercase()),
                })
                .collect();
            Some(ids)
        }
        _ => None,
    };
    Some(ParsedVersion {
        major,
        minor,
        patch,
        pre,
    })
}

fn compare_pre(a: &Option<Vec<PreId>>, b: &Option<Vec<PreId>>) -> Ordering {
    match (a, b) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(list_a), Some(list_b)) => {
            for (ia, ib) in list_a.iter().zip(list_b.iter()) {
                let ord = match (ia, ib) {
                    (PreId::Num(na), PreId::Num(nb)) => na.cmp(nb),
                    (PreId::Num(_), PreId::Text(_)) => Ordering::Less,
                    (PreId::Text(_), PreId::Num(_)) => Ordering::Greater,
                    (PreId::Text(ta), PreId::Text(tb)) => ta.cmp(tb),
                };
                if ord != Ordering::Equal {
                    return ord;
                }
            }
            list_a.len().cmp(&list_b.len())
        }
    }
}

pub(crate) fn compare_versions(current: &str, latest: &str) -> Option<Ordering> {
    let a = parse_version(current)?;
    let b = parse_version(latest)?;
    Some(
        (a.major, a.minor, a.patch)
            .cmp(&(b.major, b.minor, b.patch))
            .then_with(|| compare_pre(&a.pre, &b.pre)),
    )
}

pub(crate) fn sanitize_release_url(candidate: Option<&str>) -> String {
    if let Some(raw) = candidate {
        let trimmed = raw.trim();
        if let Ok(parsed) = reqwest::Url::parse(trimmed) {
            if parsed.scheme() == "https" && parsed.host_str() == Some("github.com") {
                let segments: Vec<&str> = parsed
                    .path_segments()
                    .map(|s| s.collect())
                    .unwrap_or_default();
                let expected: Vec<&str> = REPO_SLUG.split('/').collect();
                if expected.len() == 2
                    && segments.len() >= 2
                    && segments[0].eq_ignore_ascii_case(expected[0])
                    && segments[1].eq_ignore_ascii_case(expected[1])
                    && !trimmed.contains("..")
                {
                    return parsed.to_string();
                }
            }
        }
    }
    RELEASES_URL.to_string()
}

fn build_check_result(
    current: &str,
    latest_raw: &str,
    body: Option<String>,
    published_at: Option<String>,
    release_url: Option<&str>,
    source: &str,
) -> Result<UpdateCheckResult, String> {
    let latest_clean = normalize_version(latest_raw);
    let ord = compare_versions(current, &latest_clean)
        .ok_or_else(|| format!("Invalid release version received: \"{latest_raw}\""))?;
    let state = if ord == Ordering::Less {
        "available"
    } else {
        "upToDate"
    };
    let clean_body = body.map(|b| b.trim().to_string()).filter(|b| !b.is_empty());

    Ok(UpdateCheckResult {
        state: state.to_string(),
        current_version: normalize_version(current),
        latest_version: Some(latest_clean),
        body: clean_body,
        published_at: published_at
            .map(|d| d.trim().to_string())
            .filter(|d| !d.is_empty()),
        release_url: sanitize_release_url(release_url),
        releases_url: RELEASES_URL.to_string(),
        source: Some(source.to_string()),
    })
}

fn no_releases_result() -> UpdateCheckResult {
    UpdateCheckResult {
        state: "noReleases".to_string(),
        current_version: current_version(),
        latest_version: None,
        body: None,
        published_at: None,
        release_url: RELEASES_URL.to_string(),
        releases_url: RELEASES_URL.to_string(),
        source: None,
    }
}

fn build_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
        .user_agent(format!("Luremo/{}", current_version()))
        .build()
        .map_err(|err| format!("Failed to initialize HTTP client: {err}"))
}

#[tauri::command]
pub fn get_updater_info(window: WebviewWindow) -> Result<UpdaterInfo, String> {
    crate::require_main_window(&window)?;
    Ok(UpdaterInfo {
        current_version: current_version(),
        releases_url: RELEASES_URL.to_string(),
    })
}

#[tauri::command]
pub async fn check_app_update(window: WebviewWindow) -> Result<UpdateCheckResult, String> {
    crate::require_main_window(&window)?;

    let client = build_http_client()?;
    let current = current_version();

    // 1. Try the static release manifest first (no GitHub REST API rate limit).
    if let Ok(resp) = client.get(LATEST_MANIFEST_URL).send().await {
        if resp.status().is_success() {
            if let Ok(manifest) = resp.json::<LatestManifest>().await {
                if let Ok(res) = build_check_result(
                    &current,
                    &manifest.version,
                    manifest.notes,
                    manifest.pub_date,
                    manifest.url.as_deref(),
                    "manifest",
                ) {
                    return Ok(res);
                }
            }
        }
    }

    // 2. Fallback to GitHub REST API (works even if a release has no latest.json).
    let resp = client
        .get(LATEST_API_URL)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|err| format!("Unable to reach GitHub Releases: {err}"))?;

    let status = resp.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        return Ok(no_releases_result());
    }
    if status == reqwest::StatusCode::FORBIDDEN || status == reqwest::StatusCode::TOO_MANY_REQUESTS
    {
        return Err(
            "GitHub API rate limit reached. Please try again later or open Releases directly."
                .to_string(),
        );
    }
    if !status.is_success() {
        return Err(format!("GitHub Releases returned HTTP {status}."));
    }

    let release = resp
        .json::<GitHubRelease>()
        .await
        .map_err(|err| format!("Failed to parse GitHub release metadata: {err}"))?;

    build_check_result(
        &current,
        &release.tag_name,
        release.body,
        release.published_at,
        release.html_url.as_deref(),
        "api",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compare_versions_handles_semver_and_prefixes() {
        assert_eq!(compare_versions("0.1.0", "0.1.0"), Some(Ordering::Equal));
        assert_eq!(compare_versions("0.1.0", "v0.1.0"), Some(Ordering::Equal));
        assert_eq!(compare_versions("0.1.0", "0.2.0"), Some(Ordering::Less));
        assert_eq!(compare_versions("0.2.0", "0.10.0"), Some(Ordering::Less));
        assert_eq!(compare_versions("1.2.0", "1.1.9"), Some(Ordering::Greater));
        assert_eq!(
            compare_versions("1.0.0-beta.1", "1.0.0"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_versions("1.0.0-alpha.1", "1.0.0-alpha.2"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_versions("1.0.0+build.1", "1.0.0+build.2"),
            Some(Ordering::Equal)
        );
        assert_eq!(compare_versions("0.1.0", "not-a-version"), None);
    }

    #[test]
    fn sanitize_release_url_blocks_external_hosts() {
        let valid = "https://github.com/r48n34/Luremo/releases/tag/v0.2.0";
        assert_eq!(sanitize_release_url(Some(valid)), valid);
        assert_eq!(
            sanitize_release_url(Some("https://evil.example.com/setup.exe")),
            RELEASES_URL
        );
        assert_eq!(
            sanitize_release_url(Some("https://github.com/other/repo/releases")),
            RELEASES_URL
        );
        assert_eq!(sanitize_release_url(None), RELEASES_URL);
    }

    #[test]
    fn build_check_result_classifies_available_and_up_to_date() {
        let newer = build_check_result(
            "0.1.0",
            "v0.2.0",
            Some("  Bug fixes  ".to_string()),
            Some("2026-12-25T13:00:00Z".to_string()),
            Some("https://github.com/r48n34/Luremo/releases/tag/v0.2.0"),
            "manifest",
        )
        .expect("result");
        assert_eq!(newer.state, "available");
        assert_eq!(newer.current_version, "0.1.0");
        assert_eq!(newer.latest_version.as_deref(), Some("0.2.0"));
        assert_eq!(newer.body.as_deref(), Some("Bug fixes"));
        assert_eq!(newer.source.as_deref(), Some("manifest"));

        let same = build_check_result("0.2.0", "v0.2.0", None, None, None, "api").expect("result");
        assert_eq!(same.state, "upToDate");
        assert_eq!(same.release_url, RELEASES_URL);

        let ahead = build_check_result("0.3.0", "0.2.0", None, None, None, "api").expect("result");
        assert_eq!(ahead.state, "upToDate");
    }

    #[test]
    fn no_releases_result_matches_package_version() {
        let res = no_releases_result();
        assert_eq!(res.state, "noReleases");
        assert_eq!(res.current_version, env!("CARGO_PKG_VERSION"));
        assert_eq!(res.release_url, RELEASES_URL);
        assert!(res.latest_version.is_none());
    }

    #[test]
    fn sanitize_release_url_rejects_traversal() {
        assert_eq!(
            sanitize_release_url(Some("https://github.com/r48n34/Luremo/../../evil/repo")),
            RELEASES_URL
        );
        assert_eq!(
            sanitize_release_url(Some("https://github.com/r48n34/Luremo/releases/tag/v0.2.0")),
            "https://github.com/r48n34/Luremo/releases/tag/v0.2.0"
        );
    }
}
