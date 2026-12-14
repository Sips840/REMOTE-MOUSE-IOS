namespace RemotePad;

// A launchable .desktop entry. Id is the desktop file id ("org.mozilla.firefox.desktop").
record Entry(string Id, string Name, string Path, string? Icon, string? WmClass);

// The catalog is the app menu: .desktop files from the XDG data dirs plus Flatpak and Snap exports.
static partial class Apps
{
    const string Source = "this laptop's app menu";

    static readonly object scanGate = new();
    static List<Entry>? entries;

    static IEnumerable<string> Dirs() =>
        new[] { Path.Combine(Xdg.DataHome, "applications") }
            .Concat(Xdg.DataDirs.Select(d => Path.Combine(d, "applications")))
            .Concat(new[]
            {
                "/var/lib/flatpak/exports/share/applications",
                Path.Combine(Xdg.DataHome, "flatpak", "exports", "share", "applications"),
                "/var/lib/snapd/desktop/applications",
            })
            .Select(Path.TrimEndingDirectorySeparator)
            .Distinct();

    static Task<List<App>> Fetch()
    {
        var list = Scan();
        return Task.FromResult(list.Select(e => new App(e.Id, e.Name))
            .OrderBy(a => a.Name, StringComparer.CurrentCultureIgnoreCase).ToList());
    }

    public static List<Entry> Entries()
    {
        lock (scanGate) return entries ?? Scan();
    }

    // Earlier dirs win, so a copy in ~/.local/share/applications (even a hidden one) overrides the system file.
    static List<Entry> Scan()
    {
        var seen = new HashSet<string>();
        var list = new List<Entry>();
        foreach (var dir in Dirs())
        {
            if (!Directory.Exists(dir)) continue;
            IEnumerable<string> files;
            try
            {
                files = Directory.EnumerateFiles(dir, "*.desktop", new EnumerationOptions { RecurseSubdirectories = true, IgnoreInaccessible = true }).ToList();
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                Log.Debug($"Can't read {dir}: {ex.Message}");
                continue;
            }
            foreach (var file in files)
            {
                var id = Path.GetRelativePath(dir, file).Replace('/', '-');
                if (!seen.Add(id)) continue;
                if (Parse(file, id) is Entry e) list.Add(e);
            }
        }
        lock (scanGate) entries = list;
        return list;
    }

    static Entry? Parse(string path, string id)
    {
        var keys = new Dictionary<string, string>();
        try
        {
            var inMain = false;
            foreach (var raw in File.ReadLines(path))
            {
                var line = raw.Trim();
                if (line.StartsWith('['))
                {
                    inMain = line == "[Desktop Entry]";
                    continue;
                }
                var eq = line.IndexOf('=');
                if (!inMain || eq <= 0 || line.StartsWith('#')) continue;
                keys.TryAdd(line[..eq].Trim(), Unescape(line[(eq + 1)..].Trim()));
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return null;
        }

        string? Get(string k) => keys.TryGetValue(k, out var v) && v.Length > 0 ? v : null;
        bool True(string k) => Get(k) == "true";
        if (Get("Type") != "Application" || True("NoDisplay") || True("Hidden")) return null;
        if (Get("Exec") == null && !True("DBusActivatable")) return null;
        var desktops = Xdg.Desktops;
        if (Get("OnlyShowIn") is string only && !only.Split(';').Intersect(desktops, StringComparer.OrdinalIgnoreCase).Any()) return null;
        if (Get("NotShowIn") is string not && not.Split(';').Intersect(desktops, StringComparer.OrdinalIgnoreCase).Any()) return null;
        if (Get("TryExec") is string tryExec && !(Path.IsPathRooted(tryExec) ? File.Exists(tryExec) : Tool.Has(tryExec))) return null;

        var name = Localized(keys) ?? Get("Name");
        if (name == null) return null;
        return new Entry(id, name, path, Get("Icon"), Get("StartupWMClass"));
    }

    // Name[de_DE], Name[de] and so on for the user's language.
    static string? Localized(Dictionary<string, string> keys)
    {
        var lang = new[] { "LC_ALL", "LC_MESSAGES", "LANG" }.Select(Environment.GetEnvironmentVariable).FirstOrDefault(v => !string.IsNullOrEmpty(v));
        if (lang == null || lang is "C" or "POSIX" || lang.StartsWith("C.")) return null;
        var at = lang.IndexOf('@');
        var mod = at >= 0 ? lang[at..] : "";
        var bare = (at >= 0 ? lang[..at] : lang).Split('.')[0];
        var shortLang = bare.Split('_')[0];
        foreach (var l in new[] { bare + mod, bare, shortLang + mod, shortLang })
        {
            if (keys.TryGetValue($"Name[{l}]", out var v) && v.Length > 0) return v;
        }
        return null;
    }

    static string Unescape(string v) => v.Replace("\\s", " ").Replace("\\n", "\n").Replace("\\t", "\t").Replace("\\\\", "\\");

    // Tries the desktop's own launchers in turn; each starts the entry the way the app menu would.
    static void Start(App app)
    {
        var e = Entries().Find(x => x.Id == app.Id) ?? Scan().Find(x => x.Id == app.Id)
            ?? throw new UserError($"{app.Name} isn't installed anymore");
        var kio = Tool.First("kioclient", "kioclient5");
        if (Tool.Wait("gio", new[] { "launch", e.Path }, null, 15_000) == 0) return;
        if (Tool.Wait("gtk-launch", new[] { e.Id }, null, 15_000) == 0) return;
        if (kio != null && Tool.Wait(kio, new[] { "exec", e.Path }, null, 15_000) == 0) return;
        throw new UserError($"Couldn't start {app.Name}. Launching apps needs gio (glib), gtk-launch or kioclient");
    }

    // The menu entry for a window's WM_CLASS ("firefox", "Firefox"), for names and icons.
    public static Entry? ForWindow(string instance, string cls)
    {
        var all = Entries();
        return all.Find(e => string.Equals(e.WmClass, cls, StringComparison.OrdinalIgnoreCase) || string.Equals(e.WmClass, instance, StringComparison.OrdinalIgnoreCase))
            ?? all.Find(e => string.Equals(e.Id, instance + ".desktop", StringComparison.OrdinalIgnoreCase))
            ?? all.Find(e => e.Id.EndsWith("." + instance + ".desktop", StringComparison.OrdinalIgnoreCase))
            ?? all.Find(e => string.Equals(e.Id, cls + ".desktop", StringComparison.OrdinalIgnoreCase));
    }
}
