use crate::auth::APP_USER_AGENT;
use reqwest::header::{ACCEPT, CONTENT_TYPE, USER_AGENT};
use reqwest::redirect::Policy;
use std::sync::OnceLock;
use std::time::Duration;

const MAX_BOOKMARK_URL_LEN: usize = 2048;
const MAX_TITLE_FETCH_BYTES: usize = 128 * 1024;
const MAX_TITLE_LEN: usize = 200;
const FETCH_TIMEOUT_SECS: u64 = 6;
const MAX_REDIRECTS: usize = 5;

fn bookmark_http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(Duration::from_secs(FETCH_TIMEOUT_SECS))
                .redirect(Policy::limited(MAX_REDIRECTS))
                .user_agent(APP_USER_AGENT)
                .build()
                .map_err(|e| format!("Failed to initialize HTTP client: {}", e))
        })
        .as_ref()
        .map_err(Clone::clone)
}

fn validate_fetch_url(raw_url: &str) -> Result<reqwest::Url, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_BOOKMARK_URL_LEN {
        return Err("Please enter a valid http:// or https:// URL.".to_string());
    }
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| "Please enter a valid http:// or https:// URL.".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err("Only http:// and https:// URLs are supported.".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("URLs with embedded credentials are not supported.".to_string());
    }
    Ok(parsed)
}

fn is_html_content_type(content_type: Option<&str>) -> bool {
    let Some(ct) = content_type else {
        return true;
    };
    let lower = ct.to_ascii_lowercase();
    lower.contains("text/html") || lower.contains("application/xhtml+xml")
}

fn decode_html_entities(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(amp_idx) = rest.find('&') {
        out.push_str(&rest[..amp_idx]);
        let after = &rest[amp_idx + 1..];
        let Some(semi_idx) = after.find(';') else {
            out.push('&');
            rest = after;
            continue;
        };
        if semi_idx == 0 || semi_idx > 12 {
            out.push('&');
            rest = after;
            continue;
        }
        let entity = &after[..semi_idx];
        let decoded = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some(' '),
            "ndash" => Some('–'),
            "mdash" => Some('—'),
            "hellip" => Some('…'),
            "lsquo" => Some('‘'),
            "rsquo" => Some('’'),
            "ldquo" => Some('“'),
            "rdquo" => Some('”'),
            _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                u32::from_str_radix(&entity[2..], 16)
                    .ok()
                    .and_then(char::from_u32)
            }
            _ if entity.starts_with('#') => {
                entity[1..].parse::<u32>().ok().and_then(char::from_u32)
            }
            _ => None,
        };
        if let Some(ch) = decoded {
            out.push(ch);
            rest = &after[semi_idx + 1..];
        } else {
            out.push('&');
            rest = after;
        }
    }
    out.push_str(rest);
    out
}

fn clean_title(raw: &str) -> Option<String> {
    let decoded = decode_html_entities(raw);
    let collapsed = decoded.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim();
    if trimmed.is_empty() {
        return None;
    }
    let truncated: String = trimmed.chars().take(MAX_TITLE_LEN).collect();
    Some(truncated)
}

fn extract_tag_attr(tag: &str, attr_name: &str) -> Option<String> {
    // Use ASCII lowercase for byte-offset-preserving case-insensitive scanning.
    let lower = tag.to_ascii_lowercase();
    let needle = attr_name.to_ascii_lowercase();
    let mut offset = 0;
    while let Some(pos) = lower[offset..].find(&needle) {
        let start = offset + pos;
        let prev_ok = start == 0
            || lower.as_bytes()[start - 1].is_ascii_whitespace()
            || lower.as_bytes()[start - 1] == b'<';
        let after_name = start + needle.len();
        if !prev_ok {
            offset = after_name;
            continue;
        }
        let rest = &lower[after_name..];
        let trimmed_ws = rest.len() - rest.trim_start().len();
        let after_ws = after_name + trimmed_ws;
        if !tag[after_ws..].starts_with('=') {
            offset = after_name;
            continue;
        }
        let val_start_raw = after_ws + 1;
        let val_ws = tag[val_start_raw..].len() - tag[val_start_raw..].trim_start().len();
        let val_pos = val_start_raw + val_ws;
        let val_rest = &tag[val_pos..];
        if let Some(quote) = val_rest.as_bytes().first().copied() {
            if quote == b'"' || quote == b'\'' {
                let inner = &val_rest[1..];
                if let Some(end) = inner.find(quote as char) {
                    return Some(inner[..end].to_string());
                }
                return None;
            }
        }
        let end = val_rest
            .find(|c: char| c.is_ascii_whitespace() || c == '>' || c == '/')
            .unwrap_or(val_rest.len());
        return Some(val_rest[..end].to_string());
    }
    None
}

fn extract_meta_title(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let mut offset = 0;
    while let Some(rel) = lower[offset..].find("<meta") {
        let start = offset + rel;
        let after_name = start + 5;
        let boundary_ok = lower
            .as_bytes()
            .get(after_name)
            .is_some_and(|b| b.is_ascii_whitespace());
        if !boundary_ok {
            offset = after_name;
            continue;
        }
        let Some(end_rel) = html[after_name..].find('>') else {
            break;
        };
        let tag = &html[start..=after_name + end_rel];
        offset = after_name + end_rel + 1;
        let prop = extract_tag_attr(tag, "property")
            .map(|v| v.to_ascii_lowercase())
            .unwrap_or_default();
        let name = extract_tag_attr(tag, "name")
            .map(|v| v.to_ascii_lowercase())
            .unwrap_or_default();
        if prop == "og:title" || name == "twitter:title" || name == "title" {
            if let Some(content) = extract_tag_attr(tag, "content") {
                if let Some(title) = clean_title(&content) {
                    return Some(title);
                }
            }
        }
    }
    None
}

pub fn extract_html_title(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let mut offset = 0;
    while let Some(rel) = lower[offset..].find("<title") {
        let start = offset + rel;
        let after_name = start + 6;
        let next = lower.as_bytes().get(after_name).copied();
        if !matches!(
            next,
            Some(b'>') | Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r')
        ) {
            offset = after_name;
            continue;
        }
        let Some(gt_rel) = lower[after_name..].find('>') else {
            break;
        };
        let content_start = after_name + gt_rel + 1;
        let Some(close_rel) = lower[content_start..].find("</title") else {
            break;
        };
        let raw_inner = &html[content_start..content_start + close_rel];
        if let Some(title) = clean_title(raw_inner) {
            return Some(title);
        }
        offset = content_start + close_rel + 7;
    }
    extract_meta_title(html)
}

pub async fn fetch_url_title(raw_url: &str) -> Result<String, String> {
    let url = validate_fetch_url(raw_url)?;
    let client = bookmark_http_client()?;
    let mut resp = client
        .get(url)
        .header(USER_AGENT, APP_USER_AGENT)
        .header(ACCEPT, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1")
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "Timed out fetching title from that URL.".to_string()
            } else {
                format!("Could not reach URL: {}", e)
            }
        })?;

    let status = resp.status();
    if !status.is_success() {
        return Err(format!("Could not fetch title (HTTP {}).", status.as_u16()));
    }

    let content_type = resp
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok());
    if !is_html_content_type(content_type) {
        return Err("That URL does not return an HTML page.".to_string());
    }

    let mut buf = Vec::with_capacity(16 * 1024);
    while buf.len() < MAX_TITLE_FETCH_BYTES {
        let Some(chunk) = resp
            .chunk()
            .await
            .map_err(|e| format!("Failed reading page content: {}", e))?
        else {
            break;
        };
        let remaining = MAX_TITLE_FETCH_BYTES - buf.len();
        let take = chunk.len().min(remaining);
        buf.extend_from_slice(&chunk[..take]);

        // Stop downloading as soon as the closing </head> tag arrives
        let preview = String::from_utf8_lossy(&buf);
        if preview.to_ascii_lowercase().contains("</head>") {
            break;
        }
    }

    let html = String::from_utf8_lossy(&buf);
    extract_html_title(&html).ok_or_else(|| "No title found on that page.".to_string())
}

#[tauri::command]
pub async fn fetch_bookmark_title(
    window: tauri::WebviewWindow,
    url: String,
) -> Result<String, String> {
    crate::require_main_window(&window)?;
    fetch_url_title(&url).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_standard_and_multiline_titles_with_entities() {
        let html = r#"
            <!doctype html>
            <html><head>
                <TITLE lang="en">
                    Rust &amp; Tauri &mdash; Docs &#39;26&#x21;
                </TITLE>
            </head></html>
        "#;
        assert_eq!(
            extract_html_title(html).as_deref(),
            Some("Rust & Tauri — Docs '26!")
        );
    }

    #[test]
    fn ignores_title_prefix_tags_and_falls_back_to_og_title() {
        let html = r#"
            <html><head>
                <titlebar>Not the title</titlebar>
                <title>   </title>
                <meta property="og:title" content="OpenGraph &quot;Title&quot;" />
            </head></html>
        "#;
        assert_eq!(
            extract_html_title(html).as_deref(),
            Some("OpenGraph \"Title\"")
        );
    }

    #[test]
    fn validates_fetch_urls_safely() {
        assert!(validate_fetch_url("https://github.com/openai").is_ok());
        assert!(validate_fetch_url("http://localhost:3000/docs").is_ok());
        assert!(validate_fetch_url("javascript:alert(1)").is_err());
        assert!(validate_fetch_url("file:///etc/passwd").is_err());
        assert!(validate_fetch_url("https://user:pass@example.com").is_err());
    }
}
