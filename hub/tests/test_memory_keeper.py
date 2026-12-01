"""Regression checks for the automatic shared memory writer."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from groove_hub import memory_keeper as keeper


class MemoryKeeperTest(unittest.TestCase):
    def test_only_explicit_shared_owner_requests_reach_the_model(self):
        messages = [
            {"role": "user", "text": "Try again with the commands."},
            {"role": "user", "text": "Set a routine tomorrow at 8pm."},
            {"role": "user", "text": "Remember that I prefer long playlists."},
            {"role": "user", "text": "[Groove relay]\nSave to shared memory: I prefer red notebooks."},
            {"role": "assistant", "text": "Save to shared memory: I prefer orange notebooks."},
            {"role": "user", "text": "Save to shared memory: Retry the failed light command."},
            {"role": "user", "text": "Save to shared memory: I prefer blue notebooks."},
        ]
        lines = keeper.chat_requests(messages)
        self.assertEqual(keeper.review(self.unexpected_model, lines[:-1], 0), (5, []))
        self.assertEqual(keeper.review(self.classify, lines, 0), (6, [
            {"topic": "preferences", "detail": "I prefer blue notebooks."},
        ]))

    def test_duplicate_preserves_existing_page(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            items = [{"topic": "preferences", "detail": "I prefer blue notebooks."}]
            self.assertEqual(len(keeper.file_items(folder, items, "Fixture", "2026-11-25")), 1)
            original = (folder / "preferences.md").read_bytes()
            self.assertEqual(keeper.file_items(folder, items, "Other", "2026-11-26"), [])
            self.assertEqual((folder / "preferences.md").read_bytes(), original)

    def unexpected_model(self, _system, _user):
        self.fail("No qualifying request should reach the model")

    def classify(self, _system, user):
        self.assertEqual(user, "I prefer blue notebooks.")
        return json.dumps({"items": [
            {"topic": "preferences", "quote": "I prefer orange notebooks."},
            {"topic": "preferences", "quote": user, "detail": "I only buy blue notebooks.",
             "replaces": "Another bot's saved note"},
        ]})


if __name__ == "__main__":
    unittest.main()
