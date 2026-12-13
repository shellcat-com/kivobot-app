// Start at login (T57), through Tauri's autostart plugin.
// - macOS: writes a LaunchAgent (`~/Library/LaunchAgents/<identifier>.plist`) that opens the app
//   with LOGIN_ARG, hidden in the Dock with the daemon running. Verifies bundle integrity and
//   repairs moved bundles.
// - Linux: writes an XDG autostart desktop entry via `tauri-plugin-autostart`.
// - Windows: writes a per-user Run registry entry via `tauri-plugin-autostart`.
// Off by default: nothing is written until the user turns it on.

use crate::updates::log;
use kivobot_launcher::updates::{test_build, LOGIN_ARG};
#[cfg(target_os = "macos")]
use kivobot_launcher::updates::{
    agent_fix, agent_program, bundle_of, plist_safe, temporary, translocated, AgentFix,
};
use serde::Serialize;
#[cfg(target_os = "macos")]
use std::path::{Path, PathBuf};
use tauri::AppHandle;
#[cfg(target_os = "macos")]
use tauri::Manager;
use tauri_plugin_autostart::ManagerExt;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub enabled: bool,
    /// False when this copy of the app cannot start at login; `reason` says why.
    pub available: bool,
    /// "translocated" (a read-only copy macOS made), "noBundle" (a development binary), or
    /// "path" (a folder name the LaunchAgent file cannot hold).
    pub reason: Option<&'static str>,
}

/// True when the login item opened this app at login.
pub fn opened_at_login() -> bool {
    std::env::args().any(|arg| arg == LOGIN_ARG)
}

#[cfg(target_os = "macos")]
fn unavailable() -> Option<&'static str> {
    let Ok(exe) = std::env::current_exe() else { return Some("noBundle") };
    let exe = exe.canonicalize().unwrap_or(exe);
    match bundle_of(&exe) {
        None => Some("noBundle"),
        Some(bundle) if translocated(&bundle) || temporary(&bundle) => Some("translocated"),
        Some(_) if !plist_safe(&exe) => Some("path"),
        Some(_) => None,
    }
}

#[cfg(not(target_os = "macos"))]
fn unavailable() -> Option<&'static str> {
    if std::env::current_exe().is_err() {
        Some("noBundle")
    } else {
        None
    }
}

/// This app's executable, as the LaunchAgent names it: the real path.
#[cfg(target_os = "macos")]
fn this_exe() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    Some(exe.canonicalize().unwrap_or(exe))
}

/// The program the LaunchAgent runs now. None when there is no LaunchAgent, or when the file
/// cannot be read as one.
#[cfg(target_os = "macos")]
fn agent_runs(app: &AppHandle) -> Option<String> {
    let file = app
        .path()
        .home_dir()
        .ok()?
        .join("Library")
        .join("LaunchAgents")
        .join(format!("{}.plist", app.config().identifier));
    agent_program(&std::fs::read_to_string(file).ok()?)
}

/// On only when the LaunchAgent is there and runs this app. A LaunchAgent for another path
/// is not this app's start at login.
#[cfg(target_os = "macos")]
fn enabled(app: &AppHandle) -> bool {
    let there = app.autolaunch().is_enabled().unwrap_or(false);
    let (Some(program), Some(exe)) = (agent_runs(app), this_exe()) else { return false };
    there && Path::new(&program) == exe
}

#[cfg(not(target_os = "macos"))]
fn enabled(app: &AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

pub fn status(app: &AppHandle) -> Status {
    let reason = unavailable();
    Status { enabled: enabled(app), available: reason.is_none(), reason }
}

/// When the app opens on macOS: a LaunchAgent that runs another path than this app (the app was
/// moved, or something changed the file) is written again for this app. When this copy is
/// translocated or in a temporary folder, its own path will not last, so a LaunchAgent whose
/// program is gone is removed instead, and one that runs an installed copy is left alone.
#[cfg(target_os = "macos")]
pub fn repair(app: &AppHandle) {
    let Some(exe) = this_exe() else { return };
    let program = agent_runs(app);
    let there = program.as_deref().is_some_and(|p| Path::new(p).is_file());
    let result = match agent_fix(program.as_deref(), &exe, there) {
        AgentFix::Keep => return,
        AgentFix::Rewrite => app.autolaunch().enable().map(|()| "rewritten for this app"),
        AgentFix::Remove => app.autolaunch().disable().map(|()| "removed: this copy is temporary"),
    };
    match result {
        Ok(done) => log(&format!("start at login pointed at another path; {done}")),
        Err(error) => log(&format!("start at login could not be repaired: {error}")),
    }
}

#[cfg(not(target_os = "macos"))]
pub fn repair(_app: &AppHandle) {}

pub fn set(app: &AppHandle, on: bool) -> Result<Status, String> {
    if on {
        if let Some(reason) = unavailable() {
            return Err(match reason {
                "translocated" => "Move KivoBot to Applications first, then open it from there.",
                "path" => "KivoBot's folder name has a character the login item cannot hold.",
                _ => "Only the KivoBot app can start at login.",
            }
            .into());
        }
        app.autolaunch().enable().map_err(|e| e.to_string())?;
    } else {
        app.autolaunch().disable().map_err(|e| e.to_string())?;
    }
    log(&format!("start at login {}", if on { "on" } else { "off" }));
    Ok(status(app))
}

/// Tests: KIVOBOT_LOGIN_SELFTEST=on|off|status turns start at login on or off through the same
/// code the switch uses, and logs what is there. Only in a build with a test identifier.
pub fn self_test(app: &AppHandle) {
    let Ok(want) = std::env::var("KIVOBOT_LOGIN_SELFTEST") else { return };
    let identifier = app.config().identifier.clone();
    if !test_build(&identifier) {
        log("login self-test refused: this is the real app, not a test build");
        return;
    }
    let result = match want.as_str() {
        "on" => set(app, true),
        "off" => set(app, false),
        _ => Ok(status(app)),
    };
    match result {
        Ok(s) => log(&format!(
            "login self-test {want}: label {identifier}; enabled {}; available {}",
            s.enabled, s.available
        )),
        Err(error) => log(&format!("login self-test {want} failed: {error}")),
    }
}
