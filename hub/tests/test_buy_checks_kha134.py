"""KHA-134: the hard checks on the product an answer names."""
from __future__ import annotations

import pytest

from groove_hub.expert import checks

OFFER = {"url": "https://s.test/p", "name": "Philips Sonicare 4100 HX3681/23", "brand": "Philips", "price": 50.0, "currency": "EUR", "stock": "in stock", "versions": [], "rating": "", "agrees": True}


@pytest.mark.parametrize(("name", "maker", "model", "same"), [
    ("Belaidės ausinės Sony WH-CH720N, juodos", "Sony", "WH-CH720N", True), ("SONY WHCH720N headphones", "Sony", "WH-CH720N", True),
    ("Anker Soundcore Space One Pro", "Anker", "Soundcore Space One", False), ("Anker Soundcore Space One belaidės", "Anker", "Soundcore Space One", True),
    ("Philips Sonicare 2100", "Philips", "Sonicare 4100", False), ("Oral-B iO3 Ice Blue", "Oral-B", "iO Series 3", False),
    ("Everlast Elite 2 16 oz", "Venum", "Elite", False), ("ELECTRIC TOOTHBRUSH/HX3671/13 PHILIPS", "Philips", "HX3671/14", False)])
def test_only_the_exact_model_counts(name, maker, model, same):
    assert checks.same_model(name, maker, model) is same


def test_a_size_must_be_the_one_asked_for():
    gloves = {**OFFER, "name": "Everlast Elite 2 gloves 12 oz", "brand": "Everlast"}
    assert checks.exact(gloves, "Everlast", "Elite 2", "16 oz")["result"] == "fail"
    assert checks.exact({**gloves, "name": "Everlast Elite 2 gloves"}, "Everlast", "Elite 2", "16 oz")["result"] == "unknown"
    assert checks.exact({**gloves, "name": "Everlast Elite 2 gloves", "versions": [{"name": "16 oz", "stock": "in stock"}]}, "Everlast", "Elite 2", "16oz")["result"] == "pass"


def test_stock_price_and_total():
    assert checks.stock(OFFER)["result"] == "pass"
    assert checks.stock({**OFFER, "stock": ""})["result"] == "unknown"
    assert checks.stock({**OFFER, "note": "Išparduota"})["result"] == "fail"
    assert checks.total(OFFER, 60, 2.99)["result"] == "pass"
    assert checks.total(OFFER, 52, 2.99)["result"] == "fail"
    assert checks.total(OFFER, 60, None)["result"] == "unknown"
    assert checks.total(OFFER, 60, None, "Delivery cost shows at checkout.")["result"] == "pass"
    assert checks.price(OFFER, 50.0)["result"] == "pass"
    assert checks.price({**OFFER, "price": 119.99, "member": 83.99}, 83.99)["result"] == "fail"
    assert checks.price({**OFFER, "price": None, "agrees": False, "unsure": "x"})["result"] == "fail"


def test_a_must_have_needs_a_line_about_that_exact_model():
    line = {"quote": "Pressure sensor: yes", "about": "Philips Sonicare 4100 HX3681 review", "url": "https://t.test/a"}
    assert checks.must("pressure sensor", "yes", line, "Philips", "Sonicare 4100")["result"] == "pass"
    assert checks.must("pressure sensor", "no", line, "Philips", "Sonicare 4100")["result"] == "fail"
    assert checks.must("pressure sensor", "yes", {**line, "about": "Philips Sonicare 6100"}, "Philips", "Sonicare 4100")["result"] == "unknown"
    assert checks.must("pressure sensor", "unknown", None, "Philips", "Sonicare 4100")["result"] == "unknown"


def test_a_shops_own_words_are_no_independent_test():
    said = {"quote": "Sonicare 4100 by Philips cleaned best", "about": "", "url": "https://t.test/a"}
    assert checks.tested([{**said, "source": "shop"}], "Philips", "Sonicare 4100")["result"] == "unknown"
    assert checks.tested([{**said, "source": "test"}], "Philips", "Sonicare 4100")["result"] == "pass"


def test_refills_need_a_price():
    assert checks.refills(False, []) is None
    assert checks.refills(True, [])["result"] == "unknown"
    assert checks.refills(True, [{**OFFER, "name": "C2 heads"}])["result"] == "pass"
    assert checks.worst([checks.stock(OFFER), checks.stock({**OFFER, "stock": ""})]) == "unknown"
