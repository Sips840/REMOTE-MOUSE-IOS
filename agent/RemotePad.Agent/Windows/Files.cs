using System.Diagnostics;

namespace RemotePad;

static partial class Files
{
    public const string Manager = "Explorer";
    const string NoRead = "Windows won't let RemotePad read that folder";

    static readonly HashSet<string> blocked = new(StringComparer.OrdinalIgnoreCase)
    {
        ".exe", ".com", ".bat", ".cmd", ".ps1", ".psm1", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".msi", ".msp",
        ".scr", ".lnk", ".reg", ".jar", ".hta", ".cpl", ".pif", ".appx", ".msix",
        // Not in the spec list but they run things just the same.
        ".url", ".msc", ".scf", ".application", ".appref-ms", ".settingcontent-ms", ".ps1xml", ".psd1", ".vb", ".ws",
        ".chm", ".inf", ".sct", ".gadget", ".msixbundle", ".appxbundle",
    };

    public static string Downloads => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");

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

    // Free bytes where dir lives and how to name that place in a message. Null for network shares.
    public static (long Free, string Where)? Free(string dir)
    {
        if (Path.GetPathRoot(dir) is not string drive || drive.StartsWith(@"\\")) return null;
        return (new DriveInfo(drive).AvailableFreeSpace, $"{drive.TrimEnd('\\')} drive");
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
}
