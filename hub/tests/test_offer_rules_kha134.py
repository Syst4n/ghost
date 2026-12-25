"""KHA-134: which offer counts as confirmed and what counts as the delivery cost."""
from __future__ import annotations

import gzip
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from groove_hub.expert import checks, finder, shop

DEREKIS = gzip.decompress((Path(__file__).parent / "fixtures/shop_pages/delivery-derekis.html.gz").read_bytes()).decode()


def offer(url="https://s.test/a", name="Acme RC100", via="", stock="in stock", price=50.0, agrees=True):
    return {"url": url, "site": shop.web.site(url), "name": name, "price": price, "currency": "EUR", "stock": stock, "brand": "", "rating": "", "versions": [], "agrees": agrees, "note": "", "via": via, "ids": ""}


@pytest.mark.parametrize("change", [{"via": "cmp.test"}, {"stock": ""}, {"stock": "on back order, not in stock now"}, {"agrees": None}, {"name": "Acme RC101"}])
def test_an_offer_is_confirmed_only_by_the_shops_own_page(change):
    assert checks.confirmed(offer(), "Acme", "RC100") and not checks.confirmed({**offer(), **change}, "Acme", "RC100")


def test_an_offer_filed_under_a_sister_model_is_dropped():
    fits = finder.Finder(shop)._fits
    m = {"maker": "Russell Hobbs", "model": "Medium 27030-56", "codes": ["27030-56"], "price": 38}
    row = {**offer("https://cmp.test/p/russell-hobbs-27020-56-0-4-l/#itwork.lt", "Russell Hobbs 27030-56 300 W", "cmp.test"), "price": 30.0}
    assert not fits(row, m) and fits({**row, "url": "https://cmp.test/p/russell-hobbs-27030-56/#kur.lt"}, m) and fits({**row, "url": "https://cmp.test/search?q=27030-56#kur.lt"}, m)
    bag = {"maker": "Thule", "model": "EnRoute 23 L", "codes": [], "price": 40}
    assert not fits({**row, "name": "Thule EnRoute 23 L", "url": "https://cmp.test/p/thule-enroute-26l#a"}, bag) and fits({**row, "name": "Thule EnRoute 23 L", "url": "https://cmp.test/p/thule-enroute-bag-23l#a"}, bag)


@pytest.mark.parametrize("name", ["[pažeista pakuotė] TEFAL RK103811", "Tefal RK103811 refurbished", "Tefal RK103811 B-Ware", "Tefal RK103811 damaged box", "Tefal RK103811 ekspozicinė prekė"])
def test_damaged_and_used_goods_are_out_unless_he_asks_for_them(name):
    look, m = finder.Finder(shop), {"maker": "Tefal", "model": "RK1038", "codes": ["RK103811"], "price": 49}
    row = offer(name=name)
    assert not look._fits(row, m) and look._fits({**row, "name": "Tefal RK103811"}, m)
    look.used_too = True
    assert look._fits(row, m)


def test_the_real_derekis_page_names_no_delivery_cost():
    lines = shop.fees(shop.Page(DEREKIS).text(), 900)
    assert any("1,50" in row for row in lines) and finder.cheapest_delivery(lines, 22.5) is None
    assert checks.total(offer(price=22.5), 70, None)["result"] == checks.UNKNOWN


@pytest.mark.parametrize("line", ["Cash on delivery 1,50 EUR", "Handling fee for shipping 2 EUR", "Minimum order for delivery 20 EUR", "Pristatymo krepšelio minimali suma 15 €", "Nachnahme Versand 4,90 €", "Mokant grynais kurjeriui 2 €"])
def test_other_amounts_are_never_the_delivery_cost(line):
    assert finder.cheapest_delivery([line], 30) is None and finder.cheapest_delivery([line, "Courier delivery 3,99 €"], 30) == 3.99


def test_a_link_that_forwards_to_a_closed_page_is_not_followed(monkeypatch):
    monkeypatch.setattr(shop, "public", lambda url: True)
    monkeypatch.setattr(shop, "LOST", {})
    monkeypatch.setattr(shop, "_rules", {"https://b.test": [("/closed/", False)]})
    ask, req = shop._Public(), urllib.request.Request("https://a.test/go")
    assert ask.redirect_request(req, None, 302, "", {}, "https://b.test/closed/1") is None and "b.test" in shop.LOST
    assert ask.redirect_request(req, None, 302, "", {}, "https://b.test/open").full_url == "https://b.test/open"
