"""The weather without a model or a web search (KHA-150): a free forecast service answers in under a second, and the hub words it.
Only the name of a town goes out. Anything it can't place goes to the normal look-up."""
from __future__ import annotations

import json
import re
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
from typing import Callable
from zoneinfo import ZoneInfo

TIMEOUT = 5
HOMES = 3
SMALLEST = 500        # people: "Paris" is never a hamlet when there is a town
DAYS = 14             # as far as the forecast reaches
FIND = "https://geocoding-api.open-meteo.com/v1/search"
FORECAST = "https://api.open-meteo.com/v1/forecast"
PAGE = "https://open-meteo.com/"
WET_MM = 0.1          # in one hour
WINDY = 10            # m/s, a fresh breeze
Get = Callable[[str], dict]

ASKS = re.compile(
    r"\b(?:weather|v[äa]d(?:er|ret)|(?:rain|snow) forecast|(?:is it|will it|it'?s|gonna|going to)(?: be)?(?: \w+){0,3} (?:rain\w*|snow\w*|sunny|cold|warm|hot|windy|freezing|cloudy)|"
    r"(?:do|will) i need an umbrella|how (?:cold|warm|hot|windy) (?:is it|will it be|does it get)|what(?:'s| is) the temperature(?= (?:outside|in |today|now|tomorrow|right|tonight)|\W*$)|"
    r"(?:blir|är) det (?:\w+ )?(?:regn\w*|snö\w*|kallt|varmt|soligt)|regnar det|snöar det|kommer det (?:att )?(?:regna|snöa))\b", re.I)
# Climate, clothes to buy, the past and the like need more than a forecast.
NOT = re.compile(r"\b(?:climate|average|usually|normally|in (?:january|february|march|april|may|june|july|august|september|october|november|december)|yesterday|last (?:week|year|night)|"
                 r"igår|jacket|why|effect|app|oven|fridge|water|food|room|summer|winter)\b", re.I)
WHERE = re.compile(r"\b(?:in|at|for|i|på|för)\s+(?!the\b|my\b|a\b)([^\W\d_][\w'’.-]*(?:\s+(?!today|tonight|tomorrow|this|next|on|now|right|at|in|and|idag|imorgon|ikväll|på|nu)[^\W\d_][\w'’-]*){0,2})", re.I)
SWEDISH = re.compile(r"\b(?:v[äa]d(?:er|ret)\w*|det|regnar|snöar|är|blir)\b", re.I)
HOME = re.compile(r"\b(?i:lives?|living|stays?|staying|based|home(?:town)?|city|bor)\b[^.\n]{0,40}?(?:\bin\b|\bi\b|:|\bis\b)\s*([A-ZÅÄÖ][\w-]+(?: [A-ZÅÄÖ][\w-]+)?(?:, [A-ZÅÄÖ]\w+)?)")
WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
TIME_WORDS = re.compile(r"^(?:the )?(?:today|tonight|tomorrow|now|morning|afternoon|evening|weekend|week|next|this|idag|dag|v[äa]d(?:er|ret)\w*|weather|space|imorgon|morgon|ikväll|kväll|helgen|general|" + "|".join(WEEKDAYS) + r")\b", re.I)
SKY = {0: "clear sky", 1: "mostly clear", 2: "partly cloudy", 3: "cloudy", 45: "fog", 48: "freezing fog", 51: "light drizzle", 53: "drizzle", 55: "heavy drizzle",
       56: "freezing drizzle", 57: "freezing drizzle", 61: "light rain", 63: "rain", 65: "heavy rain", 66: "freezing rain", 67: "freezing rain", 71: "light snow",
       73: "snow", 75: "heavy snow", 77: "snow grains", 80: "light showers", 81: "showers", 82: "heavy showers", 85: "snow showers", 86: "heavy snow showers",
       95: "thunderstorms", 96: "thunderstorms with hail", 99: "thunderstorms with hail"}


def asked(question: str) -> bool:
    said = " ".join(str(question or "").replace("’", "'").split())
    return bool(ASKS.search(said)) and not NOT.search(said) and len(said.split()) <= 20


def _get(url: str) -> dict:
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "weather-lookup/1.0"}), timeout=TIMEOUT) as res:  # noqa: S310 - the two addresses above
        return json.load(res)


def places(question: str, known: str) -> tuple[list[str], bool]:
    """([the town he named], True), or (his own towns as they were saved, False)."""
    swedish = bool(SWEDISH.search(question))
    for m in WHERE.finditer(question):
        if not TIME_WORDS.match(m[1]) and (swedish or m[0][:2].lower() != "i "):  # "do i need an umbrella"
            return [m[1].strip(" .?!'")], True
    return HOME.findall(known or ""), False


def _spot(town: str, get: Get) -> dict | None:
    name, _, country = (p.strip() for p in town.partition(","))
    found = get(f"{FIND}?{urllib.parse.urlencode({'name': name, 'count': 5, 'language': 'en'})}").get("results") or []
    found = [r for r in found if (r.get("population") or 0) >= SMALLEST] or found
    return next((r for r in found if country and country.lower() in str(r.get("country", "")).lower()), found[0] if found else None)


def _on_this_clock(spot: dict) -> bool:
    """True when the town keeps the time of this computer. Someone with two homes is where his computer is."""
    try:
        there = datetime.now(ZoneInfo(str(spot.get("timezone") or ""))).utcoffset()
    except (ValueError, OSError, KeyError):
        return False
    return there is not None and there.total_seconds() == time.localtime().tm_gmtoff


def when(question: str, today: date) -> tuple[date, date, str]:
    """(first day, last day, what to call it)."""
    said = question.lower()
    if re.search(r"day after tomorrow|i ?övermorgon", said):
        return today + timedelta(2), today + timedelta(2), "The day after tomorrow"
    if re.search(r"\btomorrow\b|\bi ?morgon\b", said):
        return today + timedelta(1), today + timedelta(1), "Tomorrow"
    if re.search(r"\bweekend\b|\bhelgen\b", said):
        first = today if today.weekday() == 6 else today + timedelta(5 - today.weekday() if today.weekday() < 5 else 0)
        return first, first + timedelta(0 if first.weekday() == 6 else 1), "This weekend"
    if re.search(r"\b(?:this|next|coming) week\b|\b(?:7|seven)[ -]days?\b|\bveckan\b", said):
        first = today + timedelta(7 - today.weekday()) if "next week" in said else today
        return first, first + timedelta(6), "Next week" if "next week" in said else "The next 7 days"
    for n, name in enumerate(WEEKDAYS):
        if re.search(rf"\b{name}\b", said):
            return (day := today + timedelta((n - today.weekday()) % 7 or 7)), day, f"{name.capitalize()} {day.day} {day:%B}"
    return today, today, "Tonight" if re.search(r"\btonight\b|\bi ?kväll\b", said) else "Today"


def _spans(hours: list[int]) -> str:
    """[8, 9, 10, 15] -> "08:00 to 11:00 and 15:00 to 16:00"."""
    out: list[list[int]] = []
    for h in hours:
        if out and h <= out[-1][1] + 1:  # one dry hour in between is still the same rain
            out[-1][1] = h + 1
        else:
            out.append([h, h + 1])
    said = [f"{a:02d}:00 to {'midnight' if b == 24 else f'{b:02d}:00'}" for a, b in out]
    return said[0] if len(said) == 1 else f"{', '.join(said[:-1])} and {said[-1]}"


def _one_day(data: dict, day: date, label: str, town: str, from_hour: int) -> str:
    hourly = data["hourly"]
    rows = [(int(t[11:13]), hourly["temperature_2m"][i], hourly["precipitation"][i], hourly["weather_code"][i], hourly["wind_speed_10m"][i])
            for i, t in enumerate(hourly["time"]) if t.startswith(day.isoformat()) and int(t[11:13]) >= from_hour and hourly["temperature_2m"][i] is not None]
    if not rows:
        return ""
    low, high = round(min(r[1] for r in rows)), round(max(r[1] for r in rows))
    wet, by_day = [r for r in rows if (r[2] or 0) >= WET_MM], [r for r in rows if 8 <= r[0] <= 20] or rows
    codes = [r[3] for r in (wet or by_day)]
    sky = SKY.get(max(set(codes), key=codes.count), "mixed weather")
    degrees = f"{low}°C" if low == high else f"{low} to {high}°C"
    snow = any(w in sky for w in ("snow",))
    if len(wet) >= len(rows) - 2 and wet:
        drops = f"{'Snow' if snow else 'Rain'} on and off for most of it, about {sum(r[2] for r in wet):.0f} mm in all." if sum(r[2] for r in wet) >= 1 else "Light rain or drizzle on and off."
    elif wet:
        drops = f"{'Snow' if snow else 'Rain'} expected {_spans([r[0] for r in wet])}, about {max(sum(r[2] for r in wet), .1):.1f} mm."
    else:
        drops = "No rain expected."
    wind = max(r[4] or 0 for r in rows)
    return f"**{label} in {town}: {degrees}, {sky}.**\n{drops} {'Windy, up' if wind >= WINDY else 'Wind up'} to {wind:.0f} m/s."


def _days(data: dict, first: date, last: date, label: str, town: str) -> str:
    daily, rows = data["daily"], []
    for i, t in enumerate(daily["time"]):
        day = date.fromisoformat(t)
        if first <= day <= last and daily["temperature_2m_max"][i] is not None:
            rain = daily["precipitation_sum"][i] or 0
            rows.append(f"- {day:%A} {day.day}: {round(daily['temperature_2m_min'][i])} to {round(daily['temperature_2m_max'][i])}°C, {SKY.get(daily['weather_code'][i], 'mixed')}"
                        f"{f', {rain:.0f} mm' if rain >= 1 else ''}")
    return f"**{label} in {town}:**\n" + "\n".join(rows) if rows else ""


def answer(question: str, known: str, get: Get = _get) -> dict:
    """{"answer", "pages", "confirmed"}, or {} when it isn't a forecast this can give."""
    towns, named = places(question, known)
    spots = [s for town in towns[:HOMES] if (s := _spot(town, get))]
    spot = next((s for s in spots if not named and _on_this_clock(s)), spots[0] if spots else None)
    if not spot:
        return {}
    data = get(f"{FORECAST}?" + urllib.parse.urlencode({
        "latitude": round(spot["latitude"], 2), "longitude": round(spot["longitude"], 2), "timezone": "auto", "forecast_days": DAYS, "wind_speed_unit": "ms",
        "hourly": "temperature_2m,precipitation,weather_code,wind_speed_10m", "current": "temperature_2m,weather_code",
        "daily": "temperature_2m_max,temperature_2m_min,precipitation_sum,weather_code"}))
    now = datetime.fromisoformat(data["current"]["time"])  # the place's own clock
    first, last, label = when(question, now.date())
    where = f"{spot['name']}, {spot['country']}" if named and spot.get("country") else spot["name"]
    elsewhere = not named and data.get("utc_offset_seconds") != time.localtime().tm_gmtoff
    if first == last:
        text = _one_day(data, first, label, where, (18 if label == "Tonight" and now.hour < 18 else now.hour) if first == now.date() else 0)
        if text and first == now.date() and label == "Today":
            text = f"{text}\nRight now: {round(data['current']['temperature_2m'])}°C, {SKY.get(data['current']['weather_code'], 'mixed')}."
    else:
        text = _days(data, first, last, label, where)
    if elsewhere:  # this computer keeps another time than his saved home town
        text += f"\nThis is for {spot['name']}, your saved home town. Name the town if you are somewhere else."
    return {"answer": f"{text}\n([Open-Meteo]({PAGE}))", "pages": [PAGE], "confirmed": True} if text else {}
