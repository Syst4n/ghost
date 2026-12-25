"""The computer's time zone says which saved home town "near me" means (KHA-150)."""
import pytest

from groove_hub import abilities, here
from groove_hub.expert import desk

FACTS = ["Lives in Riga, Latvia. Times are Europe/Riga unless said otherwise.", "Likes tea in Paris, France.", "When in Norway, stays in Bergen, Norway."]
TABLES = {"zone.tab": [["NO", "+5955+01045", "Europe/Oslo"], ["LV", "+5657+02406", "Europe/Riga"], ["DE", "+5230+01322", "Europe/Berlin"]],
          "iso3166.tab": [["NO", "Norway"], ["LV", "Latvia"], ["DE", "Germany"]]}


@pytest.fixture(autouse=True)
def tables(monkeypatch):
    here.country.cache_clear()
    monkeypatch.setattr(here, "_rows", lambda name: TABLES[name])
    monkeypatch.setattr(here, "_facts", lambda: FACTS)
    monkeypatch.setenv("TZ", "Europe/Oslo")
    yield
    here.country.cache_clear()


@pytest.mark.parametrize(("zone", "town"), [("Europe/Oslo", "Bergen, Norway"), ("Europe/Riga", "Riga, Latvia"), ("Europe/Berlin", ""), ("Nowhere/Else", "")])
def test_the_time_zone_picks_the_town(monkeypatch, zone, town):
    monkeypatch.setenv("TZ", zone)
    assert here.town(FACTS) == town


def test_a_trip_is_noticed_without_a_restart(monkeypatch, tmp_path):
    monkeypatch.delenv("TZ")
    monkeypatch.setattr(here, "CLOCK", tmp_path / "localtime")
    for zone, town in (("Europe/Riga", "Riga, Latvia"), ("Europe/Oslo", "Bergen, Norway")):
        here.CLOCK.unlink(missing_ok=True)
        here.CLOCK.symlink_to(f"/var/db/timezone/zoneinfo/{zone}")
        assert here.town(FACTS) == town


@pytest.mark.parametrize("said", ["is there a pharmacy open near me", "where can I buy a phone charger", "what time does Willys close today", "a good restaurant for tonight",
                                  "närmaste apotek", "what's the weather tomorrow?", "do I need an umbrella", "blir det regn, hur blir vädret", "which gyms are open now"])
def test_a_question_about_something_nearby_names_the_town(said):
    assert "Bergen, Norway" in here.note(said)


@pytest.mark.parametrize("said", ["what is the capital of Peru", "explain local storage in the browser", "summarise lecture 3", "write a poem", "remind me at 8"])
def test_other_messages_get_no_note(said):
    assert here.note(said) == ""


def test_no_town_that_fits_means_no_note(monkeypatch):
    monkeypatch.setenv("TZ", "Europe/Berlin")
    assert here.note("pharmacy near me") == "" and here.known_line(FACTS) == []


def test_the_note_goes_with_the_message(monkeypatch):
    monkeypatch.setattr(abilities, "settings", lambda _p: {"planning": "off", "editBots": "block"})
    notes, _ = abilities.turn_notes("x", "is there a pharmacy near me", [], [], [], "")
    assert any(n.startswith("[Groove place:") and "Bergen" in n for n in notes)


def test_look_ups_know_the_town(tmp_path):
    jobs = []

    async def team():
        return []

    async def worker(job, *_a):
        jobs.append(job)
        return {"error": "x"}
    run = desk.Desk({}, tmp_path, lambda _p: tmp_path, lambda: "Sam", lambda: FACTS, None, team, None, None, None, lambda: [], root=tmp_path)
    run._worker, run._log = worker, lambda *_a: None

    async def backup(_p):
        return ""
    run._backup = backup
    import asyncio
    asyncio.run(run._quick("x", "opening hours of the pharmacy", "s"))
    assert "- Is most likely in Bergen, Norway right now" in jobs[0]["known"]
