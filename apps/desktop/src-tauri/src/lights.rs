//! macOS: the traffic lights stay in the middle of the page's top bar at every zoom level.
//!
//! The top bar is the page's, so it grows and shrinks with the window's zoom; the lights are
//! AppKit's and keep their size. Tauri places them once, when the window is made, and tao puts them
//! back there on every redraw, so the app leaves Tauri's placement unset and moves them itself, the
//! way Electron's `setWindowButtonPosition` does: the title bar container as tall as the top bar's
//! row and the three buttons centred in it, `zoom::lights_at` across. AppKit lays the title bar out
//! again when the window resizes, leaves full screen or changes screen, so the window's own
//! notifications re-apply it at once, and so do a zoom change and the window's focus and theme
//! events (`lib.rs`). In full screen the lights belong to AppKit's title bar, and are left alone.

use std::cell::Cell;
use std::ffi::{c_void, CStr};
use std::ptr::NonNull;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{class, msg_send, Encode, Encoding};

use crate::zoom::lights_at;

// AppKit reads and writes every field.
#[allow(dead_code)]
#[repr(C)]
#[derive(Clone, Copy)]
struct Point {
    x: f64,
    y: f64,
}

unsafe impl Encode for Point {
    const ENCODING: Encoding = Encoding::Struct("CGPoint", &[f64::ENCODING, f64::ENCODING]);
}

// AppKit reads and writes every field.
#[allow(dead_code)]
#[repr(C)]
#[derive(Clone, Copy)]
struct Size {
    width: f64,
    height: f64,
}

unsafe impl Encode for Size {
    const ENCODING: Encoding = Encoding::Struct("CGSize", &[f64::ENCODING, f64::ENCODING]);
}

// AppKit reads and writes every field.
#[allow(dead_code)]
#[repr(C)]
#[derive(Clone, Copy)]
struct Rect {
    origin: Point,
    size: Size,
}

unsafe impl Encode for Rect {
    const ENCODING: Encoding = Encoding::Struct("CGRect", &[Point::ENCODING, Size::ENCODING]);
}

/// `NSWindowStyleMaskFullScreen`.
const FULL_SCREEN: usize = 1 << 14;
/// `NSWindowCloseButton`, `NSWindowMiniaturizeButton`, `NSWindowZoomButton`.
const BUTTONS: [usize; 3] = [0, 1, 2];

/// When AppKit lays the title bar out again and puts the lights back where it keeps them.
const RELAYOUT: [&CStr; 6] = [
    c"NSWindowDidResizeNotification",
    c"NSWindowDidEndLiveResizeNotification",
    c"NSWindowDidExitFullScreenNotification",
    c"NSWindowDidChangeScreenNotification",
    c"NSWindowDidChangeBackingPropertiesNotification",
    c"NSWindowDidBecomeKeyNotification",
];

thread_local! {
    /// Moving the lights changes frames, which may tell the app again: once at a time.
    static PLACING: Cell<bool> = const { Cell::new(false) };
}

/// Puts the lights where `percent` wants them. `ns_window` is the window's `NSWindow`; main thread only.
///
/// # Safety
/// `ns_window` must be a live `NSWindow`, and this must run on the main thread.
pub unsafe fn place(ns_window: *mut c_void, percent: u16) {
    let Some(window) = (ns_window as *mut AnyObject).as_ref() else { return };
    if PLACING.with(|placing| placing.replace(true)) {
        return;
    }
    struct Done;
    impl Drop for Done {
        fn drop(&mut self) {
            PLACING.with(|placing| placing.set(false));
        }
    }
    let _done = Done;

    let mask: usize = msg_send![window, styleMask];
    if mask & FULL_SCREEN != 0 {
        return;
    }
    let buttons = BUTTONS.map(|kind| -> *mut AnyObject { msg_send![window, standardWindowButton: kind] });
    let [Some(close), Some(miniaturize), Some(zoom)] = buttons.map(|button| button.as_ref()) else { return };
    let title_bar: *mut AnyObject = msg_send![close, superview];
    let Some(title_bar) = title_bar.as_ref() else { return };
    let container: *mut AnyObject = msg_send![title_bar, superview];
    let Some(container) = container.as_ref() else { return };

    let lights = lights_at(percent);
    let window_frame: Rect = msg_send![window, frame];
    let close_frame: Rect = msg_send![close, frame];
    let miniaturize_frame: Rect = msg_send![miniaturize, frame];
    let spacing = miniaturize_frame.origin.x - close_frame.origin.x;

    // The container runs along the window's top, as tall as the top bar down to its middle and back.
    let height = (lights.centre * 2.0).max(close_frame.size.height);
    let mut frame: Rect = msg_send![container, frame];
    frame.size.height = height;
    frame.origin.y = window_frame.size.height - height;
    let () = msg_send![container, setFrame: frame];

    // Each button's frame, in the window's coordinates (from its bottom-left corner), then in its own
    // view's, whichever way up that view is.
    for (index, button) in [close, miniaturize, zoom].into_iter().enumerate() {
        let own: Rect = msg_send![button, frame];
        let wanted = Rect {
            origin: Point {
                x: lights.x + index as f64 * spacing,
                y: window_frame.size.height - lights.centre - own.size.height / 2.0,
            },
            size: own.size,
        };
        let local: Rect = msg_send![title_bar, convertRect: wanted, fromView: std::ptr::null_mut::<AnyObject>()];
        let () = msg_send![button, setFrame: local];
    }
}

/// Re-applies `place` whenever AppKit lays the title bar out again, with the level `level` gives.
///
/// # Safety
/// `ns_window` must be the app's main `NSWindow`, which lives as long as the app, and this must run
/// on the main thread.
pub unsafe fn keep_placed(ns_window: *mut c_void, level: fn() -> u16) {
    let window = ns_window as *mut AnyObject;
    if window.is_null() {
        return;
    }
    let center: *mut AnyObject = msg_send![class!(NSNotificationCenter), defaultCenter];
    if center.is_null() {
        return;
    }
    let address = window as usize;
    for name in RELAYOUT {
        let name: *mut AnyObject = msg_send![class!(NSString), stringWithUTF8String: name.as_ptr()];
        let block = RcBlock::new(move |_notification: NonNull<AnyObject>| {
            // Posted on the main thread, by the window itself.
            unsafe { place(address as *mut c_void, level()) };
        });
        let observer: *mut AnyObject = msg_send![
            center,
            addObserverForName: name,
            object: window,
            queue: std::ptr::null_mut::<AnyObject>(),
            usingBlock: &*block
        ];
        // Kept for the window's life, which is the app's.
        std::mem::forget(Retained::retain(observer));
    }
}
