//! Window behaviour that only exists on macOS, Windows, and Linux.
//! Mobile shells reuse the URL rules and the local page, not this file.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_dialog::DialogExt;
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Position, Size, WebviewWindow, Window,
    WindowEvent,
};

static UPDATING: AtomicBool = AtomicBool::new(false);
struct UpdateGuard;
impl Drop for UpdateGuard { fn drop(&mut self) { UPDATING.store(false, Ordering::SeqCst); } }

static READY: AtomicBool = AtomicBool::new(false);

#[derive(Serialize, Deserialize)]
struct Placement {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

pub fn mark_ready() {
    READY.store(true, Ordering::SeqCst);
}

pub fn focus_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

const ZOOM_IN_ID: &str = "zoom-in";
const ZOOM_OUT_ID: &str = "zoom-out";
const ZOOM_RESET_ID: &str = "zoom-reset";

pub fn install_menu(app: &tauri::App) -> tauri::Result<()> {
    let diagnostics = MenuItem::with_id(app, "diagnostics", "Export diagnostics", true, None::<&str>)?;
    let updates = MenuItem::with_id(app, "updates", "Check for updates", true, None::<&str>)?;
    let reload_item = MenuItem::with_id(app, "reload", "Reload", true, Some("CmdOrCtrl+R"))?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, Some("CmdOrCtrl+Q"))?;
    let submenu = Submenu::with_items(app, "Ensemble", true, &[&diagnostics, &updates, &reload_item, &quit])?;
    // A custom menu replaces Tauri's default one. On macOS the webview only gets
    // Cmd+C, Cmd+V, Cmd+X, Cmd+A and Cmd+Z through Edit menu items, so without
    // this submenu paste (and copy, select all, undo) silently do nothing.
    // On Linux, muda 0.20's predefined Cut types "ctrl+X" through libxdo, and the
    // uppercase X makes that Ctrl+Shift+X, so the item does nothing. Linux gets its
    // own Cut item instead (see `linux_edit`); macOS and Windows keep the predefined one.
    #[cfg(target_os = "linux")]
    let cut = linux_edit::cut_item(app)?;
    #[cfg(not(target_os = "linux"))]
    let cut = PredefinedMenuItem::cut(app, None)?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &cut,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    // View: the window's zoom (`change_zoom`, lib.rs), 50% to 200%. On macOS these accelerators also
    // answer the keys when the focus is in a frame; on Windows and Linux the window has no menu bar,
    // so `frame_script` answers them, and the items are in the title bar's menu.
    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &MenuItem::with_id(app, ZOOM_RESET_ID, "Actual Size", true, Some("CmdOrCtrl+0"))?,
            &MenuItem::with_id(app, ZOOM_IN_ID, "Zoom In", true, Some("CmdOrCtrl+="))?,
            &MenuItem::with_id(app, ZOOM_OUT_ID, "Zoom Out", true, Some("CmdOrCtrl+-"))?,
        ],
    )?;
    let menu = Menu::with_items(app, &[&submenu, &edit, &view])?;
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| match event.id.as_ref() {
        "diagnostics" => {
            if let Err(error) = export_diagnostics(app) {
                eprintln!("ensemble desktop: diagnostics failed: {error}");
            }
        }
        "updates" => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let message = check_for_updates(&app, true).await;
                eprintln!("ensemble desktop: {message}");
                app.dialog().message(message).title("Ensemble updates").show(|_| {});
            });
        }
        "reload" => reload(app),
        ZOOM_IN_ID => {
            crate::change_zoom(app, crate::zoom::ZoomChange::In);
        }
        ZOOM_OUT_ID => {
            crate::change_zoom(app, crate::zoom::ZoomChange::Out);
        }
        ZOOM_RESET_ID => {
            crate::change_zoom(app, crate::zoom::ZoomChange::Reset);
        }
        #[cfg(target_os = "linux")]
        linux_edit::CUT_ID => linux_edit::cut(app),
        "quit" => app.exit(0),
        _ => {}
    });
    Ok(())
}

/// Every page's top frame:
///
/// - The page says whether it draws the title bar (`page_frame`): a page that does not (a server
///   whose Hub has no frameless support) gets the OS title bar back.
/// - Windows and Linux (`titleBar` "custom"): the window has no menu bar, so its shortcuts have
///   nothing to answer them. Ctrl+R reloads (on the start page it connects again, as the menu
///   does) and Ctrl+Q closes the window, which quits. The key is read as typed, and by its
///   position when the layout types a letter of another alphabet there, as GTK's accelerators did.
/// - Zoom (`zoom`, lib.rs): Cmd on macOS, Ctrl elsewhere, with = or + (the keypad's too) zooms in,
///   - zooms out and 0 goes back to 100%, wherever the focus is in this page, text fields included,
///   as browsers do. The page's own handlers come first: one that takes the key (a diagram's own
///   zoom) keeps it. Ctrl with the mouse wheel, or a pinch on a trackpad, zooms a step at a time.
///   On macOS the View menu answers the same keys when the focus is in a frame; elsewhere Node's
///   frame passes them to the Hub (`zoom` on the embed bridge).
pub fn frame_script() -> &'static str {
    r#"(function(){if(window.top!==window||window.__ensembleFrame)return;window.__ensembleFrame=true;function core(){return window.__TAURI__&&window.__TAURI__.core;}var desktop=window.__ENSEMBLE_DESKTOP__||{};if(desktop.titleBar==="custom")document.addEventListener("keydown",function(e){if(!e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||e.repeat)return;var k=String(e.key||"").toLowerCase();if(!/^[a-z]$/.test(k)&&/^\p{L}$/u.test(k))k=e.code==="KeyR"?"r":e.code==="KeyQ"?"q":k;if(k!=="r"&&k!=="q")return;e.preventDefault();if(k==="q"){var t=core();if(t)t.invoke("plugin:window|close").catch(function(){});return;}var shell=location.protocol==="tauri:"||location.hostname==="tauri.localhost";var connect=shell&&document.getElementById("connect");if(connect)connect.click();else location.reload();},true);var mac=desktop.platform==="macos";function zoomOf(e){if(e.altKey||(mac?!e.metaKey||e.ctrlKey:!e.ctrlKey||e.metaKey))return null;var k=e.key,c=e.code;if(k==="="||k==="+"||c==="Equal"||c==="NumpadAdd")return"in";if(k==="-"||k==="_"||c==="Minus"||c==="NumpadSubtract")return"out";if(k==="0"||c==="Digit0"||c==="Numpad0")return"reset";return null;}function zoom(change){var t=core();if(t)t.invoke("zoom",{change:change}).catch(function(){});}window.addEventListener("keydown",function(e){if(e.defaultPrevented||e.isComposing)return;var change=zoomOf(e);if(!change||!core())return;e.preventDefault();zoom(change);});var wheel=0,stepped=0,seen=0;window.addEventListener("wheel",function(e){if(!e.ctrlKey||e.defaultPrevented||!core())return;e.preventDefault();var now=Date.now();if(now-seen>300)wheel=0;seen=now;wheel+=e.deltaMode===1?e.deltaY*40:e.deltaY;if(Math.abs(wheel)<50||now-stepped<120)return;zoom(wheel<0?"in":"out");wheel=0;stepped=now;},{passive:false});function report(){var t=core();if(t)t.invoke("page_frame",{drawn:document.documentElement.hasAttribute("data-title-bar")}).catch(function(){});}if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",report,{once:true});else report();})();"#
}

/// Edit → Cut on Linux.
///
/// muda 0.20 (the version Tauri 2.12 pins) runs the predefined Cut item by sending
/// the key sequence "ctrl+X" through libxdo. libxdo reads the uppercase X as
/// Shift+X, so the webview gets Ctrl+Shift+X and nothing is cut. muda 0.21 drops
/// libxdo and fixes this, but Tauri does not accept muda 0.21 yet.
///
/// This item asks the focused WebKitWebView to run its own "Cut" editing command,
/// which is what WebKit runs for a real Ctrl+X: it fires the page's `cut` event and
/// moves the selection to the clipboard. The window has no menu bar, so the menu's
/// accelerators are not attached to it: Ctrl+X goes straight to the webview, and
/// the accelerator only labels the item in the title bar's menu.
#[cfg(target_os = "linux")]
mod linux_edit {
    use tauri::menu::MenuItem;
    use tauri::{AppHandle, Manager};
    use webkit2gtk::WebViewExt;

    pub const CUT_ID: &str = "edit-cut";
    const CUT_TEXT: &str = "Cu&t";

    pub fn cut_item(app: &tauri::App) -> tauri::Result<MenuItem<tauri::Wry>> {
        MenuItem::with_id(app, CUT_ID, CUT_TEXT, true, Some("CmdOrCtrl+X"))
    }

    pub fn cut(app: &AppHandle) {
        let window = app
            .webview_windows()
            .into_values()
            .find(|window| window.is_focused().unwrap_or(false))
            .or_else(|| app.get_webview_window("main"));
        let Some(window) = window else { return };
        let result = window.with_webview(|webview| {
            webview.inner().execute_editing_command("Cut");
        });
        if let Err(error) = result {
            eprintln!("ensemble desktop: cut failed: {error}");
        }
    }
}

pub fn restore(window: &WebviewWindow) -> bool {
    let Some(path) = placement_path(window.app_handle()) else {
        return false;
    };
    let Some(placement) = read_placement(&path) else {
        return false;
    };
    if placement.width < 200 || placement.height < 200 {
        return placement.maximized;
    }
    let _ = window.set_size(Size::Physical(PhysicalSize {
        width: placement.width,
        height: placement.height,
    }));
    if position_is_usable(
        window,
        placement.x,
        placement.y,
        placement.width,
        placement.height,
    ) {
        let _ = window.set_position(Position::Physical(PhysicalPosition {
            x: placement.x,
            y: placement.y,
        }));
    }
    placement.maximized
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if !READY.load(Ordering::SeqCst) {
        return;
    }
    if !matches!(
        event,
        WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::CloseRequested { .. }
    ) {
        return;
    }
    save_placement(window);
}

fn export_diagnostics(app: &AppHandle) -> Result<(), String> {
    let data = app.path().app_data_dir().map_err(|error| error.to_string())?;
    let (port, token, log_path) = if let Some(state) = app.try_state::<std::sync::Mutex<crate::sidecar::Sidecar>>() {
        if let Ok(sidecar) = state.lock() {
            (Some(sidecar.port), sidecar.token.clone(), Some(sidecar.log_path.clone()))
        } else {
            (None, String::new(), None)
        }
    } else {
        (None, String::new(), None)
    };
    let mut body = format!(
        "Ensemble desktop {}\nOS {} {}\n",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH
    );
    if let Some(port) = port {
        body.push_str(&format!("local API 127.0.0.1:{port}\n"));
    } else {
        body.push_str("local API not running\n");
    }
    if let Some(log_path) = &log_path {
        body.push_str("\n--- sidecar log ---\n");
        body.push_str(&crate::sidecar::log_tail(log_path, 200));
        body.push('\n');
    }
    let redacted = crate::diagnostics::redact(&body, &[&token]);
    let path = crate::diagnostics::write_report(&data.join("diagnostics"), &redacted)?;
    let _ = app.opener().open_path(path.to_string_lossy(), None::<&str>);
    Ok(())
}

pub async fn check_for_updates(app: &AppHandle, install: bool) -> String {
    let _guard = if install {
        if UPDATING.swap(true, Ordering::SeqCst) { return "An update is already being installed.".into(); }
        Some(UpdateGuard)
    } else { None };
    use tauri_plugin_updater::UpdaterExt;
    // A local-only computer never asks an Ensemble server: it reads the newest desktop release on GitHub.
    let local_only = app
        .try_state::<std::sync::Mutex<crate::AppState>>()
        .and_then(|state| state.lock().ok().map(|guard| guard.mode == crate::mode::Mode::Local))
        .unwrap_or(false);
    let updater = if local_only {
        let endpoint = url::Url::parse(crate::mode::LOCAL_UPDATES_URL).expect("local updates URL");
        app.updater_builder().endpoints(vec![endpoint]).and_then(|builder| builder.build())
    } else {
        app.updater()
    };
    let updater = match updater {
        Ok(updater) => updater,
        Err(error) => { eprintln!("updater unavailable: {error}"); return "Updates are unavailable right now. Try again in a moment.".into(); },
    };
    let update = match updater.check().await {
        Ok(Some(update)) => update,
        Ok(None) => return "Ensemble is up to date.".into(),
        Err(error) => { eprintln!("update check failed: {error}"); return "Could not check for updates right now. Try again in a moment.".into(); },
    };
    if !install {
        return format!("Update {} is available.", update.version);
    }
    if jobs_running(app).await {
        return format!(
            "Update {} is ready. Finish or stop your active tasks, then update again.",
            update.version
        );
    }
    if let Err(error) = update.download_and_install(|_, _| {}, || {}).await {
        eprintln!("update install failed: {error}");
        return "Could not install the update right now. Your current app and work are kept.".into();
    }
    app.request_restart();
    "Restarting to finish the update.".into()
}

async fn jobs_running(app: &AppHandle) -> bool {
    let (port, token) = {
        let Some(state) = app.try_state::<std::sync::Mutex<crate::sidecar::Sidecar>>() else {
            return false;
        };
        let Ok(guard) = state.lock() else { return false };
        (guard.port, guard.token.clone())
    };
    let client = match reqwest::Client::builder().timeout(std::time::Duration::from_secs(4)).build() {
        Ok(client) => client,
        Err(_) => return true,
    };
    let url = format!("http://127.0.0.1:{port}/api/desktop/status");
    let Ok(response) = client.get(url).header("authorization", format!("Bearer {token}")).send().await else {
        return true;
    };
    let Ok(body) = response.json::<serde_json::Value>().await else {
        return true;
    };
    body.get("runningJobs").and_then(|value| value.as_u64()).unwrap_or(0) > 0
}

fn reload(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let Ok(current) = window.url() else { return };
    if crate::site::is_shell(&current) {
        let _ = window.eval("document.getElementById('connect')?.click()");
        return;
    }
    let _ = window.navigate(current);
}

fn save_placement(window: &Window) {
    let Some(path) = placement_path(window.app_handle()) else {
        return;
    };
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    if window.is_maximized().unwrap_or(false) {
        if let Some(mut previous) = read_placement(&path) {
            previous.maximized = true;
            let _ = write_placement(&path, &previous);
        }
        return;
    }
    let (Ok(size), Ok(pos)) = (window.inner_size(), window.outer_position()) else {
        return;
    };
    if size.width < 200 || size.height < 200 {
        return;
    }
    let _ = write_placement(
        &path,
        &Placement {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
            maximized: false,
        },
    );
}

fn position_is_usable(window: &WebviewWindow, x: i32, y: i32, width: u32, height: u32) -> bool {
    let Ok(monitors) = window.available_monitors() else {
        return true;
    };
    if monitors.is_empty() {
        return true;
    }
    let right = x.saturating_add(width as i32);
    let bottom = y.saturating_add(height as i32);
    monitors.iter().any(|monitor| {
        let origin = monitor.position();
        let size = monitor.size();
        let monitor_right = origin.x.saturating_add(size.width as i32);
        let monitor_bottom = origin.y.saturating_add(size.height as i32);
        x < monitor_right && right > origin.x && y < monitor_bottom && bottom > origin.y
    })
}

fn placement_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join("window.json"))
}

fn read_placement(path: &std::path::Path) -> Option<Placement> {
    let bytes = std::fs::read(path).ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn write_placement(path: &std::path::Path, placement: &Placement) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let body = serde_json::to_vec_pretty(placement).map_err(|error| error.to_string())?;
    std::fs::write(path, body).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::frame_script;

    #[test]
    fn the_frame_script_zooms_only_by_steps_and_after_the_page() {
        let script = frame_script();
        assert!(script.contains(r#"t.invoke("zoom",{change:change})"#));
        assert!(script.contains(r#"return"in""#) && script.contains(r#"return"out""#) && script.contains(r#"return"reset""#));
        assert!(script.contains("if(e.defaultPrevented||e.isComposing)return;"), "a page that takes the key keeps it");
        assert!(script.contains("{passive:false}"));
        assert!(!script.contains("set_zoom") && !script.contains("zoom:1") && !script.contains("percent"), "never a level");
    }
}
