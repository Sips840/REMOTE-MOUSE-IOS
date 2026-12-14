using System.Runtime.InteropServices;

namespace RemotePad;

// One per session: owns the fractional accumulators and whatever this client is holding down.
class Input
{
    const uint INPUT_MOUSE = 0, INPUT_KEYBOARD = 1;
    const uint MOUSEEVENTF_MOVE = 0x0001, MOUSEEVENTF_LEFTDOWN = 0x0002, MOUSEEVENTF_LEFTUP = 0x0004,
        MOUSEEVENTF_RIGHTDOWN = 0x0008, MOUSEEVENTF_RIGHTUP = 0x0010, MOUSEEVENTF_MIDDLEDOWN = 0x0020,
        MOUSEEVENTF_MIDDLEUP = 0x0040, MOUSEEVENTF_WHEEL = 0x0800, MOUSEEVENTF_HWHEEL = 0x1000;
    const uint KEYEVENTF_EXTENDEDKEY = 0x0001, KEYEVENTF_KEYUP = 0x0002, KEYEVENTF_UNICODE = 0x0004;
    const int WHEEL_DELTA = 120;

    public const ushort VK_RETURN = 0x0D, VK_TAB = 0x09, VK_LCONTROL = 0xA2, VK_LMENU = 0xA4, VK_V = 0x56;

    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT
    {
        public int dx, dy;
        public uint mouseData, dwFlags, time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct KEYBDINPUT
    {
        public ushort wVk, wScan;
        public uint dwFlags, time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit)]
    struct InputUnion
    {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct INPUT
    {
        public uint type;
        public InputUnion u;
    }

    [DllImport("user32.dll", SetLastError = true)]
    static extern uint SendInput(uint count, INPUT[] inputs, int size);

    [DllImport("user32.dll")]
    static extern uint MapVirtualKey(uint code, uint mapType);

    static readonly Dictionary<string, (ushort vk, bool ext)> keys = BuildKeys();

    static Dictionary<string, (ushort, bool)> BuildKeys()
    {
        var k = new Dictionary<string, (ushort, bool)>(StringComparer.OrdinalIgnoreCase)
        {
            ["enter"] = (0x0D, false), ["backspace"] = (0x08, false), ["esc"] = (0x1B, false),
            ["tab"] = (0x09, false), ["space"] = (0x20, false),
            ["up"] = (0x26, true), ["down"] = (0x28, true), ["left"] = (0x25, true), ["right"] = (0x27, true),
            ["home"] = (0x24, true), ["end"] = (0x23, true), ["pgup"] = (0x21, true), ["pgdn"] = (0x22, true),
            ["insert"] = (0x2D, true), ["delete"] = (0x2E, true),
            ["win"] = (0x5B, true), ["alt"] = (VK_LMENU, false), ["ctrl"] = (VK_LCONTROL, false), ["shift"] = (0xA0, false),
            ["menu"] = (0x5D, true), ["printscreen"] = (0x2C, true), ["capslock"] = (0x14, false), ["numlock"] = (0x90, true),
            ["num_add"] = (0x6B, false), ["num_sub"] = (0x6D, false), ["num_mul"] = (0x6A, false),
            ["num_div"] = (0x6F, true), ["num_dec"] = (0x6E, false),
        };
        for (int i = 1; i <= 24; i++) k[$"f{i}"] = ((ushort)(0x6F + i), false);
        for (char c = 'a'; c <= 'z'; c++) k[c.ToString()] = (char.ToUpperInvariant(c), false);
        for (int i = 0; i <= 9; i++)
        {
            k[i.ToString()] = ((ushort)('0' + i), false);
            k[$"num{i}"] = ((ushort)(0x60 + i), false);
        }
        return k;
    }

    static readonly string[] modNames = { "ctrl", "alt", "shift", "win" };

    readonly object gate = new();
    readonly HashSet<ushort> heldKeys = new();
    readonly HashSet<string> heldButtons = new();
    double moveX, moveY, wheelX, wheelY, zoomAcc;

    public void Move(double dx, double dy)
    {
        int ix, iy;
        lock (gate)
        {
            moveX += dx;
            moveY += dy;
            ix = (int)Math.Truncate(moveX);
            iy = (int)Math.Truncate(moveY);
            moveX -= ix;
            moveY -= iy;
        }
        if (ix == 0 && iy == 0) return;
        Send(Mouse(MOUSEEVENTF_MOVE, 0, ix, iy));
    }

    public void Click(string b, int n)
    {
        var (down, up) = ButtonFlags(b);
        var list = new List<INPUT>();
        for (int i = 0; i < Math.Clamp(n, 1, 3); i++)
        {
            list.Add(Mouse(down));
            list.Add(Mouse(up));
        }
        Send(list.ToArray());
    }

    public void Button(string b, bool down)
    {
        var (d, u) = ButtonFlags(b);
        lock (gate)
        {
            if (down) heldButtons.Add(b);
            else heldButtons.Remove(b);
        }
        Send(Mouse(down ? d : u));
    }

    public void Scroll(double dx, double dy)
    {
        int nx, ny;
        lock (gate)
        {
            (nx, wheelX) = Whole(wheelX + dx);
            (ny, wheelY) = Whole(wheelY + dy);
        }
        var list = new List<INPUT>();
        // Windows: positive WHEEL = away from the user, positive HWHEEL = right. Same as the protocol.
        if (ny != 0) list.Add(Mouse(MOUSEEVENTF_WHEEL, (uint)(ny * WHEEL_DELTA)));
        if (nx != 0) list.Add(Mouse(MOUSEEVENTF_HWHEEL, (uint)(nx * WHEEL_DELTA)));
        if (list.Count > 0) Send(list.ToArray());
    }

    public void Zoom(double d)
    {
        int n;
        lock (gate) (n, zoomAcc) = Whole(zoomAcc + d);
        if (n == 0) return;
        Send(Key(VK_LCONTROL, false, false), Mouse(MOUSEEVENTF_WHEEL, (uint)(n * WHEEL_DELTA)), Key(VK_LCONTROL, false, true));
    }

    static (int whole, double rest) Whole(double v)
    {
        var w = (int)Math.Truncate(v);
        return (w, v - w);
    }

    public void Text(string s)
    {
        var list = new List<INPUT>();
        for (int i = 0; i < s.Length; i++)
        {
            char c = s[i];
            if (c == '\r' || c == '\n')
            {
                if (c == '\r' && i + 1 < s.Length && s[i + 1] == '\n') i++;
                list.Add(Key(VK_RETURN, false, false));
                list.Add(Key(VK_RETURN, false, true));
            }
            else if (c == '\t')
            {
                list.Add(Key(VK_TAB, false, false));
                list.Add(Key(VK_TAB, false, true));
            }
            else if (char.IsHighSurrogate(c) && i + 1 < s.Length && char.IsLowSurrogate(s[i + 1]))
            {
                // Both halves down then both up, so the target sees one keystroke and builds the code point.
                char lo = s[++i];
                list.Add(Unicode(c, false));
                list.Add(Unicode(lo, false));
                list.Add(Unicode(c, true));
                list.Add(Unicode(lo, true));
            }
            else
            {
                list.Add(Unicode(c, false));
                list.Add(Unicode(c, true));
            }
        }
        // Big pastes in chunks so a single SendInput call doesn't get dropped by the input queue.
        for (int i = 0; i < list.Count; i += 200)
            Send(list.Skip(i).Take(200).ToArray());
    }

    public void Tap(string name, IEnumerable<string> mods)
    {
        var (vk, ext) = Lookup(name);
        var modKeys = new List<(ushort vk, bool ext)>();
        foreach (var m in mods)
        {
            if (!modNames.Contains(m, StringComparer.OrdinalIgnoreCase)) throw new UserError($"Unknown modifier '{m}'");
            modKeys.Add(keys[m]);
        }
        var list = new List<INPUT>();
        foreach (var m in modKeys) list.Add(Key(m.vk, m.ext, false));
        list.Add(Key(vk, ext, false));
        list.Add(Key(vk, ext, true));
        for (int i = modKeys.Count - 1; i >= 0; i--) list.Add(Key(modKeys[i].vk, modKeys[i].ext, true));
        Send(list.ToArray());
    }

    public void KeyState(string name, bool down)
    {
        var (vk, ext) = Lookup(name);
        lock (gate)
        {
            if (down) heldKeys.Add(vk);
            else heldKeys.Remove(vk);
        }
        Send(Key(vk, ext, !down));
    }

    static readonly Dictionary<string, ushort> mediaKeys = new()
    {
        ["play_pause"] = 0xB3, ["next"] = 0xB0, ["prev"] = 0xB1, ["stop"] = 0xB2,
        ["vol_up"] = 0xAF, ["vol_down"] = 0xAE, ["mute"] = 0xAD,
    };

    public static void Media(string a)
    {
        if (!mediaKeys.TryGetValue(a, out var vk)) throw new UserError($"Unknown media action '{a}'");
        TapVk(vk);
    }

    // Media and volume keys, plus anything else the agent taps by raw virtual key.
    public static void TapVk(ushort vk, bool ext = true) => Send(Key(vk, ext, false), Key(vk, ext, true));

    public static void Paste() =>
        Send(Key(VK_LCONTROL, false, false), Key(VK_V, false, false), Key(VK_V, false, true), Key(VK_LCONTROL, false, true));

    public void ReleaseAll()
    {
        List<ushort> ks;
        List<string> bs;
        lock (gate)
        {
            ks = heldKeys.ToList();
            bs = heldButtons.ToList();
            heldKeys.Clear();
            heldButtons.Clear();
        }
        var list = new List<INPUT>();
        foreach (var vk in ks) list.Add(Key(vk, IsExtended(vk), true));
        foreach (var b in bs) list.Add(Mouse(ButtonFlags(b).up));
        if (list.Count > 0)
        {
            Send(list.ToArray());
            Log.Info($"Released {ks.Count} held key(s) and {bs.Count} held button(s)");
        }
    }

    static bool IsExtended(ushort vk) => keys.Values.Any(k => k.vk == vk && k.ext);

    static (ushort vk, bool ext) Lookup(string name) =>
        keys.TryGetValue(name, out var k) ? k : throw new UserError($"Unknown key '{name}'");

    static (uint down, uint up) ButtonFlags(string b) => b switch
    {
        "left" => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
        "right" => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
        "middle" => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        _ => throw new UserError($"Unknown mouse button '{b}'"),
    };

    static INPUT Mouse(uint flags, uint data = 0, int dx = 0, int dy = 0) => new()
    {
        type = INPUT_MOUSE,
        u = new InputUnion { mi = new MOUSEINPUT { dx = dx, dy = dy, mouseData = data, dwFlags = flags } },
    };

    static INPUT Key(ushort vk, bool ext, bool up) => new()
    {
        type = INPUT_KEYBOARD,
        u = new InputUnion
        {
            ki = new KEYBDINPUT
            {
                wVk = vk,
                // Real scan codes too, some apps (games, remote desktop) only look at those.
                wScan = (ushort)MapVirtualKey(vk, 0),
                dwFlags = (ext ? KEYEVENTF_EXTENDEDKEY : 0) | (up ? KEYEVENTF_KEYUP : 0),
            },
        },
    };

    static INPUT Unicode(char c, bool up) => new()
    {
        type = INPUT_KEYBOARD,
        u = new InputUnion { ki = new KEYBDINPUT { wScan = c, dwFlags = KEYEVENTF_UNICODE | (up ? KEYEVENTF_KEYUP : 0) } },
    };

    static void Send(params INPUT[] inputs)
    {
        var sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf<INPUT>());
        // 0 sent usually means UIPI blocked it (an elevated window has focus) or the desktop is locked.
        if (sent != inputs.Length)
            throw new UserError("Windows blocked the input (an admin window or the lock screen has focus)");
    }
}
