"""KHA-93: bots default to the saved Ghost Bot browser; a one-time move takes bots off throwaway profiles."""
from __future__ import annotations

import asyncio
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from groove_hub import abilities, app, guard  # noqa: E402


def test_default_browser_mode_is_the_saved_profile() -> None:
    assert guard.DEFAULTS["browser"] == "own"


def _run(modes: dict[str, str], mark: Path) -> tuple[dict, list]:
    moved: list = []

    async def roster(**_kw):
        return [{"name": name} for name in modes]

    def set_browser(profile, mode):
        moved.append((profile, mode))
        modes[profile] = mode

    with patch.object(app, "SAVED_BROWSER_MARK", mark), \
         patch.object(app, "STATE_DIR", mark.parent), \
         patch.object(app, "roster_rows", side_effect=roster), \
         patch.object(abilities, "browser_state", side_effect=lambda p: {"mode": modes[p]}), \
         patch.object(abilities, "set_browser", side_effect=set_browser):
        return asyncio.run(app.saved_browser_once()), moved


def test_moves_fresh_bots_once_and_keeps_others() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        mark = Path(tmp) / "done"
        modes = {"default": "fresh", "charles": "own", "connor": "chrome"}
        results, moved = _run(modes, mark)
        assert results == {"default": "moved", "charles": "kept", "connor": "kept"}
        assert moved == [("default", "own")]
        assert mark.is_file()
        # A later choice of "fresh" survives the next hub start.
        modes["charles"] = "fresh"
        results, moved = _run(modes, mark)
        assert results == {} and moved == []
