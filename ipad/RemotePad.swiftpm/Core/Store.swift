import Foundation
import SwiftUI
import UIKit

// One JSON file in Application Support, autosaved (debounced) on every change.
@MainActor
final class Store: ObservableObject {
    @Published var data: Persisted {
        didSet { scheduleSave() }
    }
    @Published var problem: String?

    private var saveTask: Task<Void, Never>?
    private let file: URL
    private let backup: URL

    init() {
        let dir = (try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true))
            ?? FileManager.default.temporaryDirectory
        let folder = dir.appendingPathComponent("RemotePad", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        file = folder.appendingPathComponent("store.json")
        backup = folder.appendingPathComponent("store.bak.json")
        data = Persisted()
        load()
    }

    private func load() {
        guard FileManager.default.fileExists(atPath: file.path) else { return }
        if let d = try? Data(contentsOf: file), let p = try? Self.decoder.decode(Persisted.self, from: d) {
            data = p
            return
        }
        // Main file is unreadable: fall back to the previous save and keep the broken one aside.
        let broken = file.deletingLastPathComponent().appendingPathComponent("store.broken-\(Int(Date().timeIntervalSince1970)).json")
        try? FileManager.default.moveItem(at: file, to: broken)
        if let d = try? Data(contentsOf: backup), let p = try? Self.decoder.decode(Persisted.self, from: d) {
            data = p
            problem = "Saved data was damaged, restored the previous save."
        } else {
            problem = "Saved data couldn't be read, started fresh. The old file was kept."
        }
    }

    private func scheduleSave() {
        saveTask?.cancel()
        saveTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 400_000_000)
            guard !Task.isCancelled else { return }
            self?.saveNow()
        }
    }

    func saveNow() {
        saveTask?.cancel()
        do {
            let d = try Self.encoder.encode(data)
            if FileManager.default.fileExists(atPath: file.path) {
                try? FileManager.default.removeItem(at: backup)
                try? FileManager.default.copyItem(at: file, to: backup)
            }
            try d.write(to: file, options: .atomic)
        } catch {
            problem = "Couldn't save: \(error.localizedDescription)"
        }
    }

    var settings: Settings { data.settings }

    // MARK: export / import

    func exportSettings() -> URL? {
        let e = SettingsExport(settings: data.settings, laptops: data.laptops, pins: data.pins,
                               hiddenApps: data.hiddenApps, bookmarks: data.bookmarks)
        guard let d = try? Self.encoder.encode(e) else { return nil }
        return Exporter.write(d, name: "remotepad-settings-\(Fmt.day()).json")
    }

    // Returns a summary for the toast, throws a readable error.
    func importSettings(from url: URL) throws -> String {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let d = try Data(contentsOf: url)
        guard let e = try? Self.decoder.decode(SettingsExport.self, from: d), e.app == "RemotePad" else {
            throw ImportError.notOurs
        }
        var p = data
        p.settings = e.settings
        var added = 0
        for l in e.laptops where !p.laptops.contains(where: { $0.id == l.id || ($0.host == l.host && $0.port == l.port && !l.host.isEmpty) }) {
            p.laptops.append(l)
            added += 1
        }
        p.pins = Array(Set(p.pins).union(e.pins))
        p.hiddenApps = Array(Set(p.hiddenApps).union(e.hiddenApps))
        for b in e.bookmarks where !p.bookmarks.contains(where: { $0.url == b.url }) {
            p.bookmarks.append(b)
        }
        data = p
        return "Imported settings, \(added) new laptop\(added == 1 ? "" : "s")"
    }

    enum ImportError: LocalizedError {
        case notOurs
        var errorDescription: String? { "That file isn't a RemotePad settings export." }
    }

    static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .iso8601
        e.outputFormatting = [.prettyPrinted, .sortedKeys]
        return e
    }()

    static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .iso8601
        return d
    }()
}

// MARK: - Keychain

enum Keychain {
    private static func base(_ key: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "RemotePad",
         kSecAttrAccount as String: key]
    }

    @discardableResult
    static func set(_ value: String, for key: String) -> Bool {
        SecItemDelete(base(key) as CFDictionary)
        var q = base(key)
        q[kSecValueData as String] = Data(value.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }

    static func get(_ key: String) -> String? {
        var q = base(key)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }

    static func delete(_ key: String) {
        SecItemDelete(base(key) as CFDictionary)
    }
}

// MARK: - Haptics

@MainActor
enum Haptics {
    static var on = true
    private static let light = UIImpactFeedbackGenerator(style: .light)
    private static let soft = UIImpactFeedbackGenerator(style: .soft)
    private static let rigid = UIImpactFeedbackGenerator(style: .rigid)
    private static let sel = UISelectionFeedbackGenerator()
    private static let note = UINotificationFeedbackGenerator()

    static func tap() { if on { light.impactOccurred() } }
    static func press() { if on { soft.impactOccurred(intensity: 0.8) } }
    static func click() { if on { rigid.impactOccurred(intensity: 0.7) } }
    static func tick() { if on { sel.selectionChanged() } }
    static func success() { if on { note.notificationOccurred(.success) } }
    static func warn() { if on { note.notificationOccurred(.warning) } }
    static func error() { if on { note.notificationOccurred(.error) } }
}

// MARK: - Toasts

@MainActor
final class Toasts: ObservableObject {
    enum Kind {
        case info, success, warn, error
        var icon: String {
            switch self {
            case .info: return "info.circle.fill"
            case .success: return "checkmark.circle.fill"
            case .warn: return "exclamationmark.triangle.fill"
            case .error: return "xmark.octagon.fill"
            }
        }
    }

    struct Toast: Identifiable {
        let id = UUID()
        let text: String
        let kind: Kind
        let undo: (() -> Void)?
    }

    @Published var current: Toast?
    private var hideTask: Task<Void, Never>?

    func show(_ text: String, _ kind: Kind = .info, undo: (() -> Void)? = nil) {
        let t = Toast(text: text, kind: kind, undo: undo)
        withAnimation(.spring(response: 0.42, dampingFraction: 0.78)) { current = t }
        switch kind {
        case .success: Haptics.success()
        case .warn: Haptics.warn()
        case .error: Haptics.error()
        case .info: break
        }
        hideTask?.cancel()
        let secs: UInt64 = undo == nil ? 2_600_000_000 : 5_000_000_000
        hideTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: secs)
            guard !Task.isCancelled, let self, self.current?.id == t.id else { return }
            withAnimation(.easeOut(duration: 0.25)) { self.current = nil }
        }
    }

    func dismiss() {
        hideTask?.cancel()
        withAnimation(.easeOut(duration: 0.2)) { current = nil }
    }

    func runUndo() {
        guard let u = current?.undo else { return }
        u()
        dismiss()
        Haptics.tap()
    }
}

// MARK: - Export files

enum Exporter {
    static func write(_ data: Data, name: String) -> URL? {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("exports", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent(name)
        do {
            try data.write(to: url, options: .atomic)
            return url
        } catch {
            return nil
        }
    }

    static func csv(_ rows: [[String]]) -> Data {
        let text = rows.map { row in
            row.map { cell in
                let c = cell.replacingOccurrences(of: "\"", with: "\"\"")
                return c.contains(",") || c.contains("\n") || c.contains("\"") ? "\"\(c)\"" : c
            }.joined(separator: ",")
        }.joined(separator: "\n")
        return Data(text.utf8)
    }

    // Plain paginated text PDF: a title and blocks of text.
    static func pdf(title: String, blocks: [String]) -> Data {
        let page = CGRect(x: 0, y: 0, width: 595, height: 842)
        let margin: CGFloat = 40
        let width = page.width - margin * 2
        let r = UIGraphicsPDFRenderer(bounds: page)
        let titleAttr: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 20, weight: .bold)]
        let bodyAttr: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 11), .foregroundColor: UIColor.darkGray]
        return r.pdfData { ctx in
            ctx.beginPage()
            var y = margin
            let t = NSAttributedString(string: title, attributes: titleAttr)
            t.draw(in: CGRect(x: margin, y: y, width: width, height: 30))
            y += 40
            for block in blocks {
                let s = NSAttributedString(string: block, attributes: bodyAttr)
                let h = ceil(s.boundingRect(with: CGSize(width: width, height: .greatestFiniteMagnitude),
                                            options: [.usesLineFragmentOrigin], context: nil).height)
                let fit = min(h, page.height - margin * 2)
                if y + fit > page.height - margin {
                    ctx.beginPage()
                    y = margin
                }
                s.draw(with: CGRect(x: margin, y: y, width: width, height: fit), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], context: nil)
                y += fit + 12
            }
        }
    }
}

// Lets .sheet(item:) present a share sheet for a file.
struct ShareItem: Identifiable {
    let id = UUID()
    let url: URL
}

struct ShareSheet: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [url], applicationActivities: nil)
    }
    func updateUIViewController(_ vc: UIActivityViewController, context: Context) {}
}
