"""The hub's Approve / Deny cards (approvals.py): Hermes' approval requests are held, shown and answered."""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from groove_hub import approvals, notify  # noqa: E402

GUARD_ASK = 'Ghost Bot: chef wants to send or post in the browser (matched "send").'
FRAME = {"jsonrpc": "2.0", "id": "srq-abc123", "method": "approval",
         "params": {"session_id": "s1", "request_id": "r1", "description": GUARD_ASK,
                    "command": "page.click('Send')", "choices": ["once", "session", "always", "deny"]}}


def make(alert=None):
    hub = SimpleNamespace(send=AsyncMock())
    bot = SimpleNamespace(reply=AsyncMock())
    audit = MagicMock()
    box = approvals.Approvals(hub, lambda profile: bot, alert or AsyncMock(), audit)
    return box, hub, bot, audit


def test_describe_guard_question_reads_plainly():
    said = approvals.describe(GUARD_ASK, "page.click('Send')")
    assert said == {"action": "send or post in the browser", "detail": "page.click('Send')", "rule": "", "kind": "send",
                    "step": "", "why": "", "covers": ""}


def test_describe_reads_the_guards_step_reason_and_command():
    """13 Dec 2026: a card said only "Wants to change Ghost Bot's approval settings". The guard now adds what will
    run, the message it is for and the exact command, under Hermes' "<terminal> (plugin approval rule)" label."""
    ask = ("Ghost Bot: default wants to delete files (matched \"rm\").\n"
           "Step: delete ~/Desktop/old.\nFor: Clean up my desktop\nCommand: rm -rf /Users/me/Desktop/old\n  && echo done")
    said = approvals.describe(ask, "<terminal> (plugin approval rule)")
    assert said["action"] == "delete files"
    assert said["step"] == "delete ~/Desktop/old"
    assert said["why"] == "Clean up my desktop"
    assert said["detail"] == "rm -rf /Users/me/Desktop/old\n  && echo done"
    assert said["kind"] == "delete"


def test_describe_keeps_owners_rule_and_kind():
    said = approvals.describe('Ghost Bot: shopper wants to pay or order in the browser (matched "buy"). Your rule: "ask before buying".', "")
    assert said["action"] == "pay or order in the browser"
    assert said["rule"] == "ask before buying"
    assert said["detail"] == 'It matched "buy".'
    assert said["kind"] == "buy"


def test_describe_hermes_own_check():
    said = approvals.describe("recursive delete", "rm -rf ~/old")
    assert said["action"] == "run a step Hermes flags as risky: recursive delete"
    assert said["detail"] == "rm -rf ~/old"
    assert said["kind"] == "delete"


def test_only_approval_requests_are_taken():
    box, *_ = make()
    assert box.on_request("chef", {"id": "x", "method": "vault.code", "params": {}}) is False
    assert box.listing() == []


def test_request_is_held_announced_and_answered():
    async def run():
        alert = AsyncMock()
        box, hub, bot, audit = make(alert)
        assert box.on_request("chef", FRAME) is True
        assert box.on_request("chef", FRAME) is True  # sent again after a reconnect: still one card
        await asyncio.sleep(0)
        [entry] = box.listing()
        assert entry["profile"] == "chef" and entry["requestId"] == "srq-abc123" and len(entry["id"]) >= 16
        hub.send.assert_any_await({"type": "approval", "approval": entry})
        alert.assert_awaited_once_with("chef", entry)

        result = await box.answer(entry["id"], "once")
        assert result["status"] == "approved"
        bot.reply.assert_awaited_once_with({"jsonrpc": "2.0", "id": "srq-abc123", "result": {"choice": "once"}})
        hub.send.assert_any_await({"type": "approval-done", "id": entry["id"], "profile": "chef", "status": "approved"})
        audit.assert_called_once()
        assert box.listing() == []
        with pytest.raises(LookupError):
            await box.answer(entry["id"], "deny")
    asyncio.run(run())


def test_bad_choice_and_failed_delivery_keep_the_card():
    async def run():
        box, hub, bot, _ = make()
        box.on_request("chef", FRAME)
        [entry] = box.listing()
        with pytest.raises(ValueError):
            await box.answer(entry["id"], "always")
        bot.reply.side_effect = TimeoutError()
        with pytest.raises(TimeoutError):
            await box.answer(entry["id"], "deny")
        assert box.listing() == [entry]
    asyncio.run(run())


def test_old_app_decline_is_dropped_and_real_answer_closes_card():
    async def run():
        box, hub, *_ = make()
        box.on_request("chef", FRAME)
        decline = {"jsonrpc": "2.0", "id": "srq-abc123", "error": {"code": -32601, "message": "not supported"}}
        assert box.owns_reply("chef", decline) is True
        assert len(box.listing()) == 1
        assert box.owns_reply("chef", {"jsonrpc": "2.0", "id": "srq-abc123", "result": {"choice": "deny"}}) is False
        await asyncio.sleep(0)
        assert box.listing() == []
        assert box.owns_reply("other", {"id": "srq-zzz", "result": {}}) is False
    asyncio.run(run())


def test_withdrawn_request_closes_card():
    async def run():
        box, hub, *_ = make()
        box.on_request("chef", FRAME)
        [entry] = box.listing()
        box.on_event("chef", {"type": "request.cancel", "payload": {"id": "srq-abc123", "reason": "timeout"}})
        await asyncio.sleep(0)
        assert box.listing() == []
        hub.send.assert_any_await({"type": "approval-done", "id": entry["id"], "profile": "chef", "status": "withdrawn"})
    asyncio.run(run())


def test_windows_toast_gets_approve_and_deny_buttons():
    with patch.object(notify, "_ps", return_value=(0, "")) as ps:
        notify.windows_toast("chef", "Chef needs your OK", "Wants to send", None, approve="abcdefgh12345678")
    script = ps.call_args.args[0]
    assert 'arguments="groovebot://approve/abcdefgh12345678?choice=once"' in script
    assert 'arguments="groovebot://approve/abcdefgh12345678?choice=deny"' in script
    with patch.object(notify, "_ps", return_value=(0, "")) as ps:
        notify.windows_toast("chef", "Chef", "Hello", None)
    assert "<actions>" not in ps.call_args.args[0]


def test_alert_stays_quiet_while_a_device_is_in_use():
    async def run():
        notifier = notify.Notifier.__new__(notify.Notifier)
        notifier.hub = SimpleNamespace(send=AsyncMock())
        notifier.store = SimpleNamespace(data={"desktop": True, "muted": {"chef": True}, "subs": []})
        notifier.presence = {}
        notifier.log = []
        entry = {"id": "abcdefgh12345678", "action": "send or post in the browser"}
        with (patch.object(notify, "desktop_notify", AsyncMock(return_value=(0, "shown"))) as shown,
              patch.object(notify, "_write_log"), patch.object(notify, "DESKTOP", "mac")):
            notifier.ntfy = AsyncMock(return_value=[])
            await notifier.alert_approval("chef", "Chef", entry)  # muted bots still ask: it is waiting on Owner
            shown.assert_awaited_once_with("chef", "Chef needs your OK", "Wants to send or post in the browser",
                                           approve="abcdefgh12345678", pose="stuck")
            notifier.set_presence(object(), {"device": "desktop", "visible": True, "focused": True})
            shown.reset_mock()
            await notifier.alert_approval("chef", "Chef", entry)
            shown.assert_not_awaited()
    asyncio.run(run())


PROMPT_EVENT = {"type": "approval.request", "session_id": "sess-9", "payload": {
    "kind": "approval", "prompt_id": "p-77", "execution_generation": 3,
    "command": "<terminal> (plugin approval rule)",
    "description": 'Ghost Bot: default wants to delete files (matched "rm").', "choices": ["once", "deny"]}}


def test_gateway_prompt_event_becomes_card_and_answer_uses_approval_respond():
    async def run():
        box, hub, bot, audit = make()
        bot.call = AsyncMock(return_value={"status": "resolved"})
        box.on_event("default", PROMPT_EVENT)
        box.on_event("default", PROMPT_EVENT)  # snapshot replay: still one card
        await asyncio.sleep(0)
        [entry] = box.listing()
        assert entry["action"] == "delete files" and entry["kind"] == "delete" and entry["tool"] == "terminal"
        assert entry["detail"] == 'It matched "rm".' and entry["inChat"] is True
        await box.answer(entry["id"], "once")
        bot.call.assert_awaited_once_with("approval.respond", {
            "session_id": "sess-9", "prompt_id": "p-77", "execution_generation": 3, "choice": "once"}, timeout=30)  # Hermes refuses any other field
        bot.reply.assert_not_awaited()
        assert box.listing() == []
    asyncio.run(run())


def test_gateway_prompt_settled_in_chat_closes_card():
    async def run():
        box, hub, *_ = make()
        box.on_event("default", PROMPT_EVENT)
        [entry] = box.listing()
        box.on_event("default", {"type": "approval.settled", "payload": {"prompt_id": "p-77"}})
        await asyncio.sleep(0)
        assert box.listing() == []
        hub.send.assert_any_await({"type": "approval-done", "id": entry["id"], "profile": "default", "status": "settled"})
    asyncio.run(run())


def test_resync_brings_back_asks_still_waiting_after_a_restart():
    async def run():
        box, hub, bot, _ = make()
        replies = {"session.active_list": {"sessions": [{"id": "sess-9"}, {"id": "sess-2"}]},
                   "approval.pending": {"approvals": [{"request_id": "r-5", "command": "<terminal> (plugin approval rule)",
                                                       "description": 'Ghost Bot: default wants to delete files (matched "rm").'}]}}

        async def call(method, params, timeout=0):
            if method == "approval.pending" and params["session_id"] == "sess-2":
                raise RuntimeError("gone")
            return replies[method]
        bot.call = call
        await box.resync("default")
        await box.resync("default")  # a second reconnect: still one card
        [entry] = box.listing()
        assert entry["promptId"] == "r-5" and entry["sessionId"] == "sess-9" and entry["action"] == "delete files"
    asyncio.run(run())


def test_a_card_brought_back_after_a_restart_can_be_answered():
    """`approval.pending` has no execution_generation and Hermes refuses an answer without it: ask the session."""
    async def run():
        box, hub, bot, _ = make()
        sent = []

        async def call(method, params, timeout=0):
            if method == "session.active_list":
                return {"sessions": [{"id": "sess-9"}]}
            if method == "approval.pending":
                return {"approvals": [{"request_id": "r-5", "command": "rm -rf old", "description": "recursive delete"}]}
            if method == "session.resume":
                return {"session_id": "sess-9", "prompts": [{"kind": "approval", "prompt_id": "r-4", "execution_generation": 6},
                                                            {"kind": "approval", "prompt_id": "r-5", "execution_generation": 7}]}
            sent.append((method, params))
            return {"status": "resolved"}
        bot.call = call
        await box.resync("default")
        [entry] = box.listing()
        await box.answer(entry["id"], "deny")
        assert sent == [("approval.respond", {"session_id": "sess-9", "prompt_id": "r-5", "execution_generation": 7, "choice": "deny"})]
        assert box.listing() == []
    asyncio.run(run())


def test_answer_in_the_chats_own_card_closes_the_floating_card():
    async def run():
        box, hub, *_ = make()
        box.on_event("default", PROMPT_EVENT)
        [entry] = box.listing()
        box.answered_in_chat("default", "p-77", "once")
        await asyncio.sleep(0)
        assert box.listing() == []
        hub.send.assert_any_await({"type": "approval-done", "id": entry["id"], "profile": "default", "status": "approved"})
    asyncio.run(run())
