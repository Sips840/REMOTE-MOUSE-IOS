namespace RemotePad;

// Whichever screenshot tool the desktop has. Only grim (an output) and ImageMagick's import (a crop) can take a
// single monitor; the others capture everything.
static partial class Shots
{
    public static string Dir => Path.Combine(Xdg.DataHome, "RemotePad", "shots");

    public static string Take(int? monitor)
    {
        (string Name, int W, int H, int X, int Y)? mon = null;
        if (monitor is int i)
        {
            var outs = Display.Outputs();
            if (outs.Count > 0 && (i < 0 || i >= outs.Count)) throw new UserError($"There's no monitor {i}, this laptop has {outs.Count}");
            if (outs.Count > 0) mon = outs[i];
        }

        Directory.CreateDirectory(Dir);
        var stem = $"Screenshot {DateTime.Now:yyyy-MM-dd HH-mm-ss}";
        var path = Path.Combine(Dir, stem + ".png");
        for (int n = 2; File.Exists(path); n++) path = Path.Combine(Dir, $"{stem} ({n}).png");

        var tries = new List<(string Tool, string[] Args)>();
        if (Xdg.Wayland) tries.Add(("grim", mon is { } g ? new[] { "-o", g.Name, path } : new[] { path }));
        tries.Add(("gnome-screenshot", new[] { "-f", path }));
        tries.Add(("spectacle", new[] { "-b", "-n", "-f", "-o", path }));
        tries.Add(("xfce4-screenshooter", new[] { "-f", "-s", path }));
        if (!Xdg.Wayland && Xdg.X11)
        {
            tries.Add(("import", mon is { } m
                ? new[] { "-window", "root", "-crop", $"{m.W}x{m.H}+{m.X}+{m.Y}", "+repage", path }
                : new[] { "-window", "root", path }));
            tries.Add(("scrot", new[] { path }));
        }

        foreach (var (tool, args) in tries)
        {
            if (!Tool.Has(tool)) continue;
            var r = Tool.Run(tool, args, null, 20_000);
            if (File.Exists(path) && new FileInfo(path).Length > 0)
            {
                Prune();
                return path;
            }
            Log.Debug($"{tool} took no screenshot: {r?.Err}");
            File.Delete(path);
        }
        throw new UserError("No screenshot tool worked. Install gnome-screenshot, spectacle, grim (Sway, Hyprland) or scrot (X11)");
    }
}
