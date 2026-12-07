"""Local speech to text with faster-whisper (already part of Hermes' Python environment).

Audio never leaves this PC. The model loads at hub start and stays in memory. It runs on the NVIDIA
GPU when the CUDA libraries are present (GROOVE_STT_DEVICE=auto, the default) and falls back to the
CPU if they are missing or fail to load. GROOVE_STT_DEVICE=cpu|cuda forces one; GROOVE_STT_MODEL
picks another Whisper size.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
import threading
import logging
import time
from pathlib import Path

from . import stt_mlx

log = logging.getLogger("groove.stt")
# Apple-silicon Mac: MLX Whisper on the GPU (stt_mlx.py); faster-whisper stays as the fallback if it fails.
MLX = stt_mlx.wanted()
_mlx_broken = False


def _broken() -> None:
    """MLX could not load: faster-whisper until the hub restarts."""
    global MLX, _mlx_broken
    MLX, _mlx_broken = False, True

# Owner, 2026-11-23: "voice transcribing is too slow". 14 s of speech took 2.5 s on the CPU; on the RTX 4060 Ti it takes
# 0.3 s (small) or 0.5 s (large-v3-turbo, much better Arabic). The chat models moved to the cloud, so the GPU is free.
# CUDA's cuBLAS/cuDNN come from pip wheels in ~/.groovebot/cuda (Hermes' environment is left alone);
# without them, or on a PC without an NVIDIA card, it falls back to the CPU with the small model.
# The libraries live under the home folder (~/.groovebot/cuda): AppData can be a private per-app copy (see guard.py),
# and a hub started outside that app couldn't see them ("cublas64_12.dll is not found", 23 Nov 2026).
CUDA_LIBS = Path(os.environ.get("GROOVE_SHARED_DIR") or Path.home() / ".groovebot") / "cuda" / "nvidia"
_dll_dirs: list = []  # add_dll_directory handles must stay alive, or Windows forgets the folder


def _cuda_ready() -> bool:
    try:
        import ctranslate2
        if ctranslate2.get_cuda_device_count() < 1:
            return False
    except Exception:  # noqa: BLE001
        return False
    bins = list(CUDA_LIBS.glob("*/bin"))
    if not any((d / "cublas64_12.dll").is_file() for d in bins) and os.name == "nt":
        return False
    for d in bins:
        with __import__("contextlib").suppress(OSError):
            _dll_dirs.append(os.add_dll_directory(str(d)))
        os.environ["PATH"] = f"{d}{os.pathsep}{os.environ.get('PATH', '')}"
    return True


def _use_cpu() -> None:
    """The GPU path failed for real: switch to the CPU model for good (until the hub restarts)."""
    global _model, DEVICE, MODEL_NAME
    _model, DEVICE, MODEL_NAME = None, "cpu", "small"


_want = os.environ.get("GROOVE_STT_DEVICE", "auto")
DEVICE = "cuda" if (_want == "cuda" or (_want == "auto" and _cuda_ready())) else "cpu"
MODEL_NAME = os.environ.get("GROOVE_STT_MODEL", "large-v3-turbo" if DEVICE == "cuda" else "small")

_model = None
_lock = threading.Lock()


def available() -> dict:
    try:
        import faster_whisper  # noqa: F401
        engine = True
    except Exception:  # noqa: BLE001
        engine = False
    if MLX:
        return {"engine": True, "ffmpeg": bool(shutil.which("ffmpeg")), "model": stt_mlx.WRITE_REPO.split("/")[-1],
                "device": "mlx", "loaded": stt_mlx.ready()}
    return {"engine": engine, "ffmpeg": bool(shutil.which("ffmpeg")), "model": MODEL_NAME, "device": DEVICE,
            "loaded": _model is not None}


# Owner, 2026-11-21: "transcribing is a bit slow". Measured on this PC (Ryzen 5 7600X): the transcription itself takes
# about 2 s for 15 s of speech, but the first recording after every hub start also loaded the model and asked
# huggingface.co whether a newer copy exists. Now the model loads when the hub starts, from the copy on disk
# (no network check once it is downloaded), and uses all 6 cores.
THREADS = int(os.environ.get("GROOVE_STT_THREADS", "0")) or max(1, (os.cpu_count() or 2) // 2)


def _load():
    global _model, DEVICE, MODEL_NAME
    if _model is None:
        from faster_whisper import WhisperModel
        # int8 weights with float16 maths keep the GPU model under 1 GB, so a local chat model still fits beside it.
        compute = "int8_float16" if DEVICE == "cuda" else "int8"
        try:
            try:
                _model = WhisperModel(MODEL_NAME, device=DEVICE, compute_type=compute, cpu_threads=THREADS, local_files_only=True)
            except Exception:  # noqa: BLE001 - not downloaded yet: fetch it once
                _model = WhisperModel(MODEL_NAME, device=DEVICE, compute_type=compute, cpu_threads=THREADS)
        except Exception:  # noqa: BLE001 - the GPU path failed (libraries, memory): the CPU always works
            if DEVICE != "cuda":
                raise
            DEVICE, MODEL_NAME = "cpu", "small"
            _model = WhisperModel(MODEL_NAME, device="cpu", compute_type="int8", cpu_threads=THREADS)
    return _model


def preload() -> None:
    """Load the model in the background at hub start, so the first recording doesn't wait for it."""
    def run() -> None:
        global MLX
        # Installed just now (addons.py, after a Hermes update dropped it): use it from here on.
        MLX = MLX or (not _mlx_broken and stt_mlx.wanted())
        if MLX:
            try:
                stt_mlx.load()
                return
            except Exception as exc:  # noqa: BLE001 - faster-whisper still works
                log.warning("MLX speech to text failed to load, using faster-whisper: %s", exc)
                _broken()
        try:
            with _lock:
                _load()
        except Exception:  # noqa: BLE001 - the first recording will try again and report the reason
            pass
    threading.Thread(target=run, name="stt-preload", daemon=True).start()


def _to_wav(src: Path, dst: Path) -> None:
    """Browsers record WebM/Opus or MP4/AAC; Whisper wants 16 kHz mono."""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg is not installed")
    proc = subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-i", str(src), "-ac", "1", "-ar", "16000", str(dst)],
                          capture_output=True, text=True, timeout=120,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if proc.returncode != 0:
        raise RuntimeError(f"could not read the recording: {proc.stderr.strip()[:200]}")


def _run(model, wav: Path, language: str | None):
    if not language:
        # Owner speaks English or Arabic; auto-detect on short clips guessed "la" (Latin) at 22% (23 Nov).
        from faster_whisper import decode_audio
        lang, prob, _ = model.detect_language(decode_audio(str(wav)))
        language = "ar" if lang == "ar" and prob >= 0.4 else "en"
    segments, info = model.transcribe(str(wav), language=language, vad_filter=True,
                                      beam_size=1, condition_on_previous_text=False)
    return " ".join(s.text.strip() for s in segments).strip(), info


def transcribe(data: bytes, language: str | None = None) -> dict:
    started = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="groove-stt-") as tmp:
        src, wav = Path(tmp) / "in.bin", Path(tmp) / "in.wav"
        src.write_bytes(data)
        _to_wav(src, wav)
        if MLX:
            try:
                result = stt_mlx.transcribe(wav, language)
                return {**result, "took": round(time.monotonic() - started, 2)}
            except Exception as exc:  # noqa: BLE001 - this recording goes to faster-whisper instead
                log.warning("MLX speech to text failed, using faster-whisper for this one: %s", exc)
        with _lock:
            try:
                text, info = _run(_load(), wav, language)
            except RuntimeError as exc:  # CUDA libraries load lazily, at the first transcription
                if DEVICE != "cuda" or not re.search(r"cublas|cudnn|cuda|\.dll", str(exc), re.I):
                    raise
                _use_cpu()
                text, info = _run(_load(), wav, language)
    return {"text": text, "language": info.language, "seconds": round(info.duration, 1),
            "took": round(time.monotonic() - started, 2)}
