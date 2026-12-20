"""The hub's side of expert research (KHA-134): runs a research for a bot, writes the depth note that goes with a message,
learns from quiet chats and asks "was it good?" two weeks after a buy. app.py gives it the hub's own functions."""
from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import re
import sys
import time
from pathlib import Path
from typing import Awaitable, Callable

from .. import backup_model
from ..config import HERMES_AGENT, HERMES_HOME, ROOT
from . import depth, learned, shown
from .packs import Store

log = logging.getLogger("groove.expert")

AT_ONCE = 3              # researches at the same time
WAIT_S = 380             # Hermes gives a tool 420 s; after this the bot is told to ask again and gets the same run
RUN_S = 900              # a research that takes longer is stopped
QUIET_S = 8 * 60         # a chat must be quiet this long before it is read
RATING_AFTER = 14 * 86400
RATING_UNTIL = 45 * 86400  # an older order is not asked about any more
ASK_LASTS = 5 * 86400    # how long his next message may still be the answer
DAY_HOURS = range(10, 21)
BUYER = "buyer"
LEARNER = {"provider": "openai-codex", "model": "gpt-6-luna"}  # reads his new words; code checks what it may save

IN_PLACE = ("{name} gets this checked answer from the app itself. Your whole reply is this line: {mark} - the app puts the answer there, complete with its "
            "links. Don't retell, shorten or sum it up. You may add one line of your own after it, about his own log, files or calendar. {buy}")
PASS_ON = ("This answer is checked claim by claim. Send it to {name} as it is, word for word with its links and table, whole. "
           "Don't add facts, numbers, sources or a summary; you may add one line about his own log, files or calendar. {buy}")
BUY_NEXT = ("{name} wants it bought: after the answer call hand_over with to=buyer, the exact item (name, size, amount), its shop link and price, "
            "why you picked it, the two alternatives, and research {id}. The Buyer asks for his OK; you don't. ")
RESEARCH_ID = re.compile(r"\bR\d{6}-[0-9a-f]{6}\b")
BUYER_NEXT = "To buy it: check price, stock and delivery on the shop's page now, then go on as always (his yes, then buyer_pay). "


def _usable(row: dict) -> bool:
    return bool(row.get("answer") or row.get("needs"))


class Desk:
    def __init__(self, state, knowledge: Path, home: Callable[[str], Path], owner: Callable[[], str], facts: Callable[[], list[str]],
                 add_fact: Callable[[str, str], Awaitable[bool]], team: Callable[[], Awaitable[list[dict]]],
                 complete: Callable[..., str], tell: Callable[[str, str], Awaitable[None]],
                 step: Callable[[str, str, str], Awaitable[None]], orders: Callable[[], list[dict]],
                 may_write: Callable[[str], bool] = lambda _p: True, used_up: Callable[[], Awaitable[float | None]] | None = None, root: Path = shown.ROOT_DIR) -> None:
        self.state, self.knowledge, self.home, self.owner, self.facts = state, knowledge, home, owner, facts
        self.add_fact, self.team, self.complete, self.tell, self.step = add_fact, team, complete, tell, step
        self.orders, self.may_write, self.store = orders, may_write, Store(root)
        self.used_up = used_up
        self.root, self.gate, self.running = root, asyncio.Semaphore(AT_ONCE), {}

    # ---------------------------------------------------------------- state: {cursor, asked, noted, ask, last}
    def _conf(self) -> dict:
        saved = self.state.get("expert")
        return dict(saved) if isinstance(saved, dict) else {}

    def _keep(self, **changes) -> None:
        self.state.set("expert", {**self._conf(), **changes})

    # ---------------------------------------------------------------- one research
    async def research(self, profile: str, question: str, answers: str = "", deep: bool = False, session: str = "", ask: bool = True) -> dict:
        question = " ".join(question.split())[:1500]
        if len(question) < 8:
            return {"error": "Give the whole question, with everything he said that matters."}
        key = (profile, question.casefold(), answers.casefold(), deep)
        task = self.running.get(key)
        if task is None:
            task = self.running[key] = asyncio.create_task(self._research(profile, question, answers, deep, session, ask))
            task.add_done_callback(lambda t: self._forget(key, t))
        try:
            return await asyncio.wait_for(asyncio.shield(task), WAIT_S)
        except asyncio.TimeoutError:
            return {"running": True, "note": "Still checking sources. Call expert_research again with exactly the same arguments to get the answer."}

    async def _backup(self, profile: str) -> dict | None:
        """The model that does the research while ChatGPT usage is used up, or takes over when it runs out halfway."""
        if self.used_up is None or profile in backup_model.NEVER:
            return None
        return {**backup_model.MODEL, "now": bool(await self.used_up())}

    def _forget(self, key: tuple, task: asyncio.Task) -> None:
        """A good answer stays two minutes for a bot that had to ask again; a failed run may be started anew at once."""
        failed = task.cancelled() or task.exception() is not None or "error" in task.result()
        asyncio.get_running_loop().call_later(0 if failed else 120, self.running.pop, key, None)

    async def _research(self, profile: str, question: str, answers: str, deep: bool, session: str, ask: bool) -> dict:
        team = {b["profile"]: b["name"] for b in await self.team()}
        known = await asyncio.to_thread(learned.known_text, self.knowledge, profile, question, self.facts(), team)
        if answers:
            known += f"\n- Said just now: {' '.join(answers.split())[:1500]}"
        job = {"question": question, "known": known, "bot": team.get(profile, profile), "name": self.owner(), "deep": deep, "ask": ask,
               "store": str(self.root), "backup": await self._backup(profile)}
        async with self.gate:
            result = await self._worker(job, lambda text: self.step(profile, session, text))
        self._log(profile, question, result)
        if "error" in result and not _usable(result):
            return {"error": f"{result['error']} Never fill the gap from memory."}
        if result.get("needs"):
            return {"needs": result["needs"], "next": "Ask him these in one short message, with a choices block for the ones with choices, and end your turn. "
                    "When he answers, call expert_research again with the same question and his words in `answers`."}
        self._keep(last={**(self._conf().get("last") or {}), profile: {"topic": result["topic"], "id": result["id"], "at": time.time()}})
        buying = depth.buy_intent.wants_to_buy(question)
        buy = "" if not buying else BUYER_NEXT if profile == BUYER else BUY_NEXT.format(name=self.owner(), id=result["id"])
        return {"answer": result["answer"], "research": result["id"], "next": (IN_PLACE if ask else PASS_ON).format(name=self.owner(), buy=buy, mark=shown.mark(result["id"]))}

    async def _worker(self, job: dict, say: Callable[[str], Awaitable[None]]) -> dict:
        proc = await asyncio.create_subprocess_exec(
            sys.executable, "-m", "groove_hub.expert.worker", cwd=ROOT / "hub", limit=8 * 1024 * 1024,
            env={**os.environ, "GROOVE_AUX_AGENT": str(HERMES_AGENT), "HERMES_HOME": str(HERMES_HOME),
                 "HERMES_DISABLE_LAZY_INSTALLS": "1", "PYTHONIOENCODING": "utf-8"},
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
        try:
            return await asyncio.wait_for(self._listen(proc, job, say), RUN_S)
        except asyncio.TimeoutError:
            return {"error": "The research took too long and was stopped."}
        finally:
            if proc.returncode is None:
                with contextlib.suppress(ProcessLookupError):
                    proc.kill()
                await proc.wait()

    @staticmethod
    async def _listen(proc, job: dict, say: Callable[[str], Awaitable[None]]) -> dict:
        proc.stdin.write(json.dumps(job).encode())
        await proc.stdin.drain()
        proc.stdin.close()
        async for raw in proc.stdout:
            kind, _, rest = raw.decode("utf-8", "replace").partition(" ")
            if kind == "GHOST_RESULT":
                return json.loads(rest)
            if kind == "GHOST_SAY":
                with contextlib.suppress(Exception):  # a step line is a help, never a reason to stop
                    await say(json.loads(rest))
        return {"error": "The research stopped early."}

    def _log(self, profile: str, question: str, result: dict) -> None:
        row = {"ts": round(time.time()), "bot": profile, "q": question[:120], "id": result.get("id"), "asked": bool(result.get("needs")),
               "error": result.get("error"), **{k: result.get(k) for k in ("topic", "pages", "facts", "edits", "reused", "usage")}}
        with contextlib.suppress(OSError):
            self.root.mkdir(parents=True, exist_ok=True)
            with (self.root / "log.jsonl").open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(row) + "\n")

    # ---------------------------------------------------------------- the note that goes with his message
    def note(self, profile: str, text: str, handed: str = "") -> str:
        """How deep to go with this message, as one hub line ("" = nothing to say). `handed`: the note of a job a teammate passed on."""
        done = RESEARCH_ID.search(handed)
        if done and self.store.load(done[0]):
            return (f"[Groove depth: this pick is researched already ({done[0]}), so don't research it again. Check on the shop's page that it is "
                    "that exact item, in stock, and what it costs now with delivery. If it is gone or much dearer, use the next alternative and say so.]")
        name, last = self.owner(), (self._conf().get("last") or {}).get(profile) or {}
        said = depth.feedback(text)
        if said and time.time() - float(last.get("at") or 0) < 86400:
            self.store.feedback(last["topic"], said)
            if said == "shallow":
                return (f"[Groove depth: {name} found your last research too shallow. Call expert_research again for the same question with deep=true "
                        "and send that answer. This topic goes deeper from now on.]")
            return (f"[Groove depth: {name} found your last answer too long. Give the pick and the two reasons that decide it in under 120 words, "
                    "using only what that answer said. This topic stays shorter from now on.]")
        d = depth.decide(text, profile)
        if d.level == "quick":
            return "[Groove depth: he wants it quick. Answer short; look up only what you must, and say so if something important is unchecked.]"
        if d.level not in ("deep", "expert"):
            return ""
        call = f"call expert_research first{' with deep=true' if d.level == 'deep' else ''}, with his whole question and everything he said that matters"
        if d.level == "deep" or d.fixed:
            return (f"[Groove depth: {d.why}, so {call}. It asks him what is missing, reads and checks the sources. No answer from memory, no web search "
                    "of your own instead. Only when he is just telling or logging something, or the answer is in his own log, files, lectures or calendar, "
                    f"skip it.{self._then_buy(profile, d)}]")
        return (f"[Groove depth: {d.why}. If that depends on facts, products or evidence out in the world, {call}. If it is about his own log, files, "
                "lectures, calendar or your own plan for him, answer from those.]")

    @staticmethod
    def _then_buy(profile: str, d: depth.Depth) -> str:
        return (" He wants it bought: once you have the pick, send the answer and call hand_over with to=buyer in the same turn." if d.buying and profile != BUYER else "")

    def follow_up(self, profile: str) -> str:
        """His first message after the bot asked him something on its own ("was it good?") says so, once."""
        asks = self._conf().get("ask") or {}
        row = asks.get(profile)
        if not row:
            return ""
        self._keep(ask={k: v for k, v in asks.items() if k != profile})
        if time.time() - float(row.get("at") or 0) > ASK_LASTS:
            return ""
        return (f"[Groove follow up: you asked him \"{row['text']}\" in this chat. If this message answers it, thank him in a few words; "
                "it is saved by itself.]")

    async def ask_him(self, profile: str, text: str) -> None:
        text = " ".join(text.replace('"', "'").replace("]", ")").split())
        self._keep(ask={**(self._conf().get("ask") or {}), profile: {"text": text, "at": time.time()}})
        await self.tell(profile, text)

    # ---------------------------------------------------------------- learning, purchases, ratings
    async def learn_round(self, touched: dict[str, float], busy: bool) -> list[str]:
        """Read the new words in every chat that went quiet. Returns what was saved."""
        if busy:
            return []
        saved, team = [], {b["profile"]: b for b in await self.team()}
        for profile, b in team.items():
            at, cursor = touched.get(profile), self._conf().get("cursor") or {}
            db = self.home(profile) / "state.db"
            if profile not in cursor:  # from now on, not years back
                self._keep(cursor={**cursor, profile: await asyncio.to_thread(learned.last_id, db)})
                continue
            if at is None or time.time() - at < QUIET_S or not self.may_write(profile):
                continue
            end, words = await asyncio.to_thread(learned.new_words, db, int(cursor[profile]))
            if sum(len(w["his"].split()) for w in words) >= 3:
                saved += await self._learn(profile, b, words)
            self._keep(cursor={**(self._conf().get("cursor") or {}), profile: end})
        return saved

    async def _learn(self, profile: str, b: dict, words: list[dict]) -> list[str]:
        def ask(system: str, user: str) -> str:
            return self.complete(profile, system, user, 120)

        got = await asyncio.to_thread(learned.learn, ask, self.knowledge, profile, b["name"], b.get("job") or b.get("role") or "", self.owner(),
                                      words, self.facts())
        for fact in got["shared"]:
            await self.add_fact(profile, fact)
        if got["ask"]:
            await self.ask_him(profile, got["ask"])
        return [*got["saved"], *got["shared"]]

    async def orders_round(self, now: float | None = None) -> None:
        """New purchases go on the Buyer's page; two weeks later he is asked once how it turned out."""
        now = now or time.time()
        conf, rows = self._conf(), [o for o in self.orders() if o.get("id") and o.get("items") and o.get("status") != "cancelled"]
        noted, asked = list(conf.get("noted") or []), list(conf.get("asked") or [])
        for o in rows:
            what = ", ".join(str(i) for i in o["items"][:3])[:120]
            if o["id"] not in noted:
                noted.append(o["id"])
                await asyncio.to_thread(learned.save, self.knowledge, BUYER, "Buyer", [{
                    "kind": "bought", "text": f"{what} from {o.get('site') or 'a shop'} for {o.get('total')} {o.get('currency')}"}], None,
                    time.strftime("%Y-%m-%d", time.localtime(float(o.get("ts") or now))))
                self._keep(noted=noted[-500:])
            age = now - float(o.get("ts") or now)
            if (o["id"] not in asked and RATING_AFTER <= age <= RATING_UNTIL and time.localtime(now).tm_hour in DAY_HOURS
                    and BUYER not in (self._conf().get("ask") or {})):
                self._keep(asked=[*asked, o["id"]][-500:])
                await self.ask_him(BUYER, f"You bought {what} two weeks ago. Was it good? Would you buy it again?")
                return  # one question at a time
