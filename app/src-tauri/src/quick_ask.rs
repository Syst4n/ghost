//! Ask from anywhere (Mac and Windows): a keyboard shortcut that works in every app opens a small floating box
//! over whatever is in front. Pick a bot, type or speak, press Return: the message goes to the main window, which
//! sends it like a reply typed into a notification (lib.rs `deliver_reply`), and the answer comes back as a
//! notification.
//!
//! The box is a second window (label `quick`) that loads the same page; the page draws only the box there
//! (QuickAsk.tsx). It goes away when you click elsewhere, like Spotlight, except when that click starts dragging
//! files to it (from Finder or File Explorer). The shortcut is kept in the app's config folder (`quick-ask.json`)
//! and can be changed or turned off in Settings > This Mac / This PC. The window itself differs by platform:
//! quick_ask_mac.rs and quick_ask_windows.rs.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

#[cfg(target_os = "macos")]
#[path = "quick_ask_mac.rs"]
pub(crate) mod platform;
#[cfg(windows)]
#[path = "quick_ask_windows.rs"]
pub(crate) mod platform;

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
    /// Show the bot's answer in the box (it stays open) instead of only as a notification.
    #[serde(default)]
    pub answer_in_box: bool,
}

impl Default for QuickAskSettings {
    fn default() -> Self {
        // Off until it is switched on in Settings on Windows (Owner, 7 Dec 2026): Alt+Space is Windows' own window
        // menu, and the box copies the selection with Ctrl+C in the app in front. On a Mac it starts on.
        Self { shortcut: DEFAULT_SHORTCUT.into(), enabled: !cfg!(windows), default_bot: String::new(), answer_in_box: false }
    }
}

/// Text sent from another app (Services > Ask Ghost Bot) for the box, until its page asks for it: a box opened
/// for the first time is still loading its page when the text arrives.
static WAITING_TEXT: Mutex<String> = Mutex::new(String::new());
/// Text selected in the app in front when the shortcut opened the box (platform::selected_text), until the box
/// takes it.
static SELECTED: Mutex<Option<String>> = Mutex::new(None);

/// A bot as the box lists it, with its picture (an image address: its photo, or its mascot as an SVG data URL).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct BotName {
    pub profile: String,
    pub name: String,
    #[serde(default)]
    pub picture: String,
    /// A turn is running: the box shows a busy dot on the picture.
    #[serde(default)]
    pub working: bool,
}

/// The bots the page last told the shell about (update_mac_shell), in roster order.
static BOTS: Mutex<Vec<BotName>> = Mutex::new(Vec::new());

/// Keep the page's latest list; true when it differs from the one before.
fn replace_bots(bots: Vec<BotName>) -> bool {
    BOTS.lock()
        .map(|mut known| {
            let changed = *known != bots;
            if changed {
                *known = bots;
            }
            changed
        })
        .unwrap_or(false)
}

/// The page's bots; an open box hears of a change at once (`quick-ask-bots`), so its busy dots stay current.
pub fn set_bots(app: &AppHandle, bots: Vec<BotName>) {
    if replace_bots(bots) {
        let _ = app.emit_to(WINDOW, "quick-ask-bots", bot_names());
    }
}

pub fn bot_names() -> Vec<BotName> {
    BOTS.lock().map(|bots| bots.clone()).unwrap_or_default()
}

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
            "option" | "opt" | "⌥" | "alt" => "Alt".to_string(),
            "command" | "cmd" | "⌘" | "win" | "windows" | "super" => "Super".to_string(),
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
            .with_handler(|app, _shortcut, event| match event.state() {
                ShortcutState::Pressed => pressed(app),
                ShortcutState::Released => released(app),
            })
            .build(),
    )?;
    crate::quick_ask_extras::watch_clipboard();
    if let Err(why) = register(app, &load_settings(app)) {
        eprintln!("Quick Ask box: {why}");
    }
    Ok(())
}

fn window(app: &AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    if let Some(window) = app.get_webview_window(WINDOW) {
        return Ok(window);
    }
    let builder = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html".into()))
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
        .center();
    platform::prepare(builder).build().inspect(platform::style)
}

/// Show the box (with text another app sent, if any) over whatever is in front.
pub fn open(app: &AppHandle, text: &str) {
    let Ok(window) = window(app) else { return };
    place(app, &window);
    let _ = window.show();
    platform::bring_forward(&window);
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

/// The shortcut is down now (key repeat sends more presses: only the first counts).
static HELD: AtomicBool = AtomicBool::new(false);
/// The shortcut has been held long enough to record: letting go sends what was said.
static HOLDING: AtomicBool = AtomicBool::new(false);
/// Counts presses, so a hold timer for an earlier press does nothing.
static PRESSES: AtomicU64 = AtomicU64::new(0);
/// Holding the shortcut this long starts recording (hold to talk); a shorter press just opens the box.
const HOLD_DELAY: Duration = Duration::from_millis(450);

/// The shortcut went down: open the box, or put it away when it is already in front. Held, it records.
fn pressed(app: &AppHandle) {
    if HELD.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(window) = app.get_webview_window(WINDOW) {
        if window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false) {
            hide(app);
            return;
        }
    }
    // Read before the box opens, while the app you were in still has its selection in front.
    let selected = platform::selected_text();
    if let Ok(mut slot) = SELECTED.lock() {
        *slot = selected;
    }
    open(app, "");
    let this = PRESSES.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(HOLD_DELAY);
        if HELD.load(Ordering::SeqCst) && PRESSES.load(Ordering::SeqCst) == this {
            HOLDING.store(true, Ordering::SeqCst);
            let _ = app.emit_to(WINDOW, "quick-ask-hold", "start");
        }
    });
}

/// The shortcut came up: after a hold, send what was said.
fn released(app: &AppHandle) {
    HELD.store(false, Ordering::SeqCst);
    if HOLDING.swap(false, Ordering::SeqCst) {
        let _ = app.emit_to(WINDOW, "quick-ask-hold", "end");
    }
}

/// Show the box again as it was (after a screen capture), without starting over.
pub fn reveal(app: &AppHandle) {
    let Some(window) = app.get_webview_window(WINDOW) else { return };
    FOCUS_LOSSES.fetch_add(1, Ordering::SeqCst);
    // Callers may be on a worker thread (a capture); a Mac only lets its windows be ordered from the main thread.
    let _ = app.run_on_main_thread(move || {
        let _ = window.show();
        platform::bring_forward(&window);
    });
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
        while platform::mouse_down() && started.elapsed() < MOUSE_WAIT_LIMIT {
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

/// Files dragged over or dropped on the box: keep it up, and after a drop give it the keyboard back.
pub fn dragged(app: &AppHandle, drag: &tauri::DragDropEvent) {
    match drag {
        tauri::DragDropEvent::Enter { .. } | tauri::DragDropEvent::Over { .. } => DRAGGED_IN.store(true, Ordering::SeqCst),
        tauri::DragDropEvent::Drop { .. } => {
            DRAGGED_IN.store(true, Ordering::SeqCst);
            if let Some(window) = app.get_webview_window(WINDOW) {
                platform::bring_forward(&window);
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
    // The main window stops keeping the box's answer from alerting (lib/boxAnswer.ts).
    let _ = app.emit_to("main", "groove-box-hidden", ());
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickAskBots {
    bots: Vec<BotName>,
    last: Option<String>,
    text: String,
    /// Settings' "Show answers in the box": the box stays open after sending and shows the answer.
    answer_in_box: bool,
    /// Text selected in the app in front when the shortcut was pressed: it goes with the question.
    selected: Option<String>,
    /// Ghost Bot may read selected text (Mac: Accessibility); the box offers to ask for it when not.
    selection_access: bool,
}

/// The bot the box offers: the default bot from Settings while it still exists, else the one asked last.
pub fn offered_bot(default_bot: &str, last: Option<String>, bots: &[BotName]) -> Option<String> {
    if !default_bot.is_empty() && bots.iter().any(|bot| bot.profile == default_bot) {
        return Some(default_bot.to_string());
    }
    last
}

/// The bots the box can ask (as the main window last listed them), the one to offer, and text sent to it.
#[tauri::command]
pub fn quick_ask_bots(app: AppHandle) -> QuickAskBots {
    let bots = bot_names();
    let settings = load_settings(&app);
    let last = offered_bot(&settings.default_bot, LAST_BOT.lock().ok().and_then(|last| last.clone()), &bots);
    QuickAskBots {
        bots,
        last,
        answer_in_box: settings.answer_in_box,
        text: WAITING_TEXT.lock().map(|mut waiting| std::mem::take(&mut *waiting)).unwrap_or_default(),
        selected: SELECTED.lock().ok().and_then(|mut slot| slot.take()),
        selection_access: platform::selection_allowed(),
    }
}

/// The box's "Allow" for selected text: macOS asks to let Ghost Bot use Accessibility.
#[tauri::command]
pub fn quick_ask_allow_selection() {
    platform::ask_selection_access();
}

/// A question from the box for the main window to send: its words and the files dropped or pasted with it.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct BoxMessage {
    profile: String,
    text: String,
    files: Vec<crate::mac_files::HandedFile>,
    /// The box stays open and wants the answer (QuickAsk.tsx `quick-ask-answer`).
    answer: bool,
    /// KHA-129: the router (Beacon) picks the bot; the page tells the box who took it (`quick-ask-routed`).
    route: bool,
    /// ⌘Return: the page opens the routed thread once it exists.
    open_chat: bool,
    /// The bot the box showed (Beacon's preview, or Owner's pick); None lets the hub route it.
    bot: Option<String>,
    /// Where that bot came from ({from: "router"|"you", reason, tier}), so the hub need not route it again.
    pick: Option<serde_json::Value>,
}

/// Send the question (and its files) through the main window; `open_chat` also brings that bot's chat forward.
#[tauri::command]
pub fn quick_ask_send(app: AppHandle, profile: String, text: String, files: Vec<String>, open_chat: bool, route: Option<bool>, bot: Option<String>, pick: Option<serde_json::Value>) -> Result<(), String> {
    let text = text.trim().chars().take(MAX_TEXT).collect::<String>();
    let paths: Vec<PathBuf> = files.iter().map(PathBuf::from).collect();
    let files = crate::mac_files::usable(&paths);
    if text.is_empty() && files.is_empty() {
        return Err("Type a question or add a file first.".into());
    }
    if files.len() < paths.len() {
        return Err("A file you added is gone or is a folder. Remove it and try again.".into());
    }
    // KHA-129: through the router (Beacon). The box already showed who takes it, so it goes away at once; the page
    // sends it to the hub in one step (/api/team/start) and opens the box again only if that fails.
    if route.unwrap_or(false) {
        if !crate::page_listens() {
            return Err("Open Ghost Bot once so Beacon can pick a bot.".into());
        }
        let answer = load_settings(&app).answer_in_box && !open_chat;
        if !answer {
            hide(&app);
        }
        let bot = bot.filter(|b| bot_names().iter().any(|known| &known.profile == b));
        let files = crate::mac_files::note_new(files);
        let _ = app.emit("groove-box-message", BoxMessage { profile: String::new(), text, files, answer, route: true, open_chat, bot, pick });
        return Ok(());
    }
    if !bot_names().iter().any(|bot| bot.profile == profile) {
        return Err("That bot isn't in Ghost Bot any more.".into());
    }
    if let Ok(mut last) = LAST_BOT.lock() {
        *last = Some(profile.clone());
    }
    let answer = load_settings(&app).answer_in_box && !open_chat && crate::page_listens();
    if !answer {
        hide(&app);
    }
    if files.is_empty() && !answer {
        crate::deliver_reply(&app, crate::NotificationReply { profile: profile.clone(), text });
    } else {
        let files = crate::mac_files::note_new(files);
        let _ = app.emit("groove-box-message", BoxMessage { profile: profile.clone(), text, files, answer, route: false, open_chat: false, bot: None, pick: None });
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
    save_picture(&app, bytes, wanted)
}

/// A new path in the app's cache for a picture the box made (pasted, captured, copied): `<millis>-<name>`.
pub fn picture_path(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("pasted");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    Ok(dir.join(format!("{stamp}-{}", safe_file_name(name))))
}

/// Save a picture's bytes for the box to send; returns its path.
pub fn save_picture(app: &AppHandle, bytes: &[u8], name: &str) -> Result<String, String> {
    let path = picture_path(app, name)?;
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// "Open in chat" under an answer shown in the box: put the box away and show that bot's chat.
#[tauri::command]
pub fn quick_ask_open_chat(app: AppHandle, profile: String) {
    hide(&app);
    crate::show_main(&app);
    let _ = app.emit("groove-open", profile);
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

/// A routed send failed after the box went away (KHA-129): the box comes back with the words and why.
#[tauri::command]
pub fn quick_ask_reopen(app: AppHandle, text: String, error: String) {
    open(&app, &text);
    let _ = app.emit_to(WINDOW, "quick-ask-error", error);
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
pub fn set_quick_ask_settings(
    app: AppHandle,
    shortcut: String,
    enabled: bool,
    default_bot: String,
    answer_in_box: Option<bool>,
) -> Result<QuickAskSettings, String> {
    let default_bot = default_bot.trim().chars().take(MAX_PROFILE).collect();
    let answer_in_box = answer_in_box.unwrap_or(load_settings(&app).answer_in_box);
    let next = QuickAskSettings { shortcut: normalize_shortcut(&shortcut)?, enabled, default_bot, answer_in_box };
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
        assert_eq!(normalize_shortcut("Ctrl+Alt+Space").unwrap(), "Control+Alt+Space");
        assert_eq!(normalize_shortcut("Win+Shift+A").unwrap(), "Super+Shift+A");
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
        assert_eq!(saved, QuickAskSettings { shortcut: "Super+Shift+G".into(), enabled: false, ..Default::default() });
        assert!(!saved.answer_in_box);
        let with_bot = parse_settings(Some(r#"{"shortcut":"Alt+Space","enabled":true,"defaultBot":"tempo"}"#));
        assert_eq!(with_bot.default_bot, "tempo");
    }

    fn bot(profile: &str) -> BotName {
        BotName { profile: profile.into(), name: profile.into(), picture: String::new(), working: false }
    }

    #[test]
    fn the_box_hears_only_of_real_changes() {
        assert!(replace_bots(vec![bot("ghost"), bot("tempo")]));
        assert!(!replace_bots(vec![bot("ghost"), bot("tempo")]));
        let busy = BotName { working: true, ..bot("tempo") };
        assert!(replace_bots(vec![bot("ghost"), busy.clone()]));
        assert_eq!(bot_names()[1], busy);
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
