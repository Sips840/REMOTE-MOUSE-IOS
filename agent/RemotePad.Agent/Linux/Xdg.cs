namespace RemotePad;

// Where things live on a Linux desktop (XDG base dirs and user dirs) and what kind of session this is.
static class Xdg
{
    public static string Home => Environment.GetEnvironmentVariable("HOME") is { Length: > 0 } h ? h : Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);

    // The spec says relative values are invalid and get ignored.
    static string? Env(string name) => Environment.GetEnvironmentVariable(name) is { Length: > 0 } v && Path.IsPathRooted(v) ? v : null;

    public static string ConfigHome => Env("XDG_CONFIG_HOME") ?? Path.Combine(Home, ".config");
    public static string DataHome => Env("XDG_DATA_HOME") ?? Path.Combine(Home, ".local", "share");
    public static string StateHome => Env("XDG_STATE_HOME") ?? Path.Combine(Home, ".local", "state");
    public static string? RuntimeDir => Env("XDG_RUNTIME_DIR");

    public static string[] DataDirs =>
        (Environment.GetEnvironmentVariable("XDG_DATA_DIRS") is { Length: > 0 } v ? v : "/usr/local/share:/usr/share")
        .Split(':', StringSplitOptions.RemoveEmptyEntries).Where(Path.IsPathRooted).ToArray();

    public static bool Wayland => !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WAYLAND_DISPLAY"))
        || Environment.GetEnvironmentVariable("XDG_SESSION_TYPE") == "wayland";

    public static bool X11 => !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("DISPLAY"));

    // XDG_CURRENT_DESKTOP is a list like "ubuntu:GNOME".
    public static string[] Desktops =>
        (Environment.GetEnvironmentVariable("XDG_CURRENT_DESKTOP") ?? "").Split(':', StringSplitOptions.RemoveEmptyEntries);

    public static bool Gnome => Desktops.Any(d => d.Contains("GNOME", StringComparison.OrdinalIgnoreCase));

    // A user dir like DOWNLOAD from ~/.config/user-dirs.dirs (what xdg-user-dir reads), else ~/<fallback>.
    // Lines look like XDG_DOWNLOAD_DIR="$HOME/Downloads".
    public static string UserDir(string key, string fallback)
    {
        var path = Path.Combine(ConfigHome, "user-dirs.dirs");
        if (File.Exists(path))
        {
            foreach (var raw in File.ReadLines(path))
            {
                var line = raw.Trim();
                var prefix = $"XDG_{key}_DIR=";
                if (!line.StartsWith(prefix)) continue;
                var v = line[prefix.Length..].Trim().Trim('"');
                if (v.StartsWith("$HOME")) v = Home + v[5..];
                v = Path.TrimEndingDirectorySeparator(v);
                // Set to $HOME means the folder is turned off.
                if (Path.IsPathRooted(v) && v != Path.TrimEndingDirectorySeparator(Home)) return v;
                break;
            }
        }
        return Path.Combine(Home, fallback);
    }
}
