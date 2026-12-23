"""The Live Activity ends when the bot is done (22 Dec 2026). Run: python hub/tests/test_live_wait.py (no Hermes needed)."""
import asyncio
import importlib.util
import json
import time
from pathlib import Path

# Loaded by its path: the package itself needs Hermes.
_spec = importlib.util.spec_from_file_location("live_wait", Path(__file__).parents[1] / "groove_hub" / "live_wait.py")
live_wait = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(live_wait)
live_wait.TICK_S, live_wait.SETTLE_S, live_wait.BEAT_S = 0.01, 0.05, 0.03


def ev(kind, session="s1", **payload):
    return {"type": kind, "session_id": session, "payload": payload}


def run(turns, during, session="s1"):
    """The wait's body, and whether it was still open just before `during` ran its last event."""
    async def go():
        body, done = [], asyncio.Event()

        async def read():
            async for part in turns.wait("ghost", session):
                body.append(part)
            done.set()
        task = asyncio.create_task(read())
        for event in during:
            await asyncio.sleep(0.12)
            assert not done.is_set(), "ended while the bot was still working"
            turns.on_event("ghost", event)
        await asyncio.wait_for(task, 3)
        return b"".join(body)
    return asyncio.run(go())


def test_ends_when_the_turn_ends_and_keeps_the_line_alive():
    turns = live_wait.Turns()
    turns.on_event("ghost", ev("message.start"))
    body = run(turns, [ev("tool.start", name="web_search"), ev("message.complete", text="hi")])
    assert json.loads(body) == {"state": "done"}
    assert body.startswith(b"  ")


def test_failed_and_stopped_turns_say_so():
    for payload, state in (({"error": "boom"}, "failed"), ({"status": "interrupted"}, "stopped")):
        turns = live_wait.Turns()
        turns.on_event("ghost", ev("message.start"))
        assert json.loads(run(turns, [ev("message.complete", **payload)])) == {"state": state}


def test_a_turn_already_over_ends_at_once():
    assert json.loads(run(live_wait.Turns(), [])) == {"state": "done"}


def test_waits_for_the_report_after_a_hand_off():
    turns = live_wait.Turns()
    turns.on_event("ghost", ev("message.start"))
    body = run(turns, [ev("tool.start", name="message_agent"), ev("message.complete"), ev("message.start"), ev("message.complete")])
    assert json.loads(body) == {"state": "done"}


def test_a_failed_hand_off_is_not_waited_for():
    turns = live_wait.Turns()
    for event in (ev("message.start"), ev("tool.start", name="message_agent"),
                  ev("tool.complete", name="message_agent", is_error=True), ev("message.complete")):
        turns.on_event("ghost", event)
    assert not turns.busy("ghost", "s1")


def test_another_chat_of_the_bot_does_not_hold_it():
    turns = live_wait.Turns()
    for event in (ev("message.start"), ev("message.start", "s2"), ev("message.complete")):
        turns.on_event("ghost", event)
    assert not turns.busy("ghost", "s1") and turns.busy("ghost", "s2")
    assert turns.busy("ghost", "unknown") and not turns.busy("other", "unknown")
    assert not turns.busy("ghost", "s2", time.time() + live_wait.MAX_S + 1)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
