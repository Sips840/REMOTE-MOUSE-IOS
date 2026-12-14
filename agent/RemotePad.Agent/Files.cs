using System.Text.Json.Nodes;

namespace RemotePad;

// fs.roots / fs.list and the path checks for the data connection. Folder locations, opening and showing files
// are per platform (Windows/Files.cs, Linux/Files.cs).
static partial class Files
{
    public const int MaxList = 2000;

    static readonly (string Id, string Name)[] roots =
    {
        ("desktop", "Desktop"), ("documents", "Documents"), ("downloads", "Downloads"), ("pictures", "Pictures"),
        ("videos", "Videos"), ("music", "Music"), ("received", "Received"),
    };

    // Everything the OS forbids in a file name except the two separators, which the path may use.
    static readonly char[] badPathChars = Path.GetInvalidFileNameChars().Where(c => c is not ('/' or '\\')).ToArray();

    static readonly char sep = Path.DirectorySeparatorChar;
    static readonly StringComparison pathCase = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;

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
        // Both slashes count as separators everywhere, so the phone never makes a Linux file with a \ in its name.
        var full = Path.GetFullPath(Path.Combine(dir, path.Replace('/', sep).Replace('\\', sep)));
        var prefix = dir.EndsWith(sep) ? dir : dir + sep;
        if (!full.StartsWith(prefix, pathCase)) throw new UserError("That path isn't allowed");
        return full;
    }

    // Hidden on Linux is a name starting with a dot; .NET reports that as FileAttributes.Hidden too.
    static bool Hidden(FileAttributes a) => (a & (FileAttributes.Hidden | FileAttributes.System)) != 0;

    // fs.list never shows hidden or system entries, so typing a path through one doesn't work either.
    // Only call this once the target is known to exist.
    static void CheckVisible(string root, string full)
    {
        var dir = Resolve(root, "");
        var cur = dir;
        foreach (var part in Path.GetRelativePath(dir, full).Split(sep))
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
            throw new UserError(NoRead);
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

    public static string Size(long bytes) => bytes switch
    {
        < 1024 => $"{bytes} B",
        < 1024 * 1024 => $"{bytes / 1024.0:0.#} KB",
        < 1024L * 1024 * 1024 => $"{bytes / (1024.0 * 1024):0.#} MB",
        _ => $"{bytes / (1024.0 * 1024 * 1024):0.##} GB",
    };
}
