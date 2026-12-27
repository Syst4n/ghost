"""KHA-142: a new bot gets Ghost Bot's own tools right away, and one plugin that fails doesn't stop the others."""
from __future__ import annotations

from groove_hub import app


def test_every_plugin_is_installed_and_a_failure_is_reported(monkeypatch):
    done = []

    def threads(_run, name=app.thread_plugin.NAME, _source=None):
        if name == app.thread_plugin.BROWSER_PLUGIN:
            raise OSError("disk full")
        done.append(name)

    monkeypatch.setattr(app.workflow_plugin, "install", lambda _run: done.append(app.workflow_plugin.NAME))
    monkeypatch.setattr(app.thread_plugin, "install", threads)
    monkeypatch.setattr(app.browser_link, "install", lambda _run: done.append(app.browser_link.NAME))
    problems = app.install_bot_plugins()
    assert done == [app.workflow_plugin.NAME, app.thread_plugin.NAME, app.thread_plugin.EXPERT_PLUGIN, app.browser_link.NAME]
    assert len(problems) == 1 and "ghost-browser" in problems[0] and "disk full" in problems[0]


def test_a_new_bot_gets_the_shared_skills_and_token_savers(monkeypatch):
    done = []
    monkeypatch.setattr(app, "ensure_shared_skills", lambda p: done.append(("skills", p)))
    monkeypatch.setattr(app.abilities, "pin_shared_browser", lambda p: done.append(("chrome", p)))
    monkeypatch.setattr(app.abilities, "cap_context", lambda p: done.append(("cap", p)))
    monkeypatch.setattr(app, "keep_browser_open", lambda p: done.append(("open", p)))

    def broken(_p):
        raise OSError("read-only")

    broken.__name__ = "lean_calls"
    monkeypatch.setattr(app.abilities, "lean_calls", broken)
    problems = app.trim_new_bot("advisor")
    assert done == [("skills", "advisor"), ("open", "advisor"), ("chrome", "advisor"), ("cap", "advisor")]
    assert len(problems) == 1 and "lean_calls" in problems[0]
