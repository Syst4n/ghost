"""Fills the gaps in a bot's map and music cards (app/src/lib/cards.ts), using free services with no account:

- a place: coordinates from OpenStreetMap's Nominatim, and a photo from Wikipedia (the place's own article when
  OpenStreetMap links one, else Wikipedia's best search hit);
- a song: the album cover, album name and an Apple Music link from Apple's public search, plus a Spotify search
  link (Spotify's own API needs an account).

Only the place or song name leaves the PC. Results are cached for the hub's lifetime.
"""
from __future__ import annotations

import contextlib
import json
import logging
import urllib.parse
import urllib.request
from collections import OrderedDict

log = logging.getLogger("groove.cards")

UA = {"User-Agent": "GrooveBot/0.1 (personal assistant app)", "Accept-Language": "en"}
_cache: OrderedDict[str, dict] = OrderedDict()


def _get(url: str, timeout: float = 6) -> dict | list:
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:  # noqa: S310
        return json.loads(r.read().decode("utf-8"))


def _wiki_photo(title: str, lang: str = "en") -> str | None:
    try:
        data = _get(f"https://{lang}.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(title.replace(' ', '_'))}")
        thumb = (data.get("thumbnail") or {}).get("source")
        if thumb:  # the summary's thumbnail is ~320 px; ask Wikimedia for a card-sized one
            return thumb.replace("/320px-", "/800px-")
        return (data.get("originalimage") or {}).get("source")
    except Exception:  # noqa: BLE001
        return None


def _wiki_search_photo(query: str) -> str | None:
    params = urllib.parse.urlencode({"action": "query", "format": "json", "prop": "pageimages", "piprop": "thumbnail",
                                     "pithumbsize": 900, "generator": "search", "gsrsearch": query, "gsrlimit": 1})
    try:
        pages = (_get(f"https://en.wikipedia.org/w/api.php?{params}").get("query") or {}).get("pages") or {}
        return next((p.get("thumbnail", {}).get("source") for p in pages.values() if p.get("thumbnail")), None)
    except Exception:  # noqa: BLE001
        return None


def place(card: dict) -> dict:
    out = dict(card)
    query = ", ".join(x for x in (card.get("name"), card.get("address")) if x)
    hit: dict = {}
    try:
        rows = _get("https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(
            {"q": query, "format": "jsonv2", "limit": 1, "extratags": 1, "addressdetails": 0}))
        hit = rows[0] if rows else {}
    except Exception as exc:  # noqa: BLE001
        log.info("place lookup failed for %r: %s", query, exc)
    if hit and out.get("lat") is None:
        out["lat"], out["lng"] = float(hit["lat"]), float(hit["lon"])
    if hit and not out.get("address"):
        out["address"] = ", ".join(hit.get("display_name", "").split(", ")[1:4]) or None
    if not out.get("photo"):
        wiki = (hit.get("extratags") or {}).get("wikipedia") if hit else None
        if wiki and ":" in wiki:
            lang, title = wiki.split(":", 1)
            out["photo"] = _wiki_photo(title, lang)
        if not out.get("photo"):
            out["photo"] = _wiki_search_photo(card.get("name", ""))
    return out


def _simple(text: str) -> str:
    """'Good News (feat. X) - Remastered' -> 'good news': for comparing titles and artists."""
    import re
    text = re.sub(r"\s*[\(\[].*?[\)\]]", "", str(text or "").lower())
    text = re.sub(r"\s+-\s+.*$", "", text)
    return re.sub(r"[^a-z0-9؀-ۿ]+", " ", text).strip()


KNOCKOFF = ("karaoke", "tribute", "cover", "instrumental", "originally performed", "made famous", "lullaby", "8-bit", "8 bit")


def _best_song(rows: list[dict], card: dict) -> dict | None:
    """The search hit that really is this song by this artist. Owner saw wrong covers and details (2026-11-21): the
    first hit was often a karaoke or cover version. No good match -> None, and the card keeps only what the bot
    wrote rather than show someone else's song."""
    title, artist, album = _simple(card.get("title")), _simple(card.get("artist")), _simple(card.get("album"))
    best, best_score = None, (0, 0)
    for row in rows:
        name, who, coll = _simple(row.get("trackName")), _simple(row.get("artistName")), _simple(row.get("collectionName"))
        raw = f"{row.get('trackName', '')} {row.get('collectionName', '')} {row.get('artistName', '')}".lower()
        # whole words only: "cover" must not throw out Eminem's "Recovery"
        knock = __import__("re").compile(r"\b(" + "|".join(__import__("re").escape(k) for k in KNOCKOFF) + r")\b")
        if knock.search(raw) and not knock.search((card.get("title") or "").lower()):
            continue
        score = 0
        if name == title:
            score += 4
        elif title and (title in name or name in title):
            score += 2
        else:
            continue
        if artist:
            if who == artist or artist in who.split(" ") or artist in who:
                score += 4
            else:
                continue  # another artist's song with the same title
        if album and coll == album:
            score += 2
        # The original album beats soundtracks, best-ofs and edited copies ("Not Afraid" came back on the STANS
        # soundtrack, 2026-11-21); among equals the earliest release is the original.
        if REISSUE.search(f"{row.get('collectionName', '')} {row.get('trackName', '')}"):
            score -= 2
        if row.get("trackExplicitness") == "cleaned":
            score -= 1
        key = (score, -_year(row))
        if best is None or key > best_score:
            best, best_score = row, key
    return best


REISSUE = __import__("re").compile(r"soundtrack|greatest|hits|best of|collection|curtain call|anthology|live|deluxe|"
                                   r"edited|remaster|anniversary|edition|mixtape|compilation|now that's| - single", __import__("re").I)


def _year(row: dict) -> int:
    try:
        return int(str(row.get("releaseDate", ""))[:4] or 9999)
    except ValueError:
        return 9999


def song(card: dict) -> dict:
    out = dict(card)
    query = " ".join(x for x in (card.get("title"), card.get("artist")) if x)
    try:
        rows = []
        for country in ("AE", "US"):  # the UAE store lacks some original albums (Eminem's Recovery)
            rows += _get("https://itunes.apple.com/search?" + urllib.parse.urlencode(
                {"term": query, "entity": "song", "limit": 25, "country": country})).get("results") or []
        hit = _best_song(rows, card) or {}
    except Exception as exc:  # noqa: BLE001
        log.info("song lookup failed for %r: %s", query, exc)
        hit = {}
    if hit:
        art = hit.get("artworkUrl100") or ""
        if not out.get("artwork") and art:
            out["artwork"] = art.replace("100x100bb", "600x600bb")
        out["album"] = out.get("album") or hit.get("collectionName")
        out["artist"] = out.get("artist") or hit.get("artistName")
        out["title"] = hit.get("trackName") if _simple(hit.get("trackName")) == _simple(out.get("title")) else out.get("title")
        out["apple"] = hit.get("trackViewUrl")
        if not out.get("url"):
            out["url"] = hit.get("trackViewUrl")
    out["spotify"] = out.get("spotify") or "https://open.spotify.com/search/" + urllib.parse.quote(query)
    return out


IMG_MAX = 8 * 1024 * 1024
BROWSER_UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36",
              "Accept": "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8"}


def _public_host(host: str) -> bool:
    """Only public internet hosts: never this PC or the home network (the proxy must not reach them)."""
    import ipaddress
    import socket
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return False
    return True


def fetch_image(url: str, cache_dir) -> tuple[bytes, str] | None:
    """A card's photo from the web, fetched by the hub: many shops refuse pictures shown on other sites (Sony's
    product photo came back blocked in the app). Images only, at most 8 MB, cached on disk by address."""
    import hashlib
    from pathlib import Path
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname or not _public_host(parts.hostname):
        return None
    folder = Path(cache_dir)
    folder.mkdir(parents=True, exist_ok=True)
    key = hashlib.sha1(url.encode()).hexdigest()
    for hit in folder.glob(f"{key}.*"):
        mime = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp", "gif": "image/gif", "avif": "image/avif",
                "svg": "image/svg+xml"}.get(hit.suffix[1:], "image/jpeg")
        return hit.read_bytes(), mime
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=BROWSER_UA), timeout=10) as r:  # noqa: S310
            mime = (r.headers.get("content-type") or "").split(";")[0].strip().lower()
            data = r.read(IMG_MAX + 1)
    except Exception as exc:  # noqa: BLE001
        log.info("card image failed %s: %s", parts.hostname, exc)
        return None
    if not mime.startswith("image/") or len(data) > IMG_MAX:
        return None
    ext = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif",
           "image/svg+xml": "svg"}.get(mime, "jpg")
    with contextlib.suppress(OSError):
        (folder / f"{key}.{ext}").write_bytes(data)
    return data, mime


def _geocode(query: str) -> tuple[float, float] | None:
    """A place's coordinates from OpenStreetMap's Nominatim, trying the UAE when the name alone finds nothing."""
    for q in (query, f"{query}, United Arab Emirates"):
        try:
            rows = _get("https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode({"q": q, "format": "jsonv2", "limit": 1}))
        except Exception:  # noqa: BLE001
            rows = []
        if rows:
            return float(rows[0]["lat"]), float(rows[0]["lon"])
    return None


def route(card: dict) -> dict:
    """A drive: both ends' coordinates, the drive time and distance in normal traffic, and the road's shape (OSRM's
    free public router; it has no live traffic and can't avoid tolls, so the card's Google Maps button does that)."""
    out = dict(card)
    a = tuple(card["a"]) if card.get("a") else _geocode(str(card.get("from") or ""))
    b = tuple(card["b"]) if card.get("b") else _geocode(str(card.get("to") or ""))
    if not a or not b:
        return out
    out["a"], out["b"] = [round(a[0], 6), round(a[1], 6)], [round(b[0], 6), round(b[1], 6)]
    try:
        data = _get(f"https://router.project-osrm.org/route/v1/driving/{a[1]},{a[0]};{b[1]},{b[0]}?overview=simplified&geometries=geojson", timeout=10)
        best = (data.get("routes") or [{}])[0]
        out["minutes"] = round(best["duration"] / 60)
        out["km"] = round(best["distance"] / 1000, 1)
        coords = best.get("geometry", {}).get("coordinates") or []
        step = max(1, len(coords) // 80)
        out["path"] = [[round(lat, 5), round(lng, 5)] for lng, lat in coords[::step]] + ([[round(coords[-1][1], 5), round(coords[-1][0], 5)]] if coords else [])
    except Exception as exc:  # noqa: BLE001
        log.info("route lookup failed: %s", exc)
    return out


def playlist(card: dict) -> dict:
    """A Spotify playlist or album link: its cover and name from Spotify's public oEmbed (no account needed)."""
    out = dict(card)
    try:
        data = _get("https://open.spotify.com/oembed?" + urllib.parse.urlencode({"url": card["spotify"]}))
        out["artwork"] = out.get("artwork") or data.get("thumbnail_url")
        out["title"] = out.get("title") or data.get("title")
    except Exception as exc:  # noqa: BLE001
        log.info("spotify oembed failed: %s", exc)
    return out


def lookup(card: dict) -> dict:
    key = json.dumps(card, sort_keys=True)
    if key in _cache:
        _cache.move_to_end(key)
        return _cache[key]
    kind = card.get("kind")
    spotify_list = kind == "music" and any(p in str(card.get("spotify") or "") for p in ("/playlist/", "/album/"))
    filled = (place(card) if kind == "map" else route(card) if kind == "route" else playlist(card) if spotify_list
              else song(card) if kind == "music" else dict(card))
    _cache[key] = filled
    while len(_cache) > 500:
        _cache.popitem(last=False)
    return filled
