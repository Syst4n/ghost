"""KHA-140, 24 Dec 2026: three mix-ups fixed by how a message is asked. Code help is not Writer's, a product within a
budget goes to the bot that knows the goods, and a purchase with nothing left to choose goes straight to the Buyer."""
from __future__ import annotations

import pytest

from groove_hub import asked, example_router, team_router as tr
from groove_hub.buy_intent import wants_to_pay

JOBS = {"default": ["reminders"], "writer": ["writing short-video scripts"], "advisor": ["advice"], "coach": ["training"], "chef": ["food"]}


@pytest.mark.parametrize("text", ["fix the bug in my python script", "debug this function", "write a script that renames my files",
                                  "what does this traceback mean", "I get a KeyError here", "review my code", "how do I undo a git commit"])
def test_code_help_goes_to_the_main_bot_or_to_a_coder(text):
    assert asked.owner(text, JOBS) == ["default"]
    assert asked.owner(text, {**JOBS, "forge": ["write and fix code for apps"]}) == ["forge"]


@pytest.mark.parametrize("text", ["write the script for my video", "write a script about python snakes for my video", "teach me the basics of python",
                                  "write me a program for strength", "how does my body react to caffeine", "my class got moved", "the discount code doesn't work",
                                  "the terror of exams", "how many macros in rice", "quiz me on SQL"])
def test_words_that_only_look_like_code(text):
    assert not asked.coding(text)


@pytest.mark.parametrize(("text", "bot"), [
    ("find me white sneakers under 500 kr", "advisor"), ("recommend headphones, max $80", "advisor"), ("find boxing gloves under 60 euros", "coach"),
    ("which blender is good for around 50 euros", "chef")])
def test_a_product_within_a_budget_goes_to_the_bot_that_knows_the_goods(text, bot):
    assert asked.owner(text, JOBS) == [bot]


@pytest.mark.parametrize("text", ["find flights to Rome under 100 euros", "find me a hotel under 80 euros", "a present for my dad under 30 euros",
                                  "is 25 euros a normal price for a haircut", "find studies on caffeine", "find me something under 20 minutes"])
def test_other_things_with_a_budget_are_left_alone(text):
    assert asked.owner(text, JOBS) == []


def test_the_wording_adds_to_the_score_and_what_he_taught_still_wins(monkeypatch):
    cards = {p: {"team": p, "examples": ["same words"], "owns": jobs, "more": []} for p, jobs in JOBS.items()}
    monkeypatch.setattr(example_router.route_model, "train", lambda vectors: None)
    flat = lambda texts: [[1.0, 0.0] for _ in texts]  # noqa: E731 - every bot equally close
    pick = lambda learned: example_router.probabilities("fix my python script", list(cards), embed=flat, cards=cards, learned=learned)  # noqa: E731
    probs = pick([])
    assert max(probs, key=probs.get) == "default"
    probs = pick([{"text": "fix my python script", "bot": "advisor"}])
    assert max(probs, key=probs.get) == "advisor"


@pytest.mark.parametrize(("text", "bot"), [
    ("buy me a 5 dollar openrouter top up", "buyer"), ("top up openrouter with 5 dollars", "buyer"), ("buy a €20 steam gift card", "buyer"),
    ("get me a 12 month spotify subscription", "buyer"), ("buy the book Atomic Habits", "buyer"), ("buy 2 tickets for Dune 3", "buyer"),
    ("order two more of the same", "buyer"), ("pay my phone bill", "buyer"),
    ("buy me a gift card for my sister, which one is best", "advisor"), ("buy a balance board under 50 euros", "advisor"),
    ("order a credit card holder for 20 euros", "advisor"), ("buy me a good book about stoicism", "advisor"), ("buy tickets for Friday", "advisor"),
    ("buy me a good laptop", "advisor"), ("buy some decent boxing gloves", "coach")])
def test_only_a_decided_purchase_skips_the_picking(text, bot):
    assert tr.buying_bot(text) == bot


@pytest.mark.parametrize(("text", "pays"), [
    ("add 15 dollars of credit to my account", True), ("refill my travel card with 300 kr", True), ("renew my cloud plan", True), ("top up my phone with 10 euros", True),
    ("renew my passport", False), ("renew my training plan", False), ("add 20 euros to my budget", False), ("add milk to my shopping list", False),
    ("settle an argument, is a tomato a fruit", False), ("I need to pay closer attention in class", False), ("put a block in my calendar", False)])
def test_what_counts_as_paying(text, pays):
    assert wants_to_pay(text) is pays


def cards():
    return [tr.card(p, p.title(), "", f"{p} does its own work here", None, p == "default") for p in ("default", "advisor", "buyer")]


def test_a_top_up_goes_straight_to_the_buyer_and_a_search_never_does():
    even = lambda _t, ids: {i: (0.9 if i == "buyer" else 0.6) for i in ids}  # noqa: E731
    d = tr.route("top up openrouter with 5 dollars", cards(), examples=even)
    assert d["bot"] == "buyer" and "pay" in d["reason"]
    d = tr.route("find me a cheap suitcase", cards(), examples=even)
    assert d["kind"] == "ask" and "buyer" not in [o["bot"] for o in d["options"]]
    assert tr.route("which order is still on its way", cards(), examples=even)["bot"] == "buyer"
