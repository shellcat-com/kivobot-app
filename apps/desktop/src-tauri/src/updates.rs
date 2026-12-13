// Auto-update (T57), through Tauri's updater plugin. The app checks a `latest.json` feed at
// the update address in its config (plugins.updater.endpoints), downloads the newer bundle,
// checks its signature against the public key in the config (and that the signature was made
// for the version the feed names), swaps the app in place, and relaunches when the user says
// so. There is no update address until the owner hosts releases, so all of this stays off.
//
// "Automatic updates" (off by default) checks a minute after the app opens and every six
// hours, and installs what it finds; the new version runs from the next start, or at once
// with Restart in Settings → About. It never relaunches by itself while bots may be working.
//
// KIVOBOT_UPDATE_SELFTEST=1 (tests): check, install, and relaunch at once, logging each step.
// KIVOBOT_UPDATE_LOG=<file> (tests): also append each step to that file, which outlives the
// relaunch. Both work only in a build with a test identifier. The real app ignores them, and
// passes no variable on when it relaunches.

use crate::{daemon, AppState};
use kivobot_launcher::updates::{next_check_in, test_setting, transport_allowed};
#[cfg(target_os = "macos")]
use kivobot_launcher::updates::{bundle_of, relaunch_args, translocated};
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, Url};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_updater::{Error as UpdateError, Update, UpdaterExt};

/// What Settings → About shows. Sent to the page as JSON.
#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// This app's version.
    pub version: String,
    /// True when the app has an update address it may use.
    pub address: bool,
    pub automatic: bool,
    /// idle, checking, upToDate, available, downloading, ready, failed.
    pub state: &'static str,
    /// The newer version, once a check found one.
    pub available: Option<String>,
    pub received: u64,
    pub total: Option<u64>,
    /// What went wrong, in words for the user.
    pub error: Option<String>,
    /// When the last check finished, in ms since 1970.
    pub checked_at: Option<u64>,
    /// "translocated" when macOS runs a read-only copy that cannot update itself.
    pub blocked: Option<&'static str>,
}

#[derive(Serialize, Deserialize, Default)]
struct Prefs {
    #[serde(default)]
    automatic: bool,
}

pub struct Updates {
    status: Mutex<Status>,
    pending: Mutex<Option<Update>>,
    busy: AtomicBool,
    opened: Instant,
    last_check: Mutex<Option<Duration>>,
}

impl Default for Updates {
    fn default() -> Self {
        Updates {
            status: Mutex::new(Status { state: "idle", ..Status::default() }),
            pending: Mutex::new(None),
            busy: AtomicBool::new(false),
            opened: Instant::now(),
            last_check: Mutex::new(None),
        }
    }
}

/// Where a test build also writes each step. Set once by `configure`; the real app has none.
static TEST_LOG: OnceLock<Option<PathBuf>> = OnceLock::new();

/// Call first, before anything logs. Only a build with a test identifier reads
/// KIVOBOT_UPDATE_LOG; the real app never writes to a file a variable names.
pub fn configure(identifier: &str) {
    let path = test_setting(identifier, std::env::var("KIVOBOT_UPDATE_LOG").ok());
    let _ = TEST_LOG.set(path.map(PathBuf::from));
}

/// Writes one step to stdout and, in a test build, to KIVOBOT_UPDATE_LOG.
pub fn log(line: &str) {
    println!("KivoBot app: update: {line}");
    if let Some(Some(path)) = TEST_LOG.get() {
        if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
            let _ = writeln!(file, "{} pid {}: {line}", now_ms(), std::process::id());
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn allowed(url: &Url) -> bool {
    transport_allowed(url.scheme(), url.host_str())
}

/// The update addresses in the config. Empty when there is none, or when one of them is not
/// an address the app may use (then none is used).
fn endpoints(app: &AppHandle) -> Vec<Url> {
    let listed = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|c| c.get("endpoints"))
        .and_then(|e| e.as_array())
        .map(|list| list.iter().filter_map(|v| v.as_str()?.parse::<Url>().ok()).collect::<Vec<_>>())
        .unwrap_or_default();
    if listed.iter().all(allowed) {
        listed
    } else {
        log("an update address is not https (or http to this Mac), so updates are off");
        Vec::new()
    }
}

fn prefs_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join("updates.json"))
}

fn read_prefs(app: &AppHandle) -> Prefs {
    prefs_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn write_prefs(app: &AppHandle, prefs: &Prefs) -> Result<(), String> {
    let path = prefs_path(app).ok_or("No settings folder for the app.")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string(prefs).map_err(|e| e.to_string())?;
    std::fs::write(path, text).map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
fn current_bundle() -> Option<PathBuf> {
    std::env::current_exe().ok().and_then(|exe| bundle_of(&exe))
}

#[cfg(target_os = "macos")]
fn update_blocked() -> Option<&'static str> {
    current_bundle().filter(|b| translocated(b)).map(|_| "translocated")
}

#[cfg(not(target_os = "macos"))]
fn update_blocked() -> Option<&'static str> {
    None
}

fn updates(app: &AppHandle) -> &Updates {
    &app.state::<AppState>().inner().updates
}

fn edit(app: &AppHandle, change: impl FnOnce(&mut Status)) -> Status {
    let mut status = updates(app).status.lock().unwrap_or_else(|e| e.into_inner());
    change(&mut status);
    status.clone()
}

pub fn status(app: &AppHandle) -> Status {
    edit(app, |_| {})
}

/// Words for the user. The plugin's own messages are for developers.
fn explain(error: &UpdateError) -> String {
    match error {
        UpdateError::Minisign(_)
        | UpdateError::SignatureUtf8(_)
        | UpdateError::Base64(_)
        | UpdateError::SignedVersionMismatch { .. }
        | UpdateError::MissingSignedVersion => {
            "The update's signature did not match KivoBot's key, so it was not installed.".into()
        }
        UpdateError::Reqwest(_) | UpdateError::Network(_) => {
            "Could not reach the update address. Check the connection and try again.".into()
        }
        UpdateError::ReleaseNotFound
        | UpdateError::Serialization(_)
        | UpdateError::TargetNotFound(_)
        | UpdateError::TargetsNotFound(_) => {
            "The update address did not offer an update for this system.".into()
        }
        UpdateError::AuthenticationFailed => {
            "The update needs an administrator to install it.".into()
        }
        other => format!("The update failed: {other}"),
    }
}

/// Reads the config and the saved preference once, when the app opens, and starts the
/// automatic checks (or the self-test).
pub fn init(app: &AppHandle) {
    let address = !endpoints(app).is_empty();
    let automatic = address && read_prefs(app).automatic;
    let blocked = update_blocked();
    let version = app.package_info().version.to_string();
    edit(app, |s| {
        s.version = version.clone();
        s.address = address;
        s.automatic = automatic;
        s.blocked = blocked;
    });
    log(&format!(
        "version {version}; update address {}; automatic {}",
        if address { "set" } else { "not set" },
        if automatic { "on" } else { "off" }
    ));
    // The self-test installs and relaunches at once, so only a test build obeys it.
    let asked = std::env::var("KIVOBOT_UPDATE_SELFTEST").ok();
    let wanted = test_setting(&app.config().identifier, asked.clone());
    if asked.is_some() && wanted.is_none() {
        log("update self-test refused: this is the real app, not a test build");
    }
    if wanted.as_deref() == Some("1") {
        let app = app.clone();
        tauri::async_runtime::spawn(async move { self_test(app).await });
    } else if address {
        let app = app.clone();
        tauri::async_runtime::spawn(async move { automatic_loop(app).await });
    }
}

/// Looks for a newer version. The status says what it found.
pub async fn check(app: &AppHandle) -> Status {
    let list = endpoints(app);
    if list.is_empty() {
        return edit(app, |s| {
            s.state = "failed";
            s.error = Some("KivoBot has no update address yet.".into());
        });
    }
    let state = updates(app);
    if state.busy.swap(true, Ordering::SeqCst) {
        return status(app);
    }
    edit(app, |s| {
        s.state = "checking";
        s.error = None;
    });
    log("checking");
    let found = match app.updater_builder().endpoints(list).and_then(|b| b.build()) {
        Ok(updater) => updater.check().await,
        Err(error) => Err(error),
    };
    if let Ok(mut last) = state.last_check.lock() {
        *last = Some(state.opened.elapsed());
    }
    let result = match found {
        Ok(Some(update)) if !allowed(&update.download_url) => {
            log(&format!("refused download address {}", update.download_url));
            edit(app, |s| {
                s.state = "failed";
                s.error =
                    Some("The update's download address is not safe, so it was not used.".into());
            })
        }
        Ok(Some(update)) => {
            let version = update.version.clone();
            log(&format!("found version {version} (this is {})", update.current_version));
            if let Ok(mut pending) = state.pending.lock() {
                *pending = Some(update);
            }
            edit(app, |s| {
                s.state = "available";
                s.available = Some(version);
            })
        }
        Ok(None) => {
            log("up to date");
            edit(app, |s| {
                s.state = "upToDate";
                s.available = None;
            })
        }
        Err(error) => {
            log(&format!("check failed: {error}"));
            let words = explain(&error);
            edit(app, |s| {
                s.state = "failed";
                s.error = Some(words);
            })
        }
    };
    edit(app, |s| s.checked_at = Some(now_ms()));
    state.busy.store(false, Ordering::SeqCst);
    result
}

/// Downloads the update the last check found, checks its signature, and puts it in place of
/// this app. The new version runs after a restart.
pub async fn install(app: &AppHandle) -> Status {
    if status(app).blocked.is_some() {
        return edit(app, |s| {
            s.state = "failed";
            s.error = Some("Move KivoBot to Applications first, then open it from there.".into());
        });
    }
    let state = updates(app);
    let Some(update) = state.pending.lock().ok().and_then(|mut p| p.take()) else {
        return status(app);
    };
    if state.busy.swap(true, Ordering::SeqCst) {
        if let Ok(mut pending) = state.pending.lock() {
            *pending = Some(update);
        }
        return status(app);
    }
    edit(app, |s| {
        s.state = "downloading";
        s.received = 0;
        s.total = None;
        s.error = None;
    });
    log(&format!("downloading {} from {}", update.version, update.download_url));
    let progress = app.clone();
    let downloaded = update
        .download(
            move |chunk, total| {
                edit(&progress, |s| {
                    s.received += chunk as u64;
                    s.total = total;
                });
            },
            || {},
        )
        .await;
    let result = match downloaded.and_then(|bytes| {
        log(&format!("downloaded {} bytes; signature checked", bytes.len()));
        update.install(bytes)
    }) {
        Ok(()) => {
            log(&format!("installed {}", update.version));
            edit(app, |s| s.state = "ready")
        }
        Err(error) => {
            log(&format!("refused: {error}"));
            let words = explain(&error);
            edit(app, |s| {
                s.state = "failed";
                s.error = Some(words);
            })
        }
    };
    state.busy.store(false, Ordering::SeqCst);
    result
}

/// Stops the daemon this app started, opens the new version as a new process, and quits.
#[cfg(target_os = "macos")]
pub fn restart(app: &AppHandle) {
    log("restarting into the new version");
    let Some(bundle) = current_bundle() else {
        log("not in an app bundle; quitting instead");
        app.exit(0);
        return;
    };
    daemon::stop(app);
    let args: Vec<String> = std::env::args().skip(1).collect();
    let open = relaunch_args(&bundle, &app.config().identifier, std::env::vars(), &args);
    match std::process::Command::new("/usr/bin/open").args(&open).status() {
        Ok(code) if code.success() => log("opened the new version"),
        Ok(code) => log(&format!("open failed: {code}")),
        Err(error) => log(&format!("open failed: {error}")),
    }
    app.exit(0);
}

#[cfg(not(target_os = "macos"))]
pub fn restart(app: &AppHandle) {
    log("restarting into the new version");
    daemon::stop(app);
    app.restart();
}

pub fn set_automatic(app: &AppHandle, on: bool) -> Result<Status, String> {
    if on && !status(app).address {
        return Err("KivoBot has no update address yet.".into());
    }
    write_prefs(app, &Prefs { automatic: on })?;
    log(&format!("automatic updates {}", if on { "on" } else { "off" }));
    Ok(edit(app, |s| s.automatic = on))
}

async fn automatic_loop(app: AppHandle) {
    loop {
        // Look once a minute whether a check is due, so turning the switch on, or a check the
        // user made, counts at once.
        sleep(Duration::from_secs(60)).await;
        if app.state::<AppState>().quitting.load(Ordering::SeqCst) {
            return;
        }
        let now = status(&app);
        if !now.automatic || matches!(now.state, "checking" | "downloading" | "ready") {
            continue;
        }
        let state = updates(&app);
        let last = state.last_check.lock().ok().and_then(|l| *l);
        if !next_check_in(state.opened.elapsed(), last).is_zero() {
            continue;
        }
        let found = check(&app).await;
        if found.state == "available" && found.blocked.is_none() {
            let done = install(&app).await;
            if done.state == "ready" {
                notify_ready(&app, done.available.as_deref().unwrap_or(""));
            }
        }
    }
}

async fn sleep(duration: Duration) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(duration)).await;
}

fn notify_ready(app: &AppHandle, version: &str) {
    let _ = app
        .notification()
        .builder()
        .title("KivoBot update ready")
        .body(format!("Version {version} is installed. Restart KivoBot to use it."))
        .show();
}

/// Tests: check, install and relaunch at once. The relaunched app runs this again and finds
/// itself up to date.
async fn self_test(app: AppHandle) {
    // Let the daemon start first, as a real start would.
    sleep(Duration::from_secs(2)).await;
    let found = check(&app).await;
    if found.state != "available" {
        log(&format!("self-test done: {}", found.state));
        return;
    }
    let done = install(&app).await;
    if done.state != "ready" {
        log(&format!("self-test done: {}", done.error.as_deref().unwrap_or(done.state)));
        return;
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || restart(&handle));
}
