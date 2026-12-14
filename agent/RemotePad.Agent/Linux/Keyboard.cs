using System.Text.RegularExpressions;

namespace RemotePad;

// uinput sends physical keys, so what they type depends on the keyboard layout. Best effort guess of the active
// layout: sway's env, GNOME, KDE, X11, then the system default. Unknown counts as US.
static class Keyboard
{
    static readonly object gate = new();
    static (string, string) cached = ("us", "");
    static long readAt = long.MinValue;

    public static (string Layout, string Variant) Layout()
    {
        lock (gate)
        {
            if (Environment.TickCount64 - readAt < 60_000) return cached;
            cached = Read();
            readAt = Environment.TickCount64;
            return cached;
        }
    }

    static (string, string) Read()
    {
        if (Environment.GetEnvironmentVariable("XKB_DEFAULT_LAYOUT") is { Length: > 0 } env)
            return (First(env), First(Environment.GetEnvironmentVariable("XKB_DEFAULT_VARIANT") ?? ""));

        if (Xdg.Desktops.Any(d => d.Contains("GNOME", StringComparison.OrdinalIgnoreCase) || d is "Unity" or "Budgie" or "Pantheon")
            && Tool.Run("gsettings", "get", "org.gnome.desktop.input-sources", "sources") is { Ok: true } g
            && Regex.Match(g.Out, @"\('xkb', '([^']+)'\)") is { Success: true } gm)
        {
            var parts = gm.Groups[1].Value.Split('+');
            return (parts[0], parts.Length > 1 ? parts[1] : "");
        }

        var kxkb = Path.Combine(Xdg.ConfigHome, "kxkbrc");
        if (File.Exists(kxkb))
        {
            var lines = File.ReadAllLines(kxkb);
            var list = lines.FirstOrDefault(l => l.StartsWith("LayoutList="));
            if (list != null && First(list[11..]).Length > 0)
                return (First(list[11..]), First(lines.FirstOrDefault(l => l.StartsWith("VariantList="))?[12..] ?? ""));
        }

        if (!Xdg.Wayland && Xdg.X11 && Tool.Run("setxkbmap", "-query") is { Ok: true } x && Field(x.Out, "layout") is string xl)
            return (First(xl), First(Field(x.Out, "variant") ?? ""));

        if (Tool.Run("localectl", "status") is { Ok: true } lc && Field(lc.Out, "X11 Layout") is string ll)
            return (First(ll), First(Field(lc.Out, "X11 Variant") ?? ""));

        return ("us", "");
    }

    static string First(string list) => list.Split(',')[0].Trim();

    static string? Field(string text, string name)
    {
        var m = Regex.Match(text, $@"^\s*{Regex.Escape(name)}:\s*(.*)$", RegexOptions.Multiline);
        return m.Success ? m.Groups[1].Value.Trim() : null;
    }

    static readonly HashSet<string> azerty = new() { "fr", "be" };
    static readonly HashSet<string> qwertz = new() { "de", "at", "ch", "cz", "sk", "hu", "si", "hr", "ba", "rs", "me", "lu", "li" };

    // The key that types letter c on the current layout, for shortcuts like Ctrl+Z. us is its US position.
    public static ushort Letter(char c, ushort us)
    {
        var (layout, variant) = Layout();
        if (variant.Length > 0 && variant != "latin") return us;
        if (azerty.Contains(layout))
        {
            return c switch
            {
                'a' => 16, 'q' => 30, 'z' => 17, 'w' => 44, 'm' => 39,
                _ => us,
            };
        }
        if (qwertz.Contains(layout)) return c switch { 'y' => 44, 'z' => 21, _ => us };
        return us;
    }
}
