"""Hermes' connection cards in Ghost Bot (KHA-166, 25 Dec 2026).

When a bot calls Hermes' `manage_connections`, Hermes opens an operation, sends one `connection.request` event and holds
the bot's turn until the card is answered or ten minutes pass. Nothing here listened for that event, so Planner waited
on a card nobody could see until the runaway guard stopped it, and the message sent meanwhile got no answer.

Now the hub answers for the apps: a hosted app with a sign-in page becomes the sign-in card they already show. Anything
else (an install, an MCP server, a sign-in without a page) is skipped at once and the chat says so. A message sent
while a card is open skips it too, so the bot reads the message right away. Stdlib only, so the tests run without Hermes.
"""
from __future__ import annotations

import asyncio
import logging
import secrets
import time
from collections import OrderedDict
from typing import Awaitable, Callable

log = logging.getLogger("groove.connections")

#: A sign-in page can follow the card by a moment. Without one by then there is nothing to show.
URL_WAIT_S = 15.0
#: How long "I signed in" waits for Hermes to look at the account.
CHECK_WAIT_S = 4.0
#: Answers kept for cards that are looked at after the operation is over.
KEEP = 100
CONNECTED = "connected"
#: States our card can do nothing about: Hermes would offer Try again, which is asking the bot again here.
DEAD = ("failed", "expired")


class Operation:
    def __init__(self, profile: str, session: str, op_id: str, deadline: float) -> None:
        self.profile, self.session, self.op_id, self.deadline = profile, session, op_id, deadline
        self.seq = -1
        self.targets: list[dict] = []
        self.cards: dict[str, str] = {}  # target name -> the key its sign-in card carries
        self.settled = False
        self.skipping = False
        self.changed = asyncio.Event()

    def take(self, payload: dict) -> bool:
        """The newest snapshot wins; Hermes numbers them."""
        seq = payload.get("seq") if isinstance(payload.get("seq"), int) else self.seq + 1
        if seq < self.seq:
            return False
        self.seq = seq
        self.targets = [t for t in payload.get("targets") or [] if isinstance(t, dict)]
        self.settled = self.settled or bool(payload.get("settled") or payload.get("settled_at"))
        self.changed.set()
        return True

    def state(self, name: str) -> str:
        return next((str(t.get("state") or "") for t in self.targets if t.get("name") == name), "")

    def showable(self) -> bool:
        """Every open row is a hosted app whose sign-in page we have."""
        rows = [t for t in self.targets if not t.get("resolved")]
        return bool(rows) and all(t.get("kind") == "connector" and t.get("connect_url") and t.get("state") not in DEAD
                                  for t in rows)

    def may_get_page(self) -> bool:
        rows = [t for t in self.targets if not t.get("resolved")]
        return bool(rows) and all(t.get("kind") == "connector" and t.get("state") not in DEAD for t in rows)


class ConnectionCards:
    """The open connection operations of every bot, one per chat (Hermes allows no more)."""

    def __init__(self, call: Callable[..., Awaitable[dict]], show: Callable[[str, str, dict], Awaitable[None]],
                 close: Callable[[str, bool], Awaitable[None]], tell: Callable[[str, str, str], Awaitable[None]]) -> None:
        self.call = call    # (profile, method, params) -> Hermes' answer
        self.show = show    # (profile, session, {slug, url, operation}): the sign-in card
        self.close = close  # (card key, connected): the card is over
        self.tell = tell    # (profile, session, text): a step line in the chat
        self.open: dict[tuple[str, str], Operation] = {}
        self.cards: OrderedDict[str, tuple[Operation, str]] = OrderedDict()
        self._tasks: set[asyncio.Task] = set()

    # ------------------------------------------------------------------ what Hermes sends
    def on_event(self, profile: str, event: dict) -> None:
        kind = event.get("type")
        if kind not in ("connection.request", "connection.update", "message.complete"):
            return
        payload = event.get("payload") if isinstance(event.get("payload"), dict) else {}
        session = str(event.get("session_id") or payload.get("session_id") or "")
        key = (profile, session)
        op = self.open.get(key)
        if kind == "message.complete":
            if op:
                op.settled = True
                self._over(key, op)
            return
        op_id = str(payload.get("op_id") or "")
        if kind == "connection.request" and op_id and session:
            if op is None or op.op_id != op_id:
                if op:
                    self._over(key, op)
                op = self.open[key] = Operation(profile, session, op_id, float(payload.get("deadline_at") or time.time() + 600))
                op.take(payload)
                self._spawn(self._present(op))
            else:  # the same card again after a reconnect
                op.take(payload)
        elif op and op.op_id == op_id and op.take(payload):
            if op.settled:
                self._over(key, op)
            elif op.cards and not op.showable():
                self._spawn(self._give_up(op))  # the sign-in failed: don't leave the bot on it

    async def _present(self, op: Operation) -> None:
        until = time.time() + URL_WAIT_S
        while not op.settled and not op.showable() and op.may_get_page() and time.time() < until:
            op.changed.clear()
            try:
                await asyncio.wait_for(op.changed.wait(), timeout=max(0.01, until - time.time()))
            except asyncio.TimeoutError:
                break
        if op.settled:
            return
        if not op.showable():
            await self._give_up(op)
            return
        for target in [t for t in op.targets if not t.get("resolved")]:
            name = str(target.get("name") or "")
            token = op.cards[name] = f"card-{secrets.token_hex(8)}"
            self.cards[token] = (op, name)
            while len(self.cards) > KEEP:
                self.cards.popitem(last=False)
            await self.show(op.profile, op.session, {"slug": name, "url": str(target["connect_url"]), "operation": token})

    def _over(self, key: tuple[str, str], op: Operation) -> None:
        if self.open.get(key) is op:
            self.open.pop(key)
        op.changed.set()
        for name, token in op.cards.items():
            self._spawn(self.close(token, op.state(name) == CONNECTED))

    # ------------------------------------------------------------------ answers
    async def _give_up(self, op: Operation) -> None:
        names = ", ".join(str(t.get("name") or "") for t in op.targets if not t.get("resolved")) or "that app"
        if await self.skip(op.profile, op.session):
            await self.tell(op.profile, op.session, f"I can't set up {names} from this chat. You can do it in Connectors.")

    async def skip(self, profile: str, session: str) -> bool:
        """Answer the chat's open card with Not now, so the bot carries on without the app. True when there was one."""
        op = self.open.get((profile, session))
        if op is None or op.settled or op.skipping:
            return False
        op.skipping = True
        answer = {"targets": [{"name": t["name"], "status": "skipped"} for t in op.targets if not t.get("resolved") and t.get("name")]}
        if not answer["targets"]:
            answer["settled_by"] = "continue"
        try:
            await self.call(profile, "connection.respond", {**self._owner(op), "result": answer})
            return True
        except Exception as exc:  # noqa: BLE001 - Hermes' own deadline still ends it
            log.warning("could not close %s's connection card: %s", profile, str(exc)[:200])
            return False
        finally:
            op.skipping = False

    async def message_sent(self, profile: str, session: str) -> None:
        """Owner wrote while the card was open. A sign-in finished just now still counts; otherwise the card goes."""
        op = self.open.get((profile, session))
        if op is None:
            return
        if op.cards:
            await self._look(op)
        await self.skip(profile, session)

    def waiting(self, profile: str, session: str | None = None) -> bool:
        """The bot's turn is held by a card that is on screen (or about to be)."""
        now = time.time()
        return any(p == profile and (not session or s == session) and not op.settled and now < op.deadline
                   for (p, s), op in self.open.items())

    def owns(self, token: str) -> bool:
        return token in self.cards

    async def status(self, token: str) -> dict:
        """"I signed in" on the card: Hermes looks now instead of at its next tick. The words are the card's own."""
        op, name = self.cards[token]
        if not op.settled and op.state(name) != CONNECTED:
            await self._look(op)
        state = op.state(name)
        if state == CONNECTED:
            return {"operation": token, "settled": True, "state": CONNECTED}
        return {"operation": token, "settled": op.settled, "state": "failed" if op.settled or state in DEAD else "waiting"}

    async def skip_card(self, token: str) -> None:
        op, _name = self.cards[token]
        await self.skip(op.profile, op.session)

    async def _look(self, op: Operation) -> None:
        op.changed.clear()
        try:
            await self.call(op.profile, "connectors.operation.wake", self._owner(op))
            await asyncio.wait_for(op.changed.wait(), timeout=CHECK_WAIT_S)
        except Exception:  # noqa: BLE001 - no news: the state we have stands
            pass

    def _owner(self, op: Operation) -> dict:
        return {"owner": {"type": "session", "session_id": op.session}, "op_id": op.op_id}

    def _spawn(self, coro) -> None:
        task = asyncio.get_running_loop().create_task(coro)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
