using System.Diagnostics;
using System.Management;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Microsoft.Win32;

namespace RemotePad;

static class SysInfo
{
    [StructLayout(LayoutKind.Sequential)]
    struct FILETIME { public uint lo, hi; public ulong Value => ((ulong)hi << 32) | lo; }

    [StructLayout(LayoutKind.Sequential)]
    struct MEMORYSTATUSEX
    {
        public uint dwLength, dwMemoryLoad;
        public ulong ullTotalPhys, ullAvailPhys, ullTotalPageFile, ullAvailPageFile, ullTotalVirtual, ullAvailVirtual, ullAvailExtendedVirtual;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct SYSTEM_POWER_STATUS
    {
        public byte ACLineStatus, BatteryFlag, BatteryLifePercent, SystemStatusFlag;
        public int BatteryLifeTime, BatteryFullLifeTime;
    }

    [DllImport("kernel32.dll")] static extern bool GetSystemTimes(out FILETIME idle, out FILETIME kernel, out FILETIME user);
    [DllImport("kernel32.dll")] static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX m);
    [DllImport("kernel32.dll")] static extern bool GetSystemPowerStatus(out SYSTEM_POWER_STATUS s);

    static readonly object gate = new();
    static ulong prevIdle, prevTotal;
    static long prevSent, prevRecv;
    static long prevNetTick;

    static double? temp;
    static long tempTick = long.MinValue;
    static bool tempDead;

    public static int Cores => Environment.ProcessorCount;

    public static string CpuName =>
        (Registry.GetValue(@"HKEY_LOCAL_MACHINE\HARDWARE\DESCRIPTION\System\CentralProcessor\0", "ProcessorNameString", null) as string)?.Trim()
        ?? "Unknown CPU";

    public static string OsName
    {
        get
        {
            const string key = @"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows NT\CurrentVersion";
            var product = Registry.GetValue(key, "ProductName", null) as string ?? "Windows";
            var version = Registry.GetValue(key, "DisplayVersion", null) as string ?? Registry.GetValue(key, "ReleaseId", null) as string;
            // Windows 11 still reports "Windows 10" in ProductName; the build number gives it away.
            if (int.TryParse(Registry.GetValue(key, "CurrentBuild", null) as string, out var build) && build >= 22000)
                product = product.Replace("Windows 10", "Windows 11");
            return version == null ? product : $"{product} {version}";
        }
    }

    public static ulong RamTotal => Memory().ullTotalPhys;

    static MEMORYSTATUSEX Memory()
    {
        var m = new MEMORYSTATUSEX { dwLength = (uint)Marshal.SizeOf<MEMORYSTATUSEX>() };
        GlobalMemoryStatusEx(ref m);
        return m;
    }

    public static JsonObject Stats()
    {
        var mem = Memory();
        double cpu;
        long up, down;
        lock (gate)
        {
            cpu = Cpu();
            (up, down) = Net();
        }
        var (procs, top) = Processes();
        return new JsonObject
        {
            ["t"] = "stats",
            ["cpu"] = cpu,
            ["cores"] = Cores,
            ["ramUsed"] = mem.ullTotalPhys - mem.ullAvailPhys,
            ["ramTotal"] = mem.ullTotalPhys,
            ["temp"] = Temp(),
            ["disks"] = Disks(),
            ["battery"] = Battery(),
            ["up"] = up,
            ["down"] = down,
            ["uptime"] = Environment.TickCount64 / 1000,
            ["procs"] = procs,
            ["top"] = top,
        };
    }

    static double Cpu()
    {
        if (!GetSystemTimes(out var idleFt, out var kernelFt, out var userFt)) return 0;
        // Kernel time already includes idle time.
        ulong idle = idleFt.Value, total = kernelFt.Value + userFt.Value;
        ulong dIdle = idle - prevIdle, dTotal = total - prevTotal;
        prevIdle = idle;
        prevTotal = total;
        if (dTotal == 0) return 0;
        return Math.Round(Math.Clamp(100.0 * (dTotal - dIdle) / dTotal, 0, 100), 1);
    }

    static (long up, long down) Net()
    {
        long sent = 0, recv = 0;
        foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (ni.OperationalStatus != OperationalStatus.Up
                || ni.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel) continue;
            try
            {
                var s = ni.GetIPv4Statistics();
                sent += s.BytesSent;
                recv += s.BytesReceived;
            }
            catch (NetworkInformationException) { } // adapter vanished mid loop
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

    static (int count, JsonArray top) Processes()
    {
        var byName = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
        var procs = Process.GetProcesses();
        foreach (var p in procs)
        {
            try
            {
                byName[p.ProcessName] = byName.GetValueOrDefault(p.ProcessName) + p.WorkingSet64;
            }
            catch (InvalidOperationException) { } // exited while we looked
            p.Dispose();
        }
        var top = new JsonArray();
        foreach (var kv in byName.Where(kv => kv.Key != "Idle").OrderByDescending(kv => kv.Value).Take(5))
            top.Add(new JsonObject { ["name"] = kv.Key, ["mem"] = kv.Value });
        return (procs.Length, top);
    }

    static JsonArray Disks()
    {
        var arr = new JsonArray();
        foreach (var d in DriveInfo.GetDrives())
        {
            if (d.DriveType != DriveType.Fixed || !d.IsReady) continue;
            try
            {
                arr.Add(new JsonObject
                {
                    ["name"] = d.Name.TrimEnd('\\'),
                    ["used"] = d.TotalSize - d.TotalFreeSpace,
                    ["total"] = d.TotalSize,
                });
            }
            catch (IOException) { } // drive went away
        }
        return arr;
    }

    static JsonObject? Battery()
    {
        if (!GetSystemPowerStatus(out var s)) return null;
        // 128 = no system battery, 255 = unknown.
        if ((s.BatteryFlag & 128) != 0 || s.BatteryFlag == 255 || s.BatteryLifePercent == 255) return null;
        return new JsonObject
        {
            ["pct"] = (int)s.BatteryLifePercent,
            ["charging"] = s.ACLineStatus == 1,
            ["mins"] = s.BatteryLifeTime < 0 ? null : s.BatteryLifeTime / 60,
        };
    }

    // For the battery alert: null on desktops. Unknown AC state counts as unplugged.
    public static (int Pct, bool Ac)? Power()
    {
        if (!GetSystemPowerStatus(out var s)) return null;
        if ((s.BatteryFlag & 128) != 0 || s.BatteryFlag == 255 || s.BatteryLifePercent == 255) return null;
        return (s.BatteryLifePercent, s.ACLineStatus == 1);
    }

    public static double? Temperature => Temp();

    // WMI is slow and some laptops have no thermal zone at all, so cache for 5s and give up for good after a failure.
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
                Log.Info("No readable thermal zone, temperature will show as n/a");
            }
            return temp;
        }
    }

    static double? ReadTemp()
    {
        try
        {
            using var s = new ManagementObjectSearcher(@"root\CIMV2", "SELECT Temperature FROM Win32_PerfFormattedData_Counters_ThermalZoneInformation");
            double? max = null;
            foreach (ManagementBaseObject o in s.Get())
            {
                using (o)
                {
                    var k = Convert.ToDouble(o["Temperature"]);
                    if (k > 200) max = Math.Max(max ?? 0, k - 273.15);
                }
            }
            if (max != null) return Math.Round(max.Value, 1);
        }
        catch (Exception ex) when (ex is ManagementException or COMException or UnauthorizedAccessException)
        {
            Log.Debug($"Thermal zone counter failed: {ex.Message}");
        }

        try
        {
            using var s = new ManagementObjectSearcher(@"root\WMI", "SELECT CurrentTemperature FROM MSAcpi_ThermalZoneTemperature");
            double? max = null;
            foreach (ManagementBaseObject o in s.Get())
            {
                using (o)
                {
                    var k = Convert.ToDouble(o["CurrentTemperature"]) / 10.0;
                    if (k > 200) max = Math.Max(max ?? 0, k - 273.15);
                }
            }
            if (max != null) return Math.Round(max.Value, 1);
        }
        catch (Exception ex) when (ex is ManagementException or COMException or UnauthorizedAccessException)
        {
            Log.Debug($"MSAcpi_ThermalZoneTemperature failed: {ex.Message}");
        }
        return null;
    }
}
