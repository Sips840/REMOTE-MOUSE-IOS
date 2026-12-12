using System.ComponentModel;
using System.Drawing;
using System.Drawing.Imaging;

namespace RemotePad;

// screen.shot: a PNG in %APPDATA%\RemotePad\shots that then goes to the phone as a normal file offer.
static class Shots
{
    const int Keep = 20;

    public static string Dir => Path.Combine(Config.Dir, "shots");

    // monitor is an index into Screen.AllScreens (same order as info.monitors), null = every screen.
    public static string Take(int? monitor)
    {
        Rectangle area;
        if (monitor is int i)
        {
            var screens = Screen.AllScreens;
            if (i < 0 || i >= screens.Length) throw new UserError($"There's no monitor {i}, this laptop has {screens.Length}");
            area = screens[i].Bounds;
        }
        else
        {
            area = SystemInformation.VirtualScreen;
        }

        Directory.CreateDirectory(Dir);
        var stem = $"Screenshot {DateTime.Now:yyyy-MM-dd HH-mm-ss}";
        var path = Path.Combine(Dir, stem + ".png");
        for (int n = 2; File.Exists(path); n++) path = Path.Combine(Dir, $"{stem} ({n}).png");

        using (var bmp = new Bitmap(area.Width, area.Height, PixelFormat.Format24bppRgb))
        {
            try
            {
                // Plain SourceCopy leaves out layered windows, so the laser dot and cursor rings aren't in the shot.
                using var g = Graphics.FromImage(bmp);
                g.CopyFromScreen(area.Location, Point.Empty, area.Size);
            }
            catch (Win32Exception ex)
            {
                throw new UserError($"Couldn't capture the screen, is the laptop locked? ({ex.Message})");
            }
            bmp.Save(path, ImageFormat.Png);
        }
        Prune();
        return path;
    }

    static void Prune()
    {
        var old = new DirectoryInfo(Dir).GetFiles("*.png").OrderByDescending(f => f.CreationTimeUtc).Skip(Keep);
        foreach (var f in old)
        {
            try
            {
                f.Delete();
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                Log.Debug($"Couldn't delete old screenshot {f.Name}: {ex.Message}"); // probably being sent right now
            }
        }
    }
}
