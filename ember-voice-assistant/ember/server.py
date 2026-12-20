"""Local web server: JSON API + the Ember web app. Binds to 127.0.0.1 only."""
from __future__ import annotations

import json
import re
import shutil
import sys
import tempfile
import uuid
from pathlib import Path
from typing import Any, Iterator
from urllib.parse import quote, urlparse

from fastapi import Body, FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from . import config, doctor, exports, sheets, stt
from .assistant import Assistant
from .db import Database, NotFound
from .llm import ChatClient, LLMError, provider_from_settings, providers_in_order
from .tools import APP_TARGETS, Toolbox

LOCAL_HOSTS = {"127.0.0.1", "localhost", "[::1]"}
MB = 1024 * 1024


def _host_of(header: str) -> str:
    if header.startswith("["):
        return header.split("]")[0] + "]"
    return header.rsplit(":", 1)[0]


def _mask(value: str) -> str:
    return ("*" * 8 + value[-4:]) if value else ""


def _attachment(data: bytes, name: str, media_type: str) -> Response:
    return Response(data, media_type=media_type, headers={
        "Content-Disposition": f"attachment; filename=\"{name}\"; filename*=UTF-8''{quote(name)}",
        "X-Ember-Filename": name,
        "Access-Control-Expose-Headers": "X-Ember-Filename",
    })


async def _read_upload(upload: UploadFile, limit_mb: int) -> bytes:
    data = await upload.read(limit_mb * MB + 1)
    if len(data) > limit_mb * MB:
        raise HTTPException(413, f"That file is larger than {limit_mb} MB.")
    if not data:
        raise HTTPException(400, "That file is empty.")
    return data


def validate_settings(changes: dict, current: dict) -> dict:
    out: dict[str, Any] = {}
    for key, value in changes.items():
        if key not in config.DEFAULT_SETTINGS:
            raise HTTPException(400, f"Unknown setting: {key}")
        if key in config.SECRET_KEYS:
            if isinstance(value, str) and value.startswith("********"):
                continue  # masked value sent back unchanged
            value = str(value or "").strip()
        elif key in ("provider", "fallback_provider"):
            if value not in config.PROVIDERS:
                raise HTTPException(400, f"Unknown provider: {value}")
        elif key == "temperature":
            value = min(max(float(value), 0.0), 1.5)
        elif key == "voice_rate":
            value = min(max(float(value), 0.5), 2.0)
        elif key == "history_turns":
            value = min(max(int(value), 1), 50)
        elif key == "wake_word":
            value = str(value).strip().lower()[:30]
        elif key == "assistant_name":
            value = str(value).strip()[:30] or "Ember"
        elif key == "stt_engine":
            if value not in ("browser", "whisper"):
                raise HTTPException(400, "Speech engine must be 'browser' or 'whisper'.")
        elif key == "search_engine":
            if not str(value).startswith(("https://", "http://")) or "{query}" not in str(value):
                raise HTTPException(400, "Search engine must be a web address containing {query}.")
        elif key in ("ollama_base_url", "custom_base_url"):
            if value and not str(value).startswith(("http://", "https://")):
                raise HTTPException(400, "Server address must start with http:// or https://")
            value = str(value).rstrip("/")
        elif key == "app_aliases":
            if not isinstance(value, dict) or not all(isinstance(k, str) and isinstance(v, str)
                                                      for k, v in value.items()):
                raise HTTPException(400, "App shortcuts must be name to path pairs.")
            value = {k.strip().lower(): v.strip() for k, v in value.items() if k.strip() and v.strip()}
        elif key in ("speak_replies", "dry_run_actions", "onboarded", "open_as_app"):
            value = bool(value)
        out[key] = value
    return out


def create_app(db: Database | None = None, assistant: Assistant | None = None,
               allow_test_host: bool = False) -> FastAPI:
    db = db or Database()
    assistant = assistant or Assistant(db, Toolbox(db))
    app = FastAPI(title="Ember", version=config.VERSION, docs_url=None, redoc_url=None)
    app.state.db = db
    app.state.assistant = assistant
    allowed_hosts = LOCAL_HOSTS | ({"testserver"} if allow_test_host else set())

    @app.middleware("http")
    async def local_only(request: Request, call_next):
        # Defends against DNS rebinding and other sites poking the local API.
        host = _host_of(request.headers.get("host") or "")
        if host not in allowed_hosts:
            return JSONResponse({"detail": "Ember only answers on this computer (localhost)."}, status_code=403)
        origin = request.headers.get("origin")
        if origin and request.method not in ("GET", "HEAD", "OPTIONS"):
            if (urlparse(origin).hostname or "") not in {h.strip("[]") for h in allowed_hosts}:
                return JSONResponse({"detail": "Cross-site request blocked."}, status_code=403)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @app.exception_handler(NotFound)
    async def not_found(_req, exc):
        return JSONResponse({"detail": str(exc)}, status_code=404)

    @app.exception_handler(ValueError)
    async def bad_value(_req, exc):
        return JSONResponse({"detail": str(exc)}, status_code=400)

    # ---------------------------------------------------------------- meta
    @app.get("/api/health")
    def health():
        settings = db.get_settings()
        usable = providers_in_order(settings, assistant.probe)
        return {"ok": True, "version": config.VERSION, "name": settings.get("assistant_name"),
                "model_ready": bool(usable), "provider": usable[0].name if usable else "none",
                "model": usable[0].model if usable else "",
                "data_dir": str(config.data_dir()), "stt": stt.status(), "platform": sys.platform,
                "can_quit": getattr(app.state, "server", None) is not None}

    @app.get("/api/doctor")
    def run_doctor(probe: bool = True):
        return {"checks": doctor.run_checks(db, probe_network=probe)}

    @app.get("/api/settings")
    def get_settings():
        s = db.get_settings()
        for key in config.SECRET_KEYS:
            s[key] = _mask(s.get(key, ""))
        s["_providers"] = config.PROVIDERS
        s["_known_apps"] = sorted(APP_TARGETS)
        s["_data_dir"] = str(config.data_dir())
        return s

    @app.put("/api/settings")
    def put_settings(changes: dict = Body(...)):
        clean = validate_settings({k: v for k, v in changes.items() if not k.startswith("_")}, db.get_settings())
        db.update_settings(clean)
        return get_settings()

    @app.post("/api/models")
    def list_models(body: dict = Body(default={})):
        settings = db.get_settings()
        name = body.get("provider") or settings.get("provider")
        if name not in config.PROVIDERS or name == "none":
            raise HTTPException(400, "Choose a provider first.")
        merged = dict(settings)
        if body.get("api_key") and not str(body["api_key"]).startswith("********"):
            merged[f"{name}_api_key"] = body["api_key"]
        if body.get("base_url"):
            merged[f"{name}_base_url"] = body["base_url"]
        provider = provider_from_settings(merged, name)
        if provider is None:
            raise HTTPException(400, "Add your API key first.")
        client = ChatClient(provider, timeout=12)
        try:
            return {"models": client.list_models()}
        except LLMError as exc:
            raise HTTPException(502, f"{exc} {exc.hint}".strip()) from None
        finally:
            client.close()

    # ---------------------------------------------------------------- chat
    @app.post("/api/chat")
    def chat(body: dict = Body(...)):
        text = str(body.get("text", ""))
        cid = body.get("conversation_id") or None
        source = "voice" if body.get("source") == "voice" else "text"
        if cid:
            db.get_conversation(cid)  # 404 before streaming starts

        def stream() -> Iterator[bytes]:
            try:
                for event in assistant.handle(text, cid, source):
                    yield (json.dumps(event, default=str) + "\n").encode()
            except NotFound as exc:
                yield (json.dumps({"type": "error", "error": str(exc), "hint": "Start a new conversation."}) + "\n").encode()
            except Exception as exc:  # never leave the UI hanging on a half-finished stream
                yield (json.dumps({"type": "error", "error": "Something went wrong on my side.",
                                   "hint": f"{exc.__class__.__name__}: {exc}"}) + "\n").encode()

        return StreamingResponse(stream(), media_type="application/x-ndjson",
                                 headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})

    @app.post("/api/transcribe")
    async def transcribe(audio: UploadFile = File(...)):
        if not stt.available():
            raise HTTPException(501, "Offline speech isn't installed. Run: pip install -r requirements-voice.txt")
        data = await _read_upload(audio, 25)
        suffix = Path(audio.filename or "clip.wav").suffix or ".wav"
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(data)
            tmp_path = Path(tmp.name)
        try:
            s = db.get_settings()
            ww = (s.get("wake_word") or s.get("assistant_name") or "Ember").strip().title()
            # A sample sentence in the expected style helps Whisper hear the wake word and app names.
            text = stt.transcribe(tmp_path, s.get("whisper_model", "base.en"),
                                  hint=f"{ww}, open Spotify. {ww}, what's on my calendar today?")
        except stt.STTUnavailable as exc:
            raise HTTPException(501, str(exc)) from None
        except Exception as exc:
            raise HTTPException(500, f"Couldn't transcribe that clip: {exc}") from None
        finally:
            tmp_path.unlink(missing_ok=True)
        return {"text": text}

    # -------------------------------------------------------- conversations
    @app.get("/api/conversations")
    def list_conversations(q: str = "", date_from: str | None = Query(None, alias="from"),
                           date_to: str | None = Query(None, alias="to"), view: str = "active"):
        if view not in ("active", "archived", "pinned", "trash", "all"):
            raise HTTPException(400, "Unknown view")
        return {"conversations": db.list_conversations(q, date_from, date_to, view)}

    @app.post("/api/conversations")
    def create_conversation(body: dict = Body(default={})):
        return db.create_conversation(str(body.get("title") or "New conversation"))

    @app.get("/api/conversations/{cid}")
    def get_conversation(cid: str):
        return {"conversation": db.get_conversation(cid), "messages": db.list_messages(cid)}

    @app.patch("/api/conversations/{cid}")
    def update_conversation(cid: str, body: dict = Body(...)):
        return db.update_conversation(cid, title=body.get("title"), pinned=body.get("pinned"),
                                      archived=body.get("archived"))

    @app.delete("/api/conversations/{cid}")
    def delete_conversation(cid: str):
        return db.delete_conversation(cid)

    @app.post("/api/conversations/{cid}/restore")
    def restore_conversation(cid: str):
        return db.restore_conversation(cid)

    @app.delete("/api/conversations/{cid}/purge")
    def purge_conversation(cid: str):
        db.purge_conversation(cid)
        return {"id": cid, "purged": True}

    @app.get("/api/conversations/{cid}/export")
    def export_conversation(cid: str, format: str = "pdf"):  # noqa: A002
        if format not in ("pdf", "docx", "csv", "md", "json"):
            raise HTTPException(400, "Format must be pdf, docx, csv, md or json.")
        conv = db.get_conversation(cid)
        data = exports.conversation_bytes(conv, db.list_messages(cid), format)
        name = exports.filename("chat", conv["title"], format)
        exports.save_copy(name, data)
        return _attachment(data, name, exports.FORMATS[format])

    @app.patch("/api/messages/{mid}")
    def update_message(mid: int, body: dict = Body(...)):
        content = str(body.get("content", "")).strip()
        if not content:
            raise HTTPException(400, "A message can't be empty.")
        return db.update_message(mid, content)

    @app.delete("/api/messages/{mid}")
    def delete_message(mid: int):
        return db.delete_message(mid)

    @app.post("/api/messages/restore")
    def restore_message(body: dict = Body(...)):
        return db.restore_message(body)

    # --------------------------------------------------------------- events
    @app.get("/api/events")
    def list_events(start: str | None = None, end: str | None = None, q: str = ""):
        return {"events": db.list_events(start, end, q)}

    @app.post("/api/events")
    def create_event(body: dict = Body(...)):
        return db.add_event(str(body.get("title", "")), str(body.get("starts_at", "")), body.get("ends_at") or None,
                            str(body.get("location", "")), str(body.get("notes", "")))

    @app.patch("/api/events/{eid}")
    def update_event(eid: str, body: dict = Body(...)):
        return db.update_event(eid, **{k: body.get(k) for k in ("title", "starts_at", "ends_at", "location", "notes")})

    @app.delete("/api/events/{eid}")
    def delete_event(eid: str):
        return db.delete_event(eid)

    @app.post("/api/events/{eid}/restore")
    def restore_event(eid: str):
        return db.restore_event(eid)

    @app.get("/api/calendar/export")
    def export_events(format: str = "ics", start: str | None = None, end: str | None = None):  # noqa: A002
        if format not in ("ics", "csv", "json"):
            raise HTTPException(400, "Format must be ics, csv or json.")
        data = exports.events_bytes(db.list_events(start, end), format)
        name = exports.filename("calendar", "events", format)
        exports.save_copy(name, data)
        return _attachment(data, name, exports.FORMATS[format])

    @app.post("/api/calendar/import")
    async def import_events(file: UploadFile = File(...)):
        data = await _read_upload(file, 5)
        try:
            parsed = exports.parse_ics(data.decode("utf-8", "replace"))
        except Exception as exc:
            raise HTTPException(400, f"That doesn't look like a calendar file: {exc}") from None
        if not parsed:
            raise HTTPException(400, "No events found in that file. Export an .ics file from your calendar app.")
        existing = {(e["title"], e["starts_at"]) for e in db.list_events()}
        added = 0
        for ev in parsed:
            if (ev["title"], ev["starts_at"]) in existing:
                continue
            try:
                db.add_event(ev["title"], ev["starts_at"], ev.get("ends_at"), ev.get("location", ""), ev.get("notes", ""))
                added += 1
            except ValueError:
                continue
        return {"found": len(parsed), "added": added, "skipped": len(parsed) - added}

    # ---------------------------------------------------------------- notes
    @app.get("/api/notes")
    def list_notes(q: str = "", date_from: str | None = Query(None, alias="from"),
                   date_to: str | None = Query(None, alias="to")):
        return {"notes": db.list_notes(q, date_from, date_to)}

    @app.post("/api/notes")
    def create_note(body: dict = Body(default={})):
        return db.add_note(str(body.get("title", "")), str(body.get("body", "")))

    @app.patch("/api/notes/{nid}")
    def update_note(nid: str, body: dict = Body(...)):
        return db.update_note(nid, body.get("title"), body.get("body"))

    @app.delete("/api/notes/{nid}")
    def delete_note(nid: str):
        return db.delete_note(nid)

    @app.post("/api/notes/{nid}/restore")
    def restore_note(nid: str):
        return db.restore_note(nid)

    @app.get("/api/notes/export")
    def export_notes(format: str = "pdf", ids: str = "", q: str = ""):  # noqa: A002
        if format not in ("pdf", "docx", "csv", "md", "json"):
            raise HTTPException(400, "Format must be pdf, docx, csv, md or json.")
        notes = db.list_notes(q)
        if ids:
            wanted = set(ids.split(","))
            notes = [n for n in notes if n["id"] in wanted]
        if not notes:
            raise HTTPException(404, "No notes to export.")
        title = notes[0]["title"] if len(notes) == 1 else "Notes"
        data = exports.notes_bytes(notes, format, title)
        name = exports.filename("notes", title, format)
        exports.save_copy(name, data)
        return _attachment(data, name, exports.FORMATS[format])

    # ------------------------------------------------------------- activity
    @app.get("/api/actions")
    def list_actions(q: str = "", limit: int = 200):
        return {"actions": db.list_actions(min(limit, 1000), q)}

    # ---------------------------------------------------------- spreadsheets
    @app.post("/api/sheets/check")
    async def sheet_check(file: UploadFile = File(...)):
        name = Path(file.filename or "sheet.xlsx").name
        if Path(name).suffix.lower() not in (".xlsx", ".xlsm"):
            raise HTTPException(400, "Upload an .xlsx or .xlsm file.")
        data = await _read_upload(file, 20)
        folder = config.uploads_dir() / uuid.uuid4().hex
        folder.mkdir(parents=True)
        path = folder / re.sub(r"[^\w.\- ]", "_", name)
        path.write_bytes(data)
        try:
            report = sheets.check(path)
        except Exception as exc:
            shutil.rmtree(folder, ignore_errors=True)
            raise HTTPException(400, f"I couldn't read that workbook: {exc}") from None
        db.log_action("spreadsheet_check", {"file": name}, True, report["summary"])
        return {**report, "upload_id": folder.name, "file": name}

    @app.post("/api/sheets/fix")
    def sheet_fix(body: dict = Body(...)):
        upload_id = re.sub(r"[^a-f0-9]", "", str(body.get("upload_id", "")))
        folder = config.uploads_dir() / upload_id
        if not upload_id or not folder.is_dir():
            raise HTTPException(404, "That upload has expired. Please upload the file again.")
        originals = [p for p in folder.iterdir() if ".fixed" not in p.name]
        if not originals:
            raise HTTPException(404, "Original file is missing. Please upload it again.")
        report = sheets.fix(originals[0])
        db.log_action("spreadsheet_fix", {"file": originals[0].name}, True, report["summary"])
        report["download_url"] = f"/api/sheets/download/{upload_id}/{quote(report['output_name'])}"
        report["file"] = originals[0].name
        report.pop("output", None)
        return report

    @app.get("/api/sheets/download/{upload_id}/{name}")
    def sheet_download(upload_id: str, name: str):
        folder = (config.uploads_dir() / re.sub(r"[^a-f0-9]", "", upload_id)).resolve()
        path = (folder / Path(name).name).resolve()
        if path.parent != folder or not path.is_file():
            raise HTTPException(404, "File not found.")
        return FileResponse(path, filename=path.name,
                            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")

    @app.post("/api/shutdown")
    def shutdown():
        server = getattr(app.state, "server", None)
        if server is None:
            raise HTTPException(409, "Ember isn't running as a server here.")
        server.should_exit = True
        return {"stopping": True}

    # ---------------------------------------------------------------- backup
    @app.get("/api/backup")
    def backup():
        data = json.dumps(db.export_all(), indent=1, default=str).encode()
        name = exports.filename("backup", "all-data", "json")
        exports.save_copy(name, data)
        return _attachment(data, name, "application/json")

    @app.post("/api/backup/import")
    async def import_backup(file: UploadFile = File(...)):
        raw = await _read_upload(file, 50)
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError:
            raise HTTPException(400, "That file isn't valid JSON.") from None
        return {"imported": db.import_all(payload)}

    # ------------------------------------------------------------------ web
    @app.get("/")
    def index():
        return FileResponse(config.WEB_DIR / "index.html", headers={"Cache-Control": "no-cache"})

    @app.get("/sw.js")
    def service_worker():
        return FileResponse(config.WEB_DIR / "sw.js", media_type="text/javascript",
                            headers={"Cache-Control": "no-cache"})

    app.mount("/static", StaticFiles(directory=config.WEB_DIR), name="static")
    return app


def _setup_logging() -> None:
    """With no console (desktop shortcut, pythonw, systemd), write output to ember.log."""
    import logging
    import sys
    if sys.stdout is None or sys.stderr is None or not sys.stdout.isatty():
        log = open(config.log_path(), "a", encoding="utf-8", buffering=1)  # noqa: SIM115
        if sys.stdout is None or not sys.stdout.isatty():
            sys.stdout = log
        if sys.stderr is None or not sys.stderr.isatty():
            sys.stderr = log
    logging.basicConfig(level=logging.WARNING, stream=sys.stderr,
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s")


def open_ui(port: int) -> None:
    from .platform_apps import open_app_window
    import webbrowser
    url = f"http://{config.HOST}:{port}"
    try:
        as_app = Database().get_settings().get("open_as_app", True)
    except Exception:
        as_app = True
    if as_app:
        how = open_app_window(url)
        print(f"  Opened Ember ({how}).")
    else:
        webbrowser.open(url)


def run(port: int = config.DEFAULT_PORT, open_browser: bool = True) -> None:
    import threading

    import uvicorn

    _setup_logging()
    if not doctor.port_free(port):
        print(f"Ember is already running at http://{config.HOST}:{port}.")
        if open_browser:
            open_ui(port)
        return
    app = create_app()
    url = f"http://{config.HOST}:{port}"
    print(f"\n  Ember is running at {url}  (local only, press Ctrl+C to stop)\n  Data: {config.data_dir()}\n")
    server = uvicorn.Server(uvicorn.Config(app, host=config.HOST, port=port, log_level="warning",
                                           log_config=None))
    app.state.server = server
    if open_browser:
        threading.Timer(1.2, lambda: open_ui(port)).start()
    server.run()
