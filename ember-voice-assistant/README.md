# Ember

**Your own voice AI assistant, running on your PC.** Say "Ember, open Spotify", "what's on my calendar this week?" or "fix my budget spreadsheet", and it acts on your computer. It's local-first: the app only listens on `127.0.0.1`, your history stays in one folder on your PC, and with Ollama it works with no internet at all.

| | |
|---|---|
| **Brain** | NVIDIA's free API (Nemotron models) or Ollama fully offline, with automatic fallback between them. Any OpenAI-compatible server also works (LM Studio, llama.cpp, vLLM). |
| **Voice** | Push-to-talk (Ctrl+Space) or hands-free wake word. Browser speech (Chrome/Edge) or offline Whisper. Voice lock ignores music and other people. Replies are spoken aloud. |
| **Dashboard** | A HUD console: live globe, today's requests and actions, 7-day activity, CPU/memory/battery gauges, what's up next and recent actions. |
| **Actions** | Open apps, sites and web searches; calendar (add, list, delete, import/export .ics); notes; PC status (CPU, memory, disk, battery); the spreadsheet doctor. |
| **Works without a model** | Common commands are matched instantly by a built-in router, so they need no key and no internet. |
| **Your data** | Searchable history (full-text, date filters, pin, archive, trash with undo), editable messages, exports to PDF, Word, CSV, Markdown and JSON, one-click backup and restore. |

## Install on Linux

Works on Ubuntu, Debian, Fedora, Arch, Mint, Pop!_OS and similar. Nothing needs sudo, except installing Python's `venv` module if your distro leaves it out.

```bash
tar xzf ember-0.1.0-linux.tar.gz
cd ember-0.1.0
./install.sh
```

The installer asks two questions: whether to install **offline speech** (recommended on Linux, because Chromium and Firefox on Linux have no working speech engine) and whether to **start Ember when you log in**. Non-interactive: `./install.sh --yes --voice --autostart --start`.

It installs:

| Where | What |
|---|---|
| App menu | **Ember** (right-click it for **Quit Ember** and **System check**) |
| `~/.local/bin/ember` | the command: `ember`, `ember stop`, `ember status`, `ember open`, `ember doctor` |
| `~/.local/share/ember-app/` | the app and its private Python environment |
| `~/.local/share/ember/` | your data (conversations, notes, exports, `ember.log`) |
| `~/.config/systemd/user/ember.service` | only with autostart (falls back to `~/.config/autostart` without systemd) |

Ember opens in its own window when Google Chrome, Edge, Brave or Chromium is installed, and in your default browser otherwise. "Open Spotify", "open Excel" and so on find apps the way your app menu does, including Flatpak and Snap apps, and Windows names map to Linux apps (Excel opens LibreOffice Calc, File Explorer opens Files).

Upgrade: run the new version's `./install.sh` (your data is kept). Remove: `~/.local/share/ember-app/uninstall.sh` (add `--purge` to also delete your data).

If the installer says Python can't create environments, install the venv module (Ubuntu/Debian: `sudo apt install python3-venv`) and run it again.

## Install on Windows

1. Install **Python 3.10+** from [python.org](https://www.python.org/downloads/) and tick **"Add python.exe to PATH"** (or run `winget install Python.Python.3.12`).
2. Unzip `ember-0.1.0-windows.zip` and double-click **`Install Ember.cmd`**.

That adds **Ember** to the Start menu and desktop, an optional start at sign-in, an `ember` command, and an entry in **Settings, Apps** so it uninstalls like any other app. Ember runs in the background with no console window, opens as its own Edge or Chrome window, and stops with **Quit Ember** (Start menu, or Settings inside Ember). Your data lives in `%APPDATA%\Ember`.

Just want to try it without installing? Double-click **`Start Ember.cmd`** instead. It runs Ember from the folder with a console window.

## First run (both)

Click **Set up in 1 minute** in Ember and choose a brain:

- **NVIDIA (free):** sign in at [build.nvidia.com](https://build.nvidia.com), open any model, press **Get API Key**, paste the `nvapi-...` key into Settings, then press **Load models** to pick a model.
- **Ollama (fully offline):** install [Ollama](https://ollama.com/download) (Linux: `curl -fsSL https://ollama.com/install.sh | sh`), run `ollama pull qwen3:4b`, then choose Ollama in Settings.

Then tap the mic (or press **Ctrl+Space**) and talk, or turn on **Hands-free** and say "Ember, ...".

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

- **Offline Whisper** (default on Linux when installed): speech is turned into text on your PC, in any browser, with no internet. Choose it during install (`./install.sh --voice`, or answer yes in `Install Ember.cmd`), or later in **Settings, Speech recognition**. The first time you talk it downloads the speech model (`base.en`, about 150 MB). Push-to-talk stops by itself when you pause, and hands-free mode listens for phrases and wakes on your wake word.
- **Browser speech** (default on Windows): works in Edge and Google Chrome with nothing to install. The browser sends audio to its own speech service, so it needs the internet. It usually doesn't work in Chromium or Firefox on Linux.
- Hands-free mode pauses itself while Ember speaks so it doesn't hear itself.

### Voice lock: ignore music and other people

Whisper writes down everything the microphone hears, including song lyrics, the TV and people nearby. **Voice lock** fixes that: open **Settings, Voice, Teach Ember my voice** and read three short sentences (turn the music off first). Ember stores a voice fingerprint (numbers, not audio) and from then on compares every phrase it hears against it. Phrases that don't sound like you are dropped before Ember acts, and are shown briefly under the globe as "Ignored (not your voice)".

- Works with offline speech (it needs the 26 MB voice model, downloaded from Settings with one click).
- **How strict**: Relaxed misses fewer of your words in noisy rooms; Strict ignores more background. Use **Test it** to check.
- **Forget my voice** deletes the fingerprint. It is never put in backups.
- Limits: if you talk over the music at the same moment as the singer, some lyrics can slip into that phrase. Talking a little closer to the mic helps most.

## Privacy and safety

- The server binds to `127.0.0.1` only, rejects requests whose `Host` isn't local (DNS-rebinding defence) and blocks cross-site writes.
- Ember never runs shell commands from the model. Apps open through the operating system with a sanitised name, links must be `http(s)`, and spreadsheets are only written to a new copy.
- Every action is listed in the **Activity log**, linked to the conversation that caused it.
- API keys are stored only in your local database, shown masked in the app, and never included in backups. You can also use the `NVIDIA_API_KEY` environment variable instead.
- With NVIDIA as the brain, your messages go to NVIDIA's API. Choose Ollama to keep everything on your PC.

## Your data

Everything lives in one folder: `%APPDATA%\Ember` on Windows, `~/.local/share/ember` on Linux, `~/Library/Application Support/Ember` on macOS (override with `EMBER_HOME`). Run `ember where` to print it.

- `ember.db`: SQLite database (conversations, messages, events, notes, settings, activity log).
- `exports/`: a copy of every export, named like `ember_chat_budget-help_2026-12-19_1430.pdf`.
- `uploads/`: spreadsheets you dropped into the doctor, plus their fixed copies.
- `ember.log`: messages from Ember when it runs without a console (from the app menu, Start menu or at login).

Deleted conversations, notes and events go to the trash and can be undone. The trash is emptied for good after 30 days. **Settings, Your data, Download full backup** saves everything as one JSON file, and **Restore from backup** merges one back in.

## Troubleshooting

Run the system check: in the app, click the status pill at the top (it opens Settings and the System check). From a terminal, run `ember doctor`, or use **System check** in the app menu (Linux) or Start menu (Windows). Problems while running are written to `ember.log` in your data folder.

| Problem | Fix |
|---|---|
| "Can't reach the Ember server" banner | The launcher window was closed. Start Ember again; your history is safe. |
| "The API key was rejected" | Paste a fresh key from build.nvidia.com in Settings. |
| "The model ran out of room" / "thought about it but didn't answer" | Turn on **Fast replies** in Settings (on by default). |
| Music or other voices end up in what Ember hears | Set up **Voice lock** in Settings, Voice. |
| "Model ... wasn't found" | Press **Load models** in Settings and pick one from the list. |
| "Can't reach Ollama" | Start Ollama, then run `ollama pull <model>`. |
| Mic does nothing | Allow microphone access in the browser address bar. On Linux, use Offline Whisper (`./install.sh --voice`). |
| "Browser speech needs the internet" | Switch to Offline Whisper in Settings. |
| Linux: no microphone found | Check the input device in your sound settings (PipeWire/PulseAudio), then reload Ember. |
| Linux: `ember: command not found` | Log out and in again, or add `~/.local/bin` to your PATH. |
| Windows: nothing happens when starting | Look in `%APPDATA%\Ember\ember.log`, or run **Ember system check** from the Start menu. |
| Port already in use | `ember --port 8800` |

## Development

```bash
python -m venv .venv && . .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
pytest                      # backend, API, exports and security tests
EMBER_DRY_RUN=1 python -m ember --no-browser   # run without really opening apps
python scripts/build_release.py                # dist/ember-<version>-linux.tar.gz and -windows.zip
```

```
ember/
  __main__.py   command line: run, open, stop, status, doctor, where
  server.py     FastAPI app: JSON API + web UI, local-only guards
  assistant.py  one turn: router or model + tools, streamed as events, saved as it goes
  router.py     instant offline intents ("open X", "what's on my calendar")
  llm.py        OpenAI-compatible client, provider fallback, friendly errors
  tools.py      PC actions and their schemas for the model
  platform_apps.py  Linux app-menu lookup (.desktop, Flatpak, Snap) and the app window
  sheets.py     spreadsheet doctor (check and fix a copy)
  db.py         SQLite storage, full-text search, soft delete, backup and restore
  exports.py    PDF, Word, CSV, Markdown, JSON and ICS
  stt.py        optional offline speech (faster-whisper)
  voice_id.py   voice lock: speaker fingerprint, enrollment, filtering (sherpa-onnx)
  doctor.py     health checks
  web/          the app: index.html, app.js, orb.js (the globe), app.css (HUD theme), sw.js
tests/          pytest suite
install.sh, uninstall.sh            Linux (and macOS) installer
Install Ember.cmd, installers/       Windows installer and uninstaller
Start Ember.cmd, start.sh           run from the folder without installing
```

The web app is plain HTML, CSS and JavaScript with no build step. The UI keeps your draft, open conversation, panel and hands-free setting across reloads, and caches recent history so it can still show it if the server stops.

## License

MIT
