"""botctl: the one supported way for a bot to read or change a teammate's profile, and to add to the
facts about Owner that every bot shares.

A bot runs this in its terminal. It talks to the Ghost Bot hub on loopback. Profile changes are
submitted as requests for the owner to review in the Ghost Bot app, or applied at once when the owner set this
bot's "Edit other bots" ability to Allow.

    botctl.py list
    botctl.py show <bot>
    botctl.py set-job <bot> "<what the bot is for>"
    botctl.py set-role <bot> "<short role>"
    botctl.py set-model <bot> <provider> <model>
    botctl.py set-name <bot> "<display name>"
    botctl.py set-permission <bot> acting ask|allow|block     (sending, posting, deleting; Owner confirms with one tap)
    botctl.py set-permission <bot> computer ask|risky|allow   (commands and computer steps)
    botctl.py create "<name>" "<short role>" "<what the bot is for: its full persona and jobs>"
    botctl.py facts
    botctl.py remember "<one short fact about Owner>"
    botctl.py forget "<words from that fact>"
    botctl.py signin <connector> "<why, in a few words>"
    botctl.py takeover "<what Owner should do in your browser>"
    botctl.py takeover --site <https://site> "<what the owner should do>"
    botctl.py takeover --desktop "<why Owner asked for PC control>"
    botctl.py pay --site <https://checkout page> [--card "<card label>"] "<what you are paying for, and the total>"
                                   (under Owner's automatic limit: allowed at once; above it Owner gets an Allow card)
    botctl.py fill-card --site <https://checkout page> [--address "<saved address label>"]
                                   (after pay is allowed: types the card and billing address into the open page)
    botctl.py login --site <https://sign-in page> "<why you need to sign in>"
                                   (types a saved login, or Owner gets a card to type his; you never see it)
    botctl.py code --site <https://site> "<where the code was sent>"
                                   (a page wants a texted or emailed code: Owner types it in a card, it goes into the page)
    botctl.py fill-address --site <https://site> [--address "<saved address label>"]
                                   (types Owner's saved address into the address form on the open page)
    botctl.py ask-login --site <https://site> "<why you need it>"
                                   (no login saved for that site: Owner gets an Add to your Vault card and types it there)
    botctl.py ask-card [--site <https://checkout page>] "<why you need it>"
                                   (no card saved: Owner gets an Add to your Vault card for a payment card)
    botctl.py snapshot             (a picture of your browser into the chat; nothing to control)
    botctl.py snapshot --desktop   (a picture of the whole PC screen)
    botctl.py lyrics ["<artist> - <song>"]   (no song: what is playing on the PC now)

Stdlib only. The hub copies this file next to its state so the path survives repo moves.
"""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

SHARED_DIR = Path(os.environ.get("GROOVE_SHARED_DIR") or Path.home() / ".groovebot")
USAGE = __doc__.split("\n\n")[2]


def actor() -> str:
    home = Path(os.environ.get("HERMES_HOME") or "")
    return home.name if home.parent.name == "profiles" else "default"


def main(argv: list[str]) -> int:
    if not argv or argv[0] in ("-h", "--help", "help"):
        print(USAGE)
        return 0
    command, rest = argv[0], argv[1:]
    # The session names the chat this runs in, so a card's answer comes back to it (KHA-147).
    body: dict = {"actor": actor(), "command": command, "session": os.environ.get("HERMES_SESSION_ID") or ""}
    if command in ("list", "facts") and not rest:
        pass
    elif command == "lyrics":
        body["value"] = " ".join(rest)
    elif command in ("remember", "forget") and rest:
        body["value"] = " ".join(rest)
    elif command == "takeover" and rest:
        if rest[0] == "--desktop":
            body["mode"] = "desktop"
            rest = rest[1:]
        elif rest[0] == "--site":
            if len(rest) < 3:
                print(USAGE)
                return 2
            body["url"], rest = rest[1], rest[2:]
        body["value"] = " ".join(rest)
    elif command == "pay" and len(rest) >= 3 and rest[0] == "--site":
        body["url"], rest = rest[1], rest[2:]
        if len(rest) >= 3 and rest[0] == "--card":
            body["target"], rest = rest[1], rest[2:]
        if not rest:
            print(USAGE)
            return 2
        body["value"] = " ".join(rest)
    elif command == "fill-card" and len(rest) in (2, 4) and rest[0] == "--site" and (len(rest) == 2 or rest[2] == "--address"):
        body["url"] = rest[1]
        if len(rest) == 4:
            body["target"] = rest[3]
    elif command == "fill-address" and len(rest) in (2, 4) and rest[0] == "--site" and (len(rest) == 2 or rest[2] == "--address"):
        body["url"] = rest[1]
        if len(rest) == 4:
            body["target"] = rest[3]
    elif command in ("login", "code", "ask-login") and len(rest) >= 2 and rest[0] == "--site":
        body["url"], body["value"] = rest[1], " ".join(rest[2:])
    elif command == "ask-card" and rest:
        if rest[0] == "--site":
            if len(rest) < 2:
                print(USAGE)
                return 2
            body["url"], rest = rest[1], rest[2:]
        body["value"] = " ".join(rest)
    elif command == "snapshot":
        if rest and rest[0] == "--desktop":
            body["mode"] = "desktop"
    elif command == "signin" and rest:
        body.update(target=rest[0], value=" ".join(rest[1:]))
    elif command == "show" and len(rest) == 1:
        body["target"] = rest[0]
    elif command == "create" and len(rest) >= 3:
        body.update(target=rest[0], role=rest[1], value=" ".join(rest[2:]))
    elif command in ("set-job", "set-role", "set-name") and len(rest) >= 2:
        body.update(target=rest[0], value=" ".join(rest[1:]))
    elif command == "set-permission" and len(rest) == 3:
        body.update(target=rest[0], role=rest[1], value=rest[2])
    elif command == "set-model" and len(rest) == 3:
        body.update(target=rest[0], provider=rest[1], model=rest[2])
    else:
        print(USAGE)
        return 2
    try:
        state = json.loads((SHARED_DIR / "hub.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        print("Ghost Bot hub state not found. Is Ghost Bot running?")
        return 1
    port = state.get("port") or 7430
    request = urllib.request.Request(f"http://127.0.0.1:{port}/api/botctl", method="POST", data=json.dumps(body).encode(),
                                     headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            out = json.loads(response.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as exc:
        try:
            out = json.loads(exc.read().decode("utf-8", "replace"))
        except ValueError:
            out = {"error": f"hub answered {exc.code}"}
    except OSError as exc:
        print(f"Could not reach the Ghost Bot hub: {exc}")
        return 1
    print(json.dumps(out, indent=2, ensure_ascii=False))
    return 1 if out.get("error") else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
