# Ember

**Your own voice AI assistant, running on your PC.** Say "Ember, open Spotify", "what's on my calendar this week?" or "fix my budget spreadsheet", and it acts on your computer. It's local-first: the app only listens on `127.0.0.1`, your history stays in one folder on your PC, and with Ollama it works with no internet at all.

| | |
|---|---|
| **Brain** | NVIDIA's free API (Nemotron models) or Ollama fully offline, with automatic fallback between them. Any OpenAI-compatible server also works (LM Studio, llama.cpp, vLLM). |
| **Voice** | Push-to-talk (Ctrl+Space) or hands-free wake word. Browser speech (Chrome/Edge) or offline Whisper. Replies are spoken aloud. |
| **Actions** | Open apps, sites and web searches; calendar (add, list, delete, import/export .ics); notes; PC status (CPU, memory, disk, battery); the spreadsheet doctor. |
| **Works without a model** | Common commands are matched instantly by a built-in router, so they need no key and no internet. |
| **Your data** | Searchable history (full-text, date filters, pin, archive, trash with undo), editable messages, exports to PDF, Word, CSV, Markdown and JSON, one-click backup and restore. |

## Quick start (Windows)

1. Install **Python 3.10+** from [python.org](https://www.python.org/downloads/) and tick **"Add python.exe to PATH"**.
2. Download this folder and double-click **`Start Ember.cmd`**. The first run sets everything up (about a minute), then Ember opens in your browser at `http://127.0.0.1:8765`.
3. Click **Set up in 1 minute** and choose a brain:
   - **NVIDIA (free):** sign in at [build.nvidia.com](https://build.nvidia.com), open any model, press **Get API Key**, paste the `nvapi-...` key into Settings, then press **Load models** to pick a model.
   - **Ollama (offline):** install [Ollama](https://ollama.com/download), run `ollama pull qwen3:4b`, then choose Ollama in Settings.
4. Tap the mic (or press **Ctrl+Space**) and talk. Turn on **Hands-free** to use the wake word.

macOS / Linux: run `./start.sh`.

Prefer the terminal? `pip install -r requirements.txt` then `python -m ember`.

> Tip: to start Ember with Windows, press Win+R, type `shell:startup`, and put a shortcut to `Start Ember.cmd` in that folder.

## Things to say

| Say | What happens |
|---|---|
| "Open Spotify" / "launch Excel" | Opens the app. Unknown names are looked up in your Start menu. |
| "Go to youtube.com" / "search for flights to Durban" | Opens your browser. |
| "What's on my calendar?" / "...tomorrow" / "...this week" | Reads your events. |
| "Add lunch with Sam tomorrow at 1" | Adds an event (needs a model to understand the date). |
| "Take a note that the Wi-Fi password is on the fridge" | Saves a note. |
| "How's my battery?" / "system status" | CPU, memory, disk and battery. |
| "Check C:\Users\me\Documents\Budget.xlsx", then "fix it" | Finds `#VALUE!` causes like `35 USD` typed into a number column and saves `Budget.fixed.xlsx`. The original is never changed. |
| Anything else | Answered by your chosen model, which can also call all the actions above. |

Teach Ember your own words in **Settings, App shortcuts**: for example, `budget` opens `C:\Users\me\Documents\Budget.xlsx` and `crm` opens `https://...`.

**Practice mode** (Settings) makes Ember describe actions instead of doing them, which is handy while trying it out.

## Voice options

- **Browser speech** (default): works in Chrome and Edge with nothing to install. The browser sends audio to its own speech service, so it needs the internet.
- **Offline Whisper**: `pip install -r requirements-voice.txt` (or `.venv\Scripts\pip install -r requirements-voice.txt` on Windows), then choose **Offline Whisper** in Settings. The first use downloads the speech model (`base.en`, about 150 MB). Recording stops automatically when you stop talking.
- Hands-free mode pauses itself while Ember speaks so it doesn't hear itself.

## Privacy and safety

- The server binds to `127.0.0.1` only, rejects requests whose `Host` isn't local (DNS-rebinding defence) and blocks cross-site writes.
- Ember never runs shell commands from the model. Apps open through the operating system with a sanitised name, links must be `http(s)`, and spreadsheets are only written to a new copy.
- Every action is listed in the **Activity log**, linked to the conversation that caused it.
- API keys are stored only in your local database, shown masked in the app, and never included in backups. You can also use the `NVIDIA_API_KEY` environment variable instead.
- With NVIDIA as the brain, your messages go to NVIDIA's API. Choose Ollama to keep everything on your PC.

## Your data

Everything lives in one folder: `%APPDATA%\Ember` on Windows, `~/.ember` elsewhere (override with `EMBER_HOME`). Run `python -m ember where` to print it.

- `ember.db`: SQLite database (conversations, messages, events, notes, settings, activity log).
- `exports/`: a copy of every export, named like `ember_chat_budget-help_2026-12-19_1430.pdf`.
- `uploads/`: spreadsheets you dropped into the doctor, plus their fixed copies.

Deleted conversations, notes and events go to the trash and can be undone. The trash is emptied for good after 30 days. **Settings, Your data, Download full backup** saves everything as one JSON file, and **Restore from backup** merges one back in.

## Troubleshooting

Run the system check: in the app, click the status pill at the top (it opens Settings and the System check). From a terminal, run `python -m ember doctor` (Windows: `"Start Ember.cmd" doctor`).

| Problem | Fix |
|---|---|
| "Can't reach the Ember server" banner | The launcher window was closed. Start Ember again; your history is safe. |
| "The API key was rejected" | Paste a fresh key from build.nvidia.com in Settings. |
| "Model ... wasn't found" | Press **Load models** in Settings and pick one from the list. |
| "Can't reach Ollama" | Start Ollama, then run `ollama pull <model>`. |
| Mic does nothing | Allow microphone access in the browser address bar, and use Chrome or Edge (or switch to Offline Whisper). |
| "Browser speech needs the internet" | Switch to Offline Whisper in Settings. |
| Port already in use | `python -m ember --port 8800` |

## Development

```bash
python -m venv .venv && . .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
pytest                      # backend, API, exports and security tests
EMBER_DRY_RUN=1 python -m ember --no-browser   # run without really opening apps
```

```
ember/
  __main__.py   command line: run, doctor, where
  server.py     FastAPI app: JSON API + web UI, local-only guards
  assistant.py  one turn: router or model + tools, streamed as events, saved as it goes
  router.py     instant offline intents ("open X", "what's on my calendar")
  llm.py        OpenAI-compatible client, provider fallback, friendly errors
  tools.py      PC actions and their schemas for the model
  sheets.py     spreadsheet doctor (check and fix a copy)
  db.py         SQLite storage, full-text search, soft delete, backup and restore
  exports.py    PDF, Word, CSV, Markdown, JSON and ICS
  stt.py        optional offline speech (faster-whisper)
  doctor.py     health checks
  web/          the app: index.html, app.js, orb.js, app.css, sw.js
tests/          pytest suite
```

The web app is plain HTML, CSS and JavaScript with no build step. The UI keeps your draft, open conversation, panel and hands-free setting across reloads, and caches recent history so it can still show it if the server stops.

## License

MIT
