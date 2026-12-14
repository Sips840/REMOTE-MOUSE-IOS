using System.Security.Cryptography;
using System.Text;

namespace RemotePad;

// wl-clipboard on Wayland, xclip or xsel on X11 (and XWayland). There's no change counter like Windows has, so Seq
// reads the clipboard and counts content changes; the session polls it every second while subscribed to clip.
static partial class Clip
{
    const string NoTool = "Clipboard needs wl-clipboard (Wayland) or xclip / xsel (X11); install one of them";

    static readonly object gate = new();
    static uint seq;
    static string? lastHash, ownText;

    public static uint Seq
    {
        get
        {
            var text = Read();
            var hash = text == null ? "" : Hash(text);
            lock (gate)
            {
                if (hash != lastHash)
                {
                    lastHash = hash;
                    seq++;
                }
                return seq;
            }
        }
    }

    // Own sets don't move Seq at all; this catches a set that raced a poll.
    public static bool IsOwn(uint s, string text)
    {
        lock (gate)
        {
            if (text != ownText) return false;
            ownText = null;
            return true;
        }
    }

    static string Hash(string s) => Convert.ToHexString(SHA1.HashData(Encoding.UTF8.GetBytes(s)));

    // GNOME has no data-control protocol, so wl-paste has to pop up a surface to read; polling that every second
    // would flicker. Its XWayland clipboard is kept in sync, so X tools read there when they can.
    static bool Gnome => Xdg.Desktops.Any(d => d.Contains("GNOME", StringComparison.OrdinalIgnoreCase));

    static string? Reader()
    {
        if (Xdg.Wayland && !Gnome && Tool.Has("wl-paste")) return "wl-paste";
        if (Xdg.X11 && Tool.First("xclip", "xsel") is string x) return x;
        return Xdg.Wayland && Tool.Has("wl-paste") ? "wl-paste" : null;
    }

    static string? Writer()
    {
        if (Xdg.Wayland && Tool.Has("wl-copy")) return "wl-copy";
        return Xdg.X11 ? Tool.First("xclip", "xsel") : null;
    }

    // Clipboard text, null when it holds none (or no tool can read it).
    static string? Read()
    {
        var r = Reader() switch
        {
            "wl-paste" => Tool.Run("wl-paste", "--no-newline", "--type", "text"),
            "xclip" => Tool.Run("xclip", "-selection", "clipboard", "-o", "-t", "UTF8_STRING"),
            "xsel" => Tool.Run("xsel", "--clipboard", "--output"),
            _ => null,
        };
        return r is { Ok: true } ? r.Out : null;
    }

    public static string? Get() => Reader() == null ? throw new UserError(NoTool) : Read();

    public static void Set(string s)
    {
        var bytes = Encoding.UTF8.GetBytes(s);
        var ok = Writer() switch
        {
            "wl-copy" => s.Length == 0 ? Tool.Run("wl-copy", "--clear") is { Ok: true } : Tool.Wait("wl-copy", new[] { "--type", "text/plain;charset=utf-8" }, bytes) == 0,
            "xclip" => Tool.Wait("xclip", new[] { "-selection", "clipboard", "-i" }, bytes) == 0,
            "xsel" => Tool.Wait("xsel", new[] { "--clipboard", "--input" }, bytes) == 0,
            _ => throw new UserError(NoTool),
        };
        if (!ok) throw new UserError("Couldn't set the clipboard");
        lock (gate)
        {
            ownText = s;
            lastHash = Hash(s);
        }
    }

    static string? Mime(byte[] b) => b switch
    {
        [0x89, 0x50, 0x4E, 0x47, ..] => "image/png",
        [0xFF, 0xD8, 0xFF, ..] => "image/jpeg",
        [0x47, 0x49, 0x46, 0x38, ..] => "image/gif",
        [0x42, 0x4D, ..] => "image/bmp",
        [0x49, 0x49, 0x2A, 0x00, ..] or [0x4D, 0x4D, 0x00, 0x2A, ..] => "image/tiff",
        [0x52, 0x49, 0x46, 0x46, _, _, _, _, 0x57, 0x45, 0x42, 0x50, ..] => "image/webp",
        _ => null,
    };

    static byte[]? Bytes(params string[] cmd) =>
        Tool.Run(cmd[0], cmd[1..], null, 10_000) is { Ok: true, Raw.Length: > 0 } r ? r.Raw : null;

    static byte[]? ToPng(byte[] bytes) =>
        Tool.First("magick", "convert") is string im && Tool.Run(im, new[] { "-[0]", "png:-" }, bytes, 15_000) is { Ok: true, Raw.Length: > 0 } r
            ? r.Raw : null;

    // Image bytes from the phone. PNG goes on as it is; anything else is converted when ImageMagick is there.
    public static void SetImage(byte[] bytes)
    {
        var mime = Mime(bytes) ?? throw new UserError("That isn't an image the laptop can read (PNG, JPEG, GIF, BMP or TIFF)");
        if (mime != "image/png" && ToPng(bytes) is byte[] png)
        {
            bytes = png;
            mime = "image/png";
        }
        var ok = Writer() switch
        {
            "wl-copy" => Tool.Wait("wl-copy", new[] { "--type", mime }, bytes, 15_000) == 0,
            "xclip" => Tool.Wait("xclip", new[] { "-selection", "clipboard", "-t", mime, "-i" }, bytes, 15_000) == 0,
            "xsel" => throw new UserError("xsel can't hold images; install xclip for image clipboard"),
            _ => throw new UserError(NoTool),
        };
        if (!ok) throw new UserError("Couldn't put the image on the clipboard");
    }

    // Clipboard image as PNG bytes, or null when there's no image.
    public static byte[]? GetImage()
    {
        var tool = Reader() ?? throw new UserError(NoTool);
        if (tool == "wl-paste")
        {
            var types = Tool.Run("wl-paste", "--list-types")?.Out.Split('\n').Select(t => t.Trim()).ToList() ?? new();
            if (types.Contains("image/png")) return Bytes("wl-paste", "--type", "image/png");
            var other = types.FirstOrDefault(t => t.StartsWith("image/"));
            return other == null || Bytes("wl-paste", "--type", other) is not byte[] raw ? null : ToPng(raw);
        }
        if (tool == "xclip")
        {
            var targets = Tool.Run("xclip", "-selection", "clipboard", "-t", "TARGETS", "-o")?.Out.Split('\n').Select(t => t.Trim()).ToList() ?? new();
            if (targets.Contains("image/png")) return Bytes("xclip", "-selection", "clipboard", "-t", "image/png", "-o");
            var other = targets.FirstOrDefault(t => t.StartsWith("image/"));
            return other == null || Bytes("xclip", "-selection", "clipboard", "-t", other, "-o") is not byte[] raw ? null : ToPng(raw);
        }
        throw new UserError("xsel can't read images; install xclip for image clipboard");
    }
}
