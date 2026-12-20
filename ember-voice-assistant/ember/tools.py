"""Tools Ember can use on your PC.

Every tool returns a ToolResult. Tools never run arbitrary shell commands:
apps are opened through the OS "open" mechanism with a sanitised name, URLs
must be http(s), and spreadsheets are only ever written to a new copy.
"""
from __future__ import annotations

import os
import platform
import re
import shutil
import subprocess
import sys
import urllib.parse
import webbrowser
from dataclasses import asdict, dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Callable

from . import platform_apps
from .db import Database


@dataclass
class ToolResult:
    ok: bool
    summary: str  # one short sentence, safe to speak aloud
    data: Any = None
    next_steps: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return asdict(self)


# Known apps: friendly name -> launch target per platform.
# Windows targets are passed to os.startfile, which understands App Paths
# (excel, winword, chrome) and URI schemes (spotify:, ms-settings:).
APP_TARGETS: dict[str, dict[str, str]] = {
    "spotify": {"win": "spotify:", "mac": "Spotify", "linux": "spotify"},
    "calculator": {"win": "calc", "mac": "Calculator", "linux": "gnome-calculator"},
    "notepad": {"win": "notepad", "mac": "TextEdit", "linux": "gedit"},
    "chrome": {"win": "chrome", "mac": "Google Chrome", "linux": "google-chrome"},
    "edge": {"win": "microsoft-edge:", "mac": "Microsoft Edge", "linux": "microsoft-edge"},
    "firefox": {"win": "firefox", "mac": "Firefox", "linux": "firefox"},
    "excel": {"win": "excel", "mac": "Microsoft Excel", "linux": "libreoffice --calc"},
    "word": {"win": "winword", "mac": "Microsoft Word", "linux": "libreoffice --writer"},
    "powerpoint": {"win": "powerpnt", "mac": "Microsoft PowerPoint", "linux": "libreoffice --impress"},
    "outlook": {"win": "outlook", "mac": "Microsoft Outlook", "linux": "thunderbird"},
    "teams": {"win": "msteams:", "mac": "Microsoft Teams", "linux": "teams"},
    "file explorer": {"win": "explorer", "mac": "Finder", "linux": "nautilus"},
    "settings": {"win": "ms-settings:", "mac": "System Settings", "linux": "gnome-control-center"},
    "vs code": {"win": "code", "mac": "Visual Studio Code", "linux": "code"},
    "terminal": {"win": "wt", "mac": "Terminal", "linux": "gnome-terminal"},
    "paint": {"win": "mspaint", "mac": "Preview", "linux": "gimp"},
    "camera": {"win": "microsoft.windows.camera:", "mac": "Photo Booth", "linux": "cheese"},
    "mail": {"win": "outlookmail:", "mac": "Mail", "linux": "thunderbird"},
    "calendar": {"win": "outlookcal:", "mac": "Calendar", "linux": "gnome-calendar"},
    "whatsapp": {"win": "whatsapp:", "mac": "WhatsApp", "linux": "whatsapp"},
    "discord": {"win": "discord:", "mac": "Discord", "linux": "discord"},
    "slack": {"win": "slack:", "mac": "Slack", "linux": "slack"},
    "task manager": {"win": "taskmgr", "mac": "Activity Monitor", "linux": "gnome-system-monitor"},
}
APP_SYNONYMS = {
    "explorer": "file explorer", "files": "file explorer", "finder": "file explorer",
    "my files": "file explorer", "vscode": "vs code", "visual studio code": "vs code",
    "code": "vs code", "calc": "calculator", "google chrome": "chrome", "browser": "edge",
    "microsoft edge": "edge", "ms word": "word", "microsoft word": "word",
    "microsoft excel": "excel", "ms excel": "excel", "control panel": "settings",
    "system settings": "settings", "music": "spotify", "email": "mail", "cmd": "terminal",
    "command prompt": "terminal", "powershell": "terminal",
}
# Linux: what to look for in the app menu when someone names a Windows app.
LINUX_MENU_NAMES = {
    "excel": ["libreoffice-calc", "LibreOffice Calc", "onlyoffice", "gnumeric"],
    "word": ["libreoffice-writer", "LibreOffice Writer", "onlyoffice", "abiword"],
    "powerpoint": ["libreoffice-impress", "LibreOffice Impress", "onlyoffice"],
    "outlook": ["thunderbird", "evolution", "geary"],
    "mail": ["thunderbird", "evolution", "geary"],
    "file explorer": ["org.gnome.Nautilus", "Files", "dolphin", "thunar", "nemo"],
    "calculator": ["org.gnome.Calculator", "Calculator", "kcalc", "galculator"],
    "settings": ["gnome-control-center", "Settings", "systemsettings"],
    "terminal": ["org.gnome.Terminal", "org.gnome.Console", "Terminal", "konsole", "xfce4-terminal"],
    "task manager": ["gnome-system-monitor", "System Monitor", "plasma-systemmonitor"],
    "paint": ["gimp", "pinta", "krita"],
    "camera": ["org.gnome.Snapshot", "cheese", "Camera"],
    "notepad": ["org.gnome.TextEditor", "gedit", "Text Editor", "kate", "mousepad"],
    "calendar": ["org.gnome.Calendar", "Calendar"],
    "edge": ["microsoft-edge", "Microsoft Edge"],
    "chrome": ["google-chrome", "Google Chrome", "chromium"],
    "vs code": ["code", "Visual Studio Code", "codium"],
}
SAFE_APP_NAME = re.compile(r"^[\w .+\-]{1,60}$", re.UNICODE)


def _platform_key() -> str:
    if sys.platform.startswith("win"):
        return "win"
    if sys.platform == "darwin":
        return "mac"
    return "linux"


class Toolbox:
    """Holds the tool implementations plus their JSON schemas for the model."""

    def __init__(self, db: Database, launcher: Callable[[str, str], None] | None = None):
        self.db = db
        self._launcher = launcher  # injectable for tests

    # ------------------------------------------------------------ dispatch
    def run(self, name: str, args: dict | None, conversation_id: str | None = None) -> ToolResult:
        args = args or {}
        fn = getattr(self, f"tool_{name}", None)
        if fn is None or name not in TOOL_SCHEMAS_BY_NAME:
            result = ToolResult(False, f"I don't have a tool called {name}.")
        else:
            try:
                result = fn(**args)
            except TypeError as exc:
                result = ToolResult(False, f"The {name} tool got unexpected input: {exc}")
            except (ValueError, FileNotFoundError, PermissionError) as exc:
                result = ToolResult(False, str(exc))
            except Exception as exc:  # last-resort guard so one bad tool never crashes a turn
                result = ToolResult(False, f"{name} failed: {exc.__class__.__name__}: {exc}")
        self.db.log_action(name, args, result.ok, result.summary, conversation_id)
        return result

    @property
    def dry_run(self) -> bool:
        return bool(os.environ.get("EMBER_DRY_RUN")) or bool(self.db.get_settings().get("dry_run_actions"))

    def _launch(self, kind: str, target: str) -> None:
        """kind is 'uri' (URL or shell target) or 'app' (application name)."""
        if self._launcher:
            self._launcher(kind, target)
            return
        plat = _platform_key()
        if kind == "url":
            webbrowser.open(target, new=2)
        elif plat == "win":
            try:
                os.startfile(target)  # type: ignore[attr-defined]
            except OSError:
                shortcut = find_start_menu_shortcut(target) if kind == "app" else None
                if not shortcut:
                    raise
                os.startfile(str(shortcut))  # type: ignore[attr-defined]
        elif plat == "mac":
            if kind == "app":
                subprocess.Popen(["open", "-a", target])
            else:
                subprocess.Popen(["open", target])
        else:
            quiet = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL, "start_new_session": True}
            if kind == "app":
                parts = target.split()
                if not shutil.which(parts[0]):
                    raise FileNotFoundError(f"{parts[0]} is not installed")
                subprocess.Popen(parts, **quiet)
            elif shutil.which("xdg-open"):
                subprocess.Popen(["xdg-open", target], **quiet)
            else:
                raise FileNotFoundError("xdg-open is not available")

    # ---------------------------------------------------------------- apps
    def resolve_app(self, name: str) -> tuple[str, str, str]:
        """Return (display_name, kind, target) for an app name."""
        clean = name.strip().strip(".!?").lower()
        clean = re.sub(r"^(the|my)\s+", "", clean)
        clean = re.sub(r"\s+(app|application|program)$", "", clean)
        aliases = {k.lower(): v for k, v in (self.db.get_settings().get("app_aliases") or {}).items()}
        if clean in aliases:
            target = str(aliases[clean])
            kind = "url" if target.startswith(("http://", "https://")) else "path"
            return clean, kind, target
        key = APP_SYNONYMS.get(clean, clean)
        if key in APP_TARGETS:
            target = APP_TARGETS[key][_platform_key()]
            kind = "uri" if target.endswith(":") else "app"
            return key, kind, target
        if not SAFE_APP_NAME.match(clean) or clean.startswith((".", "-")):
            raise ValueError(f"'{name}' doesn't look like an app name I can open safely.")
        return clean, "app", clean

    def tool_open_app(self, name: str) -> ToolResult:
        display, kind, target = self.resolve_app(name)
        entry = None
        if kind == "app" and _platform_key() == "linux":
            # Find it the way the app menu does (.desktop entries, Flatpak, Snap).
            entries = platform_apps.list_desktop_entries()
            for candidate in [display, *LINUX_MENU_NAMES.get(display, []), target.split()[0]]:
                entry = platform_apps.find_desktop_entry(candidate, entries)
                if entry:
                    break
            if entry:
                display = entry.name
        if self.dry_run:
            return ToolResult(True, f"(Practice mode) I would open {display}.", {"target": target, "kind": kind})
        if entry is not None:
            try:
                if self._launcher:
                    self._launcher("desktop", entry.id)
                else:
                    platform_apps.launch_desktop_entry(entry)
                return ToolResult(True, f"Opening {entry.name}.", {"desktop_entry": entry.id, "kind": "desktop"})
            except OSError:
                pass  # fall back to running the command directly
        try:
            self._launch("url" if kind == "url" else ("app" if kind == "app" else "uri"), target)
        except (OSError, FileNotFoundError) as exc:
            return ToolResult(
                False,
                f"I couldn't open {display}. Is it installed?",
                {"target": target, "error": str(exc)},
                ["Add a shortcut for it in Settings > App shortcuts"],
            )
        return ToolResult(True, f"Opening {display}.", {"target": target, "kind": kind})

    def tool_open_url(self, url: str) -> ToolResult:
        url = url.strip()
        if not re.match(r"^https?://", url, re.I):
            if re.match(r"^[\w\-]+(\.[\w\-]+)+(/.*)?$", url):
                url = "https://" + url
            else:
                raise ValueError("I can only open web addresses that start with http or https.")
        parsed = urllib.parse.urlparse(url)
        if not parsed.netloc:
            raise ValueError("That web address looks incomplete.")
        if self.dry_run:
            return ToolResult(True, f"(Practice mode) I would open {parsed.netloc}.", {"url": url})
        self._launch("url", url)
        return ToolResult(True, f"Opening {parsed.netloc}.", {"url": url})

    def tool_web_search(self, query: str) -> ToolResult:
        if not query.strip():
            raise ValueError("What should I search for?")
        template = self.db.get_settings().get("search_engine") or "https://duckduckgo.com/?q={query}"
        url = template.replace("{query}", urllib.parse.quote_plus(query.strip()))
        if self.dry_run:
            return ToolResult(True, f"(Practice mode) I would search the web for {query}.", {"url": url})
        self._launch("url", url)
        return ToolResult(True, f"Searching the web for {query}.", {"url": url})

    # ---------------------------------------------------------- date / time
    def tool_get_time(self) -> ToolResult:
        now = datetime.now()
        return ToolResult(
            True,
            f"It's {now.strftime('%I:%M %p').lstrip('0')} on {now.strftime('%A, %d %B %Y')}.",
            {"iso": now.isoformat(timespec="minutes")},
        )

    # -------------------------------------------------------------- calendar
    @staticmethod
    def _range_bounds(range_: str) -> tuple[date, date, str]:
        today = date.today()
        r = (range_ or "today").strip().lower()
        if r == "today":
            return today, today + timedelta(days=1), "today"
        if r == "tomorrow":
            t = today + timedelta(days=1)
            return t, t + timedelta(days=1), "tomorrow"
        if r in ("week", "this week", "next 7 days"):
            return today, today + timedelta(days=7), "in the next 7 days"
        if r in ("month", "this month", "next 30 days"):
            return today, today + timedelta(days=30), "in the next 30 days"
        try:
            d = date.fromisoformat(r[:10])
        except ValueError:
            raise ValueError("Calendar range should be today, tomorrow, week, month or a date like 2026-12-24.")
        return d, d + timedelta(days=1), f"on {d.strftime('%A %d %B')}"

    def tool_calendar_list(self, range: str = "today") -> ToolResult:  # noqa: A002 (schema name)
        start, end, label = self._range_bounds(range)
        events = self.db.list_events(start.isoformat(), end.isoformat())
        if not events:
            return ToolResult(True, f"Your calendar is clear {label}.", {"events": []},
                              ["Say 'add a meeting tomorrow at 10' to book something"])
        parts = []
        for ev in events[:6]:
            when = datetime.fromisoformat(ev["starts_at"])
            stamp = when.strftime("%I:%M %p").lstrip("0")
            if (end - start).days > 1:
                stamp = when.strftime("%a ") + stamp
            parts.append(f"{ev['title']} at {stamp}")
        more = f", plus {len(events) - 6} more" if len(events) > 6 else ""
        n = len(events)
        return ToolResult(True, f"You have {n} event{'s' if n != 1 else ''} {label}: " + "; ".join(parts) + more + ".",
                          {"events": events})

    def tool_calendar_add(self, title: str, starts_at: str, ends_at: str | None = None,
                          location: str = "", notes: str = "") -> ToolResult:
        start = datetime.fromisoformat(starts_at)
        if not ends_at:
            ends_at = (start + timedelta(hours=1)).isoformat(timespec="minutes")
        ev = self.db.add_event(title, start.isoformat(timespec="minutes"), ends_at, location, notes)
        when = start.strftime("%A %d %B at %I:%M %p").replace(" 0", " ")
        return ToolResult(True, f"Added {ev['title']} on {when}.", {"event": ev}, ["Open Calendar to edit it"])

    def tool_calendar_delete(self, event_id: str) -> ToolResult:
        ev = self.db.get_event(event_id)
        self.db.delete_event(event_id)
        return ToolResult(True, f"Removed {ev['title']} from your calendar.", {"event": ev},
                          ["You can undo this from the Calendar panel"])

    # ----------------------------------------------------------------- notes
    def tool_note_create(self, body: str, title: str = "") -> ToolResult:
        if not body.strip():
            raise ValueError("The note is empty.")
        note = self.db.add_note(title, body.strip())
        return ToolResult(True, f"Saved a note: {note['title']}.", {"note": note})

    def tool_note_search(self, query: str) -> ToolResult:
        notes = self.db.list_notes(query)
        if not notes:
            return ToolResult(True, f"I didn't find any notes about {query}.", {"notes": []})
        titles = ", ".join(n["title"] for n in notes[:5])
        return ToolResult(True, f"I found {len(notes)} note{'s' if len(notes) != 1 else ''}: {titles}.",
                          {"notes": notes[:20]})

    # ---------------------------------------------------------------- system
    def tool_system_info(self) -> ToolResult:
        info: dict[str, Any] = {"os": f"{platform.system()} {platform.release()}", "machine": platform.node()}
        try:
            import psutil
        except ImportError:
            return ToolResult(True, f"You're on {info['os']}.", info)
        info["cpu_percent"] = psutil.cpu_percent(interval=0.3)
        vm = psutil.virtual_memory()
        info["memory_percent"] = vm.percent
        info["memory_total_gb"] = round(vm.total / 1e9, 1)
        disk = psutil.disk_usage(str(Path.home().anchor or "/"))
        info["disk_free_gb"] = round(disk.free / 1e9, 1)
        battery = None
        try:
            battery = psutil.sensors_battery()
        except Exception:
            pass
        parts = [f"CPU at {info['cpu_percent']:.0f} percent", f"memory at {info['memory_percent']:.0f} percent",
                 f"{info['disk_free_gb']} gigabytes free on disk"]
        if battery is not None:
            info["battery_percent"] = battery.percent
            info["plugged_in"] = battery.power_plugged
            parts.append(f"battery at {battery.percent:.0f} percent"
                         + (" and charging" if battery.power_plugged else ""))
        return ToolResult(True, "Your PC: " + ", ".join(parts) + ".", info)

    # ----------------------------------------------------------- spreadsheets
    def tool_spreadsheet_check(self, path: str) -> ToolResult:
        from . import sheets
        report = sheets.check(_safe_sheet_path(path))
        return ToolResult(True, report["summary"], report,
                          ["Say 'fix it' to save a corrected copy"] if report["fixable"] else [])

    def tool_spreadsheet_fix(self, path: str) -> ToolResult:
        from . import sheets
        report = sheets.fix(_safe_sheet_path(path))
        return ToolResult(True, report["summary"], report,
                          ["Open the fixed copy in Excel", "Your original file was not changed"])


def find_start_menu_shortcut(name: str) -> Path | None:
    """Windows: find an installed app's Start menu shortcut by name (best match)."""
    roots = [
        Path(os.environ.get("APPDATA", "")) / "Microsoft/Windows/Start Menu/Programs",
        Path(os.environ.get("PROGRAMDATA", "C:/ProgramData")) / "Microsoft/Windows/Start Menu/Programs",
    ]
    wanted = name.lower().strip()
    best: tuple[int, Path] | None = None
    for root in roots:
        if not root.is_dir():
            continue
        for lnk in root.rglob("*.lnk"):
            stem = lnk.stem.lower()
            if "uninstall" in stem or wanted not in stem:
                continue
            score = 0 if stem == wanted else (1 if stem.startswith(wanted) else 2)
            if best is None or (score, len(stem)) < (best[0], len(best[1].stem)):
                best = (score, lnk)
    return best[1] if best else None


def _safe_sheet_path(path: str) -> Path:
    p = Path(os.path.expandvars(path.strip().strip('"'))).expanduser()
    if not p.is_absolute():
        p = Path.home() / p
    p = p.resolve()
    if p.suffix.lower() not in (".xlsx", ".xlsm"):
        raise ValueError("I can check .xlsx or .xlsm spreadsheets.")
    if not p.exists():
        raise FileNotFoundError(f"I couldn't find {p.name}. Try dropping it into the Spreadsheet panel instead.")
    return p


def _schema(name: str, description: str, properties: dict | None = None, required: list[str] | None = None) -> dict:
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": {"type": "object", "properties": properties or {}, "required": required or []},
        },
    }


TOOL_SCHEMAS = [
    _schema("open_app", "Open an application on the user's PC, e.g. Spotify, Excel, Chrome, Calculator.",
            {"name": {"type": "string", "description": "App name as the user said it"}}, ["name"]),
    _schema("open_url", "Open a website in the default browser.",
            {"url": {"type": "string", "description": "Full URL or domain, e.g. youtube.com"}}, ["url"]),
    _schema("web_search", "Search the web in the user's browser.",
            {"query": {"type": "string"}}, ["query"]),
    _schema("get_time", "Get the current local date and time."),
    _schema("calendar_list", "List the user's calendar events.",
            {"range": {"type": "string",
                       "description": "today, tomorrow, week, month, or a date YYYY-MM-DD"}}),
    _schema("calendar_add", "Add an event to the user's calendar. Resolve relative dates using the current date.",
            {"title": {"type": "string"},
             "starts_at": {"type": "string", "description": "Local start time, ISO format YYYY-MM-DDTHH:MM"},
             "ends_at": {"type": "string", "description": "Optional local end time, ISO format"},
             "location": {"type": "string"}, "notes": {"type": "string"}},
            ["title", "starts_at"]),
    _schema("calendar_delete", "Delete a calendar event by id (get ids from calendar_list first).",
            {"event_id": {"type": "string"}}, ["event_id"]),
    _schema("note_create", "Save a note for the user.",
            {"body": {"type": "string"}, "title": {"type": "string"}}, ["body"]),
    _schema("note_search", "Search the user's saved notes.", {"query": {"type": "string"}}, ["query"]),
    _schema("system_info", "Report CPU, memory, disk and battery status of the PC."),
    _schema("spreadsheet_check", "Find problems such as #VALUE! errors or numbers stored as text in an Excel file.",
            {"path": {"type": "string", "description": "Path to the .xlsx file"}}, ["path"]),
    _schema("spreadsheet_fix", "Save a corrected copy of an Excel file (numbers stored as text become numbers).",
            {"path": {"type": "string", "description": "Path to the .xlsx file"}}, ["path"]),
]
TOOL_SCHEMAS_BY_NAME = {s["function"]["name"]: s for s in TOOL_SCHEMAS}
