"""Voice lock: keep only the parts of a recording that sound like you.

You enroll once by reading three short sentences. Ember stores a voice
"fingerprint" (a list of numbers, not audio) and, when voice lock is on,
compares every phrase Whisper hears against it. Song lyrics, the TV or other
people in the room sound different, so their words are dropped before Ember
acts. Everything runs on this PC with a small offline model (about 26 MB).

Needs:  pip install sherpa-onnx   (part of requirements-voice.txt)
"""
from __future__ import annotations

import logging
import threading
from pathlib import Path

from . import config

log = logging.getLogger("ember.voice_id")

MODEL_NAME = "wespeaker_en_voxceleb_resnet34_LM.onnx"
MODEL_URL = ("https://github.com/k2-fsa/sherpa-onnx/releases/download/"
             f"speaker-recongition-models/{MODEL_NAME}")
SAMPLE_RATE = 16000
MIN_ENROLL_SECONDS = 1.5
STRICTNESS = {"relaxed": -0.12, "balanced": 0.0, "strict": 0.1}

_extractor = None
_lock = threading.Lock()
download_state: dict = {"state": "idle", "downloaded": 0, "total": 0, "error": ""}


class VoiceIdUnavailable(Exception):
    pass


def available() -> bool:
    try:
        import sherpa_onnx  # noqa: F401
        return True
    except ImportError:
        return False


def model_path() -> Path:
    folder = config.data_dir() / "models"
    folder.mkdir(parents=True, exist_ok=True)
    return folder / MODEL_NAME


def model_ready() -> bool:
    p = model_path()
    return p.exists() and p.stat().st_size > 1_000_000


def download_model() -> None:
    """Blocking download with progress in download_state. Safe to call twice."""
    import httpx

    if model_ready():
        download_state.update(state="done", error="")
        return
    if download_state["state"] == "downloading":
        return
    download_state.update(state="downloading", downloaded=0, total=0, error="")
    tmp = model_path().with_suffix(".part")
    try:
        with httpx.stream("GET", MODEL_URL, follow_redirects=True, timeout=httpx.Timeout(30, connect=10)) as r:
            r.raise_for_status()
            download_state["total"] = int(r.headers.get("content-length") or 0)
            with open(tmp, "wb") as fh:
                for chunk in r.iter_bytes(65536):
                    fh.write(chunk)
                    download_state["downloaded"] += len(chunk)
        tmp.replace(model_path())
        download_state["state"] = "done"
    except Exception as exc:  # network errors, disk full...
        tmp.unlink(missing_ok=True)
        download_state.update(state="error", error=f"Couldn't download the voice model: {exc}")
        log.warning("voice model download failed: %s", exc)
        raise VoiceIdUnavailable(download_state["error"]) from None


def _get_extractor():
    global _extractor
    if not available():
        raise VoiceIdUnavailable("Voice lock isn't installed. Run the installer with offline speech "
                                 "(./install.sh --voice), or: pip install sherpa-onnx")
    if not model_ready():
        raise VoiceIdUnavailable("The voice model hasn't been downloaded yet. Set up voice lock in Settings.")
    with _lock:
        if _extractor is None:
            import sherpa_onnx
            cfg = sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(model_path()), num_threads=2)
            _extractor = sherpa_onnx.SpeakerEmbeddingExtractor(cfg)
    return _extractor


def embed(audio) -> "list[float]":
    """Voice fingerprint of 16 kHz mono float32 audio, normalised to length 1."""
    import numpy as np

    ex = _get_extractor()
    audio = np.asarray(audio, dtype=np.float32)
    if len(audio) < SAMPLE_RATE // 2:  # very short: repeat it so the model has enough to listen to
        audio = np.tile(audio, int(np.ceil((SAMPLE_RATE // 2) / max(1, len(audio)))))
    with _lock:
        stream = ex.create_stream()
        stream.accept_waveform(SAMPLE_RATE, audio)
        stream.input_finished()
        vec = np.asarray(ex.compute(stream), dtype=np.float32)
    norm = float(np.linalg.norm(vec)) or 1.0
    return (vec / norm).tolist()


def similarity(a, b) -> float:
    import numpy as np
    return float(np.dot(np.asarray(a, dtype=np.float32), np.asarray(b, dtype=np.float32)))


def voiced_seconds(audio) -> float:
    """Rough amount of actual speech (frames clearly above the quietest part)."""
    import numpy as np
    audio = np.asarray(audio, dtype=np.float32)
    frame = 400
    n = len(audio) // frame
    if n == 0:
        return 0.0
    rms = np.sqrt((audio[: n * frame].reshape(n, frame) ** 2).mean(axis=1))
    floor = np.percentile(rms, 10)
    return float((rms > max(0.01, floor * 3)).sum() * frame / SAMPLE_RATE)


def enroll(clips: list) -> dict:
    """clips: 16 kHz float32 arrays of the user reading. Returns profile + calibrated threshold."""
    import numpy as np

    if len(clips) < 2:
        raise ValueError("Record at least two sentences so I can learn your voice.")
    for i, clip in enumerate(clips, 1):
        if voiced_seconds(clip) < MIN_ENROLL_SECONDS:
            raise ValueError(f"Recording {i} was too short or too quiet. Read the whole sentence, close to the mic.")
    vecs = [np.asarray(embed(c)) for c in clips]
    profile = np.mean(vecs, axis=0)
    profile /= np.linalg.norm(profile) or 1.0
    # How similar your own recordings are to each other (leave-one-out) sets the bar.
    self_scores = []
    for i, v in enumerate(vecs):
        rest = np.mean([w for j, w in enumerate(vecs) if j != i], axis=0)
        rest /= np.linalg.norm(rest) or 1.0
        self_scores.append(float(np.dot(v, rest)))
    consistency = float(np.mean(self_scores))
    # Your voice over music typically scores 0.1 to 0.2 lower than in a quiet room, while
    # other voices (singers, TV) usually stay under 0.3, so the bar sits between the two.
    threshold = float(min(0.45, max(0.28, consistency - 0.4)))
    return {"profile": [round(float(x), 5) for x in profile], "threshold": round(threshold, 3),
            "consistency": round(consistency, 3)}


def filter_segments(audio, segments: list[tuple[float, float, str]], profile, threshold: float,
                    strictness: str = "balanced") -> dict:
    """Split Whisper's segments into yours and everyone else's (music, TV, other people)."""
    import numpy as np

    bar = threshold + STRICTNESS.get(strictness, 0.0)
    kept, ignored, scores = [], [], []
    for start, end, text in segments:
        if not text.strip():
            continue
        a = max(0, int(start * SAMPLE_RATE))
        b = min(len(audio), int(end * SAMPLE_RATE))
        if b - a < SAMPLE_RATE:  # widen very short segments to at least ~1 s for a fair comparison
            mid = (a + b) // 2
            a, b = max(0, mid - SAMPLE_RATE // 2), min(len(audio), mid + SAMPLE_RATE // 2)
        piece = np.asarray(audio[a:b], dtype=np.float32)
        score = similarity(embed(piece), profile) if len(piece) else 0.0
        scores.append(round(score, 3))
        (kept if score >= bar else ignored).append(text.strip())
    return {"text": " ".join(kept).strip(), "ignored": ignored, "scores": scores, "threshold": round(bar, 3)}
