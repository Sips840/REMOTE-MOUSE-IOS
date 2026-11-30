using System.Diagnostics;
using System.Runtime.InteropServices;

namespace RemotePad;

static class Power
{
    [DllImport("powrprof.dll", SetLastError = true)] static extern bool SetSuspendState(bool hibernate, bool force, bool wakeupEventsDisabled);
    [DllImport("user32.dll", SetLastError = true)] static extern bool ExitWindowsEx(uint flags, uint reason);
    [DllImport("user32.dll", SetLastError = true)] static extern bool LockWorkStation();
    [DllImport("powrprof.dll")] static extern bool IsPwrHibernateAllowed();

    const uint EWX_LOGOFF = 0;
    // SHTDN_REASON_MAJOR_OTHER | SHTDN_REASON_FLAG_PLANNED
    const uint Reason = 0x80000000;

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
                ShutdownExe(action == "shutdown" ? "/s" : "/r", "/t", delay.ToString());
                Log.Say($"Power: {action} in {delay}s", ConsoleColor.Magenta);
                return delay == 0 ? $"{Cap(action)} now" : $"{Cap(action)} in {delay}s";

            case "sleep":
            case "hibernate":
            case "logoff":
            case "lock":
                if (action == "hibernate" && !IsPwrHibernateAllowed())
                    throw new UserError("Hibernate is turned off on this laptop (enable it with powercfg /hibernate on)");
                // These have no built in timer, so the agent waits itself. The extra 300 ms lets the ok reply go out first.
                Schedule(action, delay * 1000 + 300);
                Log.Say($"Power: {action}{(delay > 0 ? $" in {delay}s" : "")}", ConsoleColor.Magenta);
                return delay == 0 ? $"{Cap(action)} now" : $"{Cap(action)} in {delay}s";

            case "abort":
                var cancelled = false;
                lock (gate)
                {
                    if (pending != null)
                    {
                        pending.Cancel();
                        pending = null;
                        cancelled = true;
                    }
                }
                // shutdown /a fails with 1116 when nothing is scheduled, that's fine.
                cancelled |= ShutdownExe("/a") == 0;
                if (!cancelled) throw new UserError("Nothing is scheduled");
                Log.Say("Power: aborted", ConsoleColor.Magenta);
                return "Cancelled";

            default:
                throw new UserError($"Unknown power action '{action}'");
        }
    }

    static string Cap(string s) => char.ToUpperInvariant(s[0]) + s[1..];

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
            if (!Now(action)) Log.Error($"Power: {action} failed (Win32 error {Marshal.GetLastWin32Error()})");
        });
    }

    static bool Now(string action) => action switch
    {
        "sleep" => SetSuspendState(false, false, false),
        "hibernate" => SetSuspendState(true, false, false),
        "logoff" => ExitWindowsEx(EWX_LOGOFF, Reason),
        "lock" => LockWorkStation(),
        _ => false,
    };

    static int ShutdownExe(params string[] args)
    {
        var psi = new ProcessStartInfo("shutdown.exe") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardError = true };
        foreach (var a in args) psi.ArgumentList.Add(a);
        using var p = Process.Start(psi) ?? throw new UserError("Couldn't start shutdown.exe");
        var err = p.StandardError.ReadToEnd().Trim();
        p.WaitForExit();
        if (p.ExitCode != 0 && args[0] != "/a")
        {
            // 1190 = a shutdown is already scheduled.
            throw new UserError(p.ExitCode == 1190 ? "A shutdown or restart is already scheduled" : $"shutdown.exe failed: {err}");
        }
        return p.ExitCode;
    }
}
