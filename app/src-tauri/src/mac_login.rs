//! Settings > This Mac: open Ghost Bot at login, and whether the hub's own service is set up.
//!
//! At login the app opens with `--hidden`: no window, just the menu-bar icon, the Dock badge and the Ask shortcut
//! (quick_ask.rs). The hub is separate: its launchd agent (mac_hub.rs) starts it at login whether or not the app
//! opens, so the iPhone and the web app work without the app.

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

pub const HIDDEN_ARG: &str = "--hidden";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacStartup {
    open_at_login: bool,
    hub_service_installed: bool,
    hub_service_running: bool,
}

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    app.plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![HIDDEN_ARG])))
}

/// Opened at login: keep the window out of the way.
pub fn started_hidden<I: IntoIterator<Item = String>>(args: I) -> bool {
    args.into_iter().any(|arg| arg == HIDDEN_ARG)
}

pub fn hide_if_login_start(app: &AppHandle) {
    if started_hidden(std::env::args()) {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.hide();
        }
    }
}

#[tauri::command]
pub fn mac_startup(app: AppHandle) -> MacStartup {
    let (installed, running) = crate::mac_hub::service_state();
    MacStartup {
        open_at_login: app.autolaunch().is_enabled().unwrap_or(false),
        hub_service_installed: installed,
        hub_service_running: running,
    }
}

#[tauri::command]
pub fn set_open_at_login(app: AppHandle, on: bool) -> Result<MacStartup, String> {
    let launcher = app.autolaunch();
    if on { launcher.enable() } else { launcher.disable() }.map_err(|e| format!("macOS did not change it: {e}"))?;
    Ok(mac_startup(app))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn login_start_is_recognised() {
        assert!(started_hidden(["/Applications/Ghost Bot.app/Contents/MacOS/ghost-bot".into(), HIDDEN_ARG.into()]));
        assert!(!started_hidden(["/Applications/Ghost Bot.app/Contents/MacOS/ghost-bot".to_string()]));
    }
}
