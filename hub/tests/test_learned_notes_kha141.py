"""KHA-141: what a bot learned about its owner is always in its notes, and a fact that stopped being true is replaced."""
from __future__ import annotations

import json
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import app, example_router  # noqa: E402
from groove_hub.expert import learned  # noqa: E402


def item(text: str) -> dict:
    return {"kind": "likes", "text": text}


def test_only_this_bots_lines_are_in_its_notes(tmp_path):
    learned.save(tmp_path, "coach", "Coach", [item("Rows twice a week")])
    learned.save(tmp_path, "chef", "Chef", [item("Hates tofu")])
    assert "Rows twice a week" in learned.notes_text(tmp_path, "coach") and "tofu" not in learned.notes_text(tmp_path, "coach")


def test_a_new_bot_asks_instead_of_assuming(tmp_path):
    text = learned.notes_text(tmp_path, "coach")
    assert "Nothing yet" in text and "never assume where they live" in text


def test_the_newest_lines_stay_when_there_are_too_many(tmp_path):
    learned.save(tmp_path, "coach", "Coach", [item(f"Fact number {i} " + "x" * 150) for i in range(100)])
    text = learned.notes_text(tmp_path, "coach")
    assert "Fact number 99 " in text and "Fact number 1 " not in text and len(text) < learned.NOTES_CHARS + 500


def test_the_operating_notes_carry_them_with_the_owners_name(tmp_path, monkeypatch):
    learned.save(tmp_path, "coach", "Coach", [item("Rows twice a week")])
    monkeypatch.setattr(app, "KNOWLEDGE", tmp_path)
    monkeypatch.setattr(app, "write_guides", lambda _p: None)
    monkeypatch.setattr(app, "owner_first_name", lambda: "Robin")
    notes = app.operating_notes("coach")
    assert "What you have learned about Robin in your own job" in notes and "Rows twice a week" in notes


def test_a_changed_page_changes_the_stamp(tmp_path):
    before = learned.stamps(tmp_path)
    learned.save(tmp_path, "coach", "Coach", [item("Rows twice a week")])
    assert before == {} and learned.stamps(tmp_path) != before


def test_moving_house_replaces_the_shared_fact(tmp_path):
    seen = []

    def ask(_system, user):
        seen.append(user)
        return json.dumps({"replace": [{"line": "F2", "text": "Lives in Lyon", "quote": "I moved to Lyon"},
                                       {"line": "F9", "text": "Lives in Lyon", "quote": "I moved to Lyon"},
                                       {"line": "F1", "text": "Works as a pilot", "quote": "I am a pilot"}]})

    got = learned.learn(ask, tmp_path, "coach", "Coach", "training", "Robin", [{"his": "I moved to Lyon last week", "before": ""}],
                        ["Works as a nurse", "Lives in Paris"])
    assert "F2. Lives in Paris" in seen[0]
    assert got["outdated"] == {"Lives in Paris": "Lives in Lyon"}  # a made-up quote and an unknown number change nothing
    assert got["saved"] == [] and got["shared"] == []


def test_the_owners_own_examples_help_sauron_and_the_name_is_never_a_word(tmp_path):
    (tmp_path / "cards").mkdir()
    (tmp_path / "cards" / "chef.yaml").write_text("id: chef\nteam: t\nowns:\n  - food for {owner}\nexamples:\n  - a recipe\n", encoding="utf-8")
    (tmp_path / "route-examples.local.yaml").write_text("chef:\n  - my gran's stew\n  - a recipe\n", encoding="utf-8")
    card = example_router.load_cards(tmp_path / "cards")["chef"]
    assert card["examples"] == ["a recipe", "my gran's stew"] and "{owner}" not in card["owns"][0]


def test_a_routines_report_is_not_the_owner_talking(tmp_path):
    with sqlite3.connect(tmp_path / "state.db") as db:
        db.execute("CREATE TABLE sessions (id TEXT, title TEXT)")
        db.execute("CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT)")
        db.execute("INSERT INTO sessions VALUES ('s', 'Bot Chat')")
        db.executemany("INSERT INTO messages (session_id, role, content) VALUES ('s', 'user', ?)",
                       [("Cronjob Response: Coach: morning\n(job_id: 1)\n-------------\n\nYou like running at dawn.",), ("i hate burpees",)])
    end, words = learned.new_words(tmp_path / "state.db", 0)
    assert end == 2 and [w["his"] for w in words] == ["i hate burpees"]
