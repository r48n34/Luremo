use crate::app_icons::is_unc_or_device_path;
use crate::storage::write_atomic;
use crate::{require_main_window, AppState};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::multipart::{Form, Part};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{State, WebviewWindow};

const MAX_RESPONSE_PREVIEW_BYTES: usize = 5 * 1024 * 1024;
const MAX_MULTIPART_FILE_BYTES: u64 = 50 * 1024 * 1024;
const WORKSPACE_FILE_NAME: &str = "api_client.json";
const MAX_HISTORY_ITEMS: usize = 50;

#[derive(Default)]
pub struct ApiClientState {
    in_flight: Mutex<HashMap<String, tokio::task::AbortHandle>>,
    client_follow: std::sync::OnceLock<Result<reqwest::Client, String>>,
    client_no_redirect: std::sync::OnceLock<Result<reqwest::Client, String>>,
}

impl ApiClientState {
    pub fn client_for(&self, follow_redirects: bool) -> Result<reqwest::Client, String> {
        let slot = if follow_redirects {
            &self.client_follow
        } else {
            &self.client_no_redirect
        };
        slot.get_or_init(|| {
            let policy = if follow_redirects {
                reqwest::redirect::Policy::limited(10)
            } else {
                reqwest::redirect::Policy::none()
            };
            reqwest::Client::builder()
                .redirect(policy)
                .build()
                .map_err(|e| e.to_string())
        })
        .clone()
    }

    pub fn cancel(&self, request_id: &str) -> bool {
        if let Ok(mut map) = self.in_flight.lock() {
            if let Some(handle) = map.remove(request_id) {
                handle.abort();
                return true;
            }
        }
        false
    }

    pub fn stop_all(&self) {
        if let Ok(mut map) = self.in_flight.lock() {
            for (_, handle) in map.drain() {
                handle.abort();
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ApiKeyValue {
    pub id: String,
    pub key: String,
    #[serde(default)]
    pub value: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub secret: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiAuthConfig {
    /// "none" | "bearer" | "basic" | "apiKey"
    pub kind: String,
    #[serde(default)]
    pub token: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub key_name: String,
    #[serde(default)]
    pub key_value: String,
    /// "header" | "query"
    #[serde(default = "default_header_loc")]
    pub add_to: String,
}

fn default_header_loc() -> String {
    "header".to_string()
}

impl Default for ApiAuthConfig {
    fn default() -> Self {
        Self {
            kind: "none".to_string(),
            token: String::new(),
            username: String::new(),
            password: String::new(),
            key_name: "X-API-Key".to_string(),
            key_value: String::new(),
            add_to: "header".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiBodyPart {
    pub id: String,
    pub key: String,
    #[serde(default)]
    pub value: String,
    /// "text" | "file"
    #[serde(default = "default_text_kind")]
    pub kind: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

fn default_text_kind() -> String {
    "text".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiBodyConfig {
    /// "none" | "json" | "text" | "form" | "multipart"
    pub mode: String,
    #[serde(default)]
    pub raw: String,
    #[serde(default)]
    pub form: Vec<ApiKeyValue>,
    #[serde(default)]
    pub multipart: Vec<ApiBodyPart>,
}

impl Default for ApiBodyConfig {
    fn default() -> Self {
        Self {
            mode: "none".to_string(),
            raw: String::new(),
            form: Vec::new(),
            multipart: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiSavedRequest {
    pub id: String,
    pub name: String,
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub params: Vec<ApiKeyValue>,
    #[serde(default)]
    pub headers: Vec<ApiKeyValue>,
    #[serde(default)]
    pub auth: ApiAuthConfig,
    #[serde(default)]
    pub body: ApiBodyConfig,
    #[serde(default = "default_timeout_ms")]
    pub timeout_ms: u64,
    #[serde(default = "default_true")]
    pub follow_redirects: bool,
}

fn default_timeout_ms() -> u64 {
    30_000
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiCollection {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub requests: Vec<ApiSavedRequest>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiEnvironment {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub variables: Vec<ApiKeyValue>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiHistoryEntry {
    pub id: String,
    pub timestamp: i64,
    pub status: Option<u16>,
    pub duration_ms: Option<u64>,
    pub request: ApiSavedRequest,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ApiWorkspace {
    #[serde(default)]
    pub collections: Vec<ApiCollection>,
    #[serde(default)]
    pub environments: Vec<ApiEnvironment>,
    #[serde(default)]
    pub active_env_id: Option<String>,
    #[serde(default)]
    pub history: Vec<ApiHistoryEntry>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiSendRequest {
    pub request_id: String,
    pub request: ApiSavedRequest,
    #[serde(default)]
    pub env_id: Option<String>,
    #[serde(default)]
    pub env_variables: Vec<ApiKeyValue>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiResponseHeader {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiSendResponse {
    pub status: u16,
    pub status_text: String,
    pub duration_ms: u64,
    pub size_bytes: usize,
    pub headers: Vec<ApiResponseHeader>,
    pub content_type: String,
    pub body_text: String,
    pub is_binary: bool,
    pub truncated: bool,
    pub resolved_url: String,
}

fn secret_entry(env_id: &str, var_id: &str) -> Result<keyring::Entry, String> {
    if env_id.trim().is_empty() || var_id.trim().is_empty() {
        return Err("Invalid environment or variable identifier.".to_string());
    }
    #[cfg(not(test))]
    let service = "luremo";
    #[cfg(test)]
    let service = &format!("luremo-apiclient-test-{}", std::process::id());
    keyring::Entry::new(service, &format!("apiclient_{env_id}_{var_id}"))
        .map_err(|_| "Credential store unavailable.".to_string())
}

fn workspace_path(state: &AppState) -> PathBuf {
    state.storage.app_data_dir().join(WORKSPACE_FILE_NAME)
}

fn is_template_only(val: &str) -> bool {
    let mut trimmed = val.trim();
    if trimmed.is_empty() {
        return true;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("bearer ") {
        trimmed = trimmed[7..].trim();
    } else if lower.starts_with("basic ") {
        trimmed = trimmed[6..].trim();
    }
    if trimmed.is_empty() {
        return true;
    }
    trimmed.starts_with("{{")
        && trimmed.ends_with("}}")
        && trimmed.len() > 4
        && trimmed[2..trimmed.len() - 2]
            .find("}}")
            .is_none()
        && !trimmed[2..trimmed.len() - 2].contains("{{")
}

fn is_sensitive_header_name(name: &str) -> bool {
    matches!(
        name.trim().to_ascii_lowercase().as_str(),
        "authorization"
            | "proxy-authorization"
            | "x-api-key"
            | "api-key"
            | "cookie"
            | "set-cookie"
            | "x-auth-token"
    )
}

fn sanitize_saved_request(req: &mut ApiSavedRequest) {
    if !is_template_only(&req.auth.token) {
        req.auth.token.clear();
    }
    if !is_template_only(&req.auth.password) {
        req.auth.password.clear();
    }
    if !is_template_only(&req.auth.key_value) {
        req.auth.key_value.clear();
    }
    for header in &mut req.headers {
        if is_sensitive_header_name(&header.key) && !is_template_only(&header.value) {
            header.value.clear();
        }
    }
}

fn strip_secret_values(mut ws: ApiWorkspace) -> ApiWorkspace {
    for env in &mut ws.environments {
        for var in &mut env.variables {
            if var.secret {
                var.value.clear();
            }
        }
    }
    for col in &mut ws.collections {
        for req in &mut col.requests {
            sanitize_saved_request(req);
        }
    }
    for entry in &mut ws.history {
        sanitize_saved_request(&mut entry.request);
    }
    if ws.history.len() > MAX_HISTORY_ITEMS {
        ws.history.truncate(MAX_HISTORY_ITEMS);
    }
    ws
}

#[tauri::command]
pub async fn api_client_load_workspace(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<ApiWorkspace, String> {
    require_main_window(&window)?;
    let path = workspace_path(&state);
    tauri::async_runtime::spawn_blocking(move || {
        if !path.exists() {
            return Ok(ApiWorkspace::default());
        }
        let raw =
            fs::read_to_string(&path).map_err(|e| format!("Could not read API workspace: {e}"))?;
        let ws: ApiWorkspace = serde_json::from_str(&raw).unwrap_or_default();
        Ok(ws)
    })
    .await
    .map_err(|_| "Failed loading API workspace.".to_string())?
}

#[tauri::command]
pub async fn api_client_save_workspace(
    window: WebviewWindow,
    state: State<'_, AppState>,
    workspace: ApiWorkspace,
) -> Result<(), String> {
    require_main_window(&window)?;
    let path = workspace_path(&state);
    let sanitized = strip_secret_values(workspace);
    tauri::async_runtime::spawn_blocking(move || {
        let json = serde_json::to_vec_pretty(&sanitized)
            .map_err(|e| format!("Failed serializing API workspace: {e}"))?;
        write_atomic(&path, &json, false, true).map_err(|e| format!("Failed saving workspace: {e}"))
    })
    .await
    .map_err(|_| "Failed saving API workspace.".to_string())?
}

#[tauri::command]
pub async fn api_client_set_env_secret(
    window: WebviewWindow,
    env_id: String,
    var_id: String,
    value: Option<String>,
) -> Result<(), String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let entry = secret_entry(&env_id, &var_id)?;
        match value {
            Some(v) if !v.is_empty() => entry
                .set_password(&v)
                .map_err(|_| "Could not store secret in OS credential store.".to_string()),
            _ => {
                let _ = entry.delete_credential();
                Ok(())
            }
        }
    })
    .await
    .map_err(|_| "Secret store task failed.".to_string())?
}

#[tauri::command]
pub async fn api_client_list_env_secret_ids(
    window: WebviewWindow,
    env_id: String,
    var_ids: Vec<String>,
) -> Result<Vec<String>, String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        Ok(var_ids
            .into_iter()
            .filter(|id| {
                secret_entry(&env_id, id)
                    .ok()
                    .is_some_and(|e| e.get_password().is_ok())
            })
            .collect())
    })
    .await
    .map_err(|_| "Secret lookup failed.".to_string())?
}

/// Replaces `{{VAR}}` placeholders using `vars`. Unknown variables are left intact.
pub(crate) fn interpolate_template(input: &str, vars: &HashMap<String, String>) -> String {
    if !input.contains("{{") {
        return input.to_string();
    }
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        let after_start = &rest[start + 2..];
        if let Some(end) = after_start.find("}}") {
            let key = after_start[..end].trim();
            if let Some(val) = vars.get(key) {
                out.push_str(val);
            } else {
                out.push_str("{{");
                out.push_str(&after_start[..end]);
                out.push_str("}}");
            }
            rest = &after_start[end + 2..];
        } else {
            out.push_str(&rest[start..]);
            rest = "";
        }
    }
    out.push_str(rest);
    out
}

fn build_env_maps(
    env_id: Option<&str>,
    vars: &[ApiKeyValue],
) -> (HashMap<String, String>, HashMap<String, String>) {
    let mut real = HashMap::new();
    let mut masked = HashMap::new();
    for v in vars {
        if !v.enabled || v.key.trim().is_empty() {
            continue;
        }
        let key = v.key.trim().to_string();
        if v.secret {
            let val = env_id
                .and_then(|eid| secret_entry(eid, &v.id).ok())
                .and_then(|e| e.get_password().ok())
                .unwrap_or_default();
            masked.insert(key.clone(), "***".to_string());
            real.insert(key, val);
        } else {
            masked.insert(key.clone(), v.value.clone());
            real.insert(key, v.value.clone());
        }
    }
    (real, masked)
}

#[tauri::command]
pub async fn api_client_send(
    window: WebviewWindow,
    state: State<'_, ApiClientState>,
    request: ApiSendRequest,
) -> Result<ApiSendResponse, String> {
    require_main_window(&window)?;
    let req_id = request.request_id.clone();
    let client = state.client_for(request.request.follow_redirects)?;

    let handle = tokio::spawn(async move {
        let env_vars = request.env_variables.clone();
        let env_id = request.env_id.clone();
        let (vars, masked_vars) = tauri::async_runtime::spawn_blocking(move || {
            build_env_maps(env_id.as_deref(), &env_vars)
        })
        .await
        .map_err(|_| "Failed loading environment variables.".to_string())?;

        let r = request.request;
        let raw_url = interpolate_template(r.url.trim(), &vars);
        let masked_raw_url = interpolate_template(r.url.trim(), &masked_vars);
        let parsed_url =
            reqwest::Url::parse(&raw_url).map_err(|e| format!("Invalid URL \"{masked_raw_url}\": {e}"))?;
        if !matches!(parsed_url.scheme(), "http" | "https") {
            return Err("Only http:// and https:// URLs are supported.".to_string());
        }

        let method = Method::from_bytes(r.method.trim().to_ascii_uppercase().as_bytes())
            .map_err(|_| format!("Unsupported HTTP method: {}", r.method))?;

        let timeout = Duration::from_millis(r.timeout_ms.clamp(1_000, 120_000));

        let mut url = parsed_url;
        let mut masked_url = reqwest::Url::parse(&masked_raw_url).unwrap_or_else(|_| url.clone());
        {
            let mut pairs = url.query_pairs_mut();
            let mut masked_pairs = masked_url.query_pairs_mut();
            for p in &r.params {
                if p.enabled && !p.key.trim().is_empty() {
                    pairs.append_pair(
                        &interpolate_template(p.key.trim(), &vars),
                        &interpolate_template(&p.value, &vars),
                    );
                    masked_pairs.append_pair(
                        &interpolate_template(p.key.trim(), &masked_vars),
                        &interpolate_template(&p.value, &masked_vars),
                    );
                }
            }
            if r.auth.kind == "apiKey"
                && r.auth.add_to == "query"
                && !r.auth.key_name.trim().is_empty()
            {
                pairs.append_pair(
                    &interpolate_template(r.auth.key_name.trim(), &vars),
                    &interpolate_template(&r.auth.key_value, &vars),
                );
                masked_pairs.append_pair(
                    &interpolate_template(r.auth.key_name.trim(), &masked_vars),
                    "***",
                );
            }
        }
        let resolved_url = masked_url.to_string();

        let mut headers = HeaderMap::new();
        for h in &r.headers {
            if !h.enabled || h.key.trim().is_empty() {
                continue;
            }
            let k = interpolate_template(h.key.trim(), &vars);
            let v = interpolate_template(&h.value, &vars);
            let name = HeaderName::from_bytes(k.as_bytes())
                .map_err(|_| format!("Invalid header name: {k}"))?;
            let val =
                HeaderValue::from_str(&v).map_err(|_| format!("Invalid header value for {k}"))?;
            headers.insert(name, val);
        }

        let has_content_type = headers.contains_key(reqwest::header::CONTENT_TYPE);
        let mut builder = client
            .request(method, url)
            .timeout(timeout)
            .headers(headers);

        match r.auth.kind.as_str() {
            "bearer" => {
                let tok = interpolate_template(r.auth.token.trim(), &vars);
                if !tok.is_empty() {
                    builder = builder.bearer_auth(tok);
                }
            }
            "basic" => {
                let user = interpolate_template(&r.auth.username, &vars);
                let pw = interpolate_template(&r.auth.password, &vars);
                builder = builder.basic_auth(user, Some(pw));
            }
            "apiKey" if r.auth.add_to != "query" => {
                let kn = interpolate_template(r.auth.key_name.trim(), &vars);
                let kv = interpolate_template(&r.auth.key_value, &vars);
                if !kn.is_empty() {
                    let name = HeaderName::from_bytes(kn.as_bytes())
                        .map_err(|_| format!("Invalid API key header name: {kn}"))?;
                    let val = HeaderValue::from_str(&kv)
                        .map_err(|_| "Invalid API key header value.".to_string())?;
                    builder = builder.header(name, val);
                }
            }
            _ => {}
        }

        match r.body.mode.as_str() {
            "json" => {
                let body = interpolate_template(&r.body.raw, &vars);
                if !has_content_type {
                    builder = builder.header(reqwest::header::CONTENT_TYPE, "application/json");
                }
                builder = builder.body(body);
            }
            "text" => {
                let body = interpolate_template(&r.body.raw, &vars);
                builder = builder.body(body);
            }
            "form" => {
                let pairs: Vec<(String, String)> = r
                    .body
                    .form
                    .iter()
                    .filter(|kv| kv.enabled && !kv.key.trim().is_empty())
                    .map(|kv| {
                        (
                            interpolate_template(kv.key.trim(), &vars),
                            interpolate_template(&kv.value, &vars),
                        )
                    })
                    .collect();
                builder = builder.form(&pairs);
            }
            "multipart" => {
                let mut form = Form::new();
                for part in &r.body.multipart {
                    if !part.enabled || part.key.trim().is_empty() {
                        continue;
                    }
                    let k = interpolate_template(part.key.trim(), &vars);
                    if part.kind == "file" {
                        let raw_p = part.value.trim();
                        if is_unc_or_device_path(raw_p) {
                            return Err(
                                "Network/UNC file paths are not allowed in multipart uploads."
                                    .to_string(),
                            );
                        }
                        let file_path = PathBuf::from(raw_p);
                        if !file_path.is_absolute() || !file_path.is_file() {
                            return Err(format!("Multipart file not found: {raw_p}"));
                        }
                        let file_size = fs::metadata(&file_path)
                            .map_err(|e| format!("Could not inspect upload file {raw_p}: {e}"))?
                            .len();
                        if file_size > MAX_MULTIPART_FILE_BYTES {
                            return Err(format!(
                                "Multipart file exceeds the 50 MiB upload limit: {raw_p}"
                            ));
                        }
                        let file_name = file_path
                            .file_name()
                            .and_then(|s| s.to_str())
                            .unwrap_or("file")
                            .to_string();
                        let read_path = file_path.clone();
                        let bytes =
                            tauri::async_runtime::spawn_blocking(move || fs::read(&read_path))
                                .await
                                .map_err(|_| format!("Upload read task failed for {raw_p}"))?
                                .map_err(|e| format!("Could not read upload file {raw_p}: {e}"))?;
                        form = form.part(k, Part::bytes(bytes).file_name(file_name));
                    } else {
                        form = form.text(k, interpolate_template(&part.value, &vars));
                    }
                }
                builder = builder.multipart(form);
            }
            _ => {}
        }

        let started = Instant::now();
        let resp = builder
            .send()
            .await
            .map_err(|e| format!("Request failed: {}", e.without_url()))?;
        let status = resp.status().as_u16();
        let status_text = resp.status().canonical_reason().unwrap_or("").to_string();
        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        let resp_headers: Vec<ApiResponseHeader> = resp
            .headers()
            .iter()
            .map(|(k, v)| ApiResponseHeader {
                key: k.to_string(),
                value: v.to_str().unwrap_or("<binary>").to_string(),
            })
            .collect();

        let mut resp = resp;
        let mut buf: Vec<u8> = Vec::new();
        let mut total_bytes = 0usize;
        let mut truncated = false;
        while let Some(chunk) = resp
            .chunk()
            .await
            .map_err(|e| format!("Failed reading response body: {}", e.without_url()))?
        {
            total_bytes = total_bytes.saturating_add(chunk.len());
            if buf.len() < MAX_RESPONSE_PREVIEW_BYTES {
                let remaining = MAX_RESPONSE_PREVIEW_BYTES - buf.len();
                if chunk.len() > remaining {
                    buf.extend_from_slice(&chunk[..remaining]);
                    truncated = true;
                    break;
                }
                buf.extend_from_slice(&chunk);
            } else {
                truncated = true;
                break;
            }
        }
        let duration_ms = started.elapsed().as_millis() as u64;
        let is_binary = content_type.starts_with("image/")
            || content_type.starts_with("audio/")
            || content_type.starts_with("video/")
            || content_type.contains("octet-stream")
            || content_type.contains("application/pdf");
        let body_text = if is_binary {
            format!("[Binary response: {total_bytes} bytes · {content_type}]")
        } else {
            String::from_utf8_lossy(&buf).to_string()
        };

        Ok(ApiSendResponse {
            status,
            status_text,
            duration_ms,
            size_bytes: total_bytes,
            headers: resp_headers,
            content_type,
            body_text,
            is_binary,
            truncated,
            resolved_url,
        })
    });

    if let Ok(mut map) = state.in_flight.lock() {
        map.insert(req_id.clone(), handle.abort_handle());
    }
    let result = handle.await;
    if let Ok(mut map) = state.in_flight.lock() {
        map.remove(&req_id);
    }

    match result {
        Ok(res) => res,
        Err(join_err) if join_err.is_cancelled() => Err("Request cancelled.".to_string()),
        Err(_) => Err("Request task failed unexpectedly.".to_string()),
    }
}

#[tauri::command]
pub fn api_client_cancel(
    window: WebviewWindow,
    state: State<'_, ApiClientState>,
    request_id: String,
) -> Result<bool, String> {
    require_main_window(&window)?;
    Ok(state.cancel(&request_id))
}

#[tauri::command]
pub async fn api_client_save_response(
    window: WebviewWindow,
    output_path: String,
    content: String,
) -> Result<(), String> {
    require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let t = output_path.trim();
        if t.is_empty() || is_unc_or_device_path(t) {
            return Err("Invalid output path.".to_string());
        }
        let p = PathBuf::from(t);
        if !p.is_absolute() {
            return Err("Output path must be absolute.".to_string());
        }
        let guard = crate::vault_guard::commit();
        guard.ensure_saved(&p)?;
        write_atomic(&p, content.as_bytes(), false, false)
            .map_err(|e| format!("Failed saving response: {e}"))
    })
    .await
    .map_err(|_| "Failed saving response.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn interpolates_template_variables_safely() {
        let mut vars = HashMap::new();
        vars.insert("BASE".into(), "http://localhost:8080".into());
        vars.insert("TOKEN".into(), "abc123".into());
        assert_eq!(
            interpolate_template("{{BASE}}/items?t={{TOKEN}}&keep={{UNKNOWN}}", &vars),
            "http://localhost:8080/items?t=abc123&keep={{UNKNOWN}}"
        );
        assert_eq!(
            interpolate_template("plain {{unclosed", &vars),
            "plain {{unclosed"
        );
    }

    #[tokio::test]
    async fn loopback_http_get_and_post_round_trip() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 2048];
            let n = sock.read(&mut buf).await.unwrap();
            let req_text = String::from_utf8_lossy(&buf[..n]);
            assert!(req_text.contains("POST /echo HTTP/1.1"));
            assert!(req_text.to_ascii_lowercase().contains("x-demo: luremo"));
            let body = r#"{"ok":true,"echo":"hi"}"#;
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            sock.write_all(resp.as_bytes()).await.unwrap();
        });

        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let res = client
            .post(format!("http://{addr}/echo"))
            .header("X-Demo", "luremo")
            .body(r#"{"msg":"hi"}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(res.status().as_u16(), 200);
        let text = res.text().await.unwrap();
        assert!(text.contains(r#""ok":true"#));
        server.await.unwrap();
    }

    #[tokio::test]
    async fn bounded_chunk_reader_truncates_large_payload() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let oversized_len = MAX_RESPONSE_PREVIEW_BYTES + 2048;

        let server = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut req_buf = [0u8; 512];
            let _ = sock.read(&mut req_buf).await;
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: {oversized_len}\r\nConnection: close\r\n\r\n"
            );
            let _ = sock.write_all(header.as_bytes()).await;
            let chunk = vec![b'a'; 65_536];
            let mut sent = 0usize;
            while sent < oversized_len {
                let to_send = (oversized_len - sent).min(chunk.len());
                if sock.write_all(&chunk[..to_send]).await.is_err() {
                    break;
                }
                sent += to_send;
            }
        });

        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let mut resp = client
            .get(format!("http://{addr}/big"))
            .send()
            .await
            .unwrap();
        let mut buf = Vec::new();
        let mut truncated = false;
        while let Some(chunk) = resp.chunk().await.unwrap() {
            if buf.len() < MAX_RESPONSE_PREVIEW_BYTES {
                let rem = MAX_RESPONSE_PREVIEW_BYTES - buf.len();
                if chunk.len() > rem {
                    buf.extend_from_slice(&chunk[..rem]);
                    truncated = true;
                    break;
                }
                buf.extend_from_slice(&chunk);
            } else {
                truncated = true;
                break;
            }
        }
        assert!(truncated);
        assert_eq!(buf.len(), MAX_RESPONSE_PREVIEW_BYTES);
        server.await.unwrap();
    }

    #[test]
    fn strip_secret_values_clears_raw_auth_headers_and_history_secrets() {
        let make_req = || ApiSavedRequest {
            id: "r1".into(),
            name: "Test".into(),
            method: "GET".into(),
            url: "https://example.com".into(),
            params: vec![],
            headers: vec![
                ApiKeyValue {
                    id: "h1".into(),
                    key: "Authorization".into(),
                    value: "Bearer super-secret".into(),
                    enabled: true,
                    secret: false,
                },
                ApiKeyValue {
                    id: "h2".into(),
                    key: "X-API-Key".into(),
                    value: "{{API_KEY}}".into(),
                    enabled: true,
                    secret: false,
                },
                ApiKeyValue {
                    id: "h3".into(),
                    key: "Content-Type".into(),
                    value: "application/json".into(),
                    enabled: true,
                    secret: false,
                },
            ],
            auth: ApiAuthConfig {
                kind: "bearer".into(),
                token: "raw-bearer-token".into(),
                username: "alice".into(),
                password: "raw-password".into(),
                key_name: "X-API-Key".into(),
                key_value: "raw-key".into(),
                add_to: "header".into(),
            },
            body: ApiBodyConfig::default(),
            timeout_ms: 30_000,
            follow_redirects: true,
        };

        let mut placeholder_req = make_req();
        placeholder_req.auth.token = "{{API_TOKEN}}".into();
        placeholder_req.auth.password = "{{API_PASS}}".into();
        placeholder_req.auth.key_value = "{{API_KEY}}".into();
        placeholder_req.headers[0].value = "Bearer {{API_TOKEN}}".into();

        let ws = ApiWorkspace {
            collections: vec![ApiCollection {
                id: "c1".into(),
                name: "Col".into(),
                requests: vec![make_req(), placeholder_req],
            }],
            environments: vec![ApiEnvironment {
                id: "e1".into(),
                name: "Prod".into(),
                variables: vec![ApiKeyValue {
                    id: "v1".into(),
                    key: "API_TOKEN".into(),
                    value: "do-not-save".into(),
                    enabled: true,
                    secret: true,
                }],
            }],
            active_env_id: Some("e1".into()),
            history: vec![ApiHistoryEntry {
                id: "hist1".into(),
                timestamp: 1,
                status: Some(200),
                duration_ms: Some(12),
                request: make_req(),
            }],
        };

        let cleaned = strip_secret_values(ws);
        assert_eq!(cleaned.environments[0].variables[0].value, "");

        let raw = &cleaned.collections[0].requests[0];
        assert_eq!(raw.auth.token, "");
        assert_eq!(raw.auth.password, "");
        assert_eq!(raw.auth.key_value, "");
        assert_eq!(raw.headers[0].value, "");
        assert_eq!(raw.headers[1].value, "{{API_KEY}}");
        assert_eq!(raw.headers[2].value, "application/json");

        let templated = &cleaned.collections[0].requests[1];
        assert_eq!(templated.auth.token, "{{API_TOKEN}}");
        assert_eq!(templated.auth.password, "{{API_PASS}}");
        assert_eq!(templated.auth.key_value, "{{API_KEY}}");
        assert_eq!(templated.headers[0].value, "Bearer {{API_TOKEN}}");

        let hist = &cleaned.history[0].request;
        assert_eq!(hist.auth.token, "");
        assert_eq!(hist.auth.password, "");
        assert_eq!(hist.auth.key_value, "");
        assert_eq!(hist.headers[0].value, "");
    }

    #[test]
    fn interpolate_template_masks_secret_env_vars_for_display() {
        let mut masked = HashMap::new();
        masked.insert("HOST".to_string(), "api.example.com".to_string());
        masked.insert("TOKEN".to_string(), "***".to_string());
        let url = interpolate_template("https://{{HOST}}/v1/items?token={{TOKEN}}", &masked);
        assert_eq!(url, "https://api.example.com/v1/items?token=***");
    }
}
