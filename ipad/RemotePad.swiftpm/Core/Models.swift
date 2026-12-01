import Foundation
import UIKit

// MARK: - Sections

enum Section: String, Codable, CaseIterable, Identifiable {
    case trackpad, deck, media, mixer, keyboard, keys, apps, windows, web, clipboard, files, present, gamepad, voice, power, status, desk, playground, devices, settings

    var id: String { rawValue }

    var title: String {
        switch self {
        case .trackpad: return "Trackpad"
        case .deck: return "Deck"
        case .mixer: return "Mixer"
        case .present: return "Present"
        case .gamepad: return "Gamepad"
        case .voice: return "Voice"
        case .desk: return "Desk"
        case .media: return "Media"
        case .keyboard: return "Keyboard"
        case .keys: return "Keys"
        case .apps: return "Apps"
        case .windows: return "Windows"
        case .web: return "Web"
        case .clipboard: return "Clipboard"
        case .files: return "Files"
        case .power: return "Power"
        case .status: return "Status"
        case .playground: return "Playground"
        case .devices: return "Devices"
        case .settings: return "Settings"
        }
    }

    var icon: String {
        switch self {
        case .trackpad: return "cursorarrow.motionlines"
        case .deck: return "square.grid.3x3.square"
        case .mixer: return "slider.vertical.3"
        case .present: return "rectangle.on.rectangle.angled"
        case .gamepad: return "gamecontroller"
        case .voice: return "waveform"
        case .desk: return "clock"
        case .media: return "play.circle"
        case .keyboard: return "keyboard"
        case .keys: return "command"
        case .apps: return "square.grid.2x2"
        case .windows: return "macwindow.on.rectangle"
        case .web: return "globe"
        case .clipboard: return "doc.on.clipboard"
        case .files: return "arrow.up.arrow.down.circle"
        case .power: return "power"
        case .status: return "cpu"
        case .playground: return "sparkles"
        case .devices: return "laptopcomputer"
        case .settings: return "gearshape"
        }
    }

    var blurb: String {
        switch self {
        case .trackpad: return "Move, click, scroll, drag"
        case .deck: return "Your buttons, scenes, macros"
        case .mixer: return "Per app volume faders"
        case .present: return "Slides, laser pointer, timer"
        case .gamepad: return "Joystick and game keys"
        case .voice: return "Say it, the laptop does it"
        case .desk: return "Clock and now playing"
        case .media: return "Volume knob, playback, outputs"
        case .keyboard: return "Live typing and compose"
        case .keys: return "Fn, numpad, shortcuts"
        case .apps: return "Launch installed apps"
        case .windows: return "Switch open windows"
        case .web: return "Browser controls, bookmarks"
        case .clipboard: return "Phone to laptop clipboard"
        case .files: return "Send and browse files"
        case .power: return "Shutdown, sleep, lock"
        case .status: return "CPU, RAM, temperature"
        case .playground: return "Toys for idle hands"
        case .devices: return "Laptops and pairing"
        case .settings: return "Tuning, theme, backup"
        }
    }

    static let dock: [Section] = [.trackpad, .deck, .media, .mixer, .keyboard, .keys, .apps, .windows, .web, .clipboard, .files,
                                  .present, .gamepad, .voice, .power, .status, .desk, .playground]
}

// MARK: - Persisted models

struct Laptop: Codable, Identifiable, Hashable {
    var id = UUID()
    var name: String
    var host: String
    var port: Int = 50505
    var service: String?
    var agentId: String?
    var lastConnected: Date?
    var addedAt = Date()

    var address: String { host.isEmpty ? (service ?? "Bonjour") : "\(host):\(port)" }
}

enum ThemeMode: String, Codable, CaseIterable, Identifiable {
    case system, light, dark
    var id: String { rawValue }
    var title: String { rawValue.capitalized }
}

struct Settings: Codable, Equatable {
    var sensitivity = 1.6
    var acceleration = 0.8
    var scrollSpeed = 1.0
    var naturalScroll = true
    var tapToClick = true
    var longPressRightClick = true
    var threeFinger = true
    var touchEffects = true
    var haptics = true
    var theme: ThemeMode = .system
    var aurora = true
    var keepScreenOn = true
    var clipAutoReceive = true
    var clipAutoCopy = false
    var pasteAfterSend = false
    var powerDelay = 10
    var shakeToFind = true
    var laserSensitivity = 1.0
    var laserPad = false
    var presentBuzzMins = 5        // 0 = off
    var presentTargetMins = 0      // 0 = no target
}

struct Bookmark: Codable, Identifiable, Hashable {
    var id = UUID()
    var name: String
    var url: String
}

struct ClipItem: Codable, Identifiable, Hashable {
    enum Dir: String, Codable { case toLaptop, fromLaptop }
    var id = UUID()
    var text: String
    var dir: Dir
    var date = Date()
    var laptop: String?
    var pinned = false
}

struct TransferRecord: Codable, Identifiable, Hashable {
    enum Dir: String, Codable { case up, down }
    enum State: String, Codable { case done, failed, cancelled }
    var id = UUID()
    var name: String
    var size: Double
    var dir: Dir
    var date = Date()
    var state: State
    var laptop: String?
    var error: String?
    var local: String?        // file name in Received (downloads) or Outgoing (staged uploads)
    var remoteRoot: String?
    var remotePath: String?
    var offer: String?
    var clip: Bool?           // image clipboard transfer, not a file
}

struct AppItem: Codable, Identifiable, Hashable {
    var id: String
    var name: String
}

struct AppCache: Codable {
    var items: [AppItem]
    var updated: Date?
}

struct ToyScores: Codable, Equatable {
    var spins = 0.0
    var bestRPM = 0.0
    var lightsBest: Int?
    var lightsWins = 0
    var popped = 0
}

struct Persisted: Codable {
    var laptops: [Laptop] = []
    var lastLaptopId: UUID?
    var settings = Settings()
    var pins: [String] = []
    var hiddenApps: [String] = []
    var bookmarks: [Bookmark] = Persisted.defaultBookmarks
    var urlHistory: [String] = []
    var clips: [ClipItem] = []
    var appCache: [String: AppCache] = [:]
    var lastSection: Section = .trackpad
    var draft = ""
    var toys = ToyScores()
    var transfers: [TransferRecord] = []
    // Deck, macros, snippets and gamepad types live in Core/DeckModels.swift.
    var decks: [Deck] = []
    var macros: [Macro] = []
    var snippets: [Snippet] = []
    var gamepad = GamepadConfig()
    // Only used when the Keychain refuses to store (seen in some sideload setups).
    var tokenFallback: [String: String] = [:]

    static let defaultBookmarks = [
        Bookmark(name: "YouTube", url: "https://www.youtube.com"),
        Bookmark(name: "Netflix", url: "https://www.netflix.com"),
        Bookmark(name: "Facebook", url: "https://www.facebook.com")
    ]
}

// Old or partial files still load: every field falls back to its default.
extension KeyedDecodingContainer {
    func get<T: Decodable>(_ key: Key, _ fallback: T) -> T {
        (try? decodeIfPresent(T.self, forKey: key)) ?? fallback
    }
}

extension Settings {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = Settings()
        sensitivity = c.get(.sensitivity, d.sensitivity)
        acceleration = c.get(.acceleration, d.acceleration)
        scrollSpeed = c.get(.scrollSpeed, d.scrollSpeed)
        naturalScroll = c.get(.naturalScroll, d.naturalScroll)
        tapToClick = c.get(.tapToClick, d.tapToClick)
        longPressRightClick = c.get(.longPressRightClick, d.longPressRightClick)
        threeFinger = c.get(.threeFinger, d.threeFinger)
        touchEffects = c.get(.touchEffects, d.touchEffects)
        haptics = c.get(.haptics, d.haptics)
        theme = c.get(.theme, d.theme)
        aurora = c.get(.aurora, d.aurora)
        keepScreenOn = c.get(.keepScreenOn, d.keepScreenOn)
        clipAutoReceive = c.get(.clipAutoReceive, d.clipAutoReceive)
        clipAutoCopy = c.get(.clipAutoCopy, d.clipAutoCopy)
        pasteAfterSend = c.get(.pasteAfterSend, d.pasteAfterSend)
        powerDelay = c.get(.powerDelay, d.powerDelay)
        shakeToFind = c.get(.shakeToFind, d.shakeToFind)
        laserSensitivity = c.get(.laserSensitivity, d.laserSensitivity)
        laserPad = c.get(.laserPad, d.laserPad)
        presentBuzzMins = c.get(.presentBuzzMins, d.presentBuzzMins)
        presentTargetMins = c.get(.presentTargetMins, d.presentTargetMins)
    }
}

extension Persisted {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = Persisted()
        laptops = c.get(.laptops, d.laptops)
        lastLaptopId = try? c.decodeIfPresent(UUID.self, forKey: .lastLaptopId)
        settings = c.get(.settings, d.settings)
        pins = c.get(.pins, d.pins)
        hiddenApps = c.get(.hiddenApps, d.hiddenApps)
        bookmarks = c.get(.bookmarks, d.bookmarks)
        urlHistory = c.get(.urlHistory, d.urlHistory)
        clips = c.get(.clips, d.clips)
        appCache = c.get(.appCache, d.appCache)
        lastSection = c.get(.lastSection, d.lastSection)
        draft = c.get(.draft, d.draft)
        toys = c.get(.toys, d.toys)
        transfers = c.get(.transfers, d.transfers)
        decks = c.get(.decks, d.decks)
        macros = c.get(.macros, d.macros)
        snippets = c.get(.snippets, d.snippets)
        gamepad = c.get(.gamepad, d.gamepad)
        tokenFallback = c.get(.tokenFallback, d.tokenFallback)
    }
}

extension ToyScores {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        spins = c.get(.spins, 0)
        bestRPM = c.get(.bestRPM, 0)
        lightsBest = try? c.decodeIfPresent(Int.self, forKey: .lightsBest)
        lightsWins = c.get(.lightsWins, 0)
        popped = c.get(.popped, 0)
    }
}

// What goes into a settings export. Tokens never leave the device.
struct SettingsExport: Codable {
    var app = "RemotePad"
    var version = 1
    var exportedAt = Date()
    var settings: Settings
    var laptops: [Laptop]
    var pins: [String]
    var hiddenApps: [String]
    var bookmarks: [Bookmark]
}

// MARK: - Live models (from the agent)

struct NowPlaying: Decodable, Equatable {
    var title: String?
    var artist: String?
    var app: String?
    var playing: Bool?
    var pos: Double?
    var dur: Double?
    var artId: String?
}

struct AudioDevice: Decodable, Hashable, Identifiable {
    var id: String
    var name: String
    var isDefault: Bool?

    enum CodingKeys: String, CodingKey {
        case id, name
        case isDefault = "default"
    }
}

struct AudioInfo: Decodable, Equatable {
    var device: String?
    var volume: Double?
    var muted: Bool?
    var outputs: [String]?
    var devices: [AudioDevice]?

    enum CodingKeys: String, CodingKey { case device, volume, muted, outputs, devices }
}

// Field by field, so one odd value from the laptop can't throw the whole thing away.
extension AudioInfo {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        device = try? c.decodeIfPresent(String.self, forKey: .device)
        volume = try? c.decodeIfPresent(Double.self, forKey: .volume)
        muted = try? c.decodeIfPresent(Bool.self, forKey: .muted)
        outputs = try? c.decodeIfPresent([String].self, forKey: .outputs)
        devices = try? c.decodeIfPresent([AudioDevice].self, forKey: .devices)
    }
}

struct Monitor: Decodable, Hashable {
    var name: String?
    var w: Int
    var h: Int
    var x: Int?
    var y: Int?
    var hz: Int?
    var primary: Bool?
}

struct Info: Decodable {
    var host: String
    var os: String?
    var user: String?
    var cpu: String?
    var cores: Int?
    var ram: Double?
    var audio: AudioInfo?
    var monitors: [Monitor]?
    var brightness: Double?
    var media: NowPlaying?

    enum CodingKeys: String, CodingKey { case host, os, user, cpu, cores, ram, audio, monitors, brightness, media }
}

extension Info {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        host = (try? c.decodeIfPresent(String.self, forKey: .host)) ?? "Laptop"
        os = try? c.decodeIfPresent(String.self, forKey: .os)
        user = try? c.decodeIfPresent(String.self, forKey: .user)
        cpu = try? c.decodeIfPresent(String.self, forKey: .cpu)
        cores = try? c.decodeIfPresent(Int.self, forKey: .cores)
        ram = try? c.decodeIfPresent(Double.self, forKey: .ram)
        audio = try? c.decodeIfPresent(AudioInfo.self, forKey: .audio)
        monitors = try? c.decodeIfPresent([Monitor].self, forKey: .monitors)
        brightness = try? c.decodeIfPresent(Double.self, forKey: .brightness)
        media = try? c.decodeIfPresent(NowPlaying.self, forKey: .media)
    }
}

// The base64 art is not decoded here; Connection turns it into AlbumArt once per artId.
struct MediaState: Decodable, Equatable {
    var device: String?
    var volume: Double?
    var muted: Bool?
    var title: String?
    var artist: String?
    var app: String?
    var playing: Bool?
    var pos: Double?
    var dur: Double?
    var artId: String?
    var at: Date?             // when pos was read, set locally so the bar can tick between pushes

    // Position right now, ticking forward while playing.
    func position(at now: Date) -> Double? {
        guard let pos else { return nil }
        var p = pos
        if playing == true, let at { p += now.timeIntervalSince(at) }
        if let dur, dur > 0 { p = min(p, dur) }
        return max(0, p)
    }
}

struct AlbumArt {
    let id: String
    let image: UIImage
    let tint: UIColor?
}

struct MixItem: Identifiable {
    let id: String
    var name: String
    var vol: Double
    var muted: Bool
    var peak: Double
    var app: String?
    var icon: UIImage?
}

struct LaptopAlert: Identifiable {
    let id = UUID()
    let kind: String
    let msg: String
    var date = Date()

    var icon: String {
        switch kind {
        case "battery": return "battery.25"
        case "hot": return "thermometer.sun.fill"
        case "download": return "arrow.down.circle.fill"
        default: return "bell.fill"
        }
    }
}

struct Disk: Decodable, Hashable {
    var name: String
    var used: Double
    var total: Double
}

struct Battery: Decodable, Equatable {
    var pct: Double
    var charging: Bool?
    var mins: Double?
}

struct Proc: Decodable, Hashable {
    var name: String
    var mem: Double
}

struct Stats: Decodable {
    var cpu: Double
    var cores: Int?
    var ramUsed: Double
    var ramTotal: Double
    var temp: Double?
    var disks: [Disk]?
    var battery: Battery?
    var up: Double?
    var down: Double?
    var uptime: Double?
    var procs: Int?
    var top: [Proc]?

    var ramFrac: Double { ramTotal > 0 ? ramUsed / ramTotal : 0 }
}

struct Sample: Identifiable {
    let id = UUID()
    let date: Date
    let cpu: Double
    let ram: Double
    let temp: Double?
    let up: Double
    let down: Double
}

struct WinItem: Identifiable {
    let id: String
    let title: String
    let app: String
    let icon: UIImage?
}

extension UIImage {
    // Average colour from an 8x8 redraw; good enough for a glow. Washed out greys get nil.
    var averageColor: UIColor? {
        let side = 8
        var px = [UInt8](repeating: 0, count: side * side * 4)
        let ok: Bool = px.withUnsafeMutableBytes { raw in
            guard let ctx = CGContext(data: raw.baseAddress, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                                      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
                  let cg = cgImage else { return false }
            ctx.interpolationQuality = .medium
            ctx.draw(cg, in: CGRect(x: 0, y: 0, width: side, height: side))
            return true
        }
        guard ok else { return nil }
        var r = 0.0, g = 0.0, b = 0.0
        for i in stride(from: 0, to: px.count, by: 4) {
            r += Double(px[i])
            g += Double(px[i + 1])
            b += Double(px[i + 2])
        }
        let n = Double(side * side) * 255
        let c = UIColor(red: r / n, green: g / n, blue: b / n, alpha: 1)
        // Push saturation and brightness up so dull covers still give a visible tint.
        var h: CGFloat = 0, s: CGFloat = 0, v: CGFloat = 0, a: CGFloat = 0
        guard c.getHue(&h, saturation: &s, brightness: &v, alpha: &a) else { return c }
        if s < 0.08 { return nil }
        return UIColor(hue: h, saturation: min(1, s * 1.4 + 0.15), brightness: max(0.65, v), alpha: 1)
    }
}

// MARK: - Formatting

enum Fmt {
    static func bytes(_ b: Double) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(b), countStyle: .memory)
    }

    static func rate(_ b: Double) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(b), countStyle: .binary) + "/s"
    }

    static func uptime(_ s: Double) -> String {
        let t = Int(s)
        let d = t / 86400, h = (t % 86400) / 3600, m = (t % 3600) / 60
        if d > 0 { return "\(d)d \(h)h" }
        if h > 0 { return "\(h)h \(m)m" }
        return "\(m)m"
    }

    static func ago(_ date: Date?) -> String {
        guard let date else { return "never" }
        if Date().timeIntervalSince(date) < 60 { return "just now" }
        let f = RelativeDateTimeFormatter()
        f.unitsStyle = .short
        return f.localizedString(for: date, relativeTo: Date())
    }

    static func day(_ date: Date = Date()) -> String {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: date)
    }

    // 3:07 or 1:02:09
    static func clock(_ secs: Double) -> String {
        let t = max(0, Int(secs.rounded(.down)))
        let h = t / 3600, m = (t % 3600) / 60, s = t % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }

    static func time(_ date: Date) -> String {
        let f = DateFormatter()
        f.dateFormat = Calendar.current.isDateInToday(date) ? "HH:mm" : "d MMM HH:mm"
        return f.string(from: date)
    }

    static func stamp(_ date: Date) -> String {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd HH:mm:ss"
        return f.string(from: date)
    }
}
