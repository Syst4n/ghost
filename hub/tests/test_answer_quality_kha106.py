"""KHA-106 answer quality vs OpenBot: live-web questions keep their thinking, and every turn carries today's date."""
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import app, router  # noqa: E402

LOOKUPS = ("Copenhagen weather tomorrow", "is the National Museum open today?", "Tivoli hours today",
           "check why my Oslo to Copenhagen flight is delayed", "ECB DKK and USD rates today", "is it raining in Tokyo",
           "who won the F1 title?", "any news about the metro strike?")
HOME = ("turn on the lights", "are the lights on?", "set a timer for 5", "play some jazz", "hi", "what time is it",
        "remind me tomorrow at 9", "what is playing now", "check the lights", "is the fan on?")


def test_live_web_questions_are_lookups_and_never_simple():
    for text in LOOKUPS:
        assert router.lookup(text), text
        assert not router.simple_command(text), text
        assert router.thinking_for(text, "fast")[0] == "medium", text


def test_home_and_small_talk_stay_simple():
    for text in HOME:
        assert not router.lookup(text), text
        assert router.simple_command(text), text


def test_hard_still_wins_over_lookup():
    assert router.thinking_for("think hard: why is my flight delayed", "fast")[0] == "high"


def test_lookup_floor_raises_low_and_unset_but_not_a_composer_pick():
    text = "is the National Museum open today?"
    for level in ("", "off", "low"):
        assert app.lookup_floor(level, False, text) == "medium"
    assert app.lookup_floor("high", False, text) == "high"
    assert app.lookup_floor("low", True, text) == "low"
    assert app.lookup_floor("low", False, "turn on the lights") == "low"


def test_now_note_names_the_day_and_hides_in_the_apps():
    note = app.now_note(1797150000)  # a fixed moment in December 2026
    assert note.startswith("[Groove now: ") and "2026" in note and "December" in note
    assert "\n" not in note and note.endswith("]")
    # app/src/lib/chat.ts and chat_search.py hide one-line hub notes with this pattern.
    assert re.fullmatch(r"\[Groove [A-Za-z ]{2,40}: [^\n]*\]", note)


def test_the_time_note_has_utc_so_a_bot_can_work_out_another_place() -> None:
    """KHA-145: with only the local time, bots said 12:00 for another city at 13:00."""
    note = app.now_note(1798102800)  # 24 December 2026, 09:00 UTC
    assert "Thursday 09:00 UTC" in note and "\n" not in note
