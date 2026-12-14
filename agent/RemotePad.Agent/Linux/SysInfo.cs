using System.Globalization;
using System.Text.Json.Nodes;

namespace RemotePad;

// Everything from /proc and /sys.
static class SysInfo
{
    static readonly HashSet<string> realFs = new() { "ext4", "ext3", "ext2", "btrfs", "xfs", "f2fs", "ntfs", "ntfs3", "fuseblk", "vfat", "exfat", "zfs", "bcachefs" };
    static readonly string[] hotChips = { "k10temp", "coretemp", "zenpower", "acpitz" };

    static readonly object gate = new();
    static ulong prevIdle, prevTotal;
    static long prevSent, prevRecv;
    static long prevNetTick;

    static double? temp;
    static long tempTick = long.MinValue;
    static bool tempDead;

    public static int Cores => Environment.ProcessorCount;

    public static string CpuName
    {
        get
        {
            var info = Read("/proc/cpuinfo") ?? "";
            foreach (var key in new[] { "model name", "Model", "Hardware", "cpu model" })
            {
                var line = info.Split('\n').FirstOrDefault(l => l.StartsWith(key) && l.Contains(':'));
                if (line != null && line[(line.IndexOf(':') + 1)..].Trim() is { Length: > 0 } v) return v;
            }
            return "Unknown CPU";
        }
    }

    public static string OsName
    {
        get
        {
            var text = Read("/etc/os-release") ?? Read("/usr/lib/os-release") ?? "";
            var line = text.Split('\n').FirstOrDefault(l => l.StartsWith("PRETTY_NAME="));
            return line == null ? "Linux" : line[12..].Trim().Trim('"');
        }
    }

    public static ulong RamTotal => Mem().Total;

    static string? Read(string path)
    {
        try
        {
            return File.ReadAllText(path);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    static long Long(string? s) => long.TryParse(s?.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var v) ? v : -1;

    static (ulong Total, ulong Avail) Mem()
    {
        ulong total = 0, avail = 0;
        foreach (var line in (Read("/proc/meminfo") ?? "").Split('\n'))
        {
            var parts = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length < 2) continue;
            if (parts[0] == "MemTotal:") total = ulong.Parse(parts[1], CultureInfo.InvariantCulture) * 1024;
            if (parts[0] == "MemAvailable:") avail = ulong.Parse(parts[1], CultureInfo.InvariantCulture) * 1024;
        }
        return (total, avail);
    }

    public static JsonObject Stats()
    {
        var (total, avail) = Mem();
        double cpu;
        long up, down;
        lock (gate)
        {
            cpu = Cpu();
            (up, down) = Net();
        }
        var (procs, top) = Processes();
        var uptime = (Read("/proc/uptime") ?? "0").Split(' ')[0];
        return new JsonObject
        {
            ["t"] = "stats",
            ["cpu"] = cpu,
            ["cores"] = Cores,
            ["ramUsed"] = total - avail,
            ["ramTotal"] = total,
            ["temp"] = Temp(),
            ["disks"] = Disks(),
            ["battery"] = Battery(),
            ["up"] = up,
            ["down"] = down,
            ["uptime"] = (long)double.Parse(uptime, CultureInfo.InvariantCulture),
            ["procs"] = procs,
            ["top"] = top,
        };
    }

    // First line of /proc/stat: cpu user nice system idle iowait irq softirq steal ...
    static double Cpu()
    {
        var f = (Read("/proc/stat") ?? "").Split('\n')[0].Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (f.Length < 9 || f[0] != "cpu") return 0;
        var v = f.Skip(1).Take(8).Select(x => ulong.Parse(x, CultureInfo.InvariantCulture)).ToArray();
        ulong idle = v[3] + v[4], total = v.Aggregate(0UL, (a, b) => a + b);
        ulong dIdle = idle - prevIdle, dTotal = total - prevTotal;
        prevIdle = idle;
        prevTotal = total;
        if (dTotal == 0) return 0;
        return Math.Round(Math.Clamp(100.0 * (dTotal - dIdle) / dTotal, 0, 100), 1);
    }

    // /proc/net/dev: "  eth0: rxbytes rxpackets ... (8 rx fields) txbytes ...".
    static (long up, long down) Net()
    {
        long sent = 0, recv = 0;
        foreach (var line in (Read("/proc/net/dev") ?? "").Split('\n').Skip(2))
        {
            var colon = line.IndexOf(':');
            if (colon < 0 || line[..colon].Trim() == "lo") continue;
            var f = line[(colon + 1)..].Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (f.Length < 9) continue;
            recv += Long(f[0]);
            sent += Long(f[8]);
        }
        var now = Environment.TickCount64;
        long up = 0, down = 0;
        if (prevNetTick != 0 && now > prevNetTick)
        {
            var secs = (now - prevNetTick) / 1000.0;
            up = (long)(Math.Max(0, sent - prevSent) / secs);
            down = (long)(Math.Max(0, recv - prevRecv) / secs);
        }
        prevSent = sent;
        prevRecv = recv;
        prevNetTick = now;
        return (up, down);
    }

    // Resident memory per process name (comm), like Task Manager's grouping.
    static (int count, JsonArray top) Processes()
    {
        var byName = new Dictionary<string, long>();
        var count = 0;
        var page = Environment.SystemPageSize;
        foreach (var dir in Directory.EnumerateDirectories("/proc"))
        {
            var pid = Path.GetFileName(dir);
            if (pid.Length == 0 || !pid.All(char.IsAsciiDigit)) continue;
            count++;
            var statm = Read(Path.Combine(dir, "statm"));
            var comm = Read(Path.Combine(dir, "comm"))?.Trim();
            if (statm == null || string.IsNullOrEmpty(comm)) continue;
            var parts = statm.Split(' ');
            if (parts.Length < 2) continue;
            var rss = Long(parts[1]) * page;
            if (rss > 0) byName[comm] = byName.GetValueOrDefault(comm) + rss;
        }
        var top = new JsonArray();
        foreach (var kv in byName.OrderByDescending(kv => kv.Value).Take(5))
            top.Add(new JsonObject { ["name"] = kv.Key, ["mem"] = kv.Value });
        return (count, top);
    }

    // Real filesystems only; btrfs subvolumes and bind mounts report the same numbers and show once.
    static JsonArray Disks()
    {
        var arr = new JsonArray();
        var seen = new HashSet<(long, long)>();
        foreach (var d in DriveInfo.GetDrives())
        {
            try
            {
                var mount = d.RootDirectory.FullName;
                if (!d.IsReady || !realFs.Contains(d.DriveFormat) || d.TotalSize == 0) continue;
                if (mount.StartsWith("/snap") || mount.StartsWith("/boot") || mount.StartsWith("/var/lib/")
                    || mount.StartsWith("/run/") && !mount.StartsWith("/run/media/")) continue;
                if (!seen.Add((d.TotalSize, d.TotalFreeSpace))) continue;
                arr.Add(new JsonObject
                {
                    ["name"] = mount,
                    ["used"] = d.TotalSize - d.TotalFreeSpace,
                    ["total"] = d.TotalSize,
                });
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                // Mount went away or isn't ours to look at.
            }
        }
        return arr;
    }

    static string[] Batteries() => Directory.Exists("/sys/class/power_supply")
        ? Directory.GetDirectories("/sys/class/power_supply", "BAT*").Order().ToArray()
        : Array.Empty<string>();

    // Charging = plugged in, like the Windows AC line flag.
    static bool OnAc() => Directory.Exists("/sys/class/power_supply")
        && Directory.GetDirectories("/sys/class/power_supply").Any(d =>
            Read(Path.Combine(d, "type"))?.Trim() == "Mains" && Read(Path.Combine(d, "online"))?.Trim() == "1");

    static JsonObject? Battery()
    {
        if (Batteries().FirstOrDefault() is not string bat) return null;
        var pct = Long(Read(Path.Combine(bat, "capacity")));
        if (pct < 0) return null;
        var ac = OnAc() || Read(Path.Combine(bat, "status"))?.Trim() is "Charging" or "Full";
        int? mins = null;
        // energy_now / power_now (uWh / uW), or the charge_now / current_now pair some batteries use.
        long left = Long(Read(Path.Combine(bat, "energy_now"))), rate = Long(Read(Path.Combine(bat, "power_now")));
        if (left < 0 || rate < 0)
        {
            left = Long(Read(Path.Combine(bat, "charge_now")));
            rate = Long(Read(Path.Combine(bat, "current_now")));
        }
        if (!ac && left > 0 && rate > 0) mins = (int)(left * 60 / rate);
        return new JsonObject { ["pct"] = (int)Math.Clamp(pct, 0, 100), ["charging"] = ac, ["mins"] = mins };
    }

    // For the battery alert: null on desktops.
    public static (int Pct, bool Ac)? Power()
    {
        if (Batteries().FirstOrDefault() is not string bat) return null;
        var pct = Long(Read(Path.Combine(bat, "capacity")));
        return pct < 0 ? null : ((int)pct, OnAc());
    }

    public static double? Temperature => Temp();

    static double? Temp()
    {
        lock (gate)
        {
            if (tempDead) return null;
            var now = Environment.TickCount64;
            if (now - tempTick < 5000) return temp;
            tempTick = now;
            temp = ReadTemp();
            if (temp == null)
            {
                tempDead = true;
                Log.Info("No readable temperature sensor, temperature will show as n/a");
            }
            return temp;
        }
    }

    // The CPU's hwmon chip when there is one (max over its sensors), else the hottest thermal zone.
    static double? ReadTemp()
    {
        if (Directory.Exists("/sys/class/hwmon"))
        {
            var chips = Directory.GetDirectories("/sys/class/hwmon").Select(d => (Dir: d, Name: Read(Path.Combine(d, "name"))?.Trim())).ToList();
            foreach (var want in hotChips)
            {
                double? max = null;
                foreach (var (dir, _) in chips.Where(c => c.Name == want))
                {
                    foreach (var f in Directory.GetFiles(dir, "temp*_input"))
                    {
                        var c = Long(Read(f)) / 1000.0;
                        if (c is > 0 and < 150) max = Math.Max(max ?? 0, c);
                    }
                }
                if (max != null) return Math.Round(max.Value, 1);
            }
        }
        if (Directory.Exists("/sys/class/thermal"))
        {
            double? max = null;
            foreach (var zone in Directory.GetDirectories("/sys/class/thermal", "thermal_zone*"))
            {
                var c = Long(Read(Path.Combine(zone, "temp"))) / 1000.0;
                if (c is > 0 and < 150) max = Math.Max(max ?? 0, c);
            }
            if (max != null) return Math.Round(max.Value, 1);
        }
        return null;
    }
}
