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
