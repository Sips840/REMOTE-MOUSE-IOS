namespace RemotePad;

// Desktop notifications through notify-send (the PIN, a phone connecting, files arriving), plus a tray icon with a
// menu where the desktop shows StatusNotifierItems (TrayBus.cs). The main thread waits here until something asks
// RemotePad to quit (Ctrl+C, SIGTERM, ::quit on the pipe, Quit in the menu).
static partial class Tray
{
    static readonly object gate = new();
    static readonly ManualResetEventSlim quit = new();
    static Server? server;
    static Task? connecting;
    static bool everConnected;
    static DateTime? lostAt;
    static Session? pinFor;
    static string? pinNote, pinText;
    static bool? canReplace, canAsk;
    static DateTime forgetArmed;

    public static void Start(Server s)
    {
        server = s;
        Refresh();
        connecting = Task.Run(Connect);
    }

    public static void WaitForQuit()
    {
        quit.Wait();
        Disconnect();
    }

    public static void Quit() => quit.Set();

    public static string Where => Xdg.Gnome ? "the top bar" : "the system tray";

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
        Changed();
        // Replacing the PIN banner must happen even with notifications off, or it would stay on screen.
        if (replace != null) _ = Task.Run(() => Send("Phone connected", $"{s.Name} is connected to this laptop", "normal", replace));
        else if (show) Notify("Phone connected", $"{s.Name} is connected to this laptop");
    }

    public static void Left(Session s)
    {
        lock (gate)
        {
            if (pinFor == s) pinFor = null;
            if (server?.Active == null) lostAt ??= DateTime.UtcNow;
        }
        Changed();
    }

    // Critical, so it stays on screen until the phone pairs (which replaces it) or it's dismissed.
    public static void PinAsked(Session s, string pin)
    {
        lock (gate)
        {
            pinFor = s;
            pinText = $"{s.Name} wants to pair. Type {pin[..3]} {pin[3..]} on your phone.";
        }
        Changed();
        _ = Task.Run(ShowPin);
    }

    static void ShowPin()
    {
        Session? s;
        string? text, old;
        lock (gate) (s, text, old) = (pinFor, pinText, pinNote);
        if (s == null || text == null) return;
        var id = Send("Pairing request", text, "critical", old);
        lock (gate)
        {
            if (pinFor == s) pinNote = id;
        }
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

    // Waits a moment for the tray icon so the text can point at it.
    public static void Welcome(bool fresh)
    {
        if (!fresh) return;
        _ = Task.Run(async () =>
        {
            if (connecting != null) await Task.WhenAny(connecting, Task.Delay(3000));
            Send("RemotePad is installed", Shown
                ? $"It starts when you log in. Its icon is in {Where}, click it for the menu. Open RemotePad on your phone to connect."
                : "It runs in the background and starts when you log in. Open RemotePad on your phone to connect.", "normal", null);
        });
    }

    static string Status(string? phone) => phone != null ? $"Connected: {phone}" : "Waiting for your phone";

    static string Address()
    {
        var port = Config.Current.Port;
        var ips = Program.Addresses().Select(a => $"{a.Ip}:{port}").Take(3).ToList();
        return ips.Count == 0 ? "No network connection" : $"This laptop: {string.Join(", ", ips)}";
    }

    // The menu as it should look now; TrayBus serves it and tells the desktop when it changes.
    static List<Item> Build()
    {
        bool pin;
        lock (gate) pin = pinFor != null;
        return new()
        {
            new(13, "Open RemotePad"),
            new(1, Status(server?.Active?.Name), Enabled: false),
            new(2, Address(), Enabled: false),
            new(3, "Show pairing PIN", Enabled: pin),
            new(4, "Open received files"),
            new(5, "Open screenshots"),
            new(6, "Open log"),
            new(7, "", Separator: true),
            new(8, "Start at login", Check: Setup.StartsAtLogin ? 1 : 0),
            new(9, "Forget paired phones..."),
            new(10, "", Separator: true),
            new(11, "About RemotePad"),
            new(12, "Quit"),
        };
    }

    // Runs on the thread pool, not on the D-Bus thread that got the click.
    static void Clicked(int id)
    {
        switch (id)
        {
            case 13:
                Panel.Open();
                break;
            case 3:
                ShowPin();
                break;
            case 4:
                Open(Files.Received);
                break;
            case 5:
                Directory.CreateDirectory(Shots.Dir);
                Open(Shots.Dir);
                break;
            case 6:
                Log.Info("Log opened from the tray menu"); // makes sure today's file exists
                Open(Log.Today);
                break;
            case 8:
                ToggleStartup();
                break;
            case 9:
                AskForget();
                break;
            case 11:
                Send($"RemotePad {Setup.Version}", About(), "normal", null);
                break;
            case 12:
                Log.Say("Quit from the tray menu");
                Quit();
                break;
        }
    }

    // Left click where the desktop sends one (most open the menu instead).
    static void Activated() => Panel.Open();

    static string About()
    {
        var port = Config.Current.Port;
        var addrs = Program.Addresses();
        var lines = new List<string> { Status(server?.Active?.Name) };
        lines.Add(addrs.Count == 0 ? "No network connection" : "Address for the phone: " + string.Join(", ", addrs.Select(a => $"{a.Ip}:{port} ({a.Nic})")));
        lines.Add($"Ports: TCP {port} control, TCP {port + 1} files, UDP 5353 discovery");
        lines.Add($"Paired phones: {Config.Current.Devices.Count}");
        lines.Add($"Settings: {Config.Dir}");
        lines.Add($"Logs: {Log.Dir}");
        return string.Join("\n", lines);
    }

    static void Open(string path)
    {
        if (!Tool.Start("xdg-open", path) && !Tool.Start("gio", "open", path))
            Note($"Nothing to open {path} with (needs xdg-open from xdg-utils)");
    }

    static void ToggleStartup()
    {
        var exe = Setup.IsInstalledCopy || !File.Exists(Setup.Exe) ? Setup.Self : Setup.Exe;
        try
        {
            Setup.SetStartup(!Setup.StartsAtLogin, exe);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            Log.Warn($"Start at login: {ex.Message}");
            Note($"Couldn't change Start at login: {ex.Message}");
        }
        Changed();
    }

    // Confirmed with a button on the notification where notify-send has --action. Older ones can't show buttons,
    // so there the menu item has to be clicked twice.
    static void AskForget()
    {
        var n = Config.Current.Devices.Count;
        if (n == 0)
        {
            Note("No phones are paired");
            return;
        }
        canAsk ??= Tool.Run("notify-send", "--help") is { Ok: true } r && r.Out.Contains("--action");
        if (canAsk == true)
        {
            var args = new List<string> { "-a", "RemotePad", "-u", "critical", "-A", "forget=Forget", "-w" };
            if (File.Exists(Setup.IconFile)) args.AddRange(new[] { "-i", Setup.IconFile });
            args.AddRange(new[] { "--", "Forget paired phones?", $"Every paired phone ({n}) has to pair again with a PIN. The one connected now is disconnected." });
            if (Tool.Run("notify-send", args, null, 120_000) is { Ok: true } answer && answer.Out.Trim() == "forget") Forget();
            return;
        }
        bool armed;
        lock (gate)
        {
            armed = DateTime.UtcNow - forgetArmed < TimeSpan.FromSeconds(20);
            forgetArmed = armed ? default : DateTime.UtcNow;
        }
        if (armed) Forget();
        else _ = Task.Run(() => Send("Forget paired phones?", $"Every paired phone ({n}) has to pair again with a PIN. To go ahead, click Forget paired phones again.", "normal", null));
    }

    static void Forget()
    {
        var n = Config.ForgetAll();
        Log.Say($"Forgot {n} paired device(s); every phone has to pair again");
        server?.Active?.Kick("This laptop forgot its paired phones, pair again");
        _ = Task.Run(() => Send("RemotePad", $"Forgot {n} paired phone(s). Phones pair again with a PIN.", "normal", null));
        Changed();
    }

    // Off switch in the panel's settings; the pairing PIN always shows (PinAsked doesn't come through here).
    static void Notify(string title, string body, string urgency = "normal", string? replace = null)
    {
        if (!Config.Current.Notify) return;
        _ = Task.Run(() => Send(title, body, urgency, replace));
    }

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
