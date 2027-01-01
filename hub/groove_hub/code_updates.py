"""Ghost Bot code updates: this install gets new code from its own GitHub copy, keeping its data and setup.

Three steps, each its own button in Settings > About (the owner, 8 Dec 2026: "one to download the update and one to
apply it and rebuild it on the PC, and one to send it to the iPhone"):
1. download(): fetch the new commits and check, without touching a file, that they will go in: local commits and
   local edits merge cleanly (git merge-tree on objects only) and the new hub code compiles. Shows the version.
2. apply(): merge, build the web app, rebuild the desktop app (Windows: ghost-bot.exe beside the running one; Mac:
   Ghost Bot.app), then restart the hub once no bot is mid-reply. The window then offers "Restart Ghost Bot".
3. Sending it to the iPhone is phone_updates.send().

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
- A file git doesn't track that has the name of a new one is set aside first (GrooveBot/update-set-aside): dropped
  when both are the same, kept there and named when it is the owner's own, put back when the update fails.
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

from . import HUB_VERSION
from .config import ROOT, STATE_DIR

log = logging.getLogger("groove.code")

STATE_FILE = STATE_DIR / "code-update.json"
CHECK_EVERY = 6 * 3600
_LOCK = threading.Lock()
_SAVE_LOCK = threading.Lock()
# idle | downloading | downloaded | blocked | updating | restarting | failed | done, with message, at and (while
# updating) step/steps for the progress line.
STATUS: dict = {"state": "idle"}
APP_NAME = "Ghost Bot.app"
WIN_EXE = "ghost-bot.exe"
WATCHDOG_TASK = "Groove Hub watchdog"  # scripts/install-hub-watchdog.ps1; starts the hub outside any app package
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


# Files the desktop window is built from: a change here means the Windows/Mac app needs a rebuild to show it.
APP_FILES = ("app", ":(exclude)app/tests", ":(exclude)app/src-tauri/gen", ":(exclude)app/README.md")


def _head_at_start() -> str:
    with contextlib.suppress(Exception):
        return _git("rev-parse", "HEAD", timeout=15, check=False)
    return ""


# The commit this hub process started on: a checkout that moved past it (an update, or an agent's git pull) with
# hub changes means the hub must restart to run them.
STARTED_ON = _head_at_start()


def _version_at(rev: str) -> str:
    """HUB_VERSION in a commit: the one version number the hub and every app carry (app/tests/versions.test.mjs)."""
    found = re.search(r'HUB_VERSION = "([^"]+)"', _git("show", f"{rev}:hub/groove_hub/__init__.py", check=False))
    return found.group(1) if found else ""


def _changed(since: str, until: str, *paths: str) -> list[str]:
    """Files changed between two commits ([] when either is unknown to this checkout)."""
    if not since or not until:
        return []
    return _git("diff", "--name-only", since, until, "--", *paths, check=False).splitlines()


def check(fetch: bool = True) -> dict:
    """What is waiting upstream: commit titles, the version number, and which parts of the install they touch."""
    upstream = _upstream()
    if not upstream:
        return {"ok": False, "available": False, "error": "This copy of Ghost Bot isn't linked to a GitHub branch."}
    if fetch:
        remote, _, branch = upstream.partition("/")
        try:
            _git("fetch", "--quiet", remote, branch, timeout=120)
        except (RuntimeError, subprocess.TimeoutExpired) as exc:
            raise RuntimeError("GitHub couldn't be reached, so nothing was downloaded. Check the internet "
                               "connection and try again. (" + str(exc)[-200:] + ")") from exc
        _save(checkedAt=time.time())
    behind = int(_git("rev-list", "--count", "HEAD..@{u}") or 0)
    ahead = int(_git("rev-list", "--count", "@{u}..HEAD") or 0)
    files = _git("diff", "--name-only", "HEAD...@{u}").splitlines() if behind else []
    titles = _git("log", "--format=%s", "--no-merges", "-15", "HEAD..@{u}").splitlines() if behind else []
    head, target = _git("rev-parse", "HEAD"), _git("rev-parse", "@{u}")
    version = _version_at("HEAD") or HUB_VERSION
    got = _saved().get("downloaded") or {}
    return {
        "ok": True, "available": behind > 0, "behind": behind, "ahead": ahead, "upstream": upstream,
        "current": head[:7], "target": target[:7],
        "version": version, "targetVersion": (_version_at("@{u}") or version) if behind else version,
        "running": HUB_VERSION,
        # The hub runs older hub code than the checkout holds (it was updated but not restarted).
        "restartNeeded": bool(STARTED_ON and STARTED_ON != head and _changed(STARTED_ON, head, "hub")),
        "downloaded": got if behind and got.get("target") == target else None,
        "changes": [t[:140] for t in titles if t.strip()],
        "localEdits": _dirty()[:20],
        "desktop": any(f.startswith("app/") and not f.startswith("app/src-tauri/gen/") for f in files),
        "iphoneRebuild": _native_phone_change(files),
        "checkedAt": _saved().get("checkedAt"),
    }


def _merge_tree(*args: str) -> tuple[str, list[str]]:
    """`git merge-tree --write-tree`: merges commits on objects only (no file, index or ref changes).
    Returns (tree, conflicted files); ("", []) when this git is too old to say (it is then left to apply())."""
    done = subprocess.run(["git", "merge-tree", "--write-tree", "--name-only", "--no-messages", *args], cwd=ROOT,
                          capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120,
                          creationflags=_flags(), env=_env())
    lines = done.stdout.splitlines()
    if done.returncode not in (0, 1) or not lines:
        return "", []
    return lines[0].strip(), [] if done.returncode == 0 else [f for f in dict.fromkeys(lines[1:]) if f.strip()]


def preflight(ahead: int) -> tuple[str, str]:
    """Will the new code go in? Checked on git objects only, so nothing in the checkout changes.
    Returns (problem or "", the tree the install would end on)."""
    tree = "@{u}"
    if ahead:  # this install has its own commits: they and the new code must merge cleanly
        merged, clash = _merge_tree("HEAD", "@{u}")
        if clash:
            return ("This PC's own commits and the new code change the same lines (" + ", ".join(clash[:6]) +
                    "), so it can't be installed from here. Ask Claude Code to run `git pull` in the Ghost Bot folder "
                    "and settle it."), ""
        if merged:
            tree = _git(*_WHO, "commit-tree", merged, "-p", "HEAD", "-p", "@{u}", "-m", "ghost-update preflight")
    stash = _git(*_WHO, "stash", "create", "ghost-update preflight", check=False) if _dirty() else ""
    if stash:  # local edits: they must go back on top of the new code (the stash pop in apply())
        merged, clash = _merge_tree(f"--merge-base={stash}^1", tree, stash)
        if clash:
            return ("Your own edits and the new code change the same files (" + ", ".join(clash[:6]) + "). "
                    "Ask Claude Code to run `git stash && git pull && git stash pop` in the Ghost Bot folder and settle "
                    "them, then download again."), ""
    for name in _git("ls-tree", "-r", "--name-only", tree, "--", "hub/groove_hub").splitlines():
        if not name.endswith(".py"):
            continue
        try:
            compile(_git("show", f"{tree}:{name}"), name, "exec")
        except SyntaxError as exc:
            return (f"The new hub code doesn't start ({name}, line {exc.lineno}), so it wasn't installed. "
                    "Tell the owner of Ghost Bot."), ""
    return "", _git("rev-parse", tree)


def download() -> dict:
    """Step 1: get the new version onto this PC and check it will install. Changes no file of the checkout."""
    if not _LOCK.acquire(blocking=False):
        return {"ok": False, "error": "An update is already running."}
    try:
        _save(failed=None)
        _status("downloading", "Downloading the new version")
        info = check(fetch=True)
        if not info.get("ok"):
            raise RuntimeError(info["error"])
        if not info.get("available"):
            _status("idle", "Ghost Bot is up to date.")
            return {"ok": True, "upToDate": True}
        _status("downloading", f"Checking that version {info['targetVersion']} installs cleanly")
        problem, _tree = preflight(info["ahead"])
        got = {"target": _git("rev-parse", "@{u}"), "version": info["targetVersion"], "at": time.time(),
               "changes": info["changes"][:10], "problem": problem or None}
        _save(downloaded=got)
        if problem:
            _status("blocked", problem)
            return {"ok": False, "error": problem}
        _status("downloaded", f"Version {info['targetVersion']} is downloaded and ready to install.")
        return {"ok": True, **got}
    except Exception as exc:  # noqa: BLE001 - shown in Settings
        _fail(str(exc))
        return {"ok": False, "error": str(exc)[:700]}
    finally:
        _LOCK.release()


def _fail(message: str) -> None:
    """A failure stays on screen after a hub restart, with a Try again button, until the next try."""
    _status("failed", message[:700])
    _save(failed={"message": message[:700], "at": time.time()})
    log.warning("code update failed: %s", message)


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


def window(build: str = "", app: str = "") -> dict:
    """The desktop window that asks: whether it runs older app code than this checkout, and whether a newer app,
    built here, waits for a restart. `build` is the commit the window was built from (__APP_BUILD__), `app` its
    version; windows built before 0.3.6 only know their version."""
    try:
        head = _git("rev-parse", "HEAD")
        version = _version_at("HEAD") or HUB_VERSION
        built = _saved().get("desktopBuilt") or {}
        known = bool(build) and _git("cat-file", "-t", build, check=False).strip() == "commit"
        # Built from a commit this checkout knows: stale when the app's files changed since. Otherwise (a window from
        # before 0.3.6, or built from a commit that is gone) only the version number can tell.
        stale = bool(_changed(build, head, *APP_FILES)) if known else bool(app) and app != version
        made = str(built.get("commit") or "")
        # This hub already built a newer app that is up to date with the checkout: the window only has to restart.
        ready = stale and bool(made) and made != build and not _changed(made, head, *APP_FILES)
        return {"stale": stale, "ready": ready, "version": app or None, "build": build[:7] or None,
                "built": built or None, "exe": desktop_exe() is not None}
    except Exception as exc:  # noqa: BLE001 - shown in Settings
        return {"stale": False, "ready": False, "error": str(exc)[:200]}


def desktop_exe() -> Path | None:
    """The Windows app this checkout builds (the Start menu opens it): only then does an update rebuild it."""
    exe = ROOT / "app/src-tauri/target/release" / WIN_EXE
    return exe if sys.platform == "win32" and exe.is_file() else None


def view(build: str = "", app: str = "") -> dict:
    saved = _saved()
    try:
        info = check(fetch=False)
    except Exception as exc:  # noqa: BLE001 - shown in Settings
        info = {"ok": False, "available": False, "error": str(exc)[:300]}
    status = dict(STATUS)
    if status.get("state") in (None, "idle") and saved.get("failed"):
        status = {"state": "failed", **saved["failed"]}  # the last try failed before a restart: still say so
    return {**info, "status": status, "last": saved.get("last"), "retry": bool(saved.get("pending")),
            "platform": sys.platform, "window": window(build, app) if (build or app) else None}


def _in_the_way(until: str) -> list[str]:
    """Files here that git doesn't track but the new code adds: git refuses to merge over them (31 Dec 2026: an
    agent's handoff was already in the folder when the same file came with the update)."""
    new = _git("diff", "--name-only", "--no-renames", "--diff-filter=A", "-z", f"HEAD...{until}", check=False).split("\0")
    tracked = set(_git("ls-files", "-z", "--", *[f":(literal){f}" for f in new if f], check=False).split("\0")) if any(new) else set()
    return [f for f in new if f and f not in tracked and (ROOT / f).is_file()]


def _set_aside(until: str) -> tuple[Path | None, list[str], list[str]]:
    """Move those files out of the way, into the hub's data folder. Returns (folder, moved, the ones that differ
    from the file the update brings, which are the owner's own work and stay in that folder)."""
    names = _in_the_way(until)
    if not names:
        return None, [], []
    own = [f for f in names if _git("hash-object", f"--path={f}", "--", f, check=False) != _git("rev-parse", f"{until}:{f}", check=False)]
    folder = STATE_DIR / "update-set-aside" / f"{time.strftime('%Y%m%d-%H%M%S')}-{time.time_ns() % 1_000_000:06d}"
    moved: list[str] = []
    try:
        for name in names:
            (folder / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.move(ROOT / name, folder / name)
            moved.append(name)
    except OSError as exc:
        _put_back(folder, moved)
        raise RuntimeError(f"{name} is open in another program, so nothing was changed. Close it and try again. ({exc})") from exc
    return folder, moved, own


def _put_back(folder: Path | None, names: list[str]) -> None:
    """After a failed update: the files set aside go back where they were (never over a file that is there)."""
    for name in names:
        if folder and (folder / name).is_file() and not (ROOT / name).exists():
            (ROOT / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.move(folder / name, ROOT / name)


def _merge_failed(exc: RuntimeError) -> str:
    """Why git didn't take the new code, in words that fit: only a real conflict is about the same lines."""
    reason = str(exc)
    if "CONFLICT" in reason or "Automatic merge failed" in reason:
        return ("Your own commits and the new code change the same lines, so nothing was changed. "
                "Ask Claude Code to run `git pull` in the Ghost Bot folder and settle it. " + reason[:200])
    return "Git couldn't put the new code in, so nothing was changed. " + reason[:400]


def _lock_hash(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else ""


def _restore(before: str, stashed: bool) -> None:
    """Put the checkout back exactly as it was before this update."""
    _git("merge", "--abort", check=False)
    # With the edits in the stash a hard reset loses nothing; without a stash --keep refuses rather than touch them.
    _git("reset", "--hard" if stashed else "--keep", before)
    if stashed:
        _git("stash", "pop")


def _progress(label: str) -> None:
    """The step that runs now; the ones before it are listed as done, so Settings shows where the update is."""
    running = STATUS.get("state") == "updating"
    if running and STATUS.get("message") == label:
        return  # the route already showed this step when the button was tapped: listing it as done would repeat it
    done = [*STATUS.get("done", []), STATUS["message"]] if running and STATUS.get("message") else []
    _status("updating", label, done=done, started=STATUS.get("started") if running else time.time())


def apply(build: str = "", app: str = "", rebuild: bool = False) -> dict:
    """Step 2: get the new code, keep local edits, check it, rebuild what changed (the web app, and the Windows or
    Mac app), then the caller restarts the hub. `build`/`app` say which desktop window asked (window()); `rebuild`
    rebuilds that window's app even when no new code waits (it was updated by a git pull, say). Runs in a thread."""
    if not _LOCK.acquire(blocking=False):
        return {"ok": False, "error": "An update is already running."}
    try:
        _save(failed=None)
        _progress("Getting the new code")
        info = check(fetch=True)
        if not info.get("ok"):
            raise RuntimeError(info["error"])
        pending = _saved().get("pending") or {}
        shown = window(build, app) if (build or app) else {}
        # An app already built here for this code only waits for the window to restart: building it again changes
        # nothing (9 Dec 2026: three rebuilds of the same 0.3.8 in a row while the open window stayed on 0.3.7).
        built_already = bool(shown.get("ready")) and not info.get("available") and not pending
        desktop = desktop_exe() is not None and (rebuild or bool(shown.get("stale"))) and not built_already
        if not info.get("available") and not pending and not desktop:
            if built_already:
                version = (shown.get("built") or {}).get("version") or info.get("version")
                _status("idle", f"Ghost Bot {version} is already built. Restart Ghost Bot to use it.")
                return {"ok": True, "upToDate": True, "restartApp": True}
            _status("idle", "Ghost Bot is up to date.")
            return {"ok": True, "upToDate": True}
        if info["available"]:
            problem, _tree = preflight(info["ahead"])  # the same checks as Download, in case it was skipped
            if problem:
                _save(downloaded={"target": _git("rev-parse", "@{u}"), "version": info["targetVersion"],
                                  "at": time.time(), "changes": info["changes"][:10], "problem": problem})
                raise RuntimeError(problem)
        before = _git("rev-parse", "HEAD")
        app_lock, mobile_lock = _lock_hash(ROOT / "app/pnpm-lock.yaml"), _lock_hash(ROOT / "mobile/package-lock.json")
        stashed = info["available"] and bool(_dirty())
        aside, moved, own = _set_aside("@{u}") if info["available"] else (None, [], [])
        if stashed:
            try:
                _git(*_WHO, "stash", "push", "-m", f"ghost-update {time.strftime('%Y-%m-%d %H:%M')}")
            except RuntimeError:
                _put_back(aside, moved)
                raise
        try:
            if info["available"] and info["ahead"]:
                _git(*_WHO, "merge", "--no-edit", "@{u}", timeout=120)  # local commits stay; upstream is merged in
            elif info["available"]:
                _git("merge", "--ff-only", "@{u}", timeout=120)
        except RuntimeError as exc:
            _restore(before, stashed)
            _put_back(aside, moved)
            raise RuntimeError(_merge_failed(exc)) from exc
        _progress("Checking the new hub code")
        if not compileall.compile_dir(str(ROOT / "hub" / "groove_hub"), quiet=1, force=True):
            _restore(before, stashed)
            _put_back(aside, moved)
            raise RuntimeError("The new hub code doesn't start on this computer, so nothing was changed. "
                               "Tell the owner of Ghost Bot.")
        if stashed:
            popped = subprocess.run(["git", "stash", "pop"], cwd=ROOT, capture_output=True, text=True,
                                    creationflags=_flags(), env=_env())
            if popped.returncode:
                clash = _git("diff", "--name-only", "--diff-filter=U", check=False).splitlines()
                _git("reset", "--hard", before)
                _git("stash", "pop")  # the edits go back on the code they were made on
                _put_back(aside, moved)
                raise RuntimeError("Your own edits and the new code change the same files ("
                                   + ", ".join(clash[:6] or ["several files"]) + "), so nothing was changed. "
                                   "Ask Claude Code to run `git stash && git pull && git stash pop` and settle them.")
        kept_note = ""
        if aside and own:
            kept_note = f"Your own {', '.join(own[:4])} had the name of a new file. Yours is kept in {aside}."
        for name in moved:
            if name not in own:
                (aside / name).unlink(missing_ok=True)  # the same file came with the update
        first = pending.get("from", before)
        changed = _git("diff", "--name-only", first, "HEAD").splitlines()
        changes = [*info.get("changes", []), *pending.get("changes", [])][:10]
        iphone_rebuild = info.get("iphoneRebuild") or pending.get("iphoneRebuild")
        _save(pending={"from": first, "changes": changes, "iphoneRebuild": iphone_rebuild})
        notes: list[str] = [kept_note] if kept_note else []
        relaunch = False
        app_changed = any(f.startswith("app/") for f in changed)
        desktop = desktop_exe() is not None and (desktop or app_changed)
        if app_changed or desktop:
            if pending or _lock_hash(ROOT / "app/pnpm-lock.yaml") != app_lock or not (ROOT / "app/node_modules").is_dir():
                _progress("Installing the app's packages")
                _run(["pnpm", "install", "--frozen-lockfile"], ROOT / "app", 900)
            if sys.platform == "darwin":
                _progress("Building the Mac app (a few minutes)")
                _mac_app()
                relaunch = True
            elif desktop:
                # `tauri build` builds the web app first (beforeBuildCommand), so this one step does both.
                _progress("Building the Windows app (a few minutes)")
                _windows_app()
                relaunch = True
            else:
                _progress("Building the web app")
                _run(["pnpm", "build"], ROOT / "app", 600)
        if _lock_hash(ROOT / "mobile/package-lock.json") != mobile_lock:
            notes.append("The iPhone app's packages changed; the next iPhone update installs them first.")
        if iphone_rebuild:
            notes.append("This version needs a new iPhone build: in the Ghost Bot folder run `cd mobile && npm run iphone` "
                         "with the iPhone plugged in.")
        head = _git("rev-parse", "HEAD")
        hub_changed = bool(_changed(STARTED_ON, head, "hub")) if STARTED_ON else any(f.startswith("hub/") for f in changed)
        last = {"from": first[:7], "to": head[:7], "at": time.time(), "version": _version_at("HEAD") or HUB_VERSION,
                "changes": changes, "notes": notes, "relaunch": relaunch, "desktop": desktop}
        _save(last=last, pending=None, downloaded=None)
        _status("done", "Updated.", **{k: v for k, v in last.items() if k != "at"},
                done=[*STATUS.get("done", []), STATUS.get("message", "")])
        log.info("code updated %s -> %s", last["from"], last["to"])
        # The Mac's launchd agent restarted the hub after every update before 0.3.6; other installs restart it only
        # when the hub's own code changed (an app-only update needs no restart: the hub serves app/dist from disk).
        return {"ok": True, **last, "restart": hub_changed or sys.platform == "darwin"}
    except Exception as exc:  # noqa: BLE001 - shown in Settings
        _fail(str(exc))
        return {"ok": False, "error": str(exc)[:700]}
    finally:
        _LOCK.release()


def windows_build_command() -> list[str]:
    """`tauri build` for this PC: the exe only (the installer step isn't needed for an install from source, and its
    updater archives need the release key)."""
    command = ["pnpm", "tauri", "build", "--no-bundle"]
    if not os.environ.get("TAURI_SIGNING_PRIVATE_KEY"):
        command += ["--config", json.dumps({"bundle": {"createUpdaterArtifacts": False}})]
    return command


def _windows_app() -> None:
    """Build ghost-bot.exe where the Start menu opens it. The open window keeps its exe in use, which Windows lets
    you rename but not replace: the old one moves aside (ghost-bot.old-<time>.exe), the build writes the new one,
    and a failed build puts the old one back. The window keeps running until Restart Ghost Bot."""
    folder = ROOT / "app/src-tauri/target/release"
    exe = folder / WIN_EXE
    for leftover in folder.glob("ghost-bot.old-*.exe"):
        with contextlib.suppress(OSError):
            leftover.unlink()  # from earlier updates; one still running stays until its window closes
    aside: Path | None = None
    if exe.is_file():
        aside = folder / f"ghost-bot.old-{time.strftime('%Y%m%d-%H%M%S')}.exe"
        try:
            exe.rename(aside)
        except OSError as exc:
            raise RuntimeError("Windows wouldn't let the open Ghost Bot app be replaced. Close Ghost Bot, open it "
                               f"again and retry. ({exc})") from exc
    try:
        _run(windows_build_command(), ROOT / "app", 2400)
        if not exe.is_file():
            raise RuntimeError("The Windows build finished but ghost-bot.exe was missing from the build folder.")
    except Exception:
        if aside is not None and not exe.exists():
            aside.rename(exe)  # the window and the Start menu keep the app they had
        raise
    _save(desktopBuilt={"commit": _git("rev-parse", "HEAD"), "version": _version_at("HEAD") or HUB_VERSION,
                        "at": time.time()})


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
    """Exit so the new hub starts: launchd on a Mac (the Mac agent keeps it alive), the watchdog task on Windows.
    Without either nothing would start it again, so the hub keeps running and Settings asks for a restart instead."""
    if sys.platform == "win32":
        return _restart_windows(delay)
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


def _restart_windows(delay: float) -> bool:
    """Exit, and have the "Groove Hub watchdog" task start the new hub. The task starts it outside any app package
    (STATUS 2026-11-18) and runs every minute by itself, so the hub comes back even if this nudge is lost."""
    try:
        listed = subprocess.run(["schtasks", "/query", "/tn", WATCHDOG_TASK], capture_output=True, timeout=20,
                                creationflags=_flags())
    except (OSError, subprocess.SubprocessError):
        return False
    if listed.returncode:
        return False
    nudge = ["powershell.exe", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command",
             f"Start-Sleep -Seconds {int(delay) + 4}; schtasks /run /tn '{WATCHDOG_TASK}' | Out-Null"]
    base = 0x0800_0000 | 0x0000_0200  # CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP
    for flags in (base | 0x0100_0000, base):  # CREATE_BREAKAWAY_FROM_JOB when allowed, so it outlives the hub
        try:
            subprocess.Popen(nudge, creationflags=flags, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, close_fds=True)
            break
        except OSError:
            continue
    threading.Timer(delay, lambda: os._exit(0)).start()
    return True


def due() -> bool:
    return time.time() - float(_saved().get("checkedAt") or 0) > CHECK_EVERY
