# RemotePad agent (Windows)

The laptop side of RemotePad: `RemotePad.exe`, a .NET 8 tray app that listens on TCP 50505 (and 50506 for file
transfer), advertises itself over mDNS (`_remotepad._tcp`) and turns messages from the phone into mouse, keyboard,
media, clipboard, power and app launch actions, moves files both ways, and does the presentation and mixer extras of
v2.2. The wire protocol is in [../PROTOCOL.md](../PROTOCOL.md).

The same project also builds the Linux agent (`remotepad`); that one is described in [LINUX.md](LINUX.md). Code
shared by both is at the top of `RemotePad.Agent/`, the Windows parts (tray, SendInput, Core Audio, WMI, registry)
are in `RemotePad.Agent/Windows/`.

## Install

1. Download `RemotePad.exe`.
2. Double click it and choose **Install**.

That's it. RemotePad copies itself to `%LOCALAPPDATA%\Programs\RemotePad\RemotePad.exe` (no admin rights needed),
adds a Start menu shortcut, starts with Windows from then on and puts itself in Explorer's Send to menu. It then
offers to let phones through Windows Firewall on home and work networks; Windows asks for permission once for that.
Say no and Windows shows its own firewall question when RemotePad starts; choose Allow for private networks.

**Just run this once** starts it from where it is without installing anything.

The published exe is framework dependent: it needs the
[.NET 8 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/8.0) (x64). If it's missing, Windows says so
on start and links to the download. A self contained build (see Build) runs without it but is much bigger.

The first time a phone connects, a small window with a 6 digit PIN pops up in the bottom right corner (it doesn't
take the keyboard away from a game); type the PIN on the phone. After that the phone keeps a token and reconnects
without a PIN. The PIN is also in the log.

## The tray icon

RemotePad has no window of its own; it lives in the notification area (click the ^ arrow if Windows hides it).
Hovering shows whether a phone is connected. Double click it for the About window: status, the address to type on
the phone if it doesn't find the PC, ports and folders. Right click for the menu:

| item | what it does |
|---|---|
| Connected: *phone* / Waiting for your phone | status |
| This PC: *address* port *n* | the manual IP for the phone |
| Show pairing PIN | brings the PIN window back while a phone is waiting to pair |
| Open received files | `Downloads\RemotePad`, where uploads from the phone land |
| Open screenshots | screenshots taken from the phone |
| Open log | today's log in the default text editor |
| Start with Windows | ticked when RemotePad starts at login; click to switch |
| Allow through firewall... | adds the firewall rule again (asks Windows for permission) |
| Forget paired phones... | every phone has to pair again with a PIN; the connected one is disconnected |
| About RemotePad | version, address, ports, folders |
| Uninstall... | see below |
| Quit | stops RemotePad until the next login or until you start it again |

Notifications: when a phone connects (the first time per run, and after it was gone for more than a minute, not on
every quick reconnect), when a phone asks to pair, when a file arrives from the phone (click it to open the folder),
after Send to, and a firewall hint if no phone has connected a minute after a fresh install.

Starting RemotePad again while it's running (Start menu, double click) just shows "RemotePad is already running in
the tray"; there is only ever one.

## Updating

Double click the new `RemotePad.exe` and choose **Update**. It asks the running RemotePad to quit, copies itself over
the installed one and starts it. Settings and paired phones live in `%APPDATA%\RemotePad` and stay as they are, so
phones stay paired.

Coming from 1.2 or older (`RemotePad.Agent.exe` in a console window): close that console first, then install as
above. The install replaces the old start at login entry and the Send to shortcut; you can delete the old folder.

## Uninstalling

Tray menu, **Uninstall...**. It removes the start at login entry, the Start menu and Send to shortcuts and the
firewall rule (Windows asks for permission; saying no leaves the rule, which is harmless), quits, and deletes
`%LOCALAPPDATA%\Programs\RemotePad` a couple of seconds later. Tick **Also delete settings and paired phones** to
remove `%APPDATA%\RemotePad` too. Files received from the phone in `Downloads\RemotePad` are never deleted.

## Portable mode

`RemotePad.exe --portable` runs from wherever it is without offering to install. Everything works the same; the
tray menu's Start with Windows then points at that copy. Settings are still in `%APPDATA%\RemotePad`.

## Flags

Mostly for scripts and troubleshooting; a normal install needs none of them. Flags that only change something and
exit show the result in a small message box.

| flag | what it does |
|---|---|
| `--portable` | run from where it is, no install offer |
| `--tray-quiet` | start without the "RemotePad is running" notification (the start at login entry uses it) |
| `--port <n>` | listen on another port. Saved to `config.json`, so later runs use it too. File transfer uses `<n> + 1` |
| `--forget-all` | forget every paired phone, then keep running (phones have to pair again) |
| `--startup on` | start RemotePad when you log in (HKCU Run key, value `RemotePad`, with `--tray-quiet`), then exit |
| `--startup off` | remove that again, then exit |
| `--sendto on` | add RemotePad to Explorer's Send to menu (the default), then exit |
| `--sendto off` | remove it from Send to and stop RemotePad from adding it back on start, then exit |
| `--send <file> ...` | used by the Send to shortcut: hands the files to the running RemotePad, which offers them to the phone |

`--installed` is internal: the installer passes it to the first start of the installed copy.

## Build

Needs the .NET 8 SDK (Windows, or the official Microsoft SDK on Linux/macOS; distro packaged SDKs on Linux usually
lack the WindowsDesktop pieces and fail with `Microsoft.NET.Sdk.WindowsDesktop.targets was not found`).

```
cd agent/RemotePad.Agent
dotnet build -f net8.0-windows10.0.19041.0
dotnet publish -f net8.0-windows10.0.19041.0 -c Release -r win-x64 --self-contained false -p:PublishSingleFile=true -p:DebugType=none -o publish
```

The project has two target frameworks (`net8.0-windows10.0.19041.0` for Windows, `net8.0` for Linux), so
`publish` needs `-f`; a plain `dotnet build` builds both.

That gives one file, `publish\RemotePad.exe`, which needs the .NET 8 Desktop Runtime. Use `--self-contained true`
instead for one that runs without it (much bigger). Version, product name and icon come from
`RemotePad.Agent.csproj` and `app.ico`. The icon is a placeholder made by `agent/tools/make_icon.py`
(Python + Pillow); replace `app.ico` with the real one when there is one.

Running a build straight from `bin\` offers to install it like a download would; add `--portable` while developing.

## File transfer

The phone browses Desktop, Documents, Downloads, Pictures, Videos, Music and Received (`Downloads\RemotePad`),
downloads files, opens them with their default app or shows them in Explorer, and uploads into Received. Control
messages go over the normal connection; file bytes go over a separate TCP connection on port 50506 (control
port + 1), authenticated with the same pairing token.

- Uploads land in `%USERPROFILE%\Downloads\RemotePad`. Names are cleaned up (no folders, invalid characters or
  reserved names like `CON`), an existing file is never overwritten (` (1)`, ` (2)`... instead), and the bytes go
  to a `.part` file that is renamed when complete and deleted if the transfer breaks. The agent checks free disk
  space first.
- Paths from the phone are always relative to one of those folders; `..`, drive letters and anything resolving
  outside the folder are refused. Hidden and system files are neither listed nor served.
- Open refuses programs and scripts (`.exe`, `.bat`, `.ps1`, `.js`, `.msi`, `.lnk`, `.reg` and the like); Show in
  folder still works for them.
- Data connections idle for 30 s are closed.

### Send to > RemotePad

Installing, and every normal start of the installed copy, makes sure
`%APPDATA%\Microsoft\Windows\SendTo\RemotePad.lnk` exists and points at `RemotePad.exe --send` (a portable run only
does that when RemotePad isn't installed). In Explorer, right click files, Send to, RemotePad: a tray notification
says how many files went to the phone, and the phone gets a `file.offer` for each one. If no phone is connected the
offers wait up to an hour and are sent as soon as one pairs or reconnects. Folders are skipped. RemotePad has to be
running (a message box says so if it isn't); `--send` never starts a second one, it talks to the running RemotePad
over the `RemotePad.Send` named pipe.

The same pipe takes two control lines from another `RemotePad.exe`: `::quit` (used by Update) and `::show` (a second
start). A line starting with `::` is never treated as a file path. The pipe only accepts the same Windows user.

`--sendto off` removes the shortcut and remembers that in `config.json`; `--sendto on` brings it back.

## Extras (v2.2)

### App mixer

Like the Windows volume mixer, for the default output device. `mix.list` returns the device volume first (id
`master`, named after the device), then one item per audio session (an app that has opened the output): name from
the exe's description, process name, volume, mute, current peak and a 32 px icon. While the phone is subscribed to
`mix` the agent pushes the list every second (without icons) and the peak levels every 100 ms. Session ids are a
short hash of the Windows session instance id, so they stay the same while the app keeps its session and change if
it restarts. Unplugging or switching the output is picked up on the next refresh.

### Now playing and output devices

`media` and `info.media` carry the position and length of the track when the app reports a timeline, plus the cover
art as a JPEG of at most 300 px. The art goes out only when it changed since the last message to that phone
(`artId`); between Windows timeline updates the position is moved along by the agent while playing. `media.seek`
works when the app allows it (Spotify, browsers and Media Player mostly do); otherwise the phone gets an error.

`info.audio.devices` lists the active outputs. `audio.set` makes one the default for every role (console, multimedia,
communications). Windows has no public API for this; the agent uses the undocumented `IPolicyConfig` COM interface,
the same one the Sound settings page uses. It has worked unchanged since Windows 7, but a future update could break
it; the phone then gets "This version of Windows doesn't let RemotePad switch outputs".

### Presentation helpers

- **Laser**: a glowing dot (red unless the phone picks a colour) over everything on the primary screen. It ignores
  the mouse, never takes focus, isn't in screenshots, and hides after 3 s without updates.
- **Find cursor**: rings expand around the mouse pointer for about a second.
- **Blank**: a black full screen window on the primary screen. It takes focus, so Esc on the laptop (or Alt+F4) also
  removes it.

Sizes follow the Windows display scale.

### Screenshots

`screen.shot` captures every screen, or one monitor by its index in `info.monitors`, saves a PNG as
`%APPDATA%\RemotePad\shots\Screenshot YYYY-MM-DD HH-MM-SS.png` (the last 20 are kept) and offers it to the phone
like a Send to file. Capturing fails while the laptop is locked.

### Alerts

Pushed to the phone while it's subscribed to `alerts` (the app always is); with no phone connected they only go to the
log, nothing is saved for later.

- **battery**: below 20% and not plugged in. Once per drop; it fires again only after charging above 25% or plugging in.
- **hot**: the temperature reading (see Temperature below) is over 90 C. At most every 10 minutes.
- **download**: a new file in the top level of `Downloads`, once it's finished (same size for about a second and not
  open for writing). In progress names (`.tmp`, `.crdownload`, `.part`, `.partial`), hidden files, empty placeholders
  and subfolders such as `Downloads\RemotePad` are ignored.

### Image clipboard

Over the data connection: a `put` with `"clip": true` (up to 50 MB of PNG, JPEG, GIF, BMP or TIFF) goes onto the
laptop clipboard instead of into a file, as a bitmap plus a PNG copy so apps that understand PNG keep transparency.
A `get` with `"clip": true` returns the clipboard image as `clipboard.png`, or an error when there's none.

## Firewall

Install offers to add the rule, and the tray menu's **Allow through firewall...** does it again at any time. Both run,
elevated (one UAC prompt):

```
netsh advfirewall firewall delete rule name=RemotePad
netsh advfirewall firewall add rule name=RemotePad dir=in action=allow program="<path to RemotePad.exe>" enable=yes profile=private,domain
```

A program rule covers every port RemotePad listens on (TCP 50505 and 50506, UDP 5353 for mDNS) on private and domain
networks, not public ones. If you declined, Windows asks by itself when RemotePad starts; allow **Private**. If the
phone still can't connect or file transfer fails:

- Make sure the Wi-Fi network is set to Private (Settings, Network, your Wi-Fi, Network profile type).
- Windows Defender Firewall, Allow an app through firewall, tick RemotePad for Private.

The log gets a reminder if nobody has connected within 60 seconds, and right after a fresh install a notification
offers the firewall step too.

## Admin and UIPI

Windows blocks input from a normal process into elevated windows (Task Manager, installers, admin terminals, some
games' launchers). If the cursor stops responding over one of those, that's UIPI, not a bug. Run the agent as
administrator if you need to control them (right click RemotePad in the Start menu, More, Run as administrator,
after quitting the one in the tray). The log mentions it on start when it isn't elevated.

## Temperature

The Status screen temperature comes from the ACPI thermal zone (`Win32_PerfFormattedData_Counters_ThermalZoneInformation`,
falling back to `MSAcpi_ThermalZoneTemperature`, which needs admin). Many laptops don't expose a real CPU sensor
there, or report a fixed board temperature. When neither works the agent sends `null` and the app shows "n/a"; it
stops asking WMI after the first failure until the agent restarts.

## Data locations

All in `%APPDATA%\RemotePad\`:

| file | contents |
|---|---|
| `config.json` | port, machine id, paired devices (name, SHA-256 of the token, paired/last seen), `hiddenApps`, `sendTo` |
| `apps-cache.json` | last app catalog from `Get-StartApps`, refreshed when older than 10 minutes |
| `logs\remotepad-YYYY-MM-DD.log` | one log per day, files older than 7 days are deleted on start |
| `shots\` | screenshots taken from the phone, the newest 20 are kept |

`hiddenApps` takes app ids or names; those apps are left out of the list sent to the phone and can't be launched.
Delete `config.json` to reset everything (the machine id changes too, so phones treat it as a new laptop).

## Testing by hand with ncat

`ncat` comes with Nmap. Each line you type is one message.

```
ncat 192.168.1.20 50505
{"t":"hello","name":"ncat","v":2}
```

The agent answers with `welcome ... "paired":false` and pops up the PIN window. Then:

```
{"t":"pair","pin":"123456"}
```

You get `{"t":"pair.ok","token":"..."}`. From now on this connection is paired:

```
{"t":"move","dx":40,"dy":0}
{"t":"click","b":"left","n":1}
{"t":"scroll","dx":0,"dy":-2.5}
{"t":"text","s":"hello from ncat\n"}
{"t":"key","k":"tab","mods":["alt"]}
{"t":"info.get","rid":"1"}
{"t":"apps.list","rid":"2"}
{"t":"apps.launch","id":"not-a-real-app","rid":"3"}
{"t":"sub","topics":["stats","media"]}
{"t":"ping"}
```

The v2.2 extras:

```
{"t":"mix.list","rid":"6"}
{"t":"laser","on":true,"x":0.5,"y":0.5}
{"t":"laser","on":false}
{"t":"cursor.find"}
{"t":"screen.shot","rid":"7"}
{"t":"blank","on":true}
{"t":"blank","on":false}
```

Next time, reconnect with the token instead of a PIN:

```
{"t":"hello","name":"ncat","token":"<token from pair.ok>","v":2}
```

The agent closes idle connections (no message for 30 s once paired), so send a `ping` now and then while poking at it.

File transfer by hand: browse on the paired connection,

```
{"t":"fs.roots","rid":"4"}
{"t":"fs.list","root":"desktop","path":"","rid":"5"}
```

then fetch from a second terminal on the data port (the file bytes follow the `get.ok` line):

```
ncat 192.168.1.20 50506
{"t":"get","token":"<token>","root":"desktop","path":"notes.txt"}
```

Uploading needs the exact byte count in the header, so it's easier from a script than typed by hand.

## Troubleshooting

- **Phone doesn't find the laptop**: mDNS is often blocked by the firewall or by guest / "client isolation" Wi-Fi.
  Use the manual IP from the tray menu or the About window. If the log says mDNS advertising failed, manual IP still
  works.
- **Can't connect with the manual IP either**: firewall (see above), wrong network profile, or the phone is on a
  different network (guest Wi-Fi, mobile data, VPN).
- **"Port 50505 is already in use"**: an older RemotePad is still running (look for RemotePad.Agent in Task Manager,
  or a console window) or another program has the port; quit it or pick another port with `--port`.
- **Control works but files don't**: port 50506 is blocked by the firewall (see above), or the log says file
  transfer is off because 50506 is taken by something else (the About window then says "file transfer off");
  `--port` moves both.
- **Send to says RemotePad isn't running**: start it from the Start menu first; Send to only hands files to a
  running RemotePad.
- **No RemotePad in Send to**: check the log for "Couldn't add RemotePad to Explorer's Send to menu", run once
  with `--sendto on`, and make sure you're running `RemotePad.exe` (not `dotnet RemotePad.dll`).
- **Cursor feels too fast or uneven**: Windows applies its own pointer speed and "Enhance pointer precision" on top
  of the phone's acceleration. Turn that off in Mouse settings, Additional mouse settings, Pointer Options.
- **Input works except in some windows**: UIPI, see above.
- **Volume knob doesn't move / says no audio device**: no default playback device, or it was just unplugged. Pick
  one in Sound settings.
- **Brightness says not supported**: external monitors and most desktops don't expose brightness to Windows.
- **Now playing is empty**: the app has to publish media controls to Windows (Spotify, browsers, Media Player do).
- **No cover art or position**: the app doesn't give Windows a thumbnail or a timeline; some browsers only do for
  some sites.
- **An app is missing from the mixer**: it only shows up once it has opened the default output (played something).
- **No download alerts**: only files directly in `Downloads` count, and the phone has to be connected at the time.
- **Apps list is empty or stale**: send `apps.list` with `"force":true`. It runs
  `powershell Get-StartApps`, which can be slow the first time.
- **Hibernate fails**: hibernation is off; enable it with `powercfg /hibernate on` from an admin terminal.
- **Paired phone lost or want to start over**: tray menu, Forget paired phones.
- **No tray icon after login**: check Start with Windows in the tray menu (start it from the Start menu first), and
  that Windows didn't hide it behind the ^ arrow.
- **Nothing happens on double click of RemotePad.exe**: the .NET 8 Desktop Runtime is missing (Windows normally offers
  the download), or RemotePad is already running in the tray.
- Logs are in `%APPDATA%\RemotePad\logs\` (tray menu, Open log).
