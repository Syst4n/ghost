//! The Quick Ask box (Mac): a keyboard shortcut that works in every app opens a small floating box over whatever
//! is in front. Pick a bot, type, press Return: the message goes to the main window, which sends it like a reply
//! typed into a notification (lib.rs `deliver_reply`), and the bot's answer comes back as a notification.
//!
//! The box is a second window (label `quick`) that loads the same page; the page draws only the box there
//! (QuickAsk.tsx). It goes away when you click elsewhere, like Spotlight, except when that click starts dragging
//! files to it from Finder. The shortcut is kept in the app's config folder
//! (`quick-ask.json`) and can be changed or turned off in Settings > This Mac.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub const WINDOW: &str = "quick";
pub const DEFAULT_SHORTCUT: &str = "Alt+Space";
const WIDTH: f64 = 680.0;
/// A slim bar: one row, growing upward with the question, the files and the bot list (quick_ask_fit).
const HEIGHT: f64 = 56.0;
const MIN_HEIGHT: f64 = 56.0;
const MAX_HEIGHT: f64 = 480.0;
/// How far down the screen the bar's bottom edge sits, as a share of the screen's height: low on the screen,
/// like Claude's quick box, a little above it.
const BOTTOM_SHARE: f64 = 0.76;
/// A pasted picture larger than this is refused.
const MAX_PASTE_BYTES: usize = 50 * 1024 * 1024;
const MAX_TEXT: usize = 20_000;
const MAX_PROFILE: usize = 200;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuickAskSettings {
    pub shortcut: String,
    pub enabled: bool,
    /// The bot the box always offers first ("" = the bot asked last). Settings saved before it existed have none.
    #[serde(default)]
    pub default_bot: String,
}

impl Default for QuickAskSettings {
    fn default() -> Self {
        Self { shortcut: DEFAULT_SHORTCUT.into(), enabled: true, default_bot: String::new() }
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
        eprintln!("Quick Ask box: {why}");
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
        // A click on the box while another app is in front works at once (removing a file, the mic, send),
        // instead of only bringing the box forward.
        .accept_first_mouse(true)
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
    // The same dark Liquid Glass as the main window's sidebar, rounded like the box (styles/quickAsk.css).
    crate::mac_shell::apply_glass(window, BOX_CORNER_RADIUS, BOX_GLASS_TINT);
}

/// The box's corner radius; styles/quickAsk.css rounds the page to match.
const BOX_CORNER_RADIUS: f64 = 18.0;
/// Clearer than the main window's glass, like Spotlight's: the blurred desktop shows through.
const BOX_GLASS_TINT: f64 = 0.18;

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
    place(app, &window);
    let _ = window.show();
    bring_forward(&window);
    if let Ok(mut waiting) = WAITING_TEXT.lock() {
        *waiting = text.chars().take(MAX_TEXT).collect();
    }
    let _ = window.emit_to(WINDOW, "quick-ask-open", ());
}

/// Put the bar low on the screen the pointer is on, centred across it, at its slim height.
fn place(app: &AppHandle, window: &tauri::WebviewWindow) {
    let _ = window.set_size(tauri::LogicalSize::new(WIDTH, HEIGHT));
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|at| app.monitor_from_point(at.x, at.y).ok().flatten())
        .or_else(|| window.current_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        let _ = window.center();
        return;
    };
    let scale = monitor.scale_factor();
    let origin = monitor.position().to_logical::<f64>(scale);
    let size = monitor.size().to_logical::<f64>(scale);
    let (x, y) = bar_origin((origin.x, origin.y), (size.width, size.height));
    let _ = window.set_position(tauri::LogicalPosition::new(x, y));
}

/// Where the slim bar's top-left corner goes on a screen at `origin` of `size` (logical points).
pub fn bar_origin(origin: (f64, f64), size: (f64, f64)) -> (f64, f64) {
    (origin.0 + ((size.0 - WIDTH) / 2.0).max(0.0), origin.1 + size.1 * BOTTOM_SHARE - HEIGHT)
}

/// The height the page asked for, kept between a slim bar and a tall box.
pub fn fit_height(wanted: f64) -> f64 {
    if wanted.is_finite() { wanted.clamp(MIN_HEIGHT, MAX_HEIGHT) } else { HEIGHT }
}

/// The page grew or shrank (a longer question, files, the bot list): resize the window to it, growing upward
/// from a fixed bottom edge.
#[tauri::command]
pub fn quick_ask_fit(app: AppHandle, height: f64) {
    let Some(window) = app.get_webview_window(WINDOW) else { return };
    let (Ok(top), Ok(size), Ok(scale)) = (window.outer_position(), window.outer_size(), window.scale_factor()) else { return };
    let new_height = fit_height(height);
    let bottom = top.y + size.height as i32;
    let _ = window.set_size(tauri::LogicalSize::new(WIDTH, new_height));
    let new_top = bottom - (new_height * scale).round() as i32;
    let _ = window.set_position(tauri::PhysicalPosition::new(top.x, new_top));
}

/// The shortcut: open the box, or put it away when it is already in front.
fn toggle(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        if window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false) {
            hide(app);
            return;
        }
    }
    open(app, "");
}

/// Files were dragged over the box since it last lost focus: the click elsewhere was the start of that drag.
static DRAGGED_IN: AtomicBool = AtomicBool::new(false);
/// Counts focus losses, so a wait for an older one stops when a newer one starts.
static FOCUS_LOSSES: AtomicU64 = AtomicU64::new(0);
/// How often, and for how long at most, a focus loss waits for the mouse button to come up.
const MOUSE_POLL: Duration = Duration::from_millis(40);
const MOUSE_WAIT_LIMIT: Duration = Duration::from_secs(60);
/// After the button comes up: time for a drop on the box to be reported before the box is put away.
const DROP_SETTLE: Duration = Duration::from_millis(300);

/// The box lost focus. A plain click elsewhere puts it away once the button comes up; a drag that brings files
/// to the box keeps it (the drop then gives it the keyboard back, so the next click elsewhere closes it).
pub fn lost_focus(app: &AppHandle) {
    DRAGGED_IN.store(false, Ordering::SeqCst);
    let this = FOCUS_LOSSES.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    std::thread::spawn(move || {
        let started = std::time::Instant::now();
        while mouse_down() && started.elapsed() < MOUSE_WAIT_LIMIT {
            std::thread::sleep(MOUSE_POLL);
        }
        // The drop's own events arrive just after the button comes up.
        std::thread::sleep(DROP_SETTLE);
        if FOCUS_LOSSES.load(Ordering::SeqCst) != this || DRAGGED_IN.load(Ordering::SeqCst) {
            return;
        }
        let focused = app.get_webview_window(WINDOW).and_then(|w| w.is_focused().ok()).unwrap_or(false);
        if !focused {
            hide(&app);
        }
    });
}

/// Whether a mouse button is held anywhere on the Mac right now.
fn mouse_down() -> bool {
    use objc2::msg_send;
    use objc2::runtime::AnyClass;
    let Some(event) = AnyClass::get(c"NSEvent") else { return false };
    let buttons: usize = unsafe { msg_send![event, pressedMouseButtons] };
    buttons != 0
}

/// Files dragged over or dropped on the box: keep it up, and after a drop give it the keyboard back.
pub fn dragged(app: &AppHandle, drag: &tauri::DragDropEvent) {
    match drag {
        tauri::DragDropEvent::Enter { .. } | tauri::DragDropEvent::Over { .. } => DRAGGED_IN.store(true, Ordering::SeqCst),
        tauri::DragDropEvent::Drop { .. } => {
            DRAGGED_IN.store(true, Ordering::SeqCst);
            if let Some(window) = app.get_webview_window(WINDOW) {
                bring_forward(&window);
            }
        }
        _ => {}
    }
}

/// Put the box away. Its page stops a recording then, so the microphone is never on unseen.
pub fn hide(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.hide();
        let _ = window.emit_to(WINDOW, "quick-ask-hidden", ());
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickAskBots {
    bots: Vec<crate::mac_shell::BotName>,
    last: Option<String>,
    text: String,
}

/// The bot the box offers: the default bot from Settings while it still exists, else the one asked last.
pub fn offered_bot(default_bot: &str, last: Option<String>, bots: &[crate::mac_shell::BotName]) -> Option<String> {
    if !default_bot.is_empty() && bots.iter().any(|bot| bot.profile == default_bot) {
        return Some(default_bot.to_string());
    }
    last
}

/// The bots the box can ask (as the main window last listed them), the one to offer, and text sent to it.
#[tauri::command]
pub fn quick_ask_bots(app: AppHandle) -> QuickAskBots {
    let bots = crate::mac_shell::bot_names();
    let last = offered_bot(&load_settings(&app).default_bot, LAST_BOT.lock().ok().and_then(|last| last.clone()), &bots);
    QuickAskBots {
        bots,
        last,
        text: WAITING_TEXT.lock().map(|mut waiting| std::mem::take(&mut *waiting)).unwrap_or_default(),
    }
}

/// A question from the box for the main window to send: its words and the files dropped or pasted with it.
#[derive(Serialize, Clone)]
struct BoxMessage {
    profile: String,
    text: String,
    files: Vec<crate::mac_files::HandedFile>,
}

/// Send the question (and its files) through the main window; `open_chat` also brings that bot's chat forward.
#[tauri::command]
pub fn quick_ask_send(app: AppHandle, profile: String, text: String, files: Vec<String>, open_chat: bool) -> Result<(), String> {
    let text = text.trim().chars().take(MAX_TEXT).collect::<String>();
    let paths: Vec<PathBuf> = files.iter().map(PathBuf::from).collect();
    let files = crate::mac_files::usable(&paths);
    if text.is_empty() && files.is_empty() {
        return Err("Type a question or add a file first.".into());
    }
    if files.len() < paths.len() {
        return Err("A file you added is gone or is a folder. Remove it and try again.".into());
    }
    if !crate::mac_shell::bot_names().iter().any(|bot| bot.profile == profile) {
        return Err("That bot isn't in Ghost Bot any more.".into());
    }
    if let Ok(mut last) = LAST_BOT.lock() {
        *last = Some(profile.clone());
    }
    hide(&app);
    if files.is_empty() {
        crate::deliver_reply(&app, crate::NotificationReply { profile: profile.clone(), text });
    } else {
        let files = crate::mac_files::note_new(files);
        let _ = app.emit("groove-box-message", BoxMessage { profile: profile.clone(), text, files });
    }
    if open_chat {
        crate::show_main(&app);
        let _ = app.emit("groove-open", profile);
    }
    Ok(())
}

/// A picture pasted into the box (⌘V a screenshot): saved to the app's cache so it can be sent like a dropped file.
/// The request body is the picture's bytes; the `x-name` header its file name.
#[tauri::command]
pub fn quick_ask_paste(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("no picture".into()) };
    if bytes.is_empty() || bytes.len() > MAX_PASTE_BYTES {
        return Err("That picture is empty or larger than 50 MB.".into());
    }
    let wanted = request.headers().get("x-name").and_then(|v| v.to_str().ok()).unwrap_or("pasted.png");
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("pasted");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let path = dir.join(format!("{stamp}-{}", safe_file_name(wanted)));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// A file name with nothing that could leave the folder or confuse Finder.
pub fn safe_file_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ') { c } else { '-' })
        .collect();
    let clean = clean.trim_matches(|c| c == '.' || c == ' ').chars().take(80).collect::<String>();
    if clean.is_empty() { "pasted.png".into() } else { clean }
}

#[tauri::command]
pub fn quick_ask_hide(app: AppHandle) {
    hide(&app);
}

#[tauri::command]
pub fn quick_ask_settings(app: AppHandle) -> QuickAskSettings {
    load_settings(&app)
}

/// From Settings: a new shortcut, whether it is on, and the default bot. The shortcut is kept only if macOS lets
/// Ghost Bot have it.
#[tauri::command]
pub fn set_quick_ask_settings(app: AppHandle, shortcut: String, enabled: bool, default_bot: String) -> Result<QuickAskSettings, String> {
    let default_bot = default_bot.trim().chars().take(MAX_PROFILE).collect();
    let next = QuickAskSettings { shortcut: normalize_shortcut(&shortcut)?, enabled, default_bot };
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
        assert_eq!(saved, QuickAskSettings { shortcut: "Super+Shift+G".into(), enabled: false, default_bot: String::new() });
        let with_bot = parse_settings(Some(r#"{"shortcut":"Alt+Space","enabled":true,"defaultBot":"tempo"}"#));
        assert_eq!(with_bot.default_bot, "tempo");
    }

    fn bot(profile: &str) -> crate::mac_shell::BotName {
        crate::mac_shell::BotName { profile: profile.into(), name: profile.into(), picture: String::new() }
    }

    #[test]
    fn the_default_bot_wins_while_it_exists() {
        let bots = [bot("ghost"), bot("tempo")];
        assert_eq!(offered_bot("tempo", Some("ghost".into()), &bots), Some("tempo".into()));
        assert_eq!(offered_bot("gone", Some("ghost".into()), &bots), Some("ghost".into()));
        assert_eq!(offered_bot("", Some("ghost".into()), &bots), Some("ghost".into()));
        assert_eq!(offered_bot("", None, &bots), None);
    }

    #[test]
    fn the_bar_sits_high_and_centred_and_fits_its_content() {
        assert_eq!(bar_origin((0.0, 0.0), (1680.0, 1000.0)), (500.0, 760.0 - HEIGHT));
        assert_eq!(bar_origin((-1440.0, 0.0), (1440.0, 900.0)), (-1440.0 + 380.0, 684.0 - HEIGHT));
        assert_eq!(fit_height(10.0), MIN_HEIGHT);
        assert_eq!(fit_height(9999.0), MAX_HEIGHT);
        assert_eq!(fit_height(120.0), 120.0);
        assert_eq!(fit_height(f64::NAN), HEIGHT);
    }

    #[test]
    fn pasted_file_names_stay_in_their_folder() {
        assert_eq!(safe_file_name("Screenshot 2026-12-07.png"), "Screenshot 2026-12-07.png");
        assert_eq!(safe_file_name("../../etc/passwd"), "-..-etc-passwd");
        assert_eq!(safe_file_name("..."), "pasted.png");
        assert_eq!(safe_file_name(""), "pasted.png");
    }

    #[test]
    fn default_shortcut_is_valid() {
        assert!(DEFAULT_SHORTCUT.parse::<Shortcut>().is_ok());
    }
}
