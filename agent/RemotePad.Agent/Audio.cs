using System.Security.Cryptography;
using System.Text.Json.Nodes;

namespace RemotePad;

record NowPlaying(string? Title, string? Artist, string? App, bool Playing, double? Pos, double? Dur, string ArtId);

// Volume, outputs and now playing. The OS side is in Windows/Audio.cs and Linux/Audio.cs.
static partial class Audio
{
    public const string NoDevice = "No audio device";

    // Last cover art read: id is a hash of the original art bytes, b64 the shrunk JPEG.
    static readonly object artGate = new();
    static string? artId, artB64;

    // The base64 JPEG for an id from NowPlaying, if it's still the current art.
    public static string? ArtFor(string id)
    {
        lock (artGate) return id == artId ? artB64 : null;
    }

    static string Hash(byte[] data) => Convert.ToHexString(SHA1.HashData(data))[..16].ToLowerInvariant();

    static string? Blank(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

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
