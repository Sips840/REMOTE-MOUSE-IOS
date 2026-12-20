using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace RemotePad;

// File bytes on their own port (control port + 1) so a big transfer never sits in front of mouse messages.
// One JSON header line, then raw bytes. See "File transfer (v2.1)" in PROTOCOL.md.
class DataServer
{
    const int MaxHeader = 8 * 1024;
    const int FileBuffer = 1024 * 1024;
    const long MaxClipImage = 50L * 1024 * 1024;
    static readonly TimeSpan idle = TimeSpan.FromSeconds(30);

    readonly int port;
    TcpListener? listener;

    public DataServer(int port) => this.port = port;

    public bool Start()
    {
        try
        {
            listener = Server.Listen(port);
            return true;
        }
        catch (SocketException ex)
        {
            Log.Warn($"File transfer is off: can't listen on port {port} ({ex.Message})");
            return false;
        }
    }

    public async Task Run(CancellationToken ct)
    {
        if (listener == null) return;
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
                Log.Warn($"Data accept failed: {ex.Message}");
                continue;
            }
            _ = Task.Run(() => Handle(client));
        }
    }

    public void Stop() => listener?.Stop();

    async Task Handle(TcpClient client)
    {
        using var _ = client;
        using var timer = new CancellationTokenSource();
        client.NoDelay = true;
        var stream = client.GetStream();
        var peer = client.Client.RemoteEndPoint is IPEndPoint ep
            ? (ep.Address.IsIPv4MappedToIPv6 ? ep.Address.MapToIPv4() : ep.Address).ToString()
            : "unknown";
        var streaming = false; // once get bytes are flowing an err line would look like file data, so just close
        try
        {
            var msg = ParseHeader(await ReadHeader(stream, timer));
            var device = Session.OptStr(msg, "token") is string token ? Config.FindByToken(token) : null;
            if (device == null)
            {
                Log.Warn($"File transfer from {peer} refused: not paired");
                Panel.Event("error", $"File transfer from {peer} refused: not paired");
                await TrySend(stream, timer, "not paired");
                return;
            }
            switch (Session.OptStr(msg, "t"))
            {
                case "put":
                    await Put(msg, stream, timer, device.Name);
                    break;
                case "get":
                    await Get(msg, stream, timer, device.Name, () => streaming = true);
                    break;
                default:
                    throw new UserError("Data header must be put or get");
            }
        }
        catch (UserError ex)
        {
            Log.Warn($"File transfer with {peer}: {ex.Message}");
            Panel.Event("error", $"File transfer: {ex.Message}");
            await TrySend(stream, timer, ex.Message);
        }
        catch (OperationCanceledException)
        {
            Log.Warn($"File transfer with {peer} went quiet for 30 s, closing it");
        }
        catch (Exception ex) when (ex is IOException or SocketException or ObjectDisposedException or UnauthorizedAccessException)
        {
            // Mostly the phone going away mid transfer; disk errors land here too and are worth telling.
            Log.Warn($"File transfer with {peer} failed: {ex.Message}");
            Panel.Event("error", $"File transfer failed: {ex.Message}");
            if (!streaming) await TrySend(stream, timer, $"Transfer failed on the laptop: {ex.Message}");
        }
        catch (Exception ex)
        {
            Log.Error($"File transfer with {peer} failed: {ex}");
            Panel.Event("error", $"File transfer failed: {ex.Message}");
            if (!streaming) await TrySend(stream, timer, $"Something went wrong on the laptop: {ex.Message}");
        }
    }

    // Byte by byte so nothing after the newline (the upload itself) gets read into a buffer.
    static async Task<string> ReadHeader(NetworkStream stream, CancellationTokenSource timer)
    {
        var buf = new byte[MaxHeader];
        var len = 0;
        timer.CancelAfter(idle);
        while (true)
        {
            if (await stream.ReadAsync(buf.AsMemory(len, 1), timer.Token) == 0) throw new IOException("closed before sending a header");
            if (buf[len] == (byte)'\n') return Encoding.UTF8.GetString(buf, 0, len).TrimEnd('\r');
            if (++len == MaxHeader) throw new UserError("Header line is over 8 KB");
        }
    }

    static JsonObject ParseHeader(string text)
    {
        try
        {
            if (JsonNode.Parse(text) is JsonObject o) return o;
        }
        catch (JsonException) { } // same answer as a non-object
        throw new UserError("Bad header, expected a JSON object");
    }

    static async Task Put(JsonObject msg, NetworkStream stream, CancellationTokenSource timer, string from)
    {
        var size = msg["size"] is JsonValue sv && sv.TryGetValue<long>(out var n) && n >= 0
            ? n : throw new UserError("'size' is missing or not a whole number");
        if (IsClip(msg))
        {
            await PutClip(msg, stream, timer, from, size);
            return;
        }
        var dir = Files.Received;
        if (Files.Free(dir) is (long free, string where) && free < size)
            throw new UserError($"Not enough free space on the laptop's {where} for {Files.Size(size)}");

        var (name, part, file) = Reserve(dir, CleanName(Session.Str(msg, "name")));
        var done = false;
        try
        {
            await using (file)
            {
                await Pump(stream, file, size, timer);
            }
            File.Move(part, Path.Combine(dir, name));
            done = true;
        }
        finally
        {
            if (!done) TryDelete(part);
        }

        await Send(stream, timer, new JsonObject { ["t"] = "put.ok", ["name"] = name, ["root"] = "received", ["path"] = name, ["size"] = size });
        Log.Say($"Received {name} ({Files.Size(size)}) from {from}");
        Panel.Event("received", $"Received {name} ({Files.Size(size)}) from {from}");
        Tray.Received(name, from);
    }

    // Image straight onto the laptop clipboard; nothing touches the disk.
    static async Task PutClip(JsonObject msg, NetworkStream stream, CancellationTokenSource timer, string from, long size)
    {
        if (size > MaxClipImage) throw new UserError($"Clipboard images can be at most 50 MB, that one is {Files.Size(size)}");
        var buf = new MemoryStream((int)size);
        await Pump(stream, buf, size, timer);
        Clip.SetImage(buf.ToArray());
        await Send(stream, timer, new JsonObject { ["t"] = "put.ok", ["name"] = Session.OptStr(msg, "name") ?? "image", ["size"] = size });
        Log.Say($"Image from {from} is on the clipboard ({Files.Size(size)})");
        Panel.Event("received", $"Image from {from} is on the clipboard");
    }

    static async Task Get(JsonObject msg, NetworkStream stream, CancellationTokenSource timer, string to, Action streaming)
    {
        if (IsClip(msg))
        {
            var png = Clip.GetImage() ?? throw new UserError("The laptop clipboard has no image");
            await Send(stream, timer, new JsonObject { ["t"] = "get.ok", ["name"] = "clipboard.png", ["size"] = png.Length });
            streaming();
            await Pump(new MemoryStream(png), stream, png.Length, timer);
            Log.Say($"Sent the clipboard image ({Files.Size(png.Length)}) to {to}");
            return;
        }
        Offer? offer = null;
        string path;
        if (Session.OptStr(msg, "offer") is string id)
        {
            offer = Offers.Find(id) ?? throw new UserError("That file offer is gone or expired; send it again from the laptop");
            path = offer.Path;
        }
        else
        {
            path = Files.ResolveFile(Session.Str(msg, "root"), Session.Str(msg, "path"));
        }

        FileStream file;
        try
        {
            file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, FileBuffer, useAsync: true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            throw new UserError($"Can't read {Path.GetFileName(path)}: {ex.Message}");
        }

        var name = Path.GetFileName(path);
        await using (file)
        {
            var size = file.Length;
            await Send(stream, timer, new JsonObject { ["t"] = "get.ok", ["name"] = name, ["size"] = size });
            streaming();
            await Pump(file, stream, size, timer);
            Log.Say($"Sent {name} ({Files.Size(size)}) to {to}");
            Panel.Event("sent", $"Sent {name} ({Files.Size(size)}) to {to}");
        }
        if (offer != null) Offers.Remove(offer);
    }

    static bool IsClip(JsonObject msg) => msg["clip"] is JsonValue v && v.TryGetValue<bool>(out var b) && b;

    // Copies exactly count bytes. CopyToAsync would only take one token for the whole copy, which turns the
    // idle timeout into a 30 s cap on the transfer; here the timer restarts around every read and write.
    static async Task Pump(Stream from, Stream to, long count, CancellationTokenSource timer)
    {
        var buf = new byte[256 * 1024];
        while (count > 0)
        {
            timer.CancelAfter(idle);
            var n = await from.ReadAsync(buf.AsMemory(0, (int)Math.Min(buf.Length, count)), timer.Token);
            if (n == 0) throw new IOException("the transfer ended early");
            timer.CancelAfter(idle);
            await to.WriteAsync(buf.AsMemory(0, n), timer.Token);
            count -= n;
        }
    }

    static readonly HashSet<string> reserved = new(StringComparer.OrdinalIgnoreCase)
    {
        "CON", "PRN", "AUX", "NUL",
        "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
        "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    };

    // Windows' list everywhere, so a file received on Linux can still be copied to a USB stick or a Windows PC.
    static readonly char[] badNameChars = Path.GetInvalidFileNameChars()
        .Union("\"<>|:*?\\/").Union(Enumerable.Range(0, 32).Select(i => (char)i)).ToArray();

    public static string CleanName(string raw)
    {
        // Cut at both / and \ on every OS, so "../../x" and "C:\x" are just x.
        var name = Path.GetFileName(raw.Replace('\\', '/'));
        name = string.Concat(name.Where(c => Array.IndexOf(badNameChars, c) < 0)).Trim().TrimEnd('.', ' ');
        if (name.Length == 0) return "file";
        // Windows treats CON.txt and con.tar.gz as the device too.
        var stem = name.Split('.')[0].TrimEnd(' ');
        return reserved.Contains(stem) ? "_" + name : name;
    }

    // Picks name, "name (1).ext", ... that is free, and creates its .part file so a parallel upload can't take it.
    static (string Name, string Part, FileStream File) Reserve(string dir, string name)
    {
        var stem = Path.GetFileNameWithoutExtension(name);
        var ext = Path.GetExtension(name);
        for (int i = 0; ; i++)
        {
            var candidate = i == 0 ? name : $"{stem} ({i}){ext}";
            var part = Path.Combine(dir, candidate + ".part");
            if (File.Exists(Path.Combine(dir, candidate)) || File.Exists(part)) continue;
            try
            {
                return (candidate, part, new FileStream(part, FileMode.CreateNew, FileAccess.Write, FileShare.None, FileBuffer, useAsync: true));
            }
            catch (IOException) when (File.Exists(part))
            {
                // Lost the race to another upload; try the next number.
            }
        }
    }

    static void TryDelete(string path)
    {
        try
        {
            File.Delete(path);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            Log.Warn($"Couldn't delete {path}: {ex.Message}");
        }
    }

    static async Task Send(NetworkStream stream, CancellationTokenSource timer, JsonObject o)
    {
        timer.CancelAfter(idle);
        await stream.WriteAsync(Session.Line(o), timer.Token);
    }

    static async Task TrySend(NetworkStream stream, CancellationTokenSource timer, string msg)
    {
        try
        {
            await Send(stream, timer, new JsonObject { ["t"] = "err", ["msg"] = msg });
        }
        catch (Exception ex) when (ex is IOException or SocketException or ObjectDisposedException or OperationCanceledException)
        {
            Log.Debug($"Couldn't send the error: {ex.Message}");
        }
    }
}
