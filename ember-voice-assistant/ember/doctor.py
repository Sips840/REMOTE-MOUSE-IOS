"""Health checks shown in the UI (System check) and by `python -m ember doctor`."""
from __future__ import annotations

import importlib.util
import os
import socket
import sys

from . import config, stt
from .db import Database
from .llm import ChatClient, LLMError, provider_from_settings


def _check(name: str, level: str, detail: str, fix: str = "") -> dict:
    return {"name": name, "level": level, "detail": detail, "fix": fix}


def run_checks(db: Database, probe_network: bool = True) -> list[dict]:
    checks = []
    py = sys.version_info
    checks.append(_check("Python", "ok" if py >= (3, 10) else "fail", f"{py.major}.{py.minor}.{py.micro}",
                         "" if py >= (3, 10) else "Install Python 3.10 or newer from python.org"))

    try:
        ok = db.integrity_ok()
        checks.append(_check("Database", "ok" if ok else "fail", str(db.path),
                             "" if ok else "Restore from a backup in Settings > Data"))
    except Exception as exc:
        checks.append(_check("Database", "fail", str(exc), "Check that the data folder is writable"))
    checks.append(_check("Search index", "ok" if db.has_fts else "warn",
                         "Full-text search on" if db.has_fts else "Basic search (FTS5 not available)"))

    for mod, label, fix in [("fpdf", "PDF export", "pip install fpdf2"),
                            ("docx", "Word export", "pip install python-docx"),
                            ("openpyxl", "Spreadsheet doctor", "pip install openpyxl"),
                            ("psutil", "PC status", "pip install psutil")]:
        present = importlib.util.find_spec(mod) is not None
        checks.append(_check(label, "ok" if present else "warn", "Ready" if present else "Not installed",
                             "" if present else fix))

    linux = sys.platform.startswith("linux")
    if stt.available():
        checks.append(_check("Offline speech (Whisper)", "ok", "Installed"))
    else:
        checks.append(_check(
            "Offline speech (Whisper)", "warn" if linux else "info",
            "Recommended on Linux: most Linux browsers have no built-in speech" if linux
            else "Optional, Edge/Chrome speech is used instead",
            "Re-run the installer with --voice (./install.sh --voice)" if linux
            else "Re-run Install Ember.cmd and choose offline speech"))

    settings = db.get_settings()
    primary = settings.get("provider", "none")
    if primary == "nvidia" and not (settings.get("nvidia_api_key") or os.environ.get("NVIDIA_API_KEY")):
        checks.append(_check("Brain (NVIDIA)", "warn", "No API key yet",
                             "Get a free key at build.nvidia.com and paste it in Settings"))
    for name in dict.fromkeys([primary, settings.get("fallback_provider")]):
        if not name or name == "none":
            continue
        p = provider_from_settings(settings, name)
        if p is None:
            continue
        label = f"Brain ({config.PROVIDERS[name]['label'].split(' (')[0]})"
        if not probe_network:
            checks.append(_check(label, "info", f"{p.model} (not tested)"))
            continue
        client = ChatClient(p, timeout=8)
        try:
            models = client.list_models()
            found = p.model in models
            checks.append(_check(label, "ok" if found else "warn",
                                 f"Connected, model {p.model}" + ("" if found else " not found"),
                                 "" if found else (f"Run: ollama pull {p.model}" if name == "ollama"
                                                   else "Pick a model with 'Load models' in Settings")))
        except LLMError as exc:
            checks.append(_check(label, "warn" if name != primary else "fail", str(exc), exc.hint))
        finally:
            client.close()
    return checks


def port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        return s.connect_ex((config.HOST, port)) != 0


def print_report(db: Database) -> int:
    icons = {"ok": "[ok]  ", "warn": "[warn]", "fail": "[FAIL]", "info": "[info]"}
    checks = run_checks(db)
    print(f"{config.APP_NAME} {config.VERSION} system check\nData folder: {config.data_dir()}\n")
    for c in checks:
        print(f"{icons[c['level']]} {c['name']}: {c['detail']}")
        if c["fix"]:
            print(f"        fix: {c['fix']}")
    failed = [c for c in checks if c["level"] == "fail"]
    print("\nAll good." if not failed else f"\n{len(failed)} problem(s) need attention.")
    return 1 if failed else 0
