using System.Net;
using System.Net.Sockets;

namespace RemotePad;

class Server
{
    readonly int port;
    readonly object gate = new();
    TcpListener? listener;
    Session? active;

    public volatile bool AnyClient;

    public Server(int port) => this.port = port;

    public Session? Active
    {
        get
        {
            lock (gate) return active;
        }
    }

    public void Start() => listener = Listen(port);

    // Shared with the data server.
    public static TcpListener Listen(int port)
    {
        try
        {
            // Dual mode so phones that resolve the mDNS name to an IPv6 address get in too.
            var l = new TcpListener(IPAddress.IPv6Any, port);
            l.Server.DualMode = true;
            l.Start();
            return l;
        }
        catch (SocketException ex) when (ex.SocketErrorCode != SocketError.AddressAlreadyInUse)
        {
            Log.Debug($"IPv6 listen on {port} failed ({ex.Message}), using IPv4 only");
            var l = new TcpListener(IPAddress.Any, port);
            l.Start();
            return l;
        }
    }

    public async Task Run(CancellationToken ct)
    {
        if (listener == null) throw new InvalidOperationException("Start() first");
        while (!ct.IsCancellationRequested)
        {
            TcpClient client;
            try
            {
                client = await listener.AcceptTcpClientAsync(ct);
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch (SocketException ex)
            {
                Log.Warn($"Accept failed: {ex.Message}");
                continue;
            }
            AnyClient = true;
            _ = new Session(client, this).Run();
        }
    }

    // A session just paired; it becomes the one active client and the previous one is sent away.
    public void Promote(Session s)
    {
        Session? old;
        lock (gate)
        {
            old = active;
            active = s;
        }
        if (old != null && old != s)
        {
            Log.Say($"{s.Name} takes over from {old.Name}");
            old.Kick($"{s.Name} connected to this laptop");
        }
    }

    public void Gone(Session s)
    {
        lock (gate)
        {
            if (active == s) active = null;
        }
    }

    // A device was removed in the control panel: if it's the one connected, it goes too.
    public bool Drop(Device d, string msg)
    {
        Session? s;
        lock (gate) s = active;
        if (s?.Device != d) return false;
        s.Kick(msg);
        return true;
    }

    public void Stop()
    {
        listener?.Stop();
        Session? s;
        lock (gate) s = active;
        s?.Kick("The agent on the laptop is shutting down");
    }
}
