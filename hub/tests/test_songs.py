"""Tests for songs.py query parsing and lyrics page generation."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import songs  # noqa: E402


class QueryFromMessageTests(unittest.TestCase):
    def test_unspecified_requests_return_empty_query(self) -> None:
        for msg in (
            "send lyrics card",
            "lyrics card",
            "send me the lyrics card",
            "show lyrics card please",
            "send lyrics",
            "lyrics",
            "what are the lyrics of what I'm playing",
            "send lyrics card again",
            "[test] send lyrics card",
        ):
            self.assertEqual(songs.query_from_message(msg), "", msg)

    def test_named_songs_keep_song_query(self) -> None:
        self.assertEqual(songs.query_from_message("lyrics for Lord Huron - Drops in the Lake"), "Lord Huron - Drops in the Lake")
        self.assertEqual(songs.query_from_message("send lyrics card for Eminem - 8 Mile"), "Eminem - 8 Mile")
        self.assertEqual(songs.query_from_message('lyrics for "Card"'), "Card")
        self.assertEqual(songs.query_from_message("send the lyrics of The Card Cheat by The Clash"), "The Card Cheat by The Clash")

    def test_non_lyrics_and_songwriting_return_none(self) -> None:
        self.assertIsNone(songs.query_from_message("pay with my saved card"))
        self.assertIsNone(songs.query_from_message("write me lyrics about rain"))


class BuildPageTests(unittest.TestCase):
    def test_title_format_and_clean_card_fields(self) -> None:
        self.assertEqual(songs.page_title("Gio Pika", "Buyno Golova"), "Gio Pika - Buyno Golova")
        self.assertEqual(songs.page_title("", "Buyno Golova"), "Buyno Golova")

        fake_song = {
            "title": "Drops in the Lake",
            "artist": "Lord Huron",
            "album": "Long Lost",
            "year": "2021",
            "artwork": "",
            "apple": "https://music.apple.com/example",
        }
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            with mock.patch.object(songs, "find", return_value=fake_song), \
                 mock.patch.object(songs, "lyrics", return_value="Line one\nLine two"):
                out = songs.build_page(ws, "Lord Huron - Drops in the Lake", ws / ".cache")
            self.assertIn("path", out)
            src = Path(out["path"]).read_text(encoding="utf-8")
            self.assertIn('<Page title="Lord Huron - Drops in the Lake">', src)
            self.assertNotIn('"apple"', src)
            self.assertNotIn('"spotify"', src)
            # Extract JSON payload and confirm it parses cleanly
            start = src.index("const SONG = ") + len("const SONG = ")
            end = src.index(";\n\nexport default")
            payload = json.loads(src[start:end])
            self.assertEqual(payload["artist"], "Lord Huron")
            self.assertEqual(payload["song"], "Drops in the Lake")


if __name__ == "__main__":
    unittest.main()
