using System.Diagnostics;
using System.Security.Principal;

namespace RemotePad;

static partial class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        // Real pixel sizes for monitors and window icons instead of DPI virtualised ones.
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        // Explorer's Send to: hand the files to the running agent and leave. No logging, listening or mutex here.
        if (args.Length > 0 && args[0] == "--send")
        {
            var problem = SendTo.Client(args[1..]).GetAwaiter().GetResult();
            if (problem == null) return 0;
            MessageBox.Show(problem, "RemotePad", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 1;
        }

        bool forget = false, portable = false, quiet = false, fresh = false, panel = false;
        int? port = null, after = null;
        string? startup = null, sendTo = null;
        for (int i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--forget-all":
                    forget = true;
                    break;
                case "--port" when i + 1 < args.Length && int.TryParse(args[i + 1], out var p) && p is > 0 and < 65535:
                    port = p;
                    i++;
                    break;
                case "--startup" when i + 1 < args.Length && args[i + 1] is "on" or "off":
                    startup = args[++i];
                    break;
                case "--sendto" when i + 1 < args.Length && args[i + 1] is "on" or "off":
                    sendTo = args[++i];
                    break;
                case "--portable":
                    portable = true;
                    break;
                case "--tray-quiet":
                    quiet = true;
                    break;
                case "--installed": // set by the installer for the first start of the installed copy
                    fresh = true;
                    break;
                case "--panel":
                    panel = true;
                    break;
                case "--after" when i + 1 < args.Length && int.TryParse(args[i + 1], out var pid): // a restart from the panel
                    after = pid;
                    i++;
                    break;
                default:
                    MessageBox.Show(Usage($"Don't understand '{args[i]}'"), "RemotePad", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return 1;
            }
        }

        Log.Init();
        Config.Load();

        if (startup != null || sendTo != null)
        {
            var done = new List<string>();
            if (startup != null) done.Add(Setup.SetStartup(startup == "on", Setup.Self));
            if (sendTo != null) done.Add(SendTo.Set(sendTo == "on"));
            MessageBox.Show(string.Join("\n", done), "RemotePad");
            return 0;
        }

        // The control panel of the one already running, if there is one.
        if (panel && Panel.OpenRunning()) return 0;
        if (after is int old) WaitFor(old);

        if (!portable && !Setup.IsInstalledCopy && Setup.CanInstall && !Setup.Offer(args)) return 0;

        using var single = new Mutex(true, Setup.MutexName, out var first);
        if (!first)
        {
            // Started again from the Start menu or a double click: open the running one's control panel. Not for the
            // login start (--tray-quiet), and when that fails the running one says it's there.
            if (!quiet && Panel.OpenRunning()) return 0;
            string? answer = null;
            try
            {
                answer = SendTo.Ask(new[] { "::show" }).GetAwaiter().GetResult();
            }
            catch (Exception ex) when (ex is IOException or OperationCanceledException or UnauthorizedAccessException)
            {
                Log.Debug($"::show failed: {ex.Message}");
            }
            if (answer == null) MessageBox.Show("RemotePad is already running in the tray.", "RemotePad");
            return 0;
        }

        if (forget)
        {
            var n = Config.ForgetAll();
            Log.Say($"Forgot {n} paired device(s); every phone has to pair again");
        }
        if (port is int newPort && newPort != Config.Current.Port)
        {
            Config.Current.Port = newPort;
            Config.Save();
        }

        Banner();
        if (Listen() is string failed)
        {
            MessageBox.Show(failed, "RemotePad", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }

        // Anything that goes wrong in a menu click is logged instead of ending the agent.
        Application.ThreadException += (_, e) => Log.Error($"Tray: {e.Exception}");
        var tray = new Tray(server!, files);
        Background(fresh);

        if (!quiet) tray.Welcome(fresh);
        if (panel) Panel.Open();
        Application.Run(tray);

        Shutdown();
        single.ReleaseMutex();
        Setup.AfterExit();
        return 0;
    }

    static void Banner()
    {
        Log.Info($"RemotePad {Setup.Version} (protocol v2.2) on {Environment.MachineName}, {SysInfo.OsName}, user {Environment.UserName}");
        Log.Info($"Program {Setup.Self}, data {Config.Dir}, {Config.Current.Devices.Count} paired device(s)");
        if (!IsAdmin())
            Log.Info("Not running as administrator: Windows won't let the phone control elevated windows (Task Manager, installers, admin terminals)");
    }

    // The RemotePad that restarted itself from the panel, so its mutex and ports are free before this one starts.
    static void WaitFor(int pid)
    {
        try
        {
            using var p = Process.GetProcessById(pid);
            p.WaitForExit(20_000);
        }
        catch (ArgumentException) { } // already gone
    }

    static bool IsAdmin()
    {
        using var id = WindowsIdentity.GetCurrent();
        return new WindowsPrincipal(id).IsInRole(WindowsBuiltInRole.Administrator);
    }

    static string Usage(string problem) => $"""
        {problem}

        RemotePad [--port <n>] [--forget-all] [--portable] [--tray-quiet] [--panel]
        RemotePad --startup on|off | --sendto on|off
        RemotePad --send <file> [<file> ...]

        --port <n>  listen on another port (saved), default 50505; file transfer uses the next port up
        --forget-all  forget every paired phone, then run
        --portable  run from where it is, no install offer
        --tray-quiet  start without the welcome notification (used at login)
        --panel  open the control panel (of the RemotePad already running, if there is one)
        --startup on|off  start (or stop starting) RemotePad when you log in, then exit
        --sendto on|off  add or remove RemotePad in Explorer's Send to menu, then exit
        --send <files>  offer files to the connected phone through the running RemotePad
        """;
}
