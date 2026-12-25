"""The job cards of bots the owner made or changed (KHA-156), next to the cards that ship with the app.

Sauron picks bots by their cards, and a bot made in the app had none, so he never picked it. These cards have the same
shape as bots/cards/*.yaml and live in the hub's state folder, so an update never overwrites them. Two kinds:
  own   the whole card of a bot the owner made.
  edit  only what the owner changed in a shipped bot's job; the rest still comes from the shipped card.
merged() is the one loader: shipped and own cards look the same to whoever reads them.
"""
from __future__ import annotations

import re
import threading
import time
from pathlib import Path

import yaml

from . import card_text
from .config import STATE_DIR

SHIPPED = Path(__file__).resolve().parents[2] / "bots" / "cards"
FOLDER = STATE_DIR / "bot-cards"
OWN, EDIT = "own", "edit"
MAX_OWNS, MAX_LINE = 8, 240
MAX_EXAMPLES, MAX_EXAMPLE = 20, 160
SAME_JOB = 0.3  # share of the old job's words still in the new one; below it the old example messages no longer fit
SAFE_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")
DRAFT = re.compile(r"^\s*(?:specialist|assistant|a helpful assistant.*)?\.?\s*$", re.I)
SMALL_WORDS = frozenset("a an and any are as at be by do for from has have i in is it its me my of on or our so that the their "
                        "them they this to us we what when which who will with you your".split())

_lock = threading.RLock()


# ---------------------------------------------------------------------------- files

def _file(profile: str) -> Path:
    if not SAFE_ID.fullmatch(profile):
        raise ValueError(f"not a bot id: {profile!r}")
    return FOLDER / f"{profile}.yaml"


def shipped() -> dict[str, dict]:
    return {str(c["id"]): c for c in card_text.read_folder(SHIPPED)}


def saved() -> dict[str, dict]:
    """{profile: card or edit} from the state folder."""
    return {str(c["id"]): c for c in card_text.read_folder(FOLDER)} if FOLDER.is_dir() else {}


def save(card: dict) -> None:
    path = _file(str(card["id"]))
    with _lock:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(yaml.safe_dump({k: v for k, v in card.items() if not k.startswith("_")}, allow_unicode=True, sort_keys=False,
                                      width=120), encoding="utf-8")
        tmp.replace(path)


def remove(profile: str, keep_in: Path | None = None) -> bool:
    """Take a card away; keep_in: a copy goes to this folder first, so a deleted bot can be brought back."""
    path = _file(profile)
    with _lock:
        if not path.is_file():
            return False
        if keep_in is not None:
            keep_in.mkdir(parents=True, exist_ok=True)
            (keep_in / f"{profile}-{time.strftime('%Y%m%d-%H%M%S')}.card.yaml").write_bytes(path.read_bytes())
        path.unlink()
    return True


def merged() -> dict[str, dict]:
    """{profile: card} for every reader. `_mine`: its examples are the owner's, so the shipped extra ones don't apply."""
    out = shipped()
    for profile, card in saved().items():
        if card.get("kind") == EDIT:
            if profile in out:
                own = {k: card[k] for k in ("owns", "examples") if card.get(k)}
                out[profile] = {**out[profile], **own, "_mine": bool(card.get("examples"))}
        else:
            out[profile] = {**card, "_mine": True}
    return out


# ---------------------------------------------------------------------------- a card from a written job

def clean_line(text, limit: int = MAX_LINE) -> str:
    """One plain line: no line breaks, no control characters, nothing that could look like the hub's own marks."""
    line = re.sub(r"<!--|-->|\{owner\}", "", str(text or ""))
    line = "".join(ch if ch.isprintable() else " " for ch in line)
    line = re.sub(r"^[\s#>*-]+", "", " ".join(line.split()))
    if len(line) <= limit:
        return line.strip()
    return line[:limit].rsplit(" ", 1)[0].rstrip(" ,;:-")


def job_lines(job: str) -> list[str]:
    """What the bot owns, from the job as written: its lines, a long one cut into sentences."""
    out: list[str] = []
    for raw in str(job or "").splitlines():
        whole = clean_line(raw, 100_000)
        parts = [whole] if len(whole) <= MAX_LINE else re.split(r"(?<=[.!?;])\s+", whole)
        out += [clean_line(p) for p in parts]
    return [line for line in dict.fromkeys(out) if line][:MAX_OWNS]


def is_draft(owns: list[str]) -> bool:
    """No real job yet ("Specialist"): the bot can be named, but never picked by topic (as team_router.card)."""
    text = " ".join(owns)
    return len(text) < 12 or bool(DRAFT.match(text))


def _words(text: str) -> set[str]:
    return {w for w in re.findall(r"\w{3,}", text.lower()) if w not in SMALL_WORDS}


def job_examples(owns: list[str]) -> list[str]:
    """Example messages out of the job itself, without a model: each line and the parts it lists."""
    return [] if is_draft(owns) else _line_examples(owns)


def _line_examples(owns: list[str]) -> list[str]:
    out: list[str] = []
    for line in owns:
        parts = [clean_line(p, MAX_EXAMPLE) for p in re.split(r"[,;:.()]| - | and | or ", line)]
        out += [clean_line(line, MAX_EXAMPLE), *(p for p in parts if _words(p))]
    return list(dict.fromkeys(out))[:MAX_EXAMPLES]


def from_job(profile: str, name: str, role: str, team: str, job: str) -> dict:
    """A card for a bot with only a written job: the plain New bot form, the iPhone, botctl, or a bot from before."""
    owns = job_lines(job)
    return {"id": profile, "kind": OWN, "name": name, "handle": card_text.Mate(profile, name).at, "team": team, "lead": False, "role": role,
            "owns": owns, "never": [], "hands_to": {}, "schedule": [], "examples": job_examples(owns), "persona": ""}


def with_job(card: dict, job: str) -> dict:
    """The card after its job was rewritten. Examples stay while it is still the same kind of job; the new lines add
    theirs. A different job starts with fresh ones."""
    owns = job_lines(job)
    if owns == card.get("owns"):
        return card
    before, after = _words(" ".join(card.get("owns") or [])), _words(" ".join(owns))
    kept = list(card.get("examples") or []) if before and len(before & after) / len(before) >= SAME_JOB else []
    new = _line_examples([line for line in owns if line not in (card.get("owns") or [])])
    room = max(0, MAX_EXAMPLES - len(kept))
    return {**card, "owns": owns, "examples": [] if is_draft(owns) else list(dict.fromkeys([*kept, *new[:room]]))}


def set_job(profile: str, job: str, owner: str) -> None:
    """The owner rewrote a bot's job. An own card changes; a shipped bot gets an edit, gone again once the job is the
    shipped one (so build_bots.py leaves none behind). A bot without any card gets one from sync."""
    with _lock:
        mine, base = saved().get(profile), shipped().get(profile)
        if mine and mine.get("kind") != EDIT:
            save(with_job(mine, job))
        elif base:
            as_shipped = card_text.fill(base, owner)
            if [clean_line(o) for o in as_shipped["owns"]] == job_lines(job):
                remove(profile)
                return
            new = with_job({**as_shipped, "examples": []}, job)
            old_words, new_words = _words(" ".join(as_shipped["owns"])), _words(" ".join(new["owns"]))
            other = len(old_words & new_words) / max(1, len(old_words)) < SAME_JOB
            save({"id": profile, "kind": EDIT, "owns": new["owns"], **({"examples": new["examples"]} if other and new["examples"] else {})})


def is_shipped(profile: str, job: str, owner: str) -> bool:
    """Is this the shipped bot being set up (build_bots.py)? Then its own card is the shipped one."""
    base = shipped().get(profile)
    return bool(base) and card_text.job_text(card_text.fill(base, owner)).strip() == str(job or "").strip()


