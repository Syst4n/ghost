"""Mac notifications (mac_notify.py) and whole-Mac take-over input (desktop_mac.py), without touching the Mac:
the helper, AppleScript and CoreGraphics calls are replaced by fakes.

Runs under pytest or on its own (`python tests/test_mac_modules.py`, as scripts/test.sh does).
"""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import mac_notify  # noqa: E402

IS_MAC = sys.platform == "darwin"
if IS_MAC:
    from groove_hub import desktop_mac  # noqa: E402  (loads CoreGraphics, so a Mac only)


# --------------------------------------------------------------------------------------------- notifications

def test_notification_arguments_are_cleaned_and_cut():
    calls = []
    with patch.object(mac_notify, "IS_MAC", True), \
            patch.object(mac_notify, "_run_helper", side_effect=lambda args, t: calls.append(args) or (0, "")):
        assert mac_notify.show("gh/ost;rm -rf", "T" * 300, "B" * 900, None, silent=True) == (0, "shown")
    args = calls[0]
    assert args[args.index("--profile") + 1] == "ghostrm-rf"
    assert len(args[args.index("--title") + 1]) == 120
    assert len(args[args.index("--body") + 1]) == 400
    assert "--silent" in args and "--image" not in args


def test_a_notification_picture_is_sent_only_when_it_exists():
    calls = []
    with tempfile.NamedTemporaryFile(suffix=".png") as picture, patch.object(mac_notify, "IS_MAC", True), \
            patch.object(mac_notify, "_run_helper", side_effect=lambda args, t: calls.append(args) or (0, "shown")):
        mac_notify.show("ghost", "Ghost", "hi", Path(picture.name))
        mac_notify.show("ghost", "Ghost", "hi", Path(picture.name + ".gone"))
    assert calls[0][calls[0].index("--image") + 1] == picture.name
    assert "--image" not in calls[1]


def test_without_the_helper_notifications_use_applescript():
    with patch.object(mac_notify, "IS_MAC", True), patch.object(mac_notify, "_run_helper", return_value=(127, "")), \
            patch.object(mac_notify, "_fallback", return_value=(0, "shown (Script Editor)")) as fallback:
        assert mac_notify.show("ghost", "Ghost", "hello", None) == (0, "shown (Script Editor)")
    fallback.assert_called_once_with("Ghost", "hello")


def test_applescript_text_is_quoted_safely():
    assert mac_notify._applescript_text('say "hi" \\ bye') == '"say \\"hi\\" \\\\ bye"'


def test_notification_permission_answers():
    with patch.object(mac_notify, "IS_MAC", True):
        with patch.object(mac_notify, "_run_helper", return_value=(127, "")):
            assert mac_notify.permission() == "missing"
        with patch.object(mac_notify, "_run_helper", return_value=(0, "checking\nauthorized")):
            assert mac_notify.permission() == "authorized"
        with patch.object(mac_notify, "_run_helper", return_value=(3, "boom")):
            assert mac_notify.permission() == "unknown"
    with patch.object(mac_notify, "IS_MAC", False):
        assert mac_notify.permission() == "unsupported"
        assert mac_notify.show("ghost", "t", "b", None) == (1, "not a Mac")


def test_an_explicit_helper_is_looked_for_first():
    with patch.dict(os.environ, {"GROOVE_NOTIFIER": "/tmp/Custom.app"}):
        assert mac_notify.helper_paths()[0] == Path("/tmp/Custom.app")


# ------------------------------------------------------------------------------------- take-over input (Mac)

TWO_SCREENS = [(0, 0, 1440, 900), (1440, 0, 3360, 1080)]


def _screens():
    return patch.object(desktop_mac, "screens", return_value=TWO_SCREENS)


def test_a_spot_on_one_screen_maps_onto_the_whole_desktop():
    if not IS_MAC:
        return
    with _screens():
        assert desktop_mac.virtual() == (0, 0, 3360, 1080)
        x, y = desktop_mac.on_desktop(0.0, 0.0, TWO_SCREENS[1])
        assert round(x * 3359) == 1440 and y == 0
        x, y = desktop_mac.on_desktop(5.0, -1.0, TWO_SCREENS[0])  # out of range is held to the screen
        assert round(x * 3359) == 1439 and y == 0


def test_a_quick_second_click_in_the_same_place_is_a_double_click():
    if not IS_MAC:
        return
    desktop_mac._last_click.update(at=0.0, count=0, where=(0.0, 0.0))
    here, there = desktop_mac.CGPoint(100, 100), desktop_mac.CGPoint(400, 400)
    with patch.object(desktop_mac.time, "monotonic", side_effect=[10.0, 10.2, 10.3, 20.0]):
        assert desktop_mac._click_count(here) == 1
        assert desktop_mac._click_count(here) == 2
        assert desktop_mac._click_count(there) == 1
        assert desktop_mac._click_count(there) == 1  # too late for a double-click


def test_the_wheel_scrolls_the_way_the_page_moves_and_is_capped():
    if not IS_MAC:
        return
    with _screens(), patch.object(desktop_mac, "_send_mouse"), patch.object(desktop_mac, "_send_scroll") as scroll:
        desktop_mac.mouse("wheel", 0.5, 0.5, dx=30, dy=5000)
    scroll.assert_called_once_with(-1200, -30)


def test_dragging_sends_drag_events_while_a_button_is_held():
    if not IS_MAC:
        return
    sent = []
    with _screens(), patch.object(desktop_mac, "_send_mouse", side_effect=lambda kind, *a: sent.append(kind)):
        desktop_mac.mouse("down", 0.1, 0.1)
        desktop_mac.mouse("move", 0.2, 0.2)
        desktop_mac.mouse("up", 0.2, 0.2)
        desktop_mac.mouse("move", 0.3, 0.3)
    assert sent == [desktop_mac.LEFT_DOWN, desktop_mac.LEFT_DRAGGED, desktop_mac.LEFT_UP, desktop_mac.MOVED]


def test_named_keys_are_sent_and_unknown_ones_ignored():
    if not IS_MAC:
        return
    with patch.object(desktop_mac, "_send_key") as send:
        desktop_mac.key("Enter")
        desktop_mac.key("NoSuchKey")
    send.assert_called_once_with(36)


def test_typing_goes_through_the_helper_when_ghost_bot_may_type():
    if not IS_MAC:
        return

    class Helper:
        typed: list[str] = []

        def type_text(self, text):
            self.typed.append(text)
            return True

    helper = Helper()
    with patch.object(desktop_mac, "_helper_input", return_value=helper), patch.object(desktop_mac, "_post") as post:
        desktop_mac.type_text("hello\nworld")
    assert helper.typed == ["hello\nworld"]
    post.assert_not_called()


def test_without_the_helper_a_new_line_presses_return():
    if not IS_MAC:
        return
    with patch.object(desktop_mac, "_helper_input", return_value=None), patch.object(desktop_mac, "_post"), \
            patch.object(desktop_mac, "key") as key:
        desktop_mac.type_text("a\nb")
    key.assert_called_once_with("Enter")


def main() -> int:
    tests = [(name, fn) for name, fn in globals().items() if name.startswith("test_") and callable(fn)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
        except Exception as exc:  # noqa: BLE001 - report every failure, then fail the run
            failed += 1
            print(f"FAIL {name}: {type(exc).__name__}: {exc}")
    print(f"{len(tests) - failed}/{len(tests)} Mac module checks pass")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
