using System.Text.Json.Nodes;

namespace RemotePad;

// Per app volume through pactl: the default sink first, then the sink inputs (apps playing) on it. PipeWire and
// PulseAudio give no cheap peak meter to a command line tool, so peaks are always 0.
static class Mixer
{
    public const string Master = "master";

    static readonly object gate = new();
    static List<string> ids = new() { Master };

    public static JsonObject List(bool icons)
    {
        var items = new JsonArray();
        var def = Audio.DefaultSink();
        if (def != null && Audio.Sinks()?.Find(s => s.Name == def) is Node sink)
        {
            items.Add(Item(Master, sink.Desc.Length > 0 ? sink.Desc : sink.Name, sink.Vol, sink.Mute));
            foreach (var input in Audio.Inputs() ?? new())
            {
                if (input.Sink != sink.Index) continue;
                var item = Item(input.Index.ToString(), Name(input), input.Vol, input.Mute);
                var exe = input.Props.GetValueOrDefault("application.process.binary");
                if (exe != null) item["app"] = exe;
                if (icons && WinList.Icon(input.Props.GetValueOrDefault("application.icon_name") ?? exe) is string icon) item["icon"] = icon;
                items.Add(item);
            }
        }
        else
        {
            var (device, volume, muted) = Audio.State();
            if (device != Audio.NoDevice) items.Add(Item(Master, device, volume, muted));
        }
        lock (gate) ids = items.Select(i => i!["id"]!.GetValue<string>()).ToList();
        return new JsonObject { ["t"] = "mix", ["items"] = items };
    }

    public static JsonObject Levels()
    {
        var levels = new JsonObject();
        lock (gate)
        {
            foreach (var id in ids) levels[id] = 0.0;
        }
        return new JsonObject { ["t"] = "mix.levels", ["levels"] = levels };
    }

    // Returns what was changed, for the log.
    public static string Set(string id, double? vol, bool? mute)
    {
        if (id == Master)
        {
            if (vol is double v) Audio.SetVolume(v);
            if (mute is bool m) Audio.SetMute(m);
            return Audio.State().device;
        }
        var input = (int.TryParse(id, out var index) ? Audio.Inputs()?.Find(i => i.Index == index) : null)
            ?? throw new UserError("That app isn't playing sound anymore");
        if (vol is double v2 && Audio.Pactl("set-sink-input-volume", id, Audio.Raw(v2)) == null
            || mute is bool m2 && Audio.Pactl("set-sink-input-mute", id, m2 ? "1" : "0") == null)
            throw new UserError($"Couldn't change {Name(input)}");
        return Name(input);
    }

    static string Name(Node n) =>
        n.Props.GetValueOrDefault("application.name") ?? n.Props.GetValueOrDefault("media.name")
        ?? n.Props.GetValueOrDefault("application.process.binary") ?? "Unknown";

    static JsonObject Item(string id, string name, double vol, bool muted) => new()
    {
        ["id"] = id,
        ["name"] = name,
        ["vol"] = Math.Round(Math.Clamp(vol, 0, 1), 3),
        ["muted"] = muted,
        ["peak"] = 0.0,
    };
}
