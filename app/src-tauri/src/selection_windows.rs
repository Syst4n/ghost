//! The text selected in the app in front, on Windows, when the Ask shortcut opens the box (quick_ask.rs): the
//! Windows twin of selection_mac.rs.
//!
//! Windows apps don't report their selection in one common way, so the box asks the app to copy it: the clipboard
//! is saved first (every format), Ctrl+C is sent, the copied text is read, and the clipboard is put back as it was.
//! Not in terminals (Ctrl+C with nothing selected stops the running program there) or code editors (it copies
//! the whole line): see quick_ask_extras::copy_is_risky. Nothing needs to be allowed first.
//!
//! What the app copied may still show in Windows' clipboard history (Win+V): that list is Windows' own.
//!
//! Why it used to work only every other time (8 Dec 2026): putting the clipboard back makes Ghost Bot's hidden
//! window its owner, and the next app that copies must first tell that owner (Windows sends WM_DESTROYCLIPBOARD
//! and waits for the answer). The window lived on the app's main thread, which is the thread that waits here for
//! the copy, so the browser's Ctrl+C stalled until the wait ran out: no quote, and the selection was left on the
//! clipboard. The owner now has a thread of its own that always answers, opening the clipboard is tried again
//! while a clipboard watcher (Win+V history) has it open, and the copied text is read again until it is there.

use std::ffi::c_void;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use crate::quick_ask::platform::{clipboard_count, clipboard_text, foreground_pid, foreground_program, open_clipboard};

#[link(name = "user32")]
extern "system" {
    fn CloseClipboard() -> i32;
    fn EmptyClipboard() -> i32;
    fn EnumClipboardFormats(format: u32) -> u32;
    fn GetClipboardData(format: u32) -> *mut c_void;
    fn SetClipboardData(format: u32, memory: *mut c_void) -> *mut c_void;
    fn RegisterClipboardFormatW(name: *const u16) -> u32;
    fn SendInput(count: u32, inputs: *const Input, size: i32) -> u32;
    fn GetAsyncKeyState(key: i32) -> i16;
    fn CreateWindowExW(
        ex_style: u32,
        class: *const u16,
        title: *const u16,
        style: u32,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        parent: *mut c_void,
        menu: *mut c_void,
        instance: *mut c_void,
        param: *mut c_void,
    ) -> *mut c_void;
    fn GetMessageW(message: *mut c_void, window: *mut c_void, first: u32, last: u32) -> i32;
    fn TranslateMessage(message: *const c_void) -> i32;
    fn DispatchMessageW(message: *const c_void) -> isize;
}

#[link(name = "kernel32")]
extern "system" {
    fn GlobalAlloc(flags: u32, size: usize) -> *mut c_void;
    fn GlobalFree(memory: *mut c_void) -> *mut c_void;
    fn GlobalLock(memory: *mut c_void) -> *mut c_void;
    fn GlobalUnlock(memory: *mut c_void) -> i32;
    fn GlobalSize(memory: *mut c_void) -> usize;
}

/// A keyboard INPUT for SendInput (the union is as large as MOUSEINPUT, hence the padding).
#[repr(C)]
struct Input {
    kind: u32,
    key: KeyInput,
    _union_rest: [u8; 8],
}

#[repr(C)]
struct KeyInput {
    vk: u16,
    scan: u16,
    flags: u32,
    time: u32,
    extra: usize,
}

// SendInput ignores the whole call when the size is wrong: INPUT is 40 bytes on 64-bit Windows.
#[cfg(target_pointer_width = "64")]
const _: () = assert!(std::mem::size_of::<Input>() == 40);

const INPUT_KEYBOARD: u32 = 1;
const KEY_UP: u32 = 0x0002;
const VK_CONTROL: u16 = 0x11;
const VK_MENU: u16 = 0x12;
const VK_C: u16 = 0x43;
/// An unassigned key: pressed before letting go of Alt so the app doesn't open its menu bar.
const VK_UNASSIGNED: u16 = 0xE8;
const GMEM_MOVEABLE: u32 = 0x0002;
/// HWND_MESSAGE: a window that is never shown, only there to own the clipboard while it is put back.
const MESSAGE_ONLY: isize = -3;
/// How long a Ctrl+C may take to reach the clipboard, and how often to look. With nothing selected the app copies
/// nothing, so this is also how long the box waits before it opens then.
const COPY_WAIT: Duration = Duration::from_millis(400);
const COPY_POLL: Duration = Duration::from_millis(10);
/// After the clipboard changed: how long the copied text may take to be readable (the app that copied, or a
/// clipboard watcher, can still have the clipboard open).
const READ_WAIT: Duration = Duration::from_millis(250);

/// Clipboard formats held as GDI or other handles rather than memory: they can't be copied as bytes (CF_BITMAP is
/// made again by Windows from CF_DIB, which is kept).
fn is_handle_format(format: u32) -> bool {
    matches!(format, 2 | 3 | 9 | 14 | 0x80 | 0x82 | 0x83 | 0x8E) || (0x200..=0x3FF).contains(&format)
}

/// The text selected in the app in front, if any.
pub fn selected_text() -> Option<String> {
    if foreground_pid() == Some(std::process::id()) || crate::quick_ask_extras::copy_is_risky(&foreground_program()) {
        return None;
    }
    let before = clipboard_count();
    let saved = snapshot()?;
    press_copy();
    let started = Instant::now();
    while clipboard_count() == before && started.elapsed() < COPY_WAIT {
        std::thread::sleep(COPY_POLL);
    }
    if clipboard_count() == before {
        return None;
    }
    let changed = Instant::now();
    let mut text = clipboard_text();
    while text.is_none() && changed.elapsed() < READ_WAIT {
        std::thread::sleep(COPY_POLL);
        text = clipboard_text();
    }
    restore(&saved);
    crate::quick_ask_extras::own_clipboard_changes(clipboard_count());
    text.and_then(|text| crate::quick_ask_extras::usable_selection(&text))
}

/// Ctrl+C, as if typed. The Ask shortcut's Alt may still be held: it is let go first (after an unassigned key, so
/// the app doesn't take the lone Alt as "open the menu bar"), or the app would see Ctrl+Alt+C.
fn press_copy() {
    let key = |vk: u16, up: bool| Input {
        kind: INPUT_KEYBOARD,
        key: KeyInput { vk, scan: 0, flags: if up { KEY_UP } else { 0 }, time: 0, extra: 0 },
        _union_rest: [0; 8],
    };
    let mut keys = Vec::with_capacity(7);
    if unsafe { GetAsyncKeyState(i32::from(VK_MENU)) } < 0 {
        keys.extend([key(VK_UNASSIGNED, false), key(VK_UNASSIGNED, true), key(VK_MENU, true)]);
    }
    keys.extend([key(VK_CONTROL, false), key(VK_C, false), key(VK_C, true), key(VK_CONTROL, true)]);
    unsafe { SendInput(keys.len() as u32, keys.as_ptr(), std::mem::size_of::<Input>() as i32) };
}

/// Every format on the clipboard with its bytes; nothing when another app holds the clipboard open.
fn snapshot() -> Option<Vec<(u32, Vec<u8>)>> {
    unsafe {
        if !open_clipboard(std::ptr::null_mut()) {
            return None;
        }
        let mut saved = Vec::new();
        let mut format = EnumClipboardFormats(0);
        while format != 0 {
            if !is_handle_format(format) {
                let memory = GetClipboardData(format);
                let data = if memory.is_null() { std::ptr::null_mut() } else { GlobalLock(memory) };
                if !data.is_null() {
                    saved.push((format, std::slice::from_raw_parts(data as *const u8, GlobalSize(memory)).to_vec()));
                    GlobalUnlock(memory);
                }
            }
            format = EnumClipboardFormats(format);
        }
        CloseClipboard();
        Some(saved)
    }
}

/// Put the saved formats back. Kept out of clipboard history and cloud clipboard: they are already there.
fn restore(saved: &[(u32, Vec<u8>)]) {
    unsafe {
        if !open_clipboard(owner()) {
            return;
        }
        EmptyClipboard();
        for (format, bytes) in saved {
            put(*format, bytes);
        }
        let no: [u8; 4] = 0u32.to_le_bytes();
        put(named_format("CanIncludeInClipboardHistory"), &no);
        put(named_format("CanUploadToCloudClipboard"), &no);
        CloseClipboard();
    }
}

/// Hand `bytes` to the clipboard (open) as `format`.
unsafe fn put(format: u32, bytes: &[u8]) {
    let memory = GlobalAlloc(GMEM_MOVEABLE, bytes.len().max(1));
    if memory.is_null() {
        return;
    }
    let data = GlobalLock(memory) as *mut u8;
    if data.is_null() {
        GlobalFree(memory);
        return;
    }
    std::ptr::copy_nonoverlapping(bytes.as_ptr(), data, bytes.len());
    GlobalUnlock(memory);
    // Once set, the clipboard owns the memory; if it refused, it is still ours to free.
    if SetClipboardData(format, memory).is_null() {
        GlobalFree(memory);
    }
}

fn named_format(name: &str) -> u32 {
    let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe { RegisterClipboardFormatW(wide.as_ptr()) }
}

/// A hidden window of Ghost Bot's to own the clipboard while it is put back (with no owner, Windows refuses the
/// data after EmptyClipboard). It stays the owner until something else is copied, and the app that copies waits
/// for it to answer, so it runs on a thread of its own that does nothing but answer (see the top of this file).
fn owner() -> *mut c_void {
    static OWNER: OnceLock<usize> = OnceLock::new();
    *OWNER.get_or_init(|| {
        let (made, hwnd) = std::sync::mpsc::channel::<usize>();
        let started = std::thread::Builder::new().name("clipboard-owner".into()).spawn(move || {
            let hwnd = message_window();
            let _ = made.send(hwnd as usize);
            if hwnd.is_null() {
                return;
            }
            // MSG is 48 bytes on 64-bit Windows; this buffer is larger and suitably aligned.
            let mut message = [0usize; 8];
            unsafe {
                while GetMessageW(message.as_mut_ptr().cast(), std::ptr::null_mut(), 0, 0) > 0 {
                    TranslateMessage(message.as_ptr().cast());
                    DispatchMessageW(message.as_ptr().cast());
                }
            }
        });
        if started.is_err() {
            return 0;
        }
        hwnd.recv_timeout(Duration::from_secs(2)).unwrap_or(0)
    }) as *mut c_void
}

/// A message-only window of the system's STATIC class (its default handling answers the clipboard's messages).
fn message_window() -> *mut c_void {
    let class: Vec<u16> = "STATIC".encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        CreateWindowExW(
            0,
            class.as_ptr(),
            std::ptr::null(),
            0,
            0,
            0,
            0,
            0,
            MESSAGE_ONLY as *mut c_void,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    }
}
