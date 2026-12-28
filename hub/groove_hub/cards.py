"""Fills the gaps in a bot's map and music cards (app/src/lib/cards.ts), using free services with no account:

- a place: coordinates from OpenStreetMap's Nominatim;
- a song: the album cover, album name and an Apple Music link from Apple's public search, plus a Spotify search
  link (Spotify's own API needs an account).

Only the place or song name leaves the PC. Results are cached for the hub's lifetime.
"""
from __future__ import annotations

import contextlib
import json
import logging
import re
import threading
import time
import urllib.parse
import urllib.request
from collections import OrderedDict

log = logging.getLogger("groove.cards")

UA = {"User-Agent": "GrooveBot/0.1 (personal assistant app)", "Accept-Language": "en"}
_cache: OrderedDict[str, dict] = OrderedDict()


def _get(url: str, timeout: float = 6) -> dict | list:
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:  # noqa: S310
        return json.loads(r.read().decode("utf-8"))


def place(card: dict) -> dict:
    out = dict(card)
    name, address = card.get("name"), card.get("address")
    query = ", ".join(x for x in (name, address) if x)
    missing_coordinates = out.get("lat") is None or out.get("lng") is None
    queries = (query, address) if missing_coordinates and address and address != query else (query,)
    hit: dict = {}
    for candidate in queries:
        try:
            rows = _get("https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(
                {"q": candidate, "format": "jsonv2", "limit": 1, "extratags": 1, "addressdetails": 0}))
        except Exception as exc:  # noqa: BLE001
            log.info("place lookup failed for %r: %s", candidate, exc)
            break
        if rows:
            hit = rows[0]
            break
    if hit and missing_coordinates:
        out["lat"], out["lng"] = float(hit["lat"]), float(hit["lon"])
    if hit and not out.get("address"):
        out["address"] = ", ".join(hit.get("display_name", "").split(", ")[1:4]) or None
    return out


def _simple(text: str) -> str:
    """'Good News (feat. X) - Remastered' -> 'good news': for comparing titles and artists."""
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
        knock = re.compile(r"\b(" + "|".join(re.escape(k) for k in KNOCKOFF) + r")\b")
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


REISSUE = re.compile(r"soundtrack|greatest|hits|best of|collection|curtain call|anthology|live|deluxe|"
                                   r"edited|remaster|anniversary|edition|mixtape|compilation|now that's| - single", re.I)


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


def sniff_image(data: bytes) -> str | None:
    """The picture type a file's first bytes show (JPEG, PNG, GIF, WebP, AVIF), or None for anything else."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[4:8] == b"ftyp" and data[8:12] in (b"avif", b"avis"):
        return "image/avif"
    return None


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
    if len(data) > IMG_MAX:
        return None
    if not mime.startswith("image/"):
        # Some shops' image servers label pictures application/octet-stream or not at all (Barbora's .avif
        # product photos, 2026-12-08): trust the file's own first bytes instead of the label.
        mime = sniff_image(data) or ""
        if not mime:
            return None
    ext = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif",
           "image/svg+xml": "svg"}.get(mime, "jpg")
    with contextlib.suppress(OSError):
        (folder / f"{key}.{ext}").write_bytes(data)
    return data, mime


def _geocode(query: str) -> tuple[float, float] | None:
    """A place's coordinates from OpenStreetMap's Nominatim."""
    for q in (query,):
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


PAGE_MAX = 3 * 1024 * 1024
# Where a shop page names its main product picture, best first. Amazon keeps it in the landing image's attributes
# (og:image is often missing there); most other shops have og:image or JSON-LD.
PRODUCT_IMAGE = [
    r'id="landingImage"[^>]*data-old-hires="(https://[^"]+)"',
    r'data-old-hires="(https://[^"]+)"',
    r'"hiRes":"(https://[^"]+)"',
    r'"large":"(https://[^"]+)"',
    r'data-a-dynamic-image="\{&quot;(https://[^&]+)&quot;',
    r"""<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["'](https://[^"']+)""",
    r"""<meta[^>]+content=["'](https://[^"']+)["'][^>]+property=["']og:image["']""",
    r"""<meta[^>]+name=["']twitter:image["'][^>]+content=["'](https://[^"']+)""",
    r'"image"\s*:\s*"(https://[^"]+)"',
    r'"image"\s*:\s*\[\s*"(https://[^"]+)"',
    # Last resort: the first picture filed under a product folder, as in a shop's own gallery (Barbora names its
    # photo only in <picture> sources, 2026-12-08). JPEG/PNG/WebP rather than the AVIF twin.
    r"""["'\s,=](https://[^"'\s<>,]+/products?/[^"'\s<>,]+\.(?:jpe?g|png|webp)(?:\?[^"'\s<>,]*)?)""",
]


# A site's own share picture says nothing about the item: one shop names "/static/img/og-image.png" on every skin's page
# (Owner, 28 Dec 2026: a found skin came without its photo).
SITE_PICTURE = re.compile(r"(?:^|[/_.-])(?:og|opengraph|open-graph|logo|logos|favicon|placeholder|default|share|sharing|social|banner|"
                          r"no-?image|sprite)(?:[-_]?(?:image|img|card|preview|share|banner|default|logo))?(?:[-_]?\d+(?:x\d+)?)?"
                          r"(?:[-_][a-z0-9]{1,12})?(?:\.\w+)?$", re.I)


def is_site_picture(address: str) -> bool:
    return bool(SITE_PICTURE.search(urllib.parse.urlsplit(address).path))


def _store_photo(url: str) -> str | None:
    """The product picture on the shop's own page for this exact link. Owner saw a Doors T-shirt card showing the
    Sublime shirt (2026-12-03): the bot had reused a photo it saved for another product, so the shop's picture for
    the card's own link wins over the bot's file. Public https pages only; None when the shop blocks the fetch."""
    import gzip
    import html
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https" or not parts.hostname or not _public_host(parts.hostname):
        return None
    headers = {**BROWSER_UA, "Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9",
               "Accept-Encoding": "gzip"}
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=12) as r:  # noqa: S310
            data = r.read(PAGE_MAX)
            if (r.headers.get("content-encoding") or "").lower() == "gzip":
                data = gzip.decompress(data)
    except Exception as exc:  # noqa: BLE001
        log.info("product page failed %s: %s", parts.hostname, exc)
        return None
    page = data.decode("utf-8", "replace")
    for pattern in PRODUCT_IMAGE:
        for hit in list(re.finditer(pattern, page, re.I))[:4]:
            found = html.unescape(hit.group(1)).replace(r"\u002F", "/").replace(r"\/", "/")
            if found.startswith("https://") and not found.lower().endswith((".svg", ".gif")) and not is_site_picture(found):
                return found
    return None


# NAME is the item's name, SITE the pattern of a site's own share picture. The picture whose alt text or address names the
# item wins over a page picture that is only the biggest one.
PHOTO_JS = r"""((NAME, SITE) => {
  const meta = (s) => { const m = document.querySelector(s); return m && (m.content || m.getAttribute('content')) || '' };
  const site = (a) => { try { return SITE.test(new URL(a, location.href).pathname) } catch (e) { return true } };
  let u = meta('meta[property="og:image:secure_url"]') || meta('meta[property="og:image"]') || meta('meta[name="twitter:image"]');
  if (u && site(u)) u = '';
  if (!u) for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try { const d = JSON.parse(s.textContent); const items = Array.isArray(d) ? d : [d];
      for (const it of items) { const im = it && (it.image || (it['@graph'] || []).map((g) => g.image).find(Boolean));
        const v = Array.isArray(im) ? im[0] : (im && im.url) || im; if (typeof v === 'string' && !site(v)) { u = v; break } } } catch (e) {}
    if (u) break }
  if (!u) { let best = null, score = 0; const words = (NAME.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []);
    for (const img of document.images) { const r = img.getBoundingClientRect(); const a = img.naturalWidth * img.naturalHeight; const src = img.currentSrc || img.src || '';
      if (r.top > innerHeight * 1.5 || img.naturalWidth < 100 || !src || site(src)) continue;
      const said = (img.alt + ' ' + src).toLowerCase(); const hits = words.filter((w) => said.includes(w)).length;
      const named = words.length > 0 && hits >= Math.min(2, words.length);
      if (!named && img.naturalWidth < 300) continue;
      const s = a * (named ? 100 * hits : 1); if (s > score) { best = img; score = s } }
    u = best ? (best.currentSrc || best.src) : '' }
  return u ? new URL(u, location.href).href : ''
})"""


def _photo_js(name: str) -> str:
    return f"{PHOTO_JS}({json.dumps(name)}, /{SITE_PICTURE.pattern.replace('/', chr(92) + '/')}/i)"


def _browser_photo(url: str, name: str = "") -> str | None:
    """The shop's product picture read through the bots' own Chrome. Zara, H&M, Noon and other shops refuse a plain
    fetch, so the bot sent a screenshot of the page as the "photo" (Owner, 4 Dec 2026: "get the photo, not a
    screenshot"). The page opens in a background tab of the shared browser, the picture address is read, the tab
    closes. None when the browser isn't open or nothing is found in time."""
    import time
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https" or not parts.hostname or not _public_host(parts.hostname):
        return None
    try:
        from websockets.sync.client import connect
        from . import takeover
        port = takeover.shared_browser_port("default")
    except Exception:  # noqa: BLE001 - no browser, no websockets: the card keeps the bot's photo
        return None
    if not port:
        return None
    target = None
    try:
        req = urllib.request.Request(f"http://127.0.0.1:{port}/json/new?{urllib.parse.quote(url, safe='')}", method="PUT")
        with urllib.request.urlopen(req, timeout=5) as r:  # noqa: S310 - loopback DevTools
            target = json.loads(r.read())
        with connect(target["webSocketDebuggerUrl"], open_timeout=5, max_size=None) as ws:
            deadline = time.monotonic() + 15
            seq = 0
            while time.monotonic() < deadline:
                time.sleep(1.0)
                seq += 1
                ws.send(json.dumps({"id": seq, "method": "Runtime.evaluate", "params": {"expression": _photo_js(name), "returnByValue": True}}))
                while True:
                    msg = json.loads(ws.recv(timeout=5))
                    if msg.get("id") == seq:
                        break
                found = str(((msg.get("result") or {}).get("result") or {}).get("value") or "")
                if found.startswith("https://") and not found.lower().split("?")[0].endswith((".svg", ".gif")) and not is_site_picture(found):
                    return found
    except Exception as exc:  # noqa: BLE001
        log.info("product photo via browser failed %s: %s", parts.hostname, exc)
    finally:
        if target and target.get("id"):
            with contextlib.suppress(Exception):
                urllib.request.urlopen(f"http://127.0.0.1:{port}/json/close/{target['id']}", timeout=3).close()  # noqa: S310
    return None


def _words(text: str) -> set[str]:
    return set(re.findall(r"\w+", text.lower()))


#: Pictures of something made for the item, not of the item ("case for Sony WH-1000XM6"), unless the item is one itself.
ADD_ONS = {"case", "cover", "sleeve", "pouch", "replacement", "compatible", "protector", "stand", "review", "vs", "unboxing", "fake"}


def _host(url: str) -> str:
    return (urllib.parse.urlsplit(url).hostname or "").removeprefix("www.")


def _is_banner(row: dict) -> bool:
    """A picture made for sharing a link (1200x630), often with a price or a slogan written on it."""
    try:
        return 1.8 <= float(row.get("width") or 0) / float(row.get("height") or 0) <= 2.0
    except (TypeError, ValueError, ZeroDivisionError):
        return False


def _searched_photo(name: str, url: str) -> tuple[str | None, str | None]:
    """(the shop's own picture, another site's picture) of exactly this item, from an image search with Hermes' own search
    library. Only the item's name is searched, and every word of it must be in the picture's title. Without the library, none."""
    wanted = _words(name)
    if len(wanted) < 2:
        return None, None
    try:
        from ddgs import DDGS
        rows = DDGS(timeout=8).images(name, max_results=25, safesearch="on")
    except Exception as exc:  # noqa: BLE001 - no library, no answer or no hits: the other ways are tried
        log.info("image search gave nothing: %s", type(exc).__name__)
        return None, None
    fits = []
    for row in rows:
        title, picture = _words(str(row.get("title") or "")), str(row.get("image") or "")
        if picture.startswith("https://") and wanted <= title and not (title & ADD_ONS) - wanted and not is_site_picture(picture) \
                and not urllib.parse.urlsplit(picture).path.lower().endswith((".svg", ".gif")):
            fits.append((picture, _host(str(row.get("url") or "")), _is_banner(row)))
    shop, plain = _host(url), [fit for fit in fits if not fit[2]]
    fits = plain or fits  # a banner only when nothing shows just the item
    return next((p for p, host, _ in fits if shop and host == shop), None), next((p for p, *_ in fits), None)


def product(card: dict) -> dict:
    """The shop's own photo for the card's link, else the one on the page or at the address the bot named as `photo:`
    (28 Dec 2026: a shop's link that opens its front page, while another site shows exactly that item)."""
    out, name, given = dict(card), str(card.get("name") or ""), str(card.get("photo") or "")
    pages = [str(card["url"])] if card.get("url") else []
    if given.startswith("https://") and not re.search(r"\.(?:jpe?g|png|webp|avif)$", urllib.parse.urlsplit(given).path, re.I):
        pages.append(given)
    photo = next(filter(None, (_store_photo(page) for page in pages)), None)
    if not photo:
        of_shop, elsewhere = _searched_photo(name, str(card.get("url") or ""))
        # The browser takes up to half a minute at a shop that blocks it, so it is the last way.
        photo = of_shop or elsewhere or next(filter(None, (_from_browser(page, name) for page in pages)), None)
    if photo:
        out["storePhoto"] = photo
    return out


_browser_turn = threading.Lock()  # a long chat full of found items must not open a tab for each at once
_browser_missed: dict[str, float] = {}
BROWSER_AGAIN = 3600


def _from_browser(url: str, name: str) -> str | None:
    with _browser_turn:
        if time.time() - _browser_missed.get(url, 0) < BROWSER_AGAIN:
            return None
        photo = _browser_photo(url, name)
        if not photo:
            _browser_missed[url] = time.time()
        return photo


def found(card: dict) -> bool:
    """True when a lookup got what the card was missing (a product's photo, a place's coordinates, a song's cover,
    a drive's time). A miss must not be kept: a Barbora card stayed photo-less for a day (2026-12-08)."""
    kind = card.get("kind")
    if kind == "product":
        return bool(card.get("storePhoto")) or not (card.get("url") or card.get("photo"))
    if kind == "map":
        return card.get("lat") is not None and card.get("lng") is not None
    if kind == "music":
        return bool(card.get("artwork"))
    if kind == "route":
        return card.get("minutes") is not None
    return True


def lookup(card: dict) -> dict:
    key = json.dumps(card, sort_keys=True)
    if key in _cache:
        _cache.move_to_end(key)
        return _cache[key]
    kind = card.get("kind")
    spotify_list = kind == "music" and any(p in str(card.get("spotify") or "") for p in ("/playlist/", "/album/"))
    filled = (place(card) if kind == "map" else route(card) if kind == "route" else playlist(card) if spotify_list
              else song(card) if kind == "music" else product(card) if kind == "product" else dict(card))
    if found(filled):  # a miss is asked again next time: the shop or the bots' browser may answer then
        _cache[key] = filled
    while len(_cache) > 500:
        _cache.popitem(last=False)
    return filled
