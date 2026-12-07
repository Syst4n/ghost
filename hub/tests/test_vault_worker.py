"""Which saved login may be typed on which site (vault_worker.same_site). Stdlib only."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub.vault_worker import same_site  # noqa: E402

CASES = [
    ("https://amazon.co.uk", "https://www.amazon.co.uk", True),
    ("https://www.amazon.co.uk", "https://amazon.co.uk", True),
    ("https://google.com", "https://accounts.google.com", True),
    ("https://accounts.google.com", "https://google.com", True),
    ("https://amazon.co.uk", "https://amazon.co.uk", True),
    ("https://amazon.co.uk", "https://amazon.com", False),
    ("https://amazon.co.uk", "https://evilamazon.co.uk", False),
    ("https://amazon.co.uk", "https://amazon.co.uk.evil.com", False),
    ("https://amazon.co.uk", "http://amazon.co.uk", False),
    ("https://amazon.co.uk", "https://amazon.co.uk:8443", False),
    ("https://co.uk", "https://shop.co.uk", False),
    ("https://bbc.co.uk", "https://www.bbc.co.uk", True),
    ("", "https://amazon.co.uk", False),
]


def main() -> int:
    bad = [(a, b, want) for a, b, want in CASES if same_site(a, b) is not want]
    for a, b, want in bad:
        print(f"FAIL same_site({a!r}, {b!r}) should be {want}")
    print(f"{len(CASES) - len(bad)}/{len(CASES)} same-site cases pass")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())


def test_same_site():
    assert main() == 0
