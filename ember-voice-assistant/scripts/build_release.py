"""Build release archives:
  dist/ember-<version>-linux.tar.gz    (install.sh, start.sh, no Windows files)
  dist/ember-<version>-windows.zip     (Install Ember.cmd, Start Ember.cmd, no shell scripts)
Run from the project folder:  python scripts/build_release.py
"""
from __future__ import annotations

import re
import tarfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = re.search(r'VERSION = "([^"]+)"', (ROOT / "ember/config.py").read_text())[1]
SKIP_PARTS = {"__pycache__", ".pytest_cache", "dist", ".venv", ".git", "build"}
COMMON = ["ember", "tests", "scripts", "README.md", "LICENSE", "pyproject.toml", "requirements.txt",
          "requirements-voice.txt", "requirements-dev.txt", ".gitignore"]
LINUX = COMMON + ["install.sh", "uninstall.sh", "start.sh"]
WINDOWS = COMMON + ["Install Ember.cmd", "Start Ember.cmd", "installers"]
EXECUTABLE = {"install.sh", "uninstall.sh", "start.sh"}


def files(names: list[str]) -> list[Path]:
    out = []
    for name in names:
        p = ROOT / name
        if p.is_dir():
            out += [f for f in sorted(p.rglob("*")) if f.is_file() and not (set(f.relative_to(ROOT).parts) & SKIP_PARTS)
                    and f.suffix not in (".pyc",) and f.suffix != ".egg-info"]
        elif p.exists():
            out.append(p)
    return out


def main() -> None:
    dist = ROOT / "dist"
    dist.mkdir(exist_ok=True)
    top = f"ember-{VERSION}"
    linux = dist / f"{top}-linux.tar.gz"
    with tarfile.open(linux, "w:gz") as tar:
        for f in files(LINUX):
            info = tar.gettarinfo(str(f), arcname=f"{top}/{f.relative_to(ROOT).as_posix()}")
            info.mode = 0o755 if f.name in EXECUTABLE else 0o644
            info.uid = info.gid = 0
            info.uname = info.gname = ""
            with f.open("rb") as fh:
                tar.addfile(info, fh)
    windows = dist / f"{top}-windows.zip"
    with zipfile.ZipFile(windows, "w", zipfile.ZIP_DEFLATED) as z:
        for f in files(WINDOWS):
            z.write(f, f"{top}/{f.relative_to(ROOT).as_posix()}")
    for p in (linux, windows):
        print(f"{p.relative_to(ROOT)}  {p.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
