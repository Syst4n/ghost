"""KHA-150: a plain price goes the quick way, with the bot that was asked; buying, advice and health keep theirs."""
import asyncio
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import hand_over, team_router  # noqa: E402
from groove_hub.expert import depth, desk, listing, quick, shelf  # noqa: E402

LOOKUPS = ["Billigast yoghurt på willys", "Find the cheapest yoghurt in willys", "Vad är billigaste yoghurt i coop", "how much is a litre of milk at ICA",
           "what does a Big Mac cost in Sweden", "vad kostar kaffe på Lidl", "what are the opening hours of Systembolaget in Uppsala",
           "what's the price of the Nintendo Switch 2 at Elgiganten", "kiek kainuoja pienas Maximoje"]
NOT_LOOKUPS = ["buy me the cheapest yoghurt at Willys", "köp billigaste yoghurten på Willys", "order milk from ICA", "find the cheapest whey protein and buy it",
               "which yoghurt is best at Willys", "should I buy yoghurt at Willys", "what is the cheapest creatine at Gymgrossisten", "how much ibuprofen can I take",
               "what's the best cheap laptop", "find the cheapest flights to London in May", "remind me to check the price of milk at ICA",
               "log lunch: yoghurt from Willys", "how much does knee surgery cost in Sweden", "go deep on the cheapest coffee at ICA", "pay my phone bill"]
CHEF, BUYER = ({"profile": p, "name": n, "role": r, "job": j, "draft": False, "home": False, "models": None} for p, n, r, j in
               (("chef", "Chef", "Recipes", "food"), ("buyer", "Buyer", "Buys", "buying")))


@pytest.mark.parametrize("text", LOOKUPS)
def test_a_plain_price_takes_the_quick_way(text):
    assert depth.decide(text).level == "lookup"


@pytest.mark.parametrize("text", NOT_LOOKUPS)
def test_everything_else_keeps_its_own_way(text):
    assert depth.decide(text).level != "lookup"


def test_a_price_is_never_passed_to_the_buyer_but_a_purchase_is():
    to_buyer = lambda _t, names: {n: (0.99 if n == "buyer" else 0.0) for n in names}  # noqa: E731
    assert team_router.other_owner("Billigast yoghurt på willys", "chef", [CHEF, BUYER], to_buyer) is None
    assert team_router.other_owner("buy this yoghurt https://www.willys.se/p/1", "chef", [CHEF, BUYER], to_buyer)["profile"] == "buyer"


PAGE = "Mild Naturell Yoghurt 3%\n21\n\n90/st\nGarant 1,5kg\nJmf-pris 14,60 kr/kg"
NOTE = "FOUND: Garant 1,5 kg 19,90 kr\nPAGE: https://www.willys.se/p/1?utm_source=openai"


def test_an_old_search_price_is_sent_back_once():
    answers = iter(["**19,90 kr** ([willys.se](https://www.willys.se/p/1))", "**21,90 kr, 14,60 kr/kg** ([willys.se](https://www.willys.se/p/1))"])
    asked = []

    def ask(_model, _system, user, _effort, _most):
        asked.append(user)
        return next(answers)

    out = quick.run("q", "", lambda *_a: NOTE, ask, "today", read=lambda _u: PAGE)
    assert out["answer"].startswith("**21,90") and out["confirmed"] and out["pages"] == ["https://www.willys.se/p/1"]
    assert len(asked) == 2 and "19.9" in asked[1]


def test_no_page_opened_still_answers_and_says_unconfirmed():
    out = quick.run("q", "", lambda *_a: NOTE, lambda *_a: "**19,90 kr**, not confirmed today", "today", read=lambda _u: "")
    assert out["pages"] == [] and out["confirmed"] is False and out["answer"]


def test_no_page_found_lets_the_bot_search_itself():
    assert "web_search" in quick.run("q", "", lambda *_a: "nothing", lambda *_a: "x", "today")["error"]


def test_a_slow_page_does_not_hold_up_the_answer():
    def read(url):
        time.sleep(0.6 if "slow" in url else 0)
        return PAGE
    began = time.monotonic()
    assert list(quick.read_live(["https://a.se/slow", "https://a.se/fast"], read, wait=0.2)) == ["https://a.se/fast"]
    assert time.monotonic() - began < 0.5


class Memory(dict):
    def set(self, key, value):
        self[key] = value


def make_desk(tmp_path, runs):
    async def team():
        return []

    async def step(*_a):
        return None
    d = desk.Desk(Memory(), tmp_path, lambda _p: tmp_path, lambda: "K", lambda: [], None, team, None, None, step, lambda: [], root=tmp_path)

    async def worker(job, _say, _limit=0):
        runs.append(job["question"])
        await asyncio.sleep(0.01)
        return {"answer": "**21,90 kr**", "pages": ["https://a.se"]}
    d._worker = worker
    return d


def test_the_bot_gets_the_run_that_started_with_his_message(tmp_path):
    runs = []

    async def go():
        d = make_desk(tmp_path, runs)
        assert d.head_start("chef", "Billigast yoghurt på willys", "s1")
        assert not d.head_start("chef", "what can I cook tonight", "s1")
        first = await d.quick("chef", "Vilken yoghurt är billigast på Willys?", "s1")
        await d.quick("chef", "Vad kostar mjölk på ICA", "s2")
        return first
    out = asyncio.run(go())
    assert runs == ["Billigast yoghurt på willys", "Vad kostar mjölk på ICA"]
    assert f"[[research {out['lookup']}]]" in out["next"]


def test_a_quick_answer_is_not_taken_for_a_finished_research(tmp_path):
    d = make_desk(tmp_path, [])
    rid = d.store.save({"answer": "x", "facts": [], "quick": True})
    assert "researched already" not in d.note("buyer", "buy this one", f"[Groove hand over: {rid}]")
    assert "quick_lookup" in d.note("chef", "Billigast yoghurt på willys")


def test_the_main_part_is_read_first_and_the_whole_page_only_when_it_shows_no_price(monkeypatch) -> None:
    asked = []

    def read(url, live=False, whole=False):
        asked.append((url, whole))
        return "Meny 21,90 kr" if whole else ("Garant 1,5 kg\n\n21\n\n90/st" if "full" in url else "Laddar")

    monkeypatch.setattr(quick.web, "read", read)
    assert "90/st" in quick._live("https://full.se")
    assert quick._live("https://bare.se") == "Meny 21,90 kr"
    assert asked == [("https://full.se", False), ("https://bare.se", False), ("https://bare.se", True)]


@pytest.mark.parametrize(("text", "bot"), [
    ("Buy me a 1.5 kg Garant yoghurt", "buyer"), ("buy this https://x.test/lamp", "buyer"), ("order the second one", "buyer"), ("buy it then", "buyer"),
    ("order this jacket from Zalando", "buyer"), ("Buy the cheapest oat milk at Willys. This is a test", "chef"), ("buy milk this week", "chef"), ("order the iPhone 17 Pro", "buyer"), ("buy me a Sony WH-1000XM5", "buyer"), ("reorder the vitamins I bought last time", "buyer"),
    ("check out my cart on Notino", "buyer"), ("Order the cheapest oat milk at Willys and pay with my card", "chef"), ("K\u00f6p billigaste yoghurten p\u00e5 Willys \u00e5t mig", "chef"),
    ("Best\u00e4ll 2 kg kaffe fr\u00e5n ICA", "chef"), ("buy me a good olive oil", "chef"), ("buy me some Greek yoghurt from Willys", "chef"),
    ("buy the cheapest creatine", "coach"), ("order the best running shoes under 100", "coach"), ("buy me a desk lamp", "advisor"),
    ("order a phone case for my iPhone 17 Pro", "advisor"), ("buy the cheapest USB-C charger that ships to Riga", "advisor"), ("K\u00f6p en lampa till mig", "advisor")])
def test_the_buyer_only_gets_what_is_already_picked(text, bot):
    assert team_router.buying_bot(text) == bot


def test_how_deep_a_purchase_goes():
    assert depth.decide("Buy me a 1.5 kg Garant yoghurt").level == "simple buy"
    assert depth.decide("Order the cheapest oat milk at Willys").level == "cheap buy"
    for text in ("buy the cheapest creatine", "buy the cheapest laptop at Elgiganten", "buy me a good olive oil", "buy me a pack of paracetamol"):
        assert depth.decide(text).level == "expert", text


def test_a_pick_the_buyer_asked_for_may_come_back_to_it():
    team = [{"profile": p, "name": p.title()} for p in ("buyer", "advisor")]
    chat = lambda said: SimpleNamespace(asks=[said])  # noqa: E731
    assert hand_over.refusal("advisor", team[0], chat("buy me a desk lamp"), {"from": "buyer", "hops": 1}, team) == ""
    assert "don't give it back" in hand_over.refusal("advisor", team[0], chat("where is my parcel"), {"from": "buyer", "hops": 1}, team)
    assert "passed on too many" in hand_over.refusal("advisor", team[0], chat("buy me a desk lamp"), {"from": "buyer", "hops": 3}, team)


def test_the_buyer_does_not_research_what_a_teammate_picked(tmp_path):
    d = make_desk(tmp_path, [])
    assert "a teammate picked this" in d.note("buyer", "buy me a desk lamp", "[Groove hand over: Advisor passed this job]")


def test_the_cheapest_is_only_named_when_the_shops_range_was_seen():
    seen = []

    def go(page):
        def ask(_model, _system, user, *_a):
            seen.append(user)
            return "ok"
        return quick.run("cheapest oat milk at Coop", "", lambda *_a: "FOUND: x\nPAGE: https://www.coop.se/p/1", ask, "today", read=lambda _u: page)["confirmed"]
    assert go(" ".join(f"Havredryck {n},90 kr" for n in range(13, 22))) is True and "NO LIVE PAGE SHOWS" not in seen[-1]
    assert go("Havredryck 14,90 kr") is False and "NO LIVE PAGE SHOWS" in seen[-1]


def _product(code, name, price, per, out=False):
    return {"code": code, "name": name, "productLine2": "Garant, 1l", "price": price, "comparePrice": per, "comparePriceUnit": "l", "outOfStock": out}


SITE = "https://www.willys.se"
TREE = {"children": [{"title": "Mejeri", "url": "mejeri", "children": [{"title": "Ost", "url": "mejeri/ost", "children": [{"title": "Riven ost", "url": "mejeri/ost/riven"}]},
                                                                       {"title": "Ägg", "url": "mejeri/agg"}]}]}


def test_the_shelves_become_short_numbered_lines():
    text, urls = shelf.shelves(SITE, get=lambda _u: TREE)
    assert text == "0 Mejeri\n  1 Ost: 2 Riven ost\n  3 Ägg" and urls == ["mejeri", "mejeri/ost", "mejeri/ost/riven", "mejeri/agg"]


def test_every_page_of_a_shelf_is_compared_cheapest_first():
    pages = [{"results": [_product("1", "Oatly", "15,50 kr", "15,50 kr"), _product("2", "Slut", "9,00 kr", "9,00 kr", True)], "pagination": {"numberOfPages": 2}},
             {"results": [_product("3", "Eldorado", "13,90 kr", "13,90 kr"), _product("4", "Stor", "1 020,00 kr", "20,00 kr")]}]
    for url, text in (shelf.on_shelves(SITE, ["dryck/havre"], [], get=lambda u: pages[int(u[-1])]), shelf.by_name(SITE, "havredryck", get=lambda u: pages[int(u[-1])])):
        assert url in (f"{SITE}/sortiment/dryck/havre", f"{SITE}/sok?q=havredryck")
        assert text.index("Eldorado") < text.index("Oatly") < text.index("Stor") and "Slut" not in text
    assert shelf.by_name(SITE, "x", get=lambda _u: {"results": []}) == ("", "")


def test_a_word_narrows_a_shelf_and_a_pack_price_can_be_asked_for():
    rows = [_product("1", "Kyckling Filè", "138,00 kr", "69,00 kr"), _product("2", "Kycklingfilé Liten", "50,00 kr", "90,00 kr"), _product("3", "Kycklingfilé", "95,00 kr", "95,00 kr"),
            _product("4", "Lårfilé", "40,00 kr", "40,00 kr")]
    names = lambda text: [r.split(". ")[1].split(",")[0] for r in text.splitlines()[1:]]  # noqa: E731
    assert names(shelf.on_shelves(SITE, ["fagel"], ["kycklingfilé", " bröst"], get=lambda _u: {"results": rows})[1]) == ["Kyckling Filè", "Kycklingfilé Liten", "Kycklingfilé"]
    assert names(shelf.on_shelves(SITE, ["fagel"], ["kycklingfilé"], True, lambda _u: {"results": rows})[1])[0] == "Kycklingfilé Liten"


def test_a_shop_that_is_down_is_looked_up_the_normal_way(monkeypatch):
    def down(*_a):
        raise OSError("down")
    monkeypatch.setattr(quick.shelf, "shelves", down)
    out = quick.run("cheapest oat milk at Willys", "", lambda *_a: "PAGE: https://www.willys.se/p/1", lambda *_a: "ok", "today", read=lambda _u: "x 14,90 kr")
    assert out["pages"] == ["https://www.willys.se/p/1"]
    assert quick.whole_range("how much is oat milk at Willys", lambda *_a: "x") == ("", "")  # only the cheapest needs the whole shelf


def test_goods_sold_by_weight_and_the_list_for_follow_ups(monkeypatch):
    rows = [{**_product("1", "Gaudina", "59,90 kr", "59,90 kr"), "priceUnit": "kr/kg", "averageWeight": 1.5, "googleAnalyticsCategory": "mejeri|ost"},
            _product("2", "Osthyvel", "61,00 kr", "61,00 kr"), _product("3", "Riven", "34,90 kr", "69,80 kr")]
    listed = shelf.on_shelves(SITE, ["mejeri/ost"], [], get=lambda _u: {"results": rows})
    assert "1. Gaudina, Garant, 1l: about 90 kr a piece, sold by weight, 59,90 kr/l [mejeri > ost]" in listed[1]
    asked = []
    monkeypatch.setattr(quick.shelf, "shelves", lambda *_a: ("0 Mejeri\n  1 Ost", ["mejeri", "mejeri/ost"]))
    monkeypatch.setattr(quick.shelf, "on_shelves", lambda *a: asked.append(a) or listed)
    out = quick.run("cheapest cheese at Willys", "", None, lambda _m, system, *_a: "OTHER: 2\n**Gaudina, 59,90 kr**" if "OTHER" in system else "SHELVES: 1\nWORD: -\nSEARCH: ost", "today")
    assert asked == [(SITE, ["mejeri/ost"], [""], False)]
    assert out["answer"] == "**Gaudina, 59,90 kr**" and "others" not in out
    assert [k.split(",")[0] for k in out["next_ones"].splitlines()[:-1]] == ["- Gaudina", "- Riven"]
    assert "call quick_lookup again" in out["next_ones"].splitlines()[-1]


def test_the_kept_list_starts_at_the_cheapest_he_was_given():
    listed = "1. Rostbröd: 10 kr https://x/produkt/1\n2. French White: 26,90 kr https://x/produkt/2\n3. Gaudina: 90 kr https://x/produkt/3"
    assert shelf.without(listed, [], 15, "https://x/produkt/2").splitlines()[0].startswith("- French White")
    assert len(shelf.without(listed, [], 15, "https://x/produkt/9").splitlines()) == 3


def test_most_shelves_of_a_group_mean_the_whole_group_and_its_own_name_is_no_filter():
    every = ["mejeri", "mejeri/ost", *(f"mejeri/ost/{n}" for n in "abcdefgh"), "fisk/fisk/kyld"]
    assert shelf.whole_groups(["mejeri/ost/a", "mejeri/ost/b", "mejeri/ost/c", "fisk/fisk/kyld"], every) == ["mejeri/ost", "fisk/fisk/kyld"]
    assert shelf.whole_groups(["mejeri/ost/a"], every) == ["mejeri/ost/a"]
    rows = [_product("1", "Gouda", "69,90 kr", "69,90 kr"), _product("2", "Hushållsost", "71,00 kr", "71,00 kr"), _product("3", "Brie", "99,00 kr", "99,00 kr")]
    assert "Gouda" in shelf.on_shelves(SITE, ["mejeri/ost"], ["ost"], get=lambda _u: {"results": rows})[1]


def test_the_third_cheapest_is_counted_in_a_list_of_only_what_fits(monkeypatch):
    rows = [_product("1", "Ostkaka", "10,00 kr", "10,00 kr"), _product("2", "Gouda", "69,90 kr", "69,90 kr"), _product("3", "Brie", "99,00 kr", "99,00 kr")]
    listed, seen = shelf.on_shelves(SITE, ["mejeri/ost"], [], get=lambda _u: {"results": rows}), []
    monkeypatch.setattr(quick, "whole_range", lambda *_a: listed)
    quick.run("second cheapest cheese at Willys", "", None, lambda _m, _s, user, *_a: seen.append(user) or "OTHER: 1\n**ok**", "today")
    assert "1. Gouda" in seen[-1] and "2. Brie" in seen[-1] and "Ostkaka" not in seen[-1]


def test_a_short_shelf_is_still_the_whole_range(monkeypatch):
    listed, seen = shelf.on_shelves(SITE, ["frukt/bananer"], [], get=lambda _u: {"results": [_product("1", "Banan", "21,90 kr", "21,90 kr")]}), []
    monkeypatch.setattr(quick, "whole_range", lambda *_a: listed)
    assert quick.run("cheapest bananas at Willys", "", None, lambda _m, _s, user, *_a: seen.append(user) or "OTHER: none\n**Banan 21,90 kr**", "today")["confirmed"]
    assert "NO LIVE PAGE SHOWS" not in seen[-1]


def test_a_dropped_connection_is_tried_again_and_the_shelves_are_kept(monkeypatch, tmp_path):
    tries = []

    class Reply:
        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def read(self):
            return b'{"results": []}'

    def flaky(*_a, **_k):
        tries.append(1)
        if len(tries) < 3:
            raise shelf.urllib.error.URLError("Network is unreachable")
        return Reply()
    monkeypatch.setattr(shelf.urllib.request, "urlopen", flaky)
    assert shelf._get(SITE) == {"results": []} and len(tries) == 3

    def down(_u):
        raise OSError("down")
    first = shelf.shelves(SITE, tmp_path, lambda _u: TREE)
    assert shelf.shelves(SITE, tmp_path, down) == first  # today's copy
    monkeypatch.setattr(shelf, "KEEP_S", -1)
    assert shelf.shelves(SITE, tmp_path, down) == first  # an old copy beats none


ANY_SHOP = """![Bild](https://x.se/b.jpg)
[**Laxbullar 375g**](/p/1)
27,35 kr
[**Laxfilé 4x125g**](/p/2)
99,90 kr
[**Lax hel sida**](/p/3)
1 299,00 kr
[**Laxfilé 1kg**](/p/4)
Pris 189:-
[Lax portion](/p/5) 59 kr
[Lax i bit](/p/6) 69 kr"""


def test_any_shops_page_is_read_without_pictures_and_addresses():
    text, links = listing.compact(ANY_SHOP, "https://x.se/lax")
    assert "https" not in text and "Bild" not in text and "Laxfilé 4x125g {2}" in text and links[2] == "https://x.se/p/2"


def test_the_hub_ranks_what_the_model_picked_and_drops_prices_the_page_does_not_show():
    text, links = listing.compact(ANY_SHOP, "https://x.se/lax")
    rows, by = listing.ranked("TOTAL: 6\nROW: 3 | 5 kg | 1 299,00 kr\nROW: 2 | 4x125 g | 99,90 kr\nROW: {4} | 1 kg | 189:-\nROW: Påhitt | 1 kg | 12 kr\nROW: 99 | 1 kg | 59 kr", text, links)
    assert by == "price per kg" and rows.splitlines() == ["1. Laxfilé 1kg, 1 kg: 189:-, 189.00 kr/kg https://x.se/p/4", "2. Laxfilé 4x125g, 4x125 g: 99,90 kr, 199.80 kr/kg https://x.se/p/2",
                                                          "3. Lax hel sida, 5 kg: 1 299,00 kr, 259.80 kr/kg https://x.se/p/3"]
    assert listing.ranked("ROW: Hörlur B | - | 189:-\nROW: 5 | - | 59 kr", text, links) == ("1. Lax portion: 59 kr https://x.se/p/5\n2. Hörlur B: 189:-", "price")


def test_prices_are_read_the_way_shops_write_them():
    assert [listing._price(p) for p in ("1 299:-", "1.299,00 kr", "€1,299.50", "13,90 kr", "1.299 kr", "gratis")] == [1299, 1299, 1299.5, 13.9, 1299, None]


def test_the_cheapest_at_any_shop_comes_with_a_list_for_follow_ups():
    seen = []

    def ask(_m, system, user, *_a):
        seen.append(user)
        return "TOTAL: 40\nROW: 2 | 4x125 g | 99,90 kr\nROW: 4 | 1 kg | 189:-" if "ROW:" in system else "**Laxfilé 1 kg, 189 kr**"
    out = quick.run("cheapest salmon at Coop", "", lambda *_a: "PAGE: https://x.se/lax", ask, "today", read=lambda _u: ANY_SHOP)
    assert out["confirmed"] and out["next_ones"].splitlines()[0].startswith("- Laxfilé 1kg, 1 kg: 189:-") and "The shop has 40 products" in seen[-1]


def test_a_long_page_is_cut_up_and_only_its_cheapest_products_are_looked_at():
    page = "\n".join(f"[Ost {n}](/p/{n})\n500 g ({n},00 kr/kg)\nPris {n * 5},00 kr" for n in range(200, 100, -1))
    seen = []

    def ask(_m, _s, user, *_a):
        seen.append(user)
        return "NONE" if len(seen) == 1 else "ROW: Ost 131 | 500 g | 655,00 kr"
    _, products, _ = listing.compare("cheapest cheese", {"https://x.se/ost": page}, ask, "m")
    assert "Ost 101 " in seen[0] and "Ost 115 " in seen[0] and "Ost 116 " not in seen[0]  # the cheapest per kilo, though last on the page
    assert len(seen) == 2 and "Ost 116 " in seen[1] and "1. Ost 131" in products  # none of the first fitted: the next ones


def test_a_link_is_named_after_the_site_it_goes_to():
    assert quick._site_names("Gouda ([willys.se](https://handla.ica.se/p/1)) [Prisjakt](https://www.prisjakt.nu/p)") == "Gouda ([ica.se](https://handla.ica.se/p/1)) [Prisjakt](https://www.prisjakt.nu/p)"


def test_a_name_without_a_link_gets_a_number_too():
    text, links = listing.compact("### Galaxy 8\nfrån566,00 kr\n[Skor](/s)\n729 kr", "https://x.se/skor")
    number = next(n for n, u in links.items() if u == "https://x.se/skor")
    assert f"### Galaxy 8 {{{number}}}" in text and len(links) == 2
    assert listing.ranked(f"ROW: {number} | - | från566,00 kr", text, links)[0] == "1. Galaxy 8: från566,00 kr https://x.se/skor"


def test_it_says_so_when_only_the_first_page_of_many_products_was_read():
    page = "377 produkter\n" + "\n".join(f"[Hörlur {n}](/p/{n})\n{n}.-Pris {n} kr{n}.-Pris {n - 50} kr\nTidigare pris {n + 99} kr" for n in range(200, 240))
    _, products, _ = listing.compare("cheapest headphones", {"https://x.se/h": page}, lambda *_a: "TOTAL: 377\nROW: 1 | - | 200 kr", "m")
    assert "The shop has 377 products" in products


HEADPHONES = "\n".join(f"[Hörlur {n}](/p/{n})\nPris {n} kr\nLägg i varukorg" for n in range(200, 210))


def _headphones(answer):
    asked = []

    def ask(_m, system, _u, *_a):
        asked.append(system)
        return f"TOTAL: -\nROW: 1 | - | 200 kr\nROW: 2 | - | 201 kr\nANSWER: {answer}" if "ROW:" in system else "**Written from the list: 200 kr**"

    out = quick.run("cheapest headphones at X", "", lambda *_a: "PAGE: https://x.se/h", ask, "today", read=lambda _u: HEADPHONES)
    return out, asked


def test_the_answer_is_written_once_when_it_gives_the_cheapest():
    out, asked = _headphones("{1} **Hörlur 200: 200 kr**\nA short line.")
    assert out["answer"] == "**Hörlur 200: 200 kr** ([x.se](https://x.se/p/200))\nA short line." and out["confirmed"]
    assert len(asked) == 1 and "- Hörlur 201: 201 kr" in out["next_ones"]


def test_an_answer_about_another_product_is_written_again_from_the_list():
    out, asked = _headphones("{2} **Hörlur 201: 201 kr**")
    assert out["answer"].startswith("**Written from the list") and len(asked) == 2


def test_button_texts_go_but_stock_and_prices_stay():
    pieces = [f"Vara {n}\n5 kr\nLägg i varukorg\nSlut i lager" for n in range(9)]
    assert listing.short(pieces)[0] == "Vara 0\n5 kr\nSlut i lager"


def test_the_first_page_with_the_answer_ends_the_wait_soon(monkeypatch):
    monkeypatch.setattr(quick, "GRACE_S", 0.05)

    def read(url):
        if url != "a":
            quick.time.sleep(1)
        return url
    began = quick.time.monotonic()
    assert quick.read_live(["a", "b"], read, enough=lambda _t: True) == {"a": "a"} and quick.time.monotonic() - began < 0.6
    assert quick.read_live(["b", "a"], read, wait=3, enough=lambda _t: True)["b"] == "b"


def test_a_price_without_tax_never_reaches_the_model():
    page = "[K20i](/p/1)\n240.-Pris 240 kr192.-Pris 192 kr\nexkl. moms\n[Dyr](/p/2)\n1 290.-Pris 1 290 kr1 032.-Pris 1 032 kr\nexkl. moms\n[Vanlig](/p/3)\n99 kr\nexkl. moms"
    text, _ = listing.compact(page, "https://x.se/")
    assert "240 kr" in text and "192" not in text and "1 290 kr" in text and "1 032" not in text and "99 kr" in text
    assert listing.with_tax("Pris 3 999 krPris 3 199 kr") == "Pris 3 999 kr" and listing.with_tax("Pris 99 kr") == "Pris 99 kr"


def test_a_name_and_link_that_differ_are_not_shown():
    assert _headphones("**Hörlur 200: 200 kr**")[1].__len__() == 2  # doesn't say which product: written again from the list
    assert len(_headphones("{2} **Hörlur 200: 200 kr**")[1]) == 2


def test_what_could_still_be_cheaper_is_read_too():
    dear = "\n".join(f"[Dyr {n}](/d/{n})\nMedlem {n} kr\nPris {n + 300} kr" for n in range(100, 116))
    page = f"{dear}\n[Billig](/b)\nSPARA 350 kr\nPris 240 kr\n" + "\n".join(f"[Lyx {n}](/l/{n})\nPris {n} kr" for n in range(900, 910))
    seen = []

    def ask(_m, _s, user, *_a):
        seen.append(user)
        return "ROW: Billig | - | 240 kr" if len(seen) == 2 else "\n".join(f"ROW: {n} | - | {n + 399} kr" for n in range(1, 16))
    _, products, _ = listing.compare("cheapest", {"https://x.se/h": page}, ask, "m")
    assert len(seen) == 2 and "Billig" not in seen[0] and "Billig" in seen[1] and "Lyx" not in seen[1]
    assert products.splitlines()[1].startswith("1. Billig: 240 kr")


def test_pack_sizes_decide_what_is_looked_at_first():
    kind, low = listing.floors(["Kreatin 1 kg {1}\n279 kr", "Kreatin 300 g {2}\n99 kr"])
    assert kind == "unit" and low[0] == 279 and round(low[1]) == 330


def test_the_number_can_stand_inside_the_bold_text():
    assert _headphones("**{1} Hörlur 200, 200 kr.**")[0]["answer"].startswith("**Hörlur 200, 200 kr.** ([x.se]")
