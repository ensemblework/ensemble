//! The tray icon (the menu bar on macOS and Ubuntu, the notification area on Windows): what keep awake is
//! doing on this computer, its switch, and a few actions (docs/DESKTOP.md §12). The runtime decides and holds;
//! the tray only reads its status and passes the person's choices on.

use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{TrayIcon, TrayIconBuilder};
use tauri::{AppHandle, Manager, Wry};

const POLL: Duration = Duration::from_secs(4);
const TRAY_ID: &str = "ensemble";
/// The Settings section the tray's Settings item opens (Settings › Account › Keep awake).
pub const SETTINGS_PATH: &str = "/settings?tab=account#keep-awake";

/// What the tray shows, from the runtime's `GET /api/desktop/awake`.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    pub state: String,
    pub summary: String,
    #[serde(default)]
    pub settings: ShownSettings,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct ShownSettings {
    pub enabled: bool,
}

impl Shown {
    /// The icon with a dot while Ensemble keeps the computer awake.
    pub fn holding(&self) -> bool {
        matches!(self.state.as_str(), "holding" | "grace")
    }
}

/// The settings a page may change, and nothing else (`awake` command).
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct AwakePatch {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lid: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mute: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_hours: Option<u8>,
}

/// What a page may ask: read, change a setting, or (macOS) the one-time setup. Sleep now stays in the tray.
#[derive(Debug, Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
pub enum AwakeRequest {
    Get,
    Set { patch: AwakePatch },
    Setup,
}

struct Items {
    tray: TrayIcon<Wry>,
    status: MenuItem<Wry>,
    toggle: CheckMenuItem<Wry>,
    sleep: MenuItem<Wry>,
    shown: Option<Shown>,
}

static ITEMS: Mutex<Option<Items>> = Mutex::new(None);

fn runtime(app: &AppHandle) -> Option<(u16, String)> {
    let state = app.try_state::<Mutex<crate::sidecar::Sidecar>>()?;
    let guard = state.lock().ok()?;
    Some((guard.port, guard.token.clone()))
}

/// One call to this computer's runtime: `GET`, or `PUT`/`POST` with a JSON body.
pub async fn call(app: &AppHandle, method: reqwest::Method, path: &str, body: Option<serde_json::Value>) -> Result<serde_json::Value, String> {
    let (port, token) = runtime(app).ok_or("Ensemble's runtime is not running on this computer.")?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(if path.ends_with("/setup") { 300 } else { 10 }))
        .build()
        .map_err(|error| error.to_string())?;
    let mut request = client
        .request(method, format!("http://127.0.0.1:{port}{path}"))
        .header("authorization", format!("Bearer {token}"))
        // The CLI's tray helper steps aside while the app's own tray reads the runtime.
        .header("x-ensemble-tray", "desktop");
    if let Some(body) = body {
        request = request.json(&body);
    }
    let response = request.send().await.map_err(|_| "Ensemble's runtime did not answer.".to_string())?;
    let ok = response.status().is_success();
    let value = response.json::<serde_json::Value>().await.unwrap_or(serde_json::Value::Null);
    if ok {
        Ok(value)
    } else {
        Err(value.get("error").and_then(|error| error.as_str()).unwrap_or("Ensemble's runtime refused that.").to_string())
    }
}

/// The page's keep-awake call: read the status, change a setting, or (macOS) the one-time setup.
pub async fn request(app: &AppHandle, request: AwakeRequest) -> Result<serde_json::Value, String> {
    let result = match request {
        AwakeRequest::Get => call(app, reqwest::Method::GET, "/api/desktop/awake", None).await,
        AwakeRequest::Set { patch } => {
            if let Some(hours) = patch.max_hours {
                if !(1..=24).contains(&hours) {
                    return Err("The longest hold is 1 to 24 hours.".into());
                }
            }
            let body = serde_json::to_value(&patch).map_err(|error| error.to_string())?;
            call(app, reqwest::Method::PUT, "/api/desktop/awake", Some(body)).await
        }
        AwakeRequest::Setup => call(app, reqwest::Method::POST, "/api/desktop/awake/setup", Some(serde_json::json!({}))).await,
    };
    refresh(app).await;
    result
}

#[cfg(target_os = "macos")]
fn icon(holding: bool, _dark: bool) -> Image<'static> {
    let bytes: &[u8] = if holding { include_bytes!("../icons/tray/holding-ink.rgba") } else { include_bytes!("../icons/tray/idle-ink.rgba") };
    Image::new_owned(bytes.to_vec(), 44, 44)
}

#[cfg(not(target_os = "macos"))]
fn icon(holding: bool, dark: bool) -> Image<'static> {
    let bytes: &[u8] = match (holding, dark) {
        (true, true) => include_bytes!("../icons/tray/holding-gold.rgba"),
        (false, true) => include_bytes!("../icons/tray/idle-gold.rgba"),
        (true, false) => include_bytes!("../icons/tray/holding-ink.rgba"),
        (false, false) => include_bytes!("../icons/tray/idle-ink.rgba"),
    };
    Image::new_owned(bytes.to_vec(), 44, 44)
}

/// Windows follows the taskbar's light or dark theme; Ubuntu's top bar is dark.
fn dark_bar(app: &AppHandle) -> bool {
    if cfg!(target_os = "linux") {
        return true;
    }
    app.get_webview_window(crate::MAIN_WINDOW)
        .and_then(|window| window.theme().ok())
        .map(|theme| theme == tauri::Theme::Dark)
        .unwrap_or(true)
}

/// Linux shows tray icons through the AppIndicator library, which the tray crate loads when it starts and panics
/// without. A desktop without it gets no tray, and the app runs as before.
#[cfg(target_os = "linux")]
pub fn indicator_available() -> bool {
    ["libayatana-appindicator3.so.1", "libappindicator3.so.1"].iter().any(|name| {
        let Ok(name) = std::ffi::CString::new(*name) else { return false };
        let handle = unsafe { libc::dlopen(name.as_ptr(), libc::RTLD_LAZY | libc::RTLD_LOCAL) };
        if handle.is_null() {
            return false;
        }
        unsafe { libc::dlclose(handle) };
        true
    })
}

/// Builds the tray once the window exists. Without a local runtime (a developer's hosted site) there is none.
pub fn install(app: &AppHandle) -> tauri::Result<()> {
    if runtime(app).is_none() {
        return Ok(());
    }
    #[cfg(target_os = "linux")]
    if !indicator_available() {
        eprintln!("ensemble desktop: no tray icon: install libayatana-appindicator3-1 to show one");
        return Ok(());
    }
    let status = MenuItem::with_id(app, "awake-status", "Checking…", false, None::<&str>)?;
    let toggle = CheckMenuItem::with_id(app, "awake-toggle", "Keep awake while Ensemble works", true, true, None::<&str>)?;
    let open = MenuItem::with_id(app, "tray-open", "Open Ensemble", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "tray-settings", "Settings…", true, None::<&str>)?;
    let sleep = MenuItem::with_id(app, "tray-sleep", "Sleep now", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray-quit", "Quit Ensemble", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &status,
            &PredefinedMenuItem::separator(app)?,
            &toggle,
            &PredefinedMenuItem::separator(app)?,
            &open,
            &settings,
            &sleep,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID).icon(icon(false, dark_bar(app))).tooltip("Ensemble").menu(&menu);
    // macOS draws a black-and-alpha template in the menu bar's own colour. Windows opens the app on a click
    // and the menu on a right click, as its notification area does; macOS and Linux show the menu on a click.
    #[cfg(target_os = "macos")]
    {
        builder = builder.icon_as_template(true);
    }
    builder = builder.show_menu_on_left_click(!cfg!(target_os = "windows"));
    let tray = builder
        .on_menu_event(|app, event| on_menu(app, event.id.as_ref()))
        .on_tray_icon_event(|tray, event| {
            #[cfg(target_os = "windows")]
            if let tauri::tray::TrayIconEvent::Click { button: tauri::tray::MouseButton::Left, button_state: tauri::tray::MouseButtonState::Up, .. } = event {
                crate::desktop::focus_main(tray.app_handle());
            }
            #[cfg(not(target_os = "windows"))]
            let _ = (tray, event);
        })
        .build(app)?;
    if let Ok(mut items) = ITEMS.lock() {
        *items = Some(Items { tray, status, toggle, sleep, shown: None });
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            refresh(&handle).await;
            tokio::time::sleep(POLL).await;
        }
    });
    Ok(())
}

/// Reads the runtime's status and shows it: the status line, the switch, the icon.
pub async fn refresh(app: &AppHandle) {
    let shown = call(app, reqwest::Method::GET, "/api/desktop/awake", None)
        .await
        .ok()
        .and_then(|value| serde_json::from_value::<Shown>(value).ok());
    let dark = dark_bar(app);
    let app = app.clone();
    let _ = app.clone().run_on_main_thread(move || {
        let Ok(mut items) = ITEMS.lock() else { return };
        let Some(items) = items.as_mut() else { return };
        // The checkmark always follows the runtime: a click on it that the runtime refused goes back.
        if let Some(now) = &shown {
            let _ = items.toggle.set_checked(now.settings.enabled);
        }
        if items.shown == shown && items.shown.is_some() {
            return;
        }
        let was_holding = items.shown.as_ref().is_some_and(Shown::holding);
        match &shown {
            Some(now) => {
                let _ = items.status.set_text(&now.summary);
                let _ = items.toggle.set_enabled(true);
                let _ = items.sleep.set_enabled(true);
                let _ = items.tray.set_tooltip(Some(format!("Ensemble · {}", now.summary)));
                if items.shown.is_none() || was_holding != now.holding() {
                    let _ = items.tray.set_icon(Some(icon(now.holding(), dark)));
                    #[cfg(target_os = "macos")]
                    let _ = items.tray.set_icon_as_template(true);
                }
            }
            None => {
                let _ = items.status.set_text("Ensemble's runtime is not running");
                let _ = items.toggle.set_enabled(false);
                let _ = items.sleep.set_enabled(false);
                let _ = items.tray.set_tooltip(Some("Ensemble"));
                // A runtime that stopped answering holds nothing the tray can vouch for: no dot.
                if was_holding {
                    let _ = items.tray.set_icon(Some(icon(false, dark)));
                    #[cfg(target_os = "macos")]
                    let _ = items.tray.set_icon_as_template(true);
                }
            }
        }
        items.shown = shown;
        let _ = app;
    });
}

fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "awake-toggle" => {
            let enabled = ITEMS
                .lock()
                .ok()
                .and_then(|items| items.as_ref().map(|items| items.toggle.is_checked().unwrap_or(true)))
                .unwrap_or(true);
            let handle = app.clone();
            tauri::async_runtime::spawn(async move {
                let _ = request(&handle, AwakeRequest::Set { patch: AwakePatch { enabled: Some(enabled), ..AwakePatch::default() } }).await;
            });
        }
        "tray-open" => crate::desktop::focus_main(app),
        "tray-settings" => open_settings(app),
        "tray-sleep" => {
            let handle = app.clone();
            tauri::async_runtime::spawn(async move {
                let _ = call(&handle, reqwest::Method::POST, "/api/desktop/awake/sleep", Some(serde_json::json!({}))).await;
                refresh(&handle).await;
            });
        }
        "tray-quit" => app.exit(0),
        _ => {}
    }
}

/// Shows the window on Settings › Account › Keep awake, through the Hub's own router when it has one.
fn open_settings(app: &AppHandle) {
    crate::desktop::focus_main(app);
    let Some(window) = app.get_webview_window(crate::MAIN_WINDOW) else { return };
    let Ok(current) = window.url() else { return };
    // The start page has no Settings; the window is enough there.
    if crate::site::is_shell(&current) || !matches!(current.scheme(), "http" | "https" | "ensemble") {
        return;
    }
    let _ = window.eval(settings_script());
}

pub fn settings_script() -> String {
    let path = serde_json::to_string(SETTINGS_PATH).unwrap_or_default();
    format!("(function(){{var hub=window.__ENSEMBLE_HUB__;if(!(hub&&typeof hub.openSettings==='function'&&hub.openSettings('keep-awake')))location.assign({path});}})();")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_runtime_status() {
        let shown: Shown = serde_json::from_value(serde_json::json!({
            "settings": { "enabled": true, "lid": true, "mute": true, "maxHours": 2 },
            "state": "holding",
            "runs": 2,
            "summary": "2 runs active · keeping awake",
            "platform": "linux"
        }))
        .unwrap();
        assert!(shown.holding());
        assert!(shown.settings.enabled);
        assert_eq!(shown.summary, "2 runs active · keeping awake");
        let idle: Shown = serde_json::from_value(serde_json::json!({ "state": "idle", "summary": "Idle", "settings": { "enabled": true } })).unwrap();
        assert!(!idle.holding());
    }

    #[test]
    fn pages_may_change_only_the_four_settings() {
        let request: AwakeRequest = serde_json::from_value(serde_json::json!({ "action": "set", "patch": { "enabled": false, "maxHours": 3 } })).unwrap();
        match request {
            AwakeRequest::Set { patch } => {
                assert_eq!(patch.enabled, Some(false));
                assert_eq!(patch.max_hours, Some(3));
                assert_eq!(serde_json::to_value(&patch).unwrap(), serde_json::json!({ "enabled": false, "maxHours": 3 }));
            }
            _ => panic!("expected a set"),
        }
        assert!(serde_json::from_value::<AwakeRequest>(serde_json::json!({ "action": "set", "patch": { "path": "/etc" } })).is_err());
        assert!(serde_json::from_value::<AwakeRequest>(serde_json::json!({ "action": "delete" })).is_err());
        assert!(serde_json::from_value::<AwakeRequest>(serde_json::json!({ "action": "sleep" })).is_err(), "Sleep now is the tray's alone");
        assert!(matches!(serde_json::from_value::<AwakeRequest>(serde_json::json!({ "action": "get" })).unwrap(), AwakeRequest::Get));
    }

    #[test]
    fn settings_open_through_the_hub_router_or_the_address() {
        let script = settings_script();
        assert!(script.contains("openSettings('keep-awake')"));
        assert!(script.contains("\"/settings?tab=account#keep-awake\""));
    }
}
