using System.Diagnostics;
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
    static string? lastHash, ownText, lastText;
    static long lastRead = -10_000;

    // wl-paste on GNOME (see Reader): read at most every 2 s, or only after `wl-paste --watch` says it changed when
    // the compositor supports that (GNOME without data control makes it exit straight away).
    static Process? watcher;
    static bool watchFailed;
    static volatile bool changed = true;
    static long lastAsk;
    static Timer? idle;

    public static uint Seq
    {
        get
        {
            var now = Environment.TickCount64;
            if (Slow)
            {
                lastAsk = now;
                if (Watching())
                {
                    if (!changed) return seq;
                    changed = false;
                }
                else if (now - lastRead < 2000) return seq;
            }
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

    static bool Watching()
    {
        lock (gate)
        {
            if (watcher is { HasExited: false }) return true;
            if (watchFailed) return false;
            // The command reads (and drops) the offered data, then prints one line per change.
            var p = Tool.Spawn("wl-paste", "--watch", "sh", "-c", "cat >/dev/null; echo changed");
            if (p == null)
            {
                watchFailed = true;
                return false;
            }
            p.OutputDataReceived += (_, e) =>
            {
                if (e.Data != null) changed = true;
            };
            if (p.WaitForExit(500))
            {
                Log.Debug("wl-paste --watch isn't supported here, reading the clipboard every 2 s instead");
                watchFailed = true;
                return false;
            }
            watcher = p;
            changed = true;
            if (idle == null)
            {
                idle = new Timer(_ => StopWatch(false), null, 5000, 5000);
                AppDomain.CurrentDomain.ProcessExit += (_, _) => StopWatch(true);
            }
            return true;
        }
    }

    // Stops the watcher once nobody has polled for 10 s (the phone unsubscribed or went away).
    static void StopWatch(bool now)
    {
        lock (gate)
        {
            if (watcher == null || (!now && Environment.TickCount64 - lastAsk < 10_000)) return;
            Tool.Kill(watcher);
            watcher.Dispose();
            watcher = null;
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
    static string? Reader()
    {
        if (Xdg.Wayland && !Xdg.Gnome && Tool.Has("wl-paste")) return "wl-paste";
        if (Xdg.X11 && Tool.First("xclip", "xsel") is string x) return x;
        return Xdg.Wayland && Tool.Has("wl-paste") ? "wl-paste" : null;
    }

    static bool Slow => Xdg.Wayland && Xdg.Gnome && Reader() == "wl-paste";

    static string? Writer()
    {
        if (Xdg.Wayland && Tool.Has("wl-copy")) return "wl-copy";
        return Xdg.X11 ? Tool.First("xclip", "xsel") : null;
    }

    // Clipboard text, null when it holds none (or no tool can read it). The slow reader's last answer is reused for
    // a second so the session's Seq then Get doesn't read twice.
    static string? Read()
    {
        if (Slow && Environment.TickCount64 - lastRead < 1000) return lastText;
        var r = Reader() switch
        {
            "wl-paste" => Tool.Run("wl-paste", "--no-newline", "--type", "text"),
            "xclip" => Tool.Run("xclip", "-selection", "clipboard", "-o", "-t", "UTF8_STRING"),
            "xsel" => Tool.Run("xsel", "--clipboard", "--output"),
            _ => null,
        };
        lastRead = Environment.TickCount64;
        return lastText = r is { Ok: true } ? r.Out : null;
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
            lastText = s;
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
