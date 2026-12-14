using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace RemotePad;

// A sink (output) or sink input (an app playing sound), from pactl.
record Node(int Index, string Name, string Desc, bool Mute, double Vol, int Sink, Dictionary<string, string> Props);

// PipeWire / PulseAudio through pactl (wpctl when there's no pactl), now playing through MPRIS: playerctl when it's
// installed, plain gdbus otherwise.
static partial class Audio
{
    const string NoControl = "Volume control needs pactl (pulseaudio-utils) or wpctl (WirePlumber)";
    const int ArtMax = 300;
    const int ArtMaxDownload = 2 * 1024 * 1024;
    const int ArtKeepOriginal = 150 * 1024;

    static readonly HttpClient http = new() { Timeout = TimeSpan.FromSeconds(5) };
    // Art is fetched once per URL; a failed one stays failed until the URL changes.
    static string? artUrl, artUrlId;

    record Player(string Bus, string App, bool Playing, string? Title, string? Artist, double? Pos, double? Dur,
        string? ArtUrl, string? TrackId, bool CanSeek);

    public static Result? Pactl(params string[] args) => Tool.Run("pactl", args) is { Ok: true } r ? r : null;

    public static string? DefaultSink() =>
        Pactl("info") is Result r && Regex.Match(r.Out, @"^Default Sink: (.+)$", RegexOptions.Multiline) is { Success: true } m
            ? m.Groups[1].Value.Trim() : null;

    public static List<Node>? Sinks() => List("sinks", "Sink");

    public static List<Node>? Inputs() => List("sink-inputs", "Sink Input");

    // JSON where pactl has it (16+), the classic text output otherwise. Null when pactl can't reach the server.
    static List<Node>? List(string what, string header)
    {
        if (Pactl("-f", "json", "list", what) is Result j && j.Out.TrimStart().StartsWith('['))
        {
            try
            {
                return ParseJson(j.Out);
            }
            catch (Exception ex) when (ex is JsonException or InvalidOperationException or FormatException)
            {
                Log.Debug($"pactl JSON unreadable ({ex.Message}), using the text output");
            }
        }
        return Pactl("list", what) is Result t ? ParseText(t.Out, header) : null;
    }

    static List<Node> ParseJson(string json)
    {
        var list = new List<Node>();
        foreach (var n in JsonNode.Parse(json)!.AsArray())
        {
            if (n is not JsonObject o) continue;
            var props = new Dictionary<string, string>();
            if (o["properties"] is JsonObject p)
            {
                foreach (var (k, v) in p)
                {
                    if (v is JsonValue jv && jv.TryGetValue<string>(out var s)) props[k] = s;
                }
            }
            var vols = new List<double>();
            if (o["volume"] is JsonObject vo)
            {
                foreach (var (_, ch) in vo)
                {
                    if (ch?["value_percent"]?.GetValue<string>() is string pct && double.TryParse(pct.TrimEnd('%'), NumberStyles.Float, CultureInfo.InvariantCulture, out var d))
                        vols.Add(d / 100);
                }
            }
            list.Add(new Node(
                o["index"]?.GetValue<int>() ?? -1,
                o["name"]?.GetValue<string>() ?? "",
                o["description"]?.GetValue<string>() ?? "",
                o["mute"]?.GetValue<bool>() ?? false,
                vols.Count > 0 ? vols.Average() : 0,
                o["sink"]?.GetValue<int>() ?? -1,
                props));
        }
        return list;
    }

    // Blocks start with "Sink #3" at the left margin; fields are "\tKey: value", properties "\t\tkey = "value"".
    static List<Node> ParseText(string text, string header)
    {
        var list = new List<Node>();
        int index = -1, sink = -1;
        string name = "", desc = "";
        bool mute = false;
        double vol = 0;
        var props = new Dictionary<string, string>();
        void Flush()
        {
            if (index >= 0) list.Add(new Node(index, name, desc, mute, vol, sink, props));
        }
        foreach (var line in text.Split('\n'))
        {
            var head = Regex.Match(line, $@"^{Regex.Escape(header)} #(\d+)");
            if (head.Success)
            {
                Flush();
                (index, sink, name, desc, mute, vol, props) = (int.Parse(head.Groups[1].Value), -1, "", "", false, 0, new());
                continue;
            }
            if (line.StartsWith("\t\t"))
            {
                var pm = Regex.Match(line, @"^\t\t([\w.\-]+) = ""(.*)""\s*$");
                if (pm.Success) props[pm.Groups[1].Value] = pm.Groups[2].Value.Replace("\\\"", "\"");
                continue;
            }
            var f = Regex.Match(line, @"^\t([^:]+): ?(.*)$");
            if (!f.Success) continue;
            var v = f.Groups[2].Value.Trim();
            switch (f.Groups[1].Value)
            {
                case "Name": name = v; break;
                case "Description": desc = v; break;
                case "Mute": mute = v == "yes"; break;
                case "Sink": sink = int.TryParse(v, out var s) ? s : -1; break;
                case "Volume":
                    var pcts = Regex.Matches(v, @"(\d+)%").Select(m => double.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture) / 100).ToList();
                    if (pcts.Count > 0) vol = pcts.Average();
                    break;
            }
        }
        Flush();
        return list;
    }

    // pactl volume in its own units, 65536 = 100%.
    public static string Raw(double v) => $"{(int)Math.Round(Math.Clamp(v, 0, 1) * 65536)}";

    static (string Name, double Vol, bool Muted)? Wpctl()
    {
        if (Tool.Run("wpctl", "get-volume", "@DEFAULT_AUDIO_SINK@") is not { Ok: true } r) return null;
        var m = Regex.Match(r.Out, @"Volume:\s*([\d.]+)");
        if (!m.Success) return null;
        var name = Tool.Run("wpctl", "inspect", "@DEFAULT_AUDIO_SINK@") is { Ok: true } i
            && Regex.Match(i.Out, @"node\.description = ""(.*)""") is { Success: true } dm ? dm.Groups[1].Value : "Default output";
        return (name, double.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture), r.Out.Contains("[MUTED]"));
    }

    public static (string device, double volume, bool muted) State()
    {
        if (DefaultSink() is string def && Sinks()?.Find(s => s.Name == def) is Node n)
            return (n.Desc.Length > 0 ? n.Desc : n.Name, Math.Round(Math.Clamp(n.Vol, 0, 1), 3), n.Mute);
        if (Wpctl() is (string name, double vol, bool muted)) return (name, Math.Round(Math.Clamp(vol, 0, 1), 3), muted);
        return (NoDevice, 0, false);
    }

    public static JsonArray Outputs() => new((Sinks() ?? new()).Select(s => (JsonNode)JsonValue.Create(s.Desc)).ToArray());

    public static JsonArray Devices()
    {
        var def = DefaultSink();
        return new JsonArray((Sinks() ?? new()).Select(s => (JsonNode)new JsonObject
        {
            ["id"] = s.Name,
            ["name"] = s.Desc,
            ["default"] = s.Name == def,
        }).ToArray());
    }

    // Makes a sink the default and moves everything that's playing over to it. Returns its name.
    public static string SetDefault(string id)
    {
        var sinks = Sinks() ?? throw new UserError("Switching outputs needs pactl (pulseaudio-utils or pipewire-pulse)");
        var sink = sinks.Find(s => s.Name == id) ?? throw new UserError("That output device isn't available anymore");
        if (Pactl("set-default-sink", sink.Name) == null) throw new UserError($"Couldn't switch to {sink.Desc}");
        foreach (var input in Inputs() ?? new())
        {
            if (Pactl("move-sink-input", input.Index.ToString(), sink.Name) == null) Log.Debug($"Couldn't move sink input {input.Index}");
        }
        return sink.Desc;
    }

    public static void SetVolume(double v)
    {
        if (Pactl("set-sink-volume", "@DEFAULT_SINK@", Raw(v)) != null) return;
        var vol = Math.Clamp(v, 0, 1).ToString("0.###", CultureInfo.InvariantCulture);
        if (Tool.Run("wpctl", "set-volume", "@DEFAULT_AUDIO_SINK@", vol) is { Ok: true }) return;
        throw new UserError(NoControl);
    }

    public static void SetMute(bool on)
    {
        if (Pactl("set-sink-mute", "@DEFAULT_SINK@", on ? "1" : "0") != null) return;
        if (Tool.Run("wpctl", "set-mute", "@DEFAULT_AUDIO_SINK@", on ? "1" : "0") is { Ok: true }) return;
        throw new UserError(NoControl);
    }

    // Volume keys without a virtual keyboard. False when there's no way to change the volume.
    public static bool Step(string a)
    {
        try
        {
            if (a == "mute") SetMute(!State().muted);
            else SetVolume(State().volume + (a == "vol_up" ? 0.05 : -0.05));
            return true;
        }
        catch (UserError)
        {
            return false;
        }
    }

    static readonly Dictionary<string, string> knownApps = new(StringComparer.OrdinalIgnoreCase)
    {
        ["firefox"] = "Firefox", ["chromium"] = "Chromium", ["chrome"] = "Chrome", ["brave"] = "Brave",
        ["vivaldi"] = "Vivaldi", ["opera"] = "Opera", ["edge"] = "Edge", ["vlc"] = "VLC", ["spotify"] = "Spotify",
        ["mpv"] = "mpv", ["rhythmbox"] = "Rhythmbox", ["elisa"] = "Elisa", ["amarok"] = "Amarok",
        ["clementine"] = "Clementine", ["strawberry"] = "Strawberry", ["audacious"] = "Audacious",
        ["totem"] = "Videos", ["celluloid"] = "Celluloid", ["lollypop"] = "Lollypop",
        ["plasma-browser-integration"] = "Browser", ["kdeconnect"] = "KDE Connect",
    };

    // "org.mpris.MediaPlayer2.firefox.instance_1_42" or playerctl's "firefox.instance_1_42" -> Firefox.
    static string AppName(string bus)
    {
        var s = bus.StartsWith("org.mpris.MediaPlayer2.") ? bus[23..] : bus;
        s = s.Split('.')[0];
        if (knownApps.TryGetValue(s, out var known)) return known;
        if (Apps.NameFor(s + ".desktop") is string fromCatalog) return fromCatalog;
        return s.Length > 0 ? char.ToUpperInvariant(s[0]) + s[1..] : bus;
    }

    // The one to show and control: something playing, else the first one there is.
    static Player? Current()
    {
        var players = Tool.Has("playerctl") ? FromPlayerctl() : null;
        players ??= FromGdbus();
        return players.FirstOrDefault(p => p.Playing) ?? players.FirstOrDefault();
    }

    const char Sep = '\u001f';

    // Null when playerctl can't answer (old version without playerInstance), so gdbus gets a go.
    static List<Player>? FromPlayerctl()
    {
        var fmt = string.Join(Sep, "{{playerInstance}}", "{{status}}", "{{position}}", "{{mpris:length}}", "{{mpris:artUrl}}",
            "{{xesam:title}}", "{{xesam:artist}}", "{{mpris:trackid}}");
        var r = Tool.Run("playerctl", "-a", "metadata", "--format", fmt);
        if (r == null) return null;
        if (!r.Ok) return r.Err.Contains("No player", StringComparison.OrdinalIgnoreCase) ? new() : null;
        var list = new List<Player>();
        foreach (var line in r.Out.Split('\n'))
        {
            var f = line.Split(Sep);
            if (f.Length < 8 || f[0].Length == 0) continue;
            list.Add(new Player(f[0], AppName(f[0]), f[1] == "Playing", Blank(f[5]), Blank(f[6]), Micros(f[2]), Micros(f[3]),
                Blank(f[4]), Blank(f[7]), true));
        }
        return list;
    }

    static double? Micros(string s) =>
        long.TryParse(s.Trim(), out var us) && us >= 0 ? Math.Round(us / 1_000_000.0, 1) : null;

    static Result? Gdbus(string dest, string path, string method, params string[] args)
    {
        var all = new List<string> { "call", "--session", "--dest", dest, "--object-path", path, "--method", method };
        all.AddRange(args);
        return Tool.Run("gdbus", all, null, 3000) is { Ok: true } r ? r : null;
    }

    static List<Player> FromGdbus()
    {
        var list = new List<Player>();
        if (Gdbus("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus.ListNames") is not Result names) return list;
        foreach (Match m in Regex.Matches(names.Out, @"'(org\.mpris\.MediaPlayer2\.[^']+)'"))
        {
            var bus = m.Groups[1].Value;
            if (Gdbus(bus, "/org/mpris/MediaPlayer2", "org.freedesktop.DBus.Properties.GetAll", "org.mpris.MediaPlayer2.Player") is not Result r) continue;
            var o = r.Out;
            var artists = Regex.Match(o, @"'xesam:artist': <\[(.*?)\]>");
            var artist = artists.Success ? string.Join(", ", Strings(artists.Groups[1].Value)) : null;
            list.Add(new Player(bus, AppName(bus), Str(o, "PlaybackStatus") == "Playing", Blank(Str(o, "xesam:title")), Blank(artist),
                Num(o, "Position"), Num(o, "mpris:length"), Blank(Str(o, "mpris:artUrl")),
                Regex.Match(o, @"'mpris:trackid': <(?:objectpath )?'([^']*)'>") is { Success: true } t ? t.Groups[1].Value : null,
                Regex.IsMatch(o, @"'CanSeek': <true>")));
        }
        return list;
    }

    // gdbus prints GVariant text: 'key': <'value'> for strings, <int64 123> for numbers.
    static string? Str(string o, string key)
    {
        var m = Regex.Match(o, $@"'{Regex.Escape(key)}': <(?:objectpath )?('(?:[^'\\]|\\.)*'|""(?:[^""\\]|\\.)*"")>");
        return m.Success ? Strings(m.Groups[1].Value).FirstOrDefault() : null;
    }

    static double? Num(string o, string key)
    {
        var m = Regex.Match(o, $@"'{Regex.Escape(key)}': <(?:u?int64 |@[xt] )?(\d+)>");
        return m.Success ? Micros(m.Groups[1].Value) : null;
    }

    static IEnumerable<string> Strings(string list)
    {
        foreach (Match m in Regex.Matches(list, @"'((?:[^'\\]|\\.)*)'|""((?:[^""\\]|\\.)*)"""))
        {
            var raw = m.Groups[1].Success ? m.Groups[1].Value : m.Groups[2].Value;
            yield return Regex.Unescape(raw.Replace("\\'", "'"));
        }
    }

    public static async Task<NowPlaying?> Playing()
    {
        if (Current() is not Player p) return null;
        var art = await Art(p.ArtUrl);
        return new NowPlaying(p.Title, p.Artist, p.App, p.Playing, p.Pos, p.Dur is > 0 ? p.Dur : null,
            art ?? Hash(Encoding.UTF8.GetBytes($"{p.Title}|{p.Artist}|{p.App}")));
    }

    // play_pause / next / prev / stop on the current player. False when there's no player to ask.
    public static bool Control(string a)
    {
        if (Current() is not Player p) return false;
        var ok = Tool.Has("playerctl") && !p.Bus.StartsWith("org.mpris.")
            ? Tool.Run("playerctl", "-p", p.Bus, a switch { "play_pause" => "play-pause", "prev" => "previous", _ => a }) is { Ok: true }
            : Gdbus(p.Bus, "/org/mpris/MediaPlayer2", "org.mpris.MediaPlayer2.Player." + a switch
            {
                "play_pause" => "PlayPause",
                "next" => "Next",
                "prev" => "Previous",
                _ => "Stop",
            }) != null;
        if (!ok) Log.Debug($"MPRIS {a} on {p.Bus} failed");
        return ok;
    }

    public static Task<string> Seek(double secs)
    {
        var p = Current() ?? throw new UserError("Nothing is playing");
        secs = Math.Max(0, secs);
        if (p.Dur is double dur && secs > dur) secs = dur;
        bool ok;
        if (Tool.Has("playerctl") && !p.Bus.StartsWith("org.mpris."))
        {
            ok = Tool.Run("playerctl", "-p", p.Bus, "position", secs.ToString("0.###", CultureInfo.InvariantCulture)) is { Ok: true };
        }
        else
        {
            if (!p.CanSeek || p.TrackId == null || !Regex.IsMatch(p.TrackId, @"^/[\w/]*$")) throw new UserError($"{p.App} doesn't support seeking");
            ok = Gdbus(p.Bus, "/org/mpris/MediaPlayer2", "org.mpris.MediaPlayer2.Player.SetPosition",
                $"objectpath '{p.TrackId}'", $"int64 {(long)(secs * 1_000_000)}") != null;
        }
        if (!ok) throw new UserError($"{p.App} doesn't support seeking");
        return Task.FromResult(p.App);
    }

    // Cover art from mpris:artUrl (a local file or a web address). Returns its id, shrinking it once per URL.
    static async Task<string?> Art(string? url)
    {
        if (url == null) return null;
        lock (artGate)
        {
            if (url == artUrl) return artUrlId;
        }
        byte[]? bytes = null;
        try
        {
            if (url.StartsWith("file://") && Uri.TryCreate(url, UriKind.Absolute, out var file))
            {
                var info = new FileInfo(file.LocalPath);
                if (info.Exists && info.Length < 10 * 1024 * 1024) bytes = await File.ReadAllBytesAsync(info.FullName);
            }
            else if (url.StartsWith("http://") || url.StartsWith("https://"))
            {
                using var resp = await http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead);
                if (resp.IsSuccessStatusCode && resp.Content.Headers.ContentLength is null or <= ArtMaxDownload)
                {
                    await using var s = await resp.Content.ReadAsStreamAsync();
                    var buf = new byte[ArtMaxDownload + 1];
                    int len = 0, n;
                    while (len < buf.Length && (n = await s.ReadAsync(buf.AsMemory(len))) > 0) len += n;
                    if (len <= ArtMaxDownload) bytes = buf[..len];
                }
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or HttpRequestException or TaskCanceledException)
        {
            Log.Debug($"Cover art {url} unreadable: {ex.Message}");
        }

        string? id = null, b64 = null;
        if (bytes is { Length: > 0 })
        {
            id = Hash(bytes);
            b64 = Shrink(bytes);
            if (b64 == null) id = null;
        }
        lock (artGate)
        {
            artUrl = url;
            artUrlId = id;
            if (b64 != null)
            {
                artId = id;
                artB64 = b64;
            }
        }
        return id;
    }

    // A JPEG of at most 300 px through ImageMagick when it's installed; otherwise small originals go as they are.
    static string? Shrink(byte[] bytes)
    {
        if (Tool.First("magick", "convert") is string im
            && Tool.Run(im, new[] { "-[0]", "-thumbnail", $"{ArtMax}x{ArtMax}>", "-background", "black", "-flatten", "-quality", "85", "jpeg:-" }, bytes, 10_000)
                is { Ok: true, Raw.Length: > 0 } r)
            return Convert.ToBase64String(r.Raw);
        return bytes.Length <= ArtKeepOriginal ? Convert.ToBase64String(bytes) : null;
    }
}
