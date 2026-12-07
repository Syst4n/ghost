//! The text selected in the app in front, read through macOS Accessibility when the Ask shortcut opens the box
//! (quick_ask.rs), so "select, press ⌥Space, ask" works without right-click › Services.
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
    fn AXUIElementCopyAttributeValue(element: CFTypeRef, attribute: CFTypeRef, value: *mut CFTypeRef) -> i32;
    fn AXUIElementSetAttributeValue(element: CFTypeRef, attribute: CFTypeRef, value: CFTypeRef) -> i32;
    fn AXUIElementSetMessagingTimeout(element: CFTypeRef, seconds: f32) -> i32;
    fn AXUIElementGetPid(element: CFTypeRef, pid: *mut i32) -> i32;
    static kAXTrustedCheckOptionPrompt: CFTypeRef;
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

/// The text selected in the app in front, if any (and if Ghost Bot may read it).
pub fn selected_text() -> Option<String> {
    if !selection_allowed() {
        return None;
    }
    let system = Owned(unsafe { AXUIElementCreateSystemWide() });
    unsafe { AXUIElementSetMessagingTimeout(system.0, AX_TIMEOUT_S) };
    let app = attribute(system.0, c"AXFocusedApplication")?;
    let mut pid = 0;
    unsafe { AXUIElementGetPid(app.0, &mut pid) };
    if pid as u32 == std::process::id() {
        return None;
    }
    unsafe { AXUIElementSetMessagingTimeout(app.0, AX_TIMEOUT_S) };
    // Electron apps (Slack, VS Code, Discord...) only describe their text once asked to; others ignore this.
    let manual = cf_string(c"AXManualAccessibility");
    unsafe { AXUIElementSetAttributeValue(app.0, manual.0, kCFBooleanTrue) };
    let focused = attribute(app.0, c"AXFocusedUIElement")?;
    let secure = attribute(focused.0, c"AXSubrole").and_then(|role| rust_string(&role));
    if secure.as_deref() == Some("AXSecureTextField") {
        return None;
    }
    let text = attribute(focused.0, c"AXSelectedText").and_then(|text| rust_string(&text))?;
    usable(&text)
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
    fn blank_selections_are_nothing_and_long_ones_are_cut() {
        assert_eq!(usable("  \n "), None);
        assert_eq!(usable("  hello world \n").as_deref(), Some("hello world"));
        assert_eq!(usable(&"é".repeat(MAX_SELECTED + 10)).map(|t| t.chars().count()), Some(MAX_SELECTED));
    }
}
