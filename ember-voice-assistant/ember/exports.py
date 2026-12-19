"""Exports: conversations and notes to PDF, Word, CSV, Markdown and JSON;
calendar to ICS and CSV.

File names follow one pattern: ember_<kind>_<title-slug>_<YYYY-MM-DD_HHMM>.<ext>
Each export is also saved under the data folder's exports/ directory so you
always have a copy, even if the browser download is cancelled.
"""
from __future__ import annotations

import csv
import io
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

from . import config

FORMATS = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "csv": "text/csv; charset=utf-8",
    "md": "text/markdown; charset=utf-8",
    "json": "application/json",
    "ics": "text/calendar; charset=utf-8",
}
ROLE_LABEL = {"user": "You", "assistant": "Ember", "tool": "Action"}


def slugify(text: str, max_len: int = 40) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", text or "").strip("-").lower()
    return (slug[:max_len].rstrip("-")) or "untitled"


def filename(kind: str, title: str, ext: str, when: datetime | None = None) -> str:
    stamp = (when or datetime.now()).strftime("%Y-%m-%d_%H%M")
    return f"ember_{kind}_{slugify(title)}_{stamp}.{ext}"


def _local(ts: str) -> str:
    try:
        return datetime.fromisoformat(ts).astimezone().strftime("%Y-%m-%d %H:%M")
    except (TypeError, ValueError):
        return ts or ""


# ----------------------------------------------------------- conversations
def conversation_bytes(conv: dict, messages: list[dict], fmt: str) -> bytes:
    if fmt == "json":
        return json.dumps({"conversation": conv, "messages": messages}, indent=2, default=str).encode()
    if fmt == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["time", "speaker", "source", "tool", "text"])
        for m in messages:
            w.writerow([_local(m["created_at"]), ROLE_LABEL.get(m["role"], m["role"]), m.get("source", ""),
                        m.get("tool_name") or "", m["content"]])
        return ("\ufeff" + buf.getvalue()).encode("utf-8")  # BOM so Excel reads UTF-8
    if fmt == "md":
        lines = [f"# {conv['title']}", "", f"_Started {_local(conv['created_at'])}, "
                 f"{len(messages)} messages, exported from Ember_", ""]
        for m in messages:
            who = ROLE_LABEL.get(m["role"], m["role"])
            if m["role"] == "tool":
                lines.append(f"> **{who} ({m.get('tool_name')})**: {m['content']}")
            else:
                lines.append(f"**{who}** ({_local(m['created_at'])})")
                lines.append("")
                lines.append(m["content"])
            lines.append("")
        return "\n".join(lines).encode()
    if fmt == "docx":
        return _docx(conv["title"], f"Started {_local(conv['created_at'])}",
                     [(ROLE_LABEL.get(m["role"], m["role"]) + (f" ({m['tool_name']})" if m.get("tool_name") else ""),
                       _local(m["created_at"]), m["content"]) for m in messages])
    if fmt == "pdf":
        return _pdf(conv["title"], f"Started {_local(conv['created_at'])}",
                    [(ROLE_LABEL.get(m["role"], m["role"]) + (f" ({m['tool_name']})" if m.get("tool_name") else ""),
                      _local(m["created_at"]), m["content"]) for m in messages])
    raise ValueError(f"Unsupported format: {fmt}")


# ------------------------------------------------------------------- notes
def notes_bytes(notes: list[dict], fmt: str, title: str = "Notes") -> bytes:
    if fmt == "json":
        return json.dumps(notes, indent=2, default=str).encode()
    if fmt == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["title", "body", "created", "updated"])
        for n in notes:
            w.writerow([n["title"], n["body"], _local(n["created_at"]), _local(n["updated_at"])])
        return ("\ufeff" + buf.getvalue()).encode("utf-8")
    if fmt == "md":
        out = [f"# {title}", ""]
        for n in notes:
            out += [f"## {n['title']}", f"_Updated {_local(n['updated_at'])}_", "", n["body"], ""]
        return "\n".join(out).encode()
    entries = [(n["title"], _local(n["updated_at"]), n["body"]) for n in notes]
    if fmt == "docx":
        return _docx(title, f"{len(notes)} note(s)", entries)
    if fmt == "pdf":
        return _pdf(title, f"{len(notes)} note(s)", entries)
    raise ValueError(f"Unsupported format: {fmt}")


# ---------------------------------------------------------------- calendar
def _ics_escape(text: str) -> str:
    return (text or "").replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def _ics_dt(value: str) -> str:
    return datetime.fromisoformat(value).strftime("%Y%m%dT%H%M%S")


def events_bytes(events: list[dict], fmt: str) -> bytes:
    if fmt == "ics":
        lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Ember//Voice Assistant//EN", "CALSCALE:GREGORIAN"]
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        for e in events:
            lines += ["BEGIN:VEVENT", f"UID:{e['id']}@ember.local", f"DTSTAMP:{stamp}",
                      f"DTSTART:{_ics_dt(e['starts_at'])}"]
            if e.get("ends_at"):
                lines.append(f"DTEND:{_ics_dt(e['ends_at'])}")
            lines.append(f"SUMMARY:{_ics_escape(e['title'])}")
            if e.get("location"):
                lines.append(f"LOCATION:{_ics_escape(e['location'])}")
            if e.get("notes"):
                lines.append(f"DESCRIPTION:{_ics_escape(e['notes'])}")
            lines.append("END:VEVENT")
        lines.append("END:VCALENDAR")
        return ("\r\n".join(lines) + "\r\n").encode()
    if fmt == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["title", "starts_at", "ends_at", "location", "notes"])
        for e in events:
            w.writerow([e["title"], e["starts_at"], e.get("ends_at") or "", e.get("location", ""), e.get("notes", "")])
        return ("\ufeff" + buf.getvalue()).encode("utf-8")
    if fmt == "json":
        return json.dumps(events, indent=2, default=str).encode()
    raise ValueError(f"Unsupported format: {fmt}")


def parse_ics(text: str) -> list[dict]:
    """Minimal ICS reader for imports (Google/Outlook calendar exports)."""
    text = re.sub(r"\r?\n[ \t]", "", text)  # unfold long lines
    events, cur = [], None
    for line in text.splitlines():
        if line == "BEGIN:VEVENT":
            cur = {}
        elif line == "END:VEVENT" and cur is not None:
            if cur.get("title") and cur.get("starts_at"):
                events.append(cur)
            cur = None
        elif cur is not None and ":" in line:
            key, value = line.split(":", 1)
            name = key.split(";", 1)[0].upper()
            value = value.replace("\\n", "\n").replace("\\,", ",").replace("\\;", ";").replace("\\\\", "\\")
            if name == "SUMMARY":
                cur["title"] = value
            elif name in ("DTSTART", "DTEND"):
                parsed = _parse_ics_dt(value)
                if parsed:
                    cur["starts_at" if name == "DTSTART" else "ends_at"] = parsed
            elif name == "LOCATION":
                cur["location"] = value
            elif name == "DESCRIPTION":
                cur["notes"] = value[:2000]
    return events


def _parse_ics_dt(value: str) -> str | None:
    value = value.strip()
    try:
        if len(value) == 8:  # all-day date
            return datetime.strptime(value, "%Y%m%d").strftime("%Y-%m-%dT00:00")
        utc = value.endswith("Z")
        dt = datetime.strptime(value.rstrip("Z")[:15], "%Y%m%dT%H%M%S")
        if utc:
            dt = dt.replace(tzinfo=timezone.utc).astimezone().replace(tzinfo=None)
        return dt.strftime("%Y-%m-%dT%H:%M")
    except ValueError:
        return None


# ------------------------------------------------------------ doc builders
def _docx(title: str, subtitle: str, entries: list[tuple[str, str, str]]) -> bytes:
    from docx import Document
    from docx.shared import Pt, RGBColor

    doc = Document()
    doc.add_heading(title, level=1)
    p = doc.add_paragraph(subtitle)
    p.runs[0].italic = True
    for heading, when, body in entries:
        h = doc.add_paragraph()
        run = h.add_run(heading)
        run.bold = True
        run.font.color.rgb = RGBColor(0xC2, 0x41, 0x0C)
        meta = h.add_run(f"   {when}")
        meta.font.size = Pt(8)
        meta.font.color.rgb = RGBColor(0x80, 0x80, 0x80)
        doc.add_paragraph(body)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def _find_unicode_font() -> Path | None:
    candidates = []
    if sys.platform.startswith("win"):
        candidates += [Path("C:/Windows/Fonts/segoeui.ttf"), Path("C:/Windows/Fonts/arial.ttf")]
    elif sys.platform == "darwin":
        candidates += [Path("/Library/Fonts/Arial Unicode.ttf"), Path("/System/Library/Fonts/Supplemental/Arial.ttf")]
    candidates += [Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
                   Path("/usr/share/fonts/dejavu/DejaVuSans.ttf"),
                   Path("/usr/share/fonts/TTF/DejaVuSans.ttf")]
    return next((c for c in candidates if c.exists()), None)


def _pdf(title: str, subtitle: str, entries: list[tuple[str, str, str]]) -> bytes:
    from fpdf import FPDF

    pdf = FPDF(format="A4")
    pdf.set_auto_page_break(True, margin=16)
    pdf.set_margins(16, 16, 16)
    font = _find_unicode_font()
    if font:
        pdf.add_font("Body", "", str(font))
        family, safe = "Body", (lambda s: s)
    else:
        family = "Helvetica"
        safe = lambda s: (s or "").encode("latin-1", "replace").decode("latin-1")  # noqa: E731
    pdf.add_page()
    pdf.set_font(family, size=18)
    pdf.set_text_color(194, 65, 12)
    pdf.multi_cell(0, 9, safe(title), new_x="LMARGIN", new_y="NEXT")
    pdf.set_font(family, size=9)
    pdf.set_text_color(120, 120, 120)
    pdf.multi_cell(0, 5, safe(f"{subtitle}  |  exported {datetime.now().strftime('%Y-%m-%d %H:%M')}"), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(4)
    for heading, when, body in entries:
        pdf.set_font(family, size=10)
        pdf.set_text_color(194, 65, 12)
        pdf.multi_cell(0, 6, safe(f"{heading}   {when}"), new_x="LMARGIN", new_y="NEXT")
        pdf.set_text_color(30, 30, 30)
        pdf.set_font(family, size=11)
        pdf.multi_cell(0, 6, safe(body or " "), new_x="LMARGIN", new_y="NEXT")
        pdf.ln(3)
    return bytes(pdf.output())


def save_copy(name: str, data: bytes) -> Path:
    path = config.exports_dir() / name
    path.write_bytes(data)
    return path
