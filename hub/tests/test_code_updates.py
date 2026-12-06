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
    return owner, friend


def publish(owner: Path, path: str, text: str, title: str) -> None:
    (owner / path).write_text(text)
    git(owner, "commit", "-am", title), git(owner, "push")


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


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("code update checks: pass")
