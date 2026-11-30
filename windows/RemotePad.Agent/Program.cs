using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using Microsoft.Win32;

namespace RemotePad;

static class Program
{
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);

    static async Task<int> Main(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;
        Console.Title = "RemotePad Agent";
        Log.Init();
        Config.Load();

        bool forget = false;
        int? port = null;
        string? startup = null;
        for (int i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--forget-all":
                    forget = true;
                    break;
                case "--port" when i + 1 < args.Length && int.TryParse(args[i + 1], out var p) && p is > 0 and < 65536:
                    port = p;
                    i++;
                    break;
                case "--startup" when i + 1 < args.Length && args[i + 1] is "on" or "off":
                    startup = args[++i];
                    break;
                default:
                    Usage($"Don't understand '{args[i]}'");
                    return 1;
            }
        }

        if (startup != null)
        {
            SetStartup(startup == "on");
            return 0;
        }
        if (forget)
        {
            var n = Config.ForgetAll();
            Log.Say($"Forgot {n} paired device(s); every phone has to pair again", ConsoleColor.Yellow);
        }
        if (port is int newPort && newPort != Config.Current.Port)
        {
            Config.Current.Port = newPort;
            Config.Save();
        }

        // Real pixel sizes for monitors and window icons instead of DPI virtualised ones.
        SetProcessDpiAwarenessContext(new IntPtr(-4));

        Banner();
        var server = new Server(Config.Current.Port);
        try
        {
            server.Start();
        }
        catch (SocketException ex)
        {
            Log.Error(ex.SocketErrorCode == SocketError.AddressAlreadyInUse
                ? $"Port {Config.Current.Port} is already in use. Is another agent running? Pick another with --port <n>."
                : $"Can't listen on port {Config.Current.Port}: {ex.Message}");
            return 1;
        }

        PrintAddresses(Config.Current.Port);
        Discovery.Start(Config.Current.Port);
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

        using var stop = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) =>
        {
            e.Cancel = true;
            stop.Cancel();
        };

        _ = Task.Run(async () =>
        {
            await Task.Delay(TimeSpan.FromSeconds(60), stop.Token).ContinueWith(_ => { });
            if (!server.AnyClient && !stop.IsCancellationRequested)
            {
                Log.Say("No phone has connected yet. If the app can't find or reach this laptop, Windows Firewall is", ConsoleColor.Yellow);
                Log.Say($"the usual cause: allow RemotePad.Agent on Private networks, or allow TCP {Config.Current.Port} and UDP 5353.", ConsoleColor.Yellow);
            }
        });

        await server.Run(stop.Token);
        Log.Say("Shutting down");
        server.Stop();
        Discovery.Stop();
        return 0;
    }

    static void Banner()
    {
        Log.Raw("");
        Log.Raw("  RemotePad agent  (protocol v2)", ConsoleColor.Cyan);
        Log.Raw($"  {Environment.MachineName}, {SysInfo.OsName}, user {Environment.UserName}");
        Log.Raw($"  Data: {Config.Dir}");
        Log.Raw("");
        if (!IsAdmin())
        {
            Log.Raw("  Note: not running as administrator. Windows won't let the phone control elevated windows", ConsoleColor.DarkGray);
            Log.Raw("  (Task Manager, installers, admin terminals). Run as admin if you need that.", ConsoleColor.DarkGray);
            Log.Raw("");
        }
        Log.Info($"Started, {Config.Current.Devices.Count} paired device(s)");
    }

    static void PrintAddresses(int port)
    {
        Log.Raw($"  Listening on port {port}. Manual IP for the phone:", ConsoleColor.Green);
        var any = false;
        foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (ni.OperationalStatus != OperationalStatus.Up
                || ni.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel) continue;
            foreach (var addr in ni.GetIPProperties().UnicastAddresses)
            {
                var ip = addr.Address;
                if (ip.AddressFamily != AddressFamily.InterNetwork || ip.ToString().StartsWith("169.254.")) continue;
                Log.Raw($"    {ip}:{port}   ({ni.Name})", ConsoleColor.Green);
                any = true;
            }
        }
        if (!any) Log.Raw("    (no network connection right now)", ConsoleColor.Yellow);
        Log.Raw("");
        Log.Raw("  Ctrl+C to quit.");
        Log.Raw("");
    }

    static bool IsAdmin()
    {
        using var id = WindowsIdentity.GetCurrent();
        return new WindowsPrincipal(id).IsInRole(WindowsBuiltInRole.Administrator);
    }

    static void SetStartup(bool on)
    {
        using var key = Registry.CurrentUser.CreateSubKey(RunKey);
        if (on)
        {
            var exe = Environment.ProcessPath ?? Path.Combine(AppContext.BaseDirectory, "RemotePad.Agent.exe");
            key.SetValue("RemotePad", $"\"{exe}\"");
            Log.Say($"RemotePad will start when you log in ({exe})", ConsoleColor.Green);
        }
        else
        {
            key.DeleteValue("RemotePad", throwOnMissingValue: false);
            Log.Say("RemotePad won't start at login anymore", ConsoleColor.Green);
        }
    }

    static void Usage(string problem)
    {
        Console.WriteLine(problem);
        Console.WriteLine();
        Console.WriteLine("Usage: RemotePad.Agent [--port <n>] [--forget-all] [--startup on|off]");
        Console.WriteLine("  --port <n>         listen on another port (saved to config.json), default 50505");
        Console.WriteLine("  --forget-all       forget every paired phone, then run");
        Console.WriteLine("  --startup on|off   start (or stop starting) the agent when you log in, then exit");
    }
}
