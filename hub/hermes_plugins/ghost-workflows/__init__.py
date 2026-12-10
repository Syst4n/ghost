"""Ghost Bot workflows for the bots (KHA-67; every bot since 9 Dec 2026). The hub copies this plugin into each bot's
Hermes home and writes hub.json beside it (its address, token and which bot this is), so these tools call the same API
the Workflows page uses. A workflow a bot makes starts paused: only Owner turns its schedule on. A run a bot starts is
led by that bot when the workflow has no responsible bot of its own: the result comes back to its chat."""
from __future__ import annotations

import json
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
KINDS = ("trigger", "prompt", "asset", "image", "video", "agent", "llm", "review", "condition", "wait", "approval",
         "output", "note")
COL_W, ROW_H = 350, 230
TIMEOUT = 30
MEDIA_TIMEOUT = 960  # the hub gives a video model up to 15 minutes

STEP_HELP = (
    "Step kinds and their fields: "
    "trigger {trigger: 'manual'|'schedule', every: 'hour'|'day'|'weekdays'|'week', time: 'HH:MM', day: 'mon'..'sun'} "
    "(every workflow starts with exactly one trigger); "
    "prompt {text}: fixed text for the next step; "
    "asset {items: one per line, a full file or folder path on this computer or an https link; note: what they are for}: "
    "pictures, videos, files, folders or links handed to the next step (Owner can also add files from the app); "
    "image {prompt, provider and model: a ready one from workflow_media_models, aspect: '1:1'|'16:9'|'9:16'}: "
    "a picture from an image model, starting from any pictures the step before passed on; "
    "video {prompt, provider and model: a ready one from workflow_media_models, aspect: '16:9', duration: seconds}: a short clip, a picture before it is the first frame; "
    "agent {bot: profile name of a bot, task}: that bot does the task with its tools; "
    "llm {prompt}: one model answer with no tools; "
    "review {bot, criteria, retries: '0'..'3'}: a bot checks the work it gets against the criteria; its links carry "
    "branch 'yes' (passed) or 'no' (still failing after the retries); on a fail with retries left, the agent, llm, "
    "image or video steps that fed it run again with the reviewer's feedback; "
    "condition {rule}: a yes/no question a model answers, its links carry branch 'yes' or 'no'; "
    "wait {minutes}: pauses the run, then passes its input on; "
    "approval {question, by: '' for Owner or a bot's profile name}: waits for Owner's OK in the app, or lets that bot "
    "approve or decline; "
    "output {target: 'notify'|'file'}: a notification on Owner's devices, or a folder in Documents/Ghost Bot/Workflows with the result and a copy of every file the steps before made; "
    "note {text}: a sticky note that never runs. "
    "In agent tasks and llm prompts, {{input}} is replaced by what the step before passed on. "
    "image, video and llm steps also take writer: a bot's profile name; that bot writes the step's prompt from the "
    "input, using the step's prompt as its brief. Bot profile names come from your team list (your own is fine too)."
)


def _hub() -> tuple[str, str]:
    data = json.loads((HERE / "hub.json").read_text(encoding="utf-8"))
    return str(data["url"]).rstrip("/"), str(data["token"])


def _me() -> str:
    """This bot's profile name, as the hub wrote it."""
    try:
        return str(json.loads((HERE / "hub.json").read_text(encoding="utf-8")).get("profile") or "default")
    except (OSError, ValueError):
        return "default"


def _call(path: str, body: dict | None = None, timeout: float = TIMEOUT) -> dict:
    url, token = _hub()
    req = urllib.request.Request(url + path, data=None if body is None else json.dumps(body).encode(),
                                 headers={"x-groove-token": token, "Content-Type": "application/json"},
                                 method="GET" if body is None else "POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as exc:
        try:
            reason = json.loads(exc.read().decode("utf-8")).get("error")
        except ValueError:
            reason = None
        raise ValueError(reason or f"The hub said {exc.code}.") from exc


def _ok(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False)


def _fail(exc: Exception) -> str:
    return json.dumps({"error": str(exc) or exc.__class__.__name__})


def _layout(nodes: list[dict], edges: list[dict]) -> None:
    """Columns by depth from the trigger, rows inside each column, for steps the bot gave no place."""
    depth = {n["id"]: 0 for n in nodes}
    for _ in range(len(nodes)):
        moved = False
        for e in edges:
            nxt = depth.get(e["from"], 0) + 1
            if e["to"] in depth and nxt > depth[e["to"]] and nxt < len(nodes):
                depth[e["to"]], moved = nxt, True
        if not moved:
            break
    rows: dict[int, int] = {}
    for n in nodes:
        if "x" in n and "y" in n:
            continue
        col = depth[n["id"]] if n["kind"] != "note" else 0
        row = rows.get(col, 0) + (1 if n["kind"] == "note" else 0)
        rows[col] = row + 1
        n["x"], n["y"] = col * COL_W, row * ROW_H


def _build(args: dict, before: dict | None) -> dict:
    steps = args.get("steps")
    if not isinstance(steps, list) or not steps:
        raise ValueError("Give at least one step.")
    nodes = []
    for i, s in enumerate(steps):
        if not isinstance(s, dict) or s.get("kind") not in KINDS:
            raise ValueError(f"Step {i + 1} needs a kind, one of: {', '.join(KINDS)}.")
        node = {"id": str(s.get("id") or f"s{i + 1}"), "kind": s["kind"], "fields": dict(s.get("fields") or {})}
        if isinstance(s.get("x"), (int, float)) and isinstance(s.get("y"), (int, float)):
            node["x"], node["y"] = s["x"], s["y"]
        nodes.append(node)
    links = args.get("links")
    if links is None:  # no links given: one step after the other, notes left out
        runs = [n for n in nodes if n["kind"] != "note"]
        links = [{"from": a["id"], "to": b["id"]} for a, b in zip(runs, runs[1:])]
    edges = [{"from": str(l.get("from")), "to": str(l.get("to")), **({"branch": l["branch"]} if l.get("branch") else {})}
             for l in links if isinstance(l, dict)]
    _layout(nodes, edges)
    lead = args.get("responsible_bot")
    lead = (before or {}).get("lead") or "" if lead is None else str(lead)
    return {"id": (before or {}).get("id") or args.get("id"), "name": args.get("name") or (before or {}).get("name"),
            "active": bool((before or {}).get("active")), "lead": lead, "nodes": nodes, "edges": edges}


def workflow_list(args: dict | None = None, **_: Any) -> str:
    try:
        data = _call("/api/workflows")
        last = {wid: (runs or [{}])[0].get("state") for wid, runs in (data.get("runs") or {}).items()}
        return _ok([{"id": w["id"], "name": w["name"], "on": w["active"], "steps": len(w["nodes"]),
                     "last_run": last.get(w["id"])} for w in data.get("workflows") or []])
    except Exception as exc:  # noqa: BLE001 — the bot gets the reason as the tool result
        return _fail(exc)


def _find(wid: str) -> dict:
    for w in _call("/api/workflows").get("workflows") or []:
        if w["id"] == wid or w["name"].lower() == wid.lower():
            return w
    raise ValueError(f"No workflow called {wid!r}. Use workflow_list.")


def workflow_get(args: dict, **_: Any) -> str:
    try:
        return _ok(_find(str(args.get("id") or "")))
    except Exception as exc:  # noqa: BLE001
        return _fail(exc)


def workflow_save(args: dict, **_: Any) -> str:
    try:
        before = _find(str(args["id"])) if args.get("id") else None
        saved = _call("/api/workflows/save", {"workflow": _build(args, before), "by": _me()})["workflow"]
        return _ok({"saved": True, "id": saved["id"], "name": saved["name"], "on": saved["active"],
                    "where": "Owner can open it in the Ghost Bot app, on the Workflows page."
                             + ("" if saved["active"] else " It is paused: Owner turns it on there.")})
    except Exception as exc:  # noqa: BLE001
        return _fail(exc)


def workflow_run(args: dict, **_: Any) -> str:
    try:
        wf = _find(str(args.get("id") or ""))
        _call("/api/workflows/run", {"id": wf["id"], "by": _me()})
        lead = wf.get("lead") or _me()
        return _ok({"started": True, "workflow": wf["name"], "responsible_bot": lead,
                    "note": "It runs in the background; Owner sees each step live on the Workflows page. When it ends, "
                            + ("you get its report in this chat: then tell Owner the result. " if lead == _me()
                               else f"{lead} reports the result. ")
                            + "Don't wait or poll; use workflow_status only if Owner asks how it is going."})
    except Exception as exc:  # noqa: BLE001
        return _fail(exc)


def _steps(run: dict, wf: dict | None) -> list[dict]:
    names = {n["id"]: n["kind"] for n in (wf or {}).get("nodes") or []}
    rows = sorted((run.get("steps") or {}).items(), key=lambda kv: kv[1].get("started") or 0)
    return [{"step": nid, "kind": names.get(nid), "state": st.get("state"), **({"bot": st["bot"]} if st.get("bot") else {}),
             **({"error": st["error"]} if st.get("error") else {}), **({"note": st["reason"][:300]} if st.get("reason") else {}),
             **({"result": str(st["output"])[:400]} if st.get("output") and st.get("state") == "done" else {})}
            for nid, st in rows]


def workflow_status(args: dict | None = None, **_: Any) -> str:
    """Runs going now (all workflows), or the latest runs of one workflow with each step's state."""
    try:
        data = _call("/api/workflows")
        flows = {w["id"]: w for w in data.get("workflows") or []}
        wid = str((args or {}).get("id") or "")
        if wid:
            wf = _find(wid)
            runs = (data.get("runs") or {}).get(wf["id"]) or []
            return _ok({"workflow": wf["name"], "runs": [{"run": r["id"], "state": r["state"], "by": r.get("by"),
                                                          "responsible_bot": r.get("lead"), "steps": _steps(r, wf)}
                                                         for r in runs[:3]]})
        live = data.get("live") or []
        return _ok({"running": [{"run": r["id"], "workflow": r["name"], "responsible_bot": r.get("lead"),
                                 "steps": _steps(r, flows.get(r["workflow"]))} for r in live],
                    "interrupted": [{"run": r["id"], "workflow": r["name"]} for runs in (data.get("runs") or {}).values()
                                    for r in runs[:1] if r.get("state") == "interrupted"]})
    except Exception as exc:  # noqa: BLE001
        return _fail(exc)


def workflow_stop(args: dict, **_: Any) -> str:
    try:
        ok = _call("/api/workflows/stop", {"run": str(args.get("run") or "")}).get("ok")
        return _ok({"stopped": bool(ok)} if ok else {"stopped": False, "why": "That run isn't running."})
    except Exception as exc:  # noqa: BLE001
        return _fail(exc)


def workflow_resume(args: dict, **_: Any) -> str:
    try:
        _call("/api/workflows/resume", {"run": str(args.get("run") or "")})
        return _ok({"resumed": True, "note": "It carries on from the steps that had finished."})
    except Exception as exc:  # noqa: BLE001
        return _fail(exc)


def media_make(args: dict, **_: Any) -> str:
    """A picture or clip from any image or video model Owner linked (OpenAI/ChatGPT sign-in, OpenRouter, xAI, fal ...)."""
    try:
        body = {k: args.get(k) for k in ("kind", "prompt", "provider", "model", "aspect", "duration", "sources") if args.get(k)}
        out = _call("/api/workflows/media-make", body, timeout=MEDIA_TIMEOUT)
        return _ok({"path": out.get("path"), "note": "Write this full path on a line of its own in your reply so Owner sees it."})
    except Exception as exc:  # noqa: BLE001
        return _fail(exc)


def workflow_media_models(args: dict | None = None, **_: Any) -> str:
    """The image and video models Hermes can reach right now, so a key Owner adds later is picked up at once."""
    try:
        data = _call("/api/workflows/media-models?fresh=1")
        return _ok({kind: {"ready": [{"provider": p["id"], "name": p["name"], "models": [m["id"] for m in p["models"]][:12]}
                                     for p in rows if p["ready"]],
                           "needs_a_key": [p["id"] for p in rows if not p["ready"]]}
                    for kind, rows in data.items() if isinstance(rows, list)})
    except Exception as exc:  # noqa: BLE001
        return _fail(exc)


def _available() -> bool:
    return (HERE / "hub.json").is_file()


_STEP = {"type": "object", "properties": {
    "id": {"type": "string", "description": "Short id, used by links. Default s1, s2, ..."},
    "kind": {"type": "string", "enum": list(KINDS)},
    "fields": {"type": "object", "additionalProperties": {"type": "string"}}}, "required": ["kind"]}
_LINK = {"type": "object", "properties": {"from": {"type": "string"}, "to": {"type": "string"},
                                          "branch": {"type": "string", "enum": ["yes", "no"]}}, "required": ["from", "to"]}

TOOLS = {
    "workflow_list": (workflow_list, "List Owner's Ghost Bot workflows: id, name, on or paused, last run.", {}, []),
    "workflow_get": (workflow_get, "Read one workflow's steps and links, by id or name.",
                     {"id": {"type": "string"}}, ["id"]),
    "workflow_save": (workflow_save,
                      "Create a Ghost Bot workflow, or replace one's steps when id is given. Use it when Owner asks "
                      "for a workflow or an automation. New workflows start paused; Owner views and turns them on "
                      "in the app's Workflows page. " + STEP_HELP,
                      {"id": {"type": "string", "description": "An existing workflow to change; leave out to create."},
                       "name": {"type": "string"},
                       "responsible_bot": {"type": "string",
                                           "description": "Profile name of the bot that handles this workflow and "
                                                          "reports its result; empty = whoever starts it. Leave out "
                                                          "to keep the current one."},
                       "steps": {"type": "array", "items": _STEP},
                       "links": {"type": "array", "items": _LINK,
                                 "description": "Arrows between step ids. Leave out to chain the steps in order."}},
                      ["name", "steps"]),
    "workflow_media_models": (workflow_media_models,
                              "Which image and video models are ready to use in workflow image and video steps, and "
                              "which still need a key. Check it before adding an image or video step, and use a ready "
                              "provider id (and optionally one of its models) in the step's fields.", {}, []),
    "workflow_run": (workflow_run, "Run a workflow now, by id or name, whether it is on or paused. When the "
                     "workflow has no responsible bot of its own, you lead this run and get its result.",
                     {"id": {"type": "string"}}, ["id"]),
    "workflow_status": (workflow_status, "What workflows are running now and which step each is on, or (with id) the "
                        "latest runs of one workflow step by step. Use it when Owner asks how a workflow is going.",
                        {"id": {"type": "string", "description": "A workflow's id or name; leave out for all running."}}, []),
    "workflow_stop": (workflow_stop, "Stop a running workflow run (run id from workflow_status).",
                      {"run": {"type": "string"}}, ["run"]),
    "workflow_resume": (workflow_resume, "Carry on a run the hub's restart interrupted (run id from workflow_status).",
                        {"run": {"type": "string"}}, ["run"]),
    "media_make": (media_make,
                   "Make one picture or a short video with any image or video model Owner linked (his sign-ins and API "
                   "keys), not only your own default. Check workflow_media_models first for the ready providers. "
                   "Returns the saved file's path. Takes up to a few minutes for video.",
                   {"kind": {"type": "string", "enum": ["image", "video"]}, "prompt": {"type": "string"},
                    "provider": {"type": "string", "description": "A ready provider id from workflow_media_models."},
                    "model": {"type": "string"}, "aspect": {"type": "string", "description": "1:1, 16:9 or 9:16"},
                    "duration": {"type": "string", "description": "Video seconds"},
                    "sources": {"type": "array", "items": {"type": "string"},
                                "description": "Pictures (full paths or links) to start from."}},
                   ["kind", "prompt"]),
}


def register(ctx) -> None:
    for name, (handler, description, properties, required) in TOOLS.items():
        params: dict[str, Any] = {"type": "object", "properties": properties}
        if required:
            params["required"] = required
        ctx.register_tool(name=name, toolset="ghost_workflows", handler=handler, description=description,
                          schema={"name": name, "description": description, "parameters": params},
                          emoji="\U0001f501", check_fn=_available)
