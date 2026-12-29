//! Muse Code quota, read through the official CLI's `muse usage --json`.
//!
//! The CLI owns the sign-in: the deck never opens Muse's credential store and
//! never makes a request of its own. The query costs no model usage. It covers
//! the Muse Code subscription only; the muse.ai personal-agent plans are a
//! separate allowance that this command does not report.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{mpsc, Mutex};
use std::time::{Duration, SystemTime};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

use serde::{Deserialize, Serialize};

use crate::claude::{claude_command as cli_command, provider_cache_dir, wait_child};
use crate::quota::{
    atomic_write, label_for_window_minutes, now, ProviderQuota, QuotaWindow, Stale,
};

const PROVIDER: &str = "muse";
const HELP_TIMEOUT: Duration = Duration::from_secs(5);
const USAGE_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_OUTPUT_BYTES: u64 = 64 * 1024;
/// The CLI stamps its reading. One older than this is shown as cached.
const LIVE_MAX_AGE_SECONDS: i64 = 15 * 60;
const SNAPSHOT_MAX_AGE_SECONDS: i64 = 24 * 60 * 60;
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

static FETCH_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
/// The executable last confirmed to have a `usage` subcommand, so `--help` is
/// asked once per installed version rather than once per poll.
static SUPPORTED_CLI: Mutex<Option<(PathBuf, Option<SystemTime>)>> = Mutex::new(None);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Response {
    schema_version: u32,
    #[serde(default)]
    allowance: Option<Allowance>,
    #[serde(default)]
    reason: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Allowance {
    #[serde(default)]
    tier: Option<String>,
    /// The rolling session window. Absent until the first request opens one.
    #[serde(default)]
    window: Option<Period>,
    #[serde(default)]
    weekly: Option<Period>,
    #[serde(default)]
    as_of_ms: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Period {
    used_percent: f64,
    #[serde(default)]
    resets_at_ms: Option<f64>,
    #[serde(default)]
    window_duration_mins: Option<f64>,
}

/// One reading, both as parsed and as cached on disk.
#[derive(Debug, Deserialize, Serialize)]
struct Reading {
    plan: Option<String>,
    windows: Vec<QuotaWindow>,
    observed_at: i64,
}

#[derive(Debug, PartialEq)]
enum Failure {
    Unsupported,
    SignedOut,
    /// Signed in, but the server withheld the figures — normal between windows.
    Idle,
    NoAllowance,
    Malformed,
    Command,
}

// ── Parsing ─────────────────────────────────────────────────────────────────

fn quota_window(period: &Period, default_minutes: f64) -> Result<QuotaWindow, Failure> {
    let minutes = period.window_duration_mins.unwrap_or(default_minutes);
    if !period.used_percent.is_finite() || !(1.0..=525_600.0).contains(&minutes) {
        return Err(Failure::Malformed);
    }
    Ok(QuotaWindow {
        label: label_for_window_minutes(minutes),
        percent: period.used_percent.clamp(0.0, 100.0),
        resets_at: period
            .resets_at_ms
            .filter(|value| value.is_finite() && *value > 0.0)
            .map(|milliseconds| (milliseconds / 1000.0) as i64),
        window_seconds: Some((minutes * 60.0) as i64),
        severity: None,
    })
}

fn parse(output: &str, current_time: i64) -> Result<Reading, Failure> {
    let response: Response = serde_json::from_str(output.trim()).map_err(|_| Failure::Malformed)?;
    if response.schema_version != 1 {
        return Err(Failure::Malformed);
    }
    let Some(allowance) = response.allowance else {
        return Err(match response.reason.as_deref() {
            None | Some("") => Failure::Malformed,
            Some("not_logged_in") => Failure::SignedOut,
            Some("server_sent_no_usage" | "no_usage") => Failure::Idle,
            Some(_) => Failure::NoAllowance,
        });
    };
    let mut windows = Vec::new();
    if let Some(window) = &allowance.window {
        windows.push(quota_window(window, 300.0)?);
    }
    if let Some(weekly) = &allowance.weekly {
        windows.push(quota_window(weekly, 10_080.0)?);
    }
    if windows.is_empty() {
        return Err(Failure::Malformed);
    }
    let plan = allowance.tier.filter(|tier| !tier.trim().is_empty());
    let observed_at = allowance
        .as_of_ms
        .filter(|value| value.is_finite() && *value > 0.0)
        .map_or(current_time, |milliseconds| {
            ((milliseconds / 1000.0) as i64).min(current_time)
        });
    Ok(Reading {
        plan,
        windows,
        observed_at,
    })
}

/// Builds before 1.4.13 have no `usage` subcommand and may take the word as a
/// prompt, which would spend the very quota this is meant to report. Only an
/// entry in the help's own command list counts as support.
fn help_lists_usage(help: &str) -> bool {
    let mut in_commands = false;
    for line in help.lines() {
        if !line.starts_with([' ', '\t']) {
            if !line.trim().is_empty() {
                in_commands = line.trim().eq_ignore_ascii_case("commands:");
            }
        } else if in_commands && line.split_whitespace().next() == Some("usage") {
            return true;
        }
    }
    false
}

// ── CLI ─────────────────────────────────────────────────────────────────────

fn executable_in(dir: &Path) -> Option<PathBuf> {
    for name in ["muse.exe", "muse.cmd"] {
        let path = dir.join(name);
        if path.is_file() {
            return Some(path);
        }
    }
    // The standalone installer keeps versioned binaries and names the current
    // one in a marker file.
    let version = std::fs::read_to_string(dir.join(".muse-version")).ok()?;
    let version = version.trim();
    let safe = !version.is_empty()
        && version
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-'));
    let path = dir.join(format!("muse-bin-{version}.exe"));
    (safe && path.is_file()).then_some(path)
}

fn find_cli() -> Option<PathBuf> {
    let mut dirs_to_search: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    // A relative PATH entry would resolve against whatever folder the deck was
    // started from.
    dirs_to_search.retain(|dir| dir.is_absolute());
    if let Some(local) = dirs::data_local_dir() {
        dirs_to_search.push(local.join("Programs").join("muse"));
    }
    if let Some(roaming) = dirs::config_dir() {
        dirs_to_search.push(roaming.join("npm"));
    }
    if let Some(home) = dirs::home_dir() {
        dirs_to_search.push(home.join(".local").join("bin"));
    }
    dirs_to_search.iter().find_map(|dir| executable_in(dir))
}

struct Output {
    success: bool,
    stdout: String,
    stderr: String,
}

/// Collect a pipe on its own thread: a child that fills the pipe buffer blocks
/// until someone reads it, so waiting first and reading later can deadlock.
fn collect(pipe: impl Read + Send + 'static) -> mpsc::Receiver<String> {
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let mut pipe = pipe;
        let mut bytes = Vec::new();
        let _ = pipe.by_ref().take(MAX_OUTPUT_BYTES).read_to_end(&mut bytes);
        let _ = sender.send(String::from_utf8_lossy(&bytes).into_owned());
        let _ = std::io::copy(&mut pipe, &mut std::io::sink());
    });
    receiver
}

fn run(path: &Path, args: &[&str], timeout: Duration) -> Option<Output> {
    let mut command = cli_command(path);
    command
        .args(args)
        .env("MUSE_NO_AUTO_UPDATE", "1")
        .env("MUSE_LOGIN", "0")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(home) = dirs::home_dir() {
        command.current_dir(home);
    }
    #[cfg(target_os = "windows")]
    command.creation_flags(CREATE_NO_WINDOW);

    let mut child = command.spawn().ok()?;
    let stdout = collect(child.stdout.take()?);
    let stderr = collect(child.stderr.take()?);
    if !wait_child(&mut child, timeout) {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    }
    let success = child.wait().ok()?.success();
    // Bounded: a grandchild behind a .cmd shim can outlive it holding the pipe.
    let grace = Duration::from_secs(2);
    Some(Output {
        success,
        stdout: stdout.recv_timeout(grace).ok()?,
        stderr: stderr.recv_timeout(grace).unwrap_or_default(),
    })
}

fn supports_usage(path: &Path) -> Result<bool, Failure> {
    let modified = std::fs::metadata(path)
        .and_then(|metadata| metadata.modified())
        .ok();
    let identity = (path.to_path_buf(), modified);
    if let Ok(cached) = SUPPORTED_CLI.lock() {
        if cached.as_ref() == Some(&identity) {
            return Ok(true);
        }
    }
    let help = run(path, &["--help"], HELP_TIMEOUT).ok_or(Failure::Command)?;
    let supported = help_lists_usage(&help.stdout);
    if supported {
        if let Ok(mut cached) = SUPPORTED_CLI.lock() {
            *cached = Some(identity);
        }
    }
    Ok(supported)
}

fn query(path: &Path) -> Result<Reading, Failure> {
    if !supports_usage(path)? {
        return Err(Failure::Unsupported);
    }
    let output = run(path, &["usage", "--json"], USAGE_TIMEOUT).ok_or(Failure::Command)?;
    // The CLI's own text may name the account, so it is classified, never shown.
    match parse(&output.stdout, now()) {
        Err(Failure::Malformed) if !output.success => {
            Err(if output.stderr.to_lowercase().contains("not logged in") {
                Failure::SignedOut
            } else {
                Failure::Command
            })
        }
        result => result,
    }
}

// ── Snapshot ────────────────────────────────────────────────────────────────

fn snapshot_path() -> Option<PathBuf> {
    provider_cache_dir().map(|dir| dir.join("muse.json"))
}

fn write_snapshot(reading: &Reading) -> Result<(), String> {
    let path = snapshot_path().ok_or("could not locate the local application data directory")?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("cannot create {}: {error}", parent.display()))?;
    }
    let bytes = serde_json::to_vec(reading)
        .map_err(|error| format!("cannot serialize Muse cache: {error}"))?;
    atomic_write(&path, &bytes)
}

fn stale_quota(mut snapshot: Reading, current_time: i64, reason: &str) -> Option<ProviderQuota> {
    let age = current_time.checked_sub(snapshot.observed_at)?;
    if snapshot.observed_at <= 0 || !(0..=SNAPSHOT_MAX_AGE_SECONDS).contains(&age) {
        return None;
    }
    // Never carry a spent session window across its reset.
    snapshot
        .windows
        .retain(|window| window.resets_at.is_none_or(|reset| reset > current_time));
    if snapshot.windows.is_empty() {
        return None;
    }
    Some(ProviderQuota::ok_stale(
        PROVIDER,
        snapshot.plan,
        snapshot.windows,
        Stale {
            source: "last Muse Code check".to_string(),
            observed_at: Some(snapshot.observed_at),
            reason: reason.to_string(),
        },
    ))
}

fn cached_quota(reason: &str) -> Option<ProviderQuota> {
    let raw = std::fs::read_to_string(snapshot_path()?).ok()?;
    stale_quota(serde_json::from_str(&raw).ok()?, now(), reason)
}

// ── Fetch ───────────────────────────────────────────────────────────────────

fn failure_quota(failure: Failure) -> ProviderQuota {
    match failure {
        Failure::Unsupported => ProviderQuota::action_required(
            PROVIDER,
            "Update Muse Code to 1.4.13 or later to read its quota.",
        ),
        Failure::SignedOut => {
            // The next sign-in may be another account; its card must not start
            // out with this one's figures.
            if let Some(path) = snapshot_path() {
                let _ = std::fs::remove_file(path);
            }
            ProviderQuota::action_required(
                PROVIDER,
                "Open a terminal, run muse and sign in to Muse Code.",
            )
        }
        Failure::Idle => {
            let reason = "Muse Code has no active usage window.";
            cached_quota(reason).unwrap_or_else(|| {
                ProviderQuota::action_required(
                    PROVIDER,
                    "Muse Code has no active usage window. Use it once to see its quota.",
                )
            })
        }
        Failure::NoAllowance => ProviderQuota::unavailable(
            PROVIDER,
            "Signed in to Muse Code, but this account reports no subscription allowance.",
        ),
        Failure::Malformed => {
            let reason = "Muse Code returned an unrecognized usage response.";
            cached_quota(reason).unwrap_or_else(|| ProviderQuota::error(PROVIDER, reason))
        }
        Failure::Command => {
            let reason = "The Muse Code usage command failed or timed out.";
            cached_quota(reason).unwrap_or_else(|| ProviderQuota::error(PROVIDER, reason))
        }
    }
}

pub async fn fetch() -> ProviderQuota {
    let _guard = FETCH_LOCK.lock().await;
    tauri::async_runtime::spawn_blocking(|| {
        let Some(path) = find_cli() else {
            return ProviderQuota::not_configured(
                PROVIDER,
                "Install Muse Code and sign in once to add Muse.",
            );
        };
        match query(&path) {
            Ok(reading) => {
                let _ = write_snapshot(&reading);
                if now() - reading.observed_at <= LIVE_MAX_AGE_SECONDS {
                    ProviderQuota::ok(PROVIDER, reading.plan, reading.windows)
                } else {
                    stale_quota(reading, now(), "Muse Code returned an earlier reading.")
                        .unwrap_or_else(|| failure_quota(Failure::Idle))
                }
            }
            Err(failure) => failure_quota(failure),
        }
    })
    .await
    .unwrap_or_else(|_| failure_quota(Failure::Command))
}

#[cfg(test)]
mod tests {
    use super::*;

    const QUOTA: &str = r#"{"schemaVersion":1,"allowance":{"tier":"Muse Code Max Usage",
        "window":{"usedPercent":17.25,"resetsAtMs":1796452519000},
        "weekly":{"usedPercent":90,"resetsAtMs":1796601600000},
        "asOfMs":1796435012227,"source":"mint"},"reason":null,"hint":null}"#;

    #[test]
    fn reads_both_windows_and_converts_milliseconds() {
        let Reading {
            plan,
            windows,
            observed_at,
        } = parse(QUOTA, 1_796_435_100).unwrap();
        assert_eq!(observed_at, 1_796_435_012);
        assert_eq!(plan.as_deref(), Some("Muse Code Max Usage"));
        assert_eq!(windows.len(), 2);
        assert_eq!(windows[0].label, "Session (5h)");
        assert_eq!(windows[0].percent, 17.25);
        assert_eq!(windows[0].resets_at, Some(1_796_452_519));
        assert_eq!(windows[0].window_seconds, Some(18_000));
        assert_eq!(windows[1].label, "Weekly");
        assert_eq!(windows[1].percent, 90.0);
    }

    #[test]
    fn an_absent_window_stays_absent_and_zero_is_a_reading() {
        let Reading { windows, .. } = parse(
            r#"{"schemaVersion":1,"allowance":{"weekly":{"usedPercent":0,"resetsAtMs":0}}}"#,
            1,
        )
        .unwrap();
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].percent, 0.0);
        assert_eq!(windows[0].resets_at, None);
    }

    #[test]
    fn reported_durations_win_and_percentages_are_bounded() {
        let Reading { windows, .. } = parse(
            r#"{"schemaVersion":1,"allowance":{"window":{"usedPercent":250,"windowDurationMins":120}}}"#,
            1,
        )
        .unwrap();
        assert_eq!(windows[0].label, "2-hour");
        assert_eq!(windows[0].percent, 100.0);
    }

    #[test]
    fn missing_allowances_are_told_apart() {
        let reason = |value: &str| {
            parse(
                &format!(r#"{{"schemaVersion":1,"allowance":null,"reason":"{value}"}}"#),
                1,
            )
            .unwrap_err()
        };
        assert_eq!(reason("not_logged_in"), Failure::SignedOut);
        assert_eq!(reason("server_sent_no_usage"), Failure::Idle);
        assert_eq!(reason("api_key"), Failure::NoAllowance);
    }

    #[test]
    fn unknown_shapes_never_become_figures() {
        for body in [
            "not json",
            "{}",
            r#"{"schemaVersion":1}"#,
            r#"{"schemaVersion":1,"allowance":{}}"#,
            r#"{"schemaVersion":2,"allowance":{"window":{"usedPercent":10}}}"#,
            r#"{"schemaVersion":1,"allowance":{"window":{"usedPercent":"27"}}}"#,
            r#"{"schemaVersion":1,"allowance":{"weekly":{"usedPercent":3,"windowDurationMins":0}}}"#,
        ] {
            assert_eq!(parse(body, 1).unwrap_err(), Failure::Malformed, "{body}");
        }
    }

    #[test]
    fn only_a_listed_usage_command_counts_as_support() {
        assert!(help_lists_usage(
            "Usage: muse [PROMPT]\n\nCommands:\n  login  Sign in\n\n  usage  Show usage\n"
        ));
        assert!(!help_lists_usage(
            "Usage: muse [PROMPT]\nCommands:\n  usage-report  Show\nOptions:\n  usage details\n"
        ));
    }

    #[test]
    fn a_cached_reading_drops_windows_that_have_reset() {
        let reading = || parse(QUOTA, 1_796_435_100).unwrap();
        let Some(ProviderQuota::Ok { windows, stale, .. }) =
            stale_quota(reading(), 1_796_452_600, "idle")
        else {
            panic!("the weekly window is still running");
        };
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].label, "Weekly");
        assert!(stale.is_some());
        assert!(stale_quota(reading(), 1_796_435_012 + 86_401, "old").is_none());
    }

    #[cfg(unix)]
    mod cli {
        use super::*;
        use std::os::unix::fs::PermissionsExt;

        fn script(name: &str, body: &str) -> PathBuf {
            let dir = std::env::temp_dir().join(format!("muse-{name}-{}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            let path = dir.join("muse");
            std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
            path
        }

        #[test]
        fn queries_a_supported_cli() {
            let path = script(
                "ok",
                &format!(
                    "[ \"$1\" = --help ] && {{ printf 'Commands:\\n  usage  Show\\n'; exit 0; }}\n\
                     [ \"$1 $2\" = 'usage --json' ] || exit 9\ncat <<'J'\n{QUOTA}\nJ"
                ),
            );
            assert_eq!(query(&path).unwrap().windows.len(), 2);
        }

        #[test]
        fn an_old_cli_is_never_handed_usage_as_a_prompt() {
            let path = script(
                "old",
                "[ \"$1\" = --help ] && { echo 'Usage: muse [PROMPT]'; exit 0; }\n\
                 touch \"$(dirname \"$0\")/prompted\"",
            );
            assert_eq!(query(&path).unwrap_err(), Failure::Unsupported);
            assert!(!path.with_file_name("prompted").exists());
        }

        #[test]
        fn output_larger_than_a_pipe_buffer_does_not_stall() {
            let path = script("big", "head -c 300000 /dev/zero | tr '\\0' x");
            let output = run(&path, &[], Duration::from_secs(5)).unwrap();
            assert!(output.success);
            assert_eq!(output.stdout.len() as u64, MAX_OUTPUT_BYTES);
        }

        #[test]
        fn a_hung_cli_is_abandoned() {
            let path = script("hung", "exec sleep 30");
            assert!(run(&path, &[], Duration::from_millis(200)).is_none());
        }
    }
}
