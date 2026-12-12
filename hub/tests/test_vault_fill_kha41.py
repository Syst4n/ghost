"""Safe Vault fill test (KHA-41): runs hub/tools/vault_fill_test.py when Chrome and Hermes' agent are on this machine.
Test data and local pages only. Run: python -m pytest tests/test_vault_fill_kha41.py"""
import importlib.util
from pathlib import Path

import pytest

TOOL = Path(__file__).resolve().parents[1] / "tools" / "vault_fill_test.py"
spec = importlib.util.spec_from_file_location("vault_fill_test", TOOL)
vft = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vft)

ready = (vft.AGENT / "agent" / "vault_store.py").is_file() and any(c and Path(c).is_file() for c in vft.CHROMES)


@pytest.mark.skipif(not ready, reason="needs Chrome and Hermes' agent on this machine")
def test_every_vault_fill_case_passes():
    results = vft.run()
    failed = [f"{name}: {why}" for name, ok, why in results if not ok]
    assert len(results) >= 16 and not failed, failed
