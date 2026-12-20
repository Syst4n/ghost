"""Tests for the job-card checker (KHA-130). Run: ~/GhostHermes/hermes-agent/venv/bin/python -m pytest scripts/bots"""
from __future__ import annotations

import copy

import cards as C

TEAMS = C.load_teams()
CARDS = C.load_cards()


def by(cid: str, cards: list[dict]) -> dict:
    return next(c for c in cards if c["id"] == cid)


def test_real_cards_pass():
    assert C.check(CARDS, TEAMS) == []
    assert len(CARDS) == 12 and len(TEAMS["teams"]) == 6  # + Buyer, Shopping (KHA-133)


def test_every_team_has_one_lead():
    for t in TEAMS["teams"]:
        assert sum(c["lead"] for c in CARDS if c["team"] == t["id"]) == 1


def test_shared_example_is_an_error():
    cards = copy.deepcopy(CARDS)
    by("chef", cards)["examples"].append(by("coach", cards)["examples"][0])
    assert any("also on" in e for e in C.check(cards, TEAMS))


def test_overlapping_jobs_are_an_error():
    cards = copy.deepcopy(CARDS)
    by("writer", cards)["owns"] = list(by("strategist", cards)["owns"])
    assert any("overlap" in e for e in C.check(cards, TEAMS))


def test_two_leads_in_a_team_is_an_error():
    cards = copy.deepcopy(CARDS)
    by("chef", cards)["lead"] = True
    assert any("exactly one lead" in e for e in C.check(cards, TEAMS))


def test_handing_to_an_unknown_bot_is_an_error():
    cards = copy.deepcopy(CARDS)
    by("chef", cards)["hands_to"] = {"dana": "x"}
    assert any("not a bot" in e for e in C.check(cards, TEAMS))


def test_soul_has_job_section_and_keeps_notes_block():
    soul = C.render_soul(by("coach", CARDS), CARDS, TEAMS, C.load_base())
    assert "## Your job\n- training" in soul and "always ask khalil first" in soul.lower()
    old = "# Old\n\n<!-- groove:notes -->\nnotes\n<!-- /groove:notes -->\n"
    merged = C.with_old_notes(soul, old)
    assert merged.startswith("# Coach") and merged.endswith("<!-- /groove:notes -->\n") and "# Old" not in merged


def test_soul_never_contains_a_feed_link():
    for c in CARDS:
        assert "webcal" not in C.render_soul(c, CARDS, TEAMS, C.load_base()).lower()
