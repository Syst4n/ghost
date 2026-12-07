//! The text selected in the app in front, read through macOS Accessibility when the Ask shortcut opens the box
//! (quick_ask.rs), so "select, press ⌥Space, ask" works without right-click › Services.
//!
//! Apps that don't tell Accessibility what is selected (web pages in Chrome, Microsoft Word...) get a ⌘C instead:
//! the clipboard is saved first and put back right after, item for item, so what you had copied stays.
//!
//! Needs Ghost Bot (the app itself, ai.groove.bot) allowed in System Settings › Privacy & Security › Accessibility;
//! without it nothing is read and the box offers to ask for it. Only the selection is read, only at that moment,
//! never from a password field, and it goes nowhere unless you send the question.

use std::ffi::{c_char, c_void, CStr};

type CFTypeRef = *const c_void;

#[repr(C)]
struct CFRange {
    location: isize,
    length: isize,
}

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> bool;
    fn AXIsProcessTrustedWithOptions(options: CFTypeRef) -> bool;
    fn AXUIElementCreateSystemWide() -> CFTypeRef;
    fn AXUIElementCreateApplication(pid: i32) -> CFTypeRef;
    fn AXUIElementCopyAttributeValue(element: CFTypeRef, attribute: CFTypeRef, value: *mut CFTypeRef) -> i32;
    fn AXUIElementSetAttributeValue(element: CFTypeRef, attribute: CFTypeRef, value: CFTypeRef) -> i32;
    fn AXUIElementSetMessagingTimeout(element: CFTypeRef, seconds: f32) -> i32;
    fn AXUIElementGetPid(element: CFTypeRef, pid: *mut i32) -> i32;
    static kAXTrustedCheckOptionPrompt: CFTypeRef;
}

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGEventCreateKeyboardEvent(source: CFTypeRef, key: u16, down: bool) -> CFTypeRef;
    fn CGEventSetFlags(event: CFTypeRef, flags: u64);
    fn CGEventPost(tap: u32, event: CFTypeRef);
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFStringCreateWithCString(alloc: CFTypeRef, text: *const c_char, encoding: u32) -> CFTypeRef;
    fn CFRelease(value: CFTypeRef);
    fn CFGetTypeID(value: CFTypeRef) -> usize;
    fn CFStringGetTypeID() -> usize;
    fn CFStringGetLength(text: CFTypeRef) -> isize;
    fn CFStringGetCharacters(text: CFTypeRef, range: CFRange, buffer: *mut u16);
    fn CFDictionaryCreate(
        alloc: CFTypeRef,
        keys: *const CFTypeRef,
        values: *const CFTypeRef,
        count: isize,
        key_callbacks: *const c_void,
        value_callbacks: *const c_void,
    ) -> CFTypeRef;
    static kCFBooleanTrue: CFTypeRef;
    static kCFTypeDictionaryKeyCallBacks: c_void;
    static kCFTypeDictionaryValueCallBacks: c_void;
}

const UTF8: u32 = 0x0800_0100;
/// An app that doesn't answer Accessibility quickly must not hold up the box.
const AX_TIMEOUT_S: f32 = 0.15;
/// The most selected text taken (a whole selected document is cut here).
pub const MAX_SELECTED: usize = 20_000;
/// The C key, ⌘, and the tap a keystroke is posted to (as if typed).
const KEY_C: u16 = 8;
const FLAG_COMMAND: u64 = 0x0010_0000;
const HID_TAP: u32 = 0;
/// How long a ⌘C may take to reach the clipboard, and how often to look.
const COPY_WAIT: std::time::Duration = std::time::Duration::from_millis(300);
const COPY_POLL: std::time::Duration = std::time::Duration::from_millis(10);

/// A CoreFoundation object released when dropped.
struct Owned(CFTypeRef);

impl Drop for Owned {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { CFRelease(self.0) };
        }
    }
}

fn cf_string(text: &CStr) -> Owned {
    Owned(unsafe { CFStringCreateWithCString(std::ptr::null(), text.as_ptr(), UTF8) })
}

fn attribute(element: CFTypeRef, name: &CStr) -> Option<Owned> {
    let name = cf_string(name);
    let mut value: CFTypeRef = std::ptr::null();
    let error = unsafe { AXUIElementCopyAttributeValue(element, name.0, &mut value) };
    (error == 0 && !value.is_null()).then_some(Owned(value))
}

fn rust_string(value: &Owned) -> Option<String> {
    if unsafe { CFGetTypeID(value.0) != CFStringGetTypeID() } {
        return None;
    }
    let length = unsafe { CFStringGetLength(value.0) };
    let mut units = vec![0u16; usize::try_from(length).ok()?];
    unsafe { CFStringGetCharacters(value.0, CFRange { location: 0, length }, units.as_mut_ptr()) };
    Some(String::from_utf16_lossy(&units))
}

/// Ghost Bot may use Accessibility.
pub fn selection_allowed() -> bool {
    unsafe { AXIsProcessTrusted() }
}

/// Ask macOS to let Ghost Bot use Accessibility (it shows its own prompt, which opens System Settings).
pub fn ask_selection_access() {
    unsafe {
        let keys = [kAXTrustedCheckOptionPrompt];
        let values = [kCFBooleanTrue];
        let options = Owned(CFDictionaryCreate(
            std::ptr::null(),
            keys.as_ptr(),
            values.as_ptr(),
            1,
            &kCFTypeDictionaryKeyCallBacks,
            &kCFTypeDictionaryValueCallBacks,
        ));
        AXIsProcessTrustedWithOptions(options.0);
    }
}

/// Apps whose ⌘C copies something even with nothing selected (code editors copy the whole line): when they say
/// nothing is selected, they are believed rather than asked to copy.
const COPIES_WITHOUT_SELECTION: [&str; 5] =
    ["com.microsoft.VSCode", "com.todesktop.", "com.google.antigravity", "com.jetbrains.", "dev.zed.Zed"];
/// Text fields report their selection reliably: an empty one there means nothing is selected.
const TRUSTED_ROLES: [&str; 4] = ["AXTextArea", "AXTextField", "AXSearchField", "AXComboBox"];
/// The last tries, one line each (which app, how it went, how many characters; never the text), for when it
/// doesn't work: ~/Library/Logs/Ghost Bot selection.log.
const LOG_NAME: &str = "Library/Logs/Ghost Bot selection.log";
const LOG_KEEP: usize = 40;

/// The text selected in the app in front, if any (and if Ghost Bot may read it).
pub fn selected_text() -> Option<String> {
    let started = std::time::Instant::now();
    let (app, how, text) = read_selection();
    let size = text.as_ref().map_or(0, |t| t.chars().count());
    note(&format!("{app} | {how} | {size} characters | {} ms", started.elapsed().as_millis()));
    text
}

/// What was selected, the front app's bundle id, and how the reading went (for the log).
fn read_selection() -> (String, &'static str, Option<String>) {
    if !selection_allowed() {
        return (String::new(), "Accessibility not allowed for Ghost Bot", None);
    }
    // The app in front, from AppKit: Chromium apps (Chrome, Claude, Slack...) often don't answer the system-wide
    // "focused application" question, so it is only the fallback.
    let pid = match front_pid() {
        Some(pid) => pid,
        None => {
            let system = Owned(unsafe { AXUIElementCreateSystemWide() });
            unsafe { AXUIElementSetMessagingTimeout(system.0, AX_TIMEOUT_S) };
            let Some(app) = attribute(system.0, c"AXFocusedApplication") else {
                return (String::new(), "no app in front", None);
            };
            let mut pid = 0;
            unsafe { AXUIElementGetPid(app.0, &mut pid) };
            pid
        }
    };
    let app = Owned(unsafe { AXUIElementCreateApplication(pid) });
    let bundle = bundle_id(pid);
    if pid as u32 == std::process::id() {
        return (bundle, "Ghost Bot itself is in front", None);
    }
    unsafe { AXUIElementSetMessagingTimeout(app.0, AX_TIMEOUT_S) };
    // Electron apps (Slack, VS Code, Discord...) only describe their text once asked to; others ignore this.
    let manual = cf_string(c"AXManualAccessibility");
    unsafe { AXUIElementSetAttributeValue(app.0, manual.0, kCFBooleanTrue) };
    let Some(focused) = attribute(app.0, c"AXFocusedUIElement") else {
        return (bundle, "no focused element: copied", copied_selection());
    };
    let secure = attribute(focused.0, c"AXSubrole").and_then(|role| rust_string(&role));
    if secure.as_deref() == Some("AXSecureTextField") {
        return (bundle, "password field: skipped", None);
    }
    let role = attribute(focused.0, c"AXRole").and_then(|role| rust_string(&role)).unwrap_or_default();
    match attribute(focused.0, c"AXSelectedText").and_then(|text| rust_string(&text)).and_then(|t| usable(&t)) {
        Some(text) => (bundle, "read through Accessibility", Some(text)),
        // A text field's empty answer is true (no copy, so the box opens at once); so is a code editor's (its ⌘C
        // would copy the whole line).
        None if TRUSTED_ROLES.contains(&role.as_str()) || copies_without_selection(&bundle) => {
            (bundle, "nothing selected", None)
        }
        // Chrome pages say "nothing" even with a selection, Word says nothing at all: ask the app to copy.
        None => (bundle, "copied", copied_selection()),
    }
}

/// Whether ⌘C in this app copies something even with nothing selected.
pub fn copies_without_selection(bundle: &str) -> bool {
    COPIES_WITHOUT_SELECTION.iter().any(|known| bundle.starts_with(known))
}

/// The process id of the app in front (the one with the menu bar), if AppKit knows it.
fn front_pid() -> Option<i32> {
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};
    objc2::rc::autoreleasepool(|_| {
        let class = AnyClass::get(c"NSWorkspace")?;
        let workspace: *mut AnyObject = unsafe { msg_send![class, sharedWorkspace] };
        if workspace.is_null() {
            return None;
        }
        let app: *mut AnyObject = unsafe { msg_send![workspace, frontmostApplication] };
        if app.is_null() {
            return None;
        }
        let pid: i32 = unsafe { msg_send![app, processIdentifier] };
        (pid > 0).then_some(pid)
    })
}

/// The bundle id of the app with this process id ("" if unknown).
fn bundle_id(pid: i32) -> String {
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};
    objc2::rc::autoreleasepool(|_| {
        let Some(class) = AnyClass::get(c"NSRunningApplication") else { return String::new() };
        let app: *mut AnyObject = unsafe { msg_send![class, runningApplicationWithProcessIdentifier: pid] };
        if app.is_null() {
            return String::new();
        }
        let id: *mut AnyObject = unsafe { msg_send![app, bundleIdentifier] };
        if id.is_null() {
            return String::new();
        }
        let text: *const c_char = unsafe { msg_send![id, UTF8String] };
        if text.is_null() {
            return String::new();
        }
        unsafe { CStr::from_ptr(text) }.to_string_lossy().into_owned()
    })
}

/// Add a line to the selection log, keeping the last LOG_KEEP.
fn note(line: &str) {
    let Some(home) = std::env::var_os("HOME") else { return };
    let path = std::path::Path::new(&home).join(LOG_NAME);
    let old = std::fs::read_to_string(&path).unwrap_or_default();
    let mut lines: Vec<String> = old.lines().map(str::to_owned).collect();
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    lines.push(format!("{now} | {line}"));
    let keep = lines.len().saturating_sub(LOG_KEEP);
    let _ = std::fs::write(&path, lines[keep..].join("\n") + "\n");
}

/// Press ⌘C in the app in front and read what it copied, then put the clipboard back as it was. Nothing when the
/// app copies nothing (no selection) within COPY_WAIT.
fn copied_selection() -> Option<String> {
    use crate::quick_ask::platform::{clipboard_count, clipboard_restore, clipboard_snapshot, clipboard_text};
    let before = clipboard_count();
    let saved = clipboard_snapshot();
    unsafe {
        for down in [true, false] {
            let key = Owned(CGEventCreateKeyboardEvent(std::ptr::null(), KEY_C, down));
            if key.0.is_null() {
                return None;
            }
            // Only ⌘: the Ask shortcut's own keys (⌥, Space) may still be held.
            CGEventSetFlags(key.0, FLAG_COMMAND);
            CGEventPost(HID_TAP, key.0);
        }
    }
    let started = std::time::Instant::now();
    while clipboard_count() == before && started.elapsed() < COPY_WAIT {
        std::thread::sleep(COPY_POLL);
    }
    if clipboard_count() == before {
        return None;
    }
    let text = clipboard_text();
    clipboard_restore(&saved);
    crate::quick_ask_extras::own_clipboard_changes(clipboard_count());
    text.as_deref().and_then(usable)
}

/// Selected text as the box takes it: blank is nothing, and a very long selection is cut.
pub fn usable(text: &str) -> Option<String> {
    let text = text.trim();
    (!text.is_empty()).then(|| text.chars().take(MAX_SELECTED).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_editors_are_believed_when_nothing_is_selected() {
        assert!(copies_without_selection("com.microsoft.VSCode"));
        assert!(copies_without_selection("com.todesktop.230313mzl4w4u92"));
        assert!(copies_without_selection("com.jetbrains.pycharm"));
        assert!(!copies_without_selection("com.google.Chrome"));
        assert!(!copies_without_selection("com.microsoft.Word"));
        assert!(!copies_without_selection(""));
    }

    #[test]
    fn blank_selections_are_nothing_and_long_ones_are_cut() {
        assert_eq!(usable("  \n "), None);
        assert_eq!(usable("  hello world \n").as_deref(), Some("hello world"));
        assert_eq!(usable(&"é".repeat(MAX_SELECTED + 10)).map(|t| t.chars().count()), Some(MAX_SELECTED));
    }
}
