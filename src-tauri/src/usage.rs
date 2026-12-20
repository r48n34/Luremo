use serde_json::{json, Value};
use std::{process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
};

const PROVIDERS: [&str; 5] = ["go", "command", "claude", "openai", "router"];
fn entry(provider: &str) -> Result<keyring::Entry, String> {
    if !PROVIDERS.contains(&provider) {
        return Err("Unknown credential".into());
    }
    #[cfg(not(test))]
    let service = "dev-rbox";
    #[cfg(test)]
    let service = &format!("dev-rbox-test-{}", std::process::id());
    keyring::Entry::new(service, &format!("usage_{provider}"))
        .map_err(|_| "Credential store unavailable".into())
}

#[tauri::command]
pub async fn usage_keys() -> Vec<String> {
    PROVIDERS
        .iter()
        .filter(|p| entry(p).ok().is_some_and(|e| e.get_password().is_ok()))
        .map(|s| s.to_string())
        .collect()
}

#[tauri::command]
pub async fn set_usage_key(provider: String, key: Option<String>) -> Result<(), String> {
    let store = entry(&provider)?;
    match key {
        Some(k) if !k.trim().is_empty() => store.set_password(k.trim()),
        Some(_) => return Err("Enter an API key".into()),
        None => store.delete_credential(),
    }
    .map_err(|_| "Could not update the OS credential store".into())
}

fn cli(name: &str) -> Command {
    let mut cmd = Command::new(name);
    cmd.kill_on_drop(true)
        .stderr(Stdio::null())
        .stdout(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd
}

async fn codex() -> Result<Value, String> {
    let mut child = cli("codex")
        .arg("app-server")
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|_| "Install Codex CLI and sign in first")?;
    let mut input = child.stdin.take().ok_or("Missing stdin")?;
    let mut lines = BufReader::new(child.stdout.take().ok_or("Missing stdout")?).lines();
    input.write_all(b"{\"id\":1,\"method\":\"initialize\",\"params\":{\"clientInfo\":{\"name\":\"dev-rbox\",\"version\":\"1\"}}}\n").await.map_err(|_|"Codex initialization failed")?;
    while let Ok(Some(line)) = lines.next_line().await {
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if v["id"] == 1 {
            input.write_all(b"{\"method\":\"initialized\"}\n{\"id\":2,\"method\":\"account/rateLimits/read\"}\n").await.map_err(|_|"Could not request rate limits")?;
        } else if v["id"] == 2 {
            return Ok(v["result"]["rateLimits"].clone());
        }
    }
    Err("Sign in with the Codex CLI to view limits".into())
}

async fn fetch(provider: &str) -> Result<Value, String> {
    if provider == "codex" {
        return codex().await;
    }
    if provider == "agy" {
        let out = cli("agy")
            .args(["usage", "--json"])
            .output()
            .await
            .map_err(|_| "Install Antigravity CLI to view quota")?;
        if !out.status.success() {
            return Err("Sign in with agy and try again".into());
        }
        return serde_json::from_slice(&out.stdout)
            .map_err(|_| "Update agy to a version supporting usage --json".into());
    }
    let key = entry(provider)?
        .get_password()
        .map_err(|_| "Save a key to connect this provider")?;
    let today = chrono::Utc::now()
        .date_naive()
        .and_hms_opt(0, 0, 0)
        .unwrap()
        .and_utc();
    let url = match provider {
        "go" => "https://opencode.ai/inference/go/v1/usage".to_string(),
        "command" => "https://api.commandcode.ai/alpha/usage/summary".to_string(),
        "router" => "https://openrouter.ai/api/v1/key".to_string(),
        "openai" => format!(
            "https://api.openai.com/v1/organization/usage/completions?start_time={}&bucket_width=1d",
            today.timestamp()
        ),
        "claude" => format!(
            "https://api.anthropic.com/v1/organizations/usage_report/messages?starting_at={}&bucket_width=1d",
            today.format("%Y-%m-%dT00:00:00Z")
        ),
        _ => return Err("Unknown provider".into()),
    };
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Could not initialize client")?;
    let req = client.get(url);
    let req = if provider == "claude" {
        req.header("x-api-key", key)
            .header("anthropic-version", "2023-06-01")
    } else {
        req.bearer_auth(key)
    };
    let res = req
        .send()
        .await
        .map_err(|_| "Provider unreachable. Check your connection.")?;
    if !res.status().is_success() {
        return Err(format!(
            "Provider returned HTTP {}. Check key permissions and account access.",
            res.status().as_u16()
        ));
    }
    res.json()
        .await
        .map_err(|_| "Unexpected usage response".into())
}

fn array(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn metrics(p: &str, v: &Value) -> Vec<Value> {
    let mut rows = vec![];
    let mut add = |label: &str, value: Option<f64>, unit: &str, reset: &Value| {
        if let Some(value) = value {
            rows.push(json!({"label":label,"value":value,"unit":unit,"reset":reset}));
        }
    };
    match p {
        "go" => {
            for k in ["rolling", "weekly", "monthly"] {
                let m = &v["usage"][k];
                add(k, m["percent"].as_f64(), "%", &m["resetsAt"]);
            }
        }
        "codex" => {
            for k in ["primary", "secondary"] {
                let m = &v[k];
                let label = match m["windowDurationMins"].as_i64() {
                    Some(300) => "5 hours",
                    Some(10080) => "Weekly",
                    _ => k,
                };
                add(label, m["usedPercent"].as_f64(), "%", &m["resetsAt"]);
            }
        }
        "agy" => {
            for group in array(&v["command"]["data"]["groups"]) {
                for b in array(&group["buckets"]) {
                    let label = format!(
                        "{} · {}",
                        group["name"].as_str().unwrap_or("Model"),
                        b["name"].as_str().unwrap_or("Quota")
                    );
                    add(
                        &label,
                        b["remaining_fraction"].as_f64().map(|n| 100. * (1. - n)),
                        "%",
                        &b["reset_time"],
                    );
                }
            }
        }
        "router" => {
            add(
                "Total spend",
                v["data"]["usage"].as_f64(),
                "USD",
                &Value::Null,
            );
            add(
                "Remaining",
                v["data"]["limit_remaining"].as_f64(),
                "USD",
                &Value::Null,
            );
        }
        "command" => {
            add(
                "Period tokens",
                v["totalTokens"].as_f64(),
                "tokens",
                &Value::Null,
            );
            add(
                "Period requests",
                v["totalCount"].as_f64(),
                "requests",
                &Value::Null,
            );
            add("Period cost", v["totalCost"].as_f64(), "USD", &Value::Null);
        }
        "claude" | "openai" => {
            if !v["data"].is_array() {
                return rows;
            }
            let mut input = 0.;
            let mut output = 0.;
            for r in array(&v["data"]).iter().flat_map(|d| array(&d["results"])) {
                input += r["input_tokens"].as_f64().unwrap_or_default()
                    + r["uncached_input_tokens"].as_f64().unwrap_or_default()
                    + r["cache_read_input_tokens"].as_f64().unwrap_or_default()
                    + r["cache_creation"]["ephemeral_5m_input_tokens"]
                        .as_f64()
                        .unwrap_or_default()
                    + r["cache_creation"]["ephemeral_1h_input_tokens"]
                        .as_f64()
                        .unwrap_or_default();
                output += r["output_tokens"].as_f64().unwrap_or_default();
            }
            add("Input today (UTC)", Some(input), "tokens", &Value::Null);
            add("Output today (UTC)", Some(output), "tokens", &Value::Null);
        }
        _ => {}
    }
    rows
}

#[tauri::command]
pub async fn read_usage(provider: String) -> Result<Vec<Value>, String> {
    let data = tokio::time::timeout(Duration::from_secs(20), fetch(&provider))
        .await
        .map_err(|_| "Usage request timed out")??;
    let rows = metrics(&provider, &data);
    if rows.is_empty() {
        return Err("No usage data available. Check your subscription or CLI sign-in.".into());
    }
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[tokio::test]
    async fn local_credential_lifecycle() {
        let token = uuid::Uuid::new_v4().to_string();
        set_usage_key("go".into(), Some(token.clone()))
            .await
            .unwrap();
        let listed = usage_keys().await;
        let stored = entry("go").unwrap().get_password();
        set_usage_key("go".into(), None).await.unwrap();
        assert_eq!(listed, ["go"]);
        assert_eq!(stored.unwrap(), token);
        assert!(usage_keys().await.is_empty());
    }

    #[test]
    fn provider_shapes() {
        assert_eq!(
            metrics("go", &json!({"usage":{"weekly":{"percent":13}}}))[0]["value"],
            13.
        );
        assert_eq!(
            metrics("router", &json!({"data":{"usage":23}}))[0]["value"],
            23.
        );
        assert_eq!(
            metrics("command", &json!({"totalCount":33}))[0]["value"],
            33.
        );
        for p in ["openai", "claude"] {
            assert_eq!(
                metrics(
                    p,
                    &json!({"data":[{"results":[{"output_tokens":40},{"output_tokens":10}]}]})
                )[1]["value"],
                50.
            );
        }
        assert!(entry("github").is_err());
    }
    #[tokio::test]
    #[ignore = "requires local CLI sign-in"]
    async fn live_cli() {
        for p in ["agy", "codex"] {
            let rows = read_usage(p.into()).await.unwrap();
            assert!(!rows.is_empty());
            println!("{p}: {} usage windows", rows.len());
        }
    }
}
