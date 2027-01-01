"""Which models get the Extra High stop of the thinking slider (catalog.extra_high)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from groove_hub import catalog  # noqa: E402


def test_extra_high(monkeypatch):
    effort = lambda *v: {"reasoning_options": [{"type": "effort", "values": list(v)}]}  # noqa: E731
    monkeypatch.setattr(catalog, "data", lambda: {
        "openai": {"models": {"gpt-6-sol": effort("low", "high", "xhigh"), "gpt-old": effort("low", "high")}},
        "openrouter": {"models": {"z/plain": {"reasoning": True}, "z/three": effort("low", "medium", "high")}}})
    assert catalog.extra_high("openai-codex", ["gpt-6-sol", "gpt-6-sol-900k", "gpt-old", "gpt-new"]) == ["gpt-6-sol", "gpt-6-sol-900k", "gpt-new"]
    assert catalog.extra_high("openrouter", ["z/plain", "z/three", "z/unknown"]) == []
