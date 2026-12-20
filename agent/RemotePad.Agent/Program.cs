using System.Net.NetworkInformation;
using System.Net.Sockets;

namespace RemotePad;

// Startup and shutdown both platforms share. Main is in Windows/Program.cs and Linux/Program.cs.
static partial class Program
{
    static Server? server;
    static DataServer? data;
    static bool files;
    static Task? discovery, serving;
    static readonly CancellationTokenSource stop = new();

    public static bool FileTransfer => files;

    // Opens the control and data ports. Null when it worked, otherwise what to tell the user.
    static string? Listen()
    {
        server = new Server(Config.Current.Port);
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
            return msg;
        }
        data = new DataServer(Config.Current.Port + 1);
        files = data.Start();
        LogAddresses(Config.Current.Port, files);
        return null;
    }

    // Everything else runs on the thread pool. Started from the Windows UI thread, their awaits would come back to it.
    static void Background(bool fresh)
    {
        var s = server!;
        discovery = Task.Run(() => Discovery.Start(Config.Current.Port));
        // A portable run doesn't take the Send to entries away from the installed copy.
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
        // The local control panel; Panel.Open() shows it.
        Panel.Start(s);
        _ = Task.Run(() => Panel.Run(stop.Token));
        serving = Task.Run(() => s.Run(stop.Token));
        _ = Task.Run(() => data!.Run(stop.Token));
        _ = Task.Run(() => SendTo.Serve(s, stop.Token));
        _ = Task.Run(() => Alerts.Start(s, stop.Token));
        _ = Task.Run(async () =>
        {
            await Task.Delay(TimeSpan.FromSeconds(60), stop.Token).ContinueWith(_ => { });
            if (s.AnyClient || stop.IsCancellationRequested) return;
            Tray.NoPhoneYet(fresh);
        });
    }

    static void Shutdown()
    {
        Log.Say("Shutting down");
        stop.Cancel();
        server?.Stop();
        data?.Stop();
        Alerts.Stop();
        Panel.Stop();
        discovery?.Wait(TimeSpan.FromSeconds(2));
        Discovery.Stop();
        serving?.Wait(TimeSpan.FromSeconds(2));
    }

    public static List<(string Ip, string Nic)> Addresses()
    {
        var list = new List<(string, string)>();
        foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (ni.OperationalStatus != OperationalStatus.Up
                || ni.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel) continue;
            // Linux container and VM bridges; no phone is on those.
            if (ni.Name.StartsWith("docker") || ni.Name.StartsWith("veth") || ni.Name.StartsWith("br-") || ni.Name.StartsWith("virbr")) continue;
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
}
