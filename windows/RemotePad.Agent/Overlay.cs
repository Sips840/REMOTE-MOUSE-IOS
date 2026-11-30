using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace RemotePad;

// Laser dot, find-my-cursor rings and the blank screen. They all live on one STA thread with its own message
// loop, started on first use; callers post to it with BeginInvoke and never wait.
static class Overlay
{
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int x, y; }

    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern uint GetDpiForSystem();

    static readonly Color Red = Color.FromArgb(255, 40, 40);
    const int LaserTimeoutMs = 3000;
    const int FindMs = 1200;

    static readonly object gate = new();
    static Glow? laser, rings;
    static BlankForm? blank;

    static Bitmap? dot;
    static Color dotColor;
    static Point laserAt;
    static bool laserOn;
    static long laserSeen;

    static Bitmap? ringBmp;
    static long findStart;
    static System.Windows.Forms.Timer? laserTimer, ringTimer;

    // DPI aware process, so everything is in real pixels; scale the sizes like Windows scales its own UI.
    static float Scale => GetDpiForSystem() / 96f;

    static Control Ui
    {
        get
        {
            lock (gate)
            {
                if (laser != null) return laser;
                using var ready = new ManualResetEventSlim();
                Exception? failed = null;
                var t = new Thread(() =>
                {
                    Application.ThreadException += (_, e) => Log.Error($"Overlay failed: {e.Exception}");
                    try
                    {
                        var l = new Glow();
                        rings = new Glow();
                        _ = l.Handle;
                        _ = rings.Handle;
                        laserTimer = new System.Windows.Forms.Timer { Interval = 250 };
                        laserTimer.Tick += (_, _) =>
                        {
                            if (laserOn && Environment.TickCount64 - laserSeen > LaserTimeoutMs) HideLaser();
                        };
                        ringTimer = new System.Windows.Forms.Timer { Interval = 15 };
                        ringTimer.Tick += (_, _) => RingFrame();
                        laser = l;
                    }
                    catch (Exception ex)
                    {
                        failed = ex; // reported by the caller; without windows there's no loop to run
                        return;
                    }
                    finally
                    {
                        ready.Set();
                    }
                    Application.Run();
                }) { IsBackground = true, Name = "Overlay" };
                t.SetApartmentState(ApartmentState.STA);
                t.Start();
                ready.Wait();
                if (laser == null)
                {
                    Log.Error($"Overlay window failed: {failed}");
                    throw new UserError($"Couldn't create the overlay window: {failed?.Message}");
                }
                return laser;
            }
        }
    }

    static void Post(Action a) => Ui.BeginInvoke(a);

    // x, y are 0...1 of the primary screen; missing ones keep the last position (centre the first time).
    public static void Laser(bool on, double? x, double? y, string? color)
    {
        var c = ParseColor(color);
        Post(() =>
        {
            if (!on)
            {
                HideLaser();
                return;
            }
            var area = Screen.PrimaryScreen!.Bounds;
            if (!laserOn && laserAt == Point.Empty) laserAt = new Point(area.X + area.Width / 2, area.Y + area.Height / 2);
            if (x is double px) laserAt.X = area.X + (int)Math.Round(Math.Clamp(px, 0, 1) * (area.Width - 1));
            if (y is double py) laserAt.Y = area.Y + (int)Math.Round(Math.Clamp(py, 0, 1) * (area.Height - 1));
            laserSeen = Environment.TickCount64;

            if (dot == null || c != dotColor)
            {
                dot?.Dispose();
                dot = Dot(c);
                dotColor = c;
                laser!.Draw(dot, TopLeft(laserAt, dot));
            }
            laser!.Place(TopLeft(laserAt, dot));
            if (!laserOn)
            {
                laserOn = true;
                laserTimer!.Start();
            }
        });
    }

    public static void FindCursor() => Post(() =>
    {
        findStart = Environment.TickCount64;
        ringTimer!.Start();
        RingFrame();
    });

    public static void Blank(bool on) => Post(() =>
    {
        if (!on)
        {
            blank?.Close();
            return;
        }
        if (blank == null)
        {
            blank = new BlankForm();
            blank.FormClosed += (_, _) =>
            {
                blank = null;
                Log.Info("Blank screen closed");
            };
            blank.Show();
            blank.Bounds = Screen.PrimaryScreen!.Bounds; // again, in case WinForms rescaled it for DPI on create
        }
        // Focus so Esc on the laptop reaches it.
        WinList.Foreground(blank.Handle);
    });

    static void HideLaser()
    {
        laserOn = false;
        laserTimer?.Stop();
        laser?.Hide();
    }

    static Point TopLeft(Point center, Bitmap bmp) => new(center.X - bmp.Width / 2, center.Y - bmp.Height / 2);

    static Color ParseColor(string? s)
    {
        if (s is { Length: 7 } && s[0] == '#' && int.TryParse(s.AsSpan(1), System.Globalization.NumberStyles.HexNumber, null, out var rgb))
            return Color.FromArgb(255, (rgb >> 16) & 0xFF, (rgb >> 8) & 0xFF, rgb & 0xFF);
        return Red;
    }

    // A ~28 px dot with a soft glow around it and a hot white centre.
    static Bitmap Dot(Color c)
    {
        var core = 28 * Scale;
        var size = (int)Math.Ceiling(core * 3);
        var bmp = new Bitmap(size, size, PixelFormat.Format32bppArgb);
        using var g = Graphics.FromImage(bmp);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using (var path = new GraphicsPath())
        {
            path.AddEllipse(0, 0, size - 1, size - 1);
            using var glow = new PathGradientBrush(path)
            {
                CenterColor = Color.FromArgb(170, c),
                SurroundColors = new[] { Color.FromArgb(0, c) },
            };
            // Falls off faster than linear so the glow doesn't look like a flat disc.
            glow.Blend = new Blend { Factors = new[] { 0f, 0.15f, 0.45f, 1f }, Positions = new[] { 0f, 0.4f, 0.7f, 1f } };
            g.FillEllipse(glow, 0, 0, size - 1, size - 1);
        }
        var o = (size - core) / 2;
        using (var b = new SolidBrush(c)) g.FillEllipse(b, o, o, core, core);
        var hot = core * 0.45f;
        using (var b = new SolidBrush(Color.FromArgb(200, 255, 255, 255))) g.FillEllipse(b, (size - hot) / 2, (size - hot) / 2, hot, hot);
        return bmp;
    }

    // Three rings expanding out of the cursor one after another, fading as they grow.
    static void RingFrame()
    {
        var t = Environment.TickCount64 - findStart;
        if (t > FindMs)
        {
            ringTimer!.Stop();
            rings!.Hide();
            return;
        }
        var scale = Scale;
        var size = (int)Math.Ceiling(260 * scale);
        if (ringBmp == null || ringBmp.Width != size)
        {
            ringBmp?.Dispose();
            ringBmp = new Bitmap(size, size, PixelFormat.Format32bppArgb);
        }
        using (var g = Graphics.FromImage(ringBmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Color.Transparent);
            float c = size / 2f, min = 6 * scale, max = size / 2f - 8 * scale, width = 4 * scale;
            for (int i = 0; i < 3; i++)
            {
                var p = (t - i * 200) / 800.0;
                if (p is < 0 or > 1) continue;
                var r = (float)(min + (max - min) * (1 - Math.Pow(1 - p, 3)));
                var a = (int)(255 * (1 - p));
                // Dark halo under a bright ring so it shows on white pages and dark themes alike.
                using var halo = new Pen(Color.FromArgb(a / 3, 0, 0, 0), width + 4 * scale);
                using var pen = new Pen(Color.FromArgb(a, 255, 190, 0), width);
                g.DrawEllipse(halo, c - r, c - r, 2 * r, 2 * r);
                g.DrawEllipse(pen, c - r, c - r, 2 * r, 2 * r);
            }
        }
        GetCursorPos(out var cur);
        var at = TopLeft(new Point(cur.x, cur.y), ringBmp);
        rings!.Draw(ringBmp, at);
        rings.Place(at);
    }

    // Per pixel alpha window that ignores the mouse and never takes focus.
    class Glow : Form
    {
        [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx, cy; }

        [StructLayout(LayoutKind.Sequential, Pack = 1)]
        struct BLENDFUNCTION { public byte BlendOp, BlendFlags, SourceConstantAlpha, AlphaFormat; }

        [DllImport("user32.dll")]
        static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst, ref POINT dst, ref SIZE size, IntPtr hdcSrc,
            ref POINT src, uint key, ref BLENDFUNCTION blend, uint flags);
        [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr hwnd);
        [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr hwnd, IntPtr dc);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int cmd);
        [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
        [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
        [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
        [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);

        const int WS_EX_TOPMOST = 0x8, WS_EX_TRANSPARENT = 0x20, WS_EX_TOOLWINDOW = 0x80, WS_EX_LAYERED = 0x80000, WS_EX_NOACTIVATE = 0x8000000;
        const uint SWP_NOSIZE = 0x1, SWP_NOACTIVATE = 0x10, SWP_SHOWWINDOW = 0x40;
        const uint ULW_ALPHA = 2;
        const int SW_HIDE = 0;
        static readonly IntPtr HWND_TOPMOST = new(-1);

        public Glow()
        {
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None;
            TopMost = true;
        }

        protected override bool ShowWithoutActivation => true;

        protected override CreateParams CreateParams
        {
            get
            {
                var cp = base.CreateParams;
                cp.ExStyle |= WS_EX_TOPMOST | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_LAYERED | WS_EX_NOACTIVATE;
                return cp;
            }
        }

        // Sets the window's pixels. GetHbitmap hands back premultiplied alpha, which is what ULW_ALPHA wants.
        public void Draw(Bitmap bmp, Point at)
        {
            var screen = GetDC(IntPtr.Zero);
            var mem = CreateCompatibleDC(screen);
            var hbmp = bmp.GetHbitmap(Color.FromArgb(0));
            var old = SelectObject(mem, hbmp);
            try
            {
                var dst = new POINT { x = at.X, y = at.Y };
                var src = new POINT();
                var size = new SIZE { cx = bmp.Width, cy = bmp.Height };
                var blend = new BLENDFUNCTION { SourceConstantAlpha = 255, AlphaFormat = 1 }; // AC_SRC_OVER, AC_SRC_ALPHA
                UpdateLayeredWindow(Handle, screen, ref dst, ref size, mem, ref src, 0, ref blend, ULW_ALPHA);
            }
            finally
            {
                SelectObject(mem, old);
                DeleteObject(hbmp);
                DeleteDC(mem);
                ReleaseDC(IntPtr.Zero, screen);
            }
        }

        // Moves and shows without activating; re-asserting topmost keeps it above the blank screen and the taskbar.
        public void Place(Point at) => SetWindowPos(Handle, HWND_TOPMOST, at.X, at.Y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);

        public new void Hide() => ShowWindow(Handle, SW_HIDE);
    }

    // Plain black, on top of everything on the primary screen. It does take focus so Esc closes it.
    class BlankForm : Form
    {
        public BlankForm()
        {
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None;
            BackColor = Color.Black;
            TopMost = true;
            KeyPreview = true;
            Bounds = Screen.PrimaryScreen!.Bounds;
            Text = "RemotePad";
            KeyDown += (_, e) =>
            {
                if (e.KeyCode == Keys.Escape) Close();
            };
        }
    }
}
