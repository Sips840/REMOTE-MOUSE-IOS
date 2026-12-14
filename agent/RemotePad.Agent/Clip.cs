using System.Text;
using System.Text.Json;

namespace RemotePad;

static partial class Clip
{
    // Clipboard text sent to the phone is capped so the JSON line stays under the 1 MB protocol limit.
    public const int MaxChars = 300_000;
    const int MaxBytes = 1_000_000;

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
}
