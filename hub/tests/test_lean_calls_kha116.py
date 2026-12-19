"""KHA-112 / KHA-116: what every model call re-sends is trimmed without removing anything a bot uses."""
from __future__ import annotations

import copy
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import abilities  # noqa: E402


def run_lean(initial: dict) -> tuple[list[str], dict]:
    state = copy.deepcopy(initial)

    def fake_edit(_profile: str, change):
        change(state)

    with mock.patch.object(abilities, "_edit_config", side_effect=fake_edit):
        changed = abilities.lean_calls("charles-oliveira")
    return changed, state


class LeanCallsTests(unittest.TestCase):
    def test_turns_off_citation_skill_delegation_and_sets_ghost_hint(self) -> None:
        changed, cfg = run_lean({"skills": {"external_dirs": ["/shared"]}, "agent": {"reasoning_effort": "low"}})
        self.assertEqual(cfg["skills"]["disabled"], ["grounded-citations"])
        self.assertEqual(cfg["skills"]["external_dirs"], ["/shared"])
        self.assertEqual(cfg["agent"]["disabled_toolsets"], ["delegation"])
        self.assertEqual(cfg["agent"]["reasoning_effort"], "low")
        self.assertIn("Markdown", cfg["platform_hints"]["cli"]["replace"])
        self.assertEqual(len(changed), 3)

    def test_second_run_changes_nothing(self) -> None:
        _, cfg = run_lean({})
        changed, again = run_lean(cfg)
        self.assertEqual(changed, [])
        self.assertEqual(again, cfg)

    def test_keeps_owner_lists_and_own_hint(self) -> None:
        cfg = {"skills": {"disabled": '["arxiv"]'}, "agent": {"disabled_toolsets": ["image_gen"]},
               "platform_hints": {"cli": {"append": "mine"}, "telegram": "short"}}
        _, out = run_lean(cfg)
        self.assertEqual(out["skills"]["disabled"], ["arxiv", "grounded-citations"])
        self.assertEqual(out["agent"]["disabled_toolsets"], ["image_gen", "delegation"])
        self.assertEqual(out["platform_hints"]["cli"], {"append": "mine"})
        self.assertEqual(out["platform_hints"]["telegram"], "short")


class ProfileNoteTests(unittest.TestCase):
    def test_profile_line_only_when_page_exists(self) -> None:
        from groove_hub import app
        with mock.patch.object(app, "owner_profile_path", return_value=Path("/nonexistent/profile.md")):
            self.assertIn("no profile page", app.profile_note())
        with mock.patch.object(app, "owner_profile_path", return_value=Path(__file__)):
            self.assertIn("Read it at the start of every new chat", app.profile_note())


if __name__ == "__main__":
    unittest.main()
