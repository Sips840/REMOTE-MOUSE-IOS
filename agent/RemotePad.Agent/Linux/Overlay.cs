namespace RemotePad;

// The laser dot, cursor rings and blank screen need a topmost click-through window, which Wayland doesn't let a
// normal program make and X11 would need a GUI toolkit for.
static class Overlay
{
    const string No = "Not available on Linux yet";

    public static void Laser(bool on, double? x, double? y, string? color)
    {
        if (on) throw new UserError(No);
    }

    public static void FindCursor() => throw new UserError(No);

    public static void Blank(bool on)
    {
        if (on) throw new UserError(No);
    }
}
