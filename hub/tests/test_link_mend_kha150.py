"""A link the bot cut short while retyping a checked answer is made whole again (KHA-150)."""
import pytest

from groove_hub.expert import shown
from groove_hub.expert.packs import Store

FULL = "https://shop.example/pharmacy/town/pharmacy-town-main-street"


@pytest.fixture(autouse=True)
def saved(monkeypatch, tmp_path):
    monkeypatch.setattr(shown, "ROOT_DIR", tmp_path)
    return Store(tmp_path).save({"topic": "quick", "question": "q", "answer": f"**Open.** ([shop.example]({FULL})) and [news](https://news.example/a/story-one) [n](https://news.example/a/story-two)", "facts": []})


def test_a_cut_link_is_whole_again():
    assert shown.fill("**Open.** ([Shop](https://shop.example/pharmacy/town/pharmacy-town))") == f"**Open.** ([Shop]({FULL}))"


@pytest.mark.parametrize("url", [FULL, "https://shop.example/pharmacy/town", "https://shop.example", "https://other.example/pharmacy", "https://news.example/a/story"])
def test_other_links_stay_as_they_are(url):
    assert shown.fill(f"[x]({url})") == f"[x]({url})"


def _stream(parts):
    s, out = shown.Stream(), []
    for p in parts:
        out += s.events({"type": "message.delta", "session_id": "s", "payload": {"text": p}})
    out += s.events({"type": "message.complete", "session_id": "s", "payload": {}})
    return "".join(e["payload"].get("text", "") for e in out)


def test_the_words_streamed_to_the_app_carry_the_whole_link():
    said = "**Open.** ([Shop](https://shop.example/pharmacy/town/pharmacy-town)) See [1] and a[0]"
    want = said.replace("pharmacy-town)", "pharmacy-town-main-street)")
    assert _stream(list(said)) == want and _stream([said]) == want and _stream([said[i:i + 7] for i in range(0, len(said), 7)]) == want


def test_a_mark_still_becomes_the_answer(saved):
    for size in (1, 5, 100):
        mark = shown.mark(saved)
        assert _stream([mark[i:i + size] for i in range(0, len(mark), size)]).startswith("**Open.**")


def test_nothing_saved_changes_nothing(monkeypatch, tmp_path):
    monkeypatch.setattr(shown, "ROOT_DIR", tmp_path / "none")
    assert shown.fill("[x](https://a.example/b)") == "[x](https://a.example/b)"
