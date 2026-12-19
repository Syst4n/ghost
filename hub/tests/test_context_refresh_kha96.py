"""KHA-96: a quiet Bot Chat gets a fresh working context (Hermes' in-place compaction) before the next question."""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import abilities, context_refresh  # noqa: E402
from groove_hub.context_refresh import Refresher, history_tokens  # noqa: E402

BIG = [{"role": "tool", "content": "x" * 80_000}]


class FakeBot:
    """A Hermes link: records calls, answers like the gateway does."""

    def __init__(self, history=BIG, running=False, chat=True, fail=False):
        self.history, self.running, self.chat, self.fail = history, running, chat, fail
        self.calls: list[tuple[str, dict]] = []
        self.gate: asyncio.Event | None = None

    async def __call__(self, method, params, timeout=60):
        self.calls.append((method, params))
        if method == "session.list":
            return {"sessions": [{"id": "stored-1", "title": "Bot Chat"}] if self.chat else []}
        if method == "session.resume":
            return {"session_id": "live-1", "revision": 7, "execution_generation": 3, "running": self.running}
        if method == "session.history":
            return {"messages": self.history}
        if method == "session.mutate":
            if self.gate:
                await self.gate.wait()
            if self.fail:
                raise RuntimeError("stale_generation")
            return {"summary": {"headline": "Compressed: 190 → 12 messages", "token_line": "~85,000 → ~30,000 tokens"}}
        raise AssertionError(method)

    def methods(self):
        return [m for m, _ in self.calls]


def run(coro):
    return asyncio.run(coro)


def test_due_only_after_the_quiet_gap_and_once_per_turn():
    r = Refresher(quiet_s=900)
    touched = {"charles": 1000.0, "connor": 1500.0}
    assert r.due(touched, set(), now=1899) == []
    assert r.due(touched, set(), now=1900) == ["charles"]
    assert r.due(touched, {"charles"}, now=5000) == ["connor"]  # a bot that is answering is left alone
    run(r.refresh("charles", 1000.0, FakeBot()))
    assert r.due(touched, set(), now=5000) == ["connor"]  # handled for that turn
    touched["charles"] = 4000.0  # a new turn finished: due again after its own quiet gap
    assert r.due(touched, set(), now=4899) == ["connor"]
    assert r.due(touched, set(), now=4900) == ["charles", "connor"]


def test_refresh_compacts_the_bot_chat_in_place_keeping_the_last_exchange():
    bot = FakeBot()
    out = run(Refresher().refresh("charles", 1.0, bot))
    assert out["status"] == "compressed" and out["bot"] == "charles"
    assert bot.methods() == ["session.list", "session.resume", "session.history", "session.mutate"]
    params = bot.calls[-1][1]
    assert params["session_id"] == "live-1" and params["operation"] == "compress"
    assert params["payload"] == {"focus": "--keep 1"}
    assert params["expected_revision"] == 7 and params["expected_generation"] == 3
    assert bot.calls[1][1]["omit_messages"] is True  # the status check does not download the transcript


def test_refresh_skips_a_small_a_busy_or_a_missing_chat():
    small = FakeBot(history=[{"role": "user", "content": "hi"}])
    assert run(Refresher().refresh("p", 1.0, small))["reason"] == "small"
    assert "session.mutate" not in small.methods()
    busy = FakeBot(running=True)
    assert run(Refresher().refresh("p", 1.0, busy))["reason"] == "working"
    assert "session.mutate" not in busy.methods()
    none = FakeBot(chat=False)
    assert run(Refresher().refresh("p", 1.0, none))["reason"] == "no chat"


def test_a_failed_refresh_is_reported_never_raised():
    out = run(Refresher().refresh("p", 1.0, FakeBot(fail=True)))
    assert out["status"] == "failed" and "stale_generation" in out["error"]


def test_a_new_message_waits_for_a_running_refresh():
    async def scenario():
        r, bot = Refresher(), FakeBot()
        bot.gate = asyncio.Event()
        task = asyncio.create_task(r.refresh("charles", 1.0, bot))
        await asyncio.sleep(0.01)
        assert r.busy("charles")
        waiter = asyncio.create_task(r.wait_ready("charles"))
        await asyncio.sleep(0.01)
        assert not waiter.done()  # held while the compaction runs
        bot.gate.set()
        await asyncio.wait_for(waiter, 1)
        await task
        assert not r.busy("charles")
        await asyncio.wait_for(r.wait_ready("charles"), 0.1)  # nothing running: no wait at all
    run(scenario())


def test_wait_ready_gives_up_after_its_timeout():
    async def scenario():
        r, bot = Refresher(), FakeBot()
        bot.gate = asyncio.Event()
        task = asyncio.create_task(r.refresh("charles", 1.0, bot))
        await asyncio.sleep(0.01)
        await r.wait_ready("charles", timeout=0.05)  # returns, the message goes out anyway
        bot.gate.set()
        await task
    run(scenario())


def test_history_tokens_counts_about_four_characters_a_token():
    assert history_tokens([{"content": "a" * 4000}]) > 1000
    assert history_tokens(["not a row"]) == 0


def test_refresh_loop_runs_due_bots_and_respects_skip(monkeypatch):
    monkeypatch.setattr(context_refresh, "CHECK_S", 0)
    fresh = Refresher(quiet_s=0)
    monkeypatch.setattr(context_refresh, "REFRESHER", fresh)
    bots = {"charles": FakeBot(), "connor": FakeBot()}
    skipping = {"on": True}

    async def scenario():
        task = asyncio.create_task(context_refresh.refresh_loop(
            {"charles": 1.0, "connor": 2.0}, {"connor"}, lambda p: bots[p], lambda: skipping["on"]))
        await asyncio.sleep(0.02)
        assert bots["charles"].calls == []  # skipped while skip() is true
        skipping["on"] = False
        for _ in range(50):
            await asyncio.sleep(0.01)
            if "session.mutate" in bots["charles"].methods():
                break
        task.cancel()
    run(scenario())
    assert "session.mutate" in bots["charles"].methods()
    assert bots["connor"].calls == []  # answering right now


def test_tool_output_is_trimmed_sooner():
    """KHA-96 fix 2: the prune trigger is lower than KHA-95's 32K, and 32K bots are moved to it."""
    assert abilities.PROACTIVE_PRUNE_TOKENS < 32000
    assert 32000 in abilities.OLD_COMPRESSION["proactive_prune_tokens"]
    changes = abilities._compression_changes({"threshold_tokens": abilities.CONTEXT_CAP_TOKENS,
                                              "proactive_prune_tokens": 32000,
                                              "proactive_prune_min_result_chars": abilities.PROACTIVE_PRUNE_MIN_CHARS,
                                              "protect_last_n": abilities.PROTECT_LAST_N})
    assert changes == {"proactive_prune_tokens": abilities.PROACTIVE_PRUNE_TOKENS}
    assert abilities._compression_changes({"proactive_prune_tokens": 50000}).get("proactive_prune_tokens") is None


def test_a_refresh_clears_the_old_chats_trim_runway():
    seen = []
    r = Refresher(clear_runway=lambda profile, sid: seen.append((profile, sid)))
    out = run(r.refresh("charles", 1.0, FakeBot()))
    assert seen == [("charles", "stored-1")] and out["runway"] == "cleared"
    run(r.refresh("charles", 2.0, FakeBot(history=[])))  # skipped: nothing compacted, nothing cleared
    assert len(seen) == 1


def test_a_failed_runway_clear_keeps_the_compaction():
    def boom(_p, _s):
        raise OSError("database is locked")
    out = run(Refresher(clear_runway=boom).refresh("charles", 1.0, FakeBot()))
    assert out["status"] == "compressed" and out["runway"].startswith("kept (database is locked")
