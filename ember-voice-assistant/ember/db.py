"""SQLite storage: conversations, messages, calendar events, notes, settings, action log.

Deletes are soft (deleted_at is set) so every delete can be undone from the UI.
Soft-deleted rows are purged for good after TRASH_DAYS.
Full-text search uses SQLite FTS5 when available and falls back to LIKE.
"""
from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

from . import config

TRASH_DAYS = 30
SCHEMA_VERSION = 1


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def new_id() -> str:
    return uuid.uuid4().hex[:16]


SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT 'New conversation',
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
    content TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'text',
    tool_name TEXT,
    tool_payload TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, id);

CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    starts_at TEXT NOT NULL,
    ends_at TEXT,
    location TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_start ON events(starts_at);

CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT 'Untitled note',
    body TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS action_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT,
    tool TEXT NOT NULL,
    args TEXT NOT NULL,
    ok INTEGER NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
"""

FTS_SCHEMA = """
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
    content, content='messages', content_rowid='id'
);
CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content);
END;
CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.id, old.content);
END;
CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF content ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.id, old.content);
  INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content);
END;
"""


class NotFound(Exception):
    pass


def _row(row: sqlite3.Row | None) -> dict | None:
    return dict(row) if row is not None else None


class Database:
    def __init__(self, path: Path | str | None = None):
        self.path = Path(path) if path else config.db_path()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self.has_fts = False
        self._init()

    # ------------------------------------------------------------------ core
    @contextmanager
    def conn(self) -> Iterator[sqlite3.Connection]:
        con = sqlite3.connect(self.path, timeout=15)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA foreign_keys = ON")
        try:
            with self._lock:
                yield con
                con.commit()
        except Exception:
            con.rollback()
            raise
        finally:
            con.close()

    def _init(self) -> None:
        with self.conn() as con:
            con.execute("PRAGMA journal_mode = WAL")
            con.executescript(SCHEMA)
            try:
                con.executescript(FTS_SCHEMA)
                self.has_fts = True
            except sqlite3.OperationalError:
                self.has_fts = False
            con.execute(
                "INSERT OR IGNORE INTO meta(key, value) VALUES ('schema_version', ?)",
                (str(SCHEMA_VERSION),),
            )
        self.purge_trash()

    def integrity_ok(self) -> bool:
        with self.conn() as con:
            return con.execute("PRAGMA integrity_check").fetchone()[0] == "ok"

    def purge_trash(self, days: int = TRASH_DAYS) -> int:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat(timespec="seconds")
        removed = 0
        with self.conn() as con:
            for table in ("conversations", "events", "notes"):
                cur = con.execute(
                    f"DELETE FROM {table} WHERE deleted_at IS NOT NULL AND deleted_at < ?", (cutoff,)
                )
                removed += cur.rowcount
        return removed

    # -------------------------------------------------------------- settings
    def get_settings(self) -> dict:
        settings = json.loads(json.dumps(config.DEFAULT_SETTINGS))
        with self.conn() as con:
            for row in con.execute("SELECT key, value FROM settings"):
                try:
                    settings[row["key"]] = json.loads(row["value"])
                except json.JSONDecodeError:
                    continue
        for key in ("nvidia_model", "custom_model", "ollama_model"):
            settings[key] = config.RETIRED_MODELS.get(settings.get(key), settings.get(key))
        return settings

    def update_settings(self, changes: dict) -> dict:
        allowed = set(config.DEFAULT_SETTINGS)
        with self.conn() as con:
            for key, value in changes.items():
                if key not in allowed:
                    raise ValueError(f"Unknown setting: {key}")
                con.execute(
                    "INSERT INTO settings(key, value) VALUES (?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (key, json.dumps(value)),
                )
        return self.get_settings()

    # --------------------------------------------------------- conversations
    def create_conversation(self, title: str = "New conversation") -> dict:
        cid, ts = new_id(), now_iso()
        with self.conn() as con:
            con.execute(
                "INSERT INTO conversations(id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
                (cid, title.strip() or "New conversation", ts, ts),
            )
        return self.get_conversation(cid)

    def get_conversation(self, cid: str, include_deleted: bool = False) -> dict:
        with self.conn() as con:
            row = con.execute(
                "SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count "
                "FROM conversations c WHERE c.id = ?",
                (cid,),
            ).fetchone()
        conv = _row(row)
        if conv is None or (conv["deleted_at"] and not include_deleted):
            raise NotFound(f"Conversation {cid} not found")
        return conv

    def list_conversations(
        self,
        query: str = "",
        date_from: str | None = None,
        date_to: str | None = None,
        view: str = "active",  # active | archived | pinned | trash | all
        limit: int = 200,
    ) -> list[dict]:
        where, params = [], []
        if view == "trash":
            where.append("c.deleted_at IS NOT NULL")
        else:
            where.append("c.deleted_at IS NULL")
            if view == "active":
                where.append("c.archived = 0")
            elif view == "archived":
                where.append("c.archived = 1")
            elif view == "pinned":
                where.append("c.pinned = 1")
        if date_from:
            where.append("substr(c.updated_at, 1, 10) >= ?")
            params.append(date_from[:10])
        if date_to:
            where.append("substr(c.updated_at, 1, 10) <= ?")
            params.append(date_to[:10])

        snippet_sql = "NULL AS snippet"
        if query.strip():
            q = query.strip()
            if self.has_fts:
                fts_q = " ".join('"' + t.replace('"', "") + '"*' for t in q.split() if t.replace('"', ""))
                where.append(
                    "(c.title LIKE ? OR c.id IN (SELECT m.conversation_id FROM messages m "
                    "JOIN messages_fts f ON f.rowid = m.id WHERE messages_fts MATCH ?))"
                )
                params += [f"%{q}%", fts_q or '""']
            else:
                where.append(
                    "(c.title LIKE ? OR c.id IN (SELECT conversation_id FROM messages WHERE content LIKE ?))"
                )
                params += [f"%{q}%", f"%{q}%"]
            snippet_sql = (
                "(SELECT substr(m.content, max(1, instr(lower(m.content), lower(?)) - 30), 120) "
                "FROM messages m WHERE m.conversation_id = c.id AND instr(lower(m.content), lower(?)) > 0 "
                "ORDER BY m.id DESC LIMIT 1) AS snippet"
            )
            params = [q, q] + params
        sql = (
            f"SELECT c.*, {snippet_sql}, "
            "(SELECT COUNT(*) FROM messages m2 WHERE m2.conversation_id = c.id) AS message_count, "
            "(SELECT substr(content, 1, 140) FROM messages m3 WHERE m3.conversation_id = c.id "
            " AND m3.role != 'tool' ORDER BY m3.id DESC LIMIT 1) AS preview "
            f"FROM conversations c WHERE {' AND '.join(where)} "
            "ORDER BY c.pinned DESC, c.updated_at DESC LIMIT ?"
        )
        params.append(limit)
        with self.conn() as con:
            return [dict(r) for r in con.execute(sql, params)]

    def update_conversation(self, cid: str, **fields: Any) -> dict:
        self.get_conversation(cid)
        allowed = {"title", "pinned", "archived"}
        sets, params = [], []
        for key, value in fields.items():
            if key not in allowed or value is None:
                continue
            if key == "title":
                value = str(value).strip()[:200] or "Untitled"
            if key in ("pinned", "archived"):
                value = 1 if value else 0
            sets.append(f"{key} = ?")
            params.append(value)
        if sets:
            sets.append("updated_at = ?")
            params += [now_iso(), cid]
            with self.conn() as con:
                con.execute(f"UPDATE conversations SET {', '.join(sets)} WHERE id = ?", params)
        return self.get_conversation(cid)

    def touch_conversation(self, cid: str) -> None:
        with self.conn() as con:
            con.execute("UPDATE conversations SET updated_at = ? WHERE id = ?", (now_iso(), cid))

    def delete_conversation(self, cid: str) -> dict:
        self.get_conversation(cid)
        with self.conn() as con:
            con.execute("UPDATE conversations SET deleted_at = ? WHERE id = ?", (now_iso(), cid))
        return {"id": cid, "deleted": True}

    def restore_conversation(self, cid: str) -> dict:
        with self.conn() as con:
            cur = con.execute("UPDATE conversations SET deleted_at = NULL WHERE id = ?", (cid,))
        if cur.rowcount == 0:
            raise NotFound(f"Conversation {cid} not found")
        return self.get_conversation(cid)

    def purge_conversation(self, cid: str) -> None:
        with self.conn() as con:
            con.execute("DELETE FROM conversations WHERE id = ?", (cid,))

    # -------------------------------------------------------------- messages
    def add_message(
        self,
        cid: str,
        role: str,
        content: str,
        source: str = "text",
        tool_name: str | None = None,
        tool_payload: Any = None,
    ) -> dict:
        ts = now_iso()
        payload = json.dumps(tool_payload, default=str) if tool_payload is not None else None
        with self.conn() as con:
            cur = con.execute(
                "INSERT INTO messages(conversation_id, role, content, source, tool_name, tool_payload, "
                "created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (cid, role, content, source, tool_name, payload, ts, ts),
            )
            con.execute("UPDATE conversations SET updated_at = ? WHERE id = ?", (ts, cid))
            mid = cur.lastrowid
        return self.get_message(mid)

    def get_message(self, mid: int) -> dict:
        with self.conn() as con:
            row = con.execute("SELECT * FROM messages WHERE id = ?", (mid,)).fetchone()
        if row is None:
            raise NotFound(f"Message {mid} not found")
        return self._decode_message(row)

    @staticmethod
    def _decode_message(row: sqlite3.Row) -> dict:
        msg = dict(row)
        if msg.get("tool_payload"):
            try:
                msg["tool_payload"] = json.loads(msg["tool_payload"])
            except json.JSONDecodeError:
                pass
        return msg

    def list_messages(self, cid: str) -> list[dict]:
        with self.conn() as con:
            rows = con.execute(
                "SELECT * FROM messages WHERE conversation_id = ? ORDER BY id", (cid,)
            ).fetchall()
        return [self._decode_message(r) for r in rows]

    def update_message(self, mid: int, content: str) -> dict:
        msg = self.get_message(mid)
        with self.conn() as con:
            con.execute(
                "UPDATE messages SET content = ?, updated_at = ? WHERE id = ?", (content, now_iso(), mid)
            )
        self.touch_conversation(msg["conversation_id"])
        return self.get_message(mid)

    def delete_message(self, mid: int) -> dict:
        msg = self.get_message(mid)
        with self.conn() as con:
            con.execute("DELETE FROM messages WHERE id = ?", (mid,))
        return msg  # returned so the UI can offer "Undo" by re-inserting it

    def restore_message(self, msg: dict) -> dict:
        with self.conn() as con:
            con.execute(
                "INSERT INTO messages(id, conversation_id, role, content, source, tool_name, tool_payload, "
                "created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    msg["id"], msg["conversation_id"], msg["role"], msg["content"], msg.get("source", "text"),
                    msg.get("tool_name"),
                    json.dumps(msg["tool_payload"]) if msg.get("tool_payload") is not None else None,
                    msg["created_at"], msg.get("updated_at", msg["created_at"]),
                ),
            )
        return self.get_message(msg["id"])

    # ---------------------------------------------------------------- events
    def add_event(self, title: str, starts_at: str, ends_at: str | None = None,
                  location: str = "", notes: str = "") -> dict:
        if not title.strip():
            raise ValueError("Event title is required")
        _parse_local(starts_at)
        if ends_at:
            if _parse_local(ends_at) < _parse_local(starts_at):
                raise ValueError("Event end must be after its start")
        eid, ts = new_id(), now_iso()
        with self.conn() as con:
            con.execute(
                "INSERT INTO events(id, title, starts_at, ends_at, location, notes, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (eid, title.strip(), starts_at, ends_at, location, notes, ts, ts),
            )
        return self.get_event(eid)

    def get_event(self, eid: str, include_deleted: bool = False) -> dict:
        with self.conn() as con:
            row = con.execute("SELECT * FROM events WHERE id = ?", (eid,)).fetchone()
        ev = _row(row)
        if ev is None or (ev["deleted_at"] and not include_deleted):
            raise NotFound(f"Event {eid} not found")
        return ev

    def list_events(self, start: str | None = None, end: str | None = None,
                    query: str = "", include_deleted: bool = False) -> list[dict]:
        where, params = [], []
        if not include_deleted:
            where.append("deleted_at IS NULL")
        if start:
            where.append("starts_at >= ?")
            params.append(start)
        if end:
            where.append("starts_at < ?")
            params.append(end)
        if query.strip():
            where.append("(title LIKE ? OR location LIKE ? OR notes LIKE ?)")
            params += [f"%{query.strip()}%"] * 3
        sql = "SELECT * FROM events" + (f" WHERE {' AND '.join(where)}" if where else "") + " ORDER BY starts_at"
        with self.conn() as con:
            return [dict(r) for r in con.execute(sql, params)]

    def update_event(self, eid: str, **fields: Any) -> dict:
        current = self.get_event(eid)
        allowed = {"title", "starts_at", "ends_at", "location", "notes"}
        merged = {k: v for k, v in fields.items() if k in allowed and v is not None}
        starts = merged.get("starts_at", current["starts_at"])
        ends = merged.get("ends_at", current["ends_at"])
        _parse_local(starts)
        if ends and _parse_local(ends) < _parse_local(starts):
            raise ValueError("Event end must be after its start")
        if not merged:
            return current
        sets = [f"{k} = ?" for k in merged] + ["updated_at = ?"]
        with self.conn() as con:
            con.execute(f"UPDATE events SET {', '.join(sets)} WHERE id = ?", [*merged.values(), now_iso(), eid])
        return self.get_event(eid)

    def delete_event(self, eid: str) -> dict:
        self.get_event(eid)
        with self.conn() as con:
            con.execute("UPDATE events SET deleted_at = ? WHERE id = ?", (now_iso(), eid))
        return {"id": eid, "deleted": True}

    def restore_event(self, eid: str) -> dict:
        with self.conn() as con:
            cur = con.execute("UPDATE events SET deleted_at = NULL WHERE id = ?", (eid,))
        if cur.rowcount == 0:
            raise NotFound(f"Event {eid} not found")
        return self.get_event(eid)

    # ----------------------------------------------------------------- notes
    def add_note(self, title: str = "", body: str = "") -> dict:
        nid, ts = new_id(), now_iso()
        title = title.strip() or (body.strip().splitlines()[0][:60] if body.strip() else "Untitled note")
        with self.conn() as con:
            con.execute(
                "INSERT INTO notes(id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                (nid, title, body, ts, ts),
            )
        return self.get_note(nid)

    def get_note(self, nid: str, include_deleted: bool = False) -> dict:
        with self.conn() as con:
            row = con.execute("SELECT * FROM notes WHERE id = ?", (nid,)).fetchone()
        note = _row(row)
        if note is None or (note["deleted_at"] and not include_deleted):
            raise NotFound(f"Note {nid} not found")
        return note

    def list_notes(self, query: str = "", date_from: str | None = None, date_to: str | None = None) -> list[dict]:
        where, params = ["deleted_at IS NULL"], []
        if query.strip():
            where.append("(title LIKE ? OR body LIKE ?)")
            params += [f"%{query.strip()}%"] * 2
        if date_from:
            where.append("substr(updated_at, 1, 10) >= ?")
            params.append(date_from[:10])
        if date_to:
            where.append("substr(updated_at, 1, 10) <= ?")
            params.append(date_to[:10])
        with self.conn() as con:
            return [dict(r) for r in con.execute(
                f"SELECT * FROM notes WHERE {' AND '.join(where)} ORDER BY updated_at DESC", params
            )]

    def update_note(self, nid: str, title: str | None = None, body: str | None = None) -> dict:
        self.get_note(nid)
        sets, params = [], []
        if title is not None:
            sets.append("title = ?")
            params.append(title.strip() or "Untitled note")
        if body is not None:
            sets.append("body = ?")
            params.append(body)
        if sets:
            sets.append("updated_at = ?")
            params += [now_iso(), nid]
            with self.conn() as con:
                con.execute(f"UPDATE notes SET {', '.join(sets)} WHERE id = ?", params)
        return self.get_note(nid)

    def delete_note(self, nid: str) -> dict:
        self.get_note(nid)
        with self.conn() as con:
            con.execute("UPDATE notes SET deleted_at = ? WHERE id = ?", (now_iso(), nid))
        return {"id": nid, "deleted": True}

    def restore_note(self, nid: str) -> dict:
        with self.conn() as con:
            cur = con.execute("UPDATE notes SET deleted_at = NULL WHERE id = ?", (nid,))
        if cur.rowcount == 0:
            raise NotFound(f"Note {nid} not found")
        return self.get_note(nid)

    # ------------------------------------------------------------ action log
    def log_action(self, tool: str, args: dict, ok: bool, summary: str,
                   conversation_id: str | None = None) -> None:
        with self.conn() as con:
            con.execute(
                "INSERT INTO action_log(conversation_id, tool, args, ok, summary, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (conversation_id, tool, json.dumps(args, default=str), 1 if ok else 0, summary[:500], now_iso()),
            )

    def list_actions(self, limit: int = 200, query: str = "") -> list[dict]:
        sql, params = "SELECT * FROM action_log", []
        if query.strip():
            sql += " WHERE tool LIKE ? OR summary LIKE ? OR args LIKE ?"
            params += [f"%{query.strip()}%"] * 3
        sql += " ORDER BY id DESC LIMIT ?"
        params.append(limit)
        with self.conn() as con:
            rows = [dict(r) for r in con.execute(sql, params)]
        for r in rows:
            r["args"] = json.loads(r["args"])
        return rows

    # ----------------------------------------------------------------- stats
    def stats(self) -> dict:
        """Numbers for the dashboard: today, the last 7 days, what's next, recent actions."""
        now_local = datetime.now().astimezone()
        midnight = now_local.replace(hour=0, minute=0, second=0, microsecond=0)

        def utc(dt: datetime) -> str:
            return dt.astimezone(timezone.utc).isoformat(timespec="seconds")

        with self.conn() as con:
            def count(sql: str, *params) -> int:
                return int(con.execute(sql, params).fetchone()[0])

            start = utc(midnight)
            today = {
                "requests": count("SELECT COUNT(*) FROM messages WHERE role='user' AND created_at >= ?", start),
                "voice": count("SELECT COUNT(*) FROM messages WHERE role='user' AND source='voice' AND created_at >= ?",
                               start),
                "errors": count("SELECT COUNT(*) FROM messages WHERE role='assistant' AND source='error' "
                                "AND created_at >= ?", start),
                "actions": count("SELECT COUNT(*) FROM action_log WHERE created_at >= ?", start),
                "actions_ok": count("SELECT COUNT(*) FROM action_log WHERE ok=1 AND created_at >= ?", start),
                "conversations": count("SELECT COUNT(DISTINCT conversation_id) FROM messages WHERE created_at >= ?",
                                       start),
            }
            week = []
            for back in range(6, -1, -1):
                day = midnight - timedelta(days=back)
                a, b = utc(day), utc(day + timedelta(days=1))
                week.append({
                    "date": day.date().isoformat(),
                    "typed": count("SELECT COUNT(*) FROM messages WHERE role='user' AND source!='voice' "
                                   "AND created_at >= ? AND created_at < ?", a, b),
                    "voice": count("SELECT COUNT(*) FROM messages WHERE role='user' AND source='voice' "
                                   "AND created_at >= ? AND created_at < ?", a, b),
                    "actions": count("SELECT COUNT(*) FROM action_log WHERE created_at >= ? AND created_at < ?", a, b),
                })
            rows = con.execute(
                "SELECT conversation_id, role, created_at FROM messages WHERE role IN ('user','assistant') "
                "ORDER BY id DESC LIMIT 200").fetchall()
            totals = {
                "conversations": count("SELECT COUNT(*) FROM conversations WHERE deleted_at IS NULL"),
                "notes": count("SELECT COUNT(*) FROM notes WHERE deleted_at IS NULL"),
                "messages": count("SELECT COUNT(*) FROM messages"),
            }
        # average seconds from your message to Ember's reply (last 20 turns)
        waits, later = [], {}
        for r in rows:  # newest first
            if r["role"] == "assistant":
                later[r["conversation_id"]] = r["created_at"]
            elif r["conversation_id"] in later:
                try:
                    dt = (datetime.fromisoformat(later.pop(r["conversation_id"]))
                          - datetime.fromisoformat(r["created_at"])).total_seconds()
                    if 0 <= dt < 600:
                        waits.append(dt)
                except ValueError:
                    pass
            if len(waits) >= 20:
                break
        upcoming = self.list_events(start=now_local.strftime("%Y-%m-%dT%H:%M"))
        return {
            "today": today,
            "week": week,
            "totals": totals | {"upcoming": len(upcoming)},
            "avg_reply_seconds": round(sum(waits) / len(waits), 1) if waits else None,
            "upcoming": upcoming[:5],
            "recent_actions": self.list_actions(6),
        }

    # --------------------------------------------------------- backup/restore
    def export_all(self) -> dict:
        out: dict[str, Any] = {"app": config.APP_NAME, "version": config.VERSION,
                               "schema": SCHEMA_VERSION, "exported_at": now_iso()}
        with self.conn() as con:
            for table in ("conversations", "messages", "events", "notes", "action_log"):
                out[table] = [dict(r) for r in con.execute(f"SELECT * FROM {table}")]
        settings = self.get_settings()
        for key in config.PRIVATE_KEYS:
            settings.pop(key, None)  # never put API keys or your voice fingerprint in a backup file
        out["settings"] = settings
        return out

    def import_all(self, data: dict) -> dict:
        if not isinstance(data, dict) or data.get("app") != config.APP_NAME:
            raise ValueError("This file is not an Ember backup")
        counts = {}
        columns = {
            "conversations": ["id", "title", "pinned", "archived", "created_at", "updated_at", "deleted_at"],
            "messages": ["id", "conversation_id", "role", "content", "source", "tool_name", "tool_payload",
                         "created_at", "updated_at"],
            "events": ["id", "title", "starts_at", "ends_at", "location", "notes", "created_at", "updated_at",
                       "deleted_at"],
            "notes": ["id", "title", "body", "created_at", "updated_at", "deleted_at"],
        }
        with self.conn() as con:
            for table, cols in columns.items():
                n = 0
                for row in data.get(table, []):
                    values = [row.get(c) for c in cols]
                    if table == "messages":
                        # Avoid id collisions with existing messages: let SQLite assign ids.
                        exists = con.execute(
                            "SELECT 1 FROM messages WHERE conversation_id = ? AND created_at = ? AND content = ?",
                            (row.get("conversation_id"), row.get("created_at"), row.get("content")),
                        ).fetchone()
                        if exists:
                            continue
                        con.execute(
                            f"INSERT INTO messages({', '.join(cols[1:])}) VALUES ({', '.join('?' * (len(cols) - 1))})",
                            values[1:],
                        )
                    else:
                        cur = con.execute(
                            f"INSERT OR IGNORE INTO {table}({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})",
                            values,
                        )
                        if cur.rowcount == 0:
                            continue
                    n += 1
                counts[table] = n
        if isinstance(data.get("settings"), dict):
            safe = {k: v for k, v in data["settings"].items()
                    if k in config.DEFAULT_SETTINGS and k not in config.PRIVATE_KEYS}
            self.update_settings(safe)
        return counts


def _parse_local(value: str) -> datetime:
    try:
        return datetime.fromisoformat(value)
    except (TypeError, ValueError):
        raise ValueError(f"Invalid date/time: {value!r}. Use YYYY-MM-DDTHH:MM") from None
