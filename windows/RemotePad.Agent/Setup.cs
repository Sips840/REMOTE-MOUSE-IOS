using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32;

namespace RemotePad;

// Installing, updating and uninstalling. No installer: RemotePad.exe copies itself to
// %LOCALAPPDATA%\Programs\RemotePad, which needs no admin rights. Settings and pairings in %APPDATA%\RemotePad
// are never touched here, so phones stay paired across updates.
static class Setup
{
    public const string MutexName = @"Local\RemotePad.Agent";
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const int Cancelled = 1223; // ERROR_CANCELLED: said no to UAC

    public static string Dir => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "RemotePad");
    public static string Exe => Path.Combine(Dir, "RemotePad.exe");
    static string StartMenuLink => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "RemotePad.lnk");

    public static string Self => Environment.ProcessPath ?? Path.Combine(AppContext.BaseDirectory, "RemotePad.exe");
    public static string Version => typeof(Setup).Assembly.GetName().Version?.ToString(3) ?? "?";

    public static bool IsInstalledCopy => string.Equals(Path.GetFullPath(Self), Path.GetFullPath(Exe), StringComparison.OrdinalIgnoreCase);

    // `dotnet RemotePad.dll` has nothing to install.
    public static bool CanInstall => !Path.GetFileNameWithoutExtension(Self).Equals("dotnet", StringComparison.OrdinalIgnoreCase);

    static string? cleanup;

    public static bool Running()
    {
        if (!Mutex.TryOpenExisting(MutexName, out var m)) return false;
        m.Dispose();
        return true;
    }

    // First start of a downloaded RemotePad.exe. True = carry on and run from here, false = this process is done.
    public static bool Offer(string[] args)
    {
        var installed = File.Exists(Exe);
        var install = new TaskDialogButton(installed ? "Update" : "Install");
        var once = new TaskDialogButton("Just run this once");
        var page = Page(installed ? "Update RemotePad?" : "Install RemotePad?",
            installed
                ? $"RemotePad {InstalledVersion()} is installed on this PC. Replace it with this copy ({Version})? Your phones stay paired."
                : "It will live in your system tray and start with Windows.",
            install, once);
        page.DefaultButton = install;
        var picked = TaskDialog.ShowDialog(page);
        if (picked == once) return true;
        if (picked == install) Install(installed, args);
        return false;
    }

    static string InstalledVersion()
    {
        var v = FileVersionInfo.GetVersionInfo(Exe);
        return $"{v.FileMajorPart}.{v.FileMinorPart}.{v.FileBuildPart}";
    }

    static void Install(bool update, string[] args)
    {
        if (Running() && !QuitRunning())
        {
            Tell("The RemotePad that's running didn't close. Right click its tray icon, choose Quit, then try again.", TaskDialogIcon.Error);
            return;
        }
        try
        {
            CopySelf();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            Log.Error($"Install failed: {ex}");
            Tell($"Couldn't copy RemotePad to {Dir}: {ex.Message}", TaskDialogIcon.Error);
            return;
        }
        SetStartup(true, Exe);
        try
        {
            Link(StartMenuLink, Exe, "", "Use your phone as a trackpad and remote for this PC");
        }
        catch (Exception ex)
        {
            Log.Warn($"Couldn't create the Start menu shortcut: {ex.Message}");
        }
        if (Config.Current.SendTo) SendTo.Create(Exe);
        Log.Say(update ? $"Updated to {Version} in {Dir}" : $"Installed {Version} in {Dir}");

        // Same rule path as before on an update, so only a fresh install asks.
        if (!update) AskFirewall(Exe);

        var psi = new ProcessStartInfo(Exe) { WorkingDirectory = Dir, UseShellExecute = false };
        foreach (var a in args) psi.ArgumentList.Add(a); // --port, --forget-all go along
        if (!update) psi.ArgumentList.Add("--installed");
        Process.Start(psi)?.Dispose();
    }

    // Asks the running copy to quit over the pipe and waits for it to let go of the mutex.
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
        using var m = new Mutex(false, MutexName);
        try
        {
            if (!m.WaitOne(TimeSpan.FromSeconds(10))) return false;
        }
        catch (AbandonedMutexException) { } // it ended without letting go; we own it now all the same
        m.ReleaseMutex();
        return true;
    }

    static void CopySelf()
    {
        Directory.CreateDirectory(Dir);
        var from = AppContext.BaseDirectory;
        // The published exe is a single file; a plain build folder needs its dlls too. The download may be called
        // "RemotePad (1).exe", so the exe always lands as RemotePad.exe.
        if (!File.Exists(Path.Combine(from, "RemotePad.dll")))
        {
            Copy(Self, Exe);
            return;
        }
        foreach (var src in Directory.GetFiles(from, "*", SearchOption.AllDirectories))
        {
            var dst = Path.Combine(Dir, Path.GetRelativePath(from, src));
            Directory.CreateDirectory(Path.GetDirectoryName(dst)!);
            Copy(src, dst);
        }
    }

    // The old exe stays locked for a moment after its process let go of the mutex.
    static void Copy(string src, string dst)
    {
        for (int i = 0; ; i++)
        {
            try
            {
                File.Copy(src, dst, overwrite: true);
                break;
            }
            catch (IOException) when (i < 40)
            {
                Thread.Sleep(250);
            }
        }
        // The copy takes the download's "from the internet" mark along, and Windows would ask about it again when
        // the Run key starts it at login. Same as Unblock-File.
        File.Delete(dst + ":Zone.Identifier");
    }

    public static bool StartsWithWindows
    {
        get
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKey);
            return key?.GetValue("RemotePad") != null;
        }
    }

    public static string SetStartup(bool on, string exe)
    {
        using var key = Registry.CurrentUser.CreateSubKey(RunKey);
        string msg;
        if (on)
        {
            key.SetValue("RemotePad", $"\"{exe}\" --tray-quiet");
            msg = $"RemotePad will start when you log in ({exe})";
        }
        else
        {
            key.DeleteValue("RemotePad", throwOnMissingValue: false);
            msg = "RemotePad won't start at login anymore";
        }
        Log.Say(msg);
        return msg;
    }

    // Writes a .lnk unless it already points at target with args. True when it wrote one.
    public static bool Link(string path, string target, string args, string description)
    {
        dynamic? shell = null, link = null;
        try
        {
            var type = Type.GetTypeFromProgID("WScript.Shell") ?? throw new InvalidOperationException("WScript.Shell isn't available");
            shell = Activator.CreateInstance(type)!;
            link = shell.CreateShortcut(path); // loads the existing one if there is one
            if (File.Exists(path) && string.Equals((string)link.TargetPath, target, StringComparison.OrdinalIgnoreCase)
                && (string)link.Arguments == args) return false;
            link.TargetPath = target;
            link.Arguments = args;
            link.WorkingDirectory = Path.GetDirectoryName(target);
            link.Description = description;
            link.Save();
            return true;
        }
        finally
        {
            if (link != null) Marshal.FinalReleaseComObject((object)link);
            if (shell != null) Marshal.FinalReleaseComObject((object)shell);
        }
    }

    public static void AskFirewall(string exe)
    {
        var allow = new TaskDialogButton("Allow");
        var page = Page("Let your phone reach this PC?",
            "Windows Firewall often blocks phones on your Wi-Fi. RemotePad can add a rule that lets them in on home and work "
            + "networks (not public Wi-Fi). Windows will ask for permission.",
            allow, new TaskDialogButton("Not now"));
        if (TaskDialog.ShowDialog(page) != allow) return;
        if (Firewall(exe) is string problem) Tell(problem, TaskDialogIcon.Warning);
    }

    // Removes the "RemotePad" rules and, with an exe, adds one allowing it in on private and domain networks. A
    // program rule covers every port it listens on: TCP 50505/50506 and UDP 5353 for mDNS. One elevated cmd so
    // there's one UAC prompt; the arguments are fixed apart from our own path, which can't contain a quote.
    // Null when it worked, otherwise what to tell the user.
    public static string? Firewall(string? exe)
    {
        var netsh = Path.Combine(Environment.SystemDirectory, "netsh.exe");
        var args = $"/c {netsh} advfirewall firewall delete rule name=RemotePad";
        if (exe != null)
            args += $" & {netsh} advfirewall firewall add rule name=RemotePad dir=in action=allow program=\"{exe}\" enable=yes profile=private,domain";
        try
        {
            using var p = Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"), args)
            {
                Verb = "runas",
                UseShellExecute = true,
                WindowStyle = ProcessWindowStyle.Hidden,
            })!;
            p.WaitForExit(30_000);
            // Removing finds nothing to remove when there was no rule, and that's fine.
            if (exe != null && (!p.HasExited || p.ExitCode != 0))
            {
                Log.Warn($"netsh failed ({(p.HasExited ? $"exit code {p.ExitCode}" : "still running after 30 s")})");
                return "Windows didn't take the firewall rule. If your phone can't connect, see Firewall in the RemotePad readme.";
            }
            Log.Say(exe != null ? $"Firewall rule added for {exe}" : "Firewall rules named RemotePad removed, if there were any");
            return null;
        }
        catch (Win32Exception ex) when (ex.NativeErrorCode == Cancelled)
        {
            Log.Info("Firewall change declined at the UAC prompt");
            return "No firewall change. Windows asks by itself when RemotePad starts listening; choose Allow for private networks then.";
        }
    }

    // Tray menu, Uninstall. True when it's done and RemotePad should quit.
    public static bool Uninstall()
    {
        var go = new TaskDialogButton("Uninstall");
        var page = Page("Uninstall RemotePad?",
            "RemotePad quits, stops starting with Windows and is removed from this PC. Files you received stay in "
            + "Downloads\\RemotePad. Windows will ask for permission to remove the firewall rule.",
            go, TaskDialogButton.Cancel);
        page.DefaultButton = TaskDialogButton.Cancel;
        page.Verification = new TaskDialogVerificationCheckBox("Also delete settings and paired phones");
        if (TaskDialog.ShowDialog(page) != go) return false;
        var wipe = page.Verification.Checked;

        using (var key = Registry.CurrentUser.CreateSubKey(RunKey)) key.DeleteValue("RemotePad", throwOnMissingValue: false);
        if (File.Exists(StartMenuLink)) File.Delete(StartMenuLink);
        SendTo.Remove();
        if (Firewall(null) is string fw) Log.Info($"Firewall rule left: {fw}");

        // The exe can't delete its own folder while running: a hidden cmd does it once we're gone.
        var dirs = new List<string>();
        if (Directory.Exists(Dir)) dirs.Add(Dir);
        if (wipe) dirs.Add(Config.Dir);
        // ping, not timeout: timeout exits at once without a console, and the rmdir would race our exit.
        if (dirs.Count > 0) cleanup = "/c ping -n 3 127.0.0.1 >nul" + string.Concat(dirs.Select(d => $" & rmdir /s /q \"{d}\""));
        Log.Say(wipe ? "Uninstalled, settings and pairings go too" : "Uninstalled, settings kept");
        return true;
    }

    // Last thing before the process ends.
    public static void AfterExit()
    {
        if (cleanup == null) return;
        Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"), cleanup)
        {
            CreateNoWindow = true,
            UseShellExecute = false,
            WorkingDirectory = Path.GetTempPath(), // not inside a folder it's about to delete
        })?.Dispose();
    }

    public static TaskDialogPage Page(string? heading, string text, params TaskDialogButton[] buttons)
    {
        var page = new TaskDialogPage
        {
            Caption = "RemotePad",
            Heading = heading,
            Text = text,
            Icon = new TaskDialogIcon(Tray.AppIcon(32)),
            AllowCancel = true,
        };
        foreach (var b in buttons) page.Buttons.Add(b);
        return page;
    }

    public static void Tell(string text, TaskDialogIcon? icon = null)
    {
        var page = Page(null, text, TaskDialogButton.OK);
        if (icon != null) page.Icon = icon;
        TaskDialog.ShowDialog(page);
    }
}
