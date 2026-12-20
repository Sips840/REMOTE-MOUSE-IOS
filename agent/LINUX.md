# RemotePad agent (Linux)

The same agent as on Windows, built from the same project for Linux desktops: `remotepad`, one self contained
program (nothing else to install for it to run). Pairing, sessions, file transfer, Send to offers and every protocol
message are the same code as the Windows build; only the parts that talk to the desktop differ
(`RemotePad.Agent/Linux/`). Works on X11 and Wayland (GNOME, KDE Plasma, XFCE, Cinnamon, MATE, Sway, Hyprland) on
Ubuntu, Debian, Fedora, Mint, Arch and the like. The wire protocol is in [../PROTOCOL.md](../PROTOCOL.md).

It has a tray icon with a menu on desktops that show StatusNotifierItems (the top bar on Ubuntu, see
[Tray icon](#tray-icon)), and uses notifications (`notify-send`) for the pairing PIN, a phone connecting, a file
arriving and Send to results.

## Install

```
chmod +x remotepad
./remotepad --install
```

Running `./remotepad` from a terminal without flags asks the same thing (**n** runs it once from where it is).
Everything goes into your home folder, no root needed for that part:

| step | where |
|---|---|
| the program | `~/.local/lib/remotepad/remotepad` (plus a `version` file) |
| the `remotepad` command | symlink `~/.local/bin/remotepad` |
| app menu entry | `~/.local/share/applications/remotepad.desktop` |
| start at login | `~/.config/autostart/remotepad.desktop` (XDG autostart, runs `remotepad --background`) |
| icon | `~/.local/share/icons/hicolor/<n>x<n>/apps/remotepad.png`, 22, 24, 32, 48 and 256 px (the images in `app.ico`) |
| Send to RemotePad | file manager entries, see below |

Next it checks which helper tools are missing (see [What needs which tool](#what-needs-which-tool)) and asks
**Install them now? [Y/n]** (Enter means yes). On Ubuntu GNOME that's typically `playerctl`, `wl-clipboard`, `xclip`,
`pulseaudio-utils`, `avahi-utils`, `gnome-screenshot` and `libnotify-bin`; `wmctrl` and `xdotool` only on an X11
session. Without a terminal to ask in, they're only installed with `--install --with-helpers`.

Then one step needs administrator rights, so it asks for your password once (`pkexec`, or `sudo` when there's no
pkexec). It runs one fixed script that:

- writes `/etc/udev/rules.d/60-remotepad-uinput.rules`:
  `KERNEL=="uinput", SUBSYSTEM=="misc", TAG+="uaccess", OPTIONS+="static_node=uinput"`. That gives whoever is
  logged in at the machine access to `/dev/uinput`, which is how RemotePad creates its virtual mouse and keyboard.
- loads the `uinput` module now and at every boot (`/etc/modules-load.d/remotepad.conf`) and reloads udev
  (`udevadm control --reload-rules`, `udevadm trigger --name-match=uinput`)
- if ufw is active: `ufw allow 50505:50506/tcp` and `ufw allow 5353/udp`; if firewalld is running: adds
  `50505-50506/tcp` and the `mdns` service to the default zone permanently and reloads. Nothing otherwise.
- installs the helper packages you said yes to, from a fixed list (never anything a phone sent):
  `DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends -o DPkg::Lock::Timeout=120 <packages>`
  on Debian / Ubuntu, `dnf install -y --setopt=install_weak_deps=False` on Fedora, `pacman -S --needed --noconfirm`
  on Arch. If that fails it refreshes the package lists (apt) and tries each package on its own; the ones that still
  fail are named and the rest of the install carries on. Other distributions get the command to run by hand.

The udev part only runs while the rule isn't there yet, and only missing helpers are offered, so running
`remotepad --install` again later asks for nothing that's already done.

Say no (or cancel) and everything except mouse and keyboard control still works; run `remotepad --install` again
later. Finally it starts the installed copy in the background (detached from the terminal, output in
`~/.local/state/RemotePad/logs/output.log`) and exits.

When the phone connects for the first time, the 6 digit PIN pops up as a notification that stays until the phone
has paired. It's also in the log. After that the phone reconnects with its token, no PIN.

## Tray icon

RemotePad shows an icon through StatusNotifierItem, the D-Bus tray protocol that KDE, Ubuntu's AppIndicators and
most panels speak:

- **Ubuntu (GNOME)**: in the top bar, on the right. Ubuntu ships the "Ubuntu AppIndicators" extension switched on.
- **GNOME elsewhere** (Fedora, Debian, Arch...): GNOME has no tray of its own. Install the **AppIndicator and
  KStatusNotifierItem Support** extension (package `gnome-shell-extension-appindicator`, or from
  [extensions.gnome.org](https://extensions.gnome.org/) with the Extension Manager app), switch it on
  (`gnome-extensions enable appindicatorsupport@rgcjonas.gmail.com`) and log out and back in. RemotePad notices it
  without a restart.
- **KDE Plasma, XFCE, Cinnamon**: in the system tray, nothing to install. Sway and Hyprland: waybar's `tray` module.

Click it for the menu:

| item | does |
|---|---|
| Connected: *phone* / Waiting for your phone | status (greyed out) |
| This laptop: *ip:port* | the address to type on the phone if it doesn't find the laptop (greyed out) |
| Show pairing PIN | shows the PIN notification again; only while a phone is waiting to pair |
| Open received files, Open screenshots, Open log | open the folder or today's log (`xdg-open`, else `gio open`) |
| Start at login | ticked while the autostart entry exists; click to add or remove it (same as `--startup on\|off`) |
| Forget paired phones... | asks with a Forget button on a notification, then does `--forget-all` and disconnects the phone. With an older `notify-send` that can't show buttons, click it twice (within 20 s) instead. |
| About RemotePad | version, addresses, ports, paired phones, settings and log folders, as a notification |
| Quit | stops RemotePad until the next login or start from the app menu |

Without a tray (no `org.kde.StatusNotifierWatcher` on the session bus, as on GNOME without the extension) the log
says "No tray on this desktop (install the AppIndicator extension to get one)" once and everything else works the
same; the icon appears as soon as a tray shows up. `remotepad --status` says whether this desktop has one. The
notifications show either way.

## Running

- At login: the autostart entry runs `remotepad --background`.
- App menu: **RemotePad** starts it if it isn't running; if it is, you get a notification saying so.
- Tray menu: **Quit** stops it.
- Terminal: `remotepad` (an installed copy, or `--portable` for any copy) runs in the foreground and prints what it's
  doing, including the PIN; Ctrl+C stops it. Closing the terminal stops it too; `--background` ones ignore that.
- `remotepad --status` says whether it's running (and which phone is connected), the address to type on the
  phone, the ports, paired phones, whether mouse and keyboard control is allowed, whether the desktop has a tray,
  which optional tools it found, and which helpers are missing, what each would unlock and the command that
  installs them.

There's only ever one per user (a lock file in `$XDG_RUNTIME_DIR`). It stops cleanly on SIGTERM (logout).

## What needs which tool

RemotePad uses what the desktop already has and runs it with fixed arguments; nothing the phone sends ever becomes
a command line. A missing tool never stops the agent: that one feature answers with a readable error on the phone
(for example "Volume control needs pactl (pulseaudio-utils) or wpctl (WirePlumber)"). `remotepad --status` lists
the tools it found.

| feature | uses | package (Debian / Ubuntu, Fedora, Arch) |
|---|---|---|
| mouse, keyboard, shortcuts, zoom | `/dev/uinput` (kernel 4.5+), set up by `--install` | built in |
| typing text on a non US layout, or emoji / accents | `wtype` (Wayland, wlroots; not tried on GNOME, which has no virtual keyboard protocol) or `xdotool` (X11); otherwise paste through the clipboard | `wtype` / `xdotool` |
| volume, mute, output devices, app mixer | `pactl` (PipeWire or PulseAudio); `wpctl` for volume and mute only | `pulseaudio-utils`, `pulseaudio-utils`, `libpulse` |
| now playing, play / pause / next, seek | `playerctl`, else `gdbus` (MPRIS over D-Bus) | `playerctl`; gdbus comes with GLib |
| cover art and icons at the right size | ImageMagick (`magick` or `convert`); without it only small images are sent as they are | `imagemagick`, `ImageMagick`, `imagemagick` |
| clipboard text | `wl-copy` / `wl-paste` (Wayland), `xclip` or `xsel` (X11) | `wl-clipboard`, `xclip`, `xsel` |
| clipboard images | `wl-clipboard` or `xclip` (not xsel) | as above |
| window list, switch, close | `wmctrl` (X11), `xdotool` as a fallback to switch; on GNOME Wayland the Window Calls extension (below) | `wmctrl`, `xdotool` |
| app list | `.desktop` files (no tool) | |
| launching apps | `gio launch`, `gtk-launch` or `kioclient exec` | GLib / GTK / KIO, normally installed |
| opening links and files | `xdg-open` | `xdg-utils` |
| brightness | systemd-logind over `gdbus` (no root needed), else `brightnessctl` | built in / `brightnessctl` |
| power | `systemctl` and `loginctl` (systemd) | built in |
| screenshots | GNOME: `gnome-screenshot`, then the Shell's own D-Bus call; elsewhere the first that works: `grim` (Sway, Hyprland), `gnome-screenshot`, `spectacle`, `xfce4-screenshooter`, ImageMagick `import` (X11), `scrot` (X11) | per desktop (`gnome-screenshot` on GNOME) |
| notifications | `notify-send` | `libnotify-bin`, `libnotify`, `libnotify` |
| tray icon | StatusNotifierItem over D-Bus (built in); on GNOME the AppIndicator extension, see [Tray icon](#tray-icon) | `gnome-shell-extension-appindicator` (GNOME only, Ubuntu has it) |
| being found by the phone | `avahi-publish-service` when the Avahi daemon runs, else RemotePad's own mDNS | `avahi-utils`, `avahi-tools`, `avahi` |

Everything at once:

```
sudo apt install playerctl pulseaudio-utils wl-clipboard xclip wmctrl xdotool imagemagick libnotify-bin avahi-utils gnome-screenshot
sudo dnf install playerctl pulseaudio-utils wl-clipboard xclip wmctrl xdotool ImageMagick libnotify avahi-tools gnome-screenshot
sudo pacman -S playerctl libpulse wl-clipboard xclip wmctrl xdotool imagemagick libnotify avahi gnome-screenshot
```

`remotepad --install` does the same for the missing ones (minus ImageMagick), and `remotepad --status` lists what's
still missing.

### GNOME on Wayland: switching windows

Wayland doesn't let programs see other apps' windows, but GNOME Shell extensions can. Install
**Window Calls** (by ickyicky) from [extensions.gnome.org](https://extensions.gnome.org/), easiest with the
Extension Manager app (`sudo apt install gnome-shell-extension-manager`, then Browse, search "Window Calls",
Install), and make sure it's switched on. RemotePad then lists, switches and closes windows through it
(`org.gnome.Shell.Extensions.Windows` on the session bus: `List`, `GetTitle`, `Activate`, `Close`); no restart of
RemotePad needed, though GNOME may want a logout before a newly installed extension shows up. Without it the phone
says "On GNOME Wayland, install the 'Window Calls' GNOME extension (extensions.gnome.org) to switch windows from your
phone".

### How the features map

- **Input**: two uinput devices, "RemotePad keyboard" and "RemotePad mouse". Relative motion, left / right / middle
  buttons, wheel and horizontal wheel with the high resolution events (fractional scrolling in libinput), every key
  name in PROTOCOL.md, media keys. Zoom is Ctrl + wheel. Keys and buttons a phone holds down are released when it
  disconnects. Without access to `/dev/uinput` every input message gets "RemotePad needs permission to control the
  mouse and keyboard. Run: remotepad --install (it sets this up)"; once access appears (after the install, or the
  next login) it starts working without a restart.
- **Text**: plain ASCII on a US layout is typed as key presses. Anything else goes through `wtype` (Wayland, not on
  GNOME) or `xdotool type` (X11) when installed, otherwise it's put on the clipboard, pasted with Ctrl+V and the old
  clipboard comes back half a second later. On GNOME Wayland that paste is the path for all such text. The layout is read from GNOME's input sources, KDE's `kxkbrc`, `setxkbmap` or
  `localectl`.
- **Media**: play / pause, next, previous and stop go to the MPRIS player (the one playing, else the first);
  without one they're media keys. Volume keys are sent as keys so the desktop shows its volume popup, or set through
  pactl without uinput. `media` / `info.media` carry title, artist, player name, position, length and cover art
  (`mpris:artUrl`: a local file, or downloaded with a 5 s timeout and a 2 MB cap; shrunk to a 300 px JPEG by
  ImageMagick, or sent as it is when under 150 KB).
- **Volume and outputs**: the default sink. `info.audio.devices` are the sinks (id = sink name); `audio.set` makes
  one the default and moves everything that's playing to it.
- **Mixer**: the default sink as `master`, then one item per app playing on it (sink input; id = its index).
- **Brightness**: the laptop panel from `/sys/class/backlight`, set through logind's `SetBrightness`. External
  monitors and desktops have none (`brightness: null`).
- **Stats**: `/proc` and `/sys`: CPU, memory (total minus available), temperature (k10temp / coretemp / zenpower /
  acpitz, else the hottest thermal zone), battery, network (all interfaces but `lo`), real disks (ext4, btrfs, xfs,
  f2fs, ntfs, vfat, exfat; no snaps, loops or tmpfs), uptime, processes and the top five by memory.
- **Monitors** (`info.monitors`): `xrandr` where there's an X server, else the connected outputs in
  `/sys/class/drm` (size only).
- **Apps**: every `.desktop` file in `~/.local/share/applications`, `$XDG_DATA_DIRS`, the Flatpak exports and
  `/var/lib/snapd/desktop/applications`, skipping NoDisplay, Hidden, other desktops' OnlyShowIn / NotShowIn and
  entries whose TryExec is missing. Names in your language when the file has them. Ids are desktop file ids
  (`org.mozilla.firefox.desktop`); only ids in the list can be launched. Cached for 10 minutes like on Windows.
- **Windows**: X11 `wmctrl -lpx`; GNOME Wayland the Window Calls extension (normal windows only, the ids it gives;
  an id from the phone is only used if it's in a fresh list). The app name and icon come from the matching
  `.desktop` entry (by WM class / app id).
- **Clipboard**: polled every second while the phone is subscribed; RemotePad's own changes aren't sent back. On
  GNOME Wayland it reads through XWayland with `xclip` (no flicker). With only `wl-paste` there, it first tries
  `wl-paste --watch` (needs the data control protocol, which GNOME lacks, so it normally exits at once) and otherwise
  reads at most every 2 s and only while the phone is subscribed, because each wl-paste read on GNOME briefly maps a
  window. Install `xclip` to avoid that.
- **Power**: shutdown, restart (after the delay on RemotePad's own timer, so abort cancels it), sleep, hibernate
  (refused when logind says it can't), lock (`loginctl lock-session`), sign out (the desktop's own logout first: `gnome-session-quit`,
  KDE's ksmserver or `xfce4-session-logout`, so apps can save; `loginctl terminate-session` only as a last resort).
- **Screenshots**: saved in `~/.local/share/RemotePad/shots` (newest 20 kept) and offered to the phone. One monitor
  works with grim and ImageMagick's import; the other tools capture everything. GNOME 42 and later only let
  allowlisted apps capture the screen: `gnome-screenshot -f` is one of them. If it fails, RemotePad tries
  `org.gnome.Shell.Screenshot.Screenshot` over D-Bus itself (allowed on older GNOME, refused on newer), then says to
  install gnome-screenshot.

## Send to RemotePad

Installing (and every start of the installed copy) adds "Send to RemotePad" for the file managers that are there:

- GNOME Files (Nautilus): `~/.local/share/nautilus/scripts/Send to RemotePad`, under **Scripts** in the right
  click menu
- Nemo: `~/.local/share/nemo/scripts/`, Caja: `~/.config/caja/scripts/` (same script)
- Dolphin: `~/.local/share/kio/servicemenus/remotepad.desktop`

They run `remotepad --send <files>`, which hands the paths to the running RemotePad over a Unix socket
(`$XDG_RUNTIME_DIR/remotepad.sock`, owner only) and the phone gets a `file.offer` for each, now or when it next
connects (within an hour). Any other file manager can call `remotepad --send %F` as a custom action (Thunar: Edit,
Configure custom actions). `--sendto off` removes the entries and keeps them off.

## Updating

Run the new `remotepad` from a terminal and answer **y** (or run `./remotepad --install`). It asks the running
RemotePad to quit, replaces the installed program, and starts it again. Settings and pairings stay, so phones stay
paired. The root step isn't repeated once the udev rule is there, unless you say yes to missing helper packages.

## Uninstalling

```
remotepad --uninstall
```

Stops RemotePad and removes the program, the command, the app menu and login entries, the icon and the Send to
entries. In a terminal it also asks (default no) whether to remove the udev rule and the firewall opening (password
again), and whether to delete settings, paired phones, screenshots and logs. Files received from the phone in
`Downloads/RemotePad` are never deleted.

## Flags

| flag | what it does |
|---|---|
| `--install` | install or update for this user, then start it in the background |
| `--with-helpers` | with `--install` when there's no terminal to ask in: install the missing helper packages too |
| `--uninstall` | remove it again (see above) |
| `--status` | running or not, address, ports, paired phones, input permission, tray, tools found |
| `--background` | no terminal output and no install question; used by the login and app menu entries |
| `--portable` | run from where it is, no install question |
| `--port <n>` | listen on another port (saved); file transfer uses `<n> + 1` |
| `--forget-all` | forget every paired phone, then run |
| `--startup on\|off` | add or remove the autostart entry, then exit |
| `--sendto on\|off` | add or remove the file manager entries, then exit |
| `--send <file> ...` | offer files to the phone through the running RemotePad |

## Files and folders

| what | where |
|---|---|
| settings, pairings (`config.json`), app cache | `~/.config/RemotePad/` (`$XDG_CONFIG_HOME`) |
| logs, one per day, 7 days kept | `~/.local/state/RemotePad/logs/` (`$XDG_STATE_HOME`) |
| screenshots | `~/.local/share/RemotePad/shots/` |
| files from the phone | `<Downloads>/RemotePad`, Downloads being your XDG download folder (`~/.config/user-dirs.dirs`) |
| `fs.roots` | your XDG Desktop, Documents, Downloads, Pictures, Videos and Music folders |
| lock file and Send to socket | `$XDG_RUNTIME_DIR/remotepad.lock`, `remotepad.sock` |

Hidden files (names starting with a dot) are neither listed nor served. `file.open` refuses scripts, programs and
anything with an execute bit; Show in folder asks the file manager (`org.freedesktop.FileManager1`) to select it.

## Firewall

`--install` opens the ports for ufw or firewalld when one of them is active. Otherwise, or by hand:

```
sudo ufw allow 50505:50506/tcp && sudo ufw allow 5353/udp
sudo firewall-cmd --permanent --add-port=50505-50506/tcp --add-service=mdns && sudo firewall-cmd --reload
```

The log gets a reminder if no phone has connected a minute after start (and a notification after a fresh install).

## Build

Any .NET 8 SDK works for the Linux target, the distro's included.

```
cd agent/RemotePad.Agent
dotnet build -f net8.0
dotnet publish -f net8.0 -r linux-x64 -c Release --self-contained true -p:PublishSingleFile=true -p:EnableCompressionInSingleFile=true -p:DebugType=none -o publish/linux-x64
dotnet publish -f net8.0 -r linux-arm64 -c Release --self-contained true -p:PublishSingleFile=true -p:EnableCompressionInSingleFile=true -p:DebugType=none -o publish/linux-arm64
```

Each gives one file, `publish/<rid>/remotepad`, about 35 MB, that runs without .NET installed. The Linux build uses
invariant globalization, so it also starts on minimal systems without libicu (nothing in the agent depends on culture
data). It's an ordinary console program (`Exe`, no UI framework); the tray icon talks D-Bus through
`Tmds.DBus.Protocol` (managed code, no libdbus needed). A plain `dotnet run -f net8.0 -- --portable` works for
development.

### Testing

`agent/tools/e2e_test.py` (Python 3, standard library only) starts a published `remotepad` in a throwaway HOME and
talks to it like the phone: hello / welcome, wrong and right PIN (read from the log), ping, `info.get`, stats, apps,
rejected launches and URLs, input without uinput access, every other command answering cleanly, upload and download
on the data port with path traversal and bad token checks, `--send` producing a `file.offer`, `--status`, single
instance, an unpaired connection, reconnecting with the token, and a clean SIGTERM.

```
python3 agent/tools/e2e_test.py --bin publish/linux-x64/remotepad
```

## Known limits

- **Wayland window switching**: Wayland gives no program a list of other apps' windows. On GNOME the Window Calls
  extension fills the gap (see above); KDE Plasma, Sway and the rest answer "Switching windows isn't available on
  this Wayland desktop yet". On X11 it needs `wmctrl`.
- **Laser, blank screen, find cursor**: "Not available on Linux yet". They need a topmost click through window,
  which Wayland doesn't allow ordinary programs and X11 would need a GUI toolkit for.
- **Mixer peaks** are always 0: PipeWire and PulseAudio have no cheap meter for a command line tool. Volumes and
  mute work.
- **Keyboard layouts**: uinput sends physical keys. ASCII on a US layout is typed directly; other text goes through
  wtype / xdotool or the clipboard. Letter shortcuts (Ctrl+Z and friends) follow the layout on AZERTY (fr, be) and
  QWERTZ (de, at, ch, cz...) layouts; on Dvorak, Colemak and other remaps they follow the US key positions. Digits
  and punctuation keys are always the US positions.
- **Input permission** comes from logind's `uaccess` tag, so it only applies to the user at the machine (the active
  local session), not over SSH. On a brand new install it may need one logout / login.
- **GNOME on Wayland**: wl-paste has to briefly create a surface to read the clipboard there, so RemotePad reads it
  through XWayland (`xclip` / `xsel`) when it can, and otherwise only every 2 s. Screenshots need `gnome-screenshot`.
  `wtype` can't type on GNOME, so accents and emoji are pasted.
- **Monitors on Wayland** are what XWayland reports (`xrandr`), or the kernel's connected outputs without positions.
- **Brightness** covers the built in panel only (no DDC/CI for external monitors).
- If RemotePad is killed hard (`kill -9`), the `avahi-publish-service` it started can linger until logout.

## Troubleshooting

- **Mouse and keyboard don't work**: `remotepad --status` says whether `/dev/uinput` is allowed. If not, run
  `remotepad --install` again and accept the password prompt, then log out and back in.
- **Phone doesn't find the laptop**: firewall (see above), Avahi not running (RemotePad then advertises by itself,
  which some setups block), or guest / client isolation Wi-Fi. The manual IP from `remotepad --status` always works.
- **No tray icon**: on GNOME outside Ubuntu, or if the Ubuntu AppIndicators extension was switched off (Extension
  Manager, or `gnome-extensions list --enabled`), see [Tray icon](#tray-icon). `remotepad --status` says whether
  the desktop has a tray at all. RemotePad works without one; the PIN and everything else come as notifications.
- **No PIN notification**: install `notify-send`; the PIN is always in the log (and in the terminal when you run it
  there).
- **Something says a tool is missing**: install it (see the table, or run `remotepad --install` again, which offers
  the missing ones) and try again; no restart needed.
- **Send to says RemotePad isn't running**: start it from the app menu first.
- Logs: `~/.local/state/RemotePad/logs/`.
