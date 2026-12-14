using System.Text.Json;

namespace RemotePad;

record App(string Id, string Name);

class AppCache
{
    public DateTime Updated { get; set; }
    public List<App> Items { get; set; } = new();
}

static partial class Apps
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
                if (cache == null) throw new UserError($"Couldn't read the app list from {Source} ({ex.Message})");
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

    public static async Task<App> Launch(string id)
    {
        var app = (await Get()).Items.FirstOrDefault(a => a.Id == id)
            ?? throw new UserError("That app isn't in the app list");
        Start(app);
        return app;
    }

    // Friendly name for an AppUserModelID if the catalog knows it (used for now playing).
    public static string? NameFor(string aumid) =>
        cache?.Items.FirstOrDefault(a => string.Equals(a.Id, aumid, StringComparison.OrdinalIgnoreCase))?.Name;
}
