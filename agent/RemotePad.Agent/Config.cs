using System.Text.Json.Serialization.Metadata;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace RemotePad;

class Device
{
    public string Name { get; set; } = "";
    public string TokenHash { get; set; } = "";
    public DateTime PairedAt { get; set; }
    public DateTime LastSeen { get; set; }
}

class Config
{
    public const int DefaultPort = 50505;

    public int Port { get; set; } = DefaultPort;
    public string MachineId { get; set; } = "";
    public List<Device> Devices { get; set; } = new();
    public List<string> HiddenApps { get; set; } = new();
    public bool SendTo { get; set; } = true;
    // Desktop notifications (pairing PIN, phone connected, file received). The control panel turns them off.
    public bool Notify { get; set; } = true;

#if WINDOWS
    public static string Dir => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "RemotePad");
#else
    public static string Dir => Path.Combine(Xdg.ConfigHome, "RemotePad");
#endif
    static string FilePath => Path.Combine(Dir, "config.json");

    public static readonly JsonSerializerOptions Json = Frozen(new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = true,
        TypeInfoResolver = new DefaultJsonTypeInfoResolver(),
    });

    public static JsonSerializerOptions Frozen(JsonSerializerOptions o)
    {
        o.MakeReadOnly();
        return o;
    }

    public static Config Current { get; private set; } = new();
    static readonly object gate = new();

    public static void Load()
    {
        Directory.CreateDirectory(Dir);
        Config? cfg = null;
        if (File.Exists(FilePath))
        {
            try
            {
                cfg = JsonSerializer.Deserialize<Config>(File.ReadAllText(FilePath), Json);
            }
            catch (JsonException ex)
            {
                var bad = FilePath + ".bad";
                File.Copy(FilePath, bad, overwrite: true);
                Log.Warn($"config.json was unreadable ({ex.Message}), saved a copy as {bad} and started fresh");
            }
        }
        cfg ??= new Config();
        cfg.Devices ??= new();
        cfg.HiddenApps ??= new();
        if (cfg.Port is < 1 or > 65534) cfg.Port = DefaultPort; // the data connection needs port + 1
        Current = cfg;
        if (string.IsNullOrEmpty(cfg.MachineId))
        {
            cfg.MachineId = Guid.NewGuid().ToString();
            Save();
        }
    }

    public static void Save()
    {
        lock (gate)
        {
            var tmp = FilePath + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(Current, Json));
            File.Move(tmp, FilePath, overwrite: true);
        }
    }

    public static string Hash(string token) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token))).ToLowerInvariant();

    // Checks every stored hash without bailing early so timing doesn't leak which one matched.
    public static Device? FindByToken(string token)
    {
        var hash = Encoding.ASCII.GetBytes(Hash(token));
        Device? hit = null;
        lock (gate)
        {
            foreach (var d in Current.Devices)
            {
                if (CryptographicOperations.FixedTimeEquals(hash, Encoding.ASCII.GetBytes(d.TokenHash)))
                    hit = d;
            }
        }
        return hit;
    }

    public static (string Token, Device Device) AddDevice(string name)
    {
        var token = Base64Url(RandomNumberGenerator.GetBytes(32));
        var now = DateTime.UtcNow;
        var d = new Device { Name = name, TokenHash = Hash(token), PairedAt = now, LastSeen = now };
        lock (gate)
        {
            Current.Devices.Add(d);
        }
        Save();
        return (token, d);
    }

    // The panel names a device by the start of its token hash; the hash itself never leaves the laptop anyway.
    public static string Id(Device d) => d.TokenHash.Length >= 16 ? d.TokenHash[..16] : d.TokenHash;

    public static List<Device> Snapshot()
    {
        lock (gate) return Current.Devices.ToList();
    }

    public static Device? Remove(string id)
    {
        Device? hit;
        lock (gate)
        {
            hit = Current.Devices.Find(d => Id(d) == id);
            if (hit != null) Current.Devices.Remove(hit);
        }
        if (hit != null) Save();
        return hit;
    }

    public static void Touch(Device d, string name)
    {
        lock (gate)
        {
            d.LastSeen = DateTime.UtcNow;
            if (!string.IsNullOrWhiteSpace(name)) d.Name = name;
        }
        Save();
    }

    public static int ForgetAll()
    {
        int n;
        lock (gate)
        {
            n = Current.Devices.Count;
            Current.Devices.Clear();
        }
        Save();
        return n;
    }

    public static string Base64Url(byte[] data) =>
        Convert.ToBase64String(data).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}
