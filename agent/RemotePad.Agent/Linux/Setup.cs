using System.Runtime.InteropServices;
using System.Text;

namespace RemotePad;

// Installing, updating and uninstalling, all for the current user: the program goes to ~/.local/lib/remotepad,
// with a `remotepad` command in ~/.local/bin, an app menu entry and an XDG autostart entry. The one step that
// needs root (the udev rule that gives the logged in user /dev/uinput, plus the firewall) runs once through
// pkexec or sudo. Settings and pairings in ~/.config/RemotePad are never touched here, so phones stay paired.
static class Setup
{
    public const UnixFileMode Runnable = UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute
        | UnixFileMode.GroupRead | UnixFileMode.GroupExecute | UnixFileMode.OtherRead | UnixFileMode.OtherExecute;

    const string Rule = "/etc/udev/rules.d/60-remotepad-uinput.rules";

    public static string Dir => Path.Combine(Xdg.Home, ".local", "lib", "remotepad");
    public static string Exe => Path.Combine(Dir, "remotepad");
    static string Link => Path.Combine(Xdg.Home, ".local", "bin", "remotepad");
    static string Autostart => Path.Combine(Xdg.ConfigHome, "autostart", "remotepad.desktop");
    static string MenuEntry => Path.Combine(Xdg.DataHome, "applications", "remotepad.desktop");
    public static string IconDir => Path.Combine(Xdg.DataHome, "icons");
    public static string IconFile => IconPath(256);
    // The tray sizes plus the big one for the app menu and notifications, all from app.ico.
    static readonly int[] iconSizes = { 22, 24, 32, 48, 256 };
    static string VersionFile => Path.Combine(Dir, "version");
    static string LockPath => Path.Combine(Xdg.RuntimeDir ?? Config.Dir, "remotepad.lock");
    static string Output => Path.Combine(Log.Dir, "output.log");

    public static string Self => Environment.ProcessPath ?? Path.Combine(AppContext.BaseDirectory, "remotepad");
    public static string Version => typeof(Setup).Assembly.GetName().Version?.ToString(3) ?? "?";
    public static bool IsInstalledCopy => Path.GetFullPath(Self) == Path.GetFullPath(Exe);

    // `dotnet remotepad.dll` has nothing to install.
    public static bool CanInstall => Path.GetFileNameWithoutExtension(Self) != "dotnet";

    public static bool Interactive => !Console.IsInputRedirected && !Console.IsOutputRedirected;

    public static bool StartsAtLogin => File.Exists(Autostart);

    [DllImport("libc", SetLastError = true)] static extern int access(string path, int mode);

    public static bool InputAllowed => access("/dev/uinput", 2) == 0;

    static FileStream? lockFile;

    // One RemotePad per user. FileShare.None is an flock on Linux, which goes away with the process.
    public static bool Lock()
    {
        try
        {
            lockFile = new FileStream(LockPath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
            return true;
        }
        catch (IOException)
        {
            return false;
        }
    }

    public static bool Running()
    {
        if (lockFile != null) return true;
        try
        {
            using var _ = new FileStream(LockPath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
            return false;
        }
        catch (IOException)
        {
            return true;
        }
    }

    static void Say(string text = "") => Console.WriteLine(text);

    static bool Yes(string question, bool def)
    {
        Console.Write($"{question} {(def ? "[Y/n]" : "[y/N]")} ");
        var answer = Console.ReadLine()?.Trim().ToLowerInvariant();
        return string.IsNullOrEmpty(answer) ? def : answer is "y" or "yes";
    }

    static string? InstalledVersion() => File.Exists(VersionFile) ? File.ReadAllText(VersionFile).Trim() : null;

    // First start of a downloaded remotepad in a terminal. True = carry on and run from here, false = done.
    public static bool Offer(string[] args)
    {
        if (File.Exists(Exe))
        {
            Say($"RemotePad {InstalledVersion() ?? "(unknown version)"} is installed. Replace it with this copy ({Version})? Your phones stay paired.");
            if (!Yes("Update?", true)) return true;
        }
        else
        {
            Say("Install RemotePad for your user? It then runs in the background, starts when you log in and shows up in the app menu.");
            if (!Yes("Install? (n runs it once from here)", true)) return true;
        }
        Install(args, args.Contains("--with-helpers"));
        return false;
    }

    // Everything --install does. args are passed on to the installed copy (--port, --forget-all).
    public static int Install(string[] args, bool withHelpers)
    {
        var update = File.Exists(Exe);
        Say(update ? $"Updating RemotePad to {Version}" : $"Installing RemotePad {Version} for {Environment.UserName}");
        if (Running())
        {
            Say("  Stopping the RemotePad that's running...");
            if (!QuitRunning())
            {
                Say("  It didn't stop. Quit it (pkill -x remotepad) and run remotepad --install again.");
                return 1;
            }
        }
        try
        {
            CopySelf();
            Say($"  Program: {Exe}");

            Directory.CreateDirectory(Path.GetDirectoryName(Link)!);
            Delete(Link);
            File.CreateSymbolicLink(Link, Exe);
            var onPath = (Environment.GetEnvironmentVariable("PATH") ?? "").Split(':').Contains(Path.GetDirectoryName(Link));
            Say($"  Command: {Link}" + (onPath ? "" : " (~/.local/bin isn't on your PATH yet; it usually is after logging in again)"));

            WriteIcon();
            Write(MenuEntry, Entry(Exe, "Utility;", "remote;mouse;trackpad;keyboard;phone;"));
            Say($"  App menu entry: {MenuEntry}");
            Say($"  {SetStartup(true, Exe)}");
            if (Config.Current.SendTo && SendTo.Create(Exe))
                Say("  Send to RemotePad: right click files in Files (Scripts), Nemo, Caja or Dolphin");
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            Log.Error($"Install failed: {ex}");
            Say($"Install failed: {ex.Message}");
            return 1;
        }
        Log.Say(update ? $"Updated to {Version} in {Dir}" : $"Installed {Version} in {Dir}");

        var pm = Helpers.Manager;
        var pkgs = PickHelpers(pm, withHelpers);
        var rule = !File.Exists(Rule);
        if (rule || pkgs.Count > 0) Privileged(Config.Current.Port, rule, pm, pkgs);
        if (!rule) Say(InputAllowed ? "  Mouse and keyboard permission: already set up"
            : "  Mouse and keyboard permission: set up, it takes effect after you log out and back in");

        var pass = args.Where(a => a is not ("--install" or "--portable" or "--background" or "--with-helpers")).ToList();
        if (!update) pass.Add("--installed");
        if (!StartBackground(Exe, pass))
        {
            Say("Couldn't start it in the background; run remotepad from the app menu.");
            return 1;
        }
        Say();
        Say("RemotePad is running in the background and will start by itself when you log in.");
        var tray = Tray.HasWatcher();
        if (tray == true) Say($"Its icon is in {Tray.Where}; click it for the menu.");
        if (tray == false) Say("This desktop shows no tray icons (GNOME without the AppIndicator extension), so it works through notifications.");
        Say("Open RemotePad on your phone and pick this laptop. The pairing PIN pops up as a notification");
        Say($"(and is in the log, {Log.Dir}).");
        Say("remotepad --status shows the address and paired phones; remotepad --uninstall removes it.");
        return 0;
    }

    // Asks the running copy to quit over the pipe and waits for it to let go of the lock.
    static bool QuitRunning()
    {
        try
        {
            SendTo.Ask(new[] { "::quit" }).GetAwaiter().GetResult();
        }
        catch (Exception ex) when (ex is IOException or OperationCanceledException or UnauthorizedAccessException)
        {
            Log.Warn($"Couldn't ask the running RemotePad to quit: {ex.Message}");
        }
        for (int i = 0; i < 40; i++)
        {
            if (!Running()) return true;
            Thread.Sleep(250);
        }
        return false;
    }

    // The published program is one file; a plain build folder needs its dlls too. Written next to the target and
    // renamed over it, which works even while the old binary is still mapped by a process on its way out.
    static void CopySelf()
    {
        Directory.CreateDirectory(Dir);
        var from = AppContext.BaseDirectory;
        if (!File.Exists(Path.Combine(from, "remotepad.dll")))
        {
            Copy(Self, Exe);
        }
        else
        {
            foreach (var src in Directory.GetFiles(from, "*", SearchOption.AllDirectories))
            {
                var dst = Path.Combine(Dir, Path.GetRelativePath(from, src));
                Directory.CreateDirectory(Path.GetDirectoryName(dst)!);
                Copy(src, dst);
            }
        }
        File.SetUnixFileMode(Exe, Runnable);
        File.WriteAllText(VersionFile, Version + "\n");
    }

    static void Copy(string src, string dst)
    {
        if (Path.GetFullPath(src) == Path.GetFullPath(dst)) return;
        var tmp = dst + ".new";
        File.Copy(src, tmp, overwrite: true);
        File.Move(tmp, dst, overwrite: true);
    }

    public static string IconPath(int size) => Path.Combine(IconDir, "hicolor", $"{size}x{size}", "apps", "remotepad.png");

    // The PNGs out of app.ico into the user's hicolor theme, for the menu entry, notifications and the tray icon.
    static void WriteIcon()
    {
        foreach (var size in iconSizes)
        {
            if (AppIcon.Png(size) is not byte[] png) continue;
            Directory.CreateDirectory(Path.GetDirectoryName(IconPath(size))!);
            File.WriteAllBytes(IconPath(size), png);
        }
    }

    // Quoting for the Exec line of a .desktop file: double quotes with \ escapes, and every \ doubled once more
    // because the whole value is itself an escaped string.
    public static string Quote(string arg)
    {
        if (arg.All(c => char.IsAsciiLetterOrDigit(c) || "/._-+,@%=:".Contains(c))) return arg;
        var sb = new StringBuilder("\"");
        foreach (var c in arg)
        {
            if (c is '"' or '`' or '$' or '\\') sb.Append('\\');
            sb.Append(c);
        }
        return sb.Append('"').ToString().Replace("\\", "\\\\");
    }

    static string Entry(string exe, string? categories, string? keywords, bool autostart = false) => $"""
        [Desktop Entry]
        Type=Application
        Name=RemotePad
        GenericName=Phone remote
        Comment=Use your phone as a trackpad, keyboard and remote for this laptop
        Exec={Quote(exe)} {(autostart ? "--background" : "--panel")}
        Icon={IconFile}
        Terminal=false
        StartupNotify=false
        {(categories != null ? $"Categories={categories}\n" : "")}{(keywords != null ? $"Keywords={keywords}\n" : "")}{(autostart ? "X-GNOME-Autostart-enabled=true\n" : "")}
        """;

    // File.Delete throws when the folder isn't there. A dangling symlink counts as there.
    public static void Delete(string path)
    {
        if (File.Exists(path) || new FileInfo(path).LinkTarget != null) File.Delete(path);
    }

    static void Write(string path, string text)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, text);
    }

    // --startup on|off: the XDG autostart entry every desktop reads at login.
    public static string SetStartup(bool on, string exe)
    {
        string msg;
        if (on)
        {
            Write(Autostart, Entry(exe, null, null, autostart: true));
            msg = $"Starts when you log in: {Autostart}";
        }
        else
        {
            Delete(Autostart);
            msg = "RemotePad won't start at login anymore";
        }
        Log.Say(msg);
        return msg;
    }

    // Detached from this terminal (setsid) with its output in the log folder, so closing the terminal doesn't
    // take it along.
    public static bool StartBackground(string exe, IEnumerable<string> args)
    {
        Directory.CreateDirectory(Log.Dir);
        var argv = new List<string> { "-c", "out=\"$1\"; shift; exec \"$@\" </dev/null >>\"$out\" 2>&1", "sh", Output, exe, "--background" };
        argv.AddRange(args);
        if (Tool.Has("setsid")) return Tool.Wait("setsid", argv.Prepend("/bin/sh").Prepend("-f"), null, 10_000) == 0;
        return Tool.Start("/bin/sh", argv.ToArray());
    }

    // The root part, as one fixed script so there's one password prompt. $1 / $2 are the two ports, $3 is 1 to set
    // up uinput and the firewall, $4 the package manager and the rest packages from the Helpers table. Packages
    // that fail don't fail the script; all at once first, then one by one so one bad name doesn't sink the others.
    const string RootScript = """
        p1=$1; p2=$2; rule=$3; pm=$4; shift 4
        rc=0
        if [ "$rule" = 1 ]; then
          (
            set -e
            echo 'KERNEL=="uinput", SUBSYSTEM=="misc", TAG+="uaccess", OPTIONS+="static_node=uinput"' > /etc/udev/rules.d/60-remotepad-uinput.rules
            echo uinput > /etc/modules-load.d/remotepad.conf
            modprobe uinput || echo "modprobe uinput failed (it may be built into the kernel)"
            udevadm control --reload-rules
            udevadm trigger --name-match=uinput || udevadm trigger --subsystem-match=misc
            if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q 'Status: active'; then
              ufw allow "$p1:$p2/tcp" comment RemotePad
              ufw allow 5353/udp comment mDNS
              echo "ufw: allowed TCP $p1-$p2 and UDP 5353"
            elif command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
              firewall-cmd --permanent --add-port="$p1-$p2/tcp"
              firewall-cmd --permanent --add-service=mdns
              firewall-cmd --reload
              echo "firewalld: allowed TCP $p1-$p2 and mDNS in the default zone"
            else
              echo "No active ufw or firewalld, no firewall change needed"
            fi
          ) || rc=1
        fi
        add() {
          case "$pm" in
            apt) DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends -o DPkg::Lock::Timeout=120 "$@" ;;
            dnf) dnf install -y --setopt=install_weak_deps=False "$@" ;;
            pacman) pacman -S --needed --noconfirm "$@" ;;
            *) return 1 ;;
          esac
        }
        if [ $# -gt 0 ] && ! add "$@"; then
          if [ "$pm" = apt ]; then apt-get update -q || true; fi
          failed=""
          for p in "$@"; do add "$p" || failed="$failed $p"; done
          if [ -n "$failed" ]; then echo "Couldn't install:$failed"; fi
        fi
        exit $rc
        """;

    const string RootRemoveScript = """
        rm -f /etc/udev/rules.d/60-remotepad-uinput.rules /etc/modules-load.d/remotepad.conf
        udevadm control --reload-rules || true
        if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q 'Status: active'; then
          ufw delete allow "$1:$2/tcp" || true
        elif command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
          firewall-cmd --permanent --remove-port="$1-$2/tcp" || true
          firewall-cmd --reload || true
        fi
        """;

    static bool AsRoot(string script, IEnumerable<string> args, int timeoutMs = 300_000)
    {
        var runner = Tool.Has("pkexec") && (Interactive || Xdg.X11 || Xdg.Wayland) ? "pkexec" : Tool.Has("sudo") ? "sudo" : null;
        if (Environment.UserName == "root") runner = null;
        var argv = new[] { "/bin/sh", "-c", script, "sh" }.Concat(args).ToArray();
        var code = runner == null ? Tool.Wait("/bin/sh", argv[1..], null, timeoutMs) : Tool.Wait(runner, argv, null, timeoutMs);
        return code == 0;
    }

    // The missing helper packages the user wants installed in the root step (yes by default in a terminal,
    // --with-helpers otherwise). Empty when there's nothing to do or no known package manager.
    static List<string> PickHelpers(string? pm, bool withHelpers)
    {
        var pkgs = Helpers.Packages(pm);
        if (pkgs.Count == 0) return pkgs;
        Say("  Helper tools that make more features work aren't installed yet:");
        foreach (var line in Helpers.Describe(pm)) Say($"    - {line}");
        if (pm == null)
        {
            Say($"  Install them with your package manager, for example: {Helpers.Command(null, pkgs)}");
            return new();
        }
        if (Interactive ? Yes("  Install them now (same password prompt as below)?", true) : withHelpers) return pkgs;
        Say($"  Skipped. Later: {Helpers.Command(pm, pkgs)}" + (Interactive ? "" : " (or remotepad --install --with-helpers)"));
        return new();
    }

    static void Privileged(int port, bool rule, string? pm, List<string> pkgs)
    {
        Say("  One step needs administrator rights, so you'll be asked for your password once. It:");
        if (rule)
        {
            Say($"    - adds {Rule}, which lets the logged in user");
            Say("      create a virtual mouse and keyboard (/dev/uinput); that's how RemotePad moves the pointer and types,");
            Say("      on X11 and Wayland alike");
            Say("    - loads the uinput kernel module now and at every boot (/etc/modules-load.d/remotepad.conf)");
            Say($"    - if ufw or firewalld is active, allows TCP {port}-{port + 1} (RemotePad) and UDP 5353 (so the phone finds the laptop)");
        }
        if (pkgs.Count > 0) Say($"    - installs {string.Join(' ', pkgs)} with {pm}");
        var ok = AsRoot(RootScript, new[] { port.ToString(), (port + 1).ToString(), rule ? "1" : "0", pm ?? "none" }.Concat(pkgs),
            pkgs.Count > 0 ? 1_200_000 : 300_000);
        if (pkgs.Count > 0)
        {
            if (Helpers.StillMissing() is string still)
            {
                Log.Warn($"Helper tools still missing after installing {string.Join(' ', pkgs)}: {still}");
                Say($"  Helper tools still missing: {still}. Try again later: {Helpers.Command(pm, Helpers.Packages(pm))}");
            }
            else Say("  Helper tools: installed");
        }
        if (!rule) return;
        if (!ok)
        {
            Say("  That step didn't run (cancelled or failed). Everything except mouse and keyboard control works;");
            Say("  run remotepad --install again to retry it.");
            return;
        }
        for (int i = 0; i < 12 && !InputAllowed; i++) Thread.Sleep(250);
        Say(InputAllowed ? "  Mouse and keyboard control: ready"
            : "  Mouse and keyboard control: set up, it takes effect after you log out and back in");
    }

    public static int Uninstall()
    {
        Say("Uninstalling RemotePad");
        if (Running() && !QuitRunning()) Say("  The running RemotePad didn't quit; it stays until you log out.");
        foreach (var f in new[] { Autostart, MenuEntry, Link }.Concat(iconSizes.Select(IconPath))) Delete(f);
        SendTo.Remove();
        Say("  Removed the login start, app menu entry, command and Send to entries");

        if (File.Exists(Rule) && Interactive
            && Yes("  Also remove the mouse and keyboard permission rule and the firewall opening? (asks for your password)", false))
            Say(AsRoot(RootRemoveScript, new[] { Config.Current.Port.ToString(), (Config.Current.Port + 1).ToString() }) ? "  Removed" : "  Not removed");
        var wipe = Interactive && Yes($"  Also delete settings, paired phones and logs ({Config.Dir})?", false);
        if (Directory.Exists(Dir)) Directory.Delete(Dir, true);
        Log.Say("Uninstalled");
        if (wipe)
        {
            foreach (var d in new[] { Config.Dir, Path.Combine(Xdg.DataHome, "RemotePad"), Path.Combine(Xdg.StateHome, "RemotePad") })
            {
                if (Directory.Exists(d)) Directory.Delete(d, true);
            }
            Say("  Settings, pairings, screenshots and logs deleted");
        }
        Say($"Done. Files received from the phone stay in {Path.Combine(Files.Downloads, "RemotePad")}.");
        return 0;
    }

    public static int Status()
    {
        string? answer = null;
        if (Running())
        {
            try
            {
                answer = SendTo.Ask(new[] { "::status" }).GetAwaiter().GetResult();
            }
            catch (Exception ex) when (ex is IOException or OperationCanceledException or UnauthorizedAccessException)
            {
                answer = $"not answering ({ex.Message})";
            }
        }
        var port = Config.Current.Port;
        Say($"RemotePad {Version}");
        Say($"Running: {(Running() ? $"yes, {answer ?? "not answering"}" : "no")}");
        Say(File.Exists(Exe) ? $"Installed: {Exe} {InstalledVersion()}, starts at login: {(StartsAtLogin ? "yes" : "no")}" : "Installed: no (remotepad --install)");
        var addrs = Program.Addresses();
        Say(addrs.Count == 0 ? "Address: no network connection" : "Address for the phone:");
        foreach (var (ip, nic) in addrs) Say($"    {ip}:{port}   ({nic})");
        Say($"Ports: TCP {port} control, TCP {port + 1} files, UDP 5353 discovery");
        var phones = Config.Current.Devices;
        Say($"Paired phones: {phones.Count}{(phones.Count > 0 ? " (" + string.Join(", ", phones.Select(d => d.Name)) + ")" : "")}");
        Say($"Mouse and keyboard: {(InputAllowed ? "ready" : "not allowed yet, run remotepad --install")}");
        Say("Tray icon: " + Tray.HasWatcher() switch
        {
            true => $"in {Tray.Where}",
            false => "none, this desktop has no tray (on GNOME: turn on the AppIndicator extension)",
            null => "can't tell (no desktop session here)",
        });
        Say($"Session: {(Xdg.Wayland ? "Wayland" : Xdg.X11 ? "X11" : "none")} {string.Join(':', Xdg.Desktops)}");
        string[] tools = { "playerctl", "pactl", "wpctl", "wl-copy", "xclip", "xsel", "wtype", "xdotool", "wmctrl", "notify-send",
            "avahi-publish-service", "grim", "gnome-screenshot", "spectacle", "scrot", "magick", "convert", "gio", "xdg-open" };
        Say($"Optional tools found: {string.Join(' ', tools.Where(Tool.Has))}");
        Helpers.Report(Say);
        Say($"Settings: {Config.Dir}");
        Say($"Logs: {Log.Dir}");
        return 0;
    }
}
