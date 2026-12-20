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


def load_wav(path: Path):
    """Read a PCM WAV file as 16 kHz mono float32 without needing ffmpeg or PyAV."""
    import wave

    import numpy as np

    with wave.open(str(path), "rb") as w:
        rate, channels, width = w.getframerate(), w.getnchannels(), w.getsampwidth()
        raw = w.readframes(w.getnframes())
    if width == 2:
        audio = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    elif width == 4:
        audio = np.frombuffer(raw, dtype="<i4").astype(np.float32) / 2147483648.0
    elif width == 1:
        audio = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    else:
        raise ValueError(f"Unsupported WAV sample width: {width}")
    if channels > 1:
        audio = audio.reshape(-1, channels).mean(axis=1)
    if rate != 16000 and len(audio):
        n = int(len(audio) * 16000 / rate)
        audio = np.interp(np.linspace(0, len(audio) - 1, n), np.arange(len(audio)), audio).astype(np.float32)
    return audio


def transcribe_detailed(path: Path, model_name: str = "base.en", hint: str = ""):
    """Returns (audio, segments). audio is 16 kHz float32 (None if the file isn't WAV);
    segments are (start_seconds, end_seconds, text). hint nudges Whisper's spelling."""
    model = _get_model(model_name)
    try:
        audio = load_wav(path)  # the web app always sends WAV
        source = audio
    except Exception:
        audio, source = None, str(path)  # anything else: let faster-whisper decode it
    segments, _info = model.transcribe(source, vad_filter=True, beam_size=1, initial_prompt=hint or None)
    return audio, [(float(s.start), float(s.end), s.text.strip()) for s in segments]


def transcribe(path: Path, model_name: str = "base.en", hint: str = "") -> str:
    _audio, segments = transcribe_detailed(path, model_name, hint)
    return " ".join(t for _s, _e, t in segments if t).strip()
