"""KHA-97: questions about numbers that change get a note to read them at the official source, with its date."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import abilities  # noqa: E402


def _notes(text, monkeypatch):
    monkeypatch.setattr(abilities, "settings", lambda _p: {"planning": "off", "editBots": "block"})
    notes, _files = abilities.turn_notes("dana", text, [], [], [], "fresh")
    return notes


def test_rates_prices_scores_and_weather_get_the_note(monkeypatch):
    for text in ("What are the ECB DKK and USD rates today?", "EUR to DKK", "bitcoin price", "Apple share price",
                 "who won, what was the score?", "Copenhagen weather tomorrow", "is my flight delayed?",
                 "how much is gold today"):
        assert abilities.LIVE_NOTE in _notes(text, monkeypatch), text


def test_plain_questions_do_not(monkeypatch):
    for text in ("When did Lithuania join the euro?", "write a poem about the sea", "turn on the lights"):
        assert abilities.LIVE_NOTE not in _notes(text, monkeypatch), text


def test_the_note_asks_for_the_source_and_its_date():
    assert "official source" in abilities.LIVE_NOTE and "date and time" in abilities.LIVE_NOTE
    assert "eurofxref-daily.xml" in abilities.LIVE_NOTE
