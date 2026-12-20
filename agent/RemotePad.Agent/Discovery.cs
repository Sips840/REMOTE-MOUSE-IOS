using System.Net.Sockets;
using Makaretu.Dns;

namespace RemotePad;

static class Discovery
{
    static MulticastService? mdns;
    static ServiceDiscovery? sd;
#if !WINDOWS
    static System.Diagnostics.Process? avahi;
#endif

    // How the phone finds this laptop, for the control panel.
    public static string State { get; private set; } = "starting";

    public static void Start(int port)
    {
#if !WINDOWS
        // Most Linux desktops run the Avahi daemon, which owns mDNS there; publishing through it beats a second
        // responder fighting over UDP 5353.
        if (Avahi(port)) return;
#endif
        try
        {
            mdns = new MulticastService();
            sd = new ServiceDiscovery(mdns);
            var profile = new ServiceProfile(Environment.MachineName, "_remotepad._tcp", (ushort)port);
            profile.AddProperty("v", "2");
            sd.Advertise(profile);
            mdns.Start();
            sd.Announce(profile);
            Log.Info($"Advertising {Environment.MachineName}._remotepad._tcp.local on port {port}");
            State = "mDNS";
        }
        catch (Exception ex) when (ex is SocketException or InvalidOperationException or IOException)
        {
            Log.Warn($"mDNS advertising failed ({ex.Message}); the phone won't find this laptop by itself, use the manual IP");
            Panel.Event("error", "Discovery failed: the phone won't find this laptop by itself, type its address in the app");
            Stop();
            State = "off";
        }
    }

#if !WINDOWS
    static bool Avahi(int port)
    {
        var p = Tool.Spawn("avahi-publish-service", Environment.MachineName, "_remotepad._tcp", port.ToString(), "v=2");
        if (p == null) return false;
        // It quits right away when the daemon isn't running.
        if (p.WaitForExit(1500))
        {
            Log.Info($"avahi-publish-service quit (exit code {p.ExitCode}), advertising without Avahi");
            p.Dispose();
            return false;
        }
        avahi = p;
        State = "Avahi";
        Log.Info($"Advertising {Environment.MachineName}._remotepad._tcp.local on port {port} through Avahi");
        return true;
    }
#endif

    public static void Stop()
    {
#if !WINDOWS
        if (avahi != null)
        {
            Tool.Kill(avahi);
            avahi.Dispose();
            avahi = null;
        }
#endif
        try
        {
            sd?.Unadvertise(); // goodbye packets so phones drop the entry right away
        }
        catch (Exception ex) when (ex is SocketException or InvalidOperationException)
        {
            Log.Debug($"mDNS goodbye failed: {ex.Message}");
        }
        sd?.Dispose();
        mdns?.Stop();
        sd = null;
        mdns = null;
    }
}
