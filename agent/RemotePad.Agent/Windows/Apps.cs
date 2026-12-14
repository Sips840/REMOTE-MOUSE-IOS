using System.Diagnostics;
using System.Text;
using System.Text.Json;

namespace RemotePad;

// The catalog is Get-StartApps (Start menu apps, including Store ones); launching goes through shell:AppsFolder.
static partial class Apps
{
    const string Source = "Windows";

    static async Task<List<App>> Fetch()
    {
        var psi = new ProcessStartInfo("powershell.exe")
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
        };
        psi.ArgumentList.Add("-NoProfile");
        psi.ArgumentList.Add("-NonInteractive");
        psi.ArgumentList.Add("-Command");
        // Force UTF-8 out, otherwise names with accents come back in the OEM code page.
        psi.ArgumentList.Add("[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false; Get-StartApps | ConvertTo-Json -Compress");

        using var proc = Process.Start(psi) ?? throw new InvalidOperationException("powershell didn't start");
        var outTask = proc.StandardOutput.ReadToEndAsync();
        var errTask = proc.StandardError.ReadToEndAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        try
        {
            await proc.WaitForExitAsync(timeout.Token);
        }
        catch (OperationCanceledException)
        {
            proc.Kill(true);
            throw new TimeoutException("Get-StartApps took longer than 30s");
        }
        var json = (await outTask).Trim().TrimStart('﻿');
        if (proc.ExitCode != 0) throw new InvalidOperationException($"powershell exited with {proc.ExitCode}: {(await errTask).Trim()}");

        var list = new List<App>();
        if (json.Length == 0) return list;

        using var doc = JsonDocument.Parse(json);
        // ConvertTo-Json gives a bare object instead of an array when there's exactly one app.
        var rows = doc.RootElement.ValueKind == JsonValueKind.Array
            ? doc.RootElement.EnumerateArray().ToList()
            : new List<JsonElement> { doc.RootElement };
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var row in rows)
        {
            if (row.ValueKind != JsonValueKind.Object) continue;
            var id = Prop(row, "AppID");
            var name = Prop(row, "Name");
            if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(name) || !seen.Add(id)) continue;
            list.Add(new App(id, name.Trim()));
        }
        list.Sort((a, b) => string.Compare(a.Name, b.Name, StringComparison.CurrentCultureIgnoreCase));
        return list;
    }

    static string? Prop(JsonElement row, string name) =>
        row.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    static void Start(App app)
    {
        var psi = new ProcessStartInfo("explorer.exe") { UseShellExecute = false };
        psi.ArgumentList.Add(@"shell:AppsFolder\" + app.Id);
        using var _ = Process.Start(psi);
    }
}
