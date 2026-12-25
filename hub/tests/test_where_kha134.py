"""KHA-134: the "Where to buy" block under a finished purchase answer, by code alone."""
from __future__ import annotations

import json
import time

import pytest

from groove_hub.expert import countries, engine, on_page, packs, shop, where

QUESTION = "best air fryer under 80 euros"
ANSWER = """**Buy the Acme SatisFry AF1234-56: about 70 EUR ([s.test](https://s.test/acme)).**

It cooks evenly.

| Exact model | Price |
|---|---|
| **Acme SatisFry AF1234-56** | 70 € ([s.test](https://s.test/acme)) |
| Bolt BX2000, black | 60 € ([s.test](https://s.test/bolt)) |
| Cora Mini | 50 € |"""


def page(name, price, stock="InStock", more="", button="Add to cart", money="EUR", says=None):
    says = {"InStock": "In stock", "OutOfStock": "Sold out"}[stock] if says is None else says
    button = f"<button{' disabled' if stock == 'OutOfStock' else ''}>{button}</button>"
    return (f'<title>{name}</title><script type="application/ld+json">{{"@type":"Product","name":"{name}","offers":{{"@type":"Offer","price":"{price}","priceCurrency":"{money}",'
            f'"availability":"{stock}"}}}}</script><h1>{name}</h1><p>{price} €</p><p>{says}</p>{button}{more}<a href="/delivery">Delivery</a>')


PAGES = {"https://s.test/acme": page("Acme SatisFry AF1234-56 air fryer", "74.50"), "https://s.test/bolt": page("Bolt BX2000", "60.00"),
         "https://s.test/delivery": "<h1>Delivery</h1><p>Courier delivery costs 4,50 €</p><p>Cash on delivery fee 1,50 €</p>"}


class Shops:
    def __init__(self, pages):
        self.pages, self.opened = pages, []

    def get(self, url, live=False, once=False):
        self.opened.append(url)
        return self.pages.get(url, "")

    def product(self, url, live=False, wanted="", raw=""):
        got = shop.card(url, raw, wanted) if raw else None
        return {**got, "sellers": [], "note": shop.Page(raw).stock_note(), "seen": ""} if got else None

    def allowed(self, url):
        return True
    sold_at, listed, card, listing = staticmethod(shop.sold_at), staticmethod(shop.listed), staticmethod(shop.card), staticmethod(shop.listing)
    size_left = staticmethod(shop.size_left)
    fees, delivery_page, compares = staticmethod(shop.fees), staticmethod(shop.delivery_page), staticmethod(shop.compares)


@pytest.fixture(autouse=True)
def quiet(monkeypatch):
    for name, empty in (("REFUSED", set()), ("LANDED", {}), ("LOST", {})):
        monkeypatch.setattr(shop, name, empty)


def look(pages=PAGES, answer=ANSWER, question=QUESTION, known="", found=(), searches=None, facts=()):
    def search(q):
        if searches is not None:
            searches.append(q)
        return [{"url": u, "title": t, "snippet": ""} for u, t in found]
    w = where.Where(question, known, answer, list(facts), {}, search, Shops(pages))
    return w, w.run(5)


def line(block, name):
    return next(r for r in block.splitlines() if r.startswith("- ") and name in r)


def test_the_block_names_shop_link_price_stock_delivery_and_total():
    _, block = look()
    row = line(block, "Acme")
    assert row.startswith("- Pick, **Acme SatisFry AF1234-56**: [s.test](https://s.test/acme), 74.50 EUR, in stock, delivery from 4.50 EUR, total 79.00 EUR, within 80 EUR.")
    assert "the text above names 70.00" in row and time.strftime("%Y-%m-%d") in block.splitlines()[0]
    assert "total 64.50 EUR" in line(block, "Bolt") and "no shop with it found" in line(block, "Cora")


def test_the_answer_itself_never_changes():
    got = where.add(ANSWER, QUESTION, "", [], {}, lambda q: [], Shops(PAGES), 5)
    assert got.startswith(ANSWER + "\n\n" + "**Where to buy**")


@pytest.mark.parametrize("answer", ["Sleep more.", "**Two fryers are fine, it depends on your kitchen.**", "", "| a | b |\n|---|---|"])
def test_an_answer_without_a_clear_pick_gets_no_block(answer):
    assert where.add(answer, QUESTION, "", [], {}, lambda q: [], Shops(PAGES), 5) == answer


def test_when_it_breaks_the_answer_goes_out_alone(monkeypatch):
    monkeypatch.setattr(where.Where, "run", lambda self, seconds: 1 / 0)
    assert where.add(ANSWER, QUESTION, "", [], {}, lambda q: [], Shops(PAGES), 5) == ANSWER


def test_a_sold_out_pick_stays_the_pick_and_the_alternative_is_named():
    _, block = look({**PAGES, "https://s.test/acme": page("Acme SatisFry AF1234-56", "74.50", "OutOfStock")})
    assert line(block, "Acme").startswith("- Pick,") and "sold out at s.test" in line(block, "Acme")
    assert block.endswith("Of the alternatives, the Bolt BX2000 can be bought now.")


def test_a_pick_over_the_budget_says_so():
    _, block = look({**PAGES, "https://s.test/acme": page("Acme SatisFry AF1234-56", "95.00")})
    assert "over the 80 EUR budget" in line(block, "Acme") and "The pick is over the budget in every shop I found." in block


def test_free_pickup_keeps_a_price_within_the_budget():
    _, block = look({**PAGES, "https://s.test/acme": page("Acme SatisFry AF1234-56", "79.00", more="<p>Free pickup tomorrow</p>")})
    assert "total 83.50 EUR, or free pickup, within 80 EUR only with pickup" in line(block, "Acme")


def test_free_delivery_that_does_not_apply_is_not_free():
    more = "<p>Collect in the shop</p><p>6 January (FREE)</p><p>Parcel locker</p><p>7 January (from 2,29 €) (free delivery does not apply to this product)</p><p>Courier delivery from 6,59 €</p>"
    _, block = look({**PAGES, "https://s.test/acme": page("Acme SatisFry AF1234-56", "66.99", more=more)})
    assert "delivery from 2.29 EUR, total 69.28 EUR, or free pickup" in line(block, "Acme")


def test_stock_the_page_contradicts_is_called_unclear():
    _, block = look({**PAGES, "https://s.test/acme": page("Acme SatisFry AF1234-56", "74.50", more="<p>Sold out</p>")})
    assert "check the stock at the shop" in line(block, "Acme")
    _, block = look({**PAGES, "https://s.test/acme": page("Acme SatisFry AF1234-56", "74.50", says="", button="Add to cart later")})
    assert "in stock" not in line(block, "Acme")


def test_a_title_without_the_number_counts_when_the_page_names_it():
    pages = {**PAGES, "https://s.test/bolt": page("Air fryer BOLT, 4.2 l", "60.00", more="<p>BOLT BX2000 fryer with grill</p>")}
    assert "60.00 EUR, in stock" in line(look(pages)[1], "Bolt")
    pages["https://s.test/bolt"] = page("Air fryer BOLT, 4.2 l", "60.00", more="<p>Similar products</p><p>BOLT BX2000 fryer</p>")
    w, block = look(pages, answer=ANSWER.replace("(https://s.test/bolt)", "(https://s.test/x)"), found=[("https://s.test/bolt", "Bolt BX2000")])
    assert "no shop with it found" in line(block, "Bolt")


@pytest.mark.parametrize(("name", "shown"), [("Acme Gel-Venture 11", False), ("Acme Gel-Excite 11 road shoes", True), ("Acme Gel-Excite 11 x HYROX", False), ("Acme Gel-Excite 11 refurbished", False)])
def test_a_sister_model_an_edition_or_used_goods_are_not_the_product(name, shown):
    answer = "**Buy the Acme GEL-EXCITE 11: a stable shoe.**"
    _, block = look({"https://z.test/p": page(name, "70.00")}, answer=answer, found=[("https://z.test/p", "Acme Gel-Excite 11")])
    assert ("70.00" in block) is shown


def test_a_very_short_name_only_counts_on_the_pages_the_answer_links():
    answer = "**Try the 16 oz RDX F6 first ([s.test](https://s.test/f6)).**"
    pages = {"https://s.test/f6": page("RDX F6 boxing gloves", "35.00", "OutOfStock"), "https://z.test/f6": page("RDX F6 grappling gloves", "30.00")}
    searches = []
    _, block = look(pages, answer=answer, found=[("https://z.test/f6", "RDX F6")], searches=searches)
    assert "sold out at s.test" in block and "30.00" not in block and not searches


def test_a_size_the_page_does_not_name_is_said():
    answer = "**Try the 16 oz Acme Powerlock 2 first ([s.test](https://s.test/g)).**"
    assert "doesn't name 16 oz" in look({"https://s.test/g": page("Acme Powerlock 2 gloves", "60.00")}, answer=answer)[1]
    assert "60.00" not in look({"https://s.test/g": page("Acme Powerlock 2 gloves 12 oz", "60.00")}, answer=answer)[1]


def test_a_size_the_page_names_below_the_title_is_not_missing():
    answer = "**Try the 16 oz Acme Powerlock 2 first ([s.test](https://s.test/g)).**"
    assert "doesn't name" not in look({"https://s.test/g": page("Acme Powerlock 2 gloves", "60.00", more="<p>Weight: 16 oz each</p>")}, answer=answer)[1]


@pytest.mark.parametrize("bad", [page("Acme SatisFry AF1234-56", "50.00", button="Read more"), page("Acme SatisFry AF1234-56", "50.00", money="USD")])
def test_a_review_page_or_another_currency_is_no_shop(bad):
    assert "no shop with it found" in line(look({"https://s.test/acme": bad})[1], "Acme")


def test_a_makers_shop_abroad_counts_only_when_it_delivers_there():
    pages = {"https://acme.de/p": page("Acme SatisFry AF1234-56", "70.00"), "https://acme.de/delivery": "<p>Delivery to Germany 5 €, Poland and Sweden 12 €</p>"}
    args = {"found": [("https://acme.de/p", "Acme SatisFry AF1234-56")], "answer": ANSWER.replace("https://s.test/acme", "https://t.test/x")}
    assert "delivers to your country, check the delivery cost at the shop" in line(look(pages, known="Lives in Sweden", **args)[1], "Acme")
    assert "no shop with it found" in line(look(pages, known="Lives in Latvia", **args)[1], "Acme")


def test_at_most_six_searches_and_a_time_limit(monkeypatch):
    searches = []
    look({}, searches=searches)
    assert 0 < len(searches) <= where.SEARCHES
    monkeypatch.setattr(where, "GRACE", 0.2)
    w = where.Where(QUESTION, "", ANSWER, [], {}, lambda q: time.sleep(3) or [], Shops({}))
    began = time.monotonic()
    assert "not looked up in time" in w.run(0.2) and time.monotonic() - began < 2


def test_cents_in_small_print_are_cents():
    more = "<p>Courier 450 €</p>"
    raw = page("Acme SatisFry AF1234-56", "74.50", more=more).replace("<p>74.50 €</p>", "<p>7450 €</p>")
    assert "delivery from 4.50 EUR" in line(look({"https://s.test/acme": raw})[1], "Acme")


def test_a_page_is_opened_once_and_a_dropped_line_once_more(monkeypatch):
    w, _ = look()
    assert w.shops._shops.opened.count("https://s.test/acme") == 1
    monkeypatch.setattr(where, "RETRY_AFTER", 0)
    monkeypatch.setattr(shop, "LOST", {"s.test": "no answer"})
    shops = Shops({})
    where.Once(shops).get("https://s.test/acme")
    assert len(shops.opened) == 2


def test_a_club_price_is_not_the_price_for_everyone():
    raw = page("Acme SatisFry AF1234-56", "74.99").replace("<p>74.99 €</p>", "<noscript><span>Loyalty price</span><b>74<sup>99</sup></b><i>129,00</i></noscript>")
    row = line(look({**PAGES, "https://s.test/acme": raw})[1], "Acme")
    assert "129.00 EUR" in row and "over the 80 EUR budget" in row and "74.99 is only for the shop's club members" in row


def test_a_price_with_a_discount_code_is_not_the_price_for_everyone():
    raw = '<meta property="product:price:amount" content="67.99"/>' + page("Acme SatisFry AF1234-56", "61.19").replace("<p>61.19 €</p>", "")
    row = line(look({**PAGES, "https://s.test/acme": raw})[1], "Acme")
    assert "67.99 EUR" in row and "names 61.19, which may need a discount code" in row


SIZES = '<script>{"options":[{"id":"1","label":"10 oz","products":["5"],"isInStock":false},{"id":"2","label":"16 oz","products":["6"],"isInStock":true}]}</script>'


def in_sizes(more=""):
    offers = ",".join(f'{{"@type":"Offer","price":"60","priceCurrency":"EUR","availability":"{s}"}}' for s in ("OutOfStock", "InStock"))
    return f'<title>Acme Powerlock 2</title><script type="application/ld+json">{{"@type":"Product","name":"Acme Powerlock 2","offers":[{offers}]}}</script><h1>Acme Powerlock 2</h1><button>Add to cart</button>{more}'


@pytest.mark.parametrize(("size", "more", "says"), [("16 oz", SIZES, "can be ordered, 16 oz available"), ("10 oz", SIZES, "check the stock at the shop"), ("16 oz", "", "some sizes or versions are sold out, check yours")])
def test_the_first_size_being_sold_out_says_nothing_about_the_others(size, more, says):
    block = look({"https://s.test/g": in_sizes(more)}, answer=f"**Try the {size} Acme Powerlock 2 first ([s.test](https://s.test/g)).**")[1]
    assert says in block and ("16 oz, so check" in block) is (not more)


def test_a_sold_out_line_the_page_hides_does_not_count():
    more = '<div class="info hidden" role="alert"><i class="x"></i> Sold out</div>'
    assert "74.50 EUR, in stock," in line(look({**PAGES, "https://s.test/acme": page("Acme SatisFry AF1234-56", "74.50", more=more)})[1], "Acme")
    assert "check the stock" in line(look({**PAGES, "https://s.test/acme": page("Acme SatisFry AF1234-56", "74.50", more=more.replace("info hidden", "hidden md:block"))})[1], "Acme")


CARTED = "<h1>Acme One</h1><p>10 €</p>"


@pytest.mark.parametrize(("raw", "shown", "lead"), [
    (CARTED + "<button>Add to cart</button>", "order", None),
    (CARTED + "<p>Delivery 3 - 10 business days</p><button>Add to cart</button>", "order", ("3–10", True)),
    (CARTED + "<p>Galima užsisakyti 119 vnt. Prieinamumas: 14 dienų po užsakymo patvirtinimo</p><button>Į krepšelį</button>", "order", ("14", False)),
    (CARTED + "<p>Yra sandėlyje</p><p>Pristatymas per 1–2 d.d.</p><button>Į krepšelį</button><p>Prekių grąžinimas per 30 dienų</p>", "in", ("1–2", True)),
    (CARTED + "<p>Likutis: 0</p><button disabled>Į krepšelį</button><p>Pristatysime per 2-4 darbo dienas</p>", "sold", None),
    (CARTED + "<p>Nėra sandėlyje</p><button>Pridėti į krepšelį</button>", "", None), (CARTED + "<p>Šiuo metu prekių nėra. Užsakymai dėl šio gaminio pristatymo nepriimami.</p><button>Į krepšelį</button>", "sold", None),
    (CARTED + "<p>Sold out</p>", "sold", None), (CARTED + "<p>Auf Lager</p><input type='submit' value='In den Warenkorb'>", "in", None),
    (CARTED + "<p>Nicht auf Lager</p>", "", None), (CARTED, "", None), (CARTED + "<h2>Similar products</h2><p>In stock</p><button>Add to cart</button>", "", None),
    ("<p>In stock</p><button>Add to cart</button>" + '<script type="application/ld+json">{"availability":"InStock"}</script>', "in", None)])
def test_stock_comes_from_what_the_page_shows(raw, shown, lead):
    assert on_page.stock(raw) == {"shown": shown, "lead": lead}


def test_a_comparison_site_and_another_makers_number_are_no_offer():
    pages = {"https://z.test/p": page("Acme SatisFry AF1234-56", "70.00", button="").replace("<button></button>", '<a href="/out/1?k=2">Buy now</a>')}
    assert "70.00" not in look(pages, answer=ANSWER.replace("https://s.test/acme", "https://t.test/x"), found=[("https://z.test/p", "Acme SatisFry AF1234-56")])[1]
    pages = {"https://z.test/p": page("Stiga HT 900E hedge trimmer", "70.00")}
    assert "70.00" not in look(pages, answer="**Buy the Acme HT900E: a quiet fan.**", found=[("https://z.test/p", "Stiga HT900E")])[1]


def test_hidden_data_alone_never_says_in_stock():
    row = line(look({**PAGES, "https://s.test/acme": page("Acme SatisFry AF1234-56", "74.50", says="Delivery in 5-7 days")})[1], "Acme")
    assert "can be ordered, delivery in 5–7 days" in row and "in stock" not in row


@pytest.mark.parametrize(("name", "same"), [("Acme Nitro 440 G2 Black", False), ("Acme Nitro 440 Pro", False), ("Acme Nitro 440 Black", True)])
def test_another_version_is_named_but_is_not_the_product(name, same):
    block = look({"https://z.test/p": page(name, "70.00")}, answer="**Buy the Acme Nitro 440: a good chair.**", found=[("https://z.test/p", "Acme Nitro 440")])[1]
    assert ("70.00" in block) is same and ("which is a different version" in block) is (not same)


@pytest.mark.parametrize("terms", ["<p>Orders up to 49 €</p><p>Parcel locker 3,90 €</p>", "<p>Courier delivery up to 10 kg 4,50 €</p>", "<p>Courier delivery 4,50 €</p><p>Bulky goods cost more</p>"])
def test_a_delivery_cost_that_depends_on_something_is_left_to_the_shop(terms):
    row = line(look({**PAGES, "https://s.test/delivery": terms})[1], "Acme")
    assert "check the delivery cost at the shop, within 80 EUR before delivery" in row and "total" not in row


def test_a_price_only_in_the_shops_data_is_not_stated():
    row = line(look({**PAGES, "https://s.test/acme": page("Acme SatisFry AF1234-56", "74.50").replace("<p>74.50 €</p>", "")})[1], "Acme")
    assert "check the price at the shop" in row and "74.50" not in row


def test_a_club_price_without_a_normal_price_is_never_used():
    raw = page("Acme SatisFry AF1234-56", "74.99").replace("<p>74.99 €</p>", "<noscript><span>Loyalty price</span><b>74<sup>99</sup></b></noscript>")
    assert "74.99" not in line(look({**PAGES, "https://s.test/acme": raw})[1], "Acme")


def test_the_cheapest_confirmed_total_of_several_shops_is_shown():
    pages = {**PAGES, "https://z.test/a": page("Acme SatisFry AF1234-56", "71.00"), "https://z.test/delivery": "<p>Courier delivery 3,00 €</p>",
             "https://y.test/a": page("Acme SatisFry AF1234-56", "69.00", "OutOfStock")}
    row = line(look(pages, found=[("https://z.test/a", "Acme SatisFry AF1234-56"), ("https://y.test/a", "Acme SatisFry AF1234-56")])[1], "Acme")
    assert "z.test" in row and "total 74.00 EUR" in row and "cheapest I found in 2 shops" in row
    assert "cheapest" not in line(look()[1], "Acme")


@pytest.mark.parametrize(("text", "title"), [("Ji gamina tolygiai ir yra tyli, bet ne pigi.", "Kur pirkti"), ("Sie ist leise und das Gerät ist nicht teuer.", "Wo kaufen"), ("Elle est simple et pas chère pour vous.", "Où acheter"),
                                             ("Es buena y no hace ruido, que es para casa.", "Dónde comprar"), ("Det är en bra maskin.", "Where to buy")])
def test_the_block_is_in_the_language_of_the_answer(text, title):
    answer = f"**Acme SatisFry AF1234-56 ([s.test](https://s.test/acme)).**\n\n{text}\n\n| Model | |\n|---|---|\n| Acme SatisFry AF1234-56 | [s.test](https://s.test/acme) |"
    block = look(answer=answer)[1]
    assert block.startswith(f"**{title}**") and "79.00 EUR" in block


def test_an_answer_goes_out_alone_when_the_block_takes_too_long():
    began = time.monotonic()
    assert where.add(ANSWER, QUESTION, "", [], {}, lambda q: time.sleep(2) or [], Shops({}), 5, 0.3) == ANSWER and time.monotonic() - began < 1
    assert where.LONGEST <= 60 and where.SECONDS + where.GRACE < where.LONGEST


def test_countries_budget_and_currency():
    assert countries.named("He lives in Riga, Latvia") == "lv" and countries.named("no place") == ""
    assert countries.delivers("Versand nach Litauen", "lt") and countries.delivers("We ship to all EU countries", "se") and not countries.delivers("Versand nach Polen", "lt")
    for text, most in (("geriausias monitorius iki 200 eurų", 200), ("iki 1 200 €", 1200), ("under 1,200 dollars", 1200), ("a fan under 80", 80), ("Monitor unter 200 Euro", 200), ("max. 150", 150), ("budget of 90", 90),
                       ("backpack up to 30 l", None), ("creatine under 500 g", None), ("best 27 inch monitor", None), ("between 100 and 200 euros", 200), ("under EUR 45.50", 45.5), ("iPhone 15 case", None)):
        assert where.budget(text) == most, text
    assert where.currency("iki 200 eurų", []) == "EUR"
    assert where.budget("under €80") == 80 and where.budget("max 1200 euros") == 1200 and where.budget("the best kettle") is None
    assert where.currency("under 80 pounds", []) == "GBP"


PLAN = {"topic": "air-fryers", "reuse": None, "pack": {"criteria": [{"name": "even cooking"}]}, "needs": [], "queries": ["x"]}


def run(tmp_path, buying, shops, **config):
    calls = []

    def ask(model, system, user, effort, room):
        calls.append((system, user))
        if system.startswith("You plan research"):
            return json.dumps({**PLAN, "shop": buying})
        if system.startswith("You read one web page"):
            return json.dumps({"type": "lab-test", "facts": [[[1], "evidence", "Acme", ""]]})
        if system.startswith("You are the fact checker"):
            return json.dumps({"edits": []})
        return ANSWER + "\n\nEven rice [F1]."
    e = engine.Engine(ask, packs.Store(tmp_path), engine.Config(**config), name="Alex", shops=shops, read=lambda u, live=False, whole=False: "The Acme cooked evenly in our test.\n\n" + "More about fryers. " * 40,
                      search=lambda q: [{"url": "https://t.test/review", "title": "Acme review", "snippet": "", "excerpt": ""}])
    return e.run(QUESTION, bot="his expert")["answer"], calls


def test_the_careful_way_itself_is_unchanged_and_other_answers_get_no_block(tmp_path):
    plain, before = run(tmp_path / "a", True, None)
    with_block, after = run(tmp_path / "b", True, Shops(PAGES), where_to_buy=True)
    assert before == after and with_block.startswith(plain + "\n\n" + "**Where to buy**")
    assert run(tmp_path / "c", False, Shops(PAGES), where_to_buy=True) == run(tmp_path / "d", False, None)
    assert run(tmp_path / "e", True, Shops(PAGES), where_to_buy=False)[0] == plain
