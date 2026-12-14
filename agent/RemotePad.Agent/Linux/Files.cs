namespace RemotePad;

static partial class Files
{
    public const string Manager = "the file manager";
    const string NoRead = "RemotePad isn't allowed to read that folder";

    // Programs, scripts and launchers; files with an execute bit are refused too.
    static readonly HashSet<string> blocked = new(StringComparer.OrdinalIgnoreCase)
    {
        ".sh", ".bash", ".zsh", ".fish", ".csh", ".ksh", ".run", ".bin", ".appimage", ".desktop", ".py", ".pl", ".rb",
        ".php", ".lua", ".jar", ".deb", ".rpm", ".flatpakref", ".flatpak", ".snap", ".exe", ".msi", ".bat", ".cmd",
        ".ps1", ".js", ".elf", ".out", ".so", ".ko", ".service",
    };

    public static string Downloads => Xdg.UserDir("DOWNLOAD", "Downloads");

    static string RootDir(string id) => id switch
    {
        "desktop" => Xdg.UserDir("DESKTOP", "Desktop"),
        "documents" => Xdg.UserDir("DOCUMENTS", "Documents"),
        "downloads" => Downloads,
        "pictures" => Xdg.UserDir("PICTURES", "Pictures"),
        "videos" => Xdg.UserDir("VIDEOS", "Videos"),
        "music" => Xdg.UserDir("MUSIC", "Music"),
        "received" => Received,
        _ => throw new UserError($"Unknown folder '{id}'"),
    };

    // Free bytes on the filesystem holding dir (statvfs through DriveInfo).
    public static (long Free, string Where)? Free(string dir) => (new DriveInfo(dir).AvailableFreeSpace, "disk");

    // The file manager's own D-Bus call selects the file; without one, the folder opens instead.
    public static string Reveal(string root, string path)
    {
        var full = Resolve(root, path);
        if (!File.Exists(full) && !Directory.Exists(full)) throw new UserError("That file doesn't exist anymore");
        CheckVisible(root, full);
        // Every segment percent encoded, so the GVariant string below can't contain a quote.
        var uri = "file://" + string.Join('/', full.Split('/').Select(Uri.EscapeDataString));
        var shown = Tool.Run("gdbus", "call", "--session", "--dest", "org.freedesktop.FileManager1", "--object-path", "/org/freedesktop/FileManager1",
            "--method", "org.freedesktop.FileManager1.ShowItems", $"['{uri}']", "''") is { Ok: true };
        if (!shown && !Tool.Start("xdg-open", Path.GetDirectoryName(full)!)) throw new UserError("No file manager to show it in (needs xdg-open)");
        return full;
    }

    public static string Open(string root, string path)
    {
        var full = ResolveFile(root, path);
        var exec = UnixFileMode.UserExecute | UnixFileMode.GroupExecute | UnixFileMode.OtherExecute;
        if (blocked.Contains(Path.GetExtension(full)) || (File.GetUnixFileMode(full) & exec) != 0)
            throw new UserError("RemotePad won't open programs or scripts remotely; use Show in folder instead");
        if (!Tool.Start("xdg-open", full)) throw new UserError("Opening files needs xdg-open (xdg-utils)");
        return full;
    }
}
