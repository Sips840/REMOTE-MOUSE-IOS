using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace RemotePad;

// Open windows: wmctrl on X11. Wayland gives no program a list of other apps' windows, except on GNOME through
// the "Window Calls" Shell extension (extensions.gnome.org), which exports them on D-Bus.
static class WinList
{
    record Win(string Id, int Pid, string Instance, string Class, string Title);

    const string Ext = "org.gnome.Shell.Extensions.Windows";

    static readonly Dictionary<string, string?> iconCache = new();

    static string NoWayland => Xdg.Gnome
        ? "On GNOME Wayland, install the 'Window Calls' GNOME extension (extensions.gnome.org) to switch windows from your phone"
        : "Switching windows isn't available on this Wayland desktop yet";

    static List<Win> Enumerate()
    {
        if (Xdg.Wayland) return Calls() ?? throw new UserError(NoWayland);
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

    static Result? Call(string method, params string[] args) =>
        Tool.Run("gdbus", new[] { "call", "--session", "--dest", "org.gnome.Shell", "--object-path", "/org/gnome/Shell/Extensions/Windows",
            "--method", $"{Ext}.{method}" }.Concat(args), null, 3000);

    // Window Calls' List: ('[{"id": 123, "wm_class": "firefox", "window_type": 0, ...}]',). Newer versions leave the
    // title out and have GetTitle(id) for it. Null when the extension isn't there (or isn't enabled).
    static List<Win>? Calls()
    {
        if (Call("List") is not { Ok: true } r || Tool.Unquote(r.Out) is not string json) return null;
        JsonArray? arr;
        try
        {
            arr = JsonNode.Parse(json) as JsonArray;
        }
        catch (System.Text.Json.JsonException ex)
        {
            Log.Debug($"Window Calls sent something that isn't JSON: {ex.Message}");
            return null;
        }
        var list = new List<Win>();
        foreach (var w in arr?.OfType<JsonObject>() ?? Enumerable.Empty<JsonObject>())
        {
            if (w["window_type"] is JsonValue t && t.TryGetValue<int>(out var type) && type != 0) continue;
            var id = w["id"]?.ToJsonString() ?? "";
            if (id.Length == 0 || !id.All(char.IsAsciiDigit)) continue;
            var title = Text(w, "title") ?? (Call("GetTitle", id) is { Ok: true } tr ? Tool.Unquote(tr.Out) : null);
            if (string.IsNullOrWhiteSpace(title)) continue;
            var cls = Text(w, "wm_class") ?? Text(w, "class") ?? "";
            var inst = Text(w, "wm_class_instance") ?? Text(w, "class_instance") ?? cls;
            var pid = w["pid"] is JsonValue pv && pv.TryGetValue<int>(out var p) ? p : 0;
            list.Add(new Win(id, pid, inst, cls, title.Trim()));
        }
        return list;
    }

    static string? Text(JsonObject o, string key) => o[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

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

    // Only ids from a fresh list get anywhere near a command line.
    static Win Find(string id) => Enumerate().FirstOrDefault(w => w.Id == id) ?? throw new UserError("That window is gone");

    public static string Focus(string id)
    {
        var w = Find(id);
        if (Xdg.Wayland)
        {
            if (Call("Activate", w.Id) is { Ok: true }) return w.Title;
            throw new UserError("Couldn't switch to that window");
        }
        if (Tool.Run("wmctrl", "-ia", w.Id) is { Ok: true }) return w.Title;
        if (Tool.Run("xdotool", "windowactivate", Convert.ToInt64(w.Id, 16).ToString()) is { Ok: true }) return w.Title;
        throw new UserError("Couldn't switch to that window");
    }

    public static string Close(string id)
    {
        var w = Find(id);
        var ok = Xdg.Wayland ? Call("Close", w.Id) is { Ok: true } : Tool.Run("wmctrl", "-ic", w.Id) is { Ok: true };
        if (!ok) throw new UserError("Couldn't ask that window to close");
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
