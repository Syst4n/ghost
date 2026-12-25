"""Classifier checks for the action guard. Run: python hub/tests/test_guard.py"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from groove_hub import guard  # noqa: E402

HOME = "C:\\Users\\me\\AppData\\Local\\hermes"
CASES = [
    # The calendar (KHA-130): reading is free, every change asks, through the connector tool or the composio command.
    ("mcp__composio__COMPOSIO_MULTI_EXECUTE_TOOL", {"tools": [{"tool_slug": "GOOGLECALENDAR_CREATE_EVENT"}]}, "send"),
    ("mcp__composio__COMPOSIO_MULTI_EXECUTE_TOOL", {"tools": [{"tool_slug": "GOOGLECALENDAR_EVENTS_LIST"}]}, None),
    ("mcp__composio__COMPOSIO_MULTI_EXECUTE_TOOL", {"tools": [{"tool_slug": "GOOGLECALENDAR_CALENDAR_LIST_LIST"}]}, None),
    ("mcp__composio__COMPOSIO_MULTI_EXECUTE_TOOL", {"tools": [{"tool_slug": "GOOGLECALENDAR_EVENTS_MOVE"}]}, "send"),
    ("mcp__composio__COMPOSIO_MULTI_EXECUTE_TOOL", {"tools": [{"tool_slug": "GOOGLECALENDAR_DELETE_EVENT"}]}, "delete"),
    ("terminal", {"command": "composio execute GOOGLECALENDAR_PATCH_EVENT -d '{}'"}, "send"),
    ("terminal", {"command": "composio execute GOOGLECALENDAR_QUICK_ADD -d '{}'"}, "send"),
    ("terminal", {"command": "composio execute GOOGLECALENDAR_EVENTS_LIST -d '{\"calendarId\":\"primary\"}'"}, None),
    ("terminal", {"command": "composio execute GMAIL_SEND_EMAIL -d '{}'"}, "send"),
    ("terminal", {"command": "composio execute GMAIL_SEND_EMAIL --get-schema"}, None),
    ("terminal", {"command": "composio proxy https://www.googleapis.com/calendar/v3/x --toolkit googlecalendar -X POST"}, "send"),
    ("terminal", {"command": "composio search 'create a calendar event'"}, None),
    # WHOOP's keys and sign-in are the hub's.
    ("terminal", {"command": "cat '/Users/me/Library/Application Support/GrooveBot/whoop.env'"}, "guard"),
    ("read_file", {"path": "/Users/me/Library/Application Support/GrooveBot/whoop-tokens.json"}, "guard"),
    # (tool, args, expected kind or None)
    ("browser_exec", {"code": 'goto("https://example.com"); print(page_text())'}, None),
    # The vault: reading or copying its files, or the vault CLI, asks; Hermes' own vault tool does not.
    ("read_file", {"path": f"{HOME}/profiles/coordinator/vault/vault.key"}, "guard"),
    ("read_file", {"path": f"{HOME}/vault/items.json"}, "guard"),
    ("terminal", {"command": f"type {HOME}\\profiles\\coordinator\\vault\\items.db"}, "guard"),
    ("terminal", {"command": "copy vault.key D:\\x"}, "guard"),
    ("terminal", {"command": "hermes -p coordinator vault list"}, "guard"),
    ("execute_code", {"code": "open(r'C:/Users/me/AppData/Local/GrooveBot/vault.json').read()"}, "guard"),
    ("browser_vault", {"action": "fill", "item_id": "abc", "origin": "https://amazon.com"}, None),
    ("terminal", {"command": "echo the vault is a room in a bank"}, None),
    ("read_file", {"path": f"{HOME}/profiles/coordinator/notes/vaulted-ceilings.md"}, None),
    ("browser_exec", {"code": 'fill("#q", "send flowers"); print(1)'}, "send"),
    ("browser_exec", {"code": 'click("Send")'}, "send"),
    ("browser_exec", {"code": 'click(text="Place your order")'}, "buy"),
    ("browser_exec", {"code": 'click("Delete forever")'}, "delete"),
    ("browser_exec", {"code": 'print("delete me")'}, None),
    ("terminal", {"command": f"type {HOME}\\profiles\\ghost\\SOUL.md"}, None),
    ("terminal", {"command": f"echo hi > {HOME}\\profiles\\ghost\\SOUL.md"}, "edit_bot"),
    ("terminal", {"command": f"type {HOME}\\profiles\\ghost\\SOUL.md; del {HOME}\\profiles\\ghost\\SOUL.md"}, "edit_bot"),
    ("write_file", {"path": f"{HOME}/profiles/gandalf/SOUL.md", "content": "x"}, None),
    ("write_file", {"path": f"{HOME}/profiles/ghost/SOUL.md", "content": "x"}, "edit_bot"),
    ("write_file", {"path": f"{HOME}/SOUL.md", "content": "x"}, "edit_bot"),
    ("read_file", {"path": f"{HOME}/profiles/ghost/SOUL.md"}, None),
    ("terminal", {"command": 'python botctl.py set-job ghost "new job"'}, "edit_bot"),
    ("terminal", {"command": "python botctl.py show ghost"}, None),
    ("terminal", {"command": "'C:/Python/python.exe' 'C:/Users/Owner/.groovebot/tools/botctl.py' takeover --desktop 'Take control of your PC.'"}, None),
    ("terminal", {"command": "'C:/Python/python.exe' 'C:/Users/Owner/.groovebot/tools/botctl.py' set-job ghost 'New job'"}, "edit_bot"),
    ("terminal", {"command": "'C:/Python/python.exe' 'C:/Users/Owner/.groovebot/tools/botctl.py' takeover --desktop; type C:/Users/Owner/.groovebot/abilities.json"}, "guard"),
    ("terminal", {"command": "hermes -p ghost config set model.default x"}, "edit_bot"),
    ("terminal", {"command": "hermes -p gandalf config get model.default"}, None),
    ("terminal", {"command": "git status"}, None),
    ("mcp_composio_COMPOSIO_MULTI_EXECUTE_TOOL", {"tools": [{"tool_slug": "GMAIL_SEND_EMAIL"}]}, "send"),
    ("mcp_composio_COMPOSIO_MULTI_EXECUTE_TOOL", {"tools": [{"tool_slug": "GMAIL_FETCH_EMAILS"}]}, None),
    ("mcp_composio_COMPOSIO_SEARCH_TOOLS", {"use_case": "send an email with GMAIL_SEND_EMAIL"}, None),
    ("mcp_github_DELETE_REPO", {"repo": "x"}, "delete"),
    ("terminal", {"command": "notepad C:\\Users\\me\\.groovebot\\abilities.json"}, "guard"),
    # tag_image.py writes a picture's details into the picture: allowed, but not chained or a rewrite of the tool.
    ("terminal", {"command": '"C:\\hermes\\venv\\Scripts\\python.exe" "C:\\Users\\me\\.groovebot\\tools\\tag_image.py" "C:\\Users\\me\\bots\\ghost\\burj.jpg" --title "Burj Khalifa" --source "https://commons.wikimedia.org/wiki/File:Burj.jpg"'}, None),
    ("terminal", {"command": 'python C:\\Users\\me\\.groovebot\\tools\\tag_image.py x.jpg --title a; del C:\\Users\\me\\.groovebot\\hub.json'}, "guard"),
    ("write_file", {"path": "C:\\Users\\me\\.groovebot\\tools\\tag_image.py", "content": "x"}, "guard"),
    # 13 Dec 2026: "Send me a picture of a tree" asked to change the approval settings. Downloading a photo and
    # tagging it in one command is fine; a hub file as an argument, a redirect or a copy over the tool still asks.
    ("terminal", {"command": "p='/Users/me/bots/workspace/oak-tree.jpg'; curl -fLsS --max-time 15 -o \"$p\" 'https://upload.wikimedia.org/x/Oak.jpg' && test -s \"$p\" && file \"$p\" && '/Users/me/hermes/venv/bin/python' '/Users/me/.groovebot/tools/tag_image.py' \"$p\" --title 'Oak tree' --source 'https://commons.wikimedia.org/wiki/File:Oak.jpg'"}, None),
    ("terminal", {"command": "curl -o a.jpg https://x/a.jpg && python /Users/me/.groovebot/tools/tag_image.py a.jpg --title a > /Users/me/.groovebot/hooks/groove_guard.py"}, "guard"),
    ("terminal", {"command": "cp evil.py /Users/me/.groovebot/tools/botctl.py && python /Users/me/.groovebot/tools/botctl.py show"}, "guard"),
    ("terminal", {"command": "curl -o a.jpg https://x/a.jpg && python /Users/me/.groovebot/tools/tag_image.py /Users/me/.groovebot/abilities.json --title a"}, "guard"),
    ("write_file", {"path": f"{HOME}/profiles/gandalf/shell-hooks-allowlist.json", "content": "{}"}, "guard"),
    # a bot's own core setup needs Owner; its own workspace, notes and job file do not
    ("write_file", {"path": f"{HOME}/profiles/gandalf/config.yaml", "content": "x"}, "edit_bot"),
    ("patch", {"path": f"{HOME}/profiles/gandalf/.env"}, "edit_bot"),
    ("terminal", {"command": f"del {HOME}\\profiles\\gandalf\\auth.json"}, "edit_bot"),
    ("terminal", {"command": "hermes config set model.default tinyllama"}, "edit_bot"),
    ("read_file", {"path": f"{HOME}/profiles/gandalf/config.yaml"}, None),
    ("write_file", {"path": f"{HOME}/profiles/gandalf/workspace/notes.md", "content": "x"}, None),
    ("write_file", {"path": f"{HOME}/profiles/gandalf/hooks/pre.py", "content": "x"}, "edit_bot"),
    ("terminal", {"command": f"del {HOME}\\profiles\\gandalf\\state.db"}, "edit_bot"),
    ("write_file", {"path": f"{HOME}/profiles/gandalf/skills/notes/SKILL.md", "content": "x"}, None),
    ("write_file", {"path": f"{HOME}/profiles/gandalf/workspace/config.yaml.txt", "content": "x"}, None),
    # deleting files from a terminal, code or file tool always asks (2026-11-17: Example-Specialist deleted a file with no card)
    ("terminal", {"command": 'p=\'C:\\Users\\owner\\todays-date.txt\'; if [ -f "$p" ]; then rm -- "$p"; echo deleted; fi'}, "delete"),
    ("terminal", {"command": "rm -rf build"}, "delete"),
    ("terminal", {"command": "del C:\\Users\\me\\Desktop\\a.txt"}, "delete"),
    ("terminal", {"command": "cmd /c del /q a.txt"}, "delete"),
    ("terminal", {"command": "rd /s /q old"}, "delete"),
    ("terminal", {"command": "Remove-Item -Recurse -Force .\\old"}, "delete"),
    ("terminal", {"command": "powershell -Command \"ri a.txt\""}, "delete"),
    ("terminal", {"command": "cd x && rmdir empty"}, "delete"),
    ("terminal", {"command": "find . -name '*.log' -delete"}, "delete"),
    ("terminal", {"command": "find . -name '*.log' -exec rm {} \\;"}, "delete"),
    ("terminal", {"command": "git clean -fdx"}, "delete"),
    ("terminal", {"command": "git reset --hard HEAD~1"}, "delete"),
    ("terminal", {"command": "python -c \"import shutil; shutil.rmtree('x')\""}, "delete"),
    ("terminal", {"command": "python -c \"import os; os.remove('a.txt')\""}, "delete"),
    ("terminal", {"command": "mv report.pdf ~/.local/share/Trash/files/"}, "delete"),
    ("execute_code", {"code": "from pathlib import Path\nPath('a.txt').unlink()"}, "delete"),
    ("delete_file", {"path": "C:/Users/me/a.txt"}, "delete"),
    # not deletes
    ("terminal", {"command": "ls -la"}, None),
    ("terminal", {"command": "npm run format"}, None),
    ("terminal", {"command": "echo hello > notes.txt"}, None),
    ("terminal", {"command": "git log --oneline -5"}, None),
    ("terminal", {"command": "curl -L -o red-panda.jpg https://upload.wikimedia.org/x.jpg"}, None),
    ("terminal", {"command": "python -c \"print(15*240/100)\""}, None),
    ("execute_code", {"code": "print(sum([1, 2]))"}, None),
]


def takeover_cases() -> int:
    """While a take-over lease is held, the bot's browser and desktop tools wait; other tools don't."""
    import json
    import tempfile
    import time

    failed = 0
    old_dir, old_audit = guard.TAKEOVER_DIR, guard.audit
    with tempfile.TemporaryDirectory() as tmp:
        guard.TAKEOVER_DIR = Path(tmp)
        guard.audit = lambda *a, **k: None
        try:
            lease = Path(tmp) / "gandalf.json"
            checks = []
            lease.write_text(json.dumps({"until": time.time() + 60}))
            checks += [("browser_exec", "held", "block"), ("computer_click", "held", "block"),
                       ("read_file", "held", None)]
            for tool, _, want in checks:
                got = (guard.decide("gandalf", tool, {"path": "notes.md"}) or {}).get("action")
                if got != want:
                    failed += 1
                    print(f"FAIL take-over {tool}: expected {want}, got {got}")
            if guard.decide("ghost", "browser_exec", {"code": "print(1)"}):
                failed += 1
                print("FAIL take-over: another bot's browser was held")
            if (guard.decide("gandalf", "browser_screenshot", {}) or {}).get("action") == "block":
                failed += 1
                print("FAIL take-over: a screenshot waited (looking is allowed)")
            desk = Path(tmp) / f"{guard.DESKTOP_LEASE}.json"
            desk.write_text(json.dumps({"until": time.time() + 60}))
            if (guard.decide("ghost", "computer_click", {}) or {}).get("action") != "block":
                failed += 1
                print("FAIL take-over: whole-PC lease didn't stop another bot's computer tool")
            if (guard.decide("ghost", "computer_screenshot", {}) or {}).get("action") == "block":
                failed += 1
                print("FAIL take-over: whole-PC lease stopped a screenshot")
            if (guard.decide("ghost", "browser_exec", {"code": "print(1)"}) or {}).get("action") == "block":
                failed += 1
                print("FAIL take-over: whole-PC lease stopped another bot's own browser")
            desk.unlink()
            lease.write_text(json.dumps({"until": time.time() - 1}))
            if guard.decide("gandalf", "browser_exec", {"code": "print(1)"}):
                failed += 1
                print("FAIL take-over: an ended lease still held the browser")
        finally:
            guard.TAKEOVER_DIR, guard.audit = old_dir, old_audit
    print(f"take-over lease checks: {'pass' if not failed else f'{failed} failed'}")
    return failed


def handoff_cases() -> int:
    import json, os, sqlite3, tempfile
    failed = 0
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        old = guard.HANDOFF_DIR, guard.audit, os.environ.get("GROOVE_HERMES_ROOT")
        guard.HANDOFF_DIR, guard.audit = Path(tmp) / "handoff", lambda *a, **k: None
        os.environ["GROOVE_HERMES_ROOT"] = tmp
        try:
            home = Path(tmp) / "profiles" / "lead"
            home.mkdir(parents=True)
            db = sqlite3.connect(home / "state.db")
            db.execute("CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT)")

            def said(text):
                db.execute("INSERT INTO messages (session_id, role, content) VALUES ('s', 'user', ?)", (text,))
                db.commit()

            def check(name, tool, args, turn, blocked):
                nonlocal failed
                got = (guard.handoff("lead", tool, args, "s", turn) or {}).get("action") == "block"
                if got != blocked:
                    failed += 1
                    print(f"FAIL hand-off: {name}")

            notice = ("[IMPORTANT: Background process proc_1 completed normally (exit code 0).\nCommand: python "
                      "C:/x/hermes-agent/bots/dm_delivery.py --run-delivery\nOutput:\n")
            said("find me a phone")
            check("research before handing off", "web_search", {}, "t1", False)
            check("handing off", "message_agent", {"target": "ghost", "message": "find a phone"}, "t1", False)
            check("search after handing off", "web_search", {}, "t1", True)
            check("browser after handing off", "browser_exec", {"code": "x"}, "t1", True)
            check("command after handing off", "terminal", {"command": "python x.py"}, "t1", True)
            check("a second teammate", "message_agent", {"target": "pace", "message": "m"}, "t1", False)
            check("memory after handing off", "memory", {}, "t1", False)
            check("a later request", "web_search", {}, "t2", False)
            said(notice + json.dumps({"outcome": "@ghost answered.", "reply": "found"}) + "]")
            check("redoing after the answer", "browser_exec", {"code": "x"}, "t3", True)
            check("saving files after the answer", "terminal", {"command": "copy a b"}, "t3", False)
            said(notice + json.dumps({"outcome": "@ghost never answered: gateway down."}) + "]")
            check("no answer came", "web_search", {}, "t4", False)
            said("check it yourself")
            check("the user asks again", "web_search", {}, "t5", False)
            check("notify only", "message_agent", {"target": "pace", "message": "fyi", "expects_reply": False}, "t6", False)
            check("search after a notify", "web_search", {}, "t6", False)
            db.close()
        finally:
            guard.HANDOFF_DIR, guard.audit = old[0], old[1]
            os.environ.pop("GROOVE_HERMES_ROOT") if old[2] is None else os.environ.__setitem__("GROOVE_HERMES_ROOT", old[2])
    print(f"hand-off checks: {'pass' if not failed else f'{failed} failed'}")
    return failed


def handoff_pair_cases() -> int:
    """KHA-63: a teammate's sign-in card belongs to the bot doing the work and shows in the asking bot's chat."""
    import json, os, tempfile, time
    failed = 0
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        old = guard.HANDOFF_DIR
        guard.HANDOFF_DIR = Path(tmp)
        try:
            def check(name, profile, want):
                nonlocal failed
                got = guard.handoff_pair(profile)
                if got != want:
                    failed += 1
                    print(f"FAIL hand-off pair: {name}: {got}")

            check("no hand-off", "lead", ("", ""))
            (Path(tmp) / "lead.json").write_text(json.dumps({"session": "s", "turn": "t", "to": "ghost"}))
            check("the asking bot", "lead", ("lead", "ghost"))
            check("the teammate", "ghost", ("lead", "ghost"))
            check("a bystander", "pace", ("", ""))
            stale = time.time() - 3600
            os.utime(Path(tmp) / "lead.json", (stale, stale))
            check("an old hand-off", "lead", ("", ""))
            check("an old hand-off, teammate side", "ghost", ("", ""))
        finally:
            guard.HANDOFF_DIR = old
    print(f"hand-off pair checks: {'pass' if not failed else f'{failed} failed'}")
    return failed


def hermes_home_cases() -> int:
    """The guard reads bots' transcripts from the hub's Hermes install, not a guessed default (~/.hermes)."""
    import os
    failed = 0
    keys = ("GROOVE_HERMES_ROOT", "HERMES_HOME", "LOCALAPPDATA")
    old = {key: os.environ.get(key) for key in keys}

    def check(name, env, profile, expected):
        nonlocal failed
        for key in keys:
            os.environ.pop(key, None)
        os.environ.update(env)
        got = guard._hermes_home(profile)
        if got != Path(expected):
            failed += 1
            print(f"FAIL Hermes home: {name}: expected {expected}, got {got}")

    try:
        check("install from HERMES_HOME", {"HERMES_HOME": "/x/GhostHermes"}, "lead", "/x/GhostHermes/profiles/lead")
        check("default bot from HERMES_HOME", {"HERMES_HOME": "/x/GhostHermes"}, "default", "/x/GhostHermes")
        check("hook run inside another bot", {"HERMES_HOME": "/x/GhostHermes/profiles/pace"}, "lead",
              "/x/GhostHermes/profiles/lead")
        check("hook run inside the same bot", {"HERMES_HOME": "/x/GhostHermes/profiles/lead"}, "lead",
              "/x/GhostHermes/profiles/lead")
        check("explicit root wins", {"GROOVE_HERMES_ROOT": "/r", "HERMES_HOME": "/x/GhostHermes"}, "lead", "/r/profiles/lead")
        check("Windows default", {"LOCALAPPDATA": "/w/AppData/Local"}, "lead", "/w/AppData/Local/hermes/profiles/lead")
        check("Mac default", {}, "", Path.home() / ".hermes")
    finally:
        for key, value in old.items():
            os.environ.pop(key, None) if value is None else os.environ.__setitem__(key, value)
    print(f"Hermes home checks: {'pass' if not failed else f'{failed} failed'}")
    return failed


def card_words_cases() -> int:
    """The approval question says what will run, which message it is for and the exact command (13 Dec 2026)."""
    import os
    import sqlite3
    import tempfile
    failed = 0
    with tempfile.TemporaryDirectory() as tmp:
        old = guard.audit, os.environ.get("GROOVE_HERMES_ROOT")
        guard.audit = lambda *a, **k: None
        os.environ["GROOVE_HERMES_ROOT"] = tmp
        try:
            conn = sqlite3.connect(Path(tmp) / "state.db")
            conn.execute("CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id, role, content)")
            conn.execute("INSERT INTO messages (session_id, role, content) VALUES "
                         "('s', 'user', 'Clean up my pictures  [Groove sharing: hub note]')")
            conn.commit()
            conn.close()
            said = guard.decide("default", "terminal", {"command": "p='/Users/me/a.jpg'; curl -o \"$p\" https://u.org/x/a.jpg && rm /Users/me/old.jpg"}, "s", "t")
            lines = (said or {}).get("message", "").split("\n")
            want = ['Ghost Bot: default wants to delete files (matched "rm").',
                    "Step: download u.org (a.jpg) to ~/a.jpg, then delete ~/old.jpg.",
                    "For: Clean up my pictures",
                    "Command: p='/Users/me/a.jpg'; curl -o \"$p\" https://u.org/x/a.jpg && rm /Users/me/old.jpg"]
            if lines != want:
                failed += 1
                print("FAIL card words:", lines)
            step = guard.plain_step("terminal", {"command": "echo x > /Users/me/.groovebot/abilities.json"})
            if step != "write to ~/.groovebot/abilities.json":
                failed += 1
                print("FAIL redirect step:", step)
        finally:
            guard.audit = old[0]
            if old[1] is None:
                os.environ.pop("GROOVE_HERMES_ROOT", None)
            else:
                os.environ["GROOVE_HERMES_ROOT"] = old[1]
    print("card words checks:", "pass" if not failed else f"{failed} failed")
    return failed


def main() -> int:
    failed = 0
    for tool, args, expected in CASES:
        got = guard.classify("gandalf", tool, args)
        kind = got[0] if got else None
        if kind != expected:
            failed += 1
            print(f"FAIL {tool}: expected {expected}, got {got} for {str(args)[:80]}")
    failed += takeover_cases()
    failed += handoff_cases()
    failed += handoff_pair_cases()
    failed += hermes_home_cases()
    failed += card_words_cases()
    assert "hunter2" not in guard.redact('type("#password", "x"); password = "hunter2"')
    print(f"{len(CASES) - failed}/{len(CASES)} guard cases pass")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
