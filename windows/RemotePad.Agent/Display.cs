using System.Management;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;

namespace RemotePad;

static class Display
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct DISPLAY_DEVICE
    {
        public int cb;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString;
        public int StateFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct DEVMODE
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
        public short dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra;
        public int dmFields;
        public int dmPositionX, dmPositionY;
        public int dmDisplayOrientation, dmDisplayFixedOutput;
        public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
        public short dmLogPixels;
        public int dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency;
        public int dmICMMethod, dmICMIntent, dmMediaType, dmDitherType, dmReserved1, dmReserved2, dmPanningWidth, dmPanningHeight;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool EnumDisplayDevices(string? device, uint index, ref DISPLAY_DEVICE dd, uint flags);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool EnumDisplaySettings(string device, int mode, ref DEVMODE dm);

    const int ENUM_CURRENT_SETTINGS = -1;

    public static JsonArray Monitors()
    {
        var arr = new JsonArray();
        foreach (var s in Screen.AllScreens)
        {
            var dd = new DISPLAY_DEVICE { cb = Marshal.SizeOf<DISPLAY_DEVICE>() };
            // Index 0 under the adapter name is the monitor attached to it.
            var name = EnumDisplayDevices(s.DeviceName, 0, ref dd, 0) && !string.IsNullOrWhiteSpace(dd.DeviceString)
                ? dd.DeviceString
                : s.DeviceName.TrimStart('\\', '.');

            var dm = new DEVMODE { dmSize = (short)Marshal.SizeOf<DEVMODE>() };
            int? hz = EnumDisplaySettings(s.DeviceName, ENUM_CURRENT_SETTINGS, ref dm) && dm.dmDisplayFrequency > 1
                ? dm.dmDisplayFrequency
                : null;

            arr.Add(new JsonObject
            {
                ["name"] = name,
                ["w"] = s.Bounds.Width,
                ["h"] = s.Bounds.Height,
                ["x"] = s.Bounds.X,
                ["y"] = s.Bounds.Y,
                ["hz"] = hz,
                ["primary"] = s.Primary,
            });
        }
        return arr;
    }

    // null when the display has no software brightness (most external monitors, desktops).
    public static int? Brightness()
    {
        try
        {
            using var s = new ManagementObjectSearcher(@"root\WMI", "SELECT CurrentBrightness FROM WmiMonitorBrightness");
            foreach (ManagementBaseObject o in s.Get())
            {
                using (o) return Convert.ToInt32(o["CurrentBrightness"]);
            }
        }
        catch (Exception ex) when (ex is ManagementException or COMException)
        {
            Log.Debug($"Brightness read failed: {ex.Message}");
        }
        return null;
    }

    public static void SetBrightness(int v)
    {
        v = Math.Clamp(v, 0, 100);
        var done = false;
        try
        {
            using var cls = new ManagementClass(@"root\WMI", "WmiMonitorBrightnessMethods", null);
            foreach (ManagementObject o in cls.GetInstances())
            {
                using (o) o.InvokeMethod("WmiSetBrightness", new object[] { (uint)1, (byte)v });
                done = true;
            }
        }
        catch (Exception ex) when (ex is ManagementException or COMException)
        {
            Log.Debug($"Brightness set failed: {ex.Message}");
        }
        if (!done) throw new UserError("Brightness control isn't supported on this display");
    }
}
