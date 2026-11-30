using System.Diagnostics;
using System.Text.Json.Nodes;

namespace RemotePad;

static class Files
{
    public const int MaxList = 2000;

    static readonly (string Id, string Name)[] roots =
    {
        ("desktop", "Desktop"), ("documents", "Documents"), ("downloads", "Downloads"), ("pictures", "Pictures"),
        ("videos", "Videos"), ("music", "Music"), ("received", "Received"),
    };

    static readonly HashSet<string> blocked = new(StringComparer.OrdinalIgnoreCase)
    {
        ".exe", ".com", ".bat", ".cmd", ".ps1", ".psm1", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".msi", ".msp",
        ".scr", ".lnk", ".reg", ".jar", ".hta", ".cpl", ".pif", ".appx", ".msix",
        // Not in the spec list but they run things just the same.
        ".url", ".msc", ".scf", ".application", ".appref-ms", ".settingcontent-ms", ".ps1xml", ".psd1", ".vb", ".ws",
        ".chm", ".inf", ".sct", ".gadget", ".msixbundle", ".appxbundle",
    };

    // Everything Windows forbids in a file name except the two separators, which the path may use.
    static readonly char[] badPathChars = Path.GetInvalidFileNameChars().Where(c => c is not ('/' or '\\')).ToArray();

    public static string Downloads => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");

    public static string Received
    {
        get
        {
            var dir = Path.Combine(Downloads, "RemotePad");
            Directory.CreateDirectory(dir);
            return dir;
        }
    }

    public static JsonArray Roots()
    {
        var items = new JsonArray();
        foreach (var (id, name) in roots)
        {
            // received is created on demand, the others are skipped if this account doesn't have them.
            if (id != "received" && !Directory.Exists(RootDir(id))) continue;
            items.Add(new JsonObject { ["id"] = id, ["name"] = name });
        }
        return items;
    }

    static string RootDir(string id) => id switch
    {
        "desktop" => Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
        "documents" => Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
        "downloads" => Downloads,
        "pictures" => Environment.GetFolderPath(Environment.SpecialFolder.MyPictures),
        "videos" => Environment.GetFolderPath(Environment.SpecialFolder.MyVideos),
        "music" => Environment.GetFolderPath(Environment.SpecialFolder.MyMusic),
        "received" => Received,
        _ => throw new UserError($"Unknown folder '{id}'"),
    };

    // Full path for root + relative path, refusing anything that could land outside the root.
    public static string Resolve(string root, string path)
    {
        var dir = RootDir(root);
        if (dir.Length == 0) throw new UserError("That folder doesn't exist on this laptop");
        dir = Path.TrimEndingDirectorySeparator(Path.GetFullPath(dir));
        if (path.Length == 0) return dir;

        // Refuse segments made only of dots ("..", "...") rather than any ".." substring, so "notes..txt" still works.
        // The inside-root check below is the real guard either way.
        var dotsOnly = path.Split('/', '\\').Any(seg => seg.Length > 0 && seg.All(ch => ch == '.'));
        if (Path.IsPathRooted(path) || dotsOnly || path.IndexOfAny(badPathChars) >= 0)
            throw new UserError("That path isn't allowed");
        var full = Path.GetFullPath(Path.Combine(dir, path.Replace('/', '\\')));
        var prefix = dir.EndsWith('\\') ? dir : dir + '\\';
        if (!full.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) throw new UserError("That path isn't allowed");
        return full;
    }

    static bool Hidden(FileAttributes a) => (a & (FileAttributes.Hidden | FileAttributes.System)) != 0;

    // fs.list never shows hidden or system entries, so typing a path through one doesn't work either.
    // Only call this once the target is known to exist.
    static void CheckVisible(string root, string full)
    {
        var dir = Resolve(root, "");
        var cur = dir;
        foreach (var part in Path.GetRelativePath(dir, full).Split('\\'))
        {
            if (part is "" or ".") continue;
            cur = Path.Combine(cur, part);
            if (Hidden(File.GetAttributes(cur))) throw new UserError("RemotePad doesn't show hidden or system files");
        }
    }

    public static string ResolveFile(string root, string path)
    {
        var full = Resolve(root, path);
        if (!File.Exists(full)) throw new UserError(Directory.Exists(full) ? "That's a folder, not a file" : "That file doesn't exist anymore");
        CheckVisible(root, full);
        return full;
    }

    public static JsonObject List(string root, string path)
    {
        var full = Resolve(root, path);
        if (!Directory.Exists(full)) throw new UserError("That folder doesn't exist anymore");
        CheckVisible(root, full);

        var entries = new List<(string Name, bool Dir, long Size, DateTime Mod)>();
        try
        {
            var opts = new EnumerationOptions { AttributesToSkip = FileAttributes.Hidden | FileAttributes.System, IgnoreInaccessible = true };
            foreach (var e in new DirectoryInfo(full).EnumerateFileSystemInfos("*", opts))
            {
                try
                {
                    var isDir = e is DirectoryInfo;
                    entries.Add((e.Name, isDir, isDir ? 0 : ((FileInfo)e).Length, e.LastWriteTimeUtc));
                }
                catch (Exception ex) when (ex is UnauthorizedAccessException or IOException)
                {
                    Log.Debug($"fs.list skipped {e.FullName}: {ex.Message}");
                }
            }
        }
        catch (UnauthorizedAccessException)
        {
            throw new UserError("Windows won't let RemotePad read that folder");
        }

        entries.Sort((a, b) => a.Dir != b.Dir ? (a.Dir ? -1 : 1) : string.Compare(a.Name, b.Name, StringComparison.CurrentCultureIgnoreCase));
        var items = new JsonArray();
        foreach (var e in entries.Take(MaxList))
        {
            items.Add(new JsonObject
            {
                ["name"] = e.Name,
                ["dir"] = e.Dir,
                ["size"] = e.Size,
                ["mod"] = e.Mod.ToString("yyyy-MM-ddTHH:mm:ssZ"),
            });
        }
        var reply = new JsonObject { ["t"] = "fs.list", ["root"] = root, ["path"] = path, ["items"] = items };
        if (entries.Count > MaxList) reply["more"] = true;
        return reply;
    }

    public static string Reveal(string root, string path)
    {
        var full = Resolve(root, path);
        if (!File.Exists(full) && !Directory.Exists(full)) throw new UserError("That file doesn't exist anymore");
        CheckVisible(root, full);
        // explorer wants the quotes around the path only, which ArgumentList can't express. The path can't
        // contain a quote: Resolve refuses it and it exists on disk.
        using var _ = Process.Start(new ProcessStartInfo("explorer.exe", $"/select,\"{full}\"") { UseShellExecute = false });
        return full;
    }

    public static string Open(string root, string path)
    {
        var full = ResolveFile(root, path);
        // Checked on the resolved path: Windows drops trailing dots and spaces, so "x.exe." is x.exe.
        if (blocked.Contains(Path.GetExtension(full)))
            throw new UserError("RemotePad won't open programs or scripts remotely; use Show in folder instead");
        using var _ = Process.Start(new ProcessStartInfo(full) { UseShellExecute = true });
        return full;
    }

    public static string Size(long bytes) => bytes switch
    {
        < 1024 => $"{bytes} B",
        < 1024 * 1024 => $"{bytes / 1024.0:0.#} KB",
        < 1024L * 1024 * 1024 => $"{bytes / (1024.0 * 1024):0.#} MB",
        _ => $"{bytes / (1024.0 * 1024 * 1024):0.##} GB",
    };
}
