"""Teammates from threads (KHA-75). Run: python -m pytest tests/test_kha75.py"""
import importlib.util
from pathlib import Path

from groove_hub import abilities, thread_plugin
from groove_hub.threads import SESSION_PREFIX

PLUGIN = Path(__file__).resolve().parent.parent / "hermes_plugins" / "ghost-threads" / "__init__.py"
TEAM = [{"profile": "default", "name": "Mira Vale"}, {"profile": "cody-mcgill", "name": "Cody McGill"},
        {"profile": "casey-olive", "name": "Casey Olive"}]


def _plugin():
    spec = importlib.util.spec_from_file_location("ghost_threads_test", PLUGIN)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_a_thread_counts_as_the_bot_chat_for_message_agent_only_by_its_prefix():
    mod = _plugin()
    assert mod.THREAD_PREFIX == SESSION_PREFIX
    assert mod.thread_title("Task: 1a2b", "Bot Chat") == "Bot Chat"
    assert mod.thread_title("Bot Chat", "Bot Chat") == "Bot Chat"
    assert mod.thread_title("Something else", "Bot Chat") == "Something else"
    assert mod.thread_title("", "Bot Chat") == ""


def test_named_teammates_get_their_exact_target():
    note = abilities.team_note("default", "ask cody and casey about their favorite mma fighters", TEAM)
    assert "Cody McGill = cody-mcgill" in note and "Casey Olive = casey-olive" in note
    assert "Mira" not in note  # not herself
    assert "Mira Vale = hermes" in abilities.team_note("cody-mcgill", "ask Mira", TEAM)
    assert abilities.team_note("default", "plan a day in riga", TEAM) == ""
    assert abilities.team_note("default", "a disconnected cable", TEAM) == ""  # "cody" only as a whole word


def test_the_plugin_goes_to_every_bot(tmp_path):
    (tmp_path / "profiles" / "cody").mkdir(parents=True)
    (tmp_path / "profiles" / "cody" / "config.yaml").write_text("x")
    (tmp_path / "profiles" / "stray").mkdir()
    assert [p for p, _ in thread_plugin.homes(tmp_path)] == ["default", "cody"]
    assert thread_plugin.copy_into(tmp_path) is True
    assert (tmp_path / "plugins" / "ghost-threads" / "plugin.yaml").is_file()
    assert thread_plugin.copy_into(tmp_path) is False


def test_short_title_keeps_only_a_usable_name():
    from groove_hub.threads import short_title
    assert short_title('"Favorite MMA fighters."') == "Favorite MMA fighters"
    assert short_title("Title: one-day riga plan\nextra") == "One-day riga plan"
    assert short_title("") == ""
    assert short_title("word " * 12) == ""
