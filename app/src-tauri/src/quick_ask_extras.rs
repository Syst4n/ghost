//! Two helpers for the Quick Ask box (quick_ask.rs), on a Mac and on Windows:
//!
//! - **Capture**: the camera button puts the box away and lets you pick part of the screen; the picture is added
//!   to the question. A Mac uses its own screenshot tool (`screencapture -i`); Windows its snipping overlay.
//! - **Copied**: something copied in the last minute is offered as a chip in the box. Nothing is read until the
//!   box opens, nothing is sent unless you tap the chip, and copies a password manager marks private are skipped.
//!
//! The clipboard itself is read by quick_ask_mac.rs / quick_ask_windows.rs.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::quick_ask::{platform, WINDOW};

/// How often the clipboard's change counter is looked at (a number only, never the contents).
const CLIPBOARD_POLL: Duration = Duration::from_secs(1);
/// A copy is offered while it is at most this old.
const RECENT: Duration = Duration::from_secs(60);
/// The most copied text offered (the rest is cut).
const MAX_COPIED_TEXT: usize = 4_000;
/// A copied picture larger than this is not offered.
const MAX_COPIED_PICTURE: usize = 25 * 1024 * 1024;
/// The box needs a moment to leave the screen before the capture starts, or it would be in the picture.
const CAPTURE_DELAY: Duration = Duration::from_millis(220);

/// The clipboard's change counter when it last changed, and when that was.
static LAST_CHANGE: Mutex<Option<(u64, Instant)>> = Mutex::new(None);
/// Pictures already saved from the clipboard, by change counter, so each is saved once.
static SAVED: Mutex<Option<HashMap<u64, String>>> = Mutex::new(None);

/// Clipboard changes up to this counter were Ghost Bot's own (reading a selection by copying it, then putting the
/// clipboard back): they are not offered as "copied just now".
static OWN_CHANGES_UNTIL: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// The clipboard changes up to `count` were made by Ghost Bot itself.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn own_clipboard_changes(count: u64) {
    OWN_CHANGES_UNTIL.fetch_max(count, std::sync::atomic::Ordering::SeqCst);
}

/// Note when the clipboard changes, from now on.
pub fn watch_clipboard() {
    std::thread::spawn(|| {
        let mut seen = platform::clipboard_count();
        loop {
            std::thread::sleep(CLIPBOARD_POLL);
            let now = platform::clipboard_count();
            if now != seen {
                seen = now;
                if now <= OWN_CHANGES_UNTIL.load(std::sync::atomic::Ordering::SeqCst) {
                    continue;
                }
                if let Ok(mut last) = LAST_CHANGE.lock() {
                    *last = Some((now, Instant::now()));
                }
            }
        }
    });
}

/// Something copied recently, as the box offers it. `id` tells copies apart, so a dismissed one isn't offered again.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Copied {
    id: u64,
    text: Option<String>,
    picture: Option<String>,
}

/// Whether a copy made `age` ago is still offered.
pub fn is_recent(age: Duration) -> bool {
    age <= RECENT
}

/// Copied text as the box offers it: trimmed and cut to MAX_COPIED_TEXT, or nothing when it is blank.
pub fn offered_text(text: &str) -> Option<String> {
    let text = text.trim();
    (!text.is_empty()).then(|| text.chars().take(MAX_COPIED_TEXT).collect())
}

/// What was copied in the last minute, if anything the box can offer.
#[tauri::command]
pub fn quick_ask_copied(app: AppHandle) -> Option<Copied> {
    let (id, at) = (*LAST_CHANGE.lock().ok()?)?;
    if !is_recent(at.elapsed()) || platform::clipboard_count() != id || platform::clipboard_private() {
        return None;
    }
    if let Some(text) = platform::clipboard_text().as_deref().and_then(offered_text) {
        return Some(Copied { id, text: Some(text), picture: None });
    }
    let saved = SAVED.lock().ok().and_then(|saved| saved.as_ref()?.get(&id).cloned());
    let picture = match saved {
        Some(path) => path,
        None => {
            let png = platform::clipboard_png().filter(|png| !png.is_empty() && png.len() <= MAX_COPIED_PICTURE)?;
            let path = crate::quick_ask::save_picture(&app, &png, "Copied picture.png").ok()?;
            if let Ok(mut saved) = SAVED.lock() {
                saved.get_or_insert_with(HashMap::new).insert(id, path.clone());
            }
            path
        }
    };
    Some(Copied { id, text: None, picture: Some(picture) })
}

/// How a capture ended (each platform ends a capture only some of these ways).
#[allow(dead_code)]
pub enum Capture {
    /// A picture was saved at the path asked for.
    Saved,
    /// You pressed Esc (or Windows' snipping overlay closed with no picture): the box comes back as it was.
    Cancelled,
    /// No picture came and nothing showed the snip ended: the box stays away (the shortcut brings it back).
    GaveUp,
}

/// Windows doesn't say when a snip is cancelled, but its overlay is the window in front while you pick: once it was
/// in front and has gone for a moment with nothing on the clipboard, the snip was cancelled (Esc or a click away).
#[derive(Default)]
#[cfg_attr(not(windows), allow(dead_code))]
pub struct SnipOverlay {
    seen: bool,
    gone_polls: u32,
}

/// Polls the overlay must stay gone (with no picture) before the box comes back: the picture can lag the overlay.
#[cfg_attr(not(windows), allow(dead_code))]
const GONE_POLLS: u32 = 4;

#[cfg_attr(not(windows), allow(dead_code))]
impl SnipOverlay {
    /// One look at the front window (`in_front`: it is the snipping overlay). True once the snip is over unanswered.
    pub fn closed(&mut self, in_front: bool) -> bool {
        if in_front {
            self.seen = true;
            self.gone_polls = 0;
            return false;
        }
        if self.seen {
            self.gone_polls += 1;
        }
        self.gone_polls >= GONE_POLLS
    }
}

/// The program that draws the snipping overlay (Windows 10's and Windows 11's).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn is_snip_program(path: &str) -> bool {
    let name = path.rsplit(['\\', '/']).next().unwrap_or("").to_ascii_lowercase();
    matches!(name.as_str(), "screenclippinghost.exe" | "snippingtool.exe" | "screensketch.exe")
}

/// Programs where Ctrl+C must not be sent to read a selection: in a terminal, Ctrl+C with nothing selected stops
/// the program running there; a code editor copies the whole line. `program`: the path of the program in front.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn copy_is_risky(program: &str) -> bool {
    const RISKY: [&str; 22] = [
        "windowsterminal.exe", "wt.exe", "cmd.exe", "conhost.exe", "openconsole.exe", "powershell.exe",
        "powershell_ise.exe", "pwsh.exe", "mintty.exe", "alacritty.exe", "wezterm-gui.exe", "putty.exe",
        "code.exe", "code - insiders.exe", "cursor.exe", "antigravity.exe", "windsurf.exe", "devenv.exe",
        "sublime_text.exe", "zed.exe", "idea64.exe", "pycharm64.exe",
    ];
    let name = program.rsplit(['\\', '/']).next().unwrap_or("").to_ascii_lowercase();
    // Unknown program (Windows wouldn't say): don't risk it. JetBrains IDEs all end in 64.exe.
    name.is_empty() || RISKY.contains(&name.as_str()) || (program.to_ascii_lowercase().contains("jetbrains") && name.ends_with("64.exe"))
}

/// Selected text as the box takes it: blank is nothing, and a very long selection is cut.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn usable_selection(text: &str) -> Option<String> {
    const MAX_SELECTED: usize = 20_000;
    let text = text.trim();
    (!text.is_empty()).then(|| text.chars().take(MAX_SELECTED).collect())
}

/// The camera button: put the box away, let you pick part of the screen, then bring the box back with the
/// picture (`quick-ask-captured`, its path). Returns at once; the capture runs on its own.
#[tauri::command]
pub fn quick_ask_capture(app: AppHandle) -> Result<(), String> {
    let path = crate::quick_ask::picture_path(&app, "Screen capture.png")?;
    crate::quick_ask::hide(&app);
    std::thread::spawn(move || {
        std::thread::sleep(CAPTURE_DELAY);
        match platform::capture(&path) {
            Ok(Capture::Saved) => {
                crate::quick_ask::reveal(&app);
                let _ = app.emit_to(WINDOW, "quick-ask-captured", path.to_string_lossy().into_owned());
            }
            Ok(Capture::Cancelled) => crate::quick_ask::reveal(&app),
            Ok(Capture::GaveUp) => {}
            Err(why) => {
                crate::quick_ask::reveal(&app);
                let _ = app.emit_to(WINDOW, "quick-ask-error", why);
            }
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_snip_closed_without_a_picture_is_cancelled() {
        let mut overlay = SnipOverlay::default();
        // Before the overlay shows, nothing is decided.
        assert!((0..10).all(|_| !overlay.closed(false)));
        assert!(!overlay.closed(true));
        // It must stay gone a moment: the picture can arrive just after it closes.
        assert!((1..GONE_POLLS).all(|_| !overlay.closed(false)));
        assert!(overlay.closed(false));
        // Back in front starts the count again.
        let mut overlay = SnipOverlay::default();
        overlay.closed(true);
        overlay.closed(false);
        assert!(!overlay.closed(true));
    }

    #[test]
    fn snipping_programs_are_known_by_file_name() {
        assert!(is_snip_program(r"C:\Windows\SystemApps\ScreenClippingHost.exe"));
        assert!(is_snip_program(r"C:\Program Files\WindowsApps\Microsoft.ScreenSketch\SnippingTool\SnippingTool.exe"));
        assert!(!is_snip_program(r"C:\Windows\explorer.exe"));
        assert!(!is_snip_program(""));
    }

    #[test]
    fn ctrl_c_is_never_sent_to_terminals_or_code_editors() {
        assert!(copy_is_risky(r"C:\Program Files\WindowsApps\Microsoft.WindowsTerminal\WindowsTerminal.exe"));
        assert!(copy_is_risky(r"C:\Windows\System32\cmd.exe"));
        assert!(copy_is_risky(r"C:\Program Files\PowerShell\7\pwsh.exe"));
        assert!(copy_is_risky(r"C:\Users\me\AppData\Local\Programs\Microsoft VS Code\Code.exe"));
        assert!(copy_is_risky(r"C:\Program Files\JetBrains\WebStorm 2026.3\bin\webstorm64.exe"));
        assert!(copy_is_risky(""));
        assert!(!copy_is_risky(r"C:\Program Files\Google\Chrome\Application\chrome.exe"));
        assert!(!copy_is_risky(r"C:\Program Files\Microsoft Office\root\Office16\WINWORD.EXE"));
        assert!(!copy_is_risky(r"C:\Users\me\AppData\Local\AnthropicClaude\claude.exe"));
    }

    #[test]
    fn copies_are_offered_for_a_minute() {
        assert!(is_recent(Duration::from_secs(5)));
        assert!(is_recent(RECENT));
        assert!(!is_recent(RECENT + Duration::from_secs(1)));
    }

    #[test]
    fn copied_text_is_trimmed_and_cut() {
        assert_eq!(offered_text("  hello \n"), Some("hello".into()));
        assert_eq!(offered_text(" \n\t "), None);
        assert_eq!(offered_text(&"x".repeat(MAX_COPIED_TEXT + 50)).map(|t| t.len()), Some(MAX_COPIED_TEXT));
    }
}
