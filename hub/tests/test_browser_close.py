"""The bot's browser closes when its turn ends (12 Dec handoff, item 5). Run: python -m pytest tests/test_browser_close.py"""
import importlib.util
import json
import sys
import time
import types
from pathlib import Path

from groove_hub import thread_plugin

PLUGIN = Path(__file__).resolve().parent.parent / "hermes_plugins" / "ghost-browser" / "__init__.py"
BOTCTL = '"/venv/bin/python" "/hub/tools/botctl.py"'


def _plugin(tmp_path, monkeypatch, *, os_closes=True):
    spec = importlib.util.spec_from_file_location("ghost_browser_test", PLUGIN)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    monkeypatch.setattr(mod, "TAKEOVER_DIR", tmp_path / "takeover")
    monkeypatch.setattr(mod, "CLOSE_ON_THIS_OS", os_closes)
    closed: list[str] = []
    monkeypatch.setattr(mod, "_cleanup_browser", lambda: closed.append)
    monkeypatch.setattr(mod, "_headed", lambda: True)
    hooks = {}
    mod.register(types.SimpleNamespace(register_hook=lambda name, fn: hooks.setdefault(name, fn)))
    return mod, hooks, closed


def _turn(hooks, task, *calls):
    for tool, args in calls:
        hooks["post_tool_call"](tool_name=tool, args=args, result="{}", task_id=task, session_id="s")
    hooks["on_session_end"](session_id="s", task_id=task, completed=True, interrupted=False)


def test_a_browsing_turn_closes_only_its_own_browser(tmp_path, monkeypatch):
    _mod, hooks, closed = _plugin(tmp_path, monkeypatch)
    assert set(hooks) == {"post_tool_call", "on_session_end"}
    hooks["post_tool_call"](tool_name="browser_navigate", args={"url": "https://a.example"}, task_id="other")
    _turn(hooks, "t1", ("browser_navigate", {"url": "https://example.com"}), ("browser_snapshot", {}))
    assert closed == ["t1"]  # the other thread, still working, keeps its browser
    _turn(hooks, "t1")  # next turn, no browsing: nothing to close
    assert closed == ["t1"]


def test_a_turn_without_a_browser_closes_nothing(tmp_path, monkeypatch):
    _mod, hooks, closed = _plugin(tmp_path, monkeypatch)
    _turn(hooks, "t1", ("web_search", {"query": "x"}), ("terminal", {"command": "ls"}))
    assert closed == []


def test_a_page_handed_to_the_owner_stays_open(tmp_path, monkeypatch):
    _mod, hooks, closed = _plugin(tmp_path, monkeypatch)
    for verb in ("takeover", "login", "code", "pay", "fill-card"):
        _turn(hooks, f"t-{verb}", ("browser_navigate", {"url": "https://shop.example"}),
              ("terminal", {"command": f'{BOTCTL} {verb} --site https://shop.example "why"'}))
    assert closed == []
    # The owner said he's done: the next turn closes it as usual.
    _turn(hooks, "t-login", ("browser_click", {"ref": "@e1"}))
    assert closed == ["t-login"]
    # Other botctl commands don't keep it open.
    _turn(hooks, "t2", ("browser_navigate", {}), ("terminal", {"command": f"{BOTCTL} snapshot"}))
    assert closed == ["t-login", "t2"]


def test_nothing_closes_while_the_owner_drives_a_browser(tmp_path, monkeypatch):
    mod, hooks, closed = _plugin(tmp_path, monkeypatch)
    mod.TAKEOVER_DIR.mkdir()
    lease = mod.TAKEOVER_DIR / "_shared_browser.json"
    lease.write_text(json.dumps({"until": time.time() + 60, "owner": "ghost"}))
    _turn(hooks, "t1", ("browser_navigate", {}))
    assert closed == []
    lease.write_text(json.dumps({"until": time.time() - 1}))  # expired
    _turn(hooks, "t1", ("browser_navigate", {}))
    assert closed == ["t1"]


def test_windows_keeps_its_off_screen_browser(tmp_path, monkeypatch):
    _mod, hooks, closed = _plugin(tmp_path, monkeypatch, os_closes=False)
    _turn(hooks, "t1", ("browser_navigate", {}))
    assert closed == []


def test_a_failing_close_never_breaks_the_turn(tmp_path, monkeypatch):
    mod, hooks, _closed = _plugin(tmp_path, monkeypatch)

    def boom(_task):
        raise RuntimeError("gone")
    monkeypatch.setattr(mod, "_cleanup_browser", lambda: boom)
    _turn(hooks, "t1", ("browser_navigate", {}))  # no exception


def test_it_calls_hermes_own_cleanup(tmp_path, monkeypatch):
    spec = importlib.util.spec_from_file_location("ghost_browser_real", PLUGIN)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    fake = types.ModuleType("browser.session_lifecycle")
    fake.cleanup_browser = lambda task: task
    monkeypatch.setitem(sys.modules, "browser", types.ModuleType("browser"))
    monkeypatch.setitem(sys.modules, "browser.session_lifecycle", fake)
    assert mod._cleanup_browser() is fake.cleanup_browser


def test_the_plugin_goes_to_every_bot(tmp_path):
    (tmp_path / "profiles" / "lumen").mkdir(parents=True)
    (tmp_path / "profiles" / "lumen" / "config.yaml").write_text("x")
    calls = []
    homes = thread_plugin.homes(tmp_path)
    for _profile, home in homes:
        assert thread_plugin.copy_into(home, thread_plugin.BROWSER_SOURCE, thread_plugin.BROWSER_PLUGIN)
        assert (home / "plugins" / "ghost-browser" / "__init__.py").is_file()
        assert not thread_plugin.copy_into(home, thread_plugin.BROWSER_SOURCE, thread_plugin.BROWSER_PLUGIN)
    orig = thread_plugin.homes
    thread_plugin.homes = lambda: homes
    try:
        for _profile, home in homes:
            (home / "plugins" / "ghost-browser" / "__init__.py").write_text("old")
        thread_plugin.install(lambda *a, **k: (calls.append(a), (0, ""))[1], thread_plugin.BROWSER_PLUGIN,
                              thread_plugin.BROWSER_SOURCE)
    finally:
        thread_plugin.homes = orig
    assert [a[-1] for a in calls] == ["ghost-browser", "ghost-browser"]
