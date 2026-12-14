namespace RemotePad;

// "Send to RemotePad" in the file managers: a script for Nautilus (GNOME Files), Nemo and Caja under Scripts in
// their right click menu, and a Dolphin service menu. Each runs `remotepad --send <files>`.
static partial class SendTo
{
    const string NotRunning = "RemotePad isn't running. Start it from the app menu (or run remotepad), then send again.";
    const string Title = "Send to RemotePad";

    // A socket in the user's runtime dir; .NET uses a rooted pipe name as the socket path. Socket paths are capped
    // at 108 bytes, past that it's a per user name in /tmp.
    static string PipeName => Xdg.RuntimeDir is string dir && Path.Combine(dir, "remotepad.sock") is { Length: < 100 } sock
        ? sock : $"RemotePad.Send.{Environment.UserName}";

    static (string Dir, string App)[] ScriptDirs =>
    [
        (Path.Combine(Xdg.DataHome, "nautilus", "scripts"), "nautilus"),
        (Path.Combine(Xdg.DataHome, "nemo", "scripts"), "nemo"),
        (Path.Combine(Xdg.ConfigHome, "caja", "scripts"), "caja"),
    ];

    static string ServiceMenu => Path.Combine(Xdg.DataHome, "kio", "servicemenus", "remotepad.desktop");

    // --sendto on|off. Remembered in config.json so a normal start doesn't put it back.
    public static string Set(bool on)
    {
        Config.Current.SendTo = on;
        Config.Save();
        string msg;
        if (on) msg = Create() ? "Send to RemotePad is in the file manager's right click menu (under Scripts in Files, Nemo and Caja)" : "Couldn't add Send to RemotePad to the file managers, see the log";
        else
        {
            Remove();
            msg = "Removed Send to RemotePad from the file managers";
        }
        Log.Say(msg);
        return msg;
    }

    public static void Remove()
    {
        foreach (var (dir, _) in ScriptDirs) Setup.Delete(Path.Combine(dir, Title));
        Setup.Delete(ServiceMenu);
    }

    // Points the entries at exe, this process by default. Only for file managers that are installed (or have
    // their folder already), and only rewritten when something changed.
    public static bool Create(string? exe = null)
    {
        exe ??= Environment.ProcessPath;
        if (exe == null || Path.GetFileNameWithoutExtension(exe) == "dotnet")
        {
            Log.Debug("Not running as the remotepad program, no Send to entries");
            return false;
        }
        try
        {
            var q = "'" + exe.Replace("'", "'\\''") + "'";
            // Nautilus passes the selection as arguments for local files; the env vars cover the rest.
            var script = $"""
                #!/bin/sh
                # Send to RemotePad: offers the selected files to the phone through the running RemotePad.
                if [ "$#" -eq 0 ]; then
                  IFS='
                '
                  set -f
                  set -- $NAUTILUS_SCRIPT_SELECTED_FILE_PATHS $NEMO_SCRIPT_SELECTED_FILE_PATHS $CAJA_SCRIPT_SELECTED_FILE_PATHS
                fi
                exec {q} --send "$@"

                """;
            foreach (var (dir, app) in ScriptDirs)
            {
                if (Tool.Has(app) || Directory.Exists(dir)) Write(Path.Combine(dir, Title), script);
            }
            if (Tool.Has("dolphin") || Directory.Exists(Path.GetDirectoryName(ServiceMenu)))
            {
                Write(ServiceMenu, $"""
                    [Desktop Entry]
                    Type=Service
                    MimeType=all/allfiles;
                    X-KDE-ServiceTypes=KonqPopupMenu/Plugin
                    Actions=send;

                    [Desktop Action send]
                    Name={Title}
                    Icon={Setup.IconFile}
                    Exec={Setup.Quote(exe)} --send %F

                    """);
            }
            return true;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            Log.Warn($"Couldn't add Send to RemotePad to the file managers: {ex.Message}");
            return false;
        }
    }

    static void Write(string path, string text)
    {
        if (File.Exists(path) && File.ReadAllText(path) == text) return;
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, text);
        File.SetUnixFileMode(path, (UnixFileMode)0b111_101_101);
        Log.Info($"Send to entry written: {path}");
    }
}
