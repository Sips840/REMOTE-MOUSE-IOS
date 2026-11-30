import SwiftUI

@main
struct RemotePadApp: App {
    @StateObject private var store: Store
    @StateObject private var toasts: Toasts
    @StateObject private var conn: Connection
    @StateObject private var disco = Discovery()
    @StateObject private var keys = KeyState()
    @State private var safe: Bool

    init() {
        Trace.start()
        let s = Store()
        Trace.log("store loaded: \(s.data.laptops.count) laptops, section \(s.data.lastSection.rawValue)")
        let t = Toasts()
        _store = StateObject(wrappedValue: s)
        _toasts = StateObject(wrappedValue: t)
        _conn = StateObject(wrappedValue: Connection(store: s, toasts: t))
        _safe = State(initialValue: Trace.lastLaunchFailed)
        Trace.log("app init done, safe mode \(Trace.lastLaunchFailed)")
    }

    var body: some Scene {
        WindowGroup {
            if safe {
                SafeModeView(lines: Trace.previous) { plain in
                    if plain {
                        store.data.settings.aurora = false
                        store.data.settings.touchEffects = false
                    }
                    Trace.log("leaving safe mode, plain \(plain)")
                    safe = false
                }
            } else {
                RootView(section: store.data.lastSection)
                    .environmentObject(store)
                    .environmentObject(toasts)
                    .environmentObject(conn)
                    .environmentObject(disco)
                    .environmentObject(keys)
            }
        }
    }
}

// Sticky modifiers shared by the Keyboard and Keys screens.
// Tap once = next key only, tap again = locked, third tap = off.
@MainActor
final class KeyState: ObservableObject {
    enum Latch { case off, once, locked }
    static let order = ["ctrl", "alt", "shift", "win"]
    @Published private(set) var mods: [String: Latch] = [:]

    func latch(_ m: String) -> Latch { mods[m] ?? .off }

    func tap(_ m: String) {
        switch latch(m) {
        case .off: mods[m] = .once
        case .once: mods[m] = .locked
        case .locked: mods[m] = .off
        }
        Haptics.click()
    }

    var active: [String] { Self.order.filter { latch($0) != .off } }

    // Mods for the key being sent now; one-shot latches drop afterwards.
    func consume() -> [String] {
        let a = active
        for (k, v) in mods where v == .once { mods[k] = .off }
        return a
    }

    func clear() { mods = [:] }
}
