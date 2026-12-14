namespace RemotePad;

// systemd's systemctl and loginctl. Every action waits on our own timer (shutdown has none to share here), so
// abort just cancels it.
static class Power
{
    static readonly object gate = new();
    static CancellationTokenSource? pending;

    // Returns the ok message. Everything here is a fixed command; the client only picks which one.
    public static string Run(string action, int delay)
    {
        delay = Math.Clamp(delay, 0, 600);
        switch (action)
        {
            case "shutdown":
            case "restart":
            case "sleep":
            case "hibernate":
            case "logoff":
            case "lock":
                Check(action);
                // The extra 300 ms lets the ok reply go out first.
                Schedule(action, delay * 1000 + 300);
                Log.Say($"Power: {action}{(delay > 0 ? $" in {delay}s" : "")}");
                return delay == 0 ? $"{Cap(action)} now" : $"{Cap(action)} in {delay}s";

            case "abort":
                lock (gate)
                {
                    if (pending == null) throw new UserError("Nothing is scheduled");
                    pending.Cancel();
                    pending = null;
                }
                Log.Say("Power: aborted");
                return "Cancelled";

            default:
                throw new UserError($"Unknown power action '{action}'");
        }
    }

    static string Cap(string s) => char.ToUpperInvariant(s[0]) + s[1..];

    // Says no up front rather than failing quietly once the delay is over.
    static void Check(string action)
    {
        if (action is "lock" or "logoff")
        {
            if (!Tool.Has("loginctl") && !Tool.Has("xdg-screensaver") && !Tool.Has("gnome-session-quit") && Kde() == null)
                throw new UserError($"Can't {(action == "lock" ? "lock" : "sign out")} here: no loginctl (systemd)");
            return;
        }
        if (!Tool.Has("systemctl")) throw new UserError("Power actions need systemd (systemctl)");
        if (action == "hibernate"
            && Tool.Run("gdbus", "call", "--system", "--dest", "org.freedesktop.login1", "--object-path", "/org/freedesktop/login1",
                "--method", "org.freedesktop.login1.Manager.CanHibernate") is { Ok: true } r && !r.Out.Contains("'yes'"))
            throw new UserError("Hibernate isn't available on this laptop (it needs swap at least as big as the RAM, and has to be enabled)");
    }

    static void Schedule(string action, int ms)
    {
        var cts = new CancellationTokenSource();
        lock (gate)
        {
            pending?.Cancel();
            pending = cts;
        }
        _ = Task.Run(async () =>
        {
            try
            {
                await Task.Delay(ms, cts.Token);
            }
            catch (TaskCanceledException)
            {
                return;
            }
            lock (gate)
            {
                if (pending == cts) pending = null;
            }
            if (!Now(action)) Log.Error($"Power: {action} failed");
        });
    }

    static string? Kde() => Tool.First("qdbus", "qdbus6", "qdbus-qt5");

    static bool Ok(Result? r)
    {
        if (r is { Ok: false }) Log.Warn($"Power: {r.Err}");
        return r is { Ok: true };
    }

    static bool Now(string action)
    {
        switch (action)
        {
            case "shutdown": return Ok(Tool.Run("systemctl", "poweroff"));
            case "restart": return Ok(Tool.Run("systemctl", "reboot"));
            case "sleep": return Ok(Tool.Run("systemctl", "suspend"));
            case "hibernate": return Ok(Tool.Run("systemctl", "hibernate"));
            case "lock":
                return Ok(Tool.Run("loginctl", "lock-session")) || Ok(Tool.Run("xdg-screensaver", "lock"));
            case "logoff":
                // Ask the desktop first so apps get to save; killing the session is the last resort.
                if (Ok(Tool.Run("gnome-session-quit", "--logout", "--no-prompt"))) return true;
                if (Kde() is string q && Ok(Tool.Run(q, "org.kde.ksmserver", "/KSMServer", "logout", "0", "0", "0"))) return true;
                if (Ok(Tool.Run("xfce4-session-logout", "--logout"))) return true;
                var id = Environment.GetEnvironmentVariable("XDG_SESSION_ID");
                return !string.IsNullOrEmpty(id) && Ok(Tool.Run("loginctl", "terminate-session", id));
            default:
                return false;
        }
    }
}
