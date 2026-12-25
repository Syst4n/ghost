"""The money and the kind of English a new bot's card is written in (KHA-156). The first real card said "$48 for gas" to an owner
who pays in euros. Known, in this order: a currency in the owner's own facts, the country they live in, the country this
computer is set to. When those say nothing, or the computer's own signs disagree, the amounts get no currency at all."""
from __future__ import annotations

import os
import re
import subprocess
import sys
from collections.abc import Iterable
from typing import NamedTuple

from . import here

# currency: the countries that pay with it, as ISO code and English name
_PAYS = {
    "euros": "AT Austria|BE Belgium|BG Bulgaria|HR Croatia|CY Cyprus|EE Estonia|FI Finland|FR France|DE Germany|GR Greece|IE Ireland|IT Italy|"
             "LV Latvia|LT Lithuania|LU Luxembourg|MT Malta|NL Netherlands|PT Portugal|SK Slovakia|SI Slovenia|ES Spain",
    "US dollars": "US United States|US USA|PR Puerto Rico|EC Ecuador", "Canadian dollars": "CA Canada",
    "Australian dollars": "AU Australia", "New Zealand dollars": "NZ New Zealand", "British pounds": "GB United Kingdom|GB UK|GB England|GB Scotland|GB Wales|GB Britain (UK)|GB Great Britain",
    "Swedish kronor": "SE Sweden", "Norwegian kroner": "NO Norway", "Danish kroner": "DK Denmark", "Icelandic kronur": "IS Iceland",
    "Swiss francs": "CH Switzerland|LI Liechtenstein", "Polish zloty": "PL Poland", "Czech koruna": "CZ Czech Republic|CZ Czechia", "Hungarian forints": "HU Hungary",
    "Romanian lei": "RO Romania", "Turkish lira": "TR Turkey|TR Türkiye", "UAE dirhams": "AE United Arab Emirates|AE UAE", "Saudi riyals": "SA Saudi Arabia",
    "Moroccan dirhams": "MA Morocco", "Indian rupees": "IN India", "Japanese yen": "JP Japan", "South African rand": "ZA South Africa", "Brazilian reais": "BR Brazil",
}
_ROWS = [(row[:2], row[3:], money) for money, rows in _PAYS.items() for row in rows.split("|")]
_BY_CODE = {code: money for code, _, money in _ROWS}
_CODE_OF = {name.casefold(): code for code, name, _ in _ROWS}
AMERICAN = {"US", "CA", "PR"}

LIVES = re.compile(r"\b(?:lives?|living|based|home(?:town)?|resident|bor)\b", re.I)
AWAY = re.compile(r"\b(?:when|while|stays?|staying|visit\w*|travel\w*|trips?|used to)\b", re.I)
PRICES = re.compile(r"\b(?:pays?|paid|currency|prices?)\b", re.I)
SAID = (("euros", re.compile(r"€|\beuros?\b|\bEUR\b", re.I)), ("Swedish kronor", re.compile(r"\bSEK\b|\bswedish kron", re.I)),
        ("Norwegian kroner", re.compile(r"\bNOK\b|\bnorwegian kron", re.I)), ("Danish kroner", re.compile(r"\bDKK\b|\bdanish kron", re.I)),
        ("British pounds", re.compile(r"£|\bGBP\b|\bbritish pounds?\b", re.I)), ("US dollars", re.compile(r"\bUSD\b|\bUS dollars?\b", re.I)),
        ("Swiss francs", re.compile(r"\bCHF\b|\bswiss francs?\b", re.I)), ("Polish zloty", re.compile(r"\bPLN\b|\bzloty", re.I)),
        ("UAE dirhams", re.compile(r"\bAED\b", re.I)))
NUMBER = r"\d[\d.,]*\d|\d"
SIGNS = {"$": "dollars", "€": "euros", "£": "pounds"}
AMOUNT = re.compile(rf"(?:US)?(?P<sign>[$€£])\s?(?P<a>{NUMBER})|(?P<b>{NUMBER})\s?(?:(?P<after>[$€£])|(?P<word>dollars?|bucks|USD|euros?|EUR|GBP)\b)", re.I)
WORDS = {"dollar": "dollars", "dollars": "dollars", "bucks": "dollars", "usd": "dollars", "euro": "euros", "euros": "euros", "eur": "euros", "gbp": "pounds"}
NAMED = re.compile(r"[$€£]|\b(?:dollars?|bucks|euros?|kron(?:or|er|a|e)|USD|EUR|GBP|SEK|NOK|DKK|CHF|PLN|AED)\b", re.I)


class Money(NamedTuple):
    currency: str = ""  # "euros", "" when not known
    english: str = ""   # "British" or "American", "" when not known


def _run(*args: str) -> str:
    try:
        return subprocess.run(args, capture_output=True, text=True, timeout=5, check=False).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def region() -> str:
    """The country this computer is set to ("SE"), "" when it does not say."""
    if sys.platform == "darwin":
        said = _run("defaults", "read", "-g", "AppleLocale")  # "en_SE", or "en_US@rg=sezzzz" with a region of its own
        own = re.search(r"\brg=([a-z]{2})", said)
        return own[1].upper() if own else (re.search(r"_([A-Z]{2})\b", said) or ["", ""])[1]
    if os.name == "nt":
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Control Panel\International\Geo") as key:
                return str(winreg.QueryValueEx(key, "Name")[0]).upper()
        except OSError:
            return ""
    said = next((v for k in ("LC_ALL", "LC_MONETARY", "LANG") if (v := os.environ.get(k))), "")
    return (re.search(r"_([A-Z]{2})\b", said) or ["", ""])[1]


def _countries(fact: str) -> list[str]:
    text = fact.casefold()
    return [code for name, code in _CODE_OF.items() if re.search(rf"(?<!\w){re.escape(name)}(?!\w)", text)]


def _home(facts: list[str]) -> str:
    """The country the owner says they live in. A second place ("when in Spain, stays in ...") is not home."""
    for fact in (part for f in facts for part in re.split(r"[.;\n]", f)):
        found = set(_countries(fact)) if LIVES.search(fact) and not AWAY.search(fact) else set()
        if len(found) == 1:
            return found.pop()
    return ""


def _computer() -> str:
    """The country the computer is set to, when its region and its clock don't point at different money."""
    places = [c for c in (region(), _CODE_OF.get(here.country(here.zone()).casefold(), "")) if c]
    return places[0] if len({_BY_CODE.get(c, c) for c in places}) == 1 else ""


def known(facts: Iterable[str]) -> Money:
    facts = [str(f) for f in facts]
    home = _home(facts) or _computer()
    said = {money for fact in facts if PRICES.search(fact) for money, words in SAID if words.search(fact)}
    currency = said.pop() if len(said) == 1 else _BY_CODE.get(home, "")
    return Money(currency, ("American" if home in AMERICAN else "British") if home else "")


def in_own_money(text: str, currency: str) -> str:
    """"$48" becomes "48 euros", or a plain "48" when the currency is not known. An amount in the owner's own money stays as it is."""
    own = currency.split()[-1] if currency else ""

    def swap(m: re.Match) -> str:
        unit = SIGNS.get(m["sign"] or m["after"] or "") or WORDS[m["word"].lower()]
        number = m["a"] or m["b"]
        return m[0] if unit == own else f"{number} {own}".strip()
    return AMOUNT.sub(swap, text)


def names_one(*texts: str) -> bool:
    """Did the owner name a currency themselves? Then theirs counts."""
    return any(NAMED.search(str(t)) for t in texts)
