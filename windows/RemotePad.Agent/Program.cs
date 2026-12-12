using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Principal;

namespace RemotePad;

static class Program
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

        bool forget = false, portable = false, quiet = false, fresh = false;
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
                case "--tray-quiet":
                    quiet = true;
                    break;
                case "--installed": // set by the installer for the first start of the installed copy
                    fresh = true;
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

        if (!portable && !Setup.IsInstalledCopy && Setup.CanInstall && !Setup.Offer(args)) return 0;

        using var single = new Mutex(true, Setup.MutexName, out var first);
        if (!first)
        {
            // Started again from the Start menu or a double click: the running one says so and this one leaves.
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
        var server = new Server(Config.Current.Port);
        try
        {
            server.Start();
        }
        catch (SocketException ex)
        {
            var msg = ex.SocketErrorCode == SocketError.AddressAlreadyInUse
                ? $"Port {Config.Current.Port} is already in use. Is an older RemotePad still running? Close it, or pick another port with --port <n>."
                : $"Can't listen on port {Config.Current.Port}: {ex.Message}";
            Log.Error(msg);
            MessageBox.Show(msg, "RemotePad", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }

        var data = new DataServer(Config.Current.Port + 1);
        var files = data.Start();
        LogAddresses(Config.Current.Port, files);

        // Anything that goes wrong in a menu click is logged instead of ending the agent.
        Application.ThreadException += (_, e) => Log.Error($"Tray: {e.Exception}");
        var tray = new Tray(server, files);

        // Everything else runs on the thread pool. Started from here, their awaits would come back to the UI thread.
        using var stop = new CancellationTokenSource();
        var discovery = Task.Run(() => Discovery.Start(Config.Current.Port));
        // A portable run doesn't take the Send to shortcut away from the installed copy.
        if (Config.Current.SendTo && (Setup.IsInstalledCopy || !File.Exists(Setup.Exe))) _ = Task.Run(() => SendTo.Create());
        _ = Task.Run(async () =>
        {
            try
            {
                await Apps.Get();
            }
            catch (UserError ex)
            {
                Log.Warn(ex.Message);
            }
        });
        var serving = Task.Run(() => server.Run(stop.Token));
        _ = Task.Run(() => data.Run(stop.Token));
        _ = Task.Run(() => SendTo.Serve(server, stop.Token));
        _ = Task.Run(() => Alerts.Start(server, stop.Token));
        _ = Task.Run(async () =>
        {
            await Task.Delay(TimeSpan.FromSeconds(60), stop.Token).ContinueWith(_ => { });
            if (server.AnyClient || stop.IsCancellationRequested) return;
            Log.Say("No phone has connected yet. If the app can't find or reach this PC, Windows Firewall is the usual cause:");
            Log.Say($"use Allow through firewall in the tray menu, or allow TCP {Config.Current.Port} and {Config.Current.Port + 1} and UDP 5353.");
            if (fresh) Tray.FirewallHint();
        });

        if (!quiet) tray.Welcome(fresh);
        Application.Run(tray);

        Log.Say("Shutting down");
        stop.Cancel();
        server.Stop();
        data.Stop();
        Alerts.Stop();
        discovery.Wait(TimeSpan.FromSeconds(2));
        Discovery.Stop();
        serving.Wait(TimeSpan.FromSeconds(2));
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

    public static List<(string Ip, string Nic)> Addresses()
    {
        var list = new List<(string, string)>();
        foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (ni.OperationalStatus != OperationalStatus.Up
                || ni.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel) continue;
            foreach (var addr in ni.GetIPProperties().UnicastAddresses)
            {
                var ip = addr.Address;
                if (ip.AddressFamily != AddressFamily.InterNetwork || ip.ToString().StartsWith("169.254.")) continue;
                list.Add((ip.ToString(), ni.Name));
            }
        }
        return list;
    }

    static void LogAddresses(int port, bool files)
    {
        Log.Say($"Listening on port {port}{(files ? $" (file transfer on {port + 1})" : "")}. Manual IP for the phone:");
        var addrs = Addresses();
        foreach (var (ip, nic) in addrs) Log.Say($"    {ip}:{port}   ({nic})");
        if (addrs.Count == 0) Log.Say("    (no network connection right now)");
    }

    static bool IsAdmin()
    {
        using var id = WindowsIdentity.GetCurrent();
        return new WindowsPrincipal(id).IsInRole(WindowsBuiltInRole.Administrator);
    }

    static string Usage(string problem) => $"""
        {problem}

        RemotePad [--port <n>] [--forget-all] [--portable] [--tray-quiet]
        RemotePad --startup on|off | --sendto on|off
        RemotePad --send <file> [<file> ...]

        --port <n>  listen on another port (saved), default 50505; file transfer uses the next port up
        --forget-all  forget every paired phone, then run
        --portable  run from where it is, no install offer
        --tray-quiet  start without the welcome notification (used at login)
        --startup on|off  start (or stop starting) RemotePad when you log in, then exit
        --sendto on|off  add or remove RemotePad in Explorer's Send to menu, then exit
        --send <files>  offer files to the connected phone through the running RemotePad
        """;
}
