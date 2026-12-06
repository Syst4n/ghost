"""Ghost Bot code updates: this install gets new code from its own GitHub copy, keeping its data and setup.

Each install runs from a git checkout. The owner of Ghost Bot publishes new code to that checkout's upstream (the
public repo for a friend's Mac, the private branch for the owner's PC). The hub checks it every few hours and the
app shows "Update available" in Settings > About Ghost Bot. Nothing changes until the person taps Update there.

What an update touches, and what it never touches:
- Only tracked code in the checkout. Bots (~/.hermes), the hub state folder (GrooveBot: groups, facts, rules,
  chats, the token), hub/seed/roster.local.json, mobile/app.local.json and every other ignored file stay as they
  are, so two installs never mix.
- Local edits are kept: they are stashed, the new code is merged, and they are put back. If they can't be put back
  cleanly (the same lines changed on both sides), the checkout goes back to exactly how it was and the update
  stops with the files named. Nothing is lost either way.
- The new hub code must compile before anything restarts; otherwise the checkout goes back.

After the code: the web app is rebuilt when app/ changed; on a Mac the desktop app is rebuilt and installed in
/Applications when its code changed (reopen Ghost Bot to use it); the hub restarts when launchd runs it (the Mac
agent from scripts/mac/install-hub-agent.sh); otherwise Settings asks for a restart. The iPhone update is then built by phone_updates.py as usual and
reaches the phone only after the owner taps Update there.
"""
from __future__ import annotations

import compileall
import contextlib
import hashlib
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

from .config import ROOT, STATE_DIR

log = logging.getLogger("groove.code")

STATE_FILE = STATE_DIR / "code-update.json"
CHECK_EVERY = 6 * 3600
_LOCK = threading.Lock()
_SAVE_LOCK = threading.Lock()
STATUS: dict = {"state": "idle"}  # idle | checking | updating | failed | done, with message and at
APP_NAME = "Ghost Bot.app"
_WHO = ("-c", "user.name=Ghost Bot update", "-c", "user.email=update@ghost-bot.invalid")  # stash and merge need a name


def _flags() -> int:
    return getattr(subprocess, "CREATE_NO_WINDOW", 0)


def _env() -> dict:
    """PATH with the places node, pnpm and cargo live on a Mac (launchd starts the hub with a short PATH)."""
    home = Path.home()
    # Homebrew's rustup puts no cargo on the PATH: its toolchains' own bin folders are added too.
    toolchains = sorted((home / ".rustup/toolchains").glob("stable-*/bin")) + sorted((home / ".rustup/toolchains").glob("*/bin"))
    extra = [home / ".cargo/bin", *toolchains, Path("/opt/homebrew/opt/rustup/bin"), home / "Library/pnpm",
             home / ".local/share/pnpm", home / ".volta/bin", Path("/opt/homebrew/opt/node@24/bin"), Path("/opt/homebrew/bin"), Path("/usr/local/bin")]
    path = os.pathsep.join([*(str(p) for p in extra if p.is_dir()), os.environ.get("PATH", "")])
    # CI must be "true": the Tauri CLI reads CI as its --ci flag and rejects "1" before building anything.
    return {**os.environ, "PATH": path, "CI": "true", "GIT_TERMINAL_PROMPT": "0"}


def _git(*args: str, timeout: int = 60, check: bool = True) -> str:
    done = subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, encoding="utf-8",
                          errors="replace", timeout=timeout, creationflags=_flags(), env=_env())
    if check and done.returncode:
        raise RuntimeError(f"git {args[0]}: " + (done.stderr or done.stdout).strip()[-400:])
    return done.stdout.strip()


def _run(args: list[str], cwd: Path, timeout: int) -> None:
    env = node_env(_env()) if args[0] == "pnpm" else _env()
    exe = shutil.which(f"{args[0]}.cmd", path=env["PATH"]) or shutil.which(args[0], path=env["PATH"]) or args[0]
    done = subprocess.run([exe, *args[1:]], cwd=cwd, capture_output=True, text=True, encoding="utf-8",
                          errors="replace", timeout=timeout, creationflags=_flags(), env=env)
    if done.returncode:
        tail = (done.stderr or done.stdout or "").strip().splitlines()[-8:]
        raise RuntimeError(f"{' '.join(args[:3])} failed: " + " | ".join(tail)[:600])


def node_env(env: dict) -> dict:
    """Prefer a working Node 24 on the Mac, even if Homebrew's global Node symlink points to a broken build."""
    if sys.platform != "darwin":
        return env
    preferred = [Path(p) / "opt/node@24/bin/node" for p in ("/opt/homebrew", "/usr/local")]
    path_nodes = [Path(p) / "node" for p in env["PATH"].split(os.pathsep) if p]
    for node in dict.fromkeys([*preferred, *path_nodes]):
        if not node.is_file():
            continue
        with contextlib.suppress(OSError, subprocess.TimeoutExpired):
            check = subprocess.run([str(node), "--version"], env=env, capture_output=True, text=True, timeout=8)
            if check.returncode == 0 and re.match(r"v(?:2[4-9]|[3-9]\d)\.", check.stdout):
                return {**env, "PATH": str(node.parent) + os.pathsep + env["PATH"]}
    raise RuntimeError("Node could not start on this Mac. Repair Node 24 in Terminal with `brew install node@24` "
                       "(or `brew reinstall node@24` if it is installed), then retry the update.")


def _saved() -> dict:
    try:
        return json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _save(**changes) -> None:
    with _SAVE_LOCK:
        data = {**_saved(), **changes}
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        temp = STATE_FILE.with_suffix(".tmp")
        temp.write_text(json.dumps(data, indent=2), encoding="utf-8")
        temp.replace(STATE_FILE)


def _status(state: str, message: str = "", **more) -> None:
    STATUS.clear()
    STATUS.update(state=state, message=message, at=time.time(), **more)


def _upstream() -> str:
    return _git("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}", check=False)


def _dirty() -> list[str]:
    """Tracked files with local edits (ignored and untracked files are this install's own and stay out of it)."""
    out = subprocess.run(["git", "status", "--porcelain", "-z", "--untracked-files=no"], cwd=ROOT, capture_output=True,
                         text=True, encoding="utf-8", errors="replace", timeout=60, creationflags=_flags(), env=_env()).stdout
    return [entry[3:] for entry in out.split("\0") if len(entry) > 3 and entry[2] == " "]


def check(fetch: bool = True) -> dict:
    """What is waiting upstream: commit titles, and which parts of the install they touch."""
    upstream = _upstream()
    if not upstream:
        return {"ok": False, "available": False, "error": "This copy of Ghost Bot isn't linked to a GitHub branch."}
    if fetch:
        remote, _, branch = upstream.partition("/")
        _git("fetch", "--quiet", remote, branch, timeout=120)
        _save(checkedAt=time.time())
    behind = int(_git("rev-list", "--count", "HEAD..@{u}") or 0)
    ahead = int(_git("rev-list", "--count", "@{u}..HEAD") or 0)
    files = _git("diff", "--name-only", "HEAD...@{u}").splitlines() if behind else []
    titles = _git("log", "--format=%s", "--no-merges", "-15", "HEAD..@{u}").splitlines() if behind else []
    return {
        "ok": True, "available": behind > 0, "behind": behind, "ahead": ahead, "upstream": upstream,
        "current": _git("rev-parse", "--short", "HEAD"), "target": _git("rev-parse", "--short", "@{u}"),
        "changes": [t[:140] for t in titles if t.strip()],
        "localEdits": _dirty()[:20],
        "desktop": any(f.startswith("app/") and not f.startswith("app/src-tauri/gen/") for f in files),
        "iphoneRebuild": _native_phone_change(files),
        "checkedAt": _saved().get("checkedAt"),
    }


def _native_phone_change(files: list[str]) -> bool:
    """The iPhone app itself must be rebuilt on the Mac (not just updated) when its app version or native packages
    change; a code-only change reaches the phone as a normal update."""
    if "mobile/app.json" not in files and "mobile/package.json" not in files:
        return False
    try:
        old = json.loads(_git("show", "HEAD:mobile/app.json"))["expo"].get("runtimeVersion")
        new = json.loads(_git("show", "@{u}:mobile/app.json"))["expo"].get("runtimeVersion")
    except (RuntimeError, ValueError, KeyError):
        return True
    return old != new


def view() -> dict:
    saved = _saved()
    try:
        info = check(fetch=False)
    except Exception as exc:  # noqa: BLE001 - shown in Settings
        info = {"ok": False, "available": False, "error": str(exc)[:300]}
    return {**info, "status": dict(STATUS), "last": saved.get("last"), "retry": bool(saved.get("pending")), "platform": sys.platform}


def _lock_hash(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else ""


def _restore(before: str, stashed: bool) -> None:
    """Put the checkout back exactly as it was before this update."""
    _git("merge", "--abort", check=False)
    # With the edits in the stash a hard reset loses nothing; without a stash --keep refuses rather than touch them.
    _git("reset", "--hard" if stashed else "--keep", before)
    if stashed:
        _git("stash", "pop")


def apply() -> dict:
    """Get the new code, keep local edits, check it, rebuild what changed, restart the hub. Runs in a thread."""
    if not _LOCK.acquire(blocking=False):
        return {"ok": False, "error": "An update is already running."}
    try:
        _status("updating", "Getting the new code")
        info = check(fetch=True)
        if not info.get("ok"):
            raise RuntimeError(info["error"])
        pending = _saved().get("pending") or {}
        if not info.get("available") and not pending:
            _status("idle", "Ghost Bot is up to date.")
            return {"ok": True, "upToDate": True}
        before = _git("rev-parse", "HEAD")
        app_lock, mobile_lock = _lock_hash(ROOT / "app/pnpm-lock.yaml"), _lock_hash(ROOT / "mobile/package-lock.json")
        stashed = info["available"] and bool(_dirty())
        if stashed:
            _git(*_WHO, "stash", "push", "-m", f"ghost-update {time.strftime('%Y-%m-%d %H:%M')}")
        try:
            if info["available"] and info["ahead"]:
                _git(*_WHO, "merge", "--no-edit", "@{u}", timeout=120)  # local commits stay; upstream is merged in
            elif info["available"]:
                _git("merge", "--ff-only", "@{u}", timeout=120)
        except RuntimeError as exc:
            _restore(before, stashed)
            raise RuntimeError("Your own commits and the new code change the same lines, so nothing was changed. "
                               "Ask Claude Code to run `git pull` in the Ghost Bot folder and settle it. " + str(exc)[:200])
        _status("updating", "Checking the new hub code")
        if not compileall.compile_dir(str(ROOT / "hub" / "groove_hub"), quiet=1, force=True):
            _restore(before, stashed)
            raise RuntimeError("The new hub code doesn't start on this computer, so nothing was changed. "
                               "Tell the owner of Ghost Bot.")
        if stashed:
            popped = subprocess.run(["git", "stash", "pop"], cwd=ROOT, capture_output=True, text=True,
                                    creationflags=_flags(), env=_env())
            if popped.returncode:
                clash = _git("diff", "--name-only", "--diff-filter=U", check=False).splitlines()
                _git("reset", "--hard", before)
                _git("stash", "pop")  # the edits go back on the code they were made on
                raise RuntimeError("Your own edits and the new code change the same files ("
                                   + ", ".join(clash[:6] or ["several files"]) + "), so nothing was changed. "
                                   "Ask Claude Code to run `git stash && git pull && git stash pop` and settle them.")
        first = pending.get("from", before)
        changed = _git("diff", "--name-only", first, "HEAD").splitlines()
        changes = [*info.get("changes", []), *pending.get("changes", [])][:10]
        iphone_rebuild = info.get("iphoneRebuild") or pending.get("iphoneRebuild")
        _save(pending={"from": first, "changes": changes, "iphoneRebuild": iphone_rebuild})
        notes: list[str] = []
        relaunch = False
        if any(f.startswith("app/") for f in changed):
            if pending or _lock_hash(ROOT / "app/pnpm-lock.yaml") != app_lock or not (ROOT / "app/node_modules").is_dir():
                _status("updating", "Installing the app's packages")
                _run(["pnpm", "install", "--frozen-lockfile"], ROOT / "app", 900)
            if sys.platform == "darwin":
                _status("updating", "Building the Mac app (a few minutes)")
                _mac_app()
                relaunch = True
            else:
                _status("updating", "Building the web app")
                _run(["pnpm", "build"], ROOT / "app", 600)
        if _lock_hash(ROOT / "mobile/package-lock.json") != mobile_lock:
            notes.append("The iPhone app's packages changed; the next iPhone update installs them first.")
        if iphone_rebuild:
            notes.append("This version needs a new iPhone build: in the Ghost Bot folder run `cd mobile && npm run iphone` "
                         "with the iPhone plugged in.")
        last = {"from": first[:7], "to": _git("rev-parse", "--short", "HEAD"), "at": time.time(),
                "changes": changes, "notes": notes, "relaunch": relaunch}
        _save(last=last, pending=None)
        _status("done", "Updated.", **{k: v for k, v in last.items() if k != "at"})
        log.info("code updated %s -> %s", last["from"], last["to"])
        return {"ok": True, **last}
    except Exception as exc:  # noqa: BLE001 - shown in Settings
        _status("failed", str(exc)[:700])
        log.warning("code update failed: %s", exc)
        return {"ok": False, "error": str(exc)[:700]}
    finally:
        _LOCK.release()


def _mac_app() -> None:
    """Build the Mac app and put it in /Applications (the open window keeps running the old one until reopened)."""
    _run(mac_build_command(), ROOT / "app", 2400)
    built = ROOT / "app/src-tauri/target/release/bundle/macos" / APP_NAME
    if not built.is_dir():
        raise RuntimeError("The Mac build finished but Ghost Bot.app was missing from the build folder.")
    _sign_mac_app(built)
    target = Path("/Applications") / APP_NAME
    fresh = target.with_name(f".{APP_NAME}.new")
    old = target.with_name(f".{APP_NAME}.old")
    shutil.rmtree(fresh, ignore_errors=True)
    subprocess.run(["ditto", str(built), str(fresh)], check=True, timeout=300)
    subprocess.run(["xattr", "-dr", "com.apple.quarantine", str(fresh)], capture_output=True, timeout=60)
    shutil.rmtree(old, ignore_errors=True)
    if target.exists():
        target.rename(old)
    try:
        fresh.rename(target)
    except OSError:
        if old.exists():
            old.rename(target)
        raise
    shutil.rmtree(old, ignore_errors=True)


SIGN_IDENTITY_ENV = "GHOSTBOT_SIGN_IDENTITY"  # a codesign identity to use instead of the one found in the Keychain
_IDENTITY_LINE = re.compile(r'^\s*\d+\)\s+([0-9A-F]{40})\s+"([^"]+)"', re.M)


def signing_identity() -> str:
    """The certificate the Mac app is signed with: a Developer ID or Apple Development identity from this Mac's
    Keychain (stable, so macOS sees every update as the same app), else "-" (ad hoc)."""
    chosen = os.environ.get(SIGN_IDENTITY_ENV, "").strip()
    if chosen:
        return chosen
    try:
        listed = subprocess.run(["security", "find-identity", "-v", "-p", "codesigning"], capture_output=True,
                                text=True, timeout=30).stdout
    except (OSError, subprocess.TimeoutExpired):
        return "-"
    found = _IDENTITY_LINE.findall(listed)
    for kind in ("Developer ID Application:", "Apple Development:"):
        for sha1, name in found:
            if name.startswith(kind):
                return sha1  # the hash, not the name: two certificates can share a name
    return "-"


def _sign_mac_app(app: Path) -> str:
    """Sign the whole bundle, notifier helper included (a local build carries only the linker's signature, which
    doesn't cover the bundle's files). With a certificate first; if that fails (a locked Keychain, an expired
    certificate) ad hoc, so an update never fails over signing. Returns the identity used."""
    identity = signing_identity()
    for attempt in dict.fromkeys([identity, "-"]):
        signed = subprocess.run(["codesign", "--force", "--deep", "--timestamp=none", "--sign", attempt, str(app)],
                                capture_output=True, text=True, timeout=300)
        if signed.returncode == 0:
            if attempt != identity:
                log.warning("signed the Mac app ad hoc: the certificate failed (%s)", (signed.stderr or "").strip()[-200:])
            return attempt
        last = (signed.stderr or signed.stdout).strip()[-300:]
    raise RuntimeError("Could not sign the new Mac app: " + last)


def mac_build_command() -> list[str]:
    """`tauri build` for this Mac. Updater archives must be signed with the release key, which only the person who
    publishes releases has: without it, skip them (the update installs from source, so they aren't needed), or
    the build fails at the very end after making the app."""
    command = ["pnpm", "tauri", "build", "--bundles", "app"]
    if not os.environ.get("TAURI_SIGNING_PRIVATE_KEY"):
        command += ["--config", json.dumps({"bundle": {"createUpdaterArtifacts": False}})]
    return command


def restart_soon(delay: float = 3.0) -> bool:
    """Exit so launchd starts the new hub (the Mac agent keeps it alive). Elsewhere nothing restarts the hub at once,
    so it keeps running and Settings asks for a restart instead."""
    managed = os.environ.get("XPC_SERVICE_NAME", "").startswith("bot.groove")
    if not managed and sys.platform == "darwin":
        with contextlib.suppress(OSError, subprocess.TimeoutExpired):
            job = subprocess.run(["/bin/launchctl", "print", f"gui/{os.getuid()}/bot.groove.hub"],
                                 capture_output=True, text=True, timeout=4)
            managed = job.returncode == 0 and bool(re.search(rf"^\s*pid = {os.getpid()}\s*$", job.stdout, re.M))
    if not managed:
        return False
    threading.Timer(delay, lambda: os._exit(0)).start()
    return True


def due() -> bool:
    return time.time() - float(_saved().get("checkedAt") or 0) > CHECK_EVERY
