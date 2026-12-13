// The commands the page may call (apps/web/src/features/desktop and ui/startup.js).
// build.rs declares them and capabilities/main.json grants them to the main window only.

use crate::{daemon, login, updates, AppState};
use serde::Deserialize;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_notification::NotificationExt;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Notification {
    pub kind: String,
    pub bot_id: String,
    pub title: String,
    pub body: String,
}

/// True when the window shows the daemon's own page, not some other page.
fn from_daemon(window: &WebviewWindow, state: &AppState) -> bool {
    let origin = state.origin.lock().ok().and_then(|o| o.clone());
    match (window.url(), origin) {
        (Ok(url), Some(origin)) => url.origin().ascii_serialization() == origin,
        _ => false,
    }
}

fn clip(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

/// Shows a native notification. True when macOS took it.
#[tauri::command]
pub fn desktop_notify(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    notification: Notification,
) -> bool {
    if !from_daemon(&window, &state) {
        return false;
    }
    let shown = app
        .notification()
        .builder()
        .title(clip(&notification.title, 120))
        .body(clip(&notification.body, 400))
        .show();
    if let Err(error) = &shown {
        eprintln!(
            "KivoBot app: notification ({} for {}) not shown: {error}",
            notification.kind, notification.bot_id
        );
    }
    shown.is_ok()
}

/// The Dock badge: how many bots need the user. 0 clears it.
#[tauri::command]
pub fn desktop_set_badge(window: WebviewWindow, state: State<'_, AppState>, count: i64) {
    if !from_daemon(&window, &state) {
        return;
    }
    let count = count.clamp(0, 999);
    if let Err(error) = window.set_badge_count(if count > 0 { Some(count) } else { None }) {
        eprintln!("KivoBot app: Dock badge not set: {error}");
    }
}

/// The daemon's page is up. Runs the self-test once when KIVOBOT_DESKTOP_SELFTEST=1.
#[tauri::command]
pub fn desktop_ready(window: WebviewWindow, state: State<'_, AppState>) {
    if !from_daemon(&window, &state) {
        return;
    }
    println!("KivoBot app: page ready.");
    // For the start-at-login test: a login start must stay hidden once the page is up.
    let shown = window.is_visible().unwrap_or(false);
    updates::log(&format!("page ready; window {}", if shown { "shown" } else { "hidden" }));
    if state.self_test && !state.self_test_sent.swap(true, Ordering::SeqCst) {
        std::thread::spawn(move || {
            // Let the page draw first.
            std::thread::sleep(std::time::Duration::from_secs(3));
            let _ = window.eval(
                "window.dispatchEvent(new CustomEvent('kivobot:desktop', { detail: 'selftest' }))",
            );
        });
    }
}

#[tauri::command]
pub fn desktop_self_test_result(window: WebviewWindow, state: State<'_, AppState>, notified: bool) {
    if !from_daemon(&window, &state) {
        return;
    }
    let links = state.external_opens.load(Ordering::SeqCst);
    println!(
        "KivoBot app: self-test sent; notification shown: {notified}; badge set to 1; \
         links sent to the browser so far: {links}."
    );
}

/// The starting page's Try again button.
#[tauri::command]
pub fn desktop_retry(app: AppHandle, window: WebviewWindow, state: State<'_, AppState>) {
    if !from_daemon(&window, &state) {
        daemon::start(app, "Try again");
    }
}

/// What the starting page should show now, as JSON text.
#[tauri::command]
pub fn desktop_status(app: AppHandle) -> String {
    app.state::<AppState>().status.lock().map(|s| s.clone()).unwrap_or_default()
}

/// Opens an http, https, or mailto address in the default browser. The page sends here what
/// would open a new window: links with target=_blank and window.open, as app sign-in uses.
#[tauri::command]
pub fn desktop_open_external(
    window: WebviewWindow,
    state: State<'_, AppState>,
    url: String,
) -> bool {
    let opened = from_daemon(&window, &state) && daemon::open_external(&url);
    if opened {
        state.external_opens.fetch_add(1, Ordering::SeqCst);
    }
    opened
}

// ---- updates and start at login (T57) ----

fn page_allowed(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    if from_daemon(window, &app.state::<AppState>()) {
        Ok(())
    } else {
        Err("Not from KivoBot's page.".into())
    }
}

/// Settings → About: the version, the update address, and where an update is.
#[tauri::command]
pub fn desktop_updates_status(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<updates::Status, String> {
    page_allowed(&app, &window)?;
    Ok(updates::status(&app))
}

/// Check for updates. Answers once the check is done.
#[tauri::command]
pub async fn desktop_updates_check(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<updates::Status, String> {
    page_allowed(&app, &window)?;
    Ok(updates::check(&app).await)
}

/// Downloads and installs the update the last check found. The page reads the progress
/// through desktop_updates_status while this runs.
#[tauri::command]
pub async fn desktop_updates_install(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<updates::Status, String> {
    page_allowed(&app, &window)?;
    Ok(updates::install(&app).await)
}

/// Restart into the installed update.
#[tauri::command]
pub fn desktop_updates_restart(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    page_allowed(&app, &window)?;
    if updates::status(&app).state != "ready" {
        return Err("No update is ready.".into());
    }
    let handle = app.clone();
    app.run_on_main_thread(move || updates::restart(&handle)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn desktop_updates_set_automatic(
    app: AppHandle,
    window: WebviewWindow,
    on: bool,
) -> Result<updates::Status, String> {
    page_allowed(&app, &window)?;
    updates::set_automatic(&app, on)
}

/// Settings → General: start at login.
#[tauri::command]
pub fn desktop_login_status(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<login::Status, String> {
    page_allowed(&app, &window)?;
    Ok(login::status(&app))
}

#[tauri::command]
pub fn desktop_login_set(
    app: AppHandle,
    window: WebviewWindow,
    on: bool,
) -> Result<login::Status, String> {
    page_allowed(&app, &window)?;
    login::set(&app, on)
}
