"""The Buyer's approval cards (KHA-133, 20 Dec 2026): one at a time, in plain words.

* No "Allow in this chat" or "Always allow" for the Buyer, on any app build: the hub narrows the choices it relays
  (narrow_event), turns such an answer into "once" before Hermes sees it (narrow_choice), and drops any always-allow
  grant from the Buyer's config at start (drop_grants). The guard ignores Owner's allow rules and "allow" setting
  for the Buyer too (guard.decide).
The plain words on the Buyer's browser cards ("add … to the cart at meds.se (presses “Köp”)") are made in guard.py
(buyer_describe): the guard runs as a copied single file, so they live there.
"""
from __future__ import annotations

BUYER = "buyer"
ONE_AT_A_TIME = ["once", "deny"]
WIDE = ("session", "always")


def narrow_event(profile: str, event: dict) -> dict:
    """A Buyer approval request as the apps get it: Allow once or Deny only (old builds read `choices` too)."""
    if profile != BUYER or not isinstance(event, dict) or event.get("type") != "approval.request":
        return event
    payload = event.get("payload") if isinstance(event.get("payload"), dict) else None
    if payload is None:
        return event
    return {**event, "payload": {**payload, "choices": list(ONE_AT_A_TIME)}}


def narrow_choice(profile: str, choice: str) -> str:
    """An app's answer for the Buyer: a wider grant counts as this one time only."""
    return "once" if profile == BUYER and choice in WIDE else choice


def drop_grants(cfg: dict) -> bool:
    """Remove the Buyer's stored always-allow grants (Hermes' command_allowlist). True when something was removed."""
    if cfg.get("command_allowlist"):
        cfg["command_allowlist"] = []
        return True
    return False
