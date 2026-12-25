"""KHA-156: a new bot's card uses the owner's own money. All owners here are made up."""
from __future__ import annotations

import pytest

from groove_hub import here, owner_money as om


def computer(monkeypatch, region="", zone=""):
    monkeypatch.setattr(om, "region", lambda: region)
    monkeypatch.setattr(here, "zone", lambda: "")
    monkeypatch.setattr(here, "country", lambda _z: zone)


@pytest.mark.parametrize("facts,want", [
    (["Lives in Porto, Portugal."], "euros"),
    (["When in Norway, stays in Bergen, Norway.", "Lives in Porto, Portugal. Works late."], "euros"),
    (["Lives in Leeds, England"], "British pounds"),
    (["Lives in Oslo, Norway", "Pays in euros"], "euros"),
    (["Lives in Oslo, Norway", "The laptop was 900 USD"], "Norwegian kroner"),
])
def test_the_owners_facts_come_before_the_computer(monkeypatch, facts, want):
    computer(monkeypatch, "US", "Japan")
    assert om.known(facts).currency == want


@pytest.mark.parametrize("region,zone,want", [
    ("SE", "Sweden", ("Swedish kronor", "British")), ("US", "", ("US dollars", "American")), ("", "Spain", ("euros", "British")),
    ("DE", "France", ("euros", "British")), ("US", "Spain", ("", "")), ("", "", ("", "")), ("XX", "", ("", "British")),
])
def test_the_computer_counts_when_its_signs_agree(monkeypatch, region, zone, want):
    computer(monkeypatch, region, zone)
    assert om.known(["Likes tea"]) == want


@pytest.mark.parametrize("text,currency,want", [
    ("Log $48 for fuel", "euros", "Log 48 euros for fuel"), ("Log $1,250.50 today", "euros", "Log 1,250.50 euros today"),
    ("spent 9 dollars.", "", "spent 9."), ("Log $48 for gas", "US dollars", "Log $48 for gas"), ("20€ parking", "euros", "20€ parking"),
    ("20 euros parking", "Swedish kronor", "20 kronor parking"), ("lost 10 pounds of weight", "euros", "lost 10 pounds of weight"), ("US$5 toll", "", "5 toll"),
])
def test_amounts_change_to_the_owners_money(text, currency, want):
    assert om.in_own_money(text, currency) == want


def test_a_currency_the_owner_names_counts():
    assert om.names_one("track my costs in dollars") and not om.names_one("track my car costs", "[]")


@pytest.mark.parametrize("said,want", [("en_SE", "SE"), ("en_US@rg=ptzzzz", "PT"), ("", "")])
def test_the_macs_region(monkeypatch, said, want):
    monkeypatch.setattr(om.sys, "platform", "darwin")
    monkeypatch.setattr(om, "_run", lambda *_a: said)
    assert om.region() == want
