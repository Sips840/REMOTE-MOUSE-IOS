using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text;

namespace RemotePad;

record Result(int Code, string Out, string Err, byte[] Raw)
{
    public bool Ok => Code == 0;
}

// Runs the desktop's command line tools. Always a fixed program and an argument list (never a shell string), and
// whether a program exists is looked up on PATH once.
static class Tool
{
    static readonly ConcurrentDictionary<string, string?> found = new();

    public static string? Find(string name) => found.GetOrAdd(name, n =>
    {
        var path = Environment.GetEnvironmentVariable("PATH") is { Length: > 0 } p ? p : "/usr/local/bin:/usr/bin:/bin";
        foreach (var dir in path.Split(':', StringSplitOptions.RemoveEmptyEntries))
        {
            var full = Path.Combine(dir, n);
            if (File.Exists(full) && (File.GetUnixFileMode(full) & UnixFileMode.UserExecute) != 0) return full;
        }
        return null;
    });

    public static bool Has(string name) => Find(name) != null;

    // First of the names that is installed.
    public static string? First(params string[] names) => names.FirstOrDefault(Has);

    public static Result? Run(string name, params string[] args) => Run(name, args, null);

    // Runs to completion and collects the output. Null when the tool isn't installed, didn't start or took longer
    // than the timeout. Messages come back in English (LC_MESSAGES=C) so they can be parsed.
    public static Result? Run(string name, IEnumerable<string> args, byte[]? input, int timeoutMs = 5000)
    {
        if (Find(name) is not string exe) return null;
        var psi = Psi(exe, args);
        psi.RedirectStandardOutput = true;
        psi.RedirectStandardError = true;
        psi.RedirectStandardInput = input != null;
        psi.Environment.Remove("LC_ALL");
        psi.Environment["LC_MESSAGES"] = "C";
        psi.Environment["LC_NUMERIC"] = "C";
        Process p;
        try
        {
            p = Process.Start(psi)!;
        }
        catch (System.ComponentModel.Win32Exception ex)
        {
            Log.Debug($"{name} didn't start: {ex.Message}");
            return null;
        }
        using (p)
        {
            var outTask = Drain(p.StandardOutput.BaseStream);
            var errTask = p.StandardError.ReadToEndAsync();
            if (input != null)
            {
                try
                {
                    p.StandardInput.BaseStream.Write(input);
                    p.StandardInput.Close();
                }
                catch (IOException)
                {
                    // It quit without reading everything; the exit code says why.
                }
            }
            if (!p.WaitForExit(timeoutMs))
            {
                Kill(p);
                Log.Debug($"{name} {string.Join(' ', args)} took over {timeoutMs} ms, stopped it");
                return null;
            }
            var raw = outTask.GetAwaiter().GetResult();
            return new Result(p.ExitCode, Encoding.UTF8.GetString(raw), errTask.GetAwaiter().GetResult().Trim(), raw);
        }
    }

    // For tools that leave something running behind them (wl-copy and xclip serving the clipboard, app launchers):
    // no output pipes, so waiting can't hang on a child that inherited them. Returns the exit code, -1 if it
    // didn't run or finish.
    public static int Wait(string name, IEnumerable<string> args, byte[]? input = null, int timeoutMs = 5000)
    {
        if (Find(name) is not string exe) return -1;
        var psi = Psi(exe, args);
        psi.RedirectStandardInput = input != null;
        try
        {
            using var p = Process.Start(psi)!;
            if (input != null)
            {
                try
                {
                    p.StandardInput.BaseStream.Write(input);
                    p.StandardInput.Close();
                }
                catch (IOException) { } // exit code tells
            }
            if (p.WaitForExit(timeoutMs)) return p.ExitCode;
            Kill(p);
            return -1;
        }
        catch (System.ComponentModel.Win32Exception ex)
        {
            Log.Debug($"{name} didn't start: {ex.Message}");
            return -1;
        }
    }

    // Fire and forget (app launches, xdg-open). False when it isn't installed or didn't start.
    public static bool Start(string name, params string[] args)
    {
        if (Find(name) is not string exe) return false;
        try
        {
            Process.Start(Psi(exe, args))?.Dispose();
            return true;
        }
        catch (System.ComponentModel.Win32Exception ex)
        {
            Log.Debug($"{name} didn't start: {ex.Message}");
            return false;
        }
    }

    // A long running helper (avahi-publish-service) whose output goes to the debug log.
    public static Process? Spawn(string name, params string[] args)
    {
        if (Find(name) is not string exe) return null;
        var psi = Psi(exe, args);
        psi.RedirectStandardOutput = true;
        psi.RedirectStandardError = true;
        try
        {
            var p = Process.Start(psi)!;
            p.OutputDataReceived += (_, e) =>
            {
                if (e.Data != null) Log.Debug($"{name}: {e.Data}");
            };
            p.ErrorDataReceived += (_, e) =>
            {
                if (e.Data != null) Log.Debug($"{name}: {e.Data}");
            };
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
            return p;
        }
        catch (System.ComponentModel.Win32Exception ex)
        {
            Log.Debug($"{name} didn't start: {ex.Message}");
            return null;
        }
    }

    public static void Kill(Process p)
    {
        try
        {
            p.Kill(true);
        }
        catch (InvalidOperationException) { } // already gone
    }

    static ProcessStartInfo Psi(string exe, IEnumerable<string> args)
    {
        var psi = new ProcessStartInfo(exe) { UseShellExecute = false };
        foreach (var a in args) psi.ArgumentList.Add(a);
        return psi;
    }

    static async Task<byte[]> Drain(Stream s)
    {
        using var ms = new MemoryStream();
        await s.CopyToAsync(ms);
        return ms.ToArray();
    }
}
