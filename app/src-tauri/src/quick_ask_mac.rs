//! The Quick Ask box's window on a Mac (quick_ask.rs): a non-activating panel with dark Liquid Glass.

use tauri::WebviewWindowBuilder;

// NSWindowCollectionBehavior: on every Space, over full-screen apps, and out of ⌘` window cycling.
const CAN_JOIN_ALL_SPACES: usize = 1 << 0;
const IGNORES_CYCLE: usize = 1 << 6;
const FULL_SCREEN_AUXILIARY: usize = 1 << 8;
/// NSWindowStyleMaskNonactivatingPanel: the box takes the keyboard without making Ghost Bot the active app.
const NONACTIVATING_PANEL: usize = 1 << 7;
/// NSStatusWindowLevel: above full-screen apps, like a menu-bar popover.
const STATUS_WINDOW_LEVEL: isize = 25;

/// An NSPanel subclass that may take the keyboard. Made once, at run time (objc2 has no AppKit types here).
fn panel_class() -> Option<&'static objc2::runtime::AnyClass> {
    use objc2::runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Sel};
    use objc2::sel;
    use std::sync::OnceLock;

    extern "C-unwind" fn yes(_this: *mut AnyObject, _cmd: Sel) -> Bool {
        Bool::YES
    }
    static CLASS: OnceLock<Option<&'static AnyClass>> = OnceLock::new();
    *CLASS.get_or_init(|| {
        let superclass = AnyClass::get(c"NSPanel")?;
        let mut builder = ClassBuilder::new(c"GhostBotAskPanel", superclass)?;
        unsafe {
            builder.add_method(sel!(canBecomeKeyWindow), yes as extern "C-unwind" fn(_, _) -> _);
            builder.add_method(sel!(canBecomeMainWindow), yes as extern "C-unwind" fn(_, _) -> _);
        }
        Some(builder.register())
    })
}

/// Turn the box's window into a non-activating panel, as Spotlight's is: it opens on the Space you are on, even
/// over a full-screen app, and takes the keyboard without switching you to Ghost Bot's own Space. A plain window
/// can't: macOS showed it on the main window's Space instead.
pub fn style(window: &tauri::WebviewWindow) {
    use objc2::msg_send;
    use objc2::runtime::AnyObject;
    let (Ok(ns_window), Some(panel)) = (window.ns_window(), panel_class()) else { return };
    unsafe {
        let ns_window = ns_window.cast::<AnyObject>();
        objc2::ffi::object_setClass(ns_window, panel);
        let mask: usize = msg_send![ns_window, styleMask];
        let _: () = msg_send![ns_window, setStyleMask: mask | NONACTIVATING_PANEL];
        let behavior = CAN_JOIN_ALL_SPACES | IGNORES_CYCLE | FULL_SCREEN_AUXILIARY;
        let _: () = msg_send![ns_window, setCollectionBehavior: behavior];
        let _: () = msg_send![ns_window, setLevel: STATUS_WINDOW_LEVEL];
        let _: () = msg_send![ns_window, setFloatingPanel: true];
        let _: () = msg_send![ns_window, setHidesOnDeactivate: false];
    }
    // The same dark Liquid Glass as the main window's sidebar, rounded like the box (styles/quickAsk.css).
    crate::mac_shell::apply_glass(window, BOX_CORNER_RADIUS, BOX_GLASS_TINT);
}

/// The box's corner radius; styles/quickAsk.css rounds the page to match.
const BOX_CORNER_RADIUS: f64 = 18.0;
/// Clearer than the main window's glass, like Spotlight's: the blurred desktop shows through.
const BOX_GLASS_TINT: f64 = 0.18;

/// Bring the box in front of everything on this Space and give it the keyboard.
pub fn bring_forward(window: &tauri::WebviewWindow) {
    use objc2::msg_send;
    use objc2::runtime::AnyObject;
    let Ok(ns_window) = window.ns_window() else { return };
    unsafe {
        let ns_window = ns_window.cast::<AnyObject>();
        let none: *mut AnyObject = std::ptr::null_mut();
        let _: () = msg_send![ns_window, makeKeyAndOrderFront: none];
        let _: () = msg_send![ns_window, orderFrontRegardless];
    }
}

/// Nothing to add to the window before it is made: the panel is set up once it exists (`style`).
pub fn prepare<'a, R: tauri::Runtime, M: tauri::Manager<R>>(builder: WebviewWindowBuilder<'a, R, M>) -> WebviewWindowBuilder<'a, R, M> {
    builder
}

/// Whether a mouse button is held anywhere on the Mac right now.
pub fn mouse_down() -> bool {
    use objc2::msg_send;
    use objc2::runtime::AnyClass;
    let Some(event) = AnyClass::get(c"NSEvent") else { return false };
    let buttons: usize = unsafe { msg_send![event, pressedMouseButtons] };
    buttons != 0
}
