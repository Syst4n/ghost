"""The main color of a bot's photo avatar, so the apps can tint the user's bubbles with it.

A simple pass over a small copy of the picture: greys, near-black and near-white pixels are skipped, the
rest are sorted into hue bins weighted by how vivid they are, and the strongest bin (with its two
neighbours) is averaged into one color. A photo with almost no color gives None (the apps keep grey).
Needs Pillow; without it every photo gives None.
"""
from __future__ import annotations

import colorsys
import contextlib
from functools import lru_cache
from pathlib import Path

BINS = 24


@lru_cache(maxsize=64)
def _color(path: str, mtime: float) -> str | None:  # mtime is part of the cache key
    from PIL import Image

    with Image.open(path) as img:
        img = img.convert("RGBA")
        img.thumbnail((64, 64))
        pixels = list(img.getdata())
    weight = [0.0] * BINS
    sums = [[0.0, 0.0, 0.0] for _ in range(BINS)]
    seen = 0
    for r, g, b, a in pixels:
        if a < 128:
            continue
        seen += 1
        h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
        if s < 0.25 or v < 0.15 or (v > 0.95 and s < 0.35):
            continue
        w = s * v
        i = int(h * BINS) % BINS
        weight[i] += w
        sums[i][0] += r * w
        sums[i][1] += g * w
        sums[i][2] += b * w
    if not seen:
        return None
    near = lambda i: [(i - 1) % BINS, i, (i + 1) % BINS]  # noqa: E731
    best = max(range(BINS), key=lambda i: sum(weight[j] for j in near(i)))
    total = sum(weight[j] for j in near(best))
    # Too little color to call it the picture's color (a black-and-white photo, a small colored dot).
    if total < seen * 0.03:
        return None
    r, g, b = (sum(sums[j][k] for j in near(best)) / total for k in range(3))
    return "#{:02x}{:02x}{:02x}".format(round(r), round(g), round(b))


def avatar_color(path: Path) -> str | None:
    """The photo's main color as #rrggbb, or None. Never raises."""
    with contextlib.suppress(Exception):
        return _color(str(path), path.stat().st_mtime)
    return None
