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
    cards = [tr.card("default", "El Cucuy", "Team lead", "Owner's day and week", None, True),
             tr.card("coach", "Coach", "Team lead", "training sessions and recovery", None, False)]
    hit = tr.named_bot("@cucuy what do I have today", cards)
    assert hit is not None and hit[0]["profile"] == "default" and hit[1] == "what do I have today"


def test_a_word_of_a_name_never_takes_another_bots_name():
    """KHA-111: "Planner" is a bot of its own, also when Study Planner comes first; "Luna" still finds Chef Luna."""
    cards = [tr.card("study-planner", "Study Planner", "", "plans study days before exams", None, False),
             tr.card("planner", "Planner", "", "plans the week and the calendar", None, False), *team()]
    assert tr.named_bot("ask Planner to move my meeting", cards)[0]["profile"] == "planner"
    assert tr.named_bot("@study planner what is next", cards)[0]["profile"] == "study-planner"
    assert tr.named_bot("ask Luna to plan meals", cards)[0]["profile"] == "chef"


def test_thin_scores_count_only_for_laya_not_for_the_card_examples():
    """KHA-111: the examples' scores don't spread thin, so 0.30 there still goes to the main bot."""
    d = tr.route("I feel really anxious today", big_team(), topic_live=True,
                 examples=lambda _t, _p: {"calm": 0.30, "tutor": 0.1, "main": 0.05})
    assert d["bot"] == "main" and d["reason"] == "no clear owner, main bot"


# A bigger team, shaped like a real 12-bot install (20 Dec 2026): Laya's probabilities spread thin, and some jobs
# carry everyday words.
BIG = {
    "main": ("Atlas", "Chief coordinator", "Main assistant and chief coordinator. Answer directly when no specialist is needed."),
    "lights": ("Lumen", "Lights", "Control the smart lights: turn them on and off, colours, scenes. Check the tools are connected."),
    "shop": ("Penny", "Finance and shopping", "Own finance tracking, shopping, orders and expenses."),
    "air": ("Wing", "Airport work", "Airport work, SOPs and the duty roster."),
    "coder": ("Forge", "Coding", "Write and fix code for apps and scripts."),
    "tutor": ("Sage", "Tutor", "Teach and explain subjects, quizzes and study plans."),
    "calm": ("Hope", "Mental health", "Support for stress, anxiety and mood."),
    "prompts": ("Quill", "Projects and prompts", "Write prompts, lead projects and shortcuts."),
    "life": ("Bree", "Personal life", "Reminders, birthdays, family plans."),
    "phone": ("Pocket", "iPhone shortcuts", "iPhone shortcuts and automations."),
    "songs": ("Verse", "", "Specialist"),
    "local": ("Loco", "Private chats", "Private chats that stay on this computer."),
}


def big_team():
    return [tr.card(p, n, r, j, None, p == "main") for p, (n, r, j) in BIG.items()]


def thin(picks):
    """Laya's answer for 12 bots: the given ones, the rest share what is left evenly."""
    rest = [p for p in BIG if p not in picks]
    left = max(0.0, 1 - sum(picks.values())) / len(rest)
    return fake({**{p: left for p in rest}, **picks})


def test_everyday_job_words_dont_win_a_message():
    # Before: check + tools + connected in the lights bot's job gave it +0.6 and it took the message.
    d = tr.route("Check if the tools are connected", big_team(), decide=thin({"lights": 0.08}))
    assert d["bot"] == "main"


def test_clear_winner_among_many_bots_is_picked_under_the_old_cut_off():
    d = tr.route("I feel really anxious today", big_team(), decide=thin({"calm": 0.30}), topic_live=True)
    assert d["bot"] == "calm"


def test_two_close_bots_among_many_ask_instead_of_falling_back():
    d = tr.route("what's my shift tomorrow", big_team(), decide=thin({"prompts": 0.32, "air": 0.23}))
    assert d["kind"] == "ask" and {o["bot"] for o in d["options"]} == {"prompts", "air"}


def test_no_standout_goes_to_main_bot():
    d = tr.route("hmm, interesting", big_team(), decide=thin({"tutor": 0.14, "coder": 0.12}))
    assert d["bot"] == "main"


def test_laya_sees_role_and_short_job():
    long_job = "Run the airport side of things. " + "Follow every rule in the binder carefully. " * 20
    c = tr.card("air", "Wing", "Airport work", long_job, None, False)
    text = tr.criterion(c)
    assert text.startswith("Wing (Airport work): Run the airport side of things.") and len(text) < 300
    assert tr.LAYA_TIMEOUT >= 2
