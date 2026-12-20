import io
import json
import wave

import httpx
import pytest
from fastapi.testclient import TestClient

from ember import stt, voice_id
from ember.llm import ChatClient, LLMError, Provider
from ember.server import create_app


# ----------------------------------------------------------------- model calls
def client_with(handler):
    p = Provider("nvidia", "https://example.test/v1", "nvidia/nemotron-3.5-lightning-30b-a3b", "k")
    return ChatClient(p, transport=httpx.MockTransport(handler))


def test_fast_mode_asks_thinking_models_to_answer_directly():
    seen = []

    def handler(req):
        seen.append(json.loads(req.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": "Hi!"}, "finish_reason": "stop"}]})

    assert client_with(handler).complete([{"role": "user", "content": "hi"}])["content"] == "Hi!"
    assert seen[0]["chat_template_kwargs"] == {"enable_thinking": False}


def test_rejected_optional_fields_are_dropped_one_by_one():
    seen = []

    def handler(req):
        body = json.loads(req.content)
        seen.append(body)
        if "chat_template_kwargs" in body or "tools" in body:
            return httpx.Response(400, json={"error": {"message": "unsupported field"}})
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})

    tools = [{"type": "function", "function": {"name": "x", "parameters": {}}}]
    out = client_with(handler).complete([{"role": "user", "content": "hi"}], tools)
    assert out["content"] == "ok" and out["tools_unsupported"] is True
    assert len(seen) == 3


def test_server_error_message_is_shown():
    def handler(req):
        return httpx.Response(500, json={"error": {"message": "Inference backend overloaded"}})

    with pytest.raises(LLMError) as err:
        client_with(handler).complete([{"role": "user", "content": "hi"}])
    assert "overloaded" in err.value.hint


def test_thinking_that_runs_out_of_room_is_an_error_not_silence():
    def handler(req):
        return httpx.Response(200, json={"choices": [{"message": {"content": "", "reasoning_content": "hmm..."},
                                                      "finish_reason": "length"}]})

    with pytest.raises(LLMError, match="ran out of room"):
        client_with(handler).complete([{"role": "user", "content": "hi"}])


def test_retired_model_message():
    with pytest.raises(LLMError, match="retired"):
        client_with(lambda req: httpx.Response(410, text="gone")).complete([{"role": "user", "content": "x"}])


# ------------------------------------------------------------------ voice lock
def wav_bytes(seconds=2.0, rate=16000):
    import math
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        frames = bytearray()
        for i in range(int(seconds * rate)):
            v = int(12000 * math.sin(2 * math.pi * 220 * i / rate))
            frames += v.to_bytes(2, "little", signed=True)
        w.writeframes(bytes(frames))
    return buf.getvalue()


@pytest.fixture
def api(db):
    return TestClient(create_app(db, allow_test_host=True)), db


def test_transcribe_drops_phrases_that_are_not_you(api, monkeypatch):
    client, db = api
    db.update_settings({"voice_profile": [1.0, 0.0], "voice_lock": True, "voice_lock_threshold": 0.5})
    monkeypatch.setattr(stt, "available", lambda: True)
    monkeypatch.setattr(stt, "transcribe_detailed", lambda *a, **k: (
        [0.0] * 48000, [(0.0, 1.0, "Baby I want to dance all night"), (1.0, 2.5, "Ember, open Spotify")]))
    voices = iter([[0.0, 1.0], [1.0, 0.0]])  # singer, then you
    monkeypatch.setattr(voice_id, "embed", lambda piece: next(voices))
    r = client.post("/api/transcribe", files={"audio": ("a.wav", wav_bytes(), "audio/wav")}).json()
    assert r["text"] == "Ember, open Spotify"
    assert r["ignored"] == ["Baby I want to dance all night"] and r["voice_lock"] is True


def test_transcribe_without_voice_lock_keeps_everything(api, monkeypatch):
    client, _db = api
    monkeypatch.setattr(stt, "available", lambda: True)
    monkeypatch.setattr(stt, "transcribe_detailed", lambda *a, **k: ([0.0] * 16000, [(0, 1, "a"), (1, 2, "b")]))
    assert client.post("/api/transcribe", files={"audio": ("a.wav", wav_bytes(), "audio/wav")}).json()["text"] == "a b"


def test_enroll_test_and_forget(api, monkeypatch):
    client, db = api
    monkeypatch.setattr(voice_id, "available", lambda: True)
    monkeypatch.setattr(voice_id, "model_ready", lambda: True)
    monkeypatch.setattr(voice_id, "enroll", lambda clips: {"profile": [0.6, 0.8], "threshold": 0.41,
                                                           "consistency": 0.82})
    files = [("clips", (f"c{i}.wav", wav_bytes(), "audio/wav")) for i in range(3)]
    r = client.post("/api/voice/enroll", files=files).json()
    assert r["enrolled"] and r["voice_lock"] and r["consistency"] == 0.82
    s = client.get("/api/settings").json()
    assert "voice_profile" not in s and s["_voice_enrolled"] is True
    assert "voice_profile" not in db.export_all()["settings"]  # never in backups
    client.put("/api/settings", json={"voice_profile": [9, 9], "voice_lock_strictness": "strict"})
    assert db.get_settings()["voice_profile"] == [0.6, 0.8]  # can't be overwritten from the page
    assert client.put("/api/settings", json={"voice_lock_strictness": "paranoid"}).status_code == 400

    monkeypatch.setattr(voice_id, "voiced_seconds", lambda clip: 2.0)
    monkeypatch.setattr(voice_id, "embed", lambda clip: [0.6, 0.8])
    t = client.post("/api/voice/test", files={"audio": ("t.wav", wav_bytes(), "audio/wav")}).json()
    assert t["match"] is True and t["score"] == 1.0

    assert client.delete("/api/voice/profile").json()["enrolled"] is False
    assert db.get_settings()["voice_lock"] is False


def test_enroll_needs_the_model(api, monkeypatch):
    client, _ = api
    monkeypatch.setattr(voice_id, "available", lambda: True)
    monkeypatch.setattr(voice_id, "model_ready", lambda: False)
    files = [("clips", (f"c{i}.wav", wav_bytes(), "audio/wav")) for i in range(3)]
    assert client.post("/api/voice/enroll", files=files).status_code == 409


def test_enroll_rejects_silence():
    np = pytest.importorskip("numpy")
    with pytest.raises(ValueError, match="too short or too quiet"):
        original = voice_id.embed
        try:
            voice_id.embed = lambda a: [1.0]
            voice_id.enroll([np.zeros(32000, dtype=np.float32)] * 3)
        finally:
            voice_id.embed = original


def test_filter_segments_threshold_and_strictness(monkeypatch):
    pytest.importorskip("numpy")
    scores = iter([0.5, 0.5])
    monkeypatch.setattr(voice_id, "embed", lambda piece: [1.0, 0.0])
    monkeypatch.setattr(voice_id, "similarity", lambda a, b: next(scores))
    audio = [0.0] * 32000
    relaxed = voice_id.filter_segments(audio, [(0, 1, "hello")], [1, 0], 0.55, "relaxed")
    strict = voice_id.filter_segments(audio, [(0, 1, "hello")], [1, 0], 0.55, "strict")
    assert relaxed["text"] == "hello" and strict["ignored"] == ["hello"]


# ----------------------------------------------------------------------- stats
def test_stats(api):
    client, db = api
    c = db.create_conversation("t")
    db.add_message(c["id"], "user", "open spotify", source="voice")
    db.add_message(c["id"], "assistant", "Opening Spotify.")
    db.add_message(c["id"], "user", "what time is it")
    db.log_action("open_app", {"name": "spotify"}, True, "Opening Spotify.")
    db.add_event("Future thing", "2999-01-01T10:00")
    s = client.get("/api/stats").json()
    assert s["today"]["requests"] == 2 and s["today"]["voice"] == 1 and s["today"]["actions_ok"] == 1
    assert len(s["week"]) == 7 and s["week"][-1]["voice"] == 1 and s["week"][-1]["typed"] == 1
    assert s["upcoming"][0]["title"] == "Future thing" and s["recent_actions"][0]["tool"] == "open_app"
    assert s["avg_reply_seconds"] is not None
    assert "cpu" in s["system"]
