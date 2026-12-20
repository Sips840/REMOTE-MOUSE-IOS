import sys
from datetime import date, timedelta

import pytest
from openpyxl import Workbook, load_workbook

from ember import sheets


def test_open_app_known_and_unsafe(toolbox, launched):
    r = toolbox.run("open_app", {"name": "Spotify"})
    assert r.ok and launched and "Opening spotify" in r.summary
    r = toolbox.run("open_app", {"name": "../../evil; rm -rf"})
    assert not r.ok
    assert len(launched) == 1


def test_app_alias(db, toolbox, launched):
    db.update_settings({"app_aliases": {"budget": "/home/me/budget.xlsx"}})
    r = toolbox.run("open_app", {"name": "budget"})
    assert r.ok and launched[-1] == ("uri", "/home/me/budget.xlsx")


def test_dry_run(db, toolbox, launched):
    db.update_settings({"dry_run_actions": True})
    r = toolbox.run("open_app", {"name": "excel"})
    assert r.ok and "Practice mode" in r.summary and launched == []


def test_open_url_rejects_other_schemes(toolbox, launched):
    assert not toolbox.run("open_url", {"url": "file:///etc/passwd"}).ok
    assert toolbox.run("open_url", {"url": "github.com"}).ok
    assert launched[-1] == ("url", "https://github.com")


def test_web_search(toolbox, launched):
    assert toolbox.run("web_search", {"query": "rand to dollar"}).ok
    assert "rand+to+dollar" in launched[-1][1]


def test_calendar_tools(db, toolbox):
    assert "clear" in toolbox.run("calendar_list", {"range": "today"}).summary
    start = f"{date.today().isoformat()}T23:30"
    r = toolbox.run("calendar_add", {"title": "Gym", "starts_at": start})
    assert r.ok
    listed = toolbox.run("calendar_list", {"range": "today"})
    assert "1 event" in listed.summary and "Gym" in listed.summary
    eid = listed.data["events"][0]["id"]
    assert toolbox.run("calendar_delete", {"event_id": eid}).ok
    assert toolbox.run("calendar_list", {"range": "bogus"}).ok is False


def test_unknown_tool_and_bad_args_are_logged(db, toolbox):
    assert not toolbox.run("format_disk", {}).ok
    assert not toolbox.run("open_app", {"wrong": 1}).ok
    assert len(db.list_actions()) == 2


def test_notes_and_time(toolbox):
    assert toolbox.run("note_create", {"body": "Call mom"}).ok
    assert "1 note" in toolbox.run("note_search", {"query": "mom"}).summary
    assert toolbox.run("get_time", {}).ok
    assert toolbox.run("system_info", {}).ok


def _budget(path):
    wb = Workbook()
    ws = wb.active
    ws.title = "Budget"
    ws.append(["Monthly budget", "Amount"])
    for name, amount in [("Rent", 1200), ("Groceries", 320), ("Gym", "35 USD"), ("Phone", "R1 200")]:
        ws.append([name, amount])
    ws.append(["Total", "=SUM(B2:B5)"])
    wb.save(path)
    return path


def test_parse_number_text():
    assert sheets.parse_number_text("35 USD") == 35
    assert sheets.parse_number_text("R1 200") == 1200
    assert sheets.parse_number_text("$1,250.50") == 1250.5
    assert sheets.parse_number_text("45%") == 0.45
    assert sheets.parse_number_text("Rent") is None
    assert sheets.parse_number_text(12) is None


def test_spreadsheet_check_and_fix(tmp_path, toolbox):
    path = _budget(tmp_path / "budget.xlsx")
    r = toolbox.run("spreadsheet_check", {"path": str(path)})
    assert r.ok and r.data["text_numbers"] == 2
    assert "B4" in r.summary and "B6" in r.summary
    fixed = toolbox.run("spreadsheet_fix", {"path": str(path)})
    assert fixed.ok
    out = load_workbook(fixed.data["output"])
    assert out["Budget"]["B4"].value == 35 and out["Budget"]["B5"].value == 1200
    assert load_workbook(path)["Budget"]["B4"].value == "35 USD"  # original untouched
    assert sheets.fixed_copy_path(path).name == "budget.fixed-2.xlsx"


def test_spreadsheet_path_validation(toolbox, tmp_path):
    assert not toolbox.run("spreadsheet_check", {"path": str(tmp_path / "missing.xlsx")}).ok
    assert not toolbox.run("spreadsheet_check", {"path": "/etc/passwd"}).ok


def _desktop(folder, file_id, name, exec_line="true", extra=""):
    (folder / f"{file_id}.desktop").write_text(
        f"[Desktop Entry]\nType=Application\nName={name}\nExec={exec_line}\n{extra}"
        f"[Desktop Action new]\nName=Something else\nExec=other\n")


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="Linux app menu")
def test_linux_app_menu_lookup(isolated_home, toolbox, launched):
    apps = isolated_home / "applications"
    _desktop(apps, "com.spotify.Client", "Spotify", "flatpak run com.spotify.Client")
    _desktop(apps, "libreoffice-startcenter", "LibreOffice")
    _desktop(apps, "libreoffice-calc", "LibreOffice Calc", "libreoffice --calc %U")
    _desktop(apps, "hidden-tool", "Secret", extra="NoDisplay=true\n")
    r = toolbox.run("open_app", {"name": "spotify"})
    assert r.ok and launched[-1] == ("desktop", "com.spotify.Client") and r.summary == "Opening Spotify."
    r = toolbox.run("open_app", {"name": "Excel"})
    assert r.ok and launched[-1] == ("desktop", "libreoffice-calc")
    from ember import platform_apps
    assert platform_apps.find_desktop_entry("secret") is None
    assert platform_apps.FIELD_CODES.sub("", "libreoffice --calc %U") == "libreoffice --calc"
