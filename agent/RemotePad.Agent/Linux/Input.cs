using System.Buffers.Binary;
using System.Runtime.InteropServices;
using System.Text;

namespace RemotePad;

// Mouse and keyboard through two uinput virtual devices, which work the same under X11 and every Wayland
// compositor. Needs write access to /dev/uinput, which `remotepad --install` sets up with a udev rule. One Input
// per session owns the fractional accumulators and whatever that client is holding down; the devices are shared.
class Input
{
    public const string Denied = "RemotePad needs permission to control the mouse and keyboard. Run: remotepad --install (it sets this up)";

    const int O_WRONLY = 1, O_NONBLOCK = 0x800, O_CLOEXEC = 0x80000;
    const nuint UI_SET_EVBIT = 0x40045564, UI_SET_KEYBIT = 0x40045565, UI_SET_RELBIT = 0x40045566;
    const nuint UI_DEV_SETUP = 0x405C5503, UI_DEV_CREATE = 0x5501;
    const ushort EV_SYN = 0, EV_KEY = 1, EV_REL = 2;
    const ushort REL_X = 0, REL_Y = 1, REL_HWHEEL = 6, REL_WHEEL = 8, REL_WHEEL_HI_RES = 11, REL_HWHEEL_HI_RES = 12;
    const ushort BTN_LEFT = 0x110, BTN_RIGHT = 0x111, BTN_MIDDLE = 0x112;
    const ushort KEY_LEFTCTRL = 29, KEY_LEFTSHIFT = 42, KEY_LEFTALT = 56, KEY_LEFTMETA = 125, KEY_V = 47;

    [DllImport("libc", SetLastError = true)] static extern int open(string path, int flags);
    [DllImport("libc", SetLastError = true)] static extern int close(int fd);
    [DllImport("libc", SetLastError = true)] static extern nint write(int fd, byte[] buf, nint count);
    [DllImport("libc", SetLastError = true)] static extern int ioctl(int fd, nuint request, nint arg);
    [DllImport("libc", SetLastError = true, EntryPoint = "ioctl")] static extern int ioctlBuf(int fd, nuint request, byte[] arg);

    static readonly Dictionary<string, ushort> keys = BuildKeys();
    // Character -> key on a US layout, and whether it needs shift.
    static readonly Dictionary<char, (ushort Key, bool Shift)> us = BuildUs();

    static Dictionary<string, ushort> BuildKeys()
    {
        var k = new Dictionary<string, ushort>(StringComparer.OrdinalIgnoreCase)
        {
            ["enter"] = 28, ["backspace"] = 14, ["esc"] = 1, ["tab"] = 15, ["space"] = 57,
            ["up"] = 103, ["down"] = 108, ["left"] = 105, ["right"] = 106,
            ["home"] = 102, ["end"] = 107, ["pgup"] = 104, ["pgdn"] = 109, ["insert"] = 110, ["delete"] = 111,
            ["win"] = KEY_LEFTMETA, ["alt"] = KEY_LEFTALT, ["ctrl"] = KEY_LEFTCTRL, ["shift"] = KEY_LEFTSHIFT,
            ["menu"] = 127, ["printscreen"] = 99, ["capslock"] = 58, ["numlock"] = 69,
            ["num_add"] = 78, ["num_sub"] = 74, ["num_mul"] = 55, ["num_div"] = 98, ["num_dec"] = 83,
            ["f11"] = 87, ["f12"] = 88,
        };
        for (int i = 1; i <= 10; i++) k[$"f{i}"] = (ushort)(58 + i);
        for (int i = 13; i <= 24; i++) k[$"f{i}"] = (ushort)(170 + i);
        for (int i = 1; i <= 9; i++) k[i.ToString()] = (ushort)(i + 1);
        k["0"] = 11;
        ushort[] pad = { 82, 79, 80, 81, 75, 76, 77, 71, 72, 73 };
        for (int i = 0; i <= 9; i++) k[$"num{i}"] = pad[i];
        foreach (var (c, v) in BuildUs())
        {
            if (c is >= 'a' and <= 'z') k[c.ToString()] = v.Key;
        }
        return k;
    }

    static Dictionary<char, (ushort Key, bool Shift)> BuildUs()
    {
        var map = new Dictionary<char, (ushort Key, bool Shift)>();
        void Row(string plain, string shifted, params ushort[] codes)
        {
            for (int i = 0; i < codes.Length; i++)
            {
                map[plain[i]] = (codes[i], false);
                map[shifted[i]] = (codes[i], true);
            }
        }
        Row("`1234567890-=", "~!@#$%^&*()_+", 41, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13);
        Row("qwertyuiop[]\\", "QWERTYUIOP{}|", 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 43);
        Row("asdfghjkl;'", "ASDFGHJKL:\"", 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40);
        Row("zxcvbnm,./", "ZXCVBNM<>?", 44, 45, 46, 47, 48, 49, 50, 51, 52, 53);
        map[' '] = (57, false);
        map['\n'] = (28, false);
        map['\t'] = (15, false);
        return map;
    }

    static readonly Dictionary<string, ushort> mediaKeys = new()
    {
        ["play_pause"] = 164, ["next"] = 163, ["prev"] = 165, ["stop"] = 166,
        ["vol_up"] = 115, ["vol_down"] = 114, ["mute"] = 113,
    };

    static readonly string[] modNames = { "ctrl", "alt", "shift", "win" };

    static readonly object dev = new();
    static int kbd = -1, mouse = -1;
    static long retryAt;
    static string? lastProblem;

    readonly object gate = new();
    readonly HashSet<ushort> heldKeys = new();
    readonly HashSet<ushort> heldButtons = new();
    double moveX, moveY, wheelX, wheelY, hiX, hiY, zoomAcc;

    public void Move(double dx, double dy)
    {
        int ix, iy;
        lock (gate)
        {
            (ix, moveX) = Whole(moveX + dx);
            (iy, moveY) = Whole(moveY + dy);
        }
        Need();
        if (ix == 0 && iy == 0) return;
        var ev = new List<(ushort, ushort, int)>();
        if (ix != 0) ev.Add((EV_REL, REL_X, ix));
        if (iy != 0) ev.Add((EV_REL, REL_Y, iy));
        Emit(mouse, ev);
    }

    public void Click(string b, int n)
    {
        var btn = Btn(b);
        Need();
        for (int i = 0; i < Math.Clamp(n, 1, 3); i++)
        {
            Emit(mouse, new() { (EV_KEY, btn, 1) });
            Emit(mouse, new() { (EV_KEY, btn, 0) });
        }
    }

    public void Button(string b, bool down)
    {
        var btn = Btn(b);
        Need();
        lock (gate)
        {
            if (down) heldButtons.Add(btn);
            else heldButtons.Remove(btn);
        }
        Emit(mouse, new() { (EV_KEY, btn, down ? 1 : 0) });
    }

    // Protocol and evdev agree: positive wheel = away from the user, positive hwheel = right. Hi-res events
    // (120 per notch) carry the fractions for libinput; the plain ones are for older X drivers.
    public void Scroll(double dx, double dy)
    {
        int nx, ny, hx, hy;
        lock (gate)
        {
            (nx, wheelX) = Whole(wheelX + dx);
            (ny, wheelY) = Whole(wheelY + dy);
            (hx, hiX) = Whole(hiX + dx * 120);
            (hy, hiY) = Whole(hiY + dy * 120);
        }
        Need();
        var ev = new List<(ushort, ushort, int)>();
        if (hy != 0) ev.Add((EV_REL, REL_WHEEL_HI_RES, hy));
        if (ny != 0) ev.Add((EV_REL, REL_WHEEL, ny));
        if (hx != 0) ev.Add((EV_REL, REL_HWHEEL_HI_RES, hx));
        if (nx != 0) ev.Add((EV_REL, REL_HWHEEL, nx));
        if (ev.Count > 0) Emit(mouse, ev);
    }

    public void Zoom(double d)
    {
        int n;
        lock (gate) (n, zoomAcc) = Whole(zoomAcc + d);
        Need();
        if (n == 0) return;
        Emit(kbd, new() { (EV_KEY, KEY_LEFTCTRL, 1) });
        Emit(mouse, new() { (EV_REL, REL_WHEEL_HI_RES, n * 120), (EV_REL, REL_WHEEL, n) });
        Emit(kbd, new() { (EV_KEY, KEY_LEFTCTRL, 0) });
    }

    static (int whole, double rest) Whole(double v)
    {
        var w = (int)Math.Truncate(v);
        return (w, v - w);
    }

    // US layout keycodes when that gives the right characters; otherwise a typing tool, otherwise paste.
    public void Text(string s)
    {
        s = s.Replace("\r\n", "\n").Replace('\r', '\n');
        if (s.Length == 0) return;
        if (s.All(us.ContainsKey) && Keyboard.Layout() is ("us", "") && Ready())
        {
            TypeKeys(s);
            return;
        }
        var bytes = Encoding.UTF8.GetBytes(s);
        var timeout = 5000 + s.Length * 30;
        // GNOME has no virtual keyboard protocol, so wtype can only fail there.
        if (Xdg.Wayland && !Xdg.Gnome && Tool.Run("wtype", new[] { "-" }, bytes, timeout) is { Ok: true }) return;
        if (!Xdg.Wayland && Xdg.X11 && Tool.Run("xdotool", new[] { "type", "--clearmodifiers", "--file", "-" }, bytes, timeout) is { Ok: true }) return;
        if (!Ready()) throw new UserError(Denied);
        PasteText(s);
    }

    static void TypeKeys(string s)
    {
        for (int i = 0; i < s.Length; i++)
        {
            var (key, shift) = us[s[i]];
            if (shift) Emit(kbd, new() { (EV_KEY, KEY_LEFTSHIFT, 1) });
            Emit(kbd, new() { (EV_KEY, key, 1) });
            Emit(kbd, new() { (EV_KEY, key, 0) });
            if (shift) Emit(kbd, new() { (EV_KEY, KEY_LEFTSHIFT, 0) });
            // Long pastes in small bursts so slow X clients don't lose keys.
            if (i % 50 == 49) Thread.Sleep(5);
        }
    }

    // Puts the text on the clipboard, Ctrl+V, and puts back what was there before.
    static void PasteText(string s)
    {
        string? old;
        try
        {
            old = Clip.Get();
        }
        catch (UserError)
        {
            throw new UserError("Can't type this text: install wtype (Wayland) or xdotool (X11), or wl-clipboard / xclip so RemotePad can paste it");
        }
        Clip.Set(s);
        Thread.Sleep(50);
        Paste();
        if (old == null) return;
        _ = Task.Run(async () =>
        {
            await Task.Delay(500);
            try
            {
                Clip.Set(old);
            }
            catch (UserError ex)
            {
                Log.Debug($"Couldn't put the old clipboard back: {ex.Message}");
            }
        });
    }

    public void Tap(string name, IEnumerable<string> mods)
    {
        var key = Lookup(name);
        var modKeys = new List<ushort>();
        foreach (var m in mods)
        {
            if (!modNames.Contains(m, StringComparer.OrdinalIgnoreCase)) throw new UserError($"Unknown modifier '{m}'");
            modKeys.Add(keys[m]);
        }
        Need();
        foreach (var m in modKeys) Emit(kbd, new() { (EV_KEY, m, 1) });
        Emit(kbd, new() { (EV_KEY, key, 1) });
        Emit(kbd, new() { (EV_KEY, key, 0) });
        for (int i = modKeys.Count - 1; i >= 0; i--) Emit(kbd, new() { (EV_KEY, modKeys[i], 0) });
    }

    public void KeyState(string name, bool down)
    {
        var key = Lookup(name);
        Need();
        lock (gate)
        {
            if (down) heldKeys.Add(key);
            else heldKeys.Remove(key);
        }
        Emit(kbd, new() { (EV_KEY, key, down ? 1 : 0) });
    }

    // Track keys go to the MPRIS player when there is one, volume keys to the desktop (it shows its OSD); each
    // falls back to the other way.
    public static void Media(string a)
    {
        if (!mediaKeys.TryGetValue(a, out var key)) throw new UserError($"Unknown media action '{a}'");
        var volume = a is "vol_up" or "vol_down" or "mute";
        if (!volume && Audio.Control(a)) return;
        if (Ready())
        {
            Emit(kbd, new() { (EV_KEY, key, 1) });
            Emit(kbd, new() { (EV_KEY, key, 0) });
            return;
        }
        if (volume && Audio.Step(a)) return;
        throw new UserError(volume ? Denied
            : "No media player to control (none speaks MPRIS), and media keys need keyboard permission. Run: remotepad --install (it sets this up)");
    }

    public static void Paste()
    {
        Need();
        Emit(kbd, new() { (EV_KEY, KEY_LEFTCTRL, 1) });
        Emit(kbd, new() { (EV_KEY, KEY_V, 1) });
        Emit(kbd, new() { (EV_KEY, KEY_V, 0) });
        Emit(kbd, new() { (EV_KEY, KEY_LEFTCTRL, 0) });
    }

    public void ReleaseAll()
    {
        List<ushort> ks, bs;
        lock (gate)
        {
            ks = heldKeys.ToList();
            bs = heldButtons.ToList();
            heldKeys.Clear();
            heldButtons.Clear();
        }
        if (ks.Count + bs.Count == 0 || !Ready()) return;
        if (ks.Count > 0) Emit(kbd, ks.Select(k => (EV_KEY, k, 0)).ToList());
        if (bs.Count > 0) Emit(mouse, bs.Select(b => (EV_KEY, b, 0)).ToList());
        Log.Info($"Released {ks.Count} held key(s) and {bs.Count} held button(s)");
    }

    // Letters follow the active layout (AZERTY and QWERTZ move a few), so Ctrl+Z is undo there too.
    static ushort Lookup(string name)
    {
        if (!keys.TryGetValue(name, out var k)) throw new UserError($"Unknown key '{name}'");
        return name.Length == 1 && char.IsAsciiLetter(name[0]) ? Keyboard.Letter(char.ToLowerInvariant(name[0]), k) : k;
    }

    static ushort Btn(string b) => b switch
    {
        "left" => BTN_LEFT,
        "right" => BTN_RIGHT,
        "middle" => BTN_MIDDLE,
        _ => throw new UserError($"Unknown mouse button '{b}'"),
    };

    static void Need()
    {
        if (!Ready()) throw new UserError(Denied);
    }

    // Opens the devices on first use. Without access it tries again every few seconds, so finishing the install
    // (or a fresh login) makes it work without restarting RemotePad.
    public static bool Ready()
    {
        lock (dev)
        {
            if (kbd >= 0) return true;
            if (Environment.TickCount64 < retryAt) return false;
            retryAt = Environment.TickCount64 + 3000;
            int k = -1, m = -1;
            try
            {
                k = Create("RemotePad keyboard", EV_KEY, Enumerable.Range(1, 254).Select(i => (ushort)i), null);
                m = Create("RemotePad mouse", EV_KEY, new[] { BTN_LEFT, BTN_RIGHT, BTN_MIDDLE },
                    new[] { REL_X, REL_Y, REL_WHEEL, REL_HWHEEL, REL_WHEEL_HI_RES, REL_HWHEEL_HI_RES });
            }
            catch (IOException ex)
            {
                if (ex.Message != lastProblem) Log.Warn($"No virtual input device: {ex.Message}");
                lastProblem = ex.Message;
                if (k >= 0) close(k);
                return false;
            }
            // The desktop needs a moment to pick up new devices; events before that are lost.
            Thread.Sleep(200);
            kbd = k;
            mouse = m;
            lastProblem = null;
            Log.Info("Virtual keyboard and mouse created (uinput)");
            return true;
        }
    }

    static int Create(string name, ushort evType, IEnumerable<ushort> keyCodes, ushort[]? rels)
    {
        var fd = open("/dev/uinput", O_WRONLY | O_NONBLOCK | O_CLOEXEC);
        if (fd < 0) throw new IOException($"can't open /dev/uinput ({Marshal.GetLastPInvokeErrorMessage()})");
        var ok = ioctl(fd, UI_SET_EVBIT, evType) == 0;
        foreach (var c in keyCodes) ok &= ioctl(fd, UI_SET_KEYBIT, c) == 0;
        if (rels != null)
        {
            ok &= ioctl(fd, UI_SET_EVBIT, EV_REL) == 0;
            foreach (var r in rels) ok &= ioctl(fd, UI_SET_RELBIT, r) == 0;
        }
        // struct uinput_setup: input_id (bus, vendor, product, version), name[80], ff_effects_max.
        var setup = new byte[92];
        BinaryPrimitives.WriteUInt16LittleEndian(setup, 0x06); // BUS_VIRTUAL
        BinaryPrimitives.WriteUInt16LittleEndian(setup.AsSpan(2), 0x1209);
        BinaryPrimitives.WriteUInt16LittleEndian(setup.AsSpan(4), rels == null ? (ushort)0x5250 : (ushort)0x5251);
        Encoding.ASCII.GetBytes(name).CopyTo(setup, 8);
        ok &= ioctlBuf(fd, UI_DEV_SETUP, setup) == 0 && ioctl(fd, UI_DEV_CREATE, 0) == 0;
        if (ok) return fd;
        var why = Marshal.GetLastPInvokeErrorMessage();
        close(fd);
        throw new IOException($"setting up {name} failed ({why}); the kernel may be older than 4.5");
    }

    // One SYN_REPORT frame. struct input_event on 64 bit: timeval (16 bytes, the kernel fills it), type, code, value.
    static void Emit(int fd, List<(ushort Type, ushort Code, int Value)> events)
    {
        var buf = new byte[(events.Count + 1) * 24];
        for (int i = 0; i <= events.Count; i++)
        {
            var (type, code, value) = i < events.Count ? events[i] : (EV_SYN, (ushort)0, 0);
            var span = buf.AsSpan(i * 24 + 16);
            BinaryPrimitives.WriteUInt16LittleEndian(span, type);
            BinaryPrimitives.WriteUInt16LittleEndian(span[2..], code);
            BinaryPrimitives.WriteInt32LittleEndian(span[4..], value);
        }
        lock (dev)
        {
            if (write(fd, buf, buf.Length) == buf.Length) return;
            var why = Marshal.GetLastPInvokeErrorMessage();
            close(kbd);
            close(mouse);
            kbd = mouse = -1;
            retryAt = 0;
            throw new UserError($"The virtual mouse and keyboard stopped working ({why}), try again");
        }
    }
}
