"""What each cloud model can do and costs, from models.dev (the same public catalog Hermes reads).

The apps marked every cloud model as seeing pictures, so a text-only model (GLM 5.3) looked like it could read a photo
(25 Nov 2026). The hub now asks the catalog per model. It also names extra OpenRouter models that Hermes' short curated
list leaves out, and gives prices for the Usage page when Hermes has no cost for a chat.

The catalog is fetched at most once a day and kept in the hub's state folder, so an offline PC uses the last copy.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
import urllib.request
from pathlib import Path
from typing import Any

from .config import STATE_DIR

log = logging.getLogger("groove.catalog")

URL = "https://models.dev/api.json"
CACHE = STATE_DIR / "models-dev.json"
MAX_AGE = 24 * 3600

# Hermes' provider slugs -> models.dev provider ids, where they differ.
PROVIDER_IDS = {"openai-codex": "openai", "openai-api": "openai", "gemini": "google", "google-ai-studio": "google", "x-ai": "xai",
                "zai": "zai", "z-ai": "zai", "moonshot": "moonshotai", "kimi": "moonshotai"}

# OpenRouter models worth offering besides Hermes' curated list (each must exist in the catalog to be shown).
# Newest families first; the owner asked for Qwen 3.8, Kimi K3.1 Pro and Gemma (25 Nov 2026).
OPENROUTER_EXTRA = [re.compile(p) for p in (
    r"^qwen/qwen3\.8", r"^moonshotai/kimi-k3", r"^google/gemma-4", r"^z-ai/glm-5\.3", r"^deepseek/deepseek-v4",
    r"^google/gemini-3\.8", r"^anthropic/claude-(?:haiku|sonnet)-5\.5", r"^openai/gpt-6", r"^x-ai/grok-4\.3",
    r"^mistralai/mistral-(?:small|medium)-4",
)]
MAX_EXTRA = 40

_lock = threading.Lock()
_data: dict[str, Any] | None = None
_loaded_at = 0.0


def _fetch() -> dict[str, Any] | None:
    try:
        request = urllib.request.Request(URL, headers={"User-Agent": "groove-hub"})
        with urllib.request.urlopen(request, timeout=20) as resp:  # noqa: S310 - fixed public URL
            data = json.loads(resp.read().decode("utf-8"))
        if isinstance(data, dict) and data:
            tmp = CACHE.with_suffix(".tmp")
            tmp.write_text(json.dumps(data), encoding="utf-8")
            tmp.replace(CACHE)
            return data
    except Exception as exc:  # noqa: BLE001 - offline: keep the last copy
        log.info("models.dev unavailable: %s", type(exc).__name__)
    return None


def data() -> dict[str, Any]:
    """The catalog: {provider id: {"models": {model id: {...}}}}. Empty when it was never reachable."""
    global _data, _loaded_at
    with _lock:
        if _data is not None and time.time() - _loaded_at < MAX_AGE:
            return _data
        fresh = None
        try:
            stale = not CACHE.exists() or time.time() - CACHE.stat().st_mtime > MAX_AGE
        except OSError:
            stale = True
        if stale:
            fresh = _fetch()
        if fresh is None:
            try:
                fresh = json.loads(Path(CACHE).read_text(encoding="utf-8"))
            except (OSError, ValueError):
                fresh = {}
        _data, _loaded_at = fresh, time.time()
        return _data


def _models(provider: str) -> dict[str, Any]:
    p = data().get(PROVIDER_IDS.get(provider, provider)) or {}
    models = p.get("models") if isinstance(p, dict) else None
    return models if isinstance(models, dict) else {}


def info(provider: str, model: str, *, fallback: bool = True) -> dict[str, Any] | None:
    """The catalog entry for one model: in its own provider first, then any provider with that id."""
    bare = model.removeprefix("openrouter/")
    hit = _models(provider).get(bare) or _models(provider).get(model)
    if hit or not fallback:
        return hit
    if "/" in bare:  # "z-ai/glm-5.3" is OpenRouter's name; the maker's own id is the part after the slash
        hit = _models("openrouter").get(bare)
        if hit:
            return hit
        bare = bare.split("/", 1)[1]
    for p in data().values():
        models = p.get("models") if isinstance(p, dict) else None
        if isinstance(models, dict) and isinstance(models.get(bare), dict):
            return models[bare]
    return None


def sees_pictures(entry: dict[str, Any] | None) -> bool | None:
    if not entry:
        return None
    inputs = (entry.get("modalities") or {}).get("input")
    if isinstance(inputs, list):
        return "image" in inputs
    if "attachment" in entry:
        return bool(entry["attachment"])
    return None


def vision_map(provider: str, models: list[str]) -> dict[str, bool]:
    """{model: sees pictures} for the models the catalog knows; unknown ones are left out."""
    out: dict[str, bool] = {}
    for m in models:
        seen = sees_pictures(info(provider, m))
        if seen is not None:
            out[m] = seen
    return out


def extra_high(provider: str, models: list[str]) -> list[str]:
    """The models that have the "xhigh" thinking level, for the last stop of the apps' slider (Owner, 1 Jan 2027). Hermes' names for the
    long-context copies ("gpt-6-sol-900k") aren't in the catalog. A ChatGPT plan model the catalog doesn't know yet counts as having it."""
    out = []
    for m in models:
        options = (info(provider, re.sub(r"-\d+k$", "", m)) or {}).get("reasoning_options")
        if not isinstance(options, list):
            has = provider == "openai-codex"
        else:
            has = any("xhigh" in (o.get("values") or []) for o in options if isinstance(o, dict))
        if has:
            out.append(m)
    return out


def openrouter_extras(have: list[str]) -> list[str]:
    """Catalog OpenRouter models matching OPENROUTER_EXTRA that Hermes' list doesn't have yet."""
    known = set(have)
    found: list[str] = []
    ids = sorted(_models("openrouter"), reverse=True)
    for pattern in OPENROUTER_EXTRA:
        for mid in ids:
            if pattern.search(mid) and mid not in known and not mid.endswith(":free"):
                known.add(mid)
                found.append(mid)
    return found[:MAX_EXTRA]


def price(provider: str, model: str, *, fallback: bool = True) -> dict[str, float] | None:
    """USD per million tokens: {"input", "output", "cache_read"?} or None."""
    cost = (info(provider, model, fallback=fallback) or {}).get("cost")
    if not isinstance(cost, dict) or not isinstance(cost.get("input"), (int, float)):
        return None
    return {k: float(v) for k, v in cost.items() if isinstance(v, (int, float))}


def name(provider: str, model: str) -> str:
    entry = info(provider, model) or {}
    return str(entry.get("name") or model.split("/")[-1])
