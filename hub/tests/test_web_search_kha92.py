"""KHA-92: every bot gets a web search backend that works, and a backend Owner picked is kept."""
import copy
import unittest
from unittest import mock

from groove_hub import abilities


class EnsureWebSearchTest(unittest.TestCase):
    def _run(self, cfg: dict) -> tuple[bool, dict]:
        state = copy.deepcopy(cfg)

        def fake_edit(_profile, change):
            change(state)

        with mock.patch.object(abilities, "_in_home", side_effect=lambda _p, fn: fn()), \
             mock.patch.object(abilities, "_raw_config", side_effect=lambda: copy.deepcopy(state)), \
             mock.patch.object(abilities, "_edit_config", side_effect=fake_edit):
            changed = abilities.ensure_web_search("charles-oliveira")
        return changed, state

    def test_sets_tavily_when_nothing_is_chosen(self) -> None:
        changed, out = self._run({"model": {"default": "gpt-6-luna"}})
        self.assertTrue(changed)
        self.assertEqual(out["web"], {"search_backend": "tavily", "extract_backend": "tavily"})
        self.assertEqual(out["model"], {"default": "gpt-6-luna"})

    def test_replaces_the_broken_openai_native_backend(self) -> None:
        changed, out = self._run({"web": {"search_backend": "openai-native", "backend": ""}})
        self.assertTrue(changed)
        self.assertEqual(out["web"]["search_backend"], "tavily")
        self.assertEqual(out["web"]["extract_backend"], "tavily")
        self.assertEqual(out["web"]["backend"], "")

    def test_keeps_a_backend_owner_picked(self) -> None:
        changed, out = self._run({"web": {"search_backend": "brave", "extract_backend": "firecrawl"}})
        self.assertFalse(changed)
        self.assertEqual(out["web"], {"search_backend": "brave", "extract_backend": "firecrawl"})

    def test_fills_only_the_missing_half(self) -> None:
        changed, out = self._run({"web": {"search_backend": "exa"}})
        self.assertTrue(changed)
        self.assertEqual(out["web"], {"search_backend": "exa", "extract_backend": "tavily"})

    def test_second_run_changes_nothing(self) -> None:
        _, out = self._run({})
        changed, _ = self._run(out)
        self.assertFalse(changed)


if __name__ == "__main__":
    unittest.main()
