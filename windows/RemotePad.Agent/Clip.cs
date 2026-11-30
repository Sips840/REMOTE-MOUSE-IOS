using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

namespace RemotePad;

static class Clip
{
    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();

    // Clipboard text sent to the phone is capped so the JSON line stays under the 1 MB protocol limit.
    public const int MaxChars = 300_000;
    const int MaxBytes = 1_000_000;

    static uint ownSeq;
    static string? ownText;

    public static uint Seq => GetClipboardSequenceNumber();

    // True when the clipboard change came from the agent's own clip.set. The text match is a one shot
    // backup for when Windows bumps the sequence number more than once during a set.
    public static bool IsOwn(uint seq, string text)
    {
        if (seq == ownSeq) return true;
        if (text != ownText) return false;
        ownText = null;
        return true;
    }

    public static string? Get() => Sta(() =>
    {
        // The clipboard is often briefly locked by whoever just wrote to it.
        for (int i = 0; ; i++)
        {
            try
            {
                return Clipboard.ContainsText(TextDataFormat.UnicodeText) ? Clipboard.GetText(TextDataFormat.UnicodeText) : null;
            }
            catch (ExternalException) when (i < 5)
            {
                Thread.Sleep(50);
            }
        }
    });

    public static void Set(string s)
    {
        Sta(() =>
        {
            if (s.Length == 0) Clipboard.Clear();
            else Clipboard.SetDataObject(s, true, 10, 50);
            ownText = s;
            ownSeq = GetClipboardSequenceNumber();
            return true;
        });
    }

    public static string Cap(string s)
    {
        if (s.Length > MaxChars) s = Cut(s, MaxChars);
        // Escaping can blow the size up (emoji become \uXXXX\uXXXX), so measure the encoded form.
        while (Encoding.UTF8.GetByteCount(JsonSerializer.Serialize(s, Session.JsonOpts)) > MaxBytes)
            s = Cut(s, s.Length * 3 / 4);
        return s;
    }

    static string Cut(string s, int n)
    {
        if (n > 0 && char.IsHighSurrogate(s[n - 1])) n--;
        return s[..n];
    }

    // Clipboard APIs need an STA thread; the socket threads are MTA.
    static T Sta<T>(Func<T> fn)
    {
        T result = default!;
        Exception? error = null;
        var t = new Thread(() =>
        {
            try
            {
                result = fn();
            }
            catch (Exception ex)
            {
                error = ex; // rethrown on the caller's thread below
            }
        });
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        t.Join();
        if (error is ExternalException) throw new UserError("The clipboard is busy, try again");
        if (error != null) throw new UserError($"Clipboard failed: {error.Message}");
        return result;
    }
}
