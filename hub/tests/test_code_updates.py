"""code_updates: new code comes in, the install's own edits and ignored data stay, and a bad update changes nothing."""
from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("GROOVE_STATE_DIR", tempfile.mkdtemp())

from groove_hub import code_updates as cu  # noqa: E402


def git(cwd: Path, *args: str) -> str:
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


def setup() -> tuple[Path, Path]:
    base = Path(tempfile.mkdtemp())
    origin, owner, friend = base / "origin.git", base / "owner", base / "friend"
    git(base, "init", "--bare", "-b", "main", str(origin))
    git(base, "clone", str(origin), str(owner))
    for repo in (owner,):
        git(repo, "config", "user.email", "t@example.com"), git(repo, "config", "user.name", "t")
    (owner / "hub/groove_hub").mkdir(parents=True)
    (owner / "hub/groove_hub/a.py").write_text("X = 1\n")
    (owner / "notes.txt").write_text("one\ntwo\nthree\n")
    (owner / ".gitignore").write_text("data/\n")
    git(owner, "add", "-A"), git(owner, "commit", "-m", "first"), git(owner, "push", "-u", "origin", "main")
    git(base, "clone", str(origin), str(friend))
    git(friend, "config", "user.email", "f@example.com"), git(friend, "config", "user.name", "f")
    (friend / "data").mkdir()
    (friend / "data/mine.json").write_text('{"groups": ["Friends"]}')
    cu.ROOT = friend
    cu.STATE_FILE.unlink(missing_ok=True)  # each test starts with no saved update state
    cu.STATUS.clear()
    cu.STATUS.update(state="idle")
    return owner, friend


def publish(owner: Path, path: str, text: str, title: str) -> None:
    (owner / path).write_text(text)
    git(owner, "add", "-A"), git(owner, "commit", "-m", title), git(owner, "push")


def test_update_keeps_local_edits_and_data():
    owner, friend = setup()
    publish(owner, "hub/groove_hub/a.py", "X = 2\n", "Hub fix")
    (friend / "notes.txt").write_text("one\ntwo\nthree\nfriend's own line\n")
    info = cu.check(True)
    assert info["available"] and info["behind"] == 1 and info["changes"] == ["Hub fix"] and info["localEdits"] == ["notes.txt"]
    result = cu.apply()
    assert result["ok"], result
    assert (friend / "hub/groove_hub/a.py").read_text() == "X = 2\n"
    assert "friend's own line" in (friend / "notes.txt").read_text()
    assert (friend / "data/mine.json").read_text() == '{"groups": ["Friends"]}'
    assert not cu.check(False)["available"]


def test_clashing_edit_changes_nothing():
    owner, friend = setup()
    publish(owner, "notes.txt", "one\nTWO\nthree\n", "Owner edit")
    (friend / "notes.txt").write_text("one\nzwei\nthree\n")
    before = git(friend, "rev-parse", "HEAD")
    result = cu.apply()
    assert not result["ok"] and "notes.txt" in result["error"], result
    assert git(friend, "rev-parse", "HEAD") == before
    assert (friend / "notes.txt").read_text() == "one\nzwei\nthree\n"
    assert git(friend, "stash", "list") == ""


def test_broken_hub_code_changes_nothing():
    owner, friend = setup()
    publish(owner, "hub/groove_hub/a.py", "def broken(:\n", "Broken")
    (friend / "notes.txt").write_text("one\ntwo\nthree\nkeep me\n")
    before = git(friend, "rev-parse", "HEAD")
    result = cu.apply()
    assert not result["ok"] and "doesn't start" in result["error"], result
    assert git(friend, "rev-parse", "HEAD") == before
    assert (friend / "hub/groove_hub/a.py").read_text() == "X = 1\n"
    assert "keep me" in (friend / "notes.txt").read_text()
    assert git(friend, "stash", "list") == ""


def test_local_commits_are_merged_not_lost():
    owner, friend = setup()
    publish(owner, "hub/groove_hub/a.py", "X = 3\n", "Owner change")
    (friend / "extra.txt").write_text("friend fix\n")
    git(friend, "add", "extra.txt"), git(friend, "commit", "-m", "Friend fix")
    result = cu.apply()
    assert result["ok"], result
    assert (friend / "extra.txt").is_file() and (friend / "hub/groove_hub/a.py").read_text() == "X = 3\n"


def test_failed_app_build_can_retry_after_merge():
    owner, friend = setup()
    (owner / "app").mkdir()
    (owner / "app/index.html").write_text("new app")
    git(owner, "add", "app"), git(owner, "commit", "-m", "App update"), git(owner, "push")
    (friend / "notes.txt").write_text("my edit\n")
    with patch.object(cu, "_run", side_effect=RuntimeError("Node failed to start")):
        result = cu.apply()
    assert not result["ok"] and cu.view()["retry"] and not cu.view()["available"], result
    with patch.object(cu, "_run") as run, patch.object(cu, "_mac_app") as mac_app:
        result = cu.apply()
    assert result["ok"] and not cu.view()["retry"], result
    if sys.platform == "darwin":  # a Mac builds the whole app (its build runs `pnpm build` too)
        mac_app.assert_called_once()
    else:
        assert any(call.args[0] == ["pnpm", "build"] for call in run.call_args_list)
    assert (friend / "notes.txt").read_text() == "my edit\n"


def test_build_env_and_command_suit_the_tauri_cli():
    assert cu._env()["CI"] == "true"  # "1" made `tauri build` stop with "invalid value '1' for '--ci'"
    with patch.dict(os.environ, {}, clear=False):
        os.environ.pop("TAURI_SIGNING_PRIVATE_KEY", None)
        command = cu.mac_build_command()
    assert command[:5] == ["pnpm", "tauri", "build", "--bundles", "app"]
    assert '"createUpdaterArtifacts": false' in command[-1]
    with patch.dict(os.environ, {"TAURI_SIGNING_PRIVATE_KEY": "release-key"}):
        assert "--config" not in cu.mac_build_command()


# ---------------------------------------------------------------- 0.3.6: Download, then Install and rebuild


def test_a_new_file_that_is_already_here_does_not_stop_the_update():
    """31 Dec 2026: an agent left its handoff in the checkout, the same file came with the update, and git refused."""
    owner, friend = setup()
    publish(owner, "handoff.md", "same words\n", "Handoff")
    (friend / "handoff.md").write_bytes(b"same words\r\n" if sys.platform == "win32" else b"same words\n")
    assert cu.download()["ok"], cu.STATUS
    result = cu.apply()
    assert result["ok"], result
    assert (friend / "handoff.md").read_text() == "same words\n"
    assert "handoff.md" not in git(friend, "status", "--porcelain") and result["notes"] == []
    assert not cu.check(False)["available"]


def test_my_own_file_with_the_name_of_a_new_one_is_kept_aside():
    owner, friend = setup()
    publish(owner, "plan.md", "the owner's plan\n", "Plan")
    (friend / "plan.md").write_text("my own plan\n")
    (friend / "notes.txt").write_text("one\ntwo\nthree\nmine\n")
    result = cu.apply()
    assert result["ok"], result
    assert (friend / "plan.md").read_text() == "the owner's plan\n"
    assert "mine" in (friend / "notes.txt").read_text()
    kept = list((cu.STATE_DIR / "update-set-aside").rglob("plan.md"))
    assert [k.read_text() for k in kept] == ["my own plan\n"]
    assert any("plan.md" in note and str(kept[0].parent) in note for note in result["notes"]), result


def test_files_set_aside_come_back_when_the_update_fails():
    owner, friend = setup()
    publish(owner, "draft.md", "new\n", "Draft")
    (friend / "draft.md").write_text("my draft\n")
    before = git(friend, "rev-parse", "HEAD")
    with patch.object(cu.compileall, "compile_dir", return_value=False):
        result = cu.apply()
    assert not result["ok"] and git(friend, "rev-parse", "HEAD") == before
    assert (friend / "draft.md").read_text() == "my draft\n"


def test_a_merge_that_fails_says_why():
    owner, friend = setup()
    publish(owner, "hub/groove_hub/a.py", "X = 2\n", "Hub fix")
    real = cu._git

    def locked(*args, **kw):
        if args[0] == "merge" and "--ff-only" in args:
            raise RuntimeError("git merge: fatal: Unable to create 'index.lock': File exists.")
        return real(*args, **kw)

    with patch.object(cu, "_git", locked):
        result = cu.apply()
    assert not result["ok"] and "index.lock" in result["error"] and "same lines" not in result["error"], result


def test_download_checks_without_touching_the_checkout():
    owner, friend = setup()
    publish(owner, "hub/groove_hub/__init__.py", 'HUB_VERSION = "9.9.9"\n', "Release 9.9.9")
    (friend / "notes.txt").write_text("one\ntwo\nthree\nmine\n")
    before = git(friend, "rev-parse", "HEAD")
    result = cu.download()
    assert result["ok"] and result["version"] == "9.9.9", result
    view = cu.view()
    assert view["available"] and view["targetVersion"] == "9.9.9" and view["downloaded"]["version"] == "9.9.9"
    assert view["status"]["state"] == "downloaded"
    assert git(friend, "rev-parse", "HEAD") == before and git(friend, "stash", "list") == ""
    assert (friend / "notes.txt").read_text().endswith("mine\n")
    assert cu.apply()["ok"] and cu.view()["version"] == "9.9.9" and cu.view()["downloaded"] is None


def test_download_names_a_clashing_edit_and_changes_nothing():
    owner, friend = setup()
    publish(owner, "notes.txt", "one\nTWO\nthree\n", "Owner edit")
    (friend / "notes.txt").write_text("one\nzwei\nthree\n")
    before = git(friend, "rev-parse", "HEAD")
    result = cu.download()
    assert not result["ok"] and "notes.txt" in result["error"], result
    assert cu.view()["status"]["state"] == "blocked" and cu.view()["downloaded"]["problem"]
    assert git(friend, "rev-parse", "HEAD") == before and git(friend, "stash", "list") == ""
    assert (friend / "notes.txt").read_text() == "one\nzwei\nthree\n"


def test_download_names_clashing_local_commits():
    owner, friend = setup()
    publish(owner, "notes.txt", "one\nTWO\nthree\n", "Owner edit")
    (friend / "notes.txt").write_text("one\nzwei\nthree\n")
    git(friend, "commit", "-am", "Friend edit")
    result = cu.download()
    assert not result["ok"] and "commits" in result["error"] and "notes.txt" in result["error"], result


def test_download_refuses_broken_hub_code():
    owner, friend = setup()
    publish(owner, "hub/groove_hub/a.py", "def broken(:\n", "Broken")
    result = cu.download()
    assert not result["ok"] and "doesn't start" in result["error"] and "a.py" in result["error"], result


def test_edits_on_other_lines_pass_with_windows_line_endings():
    owner, friend = setup()
    git(friend, "config", "core.autocrlf", "true")  # the owner's PC: CRLF files on disk, LF in git
    (friend / "notes.txt").unlink()
    git(friend, "checkout", "--", "notes.txt")
    assert b"\r\n" in (friend / "notes.txt").read_bytes()
    publish(owner, "notes.txt", "one\ntwo\nthree\nfour\n", "Owner adds a line")
    (friend / "notes.txt").write_bytes(b"ONE\r\ntwo\r\nthree\r\n")
    assert cu.download()["ok"]
    assert cu.apply()["ok"]
    assert (friend / "notes.txt").read_bytes().replace(b"\r\n", b"\n") == b"ONE\ntwo\nthree\nfour\n"


def test_a_failure_stays_visible_until_the_next_try():
    owner, friend = setup()
    publish(owner, "hub/groove_hub/a.py", "def broken(:\n", "Broken")
    cu.apply()
    cu.STATUS.clear()  # a hub restart forgets the live status
    cu.STATUS.update(state="idle")
    assert cu.view()["status"]["state"] == "failed"
    publish(owner, "hub/groove_hub/a.py", "X = 5\n", "Fixed")
    assert cu.apply()["ok"] and cu.view()["status"]["state"] == "done"


def test_window_knows_when_its_app_is_older_than_the_checkout():
    owner, friend = setup()
    (owner / "app").mkdir()
    (owner / "app/main.ts").write_text("one")
    git(owner, "add", "app"), git(owner, "commit", "-m", "App"), git(owner, "push")
    build = patch.object(cu, "_run")
    build.start()
    cu.apply()
    built = git(friend, "rev-parse", "HEAD")
    assert not cu.window(built, "0.0.1")["stale"]
    publish(owner, "notes.txt", "docs only\n", "Docs")
    cu.apply()
    assert not cu.window(built, "0.0.1")["stale"]  # no app file changed since that build
    publish(owner, "app/main.ts", "two", "App change")
    cu.apply()
    assert cu.window(built, "0.0.1")["stale"]
    assert cu.window("", "0.0.1")["stale"] and not cu.window("", cu.view()["version"])["stale"]  # older windows: version only
    build.stop()


def fake_windows(friend: Path):
    exe = friend / "app/src-tauri/target/release/ghost-bot.exe"
    exe.parent.mkdir(parents=True, exist_ok=True)
    exe.write_text("old app")
    return exe


def test_windows_update_rebuilds_the_app_beside_the_running_one():
    owner, friend = setup()
    (owner / "app").mkdir()
    (owner / "app/main.ts").write_text("one")
    git(owner, "add", "app"), git(owner, "commit", "-m", "App"), git(owner, "push")
    (friend / ".gitignore").write_text("data/\napp/src-tauri/target/\n")
    exe = fake_windows(friend)
    old_build = git(friend, "rev-parse", "HEAD")

    def build(args, cwd, timeout):
        if args[:3] == ["pnpm", "tauri", "build"]:
            assert "--no-bundle" in args and not exe.exists()  # the running exe moved aside first
            exe.write_text("new app")
    with patch.object(cu.sys, "platform", "win32"), patch.object(cu, "_run", side_effect=build) as run:
        result = cu.apply(old_build, "0.0.1")
        assert result["ok"] and result["relaunch"] and result["desktop"], result
        assert exe.read_text() == "new app"
        assert any(call.args[0][:3] == ["pnpm", "tauri", "build"] for call in run.call_args_list)
        assert not any(call.args[0] == ["pnpm", "build"] for call in run.call_args_list)  # tauri build does it
        window = cu.window(old_build, "0.0.1")
        assert window["stale"] and window["ready"], window
        assert not cu.window(git(friend, "rev-parse", "HEAD"), "0.0.1")["stale"]


def test_failed_windows_build_keeps_the_old_app():
    owner, friend = setup()
    publish(owner, "notes.txt", "new\n", "Docs")
    exe = fake_windows(friend)
    with patch.object(cu.sys, "platform", "win32"), \
            patch.object(cu, "_run", side_effect=RuntimeError("cargo failed")):
        result = cu.apply("", "0.0.0", rebuild=True)
    assert not result["ok"] and "cargo failed" in result["error"]
    assert exe.read_text() == "old app"


def test_rebuild_only_when_nothing_new_waits():
    owner, friend = setup()
    exe = fake_windows(friend)
    def build(args, cwd, timeout):
        if args[:3] == ["pnpm", "tauri", "build"]:
            exe.write_text("rebuilt")
    with patch.object(cu.sys, "platform", "win32"), patch.object(cu, "_run", side_effect=build) as run:
        assert cu.apply()["upToDate"]  # nothing new and no stale window: nothing to do
        result = cu.apply("", "0.0.0", rebuild=True)
    assert result["ok"] and result["desktop"] and any(c.args[0][:3] == ["pnpm", "tauri", "build"] for c in run.call_args_list)
    assert exe.read_text() == "rebuilt"


def test_a_built_app_waiting_for_its_restart_is_not_built_again():
    """9 Dec 2026: the open 0.3.7 window asked to install three times and the same 0.3.8 exe was rebuilt each time."""
    owner, friend = setup()
    (owner / "app").mkdir()
    (owner / "app/main.ts").write_text("one")
    git(owner, "add", "app"), git(owner, "commit", "-m", "App"), git(owner, "push")
    (friend / ".gitignore").write_text("data/\napp/src-tauri/target/\n")
    exe = fake_windows(friend)
    old_build = git(friend, "rev-parse", "HEAD")

    def build(args, cwd, timeout):
        if args[:3] == ["pnpm", "tauri", "build"]:
            exe.write_text("new app")
    with patch.object(cu.sys, "platform", "win32"), patch.object(cu, "_run", side_effect=build) as run:
        assert cu.apply(old_build, "0.0.1")["ok"]
        builds = sum(c.args[0][:3] == ["pnpm", "tauri", "build"] for c in run.call_args_list)
        assert builds == 1 and cu.window(old_build, "0.0.1")["ready"]
        for rebuild in (False, True):  # Install again, or Rebuild the app, from the window that still runs the old app
            result = cu.apply(old_build, "0.0.1", rebuild=rebuild)
            assert result["ok"] and result["upToDate"] and result["restartApp"], result
        assert sum(c.args[0][:3] == ["pnpm", "tauri", "build"] for c in run.call_args_list) == builds
        assert "Restart Ghost Bot" in cu.view(old_build, "0.0.1")["status"]["message"]
        assert exe.exists()


def test_progress_lists_each_step_once():
    owner, friend = setup()
    publish(owner, "notes.txt", "new\n", "Docs")
    cu.STATUS.update(state="updating", message="Getting the new code", done=[])  # what the route shows on the tap
    assert cu.apply()["ok"]
    assert cu.STATUS["done"].count("Getting the new code") == 1, cu.STATUS


def test_windows_restart_goes_through_the_watchdog_task():
    with patch.object(cu.sys, "platform", "win32"), \
            patch.object(cu.subprocess, "run", return_value=subprocess.CompletedProcess([], 0)), \
            patch.object(cu.subprocess, "Popen") as popen, patch.object(cu.threading, "Timer") as timer:
        assert cu.restart_soon(3.0)
    assert "Groove Hub watchdog" in " ".join(popen.call_args.args[0]) and timer.call_args.args[0] == 3.0
    with patch.object(cu.sys, "platform", "win32"), \
            patch.object(cu.subprocess, "run", return_value=subprocess.CompletedProcess([], 1)), \
            patch.object(cu.threading, "Timer") as timer:
        assert not cu.restart_soon(3.0)  # no watchdog task: the hub keeps running and Settings asks
    timer.assert_not_called()


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("code update checks: pass")
