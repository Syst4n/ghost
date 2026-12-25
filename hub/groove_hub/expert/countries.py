"""Country codes and what delivery pages call those countries, to see whether a shop abroad delivers to the owner (KHA-134)."""
from __future__ import annotations

import re

NAMES = {
    "at": "Austria|Österreich", "au": "Australia", "be": "Belgium|Belgien|België|Belgique", "bg": "Bulgaria|Bulgarien", "ca": "Canada", "ch": "Switzerland|Schweiz|Suisse",
    "cy": "Cyprus|Zypern", "cz": "Czech Republic|Czechia|Tschechien|Česk[oá]", "de": "Germany|Deutschland|Allemagne|Vokietija", "dk": "Denmark|Dänemark|Danmark",
    "ee": "Estonia|Estland|Eesti|Estija", "es": "Spain|Spanien|España", "fi": "Finland|Finnland|Suomi", "fr": "France|Frankreich", "gr": "Greece|Griechenland",
    "hr": "Croatia|Kroatien|Hrvatska", "hu": "Hungary|Ungarn|Magyarország", "ie": "Ireland|Irland", "it": "Italy|Italien|Italia", "lt": "Lithuania|Litauen|Lietuv\\w+|Lituanie|Litwa|Leedu",
    "lu": "Luxembourg|Luxemburg", "lv": "Latvia|Lettland|Latvija", "mt": "Malta", "nl": "Netherlands|Niederlande|Nederland|Pays-Bas", "no": "Norway|Norwegen|Norge",
    "nz": "New Zealand", "pl": "Poland|Polen|Polska|Lenkija", "pt": "Portugal", "ro": "Romania|Rumänien|România", "se": "Sweden|Schweden|Sverige", "si": "Slovenia|Slowenien|Slovenija",
    "sk": "Slovakia|Slowakei|Slovensko", "uk": "United Kingdom|Great Britain|Großbritannien", "us": "United States|USA",
}
EVERYWHERE = re.compile(r"\b(?:all|every|other|innerhalb der|within the) (?:EU|European)\b|EU-weit|\bto (?:the )?(?:whole )?(?:EU|Europe)\b", re.I)


def named(text: str) -> str:
    """The code of the one country a text names most, "" when it names none."""
    counts = {code: len(re.findall(rf"\b(?:{names})\b", text)) for code, names in NAMES.items()}
    best = max(counts, key=counts.get)
    return best if counts[best] else ""


def delivers(text: str, code: str) -> bool:
    """A delivery page names this country, or the whole EU."""
    return bool(code in NAMES and re.search(rf"\b(?:{NAMES[code]})\b", text) or code not in ("", "us", "ca", "au", "nz", "uk", "ch", "no") and EVERYWHERE.search(text))
