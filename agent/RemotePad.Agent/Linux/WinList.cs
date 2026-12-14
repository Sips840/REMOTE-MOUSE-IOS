using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace RemotePad;

// Open windows through wmctrl, X11 only: Wayland gives no program a list of other apps' windows.
static class WinList
{
    record Win(string Id, int Pid, string Instance, string Class, string Title);

    static readonly Dictionary<string, string?> iconCache = new();

    static List<Win> Enumerate()
    {
        if (Xdg.Wayland) throw new UserError("Switching windows isn't available on Wayland yet");
        if (!Xdg.X11) throw new UserError("No desktop session to list windows from");
        var r = Tool.Run("wmctrl", "-lpx") ?? throw new UserError("Switching windows needs wmctrl (install the wmctrl package)");
        if (!r.Ok) throw new UserError($"wmctrl failed: {r.Err}");
        var list = new List<Win>();
        // 0x04000007  0 12345  firefox.Firefox  myhost Title of the window
        foreach (var line in r.Out.Split('\n'))
        {
            var m = Regex.Match(line, @"^(0x[0-9a-fA-F]+)\s+(-?\d+)\s+(\d+)\s+(\S+)\s+\S+ ?(.*)$");
            // Desktop -1 is sticky: the desktop icons window, docks and the like.
            if (!m.Success || m.Groups[2].Value == "-1" || m.Groups[5].Value.Trim().Length == 0) continue;
            var cls = m.Groups[4].Value;
            var dot = cls.IndexOf('.');
            list.Add(new Win(m.Groups[1].Value, int.Parse(m.Groups[3].Value), dot > 0 ? cls[..dot] : cls, dot > 0 ? cls[(dot + 1)..] : cls, m.Groups[5].Value.Trim()));
        }
        return list;
    }

    public static JsonArray List()
    {
        var items = new JsonArray();
        foreach (var w in Enumerate())
        {
            var entry = Apps.ForWindow(w.Instance, w.Class);
            var item = new JsonObject
            {
                ["id"] = w.Id,
                ["title"] = w.Title,
                ["app"] = entry?.Name ?? (w.Class is "N/A" or "" ? "Unknown" : w.Class),
            };
            if (Icon(entry?.Icon ?? w.Instance.ToLowerInvariant()) is string icon) item["icon"] = icon;
            items.Add(item);
        }
        return items;
    }

    static Win Find(string id) => Enumerate().FirstOrDefault(w => w.Id == id) ?? throw new UserError("That window is gone");

    public static string Focus(string id)
    {
        var w = Find(id);
        if (Tool.Run("wmctrl", "-ia", w.Id) is { Ok: true }) return w.Title;
        if (Tool.Run("xdotool", "windowactivate", Convert.ToInt64(w.Id, 16).ToString()) is { Ok: true }) return w.Title;
        throw new UserError("Couldn't switch to that window");
    }

    public static string Close(string id)
    {
        var w = Find(id);
        if (Tool.Run("wmctrl", "-ic", w.Id) is not { Ok: true }) throw new UserError("Couldn't ask that window to close");
        return w.Title;
    }

    static IEnumerable<string> IconBases() =>
        new[] { Path.Combine(Xdg.DataHome, "icons"), Path.Combine(Xdg.Home, ".icons") }
            .Concat(Xdg.DataDirs.Select(d => Path.Combine(d, "icons")))
            .Concat(new[] { "/var/lib/flatpak/exports/share/icons", Path.Combine(Xdg.DataHome, "flatpak", "exports", "share", "icons") })
            .Distinct();

    static readonly string[] sizes = { "32x32", "48x48", "64x64", "24x24", "96x96", "128x128", "256x256", "512x512" };

    // A theme icon name (or a path from a .desktop file) to a 32 px PNG as base64. PNG icons only.
    public static string? Icon(string? name)
    {
        if (string.IsNullOrEmpty(name)) return null;
        lock (iconCache)
        {
            if (iconCache.TryGetValue(name, out var cached)) return cached;
        }
        string? file = null;
        if (Path.IsPathRooted(name)) file = name.EndsWith(".png") && File.Exists(name) ? name : null;
        else if (!name.Contains('/'))
        {
            file = sizes.SelectMany(s => IconBases().Select(b => Path.Combine(b, "hicolor", s, "apps", name + ".png"))).FirstOrDefault(File.Exists)
                ?? new[] { "/usr/share/pixmaps", "/usr/local/share/pixmaps" }.Select(d => Path.Combine(d, name + ".png")).FirstOrDefault(File.Exists);
        }
        string? b64 = null;
        if (file != null)
        {
            var bytes = File.ReadAllBytes(file);
            if (Tool.First("magick", "convert") is string im
                && Tool.Run(im, new[] { file + "[0]", "-resize", "32x32", "png:-" }, null, 5000) is { Ok: true, Raw.Length: > 0 } r)
                b64 = Convert.ToBase64String(r.Raw);
            else if (bytes.Length <= 64 * 1024)
                b64 = Convert.ToBase64String(bytes);
        }
        lock (iconCache) iconCache[name] = b64;
        return b64;
    }
}
