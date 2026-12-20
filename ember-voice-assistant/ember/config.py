"""Paths, constants and default settings.

Everything Ember stores lives in one data folder so it is easy to back up:
  Windows: %APPDATA%\\Ember
  macOS / Linux: ~/.ember
Override with the EMBER_HOME environment variable.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

APP_NAME = "Ember"
VERSION = "0.1.0"

# Ember is local-first: the server only ever binds to the loopback interface.
HOST = "127.0.0.1"
DEFAULT_PORT = int(os.environ.get("EMBER_PORT", "8765"))

WEB_DIR = Path(__file__).resolve().parent / "web"

PROVIDERS = {
    "nvidia": {
        "label": "NVIDIA (free API key, Nemotron)",
        "base_url": "https://integrate.api.nvidia.com/v1",
        "default_model": "nvidia/nemotron-3.5-lightning-30b-a3b",
        "needs_key": True,
        "key_url": "https://build.nvidia.com",
    },
    "ollama": {
        "label": "Ollama (fully offline, runs on this PC)",
        "base_url": "http://127.0.0.1:11434/v1",
        "default_model": "qwen3:4b",
        "needs_key": False,
        "key_url": "https://ollama.com/download",
    },
    "custom": {
        "label": "Any OpenAI-compatible endpoint",
        "base_url": "http://127.0.0.1:1234/v1",
        "default_model": "local-model",
        "needs_key": False,
        "key_url": "",
    },
    "none": {
        "label": "No model (built-in commands only)",
        "base_url": "",
        "default_model": "",
        "needs_key": False,
        "key_url": "",
    },
}

def _has_whisper() -> bool:
    import importlib.util
    return importlib.util.find_spec("faster_whisper") is not None


DEFAULT_SETTINGS: dict = {
    "assistant_name": "Ember",
    "wake_word": "ember",
    "provider": "nvidia",
    "fallback_provider": "ollama",
    "nvidia_api_key": "",
    "nvidia_model": PROVIDERS["nvidia"]["default_model"],
    "ollama_model": PROVIDERS["ollama"]["default_model"],
    "ollama_base_url": PROVIDERS["ollama"]["base_url"],
    "custom_base_url": PROVIDERS["custom"]["base_url"],
    "custom_model": PROVIDERS["custom"]["default_model"],
    "custom_api_key": "",
    "temperature": 0.4,
    "fast_replies": True,  # ask thinking models to answer directly (quicker, fewer errors)
    "speak_replies": True,
    "voice_name": "",
    "voice_rate": 1.0,
    # "browser" (Chrome/Edge speech) or "whisper" (offline, needs faster-whisper).
    # Linux defaults to Whisper when it is installed: Chromium on Linux has no browser speech.
    "stt_engine": "whisper" if sys.platform.startswith("linux") and _has_whisper() else "browser",
    "whisper_model": "base.en",
    "voice_lock": False,  # only act on phrases that sound like the enrolled voice
    "voice_lock_strictness": "balanced",  # relaxed | balanced | strict
    "voice_lock_threshold": 0.45,  # calibrated when you enroll
    "voice_profile": [],  # voice fingerprint from enrollment (numbers, not audio)
    "search_engine": "https://duckduckgo.com/?q={query}",
    "app_aliases": {},  # {"budget": "C:\\Users\\me\\Documents\\budget.xlsx"}
    "dry_run_actions": False,  # describe PC actions instead of doing them
    "open_as_app": True,  # open Ember in its own window (Chrome/Edge app mode) when possible
    "history_turns": 12,
    "onboarded": False,
}

# Models NVIDIA has retired, and what Ember switches saved settings to instead.
RETIRED_MODELS = {
    "nvidia/llama-3.3-nemotron-super-49b-v1": "nvidia/nemotron-3.5-lightning-30b-a3b",
}

SECRET_KEYS = {"nvidia_api_key", "custom_api_key"}
PRIVATE_KEYS = SECRET_KEYS | {"voice_profile"}  # never sent to the page or put in backups


def data_dir() -> Path:
    env = os.environ.get("EMBER_HOME")
    if env:
        path = Path(env).expanduser()
    elif sys.platform.startswith("win"):
        path = Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming")) / APP_NAME
    elif sys.platform == "darwin":
        path = Path.home() / "Library" / "Application Support" / APP_NAME
    elif (Path.home() / ".ember").is_dir():
        path = Path.home() / ".ember"  # early installs kept data here
    else:
        path = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "ember"
    path.mkdir(parents=True, exist_ok=True)
    return path


def db_path() -> Path:
    return data_dir() / "ember.db"


def exports_dir() -> Path:
    path = data_dir() / "exports"
    path.mkdir(parents=True, exist_ok=True)
    return path


def log_path() -> Path:
    return data_dir() / "ember.log"


def uploads_dir() -> Path:
    path = data_dir() / "uploads"
    path.mkdir(parents=True, exist_ok=True)
    return path
