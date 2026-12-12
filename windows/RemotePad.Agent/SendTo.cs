using System.IO.Pipes;
using System.Text;
using System.Text.Json.Nodes;

namespace RemotePad;

record Offer(string Id, string Path, string Name, long Size, DateTime Created);

// Files the user sent from Explorer, waiting for the phone to fetch them over the data connection.
static class Offers
{
    static readonly TimeSpan maxAge = TimeSpan.FromHours(1);
    static readonly List<Offer> pending = new();

    // Same lock as Attach, so an offer is pushed exactly once whichever side gets there first.
    public static bool Add(Offer o, Server server)
    {
        lock (pending)
        {
            pending.Add(o);
            if (server.Active is not { Ready: true } s) return false;
            s.Send(Msg(o));
            return true;
        }
    }

    // Called once a session is paired and has its welcome / pair.ok.
    public static void Attach(Session s)
    {
        lock (pending)
        {
            if (s.Ready) return;
            Prune();
            s.Ready = true;
            foreach (var o in pending) s.Send(Msg(o));
            if (pending.Count > 0) Log.Info($"Sent {pending.Count} waiting file offer(s) to {s.Name}");
        }
    }

    public static Offer? Find(string id)
    {
        lock (pending)
        {
            Prune();
            return pending.Find(o => o.Id == id);
        }
    }

    public static void Remove(Offer o)
    {
        lock (pending) pending.Remove(o);
    }

    static void Prune() => pending.RemoveAll(o => DateTime.UtcNow - o.Created > maxAge);

    static JsonObject Msg(Offer o) => new() { ["t"] = "file.offer", ["id"] = o.Id, ["name"] = o.Name, ["size"] = o.Size };
}

// Explorer's "Send to > RemotePad": a shortcut that runs `RemotePad.exe --send <files>`, which hands the
// paths to the running agent over a named pipe. The same pipe takes control lines from a second RemotePad.exe
// (installer, update, double start): "::quit" and "::show".
static class SendTo
{
    const string PipeName = "RemotePad.Send";

    static string LinkPath => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
        "Microsoft", "Windows", "SendTo", "RemotePad.lnk");

    // --sendto on|off. Remembered in config.json so a normal start doesn't put it back.
    public static string Set(bool on)
    {
        Config.Current.SendTo = on;
        Config.Save();
        string msg;
        if (on) msg = Create() ? "RemotePad is in Explorer's Send to menu" : "Couldn't add RemotePad to Explorer's Send to menu, see the log";
        else
        {
            Remove();
            msg = "Removed RemotePad from Explorer's Send to menu";
        }
        Log.Say(msg);
        return msg;
    }

    public static void Remove()
    {
        if (File.Exists(LinkPath)) File.Delete(LinkPath);
    }

    // Points the shortcut at exe, this process by default.
    public static bool Create(string? exe = null)
    {
        exe ??= Environment.ProcessPath;
        if (exe == null || Path.GetFileNameWithoutExtension(exe).Equals("dotnet", StringComparison.OrdinalIgnoreCase))
        {
            Log.Debug("Not running as RemotePad.exe, no Send to shortcut");
            return false;
        }
        try
        {
            if (Setup.Link(LinkPath, exe, "--send", "Send files to your phone with RemotePad")) Log.Info($"Send to shortcut written: {LinkPath}");
            return true;
        }
        catch (Exception ex)
        {
            Log.Warn($"Couldn't add RemotePad to Explorer's Send to menu: {ex.Message}");
            return false;
        }
    }

    // The `--send` side. Runs in its own short lived process started by Explorer, with no window: the running
    // agent shows the result as a tray notification. Returns a message only when something went wrong.
    public static async Task<string?> Client(string[] args)
    {
        var files = new List<string>();
        var skipped = new List<string>();
        foreach (var a in args)
        {
            var full = Path.GetFullPath(a);
            if (Directory.Exists(full)) skipped.Add($"{Path.GetFileName(full)} is a folder, only files can be sent");
            else if (!File.Exists(full)) skipped.Add($"{a} wasn't found");
            else files.Add(full);
        }
        if (files.Count == 0) return string.Join("\n", skipped.Prepend("Nothing to send."));

        try
        {
            if (await Ask(files) == null) return "RemotePad isn't running on this PC. Start it from the Start menu, then use Send to again.";
            return null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or OperationCanceledException)
        {
            return $"Couldn't hand the files to RemotePad: {ex.Message}";
        }
    }

    // Lines to the running agent, its one line answer back. Null when no agent is listening.
    public static async Task<string?> Ask(IEnumerable<string> lines)
    {
        using var pipe = new NamedPipeClientStream(".", PipeName, PipeDirection.InOut, PipeOptions.Asynchronous);
        try
        {
            await pipe.ConnectAsync(2000);
        }
        catch (TimeoutException)
        {
            return null;
        }
        using var w = new StreamWriter(pipe, new UTF8Encoding(false), leaveOpen: true);
        foreach (var line in lines) await w.WriteLineAsync(line);
        await w.WriteLineAsync(); // blank line = that's all
        await w.FlushAsync();
        using var r = new StreamReader(pipe, Encoding.UTF8);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        return await r.ReadLineAsync(timeout.Token) ?? "";
    }

    // The agent side: one client at a time is plenty for a context menu.
    public static async Task Serve(Server server, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            NamedPipeServerStream pipe;
            try
            {
                pipe = new NamedPipeServerStream(PipeName, PipeDirection.InOut, 1, PipeTransmissionMode.Byte,
                    PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                Log.Warn($"Send to won't work: can't open the {PipeName} pipe ({ex.Message})");
                return;
            }
            await using (pipe)
            {
                try
                {
                    await pipe.WaitForConnectionAsync(ct);
                }
                catch (OperationCanceledException)
                {
                    return;
                }
                try
                {
                    await Receive(pipe, server);
                }
                catch (Exception ex) when (ex is IOException or OperationCanceledException)
                {
                    Log.Warn($"Send to request failed: {ex.Message}");
                }
            }
        }
    }

    static async Task Receive(NamedPipeServerStream pipe, Server server)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        using var r = new StreamReader(pipe, Encoding.UTF8, false, 4096, leaveOpen: true);
        int added = 0, now = 0;
        string? control = null;
        while (await r.ReadLineAsync(timeout.Token) is string line && line.Length > 0)
        {
            // A real path never starts with "::", and these are never looked up on disk.
            if (line.StartsWith("::"))
            {
                control = line;
                continue;
            }
            if (!Path.IsPathFullyQualified(line) || !File.Exists(line))
            {
                Log.Warn($"Send to: skipping {line}, not a file");
                continue;
            }
            var info = new FileInfo(line);
            var offer = new Offer(Guid.NewGuid().ToString("N"), info.FullName, info.Name, info.Length, DateTime.UtcNow);
            added++;
            if (Offers.Add(offer, server))
            {
                now++;
                Log.Say($"Offering {info.Name} ({Files.Size(info.Length)}) to the phone");
            }
            else
            {
                Log.Say($"Offering {info.Name} ({Files.Size(info.Length)}), waiting for the phone to connect");
            }
        }

        var reply = control is "::quit" or "::show" ? "ok"
            : control != null ? "unknown command"
            : added == 0 ? "Nothing to send."
            : now == added ? $"Sent {added} file(s) to your phone"
            : $"No phone connected right now; {added} file(s) go to your phone when it connects (within an hour)";
        using (var w = new StreamWriter(pipe, new UTF8Encoding(false), leaveOpen: true))
        {
            await w.WriteLineAsync(reply);
            await w.FlushAsync();
        }

        // After the answer, so the other side isn't left waiting on a pipe that went away.
        switch (control)
        {
            case "::quit":
                Log.Say("Another RemotePad asked this one to quit (update)");
                Tray.Quit();
                break;
            case "::show":
                Tray.Note("RemotePad is already running in the tray");
                break;
            case null when added > 0:
                Tray.Note(reply);
                break;
            case null:
                break;
            default:
                Log.Warn($"Pipe: unknown command {control}");
                break;
        }
    }
}
