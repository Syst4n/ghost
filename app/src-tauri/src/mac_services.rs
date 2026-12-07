//! The Mac Services menu (right-click > Services, or an app's menu > Services):
//!   Ask Ghost Bot       selected text opens the Ask box (quick_ask.rs) with that text in it
//!   Send to Ghost Bot   files chosen in Finder go to the open bot's message box (mac_files.rs)
//!
//! Info.plist's NSServices lists both; macOS calls the provider object below with the selection on a pasteboard.

use std::ffi::{c_char, CStr};
use std::sync::OnceLock;

use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, NSObject, NSObjectProtocol};
use objc2::{define_class, msg_send, ClassType};
use tauri::AppHandle;

static APP: OnceLock<AppHandle> = OnceLock::new();

const TEXT_TYPE: &CStr = c"public.utf8-plain-text";
const FILE_URL_TYPE: &CStr = c"public.file-url";

#[link(name = "AppKit", kind = "framework")]
extern "C" {
    fn NSUpdateDynamicServices();
}

unsafe fn ns_string(text: &CStr) -> *mut AnyObject {
    let Some(class) = AnyClass::get(c"NSString") else { return std::ptr::null_mut() };
    msg_send![class, stringWithUTF8String: text.as_ptr()]
}

unsafe fn rust_string(value: *mut AnyObject) -> Option<String> {
    if value.is_null() {
        return None;
    }
    let utf8: *const c_char = msg_send![value, UTF8String];
    (!utf8.is_null()).then(|| CStr::from_ptr(utf8).to_string_lossy().into_owned())
}

/// The selected text on a Services pasteboard.
unsafe fn pasteboard_text(pboard: *mut AnyObject) -> Option<String> {
    let kind = ns_string(TEXT_TYPE);
    let value: *mut AnyObject = msg_send![pboard, stringForType: kind];
    rust_string(value).filter(|text| !text.trim().is_empty())
}

/// The files on a Services pasteboard (one `file://` link per item).
unsafe fn pasteboard_files(pboard: *mut AnyObject) -> Vec<tauri::Url> {
    let items: *mut AnyObject = msg_send![pboard, pasteboardItems];
    if items.is_null() {
        return Vec::new();
    }
    let count: usize = msg_send![items, count];
    let kind = ns_string(FILE_URL_TYPE);
    (0..count)
        .filter_map(|i| {
            let item: *mut AnyObject = msg_send![items, objectAtIndex: i];
            let link: *mut AnyObject = msg_send![item, stringForType: kind];
            rust_string(link).and_then(|link| tauri::Url::parse(&link).ok())
        })
        .collect()
}

define_class!(
    // SAFETY: NSObject has no subclassing requirements and this class has no Drop.
    #[unsafe(super(NSObject))]
    #[name = "GhostBotServices"]
    struct ServiceProvider;

    impl ServiceProvider {
        #[unsafe(method(askGhostBot:userData:error:))]
        fn ask(&self, pboard: *mut AnyObject, _user_data: *mut AnyObject, _error: *mut *mut AnyObject) {
            let (Some(app), Some(text)) = (APP.get(), unsafe { pasteboard_text(pboard) }) else { return };
            crate::quick_ask::open(app, &text);
        }

        #[unsafe(method(sendFilesToGhostBot:userData:error:))]
        fn send_files(&self, pboard: *mut AnyObject, _user_data: *mut AnyObject, _error: *mut *mut AnyObject) {
            let Some(app) = APP.get() else { return };
            let urls = unsafe { pasteboard_files(pboard) };
            crate::mac_files::hand_over(app, &crate::mac_files::file_paths(&urls));
        }
    }

    unsafe impl NSObjectProtocol for ServiceProvider {}
);

/// Register the provider with the app (main thread, at start-up) and ask macOS to refresh the Services menu.
pub fn install(app: &AppHandle) {
    if APP.set(app.clone()).is_err() {
        return;
    }
    unsafe {
        let provider: Retained<ServiceProvider> = msg_send![ServiceProvider::class(), new];
        let Some(app_class) = AnyClass::get(c"NSApplication") else { return };
        let ns_app: *mut AnyObject = msg_send![app_class, sharedApplication];
        let _: () = msg_send![ns_app, setServicesProvider: &*provider];
        // NSApplication keeps only a weak reference: the provider lives as long as the app.
        std::mem::forget(provider);
        NSUpdateDynamicServices();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::CString;

    #[test]
    fn strings_cross_to_objective_c_and_back() {
        let text = CString::new("Hello, Ghost Bot ✓").unwrap();
        unsafe { assert_eq!(rust_string(ns_string(&text)).as_deref(), Some("Hello, Ghost Bot ✓")) };
        unsafe { assert_eq!(rust_string(std::ptr::null_mut()), None) };
    }
}
