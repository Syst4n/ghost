//! Starting the hub on a Mac.
//!
//! The hub belongs to its launchd agent (`scripts/mac/install-hub-agent.sh`), whose plist carries the
//! Hermes install the hub must use (`HERMES_HOME`). An app opened from Finder or the Dock has no
//! `HERMES_HOME` of its own, so starting Python here guessed `~/.hermes`, which on a Mac with two
//! installs put a hub on the wrong one. So: ask launchd, like Windows asks its watchdog task, and start
//! Python directly only when the Hermes install is known (agent plist or an explicit `HERMES_HOME`).

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

pub const AGENT_LABEL: &str = "bot.groove.hub";
pub const NOT_INSTALLED: &str =
    "The Ghost Bot hub service isn't installed on this Mac. In the Ghost Bot folder run scripts/mac/install-hub-agent.sh";

fn home_dir() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_default())
}

pub fn agent_plist() -> PathBuf {
    home_dir().join("Library").join("LaunchAgents").join(format!("{AGENT_LABEL}.plist"))
}

/// `HERMES_HOME` from the agent plist's EnvironmentVariables (XML text, as `plutil -convert xml1` gives it).
pub fn hermes_home_from_plist(xml: &str) -> Option<PathBuf> {
    let after_key = &xml[xml.find("<key>HERMES_HOME</key>")? + "<key>HERMES_HOME</key>".len()..];
    let value = after_key.trim_start().strip_prefix("<string>")?;
    let value = value[..value.find("</string>")?].trim();
    let value = value.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">");
    (!value.is_empty()).then(|| PathBuf::from(value))
}

/// The plist as XML text, whether launchd keeps it as XML or binary.
fn read_plist(path: &Path) -> Option<String> {
    let out = Command::new("/usr/bin/plutil")
        .args(["-convert", "xml1", "-o", "-"])
        .arg(path)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Which Hermes install the hub uses: the agent's, then an explicit `HERMES_HOME`. Never a guess.
pub fn choose_hermes_home(from_agent: Option<PathBuf>, from_env: Option<String>) -> Option<PathBuf> {
    from_agent.or_else(|| from_env.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()).map(PathBuf::from))
}

pub fn hermes_home() -> Option<PathBuf> {
    let plist = agent_plist();
    let from_agent = plist.is_file().then(|| read_plist(&plist)).flatten().and_then(|xml| hermes_home_from_plist(&xml));
    choose_hermes_home(from_agent, std::env::var("HERMES_HOME").ok())
}

fn quiet(cmd: &mut Command) -> bool {
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    matches!(cmd.status(), Ok(status) if status.success())
}

fn user_id() -> Option<String> {
    let out = Command::new("/usr/bin/id").arg("-u").stderr(Stdio::null()).output().ok()?;
    let id = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    (out.status.success() && !id.is_empty()).then_some(id)
}

/// Whether the hub's launchd agent is installed, and whether launchd has it loaded.
pub fn service_state() -> (bool, bool) {
    let installed = agent_plist().is_file();
    let loaded = installed
        && user_id().is_some_and(|uid| {
            quiet(Command::new("/bin/launchctl").args(["print", &format!("gui/{uid}/{AGENT_LABEL}")]))
        });
    (installed, loaded)
}

/// Ask launchd to run the hub. `kickstart` without `-k` leaves a running (busy) hub alone; an agent that
/// was unloaded (`launchctl bootout`) is loaded again, and its RunAtLoad starts the hub.
/// Ok(false): there is no agent to ask.
pub fn start_with_launchd() -> Result<bool, String> {
    let plist = agent_plist();
    if !plist.is_file() {
        return Ok(false);
    }
    let uid = user_id().ok_or("could not read this Mac user's id")?;
    let domain = format!("gui/{uid}");
    let service = format!("{domain}/{AGENT_LABEL}");
    if quiet(Command::new("/bin/launchctl").args(["kickstart", &service])) {
        return Ok(true);
    }
    if quiet(Command::new("/bin/launchctl").args(["bootstrap", &domain]).arg(&plist)) {
        return Ok(true);
    }
    Err(format!("macOS would not start the Ghost Bot hub service ({AGENT_LABEL}). Run scripts/mac/install-hub-agent.sh again."))
}

#[cfg(test)]
mod tests {
    use super::*;

    const PLIST: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>bot.groove.hub</string>
  <key>EnvironmentVariables</key><dict>
    <key>HERMES_HOME</key>
    <string>/Users/me/GhostHermes</string>
    <key>PYTHONIOENCODING</key><string>utf-8</string>
  </dict>
</dict></plist>"#;

    #[test]
    fn reads_hermes_home_from_agent_plist() {
        assert_eq!(hermes_home_from_plist(PLIST), Some(PathBuf::from("/Users/me/GhostHermes")));
    }

    #[test]
    fn plist_without_hermes_home_gives_none() {
        assert_eq!(hermes_home_from_plist("<plist><dict><key>Label</key><string>x</string></dict></plist>"), None);
        assert_eq!(hermes_home_from_plist("<key>HERMES_HOME</key><string>  </string>"), None);
    }

    #[test]
    fn plist_escapes_are_undone() {
        let xml = "<key>HERMES_HOME</key><string>/Users/me/A &amp; B</string>";
        assert_eq!(hermes_home_from_plist(xml), Some(PathBuf::from("/Users/me/A & B")));
    }

    #[test]
    fn agent_install_wins_over_environment() {
        let got = choose_hermes_home(Some(PathBuf::from("/a")), Some("/b".into()));
        assert_eq!(got, Some(PathBuf::from("/a")));
    }

    #[test]
    fn environment_used_without_agent() {
        assert_eq!(choose_hermes_home(None, Some("/b".into())), Some(PathBuf::from("/b")));
    }

    #[test]
    fn never_guesses_dot_hermes() {
        assert_eq!(choose_hermes_home(None, None), None);
        assert_eq!(choose_hermes_home(None, Some(" ".into())), None);
    }
}
