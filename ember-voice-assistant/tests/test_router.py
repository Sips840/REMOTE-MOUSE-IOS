import pytest

from ember.router import route, strip_wake_word


@pytest.mark.parametrize("text,tool,args", [
    ("Open Spotify", "open_app", {"name": "Spotify"}),
    ("please open excel.", "open_app", {"name": "excel"}),
    ("open Spotify please.", "open_app", {"name": "Spotify"}),
    ("open chrome for me, thanks", "open_app", {"name": "chrome"}),
    ("search for jazz playlists please", "web_search", {"query": "jazz playlists"}),
    ("hey ember, launch calculator", "open_app", {"name": "calculator"}),
    ("open youtube.com", "open_url", {"url": "youtube.com"}),
    ("search for cheap flights to Durban", "web_search", {"query": "cheap flights to Durban"}),
    ("What's on my calendar?", "calendar_list", {"range": "today"}),
    ("what's on my calendar tomorrow", "calendar_list", {"range": "tomorrow"}),
    ("what do I have this week", "calendar_list", {"range": "week"}),
    ("what time is it", "get_time", {}),
    ("take a note that the wifi password is on the fridge", "note_create",
     {"body": "the wifi password is on the fridge"}),
    ("how's my battery", "system_info", {}),
    (r"check C:\Users\me\Documents\Budget.xlsx", "spreadsheet_check", {"path": r"C:\Users\me\Documents\Budget.xlsx"}),
    ('fix my spreadsheet "~/Budget 2026.xlsx"', "spreadsheet_fix", {"path": "~/Budget 2026.xlsx"}),
])
def test_routes(text, tool, args):
    intent = route(text)
    assert intent is not None
    assert intent.tool == tool
    assert intent.args == args


@pytest.mark.parametrize("text", [
    "explain how black holes form",
    "open spotify and play my liked songs",
    "write me a poem",
    "open it",
])
def test_falls_through_to_model(text):
    assert route(text) is None


def test_strip_wake_word():
    assert strip_wake_word("Ember, open Spotify", "ember") == "open Spotify"
    assert strip_wake_word("hey ember what time is it", "ember") == "what time is it"
    assert strip_wake_word("ember", "ember") == "ember"
