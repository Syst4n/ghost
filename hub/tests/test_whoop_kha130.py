"""KHA-130: WHOOP for Coach. The owner's sign-in, the token swap on every refresh, small honest rows, and no key, code
or token in any answer or log. Also: deleting a bot keeps the sign-ins the others share. Test values only."""
from __future__ import annotations

import json
import logging
import stat
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from starlette.applications import Starlette
from starlette.routing import Route
from starlette.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import app, whoop, whoop_plugin  # noqa: E402

SECRETS = ("test-client-secret", "test-code", "access-1", "access-2", "refresh-1", "refresh-2")


class FakeWhoop:
    """Swaps the refresh token on each use and refuses an old one, as WHOOP does."""

    def __init__(self):
        self.n, self.refreshes, self.posts, self.answers, self.refuse = 0, 0, [], {}, set()

    def handle(self, req: httpx.Request) -> httpx.Response:
        if req.url.path.endswith("/token"):
            form = {k: v[0] for k, v in parse_qs(req.content.decode()).items()}
            self.posts.append(form)
            if form["grant_type"] == "refresh_token":
                self.refreshes += 1
                time.sleep(0.02)
                if form["refresh_token"] != f"refresh-{self.n}":
                    return httpx.Response(400, json={"error": "invalid_grant"})
            self.n += 1
            return httpx.Response(200, json={"access_token": f"access-{self.n}", "refresh_token": f"refresh-{self.n}",
                                             "expires_in": 3600})
        token = req.headers["authorization"].removeprefix("Bearer ")
        if token in self.refuse or token != f"access-{self.n}":
            return httpx.Response(401)
        answer = self.answers.get(req.url.path.removeprefix("/developer"), {"records": []})
        return answer if isinstance(answer, httpx.Response) else httpx.Response(200, json=answer)


@pytest.fixture
def web(tmp_path, monkeypatch):
    fake = FakeWhoop()
    monkeypatch.setattr(whoop, "KEYS_FILE", tmp_path / "whoop.env")
    monkeypatch.setattr(whoop, "TOKENS_FILE", tmp_path / "whoop-tokens.json")
    monkeypatch.setattr(whoop, "_transport", lambda: httpx.Client(transport=httpx.MockTransport(fake.handle)))
    monkeypatch.setattr(whoop, "_states", {})
    (tmp_path / "whoop.env").write_text("WHOOP_CLIENT_ID=test-client\nWHOOP_CLIENT_SECRET=\u201ctest-client-secret\u201d\n", encoding="utf-8")
    return fake


def connect() -> None:
    state = parse_qs(urlparse(whoop.connect_url()).query)["state"][0]
    whoop.finish("test-code", state)


def client(host: str = "127.0.0.1") -> TestClient:
    routes = [Route("/api/whoop/connect", app.whoop_connect), Route("/api/whoop/callback", app.whoop_callback),
              Route("/api/whoop/read", app.whoop_read, methods=["POST"])]
    return TestClient(Starlette(routes=routes), base_url="http://localhost:7430", client=(host, 5000), follow_redirects=False)


def test_connect_link_asks_for_everything_coach_reads_and_a_refresh_token(web):
    query = parse_qs(urlparse(whoop.connect_url()).query)
    assert query["redirect_uri"] == ["http://localhost:7430/api/whoop/callback"]
    assert set(query["scope"][0].split()) == {"read:recovery", "read:cycles", "read:sleep", "read:workout", "read:profile",
                                              "read:body_measurement", "offline"}
    assert len(query["state"][0]) == 8


def test_empty_keys_give_a_plain_reason(web):
    whoop.KEYS_FILE.write_text("WHOOP_CLIENT_ID=\nWHOOP_CLIENT_SECRET=\n", encoding="utf-8")
    with pytest.raises(whoop.WhoopError, match="not filled in"):
        whoop.connect_url()
    assert whoop.status() == {"keys": False, "connected": False}


def test_sign_in_through_the_browser_saves_private_tokens(web):
    c = client()
    there = c.get("/api/whoop/connect")
    assert there.status_code == 302 and there.headers["location"].startswith(whoop.AUTH_URL)
    state = parse_qs(urlparse(there.headers["location"]).query)["state"][0]
    back = c.get(f"/api/whoop/callback?code=test-code&state={state}")
    assert back.status_code == 200 and "connected" in back.text
    assert web.posts[0]["client_secret"] == "test-client-secret"
    assert stat.S_IMODE(whoop.TOKENS_FILE.stat().st_mode) == 0o600
    again = c.get(f"/api/whoop/callback?code=test-code&state={state}")
    assert again.status_code == 400 and len(web.posts) == 1


@pytest.mark.parametrize("query", ["code=test-code&state=wrong123", "code=test-code", "error=access_denied"])
def test_callback_refuses_what_this_hub_did_not_start(web, query):
    assert client().get(f"/api/whoop/callback?{query}").status_code == 400
    assert not web.posts and not whoop.TOKENS_FILE.exists()


def test_only_this_computer_can_connect_and_reading_needs_the_hub_token(web):
    assert client("192.168.1.20").get("/api/whoop/connect").status_code == 403
    assert client("192.168.1.20").get("/api/whoop/callback?code=a&state=b").status_code == 403
    assert client().post("/api/whoop/read", json={}).status_code == 401


def test_old_state_is_refused(web):
    state = parse_qs(urlparse(whoop.connect_url()).query)["state"][0]
    whoop._states[state] = time.time() - 1
    with pytest.raises(whoop.WhoopError, match="too old"):
        whoop.finish("test-code", state)


def test_two_reads_at_once_refresh_once_and_keep_the_new_refresh_token(web):
    connect()
    whoop.TOKENS_FILE.write_text(json.dumps({**whoop._tokens(), "expires_at": time.time()}), encoding="utf-8")
    out = []
    threads = [threading.Thread(target=lambda: out.append(whoop.read("sleep"))) for _ in range(4)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert [o["ok"] for o in out] == [True] * 4
    assert web.refreshes == 1 and whoop._tokens()["refresh_token"] == "refresh-2"


def test_a_refused_access_token_is_replaced_once(web):
    connect()
    web.refuse.add("access-1")
    assert whoop.read("recovery") == {"ok": True, "recovery": []}
    assert web.refreshes == 1


def test_an_ended_sign_in_says_to_connect_again(web):
    connect()
    whoop.TOKENS_FILE.write_text(json.dumps({"access_token": "x", "refresh_token": "gone", "expires_at": 0}), encoding="utf-8")
    with pytest.raises(whoop.WhoopError, match="has ended"):
        whoop.read("recovery")


def test_not_connected_is_said_plainly(web):
    with pytest.raises(whoop.WhoopError, match="not connected yet"):
        whoop.read()


def recovery(when: datetime, score: int) -> dict:
    return {"cycle_id": 1, "sleep_id": "s", "user_id": 9, "created_at": when.strftime("%Y-%m-%dT%H:%M:%S.000Z"),
            "score_state": "SCORED", "score": {"user_calibrating": False, "recovery_score": score, "resting_heart_rate": 52,
                                               "hrv_rmssd_milli": 61.8, "spo2_percentage": 95.68, "skin_temp_celsius": 33.7}}


def test_recovery_rows_say_which_day_they_are(web):
    connect()
    now = datetime.now(timezone.utc)
    web.answers["/v2/recovery"] = {"records": [recovery(now, 66), recovery(now - timedelta(days=1), 40)]}
    new, old = whoop.read("recovery", 2)["recovery"]
    assert (new["recovery_percent"], new["today"], new["hrv_ms"]) == (66, True, 62)
    assert (old["recovery_percent"], old["today"]) == (40, False)
    assert "user_id" not in new and "still_calibrating" not in new


def test_a_pending_score_is_not_a_zero(web):
    connect()
    row = recovery(datetime.now(timezone.utc), 1)
    web.answers["/v2/recovery"] = {"records": [{**row, "score_state": "PENDING_SCORE", "score": None}]}
    got = whoop.read("recovery")["recovery"][0]
    assert "recovery_percent" not in got and "still working" in got["note"]


def test_sleep_and_workout_units(web):
    hour = 3_600_000
    sleep = whoop.sleep_row({"start": "2026-12-23T21:30:00.000Z", "end": "2026-12-24T05:30:00.000Z", "timezone_offset": "+02:00",
                             "nap": False, "score_state": "SCORED", "score": {
                                 "stage_summary": {"total_light_sleep_time_milli": 4 * hour, "total_slow_wave_sleep_time_milli": 1.5 * hour,
                                                   "total_rem_sleep_time_milli": 1.5 * hour, "total_awake_time_milli": hour},
                                 "sleep_needed": {"baseline_milli": 8 * hour, "need_from_recent_nap_milli": -hour / 2},
                                 "sleep_performance_percentage": 88}})
    assert (sleep["from"], sleep["to"], sleep["date"]) == ("23:30", "07:30", "2026-12-24")
    assert (sleep["slept_hours"], sleep["needed_hours"], sleep["awake_minutes"], sleep["performance_percent"]) == (7.0, 7.5, 60, 88)
    run = whoop.workout_row({"start": "2026-12-23T16:00:00.000Z", "end": "2026-12-23T16:45:00.000Z", "timezone_offset": "+02:00",
                             "sport_name": "running", "score_state": "SCORED",
                             "score": {"strain": 8.2463, "kilojoule": 1673.6, "distance_meter": 7500}})
    assert (run["from"], run["minutes"], run["strain"], run["calories"], run["km"]) == ("18:00", 45, 8.2, 400, 7.5)


def test_summary_is_the_newest_of_each_and_skips_naps(web):
    connect()
    base = {"start": "2026-12-24T12:00:00.000Z", "end": "2026-12-24T12:20:00.000Z", "timezone_offset": "+02:00", "score_state": "SCORED", "score": {}}
    web.answers["/v2/activity/sleep"] = {"records": [{**base, "nap": True}, {**base, "nap": False, "end": "2026-12-24T06:00:00.000Z"}]}
    got = whoop.read()
    assert [s["to"] for s in got["sleep"]] == ["08:00"]
    assert set(got) == {"ok", "recovery", "sleep", "strain", "workouts", "walks"}


def test_workouts_come_from_every_page_with_walks_as_one_total(web):
    connect()
    row = {"start": "2026-12-22T16:00:00.000Z", "end": "2026-12-22T16:30:00.000Z", "timezone_offset": "+01:00", "score_state": "SCORED", "score": {"strain": 7}}
    pages = {None: {"records": [{**row, "sport_name": "activity"}, {**row, "sport_name": "walking"}], "next_token": "p2"},
             "p2": {"records": [{**row, "sport_name": "weightlifting"}, {**row, "sport_name": "walking"}]}}
    plain = web.handle
    web.handle = lambda req: httpx.Response(200, json=pages[req.url.params.get("nextToken")]) if req.url.path.endswith("/workout") else plain(req)
    got = whoop.read("workouts", 7)
    assert [w["sport"] for w in got["workouts"]] == ["not named in WHOOP", "weightlifting"]
    assert got["walks"] == {"count": 2, "minutes": 60}


def test_endless_pages_stop(web):
    connect()
    web.answers["/v2/activity/workout"] = {"records": [], "next_token": "again"}
    assert whoop.read("workouts", 25)["workouts"] == []


@pytest.mark.parametrize("code,words", [(429, "too many"), (500, "error")])
def test_whoop_trouble_is_a_plain_reason(web, code, words):
    connect()
    web.answers["/v2/recovery"] = httpx.Response(code)
    with pytest.raises(whoop.WhoopError, match=words):
        whoop.read("recovery")


def test_no_secret_reaches_a_log_or_an_answer(web, caplog):
    caplog.set_level(logging.DEBUG)
    connect()
    web.refuse.add("access-1")
    said = json.dumps(whoop.read())
    whoop.TOKENS_FILE.write_text(json.dumps({"access_token": "x", "refresh_token": "refresh-1", "expires_at": 0}), encoding="utf-8")
    with pytest.raises(whoop.WhoopError) as failed:
        whoop.read()
    seen = said + str(failed.value) + "\n".join(r.getMessage() for r in caplog.records if r.name.startswith("groove_hub"))
    assert not [s for s in SECRETS if s in seen]


def bot(root: Path, name: str) -> Path:
    home = root / "profiles" / name
    home.mkdir(parents=True)
    (home / "config.yaml").write_text("{}", encoding="utf-8")
    return home


def test_only_coach_gets_the_tool(tmp_path, monkeypatch):
    coach, chef = bot(tmp_path, "coach"), bot(tmp_path, "chef")
    monkeypatch.setattr(whoop_plugin, "homes", lambda: [("default", tmp_path), ("coach", coach), ("chef", chef)])
    ran = []
    run = lambda *a, **k: (ran.append(a), (0, ""))[1]  # noqa: E731
    assert whoop_plugin.install(run) is True and whoop_plugin.install(run) is False
    assert (coach / "plugins/ghost-whoop/__init__.py").is_file() and len(ran) == 1
    assert stat.S_IMODE((coach / "plugins/ghost-whoop/hub.json").stat().st_mode) == 0o600
    assert not (chef / "plugins").exists() and not (tmp_path / "plugins").exists()


@pytest.fixture
def team(tmp_path, monkeypatch):
    monkeypatch.setattr(app, "HERMES_HOME", tmp_path)
    monkeypatch.setattr(app, "profile_home", lambda p: tmp_path / "profiles" / p)
    return tmp_path


def test_deleting_the_bot_that_holds_the_sign_in_hands_it_on(team):
    source = bot(team, "connor") / "mcp-tokens"
    source.mkdir()
    (source / "composio.json").write_text('{"refresh_token": "t"}', encoding="utf-8")
    for name in ("coach", "planner"):
        (bot(team, name) / "mcp-tokens").symlink_to(source, target_is_directory=True)
    assert app.hand_on_signins("connor") == "coach"
    app.shutil.rmtree(source.parent)
    assert app.mcp_signed_in("coach", "composio") and app.mcp_signed_in("planner", "composio")
    assert app.hand_on_signins("planner") == ""


def test_a_link_to_a_deleted_bot_is_replaced(team):
    for name in ("coach", "planner"):
        (bot(team, name) / "mcp-tokens").symlink_to(team / "profiles" / "gone" / "mcp-tokens", target_is_directory=True)
    assert app.share_mcp_signin("coach") is False  # nobody is signed in, the dead link is out of the way
    own = team / "profiles" / "coach" / "mcp-tokens"
    own.mkdir()
    (own / "composio.json").write_text('{"access_token": "t"}', encoding="utf-8")
    assert app.share_mcp_signin("planner") is True


def test_the_tool_says_walks_are_not_among_the_listed_workouts():
    import importlib.util
    path = Path(__file__).resolve().parents[1] / "hermes_plugins" / "ghost-whoop" / "__init__.py"
    spec = importlib.util.spec_from_file_location("ghost_whoop_tool", path)
    tool = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tool)
    got = json.loads(tool.spelled_out(json.dumps({"ok": True, "workouts": [{"minutes": 5}] * 3, "walks": {"count": 2, "minutes": 9}})))
    assert got["workout_count"] == 3 and "3 rows" in got["note"] and "2 walks are extra" in got["note"]
    assert len(got["workouts"]) == 3 and got["walks"]["count"] == 2
    assert json.loads(tool.spelled_out('{"ok": false, "error": "x"}')) == {"ok": False, "error": "x"}
