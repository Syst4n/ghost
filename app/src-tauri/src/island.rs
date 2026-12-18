//! The island (Mac, KHA-71): a black pill around the notch at the top of the screen that shows when a bot needs you,
//! as OpenBot's does (looked at, not copied). It shows the bot and a chip ("Question", "Approval"); hovering or
//! clicking opens it to the ask itself, where you answer, allow or deny without opening Ghost Bot.
//!
//! The main window knows what waits (it holds the hub connection), so it sends the list here (`island_update`); the
//! island's page (Island.tsx, a window labelled `island` on the same page) draws it and sends answers back through
//! here to the main window (`groove-island-answer`, `groove-island-open`). "Later" hides the island until something
//! new waits.
//!
//! When nothing waits, it shows the bots at work instead (KHA-103): the bot and a green "Working" chip, opening to
//! each working bot's live line and plan. Asks always come first. "Later" hides it until another bot starts.

use std::collections::HashSet;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub const WINDOW: &str = "island";
/// The closed pill: room for the bot's name left of the notch and the chip right of it.
const CLOSED_W: f64 = 420.0;
const CLOSED_H: f64 = 32.0;
const MAX_W: f64 = 620.0;
const MAX_H: f64 = 560.0;
const MAX_ITEMS: usize = 12;
const MAX_TEXT: usize = 2_000;

/// How the bot looks, so the island can draw it acting out its state (KHA-120): its mascot's color and shape, or
/// its photo.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct IslandLook {
    pub color: String,
    pub shape: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avatar: Option<String>,
}

/// One thing a bot waits on, as the main window describes it (lib/island.ts).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IslandItem {
    pub id: String,
    /// "question", "permission" or "action".
    pub kind: String,
    pub profile: String,
    pub chat_key: String,
    pub name: String,
    pub picture: String,
    pub title: String,
    #[serde(default)]
    pub detail: String,
    #[serde(default)]
    pub choices: Vec<IslandChoice>,
    /// Questions the bot wrote in its answer (lib/tasks.ts `questionsIn`).
    #[serde(default)]
    pub questions: Vec<IslandQuestion>,
    /// How the bot looks, and what it is doing ("question", "stuck", "browsing", …) for its animation (KHA-120).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub look: Option<IslandLook>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct IslandQuestion {
    pub text: String,
    #[serde(default)]
    pub choices: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct IslandChoice {
    pub key: String,
    pub label: String,
}

/// A bot at work, as the main window describes it (lib/island.ts `islandWorking`).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IslandWork {
    pub chat_key: String,
    pub profile: String,
    pub name: String,
    pub picture: String,
    pub line: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub done: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<f64>,
    /// How the bot looks, and what it is doing ("question", "stuck", "browsing", …) for its animation (KHA-120).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub look: Option<IslandLook>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
}

/// An answer given on the island, for the main window to send.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct IslandAnswer {
    pub id: String,
    pub kind: String,
    pub chat_key: String,
    pub value: String,
}

static ITEMS: Mutex<Vec<IslandItem>> = Mutex::new(Vec::new());
static WORKING: Mutex<Vec<IslandWork>> = Mutex::new(Vec::new());
/// Asks (by id) and working chats (by chat key) put away with "Later": the island stays hidden until one not in
/// here waits or starts working.
static LATER: Mutex<Option<HashSet<String>>> = Mutex::new(None);

fn clip(text: &str) -> String {
    text.chars().take(MAX_TEXT).collect()
}

fn window(app: &AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    if let Some(window) = app.get_webview_window(WINDOW) {
        return Ok(window);
    }
    WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html".into()))
        .title("Ghost Bot island")
        .inner_size(CLOSED_W, CLOSED_H)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .accept_first_mouse(true)
        .focused(false)
        .visible(false)
        .build()
        .inspect(crate::quick_ask::platform::style_island)
        .inspect(|window| {
            // Whatever else moves it (macOS after a screen change), it goes straight back onto the notch (KHA-121).
            let moved = window.clone();
            window.on_window_event(move |event| {
                if matches!(event, tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. }) {
                    keep_on_notch(&moved);
                }
            });
        })
}

/// The screen with the menu bar (and the notch), in logical points: its top-left corner and width.
fn notch_screen(window: &tauri::WebviewWindow) -> Option<(f64, f64, f64)> {
    let screen = window
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| window.available_monitors().ok().and_then(|all| all.into_iter().next()))?;
    let scale = screen.scale_factor();
    let size = screen.size().to_logical::<f64>(scale);
    let origin = screen.position().to_logical::<f64>(scale);
    Some((origin.x, origin.y, size.width))
}

/// Where the island's top-left corner belongs for a window `width` points wide: top centre of that screen.
pub fn notch_origin(screen: (f64, f64, f64), width: f64) -> (f64, f64) {
    let (x, y, screen_width) = screen;
    (x + (screen_width - width) / 2.0, y)
}

/// Size the island and set it on the notch, top centre of the screen with the menu bar, in one step on the main
/// thread; then put it on screen if `show`, above the menu bar, and give it the keyboard if `key` (the open card).
/// Size and place used to be two queued steps, and macOS keeps the bottom edge on a resize: closing the card left
/// the pill mid-screen until the move came, and a first show came before the move (KHA-122).
fn put(window: &tauri::WebviewWindow, width: f64, height: f64, show: bool, key: bool) {
    let target = window.clone();
    let _ = window.run_on_main_thread(move || {
        if let Some(screen) = notch_screen(&target) {
            let (x, y) = notch_origin(screen, width);
            crate::quick_ask::platform::island_frame(&target, x, y, width, height);
        }
        if show {
            let _ = target.show();
        }
        crate::quick_ask::platform::island_front(&target);
        if key {
            crate::quick_ask::platform::bring_forward(&target);
            crate::quick_ask::platform::island_front(&target);
        }
    });
}

/// How far (points) the island may sit from its place before it is put back.
const DRIFT: f64 = 1.5;

/// Whether a window at `at` is off its place on the notch.
pub fn drifted(at: (f64, f64), want: (f64, f64)) -> bool {
    (at.0 - want.0).abs() > DRIFT || (at.1 - want.1).abs() > DRIFT
}

/// Put the island back on the notch if it is anywhere else, keeping its size.
fn keep_on_notch(window: &tauri::WebviewWindow) {
    let (Ok(at), Ok(size), Ok(scale)) = (window.outer_position(), window.outer_size(), window.scale_factor()) else { return };
    let (at, size) = (at.to_logical::<f64>(scale), size.to_logical::<f64>(scale));
    let Some(screen) = notch_screen(window) else { return };
    let want = notch_origin(screen, size.width);
    if drifted((at.x, at.y), want) {
        put(window, size.width, size.height, false, false);
    }
}

/// Whether anything waits, or a bot works, that wasn't put away with Later.
fn worth_showing(items: &[IslandItem], working: &[IslandWork]) -> bool {
    let later = LATER.lock().ok().and_then(|l| l.clone()).unwrap_or_default();
    items.iter().any(|item| !later.contains(&item.id)) || working.iter().any(|work| !later.contains(&work.chat_key))
}

/// The main window's list of what waits and who works: show the island, refresh it, or put it away.
#[tauri::command]
pub fn island_update(app: AppHandle, items: Vec<IslandItem>, working: Option<Vec<IslandWork>>) {
    let working: Vec<IslandWork> = working
        .unwrap_or_default()
        .into_iter()
        .take(MAX_ITEMS)
        .map(|work| IslandWork { line: clip(&work.line), ..work })
        .collect();
    let items: Vec<IslandItem> = items
        .into_iter()
        .take(MAX_ITEMS)
        .map(|item| IslandItem {
            title: clip(&item.title),
            detail: clip(&item.detail),
            questions: item.questions.into_iter().take(MAX_ITEMS).collect(),
            ..item
        })
        .collect();
    if let Ok(mut later) = LATER.lock() {
        // Forget put-away asks that are answered and chats that stopped working, so the set doesn't grow.
        let ids: HashSet<&String> = items.iter().map(|item| &item.id).chain(working.iter().map(|work| &work.chat_key)).collect();
        if let Some(set) = later.as_mut() {
            set.retain(|id| ids.contains(id));
        }
    }
    if let Ok(mut stored) = ITEMS.lock() {
        *stored = items.clone();
    }
    if let Ok(mut stored) = WORKING.lock() {
        *stored = working.clone();
    }
    let show = worth_showing(&items, &working);
    if !show {
        if let Some(window) = app.get_webview_window(WINDOW) {
            let _ = window.hide();
        }
        return;
    }
    let Ok(window) = window(&app) else { return };
    let _ = app.emit_to(WINDOW, "island-items", &items);
    let _ = app.emit_to(WINDOW, "island-working", &working);
    if window.is_visible().unwrap_or(false) {
        crate::quick_ask::platform::island_front(&window);
    } else {
        put(&window, CLOSED_W, CLOSED_H, true, false);
    }
    watch_pointer(&app);
}

/// How often the shell looks where the pointer is while the island shows.
const POINTER_EVERY: std::time::Duration = std::time::Duration::from_millis(120);
static WATCHING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// A page in a window that isn't in front gets no mouse-over events, so the shell watches the pointer and tells the
/// island's page when it comes onto the pill or leaves it ("island-hover").
fn watch_pointer(app: &AppHandle) {
    use std::sync::atomic::Ordering;
    if WATCHING.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let mut over = false;
        loop {
            std::thread::sleep(POINTER_EVERY);
            let Some(window) = app.get_webview_window(WINDOW) else { continue };
            if !window.is_visible().unwrap_or(false) {
                over = false;
                continue;
            }
            let (Ok(top), Ok(size), Ok(scale)) = (window.outer_position(), window.outer_size(), window.scale_factor()) else { continue };
            let (top, size) = (top.to_logical::<f64>(scale), size.to_logical::<f64>(scale));
            // A move macOS made without telling the window (no Moved event) is caught here too (KHA-121).
            if let Some(screen) = notch_screen(&window) {
                if drifted((top.x, top.y), notch_origin(screen, size.width)) {
                    let back = window.clone();
                    let _ = app.run_on_main_thread(move || keep_on_notch(&back));
                }
            }
            let Some((x, y)) = crate::quick_ask::platform::mouse_location() else { continue };
            let now = x >= top.x && x <= top.x + size.width && y >= top.y && y <= top.y + size.height;
            // Said again on every look while the pointer is on it, so a page that missed the first word still opens.
            if now || over {
                let _ = app.emit_to(WINDOW, "island-hover", now);
            }
            over = now;
        }
    });
}

/// The island's page asks for what waits when it loads.
#[tauri::command]
pub fn island_items() -> Vec<IslandItem> {
    ITEMS.lock().map(|items| items.clone()).unwrap_or_default()
}

/// The island's page asks who is working when it loads.
#[tauri::command]
pub fn island_working() -> Vec<IslandWork> {
    WORKING.lock().map(|working| working.clone()).unwrap_or_default()
}

/// The page opened or closed: size the window to it, still centred on the notch.
#[tauri::command]
pub fn island_fit(app: AppHandle, width: f64, height: f64) {
    let Some(window) = app.get_webview_window(WINDOW) else { return };
    let width = if width.is_finite() { width.clamp(CLOSED_W, MAX_W) } else { CLOSED_W };
    let height = if height.is_finite() { height.clamp(CLOSED_H, MAX_H) } else { CLOSED_H };
    put(&window, width, height, false, height > CLOSED_H);
}

/// "Later": hide until a new ask comes or another bot starts working.
#[tauri::command]
pub fn island_later(app: AppHandle) {
    let mut ids: HashSet<String> = ITEMS.lock().map(|items| items.iter().map(|item| item.id.clone()).collect()).unwrap_or_default();
    ids.extend(WORKING.lock().map(|working| working.iter().map(|work| work.chat_key.clone()).collect::<Vec<_>>()).unwrap_or_default());
    if let Ok(mut later) = LATER.lock() {
        later.get_or_insert_with(HashSet::new).extend(ids);
    }
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.hide();
    }
}

/// An answer, an Allow or a Deny given on the island: the main window sends it.
#[tauri::command]
pub fn island_answer(app: AppHandle, answer: IslandAnswer) -> Result<(), String> {
    let known = ITEMS.lock().map(|items| items.iter().any(|item| item.id == answer.id)).unwrap_or(false);
    if !known {
        return Err("That ask is no longer waiting.".into());
    }
    if !crate::page_listens() {
        return Err("Ghost Bot isn't ready yet. Try again in a moment.".into());
    }
    let answer = IslandAnswer { value: clip(&answer.value), ..answer };
    app.emit_to("main", "groove-island-answer", answer).map_err(|e| e.to_string())
}

/// "Answer in Ghost Bot": open the app on that chat or thread.
#[tauri::command]
pub fn island_open(app: AppHandle, profile: String, chat_key: String) {
    crate::show_main(&app);
    let _ = app.emit_to("main", "groove-island-open", serde_json::json!({ "profile": profile, "chatKey": chat_key }));
}

#[cfg(test)]
mod tests {
    use super::{drifted, notch_origin};

    #[test]
    fn island_sits_top_centre() {
        assert_eq!(notch_origin((0.0, 0.0, 1470.0), 420.0), (525.0, 0.0));
        assert_eq!(notch_origin((-1920.0, 0.0, 1920.0), 620.0), (-1270.0, 0.0));
    }

    #[test]
    fn a_jump_to_the_middle_counts_as_drift() {
        let want = notch_origin((0.0, 0.0, 1470.0), 420.0);
        assert!(!drifted((525.0, 0.0), want));
        assert!(!drifted((526.0, 0.5), want));
        assert!(drifted((525.0, 446.0), want));
        assert!(drifted((0.0, 0.0), want));
    }

    /// The pill and the open card both hang from the top of a 956-point screen, never from the middle (KHA-122).
    #[cfg(target_os = "macos")]
    #[test]
    fn island_frame_hangs_from_the_top() {
        use crate::quick_ask::platform::appkit_y;
        assert_eq!(appkit_y(956.0, 0.0, 32.0), 924.0);
        assert_eq!(appkit_y(956.0, 0.0, 560.0), 396.0);
    }
}
