use crate::models::{DeviceCodeStart, DevicePollResult, GitHubUser};
use reqwest::header::{ACCEPT, AUTHORIZATION, CONTENT_TYPE, USER_AGENT};
use serde::Deserialize;

const KEYRING_SERVICE: &str = "luremo";
const KEYRING_USER: &str = "github_access_token";
pub const APP_USER_AGENT: &str = concat!("Luremo/", env!("CARGO_PKG_VERSION"));

pub fn http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: std::sync::OnceLock<Result<reqwest::Client, String>> =
        std::sync::OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(60))
                .user_agent(APP_USER_AGENT)
                .build()
                .map_err(|e| format!("Failed to initialize HTTP client: {}", e))
        })
        .as_ref()
        .map_err(Clone::clone)
}

pub fn save_token(token: &str) -> Result<(), String> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return Err("Token cannot be empty".to_string());
    }
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|e| format!("Failed to access OS credential store: {}", e))?;
    entry
        .set_password(trimmed)
        .map_err(|e| format!("Failed to store token in OS credential store: {}", e))
}

pub fn load_token() -> Result<Option<String>, String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|e| format!("Failed to access OS credential store: {}", e))?;
    match entry.get_password() {
        Ok(pw) => {
            let trimmed = pw.trim();
            if trimmed.is_empty() {
                Ok(None)
            } else {
                Ok(Some(trimmed.to_string()))
            }
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!(
            "Failed to read token from OS credential store: {}",
            e
        )),
    }
}

pub fn delete_token() -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|e| format!("Failed to access OS credential store: {}", e))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Failed to clear token: {}", e)),
    }
}

#[derive(Debug, Deserialize)]
struct GitHubUserApi {
    login: String,
    name: Option<String>,
    avatar_url: String,
    html_url: String,
}

pub async fn fetch_authenticated_user(token: &str) -> Result<GitHubUser, String> {
    let client = http_client()?;
    let resp = client
        .get("https://api.github.com/user")
        .header(ACCEPT, "application/vnd.github+json")
        .header(AUTHORIZATION, format!("Bearer {}", token))
        .header(USER_AGENT, APP_USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("Network error connecting to GitHub: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "GitHub rejected credentials (HTTP {}): {}",
            status.as_u16(),
            extract_github_message(&body)
        ));
    }

    let api_user: GitHubUserApi = resp
        .json()
        .await
        .map_err(|e| format!("Invalid GitHub user payload: {}", e))?;

    Ok(GitHubUser {
        login: api_user.login,
        name: api_user.name,
        avatar_url: api_user.avatar_url,
        html_url: api_user.html_url,
    })
}

pub async fn login_with_token(token: &str) -> Result<GitHubUser, String> {
    let cleaned = token.trim();
    if cleaned.is_empty() {
        return Err("Please paste a valid GitHub token.".to_string());
    }
    let user = fetch_authenticated_user(cleaned).await?;
    save_token(cleaned)?;
    Ok(user)
}

#[derive(Debug, Deserialize)]
struct DeviceCodeResponse {
    device_code: Option<String>,
    user_code: Option<String>,
    verification_uri: Option<String>,
    expires_in: Option<u64>,
    interval: Option<u64>,
    error: Option<String>,
    error_description: Option<String>,
}

pub async fn device_flow_start(client_id: &str) -> Result<DeviceCodeStart, String> {
    let cid = client_id.trim();
    if cid.is_empty() {
        return Err(
            "No GitHub OAuth Client ID is configured yet. Use Quick Connect with Token below, or add your GitHub OAuth Client ID in Settings."
                .to_string(),
        );
    }

    let client = http_client()?;
    let resp = client
        .post("https://github.com/login/device/code")
        .header(ACCEPT, "application/json")
        .header(CONTENT_TYPE, "application/json")
        .json(&serde_json::json!({
            "client_id": cid,
            "scope": "repo read:user"
        }))
        .send()
        .await
        .map_err(|e| format!("Failed to reach GitHub login service: {}", e))?;

    let status = resp.status();
    let raw = resp.text().await.unwrap_or_default();
    let payload: DeviceCodeResponse = serde_json::from_str(&raw).map_err(|_| {
        format!(
            "Unexpected response from GitHub Device Flow (HTTP {}): {}",
            status.as_u16(),
            extract_github_message(&raw)
        )
    })?;

    if !status.is_success() && payload.error.is_none() {
        return Err(format!(
            "GitHub Device Flow failed (HTTP {}): {}",
            status.as_u16(),
            extract_github_message(&raw)
        ));
    }

    if let Some(err) = payload.error {
        return Err(format!(
            "GitHub Device Flow error ({}): {}",
            err,
            payload.error_description.unwrap_or_else(|| {
                "Ensure Device Flow is enabled on your GitHub OAuth App.".to_string()
            })
        ));
    }

    Ok(DeviceCodeStart {
        device_code: payload
            .device_code
            .ok_or("Missing device_code from GitHub")?,
        user_code: payload.user_code.ok_or("Missing user_code from GitHub")?,
        verification_uri: payload
            .verification_uri
            .unwrap_or_else(|| "https://github.com/login/device".to_string()),
        expires_in: payload.expires_in.unwrap_or(900),
        interval: payload.interval.unwrap_or(5),
    })
}

#[derive(Debug, Deserialize)]
struct DeviceTokenResponse {
    access_token: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
    interval: Option<u64>,
}

pub async fn device_flow_poll(
    client_id: &str,
    device_code: &str,
) -> Result<DevicePollResult, String> {
    let client = http_client()?;
    let resp = client
        .post("https://github.com/login/oauth/access_token")
        .header(ACCEPT, "application/json")
        .header(CONTENT_TYPE, "application/json")
        .json(&serde_json::json!({
            "client_id": client_id.trim(),
            "device_code": device_code.trim(),
            "grant_type": "urn:ietf:params:oauth:grant-type:device_code"
        }))
        .send()
        .await
        .map_err(|e| format!("Network error polling GitHub authorization: {}", e))?;

    let status = resp.status();
    let raw = resp.text().await.unwrap_or_default();
    let payload: DeviceTokenResponse = serde_json::from_str(&raw).map_err(|_| {
        format!(
            "Invalid GitHub token response (HTTP {}): {}",
            status.as_u16(),
            extract_github_message(&raw)
        )
    })?;

    if !status.is_success() && payload.error.is_none() {
        return Err(format!(
            "GitHub authorization error (HTTP {}): {}",
            status.as_u16(),
            extract_github_message(&raw)
        ));
    }

    if let Some(token) = payload.access_token {
        let user = fetch_authenticated_user(&token).await?;
        save_token(&token)?;
        return Ok(DevicePollResult {
            status: "authorized".to_string(),
            user: Some(user),
            message: Some("Signed in to GitHub successfully.".to_string()),
            interval: None,
        });
    }

    let err = payload.error.unwrap_or_else(|| "unknown_error".to_string());
    match err.as_str() {
        "authorization_pending" => Ok(DevicePollResult {
            status: "pending".to_string(),
            user: None,
            message: Some("Waiting for approval in your browser...".to_string()),
            interval: payload.interval,
        }),
        "slow_down" => Ok(DevicePollResult {
            status: "slow_down".to_string(),
            user: None,
            message: Some("Slowing down polling interval...".to_string()),
            interval: Some(payload.interval.unwrap_or(10)),
        }),
        "expired_token" => Ok(DevicePollResult {
            status: "expired".to_string(),
            user: None,
            message: Some("The sign-in code expired. Start sign-in again.".to_string()),
            interval: None,
        }),
        "access_denied" => Ok(DevicePollResult {
            status: "denied".to_string(),
            user: None,
            message: Some("Authorization was cancelled in the browser.".to_string()),
            interval: None,
        }),
        _ => Ok(DevicePollResult {
            status: "error".to_string(),
            user: None,
            message: Some(
                payload
                    .error_description
                    .unwrap_or_else(|| format!("GitHub sign-in error: {}", err)),
            ),
            interval: None,
        }),
    }
}

pub fn extract_github_message(raw: &str) -> String {
    serde_json::from_str::<serde_json::Value>(raw)
        .ok()
        .and_then(|v| {
            v.get("message")
                .and_then(|m| m.as_str())
                .map(|s| s.to_string())
        })
        .unwrap_or_else(|| {
            if raw.trim().is_empty() {
                "Unknown GitHub API error".to_string()
            } else {
                raw.chars().take(180).collect()
            }
        })
}
