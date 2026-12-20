"""KHA-92/KHA-94: every bot gets a working web search (Tavily) and page reader (local Firecrawl); Owner picks are kept."""
import copy
import unittest
from unittest import mock

from groove_hub import abilities


class EnsureWebSearchTest(unittest.TestCase):
    def _run(self, cfg: dict, reader_up: bool = True, env_url: str = "") -> tuple[bool, dict]:
        state = copy.deepcopy(cfg)

        def fake_edit(_profile, change):
            change(state)

        with mock.patch.object(abilities, "_in_home", side_effect=lambda _p, fn: fn()), \
             mock.patch.object(abilities, "_raw_config", side_effect=lambda: copy.deepcopy(state)), \
             mock.patch.object(abilities, "_edit_config", side_effect=fake_edit), \
             mock.patch.object(abilities, "_env_firecrawl_url", return_value=env_url), \
             mock.patch.object(abilities, "_ensure_firecrawl_url", return_value=False) as url:
            changed = abilities.ensure_web_search("charles-oliveira", reader_up)
        self.url_written = url.called
        return changed, state

    def test_sets_tavily_when_nothing_is_chosen(self) -> None:
        changed, out = self._run({"model": {"default": "gpt-6-luna"}})
        self.assertTrue(changed)
        self.assertEqual(out["web"], {"search_backend": "tavily", "extract_backend": "firecrawl", "extract_char_limit": 8000})
        self.assertTrue(self.url_written)
        self.assertEqual(out["model"], {"default": "gpt-6-luna"})

    def test_replaces_the_broken_openai_native_backend(self) -> None:
        changed, out = self._run({"web": {"search_backend": "openai-native", "backend": ""}})
        self.assertTrue(changed)
        self.assertEqual(out["web"]["search_backend"], "tavily")
        self.assertEqual(out["web"]["extract_backend"], "firecrawl")
        self.assertEqual(out["web"]["backend"], "")

    def test_moves_the_old_hub_tavily_reader_to_firecrawl(self) -> None:
        changed, out = self._run({"web": {"search_backend": "tavily", "extract_backend": "tavily"}})
        self.assertTrue(changed)
        self.assertEqual(out["web"]["search_backend"], "tavily")
        self.assertEqual(out["web"]["extract_backend"], "firecrawl")

    def test_keeps_a_backend_owner_picked(self) -> None:
        changed, out = self._run({"web": {"search_backend": "brave", "extract_backend": "exa", "extract_char_limit": 20000}})
        self.assertFalse(changed)
        self.assertFalse(self.url_written)
        self.assertEqual(out["web"], {"search_backend": "brave", "extract_backend": "exa", "extract_char_limit": 20000})

    def test_fills_only_the_missing_half(self) -> None:
        changed, out = self._run({"web": {"search_backend": "exa"}})
        self.assertTrue(changed)
        self.assertEqual(out["web"], {"search_backend": "exa", "extract_backend": "firecrawl", "extract_char_limit": 8000})

    def test_second_run_changes_nothing(self) -> None:
        _, out = self._run({})
        changed, _ = self._run(out)
        self.assertFalse(changed)

    def test_reads_with_tavily_while_the_local_firecrawl_is_down(self) -> None:
        changed, out = self._run({}, reader_up=False)
        self.assertTrue(changed)
        self.assertEqual(out["web"]["extract_backend"], "tavily")
        self.assertFalse(self.url_written)

    def test_moves_a_hub_set_firecrawl_reader_off_while_it_is_down_and_back_after(self) -> None:
        hub_set = {"web": {"search_backend": "tavily", "extract_backend": "firecrawl", "extract_char_limit": 8000}}
        changed, out = self._run(hub_set, reader_up=False, env_url=abilities.FIRECRAWL_URL)
        self.assertTrue(changed)
        self.assertEqual(out["web"]["extract_backend"], "tavily")
        changed, back = self._run(out, reader_up=True, env_url=abilities.FIRECRAWL_URL)
        self.assertTrue(changed)
        self.assertEqual(back["web"]["extract_backend"], "firecrawl")

    def test_keeps_a_firecrawl_owner_set_up_elsewhere(self) -> None:
        own = {"web": {"search_backend": "tavily", "extract_backend": "firecrawl", "extract_char_limit": 8000}}
        changed, out = self._run(own, reader_up=False, env_url="https://firecrawl.example.com")
        self.assertFalse(changed)
        self.assertEqual(out["web"]["extract_backend"], "firecrawl")


class FirecrawlUrlTest(unittest.TestCase):
    def test_writes_the_url_once_and_keeps_other_keys(self) -> None:
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as tmp, \
             mock.patch.object(abilities, "profile_home", return_value=Path(tmp)):
            (Path(tmp) / ".env").write_text("TAVILY_API_KEY=x\n", encoding="utf-8")
            self.assertTrue(abilities._ensure_firecrawl_url("charles-oliveira"))
            self.assertFalse(abilities._ensure_firecrawl_url("charles-oliveira"))
            lines = (Path(tmp) / ".env").read_text(encoding="utf-8").splitlines()
        self.assertEqual(lines, ["TAVILY_API_KEY=x", f"FIRECRAWL_API_URL={abilities.FIRECRAWL_URL}"])

if __name__ == "__main__":
    unittest.main()
