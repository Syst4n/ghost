"""KHA-133, 20 Dec 2026: the Buyer's approval cards. Only Allow once / Deny on every app build, no stored
always-allow, plain words above the code, and buyer_click never presses a button that may pay."""
from __future__ import annotations

import asyncio
import json
import sys
import types
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent))
sys.path.insert(0, str(ROOT))

from groove_hub import buyer_asks, buyer_checkout as bc, buyer_pay, guard  # noqa: E402
from test_buyer_kha133 import hub  # noqa: E402,F401  (the fixture)

MEDS_CODE = """# Add the approved bar and verify the cart count
new_tab('https://www.meds.se/renee-voltaire-chokladkaka-kokosmjolk-eko-80-g')
wait_for_load()
print(js("(() => {let b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Köp'); if(!b)return 'no buy button'; b.click(); return 'clicked buy';})()"))"""


def test_buyer_approvals_offer_once_or_deny_only():
    event = {"type": "approval.request", "payload": {"prompt_id": "p1", "choices": ["once", "session", "always", "deny"]}}
    assert buyer_asks.narrow_event("buyer", event)["payload"]["choices"] == ["once", "deny"]
    no_choices = {"type": "approval.request", "payload": {"prompt_id": "p2"}}  # old apps then offered "always"
    assert buyer_asks.narrow_event("buyer", no_choices)["payload"]["choices"] == ["once", "deny"]
    assert buyer_asks.narrow_event("chef", event) is event  # other bots unchanged
    assert buyer_asks.narrow_event("buyer", {"type": "message.delta"}) == {"type": "message.delta"}


@pytest.mark.parametrize("choice,want", [("always", "once"), ("session", "once"), ("once", "once"), ("deny", "deny")])
def test_a_wide_answer_counts_once_for_the_buyer(choice, want):
    assert buyer_asks.narrow_choice("buyer", choice) == want
    assert buyer_asks.narrow_choice("chef", choice) == choice


def test_stored_always_allow_dropped():
    cfg = {"command_allowlist": ["plugin_rule:browser_x"], "model": "m"}
    assert buyer_asks.drop_grants(cfg) and cfg == {"command_allowlist": [], "model": "m"}
    assert not buyer_asks.drop_grants({"model": "m"})


def test_meds_card_says_what_happens_in_plain_words():
    summary, step = guard.buyer_describe(MEDS_CODE, [])
    assert summary == "add “renee voltaire chokladkaka kokosmjolk eko 80 g” to the cart at meds.se (presses “Köp”)"
    assert "puts it in the cart" in step and "pay card" in step
    titled, _ = guard.buyer_describe(MEDS_CODE, [("https://www.meds.se/renee-voltaire-chokladkaka-kokosmjolk-eko-80-g",
                                                    "Renée Voltaire Chokladkaka Kokosmjölk Eko 80 g | MEDS")])
    assert "Renée Voltaire" in titled


def test_pay_like_buttons_never_called_cart():
    summary, step = guard.buyer_describe("click innerText.trim()==='Köp' https://www.meds.se/kassa", [])
    assert "cart" not in summary and "Deny" in step
    summary, step = guard.buyer_describe("""{"element": "Place order", "url": "https://shop.test/checkout"}""", [])
    assert summary.startswith("press “Place order”") and "pay card" in step


@pytest.fixture()
def quiet(monkeypatch, tmp_path):
    monkeypatch.setattr(guard, "audit", lambda *a, **k: None)
    monkeypatch.setattr(guard, "owner_ask", lambda *a, **k: "")
    monkeypatch.setattr(guard, "BUYER_STATE", tmp_path / "state.json")
    monkeypatch.setattr(guard, "buyer_tabs", lambda port_of=None: [])
    return monkeypatch


def test_the_meds_card_through_the_guard(quiet):
    out = guard.decide("buyer", "browser_code", {"code": MEDS_CODE})
    assert out and out["action"] == "approve", out
    first, *rest = out["message"].split("\n")
    assert "add “renee voltaire" in first and "cart at meds.se" in first
    assert any(line.startswith("Step:") and "puts it in the cart" in line for line in rest)


def test_buyer_ignores_allow_settings_and_rules(quiet):
    quiet.setattr(guard, "abilities", lambda profile, state=None: {"actions": "allow", "editBots": "ask"})
    quiet.setattr(guard, "approval_rules", lambda state=None: {"ask": [], "allow": ["meds"]})
    assert guard.decide("buyer", "browser_code", {"code": MEDS_CODE})["action"] == "approve"
    assert guard.decide("chef", "browser_code", {"code": MEDS_CODE}) is None  # Owner's setting still holds for others


@pytest.mark.parametrize("label,url,ok", [
    ("Köp", "https://www.meds.se/renee-voltaire-chokladkaka", True),
    ("Add to cart", "https://shop.test/p/123", True),
    ("Köp", "https://www.meds.se/kassa", False),
    ("Buy", "https://shop.test/checkout/review", False),
    ("Place order", "https://shop.test/p/123", False),
    ("Buy now", "https://www.amazon.se/dp/X", False),
    ("Betala", "https://shop.test/p/1", False),
    ("Continue", "https://shop.test/checkout", True),
])
def test_buyer_click_never_presses_what_may_pay(label, url, ok):
    assert buyer_pay.may_click(label, url) is ok


def test_click_checks_the_real_label_before_pressing(hub, monkeypatch):
    hub.page["url"] = "https://www.meds.se/renee-voltaire"
    pressed = []

    async def click_text(ws, text, connect, allow=None):
        label = "Köp nu och betala"  # the page's real button says more than the bot typed
        if allow and not allow(label):
            return ""
        pressed.append(label)
        return label
    monkeypatch.setattr(bc, "click_text", click_text)
    out = asyncio.run(buyer_pay.click("Köp"))
    assert not out["ok"] and not pressed
