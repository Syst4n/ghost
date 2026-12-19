//! Windows 11 glass behind the main window, like the Mac's (mac_shell::apply_glass, Owner 16 Dec 2026: "give the chat
//! sidebar a glassy effect on Windows same as macOS"). The window is transparent on Windows
//! (tauri.windows.conf.json) with Mica behind it; the page keeps the chat solid and lets the page column and the
//! bots list show the glass (styles/desktop.css, `html.win-glass`).
//!
//! Mica, not Acrylic: Mica is drawn once from the wallpaper and costs nothing while the page scrolls or the window
//! moves; Acrylic re-blurs what is behind the window and lags when an undecorated window is dragged or resized on
//! Windows 11. Windows 10 has no Mica: the window stays transparent but the page paints itself solid, as before.

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::window::{Effect, EffectsBuilder};

/// DWMWA_USE_IMMERSIVE_DARK_MODE: the glass takes its dark shade whatever the Windows colour mode is, without
/// changing the page's own light or dark setting.
const IMMERSIVE_DARK_MODE: u32 = 20;
/// Windows 11's first build. Mica needs it.
const WINDOWS_11: u32 = 22000;

static APPLIED: AtomicBool = AtomicBool::new(false);

#[repr(C)]
struct OsVersionInfo {
    size: u32,
    major: u32,
    minor: u32,
    build: u32,
    platform: u32,
    service_pack: [u16; 128],
}

#[link(name = "ntdll")]
extern "system" {
    fn RtlGetVersion(info: *mut OsVersionInfo) -> i32;
}

#[link(name = "dwmapi")]
extern "system" {
    fn DwmSetWindowAttribute(hwnd: *mut c_void, attribute: u32, value: *const c_void, size: u32) -> i32;
}

/// The real Windows build (GetVersionEx lies to programs without a manifest entry).
fn windows_build() -> u32 {
    let mut info = OsVersionInfo { size: std::mem::size_of::<OsVersionInfo>() as u32, major: 0, minor: 0, build: 0, platform: 0, service_pack: [0; 128] };
    if unsafe { RtlGetVersion(&mut info) } == 0 { info.build } else { 0 }
}

/// Put Mica behind the main window. Does nothing before Windows 11.
pub fn apply(window: &tauri::WebviewWindow) {
    if windows_build() < WINDOWS_11 {
        return;
    }
    if let Ok(hwnd) = window.hwnd() {
        let dark: i32 = 1;
        unsafe {
            DwmSetWindowAttribute(hwnd.0 as *mut c_void, IMMERSIVE_DARK_MODE, (&dark as *const i32).cast(), std::mem::size_of::<i32>() as u32);
        }
    }
    if window.set_effects(EffectsBuilder::new().effect(Effect::Mica).build()).is_ok() {
        APPLIED.store(true, Ordering::Relaxed);
    }
}

/// Whether the glass is behind the window, so the page may leave its side columns see-through.
pub fn applied() -> bool {
    APPLIED.load(Ordering::Relaxed)
}
