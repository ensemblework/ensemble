//! The Ensemble CLI's tray icon (docs/26_CLI.md, docs/DESKTOP.md §12): the menu bar on macOS and Ubuntu, the
//! notification area on Windows. The CLI's runtime starts it when a desktop session is there and the Ensemble app's
//! own tray is not; it reads the runtime's keep-awake status over loopback and passes the person's choices on.
//!
//! Exit codes: 0 the person hid the icon, 4 this desktop has no tray (the runtime does not start it again while it
//! runs, after either); 3 the app's tray took over, or its runtime stopped or was replaced (it may start again later).
#![cfg_attr(windows, windows_subsystem = "windows")]

mod http;

use std::path::PathBuf;
use std::thread;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tao::event::{Event, StartCause};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tray_icon::menu::{CheckMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tray_icon::{Icon, TrayIconBuilder};

const POLL: Duration = Duration::from_secs(4);
/// The runtime gone this long: the helper leaves.
const GONE: Duration = Duration::from_secs(30);
const HANDED_OVER: i32 = 3;
const NO_TRAY: i32 = 4;

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Shown {
    state: String,
    summary: String,
    #[serde(default)]
    settings: Settings,
    /// The Ensemble app's own tray is reading the runtime: this one steps aside.
    #[serde(default)]
    desktop_tray: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
struct Settings {
    enabled: bool,
}

impl Shown {
    fn holding(&self) -> bool {
        matches!(self.state.as_str(), "holding" | "grace")
    }
}

#[derive(Debug)]
enum UserEvent {
    Menu(tray_icon::menu::MenuId),
    Status(Option<Shown>),
    Leave(i32),
}

struct Args {
    discovery: PathBuf,
    open: String,
    /// The runtime that started this helper: when `api.json` names another, that one has its own icon.
    parent: Option<u32>,
}

fn args() -> Result<Args, String> {
    let mut discovery = None;
    let mut parent = None;
    let mut open = String::from("https://app.ensemblework.com/today");
    let mut list = std::env::args().skip(1);
    while let Some(arg) = list.next() {
        match arg.as_str() {
            "--version" => {
                println!("ensemble-tray {}", env!("CARGO_PKG_VERSION"));
                std::process::exit(0);
            }
            "--discovery" => discovery = list.next().map(PathBuf::from),
            "--open" => open = list.next().ok_or("--open needs an address")?,
            "--parent" => parent = Some(list.next().and_then(|value| value.parse::<u32>().ok()).ok_or("--parent needs a process id")?),
            other => return Err(format!("unknown argument {other}")),
        }
    }
    if !(open.starts_with("https://") || open.starts_with("http://127.0.0.1") || open.starts_with("http://localhost")) {
        return Err("--open takes an https address".into());
    }
    Ok(Args { discovery: discovery.ok_or("--discovery <api.json> is required")?, open, parent })
}

#[cfg(target_os = "macos")]
fn icon(holding: bool, _dark: bool) -> Icon {
    let bytes: &[u8] = if holding { include_bytes!("../../../desktop/src-tauri/icons/tray/holding-ink.rgba") } else { include_bytes!("../../../desktop/src-tauri/icons/tray/idle-ink.rgba") };
    Icon::from_rgba(bytes.to_vec(), 44, 44).expect("tray icon")
}

#[cfg(not(target_os = "macos"))]
fn icon(holding: bool, dark: bool) -> Icon {
    let bytes: &[u8] = match (holding, dark) {
        (true, true) => include_bytes!("../../../desktop/src-tauri/icons/tray/holding-gold.rgba"),
        (false, true) => include_bytes!("../../../desktop/src-tauri/icons/tray/idle-gold.rgba"),
        (true, false) => include_bytes!("../../../desktop/src-tauri/icons/tray/holding-ink.rgba"),
        (false, false) => include_bytes!("../../../desktop/src-tauri/icons/tray/idle-ink.rgba"),
    };
    Icon::from_rgba(bytes.to_vec(), 44, 44).expect("tray icon")
}

/// Windows: the taskbar's own light or dark theme. Ubuntu's top bar is dark.
#[cfg(target_os = "windows")]
fn dark_bar() -> bool {
    use std::os::windows::process::CommandExt;
    // CREATE_NO_WINDOW: reg.exe is a console program, and this helper has no console to lend it.
    let out = std::process::Command::new("reg")
        .creation_flags(0x0800_0000)
        .args(["query", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "/v", "SystemUsesLightTheme"])
        .output();
    match out {
        Ok(out) => !String::from_utf8_lossy(&out.stdout).contains("0x1"),
        Err(_) => true,
    }
}

#[cfg(not(target_os = "windows"))]
fn dark_bar() -> bool {
    true
}

fn open_address(address: &str) {
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("/usr/bin/open").arg(address).spawn();
    #[cfg(target_os = "windows")]
    let _ = std::process::Command::new("explorer.exe").arg(address).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let _ = std::process::Command::new("xdg-open").arg(address).spawn();
}

fn main() {
    let args = match args() {
        Ok(args) => args,
        Err(message) => {
            eprintln!("ensemble-tray: {message}");
            std::process::exit(64);
        }
    };
    #[allow(unused_mut)]
    let mut event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    // No Dock icon and no app menu: only the menu bar item.
    #[cfg(target_os = "macos")]
    {
        use tao::platform::macos::{ActivationPolicy, EventLoopExtMacOS};
        event_loop.set_activation_policy(ActivationPolicy::Accessory);
    }
    let proxy = event_loop.create_proxy();
    let menu_proxy = proxy.clone();
    MenuEvent::set_event_handler(Some(move |event: MenuEvent| {
        let _ = menu_proxy.send_event(UserEvent::Menu(event.id));
    }));

    // Reads the runtime every few seconds; the app's tray or a runtime gone for a while ends this one.
    let poller = proxy.clone();
    let discovery = args.discovery.clone();
    let parent = args.parent;
    thread::spawn(move || {
        let mut last_seen = Instant::now();
        loop {
            // Another runtime took this computer's data folder: it starts an icon of its own.
            if let (Some(parent), Some(now)) = (parent, http::runtime_pid(&discovery)) {
                if now != parent {
                    let _ = poller.send_event(UserEvent::Leave(HANDED_OVER));
                    return;
                }
            }
            let shown = http::call(&discovery, "GET", "/api/desktop/awake", None).ok().and_then(|value| serde_json::from_value::<Shown>(value).ok());
            match &shown {
                Some(now) if now.desktop_tray => {
                    let _ = poller.send_event(UserEvent::Leave(HANDED_OVER));
                    return;
                }
                Some(_) => last_seen = Instant::now(),
                None if last_seen.elapsed() > GONE => {
                    let _ = poller.send_event(UserEvent::Leave(HANDED_OVER));
                    return;
                }
                None => {}
            }
            if poller.send_event(UserEvent::Status(shown)).is_err() {
                return;
            }
            thread::sleep(POLL);
        }
    });

    let status = MenuItem::new("Checking…", false, None);
    let toggle = CheckMenuItem::new("Keep awake while Ensemble works", true, true, None);
    let open = MenuItem::new("Open Ensemble", true, None);
    let sleep = MenuItem::new("Sleep now", true, None);
    let hide = MenuItem::new("Hide this icon", true, None);
    let menu = Menu::new();
    let _ = menu.append_items(&[&status, &PredefinedMenuItem::separator(), &toggle, &PredefinedMenuItem::separator(), &open, &sleep, &PredefinedMenuItem::separator(), &hide]);
    let dark = dark_bar();
    let mut tray = None;
    let mut shown: Option<Shown> = None;
    let open_address_value = args.open.clone();
    let act_discovery = args.discovery.clone();

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            // The tray is made once the loop runs: macOS and GTK want it on the running main thread.
            Event::NewEvents(StartCause::Init) => {
                let built = TrayIconBuilder::new()
                    .with_menu(Box::new(menu.clone()))
                    .with_tooltip("Ensemble")
                    .with_icon(icon(false, dark))
                    .with_icon_as_template(cfg!(target_os = "macos"))
                    .with_menu_on_left_click(true)
                    .build();
                match built {
                    Ok(icon) => tray = Some(icon),
                    Err(error) => {
                        eprintln!("ensemble-tray: no tray here: {error}");
                        *control_flow = ControlFlow::ExitWithCode(NO_TRAY);
                    }
                }
            }
            Event::UserEvent(UserEvent::Status(now)) => {
                if now == shown && shown.is_some() {
                    return;
                }
                match &now {
                    Some(value) => {
                        status.set_text(&value.summary);
                        toggle.set_checked(value.settings.enabled);
                        toggle.set_enabled(true);
                        sleep.set_enabled(true);
                        if let Some(tray) = &tray {
                            let _ = tray.set_tooltip(Some(format!("Ensemble · {}", value.summary)));
                            if shown.as_ref().map(Shown::holding) != Some(value.holding()) {
                                let _ = tray.set_icon_with_as_template(Some(icon(value.holding(), dark)), cfg!(target_os = "macos"));
                            }
                        }
                    }
                    None => {
                        status.set_text("Ensemble's runtime is not answering");
                        toggle.set_enabled(false);
                        sleep.set_enabled(false);
                    }
                }
                shown = now;
            }
            Event::UserEvent(UserEvent::Menu(id)) => {
                if id == *toggle.id() {
                    let enabled = toggle.is_checked();
                    let discovery = act_discovery.clone();
                    thread::spawn(move || {
                        let _ = http::call(&discovery, "PUT", "/api/desktop/awake", Some(serde_json::json!({ "enabled": enabled })));
                    });
                } else if id == *sleep.id() {
                    let discovery = act_discovery.clone();
                    thread::spawn(move || {
                        let _ = http::call(&discovery, "POST", "/api/desktop/awake/sleep", Some(serde_json::json!({})));
                    });
                } else if id == *open.id() {
                    open_address(&open_address_value);
                } else if id == *hide.id() {
                    tray = None;
                    *control_flow = ControlFlow::ExitWithCode(0);
                }
            }
            Event::UserEvent(UserEvent::Leave(code)) => {
                tray = None;
                *control_flow = ControlFlow::ExitWithCode(code);
            }
            _ => {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_status_and_the_app_tray_flag() {
        let shown: Shown = serde_json::from_value(serde_json::json!({ "state": "grace", "summary": "Runs finished · sleep allowed soon", "settings": { "enabled": true }, "desktopTray": true })).unwrap();
        assert!(shown.holding());
        assert!(shown.desktop_tray);
        let older: Shown = serde_json::from_value(serde_json::json!({ "state": "idle", "summary": "Idle", "settings": { "enabled": false } })).unwrap();
        assert!(!older.desktop_tray);
        assert!(!older.holding());
    }
}
