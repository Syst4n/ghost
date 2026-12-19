"""KHA-114: on a Mac, stealth browsing runs hidden (headless with a normal Chrome user agent), never a window."""
from __future__ import annotations

import asyncio
import json
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from groove_hub import abilities, app  # noqa: E402

AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36"


def test_mac_stealth_is_headless_with_a_normal_user_agent() -> None:
    with patch.object(app, "_stealth_hidden", return_value=True), \
         patch.object(abilities, "chrome_user_agent", return_value=AGENT):
        headed, args = app._stealth_settings(True)
    # "headed" for Hermes so it keeps the browser open between turns, but Chrome starts headless: no window
    assert headed is True and "--headless=new" in args
    assert f"--user-agent={AGENT}" in args
    assert "--disable-blink-features=AutomationControlled" in args
    assert not any(a.startswith("--window-position") for a in args)
    assert "HeadlessChrome" not in " ".join(args)


def test_mac_without_stealth_is_still_kept_open_and_hidden() -> None:
    with patch.object(app, "_stealth_hidden", return_value=True):
        assert app._stealth_settings(False) == (True, ["--headless=new"])


def test_other_computers_keep_the_off_screen_window() -> None:
    with patch.object(app, "_stealth_hidden", return_value=False):
        assert app._stealth_settings(True) == (True, app.STEALTH_ARGS)
        assert app._stealth_settings(False) == (False, [])


def test_stealth_writes_headless_and_the_args_to_hermes() -> None:
    calls: list[tuple] = []

    def hermes(*args, **_kw):
        calls.append(args)
        return 0, ""

    with patch.object(app, "_stealth_hidden", return_value=True), \
         patch.object(abilities, "chrome_user_agent", return_value=AGENT), \
         patch.object(app, "run_hermes", side_effect=hermes):
        assert app._set_browser_stealth("charles", True) is None
    written = {c[-2]: c[-1] for c in calls}
    assert written["browser.headed"] == "true"
    assert written["browser.inactivity_timeout"] == str(app.BROWSER_IDLE)
    assert f"--user-agent={AGENT}" in json.loads(written["browser.chromium_args"])


def test_user_agent_follows_the_installed_chrome() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        app_dir = Path(tmp) / "Google Chrome.app" / "Contents"
        (app_dir / "MacOS").mkdir(parents=True)
        exe = app_dir / "MacOS" / "Google Chrome"
        exe.write_text("")
        import plistlib
        with open(app_dir / "Info.plist", "wb") as fh:
            plistlib.dump({"CFBundleShortVersionString": "161.0.8200.12"}, fh)
        with patch.object(abilities, "_installed_chrome", return_value=str(exe)), patch.object(abilities.sys, "platform", "darwin"):
            agent = abilities.chrome_user_agent()
    assert agent and "Chrome/161.0.0.0" in agent and "Headless" not in agent


def _hide(headed: dict[str, bool], mark: Path) -> tuple[list, bool]:
    moved: list = []

    async def roster(**_kw):
        return [{"name": name} for name in headed if name != "default"]

    with patch.object(app, "BROWSER_HIDDEN_MARK", mark), patch.object(app, "STATE_DIR", mark.parent), \
         patch.object(app, "_stealth_hidden", return_value=True), \
         patch.object(app, "roster_rows", side_effect=roster), \
         patch.object(app, "_browser_headed", side_effect=lambda p: headed[p]), \
         patch.object(app, "_set_browser_stealth", side_effect=lambda p, on: moved.append((p, on))):
        asyncio.run(app.hide_browser_once())
    return moved, mark.is_file()


def test_headed_bots_move_to_hidden_once_and_others_stay() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        mark = Path(tmp) / "done"
        moved, done = _hide({"default": True, "charles": False, "connor": True}, mark)
        assert moved == [("default", True), ("connor", True)] and done
        again, _ = _hide({"default": True, "charles": False, "connor": True}, mark)
        assert again == []
