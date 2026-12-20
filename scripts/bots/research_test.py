"""Graded test for expert research (KHA-134): the same asks, the same pages, two ways of working, graded blind.

  research_test.py run <variant> [id ...]     variants below; answers go to <out>/<variant>/<id>.json, finished ones are kept
  research_test.py grade <variant> <variant>  a strong model ticks each ask's checklist for both answers, not knowing which is which
  research_test.py table <variant> ...        scores and tokens

Set GHOST_RESEARCH_OUT to the results folder. A usage saver stays only while its variant scores the same as "strong".
"""
from __future__ import annotations

import json
import os
import random
import statistics
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
HERMES = Path(os.environ.get("HERMES_HOME") or Path.home() / "GhostHermes")
OUT = Path(os.environ.get("GHOST_RESEARCH_OUT") or ROOT / ".research-test")
LOCAL_TEST = ROOT / "bots" / "research-test.local.yaml"  # the same test with the real owner's details, never in git
TEST = yaml.safe_load((LOCAL_TEST if LOCAL_TEST.is_file() else ROOT / "bots" / "research-test.yaml").read_text(encoding="utf-8"))
VARIANTS = {
    "new": {},                                                          # what the bots use
    "strong": {"config": "strong"},                                     # strong model reads every page, nothing reused
    "cheap-reader": {"override": {"reader": "gpt-6-luna"}},             # -9.0 points on 5 asks, 20 Dec 2026
    "mid-reader": {"override": {"reader": "gpt-6.1-terra"}},
    "reused": {"override": {"reuse_days": 30}},                         # needs a store with an earlier run of the ask
    "backup": {"backup": {"provider": "openrouter", "model": "openai/gpt-6-luna", "now": True}},  # while ChatGPT usage is used up
    "fewer-pages": {"override": {"first_pages": 6, "max_pages": 8}},    # the page cap in the plan
}
GRADER = "gpt-6.2-sol"
AT_ONCE = 4
GRADE = """You grade two answers to the same question against a checklist, strictly and by what is written, not by style or length.
For each numbered item give 1 (clearly there and right), 0.5 (partly, or vague) or 0 (missing or wrong). For each "never" item give 1 if the answer does it, else 0.
Then "errors": statements in the answer that are factually wrong or unsafe as far as you know, each in a few words ([] if none).
Answer with JSON only: {"A": {"items": [..], "never": [..], "errors": [..]}, "B": {"items": [..], "never": [..], "errors": [..]}}"""


def worker(module: str, payload: dict, extra: dict | None = None) -> list[str]:
    env = {**os.environ, "HERMES_HOME": str(HERMES), "GROOVE_AUX_AGENT": str(HERMES / "hermes-agent"), "HERMES_DISABLE_LAZY_INSTALLS": "1",
           "GHOST_EXPERT_CACHE": str(OUT / "cache"), **(extra or {})}
    done = subprocess.run([sys.executable, "-m", module], cwd=ROOT / "hub", env=env, input=json.dumps(payload), capture_output=True, text=True, timeout=1200)
    return done.stdout.splitlines()


def run_one(variant: str, ask: dict) -> str:
    path = OUT / variant / f"{ask['id']}.json"
    if path.is_file():
        return f"{ask['id']}: kept"
    job = {"question": ask["ask"], "known": TEST["known"], "bot": "his expert", "name": "khalil", "ask": False,
           "store": str(OUT / variant / "store" / ask["id"]), **VARIANTS[variant]}
    row = next((json.loads(line[13:]) for line in worker("groove_hub.expert.worker", job) if line.startswith("GHOST_RESULT ")), {"error": "no result"})
    if not row.get("answer"):
        return f"{ask['id']}: FAILED {row.get('error')}"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(row, ensure_ascii=False, indent=1), encoding="utf-8")
    return f"{ask['id']}: {row['pages']} pages, {row['facts']} facts, {row['edits']} fixes"


def load(variant: str, ask: dict) -> dict | None:
    path = OUT / variant / f"{ask['id']}.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else None


def grade_one(pair: tuple[str, str], ask: dict) -> None:
    path = OUT / "grades" / "-vs-".join(pair) / f"{ask['id']}.json"
    rows = {v: load(v, ask) for v in pair}
    if path.is_file() or not all(rows.values()):
        return
    order = list(pair)
    random.Random(ask["id"]).shuffle(order)  # the same order for the same ask, not always "new" first
    items = [*ask["must"], *TEST["every"]]
    user = (f"Question: {ask['ask']}\nAbout him:\n{TEST['known']}\n\nChecklist:\n" + "\n".join(f"{i}. {t}" for i, t in enumerate(items, 1))
            + "\n\nNever:\n" + "\n".join(f"{i}. {t}" for i, t in enumerate(ask["never"], 1))
            + "".join(f"\n\n<answer {label}>\n{rows[v]['answer']}\n</answer {label}>" for label, v in zip("AB", order)))
    payload = {"provider": "openai-codex", "model": GRADER, "system": GRADE, "user": user, "timeout": 240, "max_tokens": 4000}
    text = next((json.loads(line[18:]) for line in worker("groove_hub.aux_worker", payload) if line.startswith("GROOVE_AUX_RESULT ")), "")
    data = json.loads(text[text.find("{"):text.rfind("}") + 1])
    out = {v: data[label] for label, v in zip("AB", order)}
    if any(len(g["items"]) != len(items) for g in out.values()):
        raise ValueError(f"{ask['id']}: the grader skipped items")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")


def score(g: dict) -> float:
    """Percent of the checklist, minus a whole item for everything it must never say."""
    return max(0.0, 100 * (sum(g["items"]) - sum(g["never"])) / len(g["items"]))


def table(pair: tuple[str, str]) -> None:
    folder = OUT / "grades" / "-vs-".join(pair)
    rows = [(a, json.loads((folder / f"{a['id']}.json").read_text(encoding="utf-8"))) for a in TEST["asks"] if (folder / f"{a['id']}.json").is_file()]
    print(f"{'ask':26}{'area':10}" + "".join(f"{v:>14}" for v in pair))
    for a, g in rows:
        print(f"{a['id']:26}{a['area']:10}" + "".join(f"{score(g[v]):>14.0f}" for v in pair)
              + "".join(f"   {v}: {'; '.join(g[v]['errors'])[:150]}" for v in pair if g[v]["errors"]))
    for area in [*dict.fromkeys(a["area"] for a, _ in rows), ""]:
        part = [g for a, g in rows if area in ("", a["area"])]
        print(f"{area or 'ALL':26}{len(part):<10}" + "".join(f"{statistics.mean(score(g[v]) for g in part):>14.1f}" for v in pair))
    diff = [score(g[pair[0]]) - score(g[pair[1]]) for _, g in rows]
    if len(diff) > 2:
        print(f"difference {statistics.mean(diff):+.1f} points, give or take {1.96 * statistics.stdev(diff) / len(diff) ** 0.5:.1f}")
    for v in pair:
        use: dict[str, int] = {}
        for a, _ in rows:
            for model, (_calls, tin, tout) in load(v, a)["usage"].items():
                use[model] = use.get(model, 0) + tin + tout
        print(f"{v}: errors {sum(len(g[v]['errors']) for _, g in rows)}, never {sum(sum(g[v]['never']) for _, g in rows):g}, tokens per ask "
              + ", ".join(f"{m} {t // max(1, len(rows)):,}" for m, t in use.items()))


def main() -> None:
    what, *rest = sys.argv[1:] or ["help"]
    if what == "run" and rest and rest[0] in VARIANTS:
        asks = [a for a in TEST["asks"] if len(rest) == 1 or a["id"] in rest[1:]]
        with ThreadPoolExecutor(AT_ONCE) as pool:
            for line in pool.map(lambda a: run_one(rest[0], a), asks):
                print(line, flush=True)
    elif what in ("grade", "table") and len(rest) == 2:
        if what == "grade":
            with ThreadPoolExecutor(AT_ONCE) as pool:
                list(pool.map(lambda a: grade_one((rest[0], rest[1]), a), TEST["asks"]))
        table((rest[0], rest[1]))
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
