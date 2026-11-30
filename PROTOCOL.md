# RemotePad protocol (v2)

TCP port `50505`, one JSON object per line (UTF-8, `\n` terminated), `TCP_NODELAY` on both sides.
mDNS service type `_remotepad._tcp`, instance name = laptop machine name.
Max line length 1 MB (the agent drops the connection on anything longer).

Every message has `t` (type). Any client request may carry `rid` (string); when the agent answers a request
with `ok`, `err` or a data reply, it copies it back as `ref`.

Until a connection is paired the agent only accepts `hello`, `pair` and `ping`. Everything else gets
`err {msg:"not paired"}` and is ignored.

## iPad to agent

| t | fields | notes |
|---|---|---|
| `hello` | `name`, `token?`, `v` | first message; `token` if already paired; `v` = 2 |
| `pair` | `pin` | 6 digit PIN shown on the laptop console |
| `move` | `dx`, `dy` (float) | relative pixels, already scaled by sensitivity and acceleration |
| `click` | `b` (`left`/`right`/`middle`), `n` (1 or 2) | |
| `button` | `b`, `state` (`down`/`up`) | drag and drop |
| `scroll` | `dx`, `dy` (float) | wheel notches, fractional allowed; `dy > 0` = wheel away from the user (page scrolls up), `dx > 0` = scroll right |
| `zoom` | `d` (float) | notches, `d > 0` zoom in; agent sends Ctrl + wheel |
| `text` | `s` | sent with `KEYEVENTF_UNICODE` |
| `key` | `k`, `mods?` (array) | tap a named key, see key names below |
| `keystate` | `k`, `state` (`down`/`up`) | hold a key (Alt+Tab switcher etc). Agent releases every held key on disconnect |
| `media` | `a` | `play_pause`, `next`, `prev`, `stop`, `vol_up`, `vol_down`, `mute` |
| `vol.set` | `v` (0...1) | absolute master volume of the default output |
| `vol.mute` | `on` (bool) | |
| `bright.set` | `v` (0...100) | built in display brightness, `err` if unsupported |
| `info.get` | | reply `info` |
| `sub` | `topics` (array) | replaces the subscription set; topics `stats`, `media`, `clip` |
| `apps.list` | `force?` (bool) | reply `apps`; `force` bypasses the 10 minute cache |
| `apps.launch` | `id` | must be an id from the catalog; reply `ok` or `err` |
| `win.list` | | reply `windows` |
| `win.focus` | `id` | id from `windows`; reply `ok` or `err` |
| `win.close` | `id` | polite close (`WM_CLOSE`); reply `ok` or `err` |
| `url.open` | `u` | absolute `http` or `https` URL only, anything else is `err` |
| `clip.set` | `s`, `paste?` (bool) | put text on the laptop clipboard, `paste` also sends Ctrl+V |
| `clip.get` | | reply `clip` |
| `power` | `a`, `delay?` (seconds, 0...600) | `shutdown`, `restart`, `sleep`, `hibernate`, `logoff`, `lock`, `abort` |
| `ping` | | every 5s |

Key names for `key` and `keystate`:
`enter`, `backspace`, `esc`, `tab`, `space`, `up`, `down`, `left`, `right`, `home`, `end`, `pgup`, `pgdn`,
`insert`, `delete`, `win`, `alt`, `ctrl`, `shift`, `menu`, `printscreen`, `capslock`, `numlock`,
`f1`...`f24`, `a`...`z`, `0`...`9`, `num0`...`num9`, `num_add`, `num_sub`, `num_mul`, `num_div`, `num_dec`.
Mods: `ctrl`, `alt`, `shift`, `win`.

## Agent to iPad

| t | fields | notes |
|---|---|---|
| `welcome` | `host`, `id`, `os`, `user`, `paired` (bool), `v` | reply to `hello`; `id` is a stable machine id |
| `pair.ok` | `token` | iPad stores token in the Keychain |
| `pair.fail` | `msg`, `left` | attempts left; 0 means the agent closes the socket |
| `apps` | `items: [{id, name}]`, `updated` (ISO date) | |
| `windows` | `items: [{id, title, app, icon?}]` | `icon` is a base64 PNG (32 px), optional |
| `info` | see below | |
| `stats` | see below | pushed every 1.5s while subscribed to `stats` |
| `media` | `device`, `volume` (0...1), `muted`, `title?`, `artist?`, `app?`, `playing?` | pushed when it changes while subscribed to `media`, and right after volume or media commands |
| `clip` | `s` | reply to `clip.get`, or pushed when the laptop clipboard changes while subscribed to `clip` |
| `ok` | `ref?`, `msg?` | |
| `err` | `ref?`, `msg` | human readable, shown to the user |
| `bye` | `msg` | sent before the agent closes the socket (replaced by another client, too many PIN attempts) |
| `pong` | | |

`info`:

```json
{"t":"info","host":"PAVILION","os":"Windows 11 Pro 23H2","user":"sips","cpu":"AMD Ryzen 7 5800H","cores":16,
 "ram":17044000000,"audio":{"device":"Speakers (Realtek)","volume":0.42,"muted":false,"outputs":["Speakers (Realtek)","Headphones"]},
 "monitors":[{"name":"Generic PnP Monitor","w":1920,"h":1080,"x":0,"y":0,"hz":144,"primary":true}],
 "brightness":70,"media":{"title":"Song","artist":"Artist","app":"Spotify","playing":true}}
```

`brightness` and `media` may be `null`.

`stats`:

```json
{"t":"stats","cpu":23.5,"cores":16,"ramUsed":9100000000,"ramTotal":17044000000,"temp":54.0,
 "disks":[{"name":"C:","used":300000000000,"total":512000000000}],
 "battery":{"pct":81,"charging":true,"mins":null},"up":12000,"down":340000,"uptime":86400,"procs":212,
 "top":[{"name":"chrome","mem":1200000000}]}
```

`temp` (Celsius) and `battery` may be `null`. `up`/`down` are bytes per second across all adapters.

## Security rules

- The agent never runs a command string sent by the client. Apps launch only by catalog id, windows only by an id it listed, URLs only when they parse as absolute `http`/`https`.
- Tokens are stored hashed (SHA-256) on the laptop. 3 wrong PINs closes the connection.
- One client at a time; a new paired client replaces the old one (old one gets `bye`).

## File transfer (v2.1)

Small control messages go over the normal connection. File bytes go over a separate **data connection** on
port `control port + 1` (default `50506`), so a big transfer never delays mouse or keyboard messages.

### Control messages

iPad to agent:

| t | fields | notes |
|---|---|---|
| `fs.roots` | | reply `fs.roots` |
| `fs.list` | `root`, `path` | `path` is relative to the root, `/` separated, `""` = the root itself; reply `fs.list` |
| `file.reveal` | `root`, `path` | opens Explorer with the file selected; `ok` or `err` |
| `file.open` | `root`, `path` | opens the file with its default app; refused for programs and scripts (`err`) |

Agent to iPad:

| t | fields | notes |
|---|---|---|
| `fs.roots` | `items: [{id, name}]` | ids: `desktop`, `documents`, `downloads`, `pictures`, `videos`, `music`, `received` (`Downloads\RemotePad`) |
| `fs.list` | `root`, `path`, `items: [{name, dir, size, mod}]`, `more?` | folders first, then by name; hidden and system entries skipped; at most 2000 items (`more: true` when cut); `mod` is ISO 8601 |
| `file.offer` | `id`, `name`, `size` | the user chose "Send to > RemotePad" on the laptop; the iPad fetches it with a data `get {offer}`. Offers wait (up to 1 hour) until a paired iPad is connected, then are sent right after pairing/welcome |

### Data connection

The iPad opens a new TCP connection to the data port and sends one JSON header line (max 8 KB). Every header carries
`token` (the same pairing token used in `hello`); a bad or missing token gets `err` and the socket closes.

Upload (iPad to laptop):

```
-> {"t":"put","token":"...","name":"IMG_0412.HEIC","size":2483021}\n<2483021 raw bytes>
<- {"t":"put.ok","name":"IMG_0412.HEIC","root":"received","path":"IMG_0412.HEIC","size":2483021}\n
```

The agent saves into `%USERPROFILE%\Downloads\RemotePad`. The name is reduced to a plain file name (no folders,
no invalid or reserved names) and gets ` (1)`, ` (2)`... instead of overwriting. Bytes go to a `.part` file that is
renamed when complete and deleted if the connection drops. `put.ok` carries the final name.

Download (laptop to iPad), either a browsed file or an offer:

```
-> {"t":"get","token":"...","root":"desktop","path":"Reports/q3.pdf"}\n
-> {"t":"get","token":"...","offer":"6f1c..."}\n
<- {"t":"get.ok","name":"q3.pdf","size":88210}\n<88210 raw bytes>
```

Errors at any point: `{"t":"err","msg":"..."}\n`, then the agent closes the socket. Paths containing `..`, drive letters
or anything that resolves outside the root are refused. The agent closes data connections idle for 30 s.

## Extras (v2.2)

New sub topics for `sub`: `mix` (app mixer levels) and `alerts`. The iPad always subscribes to `alerts`.

iPad to agent:

| t | fields | notes |
|---|---|---|
| `mix.list` | | reply `mix` |
| `mix.set` | `id`, `v` (0...1) | app session volume; `id` from `mix` (`"master"` = the device volume) |
| `mix.mute` | `id`, `on` | |
| `media.seek` | `pos` (seconds) | current media session; `err` if the app doesn't support seeking |
| `audio.set` | `id` | make an output device the Windows default (all roles); `id` from `info.audio.devices` |
| `laser` | `on`, `x?`, `y?` (0...1 of the primary screen), `color?` (`#RRGGBB`) | shows/moves a red dot overlay that ignores clicks; `on:false` hides it. The iPad sends at most ~60/s |
| `cursor.find` | | animated rings around the mouse cursor for ~1.2s |
| `screen.shot` | `monitor?` (index, default all screens) | captures a PNG and replies `ok`; the file then arrives as a normal `file.offer` |
| `blank` | `on` | presentation helper: a full screen black topmost window (`on:false` removes it); Esc on the laptop also removes it |

Agent to iPad:

| t | fields | notes |
|---|---|---|
| `mix` | `items: [{id, name, vol, muted, peak, app?, icon?}]` | reply to `mix.list`; also pushed every 1s while subscribed (sessions come and go). `icon` = base64 32 px PNG of the app, only when `mix.list` asked |
| `mix.levels` | `levels: {id: peak}` | pushed every 100 ms while subscribed to `mix`; peak 0...1 |
| `alert` | `kind`, `msg` | `battery` (below 20% and unplugged, once per drop), `hot` (temp above 90 C, at most every 10 min), `download` (a new finished file in the user's Downloads folder, ignoring `.tmp`, `.crdownload`, `.part`, `.partial` and files under `Downloads\RemotePad`) |

Field additions:

- `media` (push) and `info.media` gain `pos`, `dur` (seconds, optional), `art` (base64 JPEG up to 300 px, optional) and `artId` (string that changes when the art changes). `art` is only included when `artId` changed since the last message sent to that session.
- `info.audio` gains `devices: [{id, name, default}]`.

Image clipboard (data connection):

- Upload: `put` header with `"clip": true` (and any `name`). The agent loads the bytes as an image and puts it on the clipboard instead of saving a file; reply `put.ok` with `root`/`path` omitted.
- Download: `get` header `{"t":"get","token":"...","clip":true}` returns the clipboard image as PNG (`get.ok name "clipboard.png"`), or `err` "The laptop clipboard has no image".
