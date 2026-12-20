using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Channels;

namespace RemotePad;

// The control panel: a small web page served to this computer only and opened as an app window (Chrome, Edge,
// Chromium) or in the default browser. Plain HTTP on 127.0.0.1 with a random token per launch in every path, the
// Host header must be 127.0.0.1:<port> (DNS rebinding) and every POST must carry the page's own Origin. No CORS.
// The page itself is in PanelPage.cs.
static partial class Panel
{
    const int PreferredPort = 50507;
    const long MaxUpload = 4L * 1024 * 1024 * 1024;
    const int MaxHead = 16 * 1024;
    const int MaxJson = 64 * 1024;
    const int MaxEvents = 200;
    const int MaxConns = 48;
    const int MaxStreams = 8;
    // "<port> <token>": a restart from the panel hands both to the new process so the open page reconnects.
    const string HandOver = "REMOTEPAD_PANEL";
    static readonly TimeSpan idle = TimeSpan.FromSeconds(30);

    record Ev(long Id, DateTime At, string Kind, string Text);
    record Req(string Method, string Path, string Query, Dictionary<string, string> Headers, long Length, byte[] Rest);

    static readonly object gate = new();
    static readonly List<Ev> events = new();
    static readonly List<Channel<Ev>> streams = new();
    static readonly Dictionary<string, DateTime> tickets = new();
    // Ids start at the launch time in ms * 1000, so a page that reconnects to a restarted RemotePad still
    // gets everything new through Last-Event-ID.
    static long lastId = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() * 1000;
    static int conns;

    static Server? server;
    static TcpListener? listener;
    static string token = "";
    static int port;
    static DateTime started = DateTime.UtcNow;
    static Session? pinFor;
    static string? pinCode;
    static byte[]? icon;

    static string Origin => $"http://127.0.0.1:{port}";
    public static string? Url => listener == null ? null : $"{Origin}/{token}/";

#if WINDOWS
    static string Local => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "RemotePad");
    static string UrlFile => Path.Combine(Local, "panel.url");
    static string Outgoing => Path.Combine(Local, "outgoing");
#else
    static string UrlFile => Path.Combine(Xdg.RuntimeDir ?? Config.Dir, "remotepad-panel.url");
    static string Outgoing => Path.Combine(Environment.GetEnvironmentVariable("XDG_CACHE_HOME") is { Length: > 0 } c && Path.IsPathRooted(c)
        ? c : Path.Combine(Xdg.Home, ".cache"), "RemotePad", "outgoing");
#endif

    public static void Start(Server s)
    {
        server = s;
        started = DateTime.UtcNow;
        var handed = Environment.GetEnvironmentVariable(HandOver)?.Split(' ');
        Environment.SetEnvironmentVariable(HandOver, null); // not for the browsers and tools started later
        var want = PreferredPort;
        token = Config.Base64Url(RandomNumberGenerator.GetBytes(32));
        if (handed is [var hp, var ht] && int.TryParse(hp, out var p) && p is > 0 and < 65536 && ht.Length == 43 && ht.All(IsTokenChar))
        {
            want = p;
            token = ht;
        }
        foreach (var at in new[] { want, PreferredPort, 0 }.Distinct())
        {
            try
            {
                var l = new TcpListener(IPAddress.Loopback, at);
#if WINDOWS
                l.ExclusiveAddressUse = true; // nobody else may bind the same port next to it
#endif
                l.Start();
                listener = l;
                break;
            }
            catch (SocketException ex)
            {
                Log.Debug($"Panel: port {at} is taken ({ex.Message})");
            }
        }
        if (listener == null)
        {
            Log.Warn("The control panel is off: can't listen on 127.0.0.1");
            return;
        }
        port = ((IPEndPoint)listener.LocalEndpoint).Port;
        Clean(TimeSpan.Zero);
        WriteUrl();
        Log.Info($"Control panel on 127.0.0.1:{port}");
        Event("started", $"RemotePad {Setup.Version} started");
    }

    static bool IsTokenChar(char c) => char.IsAsciiLetterOrDigit(c) || c is '-' or '_';

    // Readable by this user only: whoever has it can use the panel.
    static void WriteUrl()
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(UrlFile)!);
#if WINDOWS
            File.WriteAllText(UrlFile, Url);
#else
            File.Delete(UrlFile);
            using var f = new FileStream(UrlFile, new FileStreamOptions
            {
                Mode = FileMode.CreateNew,
                Access = FileAccess.Write,
                UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite,
            });
            f.Write(Encoding.UTF8.GetBytes(Url!));
#endif
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            Log.Warn($"Couldn't write {UrlFile}, --panel won't find the running RemotePad: {ex.Message}");
        }
    }

    public static void Stop()
    {
        if (listener == null) return;
        listener.Stop();
        lock (gate)
        {
            foreach (var ch in streams) ch.Writer.TryComplete();
        }
        try
        {
            if (File.Exists(UrlFile) && File.ReadAllText(UrlFile) == Url) File.Delete(UrlFile);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            Log.Debug($"Couldn't remove {UrlFile}: {ex.Message}");
        }
    }

    // Something worth showing in the panel's activity list. Cheap, and fine to call before the panel runs.
    public static void Event(string kind, string text)
    {
        Ev e;
        Channel<Ev>[] to;
        lock (gate)
        {
            e = new Ev(++lastId, DateTime.UtcNow, kind, text);
            events.Add(e);
            if (events.Count > MaxEvents) events.RemoveAt(0);
            to = streams.ToArray();
        }
        foreach (var ch in to) ch.Writer.TryWrite(e);
    }

    // Tells open pages to fetch the status again, without an entry in the list.
    static void Changed()
    {
        Channel<Ev>[] to;
        lock (gate) to = streams.ToArray();
        var e = new Ev(0, DateTime.UtcNow, "state", "");
        foreach (var ch in to) ch.Writer.TryWrite(e);
    }

    public static void Pin(Session s, string pin)
    {
        lock (gate)
        {
            pinFor = s;
            pinCode = pin;
        }
        Changed();
    }

    public static void Unpin(Session s)
    {
        lock (gate)
        {
            if (pinFor != s) return;
            pinFor = null;
            pinCode = null;
        }
        Changed();
    }

    // Shows the panel from inside the running RemotePad (tray menu, --panel, ::show).
    public static void Open()
    {
        if (listener == null)
        {
            Log.Warn("Open panel: the control panel isn't running");
            return;
        }
        var url = Ticket();
        _ = Task.Run(() => Launch(url));
    }

    // `remotepad --panel` while another RemotePad runs: asks that one for a one time link through the token in the
    // url file and opens it. False when nothing answers.
    public static bool OpenRunning()
    {
        string url;
        try
        {
            url = File.ReadAllText(UrlFile).Trim();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return false;
        }
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != "http" || uri.Host != "127.0.0.1") return false;
        using var http = new HttpClient(new SocketsHttpHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(3) };
        using var req = new HttpRequestMessage(HttpMethod.Post, url + "api/ticket") { Content = new StringContent("{}") };
        req.Headers.Add("Origin", $"http://127.0.0.1:{uri.Port}");
        try
        {
            using var resp = http.Send(req);
            if (!resp.IsSuccessStatusCode) return false;
            using var r = new StreamReader(resp.Content.ReadAsStream());
            var link = (JsonNode.Parse(r.ReadToEnd()) as JsonObject)?["url"]?.GetValue<string>();
            if (link == null || !link.StartsWith($"http://127.0.0.1:{uri.Port}/t/")) return false;
            Launch(link);
            return true;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or IOException or JsonException or InvalidOperationException)
        {
            Log.Debug($"Panel: the running RemotePad didn't answer ({ex.Message})");
            return false;
        }
    }

    // A one time link that swaps itself for the real URL, so the token never shows up in a browser's command line
    // (which every user on the machine can read).
    static string Ticket()
    {
        var t = Config.Base64Url(RandomNumberGenerator.GetBytes(24));
        var now = DateTime.UtcNow;
        lock (gate)
        {
            foreach (var old in tickets.Where(kv => kv.Value < now).Select(kv => kv.Key).ToList()) tickets.Remove(old);
            tickets[t] = now.AddMinutes(2);
        }
        return $"{Origin}/t/{t}";
    }

    // An app window (no tabs or address bar) in a Chromium browser when there is one, else the default browser.
    static void Launch(string url)
    {
        var app = new[] { $"--app={url}", "--window-size=1100,760" };
#if WINDOWS
        var pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        var pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        var browsers = new[]
        {
            Path.Combine(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
            Path.Combine(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
            Path.Combine(pf, "Google", "Chrome", "Application", "chrome.exe"),
            Path.Combine(pf86, "Google", "Chrome", "Application", "chrome.exe"),
            Path.Combine(local, "Google", "Chrome", "Application", "chrome.exe"),
        };
        foreach (var exe in browsers.Where(File.Exists))
        {
            var psi = new ProcessStartInfo(exe) { UseShellExecute = false };
            foreach (var a in app) psi.ArgumentList.Add(a);
            try
            {
                Process.Start(psi)?.Dispose();
                return;
            }
            catch (System.ComponentModel.Win32Exception ex)
            {
                Log.Debug($"Panel: {exe} didn't start: {ex.Message}");
            }
        }
        Process.Start(new ProcessStartInfo(url) { UseShellExecute = true })?.Dispose();
#else
        foreach (var name in new[] { "google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "microsoft-edge-stable", "brave-browser" })
        {
            if (Tool.Find(name) is string exe && Quiet(new[] { exe }.Concat(app))) return;
        }
        if (Tool.Find("flatpak") is string flatpak)
        {
            foreach (var id in new[] { "com.google.Chrome", "org.chromium.Chromium", "com.microsoft.Edge", "com.brave.Browser" })
            {
                if (Tool.Run("flatpak", "info", id) is { Ok: true } && Quiet(new[] { flatpak, "run", id }.Concat(app))) return;
            }
        }
        if (Tool.Find("xdg-open") is string open && Quiet(new[] { open, url })) return;
        if (Tool.Find("gio") is string gio && Quiet(new[] { gio, "open", url })) return;
        Log.Warn($"No browser found to show the control panel; open {Origin} from the url in {UrlFile}");
#endif
    }

#if !WINDOWS
    // Browsers chatter on stdout; that shouldn't end up in the terminal RemotePad runs in.
    static bool Quiet(IEnumerable<string> argv) =>
        Tool.Start("/bin/sh", new[] { "-c", "exec \"$@\" </dev/null >/dev/null 2>&1", "sh" }.Concat(argv).ToArray());
#endif

    public static async Task Run(CancellationToken ct)
    {
        if (listener == null) return;
        while (!ct.IsCancellationRequested)
        {
            TcpClient client;
            try
            {
                client = await listener.AcceptTcpClientAsync(ct);
            }
            catch (Exception ex) when (ex is OperationCanceledException or ObjectDisposedException)
            {
                return;
            }
            catch (SocketException ex)
            {
                if (ct.IsCancellationRequested) return;
                Log.Debug($"Panel accept failed: {ex.Message}");
                continue;
            }
            if (Interlocked.Increment(ref conns) > MaxConns)
            {
                Interlocked.Decrement(ref conns);
                client.Dispose();
                continue;
            }
            _ = Task.Run(async () =>
            {
                try
                {
                    await Handle(client, ct);
                }
                finally
                {
                    Interlocked.Decrement(ref conns);
                    client.Dispose();
                }
            });
        }
    }

    static async Task Handle(TcpClient client, CancellationToken ct)
    {
        client.NoDelay = true;
        var stream = client.GetStream();
        try
        {
            var req = await ReadHead(stream, ct);
            if (req == null)
            {
                await Text(stream, 400, "Bad request", ct);
                return;
            }
            try
            {
                await Route(req, stream, ct);
            }
            catch (UserError ex)
            {
                await Json(stream, 400, new JsonObject { ["error"] = ex.Message }, ct);
            }
        }
        catch (Exception ex) when (ex is IOException or SocketException or ObjectDisposedException or OperationCanceledException or ChannelClosedException)
        {
            Log.Debug($"Panel request ended: {ex.Message}");
        }
        catch (Exception ex)
        {
            // A bug: log it and keep the panel up. The answer may not get out if part of a reply already did.
            Log.Error($"Panel: {ex}");
            try
            {
                await Json(stream, 500, new JsonObject { ["error"] = $"Something went wrong: {ex.Message}" }, ct);
            }
            catch (Exception again) when (again is IOException or SocketException or ObjectDisposedException or OperationCanceledException)
            {
                Log.Debug($"Panel: couldn't send the error: {again.Message}");
            }
        }
    }

    // Request line and headers. Null when it isn't something this server speaks.
    static async Task<Req?> ReadHead(NetworkStream stream, CancellationToken ct)
    {
        using var timer = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timer.CancelAfter(TimeSpan.FromSeconds(10));
        var buf = new byte[MaxHead];
        int len = 0, end;
        while ((end = buf.AsSpan(0, len).IndexOf("\r\n\r\n"u8)) < 0)
        {
            if (len == buf.Length) return null;
            var n = await stream.ReadAsync(buf.AsMemory(len), timer.Token);
            if (n == 0) throw new IOException("closed before the end of the headers");
            len += n;
        }
        var lines = Encoding.Latin1.GetString(buf, 0, end).Split("\r\n");
        var first = lines[0].Split(' ');
        if (first.Length != 3 || !first[2].StartsWith("HTTP/1.")) return null;
        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var line in lines.Skip(1))
        {
            var colon = line.IndexOf(':');
            if (colon <= 0) return null;
            var key = line[..colon].Trim();
            // Two Host or Origin headers would make the checks below ambiguous.
            if (headers.ContainsKey(key) && key.ToLowerInvariant() is "host" or "origin" or "content-length") return null;
            headers[key] = line[(colon + 1)..].Trim();
        }
        if (headers.ContainsKey("Transfer-Encoding")) return null; // only Content-Length bodies
        long length = 0;
        if (headers.TryGetValue("Content-Length", out var cl) && (!long.TryParse(cl, out length) || length < 0)) return null;
        var target = first[1];
        var q = target.IndexOf('?');
        return new Req(first[0], q < 0 ? target : target[..q], q < 0 ? "" : target[(q + 1)..], headers, length,
            buf[(end + 4)..len]);
    }

    static bool Same(string a, string b) => CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(a), Encoding.UTF8.GetBytes(b));

    static async Task Route(Req req, NetworkStream stream, CancellationToken ct)
    {
        // Another name for 127.0.0.1 is how a web page would get here through DNS rebinding.
        if (!req.Headers.TryGetValue("Host", out var host) || host != $"127.0.0.1:{port}")
        {
            await Text(stream, 403, "Forbidden", ct);
            return;
        }
        if (req.Method is not ("GET" or "POST"))
        {
            await Text(stream, 405, "Method not allowed", ct);
            return;
        }
        if (req.Method == "GET" && req.Path.StartsWith("/t/"))
        {
            await UseTicket(req.Path[3..], stream, ct);
            return;
        }
        var parts = req.Path.Split('/', 3);
        if (parts.Length < 2 || parts[0] != "" || !Same(parts[1], token))
        {
            await Text(stream, 404, "Not found", ct);
            return;
        }
        if (parts.Length == 2)
        {
            await Send(stream, 301, "text/plain; charset=utf-8", Array.Empty<byte>(), ct, $"Location: /{token}/\r\n");
            return;
        }
        if (req.Method == "POST" && (!req.Headers.TryGetValue("Origin", out var origin) || origin != Origin))
        {
            await Text(stream, 403, "Forbidden", ct);
            return;
        }

        var path = parts[2];
        if (req.Method == "GET")
        {
            switch (path)
            {
                case "":
                    await Page(stream, ct);
                    return;
                case "icon.png" when Icon() is byte[] png:
                    await Send(stream, 200, "image/png", png, ct);
                    return;
                case "api/status":
                    await Json(stream, 200, Status(), ct);
                    return;
                case "api/events":
                    await Feed(req, stream, ct);
                    return;
                case "api/received":
                    await Json(stream, 200, Received(), ct);
                    return;
                case "api/log":
                    await Json(stream, 200, LogTail(), ct);
                    return;
                case "api/helpers":
                    await Json(stream, 200, HelperList(Arg(req, "rescan") == "1"), ct);
                    return;
            }
            await Text(stream, 404, "Not found", ct);
            return;
        }

        if (path == "api/upload")
        {
            await Upload(req, stream, ct);
            return;
        }
        if (req.Length > MaxJson) throw new UserError("Request too big");
        var body = await ReadJson(req, stream, ct);
        JsonObject reply;
        switch (path)
        {
            case "api/ticket":
                reply = new JsonObject { ["url"] = Ticket() };
                break;
            case "api/upload/check":
                reply = CheckUpload(Num(body, "size"));
                break;
            case "api/devices/remove":
                reply = Remove(Session.Str(body, "id"));
                break;
            case "api/devices/forget":
                var n = Config.ForgetAll();
                server?.Active?.Kick("This laptop forgot its paired phones, pair again");
                Log.Say($"Forgot {n} paired device(s) from the control panel");
                Event("info", $"Forgot {n} paired phone(s)");
                reply = new JsonObject { ["msg"] = n == 1 ? "Forgot 1 phone" : $"Forgot {n} phones" };
                break;
            case "api/settings":
                reply = Settings(body);
                break;
            case "api/open":
                reply = OpenThing(Session.Str(body, "what"), Session.OptStr(body, "name"));
                break;
            case "api/restart":
                Restart();
                reply = new JsonObject { ["msg"] = "Restarting" };
                break;
            case "api/quit":
                Log.Say("Quit from the control panel");
                Later(Tray.Quit);
                reply = new JsonObject { ["msg"] = "RemotePad is quitting" };
                break;
            default:
                await Text(stream, 404, "Not found", ct);
                return;
        }
        await Json(stream, 200, reply, ct);
    }

    static string? Arg(Req req, string key)
    {
        foreach (var pair in req.Query.Split('&'))
        {
            var eq = pair.IndexOf('=');
            if (eq > 0 && pair[..eq] == key) return Uri.UnescapeDataString(pair[(eq + 1)..].Replace('+', ' '));
        }
        return null;
    }

    static long Num(JsonObject m, string k) =>
        m[k] is JsonValue v && v.TryGetValue<long>(out var n) && n >= 0 ? n : throw new UserError($"'{k}' is missing or not a whole number");

    // After the reply has gone out.
    static void Later(Action a) => _ = Task.Run(async () =>
    {
        await Task.Delay(400);
        a();
    });

    static async Task UseTicket(string t, NetworkStream stream, CancellationToken ct)
    {
        bool ok;
        lock (gate) ok = tickets.Remove(t, out var until) && until > DateTime.UtcNow;
        if (ok) await Send(stream, 303, "text/plain; charset=utf-8", Array.Empty<byte>(), ct, $"Location: /{token}/\r\n");
        else await Send(stream, 404, "text/html; charset=utf-8", Encoding.UTF8.GetBytes(Expired), ct);
    }

    static async Task Page(NetworkStream stream, CancellationToken ct)
    {
        var nonce = Convert.ToBase64String(RandomNumberGenerator.GetBytes(16));
        var csp = $"Content-Security-Policy: default-src 'none'; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'; img-src 'self'; "
            + "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\r\n";
        await Send(stream, 200, "text/html; charset=utf-8", Encoding.UTF8.GetBytes(Html.Replace("{{nonce}}", nonce)), ct, csp);
    }

    // The biggest PNG inside app.ico, for the page and the window icon.
    static byte[]? Icon()
    {
        if (icon != null) return icon;
        using var s = typeof(Panel).Assembly.GetManifestResourceStream("app.ico");
        if (s == null) return null;
        var ico = new byte[s.Length];
        s.ReadExactly(ico);
        int count = BitConverter.ToUInt16(ico, 4), best = -1, bestSize = 0;
        for (int i = 0; i < count; i++)
        {
            var e = 6 + i * 16;
            var size = ico[e] == 0 ? 256 : ico[e];
            var at = BitConverter.ToInt32(ico, e + 12);
            if (size > bestSize && at + 8 <= ico.Length && ico.AsSpan(at, 4).SequenceEqual(new byte[] { 0x89, 0x50, 0x4E, 0x47 }))
            {
                best = i;
                bestSize = size;
            }
        }
        if (best < 0) return null;
        var entry = 6 + best * 16;
        var start = BitConverter.ToInt32(ico, entry + 12);
        icon = ico[start..(start + BitConverter.ToInt32(ico, entry + 8))];
        return icon;
    }

    static string Iso(DateTime t) => t.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ");

    static JsonObject Status()
    {
        var active = server?.Active;
        Session? pinS;
        string? pinC;
        lock (gate)
        {
            pinS = pinFor;
            pinC = pinCode;
        }
        var devices = new JsonArray();
        foreach (var d in Config.Snapshot().OrderByDescending(d => d.LastSeen))
        {
            devices.Add(new JsonObject
            {
                ["id"] = Config.Id(d),
                ["name"] = d.Name,
                ["pairedAt"] = Iso(d.PairedAt),
                ["lastSeen"] = Iso(d.LastSeen),
                ["current"] = active?.Device == d,
            });
        }
        var addrs = new JsonArray();
        foreach (var (ip, nic) in Program.Addresses()) addrs.Add(new JsonObject { ["ip"] = ip, ["nic"] = nic });
        return new JsonObject
        {
            ["version"] = Setup.Version,
            ["host"] = Environment.MachineName,
            ["user"] = Environment.UserName,
            ["os"] = SysInfo.OsName,
            ["platform"] = OperatingSystem.IsWindows() ? "windows" : "linux",
            ["state"] = active != null ? "connected" : pinC != null ? "pairing" : "waiting",
            ["phone"] = active == null ? null : new JsonObject { ["name"] = active.Name, ["ip"] = active.Peer, ["since"] = Iso(active.Since) },
            ["pin"] = pinC == null ? null : new JsonObject { ["code"] = pinC, ["phone"] = pinS?.Name ?? "" },
            ["port"] = Config.Current.Port,
            ["files"] = Program.FileTransfer,
            ["addresses"] = addrs,
            ["discovery"] = Discovery.State,
            ["started"] = Iso(started),
            ["now"] = Iso(DateTime.UtcNow),
            ["startup"] = StartsAtLogin,
            ["notify"] = Config.Current.Notify,
#if WINDOWS
            ["input"] = true,
#else
            ["input"] = Setup.InputAllowed,
#endif
            ["devices"] = devices,
            ["received"] = Files.Received,
            ["log"] = Log.Today,
        };
    }

#if WINDOWS
    static bool StartsAtLogin => Setup.StartsWithWindows;
    static string SetStartup(bool on) => Setup.SetStartup(on, Setup.Self);
#else
    static bool StartsAtLogin => Setup.StartsAtLogin;
    static string SetStartup(bool on) => Setup.SetStartup(on, Setup.IsInstalledCopy || !File.Exists(Setup.Exe) ? Setup.Self : Setup.Exe);
#endif

    static JsonObject Settings(JsonObject body)
    {
        var msgs = new List<string>();
        if (body["startup"] is JsonValue sv && sv.TryGetValue<bool>(out var startup))
        {
            SetStartup(startup);
            msgs.Add(startup ? "RemotePad starts when you log in" : "RemotePad won't start at login");
        }
        if (body["notify"] is JsonValue nv && nv.TryGetValue<bool>(out var notify))
        {
            Config.Current.Notify = notify;
            Config.Save();
            Log.Say($"Notifications {(notify ? "on" : "off")}");
            msgs.Add(notify ? "Notifications on" : "Notifications off");
        }
        if (msgs.Count == 0) throw new UserError("Nothing to change");
        return new JsonObject { ["msg"] = string.Join(". ", msgs) };
    }

    static JsonObject Remove(string id)
    {
        var d = Config.Remove(id) ?? throw new UserError("That phone isn't paired anymore");
        var dropped = server?.Drop(d, "This laptop removed this phone, pair again") == true;
        Log.Say($"Removed {d.Name} from the paired phones{(dropped ? " and disconnected it" : "")}");
        Event("info", $"Removed {d.Name}{(dropped ? ", it was disconnected" : "")}");
        return new JsonObject { ["msg"] = $"Removed {d.Name}" };
    }

    static JsonObject Received()
    {
        var dir = Files.Received;
        var items = new JsonArray();
        var opts = new EnumerationOptions { AttributesToSkip = FileAttributes.Hidden | FileAttributes.System, IgnoreInaccessible = true };
        var files = new DirectoryInfo(dir).EnumerateFiles("*", opts).Where(f => !f.Name.EndsWith(".part")).ToList();
        foreach (var f in files.OrderByDescending(f => f.LastWriteTimeUtc).Take(200))
            items.Add(new JsonObject { ["name"] = f.Name, ["size"] = f.Length, ["mod"] = Iso(f.LastWriteTimeUtc) });
        return new JsonObject { ["dir"] = dir, ["items"] = items, ["total"] = files.Count };
    }

    static JsonObject LogTail()
    {
        var path = Log.Today;
        var lines = new JsonArray();
        if (File.Exists(path))
        {
            using var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            var from = Math.Max(0, f.Length - 256 * 1024);
            f.Seek(from, SeekOrigin.Begin);
            using var r = new StreamReader(f, Encoding.UTF8);
            var all = r.ReadToEnd().Split('\n').Select(l => l.TrimEnd('\r')).Where(l => l.Length > 0).ToList();
            if (from > 0 && all.Count > 0) all.RemoveAt(0); // cut in the middle
            foreach (var l in all.TakeLast(300)) lines.Add(l);
        }
        return new JsonObject { ["path"] = path, ["lines"] = lines };
    }

    static JsonObject HelperList(bool rescan)
    {
#if WINDOWS
        return new JsonObject { ["supported"] = false };
#else
        if (rescan) Tool.Rescan();
        var pm = Helpers.Manager;
        var pkgs = Helpers.Packages(pm);
        var missing = new JsonArray();
        foreach (var line in Helpers.Describe(pm))
        {
            var colon = line.IndexOf(": ");
            missing.Add(new JsonObject { ["pkg"] = colon < 0 ? line : line[..colon], ["what"] = colon < 0 ? "" : line[(colon + 2)..] });
        }
        return new JsonObject
        {
            ["supported"] = true,
            ["missing"] = missing,
            ["command"] = pkgs.Count == 0 ? null : Helpers.Command(pm, pkgs),
            ["known"] = pm != null,
        };
#endif
    }

    static JsonObject OpenThing(string what, string? name)
    {
        switch (what)
        {
            case "received":
                OpenPath(Files.Received);
                return new JsonObject { ["msg"] = "Opening the received folder" };
            case "log":
                Log.Info("Log opened from the control panel"); // makes sure today's file exists
                OpenPath(Log.Today, log: true);
                return new JsonObject { ["msg"] = "Opening the log" };
            case "file":
                var opened = Files.Open("received", name ?? throw new UserError("Which file?"));
                return new JsonObject { ["msg"] = $"Opening {Path.GetFileName(opened)}" };
            case "reveal":
                Files.Reveal("received", name ?? throw new UserError("Which file?"));
                return new JsonObject { ["msg"] = $"Showing it in {Files.Manager}" };
            default:
                throw new UserError($"Can't open '{what}'");
        }
    }

    static void OpenPath(string path, bool log = false)
    {
#if WINDOWS
        try
        {
            Process.Start(new ProcessStartInfo(path) { UseShellExecute = true })?.Dispose();
        }
        catch (System.ComponentModel.Win32Exception) when (log)
        {
            Process.Start("notepad.exe", $"\"{path}\"")?.Dispose(); // nothing registered for .log
        }
#else
        if (!Tool.Start("xdg-open", path) && !Tool.Start("gio", "open", path)) throw new UserError("Opening it needs xdg-open (xdg-utils)");
#endif
    }

    // Starts a copy of this program with the same arguments once this one has exited, then quits.
    static void Restart()
    {
        var args = new List<string>();
        var given = Environment.GetCommandLineArgs();
        for (int i = 1; i < given.Length; i++)
        {
            if (given[i] == "--after") i++; // and its pid
            else if (given[i] is not ("--installed" or "--panel" or "--forget-all")) args.Add(given[i]);
        }
        var exe = Environment.ProcessPath ?? Setup.Self;
        if (Path.GetFileNameWithoutExtension(exe) == "dotnet") args.Insert(0, given[0]); // dotnet remotepad.dll
#if WINDOWS
        if (!args.Contains("--tray-quiet")) args.Add("--tray-quiet");
        if (!Setup.IsInstalledCopy && !args.Contains("--portable")) args.Add("--portable");
        var psi = new ProcessStartInfo(exe) { UseShellExecute = false };
        psi.ArgumentList.Add("--after");
        psi.ArgumentList.Add(Environment.ProcessId.ToString());
#else
        // Detached and in the background like an app menu start; waits for this pid so the single instance lock is free.
        if (!args.Contains("--background")) args.Add("--background");
        Directory.CreateDirectory(Log.Dir);
        const string script = "pid=$1; out=$2; shift 2; while kill -0 \"$pid\" 2>/dev/null; do sleep 0.2; done; exec \"$@\" </dev/null >>\"$out\" 2>&1";
        var setsid = Tool.Find("setsid");
        var psi = new ProcessStartInfo(setsid ?? "/bin/sh") { UseShellExecute = false };
        if (setsid != null)
        {
            psi.ArgumentList.Add("-f");
            psi.ArgumentList.Add("/bin/sh");
        }
        foreach (var a in new[] { "-c", script, "sh", Environment.ProcessId.ToString(), Path.Combine(Log.Dir, "output.log") }) psi.ArgumentList.Add(a);
#endif
        psi.ArgumentList.Add(exe);
        foreach (var a in args) psi.ArgumentList.Add(a);
        psi.Environment[HandOver] = $"{port} {token}";
        Process.Start(psi)?.Dispose();
        Log.Say("Restarting from the control panel");
        Event("info", "Restarting RemotePad");
        Later(Tray.Quit);
    }

    // Uploads wait in their own folder until the phone has fetched them; the offer is gone after an hour anyway.
    static void Clean(TimeSpan age)
    {
        if (!Directory.Exists(Outgoing)) return;
        foreach (var dir in new DirectoryInfo(Outgoing).EnumerateDirectories())
        {
            if (DateTime.UtcNow - dir.CreationTimeUtc < age) continue;
            try
            {
                dir.Delete(true);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                Log.Debug($"Couldn't clean {dir.FullName}: {ex.Message}");
            }
        }
    }

    static JsonObject CheckUpload(long size)
    {
        if (size > MaxUpload) throw new UserError($"Files can be at most 4 GB, that one is {Files.Size(size)}");
        Directory.CreateDirectory(Outgoing);
        if (Files.Free(Outgoing) is (long free, string where) && free < size + 64 * 1024 * 1024)
            throw new UserError($"Not enough free space on the laptop's {where} for {Files.Size(size)}");
        return new JsonObject { ["ok"] = true };
    }

    static async Task Upload(Req req, NetworkStream stream, CancellationToken ct)
    {
        var name = DataServer.CleanName(Arg(req, "name") ?? "file");
        CheckUpload(req.Length);
        Clean(TimeSpan.FromHours(2));
        var dir = Path.Combine(Outgoing, Guid.NewGuid().ToString("N"));
#if WINDOWS
        Directory.CreateDirectory(dir);
#else
        Directory.CreateDirectory(Outgoing, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        Directory.CreateDirectory(dir, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
#endif
        var path = Path.Combine(dir, name);
        var done = false;
        try
        {
            await using (var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1024 * 1024, useAsync: true))
            {
                await ReadBody(req, stream, file, ct);
            }
            done = true;
        }
        finally
        {
            if (!done) Directory.Delete(dir, true);
        }

        var offer = new Offer(Guid.NewGuid().ToString("N"), path, name, req.Length, DateTime.UtcNow);
        var now = Offers.Add(offer, server!);
        var phone = server?.Active?.Name;
        var msg = now ? $"Offered to {phone}" : "Waiting for your phone to connect (up to an hour)";
        Log.Say($"Offering {name} ({Files.Size(req.Length)}) from the control panel{(now ? "" : ", waiting for the phone to connect")}");
        Event("offer", now ? $"Offering {name} ({Files.Size(req.Length)}) to {phone}" : $"{name} ({Files.Size(req.Length)}) waits for your phone");
        await Json(stream, 200, new JsonObject { ["name"] = name, ["size"] = req.Length, ["sent"] = now, ["msg"] = msg }, ct);
    }

    // Exactly Content-Length bytes, with an idle timeout that restarts on every read.
    static async Task ReadBody(Req req, NetworkStream stream, Stream to, CancellationToken ct)
    {
        var left = req.Length;
        var head = (int)Math.Min(left, req.Rest.Length);
        await to.WriteAsync(req.Rest.AsMemory(0, head), ct);
        left -= head;
        var buf = new byte[256 * 1024];
        using var timer = CancellationTokenSource.CreateLinkedTokenSource(ct);
        while (left > 0)
        {
            timer.CancelAfter(idle);
            var n = await stream.ReadAsync(buf.AsMemory(0, (int)Math.Min(buf.Length, left)), timer.Token);
            if (n == 0) throw new IOException("the upload ended early");
            await to.WriteAsync(buf.AsMemory(0, n), ct);
            left -= n;
        }
    }

    static async Task<JsonObject> ReadJson(Req req, NetworkStream stream, CancellationToken ct)
    {
        var ms = new MemoryStream();
        await ReadBody(req, stream, ms, ct);
        if (ms.Length == 0) return new JsonObject();
        try
        {
            if (JsonNode.Parse(ms.ToArray()) is JsonObject o) return o;
        }
        catch (JsonException) { } // same answer as a non-object
        throw new UserError("Bad request, expected a JSON object");
    }

    // Server-Sent Events: what's still in memory after Last-Event-ID, then everything new as it happens.
    static async Task Feed(Req req, NetworkStream stream, CancellationToken ct)
    {
        var after = req.Headers.TryGetValue("Last-Event-ID", out var last) && long.TryParse(last, out var id) ? id : 0;
        var ch = Channel.CreateBounded<Ev>(new BoundedChannelOptions(256) { FullMode = BoundedChannelFullMode.DropOldest });
        Ev[] backlog = Array.Empty<Ev>();
        var full = false;
        lock (gate)
        {
            if (streams.Count >= MaxStreams) full = true;
            else
            {
                streams.Add(ch);
                backlog = events.Where(e => e.Id > after).ToArray();
            }
        }
        if (full)
        {
            await Text(stream, 503, "Too many open panels", ct);
            return;
        }
        try
        {
            await Write(stream, Head(200, "text/event-stream; charset=utf-8", null, null) + "retry: 2000\n\n", ct);
            foreach (var e in backlog) await Write(stream, Frame(e), ct);
            while (true)
            {
                using var wait = CancellationTokenSource.CreateLinkedTokenSource(ct);
                wait.CancelAfter(TimeSpan.FromSeconds(15));
                Ev e;
                try
                {
                    e = await ch.Reader.ReadAsync(wait.Token);
                }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                {
                    await Write(stream, ": ping\n\n", ct); // finds pages that went away, keeps proxies from timing out
                    continue;
                }
                await Write(stream, Frame(e), ct);
            }
        }
        finally
        {
            lock (gate) streams.Remove(ch);
        }
    }

    static string Frame(Ev e)
    {
        var data = new JsonObject { ["id"] = e.Id, ["at"] = Iso(e.At), ["kind"] = e.Kind, ["text"] = e.Text };
        var json = Encoding.UTF8.GetString(Session.Line(data)).TrimEnd('\n');
        return e.Id > 0 ? $"id: {e.Id}\ndata: {json}\n\n" : $"data: {json}\n\n";
    }

    static string Reason(int code) => code switch
    {
        200 => "OK",
        301 => "Moved Permanently",
        303 => "See Other",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        503 => "Service Unavailable",
        _ => "Error",
    };

    static string Head(int code, string type, long? length, string? extra) =>
        $"HTTP/1.1 {code} {Reason(code)}\r\nContent-Type: {type}\r\n"
        + (length is long n ? $"Content-Length: {n}\r\n" : "")
        + "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nX-Frame-Options: DENY\r\n"
        + "Cross-Origin-Resource-Policy: same-origin\r\nCross-Origin-Opener-Policy: same-origin\r\nConnection: close\r\n"
        + extra + "\r\n";

    static async Task Write(NetworkStream stream, string text, CancellationToken ct) => await Write(stream, Encoding.UTF8.GetBytes(text), ct);

    static async Task Write(NetworkStream stream, byte[] bytes, CancellationToken ct)
    {
        using var timer = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timer.CancelAfter(idle);
        await stream.WriteAsync(bytes, timer.Token);
    }

    static async Task Send(NetworkStream stream, int code, string type, byte[] body, CancellationToken ct, string? extra = null)
    {
        var head = Encoding.UTF8.GetBytes(Head(code, type, body.Length, extra));
        await Write(stream, head.Concat(body).ToArray(), ct);
    }

    static Task Text(NetworkStream stream, int code, string text, CancellationToken ct) =>
        Send(stream, code, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes(text), ct);

    static Task Json(NetworkStream stream, int code, JsonObject o, CancellationToken ct) =>
        Send(stream, code, "application/json; charset=utf-8", Session.Line(o), ct);
}
