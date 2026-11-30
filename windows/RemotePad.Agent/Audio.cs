using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using NAudio.CoreAudioApi;
using Windows.Media.Control;

namespace RemotePad;

record NowPlaying(string? Title, string? Artist, string? App, bool Playing, double? Pos, double? Dur, string ArtId);

// Undocumented, but it's what the Sound settings page itself uses to change the default device. Only the
// vtable order matters for the methods we never call.
[ComImport, Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPolicyConfig
{
    [PreserveSig] int GetMixFormat(IntPtr a, IntPtr b);
    [PreserveSig] int GetDeviceFormat(IntPtr a, int b, IntPtr c);
    [PreserveSig] int ResetDeviceFormat(IntPtr a);
    [PreserveSig] int SetDeviceFormat(IntPtr a, IntPtr b, IntPtr c);
    [PreserveSig] int GetProcessingPeriod(IntPtr a, int b, IntPtr c, IntPtr d);
    [PreserveSig] int SetProcessingPeriod(IntPtr a, IntPtr b);
    [PreserveSig] int GetShareMode(IntPtr a, IntPtr b);
    [PreserveSig] int SetShareMode(IntPtr a, IntPtr b);
    [PreserveSig] int GetPropertyValue(IntPtr a, IntPtr b, IntPtr c);
    [PreserveSig] int SetPropertyValue(IntPtr a, IntPtr b, IntPtr c);
    [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role);
    [PreserveSig] int SetEndpointVisibility([MarshalAs(UnmanagedType.LPWStr)] string id, int visible);
}

[ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")]
class PolicyConfigClient { }

static class Audio
{
    public const string NoDevice = "No audio device";
    const int ArtMax = 300;
    const long ArtMaxBytes = 10 * 1024 * 1024;

    static GlobalSystemMediaTransportControlsSessionManager? manager;
    static long managerRetry;

    // Last cover art read: id is a hash of the original thumbnail bytes, b64 the shrunk JPEG.
    static readonly object artGate = new();
    static string? artId, artB64;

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

    public static JsonArray Devices()
    {
        var arr = new JsonArray();
        try
        {
            using var en = new MMDeviceEnumerator();
            string? def = null;
            if (en.HasDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia))
            {
                using var d = en.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia);
                def = d.ID;
            }
            foreach (var d in en.EnumerateAudioEndPoints(DataFlow.Render, DeviceState.Active))
            {
                using (d) arr.Add(new JsonObject { ["id"] = d.ID, ["name"] = d.FriendlyName, ["default"] = d.ID == def });
            }
        }
        catch (COMException ex)
        {
            Log.Debug($"Listing devices failed: {ex.Message}");
        }
        return arr;
    }

    // Makes an active output the default for every role (console, multimedia, communications). Returns its name.
    public static string SetDefault(string id)
    {
        string? name = null;
        using (var en = new MMDeviceEnumerator())
        {
            foreach (var d in en.EnumerateAudioEndPoints(DataFlow.Render, DeviceState.Active))
            {
                using (d)
                {
                    if (d.ID == id) name = d.FriendlyName;
                }
            }
        }
        if (name == null) throw new UserError("That output device isn't available anymore");

        IPolicyConfig pc;
        try
        {
            pc = (IPolicyConfig)new PolicyConfigClient();
        }
        catch (Exception ex) when (ex is COMException or InvalidCastException)
        {
            Log.Warn($"IPolicyConfig unavailable: {ex.Message}");
            throw new UserError("This version of Windows doesn't let RemotePad switch outputs");
        }
        try
        {
            for (int role = 0; role < 3; role++)
            {
                var hr = pc.SetDefaultEndpoint(id, role);
                if (hr != 0) throw new UserError($"Windows wouldn't switch to {name} (0x{hr:X8})");
            }
        }
        finally
        {
            Marshal.ReleaseComObject(pc);
        }
        return name;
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

    static async Task<GlobalSystemMediaTransportControlsSession?> Current()
    {
        if (manager == null)
        {
            if (Environment.TickCount64 < managerRetry) return null;
            manager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
        }
        return manager.GetCurrentSession();
    }

    public static async Task<NowPlaying?> Playing()
    {
        try
        {
            var session = await Current();
            if (session == null) return null;
            var props = await session.TryGetMediaPropertiesAsync();
            var playing = session.GetPlaybackInfo()?.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
            var (title, artist, app) = (Blank(props?.Title), Blank(props?.Artist), AppName(session.SourceAppUserModelId));

            double? pos = null, dur = null;
            var tl = session.GetTimelineProperties();
            var len = tl == null ? TimeSpan.Zero : tl.EndTime - tl.StartTime;
            if (tl != null && len > TimeSpan.Zero)
            {
                // Most apps only update the timeline every few seconds or on a seek, so move it along while playing.
                var p = tl.Position - tl.StartTime;
                var since = DateTimeOffset.Now - tl.LastUpdatedTime;
                if (playing && since > TimeSpan.Zero && since < len) p += since;
                pos = Math.Round(Math.Clamp(p.TotalSeconds, 0, len.TotalSeconds), 1);
                dur = Math.Round(len.TotalSeconds, 1);
            }

            var art = props?.Thumbnail == null ? null : await Art(props.Thumbnail);
            return new NowPlaying(title, artist, app, playing, pos, dur, art ?? Hash(Encoding.UTF8.GetBytes($"{title}|{artist}|{app}")));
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

    // Reads the thumbnail and returns its id, shrinking it only when it differs from the cached one.
    static async Task<string?> Art(Windows.Storage.Streams.IRandomAccessStreamReference thumb)
    {
        byte[] bytes;
        // Some apps hand out a thumbnail that never finishes opening; that mustn't stall the media poll.
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
        try
        {
            using var ws = await thumb.OpenReadAsync().AsTask(timeout.Token);
            if (ws.Size == 0 || ws.Size > ArtMaxBytes) return null;
            using var s = ws.AsStreamForRead();
            using var ms = new MemoryStream();
            await s.CopyToAsync(ms, timeout.Token);
            bytes = ms.ToArray();
        }
        catch (Exception ex) when (ex is COMException or IOException or UnauthorizedAccessException or OperationCanceledException)
        {
            Log.Debug($"Cover art read failed: {ex.Message}");
            return null;
        }

        var id = Hash(bytes);
        lock (artGate)
        {
            if (id == artId) return id;
        }
        var b64 = Shrink(bytes);
        if (b64 == null) return null;
        lock (artGate)
        {
            artId = id;
            artB64 = b64;
        }
        return id;
    }

    // The base64 JPEG for an id from NowPlaying, if it's still the current art.
    public static string? ArtFor(string id)
    {
        lock (artGate) return id == artId ? artB64 : null;
    }

    static string? Shrink(byte[] bytes)
    {
        try
        {
            using var src = new MemoryStream(bytes);
            using var img = Image.FromStream(src);
            var scale = Math.Min(1.0, (double)ArtMax / Math.Max(img.Width, img.Height));
            int w = Math.Max(1, (int)Math.Round(img.Width * scale)), h = Math.Max(1, (int)Math.Round(img.Height * scale));
            using var bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb);
            using (var g = Graphics.FromImage(bmp))
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.Clear(Color.Black);
                g.DrawImage(img, 0, 0, w, h);
            }
            var jpeg = ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);
            using var enc = new EncoderParameters(1);
            enc.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 85L);
            using var dst = new MemoryStream();
            bmp.Save(dst, jpeg, enc);
            return Convert.ToBase64String(dst.ToArray());
        }
        catch (Exception ex) when (ex is ArgumentException or ExternalException)
        {
            Log.Debug($"Cover art isn't a readable image: {ex.Message}");
            return null;
        }
    }

    static string Hash(byte[] data) => Convert.ToHexString(SHA1.HashData(data))[..16].ToLowerInvariant();

    public static async Task<string> Seek(double secs)
    {
        GlobalSystemMediaTransportControlsSession? session;
        try
        {
            session = await Current();
        }
        catch (Exception ex) when (ex is COMException or InvalidOperationException or UnauthorizedAccessException)
        {
            throw new UserError($"Couldn't reach the media session: {ex.Message}");
        }
        if (session == null) throw new UserError("Nothing is playing");
        var app = AppName(session.SourceAppUserModelId) ?? "That app";
        if (session.GetPlaybackInfo()?.Controls?.IsPlaybackPositionEnabled != true) throw new UserError($"{app} doesn't support seeking");

        var tl = session.GetTimelineProperties();
        var target = tl.StartTime + TimeSpan.FromSeconds(Math.Max(0, secs));
        if (tl.EndTime > tl.StartTime && target > tl.EndTime) target = tl.EndTime;
        if (!await session.TryChangePlaybackPositionAsync(target.Ticks)) throw new UserError($"{app} didn't accept the new position");
        return app;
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
            Extras(o, np);
        }
        return o;
    }

    // pos / dur / artId, shared by `media` and `info.media`. `art` itself is added per session.
    public static void Extras(JsonObject o, NowPlaying np)
    {
        if (np.Pos != null) o["pos"] = np.Pos;
        if (np.Dur != null) o["dur"] = np.Dur;
        o["artId"] = np.ArtId;
    }
}
