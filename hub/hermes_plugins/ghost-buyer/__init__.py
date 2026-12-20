"""The Buyer bot's fill tools (KHA-133). Installed only in the Buyer bot's Hermes home, with hub.json beside it
(the hub's address, its token, the Buyer-only token and the profile). Each tool asks the hub to type saved values
from Bitwarden into the open shop page in the Buyer's own browser. The answer says which fields were filled; it
never holds a password, card number, code or contact detail, and this file passes on only what the hub returns
after dropping anything that is not a known, value-free key."""
from __future__ import annotations

import json
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
TIMEOUT = 150  # sign-in to Bitwarden, unlock, fetch and type
PAY_TIMEOUT = 17 * 60  # buyer_pay waits for the owner's answer on the pay card (15 minutes) and then types
# The only keys a tool result may carry. Field results are the words filled / failed / not on page.
SAFE_KEYS = ("ok", "kind", "site", "fields", "identity", "contact", "identities", "note", "next", "error", "saved_to_bitwarden",
             "ready", "bw_installed", "keychain", "browser_open", "profile", "owner")
STATUS_WORDS = ("filled", "failed", "not on page")


def _hub() -> dict:
    return json.loads((HERE / "hub.json").read_text(encoding="utf-8"))


def clean(data: Any) -> dict:
    """Keep only value-free keys; field results must be one of STATUS_WORDS."""
    if not isinstance(data, dict):
        return {"ok": False, "error": "The hub's answer was not readable."}
    out = {k: data[k] for k in SAFE_KEYS if k in data}
    if isinstance(out.get("fields"), dict):
        out["fields"] = {str(k)[:40]: (v if v in STATUS_WORDS else "failed") for k, v in out["fields"].items()}
    if isinstance(out.get("keychain"), dict):
        out["keychain"] = {str(k)[:40]: bool(v) for k, v in out["keychain"].items()}
    if isinstance(out.get("identities"), list):
        out["identities"] = [str(n)[:40] for n in out["identities"][:20]]
    for key in ("error", "note", "next", "site", "identity", "contact", "kind", "profile", "owner"):
        if key in out:
            out[key] = str(out[key])[:400]
    return out


def _call(action: str, args: dict | None = None) -> str:
    hub = _hub()
    body = {"action": action, "profile": hub.get("profile"), **{k: v for k, v in (args or {}).items() if k in ("url", "identity", "contact", "button")}}
    req = urllib.request.Request(str(hub["url"]).rstrip("/") + "/api/buyer/fill", data=json.dumps(body).encode(),
                                 headers={"x-groove-token": hub["token"], "x-buyer-token": hub["buyer_token"],
                                          "Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=PAY_TIMEOUT if action == "pay" else TIMEOUT) as resp:
            return json.dumps(clean(json.loads(resp.read().decode("utf-8") or "{}")))
    except urllib.error.HTTPError as exc:
        try:
            reason = json.loads(exc.read().decode("utf-8")).get("error")
        except ValueError:
            reason = None
        return json.dumps(clean({"ok": False, "error": reason or f"The hub said {exc.code}."}))
    except (OSError, ValueError) as exc:
        return json.dumps(clean({"ok": False, "error": f"The hub could not be reached ({type(exc).__name__})."}))


def buyer_status(args: dict | None = None, **_: Any) -> str:
    return _call("status")


def buyer_identities(args: dict | None = None, **_: Any) -> str:
    return _call("identities")


def buyer_fill_login(args: dict | None = None, **_: Any) -> str:
    return _call("login", args)


def buyer_fill_delivery(args: dict | None = None, **_: Any) -> str:
    return _call("delivery", args)


def buyer_pay(args: dict | None = None, **_: Any) -> str:
    return _call("pay", args)


def buyer_click(args: dict | None = None, **_: Any) -> str:
    return _call("click", args)


def buyer_new_account(args: dict | None = None, **_: Any) -> str:
    return _call("new_account", args)


def _available() -> bool:
    try:
        return bool(_hub().get("buyer_token"))
    except (OSError, ValueError):
        return False


_URL = {"url": {"type": "string", "description": "The shop page's address, so the right tab is used (optional)."}}
_ID = {"identity": {"type": "string", "description": "The saved delivery details the owner chose for THIS order "
                                                     "(a name from buyer_identities). Required: ask him every time."},
       "contact": {"type": "string", "description": "Saved details whose email and phone to use, when the owner wants "
                                                    "a different contact from the address. Leave out for the same."}}
TOOLS = {
    "buyer_status": (buyer_status, "Whether the fill tool is set up (Bitwarden access on this Mac, your browser open).", {}),
    "buyer_identities": (buyer_identities, "The names of the owner's saved delivery details (addresses and contact). "
                         "Before every delivery fill, show him these names and ask which to use.", {}),
    "buyer_fill_login": (buyer_fill_login,
                         "Sign-in page open: types the login saved in Bitwarden for this exact site into the page. "
                         "You never see it. Then press the sign-in button. If no login is saved, ask the owner: guest "
                         "checkout, or a new account (buyer_new_account).", _URL),
    "buyer_fill_delivery": (buyer_fill_delivery,
                            "Checkout address form open: types the owner's delivery details (email, phone, name, "
                            "address) from Bitwarden: the ones the owner chose for this order. Prefer guest checkout at a new shop.",
                            {**_URL, **_ID}),
    "buyer_pay": (buyer_pay,
                  "The last step of a checkout, once delivery details are in and the order summary with the total is on "
                  "screen. The hub (not you) reads the total and items from the page, checks the money limits and "
                  "that the form holds the details the owner picked, and shows him a pay card with a picture of the "
                  "page. Only after his Pay does it type the Ghost Bot card and press the button. Waits up to 15 "
                  "minutes for him. If he taps Change, fill delivery again with the names it returns, then call this again.",
                  {**_URL, "button": {"type": "string", "description": "The exact text of the shop's pay / place-order "
                                                                         "button, e.g. \"Place order\"."}}),
    "buyer_click": (buyer_click,
                    "Press a button on the checkout page by its text (Continue, a delivery option, Apply). Buttons that "
                    "pay or place the order are refused: use buyer_pay for those.",
                    {**_URL, "button": {"type": "string", "description": "The button's exact text."}}),
    "buyer_new_account": (buyer_new_account,
                          "Sign-up form open at a shop with no saved login, and the owner chose a new account: "
                          "Bitwarden makes a strong password and saves the login, then it is typed with the delivery "
                          "email. The owner is asked first.", {**_URL, **_ID}),
}


def register(ctx) -> None:
    for name, (handler, description, properties) in TOOLS.items():
        params: dict[str, Any] = {"type": "object", "properties": properties}
        ctx.register_tool(name=name, toolset="ghost_buyer", handler=handler, description=description,
                          schema={"name": name, "description": description, "parameters": params},
                          emoji="\U0001f6d2", check_fn=_available)
