"""The Claude/Codex bridge: keys, the task envelope, the briefing and the MCP handshake.
Run: python -m pytest tests/test_agent_bridge.py (from hub/, with GROOVE_STATE_DIR pointing at a scratch folder)."""
import asyncio
import json
import os
import sqlite3
import tempfile

os.environ.setdefault("GROOVE_STATE_DIR", tempfile.mkdtemp(prefix="groove-agents-"))

from groove_hub import agent_bridge as ab  # noqa: E402


def test_keys_are_per_agent_and_can_be_removed():
    key = ab.make_key("codex")
    assert key.startswith("gba_") and ab.agent_for_key(key) == "codex"
    assert ab.agent_for_key("gba_wrong") is None and ab.agent_for_key("") is None
    assert ab.drop_key("codex") and ab.agent_for_key(key) is None


def test_bad_agent_names_are_refused():
    for name in ("", "Claude Code", "../x", "a"):
        try:
            ab.make_key(name)
        except ValueError:
            continue
        raise AssertionError(name)


def test_the_task_reads_like_a_teammate_message():
    text = ab._envelope("claude", "Make a logo", [])
    assert text.startswith("Message from \N{ROBOT FACE} Claude (@claude): Make a logo")
    assert "Don't use message_agent" in text
    # The apps (notify.RELAY_IN and the chat parser) recognise it as a relayed message.
    import re
    assert re.match(r"^Message from\s+(?:\S+\s+)?[^\n(]+?\s*\(@[\w.-]+\):", text, re.S)


def test_the_briefing_names_each_bot_and_the_owner_rule():
    team = [{"bot": "Lumen", "target": "lumen", "role": "Lights", "group": "Home", "model": "x/y", "thinking": "",
             "job": "Own the lights.", "toolsets": [], "toolServers": ["lights"], "skills": 2}]
    text = ab.briefing(team, "Sam")
    assert "One job, one owner" in text and "### Lumen (target: `lumen`)" in text and "> Own the lights." in text
    assert "Sam's own bot team" in text


def test_mcp_handshake_and_tool_list():
    team = ab.Team(lambda: asyncio.sleep(0, []), lambda: "")
    init = asyncio.run(ab.handle({"jsonrpc": "2.0", "id": 1, "method": "initialize",
                                  "params": {"protocolVersion": "2025-06-18"}}, "claude", team, True))
    assert init["result"]["protocolVersion"] == "2025-06-18"
    tools = asyncio.run(ab.handle({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}, "claude", team, True))
    assert {t["name"] for t in tools["result"]["tools"]} == {"get_briefing", "list_bots", "send_task", "get_results", "get_file"}
    assert asyncio.run(ab.handle({"jsonrpc": "2.0", "method": "notifications/initialized"}, "claude", team, True)) is None


def test_a_path_only_works_for_an_agent_on_this_pc():
    try:
        ab._store_files("t1", [{"path": __file__}], local=False)
    except ValueError as exc:
        assert "same PC" in str(exc)
    else:
        raise AssertionError("remote path accepted")
    saved = ab._store_files("t2", [{"name": "../../x.txt", "content_base64": "aGk="}], local=False)
    assert saved[0].name == "x.txt" and saved[0].read_bytes() == b"hi" and saved[0].parent.name == "t2"


def _transcript(folder, rows):
    """A bot's state.db with just what the bridge reads."""
    folder.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(folder / "state.db")
    db.executescript("CREATE TABLE sessions (id TEXT, parent_session_id TEXT);"
                     "CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, tool_name TEXT,"
                     " tool_calls TEXT, finish_reason TEXT, platform_message_id TEXT);")
    db.execute("INSERT INTO sessions VALUES ('a', NULL), ('b', 'a')")  # 'b' continues a summarized chat
    for session, role, content, tool, finish, platform in rows:
        db.execute("INSERT INTO messages (session_id, role, content, tool_name, finish_reason, platform_message_id) "
                   "VALUES (?,?,?,?,?,?)", (session, role, content, tool, finish, platform))
    db.commit()
    db.close()


ACK = json.dumps({"status": "queued", "to": "@iris", "process_id": "proc_abc123", "reply_delivery": "notification"})
ASKED = [("a", "user", "Message from Claude (@claude): roster?", None, None, "bot:d1"),
         ("a", "assistant", "", None, "tool_calls", None),
         ("a", "tool", ACK, "message_agent", None, None),
         ("a", "assistant", "@iris is checking.", None, "stop", None),
         ("a", "user", "an unrelated question from the owner", None, None, None),
         ("a", "assistant", "an unrelated answer", None, "stop", None)]
WOKE = [("b", "user", "[IMPORTANT: Background process proc_abc123 completed normally (exit code 0).\nCommand: x\nOutput:\n"
         + json.dumps({"outcome": "@iris answered.", "reply": "12 December is free."}) + "\n]", None, None, None)]


def _handed_task(monkeypatch, tmp_path, rows, **task):
    _transcript(tmp_path / "coordinator", rows)
    monkeypatch.setattr(ab, "profile_home", lambda profile: tmp_path / profile)
    monkeypatch.setattr(ab, "_receipt", lambda profile, delivery: {"status": "settled", "reply": "@iris is checking."})
    return {"id": "t", "agent": "claude", "target": "coordinator", "bot": "Coordinator", "delivery": "d1", "status": "queued", **task}


def test_a_hand_off_keeps_the_task_open(monkeypatch, tmp_path):
    task = ab.refresh(_handed_task(monkeypatch, tmp_path, ASKED))
    assert task["status"] == "handed_off" and task["handed_to"] == ["@iris"] and not ab._view(task)["done"]
    assert task["reply"] == "@iris is checking."
    # The report turn is still running: stay open.
    task = ab.refresh(_handed_task(monkeypatch, tmp_path / "2", ASKED + WOKE + [("b", "assistant", "Let me read it.", None, "tool_calls", None)]))
    assert task["status"] == "handed_off"


def test_the_teammates_answer_comes_back_to_the_agent(monkeypatch, tmp_path):
    rows = ASKED + WOKE + [("b", "assistant", "Iris checked: free on 12 December.", None, "stop", None)]
    task = ab.refresh(_handed_task(monkeypatch, tmp_path, rows))
    view = ab._view(task)
    assert view["done"] and view["reply"] == "Iris checked: free on 12 December." and view["first_reply"] == "@iris is checking."
    assert view["teammate_replies"] == [{"to": "@iris", "reply": "12 December is free."}]


def test_an_answer_that_never_comes_closes_the_task(monkeypatch, tmp_path):
    import time
    task = ab.refresh(_handed_task(monkeypatch, tmp_path, ASKED, answered=time.time() - ab.HANDOFF_WAIT - 1))
    assert task["status"] == "settled" and "had not come back" in task["reply"]


def test_a_task_the_bot_did_itself_closes_at_once(monkeypatch, tmp_path):
    rows = [ASKED[0], ("a", "assistant", "Done.", None, "stop", None)]
    task = ab.refresh(_handed_task(monkeypatch, tmp_path, rows))
    assert task["status"] == "settled" and "handed_to" not in task


def test_a_long_wait_is_streamed_with_progress():
    call = {"jsonrpc": "2.0", "id": 7, "method": "tools/call",
            "params": {"name": "get_results", "arguments": {"wait_seconds": 3600}, "_meta": {"progressToken": "p1"}}}
    accept = "application/json, text/event-stream"
    assert ab.long_wait(call, accept) and not ab.long_wait(call, "application/json")
    assert not ab.long_wait({**call, "params": {"name": "get_results", "arguments": {"wait_seconds": 60}}}, accept)

    async def slow(*_args):
        await asyncio.sleep(0.25)
        return {"jsonrpc": "2.0", "id": 7, "result": {}}

    async def collect():
        real, ab.handle = ab.handle, slow
        try:
            return [chunk async for chunk in ab.stream(call, "claude", None, True, every=0.1)]
        finally:
            ab.handle = real

    chunks = asyncio.run(collect())
    assert len(chunks) >= 2 and '"progressToken": "p1"' in chunks[0] and '"id": 7' in chunks[-1]
