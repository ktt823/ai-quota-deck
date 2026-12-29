//! Optional quota hub: an always-on Mac that keeps claude.ai and Gemini open so
//! this PC does not have to. See mac-hub/ and ARCHITECTURE.md §6.
//!
//! What the hub returns is exactly what the Browser Bridge pushes, so it goes
//! through the same checks into the same browser cache, and everything after
//! that point works as if the tab were open here. In the other direction the
//! deck shares its Codex-style readings, so the hub's phone page can show them.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::Value;

use crate::native_host;
use crate::quota::ProviderQuota;

const DEFAULT_PORT: u16 = 8787;
const TIMEOUT: Duration = Duration::from_secs(5);
/// Claude and Gemini are read together; one request serves both.
const MIN_INTERVAL: Duration = Duration::from_secs(15);
const MAX_RESPONSE_BYTES: u64 = 512 * 1024;

static SYNC_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static LAST_SYNC: Mutex<Option<Instant>> = Mutex::new(None);

#[derive(Deserialize)]
struct Snapshot {
    version: u32,
    providers: Providers,
}

#[derive(Deserialize)]
struct Providers {
    claude: Option<Value>,
    gemini: Option<Value>,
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
    let _ = read(&address).await;
    if let Ok(mut last) = LAST_SYNC.lock() {
        *last = Some(Instant::now());
    }
}

fn shared(quota: &ProviderQuota) -> Option<Value> {
    let ProviderQuota::Ok {
        provider,
        plan,
        windows,
        fetched_at,
        stale: None,
        ..
    } = quota
    else {
        return None;
    };
    Some(serde_json::json!({
        "version": 1,
        "provider": provider,
        "observed_at": fetched_at,
        "payload": { "plan": plan, "windows": windows },
    }))
}

/// Sends a live reading to the hub in the background. Best effort.
pub fn share(address: Option<String>, quota: &ProviderQuota) {
    let (Some(address), Some(reading)) = (address, shared(quota)) else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        if let Ok(client) = client() {
            let _ = client
                .post(format!("http://{address}/share"))
                .json(&reading)
                .send()
                .await;
        }
    });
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
    fn only_live_readings_are_shared() {
        let live = ProviderQuota::ok("codex", Some("Plus".to_string()), Vec::new());
        let reading = shared(&live).unwrap();
        assert_eq!(reading["provider"], "codex");
        assert_eq!(reading["payload"]["plan"], "Plus");
        assert!(shared(&ProviderQuota::error("codex", "no")).is_none());
    }

    /// Against a running hub: `QUOTA_HUB=127.0.0.1:8787 cargo test -- --ignored live_hub`.
    #[test]
    #[ignore]
    fn live_hub_round_trip() {
        let address = std::env::var("QUOTA_HUB").unwrap();
        tauri::async_runtime::block_on(async {
            read(&address).await.unwrap();
            let quota = ProviderQuota::ok("codex", Some("Plus".to_string()), Vec::new());
            share(Some(address), &quota);
            tokio::time::sleep(Duration::from_secs(1)).await;
        });
        assert!(native_host::cache_exists("claude").unwrap());
        assert!(native_host::cache_exists("gemini").unwrap());
    }
}
