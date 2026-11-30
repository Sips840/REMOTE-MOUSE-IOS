using System.Net.Sockets;
using Makaretu.Dns;

namespace RemotePad;

static class Discovery
{
    static MulticastService? mdns;
    static ServiceDiscovery? sd;

    public static void Start(int port)
    {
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
        }
        catch (Exception ex) when (ex is SocketException or InvalidOperationException or IOException)
        {
            Log.Warn($"mDNS advertising failed ({ex.Message}); the phone won't find this laptop by itself, use the manual IP");
            Stop();
        }
    }

    public static void Stop()
    {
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
