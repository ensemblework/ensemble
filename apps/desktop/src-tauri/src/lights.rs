//! macOS: the traffic lights stay in the middle of the page's top bar at every zoom level.
//!
//! The top bar is the page's, so it grows and shrinks with the window's zoom; the lights are
//! AppKit's and keep their size. Tauri places them once, when the window is made, and tao puts them
//! back there on every redraw, so the app leaves Tauri's placement unset and moves them itself, the
//! way Electron's `setWindowButtonPosition` does: the title bar container as tall as the top bar's
//! row and the three buttons centred in it, `zoom::lights_at` across. AppKit lays the title bar out
//! again when the window resizes, goes in or out of full screen or changes screen, so the window's
//! own notifications re-apply it at once and then have the page told the window's state
//! (`push_window_state`, lib.rs: whether it is full screen, and the room the lights take). In full
//! screen the lights belong to AppKit's title bar, and are left alone.

use std::cell::{Cell, RefCell};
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
const RELAYOUT: [&CStr; 7] = [
    c"NSWindowDidResizeNotification",
    c"NSWindowDidEndLiveResizeNotification",
    c"NSWindowDidEnterFullScreenNotification",
    c"NSWindowDidExitFullScreenNotification",
    c"NSWindowDidChangeScreenNotification",
    c"NSWindowDidChangeBackingPropertiesNotification",
    c"NSWindowDidBecomeKeyNotification",
];

thread_local! {
    /// Moving the lights changes frames, which may tell the app again: once at a time.
    static PLACING: Cell<bool> = const { Cell::new(false) };
    /// A state change already waits on the main queue.
    static TELLING: Cell<bool> = const { Cell::new(false) };
    /// The window's observers (`keep_placed`), until the window goes (`stop_keeping`).
    static OBSERVERS: RefCell<Vec<Retained<AnyObject>>> = const { RefCell::new(Vec::new()) };
}

/// Whether the window is full screen, as AppKit has it now (so right once a transition has ended).
///
/// # Safety
/// `ns_window` must be a live `NSWindow`, and this must run on the main thread.
pub unsafe fn is_fullscreen(ns_window: *mut c_void) -> bool {
    let Some(window) = (ns_window as *mut AnyObject).as_ref() else { return false };
    let mask: usize = msg_send![window, styleMask];
    mask & FULL_SCREEN != 0
}

/// Puts the lights where `percent` wants them, and returns how far they reach across: the zoom
/// button's right edge, in points from the window's left (None in full screen, or when there are none).
/// `ns_window` is the window's `NSWindow`; main thread only.
///
/// # Safety
/// `ns_window` must be a live `NSWindow`, and this must run on the main thread.
pub unsafe fn place(ns_window: *mut c_void, percent: u16) -> Option<f64> {
    let window = (ns_window as *mut AnyObject).as_ref()?;
    if PLACING.with(|placing| placing.replace(true)) {
        return None;
    }
    struct Done;
    impl Drop for Done {
        fn drop(&mut self) {
            PLACING.with(|placing| placing.set(false));
        }
    }
    let _done = Done;

    if is_fullscreen(ns_window) {
        return None;
    }
    let buttons = BUTTONS.map(|kind| -> *mut AnyObject { msg_send![window, standardWindowButton: kind] });
    let [Some(close), Some(miniaturize), Some(zoom)] = buttons.map(|button| button.as_ref()) else { return None };
    let title_bar: *mut AnyObject = msg_send![close, superview];
    let title_bar = title_bar.as_ref()?;
    let container: *mut AnyObject = msg_send![title_bar, superview];
    let container = container.as_ref()?;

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
    let mut right = None;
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
        right = Some(wanted.origin.x + wanted.size.width);
    }
    right
}

/// Re-applies `place` whenever AppKit lays the title bar out again, with the level `level` gives, then
/// runs `changed` once from the main queue (outside AppKit's own work, and once for a burst of them).
///
/// # Safety
/// `ns_window` must be the app's main `NSWindow`, and this must run on the main thread; call
/// `stop_keeping` when the window goes.
pub unsafe fn keep_placed(ns_window: *mut c_void, level: fn() -> u16, changed: fn()) {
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
            unsafe {
                place(address as *mut c_void, level());
                later(changed);
            }
        });
        let observer: *mut AnyObject = msg_send![
            center,
            addObserverForName: name,
            object: window,
            queue: std::ptr::null_mut::<AnyObject>(),
            usingBlock: &*block
        ];
        // Kept until the window goes (`stop_keeping`).
        if let Some(observer) = Retained::retain(observer) {
            OBSERVERS.with(|observers| observers.borrow_mut().push(observer));
        }
    }
}

/// Stops `keep_placed` when the window goes, so nothing is told about a window that is no more.
/// Main thread only.
pub fn stop_keeping() {
    let observers = OBSERVERS.with(|observers| std::mem::take(&mut *observers.borrow_mut()));
    if observers.is_empty() {
        return;
    }
    unsafe {
        let center: *mut AnyObject = msg_send![class!(NSNotificationCenter), defaultCenter];
        if center.is_null() {
            return;
        }
        for observer in &observers {
            let () = msg_send![center, removeObserver: &**observer];
        }
    }
}

/// Runs `changed` on the main queue, once however many times it is asked before it runs.
unsafe fn later(changed: fn()) {
    if TELLING.with(|telling| telling.replace(true)) {
        return;
    }
    let queue: *mut AnyObject = msg_send![class!(NSOperationQueue), mainQueue];
    if queue.is_null() {
        TELLING.with(|telling| telling.set(false));
        return;
    }
    let block = RcBlock::new(move || {
        TELLING.with(|telling| telling.set(false));
        changed();
    });
    let () = msg_send![queue, addOperationWithBlock: &*block];
}
