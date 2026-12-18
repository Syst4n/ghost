"""KHA-123: no trim while a chat is busy (it broke the prompt cache); cold trims stay on in Hermes."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import abilities  # noqa: E402

CURRENT = {"threshold_tokens": abilities.CONTEXT_CAP_TOKENS,
           "proactive_prune_min_result_chars": abilities.PROACTIVE_PRUNE_MIN_CHARS,
           "protect_last_n": abilities.PROTECT_LAST_N}


def test_warm_trim_is_off():
    assert abilities.PROACTIVE_PRUNE_TOKENS == 0


def test_bots_on_the_kha96_value_are_moved_off():
    assert abilities._compression_changes({**CURRENT, "proactive_prune_tokens": 16000}) == {"proactive_prune_tokens": 0}


def test_zero_is_kept_and_nothing_rewrites_each_start():
    assert abilities._compression_changes({**CURRENT, "proactive_prune_tokens": 0}) == {}


def test_missing_value_is_written_as_zero():
    assert abilities._compression_changes(dict(CURRENT)) == {"proactive_prune_tokens": 0}


def test_hand_set_trim_is_kept():
    assert abilities._compression_changes({**CURRENT, "proactive_prune_tokens": 50000}) == {}


def test_other_zeros_still_get_the_hub_value():
    assert abilities._compression_changes({**CURRENT, "proactive_prune_tokens": 0, "protect_last_n": 0}) == {
        "protect_last_n": abilities.PROTECT_LAST_N}
