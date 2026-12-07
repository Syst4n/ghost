"""Speech to text on an Apple-silicon Mac's GPU with MLX Whisper (stt.py uses it there, faster-whisper elsewhere).

Owner, 7 Dec 2026: make dictation faster on the MacBook (M2). faster-whisper has no Mac GPU path, so it ran the
small model on the CPU: 2.9 s for 9 s of speech, and it heard "launch" for "lunch". Measured on that M2:

    MLX small, language guessed          0.6 s   same mistakes as before
    MLX large-v3-turbo, language guessed 2.0 s   turbo guesses the language slowly
    small guesses, turbo writes          1.4 s   right words, better Arabic punctuation   <- used

The owner speaks English or Arabic and doesn't say which, so the small model only picks the language (0.3 s) and
large-v3-turbo writes the words. Both stay in memory (about 2 GB) and only work while a recording is transcribed.
Audio never leaves the Mac; models come from Hugging Face once, then load from disk with no network check.
"""
from __future__ import annotations

import logging
import os
import platform
import sys
import threading
from pathlib import Path

log = logging.getLogger("groove.stt")

DETECT_REPO = "mlx-community/whisper-small-mlx"
WRITE_REPO = os.environ.get("GROOVE_STT_MLX_MODEL", "mlx-community/whisper-large-v3-turbo")
SAMPLE_RATE = 16000
# Auto-detect on short clips once guessed "la" (Latin) at 22% (stt.py, 23 Nov 2026): Arabic only when fairly sure.
ARABIC_MIN = 0.4

_lock = threading.Lock()
_paths: dict[str, str] = {}
_detector = None


def wanted() -> bool:
    """An Apple-silicon Mac, MLX Whisper installed, and not switched off (GROOVE_STT_ENGINE=whisper)."""
    if sys.platform != "darwin" or platform.machine() != "arm64":
        return False
    if os.environ.get("GROOVE_STT_ENGINE", "auto").lower() not in ("auto", "mlx"):
        return False
    try:
        import importlib.util
        return importlib.util.find_spec("mlx_whisper") is not None
    except (ImportError, ValueError):
        return False


def _local(repo: str) -> str:
    """The model's folder on disk; downloaded the first time only."""
    if repo not in _paths:
        from huggingface_hub import snapshot_download
        try:
            _paths[repo] = snapshot_download(repo, local_files_only=True)
        except Exception:  # noqa: BLE001 - not downloaded yet
            log.info("downloading speech model %s (once)", repo)
            _paths[repo] = snapshot_download(repo)
    return _paths[repo]


def _load_detector():
    global _detector
    if _detector is None:
        from mlx_whisper.load_models import load_model
        _detector = load_model(_local(DETECT_REPO))
    return _detector


def pick_language(probs: dict[str, float]) -> str:
    """English unless Arabic is the clear guess."""
    return "ar" if probs.get("ar", 0.0) >= ARABIC_MIN and max(probs, key=probs.get) == "ar" else "en"


def _language(audio) -> str:
    import mlx.core as mx
    from mlx_whisper.audio import N_FRAMES, N_SAMPLES, log_mel_spectrogram, pad_or_trim
    from mlx_whisper.decoding import detect_language
    model = _load_detector()
    mel = log_mel_spectrogram(audio, n_mels=model.dims.n_mels, padding=N_SAMPLES)
    segment = pad_or_trim(mel, N_FRAMES, axis=-2).astype(mx.float16)
    _, probs = detect_language(model, segment)
    return pick_language(probs)


def _write(audio, language: str) -> str:
    import mlx_whisper
    result = mlx_whisper.transcribe(audio, path_or_hf_repo=_local(WRITE_REPO), language=language,
                                    condition_on_previous_text=False, without_timestamps=True, verbose=None)
    return str(result.get("text") or "").strip()


def load() -> None:
    """Load both models and run them once on silence, so the first real recording doesn't pay for it."""
    import numpy as np
    with _lock:
        silence = np.zeros(SAMPLE_RATE, dtype=np.float32)
        _language(silence)
        _write(silence, "en")


def transcribe(wav: Path, language: str | None) -> dict:
    """`wav`: 16 kHz mono. Returns text, language and the length of the speech in seconds."""
    from mlx_whisper.audio import load_audio
    audio = load_audio(str(wav))
    with _lock:
        language = language or _language(audio)
        text = _write(audio, language)
    return {"text": text, "language": language, "seconds": round(len(audio) / SAMPLE_RATE, 1)}


def ready() -> bool:
    return _detector is not None and WRITE_REPO in _paths
