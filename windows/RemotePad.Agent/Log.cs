namespace RemotePad;

static class Log
{
    static readonly object gate = new();
    static StreamWriter? file;
    static string fileDay = "";

    public static string Dir => Path.Combine(Config.Dir, "logs");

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

    public static void Info(string msg) => Write("INFO", msg, null);
    public static void Warn(string msg) => Write("WARN", msg, ConsoleColor.Yellow);
    public static void Error(string msg) => Write("ERR ", msg, ConsoleColor.Red);

    // Friendly console line that also lands in the log file.
    public static void Say(string msg, ConsoleColor? color = null) => Write("INFO", msg, color);

    // Log file only, for chatty details.
    public static void Debug(string msg) => Write("DBG ", msg, null, console: false);

    static void Write(string level, string msg, ConsoleColor? color, bool console = true)
    {
        var now = DateTime.Now;
        lock (gate)
        {
            if (console)
            {
                if (color is ConsoleColor c) Console.ForegroundColor = c;
                Console.WriteLine($"[{now:HH:mm:ss}] {msg}");
                if (color != null) Console.ResetColor();
            }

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
                // Logging must never take the agent down; the console still has it.
                file = null;
            }
        }
    }

    public static void Raw(string text, ConsoleColor? color = null)
    {
        lock (gate)
        {
            if (color is ConsoleColor c) Console.ForegroundColor = c;
            Console.WriteLine(text);
            if (color != null) Console.ResetColor();
        }
    }
}
