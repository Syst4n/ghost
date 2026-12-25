"""KHA-133 step 4: the pay card, the money limits and the order history. What must hold:
  * the total and items on the card come from the page, never from the bot;
  * nothing is typed or pressed before the owner's Pay; Deny and Change press nothing;
  * the hub refuses over a limit, and when the form holds other details than the owner picked;
  * the bot's answer never holds the card, the address, the email or the phone (only the owner's apps get those).
Test values only; nothing reaches Bitwarden, a shop or the ECB."""
from __future__ import annotations

import asyncio
import json
import sys
import time
import types
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent))
sys.path.insert(0, str(ROOT))

from groove_hub import approvals, buyer, buyer_checkout as bc, buyer_pay  # noqa: E402
from test_buyer_kha133 import CARD, IDENTITY, leaks  # noqa: E402,F401
from test_buyer_kha133 import hub  # noqa: E402,F401  (the fixture)

PAGE_TEXT = """Checkout
Boxing hand wraps 4.5 m
€14.99
Delivery
€4.50
Subtotal €14.99
Total
€19.49
Place order"""


@pytest.fixture()
def pay(hub, monkeypatch, tmp_path):
    """A checkout page with a total of 19.49 EUR; records each step the hub takes on it."""
    steps: list[str] = []
    asked: list[dict] = []
    answers: list[dict] = [{"choice": "once"}]
    monkeypatch.setattr(buyer_pay, "ORDERS_FILE", tmp_path / "orders.json")
    monkeypatch.setattr(buyer_pay, "STATE", types.SimpleNamespace(data={}, set=lambda k, v: None))
    monkeypatch.setattr(buyer_pay, "_approved", {})
    page = {"text": PAGE_TEXT}
    fields = {"value": {"email": "match", "phone": "match", "address1": "match"}}

    async def read_page(ws, connect):
        steps.append("read")
        return {"title": "Shop", "url": hub.page["url"], "text": page["text"], **bc.summary(page["text"], "shop.example.test")}

    async def check_fields(ws, want, connect):
        steps.append("check")
        assert want.get("email") == IDENTITY["email"]  # compared inside the hub against the picked details
        return dict(fields["value"])

    async def screenshot(ws, connect, quality=55):
        steps.append("shot")
        return "data:image/jpeg;base64,AAAA"

    async def click_text(ws, text, connect):
        steps.append(f"click:{text}")
        return text

    async def asks_address(ws, connect):
        return page.get("address", True)

    async def wait_outcome(ws, connect, seconds=12):
        return page.get("outcome", "unclear")

    async def ask(profile, entry):
        steps.append("ask")
        asked.append(entry)
        return answers.pop(0)

    monkeypatch.setattr(bc, "read_page", read_page)
    monkeypatch.setattr(bc, "check_fields", check_fields)
    monkeypatch.setattr(bc, "screenshot", screenshot)
    monkeypatch.setattr(bc, "click_text", click_text)
    monkeypatch.setattr(bc, "asks_address", asks_address)
    monkeypatch.setattr(buyer_pay.buyer_view, "wait_outcome", wait_outcome)
    monkeypatch.setattr(buyer_pay, "ASK", ask)
    real_fill = buyer.buyer_fill.fill_page

    async def fill(ws, kind, values, connect):
        steps.append(f"type:{kind}")
        return await real_fill(ws, kind, values, connect)
    monkeypatch.setattr(buyer.buyer_fill, "fill_page", fill)
    asyncio.run(buyer.fill("delivery", identity="Delivery", bw=hub.make()))  # the owner's pick for this order
    steps.clear()
    return types.SimpleNamespace(steps=steps, asked=asked, answers=answers, page=page, fields=fields, hub=hub)


def go(p, button="Place order"):
    return asyncio.run(buyer_pay.pay(button, bw=p.hub.make()))


# --------------------------------------------------------------------------- reading the page

def test_summary_reads_the_grand_total_not_the_subtotal_or_delivery():
    out = bc.summary(PAGE_TEXT, "shop.example.test")
    assert out["total"] == 19.49 and out["currency"] == "EUR"
    assert any("hand wraps" in i for i in out["items"])


@pytest.mark.parametrize("text,host,total,cur", [
    ("Totalt att betala\n349,00 kr", "www.acme.com.se", 349.0, "SEK"),
    ("Order total: 1.234,56 €", "shop.de", 1234.56, "EUR"),
    ("Grand Total £1,234.50", "shop.co.uk", 1234.5, "GBP"),
    ("Iš viso 42,10 €", "pigu.lt", 42.1, "EUR"),
    ("Subtotal €10\nShipping €2", "shop.ie", None, ""),
])
def test_totals_in_shop_languages(text, host, total, cur):
    out = bc.summary(text, host)
    assert out["total"] == total and out["currency"] == cur


@pytest.mark.parametrize("key,want,value,ok", [
    ("phone", "+37120012345", "020012345", True),
    ("phone", "+37120012345", "+37120099999", False),
    ("email", "A@B.test", "a@b.test", True),
    ("country", "LV", "Latvia", False),
    ("country", "LV", "LV", True),
    ("postal_code", "LV-1010", "1010", False),
])
def test_form_values_compared_loosely_but_not_wrongly(key, want, value, ok):
    assert bc.same(key, want, value) is ok


def test_same_shop_across_subdomains():
    assert buyer_pay.same_shop("checkout.shop.com", "www.shop.com")
    assert buyer_pay.same_shop("pay.shop.co.uk", "shop.co.uk")
    assert not buyer_pay.same_shop("shop.com", "othershop.com")


# --------------------------------------------------------------------------- the pay card

def test_card_typed_and_button_pressed_only_after_pay(pay):
    out = go(pay)
    assert pay.steps.index("ask") < pay.steps.index("type:card") < pay.steps.index("click:Place order")
    assert out["ok"] and not leaks(out)
    entry = pay.asked[0]["checkout"]
    assert entry["total"].startswith("19.49") and entry["site"] == "shop.example.test"
    assert entry["email"] == IDENTITY["email"] and IDENTITY["address1"] in entry["address"]  # full, for the owner
    assert CARD["number"] not in json.dumps(pay.asked[0]) and CARD["code"] not in json.dumps(pay.asked[0])
    assert entry["shot"].startswith("data:image/jpeg")
    order = buyer_pay.orders()[0]
    assert order["total"] == 19.49 and order["site"] == "shop.example.test" and not leaks(order)


def test_bot_total_is_never_used(pay):
    """buyer_pay takes only the button text: the total always comes from the page."""
    pay.page["text"] = PAGE_TEXT.replace("€19.49", "€44.00")
    go(pay)
    assert pay.asked[0]["checkout"]["total"].startswith("44.00")


@pytest.mark.parametrize("answer", [{"choice": "deny"}, {"choice": "change", "identity": "Delivery", "contact": "Delivery"}])
def test_deny_and_change_press_nothing(pay, answer):
    pay.answers[:] = [answer]
    out = go(pay)
    assert not out["ok"] and not any(s.startswith(("type:", "click:")) for s in pay.steps)
    assert not buyer_pay.orders()
    if answer["choice"] == "change":
        assert out["owner"] == "change" and out["identity"] == "Delivery"


def test_over_the_purchase_limit_never_asks(pay):
    pay.page["text"] = PAGE_TEXT.replace("€19.49", "€80.00")
    out = go(pay)
    assert not out["ok"] and "per-purchase limit" in out["error"]
    assert "ask" not in pay.steps


def test_over_the_month_limit(pay):
    buyer_pay._add_order({"id": "x", "ts": time.time(), "eur": 140.0, "status": "pressed"})
    out = go(pay)
    assert not out["ok"] and "monthly limit" in out["error"] and "ask" not in pay.steps


def test_other_details_in_the_form_block_paying(pay):
    pay.fields["value"] = {"email": "match", "address1": "different"}
    out = go(pay)
    assert not out["ok"] and "address1" in out["error"] and "ask" not in pay.steps
    assert not leaks(out)


def test_no_total_on_the_page_refuses(pay):
    pay.page["text"] = "Checkout\nPlace order"
    with pytest.raises(buyer.bs.BuyerError, match="total"):
        go(pay)


def test_delivery_must_be_picked_first(pay):
    buyer.STATE_FILE.write_text("{}")
    with pytest.raises(buyer.bs.BuyerError, match="buyer_fill_delivery"):
        go(pay)


def test_no_address_on_the_page_needs_no_delivery_details(pay):
    buyer.STATE_FILE.write_text("{}")
    pay.page["address"] = False
    assert go(pay)["ok"] and pay.steps.count("ask") == 1


def test_a_page_that_says_paid_is_never_paid_again(pay):
    pay.page["text"] = "Thank you for your order\nTotal\n€19.49"
    with pytest.raises(buyer.bs.BuyerError, match="already paid"):
        go(pay)
    assert "ask" not in pay.steps


def test_a_finished_payment_uses_up_the_ok(pay):
    pay.page["outcome"] = "paid"
    pay.answers[:] = [{"choice": "once"}, {"choice": "deny"}]
    assert go(pay)["outcome"] == "paid" and buyer_pay.orders()[-1]["status"] == "paid"
    go(pay)
    assert pay.steps.count("ask") == 2  # the same total again still asks


def test_a_declined_card_does_not_count(pay):
    pay.page["outcome"] = "declined"
    assert not go(pay)["ok"] and buyer_pay.month_spent() == 0


def takeover_round(pay, monkeypatch, after_url, after_text):
    monkeypatch.setitem(pay.hub.page, "url", "https://shop.example.test/checkout")
    asyncio.run(buyer_pay.before_takeover())
    pay.hub.page["url"], pay.page["text"] = after_url, after_text
    return asyncio.run(buyer_pay.after_takeover())


def test_paid_by_the_owner_in_takeover_is_noticed_and_counted(pay, monkeypatch):
    said = takeover_round(pay, monkeypatch, "https://shop.example.test/done", "Payment successful")
    assert said == "paid" and buyer_pay.orders()[-1]["status"] == "paid by you" and buyer_pay.month_spent() == 19.49


def test_leaving_the_payment_page_in_takeover_warns_on_the_card(pay, monkeypatch):
    assert takeover_round(pay, monkeypatch, "https://shop.example.test/account", "Balance") == "maybe"
    pay.page["text"] = PAGE_TEXT
    pay.answers[:] = [{"choice": "deny"}]
    go(pay)
    assert "already in take-over" in pay.asked[0]["checkout"]["site"]
    assert asyncio.run(buyer_pay.note_paid())["ok"] and buyer_pay.month_spent() == 19.49
    assert not asyncio.run(buyer_pay.note_paid())["ok"]  # once only


def test_still_on_the_payment_page_is_not_paid(pay, monkeypatch):
    assert takeover_round(pay, monkeypatch, "https://shop.example.test/checkout", PAGE_TEXT) == ""


def test_one_ok_covers_the_next_step_of_the_same_checkout(pay):
    pay.answers[:] = [{"choice": "once"}]
    go(pay, "Continue to review")
    go(pay, "Place order")  # same shop, same total: no second card
    assert pay.steps.count("ask") == 1
    pay.page["text"] = PAGE_TEXT.replace("€19.49", "€21.00")
    pay.answers[:] = [{"choice": "deny"}]
    go(pay)
    assert pay.steps.count("ask") == 2  # the total changed: asked again


def test_foreign_currency_needs_a_rate(pay, monkeypatch):
    pay.page["text"] = "Totalt\n200,00 SEK"
    monkeypatch.setattr(buyer_pay, "_rates", {"at": time.time(), "rates": {"SEK": 10.0}})
    go(pay)
    assert "≈ 20.00 €" in pay.asked[0]["checkout"]["total"]
    monkeypatch.setattr(buyer_pay, "_rates", {"at": 0.0, "rates": {}})
    monkeypatch.setattr(buyer_pay, "_fetch_rates", lambda: (_ for _ in ()).throw(OSError("offline")))
    monkeypatch.setattr(buyer_pay, "_approved", {})
    with pytest.raises(buyer.bs.BuyerError, match="euros"):
        asyncio.run(buyer_pay.pay("Place order", bw=pay.hub.make()))


# --------------------------------------------------------------------------- clicks, limits, the approval round trip

def test_click_refuses_pay_buttons(hub):
    for text in ("Place order", "Pay now", "Köp", "Betala", "Complete purchase"):
        out = asyncio.run(buyer_pay.click(text))
        assert not out["ok"] and "buyer_pay" in out["error"]


def test_limits_saved_and_checked(monkeypatch):
    saved = {}
    monkeypatch.setattr(buyer_pay, "STATE", types.SimpleNamespace(data=saved, set=lambda k, v: saved.__setitem__(k, v)))
    assert buyer_pay.limits() == {"perPurchase": 50.0, "perMonth": 150.0}
    buyer_pay.set_limits({"perPurchase": "30"})
    assert buyer_pay.limits()["perPurchase"] == 30.0
    with pytest.raises(ValueError):
        buyer_pay.set_limits({"perMonth": "lots"})
    with pytest.raises(ValueError):
        buyer_pay.set_limits({"perMonth": -1})


def test_hub_ask_round_trip_with_change():
    sent: list[dict] = []

    async def scenario():
        hubish = types.SimpleNamespace(send=lambda m: _note(sent, m))
        a = approvals.Approvals(hubish, lambda p: None, _quiet, lambda *x, **k: None)
        task = asyncio.create_task(a.ask("buyer", {"action": "pay 19.49 EUR at shop", "kind": "buy",
                                                    "checkout": {"site": "shop", "total": "19.49 EUR"}}))
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        (entry,) = a.listing()
        assert entry["checkout"]["total"] == "19.49 EUR"
        with pytest.raises(ValueError):
            await a.answer(entry["id"], "always")
        await a.answer(entry["id"], "change", {"identity": "work address", "contact": "x", "card": "nope"})
        return await task, a
    answer, a = asyncio.run(scenario())
    assert answer == {"choice": "change", "identity": "work address", "contact": "x"}
    assert not a.listing() and any(m["type"] == "approval-done" for m in sent)


def test_hermes_cards_still_refuse_change():
    async def scenario():
        a = approvals.Approvals(types.SimpleNamespace(send=_quiet1), lambda p: None, _quiet, lambda *x, **k: None)
        a.pending["h"] = {"id": "h", "profile": "chef", "requestId": "1", "action": "x", "tool": "t", "ts": time.time()}
        with pytest.raises(ValueError):
            await a.answer("h", "change")
    asyncio.run(scenario())


async def _note(sent, m):
    sent.append(m)


async def _quiet(*_):
    return None


async def _quiet1(_):
    return None


# --------------------------------------------------------------------------- the page reader, in a real Chrome

from test_buyer_kha133 import CHROME, FORM, _free_port  # noqa: E402

CHECKOUT = FORM.replace("<!doctype html>", "<!doctype html><meta charset=\"utf-8\">").replace("</form>", "</form><h2>Your order</h2><p>Boxing hand wraps</p><p>€14.99</p><p>Delivery €4.50</p>"
                        "<p>Total</p><p>€19.49</p><button onclick=\"document.title='pressed'\">Place order</button>")


@pytest.mark.skipif(not CHROME, reason="needs Chrome on this machine")
def test_reader_checker_and_click_on_a_real_page():
    import base64
    import subprocess
    import tempfile
    from groove_hub import buyer_fill, buyer_secrets as bs, takeover
    port = _free_port()
    with tempfile.TemporaryDirectory() as profile:
        url = "data:text/html;base64," + base64.b64encode(CHECKOUT.encode()).decode()
        chrome = subprocess.Popen([CHROME, "--headless=new", f"--remote-debugging-port={port}", f"--user-data-dir={profile}",
                                   "--no-first-run", "--no-default-browser-check", url],
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            ws = ""
            for _ in range(60):
                try:
                    ws = next(p["ws"] for p in takeover.pages(port) if p["ws"])
                    break
                except Exception:  # noqa: BLE001 - Chrome still starting
                    time.sleep(0.25)
            assert ws, "Chrome did not start"
            values = bs.identity_values({"identity": IDENTITY})
            asyncio.run(buyer_fill.fill_page(ws, "delivery", values, takeover._connect))
            seen = asyncio.run(bc.read_page(ws, takeover._connect))
            assert seen["total"] == 19.49 and seen["currency"] == "EUR", seen
            assert IDENTITY["email"] not in json.dumps(seen)  # typed values are not page text
            checked = asyncio.run(bc.check_fields(ws, values, takeover._connect))
            assert checked and all(v == "match" for v in checked.values()), checked
            other = {**values, "city": "Elsewhere"}
            assert asyncio.run(bc.check_fields(ws, other, takeover._connect))["city"] == "different"
            assert asyncio.run(bc.screenshot(ws, takeover._connect)).startswith("data:image/jpeg;base64,")
            assert asyncio.run(bc.click_text(ws, "Nope", takeover._connect)) == ""
            assert asyncio.run(bc.click_text(ws, "Place order", takeover._connect)) == "Place order"
            time.sleep(0.3)
            assert asyncio.run(bc.read_page(ws, takeover._connect))["title"] == "pressed"
        finally:
            chrome.terminate()
            chrome.wait(10)


def test_no_bot_command_reads_or_answers_the_cards(monkeypatch):
    from groove_hub import guard
    monkeypatch.setattr(guard, "audit", lambda *a, **k: None)
    for cmd in ("curl -s http://127.0.0.1:7430/api/approvals", "curl -d '{\"choice\":\"once\"}' localhost:7430/api/approvals/answer"):
        assert guard.decide("buyer", "terminal", {"command": cmd})["action"] == "block"
        assert guard.decide("chef", "terminal", {"command": cmd})["action"] == "block"
