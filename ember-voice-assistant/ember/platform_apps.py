"""Platform helpers: find and launch installed apps, and open Ember in its own window.

Linux: apps are found the way your app menu finds them, through .desktop
entries (system, user, Flatpak and Snap), and launched with gtk-launch,
gio or the entry's Exec line.
Windows: apps are found through Start menu shortcuts (see tools.py).
"""
from __future__ import annotations

import os
import re
import shlex
import shutil
import subprocess
import sys
import webbrowser
from dataclasses import dataclass
from pathlib import Path

FIELD_CODES = re.compile(r"\s*%[fFuUdDnNickvm]")


@dataclass
class DesktopEntry:
    id: str
    path: Path
    name: str
    exec: str
    generic_name: str = ""
    keywords: str = ""


def desktop_dirs() -> list[Path]:
    home = Path.home()
    data_home = Path(os.environ.get("XDG_DATA_HOME") or home / ".local/share")
    data_dirs = [Path(p) for p in (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":") if p]
    dirs = [data_home / "applications"] + [d / "applications" for d in data_dirs] + [
        home / ".local/share/flatpak/exports/share/applications",
        Path("/var/lib/flatpak/exports/share/applications"),
        Path("/var/lib/snapd/desktop/applications"),
    ]
    seen, out = set(), []
    for d in dirs:
        if d not in seen and d.is_dir():
            seen.add(d)
            out.append(d)
    return out


def parse_desktop_file(path: Path) -> DesktopEntry | None:
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    fields: dict[str, str] = {}
    in_main = False
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("["):
            in_main = line == "[Desktop Entry]"
            continue
        if in_main and "=" in line and not line.startswith("#"):
            key, value = line.split("=", 1)
            fields.setdefault(key.strip(), value.strip())  # first (untranslated) value wins
    if fields.get("Type", "Application") != "Application":
        return None
    if fields.get("NoDisplay", "").lower() == "true" or fields.get("Hidden", "").lower() == "true":
        return None
    if not fields.get("Name") or not fields.get("Exec"):
        return None
    return DesktopEntry(id=path.stem, path=path, name=fields["Name"], exec=fields["Exec"],
                        generic_name=fields.get("GenericName", ""), keywords=fields.get("Keywords", ""))


def list_desktop_entries() -> list[DesktopEntry]:
    entries: dict[str, DesktopEntry] = {}
    for d in desktop_dirs():
        for path in sorted(d.glob("*.desktop")):
            if path.stem in entries:
                continue  # earlier directories (user) override later ones (system)
            entry = parse_desktop_file(path)
            if entry:
                entries[path.stem] = entry
    return list(entries.values())


def find_desktop_entry(name: str, entries: list[DesktopEntry] | None = None) -> DesktopEntry | None:
    wanted = name.lower().strip()
    if not wanted:
        return None
    best: tuple[int, int, DesktopEntry] | None = None
    for e in entries if entries is not None else list_desktop_entries():
        n = e.name.lower()
        last_id_part = e.id.lower().split(".")[-1]
        if n == wanted or last_id_part == wanted or e.id.lower() == wanted:
            score = 0
        elif n.startswith(wanted) or last_id_part.startswith(wanted):
            score = 1
        elif re.search(rf"\b{re.escape(wanted)}\b", n):
            score = 2
        elif wanted in e.generic_name.lower() or wanted in [k.strip().lower() for k in e.keywords.split(";")]:
            score = 3
        else:
            continue
        cand = (score, len(n), e)
        if best is None or cand[:2] < best[:2]:
            best = cand
    return best[2] if best else None


def launch_desktop_entry(entry: DesktopEntry) -> None:
    quiet = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL, "start_new_session": True}
    if shutil.which("gtk-launch"):
        try:
            subprocess.Popen(["gtk-launch", entry.id], **quiet)
            return
        except OSError:
            pass
    if shutil.which("gio"):
        try:
            subprocess.Popen(["gio", "launch", str(entry.path)], **quiet)
            return
        except OSError:
            pass
    argv = shlex.split(FIELD_CODES.sub("", entry.exec))
    if not argv:
        raise OSError(f"{entry.name} has no command to run")
    subprocess.Popen(argv, **quiet)


# --------------------------------------------------------------- app window
def _browser_candidates() -> list[str]:
    if sys.platform.startswith("win"):
        roots = [os.environ.get(k, "") for k in ("PROGRAMFILES(X86)", "PROGRAMFILES", "LOCALAPPDATA")]
        rel = [r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe",
               r"BraveSoftware\Brave-Browser\Application\brave.exe"]
        return [str(Path(r) / p) for r in roots if r for p in rel if (Path(r) / p).exists()]
    if sys.platform == "darwin":
        apps = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
                "/Applications/Chromium.app/Contents/MacOS/Chromium"]
        return [a for a in apps if Path(a).exists()]
    names = ["google-chrome", "google-chrome-stable", "microsoft-edge", "microsoft-edge-stable",
             "brave-browser", "chromium", "chromium-browser"]
    return [p for p in (shutil.which(n) for n in names) if p]


def open_app_window(url: str) -> str:
    """Open Ember in a chrome-less app window when a Chromium-based browser exists.
    Chrome and Edge also have working browser speech; plain Chromium on Linux usually doesn't.
    Returns a short description of what was opened."""
    if os.environ.get("EMBER_BROWSER") == "default":
        webbrowser.open(url)
        return "default browser"
    for browser in _browser_candidates():
        try:
            subprocess.Popen([browser, f"--app={url}", "--new-window"], stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, start_new_session=True)
            return Path(browser).stem
        except OSError:
            continue
    webbrowser.open(url)
    return "default browser"
