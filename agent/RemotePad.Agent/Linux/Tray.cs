namespace RemotePad;

// No tray on Linux: desktop notifications through notify-send stand in for the balloons, and the main thread waits
// here until something asks RemotePad to quit (Ctrl+C, SIGTERM, ::quit on the pipe).
static class Tray
{
    static readonly object gate = new();
    static readonly ManualResetEventSlim quit = new();
    static Server? server;
    static bool everConnected;
    static DateTime? lostAt;
    static Session? pinFor;
    static string? pinNote;
    static bool? canReplace;

    public static void Start(Server s) => server = s;

    public static void WaitForQuit() => quit.Wait();

    public static void Quit() => quit.Set();

    public static void Paired(Session s)
    {
        string? replace;
        bool show;
        lock (gate)
        {
            replace = pinFor == s ? pinNote : null;
            if (pinFor == s) pinFor = null;
            // Not on every quick reconnect: the first time this run, or after the phone was gone for a while.
            show = !everConnected || (lostAt is DateTime at && DateTime.UtcNow - at > TimeSpan.FromMinutes(1));
            everConnected = true;
            lostAt = null;
        }
        if (show || replace != null) Notify("Phone connected", $"{s.Name} is connected to this laptop", replace: replace);
    }

    public static void Left(Session s)
    {
        lock (gate)
        {
            if (pinFor == s) pinFor = null;
            if (server?.Active == null) lostAt ??= DateTime.UtcNow;
        }
    }

    // Critical, so it stays on screen until the phone pairs (which replaces it) or it's dismissed.
    public static void PinAsked(Session s, string pin)
    {
        lock (gate) pinFor = s;
        _ = Task.Run(() =>
        {
            var id = Send("Pairing request", $"{s.Name} wants to pair. Type {pin[..3]} {pin[3..]} on your phone.", "critical", null);
            lock (gate)
            {
                if (pinFor == s) pinNote = id;
            }
        });
    }

    public static void Note(string text) => Notify("RemotePad", text);

    public static void Received(string name, string from) => Notify("File received", $"{name} from {from}, saved in {Files.Received}");

    public static void NoPhoneYet(bool fresh)
    {
        var p = Config.Current.Port;
        Log.Say("No phone has connected yet. If the app can't find or reach this laptop, a firewall is the usual cause:");
        Log.Say($"allow TCP {p} and {p + 1} and UDP 5353 (remotepad --install does that for ufw and firewalld).");
        if (fresh) Notify("No phone yet?", $"If the RemotePad app can't find this laptop, let TCP {p}-{p + 1} and UDP 5353 through the firewall.");
    }

    public static void Welcome(bool fresh)
    {
        if (fresh) Notify("RemotePad is installed", "It runs in the background and starts when you log in. Open RemotePad on your phone to connect.");
    }

    static void Notify(string title, string body, string urgency = "normal", string? replace = null) =>
        _ = Task.Run(() => Send(title, body, urgency, replace));

    // Returns the notification id when notify-send can print one (libnotify 0.7.10+), so it can be replaced later.
    public static string? Send(string title, string body, string urgency, string? replace)
    {
        if (!Tool.Has("notify-send")) return null;
        var args = new List<string> { "-a", "RemotePad", "-u", urgency };
        if (File.Exists(Setup.IconFile)) args.AddRange(new[] { "-i", Setup.IconFile });
        if (canReplace != false)
        {
            args.Add("-p");
            if (replace != null) args.AddRange(new[] { "-r", replace });
        }
        // -- so a phone named "-x" can't look like an option.
        args.AddRange(new[] { "--", title, body });
        var r = Tool.Run("notify-send", args, null);
        if (r is { Ok: true })
        {
            canReplace ??= true;
            return canReplace == true ? r.Out.Trim() : null;
        }
        if (canReplace == null && r != null)
        {
            canReplace = false; // an older notify-send without -p / -r; try once more without them
            return Send(title, body, urgency, null);
        }
        Log.Debug($"notify-send failed: {r?.Err}");
        return null;
    }
}
