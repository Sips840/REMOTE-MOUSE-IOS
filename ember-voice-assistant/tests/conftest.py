import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


@pytest.fixture(autouse=True)
def isolated_home(tmp_path, monkeypatch):
    monkeypatch.setenv("EMBER_HOME", str(tmp_path / "home"))
    monkeypatch.delenv("NVIDIA_API_KEY", raising=False)
    monkeypatch.delenv("EMBER_DRY_RUN", raising=False)
    # Don't let apps installed on the test machine change results.
    apps = tmp_path / "applications"
    apps.mkdir()
    from ember import platform_apps
    monkeypatch.setattr(platform_apps, "desktop_dirs", lambda: [apps])
    yield tmp_path


@pytest.fixture
def db(tmp_path):
    from ember.db import Database
    return Database(tmp_path / "test.db")


@pytest.fixture
def launched():
    return []


@pytest.fixture
def toolbox(db, launched):
    from ember.tools import Toolbox
    return Toolbox(db, launcher=lambda kind, target: launched.append((kind, target)))
