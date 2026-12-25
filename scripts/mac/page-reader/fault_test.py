#!/usr/bin/env python3
"""Faults the page reader must survive (KHA-148, KHA-149), run against a second copy on its own port. The live reader
is never touched, and only processes this script started are stopped.
Usage: fault_test.py READER BROWSER [--old]   (--old: a reader without the repair, to show the original fault)"""
import http.server
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

READER, BROWSER = sys.argv[1], sys.argv[2]
OLD = "--old" in sys.argv
PORT, SITE = 3012, 3013
HERE = Path(__file__).resolve().parent
WORDS = "written by a script"
FAILED: list[str] = []


class Site(http.server.BaseHTTPRequestHandler):
    """A page whose text only a browser sees; /slow answers after 8 s, /plain needs no browser."""

    def do_GET(self) -> None:
        if self.path == "/slow":
            time.sleep(8)
        body = ("<h1>plain</h1><p>" + "plain words " * 60 + "</p>" if self.path == "/plain" else
                f"<div id='root'></div><script>root.textContent='{WORDS} '.repeat(20)</script>")
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.end_headers()
        try:
            self.wfile.write(f"<html><body>{body}</body></html>".encode())
        except OSError:
            pass

    def log_message(self, *_: object) -> None:
        pass


class Reader:
    """One test copy with its own temp folder, state file and log."""

    def __init__(self, browser: str, prefix: tuple[str, ...] = (), **env: str) -> None:
        self.dir = Path(tempfile.mkdtemp(prefix="kha148-"))
        self.state = self.dir / "state.json"
        self.log = self.dir / "log"
        self.proc = subprocess.Popen(
            [*prefix, READER, "serve", "--host", "127.0.0.1", "--port", str(PORT), "--allow-private"],
            env={**os.environ, "TMPDIR": str(self.dir), "FIRECRAWL_CHROME_PATH": browser, "FIRECRAWL_CLOUD": "off",
                 "FIRECRAWL_LOCAL_STATE": str(self.state), **env},
            stdout=self.log.open("w"), stderr=subprocess.STDOUT)
        for _ in range(100):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{PORT}/", timeout=1)
            except urllib.error.HTTPError:
                return
            except OSError:
                time.sleep(0.1)
            else:
                return
        raise SystemExit("the test reader did not start")

    def read(self, url: str, wait: int = 200) -> tuple[bool, str]:
        body = {"url": url, "formats": ["markdown"], "maxAge": 0, **({"waitFor": wait} if wait else {})}
        req = urllib.request.Request(f"http://127.0.0.1:{PORT}/v2/scrape", json.dumps(body).encode(),
                                     {"Content-Type": "application/json"})
        try:
            data = json.load(urllib.request.urlopen(req, timeout=150))["data"]
            return True, f"{data['metadata'].get('engine')}: {data['markdown'][:60]}"
        except urllib.error.HTTPError as e:
            return False, e.read().decode()[:260]

    def page(self, name: str = "js", wait: int = 200) -> tuple[bool, str]:
        return self.read(f"http://127.0.0.1:{SITE}/{name}", wait)

    def browser(self) -> int:
        out = subprocess.run(["pgrep", "-P", str(self.proc.pid)], capture_output=True, text=True).stdout.split()
        return int(out[0]) if out else 0

    def signal_browser(self, sig: int) -> None:
        pid = self.browser()
        if not pid:  # os.kill(0) would hit this script's own process group
            self.stop()
            raise SystemExit("FAIL no browser is running in the test reader")
        os.kill(pid, sig)

    def lines(self, word: str) -> int:
        return self.log.read_text().count(word)

    def stop(self) -> None:
        self.proc.terminate()
        try:
            self.proc.wait(10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        # a browser behind cut_browser.py outlives its wrapper; its profile folder names it as ours
        subprocess.run(["pkill", "-9", "-f", f"user-data-dir={self.dir}"])
        for line in self.log.read_text().splitlines():
            if "[browser]" in line:
                print("      log:", line)
        shutil.rmtree(self.dir, ignore_errors=True)


def check(name: str, ok: bool, detail: object = "") -> None:
    print(("PASS " if ok else "FAIL ") + name, "|", str(detail)[:200], flush=True)
    if not ok:
        FAILED.append(name)


def cut_connection() -> None:
    r = Reader(str(HERE / "cut_browser.py"), CUT_BROWSER=BROWSER)
    check("a page opens in the browser", *r.page())
    r.signal_browser(signal.SIGUSR1)
    time.sleep(1)
    first, second = r.page(), r.page()
    if OLD:
        check("OLD reader: the original fault shows and stays",
              not second[0] and "receiver is gone" in second[1], second[1])
    else:
        check("connection cut, browser still running: next page opens", first[0] and WORDS in first[1], first[1])
        check("exactly one restart", r.lines("restarting the browser") == 1)
    r.stop()


def killed() -> None:
    r = Reader(BROWSER)
    check("a page opens in the browser", *r.page())
    check("a page without the browser opens", *(lambda x: (x[0] and "local-fetch" in x[1], x[1]))(r.page("plain", 0)))
    r.signal_browser(signal.SIGKILL)
    time.sleep(0.5)
    got = r.page()
    check("browser killed: next page opens", got[0] and WORDS in got[1], got[1])
    out: list = []
    t = threading.Thread(target=lambda: out.append(r.page("slow")))
    t.start()
    time.sleep(3)
    r.signal_browser(signal.SIGKILL)
    t.join()
    check("browser killed during a read: that read still finishes", out[0][0] and WORDS in out[0][1], out[0][1])
    r.signal_browser(signal.SIGKILL)
    time.sleep(0.5)
    check("third fault in the hour: still repaired", *r.page())
    r.signal_browser(signal.SIGKILL)
    time.sleep(0.5)
    got = r.page()
    check("fourth fault: gives up and says so", not got[0] and "tried again later" in got[1], got[1])
    r.page()
    check("no browser is started after giving up", r.browser() == 0 and r.lines("restarting the browser") == 3)
    check("the state file says it", json.loads(r.state.read_text())["state"] == "gave_up", r.state.read_text())
    check("pages without the browser still open", *r.page("plain", 0))
    r.stop()


def hung() -> None:
    r = Reader(BROWSER)
    r.page()
    out: list = []
    t = threading.Thread(target=lambda: out.append(r.page("slow")))
    t.start()
    time.sleep(2)
    quick = r.page()
    t.join()
    check("a second read leaves the first one alone", quick[0] and out[0][0], out[0][1])
    r.signal_browser(signal.SIGSTOP)
    at = time.time()
    got = r.page()
    check("browser hangs: replaced, page opens", got[0] and WORDS in got[1], f"{time.time() - at:.0f} s, {got[1]}")
    r.stop()


def hung_during_a_read() -> None:
    r = Reader(BROWSER)
    r.page()
    out: list = []
    t = threading.Thread(target=lambda: out.append(r.page("slow")))
    t.start()
    time.sleep(2)
    r.signal_browser(signal.SIGSTOP)
    second = r.page()
    check("hang with a page open: no restart under it", r.lines("restarting") == 0 and not second[0], second[1])
    r.signal_browser(signal.SIGCONT)
    t.join()
    check("that open page ends by its own time limit, not by a restart",
          out[0][0] or "did not finish loading in time" in out[0][1], out[0][1])
    check("then the reader works again", *r.page())
    before = r.browser()
    r.signal_browser(signal.SIGSTOP)
    threading.Timer(17, lambda: os.kill(before, signal.SIGCONT)).start()
    got = r.page()
    check("a 17 s stall: page opens, no restart", got[0] and r.browser() == before, got[1])
    r.stop()


def bad_sites() -> None:
    r = Reader(BROWSER)
    r.page()
    before = r.browser()
    for url in ("https://no-such-site.invalid/", "http://127.0.0.1:9/", "https://no-such-site.invalid/", "http://192.0.2.1/"):
        ok, why = r.read(url)
        check(f"{url} fails like a website", not ok, why)
    check("failing websites start no restart", r.browser() == before and r.lines("restarting") == 0)
    check("a good page opens afterwards", *r.page())
    r.stop()


def links() -> None:
    r = Reader(BROWSER)
    r.page()
    out = subprocess.run(["lsappinfo", "info", "-only", "bundleid", str(r.browser())], capture_output=True, text=True)
    check("the reader's browser has no app identity, so macOS can't hand it a link",
          r.browser() > 0 and ("bundleID=[ NULL ]" in out.stdout or not out.stdout.strip()), "bundle id: none")
    r.stop()


threading.Thread(target=http.server.ThreadingHTTPServer(("127.0.0.1", SITE), Site).serve_forever, daemon=True).start()
for test in ((cut_connection,) if OLD else (cut_connection, killed, hung, hung_during_a_read, bad_sites, links)):
    print(f"-- {test.__name__}", flush=True)
    test()
print("ALL PASS" if not FAILED else f"{len(FAILED)} FAILED: {FAILED}")
sys.exit(bool(FAILED))
