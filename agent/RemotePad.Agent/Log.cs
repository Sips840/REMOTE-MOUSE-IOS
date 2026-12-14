namespace RemotePad;

// Everything goes to one log file per day (Windows tray menu, Open log). On Linux, started from a terminal, the
// lines worth reading are printed there too.
static class Log
{
    static readonly object gate = new();
    static StreamWriter? file;
    static string fileDay = "";

    public static bool Echo { get; set; }

#if WINDOWS
    public static string Dir => Path.Combine(Config.Dir, "logs");
#else
    public static string Dir => Path.Combine(Xdg.StateHome, "RemotePad", "logs");
#endif

    public static string Today => Path.Combine(Dir, $"remotepad-{DateTime.Now:yyyy-MM-dd}.log");

    public static void Init()
    {
        Directory.CreateDirectory(Dir);
        var cutoff = DateTime.Now.Date.AddDays(-7);
        foreach (var path in Directory.GetFiles(Dir, "remotepad-*.log"))
        {
            try
            {
                if (File.GetLastWriteTime(path) < cutoff) File.Delete(path);
            }
            catch (IOException) { } // still open somewhere, try again next start
        }
    }

    public static void Info(string msg) => Write("INFO", msg);

    public static void Warn(string msg)
    {
        Write("WARN", msg);
        if (Echo) Console.Error.WriteLine(msg);
    }

    public static void Error(string msg)
    {
        Write("ERR ", msg);
        if (Echo) Console.Error.WriteLine(msg);
    }

    // Things worth reading when something goes wrong; used to be the console lines.
    public static void Say(string msg)
    {
        Write("INFO", msg);
        if (Echo) Console.WriteLine(msg);
    }

    // Chatty details.
    public static void Debug(string msg) => Write("DBG ", msg);

    static void Write(string level, string msg)
    {
        var now = DateTime.Now;
        lock (gate)
        {
            var day = now.ToString("yyyy-MM-dd");
            try
            {
                if (file == null || day != fileDay)
                {
                    file?.Dispose();
                    file = new StreamWriter(Path.Combine(Dir, $"remotepad-{day}.log"), append: true) { AutoFlush = true };
                    fileDay = day;
                }
                file.WriteLine($"{now:HH:mm:ss.fff} {level} {msg}");
            }
            catch (IOException)
            {
                // Logging must never take the agent down. Another RemotePad (say, --startup) may hold the file.
                file = null;
            }
        }
    }
}
