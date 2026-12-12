"""Faster hand-off returns (KHA-38). Run: python -m pytest tests/test_handoff_speed_kha38.py"""
import asyncio
import importlib.util
import sys
import types
from pathlib import Path

PLUGIN = Path(__file__).resolve().parent.parent / "hermes_plugins" / "ghost-threads" / "__init__.py"
DELIVERY = "/venv/bin/python /x/bot_mode_dm.py --run-delivery query-file /tmp/dm.json --profile-home /h hermes"
WAITER = "/venv/bin/python /x/bot_mode_dm.py --wait-reply /tmp/r.json Connor 900"


def _plugin():
    spec = importlib.util.spec_from_file_location("ghost_threads_kha38", PLUGIN)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_only_a_hand_off_watcher_checks_faster():
    mod = _plugin()
    watcher = {"session_id": "proc_1", "check_interval": 5, "notify_on_complete": True}
    assert mod.faster(watcher, DELIVERY)["check_interval"] == mod.HANDOFF_CHECK_S
    assert mod.faster(watcher, WAITER)["check_interval"] == mod.HANDOFF_CHECK_S
    assert watcher["check_interval"] == 5  # the original is never changed
    assert mod.faster(watcher, "npm run build") is watcher
    assert mod.faster({**watcher, "notify_on_complete": False}, DELIVERY)["check_interval"] == 5
    assert mod.faster({**watcher, "check_interval": 0.2}, DELIVERY)["check_interval"] == 0.2
    assert mod.faster({**watcher, "check_interval": "x"}, DELIVERY)["check_interval"] == "x"


def test_the_gateway_watcher_gets_the_faster_cadence(monkeypatch):
    mod = _plugin()
    seen = []

    class Mixin:
        async def _run_process_watcher(self, watcher):
            seen.append(watcher["check_interval"])

    registry = types.SimpleNamespace(get=lambda sid: types.SimpleNamespace(command=DELIVERY if sid == "proc_dm" else "ls"))
    monkeypatch.setitem(sys.modules, "gateway.run_notifications", types.SimpleNamespace(GatewayNotificationsMixin=Mixin))
    monkeypatch.setitem(sys.modules, "terminal_backends", types.ModuleType("terminal_backends"))
    monkeypatch.setitem(sys.modules, "terminal_backends.process_registry", types.SimpleNamespace(process_registry=registry))
    assert mod._patch_watcher() is True
    assert mod._patch_watcher() is False  # once per process
    asyncio.run(Mixin()._run_process_watcher({"session_id": "proc_dm", "check_interval": 5, "notify_on_complete": True}))
    asyncio.run(Mixin()._run_process_watcher({"session_id": "proc_ls", "check_interval": 5, "notify_on_complete": True}))
    assert seen == [mod.HANDOFF_CHECK_S, 5]


def test_no_gateway_means_no_patch(monkeypatch):
    mod = _plugin()
    monkeypatch.delitem(sys.modules, "gateway.run_notifications", raising=False)
    monkeypatch.setattr(sys, "argv", ["hermes", "chat"])
    assert mod._patch_watcher() is False


def test_the_gateway_loads_the_notification_code_itself(monkeypatch):
    mod = _plugin()

    class Mixin:
        async def _run_process_watcher(self, watcher):
            return watcher

    monkeypatch.delitem(sys.modules, "gateway.run_notifications", raising=False)
    monkeypatch.setattr(sys, "argv", ["hermes", "--profile", "default", "gateway", "run"])
    loaded = types.SimpleNamespace(GatewayNotificationsMixin=Mixin)
    monkeypatch.setattr("importlib.import_module", lambda name: loaded if name == "gateway.run_notifications" else None)
    assert mod._patch_watcher() is True
