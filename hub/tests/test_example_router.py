"""Topic picking from job-card examples (KHA-130), with a fake embedder so no model or server is needed."""
from __future__ import annotations

import math

from groove_hub import example_router as er
from groove_hub import route_model
from groove_hub import team_router as tr

VOCAB = ["quiz", "flashcard", "question", "lecture", "slide", "explain", "calendar", "block", "move", "gym",
         "squat", "recipe", "cook", "dinner", "thermodynamic", "test"]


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
               "examples": ["quiz me on thermodynamics", "flashcards for grammar", "test me with questions"]},
    "librarian": {"team": "school", "owns": ["lectures and slides explained"],
                  "examples": ["explain this slide", "what does the lecture say", "send the thermodynamics lecture"]},
    "planner": {"team": "command", "owns": ["calendar blocks"],
                "examples": ["move gym to Thursday in my calendar", "block 3 hours", "move the block"]},
    "chef": {"team": "training", "owns": ["recipes and cooking"],
             "examples": ["save this recipe", "what can I cook", "dinner idea"]},
}


def setup_function():
    er._cache["key"] = None


def test_picks_the_bot_whose_examples_match():
    probs = er.probabilities("give me a quiz on thermodynamics", list(CARDS), embed=fake_embed, cards=CARDS)
    assert max(probs, key=probs.get) == "recall"
    assert abs(sum(probs.values()) - 1.0) < 1e-6


def test_same_topic_different_ask_goes_to_the_teammate():
    probs = er.probabilities("explain the thermodynamics lecture slide", list(CARDS), embed=fake_embed, cards=CARDS)
    assert max(probs, key=probs.get) == "librarian"


def test_no_vectors_means_no_answer():
    assert er.probabilities("anything", list(CARDS), embed=lambda texts: None, cards=CARDS) is None


def test_fewer_than_two_carded_bots_means_no_answer():
    assert er.probabilities("cook dinner", ["chef", "stranger"], embed=fake_embed, cards=CARDS) is None


def test_router_uses_examples_and_goes_live():
    cards = [tr.card(p, p.title(), "", " ".join(c["owns"]) + " for Owner", None, p == "planner") for p, c in CARDS.items()]
    examples = lambda text, profiles: er.probabilities(text, profiles, embed=fake_embed, cards=CARDS)  # noqa: E731
    d = tr.route("save my pasta recipe and a dinner I can cook", cards, examples=examples, topic_live=True)
    assert d["kind"] == "bot" and d["bot"] == "chef"


def test_shadow_mode_still_sends_to_the_main_bot():
    cards = [tr.card(p, p.title(), "", " ".join(c["owns"]) + " for Owner", None, p == "planner") for p, c in CARDS.items()]
    examples = lambda text, profiles: er.probabilities(text, profiles, embed=fake_embed, cards=CARDS)  # noqa: E731
    d = tr.route("what can I cook for dinner, a recipe please", cards, examples=examples, topic_live=False)
    assert d["bot"] == "planner" and d["shadow"]["bot"] == "chef"


def test_the_classifier_learns_from_all_examples_of_all_bots():
    vecs = {p: fake_embed([*c["examples"], *c["owns"]]) for p, c in CARDS.items()}
    model = route_model.train(vecs)
    for said, want in (("a recipe for dinner", "chef"), ("quiz with flashcards", "recall"), ("move the block", "planner")):
        scores = model.scores(fake_embed([said])[0], list(CARDS))
        assert max(scores, key=scores.get) == want and scores[want] == 0.0
    assert set(model.scores(fake_embed(["dinner"])[0], ["chef", "recall"])) == {"chef", "recall"}


def test_without_the_classifier_the_closest_examples_still_decide(monkeypatch):
    monkeypatch.setattr(route_model, "train", lambda vectors: None)
    probs = er.probabilities("what can I cook for dinner", list(CARDS), embed=fake_embed, cards=CARDS)
    assert max(probs, key=probs.get) == "chef"


def test_the_index_is_built_before_the_first_message_and_only_once():
    asked = []

    def counting(texts):
        asked.append(len(texts))
        return fake_embed(texts)
    assert er.ready(CARDS, counting) is not None
    assert er.ready(CARDS, counting) is not None
    er.probabilities("cook dinner", list(CARDS), embed=counting, cards=CARDS)
    assert len(asked) == 2 and asked[1] == 1  # all examples once at start, then only the message itself


def test_a_failed_start_is_tried_again():
    assert er.ready(CARDS, lambda texts: None) is None
    assert er.ready(CARDS, fake_embed) is not None


def test_a_changed_card_only_embeds_what_is_new(monkeypatch):
    asked = []
    monkeypatch.setattr(er, "http_embed", lambda texts, timeout: asked.append(list(texts)) or fake_embed(texts))
    monkeypatch.setattr(er, "_example_vecs", {})
    er.ready(CARDS)
    changed = {**CARDS, "chef": {**CARDS["chef"], "examples": [*CARDS["chef"]["examples"], "cook a stew"]}}
    er.ready(changed)
    assert asked[1] == ["cook a stew"]
