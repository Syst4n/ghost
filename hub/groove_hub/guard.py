"""Ghost Bot action guard: one file that is both a hub module and a Hermes `pre_tool_call` shell hook.

Hermes pipes every tool call a bot is about to make to this script (stdin JSON). The script decides
from the bot's permission setting whether the call runs, needs Owner's approval, or is refused, and
writes the decision to the audit log. "Needs approval" is answered with Hermes' own
`{"action": "approve"}` directive, so the question appears as the normal approval card in Ghost Bot
(and in any other Hermes surface the bot is used from).

What is guarded:
  send / buy / delete   in the browser, in connector (MCP) tools and in desktop control
  edit_bot              changing another bot's profile (its files, `hermes -p <bot> ...`, botctl)
  guard                 changing the guard itself (always asks, cannot be set to "allow")

Owner's own approval rules (Settings > Approval rules) apply to every bot: an "Ask first" rule makes any
matching call ask, an "Allow" rule lets a matching send/buy/delete run without asking. Ask first wins. Allow
rules never cover changes to bots or to the guard. A rule matches when the call contains all of its words.

Limits, stated plainly: this is a policy layer for a cooperating agent and against instructions
planted in web pages. Classification is by pattern, so it can miss an oddly worded action and it can
ask about a harmless one. It is not a sandbox: a bot with a terminal runs as the Windows user.

Stdlib only and no imports from the rest of the hub: the hub copies this file next to its state
(see `install_hook` in abilities.py) and Hermes runs that copy with its own Python.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shlex
import sqlite3
import sys
import time
from pathlib import Path
from urllib.parse import unquote, urlsplit

# Everything Hermes itself must read lives outside AppData. A hub started from a packaged (MSIX) app,
# such as the Claude desktop app, gets a private copy of AppData\Local, so files written there are
# invisible to Hermes and to the bots' terminals. The user's home folder is never redirected.
SHARED_DIR = Path(os.environ.get("GROOVE_SHARED_DIR") or Path.home() / ".groovebot")
STATE_FILE = SHARED_DIR / "abilities.json"
DB_FILE = SHARED_DIR / "audit.db"
# While Owner drives a bot's browser himself (take-over), the hub keeps a lease file here and the bot's own
# browser and desktop tools wait. The lease ends by itself at "until" so a lost app can't lock a bot out.
TAKEOVER_DIR = SHARED_DIR / "takeover"
BROWSER_LEASE = "_shared_browser"
# A bot that hands a task to a teammate waits for the answer instead of doing the same work itself, and reports the
# answer instead of redoing it. HANDOFF_DIR remembers, per bot, the turn in which it handed something off.
HANDOFF_DIR = SHARED_DIR / "handoff"
RESEARCH_TOOL = re.compile(r"^(web_search|web_extract|x_search|expert_research|quick_lookup|delegate_task|browser\w*|open_browser\w*|computer\w*)$", re.I)
RUN_TOOLS = ("terminal", "shell", "bash", "powershell", "execute_command", "execute_code", "code")
DESKTOP_LEASE = "_desktop"  # lease name while Owner drives the whole PC: every bot's computer tools wait

MODES = ("ask", "allow", "block")
EDIT_MODES = ("ask", "allow", "block")
# Browser "own" (KHA-93): the saved Ghost Bot Chrome profile every bot shares, so a sign-in carries over and sites
# like Cloudflare-protected airports don't challenge a throwaway profile on every run.
# "computer" repeats Hermes' own approval mode (abilities.set_approvals writes both): with "off" Hermes answers every question of
# this guard with yes by itself, so what must always reach the owner is stopped here instead (decide).
DEFAULTS = {"actions": "ask", "editBots": "ask", "planning": "auto", "browser": "own", "setup": "full", "computer": "smart"}
# What the owner said yes to for a whole chat or for good ("Allow in this chat", "Always allow"). See grants().
GRANTS_FILE = SHARED_DIR / "abilities-grants.json"
ASKS_DIR = SHARED_DIR / "abilities-asks"  # per bot: the chat its last question came from
PAGES_FILE = SHARED_DIR / "open-browser" / "pages.json"  # which site each bot is on in the bots' browser (app.py)
SETUP_MODES = ("full", "read-only")
# "read-only" (owner's choice for a bot, 23 Nov 2026): the bot may read memory, browse, send photos and use its other
# tools, but may not write memory or knowledge pages, change facts, or change any bot's setup (SOUL, config, skills,
# other profiles, botctl edits, `hermes config/profile`). Routines and reminders still work.
READONLY_PATHS = re.compile(r"knowledge|[\\/]memories[\\/]|memory\.md|user\.md|soul\.md|config\.ya?ml|[\\/]profiles[\\/]|"
                            r"[\\/]skills[\\/]|\.groovebot|abilities\.json|hub-state\.json", re.I)
READONLY_COMMAND = re.compile(r"botctl(\.py)?\"?\s+(remember|forget|create|set-\w+)|\bhermes(\.exe)?\"?\s+(-p\s+\S+\s+)?"
                              r"(config|profile|profiles|skills?|setup|model|auth|memory|plugins?|mcp)\b", re.I)

AUDIT_SCHEMA = """
CREATE TABLE IF NOT EXISTS audit (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  ts       REAL NOT NULL,
  profile  TEXT NOT NULL,
  kind     TEXT NOT NULL,
  tool     TEXT NOT NULL DEFAULT '',
  summary  TEXT NOT NULL DEFAULT '',
  decision TEXT NOT NULL,
  detail   TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS audit_profile_ts ON audit (profile, ts);
"""

# --------------------------------------------------------------------------- classification

BUY = re.compile(
    r"\b(buy(?: now)?|purchase|check ?out|place (?:the |your |my )?order|order now|confirm (?:the |your )?(?:order|payment|purchase)|"
    r"pay(?: now)?|payment|subscribe|upgrade plan|add to (?:cart|basket|bag)|book now|donate|transfer (?:money|funds)|withdraw|"
    r"top ?up|bid)\b", re.I)
SEND = re.compile(
    r"\b(send|submit|post|publish|reply|tweet|retweet|repost|forward|invite)\b", re.I)
DELETE = re.compile(
    r"\b(delete|remove|trash|discard|erase|unsubscribe|deactivate|close (?:my |the |your )?account|"
    r"cancel (?:my |the |your )?(?:subscription|order|booking|plan)|empty (?:trash|bin)|revoke|purge|wipe)\b", re.I)
# A page is only changed by an interaction; reading and navigating never ask.
BROWSER_ACT = re.compile(r"\b(click|press|submit|fill|type|type_text|keyboard|key|js|evaluate|dispatch|tap|select|upload|drag)\w*\s*\(", re.I)
SLUG = re.compile(r"\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+\b")
SLUG_SEND = re.compile(r"(?:^|_)(SEND|POST|PUBLISH|REPLY|FORWARD|INVITE|SHARE|COMMENT|TWEET|MESSAGE)(?:_|$)")
SLUG_DELETE = re.compile(r"(?:^|_)(DELETE|REMOVE|TRASH|PURGE|ERASE|REVOKE|UNSUBSCRIBE|CANCEL)(?:_|$)")
SLUG_BUY = re.compile(r"(?:^|_)(PAY|PURCHASE|BUY|CHECKOUT|ORDER|CHARGE|TRANSFER|REFUND|SUBSCRIBE)(?:_|$)")
# Any change to a calendar asks like a send does: it can mail invitations, and Owner okays every event (KHA-130).
SLUG_CALENDAR = re.compile(r"^GOOGLECALENDAR_(?:\w+_)?(CREATE|UPDATE|PATCH|QUICK|INSERT|IMPORT|MOVE|ADD|CLEAR|BATCH|DUPLICATE|WATCH)(?:_|$)")
COMPOSIO_RUN = re.compile(r"\bcomposio(?:\.exe)?[\"']?\s+(?:execute|run|proxy)\b", re.I)
COMPOSIO_RAW_WRITE = re.compile(r"\bcomposio(?:\.exe)?[\"']?\s+proxy\b[^;|&\n]*(?:-X|--method)[ =]*[\"']?(?:POST|PUT|PATCH|DELETE)\b", re.I)
EXECUTORS = re.compile(r"execute|run_tool|call_tool|invoke", re.I)

WRITE_TOOL = re.compile(r"write|patch|edit|replace|delete|remove|move|rename|append|create|save|apply", re.I)
READ_ONLY_CMD = re.compile(
    r"^\s*(cat|type|get-content|gc|ls|dir|get-childitem|gci|rg|grep|findstr|select-string|head|tail|more|less|wc|stat|"
    r"test-path|get-item|tree|file)\b", re.I)
SHELL_CHAIN = re.compile(r"[;&|>]|\$\(|`")
# Running botctl itself (python + the hub's copy of botctl.py, nothing chained). It only talks to the hub, which
# applies its own rules, so it is not "changing the guard" just because the tool lives next to the guard's files.
# tag_image.py (writes a picture's details into the picture) lives there too and is just as harmless.
BOTCTL_RUN = re.compile(
    r"""^\s*(?:&\s+)?(?:"[^"]*python[w]?(?:\.exe)?"|'[^'\r\n]*python[w]?(?:\.exe)?'|[^\s"']*python[w]?(?:\.exe)?)\s+"""
    r"""(?:"[^"]*[\\/]\.groovebot[\\/]tools[\\/](?:botctl|tag_image)\.py"|'[^'\r\n]*[\\/]\.groovebot[\\/]tools[\\/](?:botctl|tag_image)\.py'|[^\s"']*[\\/]\.groovebot[\\/]tools[\\/](?:botctl|tag_image)\.py)(?=\s|$)""", re.I)
# The same interpreter + script pair anywhere in a command. It is cut out before checking whether the command touches
# Ghost Bot's own files, so "download a photo && tag_image.py photo.jpg" is judged by the download alone (13 Dec 2026:
# a tree picture asked to "change Ghost Bot's approval settings"). The script's arguments stay in, so a hub file named
# as an argument, a redirect or a copy over the tool still asks.
TOOL_INVOKE = re.compile(BOTCTL_RUN.pattern.replace(r"^\s*(?:&\s+)?", r"(?:^|(?<=[\s;&|(]))(?:&\s+)?", 1), re.I)
BOTCTL_WRITE = re.compile(r"botctl(?:\.py)?[\"']?\s+(set-[a-z]+|rename|hide|show-bot|delete)\b", re.I)
# Deleting or wiping files from a terminal or code tool. Owner wants every bot to ask before any delete, so this is
# broad on purpose: a command in command position (start, after ; & | ( then do xargs sudo -exec /c or a quote).
_AT = r"(?:^|[;&|({\n`\"']|\b(?:then|do|else|xargs|sudo|exec|nohup|time)\s|(?<!\S)(?:-exec|/[ck])\s)\s*"
SHELL_DELETE = re.compile(
    _AT + r"(rm|rmdir|rd|del|erase|unlink|shred|ri|rimraf|trash|trash-put)(?=\s|$)"
    r"|\b(remove-item|clear-content|clear-recyclebin)\b"
    r"|\bgit\s+(?:-\S+\s+)*(?:clean\b|rm\b|reset\s+(?:\S+\s+)*--hard\b|branch\s+(?:\S+\s+)*-D\b|stash\s+(?:drop|clear)\b)"
    r"|\bfind\b[^;|&\n]*\s-delete\b"
    r"|\btruncate\s+-s"
    r"|\b(?:os\.(?:remove|unlink|rmdir|removedirs)|shutil\.rmtree|send2trash)\s*\("
    r"|\.(?:unlink|rmdir)\s*\("
    r"|\bfs(?:\.promises)?\.(?:unlink|unlinkSync|rm|rmSync|rmdir|rmdirSync)\s*\("
    r"|::delete\s*\("
    r"|\b(?:mv|move|move-item)\b[^;|&\n]*(?:trash|recycle)"
    r"|\b(?:mkfs(?:\.\w+)?|diskpart|format\s+[a-z]:)",
    re.I)
FILE_DELETE_TOOL = re.compile(r"delete|remove|unlink|trash|rmdir|rmtree", re.I)
HERMES_OTHER = re.compile(r"\bhermes(?:\.exe)?[\"']?\s+(?:-p|--profile)[ =]+[\"']?([A-Za-z0-9_-]+)", re.I)
HERMES_PROFILE_CMD = re.compile(r"\bhermes(?:\.exe)?[\"']?\s+profiles?\s+(delete|remove|rename|create|configure|set)\b", re.I)
SECRET = re.compile(r"(?i)(pass(?:word|wd)?|secret|token|api[_-]?key|authorization|otp|cvv|card)([\"']?\s*[:=,]\s*[\"']?)([^\s\"',)]{3,})")


def _text(value) -> str:
    if isinstance(value, str):
        return value
    try:
        return json.dumps(value, ensure_ascii=False, default=str)
    except (TypeError, ValueError):
        return str(value)


def redact(text: str) -> str:
    return SECRET.sub(lambda m: f"{m.group(1)}{m.group(2)}[hidden]", text)


def _first(pattern: re.Pattern, text: str) -> str:
    hit = pattern.search(text)
    return hit.group(0).strip() if hit else ""


def _norm(path: str) -> str:
    return path.replace("\\\\", "/").replace("\\", "/").lower()


def _other_profile(text: str, profile: str) -> str:
    """Name of another bot whose Hermes home the text points into, else ''."""
    flat = _norm(text)
    for hit in re.finditer(r"hermes/profiles/([a-z0-9_-]+)(?=/|\b)", flat):
        if hit.group(1) != profile.lower():
            return hit.group(1)
    if profile not in ("", "default") and re.search(r"hermes/(soul\.md|config\.yaml|\.env|auth\.json|memories/)", flat):
        return "default"
    return ""


OWN_SETUP_FILES = r"((?:config\.yaml|\.env|auth\.json|gateway\.json|mcp\.json|state\.db|cron/jobs\.json)(?![\w.])|(?:hooks|plugins)/)"
HERMES_CONFIG_SET = re.compile(r"\bhermes(?:\.exe)?[\"']?\s+(?:(?:-p|--profile)[ =]+\S+\s+)?(config\s+(set|unset|reset)|model\b|setup\b|auth\b|uninstall\b)", re.I)


def _own_setup(text: str, profile: str) -> str:
    """Name of a core setup file of the bot's own profile that the text points at, else ''.
    Small local models tend to "fix" their own config and lock themselves out, so these need Owner."""
    flat = _norm(text)
    own = re.escape(profile.lower())
    hit = (re.search(rf"hermes/profiles/{own}/{OWN_SETUP_FILES}", flat) if profile not in ("", "default")
           else re.search(rf"hermes/{OWN_SETUP_FILES}", flat))
    return hit.group(1) if hit else ""


GUARD_PARTS = (  # (pattern on the normalised text, what it is in plain words)
    (r"groovebot/hooks/|\.groovebot/hooks|shell-hooks-allowlist|\bhooks\.(pre|post)_tool_call\b|\bhooks_auto_accept\b",
     "Ghost Bot's approval hook (what makes bots ask you first)"),
    (r"\.groovebot/abilities|groovebot/hub-state\.json", "Ghost Bot's approval settings"),
    (r"\.groovebot/audit", "Ghost Bot's action log"),
    (r"\.groovebot/tools", "Ghost Bot's bot tools (botctl, tag_image)"),
    (r"groovebot/hub\.db|\.groovebot/hub\.json", "Ghost Bot's hub files"),
    (r"/api/browsers|plugins/ghost-open-browser", "which of your browsers bots can use"),
)


def _guard_part(text: str) -> str:
    """Which of Ghost Bot's own safety files the text points at, in plain words ('' when none)."""
    flat = _norm(text)
    return next((label for pattern, label in GUARD_PARTS if re.search(pattern, flat)), "")


def _touches_guard(text: str) -> bool:
    return bool(_guard_part(text))


# Hermes keeps each bot's vault (saved logins, cards, addresses) under <profile>/vault/ with its key in vault.key.
# Bots fill from it through Hermes' own vault tool, which never shows them a secret, so any other tool or command
# that reads or changes those files, or runs the vault CLI, asks first.
# WHOOP's keys and sign-in (whoop.py) are kept the same way: only the hub reads them.
VAULT_FILES = re.compile(r"hermes/(?:profiles/[^/\s'\"]+/)?vault(?:/|\b)|\bvault\.key\b|groovebot/vault|\bwhoop(?:\.env|-tokens)\b")
VAULT_CLI = re.compile(r"\bhermes(?:\.exe)?\b(?:\s+-p\s+\S+|\s+--profile[= ]\S+)?\s+vault\b", re.I)


def _touches_vault(tool: str, text: str, command: str) -> bool:
    if "vault" in tool.lower():
        return False  # Hermes' own fill tool: it fills the page itself and never returns the secret
    return bool(VAULT_FILES.search(_norm(text)) or (command and VAULT_CLI.search(command)))


# Your own open browser (hermes_plugins/ghost-open-browser). The bot has to name what it presses in the page's own words, and
# the extension refuses when they differ, so these words can be trusted. Sites there are signed in as the owner: words
# that only confirm something ask too, and so does a button without a name.
OPEN_BROWSER = re.compile(r"^open_browser_")
OPEN_SEND = re.compile(r"\b(confirm|approve|authori[sz]e|grant|transfer|share|comment|apply|sign up|register)\b|"
                       r"إرسال|ارسال|أرسل|نشر|مشاركة|تأكيد|موافق|envoyer|publier|confirmer|senden|enviar|skicka", re.I)
OPEN_BUY = re.compile(r"شراء|اشتر|ادفع|الدفع|إتمام الطلب|تأكيد الطلب|أضف إلى (?:السلة|العربة)|acheter|payer|commander|"
                      r"kaufen|bezahlen|bestellen|comprar|pagar|köp|betala|beställ", re.I)
OPEN_DELETE = re.compile(r"حذف|إلغاء (?:الطلب|الاشتراك)|supprimer|löschen|eliminar|ta bort", re.I)
OPEN_SEARCH = re.compile(r"\b(search|find|filter|look ?up|go to|address|url|query|where to)\b|بحث|ابحث|recherch|such|buscar|sök", re.I)


def _open_browser_kind(args) -> tuple[str, str] | None:
    """What a press in the owner's open browser does, when the owner has to okay it."""
    a = args if isinstance(args, dict) else {}
    action, label = str(a.get("action") or ""), " ".join(str(a.get("element") or "").split())
    submits = action == "type" and str(a.get("submit")).lower() in ("true", "1", "yes")
    if action != "click" and not submits:
        return None
    said = f"\"{label[:60]}\"" if label else "something without a name"
    if submits:
        return None if OPEN_SEARCH.search(label) else ("send", f"type into {said} in your open browser and press Enter")
    for kind, patterns, verb in (("buy", (BUY, OPEN_BUY), "pay or order"), ("delete", (DELETE, OPEN_DELETE), "delete"),
                                 ("send", (SEND, OPEN_SEND), "send or confirm")):
        if any(p.search(label) for p in patterns):
            return kind, f"{verb} in your open browser (press {said})"
    if not label or label.lower().startswith("unlabelled"):
        return "send", f"press {said} in your open browser"
    return None


def _slug_kind(slug: str) -> tuple[str, str] | None:
    """What a connector action such as GMAIL_SEND_EMAIL does, when Owner has to okay it."""
    for kind, pattern in (("buy", SLUG_BUY), ("delete", SLUG_DELETE), ("send", SLUG_SEND)):
        if pattern.search(slug):
            return kind, f"{kind} through a connector ({slug[:60]})"
    if SLUG_CALENDAR.search(slug):
        return "send", f"change the calendar ({slug[:60]})"
    return None


def classify(profile: str, tool: str, args) -> tuple[str, str] | None:
    """(kind, summary) for a call that needs a decision, else None. kind is one of
    send | buy | delete | edit_bot | guard."""
    tool = tool or ""
    text = _text(args)
    low_tool = tool.lower()
    command = ""
    if isinstance(args, dict):
        command = str(args.get("command") or args.get("cmd") or args.get("script") or "")
        if not command and "browser" not in low_tool and "computer" not in low_tool:
            command = str(args.get("code") or "")  # code tools (execute_code) delete files too
    shell = low_tool in ("terminal", "shell", "bash", "powershell", "execute_command", "process_manage") or bool(command)
    writes = bool(WRITE_TOOL.search(low_tool)) or (shell and not (READ_ONLY_CMD.match(command) and not SHELL_CHAIN.search(command)))

    if OPEN_BROWSER.match(low_tool):
        return _open_browser_kind(args)
    if _touches_vault(tool, text, command):
        return "guard", "open the vault files (saved logins and cards)"
    runs_botctl = bool(shell and "\n" not in command and "\r" not in command and BOTCTL_RUN.match(command)
                       and not SHELL_CHAIN.search(BOTCTL_RUN.sub("", command, count=1)))
    # A command that also runs botctl or tag_image is judged without that call (see TOOL_INVOKE).
    part = _guard_part(TOOL_INVOKE.sub(" ", command) if shell and command else text)
    if writes and part and not runs_botctl:
        return "guard", f"change {part}"
    if shell:
        hit = BOTCTL_WRITE.search(command)
        if hit:
            return "edit_bot", "request a bot profile change"
        other = HERMES_OTHER.search(command)
        if other and other.group(1).lower() != profile.lower() and not re.search(r"\b(config get|status|list|show|--help)\b", command):
            return "edit_bot", f"run Hermes as {other.group(1)}"
        if HERMES_PROFILE_CMD.search(command):
            return "edit_bot", "change bot profiles"
        if HERMES_CONFIG_SET.search(command):
            return "edit_bot", "change its own Hermes settings"
    if writes:
        other = _other_profile(text, profile)
        if other:
            return "edit_bot", f"change {other}'s profile files"
        own = _own_setup(text, profile)
        if own:
            return "edit_bot", f"change its own setup ({own})"
    if shell:
        if COMPOSIO_RUN.search(command) and "--dry-run" not in command and "--get-schema" not in command:
            hit = next((h for h in map(_slug_kind, SLUG.findall(command)) if h), None)
            if hit:
                return hit
            if COMPOSIO_RAW_WRITE.search(command):
                return "send", "change something in a linked app"
        word = _first(SHELL_DELETE, command)
        if word:
            return "delete", f"delete files (matched \"{word.strip(' ;&|(`/')[:40]}\")"
    elif FILE_DELETE_TOOL.search(low_tool) and not (low_tool.startswith("mcp") or "composio" in low_tool or SLUG.search(tool)
                                                    or "browser" in low_tool or "computer" in low_tool):
        return "delete", f"delete files ({tool[:40]})"

    if "browser" in low_tool:
        code = str(args.get("code") or "") if isinstance(args, dict) else text
        if BROWSER_ACT.search(code):
            for kind, pattern, verb in (("buy", BUY, "pay or order"), ("delete", DELETE, "delete"), ("send", SEND, "send or post")):
                word = _first(pattern, code)
                if word:
                    return kind, f"{verb} in the browser (matched \"{word}\")"
        return None
    if "computer" in low_tool:
        blob = text
        for kind, pattern, verb in (("buy", BUY, "pay or order"), ("delete", DELETE, "delete"), ("send", SEND, "send or post")):
            word = _first(pattern, blob)
            if word:
                return kind, f"{verb} on the desktop (matched \"{word}\")"
        return None
    if low_tool.startswith("mcp") or "composio" in low_tool or SLUG.search(tool):
        slugs = [tool.upper()]
        if EXECUTORS.search(low_tool):
            slugs += SLUG.findall(text)
        for slug in slugs:
            hit = _slug_kind(slug)
            if hit:
                return hit
    return None


# --------------------------------------------------------------------------- Owner's approval rules

MAX_RULES, RULE_LEN = 20, 1000
# Words that say how to act, not what the action is, so "Ask first before sending any external email" means "send email".
RULE_STOP = set("""a an the and or but if of to in on at by for from with without into onto about as is are be been do does
did done i me my mine we our you your it its this that these those any all every each some someone something anything
anyone thing things stuff please always never ask asks asking asked first before after allow allowed allowing automatically
auto approval approve when whenever while run runs running use uses using bot bots let lets make makes external""".split())


def rule_words(rule: str) -> list[str]:
    """The words a call must contain for the rule to match, trimmed to a simple stem (sending -> send)."""
    out = []
    for word in re.findall(r"[a-z0-9]+", rule.lower().replace("e-mail", "email")):
        if word in RULE_STOP or len(word) < 2:
            continue
        stem = re.sub(r"(ing|ed|es|s)$", "", word) if len(word) > 4 else word
        out.append(stem if len(stem) >= 3 else word)
    return out


def _values(value) -> list[str]:
    if isinstance(value, dict):
        return [s for v in value.values() for s in _values(v)]
    if isinstance(value, (list, tuple)):
        return [s for v in value for s in _values(v)]
    return [str(value)] if value is not None else []


def call_words(tool: str, args) -> set[str]:
    """Words in the tool name and argument values (GMAIL_SEND_EMAIL -> gmail, send, email)."""
    text = " ".join([tool or "", *_values(args)]).lower()
    return set(re.findall(r"[a-z0-9]+", re.sub(r"[_\-./\\]", " ", text)))


def approval_rules(state: dict | None) -> dict[str, list[str]]:
    raw = state.get("_rules") if isinstance(state, dict) else None
    raw = raw if isinstance(raw, dict) else {}
    return {k: [str(r)[:RULE_LEN] for r in (raw.get(k) or []) if str(r).strip()][:MAX_RULES] for k in ("ask", "allow")}


def rule_hit(rules: list[str], words: set[str]) -> str:
    """The first rule whose words are all in the call, else ''."""
    for rule in rules:
        need = rule_words(rule)
        if need and all(any(w.startswith(n) for w in words) for n in need):
            return rule
    return ""


# --------------------------------------------------------------------------- a yes that covers more than one press

# Each question used to have a key made of the exact call, so "Allow in this chat" and "Always allow" never matched the next
# press: 27 questions for one list (1 Jan 2027). A yes now covers what its card says, in words the
# owner reads: "sending and confirming on example.com in the bots' browser". Money, files, other bots and the guard itself
# have no such words, so each of those is asked for on its own.
CHAT_GRANT_S = 12 * 3600
DELETING = "deleting on "  # never for good, only for this chat


def _host(url: str) -> str:
    try:
        return (urlsplit(url).hostname or "").lower().removeprefix("www.")
    except ValueError:
        return ""


def bot_site(profile: str) -> str:
    """The site this bot is on in the bots' own browser: what its last steps reported, as long as Chrome has it open ('' when unsure)."""
    try:
        site, at = json.loads(PAGES_FILE.read_text(encoding="utf-8"))[profile]
        if time.time() - at > 3600:
            return ""
        port = int((SHARED_DIR / "browser" / "shared" / "DevToolsActivePort").read_text(encoding="utf-8").split()[0])
    except (OSError, ValueError, KeyError, TypeError, IndexError):
        return ""
    return site if any(_host(url) == site for url, _title in buyer_tabs(lambda _bot: port)) else ""


def covers(kind: str, tool: str, args, profile: str = "") -> str:
    """What a wider yes to this call covers, in the owner's words ('' = this one step only)."""
    low = (tool or "").lower()
    if kind not in ("send", "delete"):
        return ""
    if OPEN_BROWSER.match(low):
        return ""  # the owner's own browser and accounts: each step is asked for on its own
    if "browser" in low:
        sites = {_host(u) for u in BUYER_URL.findall(str((args or {}).get("code") or "") if isinstance(args, dict) else "")} - {""}
        site = sites.pop() if len(sites) == 1 else "" if sites else bot_site(profile)
        where = f"{site} in the bots' browser" if site else ""
    elif kind == "send" and (low.startswith("mcp") or "composio" in low or SLUG.search(tool or "")):
        slugs = [x for x in ([(tool or "").upper()] + (SLUG.findall(_text(args)) if EXECUTORS.search(low) else [])) if _slug_kind(x)]
        return f"the connector action {slugs[0][:60]}" if len(set(slugs)) == 1 else ""
    else:
        return ""
    return "" if not where else f"{DELETING}{where}" if kind == "delete" else f"sending and confirming on {where}"


def grants(profile: str = "") -> list[dict]:
    """The wider yeses that count now: {profile, covers, scope: chat | always, session, at}."""
    try:
        rows = json.loads(GRANTS_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    now = time.time()
    return [r for r in rows if isinstance(r, dict) and r.get("covers") and (not profile or r.get("profile") == profile)
            and (r.get("scope") == "always" or now - float(r.get("at") or 0) < CHAT_GRANT_S)] if isinstance(rows, list) else []


def _keep_grants(rows: list[dict]) -> None:
    SHARED_DIR.mkdir(parents=True, exist_ok=True)
    tmp = GRANTS_FILE.with_suffix(f".{os.getpid()}.tmp")
    tmp.write_text(json.dumps(rows, indent=1), encoding="utf-8")
    tmp.replace(GRANTS_FILE)


def add_grant(profile: str, what: str, scope: str, session: str = "", by: str = "") -> None:
    if not what:
        return
    if what.startswith(DELETING) or not session and scope != "always":
        scope = "chat"
    same = lambda r: r.get("profile") == profile and r["covers"] == what and (r["scope"], r.get("session")) in ((scope, session), ("always", ""))  # noqa: E731
    _keep_grants([r for r in grants() if not same(r)] + [{"profile": profile, "covers": what, "scope": scope,
                                                         "session": "" if scope == "always" else session, "at": time.time(), "by": by}])
    audit(profile, "settings", "allowed by user", f"{what} ({'always' if scope == 'always' else 'in this chat'})")


def drop_grant(profile: str, what: str = "") -> int:
    """Take back one yes, or every yes of a bot."""
    rows = grants()
    kept = [r for r in rows if r["profile"] != profile or (what and r["covers"] != what)]
    if len(kept) != len(rows):
        _keep_grants(kept)
        audit(profile, "settings", "changed by user", f"asks again before {what or 'everything it was allowed'}")
    return len(rows) - len(kept)


def granted(profile: str, what: str, session: str) -> str:
    """'always' or 'chat' when the owner already said yes to this, else ''."""
    return next((r["scope"] for r in grants(profile) if r["covers"] == what and (r["scope"] == "always" or (session and r.get("session") == session))), "") if what else ""


def asked_from(profile: str) -> dict:
    """{covers: session} of this bot's latest questions, so the hub can store an answer for the right chat."""
    try:
        rows = json.loads((ASKS_DIR / f"{profile}.json").read_text(encoding="utf-8"))
        return rows if isinstance(rows, dict) else {}
    except (OSError, ValueError):
        return {}


def _note_ask(profile: str, what: str, session: str) -> None:
    rows = {k: v for k, v in asked_from(profile).items() if k != what}
    try:
        ASKS_DIR.mkdir(parents=True, exist_ok=True)
        (ASKS_DIR / f"{profile}.json").write_text(json.dumps({**dict(list(rows.items())[-20:]), what: session}), encoding="utf-8")
    except OSError:
        pass


# The owner's own "auto approve, do it" is a yes for this chat, for sending only. Not when he says he does want to be asked, and
# never from a teammate's or another program's message.
AUTO_OK = re.compile(r"\bauto(?:matically)?[- ]?(?:approv|accept|allow)\w*|\b(?:without|stop|no need (?:for|to)|don['’]?t|do not)\s+(?:keep(?:ing)?\s+(?:on\s+)?)?(?:ask(?:ing)?|request(?:ing)?|approv\w*|permission)\b"
                     r"|\bno (?:approvals?|permission) (?:needed|required)\b", re.I)
AUTO_NOT = re.compile(r"\b(?:don['’]?t|do not|never|not|no|without|stop)\s+(?:\w+\s+){0,2}auto(?:matically)?[- ]?(?:approv|accept|allow)", re.I)
FROM_OTHERS = re.compile(r"^\s*(?:\[|<|message from\b|task from\b|@\w+ answered)", re.I)


def said_auto(profile: str, session: str) -> bool:
    said = owner_ask(profile, session, 4000)
    return bool(said and not FROM_OTHERS.match(said) and AUTO_OK.search(said) and not AUTO_NOT.search(said))


# "How many did you add?" in the middle of a job is a question, not an order to go on (1 Jan 2027: it was answered with more cards).
JUST_ASKS = re.compile(r"^(?:and |so |ok |okay |wait,? |hey )*(?:how (?:many|much|far|long)|what(?:'s| is| are| did| have| was)|which|who|when|where|why|did you|have you|are you|is it|were you)\b", re.I)


def only_asks(ask: str) -> bool:
    return bool(ask and len(ask.split()) <= 14 and JUST_ASKS.match(ask) and not SEND.search(ask) and not re.search(r"\b(?:and|then) (?:go on|continue|carry on|do|add|connect)|\bcontinue\b|\bkeep going\b", ask, re.I))


# --------------------------------------------------------------------------- settings and audit

def abilities(profile: str, state: dict | None = None) -> dict:
    if state is None:
        try:
            state = json.loads(STATE_FILE.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            state = {}
    saved = state.get(profile) if isinstance(state, dict) else None
    merged = {**DEFAULTS, **{k: v for k, v in (saved or {}).items() if k in DEFAULTS}} if isinstance(saved, dict) else dict(DEFAULTS)
    if merged["editBots"] not in EDIT_MODES:
        merged["editBots"] = "ask"
    return merged


def audit(profile: str, kind: str, decision: str, summary: str = "", tool: str = "", detail: str = "") -> None:
    """Append one row. Never raises: a full disk must not stop a bot or the hub."""
    try:
        SHARED_DIR.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(DB_FILE, timeout=3)
        try:
            conn.executescript(AUDIT_SCHEMA)
            conn.execute("INSERT INTO audit (ts, profile, kind, tool, summary, decision, detail) VALUES (?,?,?,?,?,?,?)",
                         (time.time(), profile, kind, tool[:80], redact(summary)[:300], decision, redact(detail)[:1500]))
            conn.commit()
        finally:
            conn.close()
    except (OSError, sqlite3.Error):
        pass


def audit_rows(profile: str | None = None, limit: int = 100) -> list[dict]:
    try:
        conn = sqlite3.connect(DB_FILE, timeout=3)
        conn.row_factory = sqlite3.Row
        try:
            conn.executescript(AUDIT_SCHEMA)
            sql = "SELECT id, ts, profile, kind, tool, summary, decision, detail FROM audit"
            params: tuple = ()
            if profile:
                sql += " WHERE profile=?"
                params = (profile,)
            return [dict(r) for r in conn.execute(sql + " ORDER BY id DESC LIMIT ?", (*params, max(1, min(limit, 500))))]
        finally:
            conn.close()
    except sqlite3.Error:
        return []


def _load_state() -> dict:
    try:
        state = json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        state = {}
    return state if isinstance(state, dict) else {}


# --------------------------------------------------------------------------- the card's words

STEP_MAX, ASK_MAX, COMMAND_MAX = 220, 120, 500
_SEPARATORS = {"&&", "||", ";", "|", "&", ";;", "\n"}
_QUIET = {"test", "[", "file", "echo", "printf", "true", "cd", "ls", "dir", "cat", "type", "head", "tail", "stat", "wc",
          "pwd", "export", "set", "sleep", "if", "then", "fi", "else", "do", "done", "exit", "mkdir"}
_INTERPRETER = re.compile(r"^(python[w0-9.]*|py)(\.exe)?$", re.I)


def _short_path(path: str) -> str:
    """A path as Owner reads it: the home folder as ~, long ones cut to their last two parts."""
    path = re.sub(r"^(?:[A-Za-z]:)?[\\/](?:Users|home)[\\/][^\\/]+", "~", path.strip().strip("'\""))
    parts = re.split(r"[\\/]+", path)
    return path if len(path) <= 48 or len(parts) <= 3 else "…/" + "/".join(parts[-2:])


def _short_url(url: str) -> str:
    hit = re.match(r"https?://([^/?#]+)(?:.*/([^/?#]+))?", url)
    if not hit:
        return url[:60]
    return f"{hit.group(1)} ({hit.group(2)[:50]})" if hit.group(2) else hit.group(1)


def _segments(command: str) -> list[list[str]]:
    """The command's simple commands, split at ; && || |, with $NAME set earlier in the command filled in."""
    try:
        lex = shlex.shlex(command.replace("\r", ""), posix=True, punctuation_chars=";&|")
        lex.whitespace_split = True
        lex.commenters = ""
        tokens = list(lex)
    except ValueError:
        tokens = command.split()
    names: dict[str, str] = {}
    out: list[list[str]] = [[]]
    for token in tokens:
        if token in _SEPARATORS:
            out.append([])
            continue
        assign = re.match(r"^([A-Za-z_]\w*)=(.*)$", token, re.S)
        if assign and not out[-1]:
            names[assign.group(1)] = assign.group(2)
            continue
        out[-1].append(re.sub(r"\$\{?([A-Za-z_]\w*)\}?", lambda m: names.get(m.group(1), m.group(0)), token))
    return [seg for seg in out if seg]


def _say_command(seg: list[str]) -> str:
    """One simple command in plain words ('' for checks that change nothing)."""
    redirect = re.search(r"(?:^|\s)\d?>>?\s*(\S+)", " ".join(seg))
    if redirect and not redirect.group(1).startswith(("&", "/dev/null")) and redirect.group(1).lower() != "nul":
        return f"write to {_short_path(redirect.group(1))}"
    word = re.split(r"[\\/]", seg[0])[-1].lower()
    args = seg[1:]
    plain = [a for a in args if not a.startswith("-")]
    if word in _QUIET:
        return ""
    if word in ("curl", "wget"):
        url = next((a for a in args if re.match(r"https?://", a)), "")
        out = next((args[i + 1] for i, a in enumerate(args[:-1]) if a in ("-o", "--output", "-O", "--output-document")), "")
        if url and out:
            return f"download {_short_url(url)} to {_short_path(out)}"
        return f"download {_short_url(url)}" if url else f"run {word}"
    if _INTERPRETER.match(word):
        if args[:1] == ["-c"]:
            return "run a short Python script"
        script = next((a for a in args if a.lower().endswith(".py")), "")
        rest = args[args.index(script) + 1:] if script else []
        name = re.split(r"[\\/]", script)[-1].lower()
        if name == "tag_image.py":
            target = next((a for a in rest if not a.startswith("-")), "")
            return f"write the picture's title and source into {_short_path(target) or 'the picture'}"
        if name == "botctl.py":
            return f"run Ghost Bot's botctl {rest[0] if rest else ''}".strip()
        return f"run the Python script {_short_path(script)}" if script else "run Python"
    if word in ("rm", "del", "erase", "rmdir", "rd", "unlink", "remove-item", "ri", "trash"):
        return "delete " + ", ".join(_short_path(a) for a in plain[:3]) if plain else "delete files"
    if word in ("cp", "copy", "copy-item", "mv", "move", "move-item") and len(plain) >= 2:
        verb = "copy" if word.startswith(("cp", "copy")) else "move"
        return f"{verb} {_short_path(plain[0])} to {_short_path(plain[-1])}"
    if word in ("open", "start", "notepad", "code", "nano", "vim", "vi"):
        return f"open {_short_path(plain[0])}" if plain else f"run {word}"
    return f"run {word}" + (f" {_short_path(plain[0])}" if plain else "")


def plain_step(tool: str, args) -> str:
    """What the call will do, in a few plain words, for the card: "download upload.wikimedia.org (Oak.jpg) to
    ~/bots/oak.jpg, then write the picture's title and source into ~/bots/oak.jpg"."""
    low = (tool or "").lower()
    a = args if isinstance(args, dict) else {}
    command = str(a.get("command") or a.get("cmd") or a.get("script") or "")
    if command and "browser" not in low and "computer" not in low:
        said = [x for x in (_say_command(seg) for seg in _segments(command)) if x]
        said = list(dict.fromkeys(said))
        step = ", then ".join(said) or "run a command"
    elif a.get("code") and ("execute" in low or low == "code"):
        step = "run Python code on the computer"
    elif OPEN_BROWSER.match(low):
        words = " ".join(str(a.get("element") or "something without a name").split())[:80]
        step = (f"type \"{str(a.get('text') or '')[:90]}\" into \"{words}\" and press Enter" if a.get("action") == "type"
                else f"press \"{words}\"") + f" in your open browser{' (' + str(a['browser'])[:20] + ')' if a.get('browser') else ''}"
    elif "browser" in low:
        step = "act on the page in its browser"
    elif "computer" in low:
        step = "use the mouse and keyboard on the computer"
    elif a.get("path") or a.get("file_path"):
        path = _short_path(str(a.get("path") or a.get("file_path")))
        step = f"{'read' if re.search(r'read|view|get', low) else 'change'} the file {path}"
    elif low.startswith("mcp") or "composio" in low or SLUG.search(tool or ""):
        slugs = SLUG.findall(_text(a)) if EXECUTORS.search(low) else []
        step = f"use the connector action {(slugs or [tool])[0][:60]}"
    else:
        step = f"use its {tool or 'tool'} tool"
    return redact(step if len(step) <= STEP_MAX else step[:STEP_MAX - 1].rstrip() + "…")


def owner_ask(profile: str, session: str, most: int = ASK_MAX) -> str:
    """The message of Owner's that this turn answers, short, without the hub's own notes ('' when unknown or when a
    teammate or a schedule started the turn)."""
    text = turn_ask(profile, session).strip() if session else ""
    if not text or text.startswith("[") or teammate_answered(text):
        return ""
    text = re.split(r"\s*\[(?:Groove|Ghost Bot|IMPORTANT|System)\b", text, maxsplit=1)[0]
    text = " ".join(text.split())
    return text if len(text) <= most else text[:most - 1].rstrip() + "…"


def _ask(profile: str, kind: str, summary: str, tool: str, detail: str, rule: str = "", args=None, session: str = "",
         step: str = "") -> dict:
    """Hermes' approval question. The first line is what the apps already read ("Ghost Bot: <bot> wants to ...");
    the lines after it say what will run (Step), which message of Owner's it is for (For) and the exact command
    (Command), because Hermes' own card shows only "<terminal> (plugin approval rule)" for a hook's question."""
    step = redact(step[:STEP_MAX]) if step else plain_step(tool, args)
    command = ""
    if isinstance(args, dict):
        command = str(args.get("command") or args.get("cmd") or args.get("code") or "").strip()
    command = redact(command)
    if len(command) > COMMAND_MAX:
        command = command[:COMMAND_MAX - 1].rstrip() + "…"
    try:
        ask = owner_ask(profile, session)
    except Exception:  # noqa: BLE001 - the card's extra words must never stop the question
        ask = ""
    audit(profile, kind, "asked (your rule)" if rule else "asked", f'{summary} (rule: "{rule[:120]}")' if rule else summary,
          tool, command or step)
    what = "" if rule or profile == BUYER else covers(kind, tool, args, profile)
    if what:
        _note_ask(profile, what, session)
    digest = hashlib.sha1((what or f"{tool}|{detail}").encode("utf-8", "replace")).hexdigest()[:12]
    why = f' Your rule: "{rule[:200]}".' if rule else ""
    lines = [f"Ghost Bot: {profile} wants to {summary}.{why}", f"Step: {step}."]
    if ask:
        lines.append(f"For: {ask}")
    if what:
        lines.append(f"Covers: {what}")
    if command:
        lines.append(f"Command: {command}")
    return {"action": "approve", "message": "\n".join(lines), "rule_key": f"groove:{kind}:{digest}"}


def takeover_until(profile: str) -> float:
    """When Owner's take-over of this bot's browser ends (epoch seconds), or 0 when he isn't using it."""
    try:
        until = float(json.loads((TAKEOVER_DIR / f"{profile}.json").read_text(encoding="utf-8")).get("until") or 0)
    except (OSError, ValueError, TypeError, AttributeError):
        return 0.0
    return until if until > time.time() else 0.0


def _hermes_root() -> Path:
    """The Hermes install the hub runs on (config.HERMES_HOME; this file can't import it, see the top).

    Hermes runs this hook inside a bot, where HERMES_HOME is that bot's folder (<root>/profiles/<bot>):
    step up to the install, as Hermes itself does. Without HERMES_HOME, Hermes' default for the OS.
    """
    explicit = os.environ.get("GROOVE_HERMES_ROOT", "").strip()
    if explicit:
        return Path(explicit)
    home = os.environ.get("HERMES_HOME", "").strip()
    if home:
        path = Path(home).expanduser()
        return path.parent.parent if path.parent.name == "profiles" else path
    local = os.environ.get("LOCALAPPDATA")
    return Path(local) / "hermes" if local else Path.home() / ".hermes"


def _hermes_home(profile: str) -> Path:
    root = _hermes_root()
    return root if profile in ("", "default") else root / "profiles" / profile


def turn_ask(profile: str, session: str) -> str:
    """The message that started the current turn of a bot's session, read from Hermes' own transcript ('' if unknown)."""
    db = _hermes_home(profile) / "state.db"
    if not session or not db.is_file():
        return ""
    try:
        conn = sqlite3.connect(db.as_uri() + "?mode=ro", uri=True, timeout=2)
        try:
            row = conn.execute("SELECT content FROM messages WHERE session_id=? AND role='user' AND "
                               "content NOT LIKE '[CONTEXT COMPACTION%' ORDER BY id DESC LIMIT 1", (session,)).fetchone()
        finally:
            conn.close()
    except (sqlite3.Error, ValueError):
        return ""
    return str(row[0] or "") if row else ""


def teammate_answered(ask: str) -> bool:
    """True when a turn was started by Hermes' notice that a teammate answered a `message_agent` request."""
    if not ask.startswith("[IMPORTANT: Background process") or not re.search(r"bots[\\/]+dm_\w+\.py", ask):
        return False
    outcome = re.search(r'"outcome":\s*"((?:[^"\\]|\\.)*)"', ask)
    return bool(outcome and re.search(r"\banswered\.", outcome.group(1)))  # "never answered: why" has no full stop


def _handoff_target(path: Path, now: float, max_age_s: float) -> str:
    """The teammate a saved hand-off went to, if it is recent; "" otherwise."""
    try:
        if now - path.stat().st_mtime >= max_age_s:
            return ""
        saved = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return ""
    return str(saved.get("to") or "").strip() if isinstance(saved, dict) else ""


def handoff_pair(profile: str, max_age_s: float = 1800) -> tuple[str, str]:
    """(asking bot, teammate doing the work) for a recent hand-off that ``profile`` takes part in, or ("", "").

    A sign-in or code card belongs in the chat Owner is looking at (the asking bot's), while the login is typed into
    the browser of the bot that is really on the page (KHA-63: the main bot showed a teammate's login card, the hub
    typed into the main bot's own browser, and only Skip worked)."""
    now = time.time()
    to = _handoff_target(HANDOFF_DIR / f"{profile}.json", now, max_age_s)
    if to and to != profile:
        return profile, to
    try:
        paths = sorted(HANDOFF_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    except OSError:
        return "", ""
    for path in paths:
        if path.stem != profile and _handoff_target(path, now, max_age_s) == profile:
            return path.stem, profile
    return "", ""


def handoff(profile: str, tool: str, args, session: str, turn: str) -> dict | None:
    """Remember a hand-off, and stop the bot doing (or redoing) the handed-off work itself."""
    low = (tool or "").lower()
    path = HANDOFF_DIR / f"{profile}.json"
    args = args if isinstance(args, dict) else {}
    if low == "message_agent":
        wants = str(args.get("expects_reply", True)).strip().lower() not in ("false", "0", "no")
        if wants and not args.get("cancel") and session and turn:
            try:
                HANDOFF_DIR.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps({"session": session, "turn": turn, "to": str(args.get("target") or "")[:120]}),
                                encoding="utf-8")
            except OSError:
                pass
        return None
    research = bool(RESEARCH_TOOL.match(low))
    command = str(args.get("command") or args.get("cmd") or "")
    runs = low in RUN_TOOLS and not (BOTCTL_RUN.match(command) and "\n" not in command
                                     and not SHELL_CHAIN.search(BOTCTL_RUN.sub("", command, count=1)))
    if not session or not (research or runs):
        return None
    try:
        saved = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        saved = {}
    if turn and isinstance(saved, dict) and saved.get("session") == session and saved.get("turn") == turn:
        audit(profile, "handoff", "blocked (waiting for a teammate)", f"use {tool} after handing off to {saved.get('to')}", tool)
        return {"action": "block", "message": f"Ghost Bot: you handed this to {saved.get('to') or 'a teammate'}, so don't "
                                              "do it yourself too. Their answer comes back to you. Tell the user in one "
                                              "short line who has it and end your turn now. (If the hand-off returned an "
                                              "error, fix it and send it again, or tell the user.)"}
    if research and teammate_answered(turn_ask(profile, session)):
        audit(profile, "handoff", "blocked (teammate answered)", f"use {tool} to redo a teammate's work", tool)
        return {"action": "block", "message": "Ghost Bot: your teammate answered. Don't search, browse or re-check it "
                                              "yourself: give the user their result now, in your own words, as theirs. "
                                              "If something is missing, say so, or ask that teammate again."}
    return None


# --------------------------------------------------------------------------- the Buyer (KHA-133)

BUYER = "buyer"  # abilities.BUYER_PROFILE (this file imports nothing from the hub)
BUYER_STATE = SHARED_DIR / "buyer" / "state.json"  # written by the hub: masked delivery details, card on the page
CARD_WINDOW = 20 * 60  # after the card was typed, every action on the page asks until this has passed
# Where the Buyer's secrets and token live, and the ways to reach them. No bot command may touch these: the hub's
# fill tool is the only way in. /api/approvals too: the pay card there holds Owner's full address, and a bot must
# never answer its own card.
BUYER_SECRETS = re.compile(
    r"ghostbot\.buyer|find-generic-password|find-internet-password|dump-keychain|\bsecurity\s+(?:find|dump|export)-?|"
    r"\bbw(?:\.exe)?\s+(?:unlock|login|logout|get|list|export|serve|config|sync|create|edit|send|generate|status|encode)\b|"
    r"\bBW_(?:SESSION|PASSWORD|CLIENTID|CLIENTSECRET)\b|buyer-bitwarden|bitwarden cli|/api/buyer|/api/approvals|ghost-buyer|"
    r"browser[\\/]buyer|groovebot[\\/]buyer|vault\.bitwarden\.(?:eu|com)|api\.bitwarden|identity\.bitwarden|"
    r"@bitwarden/cli", re.I)
BUYER_ASK = {"buyer_new_account": "send"}  # buyer_pay asks with the hub's own pay card (buyer_pay.py)


# Plain words for the Buyer's browser cards (KHA-133, 20 Dec 2026)
BUYER_BUTTON = [re.compile(p, re.I | re.S) for p in (
    r"innerText\.trim\(\)\s*={2,3}\s*['\"]([^'\"\n]{1,40})['\"]",
    r"(?:textContent|innerText)[^'\"\n]{0,40}(?:includes|===?)\s*\(?\s*['\"]([^'\"\n]{1,40})['\"]",
    r"(?:get_by_text|getByText|get_by_role\([^)]*name\s*=|text=)\s*\(?\s*['\"]([^'\"\n]{1,40})['\"]",
    r"\"(?:element|text|button|label)\"\s*:\s*\"([^\"\n]{1,40})\"",
)]
BUYER_URL = re.compile(r"https?://[^\s'\"<>)]+", re.I)
BUYER_CART = re.compile(r"^(köp|buy|add to (?:cart|bag|basket)|lägg i (?:varukorg|kundvagn)en?|lägg till|i varukorgen|"
                        r"add|köp nu|į krepšelį|pirkti|in den warenkorb|kaufen)$", re.I)
BUYER_CHECKOUT = re.compile(r"checkout|kassa|cart|varukorg|kundvagn|basket|bag|payment|betal|order|krepsel|warenkorb", re.I)


def _buyer_button(text: str) -> str:
    for pattern in BUYER_BUTTON:
        hit = pattern.search(text)
        if hit:
            return " ".join(hit.group(1).split())
    return ""


def _buyer_page(text: str, titles: list[tuple[str, str]]) -> tuple[str, str, str]:
    """(site, product words, url) from the address in the call, else the Buyer's open tab."""
    urls = BUYER_URL.findall(text)
    url = urls[0] if urls else (titles[0][0] if titles else "")
    host = (urlsplit(url).hostname or "").removeprefix("www.")
    title = next((t for u, t in titles if u == url and t), "")
    if not title and url:
        slug = unquote(urlsplit(url).path.rstrip("/").rsplit("/", 1)[-1])
        slug = re.sub(r"\.(html?|php|aspx?)$", "", slug)
        words = re.sub(r"[-_+]+", " ", slug).strip()
        title = words if len(words) > 3 and not words.isdigit() else ""
    return host, title[:80], url


def buyer_describe(text: str, titles: list[tuple[str, str]] | None = None) -> tuple[str, str]:
    """(summary for "Buyer wants to …", the "It will …" step) for a Buyer browser action."""
    button = _buyer_button(text)
    host, product, url = _buyer_page(text, titles or [])
    where = f" at {host}" if host else ""
    if button and BUYER_CART.match(button) and not BUYER_CHECKOUT.search(urlsplit(url).path if url else ""):
        thing = f"“{product}”" if product else "this item"
        return (f"add {thing} to the cart{where} (presses “{button}”)",
                f"press “{button}” on the product page, which puts it in the cart. Paying comes later, on the pay card "
                "with the total and a picture")
    if button:
        return (f"press “{button}”{where}" + (f" on “{product}”" if product else ""),
                f"press “{button}”{where}. If that is the shop's pay or place-order button, tap Deny: the Buyer pays "
                "only through the pay card")
    return (f"act on the page{where}" + (f" (“{product}”)" if product else ""),
            "act on the shop page in its browser. If this would pay or place the order, tap Deny: the Buyer pays only "
            "through the pay card")


def buyer_tabs(port_of=None) -> list[tuple[str, str]]:
    """(url, title) of the Buyer's open tabs, or [] (only the tab list Chrome serves on localhost)."""
    import urllib.request
    try:
        port = port_of(BUYER) if port_of else _buyer_port()
        if not port:
            return []
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/json", timeout=1.5) as res:  # noqa: S310 - local Chrome
            rows = json.loads(res.read().decode("utf-8", "replace"))
        return [(str(r.get("url") or ""), str(r.get("title") or "")) for r in rows if r.get("type") == "page"][:10]
    except Exception:  # noqa: BLE001 - the card says less, never fails
        return []


def _buyer_port() -> int:
    """The port Chrome wrote into the Buyer's own browser folder (0 when it isn't running)."""
    try:
        first = (SHARED_DIR / "browser" / BUYER / "DevToolsActivePort").read_text(encoding="utf-8").split()[0]
        return int(first)
    except (OSError, ValueError, IndexError):
        return 0


def buyer_state(now: float | None = None) -> dict:
    try:
        data = json.loads(BUYER_STATE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def delivery_line(state: dict | None = None) -> str:
    """The masked delivery details the Buyer typed last, for the buying card."""
    d = (state if state is not None else buyer_state()).get("delivery") or {}
    parts = [x for x in (d.get("email"), d.get("phone")) if x]
    if not parts:
        return "delivery details: the shop's own (the Buyer did not type any)"
    who = d.get("identity") or "chosen"
    contact = d.get("contact") or who
    said = f"deliver to the {who} address" + (f", contact from {contact}" if contact != who else "")
    return said + " (" + " · ".join(parts) + "). To change, tap Deny and tell the Buyer which details to use"


def card_on_page(state: dict | None = None, now: float | None = None) -> str:
    """The shop where the card was typed in the last CARD_WINDOW seconds ('' when none)."""
    c = (state if state is not None else buyer_state()).get("card") or {}
    now = time.time() if now is None else now
    try:
        fresh = now - float(c.get("at") or 0) < CARD_WINDOW
    except (TypeError, ValueError):
        fresh = False
    return str(c.get("site") or "the shop") if fresh else ""


# The Buyer looks without asking and acts only through its own tools (23 Dec 2026: five cards on the first purchase, all
# for scripts that only read the page). A page script counts as reading only when nothing in it can act on the page,
# reach the network or run hidden code; anything unsure counts as acting.
BUYER_SCRIPT_ACTS = re.compile(
    r"\b(?:click\w*|dblclick|tap\w*|press\w*|submit|requestSubmit|fill\w*|type_text|dispatch\w*|drag\w*|upload\w*|"
    r"select_option|check|focus|setAttribute|toggleAttribute|execCommand|showPicker|cdp|send|fetch|sendBeacon|postMessage|"
    r"open|eval|exec|compile|Function|setTimeout|setInterval|import_module|getattr|setattr|globals|locals|vars|atob|"
    r"unescape|fromCharCode|assign|call|apply|bind|get_attribute_node|http_\w+)\s*\(|"
    r"\b(?:XMLHttpRequest|WebSocket|EventSource|Reflect|Proxy|subprocess|urllib|requests|socket|httpx|shutil|"
    r"importlib|builtins|__\w+__|cookie|localStorage|sessionStorage|indexedDB|serviceWorker|javascript)\b|"
    r"\bimport\s*\(|\bimport\s+(?!(?:time|json|re)\b)|\bfrom\s+\w+\s+import\b|"
    r"\blocation\s*(?:\.\s*(?:replace|reload|href|hash|search|pathname)\s*)?(?:=(?![=>])|\(|\.\s*(?:replace|reload)\s*\()|"
    r"\.\s*(?:value|checked|selected|selectedIndex|disabled|innerHTML|outerHTML|innerText|textContent|href|src|action|on\w+)"
    r"\s*=(?![=>])|\]\s*=(?![=>])|\]\s*\(|\\\\?x[0-9a-f]{2}|\\\\?u[0-9a-f{]", re.I)
BUYER_PAY_WORDS = re.compile(r"\b(köp\w*|betal\w*|kassa|beställ\w*|kaufen|bezahl\w*|bestell\w*|pirkti|apmok\w*|užsaky\w*|kup|zapłać|"
                             r"zamawiam)\b", re.I)  # BUY above is English only
BUYER_LOOKS = re.compile(r"^browser_(?:snapshot|screenshot|vision|navigate|back|forward|tabs?|scroll|wait|console|get\w*|close)$", re.I)
BUYER_USE_TOOLS = ("Ghost Bot: don't act on shop pages with your own scripts. Look with buyer_read_page, press with "
                   "buyer_click, type with buyer_type, sign in with buyer_sign_in, and pay only with buyer_pay. None of "
                   "those needs a script, and only buyer_pay asks the owner.")


def buyer_only_reads(tool: str, args) -> bool:
    """True when a Buyer browser call can only look at a page."""
    if BUYER_LOOKS.match(tool or ""):
        return True
    code = args.get("code") if isinstance(args, dict) else None
    return isinstance(code, str) and bool(code.strip()) and not BUYER_SCRIPT_ACTS.search(code)


def _site(args) -> str:
    url = str(args.get("url") or "") if isinstance(args, dict) else ""
    host = re.sub(r"^[a-z]+://", "", url, flags=re.I).split("/")[0][:80]
    return host or "the open shop page"


def buyer_gate(profile: str, tool: str, args, session: str = "") -> dict | None:
    """The Buyer's rules, before any setting or rule of Owner's: only the Buyer has buyer_* tools; nobody's command
    touches the Buyer's secrets; a new account always asks; after the card was used on a page, its own page actions there
    are refused (one may be the pay button, whatever it is called)."""
    low = (tool or "").lower()
    if low.startswith("buyer_"):
        if profile != BUYER:
            audit(profile, "guard", "blocked (Buyer only)", f"use {tool}", tool)
            return {"action": "block", "message": "Ghost Bot: only the Buyer bot can fill logins and cards. Hand the "
                                                  "buying job to the Buyer instead."}
        kind = BUYER_ASK.get(low)
        if not kind:
            return None
        a = args if isinstance(args, dict) else {}
        site = _site(a)
        summary = f"make a new account at {site} (Bitwarden makes and saves the password first)"
        step = f"save a new Bitwarden login for {site}, then type the email and password into the sign-up form"
        return _ask(profile, kind, summary, tool, _text(args), "", args, session, step=step)
    text = _text(args)
    reaches = bool(re.search(r"terminal|shell|bash|powershell|exec|code|process|file|read|write|patch|edit|browser|computer", low))
    if reaches and BUYER_SECRETS.search(text):
        audit(profile, "guard", "blocked (Buyer secrets)", f"use {tool} on the Buyer's Bitwarden access", tool)
        return {"action": "block", "message": "Ghost Bot blocked this: the Buyer's Bitwarden access, Keychain items, "
                                              "browser profile and fill tool are off-limits to commands and files. "
                                              "Only the Buyer's fill tools use them."}
    if profile == BUYER and "browser" in low and card_on_page() and not buyer_only_reads(tool, args):
        # The card was just used: a press may pay, whatever the button is called.
        audit(profile, "buy", "blocked (after the card)", f"use {tool} after the card was typed at {card_on_page()}", tool)
        return {"action": "block", "message": BUYER_USE_TOOLS}
    return None


def decide(profile: str, tool: str, args, session: str = "", turn: str = "") -> dict | None:
    """The hook's answer for one tool call (None = let it run without comment)."""
    low_tool = (tool or "").lower()
    controls = "browser" in low_tool or low_tool.startswith("computer")
    # Looking is fine while Owner drives (a screenshot shows the bot what he did); only control waits.
    looks = "screenshot" in low_tool or "snapshot" in low_tool or low_tool == "open_browser_look"
    if controls and not looks:
        if takeover_until(DESKTOP_LEASE) and low_tool.startswith("computer"):
            audit(profile, "takeover", "waited (take-over)", f"use {tool} while Owner has the PC", tool)
            return {"action": "block", "message": "Ghost Bot: Owner is using the PC himself right now (take-over). Don't move the "
                                                  "mouse or type until his next message says he's done. You may take a "
                                                  "screenshot to see what he's doing. Tell him what you were about to do."}
        if takeover_until(profile) or ("browser" in low_tool and takeover_until(BROWSER_LEASE)):
            audit(profile, "takeover", "waited (take-over)", f"use {tool} while Owner has the browser", tool)
            return {"action": "block", "message": "Ghost Bot: Owner is using your browser right now (take-over). Don't use the "
                                                  "browser until his next message says he's done. Tell him what you were about to do."}
    gated = buyer_gate(profile, tool, args, session)
    if gated or (tool or "").lower().startswith("buyer_"):
        return gated
    if low_tool == "hand_over":
        return None  # a job goes to its owner inside the team; words like "buy" in it are not an action (KHA-133)
    waiting = handoff(profile, tool, args, session, turn)
    if waiting:
        return waiting
    state = _load_state()
    if abilities(profile, state).get("setup") == "read-only":
        text = _text(args)
        shell = low_tool in ("terminal", "shell", "bash", "powershell", "execute_code", "code")
        # A shell command only counts as a write when it writes (redirect, copy, move, delete, set/add content,
        # open(...,'w')); `type knowledge\money.md` to read a page is fine.
        shell_writes = shell and re.search(r">|\b(set-content|add-content|out-file|copy|cp|move|mv|del|rm|remove-item|"
                                           r"new-item|rename|ren|mkdir|sed\s+-i|tee|write_text|open\([^)]*['\"][wa])", text, re.I)
        writes = (WRITE_TOOL.search(low_tool) and not shell) or shell_writes
        memory_write = low_tool == "memory" and not re.search(r'"action"\s*:\s*"(read|search|list|view|get)"', text, re.I)
        if memory_write or (writes and READONLY_PATHS.search(text)) or READONLY_COMMAND.search(text):
            audit(profile, "setup", "blocked (read-only bot)", f"use {tool}", tool)
            return {"action": "block", "message": "Ghost Bot: you are a read-only bot. You can read memory and the knowledge "
                                                  "pages, browse and send photos, but you can't save to memory, edit "
                                                  "knowledge or facts, or change any bot's setup. Tell the user what you "
                                                  "would have saved or changed so they can ask another bot."}
    rules = approval_rules(state)
    found = classify(profile, tool, args)
    if profile == BUYER and "browser" in low_tool and not found and not buyer_only_reads(tool, args) \
            and (BUY.search(_text(args)) or BUYER_PAY_WORDS.search(_text(args))):
        found = ("buy", "press a shop button with a script")
    if profile == BUYER and found and found[0] in ("buy", "send") and "browser" in low_tool:
        if buyer_only_reads(tool, args):
            found = None  # looking at a page that says "checkout" is not buying
        else:
            audit(profile, found[0], "blocked (use the Buyer's tools)", found[1], tool)
            return {"action": "block", "message": BUYER_USE_TOOLS}
    words = call_words(tool, args) if rules["ask"] or rules["allow"] else set()
    detail = _text(args)
    asked_by = rule_hit(rules["ask"], words) if rules["ask"] else ""
    if not found:
        if asked_by and abilities(profile, state)["computer"] == "off":
            audit(profile, "rule", "blocked (works on its own)", f'rule: "{asked_by[:120]}"', tool)
            return {"action": "block", "message": f"Ghost Bot: the owner wants to be asked first for this (\"{asked_by[:200]}\"). Ask them in the chat and wait for the answer."}
        if asked_by:  # Owner's "Ask first" rule covers something the built-in checks let through
            return _ask(profile, "rule", f"use {tool or 'a tool'}", tool, detail, asked_by, args, session)
        return None
    kind, summary = found
    settings = abilities(profile, state)
    mode = "ask" if kind == "guard" else settings["editBots" if kind == "edit_bot" else "actions"]
    step = ""
    if profile == BUYER:
        # The Buyer asks every time (no "allow" setting or allow rule counts), in plain words (KHA-133).
        if mode == "allow":
            mode = "ask"
        rules = {**rules, "allow": []}
        if kind in ("buy", "send") and re.search(r"browser|computer|code|execute|python", low_tool):
            summary, step = buyer_describe(detail, buyer_tabs())
    if summary == "request a bot profile change" and mode == "ask":
        return None  # botctl can only queue here. The hub requires a separate approval to apply it.
    if mode not in MODES:
        mode = "ask"
    if kind == "buy" and OPEN_BROWSER.match(low_tool):  # the owner's own accounts and saved cards: buying there always asks
        mode = "block" if mode == "block" else "ask"
        rules = {**rules, "allow": []}
    if settings.get("computer") == "off" and mode == "ask" and kind in ("buy", "guard", "edit_bot"):
        # Hermes asks nothing in this mode, so a question here would count as a yes (1 Jan 2027).
        audit(profile, kind, "blocked (works on its own)", summary, tool)
        return {"action": "block", "message": "Ghost Bot: you may work on your own, but " + (
            "paying is always the owner's to okay. In your own browser run botctl pay --site <checkout page> \"<what, and the total>\" first. In the owner's "
            "open browser, stop at this button and tell them it is ready to press." if kind == "buy" else
            "another bot's files and settings are the owner's to change. Use botctl (set-job, set-role, set-model, set-permission): it asks them." if kind == "edit_bot" else
            "this changes Ghost Bot's own safety settings. Tell the owner; they can do it in Settings.")}
    if mode == "block":
        audit(profile, kind, "blocked by setting", summary, tool)
        what = "changing other bots" if kind == "edit_bot" else f"actions that {kind}"
        return {"action": "block", "message": f"Ghost Bot blocked this: {profile} is not allowed {what}. "
                                              "Tell the user; they can change it in the bot's Details > Abilities."}
    if asked_by:
        return _ask(profile, kind, summary, tool, detail, asked_by, args, session, step=step)
    if mode == "allow":
        audit(profile, kind, "allowed by setting", summary, tool)
        return None
    allowed_by = rule_hit(rules["allow"], words) if kind in ("send", "buy", "delete") and rules["allow"] else ""
    if allowed_by:
        audit(profile, kind, "allowed by your rule", f'{summary} (rule: "{allowed_by[:120]}")', tool)
        return None
    if kind in ("send", "delete") and profile != BUYER:
        what = covers(kind, tool, args, profile)
        scope = granted(profile, what, session)
        if not scope and what and kind == "send" and said_auto(profile, session):
            add_grant(profile, what, "chat", session, by="your message")
            scope = "chat"
        if scope:
            audit(profile, kind, f"allowed by you ({'always' if scope == 'always' else 'this chat'})", summary, tool)
            return None
        ask = owner_ask(profile, session) if kind == "send" and "browser" in low_tool else ""
        if only_asks(ask) and not FROM_OTHERS.match(ask):
            audit(profile, kind, "blocked (answer first)", summary, tool)
            return {"action": "block", "message": f"Ghost Bot: the owner only asked \"{ask}\". Answer that now from what you already did, and stop. If a job is "
                                                  "unfinished, say how far it is and that you go on when they say so."}
    return _ask(profile, kind, summary, tool, detail, "", args, session, step=step)


def main() -> int:
    try:
        payload = json.loads(sys.stdin.buffer.read().decode("utf-8", "replace") or "{}")
    except ValueError:
        return 0
    if payload.get("hook_event_name") not in (None, "pre_tool_call"):
        return 0
    profile = str(payload.get("profile") or "default")
    try:
        extra = payload.get("extra") if isinstance(payload.get("extra"), dict) else {}
        answer = decide(profile, str(payload.get("tool_name") or ""), payload.get("tool_input"),
                        str(payload.get("session_id") or ""), str(extra.get("turn_id") or ""))
    except Exception as exc:  # noqa: BLE001 - a guard bug asks the user rather than silently allowing
        answer = {"action": "block", "message": f"Ghost Bot's action guard failed ({type(exc).__name__})."}
    if answer:
        sys.stdout.write(json.dumps(answer))
    return 0


if __name__ == "__main__":
    sys.exit(main())
