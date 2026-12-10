"""A workflow without its own lead reports to Owner's main bot, not the main Hermes profile (9 Dec 2026)."""
from groove_hub.workflows import lead_of


def test_lead_falls_to_the_home_bot():
    assert lead_of({"lead": "default"}, home="coordinator") == "coordinator"
    assert lead_of({}, home="coordinator") == "coordinator"
    assert lead_of({"lead": "ghost"}, home="coordinator") == "ghost"
    assert lead_of({"lead": "default"}, home="") == "default"
    assert lead_of({"lead": "default"}, home="../x") == "default"
