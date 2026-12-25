"""Weather, news, results and dates by the quick route, and research pages side by side (KHA-150)."""
import time
from datetime import date, datetime, timedelta

import pytest

from groove_hub.expert import depth, engine, quick, weather

HOME = "- Lives in Riga, Latvia. Times are Europe/Riga unless said otherwise."


@pytest.mark.parametrize("said", ["latest news about OpenAI", "who won the match between Arsenal and Chelsea yesterday", "when does Real Madrid play next",
                                  "when is the next F1 race", "who is the current prime minister of Sweden", "what's the weather tomorrow", "do i need an umbrella today", "hur blir vädret imorgon",
                                  "cheapest cheese at ICA", "what time does Systembolaget close today"])
def test_simple_facts_take_the_quick_route(said):
    assert depth.plain_lookup(said) and depth.decide(said).level == "lookup"


@pytest.mark.parametrize("said", ["when is my next exam", "what is the capital of Peru", "is creatine safe", "latest news about magnesium supplements", "latest news on tax rules",
                                  "when is the next bus to town", "who is the best boxer", "what's new with my plan", "how do I fix a leaking tap", "write a poem about rain",
                                  "best jacket for cold weather", "what happened in lecture 3", "when does my train leave", "latest news about the stock market and my stocks"])
def test_everything_else_keeps_its_own_way(said):
    assert not depth.plain_lookup(said)


def _service(offset=7200, rain=()):
    today = date(2026, 12, 24)
    days = [today + timedelta(n) for n in range(14)]
    hours = [f"{d.isoformat()}T{h:02d}:00" for d in days for h in range(24)]
    seen = []

    def get(url):
        seen.append(url)
        if "geocoding" in url:
            rows = [{"name": "Riga", "country": "Latvia", "latitude": 56.9, "longitude": 24.1, "population": 600000}] if "Riga" in url else []
            if "Paris" in url:
                rows = [{"name": "Paris", "country": "Nowhere", "latitude": 1, "longitude": 1, "population": 20}, {"name": "Paris", "country": "France", "latitude": 48.85, "longitude": 2.35, "population": 2000000}]
            return {"results": rows}
        return {"utc_offset_seconds": offset, "current": {"time": "2026-12-24T10:15", "temperature_2m": 3.6, "weather_code": 3},
                "hourly": {"time": hours, "temperature_2m": [int(t[11:13]) / 4 for t in hours], "precipitation": [1.0 if t in rain else 0.0 for t in hours],
                           "weather_code": [61 if t in rain else 3 for t in hours], "wind_speed_10m": [4.0] * len(hours)},
                "daily": {"time": [d.isoformat() for d in days], "temperature_2m_max": [6.0] * 14, "temperature_2m_min": [0.0] * 14, "precipitation_sum": [0.0] * 14, "weather_code": [3] * 14}}
    return get, seen


def test_the_weather_tomorrow_at_home_with_the_hours_it_rains():
    offset = time.localtime().tm_gmtoff
    get, _ = _service(offset, ("2026-12-25T14:00", "2026-12-25T15:00"))
    out = weather.answer("what's the weather tomorrow", HOME, get)["answer"]
    assert out.startswith("**Tomorrow in Riga: 0 to 6°C, light rain.**\nRain expected 14:00 to 16:00, about 2.0 mm.") and "saved home town" not in out


def test_it_says_which_town_when_this_computer_keeps_another_time():
    get, _ = _service(time.localtime().tm_gmtoff + 3600)
    assert "This is for Riga, your saved home town." in weather.answer("will it rain today", HOME, get)["answer"]
    assert "saved home town" not in weather.answer("weather in Paris today", HOME, get)["answer"]


def test_only_the_town_goes_out_and_the_big_one_is_taken():
    get, seen = _service()
    out = weather.answer("do i need an umbrella in Paris this weekend", HOME, get)["answer"]
    assert "This weekend in Paris, France" in out and "Saturday 26" in out and "Sunday 27" in out
    assert "name=Paris&" in seen[0] and not any("umbrella" in u or "Riga" in u for u in seen)


def test_no_town_known_means_the_normal_look_up():
    assert weather.answer("what's the weather tomorrow", "- likes tea", _service()[0]) == {}
    assert weather.answer("weather in Qwertyville", HOME, _service()[0]) == {}


def test_days_are_read_from_his_words():
    thursday = datetime(2026, 12, 24).date()
    assert weather.when("weather on friday", thursday)[0] == date(2026, 12, 25) and weather.when("next week", thursday)[0] == date(2026, 12, 28)
    assert weather.when("vädret i övermorgon", thursday)[0] == date(2026, 12, 26) and weather.when("vädret imorgon", thursday)[0] == date(2026, 12, 25)


def _fact(reply):
    return quick.run("who won the Arsenal match", "", lambda *_a: "PAGE: https://x.se/a", lambda *_a: reply, "today", read=lambda _u: "Arsenal won 2-1 " * 30)


def test_a_fact_the_page_settles_is_answered_and_the_mark_is_gone():
    out = _fact("SETTLED: yes\n**Arsenal won 2-1.**")
    assert out["answer"] == "**Arsenal won 2-1.**" and out["confirmed"]


@pytest.mark.parametrize("reply", ["SETTLED: no\n**Probably Arsenal.**", "**Arsenal won.**"])
def test_an_unsettled_fact_goes_back_to_the_bots_own_search(reply):
    assert "web_search yourself" in _fact(reply)["error"]


def test_a_slow_spare_page_holds_nothing_up(monkeypatch, tmp_path):
    monkeypatch.setattr(engine, "STRAGGLE_S", 0.05)

    def read(url, *_a):
        time.sleep(1 if url == "slow" else 0)
        return "" if url == "dead" else url
    run = engine.Engine(lambda *_a: "", engine.Store(tmp_path), read=read)
    began = time.monotonic()
    assert list(run._pages(["a", "slow", "dead", "b"], need=2)) == ["a", "b"] and time.monotonic() - began < 0.7
    assert list(run._pages(["a", "slow", "b"], need=3)) == ["a", "slow", "b"]  # still needed: waited for
    assert list(run._pages(["slow", "a"])) == ["slow", "a"]


def test_a_slow_news_page_does_not_hold_up_the_others(monkeypatch):
    monkeypatch.setattr(quick, "FACT_GRACE_S", 0.1)

    def read(url):
        time.sleep(1.5 if url == "slow" else 0)
        return url
    began = time.monotonic()
    assert list(quick.read_live(["slow", "b", "c"], read, any_page=True)) == ["b", "c"] and time.monotonic() - began < 0.9
    assert "slow" in quick.read_live(["slow", "b"], read, wait=3)  # a price still waits for the page that proves it


@pytest.mark.parametrize(("clock", "town"), [("Europe/Oslo", "Bergen"), ("Europe/Riga", "Riga"), ("Asia/Tokyo", "Riga")])
def test_with_two_homes_the_computers_clock_says_which(monkeypatch, clock, town):
    monkeypatch.setenv("TZ", clock)
    time.tzset()
    try:
        inner, _ = _service(time.localtime().tm_gmtoff)
        zones = {"Riga": "Europe/Riga", "Bergen": "Europe/Oslo"}

        def get(url):
            name = next((n for n in zones if f"name={n}&" in url), None)
            return {"results": [{"name": name, "country": "X", "latitude": 1, "longitude": 1, "population": 9999, "timezone": zones[name]}]} if name else inner(url)
        out = weather.answer("what's the weather tomorrow", f"{HOME}\n- When in Norway, stays in Bergen, Norway.", get)["answer"]
        assert out.startswith(f"**Tomorrow in {town}:")
    finally:
        monkeypatch.undo()
        time.tzset()
