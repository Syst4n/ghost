"""Tests for the job-card checker (KHA-130). Run: ~/GhostHermes/hermes-agent/venv/bin/python -m pytest scripts/bots"""
from __future__ import annotations

import json
import copy
import re

import yaml

import cards as C

TEAMS = C.load_teams()
CARDS = C.load_cards()


def by(cid: str, cards: list[dict]) -> dict:
    return next(c for c in cards if c["id"] == cid)


def test_real_cards_pass():
    assert C.check(CARDS, TEAMS) == []
    assert len(CARDS) == 13 and len(TEAMS["teams"]) == 6  # + Buyer, Shopping (KHA-133), Advisor (KHA-142)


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
    soul = C.render_soul(by("coach", CARDS), CARDS, TEAMS, C.load_base(), "Robin")
    assert "## Your job\n- training" in soul and "always ask robin first" in soul.lower()
    old = "# Old\n\n<!-- groove:notes -->\nnotes\n<!-- /groove:notes -->\n"
    merged = C.with_old_notes(soul, old)
    assert merged.startswith("# Coach") and merged.endswith("<!-- /groove:notes -->\n") and "# Old" not in merged


def test_soul_never_contains_a_feed_link():
    for c in CARDS:
        assert "webcal" not in C.render_soul(c, CARDS, TEAMS, C.load_base()).lower()


def test_the_shipped_bots_know_nobody():
    """KHA-141: the cards fit anyone. No name, no he or she, no time zone; the owner's name is filled in."""
    for c in CARDS:
        soul = C.render_soul(c, CARDS, TEAMS, C.load_base(), "Robin")
        assert "{owner}" not in soul and "Robin" in soul
        assert not re.search(r"\b(he|him|his|she|her|hers)\b|\bEurope/", soul, re.IGNORECASE), c["_file"]


def test_schedules_say_the_owners_own_zone_when_set():
    card = by("recall", CARDS)
    assert "(local time)" in C.render_soul(card, CARDS, TEAMS, "")
    assert "(Europe/Paris time)" in C.render_soul(card, CARDS, TEAMS, "", zone="Europe/Paris")


def test_every_tool_a_card_names_is_in_the_repo():
    for c in CARDS:
        for name in c.get("tools") or []:
            assert (C.ROOT / "scripts" / "bots" / name).is_file(), name


def test_when_a_card_says_whose_job_it_is_that_bot_exists_and_is_in_its_hand_overs():
    """KHA-140: "never: meals (Chef)" without a hand-over to Chef leaves the bot stuck with it."""
    ids = {c["name"]: c["id"] for c in CARDS}
    for c in CARDS:
        for line in c["never"]:
            for group in re.findall(r"\(([^()]*)\)", line):
                for name in (n for n in ids if re.search(rf"(?<!Study )\b{n}\b", group)):
                    assert ids[name] in c["hands_to"], f"{c['name']}: {line!r} but no hand-over to {name}"


def test_no_example_message_belongs_to_two_bots():
    seen: dict[str, str] = {}
    more = yaml.safe_load((C.BOTS / "route-examples.yaml").read_text(encoding="utf-8"))
    for bot, text in [(c["id"], e) for c in CARDS for e in c["examples"]] + [(b, t) for b, ts in more.items() for t in ts]:
        key = re.sub(r"\W+", " ", text.lower()).strip()
        assert seen.setdefault(key, bot) == bot, f"{text!r} is on {seen[key]} and {bot}"


def test_a_bot_runs_tools_only_from_its_own_folder():
    """Another bot's folder in a command counts as changing that bot, so it waits for the owner's OK (20:00 review, 24 Dec 2026)."""
    for c in C.load_cards():
        used = re.findall(r"~/GhostHermes/profiles/([\w-]+)/bin/([\w.]+)", json.dumps(c))
        assert all(profile == c["id"] and tool in c["tools"] for profile, tool in used), c["id"]
