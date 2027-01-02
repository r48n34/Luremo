use crate::auth::APP_USER_AGENT;
use reqwest::redirect::Policy;
use std::sync::OnceLock;
use std::time::Duration;

pub(crate) fn http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(Duration::from_secs(60))
                .user_agent(APP_USER_AGENT)
                .build()
                .map_err(|e| format!("Failed to initialize HTTP client: {}", e))
        })
        .as_ref()
        .map_err(Clone::clone)
}

pub(crate) fn usage_http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .redirect(Policy::none())
                .timeout(Duration::from_secs(20))
                .build()
                .map_err(|_| "Could not initialize client".to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}

pub(crate) fn bookmark_http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(Duration::from_secs(6))
                .redirect(Policy::limited(5))
                .user_agent(APP_USER_AGENT)
                .build()
                .map_err(|e| format!("Failed to initialize HTTP client: {}", e))
        })
        .as_ref()
        .map_err(Clone::clone)
}
