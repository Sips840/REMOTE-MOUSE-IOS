"""Fast, offline intent router.

Common commands ("open Spotify", "what's on my calendar") are matched here
without calling a model, so they are instant and work with no key and no
internet. Anything else goes to the language model.
"""
from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass
class Intent:
    tool: str
    args: dict


_POLITE = r"(?:please\s+|can you\s+|could you\s+|would you\s+|hey\s+\w+[,\s]+)*"
_SUFFIX = r"(?:[\s,]+(?:please|for me|now|right now|thanks|thank you))*"
_PATTERNS: list[tuple[re.Pattern, str, callable]] = []


def _p(pattern: str, tool: str, build=lambda m: {}):
    _PATTERNS.append((re.compile(r"^\s*" + _POLITE + pattern + _SUFFIX + r"\s*[.!?]*\s*$", re.I), tool, build))


# Web first, so "open youtube.com" is a URL rather than an app.
_p(r"(?:open|go to|visit|launch)\s+(?P<url>https?://\S+|[\w\-]+(?:\.[\w\-]+)*\.(?:com|org|net|io|co|za|ai|dev|app|gov|edu|uk|tv|me)(?:/\S*)?)",
   "open_url", lambda m: {"url": m["url"]})
_SHEET = r"(?:my\s+)?(?:spreadsheet|excel file|workbook|file|sheet)?\s*(?P<path>[\"']?.+?\.xls[xm][\"']?)"
_p(r"(?:check|scan|inspect|look at|what'?s wrong with)\s+" + _SHEET, "spreadsheet_check", lambda m: {"path": m["path"].strip("\"'")})
_p(r"(?:fix|repair|clean up)\s+" + _SHEET, "spreadsheet_fix", lambda m: {"path": m["path"].strip("\"'")})
_p(r"(?:search|google|look up|search the web)\s+(?:for\s+)?(?P<q>.+?)", "web_search", lambda m: {"query": m["q"]})
_p(r"(?:open|launch|start|run)\s+(?:up\s+)?(?P<app>[\w .+\-]{2,60}?)", "open_app",
   lambda m: {"name": m["app"]})
_p(r"what(?:'s| is) the (?:time|date)(?: (?:now|today))?|what time is it|what day is it(?: today)?|"
   r"what(?:'s| is) today(?:'s date)?", "get_time")
_p(r"(?:what(?:'s| is)|what do i have|anything|show(?: me)?|read)\s+(?:on\s+)?(?:my\s+)?(?:calendar|schedule|agenda)"
   r"(?:\s+(?:for\s+)?(?P<range>today|tomorrow|this week|week|this month))?", "calendar_list",
   lambda m: {"range": (m["range"] or "today").replace("this ", "")})
_p(r"(?:what(?:'s| is)|what do i have)\s+(?:on\s+|planned\s+)?(?P<range>today|tomorrow|this week)",
   "calendar_list", lambda m: {"range": m["range"].replace("this ", "")})
_p(r"(?:take|make|save|write)(?: a)? note(?: that| saying|:)?\s+(?P<body>.+)", "note_create",
   lambda m: {"body": m["body"]})
_p(r"(?:note that|remember that)\s+(?P<body>.+)", "note_create", lambda m: {"body": m["body"]})
_p(r"(?:find|search|show)(?: my)? notes?\s+(?:about|for|on)\s+(?P<q>.+)", "note_search", lambda m: {"query": m["q"]})
_p(r"(?:how(?:'s| is) my (?:pc|computer|laptop|battery)(?: doing)?|system (?:status|info)|battery(?: level| status)?|"
   r"how much (?:battery|memory|ram|storage|disk space)(?: do i have)?(?: left)?)", "system_info")


def route(text: str) -> Intent | None:
    for pattern, tool, build in _PATTERNS:
        m = pattern.match(text)
        if m:
            args = build(m)
            if tool == "open_app":
                name = args["name"].strip().lower()
                # Leave anything that isn't plainly an app name to the model.
                if (len(name.split()) > 4 or " and " in f" {name} " or " then " in f" {name} "
                        or name in {"it", "that", "this", "the file", "a file"}):
                    return None
            return Intent(tool, args)
    return None


def strip_wake_word(text: str, wake_word: str) -> str:
    """'Ember, open Spotify' -> 'open Spotify'."""
    if not wake_word:
        return text.strip()
    pattern = re.compile(r"^\s*(?:hey|ok|okay|hi)?\s*" + re.escape(wake_word.strip()) + r"[\s,.!?:]*", re.I)
    return pattern.sub("", text, count=1).strip() or text.strip()
