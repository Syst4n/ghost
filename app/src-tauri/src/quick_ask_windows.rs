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
    fn GetForegroundWindow() -> *mut c_void;
    fn GetWindowThreadProcessId(hwnd: *mut c_void, process: *mut u32) -> u32;
}

#[link(name = "kernel32")]
extern "system" {
    fn OpenProcess(access: u32, inherit: i32, process: u32) -> *mut c_void;
    fn QueryFullProcessImageNameW(process: *mut c_void, flags: u32, name: *mut u16, size: *mut u32) -> i32;
    fn CloseHandle(handle: *mut c_void) -> i32;
}

/// PROCESS_QUERY_LIMITED_INFORMATION: enough to read a program's file name.
const QUERY_LIMITED: u32 = 0x1000;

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

/// How long a snip may take before Ghost Bot stops waiting for it (Windows doesn't say when one is cancelled).
const SNIP_WAIT: std::time::Duration = std::time::Duration::from_secs(90);
const SNIP_POLL: std::time::Duration = std::time::Duration::from_millis(250);
/// CF_UNICODETEXT: text on the clipboard.
const UNICODE_TEXT: u32 = 13;

#[link(name = "user32")]
extern "system" {
    fn GetClipboardSequenceNumber() -> u32;
    fn OpenClipboard(owner: *mut c_void) -> i32;
    fn CloseClipboard() -> i32;
    fn GetClipboardData(format: u32) -> *mut c_void;
    fn IsClipboardFormatAvailable(format: u32) -> i32;
    fn RegisterClipboardFormatW(name: *const u16) -> u32;
}

#[link(name = "kernel32")]
extern "system" {
    fn GlobalLock(memory: *mut c_void) -> *mut c_void;
    fn GlobalUnlock(memory: *mut c_void) -> i32;
    fn GlobalSize(memory: *mut c_void) -> usize;
}

/// The number Windows gives a clipboard format by name ("PNG", ...).
fn named_format(name: &str) -> u32 {
    let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe { RegisterClipboardFormatW(wide.as_ptr()) }
}

/// How often, and how many times, to try opening the clipboard while another program has it open. Right after a
/// copy, Windows' clipboard history (Win+V) and other clipboard watchers open it to read the new copy, so one try
/// fails now and then.
const OPEN_TRIES: u32 = 25;
const OPEN_RETRY: std::time::Duration = std::time::Duration::from_millis(4);

/// Open the clipboard for `owner` (null: no window), trying again for a moment while another program has it open.
pub fn open_clipboard(owner: *mut c_void) -> bool {
    for attempt in 0..OPEN_TRIES {
        if unsafe { OpenClipboard(owner) } != 0 {
            return true;
        }
        if attempt + 1 < OPEN_TRIES {
            std::thread::sleep(OPEN_RETRY);
        }
    }
    false
}

/// Run `read` with the clipboard open; nothing when another app keeps it open.
fn with_clipboard<T>(read: impl FnOnce() -> Option<T>) -> Option<T> {
    unsafe {
        if !open_clipboard(std::ptr::null_mut()) {
            return None;
        }
        let got = read();
        CloseClipboard();
        got
    }
}

/// The bytes of one clipboard format, if it is there.
fn clipboard_bytes(format: u32) -> Option<Vec<u8>> {
    with_clipboard(|| unsafe {
        let memory = GetClipboardData(format);
        if memory.is_null() {
            return None;
        }
        let data = GlobalLock(memory) as *const u8;
        if data.is_null() {
            return None;
        }
        let bytes = std::slice::from_raw_parts(data, GlobalSize(memory)).to_vec();
        GlobalUnlock(memory);
        Some(bytes)
    })
}

/// Pick part of the screen with Windows' snipping overlay; the snip lands on the clipboard and goes to `path`.
pub fn capture(path: &std::path::Path) -> Result<crate::quick_ask_extras::Capture, String> {
    use crate::quick_ask_extras::Capture;
    let before = clipboard_count();
    std::process::Command::new("explorer.exe")
        .arg("ms-screenclip:")
        .spawn()
        .map_err(|e| format!("Couldn't start the snipping tool: {e}"))?;
    let started = std::time::Instant::now();
    let mut overlay = crate::quick_ask_extras::SnipOverlay::default();
    while started.elapsed() < SNIP_WAIT {
        std::thread::sleep(SNIP_POLL);
        if clipboard_count() == before {
            if overlay.closed(crate::quick_ask_extras::is_snip_program(&foreground_program())) {
                return Ok(Capture::Cancelled);
            }
            continue;
        }
        // The snip arrived; the PNG copy can follow the first change by a moment.
        std::thread::sleep(SNIP_POLL);
        return match clipboard_png() {
            Some(png) => {
                std::fs::write(path, png).map_err(|e| e.to_string())?;
                Ok(Capture::Saved)
            }
            None => Err("The snip is on the clipboard: press Ctrl+V in the box to add it.".into()),
        };
    }
    Ok(Capture::GaveUp)
}

/// The file of the program whose window is in front, or "" when Windows won't say.
pub fn foreground_program() -> String {
    unsafe {
        let window = GetForegroundWindow();
        if window.is_null() {
            return String::new();
        }
        let mut process = 0u32;
        GetWindowThreadProcessId(window, &mut process);
        let handle = OpenProcess(QUERY_LIMITED, 0, process);
        if handle.is_null() {
            return String::new();
        }
        let mut name = [0u16; 1024];
        let mut size = name.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, 0, name.as_mut_ptr(), &mut size);
        CloseHandle(handle);
        if ok == 0 {
            return String::new();
        }
        String::from_utf16_lossy(&name[..size as usize])
    }
}

/// The clipboard's change counter: it goes up with every copy.
pub fn clipboard_count() -> u64 {
    u64::from(unsafe { GetClipboardSequenceNumber() })
}

/// A copy that password managers mark as not to be kept or shown.
pub fn clipboard_private() -> bool {
    unsafe { IsClipboardFormatAvailable(named_format("ExcludeClipboardContentFromMonitorProcessing")) != 0 }
}

/// Copied text, if the clipboard holds text.
pub fn clipboard_text() -> Option<String> {
    let bytes = clipboard_bytes(UNICODE_TEXT)?;
    let wide: Vec<u16> = bytes.chunks_exact(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]])).take_while(|&c| c != 0).collect();
    String::from_utf16(&wide).ok()
}

/// A copied picture as PNG, if the app that copied it offered one (the snipping tool and browsers do).
pub fn clipboard_png() -> Option<Vec<u8>> {
    clipboard_bytes(named_format("PNG"))
}

// Selected text in the app in front (selection_windows.rs).
pub use crate::selection_windows::selected_text;

/// Nothing to allow on Windows: selected text is copied, which needs no permission.
pub fn selection_allowed() -> bool {
    true
}

pub fn ask_selection_access() {}

/// The process id of the window in front.
pub fn foreground_pid() -> Option<u32> {
    unsafe {
        let window = GetForegroundWindow();
        if window.is_null() {
            return None;
        }
        let mut process = 0u32;
        GetWindowThreadProcessId(window, &mut process);
        (process != 0).then_some(process)
    }
}
