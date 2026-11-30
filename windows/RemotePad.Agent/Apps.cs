using System.Diagnostics;
using System.Text;
using System.Text.Json;

namespace RemotePad;

record App(string Id, string Name);

class AppCache
{
    public DateTime Updated { get; set; }
    public List<App> Items { get; set; } = new();
}

static class Apps
{
    static readonly TimeSpan maxAge = TimeSpan.FromMinutes(10);
    static readonly SemaphoreSlim refreshing = new(1, 1);
    static AppCache? cache;

    static string CachePath => Path.Combine(Config.Dir, "apps-cache.json");

    public static async Task<AppCache> Get(bool force = false)
    {
        await refreshing.WaitAsync();
        try
        {
            cache ??= LoadDisk();
            if (!force && cache != null && DateTime.UtcNow - cache.Updated < maxAge) return Visible(cache);

            List<App> items;
            try
            {
                items = await Fetch();
            }
            catch (Exception ex)
            {
                if (cache == null) throw new UserError($"Couldn't read the app list from Windows ({ex.Message})");
                Log.Warn($"Couldn't refresh the app catalog ({ex.Message}), using the cached one from {cache.Updated.ToLocalTime():g}");
                return Visible(cache);
            }

            cache = new AppCache { Updated = DateTime.UtcNow, Items = items };
            Log.Info($"App catalog refreshed, {items.Count} apps");
            try
            {
                File.WriteAllText(CachePath, JsonSerializer.Serialize(cache, Config.Json));
            }
            catch (IOException ex)
            {
                Log.Warn($"Couldn't write apps-cache.json: {ex.Message}");
            }
            return Visible(cache);
        }
        finally
        {
            refreshing.Release();
        }
    }

    static AppCache Visible(AppCache c)
    {
        var hidden = Config.Current.HiddenApps;
        if (hidden.Count == 0) return c;
        return new AppCache
        {
            Updated = c.Updated,
            Items = c.Items.Where(a => !hidden.Contains(a.Id, StringComparer.OrdinalIgnoreCase)
                && !hidden.Contains(a.Name, StringComparer.OrdinalIgnoreCase)).ToList(),
        };
    }

    static AppCache? LoadDisk()
    {
        if (!File.Exists(CachePath)) return null;
        try
        {
            return JsonSerializer.Deserialize<AppCache>(File.ReadAllText(CachePath), Config.Json);
        }
        catch (JsonException ex)
        {
            Log.Warn($"apps-cache.json is unreadable, ignoring it ({ex.Message})");
            return null;
        }
    }

    static async Task<List<App>> Fetch()
    {
        var psi = new ProcessStartInfo("powershell.exe")
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
        };
        psi.ArgumentList.Add("-NoProfile");
        psi.ArgumentList.Add("-NonInteractive");
        psi.ArgumentList.Add("-Command");
        // Force UTF-8 out, otherwise names with accents come back in the OEM code page.
        psi.ArgumentList.Add("[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false; Get-StartApps | ConvertTo-Json -Compress");

        using var proc = Process.Start(psi) ?? throw new InvalidOperationException("powershell didn't start");
        var outTask = proc.StandardOutput.ReadToEndAsync();
        var errTask = proc.StandardError.ReadToEndAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        try
        {
            await proc.WaitForExitAsync(timeout.Token);
        }
        catch (OperationCanceledException)
        {
            proc.Kill(true);
            throw new TimeoutException("Get-StartApps took longer than 30s");
        }
        var json = (await outTask).Trim().TrimStart('﻿');
        if (proc.ExitCode != 0) throw new InvalidOperationException($"powershell exited with {proc.ExitCode}: {(await errTask).Trim()}");

        var list = new List<App>();
        if (json.Length == 0) return list;

        using var doc = JsonDocument.Parse(json);
        // ConvertTo-Json gives a bare object instead of an array when there's exactly one app.
        var rows = doc.RootElement.ValueKind == JsonValueKind.Array
            ? doc.RootElement.EnumerateArray().ToList()
            : new List<JsonElement> { doc.RootElement };
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var row in rows)
        {
            if (row.ValueKind != JsonValueKind.Object) continue;
            var id = Prop(row, "AppID");
            var name = Prop(row, "Name");
            if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(name) || !seen.Add(id)) continue;
            list.Add(new App(id, name.Trim()));
        }
        list.Sort((a, b) => string.Compare(a.Name, b.Name, StringComparison.CurrentCultureIgnoreCase));
        return list;
    }

    static string? Prop(JsonElement row, string name) =>
        row.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    public static async Task<App> Launch(string id)
    {
        var app = (await Get()).Items.FirstOrDefault(a => a.Id == id)
            ?? throw new UserError("That app isn't in the app list");
        var psi = new ProcessStartInfo("explorer.exe") { UseShellExecute = false };
        psi.ArgumentList.Add(@"shell:AppsFolder\" + app.Id);
        using var _ = Process.Start(psi);
        return app;
    }

    // Friendly name for an AppUserModelID if the catalog knows it (used for now playing).
    public static string? NameFor(string aumid) =>
        cache?.Items.FirstOrDefault(a => string.Equals(a.Id, aumid, StringComparison.OrdinalIgnoreCase))?.Name;
}
