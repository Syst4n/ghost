"""Card photos the hub fetches for product cards (groove_hub/cards.py)."""
from __future__ import annotations

from unittest import mock

from groove_hub import cards

AVIF = b"\x00\x00\x00\x1cftypavif\x00\x00\x00\x00avifmif1miaf" + b"\x00" * 64
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
HTML = b"<!doctype html><html><body>blocked</body></html>"


class _Reply:
    def __init__(self, body: bytes, mime: str) -> None:
        self.body, self.headers = body, {"content-type": mime}

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self, _n: int = -1) -> bytes:
        return self.body


def _fetch(body: bytes, mime: str, tmp_path):
    with mock.patch.object(cards, "_public_host", return_value=True), \
         mock.patch.object(cards.urllib.request, "urlopen", return_value=_Reply(body, mime)):
        return cards.fetch_image("https://cdn.example.com/p/photo_xxl.avif", tmp_path)


def test_accepts_avif_served_as_octet_stream(tmp_path):
    # Barbora's CDN labels its .avif product photos application/octet-stream (2026-12-08).
    assert _fetch(AVIF, "application/octet-stream", tmp_path) == (AVIF, "image/avif")


def test_accepts_png_with_no_content_type(tmp_path):
    assert _fetch(PNG, "", tmp_path) == (PNG, "image/png")


def test_refuses_a_page_that_is_not_a_picture(tmp_path):
    assert _fetch(HTML, "application/octet-stream", tmp_path) is None


def test_keeps_the_label_when_the_server_says_image(tmp_path):
    assert _fetch(PNG, "image/png", tmp_path) == (PNG, "image/png")


def test_sniff_knows_common_formats():
    assert cards.sniff_image(b"\xff\xd8\xff\xe0rest") == "image/jpeg"
    assert cards.sniff_image(b"RIFF\x00\x00\x00\x00WEBPVP8 ") == "image/webp"
    assert cards.sniff_image(b"GIF89a....") == "image/gif"
    assert cards.sniff_image(b"\x00\x00\x00\x20ftypavis") == "image/avif"
    assert cards.sniff_image(HTML) is None


class _Page(_Reply):
    pass


def _photo_on(page: str):
    with mock.patch.object(cards, "_public_host", return_value=True), \
         mock.patch.object(cards.urllib.request, "urlopen", return_value=_Page(page.encode(), "text/html")):
        return cards._store_photo("https://shop.example.com/p/item")


def test_store_photo_reads_a_product_gallery_with_no_og_image():
    # Barbora's pages name the photo only in the gallery's <picture> sources (2026-12-08).
    page = ('<header><img src="https://shop.example.com/static/logo.png"></header>'
            '<picture><source type="image/avif" srcSet="https://cdn.example.com/products/abc_xl.avif"/>'
            '<img src="https://cdn.example.com/products/abc_xl.png"></picture>'
            '<img src="https://cdn.example.com/products/other_l.png">')
    assert _photo_on(page) == "https://cdn.example.com/products/abc_xl.png"


def test_store_photo_still_prefers_og_image():
    page = ('<meta property="og:image" content="https://cdn.example.com/og/main.jpg">'
            '<img src="https://cdn.example.com/products/abc_xl.png">')
    assert _photo_on(page) == "https://cdn.example.com/og/main.jpg"


def test_a_product_with_no_photo_found_is_asked_again():
    cards._cache.clear()
    card = {"kind": "product", "name": "Mozzarella", "url": "https://shop.example.com/p/mozz"}
    with mock.patch.object(cards, "_store_photo", side_effect=[None, "https://cdn.example.com/products/m.png"]), \
         mock.patch.object(cards, "_browser_photo", return_value=None):
        assert "storePhoto" not in cards.lookup(card)
        assert cards.lookup(card)["storePhoto"] == "https://cdn.example.com/products/m.png"
    cards._cache.clear()


def test_found_tells_a_hit_from_a_miss():
    assert cards.found({"kind": "product", "url": "u", "storePhoto": "p"})
    assert not cards.found({"kind": "product", "url": "u"})
    assert cards.found({"kind": "product", "name": "no link"})
    assert cards.found({"kind": "map", "lat": 1, "lng": 2})
    assert not cards.found({"kind": "map", "name": "x"})
    assert not cards.found({"kind": "music", "title": "t"})
    assert cards.found({"kind": "music", "title": "t", "artwork": "a"})


def test_a_sites_own_share_picture_is_not_the_items_photo():
    # One shop names one share picture on every page (28 Dec 2026).
    for bad in ("https://gear.test/static/img/og-image.png?v=1", "https://x.test/logo.png", "https://x.test/assets/social-share-1200x630.jpg", "https://x.test/default.jpg"):
        assert cards.is_site_picture(bad), bad
    for good in ("https://m.media-amazon.com/images/I/61abc.jpg", "https://x.test/products/logo-hoodie-black.jpg", "https://community.steamstatic.com/economy/image/i0CoZ81"):
        assert not cards.is_site_picture(good), good


def test_the_photo_page_is_used_when_the_shops_link_has_none():
    asked = []
    with mock.patch.object(cards, "_store_photo", return_value=None), mock.patch.dict(cards._browser_missed, clear=True), \
         mock.patch.object(cards, "_searched_photo", return_value=(None, None)), \
         mock.patch.object(cards, "_browser_photo", side_effect=lambda url, name: asked.append((url, name)) or ("https://cdn.test/slate" if "steam" in url else None)):
        card = {"kind": "product", "name": "Slate", "url": "https://shop.test/item/slate", "photo": "https://steam.test/listing/slate"}
        assert cards.product(card)["storePhoto"] == "https://cdn.test/slate"
        assert asked == [("https://shop.test/item/slate", "Slate"), ("https://steam.test/listing/slate", "Slate")]
        cards.product(card)
        assert len(asked) == 3, "a page without a photo is not opened again right away"


def test_finding_something_asks_for_its_photo():
    from groove_hub import abilities
    said = lambda text: any("Groove photos" in n for n in abilities.turn_notes("x-none", text, [], [], [], "")[0])  # noqa: E731
    assert said("Find me a cs2 skin around 10-15aed") and said("show me a good mug") and not said("turn off the lights") and not said("do I work tomorrow")


def _search(rows, name, url=""):
    import sys
    import types
    lib = types.ModuleType("ddgs")
    lib.DDGS = lambda **_: types.SimpleNamespace(images=lambda *_a, **_k: rows)
    with mock.patch.dict(sys.modules, {"ddgs": lib}):
        return cards._searched_photo(name, url)


def test_a_searched_photo_must_be_of_exactly_this_item():
    rows = [{"title": "Trail Jacket | Slate (Medium)", "image": "https://a.test/mw.jpg", "url": "https://a.test/x"},
            {"title": "Trail Jacket | Slate (Large) price", "image": "https://b.test/ft.jpg", "url": "https://b.test/x"},
            {"title": "Trail Jacket | Slate (Large) - Shop", "image": "https://cdn.test/shop.jpg", "url": "https://www.shop.test/item"}]
    assert _search(rows, "Trail Jacket | Slate (Large)", "https://shop.test/item/slate") == ("https://cdn.test/shop.jpg", "https://b.test/ft.jpg")
    assert _search(rows, "M4A4 | Tooth Fairy") == (None, None)
    case = [{"title": "Case for Sony WH-1000XM6", "image": "https://c.test/case.jpg", "url": "https://c.test"}]
    assert _search(case, "Sony WH-1000XM6") == (None, None)
    assert _search(case, "Case for Sony WH-1000XM6")[1] == "https://c.test/case.jpg"


def test_a_share_banner_comes_after_a_plain_picture():
    banner = {"title": "Slate rifle - Shop", "image": "https://cdn.test/slate-1200.png", "url": "https://shop.test/item", "width": 1200, "height": 630}
    plain = {"title": "Slate rifle", "image": "https://b.test/plain.png", "url": "https://b.test/x", "width": 800, "height": 600}
    assert _search([banner, plain], "Slate rifle", "https://shop.test/item") == (None, "https://b.test/plain.png")
    assert _search([banner], "Slate rifle", "https://shop.test/item")[0] == "https://cdn.test/slate-1200.png"
