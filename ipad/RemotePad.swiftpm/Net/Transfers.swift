import Foundation
import Network
import SwiftUI
import UIKit
import CoreTransferable
import UniformTypeIdentifiers

// File transfers over the data socket (control port + 1). One transfer runs at a time; the rest queue.
// Everything stays on the main queue like Connection, so MainActor.assumeIsolated is safe in callbacks.
@MainActor
final class Transfers: ObservableObject {
    struct Job: Identifiable {
        enum Kind {
            case upload(URL)
            case download(root: String, path: String)
            case offer(String)
            case clipUp(URL)       // PNG staged in Outgoing, goes onto the laptop clipboard
            case clipDown          // laptop clipboard image, ends up on UIPasteboard
        }
        let id = UUID()
        var name: String
        var size: Double
        let kind: Kind
        var done: Double = 0
        var running = false
        var speed: Double = 0
        var dir: TransferRecord.Dir {
            switch kind {
            case .upload, .clipUp: return .up
            default: return .down
            }
        }
        var isClip: Bool {
            switch kind {
            case .clipUp, .clipDown: return true
            default: return false
            }
        }
    }

    @Published private(set) var jobs: [Job] = []

    let conn: Connection
    let store: Store
    let toasts: Toasts

    private var sock: NWConnection?
    private var fh: FileHandle?
    private var buf = Data()
    private var started = Date()
    private var lastProgress = Date()
    private var lastPublish = Date.distantPast
    private var sent: Double = 0
    private var expected: Double = 0
    private var partURL: URL?
    private var finalName: String?
    private var destURL: URL?
    private var watchdog: Task<Void, Never>?

    static let received: URL = folder("Received", in: .documentDirectory)
    static let outgoing: URL = folder("Outgoing", in: .cachesDirectory)

    private static func folder(_ name: String, in dir: FileManager.SearchPathDirectory) -> URL {
        let base = FileManager.default.urls(for: dir, in: .userDomainMask).first ?? FileManager.default.temporaryDirectory
        let url = base.appendingPathComponent(name, isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    init(conn: Connection, store: Store, toasts: Toasts) {
        self.conn = conn
        self.store = store
        self.toasts = toasts
    }

    // MARK: queueing

    // Picked files are copied into our own folder first, so retry still works after the picker's access ends.
    func upload(_ urls: [URL]) {
        var added = 0
        for u in urls {
            let scoped = u.startAccessingSecurityScopedResource()
            defer { if scoped { u.stopAccessingSecurityScopedResource() } }
            guard let dest = Self.stage(u) else {
                toasts.show("Couldn't read \(u.lastPathComponent)", .error)
                continue
            }
            enqueue(Job(name: dest.lastPathComponent, size: Self.size(of: dest), kind: .upload(dest)))
            added += 1
        }
        if added > 1 { toasts.show("Sending \(added) files", .info) }
    }

    func uploadStaged(_ url: URL) {
        enqueue(Job(name: url.lastPathComponent, size: Self.size(of: url), kind: .upload(url)))
    }

    func download(root: String, path: String, name: String, size: Double) {
        enqueue(Job(name: name, size: size, kind: .download(root: root, path: path)))
    }

    func offer(id: String, name: String, size: Double) {
        toasts.show("Receiving \(name) from \(conn.displayName)", .info)
        enqueue(Job(name: name, size: size, kind: .offer(id)))
    }

    // MARK: image clipboard

    func clipImageUp(_ img: UIImage) {
        guard let d = img.pngData() else {
            toasts.show("Couldn't read that image", .error)
            return
        }
        let url = Self.unique("Clipboard image.png", in: Self.outgoing)
        do {
            try d.write(to: url, options: .atomic)
        } catch {
            toasts.show("Couldn't prepare the image: \(error.localizedDescription)", .error)
            return
        }
        enqueue(Job(name: "Clipboard image", size: Double(d.count), kind: .clipUp(url)))
    }

    func clipImageDown() {
        enqueue(Job(name: "Clipboard image", size: 0, kind: .clipDown))
    }

    func retry(_ r: TransferRecord) {
        if r.clip == true {
            if r.dir == .down {
                clipImageDown()
            } else if let local = r.local, FileManager.default.fileExists(atPath: Self.outgoing.appendingPathComponent(local).path) {
                let url = Self.outgoing.appendingPathComponent(local)
                enqueue(Job(name: "Clipboard image", size: Self.size(of: url), kind: .clipUp(url)))
            } else {
                toasts.show("That image is gone; copy it again", .warn)
            }
        } else if r.dir == .up, let local = r.local, FileManager.default.fileExists(atPath: Self.outgoing.appendingPathComponent(local).path) {
            uploadStaged(Self.outgoing.appendingPathComponent(local))
        } else if r.dir == .down, let root = r.remoteRoot, let path = r.remotePath {
            download(root: root, path: path, name: r.name, size: r.size)
        } else {
            toasts.show("That one can't be retried; send it again", .warn)
        }
    }

    func cancel(_ id: UUID) {
        guard let i = jobs.firstIndex(where: { $0.id == id }) else { return }
        let job = jobs[i]
        if job.running {
            finish(job, error: "Cancelled", cancelled: true)
        } else {
            jobs.remove(at: i)
            record(job, state: .cancelled, error: nil)
        }
    }

    private func enqueue(_ job: Job) {
        jobs.append(job)
        next()
    }

    private func next() {
        guard sock == nil, let i = jobs.firstIndex(where: { !$0.running }) else { return }
        jobs[i].running = true
        start(jobs[i])
    }

    // MARK: running one job

    private func start(_ job: Job) {
        guard conn.isConnected, let host = conn.dataHost, let token = conn.currentToken,
              let port = NWEndpoint.Port(rawValue: UInt16(clamping: conn.dataPort)) else {
            finish(job, error: conn.isConnected ? "Couldn't work out the laptop's address. Reconnect by IP and try again." : "Not connected to a laptop")
            return
        }
        buf = Data()
        sent = 0
        expected = job.size
        started = Date()
        lastProgress = Date()
        partURL = nil
        finalName = nil
        destURL = nil

        var header: [String: Any] = ["token": token]
        switch job.kind {
        case .upload(let url):
            guard let h = try? FileHandle(forReadingFrom: url) else {
                finish(job, error: "The staged copy of this file is gone")
                return
            }
            fh = h
            header["t"] = "put"
            header["name"] = job.name
            header["size"] = Int64(job.size)
        case .download(let root, let path):
            header["t"] = "get"
            header["root"] = root
            header["path"] = path
        case .offer(let id):
            header["t"] = "get"
            header["offer"] = id
        case .clipUp(let url):
            guard let h = try? FileHandle(forReadingFrom: url) else {
                finish(job, error: "The staged image is gone")
                return
            }
            fh = h
            header["t"] = "put"
            header["name"] = "clipboard.png"
            header["size"] = Int64(job.size)
            header["clip"] = true
        case .clipDown:
            header["t"] = "get"
            header["clip"] = true
        }

        let tcp = NWProtocolTCP.Options()
        tcp.noDelay = true
        tcp.connectionTimeout = 6
        let c = NWConnection(host: NWEndpoint.Host(host), port: port, using: NWParameters(tls: nil, tcp: tcp))
        sock = c
        c.stateUpdateHandler = { [weak self] st in
            MainActor.assumeIsolated {
                guard let self, c === self.sock else { return }
                switch st {
                case .ready:
                    guard var d = try? JSONSerialization.data(withJSONObject: header) else { return }
                    d.append(0x0A)
                    c.send(content: d, completion: .contentProcessed { _ in })
                    if job.dir == .up { self.pump(job, c) }
                    self.receive(job, c)
                case .failed(let e), .waiting(let e):
                    self.finish(job, error: "Couldn't open the file channel to the laptop (\(e.localizedDescription)). Is port \(self.conn.dataPort) allowed through the firewall?")
                default:
                    break
                }
            }
        }
        c.start(queue: .main)

        watchdog?.cancel()
        watchdog = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                guard let self, self.sock === c else { return }
                if Date().timeIntervalSince(self.lastProgress) > 30 {
                    self.finish(job, error: "The transfer stalled for 30 seconds")
                    return
                }
            }
        }
    }

    // Upload: send a chunk, wait until the stack takes it, send the next. Natural backpressure.
    private func pump(_ job: Job, _ c: NWConnection) {
        guard c === sock, let fh else { return }
        let chunk = fh.readData(ofLength: 256 * 1024)
        if chunk.isEmpty { return }
        c.send(content: chunk, completion: .contentProcessed { [weak self] err in
            MainActor.assumeIsolated {
                guard let self, c === self.sock else { return }
                if let err {
                    self.finish(job, error: err.localizedDescription)
                    return
                }
                self.progress(job, Double(chunk.count))
                self.pump(job, c)
            }
        })
    }

    private func receive(_ job: Job, _ c: NWConnection) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [weak self] data, _, isDone, err in
            MainActor.assumeIsolated {
                guard let self, c === self.sock else { return }
                if let data, !data.isEmpty { self.got(job, data) }
                guard c === self.sock else { return }
                if let err {
                    self.finish(job, error: err.localizedDescription)
                } else if isDone {
                    self.finish(job, error: "The laptop closed the connection early")
                } else {
                    self.receive(job, c)
                }
            }
        }
    }

    private func got(_ job: Job, _ data: Data) {
        // Downloads switch to raw bytes once the get.ok header has been read.
        if fh != nil && job.dir == .down {
            write(job, data)
            return
        }
        buf.append(data)
        guard let nl = buf.firstIndex(of: 0x0A) else {
            if buf.count > 16_384 { finish(job, error: "The laptop sent an unreadable reply") }
            return
        }
        let line = Data(buf[buf.startIndex..<nl])
        let rest = Data(buf[buf.index(after: nl)...])
        buf = Data()
        guard let obj = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any], let t = obj["t"] as? String else {
            finish(job, error: "The laptop sent an unreadable reply")
            return
        }
        switch t {
        case "put.ok":
            finalName = obj["name"] as? String
            if job.isClip {
                finish(job, error: nil)
            } else {
                finish(job, error: nil, remote: ("received", obj["path"] as? String ?? finalName ?? job.name))
            }
        case "get.ok":
            let name = (obj["name"] as? String).map(Self.safeName) ?? job.name
            expected = (obj["size"] as? NSNumber)?.doubleValue ?? job.size
            let clip = job.isClip
            updateJob(job.id) { j in
                if !clip { j.name = name }
                j.size = self.expected
            }
            // Clipboard images only pass through a temp file, never the Received folder.
            let dest = clip ? FileManager.default.temporaryDirectory.appendingPathComponent("remotepad-clip-\(job.id.uuidString).png")
                            : Self.unique(name, in: Self.received)
            let part = dest.appendingPathExtension("part")
            FileManager.default.createFile(atPath: part.path, contents: nil)
            guard let h = try? FileHandle(forWritingTo: part) else {
                finish(job, error: "Couldn't create the file on this device")
                return
            }
            fh = h
            partURL = part
            destURL = dest
            finalName = dest.lastPathComponent
            if expected == 0 {
                finish(job, error: nil)
            } else if !rest.isEmpty {
                write(job, rest)
            }
        default:
            finish(job, error: obj["msg"] as? String ?? "The laptop refused the transfer")
        }
    }

    private func write(_ job: Job, _ data: Data) {
        guard let fh else { return }
        do {
            try fh.write(contentsOf: data)
        } catch {
            finish(job, error: "Couldn't save on this device: \(error.localizedDescription)")
            return
        }
        progress(job, Double(data.count))
        if sent >= expected { finish(job, error: nil) }
    }

    private func progress(_ job: Job, _ n: Double) {
        sent += n
        lastProgress = Date()
        // Publishing every chunk would redraw too often on fast Wi-Fi.
        if Date().timeIntervalSince(lastPublish) > 0.1 || sent >= expected {
            lastPublish = Date()
            let secs = max(Date().timeIntervalSince(started), 0.001)
            let s = sent
            updateJob(job.id) { $0.done = s; $0.speed = s / secs }
        }
    }

    private func updateJob(_ id: UUID, _ change: (inout Job) -> Void) {
        guard let i = jobs.firstIndex(where: { $0.id == id }) else { return }
        change(&jobs[i])
    }

    private func finish(_ job: Job, error: String?, cancelled: Bool = false, remote: (String, String)? = nil) {
        watchdog?.cancel()
        sock?.stateUpdateHandler = nil
        sock?.cancel()
        sock = nil
        try? fh?.close()
        fh = nil

        var error = error
        var localName: String?
        if job.dir == .down {
            if error == nil, let part = partURL, let dest = destURL {
                try? FileManager.default.moveItem(at: part, to: dest)
                if job.isClip {
                    if let img = UIImage(contentsOfFile: dest.path) {
                        UIPasteboard.general.image = img
                    } else {
                        error = "The laptop sent an image this device can't read"
                    }
                    try? FileManager.default.removeItem(at: dest)
                } else {
                    localName = dest.lastPathComponent
                }
            } else if let part = partURL {
                try? FileManager.default.removeItem(at: part)
            }
        } else {
            switch job.kind {
            case .upload(let url), .clipUp(let url): localName = url.lastPathComponent
            default: break
            }
        }

        jobs.removeAll { $0.id == job.id }
        var rec = makeRecord(job, state: cancelled ? .cancelled : (error == nil ? .done : .failed), error: cancelled ? nil : error)
        rec.local = localName
        if let remote {
            rec.remoteRoot = remote.0
            rec.remotePath = remote.1
            rec.name = finalName ?? job.name
        }
        save(rec)

        if cancelled {
            toasts.show("Cancelled \(job.name)", .info)
        } else if let error {
            toasts.show("\(job.name): \(error)", .error)
        } else if job.isClip {
            toasts.show(job.dir == .up ? "Image copied to \(conn.displayName)'s clipboard" : "Laptop image copied to this device", .success)
        } else {
            toasts.show(job.dir == .up ? "Sent \(rec.name) to \(conn.displayName)" : "Received \(rec.name)", .success)
        }
        next()
    }

    private func makeRecord(_ job: Job, state: TransferRecord.State, error: String?) -> TransferRecord {
        var r = TransferRecord(name: job.name, size: job.size, dir: job.dir, state: state, laptop: conn.target?.name, error: error)
        switch job.kind {
        case .download(let root, let path):
            r.remoteRoot = root
            r.remotePath = path
        case .offer(let id):
            r.offer = id
        case .upload(let url):
            r.local = url.lastPathComponent
        case .clipUp(let url):
            r.local = url.lastPathComponent
            r.clip = true
        case .clipDown:
            r.clip = true
        }
        return r
    }

    private func record(_ job: Job, state: TransferRecord.State, error: String?) {
        save(makeRecord(job, state: state, error: error))
    }

    private func save(_ r: TransferRecord) {
        var all = store.data.transfers
        all.insert(r, at: 0)
        if all.count > 300 { all.removeLast(all.count - 300) }
        store.data.transfers = all
    }

    // MARK: files on this device

    func localURL(_ r: TransferRecord) -> URL? {
        guard let name = r.local else { return nil }
        let url = (r.dir == .down ? Self.received : Self.outgoing).appendingPathComponent(name)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    // Removes the record now; the file itself goes after the undo window unless the record came back.
    func delete(_ r: TransferRecord) {
        guard let i = store.data.transfers.firstIndex(of: r) else { return }
        store.data.transfers.remove(at: i)
        toasts.show("Removed \(r.name)", .info) { [weak self] in
            guard let self else { return }
            self.store.data.transfers.insert(r, at: min(i, self.store.data.transfers.count))
        }
        let url = localURL(r)
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 6_000_000_000)
            guard let self, let url, !self.store.data.transfers.contains(where: { $0.id == r.id }) else { return }
            try? FileManager.default.removeItem(at: url)
        }
    }

    static func size(of url: URL) -> Double {
        Double((try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.int64Value ?? 0)
    }

    nonisolated static func safeName(_ s: String) -> String {
        let bad = CharacterSet(charactersIn: "/\\:\0")
        let cleaned = s.components(separatedBy: bad).joined(separator: "_").trimmingCharacters(in: .whitespaces)
        return cleaned.isEmpty || cleaned.hasPrefix(".") ? "file" + cleaned : cleaned
    }

    nonisolated static func unique(_ name: String, in dir: URL) -> URL {
        var url = dir.appendingPathComponent(name)
        let base = (name as NSString).deletingPathExtension
        let ext = (name as NSString).pathExtension
        var n = 1
        while FileManager.default.fileExists(atPath: url.path) || FileManager.default.fileExists(atPath: url.path + ".part") {
            url = dir.appendingPathComponent(ext.isEmpty ? "\(base) (\(n))" : "\(base) (\(n)).\(ext)")
            n += 1
        }
        return url
    }

    // Copies a picked file into Outgoing (used both by the document picker and the photo picker).
    nonisolated static func stage(_ src: URL) -> URL? {
        let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appendingPathComponent("Outgoing", isDirectory: true)
            ?? FileManager.default.temporaryDirectory
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let dest = unique(safeName(src.lastPathComponent), in: dir)
        do {
            try FileManager.default.copyItem(at: src, to: dest)
            return dest
        } catch {
            return nil
        }
    }
}

// Lets PhotosPicker hand over photos and videos as files (keeps the real name, no giant Data in memory).
struct PickedFile: Transferable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .movie) { received in
            guard let u = Transfers.stage(received.file) else { throw CocoaError(.fileReadUnknown) }
            return PickedFile(url: u)
        }
        FileRepresentation(importedContentType: .image) { received in
            guard let u = Transfers.stage(received.file) else { throw CocoaError(.fileReadUnknown) }
            return PickedFile(url: u)
        }
    }
}
