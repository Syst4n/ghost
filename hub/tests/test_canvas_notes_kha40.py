"""KHA-40 (10 Dec 2026): every bot's notes explain the Canvas and its canvas block.
Run: python -m pytest tests/test_canvas_notes_kha40.py"""
from __future__ import annotations

import os
import re
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("GROOVE_STATE_DIR", tempfile.mkdtemp())

from groove_hub import app  # noqa: E402


def test_notes_explain_the_canvas_block() -> None:
    # KHA-98: the Canvas details moved to a guide file the notes point to.
    notes = app._operating_notes("default")
    assert "Canvas" in notes and "canvas.md" in notes
    guide = app._guides("default")["canvas.md"]
    assert "### Canvas" in guide
    blocks = re.findall(r"```canvas\n(.*?)```", guide, re.S)
    assert len(blocks) == 2
    chart = dict(line.split(": ", 1) for line in blocks[1].strip().splitlines())
    assert chart["chart"] in {"bar", "line", "pie", "progress"}
    assert len(chart["labels"].split(", ")) == len(chart["values"].split(", "))


def test_notes_version_bumped_so_bots_get_the_new_notes() -> None:
    assert app.NOTES_VERSION >= 68
