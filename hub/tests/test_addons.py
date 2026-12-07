"""Missing hub add-ons are installed into the hub's own Python; present ones are left alone."""
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import addons  # noqa: E402
import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def on_a_mac():
    with patch.object(addons, "ENABLED", True):
        yield


def test_windows_never_installs_anything():
    with patch.object(addons, "ENABLED", False), patch.object(addons, "missing", return_value=["yaml"]), \
            patch.object(addons.subprocess, "run") as run:
        assert addons.ensure()["missing"] == []
    run.assert_not_called()


def test_nothing_missing_runs_no_pip():
    with patch.object(addons, "missing", return_value=[]), patch.object(addons.subprocess, "run") as run:
        assert addons.ensure()["missing"] == []
    run.assert_not_called()


def test_missing_packages_are_installed_pinned_into_this_python():
    found = {"yaml": None}
    with patch.object(addons, "missing", return_value=["yaml", "av"]), \
            patch.object(addons.subprocess, "run", return_value=SimpleNamespace(returncode=0, stdout="", stderr="")) as run, \
            patch.object(addons.importlib.util, "find_spec", side_effect=lambda name: object() if name != "nothing" else None):
        status = addons.ensure()
    args = run.call_args.args[0]
    assert args[:4] == [sys.executable, "-m", "pip", "install"]
    assert "PyYAML==6.0.3" in args and "av==18.1.0" in args and "faster-whisper==1.2.1" not in args
    assert status["installed"] == ["yaml", "av"] and not status["error"]
    del found


def test_a_failed_install_is_reported_not_raised():
    with patch.object(addons, "missing", return_value=["av"]), \
            patch.object(addons.subprocess, "run", return_value=SimpleNamespace(returncode=1, stdout="", stderr="no network")):
        status = addons.ensure()
    assert status["error"] == "no network" and status["installed"] == []


def test_mlx_whisper_goes_in_without_its_dependencies():
    with patch.dict(addons.ADDONS, {"mlx": "mlx==0.32.5", "mlx_whisper": "mlx-whisper==0.4.3"}):
        batches = addons.pip_batches(["yaml", "mlx", "mlx_whisper"])
    assert batches == [(["PyYAML==6.0.3", "mlx==0.32.5"], []), (["mlx-whisper==0.4.3"], ["--no-deps"])]
    with patch.dict(addons.ADDONS, {"mlx_whisper": "mlx-whisper==0.4.3"}):
        assert addons.pip_batches(["mlx_whisper"]) == [(["mlx-whisper==0.4.3"], ["--no-deps"])]
    assert addons.pip_batches(["yaml"]) == [(["PyYAML==6.0.3"], [])]


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("add-on checks: pass")
