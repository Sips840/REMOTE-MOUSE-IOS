using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using NAudio.CoreAudioApi;
using NAudio.CoreAudioApi.Interfaces;

namespace RemotePad;

// Per app volume on the default output, like the Windows volume mixer. The Core Audio objects are cached
// between calls (levels go out every 100 ms) and only touched under the lock. Every caller is a thread pool
// thread, which is MTA, so they can share them.
static class Mixer
{
    public const string Master = "master";

    record Entry(string Id, AudioSessionControl Ctl, string Name, string? App, string? Exe);

    static readonly object gate = new();
    static MMDeviceEnumerator? en;
    static MMDevice? dev;
    static List<Entry> entries = new();
    static readonly Dictionary<string, (string Name, string? App, string? Exe)> known = new();

    public static JsonObject List(bool icons)
    {
        var items = new JsonArray();
        lock (gate)
        {
            try
            {
                if (Refresh()) Fill(items, icons);
            }
            catch (Exception ex) when (ex is COMException or InvalidComObjectException or InvalidCastException)
            {
                // Device unplugged or switched mid call; start over on the next one.
                Log.Debug($"Mixer refresh failed: {ex.Message}");
                Reset();
                items.Clear();
            }
        }
        return new JsonObject { ["t"] = "mix", ["items"] = items };
    }

    public static JsonObject Levels()
    {
        var levels = new JsonObject();
        lock (gate)
        {
            try
            {
                if (dev != null || Refresh())
                {
                    levels[Master] = Round(dev!.AudioMeterInformation.MasterPeakValue);
                    foreach (var e in entries)
                    {
                        if (Peak(e) is double p) levels[e.Id] = p;
                    }
                }
            }
            catch (Exception ex) when (ex is COMException or InvalidComObjectException or InvalidCastException)
            {
                Log.Debug($"Mixer levels failed: {ex.Message}");
                Reset();
                levels.Clear();
            }
        }
        return new JsonObject { ["t"] = "mix.levels", ["levels"] = levels };
    }

    // Returns what was changed, for the log.
    public static string Set(string id, double? vol, bool? mute)
    {
        lock (gate)
        {
            try
            {
                if (dev == null && !Refresh()) throw new UserError("No audio output device");
                if (id == Master)
                {
                    if (vol is double v) dev!.AudioEndpointVolume.MasterVolumeLevelScalar = (float)Math.Clamp(v, 0, 1);
                    if (mute is bool m) dev!.AudioEndpointVolume.Mute = m;
                    return dev!.FriendlyName;
                }
                var e = entries.Find(x => x.Id == id);
                if (e == null && Refresh()) e = entries.Find(x => x.Id == id);
                if (e == null) throw new UserError("That app isn't playing sound anymore");
                var sv = e.Ctl.SimpleAudioVolume;
                if (vol is double v2) sv.Volume = (float)Math.Clamp(v2, 0, 1);
                if (mute is bool m2) sv.Mute = m2;
                return e.Name;
            }
            catch (Exception ex) when (ex is COMException or InvalidComObjectException or InvalidCastException)
            {
                Log.Debug($"Mixer set failed: {ex.Message}");
                Reset();
                throw new UserError("The audio device changed, try again");
            }
        }
    }

    // Re-reads the default device and its sessions. False when there's no output at all.
    static bool Refresh()
    {
        en ??= new MMDeviceEnumerator();
        if (!en.HasDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia))
        {
            Reset();
            return false;
        }
        var cur = en.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia);
        if (dev != null && dev.ID == cur.ID)
        {
            cur.Dispose();
        }
        else
        {
            Drop();
            dev?.Dispose();
            dev = cur;
        }

        var mgr = dev.AudioSessionManager;
        mgr.RefreshSessions();
        var sessions = mgr.Sessions;
        var fresh = new List<Entry>();
        for (int i = 0; i < sessions.Count; i++)
        {
            var ctl = sessions[i];
            if (ctl.State == AudioSessionState.AudioSessionStateExpired)
            {
                ctl.Dispose();
                continue;
            }
            var id = Id(ctl.GetSessionInstanceIdentifier);
            if (!known.TryGetValue(id, out var info))
            {
                info = Describe(ctl);
                known[id] = info;
            }
            fresh.Add(new Entry(id, ctl, info.Name, info.App, info.Exe));
        }
        Drop();
        entries = fresh;
        foreach (var gone in known.Keys.Where(k => !fresh.Exists(e => e.Id == k)).ToList()) known.Remove(gone);
        return true;
    }

    static void Fill(JsonArray items, bool icons)
    {
        var vol = dev!.AudioEndpointVolume;
        items.Add(new JsonObject
        {
            ["id"] = Master,
            ["name"] = dev.FriendlyName,
            ["vol"] = Round(vol.MasterVolumeLevelScalar),
            ["muted"] = vol.Mute,
            ["peak"] = Round(dev.AudioMeterInformation.MasterPeakValue),
        });
        foreach (var e in entries)
        {
            JsonObject item;
            try
            {
                var sv = e.Ctl.SimpleAudioVolume;
                item = new JsonObject
                {
                    ["id"] = e.Id,
                    ["name"] = e.Name,
                    ["vol"] = Round(sv.Volume),
                    ["muted"] = sv.Mute,
                    ["peak"] = Round(e.Ctl.AudioMeterInformation.MasterPeakValue),
                };
            }
            catch (COMException ex)
            {
                Log.Debug($"Skipping mixer session {e.Name}: {ex.Message}"); // app quit between refresh and read
                continue;
            }
            if (e.App != null) item["app"] = e.App;
            if (icons && e.Exe != null && WinList.Icon(e.Exe) is string icon) item["icon"] = icon;
            items.Add(item);
        }
    }

    static double? Peak(Entry e)
    {
        try
        {
            return Round(e.Ctl.AudioMeterInformation.MasterPeakValue);
        }
        catch (COMException)
        {
            return null; // session went away, the next mix refresh drops it
        }
    }

    static (string Name, string? App, string? Exe) Describe(AudioSessionControl ctl)
    {
        if (ctl.IsSystemSoundsSession) return ("System sounds", null, null);
        var pid = ctl.GetProcessID;
        var exe = WinList.ExePath(pid);
        // Without the exe path (elevated or protected process) AppName falls back to the process name.
        var name = WinList.AppName(exe, pid);
        var app = exe != null ? Path.GetFileNameWithoutExtension(exe) : name == "Unknown" ? null : name;
        // Last resort is the name the app gave its session; "@dll,-123" ones are resource refs, useless here.
        var display = ctl.DisplayName;
        if (name == "Unknown" && !string.IsNullOrWhiteSpace(display) && !display.StartsWith('@')) name = display.Trim();
        return (name, app, exe);
    }

    // The instance identifier is unique per session and stable for its lifetime, but long and full of paths.
    static string Id(string instance) =>
        Convert.ToHexString(SHA1.HashData(Encoding.UTF8.GetBytes(instance)))[..12].ToLowerInvariant();

    static double Round(float v) => Math.Round(Math.Clamp(v, 0, 1), 3);

    static void Drop()
    {
        foreach (var e in entries) e.Ctl.Dispose();
        entries = new();
    }

    static void Reset()
    {
        try
        {
            Drop();
            dev?.Dispose();
            en?.Dispose();
        }
        catch (Exception ex) when (ex is COMException or InvalidComObjectException)
        {
            Log.Debug($"Mixer cleanup: {ex.Message}"); // already dead, nothing to release
        }
        entries = new();
        dev = null;
        en = null;
        known.Clear();
    }
}
