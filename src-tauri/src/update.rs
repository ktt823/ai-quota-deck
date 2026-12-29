//! One-click update from this project's GitHub Releases.
//!
//! The installer is the one CI publishes. It is run only if it comes from this
//! repository and matches the SHA-256 GitHub reports for that file. That proves
//! the download is intact, not who published it: the trust is in the GitHub
//! account, exactly as when downloading the installer by hand.

use std::path::PathBuf;
use std::time::Duration;

use serde::Deserialize;
use sha2::{Digest, Sha256};
use tauri::AppHandle;

const LATEST: &str = "https://api.github.com/repos/ktt823/ai-quota-deck/releases/latest";
const DOWNLOADS: &str = "https://github.com/ktt823/ai-quota-deck/releases/download/";
const USER_AGENT: &str = concat!("ktt823-quota-deck/", env!("CARGO_PKG_VERSION"));
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(300);
const MAX_INSTALLER_BYTES: u64 = 100 * 1024 * 1024;

static INSTALL_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    size: u64,
    #[serde(default)]
    digest: Option<String>,
}

#[derive(Debug, PartialEq)]
struct Update {
    version: String,
    file_name: String,
    url: String,
    sha256: String,
}

fn parse_version(text: &str) -> Option<(u32, u32, u32)> {
    let mut parts = text.split('.').map(|part| part.parse().ok());
    let version = (parts.next()??, parts.next()??, parts.next()??);
    parts.next().is_none().then_some(version)
}

/// The release as an installable update, or `None` when it is not newer or its
/// installer has not been uploaded yet.
fn newer(release: Release, current: &str) -> Option<Update> {
    let version = release.tag_name.strip_prefix('v')?;
    if parse_version(version)? <= parse_version(current)? {
        return None;
    }
    let file_name = format!("ai-quota-panel_{version}_x64-setup.exe");
    let asset = release.assets.into_iter().find(|asset| {
        asset.name == file_name
            && asset.size <= MAX_INSTALLER_BYTES
            && asset.browser_download_url.starts_with(DOWNLOADS)
    })?;
    let sha256 = asset.digest?.strip_prefix("sha256:")?.to_ascii_lowercase();
    Some(Update {
        version: version.to_string(),
        file_name,
        url: asset.browser_download_url,
        sha256,
    })
}

fn matches_digest(bytes: &[u8], sha256: &str) -> bool {
    let actual: String = Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    actual == sha256
}

async fn get(url: &str, timeout: Duration) -> Result<reqwest::Response, String> {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(timeout)
        .build()
        .map_err(|error| error.to_string())?
        .get(url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| format!("無法連線到 GitHub：{error}"))
}

async fn find() -> Result<Option<Update>, String> {
    let release: Release = get(LATEST, CHECK_TIMEOUT)
        .await?
        .json()
        .await
        .map_err(|error| format!("無法讀取版本資訊：{error}"))?;
    Ok(newer(release, env!("CARGO_PKG_VERSION")))
}

/// The newer version's number, if there is one.
pub async fn check() -> Result<Option<String>, String> {
    Ok(find().await?.map(|update| update.version))
}

async fn download(update: &Update) -> Result<PathBuf, String> {
    let bytes = get(&update.url, DOWNLOAD_TIMEOUT)
        .await?
        .bytes()
        .await
        .map_err(|error| format!("下載中斷：{error}"))?;
    if !matches_digest(&bytes, &update.sha256) {
        return Err("下載的檔案核對不符，沒有安裝".to_string());
    }
    let dir = std::env::temp_dir().join("ktt823-quota-deck-update");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).map_err(|error| format!("無法儲存安裝檔：{error}"))?;
    let path = dir.join(&update.file_name);
    std::fs::write(&path, &bytes).map_err(|error| format!("無法儲存安裝檔：{error}"))?;
    Ok(path)
}

/// Installs the update and exits. The installer replaces the app and starts it
/// again; `hidden` keeps the dashboard closed so a widget or strip comes back
/// the way it was.
pub async fn install(app: AppHandle, hidden: bool) -> Result<(), String> {
    let _guard = INSTALL_LOCK
        .try_lock()
        .map_err(|_| "正在更新".to_string())?;
    let update = find().await?.ok_or("已經是最新版")?;
    let installer = download(&update).await?;
    // The arguments Tauri's own updater passes: no questions, restart, update.
    let mut command = std::process::Command::new(installer);
    command.args(["/P", "/R", "/UPDATE"]);
    if hidden {
        command.args(["/ARGS", "--hidden"]);
    }
    command
        .spawn()
        .map_err(|error| format!("無法啟動安裝程式：{error}"))?;
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str, url: &str, digest: Option<&str>) -> Release {
        Release {
            tag_name: tag.to_string(),
            assets: vec![Asset {
                name: format!("ai-quota-panel_{}_x64-setup.exe", tag.trim_start_matches('v')),
                browser_download_url: url.to_string(),
                size: 2_600_000,
                digest: digest.map(str::to_string),
            }],
        }
    }

    const URL: &str = "https://github.com/ktt823/ai-quota-deck/releases/download/v0.10.0/a.exe";
    const DIGEST: Option<&str> = Some("sha256:AB12");

    #[test]
    fn only_a_newer_version_is_offered() {
        let update = newer(release("v0.10.0", URL, DIGEST), "0.9.9").unwrap();
        assert_eq!(update.version, "0.10.0");
        assert_eq!(update.sha256, "ab12");
        assert_eq!(newer(release("v0.10.0", URL, DIGEST), "0.10.0"), None);
        assert_eq!(newer(release("v0.9.9", URL, DIGEST), "0.10.0"), None);
        assert_eq!(newer(release("nightly", URL, DIGEST), "0.10.0"), None);
    }

    #[test]
    fn an_installer_from_elsewhere_or_without_a_digest_is_refused() {
        let elsewhere = "https://github.com/someone/else/releases/download/v0.10.0/a.exe";
        assert_eq!(newer(release("v0.10.0", elsewhere, DIGEST), "0.5.0"), None);
        assert_eq!(newer(release("v0.10.0", URL, None), "0.5.0"), None);
    }

    #[test]
    fn a_changed_download_does_not_match() {
        let abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert!(matches_digest(b"abc", abc));
        assert!(!matches_digest(b"abd", abc));
    }

    /// Asks the real GitHub: `cargo test -- --ignored live_release`.
    #[test]
    #[ignore]
    fn live_release_can_be_downloaded_and_verified() {
        tauri::async_runtime::block_on(async {
            let release: Release = get(LATEST, CHECK_TIMEOUT).await.unwrap().json().await.unwrap();
            let update = newer(release, "0.0.1").unwrap();
            let path = download(&update).await.unwrap();
            assert!(std::fs::metadata(path).unwrap().len() > 1_000_000);
        });
    }
}
