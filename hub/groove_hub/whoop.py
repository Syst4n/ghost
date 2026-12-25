"""WHOOP for Coach (KHA-130): the owner's own sign-in, the token refresh and small read-only summaries.

The app keys are typed by the owner into STATE_DIR/whoop.env (WHOOP_CLIENT_ID, WHOOP_CLIENT_SECRET), never in git.
The sign-in tokens are kept beside it in whoop-tokens.json. Both are readable by this user only, guard.py keeps bots
away from them, and nothing here logs or returns a key, a code or a token. WHOOP is only ever read.
"""
from __future__ import annotations

import contextlib
import json
import logging
import os
import secrets
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode

import httpx

from .config import PORT, STATE_DIR, tls_context

log = logging.getLogger(__name__)
KEYS_FILE = STATE_DIR / "whoop.env"
TOKENS_FILE = STATE_DIR / "whoop-tokens.json"
AUTH_URL = "https://api.prod.whoop.com/oauth/oauth2/auth"
TOKEN_URL = "https://api.prod.whoop.com/oauth/oauth2/token"
API = "https://api.prod.whoop.com/developer"
SCOPES = "read:recovery read:cycles read:sleep read:workout read:profile read:body_measurement offline"
REDIRECT = f"http://localhost:{PORT}/api/whoop/callback"  # must match the WHOOP app's redirect URL exactly
CONNECT = f"http://localhost:{PORT}/api/whoop/connect"
STATE_TTL = 600.0
STATE_BYTES = 6  # 8 characters: WHOOP asks for a state of exactly eight
EARLY = 120.0  # refresh this long before the token runs out
MAX_RECORDS = 25  # WHOOP's page limit
MAX_PAGES = 6  # an active week can fill a page on its own
UNNAMED = "activity"  # what WHOOP calls something it noticed but the owner never named
MAX_DAYS = 25
TIMEOUT = 20.0
KINDS = ("summary", "recovery", "sleep", "strain", "workouts", "body")
NOT_SCORED = {"PENDING_SCORE": "WHOOP is still working this out", "UNSCORABLE": "WHOOP could not score this"}

_lock = threading.Lock()  # WHOOP swaps the refresh token on every use: two refreshes at once would sign the owner out
_states: dict[str, float] = {}


class WhoopError(Exception):
    """A reason in plain words, safe to show to the owner and to the bot."""


def _transport() -> httpx.Client:
    return httpx.Client(timeout=TIMEOUT, verify=tls_context())


# --------------------------------------------------------------------------- keys and tokens

def keys() -> tuple[str, str]:
    found = {}
    with contextlib.suppress(OSError):
        for line in KEYS_FILE.read_text(encoding="utf-8").splitlines():
            name, sep, value = line.partition("=")
            if sep:
                found[name.strip()] = value.strip().strip("\"'\u201c\u201d\u2018\u2019").strip()  # TextEdit's curly quotes too
    return found.get("WHOOP_CLIENT_ID", ""), found.get("WHOOP_CLIENT_SECRET", "")


def _tokens() -> dict:
    try:
        data = json.loads(TOKENS_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _save(answer: dict) -> dict:
    data = {"access_token": answer["access_token"], "refresh_token": answer["refresh_token"],
            "expires_at": time.time() + float(answer.get("expires_in") or 3600)}
    tmp = TOKENS_FILE.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as f:
        json.dump(data, f)
    tmp.replace(TOKENS_FILE)
    return data


def status() -> dict:
    return {"keys": all(keys()), "connected": bool(_tokens().get("refresh_token"))}


# --------------------------------------------------------------------------- the owner's sign-in

def connect_url() -> str:
    """WHOOP's sign-in page for this app. The state is used once and ends after ten minutes."""
    client_id, secret = keys()
    if not (client_id and secret):
        raise WhoopError("The WHOOP keys are not filled in yet (whoop.env).")
    now = time.time()
    for old in [s for s, until in _states.items() if until < now]:
        _states.pop(old, None)
    state = secrets.token_urlsafe(STATE_BYTES)
    _states[state] = now + STATE_TTL
    return AUTH_URL + "?" + urlencode({"response_type": "code", "client_id": client_id, "redirect_uri": REDIRECT,
                                       "scope": SCOPES, "state": state})


def finish(code: str, state: str) -> None:
    """WHOOP sent the owner back: swap the one-time code for tokens."""
    until = _states.pop(state, 0.0)
    if not code or until < time.time():
        raise WhoopError("This sign-in link was already used or is too old. Open the connect link again.")
    with _lock:
        _save(_token_call({"grant_type": "authorization_code", "code": code, "redirect_uri": REDIRECT}))
    log.info("WHOOP is connected")


def _token_call(fields: dict) -> dict:
    client_id, secret = keys()
    try:
        with _transport() as web:
            res = web.post(TOKEN_URL, data={**fields, "client_id": client_id, "client_secret": secret})
    except httpx.HTTPError as exc:
        raise WhoopError(f"WHOOP could not be reached ({type(exc).__name__}). Try again in a minute.") from None
    if res.status_code in (400, 401, 403):
        log.warning("WHOOP refused the sign-in (%s)", res.status_code)
        if fields["grant_type"] == "refresh_token":
            raise WhoopError(f"The WHOOP sign-in has ended. The owner has to open {CONNECT} again.")
        raise WhoopError("WHOOP refused the sign-in. Check that both keys in whoop.env are pasted completely.")
    try:
        answer = res.json() if res.status_code == 200 else {}
    except ValueError:
        answer = {}
    if not (isinstance(answer, dict) and answer.get("access_token") and answer.get("refresh_token")):
        log.warning("WHOOP gave no tokens (%s)", res.status_code)
        raise WhoopError(f"WHOOP did not finish the sign-in ({res.status_code}). Try again in a minute.")
    return answer


def _access(rejected: str = "") -> str:
    """A working access token; `rejected` is one WHOOP just refused, so it is replaced even before its time."""
    with _lock:
        have = _tokens()
        if not have.get("refresh_token"):
            raise WhoopError(f"WHOOP is not connected yet. The owner has to open {CONNECT} in Chrome on the Mac.")
        fresh = float(have.get("expires_at") or 0) - EARLY > time.time()
        if fresh and have.get("access_token") != rejected:
            return have["access_token"]
        return _save(_token_call({"grant_type": "refresh_token", "refresh_token": have["refresh_token"],
                                  "scope": "offline"}))["access_token"]


# --------------------------------------------------------------------------- reading

def _get(path: str, params: dict | None = None) -> dict:
    token = _access()
    try:
        with _transport() as web:
            res = web.get(API + path, params=params, headers={"Authorization": f"Bearer {token}"})
            if res.status_code == 401:
                res = web.get(API + path, params=params, headers={"Authorization": f"Bearer {_access(token)}"})
    except httpx.HTTPError as exc:
        raise WhoopError(f"WHOOP could not be reached ({type(exc).__name__}). Try again in a minute.") from None
    if res.status_code == 404:
        return {}
    if res.status_code == 429:
        raise WhoopError("WHOOP says there were too many questions. Try again in a few minutes.")
    if res.status_code != 200:
        raise WhoopError(f"WHOOP answered with an error ({res.status_code}).")
    try:
        data = res.json()
    except ValueError:
        raise WhoopError("WHOOP's answer was not readable.") from None
    return data if isinstance(data, dict) else {}


def _records(path: str, days: int) -> list[dict]:
    since = datetime.now(timezone.utc) - timedelta(days=days)
    ask = {"limit": MAX_RECORDS, "start": since.strftime("%Y-%m-%dT%H:%M:%S.000Z")}
    found: list[dict] = []
    for _ in range(MAX_PAGES):
        data = _get(path, ask)
        found += [r for r in data.get("records") or [] if isinstance(r, dict)]
        if not data.get("next_token"):
            break
        ask = {**ask, "nextToken": data["next_token"]}
    return found


def _when(text: str | None, offset: str | None = None) -> datetime | None:
    """In the time zone WHOOP recorded, else this computer's."""
    try:
        moment = datetime.fromisoformat(str(text).replace("Z", "+00:00"))
        zone = datetime.fromisoformat(f"2000-01-01T00:00:00{offset}").tzinfo if offset and offset != "Z" else None
    except ValueError:
        return None
    return moment.astimezone(zone)


def _day(moment: datetime | None) -> dict:
    if moment is None:
        return {}
    return {"date": moment.date().isoformat(), "today": moment.date() == datetime.now(moment.tzinfo).date()}


def _num(value, digits: int = 0):
    if not isinstance(value, (int, float)):
        return None
    return round(value, digits) if digits else round(value)


def _hours(milli):
    return round(milli / 3_600_000, 1) if isinstance(milli, (int, float)) else None


def _minutes(milli):
    return round(milli / 60_000) if isinstance(milli, (int, float)) else None


def _score(record: dict) -> dict:
    return record["score"] if record.get("score_state") == "SCORED" and isinstance(record.get("score"), dict) else {}


def _tidy(row: dict, record: dict) -> dict:
    out = {k: v for k, v in row.items() if v is not None}
    return out if _score(record) else {**out, "note": NOT_SCORED.get(str(record.get("score_state")), "not scored yet")}


def recovery_row(r: dict) -> dict:
    s = _score(r)
    return _tidy({**_day(_when(r.get("created_at"))), "recovery_percent": _num(s.get("recovery_score")),
                  "hrv_ms": _num(s.get("hrv_rmssd_milli")), "resting_heart_rate": _num(s.get("resting_heart_rate")),
                  "blood_oxygen_percent": _num(s.get("spo2_percentage"), 1),
                  "skin_temp_c": _num(s.get("skin_temp_celsius"), 1),
                  "still_calibrating": True if s.get("user_calibrating") else None}, r)


def sleep_row(r: dict) -> dict:
    s, zone = _score(r), r.get("timezone_offset")
    stages, need = s.get("stage_summary") or {}, s.get("sleep_needed") or {}
    start, end = _when(r.get("start"), zone), _when(r.get("end"), zone)
    parts = [stages.get(f"total_{k}_time_milli") for k in ("light_sleep", "slow_wave_sleep", "rem_sleep")]
    needed = [v for v in need.values() if isinstance(v, (int, float))]
    return _tidy({**_day(end), "nap": True if r.get("nap") else None,
                  "from": start.strftime("%H:%M") if start else None, "to": end.strftime("%H:%M") if end else None,
                  "slept_hours": _hours(sum(parts)) if all(isinstance(p, (int, float)) for p in parts) else None,
                  "needed_hours": _hours(sum(needed)) if needed else None,
                  "deep_hours": _hours(parts[1]), "rem_hours": _hours(parts[2]),
                  "awake_minutes": _minutes(stages.get("total_awake_time_milli")),
                  "performance_percent": _num(s.get("sleep_performance_percentage")),
                  "consistency_percent": _num(s.get("sleep_consistency_percentage")),
                  "efficiency_percent": _num(s.get("sleep_efficiency_percentage"))}, r)


def _effort(s: dict) -> dict:
    kj = s.get("kilojoule")
    return {"strain": _num(s.get("strain"), 1), "average_heart_rate": _num(s.get("average_heart_rate")),
            "max_heart_rate": _num(s.get("max_heart_rate")),
            "calories": round(kj / 4.184) if isinstance(kj, (int, float)) else None}


def strain_row(r: dict) -> dict:
    start = _when(r.get("start"), r.get("timezone_offset"))
    return _tidy({"started": start.strftime("%Y-%m-%d %H:%M") if start else None,
                  "still_running": None if r.get("end") else True, **_effort(_score(r))}, r)


def workout_row(r: dict) -> dict:
    s, zone = _score(r), r.get("timezone_offset")
    start, end = _when(r.get("start"), zone), _when(r.get("end"), zone)
    zones = [_minutes((s.get("zone_durations") or {}).get(f"zone_{n}_milli")) for n in ("zero", "one", "two", "three", "four", "five")]
    sport = str(r.get("sport_name") or UNNAMED)[:40]
    return _tidy({**_day(start), "sport": "not named in WHOOP" if sport == UNNAMED else sport,
                  "from": start.strftime("%H:%M") if start else None,
                  "minutes": round((end - start).total_seconds() / 60) if start and end else None, **_effort(s),
                  "minutes_in_zones_0_to_5": zones if None not in zones else None,
                  "km": round(s["distance_meter"] / 1000, 2) if s.get("distance_meter") else None}, r)


def _body() -> dict:
    b = _get("/v2/user/measurement/body")
    return {"height_m": _num(b.get("height_meter"), 2), "weight_kg": _num(b.get("weight_kilogram"), 1),
            "max_heart_rate": _num(b.get("max_heart_rate"))}


LISTS = {"recovery": ("/v2/recovery", recovery_row), "sleep": ("/v2/activity/sleep", sleep_row),
         "strain": ("/v2/cycle", strain_row), "workouts": ("/v2/activity/workout", workout_row)}


def _listed(kind: str, days: int) -> list[dict]:
    path, row = LISTS[kind]
    return [row(r) for r in _records(path, days)]


def _workouts(days: int) -> dict:
    """Every workout, with walks as one total: several a day would bury the training."""
    rows = _listed("workouts", days)
    walks = [r for r in rows if r["sport"] == "walking"]
    return {"workouts": [r for r in rows if r["sport"] != "walking"],
            "walks": {"count": len(walks), "minutes": sum(r.get("minutes") or 0 for r in walks)}}


def read(what: str = "summary", days: int = 1) -> dict:
    """What Coach's tool returns: newest first, small, no ids. `days` counts back from now."""
    if what not in KINDS:
        raise WhoopError(f"Ask for one of: {', '.join(KINDS)}.")
    try:
        days = min(MAX_DAYS, max(1, int(days)))
    except (TypeError, ValueError):
        days = 1
    if what == "body":
        return {"ok": True, "body": _body()}
    if what == "workouts":
        return {"ok": True, **_workouts(days)}
    if what != "summary":
        return {"ok": True, what: _listed(what, days)}
    # Two days back, so last night is in it however late it is asked; the newest of each only.
    return {"ok": True, "recovery": _listed("recovery", 2)[:1],
            "sleep": [s for s in _listed("sleep", 2) if not s.get("nap")][:1],
            "strain": _listed("strain", 2)[:1], **_workouts(2)}
