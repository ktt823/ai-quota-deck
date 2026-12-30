//! Optional quota hub: an always-on Mac that reads every quota once, for all of
//! the user's computers. See mac-hub/ and ARCHITECTURE.md §6.
//!
//! Claude and Gemini arrive exactly as the Browser Bridge pushes them, so they
//! go through the same checks into the same browser cache, and everything after
//! that point works as if the tab were open here. Codex and Antigravity arrive
//! as finished windows and are kept in memory.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::native_host;
use crate::quota::{now, ProviderQuota, QuotaWindow};

const DEFAULT_PORT: u16 = 8787;
const TIMEOUT: Duration = Duration::from_secs(5);
/// One request serves every provider.
const MIN_INTERVAL: Duration = Duration::from_secs(15);
const MAX_RESPONSE_BYTES: u64 = 512 * 1024;
/// The hub asks every five minutes; two missed rounds is stale.
const FRESH_MAX_AGE_SECONDS: i64 = 15 * 60;
const MAX_WINDOWS: usize = 8;
const MAX_LABEL_CHARS: usize = 60;
const MAX_ALERTS: usize = 50;
const MAX_ALERT_CHARS: usize = 200;

static SYNC_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static LAST_SYNC: Mutex<Option<Instant>> = Mutex::new(None);
static READINGS: LazyLock<Mutex<HashMap<String, CliPush>>> = LazyLock::new(Mutex::default);

#[derive(Clone, Deserialize)]
struct CliPush {
    version: u32,
    provider: String,
    observed_at: i64,
    payload: CliPayload,
}

#[derive(Clone, Deserialize)]
struct CliPayload {
    plan: Option<String>,
    windows: Vec<QuotaWindow>,
}

/// Something the hub decided is worth telling the user. It decides once for
/// all computers; this PC only shows it.
#[derive(Clone, Deserialize, Serialize)]
pub struct Alert {
    id: String,
    at: i64,
    kind: String,
    provider: String,
    text: String,
}

#[derive(Default, Serialize)]
pub struct HubStatus {
    alerts: Vec<Alert>,
    /// Consecutive checks that did not reach the hub.
    misses: u32,
}

static STATUS: Mutex<HubStatus> = Mutex::new(HubStatus {
    alerts: Vec::new(),
    misses: 0,
});

#[derive(Deserialize)]
struct Snapshot {
    version: u32,
    providers: Providers,
    /// Absent from hubs older than 0.7.
    #[serde(default)]
    alerts: Vec<Alert>,
}

#[derive(Deserialize)]
struct Providers {
    claude: Option<Value>,
    gemini: Option<Value>,
    codex: Option<Value>,
    antigravity: Option<Value>,
}

/// `host` or `host:port` as typed, pasted as a URL or not. `None` when empty.
pub fn normalize(typed: &str) -> Result<Option<String>, String> {
    let typed = typed.trim();
    let typed = typed.strip_prefix("http://").unwrap_or(typed);
    let typed = typed.trim_end_matches('/');
    if typed.is_empty() {
        return Ok(None);
    }
    let (host, port) = match typed.split_once(':') {
        Some((host, port)) => (host, port.parse().map_err(|_| "位址的連接埠不正確")?),
        None => (typed, DEFAULT_PORT),
    };
    let valid = !host.is_empty()
        && host
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || matches!(char, '.' | '-'));
    if !valid || port == 0 {
        return Err("位址格式不正確，例如 100.101.102.103".to_string());
    }
    Ok(Some(format!("{host}:{port}")))
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(TIMEOUT)
        // The hub is on the tailnet; a system proxy could not reach it.
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| error.to_string())
}

/// Reads the hub and stores what is newer. Also how a new address is tried out.
pub async fn read(address: &str) -> Result<(), String> {
    let response = client()?
        .get(format!("http://{address}/quota.json"))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| "連不到 Mac，請確認兩台的 Tailscale 都已連線".to_string())?;
    if response
        .content_length()
        .is_none_or(|length| length > MAX_RESPONSE_BYTES)
    {
        return Err("這個位址不是 AI 額度中心".to_string());
    }
    let snapshot: Snapshot = response
        .json()
        .await
        .map_err(|_| "這個位址不是 AI 額度中心".to_string())?;
    if snapshot.version != 1 {
        return Err("Mac 上的 AI 額度中心版本不相容，請更新".to_string());
    }
    for (provider, push) in [
        ("claude", snapshot.providers.claude),
        ("gemini", snapshot.providers.gemini),
    ] {
        if let Some(push) = push {
            // One unusable reading must not hide the other.
            let _ = native_host::store_if_newer(provider, &push);
        }
    }
    if let Ok(mut readings) = READINGS.lock() {
        for push in [snapshot.providers.codex, snapshot.providers.antigravity] {
            if let Some(push) = push.and_then(|push| serde_json::from_value::<CliPush>(push).ok()) {
                readings.insert(push.provider.clone(), push);
            }
        }
    }
    let mut alerts = snapshot.alerts;
    alerts.retain(|alert| alert.text.chars().count() <= MAX_ALERT_CHARS);
    let surplus = alerts.len().saturating_sub(MAX_ALERTS);
    alerts.drain(..surplus);
    if let Ok(mut status) = STATUS.lock() {
        *status = HubStatus { alerts, misses: 0 };
    }
    Ok(())
}

pub async fn sync(address: Option<String>) {
    let Some(address) = address else { return };
    let _guard = SYNC_LOCK.lock().await;
    let recent = LAST_SYNC
        .lock()
        .is_ok_and(|last| last.is_some_and(|at| at.elapsed() < MIN_INTERVAL));
    if recent {
        return;
    }
    // Unreachable is normal while the PC is offline; the cards show their age.
    if read(&address).await.is_err() {
        if let Ok(mut status) = STATUS.lock() {
            status.misses = status.misses.saturating_add(1);
        }
    }
    if let Ok(mut last) = LAST_SYNC.lock() {
        *last = Some(Instant::now());
    }
}

/// `None` when no hub is set up.
pub fn status(address: Option<String>) -> Option<HubStatus> {
    address?;
    let status = STATUS.lock().ok()?;
    Some(HubStatus {
        alerts: status.alerts.clone(),
        misses: status.misses,
    })
}

/// The hub's reading of a provider it asks through an official CLI, while it is
/// fresh. `None` leaves the question to this PC.
pub fn reading(address: Option<String>, provider: &'static str) -> Option<ProviderQuota> {
    address?;
    let push = READINGS.lock().ok()?.get(provider)?.clone();
    quota(provider, push, now())
}

fn quota(provider: &'static str, push: CliPush, current_time: i64) -> Option<ProviderQuota> {
    let age = current_time.checked_sub(push.observed_at)?;
    if push.version != 1 || push.provider != provider || !(-60..=FRESH_MAX_AGE_SECONDS).contains(&age)
    {
        return None;
    }
    let mut windows = push.payload.windows;
    windows.truncate(MAX_WINDOWS);
    windows.retain(|window| {
        (0.0..=100.0).contains(&window.percent)
            && window.label.chars().count() <= MAX_LABEL_CHARS
            && window.resets_at.is_none_or(|reset| reset > current_time)
    });
    if windows.is_empty() {
        return None;
    }
    let mut quota = ProviderQuota::ok(provider, push.payload.plan, windows);
    if let ProviderQuota::Ok { fetched_at, .. } = &mut quota {
        *fetched_at = push.observed_at;
    }
    Some(quota)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_an_address_the_way_people_type_it() {
        let normalized = |typed| normalize(typed).unwrap();
        assert_eq!(normalized("  "), None);
        assert_eq!(normalized("100.1.2.3").unwrap(), "100.1.2.3:8787");
        assert_eq!(normalized("http://100.1.2.3:8787/").unwrap(), "100.1.2.3:8787");
        assert_eq!(normalized("mac-mini.tail1.ts.net:90").unwrap(), "mac-mini.tail1.ts.net:90");
        for wrong in ["https://x", "a/b", "user@host", "host:0", "host:x", "a b"] {
            assert!(normalize(wrong).is_err(), "{wrong}");
        }
    }

    #[test]
    fn a_cli_reading_is_used_only_while_fresh_and_sound() {
        let push = |observed_at: i64, percent: f64| -> CliPush {
            serde_json::from_value(serde_json::json!({
                "version": 1, "provider": "codex", "observed_at": observed_at,
                "payload": { "plan": "Plus", "windows": [{
                    "label": "Session (5h)", "percent": percent, "resets_at": 20_000,
                    "window_seconds": 18_000, "severity": null
                }] }
            }))
            .unwrap()
        };
        assert!(matches!(
            quota("codex", push(10_000, 12.0), 10_100),
            Some(ProviderQuota::Ok { fetched_at: 10_000, stale: None, .. })
        ));
        assert!(quota("codex", push(10_000, 12.0), 11_000).is_none());
        assert!(quota("codex", push(19_990, 12.0), 20_000).is_none());
        assert!(quota("codex", push(10_000, 120.0), 10_100).is_none());
        assert!(quota("antigravity", push(10_000, 12.0), 10_100).is_none());
    }

    /// Against a running hub: `QUOTA_HUB=127.0.0.1:8787 cargo test -- --ignored live_hub`.
    #[test]
    #[ignore]
    fn live_hub_round_trip() {
        let address = std::env::var("QUOTA_HUB").unwrap();
        tauri::async_runtime::block_on(async {
            read(&address).await.unwrap();
            assert!(reading(Some(address), "antigravity").is_some());
        });
        assert!(native_host::cache_exists("claude").unwrap());
        assert!(native_host::cache_exists("gemini").unwrap());
    }
}
