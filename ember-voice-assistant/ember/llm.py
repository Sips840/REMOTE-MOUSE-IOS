"""Client for any OpenAI-compatible chat endpoint (NVIDIA NIM, Ollama, LM Studio...).

Errors are turned into LLMError with a plain-language hint the UI can show.
"""
from __future__ import annotations

import re
import time
from dataclasses import dataclass

import httpx

from . import config


class LLMError(Exception):
    def __init__(self, message: str, hint: str = "", retryable: bool = False):
        super().__init__(message)
        self.hint = hint
        self.retryable = retryable


@dataclass
class Provider:
    name: str
    base_url: str
    model: str
    api_key: str = ""

    @property
    def label(self) -> str:
        return config.PROVIDERS.get(self.name, {}).get("label", self.name)


def provider_from_settings(settings: dict, name: str | None = None) -> Provider | None:
    import os
    name = name or settings.get("provider", "none")
    if name == "nvidia":
        key = os.environ.get("NVIDIA_API_KEY") or settings.get("nvidia_api_key", "")
        if not key:
            return None
        return Provider("nvidia", config.PROVIDERS["nvidia"]["base_url"], settings.get("nvidia_model")
                        or config.PROVIDERS["nvidia"]["default_model"], key)
    if name == "ollama":
        return Provider("ollama", settings.get("ollama_base_url") or config.PROVIDERS["ollama"]["base_url"],
                        settings.get("ollama_model") or config.PROVIDERS["ollama"]["default_model"])
    if name == "custom":
        return Provider("custom", settings.get("custom_base_url", ""), settings.get("custom_model", ""),
                        settings.get("custom_api_key", ""))
    return None


_reach_cache: dict[str, tuple[float, bool]] = {}


def reachable(provider: Provider, timeout: float = 0.8) -> bool:
    """Quick check that a local server (Ollama, LM Studio) is up. Cached for 10 s."""
    if provider.name == "nvidia":
        return True  # cloud: real errors are reported when it's used
    now = time.monotonic()
    hit = _reach_cache.get(provider.base_url)
    if hit and now - hit[0] < 10:
        return hit[1]
    try:
        ok = httpx.get(provider.base_url.rstrip("/") + "/models", timeout=timeout).status_code < 500
    except httpx.HTTPError:
        ok = False
    _reach_cache[provider.base_url] = (now, ok)
    return ok


def providers_in_order(settings: dict, probe=reachable) -> list[Provider]:
    """Usable providers, main first. A fallback that isn't running is skipped,
    but an explicitly chosen main provider is kept so its error (with a fix) is shown."""
    seen, out = set(), []
    for index, name in enumerate((settings.get("provider"), settings.get("fallback_provider"))):
        if not name or name in seen or name == "none":
            continue
        seen.add(name)
        p = provider_from_settings(settings, name)
        if p and (index == 0 or probe is None or probe(p)):
            out.append(p)
    return out


_THINK = re.compile(r"<think>.*?</think>", re.S | re.I)


def clean_reply(text: str | None) -> str:
    text = _THINK.sub("", text or "")
    text = re.sub(r"^\s*<think>.*", "", text, flags=re.S)  # unterminated reasoning block
    return text.strip()


class ChatClient:
    def __init__(self, provider: Provider, timeout: float = 90.0, transport: httpx.BaseTransport | None = None):
        self.provider = provider
        headers = {"Content-Type": "application/json"}
        if provider.api_key:
            headers["Authorization"] = f"Bearer {provider.api_key}"
        self.http = httpx.Client(base_url=provider.base_url.rstrip("/"), headers=headers,
                                 timeout=httpx.Timeout(timeout, connect=6.0), transport=transport)

    def close(self) -> None:
        self.http.close()

    def complete(self, messages: list[dict], tools: list[dict] | None = None, temperature: float = 0.4) -> dict:
        """Returns the assistant message dict ({"content", "tool_calls"?})."""
        body: dict = {"model": self.provider.model, "messages": messages, "temperature": temperature,
                      "max_tokens": 700}
        if tools:
            body["tools"] = tools
            body["tool_choice"] = "auto"
        try:
            resp = self.http.post("/chat/completions", json=body)
        except httpx.ConnectError:
            raise LLMError(f"Can't reach {self.provider.label}.",
                           _unreachable_hint(self.provider), retryable=True) from None
        except httpx.TimeoutException:
            raise LLMError(f"{self.provider.label} took too long to answer.",
                           "Try again, or pick a smaller model in Settings.", retryable=True) from None
        if resp.status_code in (401, 403):
            raise LLMError("The API key was rejected.",
                           "Open Settings and paste a fresh key from build.nvidia.com.")
        if resp.status_code == 404:
            raise LLMError(f"Model '{self.provider.model}' wasn't found.",
                           "Open Settings and press 'Load models' to pick one that exists.")
        if resp.status_code == 429:
            raise LLMError("Rate limit reached on the free tier.", "Wait a minute, or switch to Ollama.",
                           retryable=True)
        if resp.status_code == 400 and tools:
            # Some models don't support tool calling: retry once as plain chat.
            return self.complete(messages, None, temperature) | {"tools_unsupported": True}
        if resp.status_code >= 400:
            raise LLMError(f"The model returned an error ({resp.status_code}).", resp.text[:300], retryable=True)
        try:
            data = resp.json()
            return data["choices"][0]["message"]
        except (ValueError, KeyError, IndexError):
            raise LLMError("The model sent a reply I couldn't read.", resp.text[:300], retryable=True) from None

    def list_models(self) -> list[str]:
        try:
            resp = self.http.get("/models", timeout=10)
            resp.raise_for_status()
            return sorted(m["id"] for m in resp.json().get("data", []))
        except httpx.ConnectError:
            raise LLMError(f"Can't reach {self.provider.label}.", _unreachable_hint(self.provider)) from None
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code in (401, 403):
                raise LLMError("The API key was rejected.", "Paste a fresh key from build.nvidia.com.") from None
            raise LLMError(f"Couldn't list models ({exc.response.status_code}).") from None
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            raise LLMError(f"Couldn't list models: {exc}") from None


def _unreachable_hint(p: Provider) -> str:
    if p.name == "ollama":
        return f"Start Ollama (ollama.com/download), then run: ollama pull {p.model}"
    if p.name == "nvidia":
        return "Check your internet connection, or switch to Ollama for offline use."
    return f"Check that the server at {p.base_url} is running."
