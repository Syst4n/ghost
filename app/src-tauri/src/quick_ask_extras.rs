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

/// Note when the clipboard changes, from now on.
pub fn watch_clipboard() {
    std::thread::spawn(|| {
        let mut seen = platform::clipboard_count();
        loop {
            std::thread::sleep(CLIPBOARD_POLL);
            let now = platform::clipboard_count();
            if now != seen {
                seen = now;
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
    /// You pressed Esc: the box comes back as it was.
    Cancelled,
    /// No picture came (Windows can't tell a cancelled snip from a slow one): the box stays away.
    GaveUp,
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
