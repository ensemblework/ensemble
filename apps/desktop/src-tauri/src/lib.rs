//! Desktop shell for Ensemble.
//!
//! The packaged app serves a static export and a local hub-api. Set
//! `ENSEMBLE_SITE_URL` to open a hosted site instead.
//!
//! `site` is the part a future Android or iOS shell can reuse. `desktop` is
//! the menu, single-instance lock, and window placement.

mod assets;
mod diagnostics;
#[cfg(target_os = "macos")]
mod lights;
mod mode;
mod sidecar;
mod site;
mod zoom;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod desktop;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod tray;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use tauri::webview::NewWindowResponse;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;
use url::Url;

use mode::Mode;
use zoom::{fallback_indicator_script, next_zoom, read_zoom, same_press, start_state_script, title_room, window_state_call, write_zoom, WindowState, ZoomChange, ZoomSource, DEFAULT_ZOOM, ZOOM_FILE};
use site::{
    blank_target_script, decide, desktop_init_script, framed, hub_url_for, is_shell, local_app_url,
    motion_probe_script, motion_report_prefix, node_origin, node_page_path, parse_motion_theme,
    parse_site_url, resolve_site_url, shell_page_url, theme_from_motion_path, Framed, NavDecision,
    ResolvedSite, SiteSource, MOTION_THEME_KEY,
};

const MAIN_WINDOW: &str = "main";
const COMPILED_SITE_URL: Option<&str> = option_env!("ENSEMBLE_SITE_URL");

/// The window has no OS title bar: the page's own top bar is the title bar
/// (`__ENSEMBLE_DESKTOP__.titleBar`). "overlay": macOS keeps its traffic lights,
/// drawn over the page's top-left corner. "custom": Windows and Linux, where the
/// page draws the minimise, maximise and close buttons.
#[cfg(target_os = "macos")]
const TITLE_BAR: Option<&str> = Some("overlay");
#[cfg(any(target_os = "windows", target_os = "linux"))]
const TITLE_BAR: Option<&str> = Some("custom");
#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
const TITLE_BAR: Option<&str> = None;

/// What the site in the window may do: be the window's title bar, show a file the app saved for
/// it, show the app's sign-in screen and open its own or its Node's pages in the browser. The list
/// `capabilities/updates.json` grants the official site (but `install_update`), and on Windows and
/// Linux `capabilities/app-menu.json`.
fn frame_permissions() -> Vec<&'static str> {
    let mut list = vec![
        "page-frame",
        "downloads",
        "zoom",
        "account-screen",
        "keep-awake",
        "core:window:allow-start-dragging",
        "core:window:allow-internal-toggle-maximize",
        "core:window:allow-minimize",
        "core:window:allow-toggle-maximize",
        "core:window:allow-close",
        "core:window:allow-is-maximized",
        "core:window:allow-is-fullscreen",
    ];
    if cfg!(any(target_os = "windows", target_os = "linux")) {
        list.push("app-menu");
    }
    list
}

pub struct AppState {
    config_path: PathBuf,
    motion_path: PathBuf,
    url: String,
    source: SiteSource,
    last_error: Option<String>,
    hold_on_shell: bool,
    shell: Url,
    trust_navigation_until: Option<Instant>,
    /// Copy of the site's motion style. Absent means the offline page shows the still U.
    motion_theme: Option<String>,
    /// How this computer uses Ensemble (`mode.json`, written by the local runtime).
    mode: Mode,
    /// The local runtime's port and launch token, for the app's own start page.
    api: Option<(u16, String)>,
    /// The window's page when a framed site last asked to load: where the window goes back to if
    /// that site was loading as the window's own page and went to the system browser instead.
    return_to: Option<Url>,
    /// When a framed site's page last had to be moved off the window (`correct_window_page`).
    corrections: Vec<Instant>,
    /// When the window last went home because a page kept coming back.
    looped_at: Option<Instant>,
    /// `history.length` on the page `return_to` names, when the app could read it: whether a framed
    /// page pushed a new history entry (go back) or replaced the page's own (load it again).
    return_depth: Option<u32>,
}

struct ProbeFailure {
    hard: bool,
    message: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ShellView {
    url: String,
    source: SiteSource,
    error: Option<String>,
    hold: bool,
    motion_key: &'static str,
    motion_theme: Option<String>,
    mode: Mode,
    /// Only the app's own start page can read this (capabilities/default.json).
    api_base: Option<String>,
    api_token: Option<String>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            desktop::focus_main(app);
        }));
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .register_uri_scheme_protocol("ensemble", |_ctx, request| assets::respond(request.uri().path()))
        .register_uri_scheme_protocol("motion", |ctx, request| {
            if let Some(theme) = theme_from_motion_path(request.uri().path()) {
                store_motion_theme(ctx.app_handle(), theme);
            }
            tauri::http::Response::builder()
                .status(204)
                .header(tauri::http::header::CACHE_CONTROL, "no-store")
                .body(Vec::<u8>::new())
                .expect("empty motion response")
        })
        .on_window_event(|window, event| {
            // The page learns the window's state after anything that may change it: maximised or
            // restored, full screen, focus, theme (and on macOS the traffic lights go back in place).
            if window.label() == MAIN_WINDOW
                && matches!(event, tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(_) | tauri::WindowEvent::ThemeChanged(_) | tauri::WindowEvent::ScaleFactorChanged { .. })
            {
                // Window events come on the main thread.
                push_window_state(window.app_handle(), false);
            }
            // The window's notifications end with it (`lights.rs`).
            #[cfg(target_os = "macos")]
            if window.label() == MAIN_WINDOW && matches!(event, tauri::WindowEvent::Destroyed) {
                lights::stop_keeping();
            }
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            desktop::on_window_event(window, event);
        })
        .setup(|app| {
            let hosted = explicit_hosted_url();
            let mut chosen = mode::ModeFile::default();
            let local = if hosted.is_none() {
                let root = if cfg!(debug_assertions) {
                    std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../hub-web/out")
                } else {
                    app.path().resource_dir().map_err(|error| error.to_string())?.join("web")
                };
                assets::set_web_root(root);
                let running = match sidecar::start(app) {
                    Ok(running) => {
                        let api = (running.port, running.token.clone());
                        app.manage(Mutex::new(running));
                        Some(api)
                    }
                    Err(error) => {
                        eprintln!("ensemble desktop: {error}");
                        None
                    }
                };
                if let Ok(data) = app.path().app_data_dir() {
                    chosen = mode::read(&data);
                }
                running
            } else {
                None
            };
            let mut state = load_state(app)?;
            state.mode = chosen.mode;
            state.api = local.clone();
            if let (Mode::Account, Some(origin)) = (chosen.mode, chosen.app_url.as_ref()) {
                state.url = account_home(origin);
                state.source = SiteSource::Saved;
                state.last_error = None;
                state.hold_on_shell = false;
            }
            let start = if hosted.is_some() {
                WebviewUrl::External(parse_site_url(&state.url)?)
            } else if chosen.mode == Mode::Local {
                WebviewUrl::External(local_app_url())
            } else {
                // The start page: the first-run choice, or (with an account) loading the account's web app.
                WebviewUrl::App("index.html".into())
            };
            // Only a site the person chose (or the build or environment set), never the
            // fallback address a computer gets when nothing is configured.
            if state.source != SiteSource::Default {
                if let Ok(site) = parse_site_url(&state.url) {
                    allow_site_frame(app.handle(), &site);
                }
            }
            app.manage(Mutex::new(state));
            let level = load_zoom(app.handle());
            ZOOM_LEVEL.store(level, Ordering::SeqCst);
            let window = build_window(app, start, local.as_ref(), chosen.mode, level)?;
            // Before the window shows, so a page never flashes at 100% first.
            if level != DEFAULT_ZOOM {
                let _ = window.set_zoom(f64::from(level) / 100.0);
            }
            let _ = APP.set(app.handle().clone());
            // The traffic lights in the middle of the top bar at this level, and kept there.
            #[cfg(target_os = "macos")]
            if let Ok(ns_window) = window.ns_window() {
                // `setup` runs on the main thread; the observers go with the window (`stop_keeping`).
                unsafe {
                    lights::place(ns_window, level);
                    lights::keep_placed(ns_window, current_zoom, window_changed);
                }
            }
            if let Ok(current) = window.url() {
                if is_shell(&current) {
                    if let Ok(mut guard) = app.state::<Mutex<AppState>>().lock() {
                        guard.shell = current;
                    }
                }
            }
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            {
                desktop::install_menu(app)?;
                // Keep awake's status and switch in the menu bar or notification area (docs/DESKTOP.md §12).
                // A tray that cannot start (a desktop without a tray, a library that panics) leaves the app as it was.
                match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| tray::install(app.handle()))) {
                    Ok(Err(error)) => eprintln!("ensemble desktop: no tray icon: {error}"),
                    Err(_) => eprintln!("ensemble desktop: no tray icon: the tray could not start"),
                    Ok(Ok(())) => {}
                }
                // The page's top bar is the title bar, so there is no menu bar under it: the
                // menu opens from the top bar's menu button (`app_menu`). Removed, not hidden:
                // GTK shows a hidden menu bar again each time the window is shown.
                #[cfg(any(target_os = "windows", target_os = "linux"))]
                let _ = window.remove_menu();
                let maximize = desktop::restore(&window);
                window.show()?;
                if maximize {
                    let _ = window.maximize();
                }
                // Showing the window lays its title bar out once more, and may maximise it.
                push_window_state(app.handle(), true);
                desktop::mark_ready();
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let _ = desktop::check_for_updates(&handle, false).await;
                });
            }
            #[cfg(any(target_os = "android", target_os = "ios"))]
            {
                window.show()?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![shell_state, connect_to, install_update, open_sign_in, open_app, open_local, show_account, open_in_browser, app_menu, page_frame, reveal_download, zoom, awake])
        .build(tauri::generate_context!())
        .expect("Ensemble desktop failed to start")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                sidecar::stop(app);
            }
        });
}

fn explicit_hosted_url() -> Option<String> {
    std::env::var("ENSEMBLE_SITE_URL")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .or_else(|| COMPILED_SITE_URL.map(str::to_string).filter(|value| !value.trim().is_empty()))
}

fn load_state(app: &tauri::App) -> Result<AppState, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|error| error.to_string())?;
    let config_path = dir.join("site.json");
    let motion_path = dir.join("motion.json");
    let saved = read_saved(&config_path);
    let env_value = std::env::var("ENSEMBLE_SITE_URL").ok();
    let resolved = resolve_site_url(env_value.as_deref(), saved.as_deref(), COMPILED_SITE_URL);
    Ok(state_from(config_path, motion_path, resolved))
}

fn state_from(config_path: PathBuf, motion_path: PathBuf, resolved: ResolvedSite) -> AppState {
    let motion_theme = read_motion(&motion_path);
    AppState {
        config_path,
        motion_path,
        url: resolved.url,
        source: resolved.source,
        hold_on_shell: resolved.error.is_some(),
        last_error: resolved.error,
        shell: shell_page_url(""),
        trust_navigation_until: None,
        motion_theme,
        mode: Mode::Unset,
        api: None,
        return_to: None,
        corrections: Vec::new(),
        looped_at: None,
        return_depth: None,
    }
}

/// Origins `allow_site_frame` granted the frame permissions to, besides the official site.
static GRANTED: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// The official site; `capabilities/updates.json` grants it the frame permissions.
const OFFICIAL_SITE: &str = "https://app.ensemblework.com";

/// Whether a page at `url` may draw the window's title bar: the app's own pages, the official
/// site and a site the person set up. A web page anywhere else could not move or close the window.
fn may_draw_frame(url: &Url) -> bool {
    if is_shell(url) {
        return true;
    }
    let origin = url.origin().ascii_serialization();
    origin == OFFICIAL_SITE || GRANTED.lock().map(|granted| granted.contains(&origin)).unwrap_or(false)
}

/// The OS title bar (and on Windows and Linux the menu bar) instead of the page's own, or back.
/// The window starts without them; a page that cannot draw the title bar gets them back.
fn show_os_frame(window: &tauri::WebviewWindow, on: bool) {
    static SHOWN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if SHOWN.swap(on, std::sync::atomic::Ordering::SeqCst) == on {
        return;
    }
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    {
        let _ = window.set_decorations(on);
        if on {
            if let Some(menu) = window.app_handle().menu() {
                let _ = window.set_menu(menu);
            }
        } else {
            let _ = window.remove_menu();
        }
    }
    #[cfg(target_os = "macos")]
    {
        let style = if on { tauri::TitleBarStyle::Visible } else { tauri::TitleBarStyle::Overlay };
        let _ = window.set_title_bar_style(style);
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    let _ = window;
}

/// Only the window's own page reports here, never a frame; `Started` is when the page commits. A
/// page from an origin that cannot draw the title bar gets the OS frame then, so no page leaves the
/// window without a way to move or close it. Other pages say for themselves once loaded
/// (`page_frame`). A framed site (`framed_site`) never stays the window's own page: Node's page
/// opens in the Nodes tab instead, any other in the system browser while the window goes back to
/// where it was.
fn on_page_load(window: tauri::WebviewWindow, payload: tauri::webview::PageLoadPayload<'_>) {
    if payload.event() != tauri::webview::PageLoadEvent::Started {
        // Loaded: the page has its own document now, and hears the window's state from the app.
        push_window_state(window.app_handle(), true);
        return;
    }
    let url = payload.url();
    let app = window.app_handle();
    if let Some((kind, site)) = framed_site(app, url) {
        correct_window_page(&window, url, kind, site);
        return;
    }
    // A `blob:` page as the window's own (none of the app's pages is one) cannot draw the title bar.
    if url.scheme() == "blob" || (matches!(url.scheme(), "http" | "https") && !may_draw_frame(url)) {
        show_os_frame(&window, true);
    }
    // The zoom stays with the window across pages (WebView2 may reset it for another origin), and the
    // new page learns the window's state before it draws much (and again once it has loaded).
    let level = current_zoom();
    if level != DEFAULT_ZOOM {
        let _ = window.set_zoom(f64::from(level) / 100.0);
    }
    push_window_state(window.app_handle(), true);
}

/// The window's zoom in percent: one of `zoom::ZOOM_STEPS`, remembered in `zoom.json`.
static ZOOM_LEVEL: AtomicU16 = AtomicU16::new(DEFAULT_ZOOM);

fn current_zoom() -> u16 {
    ZOOM_LEVEL.load(Ordering::SeqCst)
}

/// The app, for what the window's own notifications start (`lights.rs`).
static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
/// What the page was last told (`push_window_state`).
static TOLD: Mutex<Option<WindowState>> = Mutex::new(None);

#[cfg(target_os = "macos")]
fn window_changed() {
    if let Some(app) = APP.get() {
        push_window_state(app, false);
    }
}

/// Tells the window's page the window's state (`window-state.js`): the zoom, whether the window is
/// full screen or maximised, and the room the macOS traffic lights take, which it measures after
/// putting them back in place. The page derives its title row from this alone, and never asks the
/// window. `always` also tells a page that heard the same before (a new page, a new level). Main
/// thread only (window events, the window's notifications, page loads); `change_zoom` hops there.
pub(crate) fn push_window_state(app: &tauri::AppHandle, always: bool) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else { return };
    let zoom = current_zoom();
    #[cfg(target_os = "macos")]
    let (fullscreen, room) = match window.ns_window() {
        // On the main thread, for the window that lives as long as the app.
        Ok(ns_window) => unsafe {
            let fullscreen = lights::is_fullscreen(ns_window);
            let right = if fullscreen { None } else { lights::place(ns_window, zoom) };
            (fullscreen, right.map_or_else(|| title_room(zoom), |right| zoom::room_for(right, zoom)))
        },
        Err(_) => (false, title_room(zoom)),
    };
    #[cfg(not(target_os = "macos"))]
    let (fullscreen, room) = (window.is_fullscreen().unwrap_or(false), title_room(zoom));
    let state = WindowState { zoom, fullscreen, maximized: window.is_maximized().unwrap_or(false), room };
    if let Ok(mut told) = TOLD.lock() {
        if !always && *told == Some(state) {
            return;
        }
        *told = Some(state);
    }
    let _ = window.eval(window_state_call(state));
}

fn zoom_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|dir| dir.join(ZOOM_FILE))
}

fn load_zoom(app: &tauri::AppHandle) -> u16 {
    read_zoom(zoom_path(app).and_then(|path| std::fs::read_to_string(path).ok()).as_deref())
}

fn save_zoom(app: &tauri::AppHandle, level: u16) {
    let Some(path) = zoom_path(app) else { return };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Err(error) = std::fs::write(&path, write_zoom(level)) {
        eprintln!("ensemble desktop: could not remember the zoom ({error})");
    }
}

/// One step in or out, or back to 100% (a shortcut, the View menu, or the page's own control):
/// applies it to the window, remembers it and shows the level. At 50% or 200% the level stays and
/// still shows, so the limit is visible. `source` says where it was asked for: one key press that
/// both the menu and the page answer is one step (`same_press`).
pub(crate) fn change_zoom(app: &tauri::AppHandle, change: ZoomChange, source: ZoomSource) -> u16 {
    let before = current_zoom();
    if change == ZoomChange::Current {
        return before;
    }
    // One key press is one step, though the menu and the page may both answer it (`same_press`).
    if let Ok(mut last) = LAST_STEP.lock() {
        let previous = (*last).map(|(from, asked, at)| ((from, asked), at.elapsed().as_millis()));
        if same_press(previous.map(|(step, _)| step), previous.map_or(u128::MAX, |(_, ms)| ms), source, change) {
            return before;
        }
        *last = Some((source, change, Instant::now()));
    }
    let after = next_zoom(before, change);
    ZOOM_LEVEL.store(after, Ordering::SeqCst);
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else { return after };
    if after != before {
        let _ = window.set_zoom(f64::from(after) / 100.0);
        let handle = app.clone();
        let _ = window.run_on_main_thread(move || push_window_state(&handle, true));
        save_zoom(app, after);
    }
    if window.url().is_ok_and(|url| is_own_page(app, &url)) {
        let shown = window.clone();
        let script = format!("(function(){{try{{var hub=window.__ENSEMBLE_HUB__;return !!(hub&&hub.zoomed&&hub.zoomed({after}));}}catch(e){{return false;}}}})()");
        let _ = window.eval_with_callback(script, move |result| {
            if result.trim() != "true" {
                let _ = shown.eval(fallback_indicator_script(after));
            }
        });
    }
    after
}

/// The last step asked for, where from and when (`change_zoom`).
static LAST_STEP: Mutex<Option<(ZoomSource, ZoomChange, Instant)>> = Mutex::new(None);

/// The window's zoom, for a page's own control: `in`, `out` or `reset` (never a level), or
/// `current` to read it. Returns the level in percent.
#[tauri::command]
fn zoom(app: tauri::AppHandle, change: ZoomChange) -> u16 {
    change_zoom(&app, change, ZoomSource::Page)
}

/// More corrections than this within `LOOP_WINDOW` mean a page keeps sending the window back.
const LOOP_LIMIT: usize = 3;
const LOOP_WINDOW: Duration = Duration::from_secs(30);
/// How long a corrected page may still be the window's page before the app takes over.
const CORRECTION_GRACE: Duration = Duration::from_secs(6);

/// A framed site's page committed as the window's own page (on macOS and Linux the app cannot tell
/// a frame from the window's page before then). Without a new history entry, Node's page becomes
/// the Hub page that shows it, and any other page goes to the system browser while the window goes
/// back. If the page stays anyway (it stopped the load), the window gets its OS title bar and the
/// site's home, so it never sits on another site without a way to move it. If it keeps coming back,
/// the window goes home once, and the second time stops on the app's own page with what happened.
fn correct_window_page(window: &tauri::WebviewWindow, url: &Url, kind: Framed, site: Option<Url>) {
    let app = window.app_handle();
    let Some((looping, again, back, depth, home)) = app.state::<Mutex<AppState>>().lock().ok().map(|mut guard| {
        let now = Instant::now();
        guard.corrections.retain(|at| now.duration_since(*at) < LOOP_WINDOW);
        guard.corrections.push(now);
        let looping = guard.corrections.len() > LOOP_LIMIT;
        let again = looping && guard.looped_at.is_some_and(|at| now.duration_since(at) < 2 * LOOP_WINDOW);
        if looping {
            guard.corrections.clear();
            guard.looped_at = Some(now);
        }
        (looping, again, guard.return_to.take(), guard.return_depth.take(), home_of(&guard))
    }) else {
        show_os_frame(window, true);
        return;
    };
    if looping {
        let host = url.host_str().unwrap_or("another site").to_string();
        eprintln!("ensemble desktop: the window keeps being sent to {url}");
        if again {
            show_offline(app, format!("A page kept sending this window to {host}, so Ensemble stopped it."));
        } else {
            show_os_frame(window, true);
            let _ = window.navigate(home);
        }
        return;
    }
    let script = match (kind, site.as_ref().and_then(|site| hub_url_for(site, url))) {
        (Framed::Node, Some(hub)) => format!("location.replace({})", json_string(hub.as_str())),
        _ => {
            open_external(app, url);
            // Back to the page the window was on: through history when the framed page added an entry
            // (the page may come back from the back-forward cache as it was), else by loading it again
            // in the framed page's place, so Back never skips a page.
            let back = back.unwrap_or_else(|| home.clone());
            let replace = format!("location.replace({})", json_string(back.as_str()));
            match depth {
                Some(depth) => format!("if(history.length>{depth})history.back();else {replace}"),
                None => replace,
            }
        }
    };
    let _ = window.eval(script);
    // Judged by origin: a page that stopped the load and then moved itself with `pushState` is still
    // not one of the site's pages.
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(CORRECTION_GRACE);
        let main = window.clone();
        let _ = main.run_on_main_thread(move || {
            let app = window.app_handle();
            if window.url().is_ok_and(|current| !is_own_page(app, &current)) {
                show_os_frame(&window, true);
                let _ = window.navigate(home);
            }
        });
    });
}

/// Where the window starts: local-only, the bundled Hub; else the site's home, or the app's own
/// start page when no site is set.
fn home_of(state: &AppState) -> Url {
    if state.mode == Mode::Local {
        return local_app_url();
    }
    site_of(state).unwrap_or_else(|| state.shell.clone())
}

fn json_string(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| "\"\"".to_string())
}

/// The site in the window draws the window's title bar, so it may move, minimise, maximise and
/// close the window and open the app's menu. `capabilities/updates.json` grants that to the official
/// site; a developer's or self-hosted site gets the same here, for its own origin only.
fn allow_site_frame(app: &tauri::AppHandle, site: &Url) {
    if !matches!(site.scheme(), "http" | "https") {
        return;
    }
    let origin = site.origin().ascii_serialization();
    let Ok(mut granted) = GRANTED.lock() else { return };
    if granted.contains(&origin) {
        return;
    }
    let mut capability = tauri::ipc::CapabilityBuilder::new(format!("site-frame-{}", granted.len()))
        .local(false)
        .remote(origin.clone())
        .remote(format!("{origin}/*"))
        .window(MAIN_WINDOW);
    for permission in frame_permissions() {
        capability = capability.permission(permission);
    }
    match app.add_capability(capability) {
        Ok(()) => granted.push(origin),
        Err(error) => eprintln!("ensemble desktop: {origin} cannot draw the title bar: {error}"),
    }
}

/// Where the window opens an account's web app.
fn account_home(origin: &Url) -> String {
    origin.join("today").map(|url| url.to_string()).unwrap_or_else(|_| origin.to_string())
}

fn build_window(
    app: &mut tauri::App,
    start: WebviewUrl,
    local: Option<&(u16, String)>,
    mode: Mode,
    zoom: u16,
) -> Result<tauri::WebviewWindow, String> {
    let navigation = app.handle().clone();
    let popups = app.handle().clone();
    let builder = WebviewWindowBuilder::new(app, MAIN_WINDOW, start)
        .title("Ensemble")
        .inner_size(1200.0, 800.0)
        .min_inner_size(880.0, 600.0)
        .center()
        .resizable(true)
        .visible(false)
        .background_color(tauri::window::Color(0x14, 0x12, 0x10, 0xff))
        .icon(tauri::include_image!("icons/128x128.png"))
        .map_err(|error| error.to_string())?;
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);
    // Undecorated windows still resize from their edges; the shadow keeps the
    // window's outline (and Windows 11's rounded corners).
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    let builder = builder.decorations(false).shadow(true);
    let builder = builder
        .initialization_script(initialization_script(local, mode, zoom))
        .on_navigation(move |url| on_navigation(&navigation, url))
        .on_new_window(move |url, _features| on_new_window(&popups, url))
        .on_page_load(on_page_load);
    // WebKitGTK raises no new window for `target="_blank"` in a frame either (`blank_target_script`).
    #[cfg(target_os = "linux")]
    let builder = builder.initialization_script_for_all_frames(site::frame_target_script());
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder.on_download(on_download);
    builder.build().map_err(|error| error.to_string())
}

/// Downloads being saved, by address: macOS does not say where once one is done.
static SAVING: Mutex<Vec<(String, PathBuf)>> = Mutex::new(Vec::new());
/// Files saved, by the number the Hub's notice reveals them with (`reveal_download`). The last few only.
static SAVED: Mutex<Vec<(u32, PathBuf)>> = Mutex::new(Vec::new());
const SAVED_KEPT: usize = 50;

/// A file the page saves (an export, a file's original) goes where the platform puts it (the
/// Downloads folder, under its own name, numbered rather than over another file), and the window
/// says so once it is saved: the Hub's notice, or a system notification on a page without one.
/// Windows then shows no download list of its own.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn on_download(webview: tauri::Webview, event: tauri::webview::DownloadEvent<'_>) -> bool {
    use tauri::webview::DownloadEvent;
    match event {
        DownloadEvent::Requested { url, destination } => {
            if let Ok(mut saving) = SAVING.lock() {
                saving.push((url.to_string(), destination.clone()));
            }
        }
        DownloadEvent::Finished { url, path, success } => {
            let requested = SAVING.lock().ok().and_then(|mut saving| {
                let at = saving.iter().position(|(address, _)| address == url.as_str())?;
                Some(saving.remove(at).1)
            });
            download_notice(webview.app_handle(), path.or(requested), success);
        }
        _ => {}
    }
    true
}

/// "Saved <file> to <folder>" in the Hub, with a button that shows the file; a system notification
/// when the window's page has no `__ENSEMBLE_HUB__` (an older Hub, the start page).
fn download_notice(app: &tauri::AppHandle, path: Option<PathBuf>, success: bool) {
    let name = path
        .as_ref()
        .and_then(|path| path.file_name())
        .map(|name| name.to_string_lossy().into_owned());
    let folder = path
        .as_ref()
        .and_then(|path| path.parent())
        .and_then(|folder| folder.file_name())
        .map(|folder| folder.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Downloads".to_string());
    let id = match (&path, success) {
        (Some(path), true) => SAVED.lock().ok().map(|mut saved| {
            let id = saved.last().map_or(1, |(id, _)| id + 1);
            saved.push((id, path.clone()));
            if saved.len() > SAVED_KEPT {
                saved.remove(0);
            }
            id
        }),
        _ => None,
    };
    let text = match (&name, success) {
        (Some(name), true) => format!("Saved {name} to {folder}"),
        (None, true) => format!("Saved a file to {folder}"),
        (Some(name), false) => format!("Could not save {name}"),
        (None, false) => "Could not save the file".to_string(),
    };
    eprintln!("ensemble desktop: {text}");
    let notice = serde_json::json!({ "id": id, "name": name, "folder": folder, "ok": success });
    let script = format!("(function(){{try{{var hub=window.__ENSEMBLE_HUB__;return !!(hub&&hub.downloaded&&hub.downloaded({notice}));}}catch(e){{return false;}}}})()");
    let fallback = app.clone();
    let shown = app.get_webview_window(MAIN_WINDOW).filter(|window| window.url().is_ok_and(|url| is_own_page(app, &url))).map(|window| {
        window.eval_with_callback(script, move |result| {
            if result.trim() != "true" {
                system_notice(&fallback, &text);
            }
        })
    });
    if !matches!(shown, Some(Ok(()))) {
        system_notice(app, if success { "Saved a file to Downloads" } else { "Could not save the file" });
    }
}

fn system_notice(app: &tauri::AppHandle, text: &str) {
    use tauri_plugin_notification::NotificationExt;
    if let Err(error) = app.notification().builder().title("Ensemble").body(text).show() {
        eprintln!("ensemble desktop: {text} ({error})");
    }
}

/// The app's own pages, or the Ensemble site's: the pages the app asks to show a notice or a Node page.
fn is_own_page(app: &tauri::AppHandle, url: &Url) -> bool {
    if is_shell(url) {
        return true;
    }
    app.try_state::<Mutex<AppState>>()
        .and_then(|state| state.lock().ok().and_then(|guard| site_of(&guard)))
        .is_some_and(|site| site.origin() == url.origin())
}

/// Shows a file the window saved (its notice's button) in Finder, Explorer or the file manager.
/// Only files the app itself saved, by their notice's number. Off the main thread: on Linux the
/// file manager is asked over D-Bus, which waits when none answers. `missing` when the file was
/// moved, renamed or deleted since, or has left the list.
#[tauri::command(async)]
fn reveal_download(app: tauri::AppHandle, id: u32) -> Result<(), String> {
    let path = SAVED
        .lock()
        .map_err(|error| error.to_string())?
        .iter()
        .find(|(saved, _)| *saved == id)
        .map(|(_, path)| path.clone())
        .filter(|path| path.exists())
        .ok_or("missing")?;
    app.opener().reveal_item_in_dir(path).map_err(|error| error.to_string())
}

/// Keep awake from Settings: read the status, change one of its four settings, sleep now, or the macOS
/// setup. The app passes it to this computer's runtime; no path or address is accepted (tray.rs).
#[tauri::command]
async fn awake(app: tauri::AppHandle, request: tray::AwakeRequest) -> Result<serde_json::Value, String> {
    tray::request(&app, request).await
}

fn initialization_script(local: Option<&(u16, String)>, mode: Mode, zoom: u16) -> String {
    let mut parts = Vec::new();
    // Guarded inside: it only acts on the bundled Hub's own origin (site.rs).
    if let Some((port, token)) = local {
        parts.push(desktop_init_script(&format!("http://127.0.0.1:{port}"), token));
    }
    // `awake`: this app reaches a local runtime, so Settings shows Keep awake (`awake` command, tray.rs).
    parts.push(format!("window.__ENSEMBLE_DESKTOP__=Object.assign({{}},window.__ENSEMBLE_DESKTOP__||{{}},{{version:{},platform:{},arch:{},mode:{},titleBar:{},zoom:{zoom},awake:{}}});", serde_json::to_string(env!("ENSEMBLE_VERSION")).unwrap(), serde_json::to_string(std::env::consts::OS).unwrap(), serde_json::to_string(std::env::consts::ARCH).unwrap(), serde_json::to_string(&mode).unwrap(), serde_json::to_string(&TITLE_BAR).unwrap(), local.is_some()));
    // The level for the title row's first paint (read off the page: a level chosen after the window
    // opened is not in this script); `on_page_load` and `change_zoom` then give the exact one.
    parts.push(include_str!("window-state.js").to_string());
    parts.push(start_state_script(zoom));
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    parts.push(desktop::frame_script().to_string());
    parts.push(blank_target_script().to_string());
    parts.push(motion_probe_script(motion_report_prefix()));
    parts.join("\n")
}

fn on_navigation(app: &tauri::AppHandle, url: &Url) -> bool {
    if let Some((kind, site)) = framed_site(app, url) {
        // Windows asks for the window's own page only. macOS and Linux ask for frames too, without
        // saying which: the page loads, and `on_page_load` moves it on if it is the window's own.
        if cfg!(windows) {
            leave_frame(app, url, kind, site.as_ref());
            return false;
        }
        if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
            if let Some(here) = window.url().ok().filter(|here| is_own_page(app, here)) {
                if let Ok(mut guard) = app.state::<Mutex<AppState>>().lock() {
                    guard.return_to = Some(here.clone());
                    guard.return_depth = None;
                }
                let state = app.clone();
                let _ = window.eval_with_callback("history.length", move |result| {
                    if let (Ok(depth), Ok(mut guard)) = (result.trim().parse::<u32>(), state.state::<Mutex<AppState>>().lock()) {
                        if guard.return_to.as_ref() == Some(&here) {
                            guard.return_depth = Some(depth);
                        }
                    }
                });
            }
        }
        return true;
    }
    match decision_for(app, url) {
        NavDecision::Allow => {
            // Only a server can be offline: a `blob:` download (every export on Linux) or `about:blank`
            // has nothing to check, and a failed check would send the window to the offline page.
            if matches!(url.scheme(), "http" | "https") && !is_shell(url) && !navigation_is_trusted(app) {
                let app = app.clone();
                let target = url.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(failure) = probe(&target, Duration::from_secs(4)).await {
                        if failure.hard {
                            show_offline(&app, failure.message);
                        }
                    }
                });
            }
            true
        }
        NavDecision::OpenExternal => {
            open_external(app, url);
            false
        }
        NavDecision::Block => false,
    }
}

fn on_new_window(app: &tauri::AppHandle, url: Url) -> NewWindowResponse<tauri::Wry> {
    // A new window on `about:` or `blob:` would put that page (perhaps a frame's, from another
    // origin) in the Hub's place, with no title bar: the app has one window, so nothing opens.
    // Saving a `blob:` file is a download, not a new window, and still works.
    if matches!(url.scheme(), "about" | "blob") {
        return NewWindowResponse::Deny;
    }
    if let Some((kind, site)) = framed_site(app, &url) {
        leave_frame(app, &url, kind, site.as_ref());
        return NewWindowResponse::Deny;
    }
    match decision_for(app, &url) {
        NavDecision::Allow if !is_shell(&url) => {
            if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                let _ = window.navigate(url);
            }
            NewWindowResponse::Deny
        }
        NavDecision::OpenExternal => {
            open_external(app, &url);
            NewWindowResponse::Deny
        }
        NavDecision::Allow | NavDecision::Block => NewWindowResponse::Deny,
    }
}

fn decision_for(app: &tauri::AppHandle, target: &Url) -> NavDecision {
    if is_shell(target) || matches!(target.scheme(), "about" | "blob") {
        return NavDecision::Allow;
    }
    let state = app.state::<Mutex<AppState>>();
    let Ok(guard) = state.lock() else {
        return NavDecision::Block;
    };
    match site_of(&guard) {
        Some(site) => decide(target, &site),
        None => match target.scheme() {
            "http" | "https" | "mailto" | "tel" => NavDecision::OpenExternal,
            _ => NavDecision::Block,
        },
    }
}

/// The Ensemble site the window shows. With no site set (`SiteSource::Default`) the fallback
/// address is nobody's site: a local-only window or the first-run start page sends it to the
/// browser like any other.
fn site_of(state: &AppState) -> Option<Url> {
    if state.source == SiteSource::Default && state.mode != Mode::Account {
        return None;
    }
    parse_site_url(&state.url).ok()
}

/// Ensemble Node's site for the window's Ensemble site (`ENSEMBLE_NODE_URL` names it for a site
/// other than the official and testing ones). Local-only mode has no Node.
fn node_site(state: &AppState) -> Option<Url> {
    if state.mode == Mode::Local {
        return None;
    }
    node_origin(&site_of(state)?, std::env::var("ENSEMBLE_NODE_URL").ok().as_deref())
}

/// Whether `target` is a site the Ensemble site shows in a frame (Node's in the Nodes tab, Google's
/// file picker, Cloudflare's sign-up check), with the window's Ensemble site. Such a page loads in
/// its frame like the site's own; it gets no permissions (none name its origin).
fn framed_site(app: &tauri::AppHandle, target: &Url) -> Option<(Framed, Option<Url>)> {
    let state = app.try_state::<Mutex<AppState>>()?;
    let guard = state.lock().ok()?;
    let kind = framed(target, node_site(&guard).as_ref())?;
    Some((kind, site_of(&guard)))
}

/// A framed site's page leaving its frame before it loads (a new window; on Windows a link to the
/// whole window): Node's page opens in the Nodes tab, any other goes to the system browser.
fn leave_frame(app: &tauri::AppHandle, url: &Url, kind: Framed, site: Option<&Url>) {
    let hub = match (kind, site) {
        (Framed::Node, Some(site)) => hub_url_for(site, url),
        _ => None,
    };
    match hub {
        Some(hub) => open_in_nodes_tab(app, url, hub),
        None => open_external(app, url),
    }
}

/// Node's page `page` in the Nodes tab. The Hub already in the window routes there itself
/// (`__ENSEMBLE_HUB__.openNode`, which checks the path again), so it keeps its state: an open peek,
/// an assistant draft, the Node frame. Another page, or a Hub without it, loads `hub`.
fn open_in_nodes_tab(app: &tauri::AppHandle, page: &Url, hub: Url) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else { return };
    let here = window.url().ok();
    let on_site = here.as_ref().is_some_and(|here| here.origin() == hub.origin());
    let Some(path) = node_page_path(page).filter(|_| on_site) else {
        if here.as_ref() != Some(&hub) {
            let _ = window.navigate(hub);
        }
        return;
    };
    let script = format!("(function(){{try{{var hub=window.__ENSEMBLE_HUB__;return !!(hub&&hub.openNode&&hub.openNode({}));}}catch(e){{return false;}}}})()", json_string(&path));
    let fallback = window.clone();
    let asked = window.eval_with_callback(script, move |result| {
        if result.trim() != "true" && fallback.url().ok().as_ref() != Some(&hub) {
            let _ = fallback.navigate(hub.clone());
        }
    });
    if asked.is_err() {
        eprintln!("ensemble desktop: could not ask the Hub to open {page}");
    }
}

fn navigation_is_trusted(app: &tauri::AppHandle) -> bool {
    let state = app.state::<Mutex<AppState>>();
    let Ok(guard) = state.lock() else {
        return false;
    };
    guard
        .trust_navigation_until
        .is_some_and(|until| Instant::now() < until)
}

fn show_offline(app: &tauri::AppHandle, message: String) {
    let shell = {
        let state = app.state::<Mutex<AppState>>();
        let Ok(mut guard) = state.lock() else { return };
        guard.last_error = Some(message);
        guard.hold_on_shell = true;
        guard.shell.clone()
    };
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.navigate(shell);
    }
}

fn open_external(app: &tauri::AppHandle, url: &Url) {
    if let Ok(path) = std::env::var("ENSEMBLE_DESKTOP_EXTERNAL_LOG") {
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
        {
            use std::io::Write;
            let _ = writeln!(file, "{url}");
        }
    }
    eprintln!("Opening in the system browser: {url}");
    if let Err(error) = app.opener().open_url(url.as_str(), None::<&str>) {
        eprintln!("Could not open {url} ({error})");
    }
}

#[tauri::command]
fn shell_state(state: tauri::State<'_, Mutex<AppState>>) -> Result<ShellView, String> {
    let guard = state.lock().map_err(|error| error.to_string())?;
    Ok(ShellView {
        url: guard.url.clone(),
        source: guard.source,
        error: guard.last_error.clone(),
        hold: guard.hold_on_shell,
        motion_key: MOTION_THEME_KEY,
        motion_theme: guard.motion_theme.clone(),
        mode: guard.mode,
        api_base: guard.api.as_ref().map(|(port, _)| format!("http://127.0.0.1:{port}")),
        api_token: guard.api.as_ref().map(|(_, token)| token.clone()),
    })
}

fn main_window(app: &tauri::AppHandle) -> Result<tauri::WebviewWindow, String> {
    app.get_webview_window(MAIN_WINDOW).ok_or_else(|| "The window is not open.".to_string())
}

fn current_mode(app: &tauri::AppHandle) -> Result<mode::ModeFile, String> {
    let data = app.path().app_data_dir().map_err(|error| error.to_string())?;
    Ok(mode::read(&data))
}

/// The browser page where the person approves this app's sign-in (`/link` on their Ensemble site).
#[tauri::command]
fn open_sign_in(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let parsed = Url::parse(url.trim()).map_err(|_| "That is not an Ensemble sign-in page.".to_string())?;
    if !mode::is_sign_in_page(&parsed) {
        return Err("That is not an Ensemble sign-in page.".into());
    }
    app.opener().open_url(parsed.as_str(), None::<&str>).map_err(|error| error.to_string())
}

/// After sign-in: open the account's web app (or its one-time sign-in link) in this window.
#[tauri::command]
async fn open_app(app: tauri::AppHandle, state: tauri::State<'_, Mutex<AppState>>, url: String) -> Result<(), String> {
    let target = parse_site_url(&url)?;
    let chosen = current_mode(&app)?;
    let origin = match (chosen.mode, chosen.app_url) {
        (Mode::Account, Some(origin)) => origin,
        _ => return Err("Sign in to your Ensemble account first.".into()),
    };
    if !mode::same_origin(&target, &origin) {
        return Err("That address is not your Ensemble account.".into());
    }
    {
        let mut guard = state.lock().map_err(|error| error.to_string())?;
        guard.mode = Mode::Account;
        guard.url = account_home(&origin);
        guard.source = SiteSource::Saved;
        guard.last_error = None;
        guard.hold_on_shell = false;
    }
    if let Err(failure) = probe(&origin, Duration::from_secs(12)).await {
        let mut guard = state.lock().map_err(|error| error.to_string())?;
        guard.last_error = Some(failure.message.clone());
        guard.hold_on_shell = true;
        return Err(failure.message);
    }
    allow_site_frame(&app, &origin);
    {
        let mut guard = state.lock().map_err(|error| error.to_string())?;
        guard.trust_navigation_until = Some(Instant::now() + Duration::from_secs(3));
    }
    main_window(&app)?.navigate(target).map_err(|error| error.to_string())
}

/// After choosing local-only: open the bundled Hub.
#[tauri::command]
fn open_local(app: tauri::AppHandle, state: tauri::State<'_, Mutex<AppState>>) -> Result<(), String> {
    if current_mode(&app)?.mode != Mode::Local {
        return Err("Choose to keep Ensemble on this computer first.".into());
    }
    if let Ok(mut guard) = state.lock() {
        guard.mode = Mode::Local;
    }
    main_window(&app)?.navigate(local_app_url()).map_err(|error| error.to_string())
}

/// The app's own account screen: sign in with the browser, or move a local-only computer to an account.
#[tauri::command]
fn show_account(app: tauri::AppHandle) -> Result<(), String> {
    main_window(&app)?.navigate(shell_page_url("account")).map_err(|error| error.to_string())
}

/// One of the account's own pages, or its Ensemble Node's, in the system browser (a connected
/// app's sign-in finishes there; Node's page when the Nodes tab cannot show it).
#[tauri::command]
fn open_in_browser(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let target = parse_site_url(&url)?;
    let origin = current_mode(&app)?.app_url.ok_or("Sign in to your Ensemble account first.")?;
    let node = node_origin(&origin, std::env::var("ENSEMBLE_NODE_URL").ok().as_deref());
    if !mode::same_origin(&target, &origin) && !node.is_some_and(|node| mode::same_origin(&target, &node)) {
        return Err("Only your Ensemble account's pages open in the browser from here.".into());
    }
    app.opener().open_url(target.as_str(), None::<&str>).map_err(|error| error.to_string())
}

/// Windows and Linux show no menu bar: the page's menu button opens the app's menu (Ensemble,
/// Edit) as a pop-up at a point in the window, in logical pixels from its top-left corner, kept
/// inside the window. Elsewhere the menu is in the system's menu bar.
#[tauri::command]
fn app_menu(window: tauri::WebviewWindow, x: f64, y: f64) -> Result<(), String> {
    if !(x.is_finite() && y.is_finite()) {
        return Err("That is not a point in the window.".into());
    }
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    return popup_app_menu(&window, x, y);
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        let _ = window;
        return Err("The menu is in the menu bar.".into());
    }
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
fn popup_app_menu(window: &tauri::WebviewWindow, x: f64, y: f64) -> Result<(), String> {
    let scale = window.scale_factor().map_err(|error| error.to_string())?;
    let size = window.inner_size().map_err(|error| error.to_string())?.to_logical::<f64>(scale);
    // The page measures in its own pixels, which the zoom makes larger or smaller than the window's.
    let zoom = f64::from(current_zoom()) / 100.0;
    let (x, y) = (x * zoom, y * zoom);
    let point = tauri::LogicalPosition::new(x.clamp(0.0, size.width.max(0.0)), y.clamp(0.0, size.height.max(0.0)));
    let menu = window.app_handle().menu().ok_or("The menu is not ready.")?;
    window.popup_menu_at(&menu, point).map_err(|error| error.to_string())
}

/// Whether the page in the window draws its title bar (`__ENSEMBLE_DESKTOP__.titleBar`; the
/// init script asks every page once it has loaded). A page that does not, a server whose Hub
/// has no frameless support, gets the OS title bar back (with the menu bar on Windows and
/// Linux), so the window can still be moved and closed; the next page that draws it takes it away.
#[tauri::command]
fn page_frame(window: tauri::WebviewWindow, drawn: bool) {
    show_os_frame(&window, !drawn);
}

#[tauri::command]
async fn connect_to(
    app: tauri::AppHandle,
    state: tauri::State<'_, Mutex<AppState>>,
    url: String,
    save: bool,
) -> Result<(), String> {
    let chosen = url.trim().to_string();
    let parsed = parse_site_url(&chosen)?;
    if save {
        let path = {
            let guard = state.lock().map_err(|error| error.to_string())?;
            guard.config_path.clone()
        };
        write_site(&path, &chosen)?;
    }
    {
        let mut guard = state.lock().map_err(|error| error.to_string())?;
        guard.url = chosen.clone();
        if save {
            guard.source = SiteSource::Saved;
        }
        guard.last_error = None;
        guard.hold_on_shell = false;
    }
    if let Err(failure) = probe(&parsed, Duration::from_secs(12)).await {
        let mut guard = state.lock().map_err(|error| error.to_string())?;
        guard.last_error = Some(failure.message.clone());
        guard.hold_on_shell = true;
        return Err(failure.message);
    }
    allow_site_frame(&app, &parsed);
    {
        let mut guard = state.lock().map_err(|error| error.to_string())?;
        guard.trust_navigation_until = Some(Instant::now() + Duration::from_secs(3));
    }
    let window = app
        .get_webview_window(MAIN_WINDOW)
        .ok_or("The window is not open.")?;
    window.navigate(parsed).map_err(|error| error.to_string())?;
    Ok(())
}

async fn probe(url: &Url, timeout: Duration) -> Result<(), ProbeFailure> {
    let client = reqwest::Client::builder()
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()
        .map_err(|error| {
            eprintln!("ensemble desktop: HTTP client failed: {error}");
            ProbeFailure {
                hard: true,
                message: "Could not check the Ensemble server.".into(),
            }
        })?;
    match client.get(url.clone()).send().await {
        Ok(response) => {
            let status = response.status();
            drop(response);
            if status.is_server_error() && status.as_u16() >= 502 {
                return Err(ProbeFailure {
                    hard: true,
                    message: "The Ensemble server is not answering.".into(),
                });
            }
            Ok(())
        }
        Err(error) => {
            eprintln!("ensemble desktop: probe {url} failed: {error}");
            Err(ProbeFailure {
                hard: !error.is_timeout(),
                message: explain_network(&error),
            })
        }
    }
}

fn explain_network(error: &reqwest::Error) -> String {
    if error.is_timeout() {
        "The Ensemble server did not answer in time.".into()
    } else if error.is_connect() {
        "Cannot connect to the Ensemble server. It may be stopped.".into()
    } else {
        "Cannot reach the Ensemble server.".into()
    }
}

fn store_motion_theme(app: &tauri::AppHandle, theme: &str) {
    let Some(theme) = parse_motion_theme(Some(theme)) else {
        return;
    };
    let Some(state) = app.try_state::<Mutex<AppState>>() else {
        return;
    };
    let path = {
        let Ok(guard) = state.lock() else { return };
        if guard.motion_theme.as_deref() == Some(theme) {
            return;
        }
        guard.motion_path.clone()
    };
    if write_motion(&path, theme).is_err() {
        return;
    }
    if let Ok(mut guard) = state.lock() {
        guard.motion_theme = Some(theme.to_string());
    };
}

fn read_motion(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    let value: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    parse_motion_theme(value.get("theme").and_then(|theme| theme.as_str())).map(str::to_string)
}

fn write_motion(path: &Path, theme: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let body = serde_json::to_vec_pretty(&serde_json::json!({ "theme": theme }))
        .map_err(|error| error.to_string())?;
    std::fs::write(path, body).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

fn read_saved(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    let value: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    value
        .get("url")
        .and_then(|url| url.as_str())
        .map(str::to_string)
}

fn write_site(path: &Path, url: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let body = serde_json::to_vec_pretty(&serde_json::json!({ "url": url }))
        .map_err(|error| error.to_string())?;
    std::fs::write(path, body).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

#[tauri::command]
async fn install_update(app: tauri::AppHandle) -> Result<String, String> {
    if !navigation_is_trusted(&app) { return Err("Open Ensemble before updating.".into()); }
    Ok(desktop::check_for_updates(&app, true).await)
}
