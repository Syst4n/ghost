"""Tests for context compression defaults in abilities.cap_context."""
from __future__ import annotations

import copy
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import abilities  # noqa: E402


class CapContextTests(unittest.TestCase):
    def _run_cap(self, initial: dict, *, codex_auth: bool) -> tuple[bool, dict]:
        state = copy.deepcopy(initial)

        def fake_in_home(_profile: str, fn):
            return fn()

        def fake_edit(_profile: str, change):
            change(state)

        with mock.patch.object(abilities, "_codex_authenticated", return_value=codex_auth), \
             mock.patch.object(abilities, "_in_home", side_effect=fake_in_home), \
             mock.patch.object(abilities, "_raw_config", side_effect=lambda: copy.deepcopy(state)), \
             mock.patch.object(abilities, "_edit_config", side_effect=fake_edit):
            changed = abilities.cap_context("lyrics")
        return changed, state

    def test_upgrades_old_cap_enables_pruning_and_sets_codex_summarizer(self) -> None:
        cfg = {
            "model": {"provider": "openrouter", "default": "z-ai/glm-5.3-flash"},
            "compression": {"threshold_tokens": 128000},
            "auxiliary": {"compression": {"reasoning_effort": "none"}},
        }
        changed, out = self._run_cap(cfg, codex_auth=True)
        self.assertTrue(changed)
        self.assertEqual(out["compression"]["threshold_tokens"], abilities.CONTEXT_CAP_TOKENS)
        self.assertEqual(out["compression"]["proactive_prune_tokens"], abilities.PROACTIVE_PRUNE_TOKENS)
        self.assertEqual(out["compression"]["proactive_prune_min_result_chars"], abilities.PROACTIVE_PRUNE_MIN_CHARS)
        self.assertEqual(out["auxiliary"]["compression"]["provider"], "openai-codex")
        self.assertEqual(out["auxiliary"]["compression"]["model"], "gpt-6-luna")
        self.assertEqual(out["auxiliary"]["compression"]["reasoning_effort"], "none")

        # Second run is a no-op
        changed2, _ = self._run_cap(out, codex_auth=True)
        self.assertFalse(changed2)

    def test_keeps_loopback_summarization_when_codex_available(self) -> None:
        cfg = {
            "model": {"provider": "custom", "default": "qwen-hauhau-9b-64k", "base_url": "http://127.0.0.1:11434/v1"},
            "compression": {"threshold_tokens": 128000},
            "auxiliary": {
                "compression": {
                    "provider": "custom",
                    "model": "qwen-hauhau-9b-64k",
                    "base_url": "http://127.0.0.1:11434/v1",
                    "api_key": "ollama",
                    "reasoning_effort": "none",
                }
            },
        }
        changed, out = self._run_cap(cfg, codex_auth=True)
        self.assertTrue(changed)
        self.assertEqual(out["auxiliary"], cfg["auxiliary"])

        for previous in ({}, {"provider": "openai-codex", "model": "gpt-6-luna"}):
            cfg["auxiliary"]["compression"] = previous
            changed, out = self._run_cap(cfg, codex_auth=True)
            self.assertTrue(changed)
            route = out["auxiliary"]["compression"]
            self.assertEqual((route["provider"], route["model"], route["base_url"]),
                             ("custom", "qwen-hauhau-9b-64k", cfg["model"]["base_url"]))
            self.assertEqual(route["fallback_chain"], [])
            self.assertFalse(self._run_cap(out, codex_auth=True)[0])

    def test_cleans_stale_base_url_on_codex_compression_route(self) -> None:
        cfg = {
            "model": {"provider": "custom", "default": "qwen-hauhau-9b-64k"},
            "compression": {"threshold_tokens": 160000, "proactive_prune_tokens": 64000, "proactive_prune_min_result_chars": 4000},
            "auxiliary": {
                "compression": {
                    "provider": "openai-codex",
                    "model": "gpt-6-luna",
                    "base_url": "http://127.0.0.1:11434/v1",
                    "api_key": "no-key-required",
                    "reasoning_effort": "none",
                }
            },
        }
        changed, out = self._run_cap(cfg, codex_auth=True)
        self.assertTrue(changed)
        self.assertNotIn("base_url", out["auxiliary"]["compression"])
        self.assertNotIn("api_key", out["auxiliary"]["compression"])
        # Second run is a no-op
        changed2, _ = self._run_cap(out, codex_auth=True)
        self.assertFalse(changed2)

    def test_respects_manual_threshold_and_explicit_summarizer(self) -> None:
        cfg = {
            "model": {"provider": "openrouter", "default": "z-ai/glm-5.3-flash"},
            "compression": {
                "threshold_tokens": 220000,
                "proactive_prune_tokens": 90000,
                "proactive_prune_min_result_chars": 6000,
            },
            "auxiliary": {"compression": {"provider": "openai-api", "model": "gpt-5-mini", "reasoning_effort": "low"}},
        }
        changed, out = self._run_cap(cfg, codex_auth=True)
        self.assertTrue(changed)  # only protect_last_n is added (KHA-95)
        self.assertEqual(out["compression"]["protect_last_n"], abilities.PROTECT_LAST_N)
        self.assertEqual({k: v for k, v in out["compression"].items() if k != "protect_last_n"}, cfg["compression"])
        self.assertEqual(out["auxiliary"], cfg["auxiliary"])

    def test_leaves_provider_unset_when_codex_not_authenticated(self) -> None:
        cfg = {"model": {"provider": "openrouter", "default": "z-ai/glm-5.3-flash"}}
        changed, out = self._run_cap(cfg, codex_auth=False)
        self.assertTrue(changed)
        self.assertNotIn("provider", out["auxiliary"]["compression"])
        self.assertNotIn("model", out["auxiliary"]["compression"])
        self.assertEqual(out["compression"]["proactive_prune_tokens"], abilities.PROACTIVE_PRUNE_TOKENS)

    def test_moves_old_hub_and_hermes_trim_values_kha95(self) -> None:
        cfg = {"model": {"provider": "openrouter", "default": "z-ai/glm-5.3-flash"},
               "compression": {"threshold_tokens": 160000, "proactive_prune_tokens": 64000,
                               "proactive_prune_min_result_chars": 8000, "protect_last_n": 20}}
        changed, out = self._run_cap(cfg, codex_auth=False)
        self.assertTrue(changed)
        self.assertEqual(out["compression"], {"threshold_tokens": 160000, "proactive_prune_tokens": abilities.PROACTIVE_PRUNE_TOKENS,
                                              "proactive_prune_min_result_chars": 1500, "protect_last_n": 8})
        self.assertFalse(self._run_cap(out, codex_auth=False)[0])


if __name__ == "__main__":
    unittest.main()
