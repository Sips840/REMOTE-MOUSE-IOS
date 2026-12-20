using System.Runtime.InteropServices;

[assembly: System.Runtime.Versioning.SupportedOSPlatform("linux")]

namespace RemotePad;

static partial class Program
{
    static int Main(string[] args)
    {
        // A file manager's Send to: hand the files to the running agent and leave. No logging, listening or lock here.
        if (args.Length > 0 && args[0] == "--send")
        {
            var problem = SendTo.Client(args[1..]).GetAwaiter().GetResult();
            if (problem == null) return 0;
            Console.Error.WriteLine(problem);
            Tray.Send("RemotePad", problem, "normal", null); // there's usually no terminal to read it in
            return 1;
        }

        bool panel = false, forget = false, portable = false, background = false, fresh = false, install = false, uninstall = false, status = false, helpers = false;
        int? port = null;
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
                case "--panel":
                    panel = true;
                    break;
                case "--background":
                case "--tray-quiet":
                    background = true;
                    break;
                case "--installed": // set by the installer for the first start of the installed copy
                    fresh = true;
                    break;
                case "--install":
                    install = true;
                    break;
                case "--with-helpers":
                    helpers = true;
                    break;
                case "--uninstall":
                    uninstall = true;
                    break;
                case "--status":
                    status = true;
                    break;
                case "--help":
                case "-h":
                    Console.WriteLine(Usage(null));
                    return 0;
                default:
                    Console.Error.WriteLine(Usage($"Don't understand '{args[i]}'"));
                    return 1;
            }
        }

        Log.Init();
        Config.Load();
        if (port is int newPort && newPort != Config.Current.Port)
        {
            Config.Current.Port = newPort;
            Config.Save();
        }

        if (status) return Setup.Status();
        if (uninstall) return Setup.Uninstall();
        if (install) return Setup.Install(args, helpers);
        if (startup != null || sendTo != null)
        {
            if (startup != null) Console.WriteLine(Setup.SetStartup(startup == "on", Setup.IsInstalledCopy || !File.Exists(Setup.Exe) ? Setup.Self : Setup.Exe));
            if (sendTo != null) Console.WriteLine(SendTo.Set(sendTo == "on"));
            return 0;
        }

        if (panel && Panel.OpenRunning()) return 0;

        if (!portable && !background && !Setup.IsInstalledCopy && Setup.CanInstall && Setup.Interactive && !Setup.Offer(args)) return 0;

        if (!Setup.Lock())
        {
            // Started again from the app menu or a terminal: open the running one's panel, else it says so.
            if (!background && Panel.OpenRunning()) return 0;
            string? answer = null;
            try
            {
                answer = SendTo.Ask(new[] { "::show" }).GetAwaiter().GetResult();
            }
            catch (Exception ex) when (ex is IOException or OperationCanceledException or UnauthorizedAccessException)
            {
                Log.Debug($"::show failed: {ex.Message}");
            }
            if (!background) Console.WriteLine($"RemotePad is already running{(answer == null ? "" : " in the background")}. remotepad --status shows its address.");
            return 0;
        }

        if (forget)
        {
            var n = Config.ForgetAll();
            Log.Say($"Forgot {n} paired device(s); every phone has to pair again");
        }

        Log.Echo = Setup.Interactive && !background;
        Banner();
        if (Listen() is string failed)
        {
            if (!Log.Echo) Tray.Send("RemotePad", failed, "normal", null);
            return 1;
        }
        Tray.Start(server!);

        // Ctrl+C and SIGTERM (logout, systemctl, kill) shut down cleanly. A terminal closing (SIGHUP) only ends
        // RemotePad when it's running in that terminal.
        using var term = PosixSignalRegistration.Create(PosixSignal.SIGTERM, Stop);
        using var intr = PosixSignalRegistration.Create(PosixSignal.SIGINT, Stop);
        using var hup = PosixSignalRegistration.Create(PosixSignal.SIGHUP, ctx =>
        {
            if (Log.Echo) Stop(ctx);
            else ctx.Cancel = true;
        });

        Background(fresh);
        Tray.Welcome(fresh);
        if (panel) Panel.Open();
        if (Log.Echo) Console.WriteLine("RemotePad is running. Open RemotePad on your phone to connect; Ctrl+C stops it.");

        Tray.WaitForQuit();
        Shutdown();
        return 0;
    }

    static void Stop(PosixSignalContext ctx)
    {
        ctx.Cancel = true;
        Tray.Quit();
    }

    static void Banner()
    {
        var session = Xdg.Wayland ? "Wayland" : Xdg.X11 ? "X11" : "no display";
        Log.Info($"RemotePad {Setup.Version} (protocol v2.2) on {Environment.MachineName}, {SysInfo.OsName}, user {Environment.UserName}, {session} {string.Join(':', Xdg.Desktops)}");
        Log.Info($"Program {Setup.Self}, settings {Config.Dir}, {Config.Current.Devices.Count} paired device(s)");
        if (!Setup.InputAllowed) Log.Say("Mouse and keyboard control needs a one time setup: run remotepad --install");
    }

    static string Usage(string? problem) => $"""
        {(problem == null ? "" : problem + "\n\n")}remotepad [--port <n>] [--forget-all] [--portable] [--background]
        remotepad --install [--with-helpers] | --uninstall | --status
        remotepad --startup on|off | --sendto on|off
        remotepad --send <file> [<file> ...]

        --install  install for this user: ~/.local/lib/remotepad, the remotepad command, app menu, start at login,
                   Send to entries, and once (with your password) the mouse / keyboard permission and firewall,
                   plus the missing helper packages if you say yes
        --with-helpers  with --install and no terminal to ask in: install the missing helper packages too
        --uninstall  remove all of that again
        --status  is it running, its address and the paired phones
        --port <n>  listen on another port (saved), default 50505; file transfer uses the next port up
        --forget-all  forget every paired phone, then run
        --panel  open the RemotePad control panel window (starts RemotePad first if needed)
        --portable  run from where it is, no install offer
        --background  no terminal output (used at login and by the app menu)
        --startup on|off  start (or stop starting) RemotePad when you log in, then exit
        --sendto on|off  add or remove Send to RemotePad in the file managers, then exit
        --send <files>  offer files to the connected phone through the running RemotePad
        """;
}
