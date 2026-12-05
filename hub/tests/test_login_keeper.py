"""The shared browser's sign-ins survive a close and reopen, session cookies included (login_keeper.py)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import login_keeper  # noqa: E402

SESSION = {"name": "sid", "value": "a", "domain": "shop.example", "path": "/", "session": True, "expires": -1}
LASTING = {"name": "id", "value": "b", "domain": ".mail.example", "path": "/", "session": False, "expires": 4102444800}


class FakeBrowser:
    def __init__(self, monkeypatch):
        self.run, self.cookies = "/devtools/browser/one", [dict(SESSION), dict(LASTING)]
        monkeypatch.setattr(login_keeper, "run_id", lambda port: self.run if port else "")
        monkeypatch.setattr(login_keeper, "_browser_call", self.call)

    def call(self, port, method, params=None):
        if method == "Storage.getCookies":
            return {"cookies": [dict(c) for c in self.cookies]}
        for cookie in params["cookies"]:
            session = "expires" not in cookie
            self.cookies.append({**cookie, "session": session, "expires": cookie.get("expires", -1)})
        return {}

    def names(self):
        return sorted(c["name"] for c in self.cookies)


def test_reopened_browser_gets_its_session_cookies_back(monkeypatch, tmp_path):
    browser = FakeBrowser(monkeypatch)
    assert login_keeper.keep(1, tmp_path)["state"] == "backed up"
    assert login_keeper.keep(None, tmp_path)["state"] == "browser closed"
    browser.run, browser.cookies = "/devtools/browser/two", [dict(LASTING)]  # Chrome dropped the session cookie
    report = login_keeper.keep(1, tmp_path)
    assert (report["state"], report["restored"]) == ("restored", 1)
    assert browser.names() == ["id", "sid"]
    restored = next(c for c in browser.cookies if c["name"] == "sid")
    assert restored["session"] is True
    assert sorted(c["name"] for c in login_keeper.load(tmp_path / "cookies.bin")) == ["id", "sid"]


def test_signing_out_in_an_open_browser_stays_signed_out(monkeypatch, tmp_path):
    browser = FakeBrowser(monkeypatch)
    login_keeper.keep(1, tmp_path)
    browser.cookies = [dict(LASTING)]
    assert login_keeper.keep(1, tmp_path)["state"] == "backed up"
    browser.run = "/devtools/browser/two"
    login_keeper.keep(1, tmp_path)
    assert browser.names() == ["id"]


def test_a_failed_restore_keeps_the_backup(monkeypatch, tmp_path):
    browser = FakeBrowser(monkeypatch)
    login_keeper.keep(1, tmp_path)
    browser.run, browser.cookies = "/devtools/browser/two", []

    def refuse(port, method, params=None):
        if method == "Storage.setCookies":
            raise TimeoutError(method)
        return browser.call(port, method, params)

    monkeypatch.setattr(login_keeper, "_browser_call", refuse)
    try:
        login_keeper.keep(1, tmp_path)
    except RuntimeError:
        pass
    else:
        raise AssertionError("a restore that put nothing back must not pass")
    assert len(login_keeper.load(tmp_path / "cookies.bin")) == 2
