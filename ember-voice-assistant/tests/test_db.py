import pytest

from ember.db import NotFound


def test_conversation_crud_and_soft_delete(db):
    c = db.create_conversation("Budget help")
    db.add_message(c["id"], "user", "fix my excel budget please")
    db.add_message(c["id"], "assistant", "Done, I fixed cell B7.")
    assert db.get_conversation(c["id"])["message_count"] == 2

    db.update_conversation(c["id"], title="Budget", pinned=True)
    assert db.get_conversation(c["id"])["pinned"] == 1

    db.delete_conversation(c["id"])
    with pytest.raises(NotFound):
        db.get_conversation(c["id"])
    assert [x["id"] for x in db.list_conversations(view="trash")] == [c["id"]]
    db.restore_conversation(c["id"])
    assert db.get_conversation(c["id"])["title"] == "Budget"


def test_search_by_content_title_and_date(db):
    a = db.create_conversation("Music")
    db.add_message(a["id"], "user", "open spotify and play jazz")
    b = db.create_conversation("Work")
    db.add_message(b["id"], "user", "what's on my calendar")
    found = db.list_conversations("jazz")
    assert [x["id"] for x in found] == [a["id"]]
    assert "jazz" in found[0]["snippet"]
    assert [x["id"] for x in db.list_conversations("Work")] == [b["id"]]
    assert db.list_conversations(date_from="2999-01-01") == []


def test_archive_views(db):
    a = db.create_conversation("A")
    db.update_conversation(a["id"], archived=True)
    assert db.list_conversations(view="active") == []
    assert len(db.list_conversations(view="archived")) == 1


def test_message_edit_delete_undo(db):
    c = db.create_conversation()
    m = db.add_message(c["id"], "assistant", "hello")
    db.update_message(m["id"], "hello there")
    assert db.list_conversations("there")[0]["id"] == c["id"]  # FTS updated
    removed = db.delete_message(m["id"])
    assert db.list_messages(c["id"]) == []
    db.restore_message(removed)
    assert db.list_messages(c["id"])[0]["content"] == "hello there"


def test_events_and_notes(db):
    ev = db.add_event("Standup", "2026-12-21T09:00", "2026-12-21T09:15")
    with pytest.raises(ValueError):
        db.add_event("Bad", "2026-12-21T09:00", "2026-12-21T08:00")
    assert len(db.list_events("2026-12-21", "2026-12-22")) == 1
    db.update_event(ev["id"], title="Daily standup")
    db.delete_event(ev["id"])
    assert db.list_events() == []
    db.restore_event(ev["id"])
    assert db.list_events()[0]["title"] == "Daily standup"

    n = db.add_note(body="Buy milk\nand eggs")
    assert n["title"] == "Buy milk"
    db.update_note(n["id"], body="Buy oat milk")
    assert db.list_notes("oat")[0]["id"] == n["id"]


def test_settings_validation(db):
    s = db.update_settings({"wake_word": "nova"})
    assert s["wake_word"] == "nova"
    with pytest.raises(ValueError):
        db.update_settings({"nope": 1})


def test_backup_roundtrip_excludes_secrets(db, tmp_path):
    from ember.db import Database
    db.update_settings({"nvidia_api_key": "nvapi-secret"})
    c = db.create_conversation("Keep me")
    db.add_message(c["id"], "user", "hello")
    db.add_note("N", "body")
    dump = db.export_all()
    assert "nvidia_api_key" not in dump["settings"]
    other = Database(tmp_path / "other.db")
    counts = other.import_all(dump)
    assert counts["conversations"] == 1 and counts["messages"] == 1 and counts["notes"] == 1
    assert other.import_all(dump)["messages"] == 0  # idempotent
    with pytest.raises(ValueError):
        other.import_all({"app": "something else"})


def test_retired_model_is_replaced(db):
    db.update_settings({"nvidia_model": "nvidia/llama-3.3-nemotron-super-49b-v1"})
    assert db.get_settings()["nvidia_model"] == "nvidia/nemotron-3.5-lightning-30b-a3b"
