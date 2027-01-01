//! The Windows app's icon in the notification area (the tray), and starting with Windows.
//!
//! As on a Mac (mac_shell.rs, mac_login.rs): closing the window keeps Ghost Bot running, so the Ask shortcut and
//! notifications stay ready. The tray icon brings the window back; its menu jumps to a bot and quits the app.
//!
//! Started with Windows, the app opens with `--hidden`: no window, just the tray icon. The hub is separate: its
//! scheduled task starts it at sign-in whether or not the app opens.

use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde::Deserialize;
use tauri::menu::{CheckMenuItemBuilder, Menu, MenuBuilder, MenuEvent, MenuItem, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};

pub const HIDDEN_ARG: &str = "--hidden";

const TRAY_ID: &str = "ghost-tray";
const MENU_PREFIX: &str = "tray:";
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
/// Where Windows notes the start-up apps switched off in Task Manager or Settings. Our entry in RUN_KEY stays then.
const APPROVED_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
const RUN_NAME: &str = "Ghost Bot";

#[derive(Deserialize, Clone, PartialEq)]
pub struct TrayBot {
    profile: String,
    name: String,
    #[serde(default)]
    working: bool,
    #[serde(default)]
    unread: bool,
}

/// The bots the menu was last built with: it is rebuilt only when something it shows changes.
static BOTS: Mutex<Vec<TrayBot>> = Mutex::new(Vec::new());

/// Whether Windows opens the app at sign-in, as last read. The menu shows this copy: reading it runs reg.exe twice, and
/// the menu is rebuilt on the window's own thread each time a bot starts, finishes or gets read. The window (and every
/// click and mouse move in it) stood still meanwhile, for seconds on a busy PC (Owner, 29 Dec 2026: "Not Responding").
static STARTUP: AtomicBool = AtomicBool::new(false);
/// The tooltip the icon has, so Explorer is only asked to change it when the words change.
static TIP: Mutex<String> = Mutex::new(String::new());

fn item(app: &AppHandle, action: &str, text: &str) -> tauri::Result<MenuItem<Wry>> {
    // Windows reads a single & as "underline the next letter".
    MenuItemBuilder::with_id(format!("{MENU_PREFIX}{action}"), text.replace('&', "&&")).build(app)
}

fn summary(bots: &[TrayBot]) -> String {
    match bots.iter().filter(|b| b.working).count() {
        0 => "No bot is working".into(),
        1 => "1 bot working".into(),
        n => format!("{n} bots working"),
    }
}

fn bot_line(bot: &TrayBot) -> String {
    let state = if bot.working { " (working)" } else if bot.unread { " (new message)" } else { "" };
    format!("{}{state}", bot.name)
}

fn tooltip(bots: &[TrayBot]) -> String {
    match bots.iter().filter(|b| b.unread).count() {
        0 => "Ghost Bot".into(),
        1 => "Ghost Bot: 1 bot has a new message".into(),
        n => format!("Ghost Bot: {n} bots have new messages"),
    }
}

fn menu(app: &AppHandle, bots: &[TrayBot]) -> tauri::Result<Menu<Wry>> {
    let mut menu = MenuBuilder::new(app)
        .item(&item(app, "open", "Open Ghost Bot")?)
        .item(&item(app, "quick-ask", "Ask a bot…")?)
        .separator();
    if !bots.is_empty() {
        menu = menu.item(&MenuItemBuilder::new(summary(bots)).enabled(false).build(app)?);
        for bot in bots {
            menu = menu.item(&item(app, &format!("bot:{}", bot.profile), &bot_line(bot))?);
        }
        menu = menu.separator();
    }
    menu.item(
        &CheckMenuItemBuilder::with_id(format!("{MENU_PREFIX}startup"), "Start with Windows")
            .checked(STARTUP.load(Ordering::Relaxed))
            .build(app)?,
    )
    .item(&item(app, "quit", "Quit Ghost Bot")?)
    .build()
}

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Ghost Bot")
        .menu(&menu(app, &[])?)
        .show_menu_on_left_click(false) // left click opens the window, right click the menu, as Windows apps do
        .on_menu_event(on_menu_event)
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } => {
                crate::show_main(tray.app_handle());
            }
            // About to open the menu: Task Manager may have changed "Start with Windows" since the last look.
            TrayIconEvent::Enter { .. } => read_startup(tray.app_handle()),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    read_startup(app);
    Ok(())
}

fn on_menu_event(app: &AppHandle, event: MenuEvent) {
    let Some(action) = event.id().as_ref().strip_prefix(MENU_PREFIX) else { return };
    match action {
        "quit" => app.exit(0),
        // The Ask box opens over the app in front; the main window stays where it is.
        "quick-ask" => crate::quick_ask::open(app, ""),
        "startup" => {
            let app = app.clone();
            std::thread::spawn(move || {
                let _ = set_starts_with_windows(!starts_with_windows());
                STARTUP.store(starts_with_windows(), Ordering::Relaxed);
                refresh(&app); // the tick follows what Windows now has, also when the change failed
            });
        }
        "open" => crate::show_main(app),
        _ => {
            crate::show_main(app);
            let _ = app.emit("groove-menu", action.to_string());
        }
    }
}

/// Look up "Start with Windows" away from the window's thread; the menu is rebuilt only when it changed.
fn read_startup(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let now = starts_with_windows();
        if STARTUP.swap(now, Ordering::Relaxed) != now {
            refresh(&app);
        }
    });
}

/// Rebuild the menu in one go on the window's thread, where Windows wants it. Nothing in draw() may wait.
fn refresh(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || draw(&handle));
}

fn draw(app: &AppHandle) {
    let bots = BOTS.lock().map(|b| b.clone()).unwrap_or_default();
    let Some(tray) = app.tray_by_id(TRAY_ID) else { return };
    if let Ok(menu) = menu(app, &bots) {
        let _ = tray.set_menu(Some(menu));
    }
    let tip = tooltip(&bots);
    let changed = TIP.lock().map(|mut last| std::mem::replace(&mut *last, tip.clone()) != tip).unwrap_or(true);
    if changed {
        let _ = tray.set_tooltip(Some(tip));
    }
}

/// From the page, whenever a bot's name, work or unread state changes.
pub fn set_bots(app: &AppHandle, bots: Vec<TrayBot>) {
    let changed = BOTS.lock().map(|mut last| {
        let changed = *last != bots;
        *last = bots;
        changed
    });
    if changed.unwrap_or(true) {
        refresh(app);
    }
}

/// The window's close button: put the window away and keep running. False when there is no tray icon to bring it
/// back with, and the window should really close.
pub fn hide_to_tray(app: &AppHandle) -> bool {
    if app.tray_by_id(TRAY_ID).is_none() {
        return false;
    }
    app.get_webview_window("main").is_some_and(|window| window.hide().is_ok())
}

/// Opened by Windows at sign-in: keep the window out of the way.
pub fn started_hidden<I: IntoIterator<Item = String>>(args: I) -> bool {
    args.into_iter().any(|arg| arg == HIDDEN_ARG)
}

// ---------------------------------------------------------------------------------------------- Start with Windows

fn reg(args: &[&str]) -> std::io::Result<Output> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    Command::new("reg").args(args).stdin(Stdio::null()).creation_flags(CREATE_NO_WINDOW).output()
}

fn reg_value(key: &str) -> Option<String> {
    let out = reg(&["query", key, "/v", RUN_NAME]).ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// `reg query` on StartupApproved prints the entry as hex. An odd first byte means switched off (03...), an even one
/// on (02...).
fn switched_off(approved: &str) -> bool {
    approved
        .split("REG_BINARY")
        .nth(1)
        .and_then(|hex| hex.trim().get(..2))
        .and_then(|byte| u8::from_str_radix(byte, 16).ok())
        .is_some_and(|byte| byte & 1 == 1)
}

/// The command Windows runs at sign-in. Quoted: the app's folder can have a space in it.
fn run_command(exe: &str) -> String {
    format!("\"{exe}\" {HIDDEN_ARG}")
}

fn starts_with_windows() -> bool {
    reg_value(RUN_KEY).is_some() && !reg_value(APPROVED_KEY).is_some_and(|v| switched_off(&v))
}

fn set_starts_with_windows(on: bool) -> Result<(), String> {
    let done = if on {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        // Forget an earlier "off" from Task Manager, or Windows would keep skipping the entry.
        let _ = reg(&["delete", APPROVED_KEY, "/v", RUN_NAME, "/f"]);
        reg(&["add", RUN_KEY, "/v", RUN_NAME, "/t", "REG_SZ", "/d", &run_command(&exe.display().to_string()), "/f"])
    } else if reg_value(RUN_KEY).is_some() {
        reg(&["delete", RUN_KEY, "/v", RUN_NAME, "/f"])
    } else {
        return Ok(());
    }
    .map_err(|e| format!("Windows did not change it: {e}"))?;
    if done.status.success() {
        Ok(())
    } else {
        Err(format!("Windows did not change it: {}", String::from_utf8_lossy(&done.stderr).trim()))
    }
}

/// Settings > This PC.
#[tauri::command(async)] // off the window's thread: it runs reg.exe
pub fn windows_startup() -> bool {
    starts_with_windows()
}

#[tauri::command(async)]
pub fn set_windows_startup(app: AppHandle, on: bool) -> Result<bool, String> {
    set_starts_with_windows(on)?;
    let now = starts_with_windows();
    STARTUP.store(now, Ordering::Relaxed);
    refresh(&app);
    Ok(now)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bot(name: &str, working: bool, unread: bool) -> TrayBot {
        TrayBot { profile: name.to_lowercase(), name: name.into(), working, unread }
    }

    #[test]
    fn sign_in_start_is_recognised() {
        assert!(started_hidden(["C:\\Ghost Bot\\ghost-bot.exe".into(), HIDDEN_ARG.into()]));
        assert!(!started_hidden(["C:\\Ghost Bot\\ghost-bot.exe".to_string()]));
    }

    #[test]
    fn start_command_is_quoted() {
        assert_eq!(run_command("C:\\Ghost Bot\\ghost-bot.exe"), "\"C:\\Ghost Bot\\ghost-bot.exe\" --hidden");
    }

    #[test]
    fn reads_task_managers_switch() {
        let line = |hex: &str| format!("\r\nHKEY_CURRENT_USER\\...\\Run\r\n    Ghost Bot    REG_BINARY    {hex}\r\n\r\n");
        assert!(switched_off(&line("0300000050A1B2C3D4E5DA01")));
        assert!(!switched_off(&line("020000000000000000000000")));
        assert!(!switched_off(""));
    }

    #[test]
    fn says_what_the_bots_do() {
        let bots = [bot("Ghost", true, true), bot("Nova", false, true), bot("Milo", false, false)];
        assert_eq!(summary(&bots), "1 bot working");
        assert_eq!(tooltip(&bots), "Ghost Bot: 2 bots have new messages");
        assert_eq!(bots.iter().map(bot_line).collect::<Vec<_>>(), ["Ghost (working)", "Nova (new message)", "Milo"]);
    }
}
