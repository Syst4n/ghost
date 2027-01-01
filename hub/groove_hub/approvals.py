"""Owner's OK for a bot's action: one Approve / Deny card on every device.

When a bot is about to send, post, buy, pay or delete, the action guard (guard.py) or Hermes' own command check
stops the call and Hermes sends an `approval` request (JSON-RPC, server to client) to the hub's connection. The hub
answers it here instead of handing the raw frame to each app: before this, the apps replied "not supported", so
Hermes withdrew every approval at once and the bot was told it was blocked, without Owner ever seeing a card.

The hub keeps the waiting requests of every bot, gives each a random id (the only handle a device or a notification
button gets), tells every app (`approval` / `approval-done` messages, GET /api/approvals for a fresh app) and alerts
Owner once per request. The answer (`once` or `deny`) goes back to Hermes on the same connection. "Always allow"
stays in Settings > Approval rules.
"""
from __future__ import annotations

import asyncio
import logging
import re
import secrets
import time
from typing import Any, Awaitable, Callable

log = logging.getLogger("groove.approvals")

CHOICES = ("once", "deny")
WIDE = ("session", "always")  # only for a question of our guard that says what a wider yes covers (guard.covers)
LOCAL_CHOICES = ("once", "deny", "change")  # the hub's own asks (the Buyer's pay card) can also say "change"
KEEP_S = 24 * 3600  # a request nobody answered or withdrew in a day is dropped from the list
DETAIL_MAX = 600
GUARD_TEXT = re.compile(r'^Ghost Bot: \S+ wants to (?P<action>.+?)\.(?: Your rule: "(?P<rule>.*)"\.)?$', re.S)
# Since 13 Dec 2026 the guard's question has more lines after the first: "Step: <what will run, in plain words>.",
# "For: <Owner's message the bot is working on>" and "Command: <the exact command>".
GUARD_LINE = re.compile(r"^(?P<key>Step|For|Covers|Command): ?(?P<value>.*)$")
SYNTHETIC = re.compile(r"^<(?P<tool>[^>]+)> \(plugin approval rule\)$")  # Hermes' label, not the real step
MATCHED = re.compile(r'\s*\(matched "(?P<word>[^"]*)"\)')
KINDS = (("buy", re.compile(r"\b(pay|order|buy|purchase|checkout)\b", re.I)),
         ("delete", re.compile(r"\b(delete|remove|erase)\b", re.I)),
         ("send", re.compile(r"\b(send|post|reply|publish|email)\b", re.I)))


def describe(description: str, command: str) -> dict:
    """What the card says: `action` finishes "<Bot> wants to ...", `step` says what will run in plain words, `why` is
    Owner's message the bot is working on, `detail` is the exact step, `rule` Owner's rule."""
    description = (description or "").strip()
    command = (command or "").strip()
    if SYNTHETIC.match(command):
        command = ""
    extra = {"Step": "", "For": "", "Covers": "", "Command": ""}
    if description.startswith("Ghost Bot: ") and "\n" in description:
        head, _, rest = description.partition("\n")
        key = ""
        for line in rest.split("\n"):
            hit = GUARD_LINE.match(line)
            if hit:
                key = hit.group("key")
                extra[key] = hit.group("value")
            elif key == "Command":  # a command over several lines
                extra[key] += "\n" + line
        description = head.strip()
        command = command or extra["Command"].strip()
    step = extra["Step"].strip().rstrip(".")
    why = extra["For"].strip()
    found = GUARD_TEXT.match(description)
    rule = ""
    if found:
        action, rule = found.group("action"), found.group("rule") or ""
        word = MATCHED.search(action)
        action = MATCHED.sub("", action).strip()
        detail = command or (f'It matched "{word.group("word")}".' if word else "")
    else:
        action = f"run a step Hermes flags as risky: {description}" if description else "run a risky step"
        detail = command
    kind = next((name for name, pattern in KINDS if pattern.search(action)), "other")
    if detail and len(detail) > DETAIL_MAX:
        detail = detail[:DETAIL_MAX - 1].rstrip() + "…"
    return {"action": action, "detail": detail, "rule": rule, "kind": kind, "step": step[:300], "why": why[:200],
            "covers": extra["Covers"].strip()[:200]}


class Approvals:
    """The waiting approval requests of every bot, keyed by the hub's own random id."""

    def __init__(self, hub, link: Callable[[str], Any], alert: Callable[[str, dict], Awaitable[None]],
                 audit: Callable[..., None], grant: Callable[[str, str, str], None] | None = None) -> None:
        self.hub = hub        # fan-out to app sockets (hermes.HUB)
        self.link = link      # profile -> GatewayLink (its reply() answers Hermes)
        self.alert = alert    # async (profile, entry): Owner's notification for a new request
        self.grant = grant    # (profile, covers, "chat" | "always"): keeps a wider yes (guard.add_grant)
        self.audit = audit    # guard.audit(profile, kind, decision, summary, tool)
        self.pending: dict[str, dict] = {}
        self._waiting: dict[str, asyncio.Future] = {}  # the hub's own asks: id -> the answer it waits for

    async def ask(self, profile: str, card: dict) -> dict:
        """The hub's own question to Owner (not a Hermes request): a card like the others, and the answer comes back
        here as {"choice": once | deny | change, ...}. Used by the Buyer's pay step (buyer_pay.py)."""
        self._prune()
        entry = {"id": secrets.token_urlsafe(16), "profile": profile, "requestId": "", "sessionId": "", "local": True,
                 "ts": time.time(), "tool": str(card.get("tool") or "")[:80], "action": str(card.get("action") or "")[:200],
                 "detail": str(card.get("detail") or "")[:DETAIL_MAX], "rule": "", "kind": str(card.get("kind") or "other"),
                 "step": str(card.get("step") or "")[:300], "why": str(card.get("why") or "")[:200]}
        if isinstance(card.get("checkout"), dict):
            entry["checkout"] = card["checkout"]
        future = asyncio.get_running_loop().create_future()
        self.pending[entry["id"]] = entry
        self._waiting[entry["id"]] = future
        await self._announce(profile, entry)
        try:
            return await future
        finally:
            self._waiting.pop(entry["id"], None)
            if self.pending.pop(entry["id"], None) is not None:  # timed out or cancelled: close the card everywhere
                await self.hub.send({"type": "approval-done", "id": entry["id"], "profile": profile, "status": "withdrawn"})

    # --- what Hermes sends
    def on_request(self, profile: str, frame: dict) -> bool:
        """Take an `approval` request (True), or leave any other request to the apps (False)."""
        if not isinstance(frame, dict) or frame.get("method") != "approval" or frame.get("id") is None:
            return False
        params = frame.get("params") if isinstance(frame.get("params"), dict) else {}
        request_id = str(frame["id"])
        if any(e["profile"] == profile and e["requestId"] == request_id for e in self.pending.values()):
            return True  # sent again after a reconnect: the card is already up
        self._prune()
        entry = {
            "id": secrets.token_urlsafe(16), "profile": profile, "requestId": request_id,
            "sessionId": str(params.get("session_id") or ""), "tool": str(params.get("tool_name") or "")[:80],
            "ts": time.time(), **describe(str(params.get("description") or ""), str(params.get("command") or "")),
            "fromGuard": str(params.get("description") or "").startswith("Ghost Bot: "),
        }
        self.pending[entry["id"]] = entry
        self._spawn(self._announce(profile, entry))
        return True

    def on_event(self, profile: str, event: dict) -> None:
        """Hermes' prompt events. A gateway session asks with an `approval.request` event (answered by the
        `approval.respond` call) instead of a server request; `approval.settled` and `request.cancel` close a card."""
        kind = event.get("type")
        payload = event.get("payload") if isinstance(event.get("payload"), dict) else {}
        if kind == "approval.request":
            self._take_prompt(profile, event, payload)
            return
        if kind == "approval.settled":
            prompt_id = str(payload.get("prompt_id") or "")
            self._close(profile, lambda e: e.get("promptId") == prompt_id, "settled")
            return
        if kind == "request.cancel":
            request_id = str((payload or event).get("id") or "")
            self._close(profile, lambda e: e.get("requestId") == request_id, "withdrawn")

    def _take_prompt(self, profile: str, event: dict, payload: dict) -> None:
        prompt_id = str(payload.get("prompt_id") or payload.get("request_id") or "")
        if not prompt_id or any(e["profile"] == profile and e.get("promptId") == prompt_id for e in self.pending.values()):
            return
        self._prune()
        generation = payload.get("execution_generation", event.get("execution_generation"))
        command = str(payload.get("command") or "")
        tool = SYNTHETIC.match(command.strip())
        entry = {
            "id": secrets.token_urlsafe(16), "profile": profile, "requestId": "", "promptId": prompt_id,
            "sessionId": str(event.get("session_id") or payload.get("session_id") or ""),
            "generation": generation if isinstance(generation, int) else None,
            "tool": (tool.group("tool") if tool else str(payload.get("tool_name") or ""))[:80],
            # The chat already draws this prompt as its own card: the in-chat copy is left out there.
            "inChat": True,
            "ts": time.time(), **describe(str(payload.get("description") or ""), command),
            "fromGuard": str(payload.get("description") or "").startswith("Ghost Bot: "),
        }
        self.pending[entry["id"]] = entry
        self._spawn(self._announce(profile, entry))

    def answered_in_chat(self, profile: str, prompt_id: str, choice: str) -> None:
        """Owner answered the chat's own card: Hermes does not always send `approval.settled` right away, so the
        floating card and the phone's card close here."""
        status = "denied" if choice == "deny" else "approved"
        self._close(profile, lambda e: bool(prompt_id) and e.get("promptId") == prompt_id, status)

    def narrow(self, profile: str, prompt_id: str, choice: str) -> str:
        """An answer from the chat's own card. A wider yes to our guard is kept by the hub, where Settings shows it and can take
        it back, and Hermes gets "once". Hermes' own checks keep Hermes' own memory."""
        entry = next((e for e in self.pending.values() if e["profile"] == profile and e.get("promptId") == prompt_id and prompt_id), None)
        if choice not in WIDE:
            return choice
        if entry is None:
            return "once"  # not known here (the hub just restarted): never more than this one step
        if not entry.get("fromGuard"):
            return choice
        self._widen(entry, choice)
        return "once"

    def _widen(self, entry: dict, choice: str) -> None:
        if not entry.get("covers") or not self.grant:
            return
        self.grant(entry["profile"], entry["covers"], "always" if choice == "always" else "chat")
        for other in [e for e in self.pending.values() if e is not entry and e["profile"] == entry["profile"] and e.get("covers") == entry["covers"]]:
            self._spawn(self._also(other["id"]))

    async def _also(self, approval_id: str) -> None:
        """Another card the same yes covers."""
        try:
            await self.answer(approval_id, "once")
        except Exception as exc:  # noqa: BLE001 - answered meanwhile, or the card stays
            log.info("approvals: a covered card stayed: %s", exc)

    async def resync(self, profile: str) -> None:
        """Read the asks still waiting in this bot's live sessions (after a hub restart or a reconnect), so their
        cards come back. Events only announce new asks; without this a restart lost every waiting card."""
        bot = self.link(profile)
        try:
            rows = (await bot.call("session.active_list", {}, timeout=20)).get("sessions") or []
        except Exception as exc:  # noqa: BLE001 - an older Hermes or a busy bot: new asks still arrive live
            log.info("approvals: could not list %s sessions: %s", profile, exc)
            return
        for row in rows:
            sid = str((row or {}).get("id") or "")
            if not sid:
                continue
            try:
                waiting = (await bot.call("approval.pending", {"session_id": sid}, timeout=20)).get("approvals") or []
            except Exception as exc:  # noqa: BLE001
                log.info("approvals: could not read %s/%s: %s", profile, sid, exc)
                continue
            for data in waiting:
                if isinstance(data, dict) and data.get("request_id"):
                    self._take_prompt(profile, {"session_id": sid}, {**data, "prompt_id": data["request_id"]})

    def _close(self, profile: str, match: Callable[[dict], bool], status: str) -> None:
        for entry in list(self.pending.values()):
            if entry["profile"] == profile and match(entry):
                self.pending.pop(entry["id"], None)
                self._spawn(self.hub.send({"type": "approval-done", "id": entry["id"], "profile": profile,
                                           "status": status}))

    def owns_reply(self, profile: str, frame: dict) -> bool:
        """An app answered a request the hub holds. An older app answers "not supported", which would withdraw
        the request: that answer is dropped. A real choice is passed on and the card closes everywhere."""
        request_id = str((frame or {}).get("id") or "")
        entry = next((e for e in self.pending.values() if e["profile"] == profile and e["requestId"] == request_id), None)
        if entry is None or not request_id:
            return False
        if "error" in frame or not isinstance(frame.get("result"), dict):
            return True
        self.pending.pop(entry["id"], None)
        choice = str(frame["result"].get("choice") or "deny")
        if choice in WIDE and entry.get("fromGuard"):
            self._widen(entry, choice)
            frame["result"]["choice"] = "once"
        self._spawn(self.hub.send({"type": "approval-done", "id": entry["id"], "profile": entry["profile"],
                                   "status": "denied" if choice == "deny" else "approved"}))
        return False

    # --- what Owner does
    def listing(self) -> list[dict]:
        self._prune()
        return sorted(self.pending.values(), key=lambda e: e["ts"])

    async def answer(self, approval_id: str, choice: str, extra: dict | None = None) -> dict:
        held = self.pending.get(str(approval_id or ""))
        if choice not in (LOCAL_CHOICES if held and held.get("local") else CHOICES + WIDE if held and held.get("covers") else CHOICES):
            raise ValueError("Choose once or deny.")
        entry = self.pending.pop(str(approval_id or ""), None)
        if entry is None:
            raise LookupError("This request is no longer waiting: it was answered, withdrawn or timed out.")
        wide, choice = (choice, "once") if choice in WIDE else ("", choice)
        try:
            if entry.get("local"):
                future = self._waiting.get(entry["id"])
                if future is None or future.done():
                    raise LookupError("This request is no longer waiting: it was answered, withdrawn or timed out.")
                future.set_result({"choice": choice, **{k: str(v)[:60] for k, v in (extra or {}).items()
                                                        if k in ("identity", "contact")}})
            elif entry.get("promptId"):
                if entry.get("generation") is None:
                    entry["generation"] = await self._generation(entry)
                # Exactly these four fields: Hermes answers invalid_params to any other one.
                await self.link(entry["profile"]).call("approval.respond", {
                    "session_id": entry["sessionId"], "prompt_id": entry["promptId"],
                    "execution_generation": entry["generation"], "choice": choice}, timeout=30)
            else:
                await self.link(entry["profile"]).reply({"jsonrpc": "2.0", "id": entry["requestId"], "result": {"choice": choice}})
        except Exception:
            self.pending[entry["id"]] = entry  # not delivered: the card stays so Owner can try again
            raise
        if wide:
            self._widen(entry, wide)
        status = {"deny": "denied", "change": "changed"}.get(choice, "approved")
        self.audit(entry["profile"], "answer", f"{status} by user", entry["action"][:200], entry["tool"] or "approval card")
        await self.hub.send({"type": "approval-done", "id": entry["id"], "profile": entry["profile"], "status": status})
        if entry["requestId"]:
            await self.hub.send({"type": "request-done", "profile": entry["profile"], "id": entry["requestId"]})
        return {"id": entry["id"], "status": status}

    # --- inside
    async def _generation(self, entry: dict) -> int | None:
        """The turn an ask belongs to. `approval.pending` (resync) leaves it out, the session's own snapshot has it."""
        snap = await self.link(entry["profile"]).call("session.resume", {"session_id": entry["sessionId"]}, timeout=60)
        prompts = (snap or {}).get("prompts") or []
        return next((p.get("execution_generation") for p in prompts if p.get("prompt_id") == entry["promptId"]), None)

    async def _announce(self, profile: str, entry: dict) -> None:
        await self.hub.send({"type": "approval", "approval": entry})
        try:
            await self.alert(profile, entry)
        except Exception as exc:  # noqa: BLE001 - the card is up in the apps either way
            log.warning("approval alert for %s failed: %s", profile, exc)

    def _prune(self) -> None:
        cutoff = time.time() - KEEP_S
        for key in [k for k, e in self.pending.items() if e["ts"] < cutoff and not e.get("local")]:
            self.pending.pop(key, None)

    def _spawn(self, coro: Awaitable) -> None:
        try:
            task = asyncio.get_running_loop().create_task(coro)
        except RuntimeError:  # no running loop (tests): drop the coroutine quietly
            coro.close()  # type: ignore[attr-defined]
            return
        _TASKS.add(task)
        task.add_done_callback(_TASKS.discard)


_TASKS: set = set()
