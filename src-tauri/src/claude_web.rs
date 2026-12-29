//! Claude quota pushed by the Browser Bridge from a signed-in claude.ai tab,
//! for people who do not use the Claude Code CLI. See ARCHITECTURE.md §3.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::claude::{plan_label, windows_from, Limit};
use crate::native_host;
use crate::quota::{now, ProviderQuota, QuotaWindow, Stale};

const PROVIDER: &str = "claude";
/// The bridge asks about every six minutes; two missed rounds is stale.
const FRESH_MAX_AGE_SECONDS: i64 = 15 * 60;
const STALE_MAX_AGE_SECONDS: i64 = 24 * 60 * 60;
const CLOCK_SKEW_SECONDS: i64 = 60;
const MAX_LIMITS: usize = 8;
const MAX_LABEL_CHARS: usize = 60;

#[derive(Deserialize)]
struct BrowserCache {
    version: u32,
    provider: String,
    observed_at: i64,
    payload: Payload,
}

#[derive(Deserialize, Serialize)]
struct Payload {
    #[serde(default)]
    plan_type: Option<String>,
    #[serde(default)]
    rate_limit_tier: Option<String>,
    limits: Vec<Limit>,
}

pub struct Reading {
    pub observed_at: i64,
    plan: Option<String>,
    windows: Vec<QuotaWindow>,
}

impl Reading {
    #[cfg(test)]
    pub fn for_test(observed_at: i64) -> Self {
        Self {
            observed_at,
            plan: None,
            windows: Vec::new(),
        }
    }

    pub fn is_fresh(&self) -> bool {
        now() - self.observed_at <= FRESH_MAX_AGE_SECONDS
    }

    pub fn live(self) -> ProviderQuota {
        ProviderQuota::ok(PROVIDER, self.plan, self.windows)
    }

    pub fn stale(self) -> ProviderQuota {
        ProviderQuota::ok_stale(
            PROVIDER,
            self.plan,
            self.windows,
            Stale {
                source: "Claude browser extension".to_string(),
                observed_at: Some(self.observed_at),
                reason: "No recent Claude browser push is available.".to_string(),
            },
        )
    }
}

/// Checks a push before it reaches the disk and returns only the known fields,
/// so nothing else from a claude.ai page can end up in the cache.
pub fn checked_payload(raw: &[u8]) -> Option<Value> {
    let raw = std::str::from_utf8(raw).ok()?;
    parse(raw, now())?;
    let cache: BrowserCache = serde_json::from_str(raw).ok()?;
    serde_json::to_value(cache.payload).ok()
}

pub fn configured() -> bool {
    native_host::cache_exists(PROVIDER).unwrap_or(false)
}

pub fn latest() -> Option<Reading> {
    parse(&native_host::read_cache(PROVIDER).ok()?, now())
}

fn parse(raw: &str, current_time: i64) -> Option<Reading> {
    let cache: BrowserCache = serde_json::from_str(raw).ok()?;
    if cache.version != 1 || cache.provider != PROVIDER || cache.payload.limits.len() > MAX_LIMITS {
        return None;
    }
    let age = current_time.checked_sub(cache.observed_at)?;
    if !(-CLOCK_SKEW_SECONDS..=STALE_MAX_AGE_SECONDS).contains(&age) {
        return None;
    }
    let mut windows = windows_from(&cache.payload.limits);
    windows.retain(|window| {
        (0.0..=100.0).contains(&window.percent)
            && window.label.chars().count() <= MAX_LABEL_CHARS
            && window.resets_at.is_none_or(|reset| reset > current_time)
    });
    if windows.is_empty() {
        return None;
    }
    let plan = cache
        .payload
        .plan_type
        .filter(|plan| plan.chars().count() <= MAX_LABEL_CHARS)
        .map(|plan| plan_label(&plan, cache.payload.rate_limit_tier.as_deref()));
    Some(Reading {
        observed_at: cache.observed_at,
        plan,
        windows,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_800_000_000;

    fn push(limits: &str) -> String {
        format!(
            r#"{{"version":1,"provider":"claude","observed_at":{},"payload":{{
                "plan_type":"claude_max","rate_limit_tier":"default_claude_max_5x",
                "limits":{limits}}}}}"#,
            NOW - 60
        )
    }

    #[test]
    fn maps_limits_like_the_cli_source() {
        let raw = push(
            r#"[{"kind":"session","percent":12.5,"resets_at":"2027-01-15T10:00:00Z","severity":null,"scope":null},
                {"kind":"weekly_scoped","percent":40,"resets_at":null,"severity":"normal",
                 "scope":{"model":{"display_name":"Opus"}}}]"#,
        );
        let reading = parse(&raw, NOW).unwrap();
        assert_eq!(reading.plan.as_deref(), Some("Max 5x"));
        assert_eq!(reading.windows[0].label, "Session");
        assert_eq!(reading.windows[0].window_seconds, Some(18_000));
        assert_eq!(reading.windows[1].label, "Weekly · Opus");
    }

    #[test]
    fn unknown_fields_never_reach_the_cache() {
        let raw = push(r#"[{"kind":"session","percent":1,"note":"private"}]"#)
            .replace(&(NOW - 60).to_string(), &now().to_string())
            .replace(r#""plan_type""#, r#""email":"private","plan_type""#);
        let payload = checked_payload(raw.as_bytes()).unwrap().to_string();
        assert!(!payload.contains("private"), "{payload}");
        assert!(payload.contains("session"));
    }

    #[test]
    fn a_push_from_the_future_is_refused() {
        let raw = push(r#"[{"kind":"session","percent":1}]"#);
        assert!(parse(&raw, NOW - 3600).is_none());
    }

    #[test]
    fn a_finished_window_is_dropped() {
        let raw = push(r#"[{"kind":"session","percent":90,"resets_at":"2020-01-01T00:00:00Z"}]"#);
        assert!(parse(&raw, NOW).is_none());
    }

    #[test]
    fn implausible_pushes_are_refused() {
        assert!(parse(&push(r#"[{"kind":"session","percent":101}]"#), NOW).is_none());
        assert!(parse(&push("[]"), NOW).is_none());
        let many = vec![r#"{"kind":"session","percent":1}"#; MAX_LIMITS + 1].join(",");
        assert!(parse(&push(&format!("[{many}]")), NOW).is_none());
        let long = "x".repeat(MAX_LABEL_CHARS + 1);
        assert!(parse(&push(&format!(r#"[{{"kind":"{long}","percent":1}}]"#)), NOW).is_none());
        let valid = push(r#"[{"kind":"session","percent":1}]"#);
        assert!(parse(&valid, NOW).is_some());
        assert!(parse(&valid, NOW + STALE_MAX_AGE_SECONDS).is_none());
        assert!(parse(&valid.replace("claude\",\"obs", "grok\",\"obs"), NOW).is_none());
    }
}
