"""Optional offline speech-to-text with faster-whisper.

Install with:  pip install -r requirements-voice.txt
The first transcription downloads the chosen model (base.en is about 150 MB).
"""
from __future__ import annotations

import threading
from pathlib import Path

_model = None
_model_name = None
_lock = threading.Lock()


class STTUnavailable(Exception):
    pass


def available() -> bool:
    try:
        import faster_whisper  # noqa: F401
        return True
    except ImportError:
        return False


def status() -> dict:
    return {"installed": available(), "loaded": _model is not None, "model": _model_name}


def _get_model(name: str):
    global _model, _model_name
    if not available():
        raise STTUnavailable("Offline speech isn't installed. Run: pip install -r requirements-voice.txt")
    with _lock:
        if _model is None or _model_name != name:
            from faster_whisper import WhisperModel
            _model = WhisperModel(name, device="auto", compute_type="int8")
            _model_name = name
    return _model


def transcribe(path: Path, model_name: str = "base.en") -> str:
    model = _get_model(model_name)
    segments, _info = model.transcribe(str(path), vad_filter=True, beam_size=1)
    return " ".join(s.text.strip() for s in segments).strip()
