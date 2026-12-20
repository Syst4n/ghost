"""The team router (KHA-124): named bots, team questions, follow-ups, topic picks, tiers and the dashboard log."""
from groove_hub import team_router as tr

JOBS = {
    "dana": ("Dana White", "Personal assistant: email, calendar, reminders, everyday questions"),
    "chef": ("Chef Luna", "Cooking: recipes, meal plans, groceries, kitchen questions"),
    "atlas": ("Atlas", "Travel: trips, flights, hotels, trains, visas, itineraries"),
}


def team(drafts=()):
    return [tr.card(p, n, "", "Specialist" if p in drafts else j,
                    {"mode": "auto", "fast": {"model": "luna"}, "deep": {"model": "sol"}}, p == "dana")
            for p, (n, j) in JOBS.items()]


def fake(picks):
    """A stand-in for Laya that answers with fixed probabilities."""
    return lambda _text, _q: {"bot": {"probabilities": picks}}


def test_named_bot_with_at_sign_or_words():
    cards = team()
    assert tr.route("@Chef what's for dinner", cards, decide=fake({}))["bot"] == "chef"
    d = tr.route("give this to Atlas: flights to Rome", cards, decide=fake({}))
    assert d["bot"] == "atlas" and d["task"] == "flights to Rome" and d["reason"] == "as you asked"
    assert tr.route("ask Luna to plan meals", cards)["bot"] == "chef"
    assert tr.route("find flights to Rome, give this to Atlas", cards)["task"] == "find flights to Rome"


def test_team_questions_are_answered_without_a_bot():
    cards = team()
    d = tr.route("who handles visas?", cards, decide=fake({"atlas": 0.7, "chef": 0.1, "dana": 0.2}))
    assert d["kind"] == "answer" and d["answer"].startswith("Atlas handles that")
    busy = tr.route("what is everyone doing?", cards, busy={"chef": "Meal plan"})
    assert "Chef Luna: Meal plan" in busy["answer"] and "Free:" in busy["answer"]


def test_follow_up_stays_with_the_last_bot_and_tier():
    d = tr.route("try again", team(), last="atlas", last_tier="deep", decide=fake({"chef": 0.9}))
    assert d["bot"] == "atlas" and d["tier"] == "deep" and d["reason"] == "follow-up"
    assert tr.route("lithuania", team(), last="atlas", last_age=30, decide=fake({"chef": 0.9}))["bot"] == "atlas"


def test_topic_pick_close_call_and_no_owner():
    cards = team()
    assert tr.route("what can I cook tonight", cards, decide=fake({"chef": 0.8, "atlas": 0.1, "dana": 0.1}))["bot"] == "chef"
    ask = tr.route("pasta in Rome", cards, decide=fake({"chef": 0.42, "atlas": 0.40, "dana": 0.18}))
    assert ask["kind"] == "ask" and {o["bot"] for o in ask["options"]} == {"chef", "atlas"}
    assert tr.route("hmm", cards, decide=fake({"chef": 0.3, "atlas": 0.3, "dana": 0.3}))["bot"] == "dana"


def test_draft_bots_are_never_picked_by_topic():
    d = tr.route("plan a trip to Rome", team(drafts=("chef", "atlas")), decide=fake({"atlas": 0.99}))
    assert d["bot"] == "dana"


def test_shadow_mode_logs_the_pick_but_sends_to_main_bot():
    d = tr.route("plan a trip to Rome", team(), decide=fake({"atlas": 0.9, "chef": 0.05, "dana": 0.05}), topic_live=False)
    assert d["bot"] == "dana" and d["shadow"]["bot"] == "atlas"


def test_laya_down_falls_back_to_main_bot():
    d = tr.route("quantum chromodynamics", team(), decide=lambda *_: None)
    assert d["bot"] == "dana"


def test_tier_hard_work_goes_deep_and_bot_range_is_kept():
    assert tr.tier_for("plan me a trip to london")[0] == "deep"
    assert tr.tier_for("is the 500mcg dose correct?")[0] == "deep"
    assert tr.tier_for("find me good cheap mozzarella in lithuania")[0] == "deep"
    assert tr.tier_for("hi")[0] == "fast"
    assert tr.tier_for("who is john cena")[0] == "fast"
    locked = tr.card("x", "X", "", "Cooking things for me", {"mode": "single", "fast": {"model": "luna"}}, False)
    assert tr.model_for(locked, "deep") == {"model": "luna"}
    auto = team()[1]
    assert tr.model_for(auto, "deep") == {"model": "sol"} and tr.model_for(auto, "fast") == {"model": "luna"}


def test_draft_job_detection():
    assert tr.card("a", "A", "", "- Specialist", None, False)["draft"]
    assert tr.card("a", "A", "", "- A helpful assistant named Charles Oliveira.", None, False)["draft"]
    assert not tr.card("a", "A", "", "Cooking: recipes and groceries", None, False)["draft"]


def test_dashboard_log_and_stats(tmp_path):
    log = tmp_path / "router-log.jsonl"
    tr.log_decision(log, {"kind": "bot", "bot": "chef", "tier": "deep", "ms": 60}, "cook dinner")
    tr.log_decision(log, {"kind": "ask", "tier": "fast", "ms": 70}, "pasta in rome")
    tr.log_decision(log, {"kind": "answer", "ms": 1}, "who is free")
    tr.log_change(log, "stronger", "chef")
    s = tr.stats(log)
    assert s["messages"] == 3 and s["asked"] == 1 and s["answeredFree"] == 1 and s["stronger"] == 1
    assert s["bots"]["chef"] == {"messages": 1, "deep": 1, "movedAway": 0, "steppedUp": 1}


def test_lessons_come_only_from_real_presses(tmp_path):
    log = tmp_path / "router-log.jsonl"
    for _ in range(3):
        tr.log_decision(log, {"kind": "bot", "bot": "dana"}, "book a table")
        tr.log_change(log, "change", "dana", "atlas")
    s = tr.stats(log, names={"dana": "Dana", "atlas": "Atlas"})
    assert s["lessons"][0]["text"].startswith("You moved 3 tasks from Dana to Atlas")
    assert tr.stats(tmp_path / "none.jsonl")["lessons"] == []


def test_dollar_caps_only_stop_pay_per_use():
    from groove_hub import caps
    now = caps.day_start() + 3600
    events = [
        {"profile": "chef", "provider": "openrouter", "cost": 0.8, "t0": now - 60, "t1": now},
        {"profile": "chef", "provider": "openrouter", "cost": 5.0, "t0": now - 90000, "t1": now - 89000},  # yesterday
        {"profile": "dana", "provider": "openai-codex", "cost": 9.0, "t0": now - 60, "t1": now},
    ]
    spent = caps.spent_today(events, now)
    assert round(spent["chef"], 2) == 0.8 and "dana" not in spent
    assert caps.blocked("chef", "openrouter", {"chef": 1.0}, spent) is None
    assert caps.blocked("chef", "openrouter", {"chef": 0.5}, spent).startswith("reached its $0.50")
    assert caps.blocked("dana", "openai-codex", {"dana": 0.01}, {"dana": 50}) is None
    assert caps.clean_caps({"a": 2, "b": -1, "c": "x", "d": 5000}) == {"a": 2.0}


def test_handle_without_article_names_the_bot():
    """KHA-130: "El Cucuy" answers to @cucuy, not only to @el cucuy."""
    cards = [tr.card("default", "El Cucuy", "Team lead", "khalil's day and week", None, True),
             tr.card("coach", "Coach", "Team lead", "training sessions and recovery", None, False)]
    hit = tr.named_bot("@cucuy what do I have today", cards)
    assert hit is not None and hit[0]["profile"] == "default" and hit[1] == "what do I have today"
