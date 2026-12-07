//! Ask from anywhere (Mac): a keyboard shortcut that works in every app opens a small floating box over whatever
//! is in front. Pick a bot, type, press Return: the message goes to the main window, which sends it like a reply
//! typed into a notification (lib.rs `deliver_reply`), and the bot's answer comes back as a notification.
//!
//! The box is a second window (label `quick`) that loads the same page; the page draws only the box there
//! (QuickAsk.tsx). It hides when it loses focus, like Spotlight. The shortcut is kept in the app's config folder
//! (`quick-ask.json`) and can be changed or turned off in Settings > This Mac.

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub const WINDOW: &str = "quick";
pub const DEFAULT_SHORTCUT: &str = "Alt+Space";
const WIDTH: f64 = 640.0;
const HEIGHT: f64 = 196.0;
const MAX_TEXT: usize = 20_000;
/// macOS can report the box as unfocused while it is still coming forward: a focus loss this soon is ignored.
const OPENING_GRACE: Duration = Duration::from_millis(600);

static OPENED_AT: Mutex<Option<Instant>> = Mutex::new(None);

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuickAskSettings {
    pub shortcut: String,
    pub enabled: bool,
}

impl Default for QuickAskSettings {
    fn default() -> Self {
        Self { shortcut: DEFAULT_SHORTCUT.into(), enabled: true }
    }
}

/// Text sent from another app (Services > Ask Ghost Bot) for the box, until its page asks for it: a box opened
/// for the first time is still loading its page when the text arrives.
static WAITING_TEXT: Mutex<String> = Mutex::new(String::new());

/// The bot the last question went to: the box offers it first next time.
static LAST_BOT: Mutex<Option<String>> = Mutex::new(None);

fn settings_file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join("quick-ask.json"))
}

/// Saved settings, or the defaults when there are none or the file is unreadable.
pub fn parse_settings(raw: Option<&str>) -> QuickAskSettings {
    raw.and_then(|text| serde_json::from_str::<QuickAskSettings>(text).ok())
        .filter(|s| s.shortcut.parse::<Shortcut>().is_ok())
        .unwrap_or_default()
}

fn load_settings(app: &AppHandle) -> QuickAskSettings {
    let raw = settings_file(app).and_then(|path| std::fs::read_to_string(path).ok());
    parse_settings(raw.as_deref())
}

fn save_settings(app: &AppHandle, settings: &QuickAskSettings) -> Result<(), String> {
    let path = settings_file(app).ok_or("no config folder for Ghost Bot")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    std::fs::write(path, text).map_err(|e| e.to_string())
}

/// A shortcut as typed in Settings ("Option+Space", "Cmd+Shift+G"), in the form the shortcut plugin reads.
pub fn normalize_shortcut(text: &str) -> Result<String, String> {
    let parts: Vec<String> = text
        .split('+')
        .map(|part| part.trim())
        .filter(|part| !part.is_empty())
        .map(|part| match part.to_ascii_lowercase().as_str() {
            "option" | "opt" | "⌥" => "Alt".to_string(),
            "command" | "cmd" | "⌘" => "Super".to_string(),
            "control" | "ctrl" | "⌃" => "Control".to_string(),
            "shift" | "⇧" => "Shift".to_string(),
            _ => part.to_string(),
        })
        .collect();
    let has_modifier = parts.iter().any(|p| matches!(p.as_str(), "Alt" | "Super" | "Control" | "Shift"));
    if parts.len() < 2 || !has_modifier {
        return Err("Use at least one of Option, Command, Control or Shift with a key, for example Option+Space.".into());
    }
    let joined = parts.join("+");
    joined.parse::<Shortcut>().map_err(|_| format!("Ghost Bot can't use \"{text}\" as a shortcut."))?;
    Ok(joined)
}

fn register(app: &AppHandle, settings: &QuickAskSettings) -> Result<(), String> {
    let shortcuts = app.global_shortcut();
    shortcuts.unregister_all().map_err(|e| e.to_string())?;
    if !settings.enabled {
        return Ok(());
    }
    let shortcut: Shortcut = settings.shortcut.parse().map_err(|_| "unreadable shortcut".to_string())?;
    shortcuts
        .register(shortcut)
        .map_err(|_| format!("{} is already used by another app. Pick another shortcut.", settings.shortcut))
}

/// Set up the shortcut plugin and the saved shortcut. A shortcut another app holds is only logged.
pub fn install(app: &AppHandle) -> tauri::Result<()> {
    app.plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, _shortcut, event| {
                if event.state() == ShortcutState::Pressed {
                    toggle(app);
                }
            })
            .build(),
    )?;
    if let Err(why) = register(app, &load_settings(app)) {
        eprintln!("Ask from anywhere: {why}");
    }
    Ok(())
}

fn window(app: &AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    if let Some(window) = app.get_webview_window(WINDOW) {
        return Ok(window);
    }
    WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html".into()))
        .title("Ask Ghost Bot")
        .inner_size(WIDTH, HEIGHT)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(true)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .visible(false)
        .center()
        .build()
        .inspect(make_panel)
}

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
fn make_panel(window: &tauri::WebviewWindow) {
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
}

/// Bring the box in front of everything on this Space and give it the keyboard.
fn bring_forward(window: &tauri::WebviewWindow) {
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

/// Show the box (with text another app sent, if any) over whatever is in front.
pub fn open(app: &AppHandle, text: &str) {
    let Ok(window) = window(app) else { return };
    if let Ok(mut at) = OPENED_AT.lock() {
        *at = Some(Instant::now());
    }
    let _ = window.center();
    let _ = window.show();
    bring_forward(&window);
    if let Ok(mut waiting) = WAITING_TEXT.lock() {
        *waiting = text.chars().take(MAX_TEXT).collect();
    }
    let _ = window.emit_to(WINDOW, "quick-ask-open", ());
}

/// The shortcut: open the box, or put it away when it is already in front.
fn toggle(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        if window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false) {
            let _ = window.hide();
            return;
        }
    }
    open(app, "");
}

/// The box lost focus (you clicked elsewhere): put it away, unless it is still opening.
pub fn lost_focus(app: &AppHandle) {
    let opening = OPENED_AT.lock().ok().and_then(|at| *at).is_some_and(|at| at.elapsed() < OPENING_GRACE);
    if !opening {
        hide(app);
    }
}

pub fn hide(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.hide();
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickAskBots {
    bots: Vec<crate::mac_shell::BotName>,
    last: Option<String>,
    text: String,
}

/// The bots the box can ask (as the main window last listed them), the one asked last, and text sent to it.
#[tauri::command]
pub fn quick_ask_bots() -> QuickAskBots {
    QuickAskBots {
        bots: crate::mac_shell::bot_names(),
        last: LAST_BOT.lock().ok().and_then(|last| last.clone()),
        text: WAITING_TEXT.lock().map(|mut waiting| std::mem::take(&mut *waiting)).unwrap_or_default(),
    }
}

/// Send the question through the main window; `open_chat` also brings that bot's chat forward.
#[tauri::command]
pub fn quick_ask_send(app: AppHandle, profile: String, text: String, open_chat: bool) -> Result<(), String> {
    let text = text.trim().chars().take(MAX_TEXT).collect::<String>();
    if text.is_empty() {
        return Err("Type a question first.".into());
    }
    if !crate::mac_shell::bot_names().iter().any(|bot| bot.profile == profile) {
        return Err("That bot isn't in Ghost Bot any more.".into());
    }
    if let Ok(mut last) = LAST_BOT.lock() {
        *last = Some(profile.clone());
    }
    hide(&app);
    crate::deliver_reply(&app, crate::NotificationReply { profile: profile.clone(), text });
    if open_chat {
        crate::show_main(&app);
        let _ = app.emit("groove-open", profile);
    }
    Ok(())
}

#[tauri::command]
pub fn quick_ask_hide(app: AppHandle) {
    hide(&app);
}

#[tauri::command]
pub fn quick_ask_settings(app: AppHandle) -> QuickAskSettings {
    load_settings(&app)
}

/// From Settings: a new shortcut and whether it is on. Kept only if macOS lets Ghost Bot have it.
#[tauri::command]
pub fn set_quick_ask_settings(app: AppHandle, shortcut: String, enabled: bool) -> Result<QuickAskSettings, String> {
    let next = QuickAskSettings { shortcut: normalize_shortcut(&shortcut)?, enabled };
    let before = load_settings(&app);
    if let Err(why) = register(&app, &next) {
        let _ = register(&app, &before);
        return Err(why);
    }
    save_settings(&app, &next)?;
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mac_words_become_shortcut_names() {
        assert_eq!(normalize_shortcut("Option+Space").unwrap(), "Alt+Space");
        assert_eq!(normalize_shortcut("cmd + shift + g").unwrap(), "Super+Shift+g");
        assert_eq!(normalize_shortcut("⌃+⌥+K").unwrap(), "Control+Alt+K");
    }

    #[test]
    fn a_shortcut_needs_a_modifier_and_a_key() {
        assert!(normalize_shortcut("Space").is_err());
        assert!(normalize_shortcut("Option").is_err());
        assert!(normalize_shortcut("").is_err());
        assert!(normalize_shortcut("Option+NotAKey").is_err());
    }

    #[test]
    fn settings_fall_back_to_defaults() {
        assert_eq!(parse_settings(None), QuickAskSettings::default());
        assert_eq!(parse_settings(Some("not json")), QuickAskSettings::default());
        assert_eq!(parse_settings(Some(r#"{"shortcut":"Bogus+++","enabled":true}"#)), QuickAskSettings::default());
        let saved = parse_settings(Some(r#"{"shortcut":"Super+Shift+G","enabled":false}"#));
        assert_eq!(saved, QuickAskSettings { shortcut: "Super+Shift+G".into(), enabled: false });
    }

    #[test]
    fn default_shortcut_is_valid() {
        assert!(DEFAULT_SHORTCUT.parse::<Shortcut>().is_ok());
    }
}
