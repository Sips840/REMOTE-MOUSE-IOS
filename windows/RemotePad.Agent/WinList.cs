using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;

namespace RemotePad;

static class WinList
{
    delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);

    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder sb, int max);
    [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr hwnd);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr hwnd, int index);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int cmd);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool attach);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, uint flags, StringBuilder name, ref uint size);

    const int GWL_EXSTYLE = -20;
    const long WS_EX_TOOLWINDOW = 0x80;
    const uint GW_OWNER = 4;
    const int DWMWA_CLOAKED = 14;
    const int SW_RESTORE = 9;
    const uint WM_CLOSE = 0x0010;
    const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

    record Win(IntPtr Hwnd, string Title, uint Pid);

    static readonly Dictionary<string, string?> iconCache = new(StringComparer.OrdinalIgnoreCase);

    static List<Win> Enumerate()
    {
        var list = new List<Win>();
        EnumWindows((h, _) =>
        {
            if (!IsWindowVisible(h) || GetWindow(h, GW_OWNER) != IntPtr.Zero) return true;
            if ((GetWindowLongPtr(h, GWL_EXSTYLE).ToInt64() & WS_EX_TOOLWINDOW) != 0) return true;
            if (DwmGetWindowAttribute(h, DWMWA_CLOAKED, out var cloaked, sizeof(int)) == 0 && cloaked != 0) return true;
            var len = GetWindowTextLength(h);
            if (len == 0) return true;
            var sb = new StringBuilder(len + 1);
            GetWindowText(h, sb, sb.Capacity);
            var title = sb.ToString();
            if (string.IsNullOrWhiteSpace(title)) return true;
            GetWindowThreadProcessId(h, out var pid);
            list.Add(new Win(h, title, pid));
            return true;
        }, IntPtr.Zero);
        return list;
    }

    public static JsonArray List()
    {
        var items = new JsonArray();
        foreach (var w in Enumerate())
        {
            var exe = ExePath(RealPid(w));
            var item = new JsonObject
            {
                ["id"] = w.Hwnd.ToInt64().ToString(),
                ["title"] = w.Title,
                ["app"] = AppName(exe, w.Pid),
            };
            if (exe != null && Icon(exe) is string icon) item["icon"] = icon;
            items.Add(item);
        }
        return items;
    }

    // UWP apps live inside an ApplicationFrameHost window; the real app owns a child CoreWindow.
    static uint RealPid(Win w)
    {
        var exe = ExePath(w.Pid);
        if (exe == null || !Path.GetFileName(exe).Equals("ApplicationFrameHost.exe", StringComparison.OrdinalIgnoreCase))
            return w.Pid;
        uint real = w.Pid;
        EnumChildWindows(w.Hwnd, (child, _) =>
        {
            GetWindowThreadProcessId(child, out var pid);
            if (pid != w.Pid)
            {
                real = pid;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return real;
    }

    public static string? ExePath(uint pid)
    {
        var h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (h == IntPtr.Zero) return null;
        try
        {
            var sb = new StringBuilder(1024);
            uint size = (uint)sb.Capacity;
            return QueryFullProcessImageName(h, 0, sb, ref size) ? sb.ToString() : null;
        }
        finally
        {
            CloseHandle(h);
        }
    }

    public static string AppName(string? exe, uint pid)
    {
        if (exe != null)
        {
            try
            {
                var desc = FileVersionInfo.GetVersionInfo(exe).FileDescription;
                if (!string.IsNullOrWhiteSpace(desc)) return desc.Trim();
            }
            catch (FileNotFoundException) { }
            return Path.GetFileNameWithoutExtension(exe);
        }
        try
        {
            using var p = Process.GetProcessById((int)pid);
            return p.ProcessName;
        }
        catch (ArgumentException)
        {
            return "Unknown";
        }
    }

    // 32 px PNG as base64, cached per exe.
    public static string? Icon(string exe)
    {
        lock (iconCache)
        {
            if (iconCache.TryGetValue(exe, out var cached)) return cached;
        }
        string? b64 = null;
        try
        {
            using var icon = System.Drawing.Icon.ExtractAssociatedIcon(exe);
            if (icon != null)
            {
                using var bmp = new Bitmap(32, 32, PixelFormat.Format32bppArgb);
                using (var g = Graphics.FromImage(bmp))
                {
                    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    g.DrawIcon(icon, new Rectangle(0, 0, 32, 32));
                }
                using var ms = new MemoryStream();
                bmp.Save(ms, ImageFormat.Png);
                b64 = Convert.ToBase64String(ms.ToArray());
            }
        }
        catch (Exception ex) when (ex is ArgumentException or IOException or ExternalException or UnauthorizedAccessException)
        {
            Log.Debug($"No icon for {exe}: {ex.Message}");
        }
        lock (iconCache) iconCache[exe] = b64;
        return b64;
    }

    static IntPtr Find(string id)
    {
        if (long.TryParse(id, out var raw))
        {
            var hit = Enumerate().FirstOrDefault(w => w.Hwnd.ToInt64() == raw);
            if (hit != null) return hit.Hwnd;
        }
        throw new UserError("That window is gone");
    }

    public static string Focus(string id)
    {
        var h = Find(id);
        if (IsIconic(h)) ShowWindow(h, SW_RESTORE);
        if (!Foreground(h)) throw new UserError("Windows wouldn't switch to that window");
        return Title(h);
    }

    // Windows only lets the foreground process hand out focus. Attaching to the current
    // foreground thread plus a synthetic Alt tap convinces it we're allowed to.
    public static bool Foreground(IntPtr h)
    {
        var fgThread = GetWindowThreadProcessId(GetForegroundWindow(), out _);
        var me = GetCurrentThreadId();
        var attached = fgThread != 0 && fgThread != me && AttachThreadInput(me, fgThread, true);
        try
        {
            Input.TapVk(Input.VK_LMENU, false);
            BringWindowToTop(h);
            SetForegroundWindow(h);
        }
        finally
        {
            if (attached) AttachThreadInput(me, fgThread, false);
        }
        return GetForegroundWindow() == h;
    }

    public static string Close(string id)
    {
        var h = Find(id);
        var title = Title(h);
        if (!PostMessage(h, WM_CLOSE, IntPtr.Zero, IntPtr.Zero)) throw new UserError("Couldn't ask that window to close");
        return title;
    }

    static string Title(IntPtr h)
    {
        var sb = new StringBuilder(GetWindowTextLength(h) + 1);
        GetWindowText(h, sb, sb.Capacity);
        return sb.ToString();
    }
}
