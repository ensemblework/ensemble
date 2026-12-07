//! The window's zoom: browser-like steps from 50% to 200%, chosen only by in, out and reset.
//!
//! Pure rules here, tested; `lib.rs` applies the level to the webview, remembers it in `zoom.json`
//! (the app's data folder, beside `mode.json`) and tells the page, and `lights.rs` moves macOS's
//! traffic lights to `lights_at`.

use serde::{Deserialize, Serialize};

/// The levels the window offers, in percent: the browsers' steps, bounded at 50% and 200%.
pub const ZOOM_STEPS: [u16; 11] = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200];
pub const DEFAULT_ZOOM: u16 = 100;
pub const ZOOM_FILE: &str = "zoom.json";

/// What a page, a shortcut or a menu item may ask for. A page never names a level.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ZoomChange {
    In,
    Out,
    Reset,
    /// Only reads the level.
    Current,
}

/// Where a step was asked for: the View menu's key equivalents (macOS), or a page (its script's keys,
/// its own control, Node's frame through the Hub).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ZoomSource {
    Menu,
    Page,
}

/// How close together the menu and a page must ask for it to be the same key press.
pub const SAME_PRESS_MS: u128 = 250;

/// Whether `change` from `source` repeats one key press that `previous` (the step asked for
/// `elapsed_ms` before) already counted: the same step, from the other way in, at once. On a keyboard
/// where the menu and the page both answer a key (the macOS menu matches the typed character, the
/// page reads the key), one press still makes one step. A held key repeats from one way in only.
pub fn same_press(previous: Option<(ZoomSource, ZoomChange)>, elapsed_ms: u128, source: ZoomSource, change: ZoomChange) -> bool {
    change != ZoomChange::Current
        && elapsed_ms < SAME_PRESS_MS
        && previous.is_some_and(|(before, asked)| before != source && asked == change)
}

/// The step nearest to `percent` (a level read from a file, or one the webview reports).
pub fn nearest_step(percent: f64) -> u16 {
    if !percent.is_finite() {
        return DEFAULT_ZOOM;
    }
    ZOOM_STEPS
        .iter()
        .copied()
        .min_by(|a, b| (f64::from(*a) - percent).abs().total_cmp(&(f64::from(*b) - percent).abs()))
        .unwrap_or(DEFAULT_ZOOM)
}

/// The level after `change`: one step in or out, never past 50% or 200%, or back to 100%.
pub fn next_zoom(current: u16, change: ZoomChange) -> u16 {
    let current = nearest_step(f64::from(current));
    let index = ZOOM_STEPS.iter().position(|step| *step == current).unwrap_or(5);
    match change {
        ZoomChange::In => ZOOM_STEPS[(index + 1).min(ZOOM_STEPS.len() - 1)],
        ZoomChange::Out => ZOOM_STEPS[index.saturating_sub(1)],
        ZoomChange::Reset => DEFAULT_ZOOM,
        ZoomChange::Current => current,
    }
}

#[derive(Serialize, Deserialize)]
struct ZoomFile {
    percent: f64,
}

/// The level `zoom.json` holds: one of the steps, or 100% when the file is missing or wrong.
pub fn read_zoom(text: Option<&str>) -> u16 {
    text.and_then(|text| serde_json::from_str::<ZoomFile>(text).ok())
        .filter(|file| (f64::from(ZOOM_STEPS[0]) - 1.0..=f64::from(ZOOM_STEPS[ZOOM_STEPS.len() - 1]) + 1.0).contains(&file.percent))
        .map(|file| nearest_step(file.percent))
        .unwrap_or(DEFAULT_ZOOM)
}

pub fn write_zoom(percent: u16) -> String {
    serde_json::to_string(&ZoomFile { percent: f64::from(nearest_step(f64::from(percent))) }).unwrap_or_default()
}

/// The traffic lights' (macOS) place at a level, in points from the window's top-left corner:
/// `x` to the close button's left edge and `centre` down to the buttons' middle.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Lights {
    pub x: f64,
    pub centre: f64,
}

/// How far the three lights run across, from the close button's left edge to the zoom button's
/// right edge (macOS 15 and 26).
pub const LIGHTS_SPAN: f64 = 54.0;

/// Where the traffic lights sit at `percent`. The page's top bar is 44 CSS px with a 1 px border at
/// its foot, so its middle is 21.5 px down, and the zoom scales that; the lights are AppKit's and keep
/// their size, so they are centred there. They start 16 pt in at 100%, the inset scaled too but kept
/// between 10 pt (clear of the window's rounded corner at 50%) and 32 pt; their middle is never less
/// than 10 pt down, so the 16 pt buttons always fit in the row.
pub fn lights_at(percent: u16) -> Lights {
    let zoom = f64::from(nearest_step(f64::from(percent))) / 100.0;
    Lights { x: (16.0 * zoom).clamp(10.0, 32.0), centre: (21.5 * zoom).max(10.0) }
}

/// The room the page leaves the lights at the left of its title row, in CSS px (which the zoom
/// scales): the lights, as far as their right edge (`right`, points from the window's left), and a gap
/// after them. Zoomed out it grows, as the lights stay the same size while the page shrinks.
pub fn room_for(right: f64, percent: u16) -> u16 {
    let zoom = f64::from(nearest_step(f64::from(percent))) / 100.0;
    let gap = (10.0 * zoom).clamp(6.0, 20.0);
    // Rounded first, so a whole number does not tip over to the next one.
    (((right + gap) / zoom * 1e6).round() / 1e6).ceil() as u16
}

/// The room at `percent` with the lights where `lights_at` puts them: 80 px at 100%.
pub fn title_room(percent: u16) -> u16 {
    room_for(lights_at(percent).x + LIGHTS_SPAN, percent)
}

/// What the app tells the page about its window (`window-state.js`): the zoom, whether the window is
/// full screen or maximised, and the room the macOS traffic lights take (`room_for`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct WindowState {
    pub zoom: u16,
    pub fullscreen: bool,
    pub maximized: bool,
    pub room: u16,
}

/// The call that hands the page its window's state. Numbers and booleans only.
pub fn window_state_call(state: WindowState) -> String {
    let state = WindowState { zoom: nearest_step(f64::from(state.zoom)), ..state };
    format!("window.__ensembleWindowState&&window.__ensembleWindowState({});", serde_json::to_string(&state).unwrap_or_default())
}

/// The state a page starts with, before the app gives the exact one (`window_state_call`): the
/// window's script cannot know a level chosen after the window opened, so it reads the level off
/// the page itself (the window's width over the page's, which the zoom divides), snapped to a step,
/// and falls back to `percent`. Not full screen, not maximised, until the app says otherwise.
pub fn start_state_script(percent: u16) -> String {
    let percent = nearest_step(f64::from(percent));
    let steps = ZOOM_STEPS.map(|step| step.to_string()).join(",");
    let rooms = ZOOM_STEPS.map(|step| format!("{step}:{}", title_room(step))).join(",");
    format!(
        "(function(){{if(window.top!==window||!window.__ensembleWindowState)return;var p={percent};var o=window.outerWidth,i=window.innerWidth,m=o&&i?o/i*100:0;if(m>={low}&&m<={high})p=[{steps}].reduce(function(a,b){{return Math.abs(b-m)<Math.abs(a-m)?b:a;}});var rooms={{{rooms}}};window.__ensembleWindowState({{zoom:p,fullscreen:false,maximized:false,room:rooms[p]||{room}}});}})();",
        low = ZOOM_STEPS[0] - 5,
        high = ZOOM_STEPS[ZOOM_STEPS.len() - 1] + 10,
        room = title_room(DEFAULT_ZOOM)
    )
}

/// A small "125%" for pages that draw none of their own (the start page, an older Hub): fixed at the
/// top centre, the same size at every level, gone a moment later. Built with the DOM, so a page's
/// style rules do not matter.
pub fn fallback_indicator_script(percent: u16) -> String {
    let percent = nearest_step(f64::from(percent));
    let inverse = 100.0 / f64::from(percent);
    format!(
        "(function(){{if(window.top!==window||!document.body)return;var id='ensemble-zoom-indicator',el=document.getElementById(id);if(!el){{el=document.createElement('div');el.id=id;el.setAttribute('role','status');var s=el.style;s.position='fixed';s.left='50%';s.transformOrigin='top center';s.zIndex='2147483647';s.padding='6px 12px';s.borderRadius='999px';s.font='600 13px system-ui,sans-serif';s.background='rgba(20,18,16,.86)';s.color='#fff';s.pointerEvents='none';s.transition='opacity 160ms ease';document.body.appendChild(el);}}el.style.top='{top:.2}px';el.style.transform='translateX(-50%) scale({inverse:.4})';el.textContent='{percent}%';el.style.opacity='1';clearTimeout(el.__t);el.__t=setTimeout(function(){{el.style.opacity='0';}},1200);}})();",
        top = 56.0 * inverse,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steps_go_one_at_a_time_and_stop_at_the_bounds() {
        assert_eq!(next_zoom(100, ZoomChange::In), 110);
        assert_eq!(next_zoom(110, ZoomChange::In), 125);
        assert_eq!(next_zoom(100, ZoomChange::Out), 90);
        assert_eq!(next_zoom(67, ZoomChange::Out), 50);
        assert_eq!(next_zoom(50, ZoomChange::Out), 50, "never below 50%");
        assert_eq!(next_zoom(175, ZoomChange::In), 200);
        assert_eq!(next_zoom(200, ZoomChange::In), 200, "never above 200%");
        assert_eq!(next_zoom(175, ZoomChange::Reset), 100);
        assert_eq!(next_zoom(125, ZoomChange::Current), 125);
        let mut level = 100;
        for _ in 0..20 {
            level = next_zoom(level, ZoomChange::In);
        }
        assert_eq!(level, 200);
        let walked: Vec<u16> = (0..10).scan(50, |level, _| { *level = next_zoom(*level, ZoomChange::In); Some(*level) }).collect();
        assert_eq!(walked, ZOOM_STEPS[1..].to_vec());
    }

    #[test]
    fn a_level_off_the_steps_snaps_to_the_nearest() {
        assert_eq!(nearest_step(100.0), 100);
        assert_eq!(nearest_step(66.0), 67);
        assert_eq!(nearest_step(130.0), 125);
        assert_eq!(nearest_step(10.0), 50);
        assert_eq!(nearest_step(900.0), 200);
        assert_eq!(nearest_step(f64::NAN), 100);
        assert_eq!(next_zoom(130, ZoomChange::In), 150, "from the nearest step");
        assert_eq!(next_zoom(0, ZoomChange::Out), 50);
        assert_eq!(next_zoom(u16::MAX, ZoomChange::In), 200);
    }

    #[test]
    fn the_file_keeps_a_step_and_anything_else_is_100() {
        assert_eq!(read_zoom(Some(&write_zoom(150))), 150);
        assert_eq!(read_zoom(Some(r#"{"percent":125}"#)), 125);
        assert_eq!(read_zoom(Some(r#"{"percent":124.6}"#)), 125);
        assert_eq!(read_zoom(Some(r#"{"percent":400}"#)), 100, "out of bounds: not trusted");
        assert_eq!(read_zoom(Some(r#"{"percent":10}"#)), 100);
        assert_eq!(read_zoom(Some(r#"{"percent":"big"}"#)), 100);
        assert_eq!(read_zoom(Some("not json")), 100);
        assert_eq!(read_zoom(None), 100);
        assert_eq!(write_zoom(130), r#"{"percent":125.0}"#);
    }

    #[test]
    fn page_scripts_carry_only_the_state() {
        let state = WindowState { zoom: 150, fullscreen: false, maximized: false, room: 62 };
        assert_eq!(
            window_state_call(state),
            r#"window.__ensembleWindowState&&window.__ensembleWindowState({"zoom":150,"fullscreen":false,"maximized":false,"room":62});"#
        );
        assert!(window_state_call(WindowState { zoom: 130, ..state }).contains(r#""zoom":125"#), "a step");
        let start = start_state_script(150);
        assert!(start.starts_with("(function(){if(window.top!==window||!window.__ensembleWindowState)return;var p=150;var o=window.outerWidth,i=window.innerWidth"));
        assert!(start.contains("[50,67,75,80,90,100,110,125,150,175,200]"));
        assert!(start.contains("m>=45&&m<=210"));
        assert!(start.contains("var rooms={50:140,67:107,75:98,80:94,90:86,100:80,110:76,125:70,150:62,175:57,200:53};"));
        assert!(start.contains("window.__ensembleWindowState({zoom:p,fullscreen:false,maximized:false,room:rooms[p]||80});"));
        let page = include_str!("window-state.js");
        assert!(page.contains("removeAttribute(\"data-window-fullscreen\")") && page.contains("\"--title-room\", current.room + \"px\""));
        assert!(!page.contains("is_fullscreen") && !page.contains("--title-zoom") && !page.contains("--title-scale"), "the page asks the window nothing");
        let pill = fallback_indicator_script(125);
        assert!(pill.contains("'125%'"));
        assert!(!pill.contains("innerHTML"));
        assert!(fallback_indicator_script(9999).contains("'200%'"));
        let small = fallback_indicator_script(200);
        assert!(small.contains("scale(0.5000)") && small.contains("top='28.00px'"), "one size at every level");
        assert!(fallback_indicator_script(50).contains("scale(2.0000)"));
    }

    #[test]
    fn leaving_full_screen_at_a_zoom_gives_the_lights_their_room_back() {
        // What the app pushes as the window goes into full screen at 150% and out again.
        let full = WindowState { zoom: 150, fullscreen: true, maximized: false, room: title_room(150) };
        let back = WindowState { fullscreen: false, ..full };
        assert!(window_state_call(full).contains(r#""fullscreen":true"#));
        assert!(window_state_call(back).contains(r#""fullscreen":false,"maximized":false,"room":62"#));
        // The room follows the lights' measured right edge, so it matches wherever AppKit has them.
        for step in ZOOM_STEPS {
            assert_eq!(room_for(lights_at(step).x + LIGHTS_SPAN, step), title_room(step));
        }
        assert_eq!(room_for(24.0 + 60.0, 150), 66, "wider lights, more room");
    }

    #[test]
    fn the_lights_sit_in_the_middle_of_the_top_bar_at_every_level() {
        assert_eq!(lights_at(100), Lights { x: 16.0, centre: 21.5 }, "as before the zoom");
        assert_eq!(lights_at(50), Lights { x: 10.0, centre: 10.75 });
        assert_eq!(lights_at(150), Lights { x: 24.0, centre: 32.25 });
        assert_eq!(lights_at(200), Lights { x: 32.0, centre: 43.0 });
        assert_eq!(lights_at(130), lights_at(125), "a step");
        for step in ZOOM_STEPS {
            let zoom = f64::from(step) / 100.0;
            let lights = lights_at(step);
            assert!((lights.centre - 21.5 * zoom).abs() < 1e-9, "{step}%: the top bar's middle");
            assert!(lights.centre - 8.0 >= 2.0, "{step}%: the buttons fit in the row");
            assert!((10.0..=32.0).contains(&lights.x), "{step}%: inset");
            let room = f64::from(title_room(step)) * zoom;
            assert!(room >= lights.x + LIGHTS_SPAN + 6.0, "{step}%: the page leaves the lights room");
            assert!(room <= lights.x + LIGHTS_SPAN + 21.0, "{step}%: and not much more");
        }
        assert_eq!(title_room(100), 80, "the room the page always left");
        assert_eq!(title_room(50), 140);
        assert_eq!(title_room(200), 53);
    }

    #[test]
    fn one_key_press_is_one_step_whichever_way_it_comes_in() {
        use ZoomSource::{Menu, Page};
        // The menu and the page both answer one press: the second is the same press.
        assert!(same_press(Some((Menu, ZoomChange::In)), 40, Page, ZoomChange::In));
        assert!(same_press(Some((Page, ZoomChange::In)), 40, Menu, ZoomChange::In));
        // A held key repeats from one way in; a second press comes later; another step is another press.
        assert!(!same_press(Some((Menu, ZoomChange::In)), 40, Menu, ZoomChange::In));
        assert!(!same_press(Some((Page, ZoomChange::In)), 300, Menu, ZoomChange::In));
        assert!(!same_press(Some((Menu, ZoomChange::In)), 40, Page, ZoomChange::Out));
        assert!(!same_press(None, 0, Page, ZoomChange::In));
        assert!(!same_press(Some((Menu, ZoomChange::Current)), 10, Page, ZoomChange::Current), "reading the level is no step");
    }

    #[test]
    fn changes_come_only_as_words() {
        assert_eq!(serde_json::from_str::<ZoomChange>(r#""in""#).unwrap(), ZoomChange::In);
        assert_eq!(serde_json::from_str::<ZoomChange>(r#""reset""#).unwrap(), ZoomChange::Reset);
        assert!(serde_json::from_str::<ZoomChange>("150").is_err());
        assert!(serde_json::from_str::<ZoomChange>(r#""150""#).is_err());
    }
}
