"""KHA-107: outward actions (send, post, buy, pay, delete, message people) always need Owner's OK first."""
from pathlib import Path

from groove_hub import app


def test_notes_require_owner_ok_for_outward_actions():
    source = Path(app.__file__).read_text(encoding="utf-8")
    assert app.NOTES_VERSION >= 73
    assert "needs Owner's clear OK in this chat first, even when he asked for it" in source
    assert "do it without asking again" not in source
