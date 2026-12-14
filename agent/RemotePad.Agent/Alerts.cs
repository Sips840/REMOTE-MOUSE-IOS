using System.Text.Json.Nodes;

namespace RemotePad;

// Pushes `alert` to the connected phone when it's subscribed to "alerts". Nothing is queued: with no phone
// listening the alert is only logged.
static class Alerts
{
    const int LowBattery = 20, Rearm = 25;
    const double HotC = 90;
    static readonly TimeSpan hotEvery = TimeSpan.FromMinutes(10);
    static readonly TimeSpan giveUp = TimeSpan.FromHours(1);

    static readonly HashSet<string> partial = new(StringComparer.OrdinalIgnoreCase) { ".tmp", ".crdownload", ".part", ".partial" };
    static readonly HashSet<string> settling = new(StringComparer.OrdinalIgnoreCase);

    static Server? server;
    static FileSystemWatcher? watcher;

    public static void Start(Server s, CancellationToken ct)
    {
        server = s;
        _ = Poll(ct);
        WatchDownloads();
    }

    public static void Stop() => watcher?.Dispose();

    static void Send(string kind, string msg)
    {
        Log.Info($"Alert ({kind}): {msg}");
        if (server?.Active is { Ready: true } s && s.Wants("alerts"))
            s.Send(new JsonObject { ["t"] = "alert", ["kind"] = kind, ["msg"] = msg });
    }

    static async Task Poll(CancellationToken ct)
    {
        var armed = true;
        DateTime? lastHot = null;
        while (true)
        {
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(15), ct);
            }
            catch (OperationCanceledException)
            {
                return;
            }

            // Once per drop below 20%; it re-arms after charging past 25% or plugging in.
            if (SysInfo.Power() is { } bat)
            {
                if (bat.Ac || bat.Pct > Rearm)
                {
                    armed = true;
                }
                else if (armed && bat.Pct < LowBattery)
                {
                    armed = false;
                    Send("battery", $"Battery low: {bat.Pct}% left, plug in the charger");
                }
            }

            if (SysInfo.Temperature is double temp && temp > HotC && (lastHot == null || DateTime.UtcNow - lastHot >= hotEvery))
            {
                lastHot = DateTime.UtcNow;
                Send("hot", $"The laptop is running hot: {temp:0} C");
            }
        }
    }

    // Top level of Downloads only: browsers save there, and watching subfolders would fire for every file
    // of an unzipped archive. Downloads\RemotePad (phone uploads) is a subfolder, so it's left out too.
    static void WatchDownloads()
    {
        var dir = Files.Downloads;
        if (!Directory.Exists(dir))
        {
            Log.Debug($"No {dir}, download alerts are off");
            return;
        }
        watcher = new FileSystemWatcher(dir) { NotifyFilter = NotifyFilters.FileName, IncludeSubdirectories = false };
        // Browsers download to a temp name and rename at the end; other tools write the final name directly.
        watcher.Created += (_, e) => Seen(e.FullPath);
        watcher.Renamed += (_, e) => Seen(e.FullPath);
        watcher.Error += (_, e) => Log.Debug($"Downloads watcher: {e.GetException().Message}");
        watcher.EnableRaisingEvents = true;
    }

    static void Seen(string path)
    {
        var name = Path.GetFileName(path);
        if (partial.Contains(Path.GetExtension(name)) || name.StartsWith('.') || name.StartsWith("~$")) return;
        lock (settling)
        {
            if (!settling.Add(path)) return;
        }
        _ = Task.Run(() => Settle(path));
    }

    // Waits until the file has kept its size for ~1 s and nobody has it open for writing.
    static async Task Settle(string path)
    {
        try
        {
            var until = DateTime.UtcNow + giveUp;
            long size = -1;
            var same = 0;
            while (DateTime.UtcNow < until)
            {
                await Task.Delay(500);
                var info = new FileInfo(path);
                if (!info.Exists || (info.Attributes & (FileAttributes.Hidden | FileAttributes.System)) != 0) return;
                if (info.Length != size)
                {
                    size = info.Length;
                    same = 0;
                    continue;
                }
                if (++same < 2 || Locked(path)) continue;
                // Firefox drops an empty placeholder with the final name; the real file arrives later by rename.
                if (size == 0) return;
                Send("download", $"Downloaded {info.Name} ({Files.Size(size)})");
                return;
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            Log.Debug($"Gave up watching {path}: {ex.Message}"); // deleted or moved away mid check
        }
        finally
        {
            lock (settling) settling.Remove(path);
        }
    }

    static bool Locked(string path)
    {
        try
        {
            using var _ = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            return false;
        }
        catch (IOException)
        {
            return true;
        }
        catch (UnauthorizedAccessException)
        {
            return false; // can't open it at all, but nobody's writing it either as far as we can tell
        }
    }
}
