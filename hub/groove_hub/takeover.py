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
                                {t:"back"} {t:"reload"} {t:"tab", id}   {t:"ack"}   {t:"done"}
What it gets:                   {type:"frame", data, w, h}   {type:"tabs", tabs, current, browser, mode}
                                {type:"clipboard", text}   {type:"idle", text}   {type:"info"|"error", text}
"""
from __future__ import annotations

import asyncio
import base64
import contextlib
import json
import os
import time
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
        if abilities.browser_state(profile).get("mode") == "own":
            return ("This bot is set to use your own Chrome profile, and Chrome locks a profile that is already open, "
                    "so Ghost Bot can't open it for the take-over. Close Chrome first, or switch the bot to the shared "
                    "Ghost Bot browser in its Abilities, then try again.")
    return "The bot's browser isn't open. Ask it to open the page first, then try again."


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


# A phone-sized page for a take-over from the iPhone: iPhone 15/16 points, 3x so text is sharp after the 1280 px cap.
PHONE_METRICS = {"width": 393, "height": 760, "deviceScaleFactor": 3, "mobile": True}


class Session:
    """One viewer driving one page of one bot's browser."""

    mode = "browser"
    active_leases: set[str] = set()
    IN_FLIGHT = 2
    front = True  # bring the page to the front when it opens (a watcher leaves the bot's tabs alone)
    idle_after = IDLE

    def __init__(self, viewer, profile: str, port: int, page_id: str | None = None, *, shared: bool = False,
                 phone: bool = False):
        self.viewer, self.profile, self.port = viewer, profile, port
        self.phone = phone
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
        self.unacked = 0
        self.size = (1280, 800)
        self.tasks: list[asyncio.Task] = []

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
                await self.call("Emulation.setDeviceMetricsOverride", PHONE_METRICS)
        metrics = await self.call("Page.getLayoutMetrics")
        view = metrics.get("cssLayoutViewport") or metrics.get("layoutViewport") or {}
        self.size = (int(view.get("clientWidth") or 1280), int(view.get("clientHeight") or 800))
        await self.call("Page.enable")
        with contextlib.suppress(Exception):  # the bot's pointer, on this page and the pages it opens next
            await self.call("Page.addScriptToEvaluateOnNewDocument", {"source": CURSOR_JS})
            await self.call("Runtime.evaluate", {"expression": CURSOR_JS})
        # A phone screen is ~400 px wide, so 1024 px frames are plenty even zoomed in and are ~40% fewer bytes than
        # 1280 px at quality 55 — faster frames, especially over Tailscale (Owner, 27 Nov 2026: the viewer felt laggy).
        self.frame = None
        await self.call("Page.startScreencast", {"format": "jpeg", "quality": 62, "maxWidth": 1280, "maxHeight": 1280,
                                                 "everyNthFrame": 1})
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
                self.frame = (shot["data"], self.size[0], self.size[1])
                self.frame_new.set()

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
                    self.size = (w, h)
                    self.frame = (p["data"], w, h)
                    self.frame_new.set()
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
        """Newest frame only, with at most IN_FLIGHT pictures the viewer hasn't shown yet, so a slow phone never lags
        behind. One at a time (the old rule) capped the stream at one picture per network round trip, which over
        Tailscale felt like 2 fps (Owner, 4 Dec 2026: "too slow"); two in flight hides the round trip."""
        while True:
            await self.frame_new.wait()
            while self.unacked >= self.IN_FLIGHT:
                self.viewer_ready.clear()
                try:
                    await asyncio.wait_for(self.viewer_ready.wait(), 3)
                except asyncio.TimeoutError:
                    self.unacked = 0  # an ack got lost: don't stall for good
            self.frame_new.clear()
            data, w, h = self.frame
            self.unacked += 1
            await self.tell({"type": "frame", "data": data, "w": w, "h": h})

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
        await self.call("Input.dispatchMouseEvent", {"type": kind, "x": x, "y": y, **extra})

    async def handle(self, msg: dict) -> bool:
        """One viewer message. False ends the session."""
        t = msg.get("t")
        if t != "ack":
            self.last_input = time.time()
        button = "right" if msg.get("button") == "right" else "left"
        if t == "ack":
            self.unacked = 0  # the viewer shows the newest picture it got; older ones were replaced, not lost
            self.viewer_ready.set()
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
            await self._mouse("mouseWheel", msg, deltaX=float(msg.get("dx") or 0), deltaY=float(msg.get("dy") or 0))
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
            while True:
                try:
                    msg = json.loads(await self.viewer.receive_text())
                except ValueError:
                    continue
                except Exception:
                    if self.idled:  # we closed it ourselves for being idle
                        break
                    raise
                if not isinstance(msg, dict):
                    continue
                try:
                    if not await self.handle(msg):
                        done = True
                        break
                except (RuntimeError, asyncio.TimeoutError, OSError) as exc:
                    await self.tell({"type": "error", "text": str(exc)[:200] or "The browser didn't answer."})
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
    idle_after = WATCH_IDLE
    FOLLOW = 1.5  # seconds between looks at which tabs the bot has open

    async def _follow(self) -> None:
        seen = {p["id"] for p in await asyncio.to_thread(pages, self.port)}
        while True:
            await asyncio.sleep(self.FOLLOW)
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
                    self.unacked = 0
                    self.viewer_ready.set()
                elif t == "done":
                    break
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
        while True:
            started = time.time()
            try:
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
            self.unacked = 0  # the viewer shows the newest picture it got; older ones were replaced, not lost
            self.viewer_ready.set()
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
