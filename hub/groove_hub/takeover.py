"""Browser take-over: Owner sees a bot's own browser live in the app and taps and types in it himself.

For the moments a bot can't or mustn't go on alone: a password, a 2-step code, an "I'm not a robot" check.
Hermes runs each bot's browser as a real Chrome with a DevTools port (`--remote-debugging-port=0`), and Chrome
writes that port into `DevToolsActivePort` in its user data folder. The hub reads it, opens the page's DevTools
connection on 127.0.0.1, streams screenshots (`Page.startScreencast`, JPEG) to one viewer over the hub's own
token-checked WebSocket and turns the viewer's taps and keys into `Input.*` events. Nothing is patched in Hermes.

While someone watches, a lease file (see guard.TAKEOVER_DIR) makes the bot's own browser and desktop tools wait.
It is renewed while the viewer is connected, kept a few minutes after a drop (switching to an authenticator app
on the phone closes the connection), and removed when Owner taps Done.

With ?watch=1 the viewer only watches (WatchSession, KHA-114): no lease, the bot keeps going, input is ignored and
the picture follows the page the bot is on. On a Mac the bots' Chrome runs hidden, so this is where Owner sees it.

With ?mode=desktop the same viewer drives the whole Windows desktop instead (desktop.py), and every bot's
computer tools wait while their screenshots still work, so a bot can look at what Owner did.

A viewer that sends nothing for IDLE seconds is stopped, so a forgotten phone doesn't keep streaming; the lease
stays for GRACE like a dropped connection, and "Continue" in the app picks it up again.

What the viewer sends (JSON):  {t:"click"|"down"|"up"|"move", x, y, button?}  (x, y from 0 to 1 over the picture)
                                {t:"wheel", x, y, dx?, dy}   {t:"text", text}   {t:"key", key}   {t:"copy"}
                                {t:"back"} {t:"reload"} {t:"tab", id}   {t:"ack", n}   {t:"done"}
                                {t:"size", w, h}  (the room for a phone-sized page)   {t:"zoom", on}
What it gets:                   {type:"frame", data, w, h, n}   {type:"tabs", tabs, current, browser, mode}
                                {type:"clipboard", text}   {type:"idle", text}   {type:"info"|"error", text}
"""
from __future__ import annotations

import asyncio
import base64
import contextlib
import json
import os
import time
from collections.abc import Callable
import urllib.request
from pathlib import Path
from threading import Lock
from urllib.parse import quote, urlsplit

from . import abilities
from . import desktop
from . import guard as action_guard
from .config import profile_home

RENEW = 300  # seconds the lease lasts from the viewer's last sign of life
GRACE = 180  # how long a dropped viewer keeps the browser (switching apps on the phone drops it)
# On the Mac or PC a closed take-over window is not coming back from an authenticator app: the bot gets its browser
# back almost at once (Owner, 19 Dec 2026: after he closed the take-over the bots kept saying it was in take-over mode).
GRACE_DESKTOP = 10
# A dot that shows where the bot points and clicks, drawn inside the page so the live picture carries it (Owner,
# 19 Dec 2026: "i can't see where its mouse is"). The page's own mouse events move it, and those are the bot's: CDP
# input arrives as real events. pointer-events:none, so it never catches a click; added once per page.
CURSOR_JS = r"""(() => { if (window.__ghostCursor) return; window.__ghostCursor = 1;
  const add = () => { if (!document.documentElement || document.getElementById('__ghost_cursor')) return;
    const d = document.createElement('div'); d.id = '__ghost_cursor';
    d.style.cssText = 'position:fixed;left:-40px;top:-40px;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;' +
      'background:rgba(255,140,40,.85);box-shadow:0 0 0 3px rgba(255,255,255,.85),0 2px 8px rgba(0,0,0,.45);z-index:2147483647;' +
      'pointer-events:none;transition:left .12s ease-out,top .12s ease-out,transform .12s;';
    document.documentElement.appendChild(d); };
  const at = (x, y, press) => { add(); const d = document.getElementById('__ghost_cursor'); if (!d) return;
    d.style.left = x + 'px'; d.style.top = y + 'px';
    if (press) { d.style.transform = 'scale(.6)'; setTimeout(() => { d.style.transform = ''; }, 180); } };
  addEventListener('mousemove', (e) => at(e.clientX, e.clientY, false), true);
  addEventListener('mousedown', (e) => at(e.clientX, e.clientY, true), true);
  addEventListener('click', (e) => { let x = e.clientX, y = e.clientY;
    if (!x && !y && e.target && e.target.getBoundingClientRect) { const r = e.target.getBoundingClientRect(); x = r.left + r.width / 2; y = r.top + r.height / 2; }
    at(x, y, true); }, true);
  addEventListener('focusin', (e) => { const t = e.target; if (!t || !t.getBoundingClientRect || t === document.body) return;
    const r = t.getBoundingClientRect(); if (r.width) at(r.left + Math.min(r.width / 2, 24), r.top + r.height / 2, false); }, true);
})()"""
IDLE = 150  # no tap, key or scroll for this long: the stream stops
WATCH_IDLE = 600  # a watch-only view stops after this long, so a forgotten window doesn't stream all day
# What "Copy to Phone" takes: the selected text, or in a text field its selection (or all of it).
COPY_JS = """(() => { const s = String(window.getSelection() || ''); if (s) return s;
  const el = document.activeElement; if (!el || typeof el.value !== 'string') return '';
  const a = el.selectionStart, b = el.selectionEnd; return (a != null && b > a) ? el.value.slice(a, b) : el.value })()"""

KEYS = {  # key: (code, windowsVirtualKeyCode, text typed on keyDown)
    "Enter": ("Enter", 13, "\r"), "Backspace": ("Backspace", 8, ""), "Tab": ("Tab", 9, ""),
    "Escape": ("Escape", 27, ""), "Delete": ("Delete", 46, ""), "ArrowLeft": ("ArrowLeft", 37, ""),
    "ArrowRight": ("ArrowRight", 39, ""), "ArrowUp": ("ArrowUp", 38, ""), "ArrowDown": ("ArrowDown", 40, ""),
    "Home": ("Home", 36, ""), "End": ("End", 35, ""), "PageUp": ("PageUp", 33, ""), "PageDown": ("PageDown", 34, ""),
}


# --------------------------------------------------------------------------- lease

def _lease_file(profile: str) -> Path:
    return action_guard.TAKEOVER_DIR / f"{profile}.json"


def hold(profile: str, seconds: float = RENEW, *, owner: str = "") -> None:
    action_guard.TAKEOVER_DIR.mkdir(parents=True, exist_ok=True)
    tmp = _lease_file(profile).with_suffix(".tmp")
    tmp.write_text(json.dumps({"until": time.time() + seconds, "owner": owner}), encoding="utf-8")
    os.replace(tmp, _lease_file(profile))


def release(profile: str) -> None:
    with contextlib.suppress(OSError):
        _lease_file(profile).unlink()


def owns_shared_lease(profile: str) -> bool:
    try:
        data = json.loads(_lease_file(action_guard.BROWSER_LEASE).read_text(encoding="utf-8"))
        return data.get("owner") == profile and float(data["until"]) > time.time()
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return False


def held(profile: str) -> bool:
    return bool(action_guard.takeover_until(profile)) or owns_shared_lease(profile)


# --------------------------------------------------------------------------- finding the bot's browser

def _candidates(profile: str) -> list[Path]:
    home = profile_home(profile)
    dirs = [home / "browser-profile", home / "cache" / "browser" / "chromium",
            home / "bot-desktop" / "browser-profile"]
    from .config import STATE_DIR  # %LOCALAPPDATA%\GrooveBot on Windows, ~/Library/Application Support/GrooveBot on a Mac
    dirs.append(STATE_DIR / "browser" / (profile or "default"))
    with contextlib.suppress(Exception):
        pinned = abilities.browser_state(profile).get("dir")
        if pinned and abilities.browser_state(profile).get("mode") == "own":
            dirs.append(Path(pinned))
    found: dict[Path, float] = {}
    for d in dirs:
        for f in (d / "DevToolsActivePort", *d.glob("*/DevToolsActivePort")):
            with contextlib.suppress(OSError):
                if f.is_file():
                    found[f] = f.stat().st_mtime
    return sorted(found, key=found.__getitem__, reverse=True)


def _get_json(port: int, path: str, timeout: float = 1.5):
    with urllib.request.urlopen(f"http://127.0.0.1:{port}{path}", timeout=timeout) as res:  # noqa: S310 - loopback only
        return json.loads(res.read().decode("utf-8", "replace"))


def _port_for(marker: Path) -> int | None:
    try:
        port_line, browser_path, *_ = marker.read_text(encoding="utf-8-sig").splitlines()
        port = int(port_line)
        if urlsplit(_get_json(port, "/json/version", timeout=1.0).get("webSocketDebuggerUrl", "")).path == browser_path:
            return port
    except (OSError, ValueError):
        pass
    return None


def shared_browser_port(profile: str) -> int | None:
    return _port_for(abilities.browser_dir(profile) / "DevToolsActivePort")


class BrowserActivity:
    """Live tool events only. An open Chrome, a URL or a busy chat is not evidence of use."""

    def __init__(self):
        self.turns = {}  # (profile, session) -> last browser step (monotonic)
        self.shared = {}  # browser directory -> (turn, generation); never resume a displaced viewer

    def observe(self, profile: str, event: dict) -> None:
        kind = event.get('type')
        data = event.get('payload') if isinstance(event.get('payload'), dict) else event
        sid = str(event.get('session_id') or data.get('session_id') or '')
        key = (profile, sid)
        if kind in ('message.start', 'message.complete', 'error', 'gateway.error'):
            for turn in list(self.turns):
                if turn == key or (not sid and turn[0] == profile):
                    self.turns.pop(turn)
            return
        if kind != 'tool.start':
            return
        name = str(data.get('tool_name') or data.get('name') or '')
        if not name.startswith('browser_') or name in ('browser_vault', 'browser_close'):
            if name == 'browser_close':
                self.turns.pop(key, None)
            return
        directory = abilities.browser_dir(profile)
        previous = self.shared.get(directory)
        if not previous or previous[0] != key or key not in self.turns:
            self.shared[directory] = (key, object())
        self.turns[key] = time.monotonic()

    def permit(self, profile: str, shared: bool) -> Callable[[], bool]:
        """Bind a viewer to one turn. Check again after I/O and before each frame."""
        directory = abilities.browser_dir(profile)
        owner = self.shared.get(directory)
        if shared:
            if not owner or owner[0][0] != profile:
                return lambda: False
            key = owner[0]
        else:
            key = max((k for k in self.turns if k[0] == profile), key=self.turns.__getitem__, default=None)
        if key not in self.turns:
            return lambda: False
        return lambda: (not shared or self.shared.get(directory) is owner) and \
            time.monotonic() - self.turns.get(key, float('-inf')) < WATCH_IDLE


    def in_use_by(self, profile: str) -> str:
        """Another bot whose live turn is on this bot's browser right now, or ""."""
        owner = self.shared.get(abilities.browser_dir(profile))
        if not owner or owner[0][0] == profile or time.monotonic() - self.turns.get(owner[0], float('-inf')) >= WATCH_IDLE:
            return ""
        return owner[0][0]


async def chat_browser(profile: str, activity: BrowserActivity):
    """A pinned shared directory can be discovered by BOTH port lookups."""
    private, common = await asyncio.gather(asyncio.to_thread(browser_port, profile),
                                           asyncio.to_thread(shared_browser_port, profile))
    shared = bool(common and (not private or private == common))
    current = activity.permit(profile, shared)
    port = private or common
    return port if not shared or current() else None, shared, current


def browser_port(profile: str) -> int | None:
    """Find a live Chrome owned by the profile, including Hermes' fallback browser."""
    for marker in _candidates(profile):
        port = _port_for(marker)
        if port:
            return port
    return None


def no_browser_reason(profile: str) -> str:
    """A clear message for the take-over when the bot's browser can't be found (Owner, 27 Nov 2026). The common
    cause is "own Chrome profile": Chrome locks a profile that is already open, so a second debug-enabled instance
    can't attach, and the bot's page opens in the Chrome Ghost Bot can't see."""
    with contextlib.suppress(Exception):
        if abilities.browser_state(profile).get("mode") == "chrome":
            return ("This bot is set to use your own Chrome profile, and Chrome locks a profile that is already open, "
                    "so Ghost Bot can't open it for the take-over. Close Chrome first, or switch the bot to the shared "
                    "Ghost Bot browser in its Abilities, then try again.")
    return "The bot's browser isn't open. Ask it to open the page first, then try again."


START_PAGE = "https://www.google.com/"


async def own_takeover(profile: str, activity: BrowserActivity, page: str = "") -> tuple[int | None, str | None, str]:
    """(port, page id, bot in the way) for a take-over the owner opened himself. The bot has ended its turn by then, that is how
    it hands over, and its Chrome closes when it is idle: open it again where the bot was. Only another bot at work in the
    same browser stops it (27 Dec 2026: every card without a site was refused)."""
    private, common = await asyncio.gather(asyncio.to_thread(browser_port, profile), asyncio.to_thread(shared_browser_port, profile))
    port = private or common
    if (not port or port == common) and (other := activity.in_use_by(profile)):
        return None, None, other
    if port:
        found = None
        with contextlib.suppress(Exception):
            found = await asyncio.to_thread(pick_page, port, page)
        if found:
            return port, found, ""
    try:
        page = abilities.https_browser_url(page)
    except ValueError:
        page = START_PAGE
    port, found = await asyncio.to_thread(signin_page, profile, page)
    return port, found, ""


def new_tab(port: int, url: str = START_PAGE) -> str:
    request = urllib.request.Request(f"http://127.0.0.1:{port}/json/new?{quote(url, safe='')}", method="PUT")
    with urllib.request.urlopen(request, timeout=5) as reply:  # noqa: S310 - loopback only
        return json.load(reply)["id"]


def shut_tab(port: int, page_id: str) -> None:
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/close/{quote(page_id, safe='')}", timeout=5):  # noqa: S310 - loopback only
        pass


_signin_lock = Lock()


def signin_page(profile: str, url: str) -> tuple[int, str | None]:
    """Prefer a live tab on the requested site. Restore it in the shared sign-in profile if needed."""
    host = urlsplit(url).hostname
    with _signin_lock:
        port = browser_port(profile)
        shared = shared_browser_port(profile)
        for candidate in dict.fromkeys((port, shared)):
            if not candidate:
                continue
            with contextlib.suppress(OSError, ValueError):
                for page in pages(candidate):
                    if urlsplit(page["url"]).hostname == host:
                        return candidate, page["id"]
        if shared:
            request = urllib.request.Request(f"http://127.0.0.1:{shared}/json/new?{quote(url, safe='')}", method="PUT")
            with urllib.request.urlopen(request, timeout=5) as reply:
                return shared, json.load(reply)["id"]
        abilities.open_browser(profile, url, shared_signin=True)
        deadline = time.monotonic() + 12
        while time.monotonic() < deadline:
            shared = shared_browser_port(profile)
            if shared:
                ready = [page for page in pages(shared) if page["ws"]]
                if ready:
                    return shared, ready[0]["id"]
            time.sleep(0.2)
        raise RuntimeError("The shared sign-in browser did not start.")


def pick_page(port: int, url: str = "") -> str | None:
    """Which tab a take-over opens on when no site was asked for: the page the bot was last on (exact address, then
    the same site), then a tab a bot is driving (bots' tabs carry a horse in the title), then Chrome's first tab.
    Before, it was always Chrome's first tab, which in the shared browser is often another bot's page (Owner,
    4 Dec 2026: "take-over opens the wrong page")."""
    tabs = [t for t in pages(port) if t["ws"]]
    if not tabs:
        return None
    if url:
        exact = next((t for t in tabs if t["url"].split("#")[0] == url.split("#")[0]), None)
        if exact:
            return exact["id"]
        host = urlsplit(url).hostname
        same = next((t for t in tabs if host and urlsplit(t["url"]).hostname == host), None)
        if same:
            return same["id"]
    driven = next((t for t in tabs if "🐴" in t["title"]), None)
    return (driven or tabs[0])["id"]


def pages(port: int) -> list[dict]:
    items = _get_json(port, "/json/list")
    return [{"id": p["id"], "title": (p.get("title") or p.get("url") or "")[:120], "url": (p.get("url") or "")[:500],
             "ws": p.get("webSocketDebuggerUrl") or ""}
            for p in items if p.get("type") == "page" and not str(p.get("url") or "").startswith(("devtools://", "chrome-extension://"))]


def browser_name(port: int) -> str:
    """"Chrome", "Edge"..., with "hidden window" for a headless one, from the browser's own version string."""
    with contextlib.suppress(Exception):
        info = _get_json(port, "/json/version")
        raw = str(info.get("Browser") or "")
        agent = str(info.get("User-Agent") or "")
        name = "Edge" if "Edg/" in agent else "Brave" if "Brave" in raw else "Chrome" if "Chrome" in raw else raw.split("/")[0] or "Browser"
        return f"{name} (hidden window)" if raw.startswith("Headless") or "HeadlessChrome" in agent else name
    return "Browser"


# --------------------------------------------------------------------------- one viewer

async def _connect(url: str):
    try:
        from websockets.asyncio.client import connect
    except ImportError:  # websockets before 13
        from websockets import connect  # type: ignore[no-redef]
    return await connect(url, max_size=None, open_timeout=5, ping_interval=None)


# A phone-sized page for a take-over from the iPhone: iPhone 15/16 points until the app says how much room it has.
# The live stream ignores the 3x (Chrome sends it at 1x), the sharp stills use it.
PHONE_METRICS = {"width": 393, "height": 760, "deviceScaleFactor": 3, "mobile": True}


def phone_metrics(w=None, h=None) -> dict:
    """The page size for the phone's own viewing area, so the picture fills it without bars at the sides."""
    try:
        w, h = int(float(w)), int(float(h))
    except (TypeError, ValueError, OverflowError):
        return dict(PHONE_METRICS)
    if not (300 <= w <= 1100 and 180 <= h <= 1400):
        return dict(PHONE_METRICS)
    return {**PHONE_METRICS, "width": w, "height": h}


# Says no to a cookie box that covers the page someone is looking at (KHA-151). It only presses a button that plainly
# refuses, inside a box that talks about cookies; it never accepts, and gives up after a few looks.
COOKIE_JS = r"""(() => { if (window.__ghostCookies) return; window.__ghostCookies = 1;
  const NO = /^(only (strictly )?(necessary|essential)( cookies)?|(use |accept |allow )?(only )?(strictly )?(necessary|essential) (cookies )?only|(reject|decline|refuse|deny)( all| optional| non-essential)?( cookies)?|avvisa( alla)?( cookies| kakor)?|neka( alla)?( cookies| kakor)?|(endast|bara) nödvändiga( cookies| kakor)?|(alle )?ablehnen|alle ablehnen|nur notwendige( cookies)?|tout refuser|refuser( tout)?|rechazar( todo| todas)?|rifiuta( tutto| tutti)?|alles weigeren|weigeren|afvis( alle)?|avvis( alle)?)$/i;
  const KNOWN = '#onetrust-reject-all-handler,#CybotCookiebotDialogBodyButtonDecline,#didomi-notice-disagree-button';
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const boxed = (e) => { for (let p = e.parentElement, i = 0; p && p !== document.body && i < 8; p = p.parentElement, i++) {
      const t = p.innerText || ''; if (t.length > 6000) return false; if (/cookie|kakor/i.test(t.replace(e.innerText || '', ''))) return true; } return false; };
  const look = () => { const known = [...document.querySelectorAll(KNOWN)].find(seen); if (known) { known.click(); return true; }
    const b = [...document.querySelectorAll('button,[role=button],input[type=button]')].slice(0, 600)
      .find((e) => NO.test((e.innerText || e.value || '').trim().replace(/\s+/g, ' ')) && seen(e) && boxed(e));
    if (b) { b.click(); return true; } return false; };
  let n = 0; const again = () => { try { if (look()) return; } catch (e) { return; } if (++n < 8) setTimeout(again, 700); };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', again); else again();
})()"""


class Session:
    """One viewer driving one page of one bot's browser."""

    mode = "browser"
    active_leases: set[str] = set()
    # How many pictures may be on the way to the viewer. It moves between these by how long a picture takes to be shown:
    # more hides a long round trip, fewer keeps a slow line from filling up with old pictures (KHA-151).
    WINDOW = (1, 6)
    FAST, SLOW = 0.22, 0.35  # seconds from sending a picture to hearing it was shown
    LOST = 3.0  # an answer that never came: carry on after this
    MIN_GAP = 0.0  # seconds between two pictures (the small preview needs fewer)
    CAST = {"format": "jpeg", "quality": 62, "maxWidth": 1280, "maxHeight": 1280, "everyNthFrame": 1}
    QUIET = 0.15  # the page has stood still this long: send it sharp
    SCROLLING = 0.25  # this long after the last scroll step the viewer may still be dragging
    front = True  # bring the page to the front when it opens (a watcher leaves the bot's tabs alone)
    idle_after = IDLE
    STILL_WAIT = 2.0  # a page that is loading can keep a sharp still waiting
    STILL_SLOW = 0.3  # a still that takes longer than this no longer holds back the stream
    INPUT_WAIT = 1.0  # Chrome never answers a touch whose page went away under it: carry on after this

    def __init__(self, viewer, profile: str, port: int, page_id: str | None = None, *, shared: bool = False,
                 phone: bool = False, area: tuple | None = None):
        self.viewer, self.profile, self.port = viewer, profile, port
        self.phone = phone
        self.metrics = phone_metrics(*(area or ()))
        self.page_id = page_id
        self.lease = action_guard.BROWSER_LEASE if shared else profile
        self.page_lock = asyncio.Lock()
        self.browser = ""
        self.last_input = time.time()
        self.idled = False
        self.cdp = None
        self.page: dict = {}
        self.seq = 0
        self.waiting: dict[int, asyncio.Future] = {}
        self.frame: tuple[str, int, int] | None = None
        self.frame_new = asyncio.Event()
        self.viewer_ready = asyncio.Event()
        self.sent = self.shown = 0  # the number of the newest picture sent, and of the newest one shown
        self.sent_at: dict[int, float] = {}
        self.window = 2
        self.cast_data = ""
        self.cast_at = 0.0
        self.changes = 0
        self.moving = self.shooting = False
        self.shot_at = self.shoot_at = -1.0
        self.still: asyncio.Task | None = None
        self.wheel: dict | None = None
        self.wheel_at = -1.0
        self.wheeling: asyncio.Task | None = None
        self.size = (1280, 800)
        self.tasks: list[asyncio.Task] = []
        self.tapped_at = float("-inf")

    async def call(self, method: str, params: dict | None = None, timeout: float = 10.0):
        self.seq += 1
        fut = asyncio.get_running_loop().create_future()
        self.waiting[self.seq] = fut
        await self.cdp.send(json.dumps({"id": self.seq, "method": method, "params": params or {}}))
        try:
            return await asyncio.wait_for(fut, timeout)
        finally:
            self.waiting.pop(self.seq, None)

    async def tell(self, msg: dict) -> None:
        await self.viewer.send_text(json.dumps(msg))

    async def open_page(self, page_id: str | None = None) -> None:
        async with self.page_lock:
            await self._open_page(page_id)

    async def _open_page(self, page_id: str | None) -> None:
        tabs = [p for p in await asyncio.to_thread(pages, self.port) if p["ws"]]
        if not tabs:
            raise RuntimeError("The bot's browser has no page open.")
        page = next((p for p in tabs if p["id"] == page_id), tabs[0])
        await self.close_cdp()
        self.page = page
        if not self.browser:
            self.browser = await asyncio.to_thread(browser_name, self.port)
        self.cdp = await _connect(page["ws"])
        self.tasks.append(asyncio.create_task(self._read_cdp(self.cdp)))
        if self.front:
            with contextlib.suppress(Exception):
                await self.call("Page.bringToFront")
        if self.phone:
            # Taking over from the iPhone (KHA-114): the page lays out at phone size, so it reads like Safari instead of a
            # tiny desktop page. The override belongs to this DevTools connection only: Chrome drops it when the viewer
            # leaves, and the bot's page goes back to its normal size.
            with contextlib.suppress(Exception):
                await self.call("Emulation.setDeviceMetricsOverride", self.metrics)
                # The page's scrollbar fades out half a second after a drag, which flipped the picture blurry and back.
                await self.call("Emulation.setScrollbarsHidden", {"hidden": True})
        metrics = await self.call("Page.getLayoutMetrics")
        view = metrics.get("cssLayoutViewport") or metrics.get("layoutViewport") or {}
        self.size = (int(view.get("clientWidth") or 1280), int(view.get("clientHeight") or 800))
        await self.call("Page.enable")
        with contextlib.suppress(Exception):  # the bot's pointer, on this page and the pages it opens next
            await self.call("Page.addScriptToEvaluateOnNewDocument", {"source": CURSOR_JS})
            await self.call("Runtime.evaluate", {"expression": CURSOR_JS})
        with contextlib.suppress(Exception):
            await self.call("Page.addScriptToEvaluateOnNewDocument", {"source": COOKIE_JS})
            await self.call("Runtime.evaluate", {"expression": COOKIE_JS})
        self.frame = None
        self.cast_data = ""
        await self.call("Page.startScreencast", self.CAST)
        await self.tell(self._tabs(tabs))
        self.tasks.append(asyncio.create_task(self._first_frame(self.cdp)))

    async def _first_frame(self, cdp) -> None:
        """Chrome only sends screencast pictures when the page paints. A still page in the bots' off-screen window can
        paint nothing for a long time, and the viewer sat on "Opening the bot's browser..." (Owner, 4 Dec 2026: "the
        take-over keeps loading"). If no picture came within a second, take one screenshot and show that."""
        await asyncio.sleep(1.0)
        if self.frame is not None or cdp is not self.cdp:
            return
        with contextlib.suppress(Exception):
            shot = await self.call("Page.captureScreenshot", {"format": "jpeg", "quality": 62}, timeout=6)
            if shot.get("data") and self.frame is None and cdp is self.cdp:
                self._put(shot["data"], *self.size)

    def _put(self, data: str, w: int, h: int) -> None:
        self.frame = (data, w, h)
        self.frame_new.set()

    def _sharp(self) -> dict | None:
        """How to take a sharp still, or None when the stream is sharp enough. Chrome streams a phone-sized page at 1x
        (~400 px stretched over ~1200), but a screenshot of it comes at the full 3x."""
        return {"format": "jpeg", "quality": 70, "optimizeForSpeed": True} if self.phone else None

    def _cast(self, data: str, w: int, h: int) -> None:
        """One picture from the stream. While the page moves the stream itself is sent. A page that changes once (a tap,
        a blinking text cursor) or comes to rest is sent as a sharp still instead, so it never flips blurry and back."""
        if data == self.cast_data:  # Chrome repaints without a change, also right after a screenshot
            return
        # While Chrome takes the sharp still, the stream sends a picture at the still's size too. That is no change of the
        # page, and taking its size would move where taps land.
        odd = (w, h) != ((self.metrics["width"], self.metrics["height"]) if self.phone else self.size)
        if odd and (self.shooting or time.monotonic() - self.shot_at < 0.3):
            return
        if self.shooting:
            self.changes += 1  # the page did change meanwhile: the still is taken again
            if time.monotonic() - self.shoot_at > self.STILL_SLOW:  # a loading page: keep the picture moving (KHA-151)
                self.cast_data = data
                self._put(data, w, h)
            return
        self.cast_data = data
        self.size = (w, h)
        self.changes += 1
        now = time.monotonic()
        # Scrolling counts as moving from its first picture: a screenshot takes a moment, and one in the middle of a drag
        # made the page stutter.
        self.moving = moving = now - self.cast_at < self.QUIET or now - self.wheel_at < self.SCROLLING
        self.cast_at = now
        if moving or not self._sharp():
            self._put(data, w, h)
        if self._sharp() and (self.still is None or self.still.done()):
            self.still = asyncio.create_task(self._sharpen(self.QUIET if moving else 0.0))
            self.tasks.append(self.still)

    async def _sharpen(self, wait: float = 0.0) -> None:
        last = ""
        while True:
            await asyncio.sleep(wait)
            wait = self.QUIET
            now = time.monotonic()
            if now - self.wheel_at < self.SCROLLING or (self.moving and now - self.cast_at < self.QUIET):
                continue
            how, cdp, before = self._sharp(), self.cdp, self.changes
            if not how or cdp is None:
                return
            self.shooting, self.shoot_at = True, time.monotonic()
            try:
                shot = await self.call("Page.captureScreenshot", how, timeout=self.STILL_WAIT)
            except Exception:  # noqa: BLE001 - the page went away or is busy: show what the stream has
                if self.cast_data and cdp is self.cdp:
                    self._put(self.cast_data, *self.size)
                return
            finally:
                self.shooting = False
                self.shot_at = time.monotonic()
            if cdp is not self.cdp:
                return
            data = shot.get("data") or ""
            if before == self.changes or data == last:
                if data:
                    self._put(data, *self.size)
                return
            last = data

    def _tabs(self, tabs: list[dict]) -> dict:
        return {"type": "tabs", "current": self.page.get("id"), "browser": self.browser, "mode": self.mode,
                "tabs": [{k: t[k] for k in ("id", "title", "url")} for t in tabs]}

    async def _read_cdp(self, cdp) -> None:
        with contextlib.suppress(Exception):
            async for raw in cdp:
                msg = json.loads(raw)
                if "id" in msg:
                    fut = self.waiting.get(msg["id"])
                    if fut and not fut.done():
                        if "error" in msg:
                            fut.set_exception(RuntimeError(str(msg["error"].get("message") or "DevTools error")))
                        else:
                            fut.set_result(msg.get("result") or {})
                elif msg.get("method") == "Page.screencastFrame":
                    p = msg["params"]
                    meta = p.get("metadata") or {}
                    w, h = int(meta.get("deviceWidth") or self.size[0]), int(meta.get("deviceHeight") or self.size[1])
                    if cdp is self.cdp:
                        self._cast(p["data"], w, h)
                    await cdp.send(json.dumps({"id": 0, "method": "Page.screencastFrameAck",
                                               "params": {"sessionId": p["sessionId"]}}))
                elif msg.get("method") == "Page.frameNavigated" and not (msg["params"].get("frame") or {}).get("parentId"):
                    with contextlib.suppress(Exception):
                        tabs = await asyncio.to_thread(pages, self.port)
                        await self.tell(self._tabs(tabs))
        if cdp is self.cdp:
            # An authentication popup or replaced target can leave another valid tab in the same browser.
            self.tasks.append(asyncio.create_task(self._recover_page(cdp)))

    async def _recover_page(self, cdp) -> None:
        await asyncio.sleep(0.35)
        async with self.page_lock:
            if cdp is not self.cdp:
                return
            try:
                await self._open_page(self.page.get("id"))
            except Exception:  # noqa: BLE001 - the viewer can close and reopen the sign-in card
                await self.tell({"type": "error", "text": "The browser closed. Reopen the take-over card to continue."})

    async def _send_frames(self) -> None:
        """Newest picture only, with at most `window` on the way that the viewer hasn't shown yet, so a slow phone never
        lags behind. One at a time capped the stream at one picture per round trip (Owner, 4 Dec 2026: "too slow").
        Counting every answer as "all shown" let the pictures queue up on the line, and the page on the phone was 1 to 2
        seconds old (KHA-151), so each picture has a number and an answer only counts for that one and older ones."""
        while True:
            await self.frame_new.wait()
            while self.sent - self.shown >= self.window:
                self.viewer_ready.clear()
                try:
                    await asyncio.wait_for(self.viewer_ready.wait(), self.LOST)
                except asyncio.TimeoutError:
                    self._acked(self.sent)  # an answer got lost: don't stall for good
                    self.window = self.WINDOW[0]
            self.frame_new.clear()
            data, w, h = self.frame
            self.sent += 1
            self.sent_at[self.sent] = time.monotonic()
            await self.tell({"type": "frame", "data": data, "w": w, "h": h, "n": self.sent})
            if self.MIN_GAP:
                await asyncio.sleep(self.MIN_GAP)

    def _acked(self, n) -> None:
        """The viewer shows picture n. An app from before the numbers sends none: then the newest one counts."""
        n = min(n, self.sent) if type(n) is int else self.sent
        if n <= self.shown:
            return
        took = time.monotonic() - self.sent_at.get(n, time.monotonic())
        self.shown = n
        self.sent_at = {k: v for k, v in self.sent_at.items() if k > n}
        low, high = self.WINDOW
        if took < self.FAST:
            self.window = min(high, self.window + 1)
        elif took > self.SLOW:
            self.window = max(low, self.window - 1)
        self.viewer_ready.set()

    TAB_LOOK = 1.5  # seconds between looks at which tabs are open
    TAB_FOLLOW = 5.0  # a tab that opens this soon after a tap is what the tap opened

    async def _watch_tabs(self) -> None:
        """Keeps the viewer's row of tabs right, and goes along to the tab his tap opened: the picture stayed on the old page,
        so the tap looked dead (Owner, 27 Dec 2026)."""
        seen, told = None, None
        while True:
            await asyncio.sleep(self.TAB_LOOK)
            try:
                tabs = [p for p in await asyncio.to_thread(pages, self.port) if p["ws"]]
            except (OSError, ValueError):
                continue
            ids = {p["id"] for p in tabs}
            fresh = [p for p in tabs if seen is not None and p["id"] not in seen]
            seen = ids
            if fresh and time.monotonic() - self.tapped_at < self.TAB_FOLLOW:
                with contextlib.suppress(RuntimeError, asyncio.TimeoutError, OSError):
                    await self.open_page(fresh[-1]["id"])
            now = [(p["id"], p["title"], p["url"]) for p in tabs]
            if now != told:
                told = now
                with contextlib.suppress(Exception):
                    await self.tell(self._tabs(tabs))

    async def _shut(self, page_id: str) -> None:
        tabs = [p for p in await asyncio.to_thread(pages, self.port) if p["ws"]]
        if not any(p["id"] == page_id for p in tabs):
            return
        rest = [p["id"] for p in tabs if p["id"] != page_id]
        if page_id == self.page.get("id"):  # Chrome quits with its last tab, so there is always one left
            await self.open_page(rest[-1] if rest else await asyncio.to_thread(new_tab, self.port))
        await asyncio.to_thread(shut_tab, self.port, page_id)
        await self.tell(self._tabs([p for p in await asyncio.to_thread(pages, self.port) if p["ws"] and p["id"] != page_id]))

    async def _renew(self) -> None:
        while True:
            hold(self.lease, owner=self.profile)
            await asyncio.sleep(60)

    async def _idle(self) -> None:
        """Stop streaming to a viewer nobody is using (a phone left on the take-over screen)."""
        while True:
            await asyncio.sleep(5)
            if time.time() - self.last_input > self.idle_after:
                self.idled = True
                with contextlib.suppress(Exception):
                    await self.tell({"type": "idle", "text": "Paused because nothing was tapped for a while."})
                with contextlib.suppress(Exception):
                    await self.viewer.close(code=4000)
                return

    def _at(self, msg: dict) -> tuple[float, float]:
        x = min(max(float(msg.get("x") or 0), 0.0), 1.0)
        y = min(max(float(msg.get("y") or 0), 0.0), 1.0)
        return x * self.size[0], y * self.size[1]

    async def _mouse(self, kind: str, msg: dict, **extra) -> None:
        x, y = self._at(msg)
        # A tap that opens a new page often gets no answer, and waiting the full time for it froze the picture and every
        # tap after it for 10 seconds (KHA-151). The touch itself did arrive.
        with contextlib.suppress(asyncio.TimeoutError):
            await self.call("Input.dispatchMouseEvent", {"type": kind, "x": x, "y": y, **extra}, timeout=self.INPUT_WAIT)

    async def _scroll(self) -> None:
        while self.wheel:
            step, self.wheel = self.wheel, None
            with contextlib.suppress(RuntimeError, asyncio.TimeoutError, OSError):
                await self._mouse("mouseWheel", step, deltaX=step["dx"], deltaY=step["dy"])

    async def _resize(self, w, h) -> None:
        """The phone laid out its viewing area: give the page exactly that size."""
        metrics = phone_metrics(w, h)
        if self.phone and metrics != self.metrics:
            shorter, self.metrics = metrics["height"] < self.metrics["height"], metrics
            await self.call("Emulation.setDeviceMetricsOverride", metrics)
            if shorter:  # the phone's keyboard came up: keep the field he types in above it, as Safari does
                await self.call("Runtime.evaluate", {"expression": "document.activeElement?.scrollIntoViewIfNeeded?.()"})

    async def handle(self, msg: dict) -> bool:
        """One viewer message. False ends the session."""
        t = msg.get("t")
        if t not in ("ack", "size"):
            self.last_input = time.time()
        if t not in ("ack", "wheel") and self.wheeling and not self.wheeling.done():
            await self.wheeling  # a tap lands after the scrolling before it
        button = "right" if msg.get("button") == "right" else "left"
        if t in ("click", "up", "key"):
            self.tapped_at = time.monotonic()
        if t == "ack":
            self._acked(msg.get("n"))
        elif t == "done":
            return False
        elif t == "click":
            await self._mouse("mouseMoved", msg)
            await self._mouse("mousePressed", msg, button=button, clickCount=1)
            await self._mouse("mouseReleased", msg, button=button, clickCount=1)
        elif t in ("down", "up"):
            await self._mouse("mousePressed" if t == "down" else "mouseReleased", msg, button=button, clickCount=1)
        elif t == "move":
            await self._mouse("mouseMoved", msg, button="left" if msg.get("pressed") else "none")
        elif t == "wheel":
            self.wheel_at = time.monotonic()
            dx, dy = float(msg.get("dx") or 0), float(msg.get("dy") or 0)
            if self.wheel:  # the page is still busy with the last step: add this one to the next
                dx, dy = dx + self.wheel["dx"], dy + self.wheel["dy"]
            self.wheel = {"x": msg.get("x"), "y": msg.get("y"), "dx": dx, "dy": dy}
            if self.wheeling is None or self.wheeling.done():
                self.wheeling = asyncio.create_task(self._scroll())
                self.tasks.append(self.wheeling)
        elif t == "size":
            await self._resize(msg.get("w"), msg.get("h"))
        elif t == "text":
            text = str(msg.get("text") or "")[:2000]
            if text:
                await self.call("Input.insertText", {"text": text})
        elif t == "key":
            key = str(msg.get("key") or "")
            if key in KEYS:
                code, vk, text = KEYS[key]
                base = {"key": key, "code": code, "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk}
                await self.call("Input.dispatchKeyEvent", {"type": "keyDown" if text else "rawKeyDown", **base,
                                                           **({"text": text} if text else {})})
                await self.call("Input.dispatchKeyEvent", {"type": "keyUp", **base})
        elif t == "copy":
            got = await self.call("Runtime.evaluate", {"expression": COPY_JS,
                                                       "returnByValue": True})
            await self.tell({"type": "clipboard", "text": str((got.get("result") or {}).get("value") or "")[:20000]})
        elif t == "back":
            await self.call("Runtime.evaluate", {"expression": "history.back()"})
        elif t == "reload":
            await self.call("Page.reload")
        elif t == "go":
            # The viewer's address bar (Owner, 4 Dec 2026: he wants to open the page he asked for himself).
            target = str(msg.get("url") or "").strip()[:2048]
            if target and "://" not in target:
                target = "https://" + target
            parts = urlsplit(target)
            if parts.scheme not in ("http", "https") or not parts.hostname or parts.username is not None:
                await self.tell({"type": "error", "text": "Type a web address, for example amazon.co.uk."})
            else:
                await self.call("Page.navigate", {"url": target})
        elif t == "tab":
            await self.open_page(str(msg.get("id") or ""))
        elif t == "newTab":
            await self.open_page(await asyncio.to_thread(new_tab, self.port))
        elif t == "shutTab":
            await self._shut(str(msg.get("id") or ""))
        elif t == "closeTab":
            # Close the page the bot opened for this (Owner, 28 Nov 2026: a Close button in the browser toolbar), then
            # end the viewer. The bot's browser and its other tabs stay open.
            with contextlib.suppress(Exception):
                await self.call("Page.close")
            return False
        return True

    async def close_cdp(self) -> None:
        if self.cdp is not None:
            cdp, self.cdp = self.cdp, None
            with contextlib.suppress(Exception):
                await cdp.send(json.dumps({"id": 0, "method": "Page.stopScreencast"}))
            with contextlib.suppress(Exception):
                await cdp.close()

    async def start(self) -> None:
        await self.open_page(self.page_id)
        if self.front:
            self.tasks.append(asyncio.create_task(self._watch_tabs()))

    async def _act(self, msg: dict) -> bool:
        try:
            return await self.handle(msg)
        except (RuntimeError, asyncio.TimeoutError, OSError) as exc:
            await self.tell({"type": "error", "text": str(exc)[:200] or "The browser didn't answer."})
            return True

    async def _work(self, todo: asyncio.Queue) -> None:
        """Taps, keys and scrolling, one after the other. Ends when one of them ends the session."""
        while await self._act(await todo.get()):
            pass

    async def _listen(self, todo: asyncio.Queue) -> bool:
        """What the viewer sends. An answer to a picture counts at once, never behind a tap on a page that is still busy:
        that stopped the picture. True when he is done."""
        while True:
            try:
                msg = json.loads(await self.viewer.receive_text())
            except ValueError:
                continue
            except Exception:
                if self.idled:  # we closed it ourselves for being idle
                    return False
                raise
            if not isinstance(msg, dict):
                continue
            if msg.get("t") == "ack":
                self._acked(msg.get("n"))
            else:
                todo.put_nowait(msg)
                if msg.get("t") == "done":
                    return True

    async def run(self) -> None:
        if self.lease in self.active_leases:
            await self.tell({"type": "error", "text": "This browser is already open in another take-over viewer."})
            return
        self.active_leases.add(self.lease)
        hold(self.lease, owner=self.profile)
        self.tasks += [asyncio.create_task(self._send_frames()), asyncio.create_task(self._renew()),
                       asyncio.create_task(self._idle())]
        done = False
        try:
            await self.start()
            todo: asyncio.Queue = asyncio.Queue()
            work, listen = asyncio.create_task(self._work(todo)), asyncio.create_task(self._listen(todo))
            self.tasks += [work, listen]
            await asyncio.wait({work, listen}, return_when=asyncio.FIRST_COMPLETED)
            if work.done():
                work.result()  # an unexpected fault still ends the session, as before
                done = True
            else:
                done = listen.result()
                if done:  # what he typed just before Done still goes in, but a stuck page doesn't keep him waiting
                    await asyncio.wait({work}, timeout=1.5)
        finally:
            for task in self.tasks:
                task.cancel()
            await self.close_cdp()
            self.active_leases.discard(self.lease)
            if done:
                release(self.lease)
            else:
                # a dropped or idle phone comes back within a few minutes, or the lease ends; a closed window on the
                # computer gives the browser back to the bot right away
                hold(self.lease, GRACE if self.phone else GRACE_DESKTOP, owner=self.profile)


class WatchSession(Session):
    """Owner only watches the bot's browser (KHA-114): the bot's Chrome runs hidden, so this is where he sees it.
    No lease, so the bot keeps working; taps and keys are ignored (Take over in the app opens a normal Session);
    the view follows the page the bot is on, a new tab included. Any number of viewers can watch at once."""

    front = False
    current: Callable[[], bool] = staticmethod(lambda: True)

    async def tell(self, msg: dict) -> None:
        if self.current():
            await super().tell(msg)
    idle_after = WATCH_IDLE
    FOLLOW = 1.5  # seconds between looks at which tabs the bot has open

    def __init__(self, viewer, profile: str, port: int, page_id: str | None = None, *, small: bool = False):
        """`small`: the little live picture in the chat, with small pictures and at most ten a second. The page always keeps
        the bot's own size: laying it out for the phone changed it under the bot while it worked (KHA-151)."""
        super().__init__(viewer, profile, port, page_id)
        self.small, self.zoomed = small, False
        # A whole desktop page is a big picture: lighter while it moves, and a clear still when it rests.
        self.CAST = {**self.CAST, "quality": 40}
        if small:
            self.MIN_GAP, self.WINDOW = 0.1, (1, 2)
            self.CAST = {**self.CAST, "quality": 60, "maxWidth": 720, "maxHeight": 720}

    def _sharp(self) -> dict | None:
        if self.small:
            return None
        still = {"format": "jpeg", "quality": 75, "optimizeForSpeed": True}
        if not self.zoomed:
            return still
        # Zoomed in on the phone: twice the detail. Taking it changes nothing for the page (no resize, tested).
        return {**still, "clip": {"x": 0, "y": 0, "width": self.size[0], "height": self.size[1], "scale": 2}}

    async def _follow(self) -> None:
        seen = {p["id"] for p in await asyncio.to_thread(pages, self.port)}
        while True:
            await asyncio.sleep(self.FOLLOW)
            if not self.current():
                with contextlib.suppress(Exception):
                    await self.viewer.close(code=4000)
                return
            try:
                tabs = [p for p in await asyncio.to_thread(pages, self.port) if p["ws"]]
            except OSError:
                continue
            new = [p for p in tabs if p["id"] not in seen]
            seen |= {p["id"] for p in tabs}
            if new:
                await self.open_page(new[-1]["id"])
            elif tabs and not any(p["id"] == self.page.get("id") for p in tabs):
                await self.open_page(tabs[0]["id"])

    async def _recover_page(self, cdp) -> None:
        await asyncio.sleep(0.35)
        async with self.page_lock:
            if cdp is not self.cdp:
                return
            try:
                await self._open_page(self.page.get("id"))
            except Exception:  # noqa: BLE001 - the browser closed at the end of the bot's turn
                with contextlib.suppress(Exception):
                    await self.tell({"type": "info", "text": "The bot closed its browser."})
                with contextlib.suppress(Exception):
                    await self.viewer.close(code=4000)

    async def run(self) -> None:
        self.last_input = time.time()
        self.tasks += [asyncio.create_task(self._send_frames()), asyncio.create_task(self._follow()),
                       asyncio.create_task(self._idle())]
        try:
            await self.start()
            while True:
                try:
                    msg = json.loads(await self.viewer.receive_text())
                except ValueError:
                    continue
                except Exception:
                    break
                if not isinstance(msg, dict):
                    continue
                t = msg.get("t")
                if t == "ack":
                    self._acked(msg.get("n"))
                elif t == "done":
                    break
                elif t == "zoom":
                    self.zoomed = bool(msg.get("on"))
                    if self._sharp() and (self.still is None or self.still.done()):
                        self.still = asyncio.create_task(self._sharpen())
                        self.tasks.append(self.still)
                elif t == "tab":
                    with contextlib.suppress(RuntimeError, asyncio.TimeoutError, OSError):
                        await self.open_page(str(msg.get("id") or ""))
        finally:
            for task in self.tasks:
                task.cancel()
            await self.close_cdp()


# --------------------------------------------------------------------------- the whole PC

class DesktopSession(Session):
    """The same viewer on the whole Windows desktop: screenshots out, SendInput in (desktop.py)."""

    mode = "desktop"
    # 4 Dec 2026 (Owner: "slow and blurry"): one screen grabbed and encoded with OpenCV takes ~55 ms at 1600 px, so 12 fps
    # fits with room to spare; 1600 px at quality 72 keeps text readable (1200 px at 55 was blurry).
    FPS = 12
    WIDTH, QUALITY = 1600, 72

    def __init__(self, viewer, profile: str):
        super().__init__(viewer, profile, 0)
        self.lease = action_guard.DESKTOP_LEASE
        self.browser = "Whole PC"
        self.last_jpeg = b""
        self.screens: list = []
        self.screen = 0

    def _tabs_msg(self) -> dict:
        tabs = [{"id": str(i), "title": f"Screen {i + 1}" + (" (main)" if i == 0 else ""), "url": ""} for i in range(len(self.screens))]
        return {"type": "tabs", "current": str(self.screen), "tabs": tabs, "browser": self.browser, "mode": self.mode}

    async def start(self) -> None:
        why = desktop.unavailable()
        if why:
            raise RuntimeError(why)
        self.screens = await asyncio.to_thread(desktop.screens)
        self.tasks.append(asyncio.create_task(self._grab_loop()))
        await self.tell(self._tabs_msg())

    async def _grab_loop(self) -> None:
        warned = False
        looked = float("-inf")
        while True:
            started = time.time()
            try:
                if time.monotonic() - looked > 1:  # locked meanwhile: say so instead of showing the lock screen
                    if why := await asyncio.to_thread(desktop.unavailable):
                        raise RuntimeError(why)
                    looked = time.monotonic()
                rect = self.screens[self.screen] if self.screens else None
                jpeg, w, h = await asyncio.to_thread(desktop.grab, rect, self.WIDTH, self.QUALITY)
                warned = False
                if jpeg != self.last_jpeg:  # an unchanged screen sends nothing
                    self.last_jpeg = jpeg
                    self.frame = (base64.b64encode(jpeg).decode("ascii"), w, h)
                    self.size = (w, h)
                    self.frame_new.set()
            except Exception:  # noqa: BLE001 - a locked screen or UAC prompt: say so once, keep trying
                if not warned:
                    warned = True
                    with contextlib.suppress(Exception):
                        await self.tell({"type": "error", "text": desktop.unavailable() or "The PC's screen can't be read right now."})
            await asyncio.sleep(max(0.05, 1 / self.FPS - (time.time() - started)))

    async def handle(self, msg: dict) -> bool:
        t = msg.get("t")
        if t != "ack":
            self.last_input = time.time()
        if t == "ack":
            self._acked(msg.get("n"))
            return True
        if t == "done":
            return False
        if t == "tab":  # another screen
            with contextlib.suppress(ValueError):
                index = int(str(msg.get("id") or "0"))
                if 0 <= index < len(self.screens):
                    self.screen, self.last_jpeg = index, b""
                    await self.tell(self._tabs_msg())
            return True
        rect = self.screens[self.screen] if self.screens else desktop.virtual()
        x, y = desktop.on_desktop(float(msg.get("x") or 0), float(msg.get("y") or 0), rect)
        button = "right" if msg.get("button") == "right" else "left"
        if t in ("click", "down", "up", "move"):
            await asyncio.to_thread(desktop.mouse, t, x, y, button)
        elif t == "wheel":
            await asyncio.to_thread(desktop.mouse, "wheel", x, y, button, float(msg.get("dx") or 0), float(msg.get("dy") or 0))
        elif t == "text":
            await asyncio.to_thread(desktop.type_text, str(msg.get("text") or "")[:2000])
        elif t == "key":
            await asyncio.to_thread(desktop.key, str(msg.get("key") or ""))
        elif t == "copy":
            await self.tell({"type": "clipboard", "text": (await asyncio.to_thread(desktop.copy_selection))[:20000]})
        return True

# --------------------------------------------------------------------------- a still picture for the card

async def preview(profile: str, mode: str = "browser", big: bool = False, url: str = "") -> bytes | None:
    """One JPEG of the bot's page (or the whole PC). Takes no lease and sends no input.
    `big`: a full-size, higher-quality capture for sending into the chat (botctl snapshot); otherwise a small card thumbnail."""
    if mode == "desktop":
        if desktop.unavailable():
            return None
        main = (await asyncio.to_thread(desktop.screens))[0]
        jpeg, *_ = await asyncio.to_thread(desktop.grab, main, 1600 if big else 640, 75 if big else 55)
        return jpeg
    # The shared Ghost Bot browser too, so the live preview in the chat shows it while this bot works there (KHA-114).
    port = await asyncio.to_thread(browser_port, profile) or await asyncio.to_thread(shared_browser_port, profile)
    if not port:
        return None
    tabs = [t for t in await asyncio.to_thread(pages, port) if t["ws"]]
    if not tabs:
        return None
    # The same tab the take-over opens (the bot's last page), not Chrome's first tab: in the shared browser that is
    # often another bot's page in the background, which paints nothing, so the card's still never loaded.
    chosen = await asyncio.to_thread(pick_page, port, url)
    tab = next((t for t in tabs if t["id"] == chosen), tabs[0])
    cdp = await _connect(tab["ws"])
    quality = 80 if big else 55

    async def shot() -> bytes | None:
        await cdp.send(json.dumps({"id": 1, "method": "Page.captureScreenshot", "params": {"format": "jpeg", "quality": quality}}))
        async for raw in cdp:
            msg = json.loads(raw)
            if msg.get("id") == 1:
                data = (msg.get("result") or {}).get("data")
                return base64.b64decode(data) if data else None
        return None

    try:
        return await asyncio.wait_for(shot(), 8)
    finally:
        with contextlib.suppress(Exception):
            await cdp.close()
