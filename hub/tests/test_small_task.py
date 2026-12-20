"""Small tasks stay with the bot that was asked (20 Dec 2026: quick lookups went straight to a teammate)."""
import sys
import types

try:  # abilities imports Hermes' paths helper; the note itself doesn't need it, so the cloud uses a stand-in
    import hermes_constants  # noqa: F401
except ImportError:
    stub = types.ModuleType("hermes_constants")
    stub.reset_hermes_home_override = stub.set_hermes_home_override = lambda *a, **k: None
    stub.get_hermes_home = lambda: "."
    sys.modules["hermes_constants"] = stub

from groove_hub import abilities  # noqa: E402


def test_quick_asks_get_the_small_task_line():
    for text in ("Git me photos of the following skins in cs2: Point disarry / Frontside misty",
                 "Check amazon for me for rtx 5070", "what's the weather tomorrow?"):
        assert abilities.small_task_note(text, 5) == abilities.SMALL_TASK_NOTE, text


def test_chat_errands_long_asks_and_lone_bots_dont():
    for text in ("good morning there", "thanks a lot", "hi", "order me the rtx 5070 from amazon",
                 "compare these three laptops for me", "word " * 40):
        assert abilities.small_task_note(text, 5) == "", text
    assert abilities.small_task_note("Check amazon for me for rtx 5070", 1) == ""
