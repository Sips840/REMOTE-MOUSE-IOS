using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace RemotePad;

// The tray icon and everything hanging off it. Lives on the main thread. The static methods are called from session,
// data and pipe threads and post their work over, so every NotifyIcon and form call happens on this thread.
class Tray : ApplicationContext
{
    public static readonly Color Back = Color.FromArgb(0x2B, 0x2E, 0x33);
    public static readonly Color Raised = Color.FromArgb(0x3A, 0x3E, 0x45);
    public static readonly Color Ink = Color.FromArgb(0xEC, 0xEC, 0xEC);
    public static readonly Color Dim = Color.FromArgb(0x9A, 0xA0, 0xA6);
    public static readonly Color Accent = Color.FromArgb(0xF0, 0x91, 0x3A);

    static readonly Font uiFont = new("Segoe UI", 10f);
    static readonly Font headFont = new("Segoe UI Semibold", 15f);
    static readonly Font pinFont = new("Segoe UI Semibold", 30f);

    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

    static volatile Tray? current;

    readonly Server server;
    readonly bool files;
    readonly Control ui = new();
    readonly NotifyIcon icon;
    readonly ToolStripMenuItem status, address, showPin, startup;
    Action? balloonClick;
    bool everConnected;
    DateTime? lostAt;
    Session? pinFor;
    string pinName = "", pinCode = "";
    PinWindow? pinWindow;
    AboutWindow? about;

    public Tray(Server server, bool files)
    {
        this.server = server;
        this.files = files;
        _ = ui.Handle; // the BeginInvoke target, created now so it belongs to this thread

        status = new ToolStripMenuItem { Enabled = false };
        address = new ToolStripMenuItem { Enabled = false };
        showPin = Item("Show pairing PIN", ShowPin);
        startup = Item("Start with Windows", ToggleStartup);
        var menu = new ContextMenuStrip { Renderer = new Dark(), ShowImageMargin = false, ShowCheckMargin = true };
        var panel = Item("Open RemotePad", Panel.Open);
        panel.Font = new Font(menu.Font, FontStyle.Bold); // the double click action
        menu.Items.AddRange(new ToolStripItem[]
        {
            panel,
            new ToolStripSeparator(),
            status,
            address,
            showPin,
            Item("Open received files", () => Open(Files.Received)),
            Item("Open screenshots", () => Open(Shots.Dir)),
            Item("Open log", OpenLog),
            new ToolStripSeparator(),
            startup,
            Item("Allow through firewall...", Firewall),
            Item("Forget paired phones...", Forget),
            new ToolStripSeparator(),
            Item("About RemotePad", ShowAbout),
            Item("Uninstall...", Uninstall),
            Item("Quit", ExitThread),
        });
        menu.Opening += (_, _) => Refresh();

        icon = new NotifyIcon { Icon = AppIcon(SystemInformation.SmallIconSize.Width), ContextMenuStrip = menu, Visible = true };
        icon.MouseDoubleClick += (_, e) =>
        {
            if (e.Button == MouseButtons.Left) Panel.Open();
        };
        icon.BalloonTipClicked += (_, _) => balloonClick?.Invoke();
        current = this;
        Refresh();
    }

    public static Icon AppIcon(int size)
    {
        using var s = typeof(Tray).Assembly.GetManifestResourceStream("app.ico")!;
        return new Icon(s, size, size);
    }

    static void Post(Action<Tray> a)
    {
        if (current is not Tray t) return;
        try
        {
            t.ui.BeginInvoke(() => a(t));
        }
        catch (InvalidOperationException) { } // quitting, the window is gone
    }

    public static void Paired(Session s) => Post(t => t.OnPaired(s));
    public static void Left(Session s) => Post(t => t.OnLeft(s));
    public static void PinAsked(Session s, string pin) => Post(t => t.OnPin(s, pin));
    public static void Note(string text) => Post(t => t.Balloon("RemotePad", text));
    public static void Quit() => Post(t => t.ExitThread());

    public static void Received(string name, string from) =>
        Post(t => t.Balloon("File received", $"{name} from {from}. Click to open the folder.", () => t.Open(Files.Received)));

    // A minute after start and still nobody.
    public static void NoPhoneYet(bool fresh)
    {
        Log.Say("No phone has connected yet. If the app can't find or reach this PC, Windows Firewall is the usual cause:");
        Log.Say($"use Allow through firewall in the tray menu, or allow TCP {Config.Current.Port} and {Config.Current.Port + 1} and UDP 5353.");
        if (fresh) FirewallHint();
    }

    public static void FirewallHint() => Post(t => t.Balloon("No phone yet?",
        "If the RemotePad app can't find or reach this PC, click here to allow RemotePad through Windows Firewall.", t.Firewall));

    public void Welcome(bool fresh) => Balloon(fresh ? "RemotePad is installed" : "RemotePad is running",
        "It lives here in the tray. Open RemotePad on your phone to connect; double click this icon for the control panel.");

    void OnPaired(Session s)
    {
        if (pinFor == s) ClosePin();
        // Not on every quick reconnect: the first time this run, or after the phone was gone for a while.
        var show = !everConnected || (lostAt is DateTime at && DateTime.UtcNow - at > TimeSpan.FromMinutes(1));
        everConnected = true;
        lostAt = null;
        Refresh();
        if (show) Balloon("Phone connected", $"{s.Name} is connected to this PC");
    }

    void OnLeft(Session s)
    {
        if (pinFor == s) ClosePin();
        if (server.Active == null) lostAt ??= DateTime.UtcNow;
        Refresh();
    }

    void OnPin(Session s, string pin)
    {
        pinFor = s;
        pinName = s.Name;
        pinCode = pin;
        ShowPin();
        Balloon("Pairing request", $"{s.Name} wants to pair. Type {Spaced(pin)} on your phone.", ShowPin);
    }

    void ShowPin()
    {
        if (pinFor == null) return;
        pinWindow?.Close();
        var w = new PinWindow(pinName, Spaced(pinCode));
        w.FormClosed += (_, _) =>
        {
            if (pinWindow == w) pinWindow = null;
        };
        pinWindow = w;
        w.Show();
    }

    void ClosePin()
    {
        pinFor = null;
        pinWindow?.Close();
    }

    static string Spaced(string pin) => pin.Length == 6 ? $"{pin[..3]} {pin[3..]}" : pin;

    // Off when notifications are turned off in the control panel; the PIN window still shows.
    void Balloon(string title, string text, Action? click = null)
    {
        if (!Config.Current.Notify) return;
        balloonClick = click;
        icon.ShowBalloonTip(5000, title, text, ToolTipIcon.None);
    }

    void Refresh()
    {
        var phone = server.Active?.Name;
        status.Text = phone != null ? $"Connected: {phone.Replace("&", "&&")}" : "Waiting for your phone";
        var ips = Program.Addresses().Select(a => a.Ip).Take(3).ToList();
        address.Text = ips.Count == 0 ? "No network connection" : $"This PC: {string.Join(", ", ips)}  port {Config.Current.Port}";
        showPin.Enabled = pinFor != null;
        startup.Checked = Setup.StartsWithWindows;
        var tip = phone != null ? $"RemotePad: connected to {phone}" : "RemotePad: waiting for your phone";
        icon.Text = tip.Length > 127 ? tip[..127] : tip;
        about?.Fill(Summary());
    }

    string Summary()
    {
        var phone = server.Active?.Name;
        var port = Config.Current.Port;
        var addrs = Program.Addresses();
        var lines = new List<string>
        {
            phone != null ? $"Connected: {phone}" : "Waiting for your phone",
            "",
            addrs.Count == 0 ? "No network connection" : "Address to type on the phone if it doesn't find this PC:",
        };
        lines.AddRange(addrs.Select(a => $"      {a.Ip}   ({a.Nic})"));
        lines.Add($"Ports: TCP {port} control, " + (files ? $"TCP {port + 1} files, " : "file transfer off, ") + "UDP 5353 discovery");
        lines.Add($"Paired phones: {Config.Current.Devices.Count}");
        lines.Add("");
        lines.Add($"Settings and logs: {Config.Dir}");
        lines.Add($"Program: {Setup.Self}");
        return string.Join("\n", lines);
    }

    void Open(string dir)
    {
        Directory.CreateDirectory(dir);
        Process.Start(new ProcessStartInfo(dir) { UseShellExecute = true })?.Dispose();
    }

    void OpenLog()
    {
        Log.Info("Log opened from the tray"); // makes sure today's file exists
        try
        {
            Process.Start(new ProcessStartInfo(Log.Today) { UseShellExecute = true })?.Dispose();
        }
        catch (Win32Exception)
        {
            Process.Start("notepad.exe", $"\"{Log.Today}\"")?.Dispose(); // nothing registered for .log
        }
    }

    void ToggleStartup()
    {
        Setup.SetStartup(!Setup.StartsWithWindows, Setup.Self);
        Refresh();
    }

    void Firewall()
    {
        var exe = Setup.IsInstalledCopy ? Setup.Exe : Setup.Self;
        // Off this thread: it sits behind a UAC prompt and waits for netsh.
        Task.Run(() => Note(Setup.Firewall(exe) ?? "Phones on your home network can reach RemotePad now"));
    }

    void Forget()
    {
        var yes = new TaskDialogButton("Forget");
        var page = Setup.Page("Forget paired phones?",
            $"Every paired phone ({Config.Current.Devices.Count}) has to pair again with a PIN. The one connected now is disconnected.",
            yes, TaskDialogButton.Cancel);
        page.DefaultButton = TaskDialogButton.Cancel;
        if (TaskDialog.ShowDialog(page) != yes) return;
        var n = Config.ForgetAll();
        Log.Say($"Forgot {n} paired device(s); every phone has to pair again");
        server.Active?.Kick("This PC forgot its paired phones, pair again");
        Refresh();
    }

    void Uninstall()
    {
        if (Setup.Uninstall()) ExitThread();
    }

    void ShowAbout()
    {
        if (about == null)
        {
            about = new AboutWindow();
            about.FormClosed += (_, _) => about = null;
            about.Fill(Summary());
        }
        about.Show();
        about.Activate();
    }

    protected override void ExitThreadCore()
    {
        current = null;
        icon.Visible = false;
        icon.Dispose();
        pinWindow?.Close();
        about?.Close();
        base.ExitThreadCore();
    }

    static ToolStripMenuItem Item(string text, Action click)
    {
        var item = new ToolStripMenuItem(text);
        item.Click += (_, _) => click();
        return item;
    }

    // Windows 11 only (rounded corners, dark title bar); Windows 10 says no and the window just stays square and light.
    static void Dwm(IntPtr hwnd, int attr, int value) => DwmSetWindowAttribute(hwnd, attr, ref value, sizeof(int));

    // Bottom right, on top, and never takes focus, so a game in front keeps the keyboard.
    class PinWindow : Form
    {
        const int WS_EX_TOPMOST = 0x8, WS_EX_TOOLWINDOW = 0x80, WS_EX_NOACTIVATE = 0x8000000;
        const int DWMWA_WINDOW_CORNER_PREFERENCE = 33, DWMWCP_ROUND = 2;

        readonly string phone, code;
        readonly Rectangle closeBox;
        bool overClose;

        public PinWindow(string phone, string code)
        {
            this.phone = phone;
            this.code = code;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None;
            // On top through WS_EX_TOPMOST below; the TopMost property would activate the window when shown.
            DoubleBuffered = true;
            BackColor = Back;
            Text = "RemotePad PIN";
            Size = new Size(S(340), S(176));
            var area = Screen.PrimaryScreen!.WorkingArea;
            Location = new Point(area.Right - Width - S(16), area.Bottom - Height - S(16));
            closeBox = new Rectangle(Width - S(42), S(8), S(34), S(34));
        }

        int S(int px) => (int)Math.Round(px * DeviceDpi / 96.0);

        protected override bool ShowWithoutActivation => true;

        protected override CreateParams CreateParams
        {
            get
            {
                var cp = base.CreateParams;
                cp.ExStyle |= WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
                return cp;
            }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            Dwm(Handle, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            const TextFormatFlags centre = TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding;

            using (var ring = new Pen(Accent, S(3))) g.DrawEllipse(ring, S(18), S(18), S(13), S(13));
            TextRenderer.DrawText(g, $"Pairing with {phone}", uiFont, new Rectangle(S(42), S(10), Width - S(90), S(30)), Dim,
                TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);

            // Each digit in its own cell so they sit evenly spaced, with a wider gap between the two halves.
            int cell = S(34), gap = S(20);
            var x = (Width - code.Sum(ch => ch == ' ' ? gap : cell)) / 2;
            foreach (var ch in code)
            {
                if (ch != ' ') TextRenderer.DrawText(g, ch.ToString(), pinFont, new Rectangle(x, S(46), cell, S(72)), Ink, centre);
                x += ch == ' ' ? gap : cell;
            }
            TextRenderer.DrawText(g, "Type this on your phone", uiFont, new Rectangle(0, S(124), Width, S(32)), Dim, centre);

            if (overClose)
            {
                using var hover = new SolidBrush(Raised);
                g.FillEllipse(hover, closeBox);
            }
            using var pen = new Pen(overClose ? Ink : Dim, S(2));
            int m = S(12);
            g.DrawLine(pen, closeBox.Left + m, closeBox.Top + m, closeBox.Right - m, closeBox.Bottom - m);
            g.DrawLine(pen, closeBox.Right - m, closeBox.Top + m, closeBox.Left + m, closeBox.Bottom - m);
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            var over = closeBox.Contains(e.Location);
            if (over == overClose) return;
            overClose = over;
            Invalidate();
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            if (!overClose) return;
            overClose = false;
            Invalidate();
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (e.Button == MouseButtons.Left && closeBox.Contains(e.Location)) Close();
        }
    }

    class AboutWindow : Form
    {
        const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;

        readonly Label body;

        public AboutWindow()
        {
            Text = "About RemotePad";
            Icon = AppIcon(32);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleMode = AutoScaleMode.None;
            AutoSize = true;
            AutoSizeMode = AutoSizeMode.GrowAndShrink;
            BackColor = Back;
            ForeColor = Ink;
            Font = uiFont;
            Padding = new Padding(S(22));

            var logo = new PictureBox { Image = AppIcon(48).ToBitmap(), SizeMode = PictureBoxSizeMode.AutoSize, Margin = new Padding(0, 0, S(12), 0) };
            var title = new Label { Text = $"RemotePad {Setup.Version}", Font = headFont, ForeColor = Accent, AutoSize = true, Anchor = AnchorStyles.Left };
            var head = Flow(FlowDirection.LeftToRight, logo, title);
            head.Margin = new Padding(0, 0, 0, S(14));
            body = new Label { AutoSize = true, MaximumSize = new Size(S(560), 0), UseMnemonic = false, Margin = new Padding(0, 0, 0, S(18)) };
            var close = Flat("Close", Close);
            var buttons = Flow(FlowDirection.LeftToRight, Flat("Open settings folder", () => Open(Config.Dir)), close);
            Controls.Add(Flow(FlowDirection.TopDown, head, body, buttons));
            CancelButton = close;
        }

        int S(int px) => (int)Math.Round(px * DeviceDpi / 96.0);

        public void Fill(string text) => body.Text = text;

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            Dwm(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, 1);
        }

        static void Open(string dir) => Process.Start(new ProcessStartInfo(dir) { UseShellExecute = true })?.Dispose();

        static FlowLayoutPanel Flow(FlowDirection dir, params Control[] items)
        {
            var p = new FlowLayoutPanel { FlowDirection = dir, AutoSize = true, WrapContents = false, Margin = Padding.Empty };
            p.Controls.AddRange(items);
            return p;
        }

        Button Flat(string text, Action click)
        {
            var b = new Button
            {
                Text = text,
                AutoSize = true,
                FlatStyle = FlatStyle.Flat,
                BackColor = Raised,
                ForeColor = Ink,
                UseVisualStyleBackColor = false,
                Padding = new Padding(S(10), S(3), S(10), S(3)),
                Margin = new Padding(0, 0, S(8), 0),
            };
            b.FlatAppearance.BorderColor = Raised;
            b.FlatAppearance.MouseOverBackColor = Color.FromArgb(0x4A, 0x4F, 0x57);
            b.Click += (_, _) => click();
            return b;
        }
    }

    // Charcoal menu to match the app; the stock one is light grey.
    class Dark : ToolStripProfessionalRenderer
    {
        public Dark() : base(new Colors()) => RoundedEdges = false;

        protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
        {
            e.TextColor = e.Item.Enabled ? Ink : Dim;
            base.OnRenderItemText(e);
        }

        // The stock tick is black and disappears on charcoal.
        protected override void OnRenderItemCheck(ToolStripItemImageRenderEventArgs e)
        {
            var r = e.ImageRectangle;
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using var pen = new Pen(Accent, Math.Max(2f, r.Height / 8f));
            e.Graphics.DrawLines(pen, new PointF[]
            {
                new(r.Left + r.Width * 0.2f, r.Top + r.Height * 0.52f),
                new(r.Left + r.Width * 0.42f, r.Top + r.Height * 0.74f),
                new(r.Left + r.Width * 0.8f, r.Top + r.Height * 0.3f),
            });
        }

        protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e)
        {
            var y = e.Item.Height / 2;
            using var pen = new Pen(Raised);
            e.Graphics.DrawLine(pen, 8, y, e.Item.Width - 8, y);
        }

        class Colors : ProfessionalColorTable
        {
            public override Color ToolStripDropDownBackground => Back;
            public override Color ImageMarginGradientBegin => Back;
            public override Color ImageMarginGradientMiddle => Back;
            public override Color ImageMarginGradientEnd => Back;
            public override Color MenuBorder => Raised;
            public override Color MenuItemBorder => Raised;
            public override Color MenuItemSelected => Raised;
            public override Color MenuItemSelectedGradientBegin => Raised;
            public override Color MenuItemSelectedGradientEnd => Raised;
            public override Color CheckBackground => Back;
            public override Color CheckSelectedBackground => Raised;
            public override Color CheckPressedBackground => Raised;
        }
    }
}
