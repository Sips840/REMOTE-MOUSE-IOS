using System.Text;
using Tmds.DBus.Protocol;

namespace RemotePad;

// The tray icon: a StatusNotifierItem (the freedesktop tray protocol that Ubuntu's AppIndicator extension, KDE, XFCE,
// Cinnamon, MATE and most panels show) with a com.canonical.dbusmenu menu, both on the session bus. With no session
// bus or no StatusNotifierWatcher (GNOME without the extension) there's no icon and the notifications carry on alone.
// Calls come in on the library's reader thread, which reads nothing else until a handler returns, so handlers only
// read state under the lock and reply; clicks go to the thread pool.
static partial class Tray
{
    record Item(int Id, string Label, bool Enabled = true, bool Separator = false, int Check = -1);

    const string Watcher = "org.kde.StatusNotifierWatcher";
    const string ItemIface = "org.kde.StatusNotifierItem", MenuIface = "com.canonical.dbusmenu";
    const string ItemPath = "/StatusNotifierItem", MenuPath = "/MenuBar";
    const string Props = "org.freedesktop.DBus.Properties", Introspectable = "org.freedesktop.DBus.Introspectable";

    static DBusConnection? bus;
    static bool shown, saidNoTray;
    static List<Item> items = new();
    static uint revision;
    static string iconName = "";
    static readonly List<(int Size, byte[] Argb)> pixmaps = new();

    static bool Shown
    {
        get
        {
            lock (gate) return shown;
        }
    }

    static readonly (string Name, string Type)[] itemProps =
    {
        ("Category", "s"), ("Id", "s"), ("Title", "s"), ("Status", "s"), ("WindowId", "i"), ("IconThemePath", "s"),
        ("IconName", "s"), ("IconPixmap", "a(iiay)"), ("OverlayIconName", "s"), ("OverlayIconPixmap", "a(iiay)"),
        ("AttentionIconName", "s"), ("AttentionIconPixmap", "a(iiay)"), ("AttentionMovieName", "s"),
        ("ToolTip", "(sa(iiay)ss)"), ("ItemIsMenu", "b"), ("Menu", "o"),
    };

    static readonly ReadOnlyMemory<byte> itemXml = Encoding.UTF8.GetBytes($"""
        <interface name="{ItemIface}">
        {string.Concat(itemProps.Select(p => $"<property name=\"{p.Name}\" type=\"{p.Type}\" access=\"read\"/>"))}
        <method name="ContextMenu"><arg name="x" type="i" direction="in"/><arg name="y" type="i" direction="in"/></method>
        <method name="Activate"><arg name="x" type="i" direction="in"/><arg name="y" type="i" direction="in"/></method>
        <method name="SecondaryActivate"><arg name="x" type="i" direction="in"/><arg name="y" type="i" direction="in"/></method>
        <method name="Scroll"><arg name="delta" type="i" direction="in"/><arg name="orientation" type="s" direction="in"/></method>
        <method name="ProvideXdgActivationToken"><arg name="token" type="s" direction="in"/></method>
        <signal name="NewTitle"/><signal name="NewIcon"/><signal name="NewAttentionIcon"/><signal name="NewOverlayIcon"/>
        <signal name="NewToolTip"/><signal name="NewStatus"><arg name="status" type="s"/></signal>
        </interface>
        """);

    static readonly ReadOnlyMemory<byte> menuXml = Encoding.UTF8.GetBytes($"""
        <interface name="{MenuIface}">
        <property name="Version" type="u" access="read"/><property name="TextDirection" type="s" access="read"/>
        <property name="Status" type="s" access="read"/><property name="IconThemePath" type="as" access="read"/>
        <method name="GetLayout"><arg type="i" name="parentId" direction="in"/><arg type="i" name="recursionDepth" direction="in"/>
        <arg type="as" name="propertyNames" direction="in"/><arg type="u" name="revision" direction="out"/>
        <arg type="(ia{"{sv}"}av)" name="layout" direction="out"/></method>
        <method name="GetGroupProperties"><arg type="ai" name="ids" direction="in"/><arg type="as" name="propertyNames" direction="in"/>
        <arg type="a(ia{"{sv}"})" name="properties" direction="out"/></method>
        <method name="GetProperty"><arg type="i" name="id" direction="in"/><arg type="s" name="name" direction="in"/><arg type="v" name="value" direction="out"/></method>
        <method name="Event"><arg type="i" name="id" direction="in"/><arg type="s" name="eventId" direction="in"/><arg type="v" name="data" direction="in"/>
        <arg type="u" name="timestamp" direction="in"/></method>
        <method name="EventGroup"><arg type="a(isvu)" name="events" direction="in"/><arg type="ai" name="idErrors" direction="out"/></method>
        <method name="AboutToShow"><arg type="i" name="id" direction="in"/><arg type="b" name="needUpdate" direction="out"/></method>
        <method name="AboutToShowGroup"><arg type="ai" name="ids" direction="in"/><arg type="ai" name="updatesNeeded" direction="out"/>
        <arg type="ai" name="idErrors" direction="out"/></method>
        <signal name="ItemsPropertiesUpdated"><arg type="a(ia{"{sv}"})" name="updatedProps"/><arg type="a(ias)" name="removedProps"/></signal>
        <signal name="LayoutUpdated"><arg type="u" name="revision"/><arg type="i" name="parent"/></signal>
        <signal name="ItemActivationRequested"><arg type="i" name="id"/><arg type="u" name="timestamp"/></signal>
        </interface>
        """);

    static async Task Connect()
    {
        if (DBusAddress.Session is not string address)
        {
            NoTray("no session bus");
            return;
        }
        foreach (var size in new[] { 22, 24, 32, 48 })
        {
            if (AppIcon.Png(size) is byte[] png && AppIcon.Argb(png, out var w, out var h) is byte[] argb && w == h) pixmaps.Add((w, argb));
        }
        // The installed theme icon lets the desktop pick its size; the pixmaps cover a copy that isn't installed.
        if (File.Exists(Setup.IconFile)) iconName = "remotepad";

        var conn = new DBusConnection(address);
        try
        {
            await conn.ConnectAsync();
            conn.AddMethodHandler(new Handler(ItemPath));
            conn.AddMethodHandler(new Handler(MenuPath));
            await conn.RequestNameAsync(BusName, RequestNameOptions.None);
            // The watcher showing up later (extension turned on, the shell restarted) gets the icon again.
            var rule = new MatchRule
            {
                Type = MessageType.Signal,
                Sender = "org.freedesktop.DBus",
                Interface = "org.freedesktop.DBus",
                Member = "NameOwnerChanged",
                Arg0 = Watcher,
            };
            await conn.AddMatchAsync(rule, (m, _) => NewOwner(m), (Notification<string> n) =>
            {
                if (n.HasValue) WatcherChanged(n.Value);
            }, emitOnCapturedContext: false);
        }
        catch (Exception ex) when (ex is DBusConnectionException or DBusErrorReplyException)
        {
            conn.Dispose();
            NoTray(ex.Message);
            return;
        }
        lock (gate) bus = conn;
        await Register();
    }

    static string BusName => $"org.kde.StatusNotifierItem-{Environment.ProcessId}-1";

    static async Task Register()
    {
        DBusConnection? conn;
        lock (gate) conn = bus;
        if (conn == null) return;
        try
        {
            await conn.CallMethodAsync(RegisterCall(conn));
        }
        catch (DBusErrorReplyException ex)
        {
            NoTray(ex.ErrorName == "org.freedesktop.DBus.Error.ServiceUnknown" ? null : $"{ex.ErrorName} {ex.ErrorMessage}");
            return;
        }
        catch (DBusConnectionException ex)
        {
            Log.Debug($"Tray: {ex.Message}");
            return;
        }
        lock (gate) shown = true;
        Log.Info($"Tray icon registered as {BusName}");
    }

    static MessageBuffer RegisterCall(DBusConnection conn)
    {
        using var w = conn.GetMessageWriter();
        w.WriteMethodCallHeader(Watcher, "/StatusNotifierWatcher", Watcher, "RegisterStatusNotifierItem", "s");
        w.WriteString(BusName);
        return w.CreateMessage();
    }

    // NameOwnerChanged(name, old owner, new owner)
    static string NewOwner(Message m)
    {
        var r = m.GetBodyReader();
        r.ReadString();
        r.ReadString();
        return r.ReadString();
    }

    static void WatcherChanged(string owner)
    {
        if (owner != "")
        {
            _ = Task.Run(Register);
            return;
        }
        lock (gate) shown = false;
        Log.Info("The tray went away (StatusNotifierWatcher left the bus)");
    }

    static void NoTray(string? why)
    {
        if (why != null) Log.Debug($"Tray: {why}");
        lock (gate)
        {
            shown = false;
            if (saidNoTray) return;
            saidNoTray = true;
        }
        Log.Say("No tray on this desktop (install the AppIndicator extension to get one)");
    }

    static void Disconnect()
    {
        DBusConnection? conn;
        lock (gate)
        {
            conn = bus;
            bus = null;
            shown = false;
        }
        conn?.Dispose(); // drops the bus name, so the desktop removes the icon
    }

    // For --install and --status, from a process that isn't the tray itself. Null when it can't tell (no gdbus, no
    // session bus).
    public static bool? HasWatcher()
    {
        var r = Tool.Run("gdbus", "call", "--session", "--dest", "org.freedesktop.DBus", "--object-path", "/org/freedesktop/DBus",
            "--method", "org.freedesktop.DBus.NameHasOwner", Watcher);
        return r is { Ok: true } ? r.Out.Contains("true") : null;
    }

    // Rebuilds the menu and tells the desktop when it changed. True when it did.
    static bool Changed() => Refresh() && Emit();

    static bool Refresh()
    {
        var now = Build();
        lock (gate)
        {
            if (now.SequenceEqual(items)) return false;
            items = now;
            revision++;
            return true;
        }
    }

    static bool Emit()
    {
        DBusConnection? conn;
        uint rev;
        lock (gate)
        {
            conn = shown ? bus : null;
            rev = revision;
        }
        if (conn == null) return true;
        Signal(conn, ItemPath, ItemIface, "NewToolTip", null);
        Signal(conn, ItemPath, ItemIface, "NewStatus", "Active");
        using var w = conn.GetMessageWriter();
        w.WriteSignalHeader(null, MenuPath, MenuIface, "LayoutUpdated", "ui");
        w.WriteUInt32(rev);
        w.WriteInt32(0);
        conn.TrySendMessage(w.CreateMessage());
        return true;
    }

    static void Signal(DBusConnection conn, string path, string iface, string member, string? arg)
    {
        using var w = conn.GetMessageWriter();
        w.WriteSignalHeader(null, path, iface, member, arg == null ? null : "s");
        if (arg != null) w.WriteString(arg);
        conn.TrySendMessage(w.CreateMessage());
    }

    class Handler(string path) : IPathMethodHandler
    {
        public string Path => path;
        public bool HandlesChildPaths => false;

        public ValueTask HandleMethodAsync(MethodContext ctx)
        {
            if (ctx.Request.InterfaceAsString == Introspectable && ctx.Request.MemberAsString == "Introspect")
                ctx.ReplyIntrospectXml(new[] { path == ItemPath ? itemXml : menuXml, IntrospectionXml.DBusProperties }, ReadOnlySpan<string>.Empty);
            else if (path == ItemPath) OnItem(ctx);
            else OnMenu(ctx);
            return default;
        }
    }

    static void OnItem(MethodContext ctx)
    {
        var req = ctx.Request;
        var r = req.GetBodyReader();
        switch (req.InterfaceAsString, req.MemberAsString)
        {
            case (Props, "Get"):
            {
                var iface = r.ReadString();
                var name = r.ReadString();
                if (iface != ItemIface || !itemProps.Any(p => p.Name == name))
                {
                    ctx.ReplyError("org.freedesktop.DBus.Error.UnknownProperty", $"No property {iface}.{name}");
                    return;
                }
                var w = ctx.CreateReplyWriter("v");
                ItemProp(ref w, name);
                ctx.Reply(w.CreateMessage());
                w.Dispose();
                break;
            }
            case (Props, "GetAll"):
            {
                var all = r.ReadString() == ItemIface;
                var w = ctx.CreateReplyWriter("a{sv}");
                var dict = w.WriteDictionaryStart();
                foreach (var (name, _) in all ? itemProps : Array.Empty<(string, string)>())
                {
                    w.WriteDictionaryEntryStart();
                    w.WriteString(name);
                    ItemProp(ref w, name);
                }
                w.WriteDictionaryEnd(dict);
                ctx.Reply(w.CreateMessage());
                w.Dispose();
                break;
            }
            case (Props, "Set"):
                ctx.ReplyError("org.freedesktop.DBus.Error.PropertyReadOnly", "Read only");
                break;
            case (ItemIface, "Activate" or "SecondaryActivate"):
                _ = Task.Run(Activated);
                Empty(ctx);
                break;
            case (ItemIface, "ContextMenu" or "Scroll" or "ProvideXdgActivationToken"):
                Empty(ctx);
                break;
            default:
                ctx.ReplyUnknownMethodError();
                break;
        }
    }

    static void ItemProp(ref MessageWriter w, string name)
    {
        switch (name)
        {
            case "Category": w.WriteVariantString("ApplicationStatus"); break;
            case "Id": w.WriteVariantString("remotepad"); break;
            case "Title": w.WriteVariantString("RemotePad"); break;
            case "Status": w.WriteVariantString("Active"); break;
            case "WindowId": w.WriteVariantInt32(0); break;
            case "IconThemePath": w.WriteVariantString(iconName == "" ? "" : Setup.IconDir); break;
            case "IconName": w.WriteVariantString(iconName); break;
            case "IconPixmap":
                w.WriteSignature("a(iiay)");
                Pixmaps(ref w, true);
                break;
            case "OverlayIconPixmap" or "AttentionIconPixmap":
                w.WriteSignature("a(iiay)");
                Pixmaps(ref w, false);
                break;
            case "ToolTip":
                string text;
                lock (gate) text = items.Count > 0 ? items[0].Label : "";
                w.WriteSignature("(sa(iiay)ss)");
                w.WriteStructureStart();
                w.WriteString("");
                Pixmaps(ref w, false);
                w.WriteString("RemotePad");
                w.WriteString(text);
                break;
            case "ItemIsMenu": w.WriteVariantBool(true); break;
            case "Menu": w.WriteVariantObjectPath(MenuPath); break;
            default: w.WriteVariantString(""); break; // the other icon names
        }
    }

    static void Pixmaps(ref MessageWriter w, bool any)
    {
        var arr = w.WriteArrayStart(DBusType.Struct);
        foreach (var (size, argb) in any ? pixmaps : new())
        {
            w.WriteStructureStart();
            w.WriteInt32(size);
            w.WriteInt32(size);
            w.WriteArray(argb);
        }
        w.WriteArrayEnd(arr);
    }

    static void Empty(MethodContext ctx)
    {
        using var w = ctx.CreateReplyWriter(null!);
        ctx.Reply(w.CreateMessage());
    }

    static void OnMenu(MethodContext ctx)
    {
        var req = ctx.Request;
        var r = req.GetBodyReader();
        List<Item> menu;
        uint rev;
        lock (gate) (menu, rev) = (items, revision);
        switch (req.InterfaceAsString, req.MemberAsString)
        {
            case (Props, "Get"):
            {
                var iface = r.ReadString();
                var name = r.ReadString();
                var value = iface == MenuIface ? MenuProps().FirstOrDefault(p => p.Key == name).Value : null;
                if (value == null)
                {
                    ctx.ReplyError("org.freedesktop.DBus.Error.UnknownProperty", $"No property {iface}.{name}");
                    return;
                }
                var w = ctx.CreateReplyWriter("v");
                Variant(ref w, value);
                ctx.Reply(w.CreateMessage());
                w.Dispose();
                break;
            }
            case (Props, "GetAll"):
            {
                var w = ctx.CreateReplyWriter("a{sv}");
                Dict(ref w, r.ReadString() == MenuIface ? MenuProps() : new(), Array.Empty<string>());
                ctx.Reply(w.CreateMessage());
                w.Dispose();
                break;
            }
            case (Props, "Set"):
                ctx.ReplyError("org.freedesktop.DBus.Error.PropertyReadOnly", "Read only");
                break;
            case (MenuIface, "GetLayout"):
            {
                var parent = r.ReadInt32();
                var depth = r.ReadInt32();
                var names = r.ReadArrayOfString();
                var item = menu.Find(i => i.Id == parent);
                if (parent != 0 && item == null)
                {
                    ctx.ReplyError("org.freedesktop.DBus.Error.InvalidArgs", $"No menu item {parent}");
                    return;
                }
                var w = ctx.CreateReplyWriter("u(ia{sv}av)");
                w.WriteUInt32(rev);
                if (item == null) Node(ref w, 0, new() { new("children-display", "submenu") }, depth == 0 ? new() : menu, names);
                else Node(ref w, item.Id, ItemProps(item), new(), names);
                ctx.Reply(w.CreateMessage());
                w.Dispose();
                break;
            }
            case (MenuIface, "GetGroupProperties"):
            {
                var ids = r.ReadArrayOfInt32();
                var names = r.ReadArrayOfString();
                var w = ctx.CreateReplyWriter("a(ia{sv})");
                var arr = w.WriteArrayStart(DBusType.Struct);
                foreach (var item in menu.Where(i => ids.Length == 0 || ids.Contains(i.Id)))
                {
                    w.WriteStructureStart();
                    w.WriteInt32(item.Id);
                    Dict(ref w, ItemProps(item), names);
                }
                w.WriteArrayEnd(arr);
                ctx.Reply(w.CreateMessage());
                w.Dispose();
                break;
            }
            case (MenuIface, "GetProperty"):
            {
                var id = r.ReadInt32();
                var name = r.ReadString();
                var value = menu.Find(i => i.Id == id) is Item item ? ItemProps(item).FirstOrDefault(p => p.Key == name).Value : null;
                if (value == null)
                {
                    ctx.ReplyError("org.freedesktop.DBus.Error.InvalidArgs", $"No property {name} on menu item {id}");
                    return;
                }
                var w = ctx.CreateReplyWriter("v");
                Variant(ref w, value);
                ctx.Reply(w.CreateMessage());
                w.Dispose();
                break;
            }
            case (MenuIface, "Event"):
            {
                var id = r.ReadInt32();
                var what = r.ReadString();
                if (what == "clicked") Click(menu, id);
                Empty(ctx);
                break;
            }
            case (MenuIface, "EventGroup"):
            {
                var missing = new List<int>();
                var end = r.ReadArrayStart(DBusType.Struct);
                while (r.HasNext(end))
                {
                    r.AlignStruct();
                    var id = r.ReadInt32();
                    var what = r.ReadString();
                    r.ReadVariantValue();
                    r.ReadUInt32();
                    if (!menu.Any(i => i.Id == id)) missing.Add(id);
                    else if (what == "clicked") Click(menu, id);
                }
                var w = ctx.CreateReplyWriter("ai");
                w.WriteArray(missing.ToArray());
                ctx.Reply(w.CreateMessage());
                w.Dispose();
                break;
            }
            case (MenuIface, "AboutToShow"):
            {
                var w = ctx.CreateReplyWriter("b");
                w.WriteBool(Changed());
                ctx.Reply(w.CreateMessage());
                w.Dispose();
                break;
            }
            case (MenuIface, "AboutToShowGroup"):
            {
                var w = ctx.CreateReplyWriter("aiai");
                w.WriteArray(Changed() ? new[] { 0 } : Array.Empty<int>());
                w.WriteArray(Array.Empty<int>());
                ctx.Reply(w.CreateMessage());
                w.Dispose();
                break;
            }
            default:
                ctx.ReplyUnknownMethodError();
                break;
        }
    }

    // Only enabled items do anything, whatever a client sends.
    static void Click(List<Item> menu, int id)
    {
        if (menu.Find(i => i.Id == id) is { Enabled: true, Separator: false }) _ = Task.Run(() => Clicked(id));
    }

    static List<KeyValuePair<string, object>> MenuProps() => new()
    {
        new("Version", 3u),
        new("TextDirection", "ltr"),
        new("Status", "normal"),
        new("IconThemePath", Array.Empty<string>()),
    };

    // dbusmenu item properties; leaving one out means its default (visible, enabled, no toggle).
    static List<KeyValuePair<string, object>> ItemProps(Item item)
    {
        if (item.Separator) return new() { new("type", "separator") };
        var props = new List<KeyValuePair<string, object>> { new("label", item.Label.Replace("_", "__")) }; // _ marks a mnemonic
        if (!item.Enabled) props.Add(new("enabled", false));
        if (item.Check >= 0)
        {
            props.Add(new("toggle-type", "checkmark"));
            props.Add(new("toggle-state", item.Check));
        }
        return props;
    }

    // (ia{sv}av): id, properties, children as variants of the same.
    static void Node(ref MessageWriter w, int id, List<KeyValuePair<string, object>> props, List<Item> children, string[] names)
    {
        w.WriteStructureStart();
        w.WriteInt32(id);
        Dict(ref w, props, names);
        var arr = w.WriteArrayStart(DBusType.Variant);
        foreach (var c in children)
        {
            w.WriteSignature("(ia{sv}av)");
            Node(ref w, c.Id, ItemProps(c), new(), names);
        }
        w.WriteArrayEnd(arr);
    }

    // a{sv}, only the asked for names when there are any.
    static void Dict(ref MessageWriter w, List<KeyValuePair<string, object>> props, string[] names)
    {
        var dict = w.WriteDictionaryStart();
        foreach (var (key, value) in props)
        {
            if (names.Length > 0 && !names.Contains(key)) continue;
            w.WriteDictionaryEntryStart();
            w.WriteString(key);
            Variant(ref w, value);
        }
        w.WriteDictionaryEnd(dict);
    }

    static void Variant(ref MessageWriter w, object value)
    {
        switch (value)
        {
            case string s: w.WriteVariantString(s); break;
            case bool b: w.WriteVariantBool(b); break;
            case int i: w.WriteVariantInt32(i); break;
            case uint u: w.WriteVariantUInt32(u); break;
            case string[] a:
                w.WriteSignature("as");
                w.WriteArray(a);
                break;
        }
    }
}
