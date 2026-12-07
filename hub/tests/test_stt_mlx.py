"""Dictation on a Mac's GPU (stt_mlx.py): which language is picked, and that a failure falls back to faster-whisper."""
import sys
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import stt, stt_mlx  # noqa: E402


def test_english_unless_arabic_is_the_clear_guess():
    assert stt_mlx.pick_language({"en": 0.9, "ar": 0.05}) == "en"
    assert stt_mlx.pick_language({"ar": 0.7, "en": 0.2}) == "ar"
    assert stt_mlx.pick_language({"ar": 0.3, "la": 0.2, "en": 0.1}) == "en"  # not sure enough
    assert stt_mlx.pick_language({"la": 0.22, "en": 0.2}) == "en"  # the old "Latin" guess


def test_only_on_apple_silicon_and_can_be_switched_off():
    with patch.object(stt_mlx.sys, "platform", "win32"):
        assert not stt_mlx.wanted()
    with patch.object(stt_mlx.sys, "platform", "darwin"), patch.object(stt_mlx.platform, "machine", return_value="x86_64"):
        assert not stt_mlx.wanted()
    with patch.dict(stt_mlx.os.environ, {"GROOVE_STT_ENGINE": "whisper"}):
        assert not stt_mlx.wanted()


def test_mlx_answers_when_it_works():
    with patch.object(stt, "MLX", True), patch.object(stt, "_to_wav"), \
            patch.object(stt_mlx, "transcribe", return_value={"text": "lunch", "language": "en", "seconds": 9.0}):
        out = stt.transcribe(b"audio")
    assert out["text"] == "lunch" and out["language"] == "en" and "took" in out


def test_a_failing_mlx_falls_back_to_faster_whisper():
    info = type("Info", (), {"language": "en", "duration": 9.0})()
    with patch.object(stt, "MLX", True), patch.object(stt, "_to_wav"), \
            patch.object(stt_mlx, "transcribe", side_effect=RuntimeError("metal")), \
            patch.object(stt, "_load", return_value=object()), \
            patch.object(stt, "_run", return_value=("launch", info)) as run:
        out = stt.transcribe(b"audio")
    run.assert_called_once()
    assert out["text"] == "launch"


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("MLX speech checks: pass")
