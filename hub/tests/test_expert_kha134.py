"""KHA-134: expert research for every bot. Code decides what counts as a fact; a model never does."""
from __future__ import annotations

import asyncio
import json
import sqlite3
import time

import pytest

from groove_hub import memory_keeper, team_router as tr
from groove_hub.expert import depth, desk as desk_mod, engine, evidence, learned, packs, verify, web

PAGE = "# Creatine\n\nThe **recommended** dose is 3–5 g per day for adults. Price: €8,99 today. " + "filler words here " * 30


# ---------------------------------------------------------------- what code checks
def test_a_fact_needs_its_words_on_the_page_and_its_numbers_in_the_quote():
    page = verify.norm(PAGE)
    good = {"claim": "Adults take 3-5 g a day", "quote": "dose is 3-5 g per day for adults"}
    assert verify.clean_fact(good, page)["claim"] == "Adults take 3-5 g a day"
    assert verify.clean_fact({**good, "claim": "Adults take 10 g a day"}, page)["claim"] == good["quote"]
    assert verify.clean_fact({**good, "quote": "dose is 20 g per day for adults"}, page) is None


def test_every_way_of_grouping_ids_is_read():
    assert verify.refs_in(verify.plain_refs("x [F3-F5] y [F8; F9] z [F1–F2]")) == ["F3", "F4", "F5", "F8", "F9", "F1", "F2"]


def test_numbers_have_one_spelling():
    assert verify.numbers("1,499 and 12,90 and 3.0") == {"1499", "12.9", "3"}


def test_links_replace_ids_and_unknown_ids_go():
    facts = {"F1": {"url": "https://a.test/x", "site": "a.test"}}
    assert verify.link_refs(verify.drop_unknown_refs("ok [F1, F9] no [F7]", facts), facts) == "ok ([a.test](https://a.test/x)) no "
    assert verify.link_refs("a [F1], b [F1].\nc [F1]", facts) == "a ([a.test](https://a.test/x)), b.\nc ([a.test](https://a.test/x))"


def test_a_price_worded_differently_is_still_found_but_another_price_is_not():
    quote = "Kreatino monohidratas 500 g Įprasta kaina €8,99"
    assert "8,99" in web.same_number("… Kreatino monohidratas | pardavimo kaina 8,99 € …", quote)
    assert web.same_number("Kreatino monohidratas kaina 12,49 €", quote) == ""


# ---------------------------------------------------------------- packs and reuse
def test_feedback_moves_the_pack_and_never_reads_less(tmp_path):
    store = packs.Store(tmp_path)
    store.save_pack("creatine", {"criteria": [{"name": "dose"}]})
    assert store.feedback("creatine", "shallow")["depth"] == 1
    long = store.feedback("creatine", "long")
    assert (long["depth"], long["length"]) == (1, 0)
    assert store.save_pack("creatine", {"criteria": []})["depth"] == 1  # a new pack keeps what he asked for


def test_old_research_is_reused_for_thirty_days_only(tmp_path):
    store = packs.Store(tmp_path)
    rid = store.save({"topic": "t", "question": "q", "facts": [1], "evidence_at": time.time() - 29 * 86400})
    store.save({"topic": "t", "question": "old", "facts": [1], "evidence_at": time.time() - 31 * 86400})
    assert [r["id"] for r in store.recent()] == [rid] and store.load("../../x") is None


# ---------------------------------------------------------------- the method
def fake_models(answers: dict):
    calls = []

    def ask(model, system, user, effort, max_tokens):
        step = next(k for k in answers if k in system)
        calls.append((step, model, user))
        value = answers[step]
        return value if isinstance(value, str) else json.dumps(value)
    return ask, calls


PLAN = {"topic": "creatine", "reuse": None, "pack": {"criteria": [{"name": "dose"}]}, "needs": [], "queries": ["creatine dose"]}
READ = {"type": "study", "facts": [[[2], "evidence", "dose", "Adults take 3-5 g a day"], [[99], "evidence", "dose", "made up"]]}


def run(tmp_path, answer="**Take 3-5 g a day** [F1].", edits=(), plan=PLAN, **kw):
    ask, calls = fake_models({"You plan research": plan, "You read one web page": READ, "answering Owner": answer, "You are the fact checker": {"edits": list(edits)},
                              "Pick the web pages": {"pages": [1]}})
    e = engine.Engine(ask, packs.Store(tmp_path), engine.Config(**kw), name="Owner",
                      search=lambda q: [{"url": "https://a.test/x", "title": "t", "snippet": "s"}], read=lambda u, live=False, whole=False: PAGE)
    return e.run("how much creatine a day"), calls


def test_an_answer_holds_only_facts_found_on_opened_pages(tmp_path):
    out, calls = run(tmp_path)
    assert out["answer"] == "**Take 3-5 g a day** ([a.test](https://a.test/x))." and out["facts"] == 3
    assert {m for s, m, _ in calls if s in ("answering Owner", "You are the fact checker", "You plan research")} == {engine.STRONG}


def test_the_checkers_corrections_are_applied(tmp_path):
    out, _ = run(tmp_path, answer="Take 3-5 g a day [F1]. It cures colds.", edits=[{"find": " It cures colds.", "replace": ""}])
    assert "cures" not in out["answer"]


@pytest.mark.parametrize('results', [[], [{'url': 'https://a.test/x', 'title': 't', 'snippet': 's'}]])
def test_empty_research_progress(tmp_path, results):
    messages = []
    ask, _ = fake_models({'You plan research': PLAN})
    e = engine.Engine(ask, packs.Store(tmp_path), search=lambda q: results,
                      read=lambda u, live=False, whole=False: '', say=messages.append)
    with pytest.raises(engine.ResearchError, match='No page with usable facts'):
        e.run('how much creatine a day')
    assert messages == ['No usable information yet. Trying another search.']


def test_no_check_means_no_answer(tmp_path, monkeypatch):
    ask, _ = fake_models({"You plan research": PLAN, "You read one web page": READ, "answering Owner": "Yes [F1]", "You are the fact checker": "sorry"})
    e = engine.Engine(ask, packs.Store(tmp_path), search=lambda q: [{"url": "https://a.test/x", "title": "", "snippet": ""}],
                      read=lambda u, live=False, whole=False: PAGE, name="Owner")
    with pytest.raises(engine.ResearchError):
        e.run("how much creatine a day")


def test_he_is_asked_only_when_he_can_answer(tmp_path):
    plan = {**PLAN, "needs": [{"q": "Budget?", "choices": ["<50", "<100"]}]}
    assert run(tmp_path, plan=plan)[0]["needs"][0]["q"] == "Budget?"
    assert "answer" in run(tmp_path / "b", plan=plan, can_ask=False)[0]


# ---------------------------------------------------------------- how deep
@pytest.mark.parametrize(("text", "level", "fixed"), [
    ("is creatine safe long term", "expert", True), ("my shoulder hurts, what do I skip", "expert", True),
    ("should I open a savings account", "expert", True), ("buy me new boxing gloves", "expert", True),
    ("what's the best way to learn Swedish", "expert", False), ("go deep on sleep and reaction time", "deep", False),
    ("quick, is creatine safe", "quick", False), ("when does Akropolis open", "lookup", False), ("logged: squat 100x5", "", False),
    ("I have a free afternoon, what should I get done", "", False), ("should I train today or rest", "", False),
    ("buy this https://x.test/p", "", False)])
def test_depth(text, level, fixed):
    d = depth.decide(text, "coach")
    assert (d.level, d.fixed) == (level, fixed)


def test_school_bots_answer_from_the_lectures():
    assert depth.decide("which antibiotic dose is in the pharmacology lecture", "recall").level == ""


def test_feedback_is_a_short_remark_only():
    assert depth.feedback("too shallow") == "shallow" and depth.feedback("that was way too long") == "long"
    assert depth.feedback("the run was too long for my knee and then I had dinner with my sister at home in town") == ""


# ---------------------------------------------------------------- expert first, then the Buyer
def cards(*ids):
    return [tr.card(i, i.title(), "", "a real job for this bot", None, i == "default") for i in ids]


@pytest.mark.parametrize(("text", "bot"), [("buy me konjac noodles", "chef"), ("order more creatine", "coach"), ("buy me a desk lamp", "advisor"),
                                           ("reorder the creatine I bought last time", "buyer"), ("buy this https://x.test/whey-protein", "buyer")])
def test_the_bot_that_knows_the_goods_picks_first(text, bot):
    team = cards("default", "chef", "coach", "advisor", "buyer")
    assert tr.route(text, team, examples=lambda t, ids: {i: 0.1 for i in ids})["bot"] == bot
    owner = tr.other_owner(text, "default", team, lambda t, ids: {})
    assert owner["profile"] == bot and tr.other_owner(text, bot, team, lambda t, ids: {}) is None
    asked_buyer = tr.other_owner(text, "buyer", team, lambda t, ids: {})  # the Buyer only buys: somebody else picks (KHA-150)
    assert (asked_buyer or {}).get("profile", "buyer") == bot
    assert tr.other_owner(text, "buyer", team, lambda t, ids: {}, handed=True) is None  # and what a teammate gave it never goes back


def test_without_that_bot_the_buyer_takes_it():
    assert tr.route("buy me konjac noodles", cards("default", "buyer"), examples=lambda t, ids: {i: 0.1 for i in ids})["bot"] == "buyer"


# ---------------------------------------------------------------- what a bot learns
def chat_db(path, rows, title="Task: 1a"):
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE sessions (id TEXT, title TEXT, parent_session_id TEXT)")
        db.execute("CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT)")
        db.execute("INSERT INTO sessions VALUES ('s', ?, NULL)", (title,))
        db.executemany("INSERT INTO messages (session_id, role, content) VALUES ('s', ?, ?)", rows)


def test_only_his_own_words_are_read(tmp_path):
    chat_db(tmp_path / "state.db", [("assistant", "Want tofu or salmon?"), ("user", "salmon, I hate tofu\n\n[Groove now: Monday.]"),
                                    ("user", "Message from Chef: buy eggs"), ("user", "[test] I love tofu"),
                                    ("user", 'it was great\n\n[Groove follow up: you asked him "Was it good?" in this chat.]')])
    end, words = learned.new_words(tmp_path / "state.db", 0)
    assert end == 5 and [(w["his"], w["before"]) for w in words] == [("salmon, I hate tofu", "Want tofu or salmon?"), ("it was great", "Was it good?")]
    assert learned.new_words(tmp_path / "state.db", end) == (5, [])


def learn(tmp_path, reply, his="I hate tofu, and I live in Germany. My PIN is 4821"):
    return learned.learn(lambda s, u: json.dumps(reply), tmp_path, "chef", "Chef", "food", "Owner", [{"his": his, "before": ""}], [])


def test_only_true_and_harmless_lines_are_saved(tmp_path):
    got = learn(tmp_path, {"add": [
        {"kind": "rejected", "text": "Hates tofu", "quote": "I hate tofu"}, {"kind": "likes", "text": "Loves salmon", "quote": "I love salmon"},
        {"kind": "about him", "text": "PIN is 4821", "quote": "My PIN is 4821"}, {"kind": "about him", "text": "Lives in Germany", "quote": "I live in Germany", "everyone": True}]})
    assert got["shared"] == ["Lives in Germany"] and len(got["saved"]) == 1 and "[rejected] Hates tofu" in got["saved"][0]
    assert learn(tmp_path, {"add": [{"kind": "rejected", "text": "Hates tofu", "quote": "I hate tofu"}]})["saved"] == []


def test_a_change_replaces_and_a_contradiction_asks_once(tmp_path):
    learn(tmp_path, {"add": [{"kind": "rejected", "text": "Hates tofu", "quote": "I hate tofu"}]})
    got = learn(tmp_path, {"conflict": [{"line": 1, "quote": "tofu is great", "ask": "Do you like tofu now?"}]}, his="tofu is great")
    assert got["ask"] == "Do you like tofu now?" and len(learned.lines(tmp_path, "chef")) == 1
    learn(tmp_path, {"replace": [{"line": 1, "kind": "likes", "text": "Likes tofu now", "quote": "I like tofu now"}]}, his="I like tofu now")
    assert len(learned.lines(tmp_path, "chef")) == 1 and "Likes tofu now" in learned.lines(tmp_path, "chef")[0]


def test_a_bots_page_is_its_own_in_chats_and_labelled_in_research(tmp_path):
    learn(tmp_path, {"add": [{"kind": "rejected", "text": "Hates tofu", "quote": "I hate tofu"}]})
    assert memory_keeper.recall(tmp_path, "tofu recipe", own="chef") and not memory_keeper.recall(tmp_path, "tofu recipe", own="coach")
    assert "(from Chef)" in learned.known_text(tmp_path, "buyer", "best tofu press", [], {"chef": "Chef"})


# ---------------------------------------------------------------- the hub's side
class State(dict):
    def set(self, k, v):
        self[k] = v


def make_desk(tmp_path, orders=(), reply=None):
    told = []

    async def none(*_a):
        return True

    async def tell(p, t):
        told.append((p, t))

    async def team():
        return [{"profile": "buyer", "name": "Buyer", "role": "", "job": ""}, {"profile": "coach", "name": "Coach", "role": "", "job": ""}]
    d = desk_mod.Desk(State(), tmp_path / "k", lambda p: tmp_path / p, lambda: "Owner", lambda: [], none, team,
                      lambda *a: json.dumps(reply or {}), tell, none, lambda: list(orders), root=tmp_path / "expert")
    return d, told


def test_a_researched_pick_is_not_researched_again(tmp_path):
    d, _ = make_desk(tmp_path)
    rid = d.store.save({"topic": "creatine", "question": "q", "facts": []})
    assert "researched already" in d.note("buyer", "buy me creatine", f"[Groove hand over: research {rid}]")
    assert "call expert_research" in d.note("buyer", "buy me creatine", "[Groove hand over: no id]")
    assert "to=buyer" in d.note("coach", "buy me creatine") and "\n" not in d.note("coach", "buy me creatine")


def test_one_question_two_weeks_after_a_buy(tmp_path):
    now = time.mktime((2026, 12, 20, 12, 0, 0, 0, 0, -1))
    d, told = make_desk(tmp_path, [{"id": "a", "ts": now - 15 * 86400, "items": ["Gloves"], "site": "x.test", "total": 40, "currency": "EUR"}])
    asyncio.run(d.orders_round(now))
    asyncio.run(d.orders_round(now))
    assert len(told) == 1 and "Gloves" in told[0][1] and "Gloves" in learned.lines(tmp_path / "k", "buyer")[0]
    assert "Was it good?" in d.follow_up("buyer") and d.follow_up("buyer") == ""


def test_the_same_question_runs_once_and_a_failure_can_be_retried(tmp_path):
    d, _ = make_desk(tmp_path)
    runs = []

    async def worker(job, say):
        runs.append(job)
        await asyncio.sleep(0.01)
        return {"error": "down"} if len(runs) == 1 else {"id": "R261220-aaaaaa", "topic": "t", "answer": "A"}
    d._worker = worker

    async def go():
        q = "best boxing gloves to buy"
        first = await asyncio.gather(d.research("coach", q), d.research("coach", q))
        await asyncio.sleep(0.01)
        return first, await d.research("coach", q), await d.research("coach", q)
    first, second, third = asyncio.run(go())
    assert len(runs) == 2 and "memory" in first[0]["error"] and second["answer"] == third["answer"] == "A"


def test_chats_are_read_from_now_on_and_after_they_go_quiet(tmp_path):
    d, _ = make_desk(tmp_path, reply={"add": [{"kind": "likes", "text": "Likes morning runs", "quote": "i like morning runs"}]})
    (tmp_path / "coach").mkdir()
    chat_db(tmp_path / "coach" / "state.db", [("user", "an old message about old things")])
    old = time.time() - 3600
    assert asyncio.run(d.learn_round({"coach": old}, False)) == []  # first look only sets the start
    with sqlite3.connect(tmp_path / "coach" / "state.db") as db:
        db.execute("INSERT INTO messages (session_id, role, content) VALUES ('s', 'user', 'i like morning runs')")
    assert asyncio.run(d.learn_round({"coach": time.time()}, False)) == []  # not quiet yet
    assert "Likes morning runs" in asyncio.run(d.learn_round({"coach": old}, False))[0]
    assert asyncio.run(d.learn_round({"coach": old}, False)) == []


# ---------------------------------------------------------------- the checked answer reaches him letter for letter
def test_the_app_shows_the_stored_answer_where_the_bot_wrote_its_id(tmp_path, monkeypatch):
    from groove_hub.expert import shown
    monkeypatch.setattr(shown, "ROOT_DIR", tmp_path)
    rid = packs.Store(tmp_path).save({"topic": "t", "answer": "**Yes.** 3-5 g ([a](https://a.test))"})
    said = f"{shown.mark(rid)}\n\nYour log says 5 g."
    whole = "**Yes.** 3-5 g ([a](https://a.test))\n\nYour log says 5 g."
    assert shown.messages([{"role": "assistant", "text": said}, {"role": "user", "text": said}]) == [
        {"role": "assistant", "text": whole}, {"role": "user", "text": said}]
    s = shown.Stream()
    assert s.events({"type": "message.complete", "payload": {"text": said}})[0]["payload"]["text"] == whole
    plain = {"type": "message.complete", "payload": {"text": "hi"}}
    assert s.events(plain)[0] is plain
    assert "no longer saved" in shown.fill("[[research R261220-000000]]")


def test_a_streamed_id_is_never_seen_half_written(tmp_path, monkeypatch):
    from groove_hub.expert import shown
    monkeypatch.setattr(shown, "ROOT_DIR", tmp_path)
    rid = packs.Store(tmp_path).save({"topic": "t", "answer": "**Yes.** [a](https://a.test)"})

    def live(text):
        s, out = shown.Stream(), []
        for i in range(0, len(text), 3):
            out += s.events({"type": "message.delta", "session_id": "s", "payload": {"text": text[i:i + 3]}})
        out += s.events({"type": "message.complete", "session_id": "s", "payload": {}})
        seen = [e["payload"]["text"] for e in out if e["type"] == "message.delta"]
        assert not any("[[research" in t for t in seen)
        return "".join(seen)
    assert live(f"Hi.\n\n{shown.mark(rid)}\n\nBye [x](https://x.test) [") == "Hi.\n\n**Yes.** [a](https://a.test)\n\nBye [x](https://x.test) ["


# ---------------------------------------------------------------- usage savers
def test_code_keeps_the_lines_that_speak_to_the_question_in_page_order():
    rows = [f"Unrelated line number {i} on gardening and weather." for i in range(200)]
    rows[90], rows[150] = "Baltymų kiekis 100 g produkto: 76,5 g", "Kaina: 31,99 € su pristatymu"
    kept = evidence.pick("\n".join(rows), [evidence.stems("baltymai 100 g"), evidence.stems("kaina pristatymas")], budget=300)
    assert kept.index(rows[90]) < kept.index(rows[150]) and sum(map(len, kept)) < 500
    assert evidence.kind(rows[150]) == "price"


def test_what_the_search_engine_found_on_a_page_is_kept():
    rows = [f"Filler sentence number {i} about nothing much." for i in range(200)]
    assert rows[120] in evidence.pick("\n".join(rows), [evidence.stems("creatine")], excerpt=f"x [...] {rows[120]}", budget=200)


def test_a_reader_points_at_lines_and_code_copies_them():
    rows = web.lines("| Size | Price |\n\n---\n| 1 kg | €31,99 |\n" + "One long sentence here. " * 30)
    assert rows[:2] == ["| Size | Price |", "| 1 kg | €31,99 |"] and max(map(len, rows)) <= web.LINE_CHARS
    fact = engine.Engine._pointed([[2, 1, 99], "price", "whey 1 kg", ""], rows)
    assert fact["quote"] == "| Size | Price | ... | 1 kg | €31,99 |" == fact["claim"]
    assert engine.Engine._pointed([[99], "price", "x"], rows) is None and engine.Engine._pointed({"claim": "old way"}, rows) is None


def test_addresses_are_not_read_but_the_words_still_match_the_page():
    page = "See [![the box](https://a.test/p.png)](https://a.test/buy) and [the study](https://a.test/s) of 40 people."
    assert "a.test" not in verify.plain_links(page)
    assert verify.on_page(web.lines(verify.plain_links(page))[0], verify.norm(page))


def test_one_answer_takes_few_model_calls_and_no_page_reader(tmp_path):
    _, calls = run(tmp_path)
    assert [s for s, _, _ in calls] == ["You plan research", "answering Owner", "You are the fact checker"]


def test_another_bot_gets_the_same_checked_answer_but_the_same_bot_a_new_one(tmp_path):
    store = packs.Store(tmp_path)
    rid = store.save({"topic": "creatine", "question": "q", "bot": "Coach", "answer": "checked", "facts": [{"url": "https://a.test/x"}]})
    ask, _ = fake_models({"You plan research": {**PLAN, "reuse": rid}, "You read one web page": READ, "answering Owner": "Yes [F1]",
                          "You are the fact checker": {"edits": []}, "Pick the web pages": {"pages": [1]}})
    e = engine.Engine(ask, store, name="Owner", search=lambda q: [{"url": "https://a.test/x", "title": "", "snippet": ""}],
                      read=lambda u, live=False, whole=False: PAGE)
    assert e.run("how much creatine a day", bot="Researcher")["reused"] == rid
    assert e.run("how much creatine a day", bot="Researcher", deep=True)["reused"] is None
    assert e.run("how much creatine a day", bot="Coach")["reused"] is None


def test_an_answer_never_opens_with_what_it_assumed(tmp_path):
    """No "I assumed you are in ...": what is unknown and matters is asked instead."""
    _, calls = run(tmp_path)
    assert not any("ssumed: " in user for _, _, user in calls)
    assert "*Assumed" not in engine.prompts.WRITE and "assum" not in engine.prompts.SCOPE.lower() + engine.prompts.ASK_OFF.lower()


def test_a_purchase_is_still_read_page_by_page(tmp_path):
    out, calls = run(tmp_path, plan={**PLAN, "shop": True})
    assert "You read one web page" in [s for s, _, _ in calls] and out["facts"] == 1 and "([a.test](https://a.test/x))" in out["answer"]


def test_a_rewrite_starts_with_the_same_text_as_the_draft(tmp_path):
    """ChatGPT charges far less for text it just read, but only up to the first difference."""
    sent = []
    eng = engine.Engine(lambda model, system, user, effort, room: sent.append((system, user)) or "x", packs.Store(tmp_path), name="Sam")
    eng.direct = False
    pack = {"criteria": [{"name": "price"}], "red_flags": [], "cover": ["price"], "length": 0}
    fact = {"claim": "It costs 20 euros", "quote": "20 euros", "about": "kettle", "kind": "price", "url": "https://a.test/x", "site": "a.test", "type": "shop", "date": ""}
    eng.write("which kettle", "", pack, [fact], "Chef", may_ask_more=True)
    eng.write("which kettle", "", pack, [fact, {**fact, "claim": "It holds 1 litre"}], "Chef")
    (draft_system, draft), (final_system, final) = sent
    assert draft_system == final_system
    assert draft.endswith(engine.prompts.MORE_ON) and engine.prompts.MORE_ON not in final
    assert final.startswith(draft.removesuffix(engine.prompts.MORE_ON).rstrip())
