// Starting, showing, and stopping kivobotd from the app. The steps that can be tested
// without a window live in the kivobot-launcher crate.

use crate::{AppState, MAIN};
use kivobot_launcher::{
    daemon_path, daemon_source, external_url, find_bun, loggable, login_shell_path, platform,
    reachable, spawn_daemon, standard_bun_fallbacks, DaemonCommand, DaemonProcess, DaemonProgram,
    DaemonSource, Launch, LookupError, System, WaitError,
};
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Theme, Url};

/// How long the daemon may take to print its launch line.
const START_TIMEOUT: Duration = Duration::from_secs(60);
/// How long the daemon gets after SIGTERM before its group gets SIGKILL. The daemon stops its
/// engines on SIGTERM: measured 0.6 to 0.8 s with a Claude Code run active. A stuck engine
/// can take about 10 s (a 2 s close wait, then a 5 s SIGTERM grace for its own group), so 15 s
/// covers that before anything is killed.
pub const STOP_GRACE: Duration = Duration::from_secs(15);
/// How long Quit waits for a start that is still running. The login shell may take 3 s, then
/// a daemon that was just spawned gets STOP_GRACE.
const START_JOIN_LIMIT: Duration = Duration::from_secs(20);
/// How often the app checks that the daemon it started still runs.
const WATCH_EVERY: Duration = Duration::from_secs(1);
/// How long the app checks that a daemon it reused still answers. A daemon that stops in
/// this time was on its way out (the app that started it crashed), so this app starts its own.
const REUSE_WATCH: Duration = Duration::from_secs(8);

/// KIVOBOT_DESKTOP_THEME=light|dark forces the window's look (for screenshots). Otherwise the
/// window follows the system.
pub fn forced_theme() -> Option<Theme> {
    match std::env::var("KIVOBOT_DESKTOP_THEME").as_deref() {
        Ok("light") => Some(Theme::Light),
        Ok("dark") => Some(Theme::Dark),
        _ => None,
    }
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Opens an http, https, or mailto address in the default browser. False for anything else.
/// KIVOBOT_DESKTOP_OPEN_DRY_RUN=1 only logs it (for tests).
pub fn open_external(raw: &str) -> bool {
    let Some(url) = external_url(raw) else {
        return false;
    };
    if std::env::var("KIVOBOT_DESKTOP_OPEN_DRY_RUN").as_deref() == Ok("1") {
        println!("KivoBot app: would open in the browser: {}", loggable(&url));
        return true;
    }
    println!("KivoBot app: open in the browser: {}", loggable(&url));
    // `open` returns at once; the thread only reaps it. Windows and Linux use rundll32 and
    // xdg-open (T55, untested).
    std::thread::spawn(move || {
        let (program, args) = platform::open_command(System::current(), url.as_str());
        let _ = std::process::Command::new(program).args(args).status();
    });
    true
}

/// The window stays on the starting page or the daemon's page, and its frames may load the
/// daemon's pages origin (T50). Any other web link opens in the default browser, until a page
/// frame has loaded: then any other address is refused and nothing opens (ADR 0023).
///
/// WKWebView asks about every frame's navigations, but wry passes only the address, so this
/// cannot tell a frame from the window. A shared HTML page could send its own frame elsewhere;
/// it must not open the browser by itself. The app's own links open new windows
/// (target=_blank), which `on_new_window` sends to the browser, so they still work.
pub fn navigation_allowed(app: &AppHandle, url: &Url) -> bool {
    if matches!(url.scheme(), "tauri" | "about") {
        return true;
    }
    let state = app.state::<AppState>();
    let here = url.origin().ascii_serialization();
    let origin = state.origin.lock().ok().and_then(|o| o.clone());
    if origin.is_some_and(|origin| here == origin) {
        return true;
    }
    if pages_origin(app).is_some_and(|pages| here == pages) {
        state.page_frames.store(true, Ordering::SeqCst);
        return true;
    }
    // A page of a daemon that stopped may try to reload itself. Its address never goes to
    // the browser; the window shows the starting page instead.
    let last = state.last_origin.lock().ok().and_then(|o| o.clone());
    if last.is_some_and(|last| here == last) {
        return false;
    }
    if state.page_frames.load(Ordering::SeqCst) {
        println!("KivoBot app: refused a navigation to {}.", loggable(url.as_str()));
        return false;
    }
    open_external(url.as_str());
    false
}

/// The pages origin from a line "Pages http://localhost:<port>", or None for any other line.
pub fn parse_pages_line(line: &str) -> Option<String> {
    let rest = line.trim().strip_prefix("Pages http://localhost:")?;
    let port: u16 = rest.parse().ok()?;
    if port == 0 || rest != port.to_string() {
        return None;
    }
    Some(format!("http://localhost:{port}"))
}

/// The daemon's pages origin. Read from the output of the daemon this app started the first
/// time it is needed, and kept.
fn pages_origin(app: &AppHandle) -> Option<String> {
    let state = app.state::<AppState>();
    if let Some(known) = state.pages_origin.lock().ok().and_then(|o| o.clone()) {
        return Some(known);
    }
    let tail = state.daemon.lock().ok().and_then(|slot| slot.as_ref().map(DaemonProcess::tail));
    let found = tail?.iter().find_map(|line| parse_pages_line(line));
    if let (Some(found), Ok(mut slot)) = (found.as_ref(), state.pages_origin.lock()) {
        *slot = Some(found.clone());
    }
    found
}

/// Keeps the pages origin of a launch, from the lines the daemon printed after its launch line.
fn remember_pages(app: &AppHandle, lines: &[String]) {
    let found = lines.iter().find_map(|line| parse_pages_line(line));
    if let Ok(mut slot) = app.state::<AppState>().pages_origin.lock() {
        *slot = found.clone();
    }
    match found {
        Some(origin) => println!("KivoBot app: pages at {origin}."),
        None => println!("KivoBot app: the daemon named no pages origin."),
    }
}

/// True when the slot holds a daemon this app started and it still runs.
fn owned_running(app: &AppHandle) -> bool {
    let state = app.state::<AppState>();
    let Ok(mut slot) = state.daemon.lock() else { return false };
    slot.as_mut().is_some_and(DaemonProcess::is_running)
}

/// Starts (or reuses) the daemon on a background thread, then loads its page. When the daemon
/// this app started still runs, it only loads the page again.
pub fn start(app: AppHandle, reason: &str) {
    let state = app.state::<AppState>();
    if state.quitting.load(Ordering::SeqCst) {
        return;
    }
    println!("KivoBot app: start ({reason}).");
    if owned_running(&app) {
        reload_page(&app);
        return;
    }
    if state.starting.swap(true, Ordering::SeqCst) {
        return;
    }
    set_status(&app, serde_json::json!({ "state": "starting" }));
    let thread_app = app.clone();
    let handle = std::thread::spawn(move || {
        let app = thread_app;
        let result = start_daemon(&app);
        let state = app.state::<AppState>();
        state.starting.store(false, Ordering::SeqCst);
        match result {
            Ok(launch) => open_page(&app, &launch),
            Err(failure) => set_status(&app, failure.to_json()),
        }
    });
    if let Ok(mut slot) = state.start_thread.lock() {
        *slot = Some(handle);
    };
}

/// Loads the running daemon's page again. Its session cookie is still in the window.
fn reload_page(app: &AppHandle) {
    let origin = app.state::<AppState>().origin.lock().ok().and_then(|o| o.clone());
    let url = origin.and_then(|origin| format!("{origin}/").parse::<Url>().ok());
    if let (Some(window), Some(url)) = (app.get_webview_window(MAIN), url) {
        let _ = window.navigate(url);
    }
}

fn open_page(app: &AppHandle, launch: &Launch) {
    let state = app.state::<AppState>();
    if state.quitting.load(Ordering::SeqCst) {
        return;
    }
    if let Ok(mut current) = state.origin.lock() {
        *current = Some(launch.origin());
    }
    if let Ok(mut last) = state.last_origin.lock() {
        *last = Some(launch.origin());
    }
    let owned = matches!(launch, Launch::Started(_));
    println!("KivoBot app: daemon ready ({}).", if owned { "started" } else { "reused" });
    match (app.get_webview_window(MAIN), launch.url().parse::<Url>()) {
        (Some(window), Ok(url)) => {
            if let Err(error) = window.navigate(url) {
                set_status(app, Failure::Other(error.to_string()).to_json());
            }
        }
        _ => set_status(app, Failure::Other("The launch link could not be read.".into()).to_json()),
    }
}

enum Failure {
    NoBun,
    NoRepo(PathBuf),
    /// The self-contained app has no daemon of its own that can run.
    Damaged,
    Exited(Vec<String>),
    Stopped(Vec<String>),
    Timeout,
    Quitting,
    Other(String),
}

impl Failure {
    fn to_json(&self) -> serde_json::Value {
        let (title, detail) = match self {
            Failure::NoBun => (
                "KivoBot needs Bun".to_string(),
                "Install Bun from bun.sh, then try again.".to_string(),
            ),
            Failure::NoRepo(dir) => (
                "KivoBot could not find its files".to_string(),
                format!(
                    "It looked in {}. Set KIVOBOT_REPO to the KivoBot folder, then open the app again.",
                    dir.display()
                ),
            ),
            Failure::Damaged => ("KivoBot is damaged".to_string(), DAMAGED_DETAIL.to_string()),
            Failure::Exited(tail) => (
                "KivoBot did not start".to_string(),
                if tail.is_empty() {
                    "The background service stopped before it was ready.".to_string()
                } else {
                    tail.join("\n")
                },
            ),
            Failure::Stopped(tail) => (
                "KivoBot stopped".to_string(),
                if tail.is_empty() {
                    "The background service stopped. Try again to start it.".to_string()
                } else {
                    tail.join("\n")
                },
            ),
            Failure::Timeout => (
                "KivoBot is taking too long to start".to_string(),
                "The background service did not answer within a minute.".to_string(),
            ),
            Failure::Quitting => ("KivoBot is quitting".to_string(), String::new()),
            Failure::Other(text) => ("KivoBot did not start".to_string(), text.clone()),
        };
        // Trying again cannot bring back a missing daemon.
        let retry = !matches!(self, Failure::Quitting | Failure::Damaged);
        // The daemon's own output shows in the code font.
        let log =
            matches!(self, Failure::Exited(tail) | Failure::Stopped(tail) if !tail.is_empty());
        serde_json::json!({
            "state": "error",
            "title": title,
            "detail": detail,
            "retry": retry,
            "log": log,
        })
    }
}

/// What the starting page says under "KivoBot is damaged".
const DAMAGED_DETAIL: &str = "Download it again.";

fn start_daemon(app: &AppHandle) -> Result<Launch, Failure> {
    let state = app.state::<AppState>();
    let system = System::current();
    let home = std::env::var_os(platform::home_var(system)).map(PathBuf::from);
    // The self-contained app runs its own compiled daemon (T53), and is damaged without it.
    // The development app runs the daemon with Bun from the repository, which it checks
    // before it asks the login shell.
    let found = daemon_source(
        std::env::current_exe().ok().as_deref(),
        std::env::var_os("KIVOBOT_REPO").as_deref(),
        env!("KIVOBOT_REPO_BAKED"),
    )
    .map_err(lookup_failure)?;
    // Windows has no login shell to ask (T55).
    let login = if platform::asks_login_shell(system) {
        let shell = std::env::var_os("SHELL")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(platform::default_shell(system)));
        login_shell_path(&shell, Duration::from_secs(3))
    } else {
        None
    };
    let current = std::env::var("PATH").ok();
    let path = daemon_path(login.as_deref(), current.as_deref(), home.as_deref());
    let program = match found {
        DaemonSource::Bundled(exe) => {
            println!("KivoBot app: the daemon is {}.", exe.display());
            let cwd = home.clone().unwrap_or_else(|| PathBuf::from("/"));
            DaemonProgram::Bundled { exe, cwd }
        }
        DaemonSource::Repo(repo) => {
            let bun = find_bun(Some(path.as_ref()), &standard_bun_fallbacks(home.as_deref()))
                .map_err(lookup_failure)?;
            DaemonProgram::Repo { bun, repo }
        }
    };

    // Quit may have come while the login shell answered. Then spawn nothing.
    if state.quitting.load(Ordering::SeqCst) {
        return Err(Failure::Quitting);
    }
    let command = DaemonCommand { program, env: vec![("PATH".to_string(), path)] };
    let (process, waiter) =
        spawn_daemon(&command).map_err(|error| Failure::Other(error.to_string()))?;
    let pid = process.pid();
    let previous = state.daemon.lock().ok().and_then(|mut slot| slot.replace(process));
    // Never drop a daemon without stopping it. `start` only gets here when it has ended.
    if let Some(previous) = previous {
        previous.stop(STOP_GRACE);
    }
    // Quit came between the check above and now: `stop` may have found the slot empty.
    if state.quitting.load(Ordering::SeqCst) {
        stop_owned(app);
        return Err(Failure::Quitting);
    }

    let result = waiter.wait(START_TIMEOUT);
    let take = || take_if(app, pid);
    match result {
        Ok(launch @ Launch::Started(_)) => {
            println!("KivoBot app: started the daemon, pid {pid}.");
            // The "Pages" line comes right after the launch line (T50).
            remember_pages(app, &wait_for_pages(app, pid));
            watch(app.clone(), pid);
            Ok(launch)
        }
        Ok(launch @ Launch::Reused(_)) => {
            // That process only fetched a link. It ends by itself; the daemon is not ours.
            if let Some(mut process) = take() {
                let ended = process.wait_exit(Duration::from_secs(5));
                // Its output reader may still be taking the last line.
                std::thread::sleep(Duration::from_millis(100));
                remember_pages(app, &process.tail());
                if !ended {
                    process.stop(STOP_GRACE);
                }
            }
            watch_reused(app.clone(), launch.origin());
            Ok(launch)
        }
        Err(WaitError::Exited { tail, .. }) => {
            if let Some(mut process) = take() {
                process.wait_exit(Duration::from_secs(5));
            }
            Err(Failure::Exited(tail))
        }
        Err(WaitError::Timeout) => {
            if let Some(process) = take() {
                process.stop(STOP_GRACE);
            }
            Err(Failure::Timeout)
        }
    }
}

/// The started daemon's output after its launch line, once it holds the "Pages" line, or after
/// two seconds.
fn wait_for_pages(app: &AppHandle, pid: u32) -> Vec<String> {
    let started = Instant::now();
    loop {
        let tail = app
            .state::<AppState>()
            .daemon
            .lock()
            .ok()
            .and_then(|slot| slot.as_ref().filter(|p| p.pid() == pid).map(DaemonProcess::tail))
            .unwrap_or_default();
        if tail.iter().any(|line| parse_pages_line(line).is_some())
            || started.elapsed() > Duration::from_secs(2)
        {
            return tail;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

/// Takes the slot's process only if it is still the one with `pid`.
fn take_if(app: &AppHandle, pid: u32) -> Option<DaemonProcess> {
    let state = app.state::<AppState>();
    let mut slot = state.daemon.lock().ok()?;
    if slot.as_ref().is_some_and(|p| p.pid() == pid) {
        slot.take()
    } else {
        None
    }
}

/// Watches the daemon this app started. If it ends while the app is open, the window goes
/// back to the starting page with what happened and Try again.
fn watch(app: AppHandle, pid: u32) {
    std::thread::spawn(move || loop {
        std::thread::sleep(WATCH_EVERY);
        let state = app.state::<AppState>();
        if state.quitting.load(Ordering::SeqCst) {
            return;
        }
        let ended = {
            let Ok(mut slot) = state.daemon.lock() else { return };
            match slot.as_mut() {
                Some(process) if process.pid() == pid => {
                    if process.is_running() {
                        None
                    } else {
                        slot.take().map(|process| process.tail())
                    }
                }
                // Replaced or taken by Quit: someone else looks after it now.
                _ => return,
            }
        };
        if let Some(tail) = ended {
            println!("KivoBot app: the daemon, pid {pid}, stopped by itself.");
            daemon_stopped(&app, tail);
            return;
        }
    });
}

/// Checks a reused daemon for its first seconds. If it stops answering (twice in a row), the
/// app starts again, which starts its own daemon, instead of leaving a dead page.
fn watch_reused(app: AppHandle, origin: String) {
    std::thread::spawn(move || {
        let started = Instant::now();
        let mut misses = 0;
        while started.elapsed() < REUSE_WATCH {
            std::thread::sleep(WATCH_EVERY);
            let state = app.state::<AppState>();
            if state.quitting.load(Ordering::SeqCst) {
                return;
            }
            // Another start or a daemon of our own took over: nothing to watch.
            let current = state.origin.lock().ok().and_then(|o| o.clone());
            if current.as_deref() != Some(origin.as_str()) || owned_running(&app) {
                return;
            }
            if reachable(&origin, Duration::from_millis(500)) {
                misses = 0;
                continue;
            }
            misses += 1;
            if misses >= 2 {
                println!("KivoBot app: the reused daemon at {origin} stopped.");
                if let Ok(mut current) = state.origin.lock() {
                    *current = None;
                }
                start(app.clone(), "the reused daemon stopped");
                return;
            }
        }
    });
}

fn daemon_stopped(app: &AppHandle, tail: Vec<String>) {
    let state = app.state::<AppState>();
    if let Ok(mut origin) = state.origin.lock() {
        *origin = None;
    }
    set_status(app, Failure::Stopped(tail).to_json());
    let start_url = state.start_url.lock().ok().and_then(|u| u.clone());
    if let (Some(window), Some(url)) = (app.get_webview_window(MAIN), start_url) {
        let _ = window.navigate(url);
    }
}

fn lookup_failure(error: LookupError) -> Failure {
    match error {
        LookupError::NoBun => Failure::NoBun,
        LookupError::NoRepo(dir) => Failure::NoRepo(dir),
        LookupError::Damaged => Failure::Damaged,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_a_pages_line_on_localhost() {
        assert_eq!(
            parse_pages_line("Pages http://localhost:51234\n"),
            Some("http://localhost:51234".to_string())
        );
        for line in [
            "Pages http://127.0.0.1:51234",
            "Pages http://localhost:0",
            "Pages http://localhost:99999",
            "Pages http://localhost:5123/x",
            "Pages http://localhost:+5123",
            "Pages https://localhost:5123",
            "log: Pages http://localhost:5123",
            "KivoBot is running. Open http://127.0.0.1:47100/#k=a",
        ] {
            assert_eq!(parse_pages_line(line), None, "{line}");
        }
    }

    #[test]
    fn a_damaged_app_says_to_download_it_again() {
        let page = lookup_failure(LookupError::Damaged).to_json();
        assert_eq!(page["state"], "error");
        assert_eq!(page["title"], "KivoBot is damaged");
        assert_eq!(page["detail"], "Download it again.");
        // No Try again, and no word about Bun, the repository, or KIVOBOT_REPO.
        assert_eq!(page["retry"], false);
        assert_eq!(page["log"], false);
    }
}

fn set_status(app: &AppHandle, status: serde_json::Value) {
    let text = status.to_string();
    if let Ok(mut current) = app.state::<AppState>().status.lock() {
        current.clone_from(&text);
    }
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.eval(format!("window.kivobotStartup && window.kivobotStartup({text})"));
    }
}

/// Stops the daemon in the slot, if any.
fn stop_owned(app: &AppHandle) {
    let process = app.state::<AppState>().daemon.lock().ok().and_then(|mut slot| slot.take());
    if let Some(process) = process {
        let pid = process.pid();
        let started = Instant::now();
        let outcome = process.stop(STOP_GRACE);
        println!(
            "KivoBot app: stopped the daemon, pid {pid} ({outcome:?}, {} ms).",
            started.elapsed().as_millis()
        );
    }
}

/// Runs when the app quits: stops the daemon this app started, and waits for a start that is
/// still running so it cannot leave a daemon behind.
pub fn stop(app: &AppHandle) {
    let state = app.state::<AppState>();
    state.quitting.store(true, Ordering::SeqCst);
    stop_owned(app);
    let handle = state.start_thread.lock().ok().and_then(|mut slot| slot.take());
    if let Some(handle) = handle {
        let started = Instant::now();
        while !handle.is_finished() && started.elapsed() < START_JOIN_LIMIT {
            std::thread::sleep(Duration::from_millis(25));
        }
    }
    stop_owned(app);
}
