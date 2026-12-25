"""KHA-134: finding exact models in shops: real pages of both kinds, a site's own rules, must-haves, and three different finalists."""
from __future__ import annotations

import gzip
import io
import urllib.error
from pathlib import Path

import pytest

from groove_hub.expert import finder, shop

PAGES = Path(__file__).parent / "fixtures" / "shop_pages"
ADDRESS = {"cmp-many": "https://www.kaina24.lt/p/a", "cmp-some": "https://www.kaina24.lt/p/b", "cmp-soldout": "https://www.kaina24.lt/p/c",
           "shop-derekis": "https://www.derekis.lt/a", "shop-homago": "https://www.homago.sk/p/a", "shop-maxict": "https://maxict.nl/product/a", "shop-visko": "https://visko.lt/search?q=a"}


def page(name):
    return gzip.decompress((PAGES / f"{name}.html.gz").read_bytes()).decode()


@pytest.mark.parametrize("name", ["cmp-many", "cmp-some"])
def test_real_price_comparisons_name_their_shops(name):
    rows = shop.sold_at(ADDRESS[name], page(name))
    assert len(rows) >= 5 and shop.compares(page(name)) and all(r["price"] > 20 for r in rows)


def test_a_real_comparison_where_all_have_sold_out_is_still_a_comparison():
    assert shop.sold_at(ADDRESS["cmp-soldout"], page("cmp-soldout")) == [] and shop.compares(page("cmp-soldout"))


@pytest.mark.parametrize("name", ["shop-derekis", "shop-homago", "shop-maxict", "shop-visko"])
def test_real_shop_pages_are_not_price_comparisons(name):
    assert shop.sold_at(ADDRESS[name], page(name)) == [] and not shop.compares(page(name)) and shop.sellers(page(name), shop.web.site(ADDRESS[name])) == []


ROBOTS = "User-agent: BadBot\nDisallow: /\n\nUser-agent: *\nDisallow: /ex/\nDisallow: /*sort=\nAllow: /ex/open/\n"


def test_a_sites_rules_for_programs_are_followed():
    said = shop.rules(ROBOTS)
    assert not shop.welcome("/ex/12?position=1", said) and shop.welcome("/ex/open/1", said)
    assert not shop.welcome("/c/x?sort=price", said) and shop.welcome("/search?q=a", said) and shop.welcome("/p/a", said)


class Answer(io.BytesIO):
    status = 200
    headers = type("H", (dict,), {"get_content_charset": lambda self: "utf-8"})({"Content-Type": "text/html"})

    def geturl(self):
        return "https://a.test/x"


@pytest.fixture
def web(monkeypatch):
    for name, empty in (("REFUSED", set()), ("LOST", {}), ("SLOW", set()), ("_rules", {}), ("_paced", {}), ("LANDED", {}), ("ANSWERED", set())):
        monkeypatch.setattr(shop, name, empty)
    monkeypatch.setattr(shop, "public", lambda url: True)
    slept = []
    monkeypatch.setattr(shop.time, "sleep", slept.append)
    return slept


def test_a_page_the_site_closes_to_programs_is_never_opened(monkeypatch, web):
    asked = []

    def opened(req, timeout):
        asked.append(req.full_url)
        return Answer(ROBOTS.encode())
    monkeypatch.setattr(shop, "_open", opened)
    assert shop.get("https://a.test/ex/1", live=True) == "" and asked == ["https://a.test/robots.txt"]


def test_too_many_requests_is_waited_out_not_taken_for_not_sold(monkeypatch, web):
    asked = []

    def opened(req, timeout):
        asked.append(req.full_url)
        if len(asked) == 3:
            raise urllib.error.HTTPError(req.full_url, 429, "slow down", {}, None)
        return Answer(b"<p>here</p>")
    monkeypatch.setattr(shop, "_open", opened)
    assert "here" in shop.get("https://a.test/x", live=True, once=True)
    assert "here" in shop.get("https://a.test/y", live=True, once=True)
    assert shop.SLOW == {"a.test"} and shop.BUSY_WAIT in web


def test_a_colour_ending_is_the_same_model_and_another_number_is_not():
    m = {"maker": "Sencor", "model": "SRM 0600WH", "codes": ["SRM 0600WH"]}
    assert finder.is_it("Sencor SRM 0600 kaina", m) and finder.is_it("Sencor SRM-0600WH rice cooker", m)
    assert not finder.is_it("Sencor SRM 0601BK", m) and not finder.is_it("Sencor SRM 0600BK", m) and not finder.is_it("Other SRM 0600", m)


def test_a_number_inside_a_longer_number_is_another_product():
    m = {"maker": "Concept", "model": "RE1010", "codes": ["RE1010"]}
    assert not finder.is_it("steering rod KYBKRE1010", m) and finder.is_it("Rice cooker RE-1010 white", m)


def test_a_real_search_page_of_a_comparison_gives_shops_with_prices():
    url = "https://www.kaina24.lt/search?q=a"
    look = finder.Finder(type("S", (), {"get": lambda self, *a, **k: page("cmp-search"), "card": staticmethod(shop.card), "listing": staticmethod(shop.listing), "listed": staticmethod(shop.listed)})(), {"kaina24.lt": "https://www.kaina24.lt/search?q={q}"})
    rows = look._matching("kaina24.lt", {"maker": "Philips", "model": "Sonicare 3100", "codes": ["HX3671/14"], "price": 45})
    assert len({r["site"] for r in rows}) >= 3 and all(r["via"] == "kaina24.lt" and "HX3671" in r["name"] for r in rows)
    assert not any("senukai" in r["site"] and r["price"] == 50.40 for r in rows)  # that price is for members only
    assert "as listed by kaina24.lt" in shop.line(rows[0]) and look.delivery(next(r for r in rows if r["ship"]))[0][0].startswith("Delivery from")
    assert url


def test_a_shop_that_programs_cant_open_is_offered_as_the_comparison_lists_it():
    row = {"url": "https://cmp.test/p/a#closed.test", "site": "closed.test", "name": "Acme RC100", "price": 50.0, "currency": "EUR", "stock": "", "brand": "", "rating": "", "versions": [], "agrees": None, "via": "cmp.test",
           "link": "https://cmp.test/closed/1", "ship": 3.0}
    shops = type("S", (), {"allowed": staticmethod(lambda u: False), "get": lambda self, *a, **k: ""})()
    got = finder.Finder(shops).open({"maker": "Acme", "model": "RC100", "price": 50}, [row])
    assert [c["site"] for c in got] == ["closed.test"] and finder.checks.stock(got[0])["result"] == "unknown" and finder.checks.price(got[0])["result"] == "unknown"
