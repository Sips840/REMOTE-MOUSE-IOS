namespace RemotePad;

// Explorer's "Send to > RemotePad": a shortcut that runs `RemotePad.exe --send <files>`, which hands the
// paths to the running agent over the pipe in SendTo.cs.
static partial class SendTo
{
    const string PipeName = "RemotePad.Send";
    const string NotRunning = "RemotePad isn't running on this PC. Start it from the Start menu, then use Send to again.";

    static string LinkPath => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
        "Microsoft", "Windows", "SendTo", "RemotePad.lnk");

    // --sendto on|off. Remembered in config.json so a normal start doesn't put it back.
    public static string Set(bool on)
    {
        Config.Current.SendTo = on;
        Config.Save();
        string msg;
        if (on) msg = Create() ? "RemotePad is in Explorer's Send to menu" : "Couldn't add RemotePad to Explorer's Send to menu, see the log";
        else
        {
            Remove();
            msg = "Removed RemotePad from Explorer's Send to menu";
        }
        Log.Say(msg);
        return msg;
    }

    public static void Remove()
    {
        if (File.Exists(LinkPath)) File.Delete(LinkPath);
    }

    // Points the shortcut at exe, this process by default.
    public static bool Create(string? exe = null)
    {
        exe ??= Environment.ProcessPath;
        if (exe == null || Path.GetFileNameWithoutExtension(exe).Equals("dotnet", StringComparison.OrdinalIgnoreCase))
        {
            Log.Debug("Not running as RemotePad.exe, no Send to shortcut");
            return false;
        }
        try
        {
            if (Setup.Link(LinkPath, exe, "--send", "Send files to your phone with RemotePad")) Log.Info($"Send to shortcut written: {LinkPath}");
            return true;
        }
        catch (Exception ex)
        {
            Log.Warn($"Couldn't add RemotePad to Explorer's Send to menu: {ex.Message}");
            return false;
        }
    }
}
