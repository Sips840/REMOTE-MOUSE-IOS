# RemotePad

Your own Remote Mouse: an iPhone / iPad app that drives a Windows or Linux laptop over Wi-Fi, with a skeuomorphic
"hardware" UI (soft grey plastic in light mode, charcoal with glowing controls in dark mode).

- `ipad/RemotePad.swiftpm`: the iOS app (SwiftUI, Swift Playgrounds App project, iOS 17+)
- `ipad/Xcode`: Info.plist, asset catalog (icon, launch screen) and XcodeGen spec for building the same code in Xcode on a Mac, see `ipad/Xcode/README.md`
- `agent/RemotePad.Agent`: the laptop agent (.NET 8), one project for the Windows tray app and the Linux program;
  see `agent/README.md` (Windows) and `agent/LINUX.md` (Linux)
- `PROTOCOL.md`: the wire protocol both sides speak
- `HANDOVER.md`: scope, architecture and decisions

## Quick start

1. **Laptop**:
   - Windows: install the .NET 8 Desktop Runtime, then in `agent/RemotePad.Agent` run
     `dotnet publish -f net8.0-windows10.0.19041.0 -c Release -r win-x64 --self-contained false -p:PublishSingleFile=true -o publish`,
     double click `publish\RemotePad.exe` and choose Install. It lives in the tray and offers the firewall rule
     (ports 50505 and 50506; 50506 carries file transfers). See `agent/README.md`.
   - Linux: publish `remotepad` (see `agent/LINUX.md`), run `./remotepad --install` in a terminal. It asks for your
     password once (mouse and keyboard permission, firewall) and starts in the background at every login.
   The pairing PIN shows up as a notification (and in the log) when the phone first connects.
2. **Phone / iPad**: copy `ipad/RemotePad.swiftpm` to the iPad (Files, iCloud Drive or AirDrop) and open it in
   Swift Playgrounds, then press Run. On a Mac you can open the same folder in Xcode and run it on an iPhone.
   Allow Local Network access when iOS asks.
3. The app opens on **Devices** the first time: pick the laptop under "On this network" (or Add by IP),
   type the PIN the laptop shows, done. Next launches reconnect by themselves.

## Screens

Each one is full screen; the bottom dock switches between them, the top left button shows them all.

| Screen | What it does |
|---|---|
| Trackpad (home) | Glowing dot field that follows your fingers, tap / double tap / hold for right click / double tap and hold to drag, 2 finger scroll and pinch zoom, 3 finger swipes (Task View, desktop, switch desktops), ridged scroll wheel, press and hold L / M / R buttons |
| Media | Now playing, volume knob (absolute volume, haptic detents), ecobee style dot slider for screen brightness, transport bar, sound toggle, laptop / audio output / monitor info |
| Keyboard | Live typing through the phone keyboard (dictation works), floating key feedback, sticky Ctrl / Alt / Shift / Win, Alt+Tab that holds Alt between taps, Compose mode with an autosaved draft |
| Keys | Modifiers, Task View / Desktop / Explorer / Settings, shortcut strip (copy, paste, undo, snip...), nav cluster, F1 to F12 or numpad (glow toggle), round D-pad for arrows |
| Apps | Installed apps from the laptop, search, pin, hide, offline cache with "updated" time, pull to refresh |
| Windows | Open windows with real icons on little shelves; tap to switch, long press to close |
| Web | Back, forward, tabs, full screen, zoom, reload, home; open any URL or search; editable bookmarks; recent links |
| Clipboard | Send the phone clipboard to the laptop (and paste), pull the laptop clipboard to the phone, auto receive, searchable history with pin, export CSV / TXT / PDF |
| Files | Send photos, videos and files to the laptop (`Downloads\RemotePad`), browse the laptop's Desktop, Documents, Downloads, Pictures, Videos and Music and download from them, right-click a file on the laptop and choose Send to > RemotePad to push it to the phone; progress, cancel, retry, searchable history, CSV export |
| Power | Hold to confirm shut down, restart, sleep, hibernate, sign out, lock; countdown with Abort |
| Status | CPU, RAM, temperature gauges, battery, network, disks, top processes, sparklines, CSV / PDF export |
| Playground | Spin knob with momentum, lights out puzzle, particle swarm with faders, bubble wrap |
| Devices / Settings | Discovery radar, saved laptops, pairing; tuning faders, gestures, theme, backup export / import |

## Data

Everything the app keeps (laptops, settings, pins, bookmarks, clipboard history, draft, toy scores, last screen)
lives in one JSON file in Application Support, autosaved after every change, with the previous save kept as a backup.
Pairing tokens are in the Keychain. Settings export: `remotepad-settings-YYYY-MM-DD.json`.

## Notes

- Built and syntax checked without a Mac. The agent compiles with zero warnings for Windows and Linux, and the
  Linux build passes `agent/tools/e2e_test.py`. The Swift files pass a syntax check but have not been compiled
  against the iOS SDK yet, so the first Playgrounds build may flag a few small type errors; they will point at
  exact lines.
- If Playgrounds rewrites `Package.swift`, make sure the `.localNetwork(...)` capability with `_remotepad._tcp` is still there,
  otherwise discovery and connections are blocked by iOS.
