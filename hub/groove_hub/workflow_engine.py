"""Runs a workflow (9 Dec 2026, KHA-66: a workflow panel like OpenBot's, built for Ghost Bot).

A workflow is a graph of steps. Each step gets the answers of the steps that lead into it as its input, does its
job, and passes its own answer on:

* trigger: starts the run (by hand or on a schedule); its answer is the run's payload, if any
* prompt: fixed text
* asset: files, pictures, videos, folders and links Owner attached; the next step gets each one on its own line
* image / video: a picture or a clip from one of the image or video models Hermes can reach; pictures in the input
  (from an attachments step or a bot) are its starting point
* agent: a task for one bot, which works on it in its own chat like a task from a teammate
* llm: one model answer with no tools (Hermes' tool-free inference)
* condition: a yes/no question about the input; only the edges marked with the answer carry on
* review: one of the bots checks the input against what Owner asked for; yes/no branches like a condition. When it
  says no and retries are left, the steps that fed it run again with the bot's feedback (an evaluator-optimizer loop
  without drawing a loop on the board), then the bot looks again
* wait: pauses the run for a number of minutes (stop still works while it waits)
* approval: waits for Owner to approve in the app, or, with a bot in its "by" field, that bot decides; a decline stops
  what follows

Image, video and llm steps take an optional "writer": a bot that writes the step's prompt from the input, with the
step's own prompt text as its brief (9 Dec 2026, Owner: "the bots should be an option").

Every run has a lead (the bot responsible for it, who reports the result in its chat): the workflow's own lead, else
the bot that started it, else Owner's "Opens first" bot.
* output: a notification to Owner's devices, or a folder in Documents/Ghost Bot/Workflows with the answer and a
  copy of every file the steps before it made
* note: a sticky note on the board, never run

Steps whose inputs are all ready run together. An edge back to an earlier step (a loop) is not followed. The engine
only calls the functions in Deps, so tests run it without Hermes.
"""
from __future__ import annotations

import asyncio
import contextlib
import re
import time
import uuid
from dataclasses import dataclass
from typing import Awaitable, Callable

KINDS = ("trigger", "prompt", "asset", "image", "video", "agent", "llm", "condition", "review", "wait", "approval",
         "output", "note")
BRANCHING = ("condition", "review")  # steps whose arrows carry "yes" or "no"
REDO = ("agent", "llm", "image", "video")  # steps a review can send back with feedback
MAX_RETRIES = 3
MAX_WAIT_MIN = 24 * 60
NOT_RUN = {"note"}
MAX_NODES = 120
MAX_EDGES = 300
MAX_FIELD = 8000
MAX_NAME = 80
INPUT_MARK = "{{input}}"
ANSWER_LIMIT = 20000  # a step's answer kept in the run and passed on


@dataclass
class Deps:
    ask_bot: Callable[[str, str, str], Awaitable[str]]  # (bot, task, lead bot that hands it over)
    think: Callable[[str], Awaitable[str]]
    notify: Callable[[str, str], Awaitable[None]]
    changed: Callable[[dict], None]
    save_file: Callable[[str, str, list[str]], Awaitable[str]] | None = None
    # Attachments: resolves the asset step's items ("upload:<id>", a path, a link) to
    # [{"ref": path or link, "name", "type": image|video|audio|file|folder|link, "missing"?: True}].
    attach: Callable[[list[str]], Awaitable[list[dict]]] | None = None
    # The files a text names on lines of their own (how bots hand files over), as the same records.
    files_in: Callable[[str], list[dict]] | None = None
    # Image and video steps: (kind, fields, prompt, source pictures) -> the saved file's path.
    make_media: Callable[[str, dict, str, list[str]], Awaitable[str]] | None = None
    # The bot that leads a run nobody picked a lead for and no bot started: Owner's "Opens first" bot.
    home_bot: Callable[[], str] | None = None
    # Waits (a hook so tests don't sleep).
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep


def _id() -> str:
    return uuid.uuid4().hex[:12]


def clean(workflow: dict) -> dict:
    """A workflow from the app, checked and trimmed. Raises ValueError with a reason the app can show."""
    if not isinstance(workflow, dict):
        raise ValueError("A workflow must be an object.")
    nodes, edges = workflow.get("nodes") or [], workflow.get("edges") or []
    if not isinstance(nodes, list) or not isinstance(edges, list):
        raise ValueError("Nodes and edges must be lists.")
    if len(nodes) > MAX_NODES or len(edges) > MAX_EDGES:
        raise ValueError(f"A workflow can have at most {MAX_NODES} steps.")
    kept_nodes, ids = [], set()
    for raw in nodes:
        kind = raw.get("kind") if isinstance(raw, dict) else None
        if kind not in KINDS:
            raise ValueError(f"Unknown step type: {kind!r}.")
        nid = str(raw.get("id") or _id())[:40]
        if nid in ids:
            raise ValueError("Two steps have the same id.")
        ids.add(nid)
        fields = {str(k)[:40]: str(v)[:MAX_FIELD] for k, v in (raw.get("fields") or {}).items()}
        kept_nodes.append({"id": nid, "kind": kind, "x": float(raw.get("x") or 0), "y": float(raw.get("y") or 0),
                           "fields": fields, **({"locked": True} if raw.get("locked") is True else {})})
    kept_edges = []
    for raw in edges:
        if not isinstance(raw, dict) or raw.get("from") not in ids or raw.get("to") not in ids:
            raise ValueError("An arrow points at a step that isn't there.")
        out = {"id": str(raw.get("id") or _id())[:40], "from": raw["from"], "to": raw["to"]}

        if raw.get("branch") in ("yes", "no"):
            out["branch"] = raw["branch"]
        kept_edges.append(out)
    name = str(workflow.get("name") or "").strip()[:MAX_NAME] or "Untitled workflow"
    lead = str(workflow.get("lead") or "")  # "" = whoever starts it
    if lead and not re.fullmatch(r"[\w.-]{1,64}", lead):
        raise ValueError("The workflow's lead bot isn't a bot.")
    return {"id": str(workflow.get("id") or _id())[:40], "name": name, "active": bool(workflow.get("active")), "lead": lead,
            "nodes": kept_nodes, "edges": kept_edges}


def _after(start: str, edges: list[dict]) -> set[str]:
    """`start` and every step its arrows lead to, directly or further on."""
    found, todo = {start}, [start]
    while todo:
        nid = todo.pop()
        for e in edges:
            if e["from"] == nid and e["to"] not in found:
                found.add(e["to"])
                todo.append(e["to"])
    return found


def _model(f: dict) -> dict | None:
    """A step's own model (KHA-84), or None for the usual one."""
    provider, model = str(f.get("provider") or "").strip(), str(f.get("model") or "").strip()
    return {"provider": provider, "model": model} if provider and model else None


def fill(template: str, text: str) -> str:
    """A step's text with its input: at {{input}}, or after the text when the marker isn't there."""
    if INPUT_MARK in template:
        return template.replace(INPUT_MARK, text)
    return f"{template}\n\nInput:\n{text}" if text.strip() else template


def _loops(nodes: list[dict], edges: list[dict]) -> set[str]:
    """Edges that close a loop (found by a walk from the steps nothing leads into, then from any left over)."""
    nexts: dict[str, list[dict]] = {}
    for e in edges:
        nexts.setdefault(e["from"], []).append(e)
    into = {e["to"] for e in edges if e["from"] != e["to"]}
    order = [n["id"] for n in nodes if n["id"] not in into] + [n["id"] for n in nodes if n["id"] in into]
    state: dict[str, int] = {}
    back: set[str] = set()

    def visit(nid: str) -> None:
        state[nid] = 1
        for e in nexts.get(nid, []):
            if state.get(e["to"]) == 1:
                back.add(e["id"])
            elif e["to"] not in state:
                visit(e["to"])
        state[nid] = 2

    for nid in order:
        if nid not in state:
            visit(nid)
    return back


class Runner:
    """Runs workflows and holds the approvals they wait on."""

    def __init__(self, deps: Deps) -> None:
        self.deps = deps
        self._waits: dict[tuple[str, str], asyncio.Future] = {}
        self._runs: dict[str, dict] = {}
        self._graph: dict[str, tuple[dict, list]] = {}  # run id -> (steps, arrows), for reviews that send work back

    def waiting(self) -> list[tuple[str, str]]:
        return [key for key, fut in self._waits.items() if not fut.done()]

    def answer(self, run_id: str, node_id: str, approve: bool) -> bool:
        fut = self._waits.get((run_id, node_id))
        if not fut or fut.done():
            return False
        fut.set_result(bool(approve))
        return True

    def stop(self, run_id: str) -> bool:
        run = self._runs.get(run_id)
        if not run or run["state"] != "running":
            return False
        run["stopping"] = True
        for (rid, _nid), fut in self._waits.items():
            if rid == run_id and not fut.done():
                fut.set_result(False)
        return True

    def lead_for(self, workflow: dict, by: str = "") -> str:
        """The bot responsible for a run: the workflow's own lead, else the bot that started it, else Owner's
        "Opens first" bot, else the main bot."""
        if workflow.get("lead") and workflow["lead"] != "default":  # "default" is the old unset value (Loco)
            return str(workflow["lead"])
        if by and by not in ("you", "schedule", "manual"):
            return by
        with contextlib.suppress(Exception):
            if self.deps.home_bot and self.deps.home_bot():
                return str(self.deps.home_bot())
        return "default"

    async def run(self, workflow: dict, *, only: str | None = None, previous: dict | None = None,
                  payload: str = "", reason: str = "manual", by: str = "you", resume: dict | None = None,
                  start: str | None = None) -> dict:
        """Runs the workflow. `resume` is an interrupted run: its finished steps are kept and the rest run again.
        `start` (Run from this step, KHA-84): that step and every step after it run; the others keep what `previous`
        (the last run) gave them, and a step outside that path that never ran is skipped."""
        nodes = {n["id"]: n for n in workflow["nodes"] if n["kind"] not in NOT_RUN}
        live = [e for e in workflow["edges"] if e["from"] in nodes and e["to"] in nodes]
        loops = _loops(list(nodes.values()), live)
        edges = [e for e in live if e["id"] not in loops]
        force: set[str] = set()
        if start and not resume:
            if start not in nodes:
                raise ValueError("That step isn't in the workflow.")
            after = _after(start, edges)
            earlier = (previous or {}).get("steps") or {}
            resume = {"id": _id(), "workflow": workflow["id"], "name": workflow["name"], "reason": reason,
                      "started": time.time(), "lead": self.lead_for(workflow, by), "by": by, "from": start,
                      "steps": {nid: (earlier[nid] if (earlier.get(nid) or {}).get("state") == "done" else {"state": "skipped"})
                                for nid in nodes if nid not in after}}
            force = {start}
        if resume:
            kept = {nid: st for nid, st in (resume.get("steps") or {}).items()
                    if nid in nodes and st.get("state") in ("done", "skipped")}
            run = {**resume, "state": "running", "steps": kept, **({} if force else {"resumed": time.time()})}
            run.pop("finished", None)
        else:
            run = {"id": _id(), "workflow": workflow["id"], "name": workflow["name"], "reason": reason, "state": "running",
                   "started": time.time(), "steps": {}, "lead": self.lead_for(workflow, by), "by": by,
                   **({"only": only} if only else {})}
        self._runs[run["id"]] = run
        self._graph[run["id"]] = (nodes, edges)
        if only:
            if only not in nodes:
                raise ValueError("That step isn't in the workflow.")
            nodes = {only: nodes[only]}
            earlier = (previous or {}).get("steps") or {}
            inputs = [str(earlier.get(e["from"], {}).get("output") or "") for e in edges if e["to"] == only]
            await self._step(run, nodes[only], "\n\n".join(i for i in inputs if i), payload)
        else:
            await self._walk(run, workflow["name"], nodes, edges, payload, force)
        states = {s["state"] for s in run["steps"].values()}
        run["state"] = ("stopped" if run.pop("stopping", False) else "failed" if "failed" in states
                        else "declined" if "declined" in states else "done")
        run["finished"] = time.time()
        self._graph.pop(run["id"], None)
        self.deps.changed(run)
        return run

    async def _walk(self, run: dict, name: str, nodes: dict[str, dict], edges: list[dict], payload: str,
                    force: set[str] | frozenset[str] = frozenset()) -> None:
        into: dict[str, list[dict]] = {nid: [] for nid in nodes}
        for e in edges:
            into[e["to"]].append(e)
        pending = {nid for nid in nodes if (run["steps"].get(nid) or {}).get("state") not in ("done", "skipped")}
        while pending:
            ready = [nid for nid in pending if all(e["from"] not in pending for e in into[nid])]
            if not ready:
                break  # cannot happen once loops are cut; stop rather than spin
            for nid in ready:
                pending.discard(nid)
            jobs = []
            for nid in ready:
                incoming = into[nid]
                flowing = [e for e in incoming if self._flows(run, e)]
                if (incoming and not flowing and nid not in force) or run.get("stopping"):
                    run["steps"][nid] = {"state": "skipped"}
                    continue
                text = "\n\n".join(str(run["steps"][e["from"]].get("output") or "") for e in flowing).strip()
                jobs.append(self._step(run, nodes[nid], text, payload))
            self.deps.changed(run)
            await asyncio.gather(*jobs)

    @staticmethod
    def _flows(run: dict, e: dict) -> bool:
        step = run["steps"].get(e["from"]) or {}
        if step.get("state") != "done":
            return False
        return "branch" not in e or step.get("branch") == e["branch"]

    async def _step(self, run: dict, node: dict, text: str, payload: str) -> None:
        step = {"state": "running", "started": time.time(), "input": text[:ANSWER_LIMIT]}
        run["steps"][node["id"]] = step
        self.deps.changed(run)
        try:
            await self._do(run, node, step, text, payload)
            if step["state"] == "running":
                step["state"] = "done"
        except Exception as exc:  # noqa: BLE001 - the step shows why it failed
            step.update(state="failed", error=str(exc)[:500] or type(exc).__name__)
        step["finished"] = time.time()
        if "output" in step:
            step["output"] = str(step["output"])[:ANSWER_LIMIT]
        self.deps.changed(run)

    async def _do(self, run: dict, node: dict, step: dict, text: str, payload: str) -> None:
        f, kind = node["fields"], node["kind"]
        if kind == "trigger":
            step["output"] = payload
        elif kind == "prompt":
            step["output"] = f.get("text", "")
        elif kind == "asset":
            await self._asset(f, step)
        elif kind in ("image", "video"):
            await self._media(run, kind, f, step, text)
        elif kind == "agent":
            if not f.get("bot"):
                raise ValueError("Pick a bot for this step.")
            step["bot"] = f["bot"]  # the lead's chat draws "Messaged <bot>" while the run goes
            self.deps.changed(run)
            step["output"] = await self._ask(f["bot"], fill(f.get("task", ""), text), run.get("lead") or "default", f)
            made = self.deps.files_in(step["output"]) if self.deps.files_in else []
            if made:
                step["files"] = made  # the pictures, videos and files the bot handed over, shown on its step
        elif kind == "llm":
            prompt = fill(f.get("prompt", ""), text)
            if f.get("writer"):
                prompt = await self._write(run, f["writer"], "a language model", f.get("prompt", ""), text, step)
            own = _model(f)
            step["output"] = await (self.deps.think(prompt, model=own) if own else self.deps.think(prompt))
        elif kind == "review":
            await self._review(run, node, step, text, payload)
        elif kind == "wait":
            await self._wait(run, f, step, text)
        elif kind == "condition":
            verdict = await self.deps.think(
                "Answer with one word, yes or no, then one short reason.\n\n"
                f"Question: {f.get('rule', '')}\n\nText to check:\n{text}")
            step["branch"] = "yes" if re.match(r"\W*yes\b", verdict, re.I) else "no"
            step["reason"] = verdict[:300]
            step["output"] = text
        elif kind == "approval":
            await self._approve(run, node, step, text)
        elif kind == "output":
            await self._output(run, f, step, text)

    async def _ask(self, bot: str, task: str, lead: str, f: dict) -> str:
        """A bot does a step, on the step's own model when it has one (only for this step)."""
        own = _model(f)
        return await (self.deps.ask_bot(bot, task, lead, model=own) if own else self.deps.ask_bot(bot, task, lead))

    async def _write(self, run: dict, bot: str, target: str, brief: str, text: str, step: dict) -> str:
        """A bot writes the prompt for an image, video or llm step from the step's brief and its input."""
        step["bot"] = bot
        self.deps.changed(run)
        task = (f"Write the prompt for {target}, as one step of a workflow. Reply with only the prompt, nothing "
                f"before or after it.\n\nWhat it should make: {brief.replace(INPUT_MARK, '(the input below)') or 'see the input'}"
                + (f"\n\nInput from the step before:\n{text}" if text.strip() else ""))
        written = (await self.deps.ask_bot(bot, task, run.get("lead") or "default")).strip().strip("`").strip()
        if not written:
            raise ValueError(f"{bot} wrote no prompt.")
        step["prompt"] = written[:MAX_FIELD]
        return written

    @staticmethod
    def _verdict(answer: str, yes: str, no: str) -> tuple[bool | None, str]:
        """The first word of a bot's answer (yes/no word), and the rest as its reason."""
        first = re.match(r"\W*(\w+)", answer or "")
        word = (first.group(1).lower() if first else "")
        reason = (answer or "")[first.end():].strip(" :.-\n") if first else ""
        return (True if word == yes else False if word == no else None), reason[:1500]

    async def _review(self, run: dict, node: dict, step: dict, text: str, payload: str) -> None:
        """A bot checks the work. On FAIL with tries left, the agent/llm/image/video steps that fed it run again with
        the feedback, then the bot looks again. The yes branch carries on with the work, the no branch with it too
        (so a last fail can go to Owner or a fix-up step)."""
        f = node["fields"]
        if not f.get("bot"):
            raise ValueError("Pick a bot to review this.")
        bot = f["bot"]
        step["bot"] = bot
        retries = max(0, min(MAX_RETRIES, int(f.get("retries") or 0) if str(f.get("retries") or "0").isdigit() else 0))
        nodes, edges = self._graph.get(run["id"], ({}, []))
        sources = [e["from"] for e in edges if e["to"] == node["id"] and e["from"] in nodes
                   and nodes[e["from"]]["kind"] in REDO]
        attempt = 1
        while True:
            step.update(attempt=attempt)
            self.deps.changed(run)
            criteria = f.get("criteria") or "Is this good, complete and correct for what the workflow is for?"
            answer = await self._ask(bot, (
                "Review this work, as one step of a workflow. Answer PASS or FAIL as the first word, then say why in a "
                "few lines; on FAIL say exactly what to change.\n\n"
                f"What to check: {criteria}\n\nThe work:\n{text or '(nothing came in)'}"), run.get("lead") or "default", f)
            ok, reason = self._verdict(answer, "pass", "fail")
            step["reason"] = reason or answer[:1500]
            if ok is None:
                ok = False
            if ok or attempt > retries or not sources or run.get("stopping"):
                break
            attempt += 1
            for nid in sources:
                before = run["steps"].get(nid) or {}
                tries = int(before.get("attempt") or 1) + 1
                redo = (f"{before.get('input') or ''}\n\nA reviewer sent the last try back. Fix it.\n"
                        f"Reviewer's feedback: {step['reason']}\n\nLast try:\n{str(before.get('output') or '')[:6000]}").strip()
                await self._step(run, nodes[nid], redo, payload)
                run["steps"][nid]["attempt"] = tries
                if run["steps"][nid]["state"] != "done":
                    raise ValueError("The step it sent back failed on the retry.")
            text = "\n\n".join(str(run["steps"][e["from"]].get("output") or "") for e in edges
                                if e["to"] == node["id"] and self._flows(run, e)).strip()
        step.update(branch="yes" if ok else "no", output=text)

    async def _wait(self, run: dict, f: dict, step: dict, text: str) -> None:
        try:
            minutes = max(0.0, min(float(f.get("minutes") or 0), MAX_WAIT_MIN))
        except ValueError:
            raise ValueError("Minutes must be a number.") from None
        until = time.time() + minutes * 60
        step.update(state="waiting", until=until)
        self.deps.changed(run)
        while not run.get("stopping"):
            left = until - time.time()
            if left <= 0:
                break
            await self.deps.sleep(min(5.0, left))
        step.update(state="done", output=text)

    async def _approve(self, run: dict, node: dict, step: dict, text: str) -> None:
        question = node["fields"].get("question") or "Continue?"
        by = node["fields"].get("by") or ""
        if by:  # a bot decides
            step.update(bot=by, question=question)
            self.deps.changed(run)
            answer = await self.deps.ask_bot(by, (
                "Decide whether this workflow goes on. Answer APPROVE or DECLINE as the first word, then why in one or "
                f"two lines.\n\nQuestion: {question}\n\nWhat came in:\n{text or '(nothing)'}"), run.get("lead") or "default")
            ok, reason = self._verdict(answer, "approve", "decline")
            step.update(state="done" if ok else "declined", reason=reason or answer[:1500], output=text)
            return
        fut = asyncio.get_running_loop().create_future()
        self._waits[(run["id"], node["id"])] = fut
        step.update(state="waiting", question=question)
        self.deps.changed(run)
        await self.deps.notify(run["name"], f"Needs your OK: {question}")
        try:
            approved = await fut
        finally:
            self._waits.pop((run["id"], node["id"]), None)
        step.update(state="done" if approved else "declined", output=text)

    async def _asset(self, f: dict, step: dict) -> None:
        items = [line.strip() for line in str(f.get("items") or "").splitlines() if line.strip()]
        if not items:
            raise ValueError("Attach at least one file, folder or link.")
        if not self.deps.attach:
            raise ValueError("Attachments aren't available here.")
        found = await self.deps.attach(items)
        gone = [a["name"] for a in found if a.get("missing")]
        if gone:
            raise ValueError(f"Not found: {', '.join(gone)}")
        step["files"] = found
        lines = [f"{a['ref']}  (folder)" if a["type"] == "folder" else a["ref"] for a in found]
        note = str(f.get("note") or "").strip()
        step["output"] = (note + "\n\n" if note else "") + "Attached:\n" + "\n".join(lines)

    async def _media(self, run: dict, kind: str, f: dict, step: dict, text: str) -> None:
        if not self.deps.make_media:
            raise ValueError("Image and video steps aren't available here.")
        found = self.deps.files_in(text) if self.deps.files_in else []
        pictures = [a["ref"] for a in found if a["type"] == "image"][:4]
        named = {a["ref"] for a in found}
        words = "\n".join(l for l in text.splitlines() if l.strip() and l.strip() not in named
                          and not l.strip().startswith("Attached:")).strip()
        template = str(f.get("prompt") or "").strip()
        prompt = template.replace(INPUT_MARK, words) if INPUT_MARK in template else (template or words)
        if f.get("writer"):
            target = "an image model (one picture)" if kind == "image" else "a video model (a short clip)"
            prompt = await self._write(run, f["writer"], target, template, words, step)
        if not prompt.strip():
            raise ValueError("Write what to make.")
        path = await self.deps.make_media(kind, f, prompt, pictures)
        made = self.deps.files_in(path) if self.deps.files_in else []
        step["files"] = made or [{"ref": path, "name": path.rsplit("/", 1)[-1], "type": kind}]
        step["output"] = path

    async def _output(self, run: dict, f: dict, step: dict, text: str) -> None:
        files = self.deps.files_in(text) if self.deps.files_in else []
        if files:
            step["files"] = files
        if f.get("target") == "file":
            if not self.deps.save_file:
                raise ValueError("Saving files isn't available here.")
            step["output"] = text
            step["file"] = await self.deps.save_file(run["name"], text, [a["ref"] for a in files if a["type"] != "link"])
            return
        extra = f"\n({len(files)} file{'s' if len(files) != 1 else ''} in the Workflows page)" if files else ""
        await self.deps.notify(run["name"], (text[:600] or "The workflow finished.") + extra)
        step["output"] = text


async def run_workflow(workflow: dict, deps: Deps, **kwargs) -> dict:
    return await Runner(deps).run(workflow, **kwargs)
