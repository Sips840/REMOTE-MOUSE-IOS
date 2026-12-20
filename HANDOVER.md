# Handover: RemotePad (iPhone / iPad remote mouse for a Windows laptop)

Working name is RemotePad; rename freely.

## What we're building

A personal Remote Mouse replacement. The phone or iPad becomes a trackpad, keyboard, media remote, app launcher,
clipboard bridge, power switch and system monitor for a Windows laptop on the same Wi-Fi.

Two pieces:

1. **iOS app**: SwiftUI, built as a Swift Playgrounds App project (`ipad/RemotePad.swiftpm`) so it can be opened,
   edited and run on the iPad in Swift Playgrounds (or in Xcode on a Mac). Universal: iPhone and iPad.
2. **Laptop agent** (`agent/RemotePad.Agent`): C# .NET 8 app that listens on the LAN and turns messages into real
   mouse, keyboard, media, clipboard, power and app launch actions, and reports system stats. One project builds the
   Windows tray app and a Linux program; the protocol side is shared, only the OS calls differ.

## Features

v1 (original scope):

- Trackpad: one finger move, tap = left click, two finger tap = right click, two finger drag = scroll, double tap and hold = drag.
- Keyboard: text field that sends typed text, plus Enter, Backspace, Esc, Tab, arrows, Win, Alt+Tab.
- Media: play/pause, next, previous, volume up, volume down, mute.
- App launcher: laptop sends its list of installed apps; tap one to open it. Pinned favourites on top, search box.
- Connection: auto discover, manual IP fallback, saved laptops, PIN pairing on first connect.

v1.1 (added with the custom UI):

- Every section is its own full screen (unlike Remote Mouse, where tools take half the screen). A bottom dock
  switches sections; the hamburger opens a grid of all sections.
- Trackpad is the landing screen: animated touch glow, click ripples, physical feeling left/middle/right buttons,
  scroll strip, pinch to zoom, double tap and hold to drag and drop, three finger swipe for Task View / desktop.
- Media screen: what the laptop is (host, OS), audio output device, monitors, now playing; a skeuomorphic volume knob
  (absolute volume), transport bar, ecobee style dot slider for screen brightness.
- Status screen: CPU, RAM, temperature, disks, battery, network, uptime, top processes, live sparklines.
- Keys screen (Fn): modifiers, F1 to F12 / numpad toggle, navigation cluster, arrows.
- Web screen: back, forward, new tab, full screen, close tab, zoom, refresh, home, new window, editable bookmarks.
- Windows switcher: running windows with icons, tap to focus, swipe to close.
- Clipboard: send phone clipboard to the laptop (optionally paste), pull the laptop clipboard to the phone,
  searchable history with export.
- Power: shutdown, restart, sleep, hibernate, log off, lock, with hold to confirm and an abort window.
- Files: phone to laptop (into `Downloads\RemotePad`), browse and download laptop folders, Explorer "Send to > RemotePad"
  pushes to the phone. Bytes go over a second socket on port 50506 so input never lags. See PROTOCOL.md v2.1.
- Playground: fidget knob, glowing toggle puzzle, particle field, bubble wrap.
- Light theme (soft grey, raised controls) and dark theme (charcoal, toggles glow when on).

## Repo layout

```
HANDOVER.md
PROTOCOL.md               (wire protocol, keep in sync with both apps)
README.md                 (setup and run steps)
ipad/RemotePad.swiftpm/   (Swift Playgrounds App project)
agent/RemotePad.Agent/    (.NET 8 agent: Windows tray app and Linux build from one project)
```

## Architecture

```
iOS (SwiftUI)                          Windows laptop (.NET 8)
  NWBrowser  --- mDNS _remotepad._tcp -->  mDNS advertiser
  NWConnection --- TCP :50505, JSON lines -->  TcpListener
                                               -> SendInput (mouse/keys/media)
                                               -> app catalog + launcher, window list
                                               -> Core Audio, WMI, clipboard, power
```

Transport is TCP with newline delimited JSON, `TCP_NODELAY` on both sides. The phone coalesces deltas, at most
one `move` per frame. See PROTOCOL.md for every message.

## Windows agent details

- **Input**: P/Invoke `SendInput`. Relative `MOUSEEVENTF_MOVE`; wheel accumulates fractional notches and sends `120 * whole notches`.
- **Media keys**: `VK_MEDIA_PLAY_PAUSE 0xB3`, `VK_MEDIA_NEXT_TRACK 0xB0`, `VK_MEDIA_PREV_TRACK 0xB1`,
  `VK_MEDIA_STOP 0xB2`, `VK_VOLUME_UP 0xAF`, `VK_VOLUME_DOWN 0xAE`, `VK_VOLUME_MUTE 0xAD`.
- **Absolute volume**: Core Audio endpoint volume of the default render device.
- **App catalog**: `Get-StartApps | ConvertTo-Json`, cached to disk, refreshed when older than 10 minutes.
- **Launch**: `explorer.exe shell:AppsFolder\<AppID>`, only ids in the current catalog. Never run a command string sent by the client.
- **Discovery**: mDNS `_remotepad._tcp` on 50505. If it fails, manual IP still works.
- **Pairing**: random 6 digit PIN on the console, token stored as a SHA-256 hash, 3 wrong PINs closes the connection.
- **Storage**: `%APPDATA%\RemotePad\config.json`, `apps-cache.json`, `logs\remotepad-YYYY-MM-DD.log` (7 days kept).
- **Flags**: `--forget-all`, `--port <n>`, `--startup on|off` (HKCU Run key).
- **Gotchas**: Windows Firewall prompt on first run (allow Private). UIPI blocks input into elevated windows unless the
  agent runs as admin. Temperature needs the ACPI thermal zone counter; some laptops don't expose it, the app shows "n/a".

## Linux agent details

Same project, `net8.0` target (the Windows one is `net8.0-windows10.0.19041.0`). Shared code at the top of
`agent/RemotePad.Agent`; `Windows/` and `Linux/` hold classes with the same names and methods, picked per target
with `<Compile Remove>`. Published as one self contained `remotepad` file. See `agent/LINUX.md`.

- **Input**: two uinput virtual devices (keyboard, mouse), so it works on X11 and every Wayland compositor. Needs
  `/dev/uinput` access, which `remotepad --install` grants once with a udev `uaccess` rule (pkexec / sudo).
- **Everything else** goes through the desktop's own tools, run with fixed argument lists: pactl / wpctl (volume,
  outputs, mixer), playerctl or gdbus (MPRIS now playing), wl-clipboard / xclip / xsel, wmctrl (X11 windows),
  .desktop files + gio / gtk-launch (apps), systemctl / loginctl (power), logind D-Bus (brightness),
  notify-send for the balloons, a StatusNotifierItem tray icon and menu over D-Bus (Tmds.DBus.Protocol; the top
  bar on Ubuntu, GNOME elsewhere needs the AppIndicator extension), avahi-publish-service for mDNS. Missing tools
  give a readable `err`.
- **Storage**: `~/.config/RemotePad` (config, apps cache), `~/.local/state/RemotePad/logs`, received files in the
  XDG Downloads folder `/RemotePad`.
- **Not on Linux yet**: laser, blank screen, find cursor; window switching on Wayland; mixer peak meters (always 0).

## iOS app details

- **Swift Playgrounds constraints**: single app target, no third party dependencies, iOS 17 minimum, local network
  capability and Bonjour type declared in `Package.swift`.
- **Networking**: `NWBrowser` for discovery, `NWConnection` for TCP, one `Connection` object owning socket, send queue and state.
- **Move coalescing**: deltas accumulated and flushed every 16 ms. Sensitivity and acceleration applied on the phone.
- **Persistence**: one Codable JSON store in Application Support (saved laptops, settings, pins, bookmarks, clipboard
  history, last section, toy scores), written on every change (debounced autosave). Tokens in the Keychain.
  Last app catalog per laptop cached so the Apps screen shows instantly.
- **Feedback**: status pill (Searching / Connecting / Pairing / Connected / Reconnecting (n) / Offline), loading
  overlays, toasts with Undo (5s) for destructive actions, haptics.
- **Errors**: 5s connect timeout with "Can't reach <name>..." plus Retry and Edit IP; auto reconnect with backoff
  1, 2, 4, 8, 15s while foreground.
- **Export / import**: settings, laptops (no tokens), pins and bookmarks as `remotepad-settings-YYYY-MM-DD.json`;
  clipboard history as `remotepad-clipboard-YYYY-MM-DD.csv` or `.txt`; stats snapshot as CSV.

## Acceptance checks

- Cursor follows the finger with no visible lag on home Wi-Fi.
- Play/pause and volume work with Spotify and YouTube in a browser; the knob tracks the laptop volume.
- Tapping an app opens it on the laptop within ~1s; a fake id sent by hand returns `err` and launches nothing.
- Killing the agent shows Reconnecting, restarting it reconnects without re-pairing.
- Force quitting the app and reopening restores laptop, section, settings, pins and clipboard history.
- An unpaired client can't move the mouse.

## Code style (owner's preferences)

- Write like a developer on a deadline for a personal project, not enterprise or tutorial code.
- Comments only for non obvious logic or decisions.
- Short natural names (`conn`, `apps`, `msg`).
- No try/catch unless the failure is actually handled.
- No abstraction for things used once: no interfaces, factories or DI containers.
- Never use the em dash character anywhere: code, comments, strings, docs or commit messages.

## Open questions for the owner

- App name and icon (placeholder icon for now).
- Agent at login: on by default. RemotePad.exe installs itself to `%LOCALAPPDATA%\Programs\RemotePad`, starts with Windows and lives in the tray (toggle in the tray menu).
- Apps hidden from the launcher: long press an app on the phone and choose Hide (stored on the phone).
