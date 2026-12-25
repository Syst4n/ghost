"""Cloud updates for the iPhone app (Groove Native), served by the hub itself. No Expo account needed.

The app (expo-updates) asks https://<tailscale name>/api/phone-update/manifest on every launch. If the hub has
a newer JavaScript bundle for the same app version (runtime version = mobile/app.json "version"), the phone
downloads it in the background and uses it on the next launch. If an update crashes on launch, expo-updates
goes back to the previous one by itself.

Publishing exports the app's bundle with `npx expo export --platform ios` from the repo's mobile/ folder.
The hub does it on start when mobile/ or app/src changed since the last update, and from Settings.

Only Owner decides what his phone runs (2026-11-18): a new update is built by itself, but the phone gets it only
after he taps Update in the app, which "releases" it (/api/phone-update/release, with his token). Until then the
manifest keeps offering the last released one, so nobody's push to GitHub changes his app on its own.
Since 0.3.6 he can also send it from the PC (Settings > About > Send to iPhone, send()): the same release, then the
phone shows "Version x.y.z is ready" and installs it on his tap. Each update carries the app version it was built
from, and the hub remembers which update the phone last said it runs (seen()), so both apps show versions.

The runtime version is mobile/app.json "runtimeVersion" when it is a fixed string (0.1.4 since 0.1.5, so the
installed build keeps getting updates), else its "version". Native changes (a new native package, app.json
plugins, permissions) can't go through this: change the runtime version and rebuild on the Mac.
"""
from __future__ import annotations

import contextlib
import hashlib
import re
import json
import logging
import mimetypes
import os
import shutil
import subprocess
import sys
import threading
import time
import uuid
from base64 import urlsafe_b64encode
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from urllib.parse import quote

from .config import ROOT, STATE_DIR
from .code_updates import node_env

log = logging.getLogger("groove.phone")

MOBILE = ROOT / "mobile"
UPDATES = STATE_DIR / "phone-updates"
KEEP = 3  # updates kept per app version
_LOCK = threading.Lock()
STATUS: dict = {"state": "idle"}  # idle | publishing | sending | sent | failed, with message and time


def runtime_version() -> str:
    expo = json.loads((MOBILE / "app.json").read_text(encoding="utf-8"))["expo"]
    fixed = expo.get("runtimeVersion")
    return fixed if isinstance(fixed, str) and fixed else str(expo["version"])


def _released_file(runtime: str) -> Path:
    return UPDATES / runtime / "released.json"


def released(runtime: str) -> Path | None:
    """The update Owner let his phone have (None before he released any)."""
    try:
        wanted = json.loads(_released_file(runtime).read_text(encoding="utf-8")).get("id")
    except (OSError, ValueError, AttributeError):
        return None
    return next((p for p in _updates(runtime) if info(p).get("id") == wanted), None)


def release(update_id: str, by: str = "phone") -> dict | None:
    """Owner tapped Update on the phone, or Send to iPhone on the PC: from now on the phone may download this update."""
    runtime = runtime_version()
    row = next((p for p in _updates(runtime) if info(p).get("id") == update_id), None)
    if row is None:
        return None
    _released_file(runtime).write_text(json.dumps({"id": update_id, "at": time.time(), "by": by}), encoding="utf-8")
    return info(row)


def _released_meta(runtime: str) -> dict:
    try:
        meta = json.loads(_released_file(runtime).read_text(encoding="utf-8"))
        return meta if isinstance(meta, dict) else {}
    except (OSError, ValueError):
        return {}


def app_version() -> str:
    """The version a phone update built from this checkout carries (mobile/app.json, the one version number)."""
    try:
        return str(json.loads((MOBILE / "app.json").read_text(encoding="utf-8"))["expo"].get("version") or "")
    except (OSError, ValueError, KeyError):
        return ""


SEEN_FILE = UPDATES / "phone-seen.json"


def seen(update_id: str) -> None:
    """The phone said which update it runs (its update check and each launch's manifest request)."""
    update_id = (update_id or "").strip()[:64]
    if not update_id or not re.fullmatch(r"[\w-]+", update_id):
        return
    last = _seen()
    if last.get("id") == update_id and time.time() - float(last.get("at") or 0) < 600:
        return  # written at most every 10 minutes while nothing changes
    with contextlib.suppress(OSError):
        UPDATES.mkdir(parents=True, exist_ok=True)
        SEEN_FILE.write_text(json.dumps({"id": update_id, "at": time.time()}), encoding="utf-8")


def _seen() -> dict:
    try:
        got = json.loads(SEEN_FILE.read_text(encoding="utf-8"))
        return got if isinstance(got, dict) else {}
    except (OSError, ValueError):
        return {}


def _flags() -> int:
    return getattr(subprocess, "CREATE_NO_WINDOW", 0)


def computer_quiet() -> bool:
    """No more work waiting than the processor has cores (always true on Windows, which can't say)."""
    return not hasattr(os, "getloadavg") or os.getloadavg()[0] < (os.cpu_count() or 1)


def _gently(command: list[str]) -> list[str]:
    """On a Mac in the background class: a build must never slow the hub, the bots or the apps (KHA-159)."""
    return ["/usr/sbin/taskpolicy", "-b", *command] if sys.platform == "darwin" and os.path.exists("/usr/sbin/taskpolicy") else command


def _run(args: list[str], cwd: Path, timeout: int) -> str:
    env = node_env({**os.environ, "CI": "1", "EXPO_NO_TELEMETRY": "1"})
    exe = shutil.which(f"{args[0]}.cmd", path=env["PATH"]) or shutil.which(args[0], path=env["PATH"]) or args[0]
    done = subprocess.run(_gently([exe, *args[1:]]), cwd=cwd, capture_output=True, text=True, encoding="utf-8",
                          errors="replace", timeout=timeout, creationflags=_flags(),
                          env=env)
    if done.returncode:
        tail = (done.stderr or done.stdout or "").strip().splitlines()[-8:]
        raise RuntimeError(f"{' '.join(args[:3])} failed: " + " | ".join(tail)[:600])
    return done.stdout


def source_hash() -> str:
    """What the bundle is built from, so the hub publishes only when it changed."""
    try:
        out = subprocess.run(["git", "rev-parse", "HEAD:mobile", "HEAD:app/src"], cwd=ROOT, capture_output=True,
                             text=True, timeout=10, creationflags=_flags()).stdout.split()
        dirty = subprocess.run(["git", "status", "--porcelain", "--", "mobile", "app/src"], cwd=ROOT,
                               capture_output=True, text=True, timeout=10, creationflags=_flags()).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""
    if len(out) != 2:
        return ""
    return hashlib.sha256((" ".join(out) + ("+dirty:" + dirty if dirty else "")).encode()).hexdigest()[:16]


def _commit() -> str:
    try:
        return subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, capture_output=True, text=True,
                              timeout=10, creationflags=_flags()).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def _notes(since: str) -> list[str]:
    """What changed for the phone since the last published update: commit titles that touch the apps, newest first."""
    span = f"{since}..HEAD" if since else "-6"
    try:
        out = subprocess.run(["git", "log", "--format=%s", "--no-merges", span, "--", "mobile", "app/src"], cwd=ROOT,
                             capture_output=True, text=True, timeout=10, creationflags=_flags()).stdout
    except (OSError, subprocess.SubprocessError):
        return []
    rows = [line.strip() for line in out.splitlines() if line.strip()]
    return [r if len(r) <= 120 else r[:117].rstrip() + "…" for r in rows[:6]]


def _notes_for(current: Path | None) -> list[str]:
    """Notes for a new update. Re-publishing the same commit (a forced update, local edits) keeps the last notes
    instead of showing an empty "what changed" on the phone."""
    if current is None:
        return _notes("")
    last = info(current)
    since = last.get("commit", "")
    if since and since == _commit():
        return list(last.get("notes") or []) or _notes("")
    return _notes(since)


def changed() -> bool:
    """Whether mobile/ or app/src changed since the newest update for this app version (two quick git calls)."""
    try:
        current = latest(runtime_version())
    except (OSError, ValueError, KeyError):
        return False
    source = source_hash()
    if STATUS.get("state") == "failed" and STATUS.get("source") == source and time.time() - STATUS.get("at", 0) < 3600:
        return False  # the same code failed to build less than an hour ago: don't rebuild it every 10 minutes
    return bool(source) and (current is None or info(current).get("source") != source)


def _updates(runtime: str) -> list[Path]:
    folder = UPDATES / runtime
    if not folder.is_dir():
        return []
    return sorted((p for p in folder.iterdir() if (p / "update.json").is_file()), key=lambda p: p.name)


def latest(runtime: str) -> Path | None:
    rows = _updates(runtime)
    return rows[-1] if rows else None


def info(path: Path) -> dict:
    return json.loads((path / "update.json").read_text(encoding="utf-8"))


def view() -> dict:
    runtime = runtime_version()
    rows = {info(p).get("id"): info(p) for p in _updates(runtime)}
    current = latest(runtime)
    given = released(runtime)
    sent = _released_meta(runtime) if given else {}
    phone = _seen()
    runs = rows.get(phone.get("id")) if phone else None
    return {"runtimeVersion": runtime, "version": app_version(), "latest": info(current) if current else None,
            "status": STATUS, "released": info(given) if given else None, "approval": True,
            "sent": {"at": sent.get("at"), "by": sent.get("by") or "phone"} if sent else None,
            # What the phone last said it runs: an update from this PC (with its version), or its installed build.
            "phone": {"at": phone.get("at"), "id": phone.get("id"), "version": runs.get("version") if runs else None,
                      "commit": runs.get("commit") if runs else None, "known": runs is not None} if phone else None,
            "upToDate": bool(current) and info(current).get("source") == source_hash()}


def send() -> dict:
    """Send to iPhone (the PC's button): build the phone update for this code when it isn't built yet, then release
    it, the same OK as tapping Update on the phone. Runs in a thread; Settings polls STATUS."""
    deadline = time.time() + 1200
    while _LOCK.locked() and time.time() < deadline:  # a build that started by itself: wait for it, don't start another
        time.sleep(2)
    runtime = runtime_version()
    current = latest(runtime)
    if current is None or info(current).get("source") != source_hash():
        STATUS.update(state="publishing", message="Building the iPhone update (a minute or two)", at=time.time())
        built = publish()
        if not built.get("ok"):
            return built  # publish() put the failure in STATUS
        current = latest(runtime)
    if current is None:
        STATUS.update(state="failed", message="The iPhone update could not be built.", at=time.time())
        return {"ok": False, "error": STATUS["message"]}
    row = release(info(current)["id"], by="pc")
    label = (row or {}).get("version") or (row or {}).get("commit") or "the new version"
    STATUS.update(state="sent", message=f"Sent {label} to your iPhone. Open Ghost Bot there and tap Update.", at=time.time())
    log.info("phone update %s sent from the PC", (row or {}).get("id"))
    return {"ok": True, "update": row}


def _deps_ready() -> None:
    """npm ci when node_modules is missing or package-lock.json changed since the last install."""
    lock = MOBILE / "package-lock.json"
    stamp = UPDATES / "npm-ci.stamp"
    want = hashlib.sha256(lock.read_bytes()).hexdigest() if lock.is_file() else ""
    if (MOBILE / "node_modules" / "expo").is_dir() and stamp.is_file() and stamp.read_text() == want:
        return
    log.info("installing the phone app's packages (npm ci)")
    _run(["npm", "ci", "--no-audit", "--no-fund"], MOBILE, 900)
    UPDATES.mkdir(parents=True, exist_ok=True)
    stamp.write_text(want)


def publish(force: bool = False) -> dict:
    """Export the iOS bundle and make it the newest update for this app version."""
    if not _LOCK.acquire(blocking=False):
        return {"ok": False, "error": "An update is already being made."}
    try:
        runtime = runtime_version()
        source = source_hash()
        current = latest(runtime)
        if not force and current and source and info(current).get("source") == source:
            return {"ok": True, "skipped": True, "update": info(current)}
        STATUS.update(state="publishing", message="Building the phone app update", at=time.time())
        _deps_ready()
        stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
        target = UPDATES / runtime / stamp
        work = UPDATES / runtime / f".{stamp}.tmp"
        shutil.rmtree(work, ignore_errors=True)
        _run(["npx", "expo", "export", "--platform", "ios", "--output-dir", str(work)], MOBILE, 900)
        config = json.loads(_run(["npx", "expo", "config", "--type", "public", "--json"], MOBILE, 180))
        (work / "expoConfig.json").write_text(json.dumps(config), encoding="utf-8")
        meta = json.loads((work / "metadata.json").read_text(encoding="utf-8"))
        update = {"id": str(uuid.uuid5(uuid.NAMESPACE_URL, f"groove-phone:{runtime}:{stamp}:{source}")),
                  "createdAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                  "runtimeVersion": runtime, "version": app_version(), "commit": _commit(), "source": source,
                  "notes": _notes_for(current),
                  "bundle": meta["fileMetadata"]["ios"]["bundle"]}
        (work / "update.json").write_text(json.dumps(update, indent=2), encoding="utf-8")
        work.replace(target)
        keep = released(runtime)
        for old in _updates(runtime)[:-KEEP]:
            if old != keep:  # never the one Owner's phone runs
                shutil.rmtree(old, ignore_errors=True)  # only our own exported copies
        STATUS.update(state="idle", message=f"Update {update['version'] or update['commit'] or stamp} is ready for the phone", at=time.time())
        log.info("phone update %s published for app version %s", update["id"], runtime)
        return {"ok": True, "update": update}
    except Exception as exc:  # noqa: BLE001 - shown in Settings
        STATUS.update(state="failed", message=str(exc)[:600], at=time.time(), source=source_hash())
        log.warning("phone update failed: %s", exc)
        return {"ok": False, "error": str(exc)[:600]}
    finally:
        _LOCK.release()


# --------------------------------------------------------------------------- expo-updates protocol


def _hash(data: bytes) -> str:
    return urlsafe_b64encode(hashlib.sha256(data).digest()).decode().rstrip("=")


def _asset(update: Path, rel: str, base: str, ext: str | None, launch: bool = False) -> dict:
    data = (update / rel).read_bytes()
    row = {"hash": _hash(data), "key": hashlib.md5(data).hexdigest(),  # noqa: S324 - a cache key, not security
           "contentType": "application/javascript" if launch else (mimetypes.guess_type(f"x.{ext}")[0] or "application/octet-stream"),
           "url": f"{base}/api/phone-update/asset?update={quote(update.parent.name + '/' + update.name)}&path={quote(rel.replace(chr(92), '/'))}" + (f"&ext={quote(ext)}" if ext and not launch else "")}
    if not launch and ext:
        row["fileExtension"] = f".{ext}"
    return row


def manifest(update: Path, base: str) -> dict:
    meta = json.loads((update / "metadata.json").read_text(encoding="utf-8"))["fileMetadata"]["ios"]
    about = info(update)
    config = {}
    if (update / "expoConfig.json").is_file():
        config = json.loads((update / "expoConfig.json").read_text(encoding="utf-8"))
    return {"id": about["id"], "createdAt": about["createdAt"], "runtimeVersion": about["runtimeVersion"],
            "launchAsset": _asset(update, meta["bundle"], base, None, launch=True),
            "assets": [_asset(update, a["path"], base, a.get("ext")) for a in meta.get("assets", [])],
            "metadata": {"commit": about.get("commit", "")},
            "extra": {"expoClient": config, "groove": {"notes": about.get("notes", []), "version": about.get("version")}}}


def multipart(parts: list[tuple[str, dict]]) -> tuple[bytes, str]:
    boundary = f"groove-{uuid.uuid4().hex}"
    chunks = []
    for name, body in parts:
        chunks.append(f"--{boundary}\r\nContent-Type: application/json; charset=utf-8\r\n"
                      f"Content-Disposition: form-data; name=\"{name}\"\r\n\r\n{json.dumps(body)}\r\n")
    chunks.append(f"--{boundary}--\r\n")
    return "".join(chunks).encode("utf-8"), f"multipart/mixed; boundary={boundary}"


def asset_file(update: str, path: str) -> Path | None:
    """The file for an asset URL, only from inside a published update folder.

    Checked by name instead of by resolved path: on Windows a redirected or virtualized folder (a junction, or
    an app package's private copy of AppData) resolves somewhere else, and every asset came back 404."""
    if not re.fullmatch(r"[\w.-]+(/[\w.-]+)?", update or "") or any(p in (".", "..") for p in update.split("/")):
        return None
    parts = PurePosixPath((path or "").replace("\\", "/")).parts
    if not parts or any(p in ("", ".", "..") or ":" in p for p in parts) or parts[0] == "/":
        return None
    folder = UPDATES / update
    if not (folder / "update.json").is_file():
        return None
    file = folder.joinpath(*parts)
    return file if file.is_file() else None
