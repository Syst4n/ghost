"""Saving contact info: countries without postcodes (the UAE), and a plain reason when something is missing. No Hermes needed."""
import re
import sys
from pathlib import Path
from types import ModuleType

import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
try:
    import hermes_cli  # noqa: F401 - on the PC the real one is there
except ImportError:
    fake = ModuleType("groove_hub.hermes")
    fake.link = None
    sys.modules.setdefault("groove_hub.hermes", fake)

from groove_hub import vault  # noqa: E402


def contact(**fields):
    return vault.build({"kind": "contact", "secret": {"address_line1": "1 Test Street", "city": "Testville", **fields}})[1]["secret"]


@pytest.mark.parametrize("country", ["AE", "UAE", "United Arab Emirates", "the united arab emirates", "Qatar", "Hong Kong"])
def test_a_country_without_postcodes_needs_none(country):
    assert contact(country=country)["postal_code"] == "00000"  # Hermes refuses an address without one


def test_a_postcode_the_owner_typed_stays():
    assert contact(country="UAE", postal_code="12345")["postal_code"] == "12345"


@pytest.mark.parametrize("fields, said", [({"country": "Sweden"}, "postcode"), ({"country": "UAE", "city": ""}, "city")])
def test_what_is_missing_is_said_plainly(fields, said):
    with pytest.raises(vault.VaultError, match=re.compile(said, re.I)):
        contact(**fields)
