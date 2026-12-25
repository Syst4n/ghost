"""KHA-134: a price is used only when the shop's data and the price shown for that product agree."""
from __future__ import annotations

import pytest

from groove_hub.expert import prices, shop

URL = "https://s.test/p/io3"


def page(shown: str, meta: str = "", ld: str = "", name: str = "Oral-B iO3 Ice Blue") -> str:
    data = f'<script type="application/ld+json">{{"@type":"Product","name":"{name}","offers":{{"@type":"Offer","price":"{ld}","priceCurrency":"EUR","availability":"InStock"}}}}</script>' if ld else ""
    tags = f'<meta name="product.price.amount" content="{meta}"/><meta name="product.price.currency" content="EUR"/><meta name="product.availability" content="in stock"/>' if meta else ""
    return f'<html><head><title>{name}</title><meta property="og:type" content="product"/>{tags}{data}</head><body><p>Orders over 25 € ship free</p><h1>{name}</h1>{shown}</body></html>'


@pytest.mark.parametrize("text", ["Perkant prekių bent už 19 €", "Spend over £30 and save", "Free delivery from 50 €", "Ab 49 € versandkostenfrei",
                                  "Nemokamas pristatymas nuo 50 €", "-25% perkant bent už 29 € su kodu: X", "You save 20,00 €", "Nuo 4,99 €/mėn.", "3 x 13,33 €",
                                  "Įprasta kaina: 44,99 €", "Lowest price in 30 days: 39,99 €", "12,50 €/kg", "Statt 99,00 €",
                                  "Be PVM: 60.74€", "£20.00 ex. VAT", "+33 €", "buvo 80,99 €", "75 €130 € MSRP", "Nuolaida galioja prekių krepšeliui nuo 50 Eur."])
def test_an_amount_that_is_not_what_the_product_costs_is_no_price(text):
    assert prices.normal(text) == []


@pytest.mark.parametrize(("text", "amount"), [("119,99 €", 119.99), ("Kaina: 119,99 €", 119.99), ("€1,299.00", 1299.0), ("Now £45", 45.0), ("119 99 €", 119.99),
                                              ("49.00€ Original price was: 49.00€.44.00€Current price is: 44.00€.", 44.0)])
def test_a_plain_price_is_read(text, amount):
    assert prices.normal(text) == [(amount, prices.normal(text)[0][1])]


def test_the_promotions_minimum_spend_is_never_the_price():
    raw = page("<p>119,99 €</p><p>Lojalumo klubo narių nuolaida:-30%</p><p>Perkant prekių bent už 19 €</p><button>Į krepšelį</button>", meta="83.99")
    got = shop.card(URL, raw)
    assert (got["price"], got["member"], got["agrees"]) == (119.99, 83.99, True)
    assert "119.99 EUR, in stock" in shop.line(got) and "83.99 EUR only for members" in shop.line(got)


def test_a_category_tile_is_read_without_its_promotion():
    tile = '<h1>Brushes</h1><li><a href="/io2"><p>Perkant prekių bent už 19 €</p><p>Oral-B iO2 Night Black</p><p>91,99 €</p></a></li>'
    raw = tile + '<li><a href="/pro"><p>Oral-B Vitality Pro</p><p>Įprasta kaina: 44,99 €</p><p>31,49 €</p></a></li>'
    assert [r["price"] for r in shop.listing("https://s.test/c", raw)] == [91.99, 31.49]


def test_data_and_page_that_disagree_give_no_price():
    got = shop.card(URL, page("<p>59,99 €</p><button>Add to cart</button>", ld="39.99"))
    assert got["price"] is None and "39.99" in got["unsure"] and "59.99" in got["unsure"]
    assert "price unclear" in shop.line(got)


def test_a_sale_price_next_to_the_old_one_agrees():
    got = shop.card(URL, page("<p>59,99 €</p><p>39,99 €</p>", ld="39.99"))
    assert (got["price"], got["agrees"]) == (39.99, True)


def test_cents_in_their_own_element_still_agree():
    assert shop.card(URL, page("<p>39<sup>99</sup> €</p>", ld="39.99"))["agrees"] is True


def test_another_products_price_further_down_does_not_count_as_a_conflict():
    raw = page("<p>39,99 €</p><button>Buy</button><h2>Others also bought</h2><p>12,00 €</p>", ld="39.99")
    assert shop.card(URL, raw)["price"] == 39.99


def test_a_price_only_the_data_has_is_used_but_marked_as_not_seen():
    got = shop.card(URL, page("<p>Great brush</p>", ld="39.99"))
    assert (got["price"], got["agrees"]) == (39.99, None)


def test_a_product_page_without_data_gives_the_price_it_shows():
    got = shop.card(URL, page("<p>39,99 €</p><p>In stock</p><button>Add to cart</button>"))
    assert (got["price"], got["currency"], got["stock"]) == (39.99, "EUR", "in stock")


def test_a_picture_is_never_a_product():
    raw = '<h1>X</h1><a href="/images/12.jpg" title="Sony WH-CH720N headphones"><img alt="Sony WH-CH720N headphones"></a><p>63,39 €</p>'
    assert shop.listing("https://s.test/c", raw) == []


def test_a_page_with_the_price_before_tax_gives_the_price_with_tax():
    assert shop.card(URL, page("<p>73.50€</p><p>Be PVM: 60.74€</p><button>Buy</button>"))["price"] == 73.5
    tile = '<h1>Gloves</h1><li><a href="/elite">Venum Elite gloves</a><p>73.50€</p><p>Be PVM: 60.74€</p></li>'
    assert [r["price"] for r in shop.listing("https://s.test/c", tile)] == [73.5]


def test_a_rounding_difference_is_no_conflict():
    assert shop.card(URL, page("<p>44,90 €</p>", ld="45.00"))["price"] == 45.0
