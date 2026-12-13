// KivoBot for Mac (T36): one window around kivobotd. The app starts the daemon from the
// repository when it opens (or reuses one that already runs on the data folder), loads the
// daemon's launch link, and stops the daemon it started when it quits. Closing the window
// hides it; Quit (⌘Q) quits. Notifications and the Dock badge come from the web app through
// the commands in commands.rs.

mod commands;
mod daemon;
mod login;
mod menu;
mod updates;

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::webview::NewWindowResponse;
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_window_state::StateFlags;

/// The one window's label. capabilities/main.json names it too.
pub const MAIN: &str = "main";

#[derive(Default)]
pub struct AppState {
    /// The daemon this app started. None when it reused another one, or before start.
    pub daemon: Mutex<Option<kivobot_launcher::DaemonProcess>>,
    /// `http://127.0.0.1:<port>` of the daemon whose page the window shows.
    pub origin: Mutex<Option<String>>,
    /// The last daemon origin the window showed. Kept after that daemon stops.
    pub last_origin: Mutex<Option<String>>,
    /// `http://localhost:<port>`: the daemon's pages origin, from its "Pages" line (T50). Shared
    /// pages load from it in a locked frame.
    pub pages_origin: Mutex<Option<String>>,
    /// True once a page frame has loaded. From then on the window refuses other addresses
    /// without opening the browser, since it cannot tell a frame's navigation from its own.
    pub page_frames: AtomicBool,
    /// What the starting page shows, as JSON.
    pub status: Mutex<String>,
    pub starting: AtomicBool,
    /// The thread of the start in progress, so Quit can wait for it.
    pub start_thread: Mutex<Option<std::thread::JoinHandle<()>>>,
    /// The starting page's address, to go back to when the daemon stops.
    pub start_url: Mutex<Option<tauri::Url>>,
    pub quitting: AtomicBool,
    pub zoom: Mutex<f64>,
    /// KIVOBOT_DESKTOP_SELFTEST=1: send a pretend "needs you" once the page is up.
    pub self_test: bool,
    pub self_test_sent: AtomicBool,
    /// How many links the page sent to the browser. The self-test reports it.
    pub external_opens: AtomicU32,
    /// Auto-update (T57).
    pub updates: updates::Updates,
}

fn main() {
    let state = AppState {
        self_test: std::env::var("KIVOBOT_DESKTOP_SELFTEST").as_deref() == Ok("1"),
        zoom: Mutex::new(1.0),
        ..AppState::default()
    };

    let context = tauri::generate_context!();
    // `update:feed` asks a built app what it is before it signs it: the identifier and the
    // updater config are compiled in, so only the program can say. Print them and stop, with
    // no window and no daemon.
    if std::env::args().any(|arg| arg == kivobot_launcher::updates::CONFIG_ARG) {
        let config = context.config();
        let report = serde_json::json!({
            "identifier": config.identifier,
            "updater": config.plugins.0.get("updater"),
        });
        println!("{report}");
        return;
    }
    // The LaunchAgent is named for the bundle identifier, so a test build with its own
    // identifier never touches the real one.
    let login_label = context.config().identifier.clone();
    updates::configure(&login_label);
    let at_login = login::opened_at_login();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name(login_label)
                .arg(kivobot_launcher::updates::LOGIN_ARG)
                .build(),
        )
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        )
        .manage(state)
        .menu(menu::build)
        .on_menu_event(menu::handle)
        .invoke_handler(tauri::generate_handler![
            commands::desktop_notify,
            commands::desktop_set_badge,
            commands::desktop_ready,
            commands::desktop_self_test_result,
            commands::desktop_retry,
            commands::desktop_status,
            commands::desktop_open_external,
            commands::desktop_updates_status,
            commands::desktop_updates_check,
            commands::desktop_updates_install,
            commands::desktop_updates_restart,
            commands::desktop_updates_set_automatic,
            commands::desktop_login_status,
            commands::desktop_login_set,
        ])
        .setup(move |app| {
            let handle = app.handle().clone();
            let window = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("index.html".into()))
                .title("KivoBot")
                .inner_size(1280.0, 840.0)
                .min_inner_size(390.0, 480.0)
                // Opened at login: hidden in the Dock with the daemon running. The Dock icon
                // shows the window.
                .visible(!at_login)
                .on_navigation(move |url| daemon::navigation_allowed(&handle, url))
                // The page sends its own new windows to the browser (features/desktop). Anything
                // that still asks for one goes there too; the app never opens a second window.
                .on_new_window(|url, _features| {
                    daemon::open_external(url.as_str());
                    NewWindowResponse::Deny
                })
                .build()?;
            if let (Ok(url), Ok(mut slot)) =
                (window.url(), app.state::<AppState>().start_url.lock())
            {
                *slot = Some(url);
            }
            if let Some(theme) = daemon::forced_theme() {
                let _ = window.set_theme(Some(theme));
            }
            if at_login {
                updates::log("opened at login, window hidden");
            }
            login::repair(app.handle());
            login::self_test(app.handle());
            updates::init(app.handle());
            daemon::start(app.handle().clone(), "the app opened");
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window hides it, as Mac apps do. The Dock icon brings it back. On
            // Windows and Linux there is no way back, so closing quits there (T55).
            if let WindowEvent::CloseRequested { api, .. } = event {
                let quitting = window.state::<AppState>().quitting.load(Ordering::SeqCst);
                let hides = kivobot_launcher::platform::close_hides_window(
                    kivobot_launcher::System::current(),
                );
                if window.label() == MAIN && !quitting && hides {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .build(context)
        .expect("KivoBot could not open its window");

    app.run(|handle, event| match event {
        // The Dock icon. Tauri has this event on macOS only (T55).
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => daemon::show_main(handle),
        RunEvent::ExitRequested { .. } => {
            handle.state::<AppState>().quitting.store(true, Ordering::SeqCst);
        }
        RunEvent::Exit => daemon::stop(handle),
        _ => {}
    });
}
