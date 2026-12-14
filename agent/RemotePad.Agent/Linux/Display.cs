using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace RemotePad;

static class Display
{
    record Mon(string Name, int W, int H, int X, int Y, double? Hz, bool Primary);

    // xrandr where there's an X server (XWayland included), else the connected outputs the kernel knows.
    static List<Mon> Read()
    {
        var list = new List<Mon>();
        if (Xdg.X11 && Tool.Run("xrandr", "--current") is { Ok: true } r)
        {
            Mon? cur = null;
            foreach (var line in r.Out.Split('\n'))
            {
                var m = Regex.Match(line, @"^(\S+) connected (primary )?(\d+)x(\d+)\+(-?\d+)\+(-?\d+)");
                if (m.Success)
                {
                    if (cur != null) list.Add(cur);
                    cur = new Mon(m.Groups[1].Value, I(m.Groups[3]), I(m.Groups[4]), I(m.Groups[5]), I(m.Groups[6]), null, m.Groups[2].Success);
                    continue;
                }
                if (!line.StartsWith(' '))
                {
                    if (cur != null) list.Add(cur);
                    cur = null;
                    continue;
                }
                // Mode lines: "   1920x1080     60.01*+  59.97". The * marks the current rate.
                var hz = Regex.Match(line, @"([\d.]+)\*");
                if (cur != null && cur.Hz == null && hz.Success)
                    cur = cur with { Hz = Math.Round(double.Parse(hz.Groups[1].Value, CultureInfo.InvariantCulture)) };
            }
            if (cur != null) list.Add(cur);
            if (list.Count > 0 && !list.Any(m => m.Primary)) list[0] = list[0] with { Primary = true };
            if (list.Count > 0) return list;
        }

        if (!Directory.Exists("/sys/class/drm")) return list;
        foreach (var dir in Directory.GetDirectories("/sys/class/drm", "card*-*").Order())
        {
            if (Text(Path.Combine(dir, "status")) != "connected") continue;
            var mode = Text(Path.Combine(dir, "modes"))?.Split('\n')[0];
            var mm = mode == null ? null : Regex.Match(mode, @"^(\d+)x(\d+)");
            if (mm is not { Success: true }) continue;
            var name = Regex.Replace(Path.GetFileName(dir), @"^card\d+-", "");
            list.Add(new Mon(name, I(mm.Groups[1]), I(mm.Groups[2]), 0, 0, null, list.Count == 0));
        }
        return list;
    }

    static int I(Group g) => int.Parse(g.Value, CultureInfo.InvariantCulture);

    static string? Text(string path)
    {
        try
        {
            return File.Exists(path) ? File.ReadAllText(path).Trim() : null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    public static JsonArray Monitors() => new(Read().Select(m => (JsonNode)new JsonObject
    {
        ["name"] = m.Name,
        ["w"] = m.W,
        ["h"] = m.H,
        ["x"] = m.X,
        ["y"] = m.Y,
        ["hz"] = m.Hz,
        ["primary"] = m.Primary,
    }).ToArray());

    // Output names in info.monitors order, for screenshots of one monitor.
    public static List<(string Name, int W, int H, int X, int Y)> Outputs() => Read().Select(m => (m.Name, m.W, m.H, m.X, m.Y)).ToList();

    // The laptop panel's backlight: firmware interfaces first, like GNOME picks them.
    static string? Backlight()
    {
        if (!Directory.Exists("/sys/class/backlight")) return null;
        var all = Directory.GetDirectories("/sys/class/backlight").Order().ToList();
        foreach (var type in new[] { "firmware", "platform", "raw" })
        {
            var hit = all.FirstOrDefault(d => Text(Path.Combine(d, "type")) == type);
            if (hit != null) return hit;
        }
        return all.FirstOrDefault();
    }

    static (string Dir, int Now, int Max)? Level()
    {
        if (Backlight() is not string dir) return null;
        if (!int.TryParse(Text(Path.Combine(dir, "brightness")), out var now) || !int.TryParse(Text(Path.Combine(dir, "max_brightness")), out var max) || max <= 0)
            return null;
        return (dir, now, max);
    }

    // null when there's no backlight (desktops, external monitors).
    public static int? Brightness() => Level() is (_, int now, int max) ? (int)Math.Round(now * 100.0 / max) : null;

    // logind lets the user of the active session set the backlight without root; brightnessctl is the fallback.
    public static void SetBrightness(int v)
    {
        if (Level() is not (string dir, _, int max)) throw new UserError("Brightness control isn't supported on this display");
        v = Math.Clamp(v, 0, 100);
        // 0 turns some panels fully off; keep the lowest real step instead.
        var raw = Math.Max(1, (int)Math.Round(v * max / 100.0));
        var dev = Path.GetFileName(dir);
        if (!Regex.IsMatch(dev, @"^[\w.:\-]+$")) throw new UserError("Brightness control isn't supported on this display");
        foreach (var session in new[] { "auto", "self" })
        {
            if (Tool.Run("gdbus", "call", "--system", "--dest", "org.freedesktop.login1", "--object-path", $"/org/freedesktop/login1/session/{session}",
                "--method", "org.freedesktop.login1.Session.SetBrightness", "'backlight'", $"'{dev}'", $"uint32 {raw}") is { Ok: true }) return;
        }
        if (Tool.Run("brightnessctl", "-d", dev, "set", raw.ToString()) is { Ok: true }) return;
        throw new UserError("Couldn't change the brightness (needs systemd-logind or brightnessctl)");
    }
}
