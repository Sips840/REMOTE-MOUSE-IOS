namespace RemotePad;

// The optional desktop tools RemotePad leans on, and the package that brings each one. `--install` offers the
// missing ones in the same root step as the udev rule; `--status` lists them. A fixed table, nothing from a phone.
static class Helpers
{
    record Helper(string Tool, string Apt, string Dnf, string Pacman, string What);

    static readonly Helper[] all =
    {
        new("playerctl", "playerctl", "playerctl", "playerctl", "now playing, play / pause and seek for every player"),
        new("wl-copy", "wl-clipboard", "wl-clipboard", "wl-clipboard", "clipboard on Wayland"),
        new("xclip", "xclip", "xclip", "xclip", "clipboard text and images (X11, and XWayland on GNOME without flicker)"),
        new("pactl", "pulseaudio-utils", "pulseaudio-utils", "libpulse", "volume, switching outputs and the app mixer"),
        new("avahi-publish-service", "avahi-utils", "avahi-tools", "avahi", "being found by the phone without fighting the Avahi daemon"),
        new("gnome-screenshot", "gnome-screenshot", "gnome-screenshot", "gnome-screenshot", "screenshots on GNOME"),
        new("notify-send", "libnotify-bin", "libnotify", "libnotify", "notifications, including the pairing PIN"),
        new("wmctrl", "wmctrl", "wmctrl", "wmctrl", "window list, switching and closing (X11)"),
        new("xdotool", "xdotool", "xdotool", "xdotool", "typing accents and emoji, switching windows (X11)"),
    };

    // apt, dnf or pacman; null on anything else.
    public static string? Manager => Tool.Has("apt-get") ? "apt" : Tool.Has("dnf") ? "dnf" : Tool.Has("pacman") ? "pacman" : null;

    // Only what makes sense for this session: the X11 tools can't see Wayland windows, wl-clipboard is no use on
    // plain X11 and gnome-screenshot only matters on GNOME.
    static bool Wanted(Helper h) => h.Tool switch
    {
        "wmctrl" or "xdotool" => !Xdg.Wayland,
        "wl-copy" => Xdg.Wayland || !Xdg.X11,
        "gnome-screenshot" => Xdg.Gnome,
        _ => true,
    };

    static List<Helper> Missing() => all.Where(h => Wanted(h) && !Tool.Has(h.Tool)).ToList();

    static string Package(Helper h, string? pm) => pm switch
    {
        "dnf" => h.Dnf,
        "pacman" => h.Pacman,
        _ => h.Apt,
    };

    // Package names for the missing tools.
    public static List<string> Packages(string? pm) => Missing().Select(h => Package(h, pm)).Distinct().ToList();

    public static string Command(string? pm, IEnumerable<string> pkgs) => pm switch
    {
        "dnf" => "sudo dnf install " + string.Join(' ', pkgs),
        "pacman" => "sudo pacman -S --needed " + string.Join(' ', pkgs),
        _ => "sudo apt install --no-install-recommends " + string.Join(' ', pkgs),
    };

    public static void Report(Action<string> say)
    {
        var missing = Missing();
        if (missing.Count == 0)
        {
            say("Helper tools: all there");
            return;
        }
        say("Helper tools missing (everything else works without them):");
        foreach (var h in missing) say($"    {h.Tool,-22} {h.What}");
        say($"  Install them: {Command(Manager, Packages(Manager))}");
        if (Manager == null) say("  (package names are Debian / Ubuntu ones; your distribution's may differ)");
    }

    // What's still missing after the root step, for the installer to say.
    public static string? StillMissing()
    {
        Tool.Rescan();
        var missing = Missing();
        return missing.Count == 0 ? null : string.Join(' ', missing.Select(h => h.Tool));
    }

    public static IEnumerable<string> Describe(string? pm) => Missing().Select(h => $"{Package(h, pm)}: {h.What}");
}
