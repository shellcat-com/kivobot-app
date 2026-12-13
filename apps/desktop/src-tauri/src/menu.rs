// The menu bar: KivoBot (About, Settings ⌘,, Quit), Edit, View (reload, zoom), Window.

use crate::{daemon, AppState, MAIN};
use tauri::menu::{AboutMetadata, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager, Runtime};

const ZOOM_STEPS: [f64; 9] = [0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75];

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let about = AboutMetadata {
        name: Some("KivoBot".into()),
        version: Some(app.package_info().version.to_string()),
        comments: Some("A team of AI bots on this Mac.".into()),
        ..Default::default()
    };
    let kivobot = Submenu::with_items(
        app,
        "KivoBot",
        true,
        &[
            &PredefinedMenuItem::about(app, Some("About KivoBot"), Some(about))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, Some("Hide KivoBot"))?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, Some("Quit KivoBot"))?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &MenuItem::with_id(app, "reload", "Reload", true, Some("CmdOrCtrl+R"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "zoom-reset", "Actual Size", true, Some("CmdOrCtrl+0"))?,
            &MenuItem::with_id(app, "zoom-in", "Zoom In", true, Some("CmdOrCtrl+="))?,
            &MenuItem::with_id(app, "zoom-out", "Zoom Out", true, Some("CmdOrCtrl+-"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, Some("Zoom"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "show", "KivoBot", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;
    Menu::with_items(app, &[&kivobot, &edit, &view, &window])
}

/// The next zoom step up or down from `current`.
fn next_zoom(current: f64, up: bool) -> f64 {
    if up {
        ZOOM_STEPS.iter().copied().find(|z| *z > current + 0.001).unwrap_or(current)
    } else {
        ZOOM_STEPS.iter().rev().copied().find(|z| *z < current - 0.001).unwrap_or(current)
    }
}

pub fn handle(app: &AppHandle, event: MenuEvent) {
    let Some(window) = app.get_webview_window(MAIN) else { return };
    match event.id().as_ref() {
        "settings" => {
            daemon::show_main(app);
            let _ = window.eval(
                "window.dispatchEvent(new CustomEvent('kivobot:desktop', { detail: 'settings' }))",
            );
        }
        "show" => daemon::show_main(app),
        "reload" => {
            let on_daemon = app.state::<AppState>().origin.lock().is_ok_and(|o| o.is_some());
            if on_daemon {
                let _ = window.eval("location.reload()");
            } else {
                daemon::start(app.clone(), "the Reload menu item");
            }
        }
        id @ ("zoom-in" | "zoom-out" | "zoom-reset") => {
            let state = app.state::<AppState>();
            let Ok(mut zoom) = state.zoom.lock() else { return };
            *zoom = match id {
                "zoom-in" => next_zoom(*zoom, true),
                "zoom-out" => next_zoom(*zoom, false),
                _ => 1.0,
            };
            let _ = window.set_zoom(*zoom);
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::next_zoom;

    #[test]
    fn zoom_moves_one_step_and_stops_at_the_ends() {
        assert_eq!(next_zoom(1.0, true), 1.1);
        assert_eq!(next_zoom(1.0, false), 0.9);
        assert_eq!(next_zoom(1.75, true), 1.75);
        assert_eq!(next_zoom(0.67, false), 0.67);
    }
}
