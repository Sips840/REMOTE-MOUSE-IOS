import Foundation
import Network
import UIKit

// Owns the socket to the laptop agent. Everything runs on the main queue; network
// callbacks are delivered there too, so MainActor.assumeIsolated is safe.
@MainActor
final class Connection: ObservableObject {
    enum Phase: Equatable {
        case idle, connecting, pairing, connected
        case reconnecting(Int)
        case offline(String)
    }

    enum Reply {
        case ok([String: Any])
        case fail(String)
    }

    @Published private(set) var phase: Phase = .idle {
        didSet { if phase != oldValue { Trace.log("phase \(phase)") } }
    }
    @Published private(set) var target: Laptop?
    @Published private(set) var lastError: String?
    @Published private(set) var hostName: String?
    @Published private(set) var os: String?

    @Published var info: Info?
    @Published var infoError: String?
    @Published var stats: Stats?
    @Published var history: [Sample] = []
    @Published var media: MediaState?
    @Published var apps: [AppItem] = []
    @Published var appsUpdated: Date?
    @Published var appsLoading = false
    @Published var windows: [WinItem] = []
    @Published var windowsLoading = false
    @Published var pairMsg: String?
    @Published var pinLeft = 3
    @Published var pairBusy = false
    @Published var dragging = false
    @Published private(set) var art: AlbumArt?
    @Published var mix: [MixItem] = []
    @Published var mixLoading = false
    @Published var alerts: [LaptopAlert] = []
    @Published var blanked = false
    @Published var shooting = false
    @Published var switchingOutput: String?

    let store: Store
    let toasts: Toasts

    private var conn: NWConnection?
    private var buf = Data()
    private var attempt = 0
    private var auto = false
    private var foreground = true
    private var byeMsg: String?
    private var agentId: String?
    private var resolvedIP: String?
    private var timeoutTask: Task<Void, Never>?
    private var retryTask: Task<Void, Never>?
    private var pingTask: Task<Void, Never>?
    private var lastRx = Date()
    private var pending: [String: (Reply) -> Void] = [:]
    private var rid = 0
    private var topicCount: [String: Int] = [:]

    private var moveAcc = CGPoint.zero
    private var scrollAcc = CGPoint.zero
    private var zoomAcc: CGFloat = 0
    private var flushQueued = false
    private var lastFlush = Date.distantPast
    private var volPending: Double?
    private var volQueued = false
    private var mixPending: [String: Double] = [:]
    private var mixQueued = false
    private var mixEdits: [String: Date] = [:]
    private var laserNext: CGPoint?
    private var laserQueued = false
    private var laserAt = Date.distantPast
    private var offlineToastAt = Date.distantPast

    static let service = "_remotepad._tcp"

    init(store: Store, toasts: Toasts) {
        self.store = store
        self.toasts = toasts
    }

    var isConnected: Bool { phase == .connected }

    // File transfer: a second socket on port + 1, authenticated with the same pairing token.
    var onOffer: ((String, String, Double) -> Void)?
    var dataHost: String? { resolvedIP ?? ((target?.host.isEmpty ?? true) ? nil : target?.host) }
    var dataPort: Int { (target?.port ?? 50505) + 1 }
    var currentToken: String? { target.flatMap { token(for: $0) } }

    var displayName: String {
        target?.name ?? hostName ?? "laptop"
    }

    // MARK: lifecycle

    func connect(_ l: Laptop) {
        teardown()
        target = l
        resolvedIP = nil
        attempt = 0
        auto = true
        byeMsg = nil
        lastError = nil
        hostName = nil
        info = nil
        stats = nil
        history = []
        media = nil
        art = nil
        mix = []
        blanked = false
        windows = []
        if let cache = store.data.appCache[l.id.uuidString] {
            apps = cache.items
            appsUpdated = cache.updated
        } else {
            apps = []
            appsUpdated = nil
        }
        open()
    }

    func connect(service name: String) {
        if let saved = store.data.laptops.first(where: { $0.service == name }) {
            connect(saved)
        } else {
            connect(Laptop(name: name, host: "", service: name))
        }
    }

    func disconnect() {
        auto = false
        teardown()
        phase = .idle
        lastError = nil
    }

    func retryNow() {
        guard target != nil else { return }
        teardown()
        attempt = 0
        auto = true
        byeMsg = nil
        open()
    }

    func autoConnect() {
        guard phase == .idle, let id = store.data.lastLaptopId,
              let l = store.data.laptops.first(where: { $0.id == id }) else { return }
        connect(l)
    }

    func setForeground(_ fg: Bool) {
        guard fg != foreground else { return }
        foreground = fg
        if fg {
            if auto, target != nil, !isConnected {
                attempt = 0
                open()
            }
        } else {
            // iOS kills sockets in the background anyway; drop cleanly and come back on resume.
            if conn != nil || retryTask != nil {
                teardown()
                if auto { phase = .reconnecting(0) }
            }
        }
    }

    private func open() {
        guard let l = target else { return }
        retryTask?.cancel()
        retryTask = nil
        phase = attempt == 0 ? .connecting : .reconnecting(attempt)

        let tcp = NWProtocolTCP.Options()
        tcp.noDelay = true
        tcp.connectionTimeout = 5
        tcp.enableKeepalive = true
        let params = NWParameters(tls: nil, tcp: tcp)

        // Prefer the last known IP; every other retry goes through Bonjour in case DHCP moved the laptop.
        let ep: NWEndpoint
        if let svc = l.service, l.host.isEmpty || attempt % 2 == 1 {
            ep = .service(name: svc, type: Self.service, domain: "local.", interface: nil)
        } else {
            let port = NWEndpoint.Port(rawValue: UInt16(clamping: l.port)) ?? 50505
            ep = .hostPort(host: NWEndpoint.Host(l.host), port: port)
        }

        let c = NWConnection(to: ep, using: params)
        conn = c
        buf = Data()
        lastRx = Date()
        c.stateUpdateHandler = { [weak self] st in
            MainActor.assumeIsolated { self?.onState(st, c) }
        }
        c.start(queue: .main)
        receive(c)

        timeoutTask?.cancel()
        timeoutTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 5_000_000_000)
            guard !Task.isCancelled, let self, self.conn === c else { return }
            self.fail(self.unreachable)
        }
    }

    private var unreachable: String {
        "Can't reach \(displayName). Check the agent is running and both are on the same Wi-Fi."
    }

    private func onState(_ st: NWConnection.State, _ c: NWConnection) {
        guard c === conn else { return }
        switch st {
        case .ready:
            lastRx = Date()
            if case let .hostPort(host, _) = c.currentPath?.remoteEndpoint {
                let h = "\(host)".components(separatedBy: "%").first ?? ""
                if h.contains(".") { resolvedIP = h }
            }
            var hello: [String: Any] = ["t": "hello", "name": UIDevice.current.name, "v": 2]
            if let l = target, let tok = token(for: l) { hello["token"] = tok }
            sendRaw(hello)
        case .waiting(let err):
            fail(describe(err))
        case .failed(let err):
            fail(describe(err))
        default:
            break
        }
    }

    private func describe(_ err: NWError) -> String {
        switch err {
        case .dns(let code) where code == -65570:
            return "Local Network access is off for RemotePad. Turn it on in Settings > Privacy & Security > Local Network."
        case .posix(let code) where code == .ECONNREFUSED:
            return "\(displayName) refused the connection. Is the RemotePad agent running?"
        case .posix(let code) where code == .ENETUNREACH || code == .EHOSTUNREACH:
            return "No route to \(displayName). Are you on the same Wi-Fi?"
        default:
            return unreachable
        }
    }

    private func teardown() {
        timeoutTask?.cancel()
        timeoutTask = nil
        retryTask?.cancel()
        retryTask = nil
        pingTask?.cancel()
        pingTask = nil
        conn?.stateUpdateHandler = nil
        conn?.cancel()
        conn = nil
        buf = Data()
        moveAcc = .zero
        scrollAcc = .zero
        zoomAcc = 0
        dragging = false
        pairBusy = false
        appsLoading = false
        windowsLoading = false
        mixLoading = false
        shooting = false
        switchingOutput = nil
        laserNext = nil
        mixPending = [:]
        let cbs = pending
        pending = [:]
        for cb in cbs.values { cb(.fail("Disconnected")) }
    }

    private func fail(_ reason: String) {
        let wasConnected = phase == .connected
        let why = byeMsg ?? reason
        teardown()
        lastError = why
        if wasConnected {
            toasts.show("Lost connection to \(displayName)", .warn)
        }
        guard auto, foreground, target != nil else {
            phase = .offline(why)
            return
        }
        attempt += 1
        phase = .reconnecting(attempt)
        let delays: [UInt64] = [1, 2, 4, 8, 15]
        let d = delays[min(attempt - 1, delays.count - 1)]
        retryTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: d * 1_000_000_000)
            guard !Task.isCancelled else { return }
            self?.open()
        }
    }

    // MARK: receive

    private func receive(_ c: NWConnection) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, done, err in
            MainActor.assumeIsolated {
                guard let self, c === self.conn else { return }
                if let data, !data.isEmpty { self.ingest(data) }
                guard c === self.conn else { return }
                if let err {
                    self.fail(self.describe(err))
                } else if done {
                    self.fail(self.byeMsg ?? "\(self.displayName) closed the connection.")
                } else {
                    self.receive(c)
                }
            }
        }
    }

    private func ingest(_ data: Data) {
        buf.append(data)
        while let i = buf.firstIndex(of: 0x0A) {
            let line = Data(buf[buf.startIndex..<i])
            buf.removeSubrange(buf.startIndex...i)
            if !line.isEmpty { handle(line) }
        }
        if buf.count > 2_000_000 {
            fail("The laptop sent something unreadable.")
        }
    }

    private func handle(_ line: Data) {
        guard let obj = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any],
              let t = obj["t"] as? String else { return }
        lastRx = Date()
        let ref = obj["ref"] as? String

        switch t {
        case "welcome":
            timeoutTask?.cancel()
            hostName = obj["host"] as? String
            os = obj["os"] as? String
            agentId = obj["id"] as? String
            if (obj["paired"] as? Bool) == true {
                becomeConnected()
            } else {
                pinLeft = 3
                pairMsg = nil
                pairBusy = false
                phase = .pairing
                Haptics.warn()
            }
        case "pair.ok":
            guard let tok = obj["token"] as? String else { return }
            let id = upsertTarget()
            saveToken(tok, for: id)
            becomeConnected()
            toasts.show("Paired with \(displayName)", .success)
        case "pair.fail":
            pairBusy = false
            pairMsg = obj["msg"] as? String ?? "Wrong PIN"
            pinLeft = obj["left"] as? Int ?? max(0, pinLeft - 1)
            Haptics.error()
        case "bye":
            byeMsg = obj["msg"] as? String ?? "The laptop ended the session."
            auto = false
        case "apps":
            let items = decode([AppItem].self, obj["items"]) ?? []
            apps = items.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
            appsUpdated = Self.iso(obj["updated"] as? String) ?? Date()
            appsLoading = false
            if let l = target {
                store.data.appCache[l.id.uuidString] = AppCache(items: apps, updated: appsUpdated)
            }
        case "windows":
            windows = (obj["items"] as? [[String: Any]] ?? []).compactMap { w in
                guard let id = w["id"] as? String else { return nil }
                var img: UIImage?
                if let b64 = w["icon"] as? String, let d = Data(base64Encoded: b64) { img = UIImage(data: d) }
                return WinItem(id: id, title: w["title"] as? String ?? "", app: w["app"] as? String ?? "", icon: img)
            }
            windowsLoading = false
        case "info":
            let decoded = decode(Info.self, obj)
            if decoded == nil { infoError = "The laptop's info arrived in a format this app can't read. Update the agent on the laptop." }
            if let i = decoded {
                info = i
                infoError = nil
                if media == nil || media?.device == nil {
                    media = MediaState(device: i.audio?.device, volume: i.audio?.volume, muted: i.audio?.muted,
                                       title: i.media?.title, artist: i.media?.artist, app: i.media?.app, playing: i.media?.playing,
                                       pos: i.media?.pos, dur: i.media?.dur, artId: i.media?.artId, at: Date())
                }
                // Art only comes once per artId per session, so take it from info too.
                if let im = obj["media"] as? [String: Any] { updateArt(im) }
                if let sw = switchingOutput, let dev = i.audio?.devices?.first(where: { $0.id == sw }), dev.isDefault == true {
                    switchingOutput = nil
                    media?.device = dev.name
                    toasts.show("Sound now plays on \(dev.name)", .success)
                }
            }
        case "stats":
            if let s = decode(Stats.self, obj) {
                stats = s
                history.append(Sample(date: Date(), cpu: s.cpu, ram: s.ramFrac, temp: s.temp, up: s.up ?? 0, down: s.down ?? 0))
                if history.count > 120 { history.removeFirst(history.count - 120) }
            }
        case "media":
            if var m = decode(MediaState.self, obj) {
                if m.pos != nil { m.at = Date() }
                media = m
                updateArt(obj)
            }
        case "mix":
            parseMix(obj["items"] as? [[String: Any]] ?? [])
            mixLoading = false
        case "mix.levels":
            if let lv = obj["levels"] as? [String: Any] { applyLevels(lv) }
        case "alert":
            let kind = obj["kind"] as? String ?? ""
            let msg = obj["msg"] as? String ?? "Alert from \(displayName)"
            alerts.insert(LaptopAlert(kind: kind, msg: msg), at: 0)
            if alerts.count > 50 { alerts.removeLast(alerts.count - 50) }
            if kind == "download" {
                toasts.show(msg, .info)
                Haptics.click()
            } else {
                toasts.show(msg, .warn)
            }
        case "clip":
            if ref == nil, let s = obj["s"] as? String { clipPushed(s) }
        case "file.offer":
            if let id = obj["id"] as? String {
                onOffer?(id, obj["name"] as? String ?? "file", (obj["size"] as? NSNumber)?.doubleValue ?? 0)
            }
        case "err":
            if ref == nil, let msg = obj["msg"] as? String {
                toasts.show(msg, .error)
            }
        default:
            break
        }

        if let ref, let cb = pending.removeValue(forKey: ref) {
            if t == "err" {
                cb(.fail(obj["msg"] as? String ?? "The laptop reported an error."))
            } else {
                cb(.ok(obj))
            }
        }
    }

    private func becomeConnected() {
        phase = .connected
        attempt = 0
        lastError = nil
        pairBusy = false
        let id = upsertTarget()
        store.data.lastLaptopId = id
        Haptics.success()
        startPing()
        sendSub()
        refreshInfo()
    }

    // Saves or updates the laptop we just reached; returns its id (may merge into an existing record).
    @discardableResult
    private func upsertTarget() -> UUID {
        guard var l = target else { return UUID() }
        if let existing = store.data.laptops.first(where: { $0.id != l.id && $0.agentId != nil && $0.agentId == agentId }) {
            if let tok = token(for: l), token(for: existing) == nil { saveToken(tok, for: existing.id) }
            l.id = existing.id
            l.name = existing.name
        }
        if let h = hostName, l.name.isEmpty || l.name == l.service || l.name == l.host { l.name = h }
        if let ip = resolvedIP { l.host = ip }
        if let a = agentId { l.agentId = a }
        if l.service == nil, let h = hostName { l.service = h }
        l.lastConnected = Date()
        if let i = store.data.laptops.firstIndex(where: { $0.id == l.id }) {
            store.data.laptops[i] = l
        } else {
            store.data.laptops.append(l)
        }
        target = l
        return l.id
    }

    private func startPing() {
        pingTask?.cancel()
        pingTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                guard !Task.isCancelled, let self else { return }
                if Date().timeIntervalSince(self.lastRx) > 16 {
                    self.fail("\(self.displayName) stopped answering.")
                    return
                }
                self.send("ping")
            }
        }
    }

    // MARK: tokens

    private func token(for l: Laptop) -> String? {
        Keychain.get("token." + l.id.uuidString) ?? store.data.tokenFallback[l.id.uuidString]
    }

    private func saveToken(_ tok: String, for id: UUID) {
        if !Keychain.set(tok, for: "token." + id.uuidString) {
            store.data.tokenFallback[id.uuidString] = tok
        }
    }

    func forgetToken(_ id: UUID) {
        Keychain.delete("token." + id.uuidString)
        store.data.tokenFallback[id.uuidString] = nil
    }

    func pair(pin: String) {
        guard phase == .pairing else { return }
        pairBusy = true
        pairMsg = nil
        sendRaw(["t": "pair", "pin": pin])
    }

    // MARK: send

    private func sendRaw(_ obj: [String: Any]) {
        guard let c = conn, var d = try? JSONSerialization.data(withJSONObject: obj) else { return }
        d.append(0x0A)
        c.send(content: d, completion: .contentProcessed { [weak self] err in
            guard let err else { return }
            MainActor.assumeIsolated {
                guard let self, c === self.conn else { return }
                self.fail(self.describe(err))
            }
        })
    }

    @discardableResult
    func send(_ t: String, _ fields: [String: Any] = [:]) -> Bool {
        guard isConnected else { return false }
        var obj = fields
        obj["t"] = t
        sendRaw(obj)
        return true
    }

    // For user actions: complain when offline instead of silently doing nothing.
    @discardableResult
    func act(_ t: String, _ fields: [String: Any] = [:]) -> Bool {
        if send(t, fields) { return true }
        notConnected()
        return false
    }

    func notConnected() {
        toasts.show(phase == .pairing ? "Finish pairing first" : "Not connected to a laptop", .warn)
    }

    func request(_ t: String, _ fields: [String: Any] = [:], timeout: Double = 8, _ cb: @escaping (Reply) -> Void) {
        guard isConnected else {
            cb(.fail("Not connected to a laptop"))
            return
        }
        rid += 1
        let id = "r\(rid)"
        pending[id] = cb
        var obj = fields
        obj["rid"] = id
        send(t, obj)
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(timeout * 1_000_000_000))
            guard let self, let cb = self.pending.removeValue(forKey: id) else { return }
            cb(.fail("\(self.displayName) didn't answer in time."))
        }
    }

    // MARK: pointer (coalesced, at most one message per frame)

    func move(_ dx: CGFloat, _ dy: CGFloat) {
        let s = store.data.settings
        let speed = hypot(dx, dy)
        let accel = 1 + CGFloat(s.acceleration) * min(speed / 10, 2.5)
        moveAcc.x += dx * CGFloat(s.sensitivity) * accel
        moveAcc.y += dy * CGFloat(s.sensitivity) * accel
        queueFlush()
    }

    // Raw finger travel in points; converted to wheel notches here.
    func scroll(_ dx: CGFloat, _ dy: CGFloat) {
        let s = store.data.settings
        let k = CGFloat(s.scrollSpeed) / 14
        let sign: CGFloat = s.naturalScroll ? 1 : -1
        scrollAcc.x += -dx * k * sign
        scrollAcc.y += dy * k * sign
        queueFlush()
    }

    func scrollNotches(_ dy: CGFloat) {
        scrollAcc.y += dy
        queueFlush()
    }

    func zoom(_ d: CGFloat) {
        zoomAcc += d
        queueFlush()
    }

    private func queueFlush() {
        guard isConnected, !flushQueued else { return }
        let since = Date().timeIntervalSince(lastFlush)
        if since >= 0.016 {
            flush()
            return
        }
        flushQueued = true
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64((0.016 - since) * 1_000_000_000))
            self?.flushQueued = false
            self?.flush()
        }
    }

    private func flush() {
        lastFlush = Date()
        // Whole pixels only; the remainder carries into the next frame so slow moves still add up.
        let ix = moveAcc.x.rounded(.towardZero), iy = moveAcc.y.rounded(.towardZero)
        if ix != 0 || iy != 0 {
            send("move", ["dx": Int(ix), "dy": Int(iy)])
            moveAcc.x -= ix
            moveAcc.y -= iy
        }
        if abs(scrollAcc.x) >= 0.05 || abs(scrollAcc.y) >= 0.05 {
            send("scroll", ["dx": round2(scrollAcc.x), "dy": round2(scrollAcc.y)])
            scrollAcc = .zero
        }
        if abs(zoomAcc) >= 0.25 {
            send("zoom", ["d": round2(zoomAcc)])
            zoomAcc = 0
        }
    }

    private func round2(_ v: CGFloat) -> Double { (Double(v) * 100).rounded() / 100 }

    func click(_ b: String = "left", n: Int = 1) {
        if !send("click", ["b": b, "n": n]) { notConnected() }
    }

    func button(_ b: String, down: Bool) {
        if b == "left" { dragging = down }
        send("button", ["b": b, "state": down ? "down" : "up"])
    }

    // MARK: keyboard

    func key(_ k: String, _ mods: [String] = []) {
        var f: [String: Any] = ["k": k]
        if !mods.isEmpty { f["mods"] = mods }
        act("key", f)
    }

    func keyState(_ k: String, down: Bool) {
        send("keystate", ["k": k, "state": down ? "down" : "up"])
    }

    func text(_ s: String) {
        guard !s.isEmpty else { return }
        act("text", ["s": s])
    }

    // MARK: media

    func mediaKey(_ a: String) {
        act("media", ["a": a])
    }

    // Knob drags fire a lot; keep it to ~20 messages a second.
    func setVolume(_ v: Double) {
        volPending = v
        guard !volQueued else { return }
        volQueued = true
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 50_000_000)
            guard let self else { return }
            self.volQueued = false
            if let v = self.volPending {
                self.volPending = nil
                self.send("vol.set", ["v": (v * 100).rounded() / 100])
            }
        }
    }

    func setMute(_ on: Bool) {
        act("vol.mute", ["on": on])
    }

    func setBrightness(_ v: Int) {
        request("bright.set", ["v": v]) { [weak self] r in
            if case .fail(let msg) = r { self?.toasts.show(msg, .error) }
        }
    }

    // MARK: subscriptions

    // Counted, so a screen appearing before the previous one's onDisappear doesn't drop a shared topic.
    func subscribe(_ topic: String, _ on: Bool) {
        topicCount[topic] = max(0, (topicCount[topic] ?? 0) + (on ? 1 : -1))
        sendSub()
    }

    func sendSub() {
        var all = Set(topicCount.filter { $0.value > 0 }.keys)
        all.insert("alerts")
        if store.data.settings.clipAutoReceive { all.insert("clip") }
        send("sub", ["topics": Array(all).sorted()])
    }

    // Asked with a request id so a failure comes back here instead of the card spinning forever.
    func refreshInfo() {
        guard isConnected else { return }
        infoError = nil
        request("info.get", timeout: 12) { [weak self] r in
            guard let self else { return }
            if case .fail(let msg) = r { self.infoError = msg }
        }
    }

    // MARK: now playing extras

    func seek(_ pos: Double) {
        let p = max(0, pos)
        guard act("media.seek", ["pos": (p * 10).rounded() / 10]) else { return }
        if media != nil {
            media?.pos = p
            media?.at = Date()
        }
    }

    // The agent doesn't answer audio.set, so confirm by reading info back.
    func setOutput(_ id: String) {
        guard act("audio.set", ["id": id]) else { return }
        switchingOutput = id
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 700_000_000)
            self?.refreshInfo()
            try? await Task.sleep(nanoseconds: 3_000_000_000)
            guard let self, self.switchingOutput == id else { return }
            self.switchingOutput = nil
            self.toasts.show("The output didn't change. Is that device still connected?", .warn)
        }
    }

    // Base64 art only arrives when artId changes; an equal artId without art keeps what we have.
    private func updateArt(_ m: [String: Any]) {
        guard let id = m["artId"] as? String, !id.isEmpty else {
            art = nil
            return
        }
        if let b64 = m["art"] as? String {
            if art?.id == id { return }
            if let d = Data(base64Encoded: b64, options: .ignoreUnknownCharacters), let img = UIImage(data: d) {
                art = AlbumArt(id: id, image: img, tint: img.averageColor)
            } else {
                art = nil
            }
        } else if art?.id != id {
            art = nil
        }
    }

    // MARK: mixer

    func loadMix() {
        guard isConnected else { return }
        mixLoading = true
        request("mix.list", timeout: 10) { [weak self] r in
            guard let self else { return }
            self.mixLoading = false
            if case .fail(let msg) = r { self.toasts.show("Couldn't read the mixer: \(msg)", .error) }
        }
    }

    // Faders fire a lot; at most ~20 messages a second per channel.
    func mixSet(_ id: String, _ v: Double) {
        guard isConnected else { quietNotConnected(); return }
        let v = min(1, max(0, v))
        mixEdits[id] = Date()
        if let i = mix.firstIndex(where: { $0.id == id }) { mix[i].vol = v }
        mixPending[id] = v
        guard !mixQueued else { return }
        mixQueued = true
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 50_000_000)
            guard let self else { return }
            self.mixQueued = false
            let all = self.mixPending
            self.mixPending = [:]
            for (id, v) in all {
                self.send("mix.set", ["id": id, "v": (v * 100).rounded() / 100])
            }
        }
    }

    func mixMute(_ id: String, _ on: Bool) {
        guard act("mix.mute", ["id": id, "on": on]) else { return }
        mixEdits[id] = Date()
        if let i = mix.firstIndex(where: { $0.id == id }) { mix[i].muted = on }
    }

    private func parseMix(_ list: [[String: Any]]) {
        let now = Date()
        var old: [String: MixItem] = [:]
        for m in mix { old[m.id] = m }
        var items = list.compactMap { d -> MixItem? in
            guard let id = d["id"] as? String else { return nil }
            let prev = old[id]
            var icon = prev?.icon
            if let b64 = d["icon"] as? String, let data = Data(base64Encoded: b64), let img = UIImage(data: data) { icon = img }
            var it = MixItem(id: id, name: d["name"] as? String ?? prev?.name ?? id,
                             vol: (d["vol"] as? NSNumber)?.doubleValue ?? prev?.vol ?? 0,
                             muted: d["muted"] as? Bool ?? false,
                             peak: (d["peak"] as? NSNumber)?.doubleValue ?? prev?.peak ?? 0,
                             app: d["app"] as? String ?? prev?.app, icon: icon)
            // The user is moving this one: their value wins until they've let go for a moment.
            if let prev, let t = mixEdits[id], now.timeIntervalSince(t) < 0.8 {
                it.vol = prev.vol
                it.muted = prev.muted
            }
            return it
        }
        if let i = items.firstIndex(where: { $0.id == "master" }), i > 0 {
            items.insert(items.remove(at: i), at: 0)
        }
        mix = items
    }

    // 10 times a second: touch only the peaks, publish once.
    private func applyLevels(_ lv: [String: Any]) {
        guard !mix.isEmpty else { return }
        var m = mix
        var changed = false
        for i in m.indices {
            guard let v = (lv[m[i].id] as? NSNumber)?.doubleValue else { continue }
            if abs(m[i].peak - v) > 0.004 {
                m[i].peak = v
                changed = true
            }
        }
        if changed { mix = m }
    }

    // MARK: presenting

    // Up to ~60 moves a second; on:false always goes out straight away.
    func laser(_ on: Bool, x: Double = 0.5, y: Double = 0.5) {
        guard on else {
            laserNext = nil
            send("laser", ["on": false])
            return
        }
        guard isConnected else { quietNotConnected(); return }
        laserNext = CGPoint(x: min(1, max(0, x)), y: min(1, max(0, y)))
        guard !laserQueued else { return }
        let since = Date().timeIntervalSince(laserAt)
        if since >= 1.0 / 60 {
            flushLaser()
            return
        }
        laserQueued = true
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64((1.0 / 60 - since) * 1_000_000_000))
            guard let self else { return }
            self.laserQueued = false
            self.flushLaser()
        }
    }

    private func flushLaser() {
        guard let pt = laserNext else { return }
        laserNext = nil
        laserAt = Date()
        send("laser", ["on": true, "x": (Double(pt.x) * 10000).rounded() / 10000, "y": (Double(pt.y) * 10000).rounded() / 10000])
    }

    func blank(_ on: Bool) {
        guard act("blank", ["on": on]) else { return }
        blanked = on
    }

    func findCursor() {
        // iPads have no haptic motor, so say it on screen too.
        if act("cursor.find") { toasts.show("Showing the cursor on \(displayName)", .info) }
    }

    // The PNG comes back as a normal file.offer, which Transfers picks up.
    func screenshot() {
        guard isConnected else { notConnected(); return }
        shooting = true
        request("screen.shot", timeout: 15) { [weak self] r in
            guard let self else { return }
            self.shooting = false
            switch r {
            case .ok: self.toasts.show("Screenshot taken, sending to this device", .success)
            case .fail(let msg): self.toasts.show("Screenshot failed: \(msg)", .error)
            }
        }
    }

    private func quietNotConnected() {
        guard Date().timeIntervalSince(offlineToastAt) > 2 else { return }
        offlineToastAt = Date()
        notConnected()
    }

    // MARK: apps and windows

    func loadApps(force: Bool = false) {
        guard isConnected else { return }
        appsLoading = true
        request("apps.list", force ? ["force": true] : [:], timeout: 20) { [weak self] r in
            guard let self else { return }
            self.appsLoading = false
            if case .fail(let msg) = r { self.toasts.show("Couldn't load apps: \(msg)", .error) }
        }
    }

    func launch(_ app: AppItem, done: @escaping (Bool) -> Void) {
        request("apps.launch", ["id": app.id]) { [weak self] r in
            switch r {
            case .ok:
                self?.toasts.show("Opened \(app.name)", .success)
                done(true)
            case .fail(let msg):
                self?.toasts.show("Couldn't open \(app.name): \(msg)", .error)
                done(false)
            }
        }
    }

    func loadWindows(quiet: Bool = false) {
        guard isConnected else { return }
        if !quiet { windowsLoading = true }
        request("win.list") { [weak self] r in
            guard let self else { return }
            self.windowsLoading = false
            if case .fail(let msg) = r, !quiet { self.toasts.show(msg, .error) }
        }
    }

    func focus(_ w: WinItem) {
        request("win.focus", ["id": w.id]) { [weak self] r in
            if case .fail(let msg) = r { self?.toasts.show(msg, .error) }
        }
    }

    func closeWindow(_ w: WinItem) {
        request("win.close", ["id": w.id]) { [weak self] r in
            guard let self else { return }
            switch r {
            case .ok:
                self.toasts.show("Closed \(w.app.isEmpty ? w.title : w.app)", .success)
                self.windows.removeAll { $0.id == w.id }
                Task { [weak self] in
                    try? await Task.sleep(nanoseconds: 700_000_000)
                    self?.loadWindows(quiet: true)
                }
            case .fail(let msg):
                self.toasts.show(msg, .error)
            }
        }
    }

    // MARK: web

    func openURL(_ u: String, done: @escaping (Bool) -> Void = { _ in }) {
        request("url.open", ["u": u]) { [weak self] r in
            switch r {
            case .ok:
                done(true)
            case .fail(let msg):
                self?.toasts.show(msg, .error)
                done(false)
            }
        }
    }

    // MARK: clipboard

    func clipSend(_ s: String, paste: Bool, done: @escaping (Bool) -> Void = { _ in }) {
        request("clip.set", ["s": s, "paste": paste]) { [weak self] r in
            guard let self else { return }
            switch r {
            case .ok:
                self.addClip(s, .toLaptop)
                self.toasts.show(paste ? "Pasted on \(self.displayName)" : "Copied to \(self.displayName)", .success)
                done(true)
            case .fail(let msg):
                self.toasts.show("Clipboard send failed: \(msg)", .error)
                done(false)
            }
        }
    }

    func clipFetch(done: @escaping (String?) -> Void) {
        request("clip.get") { [weak self] r in
            switch r {
            case .ok(let obj):
                let s = obj["s"] as? String ?? ""
                if !s.isEmpty { self?.addClip(s, .fromLaptop) }
                done(s)
            case .fail(let msg):
                self?.toasts.show("Couldn't read the laptop clipboard: \(msg)", .error)
                done(nil)
            }
        }
    }

    private func clipPushed(_ s: String) {
        guard !s.isEmpty, store.data.settings.clipAutoReceive else { return }
        if store.data.clips.first?.text == s { return }
        addClip(s, .fromLaptop)
        if store.data.settings.clipAutoCopy {
            UIPasteboard.general.string = s
            toasts.show("Laptop clipboard copied to phone", .info)
        }
    }

    func addClip(_ s: String, _ dir: ClipItem.Dir) {
        var clips = store.data.clips
        if let i = clips.firstIndex(where: { $0.text == s && !$0.pinned }) { clips.remove(at: i) }
        clips.insert(ClipItem(text: s, dir: dir, laptop: target?.name), at: 0)
        // Keep history bounded, pinned items never drop off.
        if clips.count > 500 {
            var unpinned = clips.indices.filter { !clips[$0].pinned }
            while clips.count > 500, let last = unpinned.popLast() { clips.remove(at: last) }
        }
        store.data.clips = clips
    }

    // MARK: power

    func power(_ a: String, delay: Int = 0, done: @escaping (Bool) -> Void = { _ in }) {
        request("power", ["a": a, "delay": delay]) { [weak self] r in
            switch r {
            case .ok:
                done(true)
            case .fail(let msg):
                self?.toasts.show(msg, .error)
                done(false)
            }
        }
    }

    // MARK: helpers

    private func decode<T: Decodable>(_ type: T.Type, _ any: Any?) -> T? {
        guard let any, JSONSerialization.isValidJSONObject(any),
              let d = try? JSONSerialization.data(withJSONObject: any) else { return nil }
        return try? JSONDecoder().decode(type, from: d)
    }

    private static func iso(_ s: String?) -> Date? {
        guard let s else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: s) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: s)
    }
}
