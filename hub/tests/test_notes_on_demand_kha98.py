"""KHA-98: job-specific notes live in guide files; SOUL keeps pointers and the hub points at the guide on the turns
that need it. Run: python -m pytest tests/test_notes_on_demand_kha98.py"""
from __future__ import annotations

import os
import re
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("GROOVE_STATE_DIR", tempfile.mkdtemp())

from groove_hub import app  # noqa: E402


def test_notes_are_much_shorter_and_point_at_every_guide() -> None:
    notes = app._operating_notes("default")
    assert len(notes) < 26000  # was ~39,000 characters (~9,800 tokens) in v70
    for name in app._guides("default"):
        assert name in notes, name


def test_guides_keep_the_moved_rules() -> None:
    guides = app._guides("default")
    assert "```map" in guides["cards.md"] and "```product" in guides["cards.md"] and "page.tsx" in guides["cards.md"]
    assert "fill-card" in guides["browser-and-vault.md"] and "takeover --desktop" in guides["browser-and-vault.md"]
    assert "login --site" in guides["browser-and-vault.md"] and "stealth" in guides["browser-and-vault.md"]
    assert "workflow_save" in guides["workflows.md"]
    assert "create" in guides["team-setup.md"] and "set-job" in guides["team-setup.md"]
    for text in guides.values():
        assert not re.search(r"\{[A-Za-z_][A-Za-z_.()' ,]*\}", text), "an f-string field was left unfilled"


def test_write_guides_writes_files(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(app, "guides_dir", lambda _p: tmp_path / "guides")
    monkeypatch.setattr(app, "profile_home", lambda _p: tmp_path)  # a bot without a folder gets no guides
    app.write_guides("default")
    assert sorted(f.name for f in (tmp_path / "guides").iterdir()) == sorted(app._guides("default"))


def test_guide_notes_only_on_turns_that_need_them() -> None:
    assert "cards.md" in app.guide_notes("default", "find me the cheapest Sony headphones")[0]
    assert "browser-and-vault.md" in app.guide_notes("default", "sign in to my noon account")[0]
    assert "workflows.md" in app.guide_notes("default", "every Monday send me the weather")[0]
    assert "team-setup.md" in app.guide_notes("default", "create a bot for my taxes")[0]
    assert app.guide_notes("default", "hi") == []
    assert app.guide_notes("default", "what is 15% of 240") == []
    note = app.guide_notes("default", "send me the location of Example Bistro")[0]
    assert re.fullmatch(r"\[Groove [A-Za-z ]{2,40}: [^\n]*\]", note)  # hidden in the apps like other hub notes
