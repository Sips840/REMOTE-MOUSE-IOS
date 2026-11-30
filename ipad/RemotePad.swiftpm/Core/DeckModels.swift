import Foundation

// Deck buttons, scenes (macros), snippets and the gamepad mapping. Everything here is saved in
// Persisted, so every type decodes tolerantly: missing or unknown fields fall back to defaults.

// MARK: - Actions

enum ActionKind: String, Codable, CaseIterable, Identifiable {
    case nothing, key, text, launch, url, media, volume, mute, mixer, brightness, screenshot, findCursor, power, macro, wait

    var id: String { rawValue }

    var title: String {
        switch self {
        case .nothing: return "Nothing"
        case .key: return "Key combo"
        case .text: return "Type text"
        case .launch: return "Open app"
        case .url: return "Open website"
        case .media: return "Media key"
        case .volume: return "Set volume"
        case .mute: return "Mute"
        case .mixer: return "App volume"
        case .brightness: return "Brightness"
        case .screenshot: return "Screenshot"
        case .findCursor: return "Find cursor"
        case .power: return "Lock or sleep"
        case .macro: return "Run scene"
        case .wait: return "Wait"
        }
    }

    var icon: String {
        switch self {
        case .nothing: return "circle.dashed"
        case .key: return "command"
        case .text: return "text.cursor"
        case .launch: return "square.grid.2x2"
        case .url: return "globe"
        case .media: return "playpause.fill"
        case .volume: return "speaker.wave.2.fill"
        case .mute: return "speaker.slash.fill"
        case .mixer: return "slider.vertical.3"
        case .brightness: return "sun.max.fill"
        case .screenshot: return "camera.viewfinder"
        case .findCursor: return "scope"
        case .power: return "lock.fill"
        case .macro: return "sparkles"
        case .wait: return "hourglass"
        }
    }

    var group: String {
        switch self {
        case .nothing, .key, .text: return "Keys and text"
        case .launch, .url: return "Apps and web"
        case .media, .volume, .mute, .mixer: return "Sound"
        case .brightness, .screenshot, .findCursor: return "Screen"
        case .power: return "System"
        case .macro, .wait: return "Flow"
        }
    }

    static let groups = ["Keys and text", "Apps and web", "Sound", "Screen", "System", "Flow"]
}

enum MuteMode: String, Codable, CaseIterable {
    case toggle, on, off

    var title: String {
        switch self {
        case .toggle: return "Toggle"
        case .on: return "Mute"
        case .off: return "Unmute"
        }
    }
}

// One step. Only the fields the kind uses matter; the rest keep their defaults so switching
// kinds in the editor never loses much.
struct Action: Codable, Hashable, Identifiable {
    var id = UUID()
    var kind: ActionKind = .nothing
    var key = ""
    var mods: [String] = []
    var text = ""
    var appId = ""
    var app = ""              // app name for launch, app name for mixer (matched at run time)
    var url = ""
    var media = "play_pause"
    var level = 0.5           // volume, brightness and mixer, 0...1
    var mute: MuteMode = .toggle
    var power = "lock"        // lock, sleep
    var macro: UUID?
    var seconds = 1.0

    static func make(_ k: ActionKind) -> Action {
        var a = Action()
        a.kind = k
        return a
    }

    static func combo(_ k: String, _ mods: [String] = []) -> Action {
        var a = make(.key)
        a.key = k
        a.mods = mods
        return a
    }

    static func typing(_ s: String) -> Action {
        var a = make(.text)
        a.text = s
        return a
    }

    static func site(_ u: String) -> Action {
        var a = make(.url)
        a.url = u
        return a
    }

    static func app(id: String, name: String) -> Action {
        var a = make(.launch)
        a.appId = id
        a.app = name
        return a
    }

    static func mediaKey(_ m: String) -> Action {
        var a = make(.media)
        a.media = m
        return a
    }

    static func volume(_ v: Double) -> Action {
        var a = make(.volume)
        a.level = v
        return a
    }

    static func muting(_ m: MuteMode) -> Action {
        var a = make(.mute)
        a.mute = m
        return a
    }

    static func bright(_ v: Double) -> Action {
        var a = make(.brightness)
        a.level = v
        return a
    }

    static func mixer(_ app: String, _ v: Double) -> Action {
        var a = make(.mixer)
        a.app = app
        a.level = v
        return a
    }

    static func system(_ p: String) -> Action {
        var a = make(.power)
        a.power = p
        return a
    }

    static func scene(_ id: UUID) -> Action {
        var a = make(.macro)
        a.macro = id
        return a
    }

    static func pause(_ s: Double) -> Action {
        var a = make(.wait)
        a.seconds = s
        return a
    }

    // Same action with a fresh id (duplicating a scene, importing).
    func copy() -> Action {
        var a = self
        a.id = UUID()
        return a
    }

    func summary(_ macros: [Macro] = []) -> String {
        switch kind {
        case .nothing: return "No action yet"
        case .key: return key.isEmpty ? "Choose a key" : ActionKeys.combo(key, mods)
        case .text:
            let t = text.replacingOccurrences(of: "\n", with: " ")
            if t.isEmpty { return "Type some text" }
            return "Type \"" + (t.count > 24 ? String(t.prefix(24)) + "..." : t) + "\""
        case .launch: return app.isEmpty ? (appId.isEmpty ? "Choose an app" : "Open \(appId)") : "Open \(app)"
        case .url: return url.isEmpty ? "Enter a web address" : "Open \(Self.host(url))"
        case .media: return ActionKeys.mediaName(media)
        case .volume: return "Volume \(Self.pct(level))"
        case .mute: return mute == .toggle ? "Toggle mute" : mute.title
        case .mixer: return app.isEmpty ? "Choose an app" : "\(app) volume \(Self.pct(level))"
        case .brightness: return "Brightness \(Self.pct(level))"
        case .screenshot: return "Take a screenshot"
        case .findCursor: return "Find the cursor"
        case .power: return power == "sleep" ? "Sleep" : "Lock"
        case .macro:
            guard let id = macro, let m = macros.first(where: { $0.id == id }) else { return "Choose a scene" }
            return "Run \(m.name)"
        case .wait: return "Wait \(Self.secs(seconds))"
        }
    }

    var icon: String {
        switch kind {
        case .media: return ActionKeys.mediaIcon(media)
        case .mute: return mute == .off ? "speaker.wave.2" : "speaker.slash.fill"
        case .power: return power == "sleep" ? "moon.fill" : "lock.fill"
        default: return kind.icon
        }
    }

    static func pct(_ v: Double) -> String { "\(Int((v * 100).rounded()))%" }

    static func secs(_ s: Double) -> String {
        s == s.rounded() ? "\(Int(s)) s" : String(format: "%.1f s", s)
    }

    static func host(_ u: String) -> String {
        let full = u.contains("://") ? u : "https://" + u
        guard let h = URL(string: full)?.host else { return u }
        return h.hasPrefix("www.") ? String(h.dropFirst(4)) : h
    }
}

// Key names from PROTOCOL.md, grouped for the pickers.
enum ActionKeys {
    struct KeyGroup: Hashable {
        let name: String
        let keys: [String]
    }

    struct Media: Hashable {
        let id: String
        let name: String
        let icon: String
    }

    static let mods = ["ctrl", "alt", "shift", "win"]

    static let groups: [KeyGroup] = [
        KeyGroup(name: "Letters", keys: "abcdefghijklmnopqrstuvwxyz".map { String($0) }),
        KeyGroup(name: "Numbers", keys: "1234567890".map { String($0) }),
        KeyGroup(name: "Editing", keys: ["enter", "space", "backspace", "delete", "tab", "esc", "insert"]),
        KeyGroup(name: "Arrows", keys: ["up", "down", "left", "right", "home", "end", "pgup", "pgdn"]),
        KeyGroup(name: "F keys", keys: (1...24).map { "f\($0)" }),
        KeyGroup(name: "System", keys: ["win", "alt", "ctrl", "shift", "menu", "printscreen", "capslock", "numlock"]),
        KeyGroup(name: "Numpad", keys: (0...9).map { "num\($0)" } + ["num_add", "num_sub", "num_mul", "num_div", "num_dec"])
    ]

    static let all: [String] = groups.flatMap { $0.keys }

    static let media: [Media] = [
        Media(id: "play_pause", name: "Play / Pause", icon: "playpause.fill"),
        Media(id: "next", name: "Next track", icon: "forward.fill"),
        Media(id: "prev", name: "Previous track", icon: "backward.fill"),
        Media(id: "stop", name: "Stop", icon: "stop.fill"),
        Media(id: "vol_up", name: "Volume up", icon: "speaker.plus.fill"),
        Media(id: "vol_down", name: "Volume down", icon: "speaker.minus.fill"),
        Media(id: "mute", name: "Mute toggle", icon: "speaker.slash.fill")
    ]

    static func mediaName(_ id: String) -> String { media.first { $0.id == id }?.name ?? id }
    static func mediaIcon(_ id: String) -> String { media.first { $0.id == id }?.icon ?? "playpause.fill" }

    static func label(_ k: String) -> String {
        switch k {
        case "enter": return "Enter"
        case "space": return "Space"
        case "backspace": return "Backspace"
        case "delete": return "Del"
        case "tab": return "Tab"
        case "esc": return "Esc"
        case "insert": return "Ins"
        case "up": return "Up"
        case "down": return "Down"
        case "left": return "Left"
        case "right": return "Right"
        case "home": return "Home"
        case "end": return "End"
        case "pgup": return "PgUp"
        case "pgdn": return "PgDn"
        case "win": return "Win"
        case "alt": return "Alt"
        case "ctrl": return "Ctrl"
        case "shift": return "Shift"
        case "menu": return "Menu"
        case "printscreen": return "PrtSc"
        case "capslock": return "Caps"
        case "numlock": return "NumLk"
        case "num_add": return "Num +"
        case "num_sub": return "Num -"
        case "num_mul": return "Num *"
        case "num_div": return "Num /"
        case "num_dec": return "Num ."
        default:
            if k.hasPrefix("num"), k.count == 4 { return "Num " + String(k.suffix(1)) }
            return k.count <= 3 ? k.uppercased() : k.capitalized
        }
    }

    static func combo(_ k: String, _ mods: [String]) -> String {
        (self.mods.filter { mods.contains($0) } + [k]).map { label($0) }.joined(separator: " + ")
    }
}

// MARK: - Deck

enum DeckStyle: String, Codable, CaseIterable {
    case button, toggle, knob

    var title: String { rawValue.capitalized }
}

enum KnobTarget: String, Codable, CaseIterable {
    case volume, brightness, mixer

    var title: String {
        switch self {
        case .volume: return "Volume"
        case .brightness: return "Brightness"
        case .mixer: return "App volume"
        }
    }
}

struct DeckButton: Codable, Hashable, Identifiable {
    var id = UUID()
    var title = ""
    var icon = "square.grid.2x2"
    var color = "orange"
    var style: DeckStyle = .button
    var action = Action()         // button, or toggle switching on
    var offAction = Action()      // toggle switching off
    var isOn = false
    var knob: KnobTarget = .volume
    var app = ""                  // mixer knob: app name, matched against the mixer at run time
    var level = 0.5
}

struct Deck: Codable, Hashable, Identifiable {
    var id = UUID()
    var name = "Deck"
    var columns = 0               // 0 = fit the width
    var buttons: [DeckButton] = []
}

struct Macro: Codable, Hashable, Identifiable {
    var id = UUID()
    var name = "Scene"
    var icon = "sparkles"
    var color = "purple"
    var steps: [Action] = []
}

struct Snippet: Codable, Hashable, Identifiable {
    var id = UUID()
    var title = ""
    var text = ""
    var uses = 0
    var lastUsed: Date?

    static func seeds() -> [Snippet] {
        [Snippet(title: "On my way", text: "On my way, be there in 10 minutes."),
         Snippet(title: "Date and time", text: "{date} {time}"),
         Snippet(title: "Phone clipboard", text: "{clipboard}")]
    }
}

// MARK: - Gamepad

enum StickKeys: String, Codable, CaseIterable {
    case wasd, arrows

    var title: String { self == .wasd ? "WASD" : "Arrows" }
}

struct GamepadConfig: Codable, Hashable {
    var stick: StickKeys = .wasd
    var a = "space"
    var b = "e"
    var x = "f"
    var y = "q"
    var l = "shift"
    var r = "ctrl"
    var deadzone = 0.3
}

// MARK: - Deck export file

struct DeckExport: Codable {
    var app = "RemotePad"
    var kind = "deck"
    var version = 1
    var exportedAt = Date()
    var deck = Deck()
    var macros: [Macro] = []     // scenes the deck's buttons run, so they keep working after import
}

// MARK: - First run

enum DeckSeed {
    static func fill(_ p: inout Persisted) {
        guard p.decks.isEmpty && p.macros.isEmpty else { return }

        var movie = Macro(name: "Movie night", icon: "film", color: "red")
        movie.steps = [.site("https://www.netflix.com"), .pause(3), .combo("f11"), .volume(0.6), .bright(0.4)]
        var focus = Macro(name: "Focus", icon: "brain.head.profile", color: "teal")
        focus.steps = [.muting(.on), .site("https://calendar.google.com"), .pause(1), .app(id: "", name: "Notepad")]

        func b(_ title: String, _ icon: String, _ color: String, _ a: Action) -> DeckButton {
            DeckButton(title: title, icon: icon, color: color, action: a)
        }
        var knob = DeckButton(title: "Volume", icon: "speaker.wave.2.fill", color: "blue")
        knob.style = .knob
        knob.knob = .volume
        var mute = DeckButton(title: "Mute", icon: "speaker.slash.fill", color: "red")
        mute.style = .toggle
        mute.action = .muting(.on)
        mute.offAction = .muting(.off)

        var main = Deck(name: "Main")
        main.buttons = [
            b("Play / Pause", "playpause.fill", "orange", .mediaKey("play_pause")),
            b("Next", "forward.fill", "orange", .mediaKey("next")),
            knob,
            mute,
            b("Screenshot", "camera.viewfinder", "purple", .make(.screenshot)),
            b("Find cursor", "scope", "yellow", .make(.findCursor)),
            b("Lock", "lock.fill", "gray", .system("lock")),
            b("Task View", "rectangle.3.group", "indigo", .combo("tab", ["win"])),
            b("Desktop", "menubar.dock.rectangle", "indigo", .combo("d", ["win"])),
            b("Copy", "doc.on.doc", "green", .combo("c", ["ctrl"])),
            b("Paste", "doc.on.clipboard", "green", .combo("v", ["ctrl"])),
            b("Movie night", "film", "red", .scene(movie.id))
        ]
        p.decks = [main]
        p.macros = [movie, focus]
    }
}

// MARK: - Tolerant decoding

extension Action {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = Action()
        id = c.get(.id, UUID())
        kind = c.get(.kind, d.kind)
        key = c.get(.key, d.key)
        mods = c.get(.mods, d.mods)
        text = c.get(.text, d.text)
        appId = c.get(.appId, d.appId)
        app = c.get(.app, d.app)
        url = c.get(.url, d.url)
        media = c.get(.media, d.media)
        level = c.get(.level, d.level)
        mute = c.get(.mute, d.mute)
        power = c.get(.power, d.power)
        macro = try? c.decodeIfPresent(UUID.self, forKey: .macro)
        seconds = c.get(.seconds, d.seconds)
    }
}

extension DeckButton {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = DeckButton()
        id = c.get(.id, UUID())
        title = c.get(.title, d.title)
        icon = c.get(.icon, d.icon)
        color = c.get(.color, d.color)
        style = c.get(.style, d.style)
        action = c.get(.action, d.action)
        offAction = c.get(.offAction, d.offAction)
        isOn = c.get(.isOn, d.isOn)
        knob = c.get(.knob, d.knob)
        app = c.get(.app, d.app)
        level = c.get(.level, d.level)
    }
}

extension Deck {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = Deck()
        id = c.get(.id, UUID())
        name = c.get(.name, d.name)
        columns = c.get(.columns, d.columns)
        buttons = c.get(.buttons, d.buttons)
    }
}

extension Macro {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = Macro()
        id = c.get(.id, UUID())
        name = c.get(.name, d.name)
        icon = c.get(.icon, d.icon)
        color = c.get(.color, d.color)
        steps = c.get(.steps, d.steps)
    }
}

extension Snippet {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = Snippet()
        id = c.get(.id, UUID())
        title = c.get(.title, d.title)
        text = c.get(.text, d.text)
        uses = c.get(.uses, d.uses)
        lastUsed = try? c.decodeIfPresent(Date.self, forKey: .lastUsed)
    }
}

extension GamepadConfig {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = GamepadConfig()
        stick = c.get(.stick, d.stick)
        a = c.get(.a, d.a)
        b = c.get(.b, d.b)
        x = c.get(.x, d.x)
        y = c.get(.y, d.y)
        l = c.get(.l, d.l)
        r = c.get(.r, d.r)
        deadzone = c.get(.deadzone, d.deadzone)
    }
}

extension DeckExport {
    // app and kind default to empty here so any random JSON fails validation instead of passing as a deck.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = DeckExport()
        app = c.get(.app, "")
        kind = c.get(.kind, "")
        version = c.get(.version, d.version)
        exportedAt = c.get(.exportedAt, d.exportedAt)
        deck = c.get(.deck, d.deck)
        macros = c.get(.macros, d.macros)
    }
}
