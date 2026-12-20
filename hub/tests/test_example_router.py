"""Topic picking from job-card examples (KHA-130), with a fake embedder so no model or server is needed."""
from __future__ import annotations

import math

from groove_hub import example_router as er
from groove_hub import team_router as tr

VOCAB = ["quiz", "flashcard", "question", "lecture", "slide", "explain", "calendar", "block", "move", "gym",
         "squat", "recipe", "cook", "dinner", "endodontic", "test"]


def fake_embed(texts):
    out = []
    for t in texts:
        words = er.stems(t) | set(t.lower().split())
        v = [1.0 if any(w.startswith(k) for w in words) else 0.0 for k in VOCAB]
        n = math.sqrt(sum(x * x for x in v)) or 1.0
        out.append([x / n for x in v])
    return out


CARDS = {
    "recall": {"team": "school", "owns": ["quiz and flashcards"],
               "examples": ["quiz me on endodontics", "flashcards for anaesthesia", "test me with questions"]},
    "librarian": {"team": "school", "owns": ["lectures and slides explained"],
                  "examples": ["explain this slide", "what does the lecture say", "send the endodontics lecture"]},
    "planner": {"team": "command", "owns": ["calendar blocks"],
                "examples": ["move gym to Thursday in my calendar", "block 3 hours", "move the block"]},
    "chef": {"team": "training", "owns": ["recipes and cooking"],
             "examples": ["save this recipe", "what can I cook", "dinner idea"]},
}


def setup_function():
    er._cache["key"] = None


def test_picks_the_bot_whose_examples_match():
    probs = er.probabilities("give me a quiz on endodontics", list(CARDS), embed=fake_embed, cards=CARDS)
    assert max(probs, key=probs.get) == "recall"
    assert abs(sum(probs.values()) - 1.0) < 1e-6


def test_same_topic_different_ask_goes_to_the_teammate():
    probs = er.probabilities("explain the endodontics lecture slide", list(CARDS), embed=fake_embed, cards=CARDS)
    assert max(probs, key=probs.get) == "librarian"


def test_no_vectors_means_no_answer():
    assert er.probabilities("anything", list(CARDS), embed=lambda texts: None, cards=CARDS) is None


def test_fewer_than_two_carded_bots_means_no_answer():
    assert er.probabilities("cook dinner", ["chef", "stranger"], embed=fake_embed, cards=CARDS) is None


def test_router_uses_examples_and_goes_live():
    cards = [tr.card(p, p.title(), "", " ".join(c["owns"]) + " for khalil", None, p == "planner") for p, c in CARDS.items()]
    examples = lambda text, profiles: er.probabilities(text, profiles, embed=fake_embed, cards=CARDS)  # noqa: E731
    d = tr.route("save my pasta recipe and a dinner I can cook", cards, examples=examples, topic_live=True)
    assert d["kind"] == "bot" and d["bot"] == "chef"


def test_shadow_mode_still_sends_to_the_main_bot():
    cards = [tr.card(p, p.title(), "", " ".join(c["owns"]) + " for khalil", None, p == "planner") for p, c in CARDS.items()]
    examples = lambda text, profiles: er.probabilities(text, profiles, embed=fake_embed, cards=CARDS)  # noqa: E731
    d = tr.route("what can I cook for dinner, a recipe please", cards, examples=examples, topic_live=False)
    assert d["bot"] == "planner" and d["shadow"]["bot"] == "chef"
