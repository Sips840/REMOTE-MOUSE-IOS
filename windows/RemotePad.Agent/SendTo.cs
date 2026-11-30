using System.IO.Pipes;
using System.Runtime.InteropServices;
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

// Explorer's "Send to > RemotePad": a shortcut that runs `RemotePad.Agent.exe --send <files>`, which hands the
// paths to the running agent over a named pipe.
static class SendTo
{
    const string PipeName = "RemotePad.Send";

    static string LinkPath => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
        "Microsoft", "Windows", "SendTo", "RemotePad.lnk");

    // --sendto on|off. Remembered in config.json so a normal start doesn't put it back.
    public static void Set(bool on)
    {
        Config.Current.SendTo = on;
        Config.Save();
        if (on)
        {
            if (Create()) Log.Say("RemotePad is in Explorer's Send to menu", ConsoleColor.Green);
            return;
        }
        if (File.Exists(LinkPath)) File.Delete(LinkPath);
        Log.Say("Removed RemotePad from Explorer's Send to menu", ConsoleColor.Green);
    }

    public static bool Create()
    {
        var exe = Environment.ProcessPath;
        if (exe == null || Path.GetFileNameWithoutExtension(exe).Equals("dotnet", StringComparison.OrdinalIgnoreCase))
        {
            Log.Debug("Not running as RemotePad.Agent.exe, no Send to shortcut");
            return false;
        }

        dynamic? shell = null, link = null;
        try
        {
            var type = Type.GetTypeFromProgID("WScript.Shell") ?? throw new InvalidOperationException("WScript.Shell isn't available");
            shell = Activator.CreateInstance(type)!;
            link = shell.CreateShortcut(LinkPath); // loads the existing one if there is one
            if (File.Exists(LinkPath) && string.Equals((string)link.TargetPath, exe, StringComparison.OrdinalIgnoreCase)
                && (string)link.Arguments == "--send") return true;
            link.TargetPath = exe;
            link.Arguments = "--send";
            link.WorkingDirectory = Path.GetDirectoryName(exe);
            link.Description = "Send files to your phone with RemotePad";
            link.Save();
            Log.Info($"Send to shortcut written: {LinkPath}");
            return true;
        }
        catch (Exception ex)
        {
            Log.Warn($"Couldn't add RemotePad to Explorer's Send to menu: {ex.Message}");
            return false;
        }
        finally
        {
            if (link != null) Marshal.FinalReleaseComObject((object)link);
            if (shell != null) Marshal.FinalReleaseComObject((object)shell);
        }
    }

    // The `--send` side. Runs in its own short lived process started by Explorer.
    public static async Task<int> Client(string[] args)
    {
        var files = new List<string>();
        foreach (var a in args)
        {
            var full = Path.GetFullPath(a);
            if (Directory.Exists(full)) Console.WriteLine($"Skipping {Path.GetFileName(full)}: it's a folder, only files can be sent");
            else if (!File.Exists(full)) Console.WriteLine($"Skipping {a}: file not found");
            else files.Add(full);
        }

        var code = 1;
        if (files.Count == 0)
        {
            Console.WriteLine("Nothing to send.");
        }
        else
        {
            try
            {
                using var pipe = new NamedPipeClientStream(".", PipeName, PipeDirection.InOut, PipeOptions.Asynchronous);
                await pipe.ConnectAsync(2000);
                using var w = new StreamWriter(pipe, new UTF8Encoding(false), leaveOpen: true);
                foreach (var f in files) await w.WriteLineAsync(f);
                await w.WriteLineAsync(); // blank line = that's all
                await w.FlushAsync();
                using var r = new StreamReader(pipe, Encoding.UTF8);
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                Console.WriteLine(await r.ReadLineAsync(timeout.Token) ?? $"Sent {files.Count} file(s) to your phone");
                code = 0;
            }
            catch (TimeoutException)
            {
                Console.WriteLine("RemotePad isn't running on this laptop. Start RemotePad.Agent, then use Send to again.");
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or OperationCanceledException)
            {
                Console.WriteLine($"Couldn't hand the files to RemotePad: {ex.Message}");
            }
        }
        await Task.Delay(1500); // Explorer's console window closes with us, leave time to read it
        return code;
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
        while (await r.ReadLineAsync(timeout.Token) is string line && line.Length > 0)
        {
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
                Log.Say($"Offering {info.Name} ({Files.Size(info.Length)}) to the phone", ConsoleColor.Cyan);
            }
            else
            {
                Log.Say($"Offering {info.Name} ({Files.Size(info.Length)}), waiting for the phone to connect", ConsoleColor.Cyan);
            }
        }

        var reply = added == 0 ? "Nothing to send."
            : now == added ? $"Sent {added} file(s) to your phone"
            : $"No phone connected right now; {added} file(s) go to your phone when it connects (within an hour)";
        using var w = new StreamWriter(pipe, new UTF8Encoding(false), leaveOpen: true);
        await w.WriteLineAsync(reply);
        await w.FlushAsync();
    }
}
