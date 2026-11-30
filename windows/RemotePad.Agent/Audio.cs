using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using NAudio.CoreAudioApi;
using Windows.Media.Control;

namespace RemotePad;

record NowPlaying(string? Title, string? Artist, string? App, bool Playing);

static class Audio
{
    public const string NoDevice = "No audio device";

    static GlobalSystemMediaTransportControlsSessionManager? manager;
    static long managerRetry;

    // Runs fn against the default output, or returns null when there isn't one.
    static T? WithDefault<T>(Func<MMDevice, T> fn)
    {
        try
        {
            using var en = new MMDeviceEnumerator();
            if (!en.HasDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia)) return default;
            using var dev = en.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia);
            return fn(dev);
        }
        catch (COMException ex)
        {
            // Happens while devices are being plugged / unplugged.
            Log.Debug($"Core Audio call failed: {ex.Message}");
            return default;
        }
    }

    public static (string device, double volume, bool muted) State()
    {
        var s = WithDefault<(string name, double vol, bool muted)?>(d =>
            (d.FriendlyName, d.AudioEndpointVolume.MasterVolumeLevelScalar, d.AudioEndpointVolume.Mute));
        if (s is not { } x) return (NoDevice, 0, false);
        return (x.name, Math.Round(x.vol, 3), x.muted);
    }

    public static JsonArray Outputs()
    {
        var arr = new JsonArray();
        try
        {
            using var en = new MMDeviceEnumerator();
            foreach (var d in en.EnumerateAudioEndPoints(DataFlow.Render, DeviceState.Active))
            {
                using (d) arr.Add(d.FriendlyName);
            }
        }
        catch (COMException ex)
        {
            Log.Debug($"Listing outputs failed: {ex.Message}");
        }
        return arr;
    }

    public static void SetVolume(double v)
    {
        var ok = WithDefault(d =>
        {
            d.AudioEndpointVolume.MasterVolumeLevelScalar = (float)Math.Clamp(v, 0, 1);
            return true;
        });
        if (!ok) throw new UserError("No audio output device");
    }

    public static void SetMute(bool on)
    {
        var ok = WithDefault(d =>
        {
            d.AudioEndpointVolume.Mute = on;
            return true;
        });
        if (!ok) throw new UserError("No audio output device");
    }

    public static async Task<NowPlaying?> Playing()
    {
        try
        {
            if (manager == null)
            {
                if (Environment.TickCount64 < managerRetry) return null;
                manager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            }
            var session = manager.GetCurrentSession();
            if (session == null) return null;
            var props = await session.TryGetMediaPropertiesAsync();
            var playing = session.GetPlaybackInfo()?.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
            return new NowPlaying(Blank(props?.Title), Blank(props?.Artist), AppName(session.SourceAppUserModelId), playing);
        }
        catch (Exception ex) when (ex is COMException or InvalidOperationException or UnauthorizedAccessException)
        {
            // Media sessions come and go; don't hammer the API if it's broken on this box.
            Log.Debug($"Now playing failed: {ex.Message}");
            manager = null;
            managerRetry = Environment.TickCount64 + 30_000;
            return null;
        }
    }

    static string? Blank(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    static readonly Dictionary<string, string> knownApps = new(StringComparer.OrdinalIgnoreCase)
    {
        ["chrome"] = "Chrome",
        ["msedge"] = "Edge",
        ["firefox"] = "Firefox",
        ["308046B0AF4A39CB"] = "Firefox",
        ["brave"] = "Brave",
        ["opera"] = "Opera",
        ["vlc"] = "VLC",
        ["spotify"] = "Spotify",
        ["ZuneMusic"] = "Media Player",
        ["ZuneVideo"] = "Movies & TV",
        ["foobar2000"] = "foobar2000",
        ["MusicBee"] = "MusicBee",
        ["iTunes"] = "iTunes",
    };

    // AUMIDs look like "Spotify.exe", "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify" or "308046B0AF4A39CB".
    static string? AppName(string? aumid)
    {
        if (string.IsNullOrWhiteSpace(aumid)) return null;
        if (Apps.NameFor(aumid) is string fromCatalog) return fromCatalog;

        var s = aumid;
        var bang = s.LastIndexOf('!');
        if (bang >= 0) s = s[(bang + 1)..];
        if (s.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) s = s[..^4];
        s = s.Split('\\').Last();
        var dot = s.LastIndexOf('.');
        if (dot >= 0 && dot < s.Length - 1) s = s[(dot + 1)..];
        if (knownApps.TryGetValue(s, out var known)) return known;
        return s.Length > 0 ? char.ToUpperInvariant(s[0]) + s[1..] : aumid;
    }

    // `media` message body (without t/ref), also reused by info.
    public static async Task<JsonObject> Media()
    {
        var (device, volume, muted) = State();
        var o = new JsonObject { ["t"] = "media", ["device"] = device, ["volume"] = volume, ["muted"] = muted };
        if (await Playing() is NowPlaying np)
        {
            if (np.Title != null) o["title"] = np.Title;
            if (np.Artist != null) o["artist"] = np.Artist;
            if (np.App != null) o["app"] = np.App;
            o["playing"] = np.Playing;
        }
        return o;
    }
}
