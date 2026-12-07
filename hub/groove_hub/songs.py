"""Lyrics pages, built in (Owner, 25 Nov 2026: "even a dumb model should be able to do this without spending usage").

The hub does the whole job, so a bot only passes on a path:
  * now_playing(): what this computer is playing: on Windows from its media controls (Spotify, Apple Music, a browser
    tab...) with Spotify's window title ("Artist - Song") as a fallback; on a Mac from the Music and Spotify apps;
  * find(): the song on Apple's public search (the original release, not a karaoke or cover version);
  * lyrics(): the words from LRCLIB, a free open lyrics database (no account);
  * the artwork's main color themes the page;
  * build_page(): writes <workspace>/pages/<artist>-<song>.page.tsx with the data as JSON and the Lyrics page part.
Only the song's name leaves the computer.
"""
from __future__ import annotations

import colorsys
import json
import logging
import re
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path

from . import cards
from .avatar_color import avatar_color

log = logging.getLogger("groove.songs")

UA = {"User-Agent": "GrooveBot/0.1 (https://github.com/example/private-project)"}
CREATE_NO_WINDOW = 0x08000000

# Windows PowerShell 5.1 reaches the WinRT media session API; pwsh 7 can't. Prints JSON, one row per session.
_NOW_PLAYING_PS = r"""
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$m=[System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'}|select -First 1
function W($op,[Type]$t){$k=$m.MakeGenericMethod($t).Invoke($null,@($op));$null=$k.Wait(4000);$k.Result}
$null=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$g=W ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$o=@()
foreach($s in $g.GetSessions()){
  $p=W ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  $o+=[pscustomobject]@{app=$s.SourceAppUserModelId;status="$($s.GetPlaybackInfo().PlaybackStatus)";title=$p.Title;artist=$p.Artist;album=$p.AlbumTitle}
}
$w=(Get-Process Spotify -ErrorAction SilentlyContinue|?{$_.MainWindowTitle -match ' - '}|select -First 1).MainWindowTitle
[pscustomobject]@{sessions=@($o);spotify=$w}|ConvertTo-Json -Compress -Depth 4
"""


def _ps_exe() -> str:
    import os
    root = os.environ.get("SystemRoot", r"C:\Windows")
    return str(Path(root) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe")


# A Mac asks the Music and Spotify apps that are already open (it never starts one), one small script per app: a
# script naming an app that isn't installed doesn't even compile, so Spotify's must not take Music's down with it.
# Each prints: app, state, title, artist, album separated by tabs. The first time, macOS asks to let the hub control
# each app.
_MAC_PLAYERS = ("Music", "Spotify")
_MAC_PLAYER_NAMES = {"Music": "Apple Music", "Spotify": "Spotify"}
_NOW_PLAYING_APP = """
if application "{app}" is running then
  tell application "{app}"
    if player state is not stopped then
      set t to current track
      return "{label}" & (ASCII character 9) & (player state as text) & (ASCII character 9) & (name of t) & (ASCII character 9) & (artist of t) & (ASCII character 9) & (album of t)
    end if
  end tell
end if
return ""
"""


def parse_mac_now_playing(text: str) -> dict | None:
    """The playing track first, else a paused one."""
    rows = []
    for line in text.splitlines():
        parts = line.split("\t")
        if len(parts) >= 5 and parts[2].strip():
            rows.append({"title": parts[2].strip(), "artist": parts[3].strip(), "album": parts[4].strip(),
                         "app": parts[0].strip(), "playing": parts[1].strip() == "playing"})
    rows.sort(key=lambda r: not r["playing"])
    return rows[0] if rows else None


def _now_playing_mac() -> dict | None:
    lines = []
    for app in _MAC_PLAYERS:
        script = _NOW_PLAYING_APP.format(app=app, label=_MAC_PLAYER_NAMES[app])
        try:
            out = subprocess.run(["/usr/bin/osascript", "-e", script], capture_output=True, text=True, timeout=20)
        except (OSError, subprocess.TimeoutExpired) as exc:
            log.info("now playing lookup in %s failed: %s", app, exc)
            continue
        if out.returncode:  # not installed, or the hub may not control it yet
            log.info("now playing lookup in %s failed: %s", app, out.stderr.strip()[:200])
        lines.append(out.stdout.strip())
    return parse_mac_now_playing("\n".join(lines))


def now_playing() -> dict | None:
    """{title, artist, album, app} for what the computer is playing now (a paused track counts if nothing plays), or None."""
    if sys.platform == "darwin":
        return _now_playing_mac()
    try:
        out = subprocess.run([_ps_exe(), "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", _NOW_PLAYING_PS],
                             capture_output=True, text=True, timeout=20, creationflags=CREATE_NO_WINDOW)
        data = json.loads(out.stdout.strip() or "{}")
    except Exception as exc:  # noqa: BLE001 - no media session is a normal answer
        log.info("now playing lookup failed: %s", exc)
        return None
    sessions = [s for s in (data.get("sessions") or []) if isinstance(s, dict) and s.get("title")]
    sessions.sort(key=lambda s: s.get("status") != "Playing")
    if sessions:
        s = sessions[0]
        return {"title": s["title"], "artist": s.get("artist") or "", "album": s.get("album") or "", "app": s.get("app") or "",
                "playing": s.get("status") == "Playing"}
    title = str(data.get("spotify") or "")
    if " - " in title:
        artist, song = title.split(" - ", 1)
        return {"title": song.strip(), "artist": artist.strip(), "album": "", "app": "Spotify", "playing": True}
    return None


def _get(url: str, timeout: float = 8) -> dict | list:
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:  # noqa: S310
        return json.loads(r.read().decode("utf-8"))


def parse_query(query: str) -> dict:
    """'Nightwish - Our Decades in the Sun', 'Our Decades in the Sun by Nightwish' or just a title."""
    q = re.sub(r"\blyrics?\b", " ", query, flags=re.I).strip(" \"'.,!?")
    q = re.sub(r"\s+", " ", q)
    m = re.match(r"(?P<title>.+?)\s+by\s+(?P<artist>.+)$", q, re.I)
    if m:
        return {"title": m["title"].strip(), "artist": m["artist"].strip()}
    if " - " in q:
        a, b = q.split(" - ", 1)
        return {"title": b.strip(), "artist": a.strip()}
    return {"title": q, "artist": ""}


def find(card: dict) -> dict:
    """The song on Apple's public search: {title, artist, album, year, artwork, apple, duration}. With only a title,
    the best-known match wins. Falls back to what was asked when nothing matches."""
    query = " ".join(x for x in (card.get("title"), card.get("artist")) if x)
    rows: list[dict] = []
    for country in ("AE", "US"):
        try:
            rows += _get("https://itunes.apple.com/search?" + urllib.parse.urlencode(
                {"term": query, "entity": "song", "limit": 25, "country": country})).get("results") or []
        except Exception as exc:  # noqa: BLE001
            log.info("song search failed (%s): %s", country, exc)
    hit = cards._best_song(rows, card) if rows else None  # noqa: SLF001 - shared with the music cards
    if not hit and rows and not card.get("artist"):
        hit = rows[0]
    if not hit:
        return {"title": card.get("title") or "", "artist": card.get("artist") or "", "album": card.get("album") or ""}
    art = (hit.get("artworkUrl100") or "").replace("100x100bb", "1000x1000bb")
    return {"title": hit.get("trackName") or card.get("title"), "artist": hit.get("artistName") or card.get("artist"),
            "album": card.get("album") or hit.get("collectionName") or "", "year": str(hit.get("releaseDate") or "")[:4],
            "artwork": art, "apple": hit.get("trackViewUrl") or "",
            "duration": round((hit.get("trackTimeMillis") or 0) / 1000) or None}


def lyrics(song: dict) -> str:
    """Plain lyrics from LRCLIB (exact match first, then its search). '' when it doesn't have the song."""
    params = {"track_name": song.get("title") or "", "artist_name": song.get("artist") or ""}
    if song.get("album"):
        params["album_name"] = song["album"]
    if song.get("duration"):
        params["duration"] = song["duration"]
    for url in ("https://lrclib.net/api/get?" + urllib.parse.urlencode(params),
                "https://lrclib.net/api/get?" + urllib.parse.urlencode({k: v for k, v in params.items() if k in ("track_name", "artist_name")})):
        try:
            hit = _get(url)
            if isinstance(hit, dict) and (hit.get("plainLyrics") or "").strip():
                return hit["plainLyrics"]
        except Exception:  # noqa: BLE001 - 404 when it doesn't know this exact version
            pass
    try:
        rows = _get("https://lrclib.net/api/search?" + urllib.parse.urlencode(
            {"track_name": song.get("title") or "", "artist_name": song.get("artist") or ""}))
    except Exception as exc:  # noqa: BLE001
        log.info("lyrics search failed: %s", exc)
        return ""
    want = cards._simple(song.get("title"))  # noqa: SLF001
    for row in rows if isinstance(rows, list) else []:
        if (row.get("plainLyrics") or "").strip() and cards._simple(row.get("trackName")) == want:  # noqa: SLF001
            return row["plainLyrics"]
    return ""


def verses(text: str) -> list[dict]:
    """Stanzas split on blank lines; a stanza that comes back word for word is marked as the chorus."""
    blocks = [[ln.strip() for ln in b.splitlines() if ln.strip()] for b in re.split(r"\n\s*\n", text.strip())]
    blocks = [b for b in blocks if b]
    seen: dict[str, int] = {}
    for b in blocks:
        key = "\n".join(b).lower()
        seen[key] = seen.get(key, 0) + 1
    out, n = [], 0
    for b in blocks:
        chorus = seen["\n".join(b).lower()] > 1
        if not chorus:
            n += 1
        out.append({"label": "Chorus" if chorus else f"Verse {n}", "chorus": chorus, "lines": b})
    return out


def theme_color(artwork: str, cache_dir: Path) -> str | None:
    """The artwork's main color, made deep enough to sit behind white lyrics."""
    got = cards.fetch_image(artwork, cache_dir) if artwork else None
    if not got:
        return None
    path = Path(cache_dir) / "_lyrics_cover"
    path.write_bytes(got[0])
    color = avatar_color(path) or _average_color(path)
    if not color:
        return None
    r, g, b = (int(color[i:i + 2], 16) / 255 for i in (1, 3, 5))
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    r, g, b = colorsys.hls_to_rgb(h, min(l, 0.32), min(1.0, s * 0.9))
    return "#{:02x}{:02x}{:02x}".format(round(r * 255), round(g * 255), round(b * 255))


def _average_color(path: Path) -> str | None:
    """A cover with almost no color (black and white, dark grey): its plain average, so the page still matches it."""
    try:
        from PIL import Image
        with Image.open(path) as img:
            r, g, b = img.convert("RGB").resize((1, 1), Image.Resampling.BOX).getpixel((0, 0))
        return "#{:02x}{:02x}{:02x}".format(r, g, b)
    except Exception:  # noqa: BLE001
        return None


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", cards._simple(text) or "song").strip("-")[:60] or "song"  # noqa: SLF001


PAGE = """// Built by Ghost Bot from the song's public data (Apple search, LRCLIB). Ask the bot to rebuild it; edits are kept
// until then.
const SONG = {data};

export default function App() {{
  return (
    <Page title={title}>
      <Lyrics {{...SONG}} />
    </Page>
  );
}}
"""


def page_title(artist: str, song: str) -> str:
    artist, song = artist.strip(), song.strip()
    if artist and song:
        return f"{artist} - {song}"
    return song or artist or "Lyrics"


def build_page(workspace: Path, query: str = "", cache_dir: Path | None = None) -> dict:
    """Make the page. `query` is a song ("Artist - Song", "Song by Artist", a title) or empty for what's playing now.
    Returns {path, song, artist, album, source} or {error}."""
    source = "asked"
    if query.strip():
        card = parse_query(query)
    else:
        playing = now_playing()
        if not playing:
            return {"error": "Nothing is playing on this computer, and no song was named.", "reason": "nothing_playing"}
        card, source = {"title": playing["title"], "artist": playing["artist"], "album": playing["album"]}, f"playing in {playing['app'] or 'a player'}"
    if not card.get("title"):
        return {"error": "No song title. Ask Owner which song."}
    song = find(card)
    words = lyrics(song) or (lyrics(card) if card.get("title") != song.get("title") else "")
    if not words:
        return {"error": f"No lyrics found for {song.get('title')} by {song.get('artist') or 'unknown artist'}. "
                         "Ask Owner to check the title and artist."}
    cache = Path(cache_dir or workspace / ".cache")
    data = {"song": song.get("title") or card["title"], "artist": song.get("artist") or "", "album": song.get("album") or "",
            "year": song.get("year") or "", "cover": song.get("artwork") or "", "color": theme_color(song.get("artwork") or "", cache) or "",
            "verses": verses(words)}
    pages = Path(workspace) / "pages"
    pages.mkdir(parents=True, exist_ok=True)
    path = pages / f"{_slug(data['artist'])}-{_slug(data['song'])}.page.tsx"
    title = json.dumps(page_title(data["artist"], data["song"]), ensure_ascii=False)
    path.write_text(PAGE.format(data=json.dumps({k: v for k, v in data.items() if v}, ensure_ascii=False, indent=2), title=title), encoding="utf-8")
    return {"path": str(path), "song": data["song"], "artist": data["artist"], "album": data["album"], "source": source}


ASKS = re.compile(r"\blyrics?\b|كلمات", re.I)
# "write me lyrics about rain" is songwriting, not a lookup
SONGWRITING = re.compile(r"\b(write|compose|make up|generate|create|improve|rewrite|translate my)\b[^.?!]{0,40}\blyrics?\b", re.I)
FILLER = re.compile(r"\b(give|get|show|send|find|fetch|bring|pull|grab|make|build|open|me|us|please|pls|can|could|would|you|"
                    r"the|a|an|of|for|to|this|that|current|currently|what|whats|what's|i'm|im|i|am|is|are|listening|playing|"
                    r"on|now|right|song|track|music|page|card|cards|lyric|lyrics|words|hey|hi|it|its|my|again|here|one)\b|كلمات|اغنية|أغنية|هاي|هذه|هذي", re.I)


def query_from_message(text: str) -> str | None:
    """None when the message isn't asking to look up lyrics; '' for "the lyrics of what I'm playing"; else the song."""
    if not ASKS.search(text or "") or SONGWRITING.search(text):
        return None
    # "[test] lyrics currently playing" looked up a song called "Test" (25 Nov 2026): tags in brackets aren't the song
    text = re.sub(r"\[[^\]]{0,40}\]", " ", text)
    m = re.search(r"[\"“”'‘’]([^\"“”'‘’]{2,80})[\"“”'‘’]", text)  # a quoted title wins
    if m:
        return m.group(1).strip()
    # If the user wrote "lyrics [card|page] for/of <song>", keep the song's own leading words ("The Card Cheat").
    after = re.search(r"(?:\blyrics?\b(?:\s+(?:cards?|page))?|كلمات)\s+(?:for|of)\s+(.+)$", text, re.I)
    if after:
        tail = re.sub(r"[?!.,:;]+", " ", after.group(1)).split()
        if tail and not all(FILLER.fullmatch(w) for w in tail):
            while tail and FILLER.fullmatch(tail[-1]):
                tail.pop()
            rest = " ".join(tail).strip(" -")
            return rest if len(rest) >= 3 else ""
    # drop the request words only from the ends, so a title keeps its own "the", "of" or "my"
    cleaned = re.sub(r"\blyrics?\s+(?:cards?|page)\b|\blyrics?\b|كلمات|اغنية|أغنية", " ", re.sub(r"[?!.,:;]+", " ", text), flags=re.I)
    words = cleaned.split()
    while words and FILLER.fullmatch(words[0]):
        words.pop(0)
    while words and FILLER.fullmatch(words[-1]):
        words.pop()
    rest = " ".join(words).strip(" -")
    return rest if len(rest) >= 3 else ""
