using System.Text.Json.Serialization.Metadata;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace RemotePad;

// Thrown for anything the user should see as an `err` message.
class UserError : Exception
{
    public UserError(string msg) : base(msg) { }
}

class Session
{
    public const int MaxLine = 1024 * 1024;
    const int MaxPins = 3;
    const long PairedIdleMs = 30_000;    // phone pings every 5s
    const long UnpairedIdleMs = 300_000; // leave time to type the PIN

    // Resolver set and frozen up front: left to .NET, it is filled in lazily on first use, and many threads sending
    // at once (mix.levels every 100 ms) can catch it half done and throw "must specify a TypeInfoResolver".
    public static readonly JsonSerializerOptions JsonOpts = Config.Frozen(new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        TypeInfoResolver = new DefaultJsonTypeInfoResolver(),
    });

    // Handled in order on the read loop; everything else runs on the thread pool so a slow
    // app list or WMI query doesn't stall the cursor.
    static readonly HashSet<string> inline = new()
    {
        "hello", "pair", "ping", "move", "click", "button", "scroll", "zoom", "text", "key", "keystate",
        "media", "vol.set", "vol.mute", "sub", "mix.set", "mix.mute", "laser",
    };

    // High rate messages: errors from these are throttled so a blocked SendInput doesn't flood the phone.
    static readonly HashSet<string> hot = new() { "move", "scroll", "zoom", "laser" };

    static readonly JsonObject NoReply = new();

    readonly TcpClient client;
    readonly NetworkStream stream;
    readonly Server server;
    readonly string peer;
    readonly object sendLock = new();
    readonly Input input = new();
    readonly CancellationTokenSource cts = new();
    readonly HashSet<string> subs = new();

    volatile bool paired, closed;
    string name = "Unknown device";
    string? pin;
    int wrongPins;
    long lastRecv = Environment.TickCount64;
    long lastHotErr;
    string? lastMedia;
    string? lastArtId;
    uint lastClipSeq;

    public string Name => name;
    public string Peer => peer;

    // The paired device this session belongs to and when it paired; for the control panel.
    public Device? Device { get; private set; }
    public DateTime Since { get; private set; }

    // welcome / pair.ok has gone out, so pushes like file.offer may follow. Set by Offers.Attach.
    public volatile bool Ready;

    public Session(TcpClient client, Server server)
    {
        this.client = client;
        this.server = server;
        client.NoDelay = true;
        client.SendTimeout = 5000;
        client.Client.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.KeepAlive, true);
        stream = client.GetStream();
        peer = client.Client.RemoteEndPoint is IPEndPoint ep
            ? (ep.Address.IsIPv4MappedToIPv6 ? ep.Address.MapToIPv4() : ep.Address).ToString()
            : "unknown";
    }

    public async Task Run()
    {
        Log.Say($"Connection from {peer}");
        var ticker = Loop();
        try
        {
            await ReadLines();
        }
        catch (Exception ex) when (ex is IOException or SocketException or ObjectDisposedException or OperationCanceledException)
        {
            Log.Debug($"{peer} read ended: {ex.Message}");
        }
        finally
        {
            Close();
            try
            {
                input.ReleaseAll();
            }
            catch (UserError ex)
            {
                Log.Warn($"Couldn't release held keys: {ex.Message}");
            }
            server.Gone(this);
            Tray.Left(this);
            Panel.Unpin(this);
            await ticker;
            client.Dispose();
            Log.Say(paired ? $"{name} disconnected" : $"{peer} disconnected");
            if (paired) Panel.Event("disconnected", $"{name} disconnected");
        }
    }

    async Task ReadLines()
    {
        var buf = new byte[64 * 1024];
        var line = new MemoryStream();
        while (true)
        {
            int n = await stream.ReadAsync(buf, cts.Token);
            if (n == 0) return;
            lastRecv = Environment.TickCount64;
            int start = 0;
            for (int i = 0; i < n; i++)
            {
                if (buf[i] != (byte)'\n') continue;
                line.Write(buf, start, i - start);
                start = i + 1;
                if (line.Length > MaxLine) break;
                var text = Encoding.UTF8.GetString(line.GetBuffer(), 0, (int)line.Length).TrimEnd('\r');
                line.SetLength(0);
                if (text.Length > 0) await Dispatch(text);
                if (closed) return;
            }
            if (start < n) line.Write(buf, start, n - start);
            if (line.Length > MaxLine)
            {
                Log.Warn($"{peer} sent a line over 1 MB, dropping the connection");
                return;
            }
        }
    }

    async Task Dispatch(string text)
    {
        JsonObject? msg = null;
        try
        {
            msg = JsonNode.Parse(text) as JsonObject;
        }
        catch (JsonException ex)
        {
            Log.Warn($"Bad JSON from {peer}: {ex.Message}");
        }
        if (msg == null)
        {
            Send(Err(null, "Bad message, expected a JSON object"));
            return;
        }

        var rid = msg["rid"]?.DeepClone();
        var t = msg["t"] is JsonValue tv && tv.TryGetValue<string>(out var ts) ? ts : null;
        if (t == null)
        {
            Send(Err(rid, "Message has no type"));
            return;
        }
        if (!paired && t is not ("hello" or "pair" or "ping"))
        {
            Send(Err(rid, "not paired"));
            return;
        }

        if (inline.Contains(t)) await Handle(t, msg, rid);
        else _ = Task.Run(() => Handle(t, msg, rid));
    }

    async Task Handle(string t, JsonObject msg, JsonNode? rid)
    {
        try
        {
            var reply = await Exec(t, msg, rid);
            if (reply == NoReply) return;
            if (reply != null)
            {
                if (rid != null) reply["ref"] = rid;
                Send(reply);
            }
            else if (rid != null)
            {
                Send(new JsonObject { ["t"] = "ok", ["ref"] = rid });
            }
            // Just paired (token hello or pair.ok): waiting file offers go right after the reply.
            if (paired && !Ready) Offers.Attach(this);
        }
        catch (UserError ex)
        {
            if (hot.Contains(t) && rid == null)
            {
                var now = Environment.TickCount64;
                if (now - lastHotErr < 5000) return;
                lastHotErr = now;
            }
            Log.Warn($"{t}: {ex.Message}");
            if (!hot.Contains(t)) Panel.Event("error", $"{t}: {ex.Message}");
            Send(Err(rid, ex.Message));
        }
        catch (Exception ex)
        {
            // Bugs or Windows weirdness: log the whole thing, keep the session alive.
            Log.Error($"{t} failed: {ex}");
            Panel.Event("error", $"{t} failed: {ex.Message}");
            Send(Err(rid, $"Something went wrong on the laptop: {ex.Message}"));
        }
    }

    async Task<JsonObject?> Exec(string t, JsonObject m, JsonNode? rid)
    {
        switch (t)
        {
            case "hello": return Hello(m);
            case "pair": return Pair(m);
            case "ping": return new JsonObject { ["t"] = "pong" };

            case "move":
                input.Move(Num(m, "dx"), Num(m, "dy"));
                return null;
            case "click":
                input.Click(OptStr(m, "b") ?? "left", (int)Num(m, "n", 1));
                return null;
            case "button":
                input.Button(Str(m, "b"), Down(m));
                return null;
            case "scroll":
                input.Scroll(Num(m, "dx", 0), Num(m, "dy", 0));
                return null;
            case "zoom":
                input.Zoom(Num(m, "d"));
                return null;
            case "text":
                input.Text(Str(m, "s"));
                return null;
            case "key":
                input.Tap(Str(m, "k"), Mods(m));
                return null;
            case "keystate":
                input.KeyState(Str(m, "k"), Down(m));
                return null;

            case "media":
                Input.Media(Str(m, "a"));
                PushMediaSoon();
                return null;
            case "vol.set":
                Audio.SetVolume(Num(m, "v"));
                PushMediaSoon();
                return null;
            case "vol.mute":
                Audio.SetMute(Bool(m, "on"));
                PushMediaSoon();
                return null;
            case "bright.set":
                var level = (int)Math.Round(Num(m, "v"));
                Display.SetBrightness(level);
                return Ok($"Brightness {Math.Clamp(level, 0, 100)}%");

            case "media.seek":
                var pos = Num(m, "pos");
                Log.Info($"Seeked {await Audio.Seek(pos)} to {pos:0}s");
                PushMediaSoon();
                return null;

            case "mix.list": return Mixer.List(icons: true);
            case "mix.set":
            case "mix.mute":
                var mixId = Str(m, "id");
                if (t == "mix.set") Mixer.Set(mixId, Num(m, "v"), null);
                else Mixer.Set(mixId, null, Bool(m, "on"));
                if (mixId == Mixer.Master) PushMediaSoon(); // the volume knob follows the master
                return null;

            case "audio.set":
                var output = Audio.SetDefault(Str(m, "id"));
                Log.Say($"Audio output switched to {output}");
                PushMediaSoon(info: true);
                return Ok($"Playing on {output}");

            case "laser":
                Overlay.Laser(Bool(m, "on"), OptNum(m, "x"), OptNum(m, "y"), OptStr(m, "color"));
                return null;
            case "cursor.find":
                Overlay.FindCursor();
                return null;
            case "blank":
                var blank = Bool(m, "on");
                Overlay.Blank(blank);
                Log.Say(blank ? $"{name} blanked the screen (Esc on the laptop brings it back)" : "Screen unblanked");
                return null;
            case "screen.shot":
                return Shot(m["monitor"] == null ? null : (int)Num(m, "monitor"), rid);

            case "info.get": return await Info();
            case "sub":
                Subscribe(m);
                return null;

            case "apps.list":
                var cat = await Apps.Get(Bool(m, "force", false));
                var items = new JsonArray();
                foreach (var app in cat.Items) items.Add(new JsonObject { ["id"] = app.Id, ["name"] = app.Name });
                return new JsonObject { ["t"] = "apps", ["items"] = items, ["updated"] = cat.Updated.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ") };
            case "apps.launch":
                var launched = await Apps.Launch(Str(m, "id"));
                Log.Say($"Launching {launched.Name}");
                Panel.Event("app", $"{name} opened {launched.Name}");
                return Ok($"Opening {launched.Name}");

            case "win.list": return new JsonObject { ["t"] = "windows", ["items"] = WinList.List() };
            case "win.focus":
                var focused = WinList.Focus(Str(m, "id"));
                Log.Info($"Focused \"{focused}\"");
                return Ok();
            case "win.close":
                var closedTitle = WinList.Close(Str(m, "id"));
                Log.Info($"Asked \"{closedTitle}\" to close");
                return Ok();

            case "url.open":
                var url = OpenUrl(Str(m, "u"));
                Log.Say($"Opening {url}");
                Panel.Event("url", $"{name} opened {url}");
                return Ok();

            case "clip.set":
                var s = Str(m, "s");
                Clip.Set(s);
                if (Bool(m, "paste", false))
                {
                    await Task.Delay(50); // give the target app a moment to see the new clipboard
                    Input.Paste();
                }
                Log.Info($"Clipboard set ({s.Length} chars)");
                return Ok();
            case "clip.get":
                return new JsonObject { ["t"] = "clip", ["s"] = Clip.Cap(Clip.Get() ?? "") };

            case "fs.roots": return new JsonObject { ["t"] = "fs.roots", ["items"] = Files.Roots() };
            case "fs.list": return Files.List(Str(m, "root"), OptStr(m, "path") ?? "");
            case "file.reveal":
                Log.Info($"Showing {Files.Reveal(Str(m, "root"), Str(m, "path"))} in {Files.Manager}");
                return Ok();
            case "file.open":
                Log.Say($"Opening {Files.Open(Str(m, "root"), Str(m, "path"))}");
                return Ok();

            case "power":
                var action = Str(m, "a");
                var delay = Num(m, "delay", 0);
                if (delay is < 0 or > 600) throw new UserError("Delay must be between 0 and 600 seconds");
                var done = Power.Run(action, (int)delay);
                Panel.Event("power", $"{name}: {done}");
                return Ok(done);

            default:
                throw new UserError($"Unknown message type '{t}'");
        }
    }

    JsonObject Hello(JsonObject m)
    {
        var given = OptStr(m, "name");
        if (!string.IsNullOrWhiteSpace(given)) name = given.Trim();
        if (m["v"] is JsonValue vv && vv.TryGetValue<double>(out var v) && v != 2)
            Log.Warn($"{name} speaks protocol v{v}, this agent speaks v2");

        if (!paired && OptStr(m, "token") is string token && Config.FindByToken(token) is Device d)
        {
            paired = true;
            pin = null;
            Device = d;
            Since = DateTime.UtcNow;
            Config.Touch(d, name);
            server.Promote(this);
            Log.Say($"{name} connected from {peer}");
            Tray.Paired(this);
            Panel.Unpin(this);
            Panel.Event("connected", $"{name} connected from {peer}");
        }
        else if (!paired)
        {
            pin = RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6");
            wrongPins = 0;
            ShowPin();
        }
        return Welcome();
    }

    JsonObject Welcome() => new()
    {
        ["t"] = "welcome",
        ["host"] = Environment.MachineName,
        ["id"] = Config.Current.MachineId,
        ["os"] = SysInfo.OsName,
        ["user"] = Environment.UserName,
        ["paired"] = paired,
        ["v"] = 2,
    };

    void ShowPin()
    {
        Log.Say($"Pairing requested by {name} ({peer}), PIN {pin}");
        Tray.PinAsked(this, pin!);
        Panel.Pin(this, pin!);
        Panel.Event("pairing", $"{name} wants to pair");
    }

    JsonObject Pair(JsonObject m)
    {
        if (paired) return Ok("Already paired");
        if (pin == null) throw new UserError("Send hello before pairing");

        var given = m["pin"] switch
        {
            JsonValue v when v.TryGetValue<string>(out var s) => s.Trim(),
            JsonValue v => v.ToJsonString(),
            _ => throw new UserError("'pin' is missing"),
        };
        if (CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(given), Encoding.ASCII.GetBytes(pin)))
        {
            var (token, dev) = Config.AddDevice(name);
            paired = true;
            pin = null;
            Device = dev;
            Since = DateTime.UtcNow;
            server.Promote(this);
            Log.Say($"Paired with {name} ({peer})");
            Tray.Paired(this);
            Panel.Unpin(this);
            Panel.Event("paired", $"Paired with {name}");
            return new JsonObject { ["t"] = "pair.ok", ["token"] = token };
        }

        wrongPins++;
        var left = Math.Max(0, MaxPins - wrongPins);
        Log.Warn($"Wrong PIN from {name} ({peer}), {left} attempt(s) left");
        Panel.Event("pair-failed", left > 0 ? $"Wrong PIN from {name}, {left} attempt(s) left" : $"Wrong PIN from {name}, too many attempts");
        var fail = new JsonObject { ["t"] = "pair.fail", ["msg"] = left > 0 ? "Wrong PIN" : "Wrong PIN, too many attempts", ["left"] = left };
        if (left > 0) return fail;

        if (m["rid"] is JsonNode rid) fail["ref"] = rid.DeepClone();
        Send(fail);
        Kick("Too many wrong PINs");
        return NoReply;
    }

    void Subscribe(JsonObject m)
    {
        if (m["topics"] is not JsonArray arr) throw new UserError("'topics' must be an array");
        var topics = new HashSet<string>();
        foreach (var node in arr)
        {
            if (node is JsonValue v && v.TryGetValue<string>(out var topic) && topic is "stats" or "media" or "clip" or "mix" or "alerts")
                topics.Add(topic);
        }
        lock (subs)
        {
            // Fresh media subscribers get the current state on the next poll; clip only pushes future changes.
            if (topics.Contains("media") && !subs.Contains("media")) lastMedia = null;
            if (topics.Contains("clip") && !subs.Contains("clip")) lastClipSeq = Clip.Seq;
            subs.Clear();
            subs.UnionWith(topics);
        }
        Log.Info($"{name} subscribed to [{string.Join(", ", topics)}]");
    }

    public bool Wants(string topic)
    {
        lock (subs) return subs.Contains(topic);
    }

    // The ok goes out before the file.offer so the phone knows the shot worked before the file shows up.
    JsonObject Shot(int? monitor, JsonNode? rid)
    {
        var path = Shots.Take(monitor);
        var info = new FileInfo(path);
        var ok = Ok("Screenshot taken");
        if (rid != null) ok["ref"] = rid.DeepClone();
        Send(ok);
        Offers.Add(new Offer(Guid.NewGuid().ToString("N"), info.FullName, info.Name, info.Length, DateTime.UtcNow), server);
        Log.Say($"Screenshot {info.Name} ({Files.Size(info.Length)}) sent to {name}");
        Panel.Event("screenshot", $"{name} took a screenshot ({info.Name})");
        return NoReply;
    }

    // Every part is read on its own: one broken piece (a flaky audio driver, WMI, a media app) must not
    // stop the whole info reply, otherwise the phone waits forever on "Reading laptop info".
    async Task<JsonObject> Info()
    {
        var audio = new JsonObject();
        Part("audio state", () =>
        {
            var (device, volume, muted) = Audio.State();
            audio["device"] = device;
            audio["volume"] = volume;
            audio["muted"] = muted;
        });
        Part("audio outputs", () => audio["outputs"] = Audio.Outputs());
        Part("audio devices", () => audio["devices"] = Audio.Devices());

        JsonObject? media = null;
        try
        {
            if (await Audio.Playing() is NowPlaying np)
            {
                media = new JsonObject { ["title"] = np.Title, ["artist"] = np.Artist, ["app"] = np.App, ["playing"] = np.Playing };
                Audio.Extras(media, np);
            }
        }
        catch (Exception ex)
        {
            Log.Warn($"Info: now playing failed: {ex.Message}");
        }

        var o = new JsonObject { ["t"] = "info", ["host"] = Environment.MachineName, ["user"] = Environment.UserName, ["audio"] = audio };
        Part("os", () => o["os"] = SysInfo.OsName);
        Part("cpu", () =>
        {
            o["cpu"] = SysInfo.CpuName;
            o["cores"] = SysInfo.Cores;
            o["ram"] = SysInfo.RamTotal;
        });
        Part("monitors", () => o["monitors"] = Display.Monitors());
        Part("brightness", () => o["brightness"] = Display.Brightness());
        Part("media", () => o["media"] = WithArt(media));
        return o;
    }

    static void Part(string what, Action read)
    {
        try
        {
            read();
        }
        catch (Exception ex)
        {
            Log.Warn($"Info: {what} failed: {ex.GetType().Name}: {ex.Message}");
        }
    }

    // `art` only rides along when the artId differs from the last one this session was sent.
    JsonObject? WithArt(JsonObject? o)
    {
        var id = o?["artId"]?.GetValue<string>();
        if (id == lastArtId) return o;
        if (id != null && Audio.ArtFor(id) is string art) o!["art"] = art;
        lastArtId = id;
        return o;
    }

    static string OpenUrl(string u)
    {
        if (!Uri.TryCreate(u.Trim(), UriKind.Absolute, out var uri) || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
            throw new UserError("Only http and https links can be opened");
#if WINDOWS
        using var _ = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
#else
        Tool.Start("xdg-open", uri.AbsoluteUri);
#endif
        return uri.AbsoluteUri;
    }

    void PushMediaSoon(bool info = false)
    {
        _ = Task.Run(async () =>
        {
            await Task.Delay(info ? 400 : 150); // let Windows apply the change before reading it back
            try
            {
                var media = await Audio.Media();
                lastMedia = media.ToJsonString();
                Send(WithArt(media)!);
                if (info) Send(await Info());
            }
            catch (Exception ex)
            {
                Log.Warn($"Media push failed: {ex.Message}");
            }
        });
    }

    async Task Loop()
    {
        long lastStats = 0, lastMediaPoll = 0, lastClipPoll = 0, lastMix = 0;
        while (!closed)
        {
            try
            {
                await Task.Delay(100, cts.Token); // mix.levels rate
            }
            catch (OperationCanceledException)
            {
                return;
            }

            var now = Environment.TickCount64;
            if (now - lastRecv > (paired ? PairedIdleMs : UnpairedIdleMs))
            {
                Log.Say($"{(paired ? name : peer)} went quiet, closing the connection");
                Close();
                return;
            }
            if (!paired) continue;

            bool stats, media, clip, mix;
            lock (subs)
            {
                stats = subs.Contains("stats");
                media = subs.Contains("media");
                clip = subs.Contains("clip");
                mix = subs.Contains("mix");
            }

            // Push failures are logged and retried on the next tick; they never end the session.
            try
            {
                if (stats && now - lastStats >= 1500)
                {
                    lastStats = now;
                    Send(SysInfo.Stats());
                }
                if (media && now - lastMediaPoll >= 1000)
                {
                    lastMediaPoll = now;
                    var msg = await Audio.Media();
                    var json = msg.ToJsonString();
                    if (json != lastMedia)
                    {
                        lastMedia = json;
                        Send(WithArt(msg)!);
                    }
                }
                if (mix)
                {
                    if (now - lastMix >= 1000)
                    {
                        lastMix = now;
                        Send(Mixer.List(icons: false));
                    }
                    Send(Mixer.Levels());
                }
                if (clip && now - lastClipPoll >= 1000)
                {
                    lastClipPoll = now;
                    var seq = Clip.Seq;
                    if (seq != lastClipSeq)
                    {
                        lastClipSeq = seq;
                        var s = Clip.Get();
                        if (s != null && !Clip.IsOwn(seq, s)) Send(new JsonObject { ["t"] = "clip", ["s"] = Clip.Cap(s) });
                    }
                }
            }
            catch (Exception ex)
            {
                Log.Warn($"Push to {name} failed: {ex.Message}");
            }
        }
    }

    // One JSON line. Written straight to a Utf8JsonWriter (only the encoder matters) so serializer options and
    // their type resolver never get involved; ToJsonString(options) threw "must specify a TypeInfoResolver" on
    // some Windows machines.
    public static byte[] Line(JsonNode o)
    {
        using var ms = new MemoryStream();
        using (var w = new Utf8JsonWriter(ms, new JsonWriterOptions { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping }))
        {
            o.WriteTo(w);
        }
        ms.WriteByte((byte)'\n');
        return ms.ToArray();
    }

    public void Send(JsonObject o)
    {
        var bytes = Line(o);
        lock (sendLock)
        {
            if (closed) return;
            try
            {
                stream.Write(bytes);
            }
            catch (Exception ex) when (ex is IOException or ObjectDisposedException or SocketException)
            {
                Log.Debug($"Send to {peer} failed: {ex.Message}");
                Close();
            }
        }
    }

    public void Kick(string msg)
    {
        Send(new JsonObject { ["t"] = "bye", ["msg"] = msg });
        Log.Info($"Closing {(paired ? name : peer)}: {msg}");
        Close();
    }

    void Close()
    {
        lock (sendLock)
        {
            if (closed) return;
            closed = true;
        }
        cts.Cancel();
        client.Close();
    }

    static JsonObject Ok(string? msg = null)
    {
        var o = new JsonObject { ["t"] = "ok" };
        if (msg != null) o["msg"] = msg;
        return o;
    }

    static JsonObject Err(JsonNode? rid, string msg)
    {
        var o = new JsonObject { ["t"] = "err", ["msg"] = msg };
        if (rid != null) o["ref"] = rid.DeepClone();
        return o;
    }

    public static string Str(JsonObject m, string k) =>
        m[k] is JsonValue v && v.TryGetValue<string>(out var s) ? s : throw new UserError($"'{k}' is missing or not a string");

    public static string? OptStr(JsonObject m, string k) =>
        m[k] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

    static double? OptNum(JsonObject m, string k) => m[k] == null ? null : Num(m, k);

    static double Num(JsonObject m, string k, double? def = null)
    {
        if (m[k] is JsonValue v && v.TryGetValue<double>(out var d) && double.IsFinite(d)) return d;
        if (m[k] == null && def is double fallback) return fallback;
        throw new UserError($"'{k}' is missing or not a number");
    }

    static bool Bool(JsonObject m, string k, bool? def = null)
    {
        if (m[k] is JsonValue v && v.TryGetValue<bool>(out var b)) return b;
        if (m[k] == null && def is bool fallback) return fallback;
        throw new UserError($"'{k}' is missing or not true/false");
    }

    static bool Down(JsonObject m) => Str(m, "state") switch
    {
        "down" => true,
        "up" => false,
        var s => throw new UserError($"state must be down or up, not '{s}'"),
    };

    static IEnumerable<string> Mods(JsonObject m)
    {
        if (m["mods"] is null) return Array.Empty<string>();
        if (m["mods"] is not JsonArray arr) throw new UserError("'mods' must be an array");
        return arr.Select(n => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : throw new UserError("mods must be strings")).ToList();
    }
}
