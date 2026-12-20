"""The assistant turn: user text -> (router | model + tools) -> saved reply.

handle() is a generator of small event dicts so the UI can show each stage
as it happens (routing, thinking, using a tool, reply) instead of a spinner.
Every message and tool result is saved before the next event is sent, so a
closed tab or crash never loses a turn.
"""
from __future__ import annotations

import json
import re
from datetime import datetime
from typing import Callable, Iterator

from .db import Database
from .llm import ChatClient, LLMError, Provider, clean_reply, providers_in_order, reachable
from .router import Intent, route, strip_wake_word
from .tools import TOOL_SCHEMAS, Toolbox

MAX_INPUT = 4000
MAX_TOOL_ROUNDS = 5
FOLLOW_UP_FIX = re.compile(r"^\s*(?:yes[,!. ]*)?(?:please\s+)?(?:fix|repair|correct)\s+(?:it|that|them|this)\b", re.I)

NO_MODEL_REPLY = (
    "I can open apps, websites and searches, read and add to your calendar, take notes, check your PC and fix "
    "spreadsheets without a model. For open-ended questions, add a free NVIDIA key or connect Ollama in Settings."
)


def system_prompt(settings: dict) -> str:
    now = datetime.now()
    name = settings.get("assistant_name") or "Ember"
    return (
        f"You are {name}, a voice assistant running locally on the user's own PC. "
        f"Today is {now.strftime('%A %Y-%m-%d')} and the local time is {now.strftime('%H:%M')}. "
        "Your replies are read aloud, so answer in one to three short sentences, with no markdown, lists or emoji "
        "unless the user asks for detail. Use the tools to act on the PC, calendar, notes and spreadsheets "
        "instead of describing how the user could do it. For calendar_add, convert relative dates such as "
        "'tomorrow at 3pm' into YYYY-MM-DDTHH:MM using today's date. If an action fails, say so plainly and "
        "suggest one next step. Never invent tool results."
    )


class Assistant:
    def __init__(self, db: Database, toolbox: Toolbox | None = None,
                 client_factory: Callable[[Provider], ChatClient] | None = None,
                 probe: Callable[[Provider], bool] | None = reachable):
        self.db = db
        self.probe = probe
        self.toolbox = toolbox or Toolbox(db)
        self.client_factory = client_factory or (lambda p: ChatClient(p))

    # ------------------------------------------------------------------ API
    def handle(self, text: str, conversation_id: str | None = None, source: str = "text") -> Iterator[dict]:
        settings = self.db.get_settings()
        text = (text or "").strip()
        if not text:
            yield {"type": "error", "error": "Say or type something first.", "hint": ""}
            return
        if len(text) > MAX_INPUT:
            yield {"type": "error", "error": f"That's too long ({len(text)} characters).",
                   "hint": f"Keep a single request under {MAX_INPUT} characters."}
            return
        if source == "voice":
            text = strip_wake_word(text, settings.get("wake_word", ""))

        if conversation_id:
            conv = self.db.get_conversation(conversation_id)
        else:
            conv = self.db.create_conversation(_title_from(text))
        cid = conv["id"]
        if conv["title"] == "New conversation" and conv.get("message_count", 0) == 0:
            conv = self.db.update_conversation(cid, title=_title_from(text))
        yield {"type": "conversation", "conversation": conv}

        user_msg = self.db.add_message(cid, "user", text, source=source)
        yield {"type": "message", "message": user_msg}
        yield {"type": "status", "stage": "routing", "label": "Understanding"}

        intent = self._follow_up(cid, text) or route(text)
        if intent is not None:
            yield from self._run_tool(cid, intent.tool, intent.args)
            last = self._last_tool_result
            payload = {"next_steps": last.next_steps} if last.next_steps else None
            yield from self._reply(cid, last.summary, payload=payload)
            return

        providers = providers_in_order(settings, self.probe)
        if not providers:
            yield from self._reply(cid, NO_MODEL_REPLY, payload={"action": "open_settings"})
            return

        messages = [{"role": "system", "content": system_prompt(settings)}]
        messages += self._history(cid, int(settings.get("history_turns", 12)), exclude_id=user_msg["id"])
        messages.append({"role": "user", "content": text})

        errors: list[LLMError] = []
        for index, provider in enumerate(providers):
            if index > 0:
                yield {"type": "status", "stage": "fallback", "label": f"Switching to {provider.label}"}
            try:
                yield from self._model_turn(cid, provider, list(messages), float(settings.get("temperature", 0.4)),
                                            bool(settings.get("fast_replies", True)))
                return
            except LLMError as exc:
                errors.append(exc)
                if not exc.retryable:
                    break
        # Report the main model's problem first: that's the one to fix. A backup that
        # also failed is mentioned after it, so its error never hides the real cause.
        main_err, main_provider = errors[0], providers[0]
        text = f"Sorry, I couldn't get an answer. {main_provider.label.split(' (')[0]}: {main_err}"
        hint = main_err.hint
        if len(errors) > 1:
            backup = providers[len(errors) - 1]
            text += f" The backup ({backup.label.split(' (')[0]}) didn't work either: {errors[-1]}"
            if errors[-1].hint:
                hint = f"{hint} Backup: {errors[-1].hint}".strip()
        yield from self._reply(cid, text, source="error", payload={"hint": hint, "action": "retry"})
        yield {"type": "error", "error": f"{main_provider.label.split(' (')[0]}: {main_err}", "hint": hint}

    # -------------------------------------------------------------- helpers
    _last_tool_result = None

    def _follow_up(self, cid: str, text: str) -> Intent | None:
        if not FOLLOW_UP_FIX.match(text):
            return None
        for msg in reversed(self.db.list_messages(cid)):
            if msg["role"] == "tool" and msg["tool_name"] == "spreadsheet_check":
                payload = msg.get("tool_payload") or {}
                path = (payload.get("args") or {}).get("path")
                if path:
                    return Intent("spreadsheet_fix", {"path": path})
        return None

    def _run_tool(self, cid: str, tool: str, args: dict) -> Iterator[dict]:
        yield {"type": "status", "stage": "tool", "label": f"Using {tool.replace('_', ' ')}", "tool": tool}
        result = self.toolbox.run(tool, args, conversation_id=cid)
        self._last_tool_result = result
        msg = self.db.add_message(cid, "tool", result.summary, tool_name=tool,
                                  tool_payload={"args": args, **result.to_dict()})
        yield {"type": "tool", "message": msg}

    def _reply(self, cid: str, text: str, source: str = "assistant", payload: dict | None = None) -> Iterator[dict]:
        msg = self.db.add_message(cid, "assistant", text, source=source, tool_payload=payload)
        yield {"type": "message", "message": msg}
        yield {"type": "done", "conversation": self.db.get_conversation(cid)}

    def _history(self, cid: str, turns: int, exclude_id: int) -> list[dict]:
        rows = [m for m in self.db.list_messages(cid) if m["id"] != exclude_id]
        out = []
        for m in rows[-turns * 3:]:
            if m["role"] == "user":
                out.append({"role": "user", "content": m["content"]})
            elif m["role"] == "assistant" and m.get("source") != "error":
                out.append({"role": "assistant", "content": m["content"]})
            elif m["role"] == "tool":
                # Fold earlier tool results into context as plain text.
                out.append({"role": "assistant", "content": f"[{m['tool_name']}] {m['content']}"})
        return out[-turns * 2:]

    def _model_turn(self, cid: str, provider: Provider, messages: list[dict], temperature: float,
                    fast: bool = True) -> Iterator[dict]:
        client = self.client_factory(provider)
        try:
            use_tools = True
            for _ in range(MAX_TOOL_ROUNDS):
                yield {"type": "status", "stage": "thinking", "label": f"Thinking ({provider.model})"}
                reply = client.complete(messages, TOOL_SCHEMAS if use_tools else None, temperature, fast)
                if reply.get("tools_unsupported"):
                    use_tools = False
                calls = reply.get("tool_calls") or []
                if not calls:
                    text = clean_reply(reply.get("content")) or "Done."
                    yield from self._reply(cid, text)
                    return
                messages.append({"role": "assistant", "content": reply.get("content") or "",
                                 "tool_calls": calls})
                for call in calls:
                    fn = call.get("function", {})
                    name = fn.get("name", "")
                    try:
                        args = json.loads(fn.get("arguments") or "{}")
                        if not isinstance(args, dict):
                            args = {}
                    except json.JSONDecodeError:
                        args = {}
                    yield from self._run_tool(cid, name, args)
                    result = self._last_tool_result
                    messages.append({
                        "role": "tool", "tool_call_id": call.get("id", name), "name": name,
                        "content": json.dumps({"ok": result.ok, "summary": result.summary,
                                               "data": result.data}, default=str)[:6000],
                    })
            yield from self._reply(cid, "I tried several steps but couldn't finish that. Could you rephrase it?")
        finally:
            client.close()


def _title_from(text: str) -> str:
    title = re.sub(r"\s+", " ", text).strip().rstrip("?.!")
    return (title[:57] + "...") if len(title) > 60 else (title or "New conversation")
