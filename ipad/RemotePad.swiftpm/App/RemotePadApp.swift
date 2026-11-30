import SwiftUI

@main
struct RemotePadApp: App {
    @StateObject private var store: Store
    @StateObject private var toasts: Toasts
    @StateObject private var conn: Connection
    @StateObject private var disco = Discovery()
    @StateObject private var keys = KeyState()

    init() {
        let s = Store()
        let t = Toasts()
        _store = StateObject(wrappedValue: s)
        _toasts = StateObject(wrappedValue: t)
        _conn = StateObject(wrappedValue: Connection(store: s, toasts: t))
    }

    var body: some Scene {
        WindowGroup {
            RootView(section: store.data.lastSection)
                .environmentObject(store)
                .environmentObject(toasts)
                .environmentObject(conn)
                .environmentObject(disco)
                .environmentObject(keys)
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
