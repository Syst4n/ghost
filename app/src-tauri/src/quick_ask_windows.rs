//! The Quick Ask box's window on Windows (quick_ask.rs): dark Acrylic glass with the rounded corners Windows 11
//! gives its own small windows. Windows 10 shows it square; a Windows without Acrylic shows the page's own dark
//! background (styles/quickAsk.css).

use std::ffi::c_void;

use tauri::utils::config::WindowEffectsConfig;
use tauri::window::Effect;
use tauri::WebviewWindowBuilder;

/// DWMWA_WINDOW_CORNER_PREFERENCE and DWMWCP_ROUND (Windows 11): round the window like the system's own popups.
const CORNER_PREFERENCE: u32 = 33;
const ROUND: u32 = 2;
/// Virtual-key codes of the left and right mouse buttons.
const LEFT_BUTTON: i32 = 0x01;
const RIGHT_BUTTON: i32 = 0x02;

#[link(name = "dwmapi")]
extern "system" {
    fn DwmSetWindowAttribute(hwnd: *mut c_void, attribute: u32, value: *const c_void, size: u32) -> i32;
}

#[link(name = "user32")]
extern "system" {
    fn GetAsyncKeyState(key: i32) -> i16;
}

/// Acrylic glass, kept dark whatever the Windows colour mode is.
pub fn prepare<'a, R: tauri::Runtime, M: tauri::Manager<R>>(builder: WebviewWindowBuilder<'a, R, M>) -> WebviewWindowBuilder<'a, R, M> {
    builder
        .theme(Some(tauri::Theme::Dark))
        .effects(WindowEffectsConfig { effects: vec![Effect::Acrylic], ..Default::default() })
}

/// Rounded corners on Windows 11 (an older Windows refuses quietly and keeps them square).
pub fn style(window: &tauri::WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    let preference = ROUND;
    unsafe {
        DwmSetWindowAttribute(
            hwnd.0 as *mut c_void,
            CORNER_PREFERENCE,
            (&preference as *const u32).cast(),
            std::mem::size_of::<u32>() as u32,
        );
    }
}

/// Bring the box in front and give it the keyboard.
pub fn bring_forward(window: &tauri::WebviewWindow) {
    let _ = window.set_focus();
}

/// Whether a mouse button is held anywhere right now.
pub fn mouse_down() -> bool {
    // The high bit is set while the button is down.
    unsafe { GetAsyncKeyState(LEFT_BUTTON) < 0 || GetAsyncKeyState(RIGHT_BUTTON) < 0 }
}
