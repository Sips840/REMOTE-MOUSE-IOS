import Foundation
import UIKit

// Runs deck actions and scenes. One shared instance so the Deck, Voice and anything else
// see the same "scene running, step n" state.
@MainActor
final class ActionRunner: ObservableObject {
    static let shared = ActionRunner()

    @Published private(set) var macroId: UUID?
    @Published private(set) var step = 0
    @Published private(set) var steps = 0
    @Published private(set) var busy: Set<UUID> = []

    private var task: Task<Void, Never>?
    private var token = UUID()

    enum Outcome {
        case ok(String?)
        case fail(String, shown: Bool)    // shown: Connection already toasted it
    }

    func isRunning(_ id: UUID?) -> Bool { id != nil && macroId == id }

    // 0...1 for a progress ring; counts the current step as half done.
    var progress: Double {
        steps == 0 ? 0 : min(1, (Double(step) + 0.5) / Double(steps))
    }

    // MARK: run

    func run(_ a: Action, _ conn: Connection, done: ((Bool, String) -> Void)? = nil) {
        if a.kind == .macro {
            guard let id = a.macro, let m = conn.store.data.macros.first(where: { $0.id == id }) else {
                conn.toasts.show("That scene no longer exists. Edit the button to pick another.", .warn)
                done?(false, "Scene not found")
                return
            }
            run(m, conn, done: done)
            return
        }
        guard a.kind != .nothing else {
            conn.toasts.show("No action set yet. Tap the pencil to give it one.", .info)
            done?(false, "No action")
            return
        }
        guard conn.isConnected else {
            conn.notConnected()
            done?(false, "Not connected")
            return
        }
        Haptics.tap()
        busy.insert(a.id)
        Task {
            let r = await perform(a, conn, stack: [])
            busy.remove(a.id)
            switch r {
            case .ok(let msg):
                if let msg { conn.toasts.show(msg, .success) }
                done?(true, msg ?? a.summary(conn.store.data.macros))
            case .fail(let msg, let shown):
                if !shown { conn.toasts.show(msg, .error) }
                done?(false, msg)
            }
        }
    }

    func run(_ m: Macro, _ conn: Connection, done: ((Bool, String) -> Void)? = nil) {
        guard !m.steps.isEmpty else {
            conn.toasts.show("\(m.name) has no steps yet", .info)
            done?(false, "No steps")
            return
        }
        guard conn.isConnected else {
            conn.notConnected()
            done?(false, "Not connected")
            return
        }
        task?.cancel()
        let my = UUID()
        token = my
        macroId = m.id
        step = 0
        steps = m.steps.count
        Haptics.press()
        task = Task {
            let r = await runSteps(m, conn, stack: [m.id], top: true)
            guard token == my else { return }
            macroId = nil
            task = nil
            switch r {
            case .ok:
                conn.toasts.show("Ran \(m.name)", .success)
                done?(true, "Ran \(m.name)")
            case .fail(let msg, _):
                if Task.isCancelled {
                    done?(false, "Stopped")
                } else {
                    conn.toasts.show(msg, .error)
                    done?(false, msg)
                }
            }
        }
    }

    func cancel() {
        guard macroId != nil else { return }
        token = UUID()
        task?.cancel()
        task = nil
        macroId = nil
        Haptics.warn()
    }

    // MARK: steps

    private func runSteps(_ m: Macro, _ conn: Connection, stack: [UUID], top: Bool) async -> Outcome {
        for (i, s) in m.steps.enumerated() {
            if Task.isCancelled { return .fail("Stopped", shown: true) }
            if top { step = i }
            let r = await perform(s, conn, stack: stack)
            if case .fail(let msg, let shown) = r {
                return .fail(top ? "\(m.name) stopped at step \(i + 1): \(msg)" : msg, shown: shown && !top)
            }
            // Small gap so consecutive key combos don't run into each other.
            if s.kind != .wait { try? await Task.sleep(nanoseconds: 120_000_000) }
        }
        return .ok(nil)
    }

    private func perform(_ a: Action, _ conn: Connection, stack: [UUID]) async -> Outcome {
        if a.kind != .wait && a.kind != .nothing && a.kind != .macro && !conn.isConnected {
            return .fail("Not connected", shown: false)
        }
        switch a.kind {
        case .nothing:
            return .ok(nil)
        case .key:
            guard !a.key.isEmpty else { return .fail("No key chosen", shown: false) }
            conn.key(a.key, a.mods)
            return .ok(nil)
        case .text:
            let s = Self.fill(a.text)
            guard !s.isEmpty else { return .fail("Nothing to type", shown: false) }
            conn.text(s)
            return .ok(nil)
        case .launch:
            guard let app = await resolveApp(a, conn) else {
                return .fail("Couldn't find \(a.app.isEmpty ? "that app" : a.app) on \(conn.displayName)", shown: false)
            }
            let ok = await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
                conn.launch(app) { c.resume(returning: $0) }
            }
            return ok ? .ok(nil) : .fail("Couldn't open \(app.name)", shown: true)
        case .url:
            guard let u = WebScreen.normalize(a.url) else { return .fail("\"\(a.url)\" isn't a web address", shown: false) }
            let ok = await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
                conn.openURL(u) { c.resume(returning: $0) }
            }
            return ok ? .ok("Opened \(Action.host(u))") : .fail("Couldn't open \(Action.host(u))", shown: true)
        case .media:
            conn.mediaKey(a.media)
            return .ok(nil)
        case .volume:
            conn.setVolume(min(1, max(0, a.level)))
            return .ok(nil)
        case .mute:
            switch a.mute {
            case .toggle: conn.mediaKey("mute")
            case .on: conn.setMute(true)
            case .off: conn.setMute(false)
            }
            return .ok(nil)
        case .mixer:
            guard let m = await mixItem(a.app, conn) else {
                return .fail("\(a.app.isEmpty ? "That app" : a.app) isn't playing sound right now", shown: false)
            }
            conn.mixSet(m.id, a.level)
            return .ok(nil)
        case .brightness:
            conn.setBrightness(Int((min(1, max(0, a.level)) * 100).rounded()))
            return .ok(nil)
        case .screenshot:
            conn.screenshot()
            return .ok(nil)
        case .findCursor:
            conn.findCursor()
            return .ok(nil)
        case .power:
            let ok = await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
                conn.power(a.power) { c.resume(returning: $0) }
            }
            guard ok else { return .fail("\(conn.displayName) didn't \(a.power)", shown: true) }
            return .ok(a.power == "sleep" ? "\(conn.displayName) is going to sleep" : "Locked \(conn.displayName)")
        case .macro:
            guard let id = a.macro, let m = conn.store.data.macros.first(where: { $0.id == id }) else {
                return .fail("That scene no longer exists", shown: false)
            }
            if stack.contains(id) { return .fail("\(m.name) runs itself, stopped to avoid a loop", shown: false) }
            if stack.count >= 4 { return .fail("Scenes are nested too deep", shown: false) }
            return await runSteps(m, conn, stack: stack + [id], top: false)
        case .wait:
            try? await Task.sleep(nanoseconds: UInt64(max(0, a.seconds) * 1_000_000_000))
            return Task.isCancelled ? .fail("Stopped", shown: true) : .ok(nil)
        }
    }

    // MARK: lookups

    // Catalog id first, then the name (ids can change when the laptop reinstalls things).
    private func resolveApp(_ a: Action, _ conn: Connection) async -> AppItem? {
        if conn.apps.isEmpty && conn.isConnected {
            conn.loadApps()
            for _ in 0..<30 where conn.apps.isEmpty && conn.appsLoading {
                try? await Task.sleep(nanoseconds: 100_000_000)
            }
        }
        if !a.appId.isEmpty, let hit = conn.apps.first(where: { $0.id == a.appId }) { return hit }
        if !a.app.isEmpty, let hit = Self.best(a.app, conn.apps, { $0.name }) { return hit }
        if !a.appId.isEmpty { return AppItem(id: a.appId, name: a.app.isEmpty ? a.appId : a.app) }
        return nil
    }

    // Mixer ids change every session, so scenes and knobs store the app name.
    func mixItem(_ name: String, _ conn: Connection) async -> MixItem? {
        if conn.mix.isEmpty && conn.isConnected {
            conn.loadMix()
            for _ in 0..<20 where conn.mix.isEmpty {
                try? await Task.sleep(nanoseconds: 100_000_000)
            }
        }
        return Self.mixMatch(name, conn.mix)
    }

    nonisolated static func mixMatch(_ name: String, _ items: [MixItem]) -> MixItem? {
        let q = name.trimmingCharacters(in: .whitespaces).lowercased()
        guard !q.isEmpty else { return nil }
        if q == "master" || q == "system" { return items.first { $0.id == "master" } }
        return best(q, items) { "\($0.app ?? "") \($0.name)" }
    }

    // Loose name matching for spoken or remembered names: exact, prefix, word prefix, contains, letters in order.
    nonisolated static func best<T>(_ query: String, _ items: [T], _ name: (T) -> String) -> T? {
        let q = query.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return nil }
        let squashed = q.replacingOccurrences(of: " ", with: "")
        var top: T?
        var topScore = 0
        var topLen = Int.max
        for it in items {
            let n = name(it).lowercased()
            let ns = n.replacingOccurrences(of: " ", with: "")
            var s = 0
            if n == q || ns == squashed {
                s = 100
            } else if n.hasPrefix(q) || ns.hasPrefix(squashed) {
                s = 80
            } else if n.split(separator: " ").contains(where: { $0.hasPrefix(q) }) {
                s = 70
            } else if n.contains(q) || ns.contains(squashed) {
                s = 60
            } else if q.count >= 3 && inOrder(squashed, ns) {
                s = 25
            }
            if s > topScore || (s == topScore && s > 0 && n.count < topLen) {
                top = it
                topScore = s
                topLen = n.count
            }
        }
        return top
    }

    nonisolated private static func inOrder(_ q: String, _ s: String) -> Bool {
        var it = s.makeIterator()
        for ch in q {
            var found = false
            while let c = it.next() {
                if c == ch { found = true; break }
            }
            if !found { return false }
        }
        return true
    }

    // Snippet fill-ins.
    static func fill(_ s: String) -> String {
        guard s.contains("{") else { return s }
        let now = Date()
        var out = s
        out = out.replacingOccurrences(of: "{date}", with: now.formatted(date: .abbreviated, time: .omitted))
        out = out.replacingOccurrences(of: "{time}", with: now.formatted(date: .omitted, time: .shortened))
        if out.contains("{clipboard}") {
            out = out.replacingOccurrences(of: "{clipboard}", with: UIPasteboard.general.string ?? "")
        }
        return out
    }
}
