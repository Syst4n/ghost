"""The cheap OpenRouter model answers only while the ChatGPT window is used up (KHA-134)."""
from groove_hub import backup_model as b

CODEX = {"provider": "openai-codex", "model": "gpt-6.1-terra"}


def usage(session, weekly=10, session_end=2000.0, weekly_end=900000.0):
    return {"windows": [{"usedPercent": session, "resetAt": session_end}, {"usedPercent": weekly, "resetAt": weekly_end}]}


def test_only_a_used_up_window_brings_in_the_backup():
    assert b.back_at(usage(99), now=1000) is None
    assert b.back_at(usage(100), now=1000) == 2000
    assert b.back_at(usage(100), now=2001) is None  # it has reset since the reading
    assert b.back_at(usage(100, weekly=100), now=1000) == 900000  # both used up: the later one counts
    assert b.back_at(None) is None and b.back_at({"available": False}) is None


def test_the_buyer_and_bots_on_other_providers_never_switch():
    assert b.applies("coach", CODEX, 2000.0)
    assert not b.applies("coach", CODEX, None)
    assert not b.applies("buyer", CODEX, 2000.0)
    assert not b.applies("coach", {"provider": "ollama", "model": "x"}, 2000.0)
    assert not b.applies("coach", None, 2000.0)


def test_a_fresh_reading_is_waited_for_only_near_the_limit():
    assert b.near(usage(90)) and not b.near(usage(89)) and not b.near(None)


def test_backup_answers_say_so():
    assert "Backup" in b.line(2000.0) and "Backup answer" in b.note(2000.0) and b.RESEARCH_LINE.startswith("*Backup answer")
    assert b.USED_UP.search("Error 429: usage_limit_reached") and not b.USED_UP.search("Request timed out")


def test_each_bot_can_have_its_own_backup_or_none():
    """1 Jan 2027: picked in the bot's model panel."""
    assert b.chosen(None) == b.chosen({"mode": "single"}) == b.MODEL
    assert b.chosen({"backup": {"provider": "anthropic", "model": "claude-sonnet-5-6"}}) == {"provider": "anthropic", "model": "claude-sonnet-5-6"}
    assert b.chosen({"backup": {"provider": "none", "model": ""}}) is None
    assert b.check({}) == {} and b.check({"provider": "none"}) == {"provider": "none", "model": ""}
    for bad in ({"provider": "openrouter"}, {"provider": b.PRIMARY, "model": "gpt-6.2-sol"}):
        try:
            b.check(bad)
        except ValueError:
            continue
        raise AssertionError(bad)
