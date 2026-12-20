import io
import json

import httpx
import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook

from ember.assistant import Assistant
from ember.llm import ChatClient
from ember.server import create_app
from ember.tools import Toolbox


def fake_llm(responses):
    """A ChatClient factory whose HTTP calls are answered from a script."""
    calls = []

    def handler(request: httpx.Request):
        body = json.loads(request.content or b"{}")
        calls.append(body)
        if request.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "test-model"}]})
        item = responses.pop(0)
        if isinstance(item, int):
            return httpx.Response(item, text="error")
        return httpx.Response(200, json={"choices": [{"message": item}]})

    factory = lambda provider: ChatClient(provider, transport=httpx.MockTransport(handler))  # noqa: E731
    return factory, calls


@pytest.fixture
def app_env(db, launched):
    script = []
    factory, calls = fake_llm(script)
    toolbox = Toolbox(db, launcher=lambda kind, target: launched.append((kind, target)))
    assistant = Assistant(db, toolbox, client_factory=factory, probe=lambda p: True)
    client = TestClient(create_app(db, assistant, allow_test_host=True))
    return client, db, script, calls, launched


def chat(client, text, cid=None, source="text"):
    r = client.post("/api/chat", json={"text": text, "conversation_id": cid, "source": source})
    assert r.status_code == 200
    return [json.loads(line) for line in r.text.splitlines() if line.strip()]


def test_routed_command_without_model(app_env):
    client, db, _, calls, launched = app_env
    db.update_settings({"provider": "none", "fallback_provider": "none"})
    events = chat(client, "Ember, open Spotify", source="voice")
    types = [e["type"] for e in events]
    assert types[0] == "conversation" and "tool" in types and types[-1] == "done"
    assert launched and calls == []
    conv = events[-1]["conversation"]
    assert conv["title"] == "open Spotify"
    full = client.get(f"/api/conversations/{conv['id']}").json()
    assert [m["role"] for m in full["messages"]] == ["user", "tool", "assistant"]


def test_no_model_reply_points_to_settings(app_env):
    client, db, *_ = app_env
    db.update_settings({"provider": "none", "fallback_provider": "none"})
    events = chat(client, "tell me a joke")
    msg = [e for e in events if e["type"] == "message"][-1]["message"]
    assert msg["tool_payload"]["action"] == "open_settings"


def test_model_tool_loop(app_env):
    client, db, script, calls, launched = app_env
    db.update_settings({"provider": "nvidia", "nvidia_api_key": "nvapi-x", "fallback_provider": "none"})
    script += [
        {"content": None, "tool_calls": [{"id": "c1", "type": "function",
                                          "function": {"name": "open_app", "arguments": "{\"name\": \"excel\"}"}}]},
        {"content": "<think>hmm</think>Excel is open. Want me to check your budget?"},
    ]
    events = chat(client, "I need to work on my budget spreadsheet in excel now")
    final = [e for e in events if e["type"] == "message"][-1]["message"]
    assert final["content"] == "Excel is open. Want me to check your budget?"
    assert launched[-1][1] in ("excel", "Microsoft Excel", "libreoffice --calc")
    assert calls[0]["tools"] and calls[1]["messages"][-1]["role"] == "tool"


def test_fallback_provider_on_connection_error(app_env):
    client, db, script, calls, _ = app_env
    db.update_settings({"provider": "nvidia", "nvidia_api_key": "k", "fallback_provider": "ollama"})
    script += [503, {"content": "Answer from the backup model."}]
    events = chat(client, "why is the sky blue")
    assert any(e.get("stage") == "fallback" for e in events)
    assert [e for e in events if e["type"] == "message"][-1]["message"]["content"] == "Answer from the backup model."


def test_model_error_is_saved_and_reported(app_env):
    client, db, script, *_ = app_env
    db.update_settings({"provider": "nvidia", "nvidia_api_key": "bad", "fallback_provider": "none"})
    script += [401]
    events = chat(client, "hello there friend")
    assert events[-1]["type"] == "error" and "key" in events[-1]["error"].lower()
    saved = [e for e in events if e["type"] == "message"][-1]["message"]
    assert saved["source"] == "error" and saved["tool_payload"]["action"] == "retry"


def test_unreachable_fallback_is_skipped(db):
    from ember.llm import providers_in_order
    s = db.get_settings()  # defaults: nvidia without a key, ollama fallback
    assert providers_in_order(s, probe=lambda p: False) == []
    assert [p.name for p in providers_in_order(s, probe=lambda p: True)] == ["ollama"]
    s["provider"] = "ollama"
    assert [p.name for p in providers_in_order(s, probe=lambda p: False)] == ["ollama"]


def test_validation_errors(app_env):
    client, *_ = app_env
    assert chat(client, "   ")[0]["type"] == "error"
    assert client.post("/api/chat", json={"text": "hi", "conversation_id": "missing"}).status_code == 404


def test_conversation_lifecycle_and_exports(app_env):
    client, db, *_ = app_env
    db.update_settings({"provider": "none", "fallback_provider": "none"})
    cid = chat(client, "what time is it")[-1]["conversation"]["id"]
    assert client.patch(f"/api/conversations/{cid}", json={"title": "Clock"}).json()["title"] == "Clock"
    assert client.get("/api/conversations", params={"q": "time"}).json()["conversations"][0]["id"] == cid
    for fmt, magic in [("pdf", b"%PDF"), ("docx", b"PK"), ("csv", b"\xef\xbb\xbf"), ("md", b"# Clock"), ("json", b"{")]:
        r = client.get(f"/api/conversations/{cid}/export", params={"format": fmt})
        assert r.status_code == 200 and r.content.startswith(magic), fmt
        assert r.headers["x-ember-filename"].startswith("ember_chat_clock_")
    assert client.get(f"/api/conversations/{cid}/export", params={"format": "exe"}).status_code == 400
    client.delete(f"/api/conversations/{cid}")
    assert client.get(f"/api/conversations/{cid}").status_code == 404
    client.post(f"/api/conversations/{cid}/restore")
    assert client.get(f"/api/conversations/{cid}").status_code == 200


def test_settings_masking_and_validation(app_env):
    client, db, *_ = app_env
    r = client.put("/api/settings", json={"nvidia_api_key": "nvapi-1234567890abcd"})
    assert r.json()["nvidia_api_key"] == "********abcd"
    client.put("/api/settings", json={"nvidia_api_key": "********abcd", "wake_word": "Nova"})
    assert db.get_settings()["nvidia_api_key"] == "nvapi-1234567890abcd"
    assert db.get_settings()["wake_word"] == "nova"
    assert client.put("/api/settings", json={"provider": "skynet"}).status_code == 400
    assert client.put("/api/settings", json={"search_engine": "javascript:alert(1)"}).status_code == 400


def test_events_notes_import_export(app_env):
    client, *_ = app_env
    ev = client.post("/api/events", json={"title": "Lunch with Sam", "starts_at": "2026-12-22T12:00"}).json()
    assert client.post("/api/events", json={"title": "", "starts_at": "2026-12-22T12:00"}).status_code == 400
    ics = client.get("/api/calendar/export", params={"format": "ics"}).content
    assert b"SUMMARY:Lunch with Sam" in ics
    client.delete(f"/api/events/{ev['id']}")
    r = client.post("/api/calendar/import", files={"file": ("cal.ics", ics, "text/calendar")}).json()
    assert r == {"found": 1, "added": 1, "skipped": 0}
    n = client.post("/api/notes", json={"body": "Remember the milk"}).json()
    client.patch(f"/api/notes/{n['id']}", json={"body": "Remember the oat milk"})
    assert client.get("/api/notes", params={"q": "oat"}).json()["notes"][0]["id"] == n["id"]
    assert client.get("/api/notes/export", params={"format": "pdf", "ids": n["id"]}).content.startswith(b"%PDF")


def test_sheet_upload_check_fix_download(app_env):
    client, *_ = app_env
    wb = Workbook()
    ws = wb.active
    ws.append(["Item", "Amount"])
    ws.append(["Rent", 1200])
    ws.append(["Gym", "35 USD"])
    ws.append(["Total", "=SUM(B2:B3)"])
    buf = io.BytesIO()
    wb.save(buf)
    r = client.post("/api/sheets/check", files={"file": ("Budget.xlsx", buf.getvalue(), "application/octet-stream")})
    report = r.json()
    assert report["fixable"] and report["text_numbers"] == 1
    fixed = client.post("/api/sheets/fix", json={"upload_id": report["upload_id"]}).json()
    assert fixed["changes"][0]["cell"] == "B3"
    dl = client.get(fixed["download_url"])
    assert dl.status_code == 200 and dl.content.startswith(b"PK")
    assert client.get(f"/api/sheets/download/{report['upload_id']}/..%2F..%2Fember.db").status_code == 404
    assert client.post("/api/sheets/check", files={"file": ("x.txt", b"hi", "text/plain")}).status_code == 400


def test_local_only_guards(db):
    client = TestClient(create_app(db), base_url="http://evil.example.com")
    assert client.get("/api/health").status_code == 403
    local = TestClient(create_app(db), base_url="http://127.0.0.1:8765")
    assert local.get("/api/health").status_code == 200
    blocked = local.put("/api/settings", json={"wake_word": "x"}, headers={"Origin": "https://evil.example.com"})
    assert blocked.status_code == 403


def test_backup_download_and_restore(app_env):
    client, db, *_ = app_env
    db.add_note("Backup me", "body")
    r = client.get("/api/backup")
    assert r.headers["x-ember-filename"].startswith("ember_backup_")
    res = client.post("/api/backup/import", files={"file": ("b.json", r.content, "application/json")})
    assert res.status_code == 200
    assert client.post("/api/backup/import", files={"file": ("b.json", b"nope", "application/json")}).status_code == 400


def test_index_and_static(app_env):
    client, *_ = app_env
    assert "Ember" in client.get("/").text
    assert client.get("/static/app.js").status_code == 200


def test_shutdown_requires_running_server(app_env):
    client, *_ = app_env
    assert client.post("/api/shutdown").status_code == 409


def test_transcribe_without_whisper(app_env, monkeypatch):
    from ember import stt
    client, *_ = app_env
    monkeypatch.setattr(stt, "available", lambda: False)
    r = client.post("/api/transcribe", files={"audio": ("a.wav", b"RIFF0000", "audio/wav")})
    assert r.status_code == 501 and "requirements-voice" in r.json()["detail"]


def test_load_wav_resamples_to_16k(tmp_path):
    np = pytest.importorskip("numpy")
    import wave
    from ember.stt import load_wav
    path = tmp_path / "tone.wav"
    samples = (np.sin(np.linspace(0, 440 * 2 * np.pi, 48000)) * 20000).astype("<i2")
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(48000)
        w.writeframes(np.repeat(samples, 2).tobytes())
    audio = load_wav(path)
    assert audio.dtype == np.float32 and len(audio) == 16000 and abs(audio).max() <= 1.0


def test_main_model_error_is_reported_before_backup_error(app_env):
    client, db, script, *_ = app_env
    db.update_settings({"provider": "nvidia", "nvidia_api_key": "k", "fallback_provider": "ollama"})
    script += [429, 500]  # NVIDIA rate-limited, then the backup fails too
    events = chat(client, "tell me something interesting")
    saved = [e for e in events if e["type"] == "message"][-1]["message"]
    assert saved["content"].index("NVIDIA") < saved["content"].index("Ollama")
    assert "Rate limit" in saved["content"] and "backup" in saved["content"]
    assert events[-1]["error"].startswith("NVIDIA: Rate limit")


def test_local_servers_skip_system_proxy(monkeypatch):
    from ember import llm
    seen = {}

    def fake_get(url, timeout, trust_env):
        seen["trust_env"] = trust_env
        raise httpx.ConnectError("refused")

    monkeypatch.setattr(llm.httpx, "get", fake_get)
    llm._reach_cache.clear()
    assert llm.reachable(llm.Provider("ollama", "http://127.0.0.1:11434/v1", "qwen3:4b")) is False
    assert seen["trust_env"] is False
