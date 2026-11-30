import SwiftUI
import CoreMotion

// Slide clicker, laser pointer (motion or pad) and a talk timer.
struct PresentScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    // @State, not @StateObject: the 60 Hz point updates should only redraw the preview, not this screen.
    @State private var laser = LaserMotion()
    @ObservedObject private var timer = PresentTimer.shared
    @State private var holding = false
    @State private var padPoint: CGPoint?

    private let buzzChoices = [0, 1, 2, 5, 10]
    private let targetChoices = [0, 10, 15, 20, 30, 45, 60]

    var body: some View {
        GeometryReader { g in
            let wide = g.size.width > 760
            ScrollView {
                VStack(spacing: 18) {
                    slides
                    if wide {
                        HStack(alignment: .top, spacing: 18) {
                            laserCard
                            timerCard.frame(maxWidth: 430)
                        }
                    } else {
                        laserCard
                        timerCard
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 24)
                .frame(maxWidth: 1100)
                .frame(maxWidth: .infinity)
            }
            .scrollIndicators(.hidden)
            .scrollDisabled(holding || padPoint != nil)
        }
        .onAppear {
            timer.every = store.settings.presentBuzzMins
            timer.target = store.settings.presentTargetMins
        }
        .onChange(of: store.settings.presentBuzzMins) { _, v in timer.every = v }
        .onChange(of: store.settings.presentTargetMins) { _, v in timer.target = v }
        .onDisappear { stopLaser() }
    }

    // MARK: slides

    private var slides: some View {
        VStack(spacing: 14) {
            HStack(spacing: 14) {
                bigButton("chevron.left", "Previous") { conn.key("left") }
                bigButton("chevron.right", "Next") { conn.key("right") }
            }
            HStack(spacing: 10) {
                pill("play.rectangle", "Start", active: false) { conn.key("f5") }
                pill("play.rectangle.on.rectangle", "From here", active: false) { conn.key("f5", ["shift"]) }
                pill("xmark.rectangle", "Exit", active: false) { conn.key("esc") }
                pill(conn.blanked ? "rectangle.fill" : "rectangle", "Black", active: conn.blanked) {
                    conn.blank(!conn.blanked)
                }
            }
        }
    }

    private func bigButton(_ icon: String, _ title: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            VStack(spacing: 10) {
                Image(systemName: icon).font(.system(size: 46, weight: .light))
                Text(title).font(.label)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 150)
        }
        .buttonStyle(.neu(30, depth: 1.2))
        .accessibilityLabel(title + " slide")
    }

    private func pill(_ icon: String, _ title: String, active: Bool, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            VStack(spacing: 5) {
                Image(systemName: icon)
                    .font(.system(size: 18, weight: .semibold))
                    .shadow(color: active && p.dark ? p.glow.opacity(0.8) : .clear, radius: 6)
                    .contentTransition(.symbolEffect(.replace))
                Text(title).font(.system(size: 11, weight: .semibold, design: .rounded)).lineLimit(1)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 62)
        }
        .buttonStyle(.neu(18, active: active, depth: 0.8))
    }

    // MARK: laser

    private var laserCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Caption("Laser pointer")
                Spacer()
                NeuSegmented(items: [false, true], selection: $store.data.settings.laserPad, title: { $0 ? "Pad" : "Motion" })
                    .frame(width: 190)
            }
            if store.settings.laserPad {
                padArea
                Text("Drag on the pad; the dot follows your finger and hides when you let go.")
                    .font(.footnote).foregroundStyle(p.dim)
            } else {
                HStack(alignment: .center, spacing: 18) {
                    laserButton
                    VStack(alignment: .leading, spacing: 12) {
                        LaserPreview(laser: laser)
                        VStack(alignment: .leading, spacing: 2) {
                            HStack {
                                Caption("Sensitivity")
                                Spacer()
                                Text(String(format: "%.1fx", store.settings.laserSensitivity))
                                    .font(.label).monospacedDigit().foregroundStyle(p.text)
                            }
                            NeuSlider(value: $store.data.settings.laserSensitivity, range: 0.4...3)
                        }
                    }
                }
                Text("Hold the button and point this device at the screen. Wherever you aim when you press is the middle.")
                    .font(.footnote).foregroundStyle(p.dim)
            }
        }
        .card()
        .animation(.spring(response: 0.4, dampingFraction: 0.85), value: store.settings.laserPad)
    }

    private var laserButton: some View {
        ZStack {
            Color.clear.raised(Circle(), pressed: holding, depth: 1.3)
            Circle()
                .stroke(Color.red.opacity(0.85), lineWidth: 2)
                .shadow(color: Color.red.opacity(0.9), radius: 8)
                .shadow(color: Color.red.opacity(0.5), radius: 20)
                .opacity(holding ? 1 : 0)
            VStack(spacing: 6) {
                Image(systemName: "scope")
                    .font(.system(size: 40, weight: .light))
                    .foregroundStyle(holding ? Color.red : p.text)
                    .shadow(color: holding ? Color.red.opacity(0.9) : .clear, radius: 8)
                Text(holding ? "Pointing" : "Hold").font(.caps).foregroundStyle(holding ? Color.red : p.dim)
            }
        }
        .frame(width: 150, height: 150)
        .scaleEffect(holding ? 0.96 : 1)
        .contentShape(Circle())
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { _ in if !holding { startMotion() } }
                .onEnded { _ in stopLaser() }
        )
        .animation(.spring(response: 0.3, dampingFraction: 0.7), value: holding)
        .accessibilityLabel("Laser pointer, hold and aim")
    }

    private var padArea: some View {
        GeometryReader { g in
            ZStack {
                Color.clear.well(18)
                ScreenGrid()
                if let pt = padPoint {
                    LaserDot()
                        .position(x: pt.x * g.size.width, y: pt.y * g.size.height)
                } else {
                    Label("Drag to point", systemImage: "hand.point.up.left").font(.label).foregroundStyle(p.dim)
                }
            }
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { v in
                        let x = min(1, max(0, v.location.x / max(g.size.width, 1)))
                        let y = min(1, max(0, v.location.y / max(g.size.height, 1)))
                        if padPoint == nil { Haptics.press() }
                        padPoint = CGPoint(x: x, y: y)
                        conn.laser(true, x: Double(x), y: Double(y))
                    }
                    .onEnded { _ in stopLaser() }
            )
        }
        .aspectRatio(16.0 / 9.0, contentMode: .fit)
        .frame(maxWidth: .infinity)
    }

    private func startMotion() {
        holding = true
        guard conn.isConnected else {
            conn.notConnected()
            return
        }
        Haptics.press()
        let c = conn
        c.laser(true)
        let ok = laser.start(sensitivity: store.settings.laserSensitivity) { pt in
            c.laser(true, x: Double(pt.x), y: Double(pt.y))
        }
        if !ok {
            c.toasts.show("Motion sensors aren't available on this device. Switch to Pad.", .warn)
        }
    }

    private func stopLaser() {
        let was = holding || padPoint != nil
        holding = false
        padPoint = nil
        laser.stop()
        conn.laser(false)
        if was { Haptics.tap() }
    }

    // MARK: timer

    private var timerCard: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Caption("Timer")
                Spacer()
                if store.settings.presentTargetMins > 0 {
                    Text("Target \(store.settings.presentTargetMins) min")
                        .font(.caption).foregroundStyle(timer.over ? p.bad : p.dim)
                }
            }
            TimelineView(.periodic(from: Date(), by: 0.5)) { tl in
                let e = timer.elapsed(at: tl.date)
                let target = Double(store.settings.presentTargetMins * 60)
                VStack(spacing: 10) {
                    Text(Fmt.clock(e))
                        .font(.big(78))
                        .monospacedDigit()
                        .lineLimit(1)
                        .minimumScaleFactor(0.5)
                        .foregroundStyle(timer.over ? p.bad : p.text)
                        .shadow(color: timer.over ? p.bad.opacity(0.8) : .clear, radius: 14)
                        .contentTransition(.numericText())
                        .animation(.snappy, value: Int(e))
                        .frame(maxWidth: .infinity)
                    if target > 0 {
                        Bar(value: e / target)
                    }
                }
            }
            HStack(spacing: 12) {
                Button {
                    timer.toggle()
                    Haptics.click()
                } label: {
                    Label(timer.running ? "Pause" : (timer.started ? "Resume" : "Start"),
                          systemImage: timer.running ? "pause.fill" : "play.fill")
                        .font(.label)
                        .frame(maxWidth: .infinity)
                        .frame(height: 48)
                }
                .buttonStyle(.neuCapsule(active: timer.running))
                Button {
                    timer.reset()
                    Haptics.tap()
                } label: {
                    Label("Reset", systemImage: "arrow.counterclockwise")
                        .font(.label)
                        .frame(maxWidth: .infinity)
                        .frame(height: 48)
                }
                .buttonStyle(.neuCapsule())
                .disabled(!timer.started)
            }
            VStack(alignment: .leading, spacing: 8) {
                Caption("Buzz every")
                NeuSegmented(items: buzzChoices, selection: $store.data.settings.presentBuzzMins, title: { $0 == 0 ? "Off" : "\($0)m" })
            }
            VStack(alignment: .leading, spacing: 8) {
                Caption("Target length")
                NeuSegmented(items: targetChoices, selection: $store.data.settings.presentTargetMins, title: { $0 == 0 ? "None" : "\($0)" })
            }
            Text("Buzzes on iPhone; iPad has no haptics, so watch for the red glow.")
                .font(.caption).foregroundStyle(p.dim)
        }
        .card()
        .overlay {
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .stroke(p.bad, lineWidth: 2)
                .shadow(color: p.bad.opacity(0.9), radius: 10)
                .shadow(color: p.bad.opacity(0.5), radius: 24)
                .opacity(timer.over ? 1 : 0)
                .allowsHitTesting(false)
        }
        .animation(.easeInOut(duration: 0.6), value: timer.over)
    }
}

// Faint 16:9 screen with a thirds grid, used by both laser modes.
struct ScreenGrid: View {
    @Environment(\.pal) private var p

    var body: some View {
        GeometryReader { g in
            Path { path in
                for i in 1..<3 {
                    let x = g.size.width * CGFloat(i) / 3
                    let y = g.size.height * CGFloat(i) / 3
                    path.move(to: CGPoint(x: x, y: 0))
                    path.addLine(to: CGPoint(x: x, y: g.size.height))
                    path.move(to: CGPoint(x: 0, y: y))
                    path.addLine(to: CGPoint(x: g.size.width, y: y))
                }
            }
            .stroke(p.dim.opacity(0.18), style: StrokeStyle(lineWidth: 1, dash: [3, 5]))
        }
        .allowsHitTesting(false)
    }
}

struct LaserDot: View {
    var body: some View {
        Circle()
            .fill(Color.red)
            .frame(width: 14, height: 14)
            .shadow(color: Color.red, radius: 6)
            .shadow(color: Color.red.opacity(0.6), radius: 16)
            .allowsHitTesting(false)
    }
}

// Mini screen showing where the motion pointer is aiming.
struct LaserPreview: View {
    @Environment(\.pal) private var p
    @ObservedObject var laser: LaserMotion

    var body: some View {
        GeometryReader { g in
            ZStack {
                Color.clear.well(12)
                ScreenGrid()
                if laser.active {
                    LaserDot()
                        .position(x: laser.point.x * g.size.width, y: laser.point.y * g.size.height)
                } else {
                    Image(systemName: "display").font(.system(size: 22, weight: .light)).foregroundStyle(p.dim)
                }
            }
        }
        .aspectRatio(16.0 / 9.0, contentMode: .fit)
        .frame(maxWidth: 260)
    }
}

// MARK: - Motion pointer

// Yaw and pitch relative to where the device pointed at press start, mapped onto the screen.
final class LaserMotion: ObservableObject {
    @Published private(set) var active = false
    @Published private(set) var point = CGPoint(x: 0.5, y: 0.5)
    private lazy var mm = CMMotionManager()   // lazy: SwiftUI rebuilds the view struct (and this default) often
    private var refYaw = 0.0
    private var refPitch = 0.0
    private var hasRef = false

    @MainActor @discardableResult
    func start(sensitivity: Double, send: @escaping @MainActor (CGPoint) -> Void) -> Bool {
        guard mm.isDeviceMotionAvailable else { return false }
        hasRef = false
        point = CGPoint(x: 0.5, y: 0.5)
        active = true
        // Radians of turn that sweep the full width at this sensitivity (about 26 degrees at 1x).
        let span = 0.45 / max(0.2, sensitivity)
        mm.deviceMotionUpdateInterval = 1.0 / 60
        mm.startDeviceMotionUpdates(using: .xArbitraryZVertical, to: .main) { [weak self] motion, _ in
            MainActor.assumeIsolated {
                guard let self, self.active, let a = motion?.attitude else { return }
                if !self.hasRef {
                    self.refYaw = a.yaw
                    self.refPitch = a.pitch
                    self.hasRef = true
                }
                var dy = a.yaw - self.refYaw
                if dy > .pi { dy -= 2 * .pi } else if dy < -.pi { dy += 2 * .pi }
                let dp = a.pitch - self.refPitch
                // Turning right lowers yaw; tilting the top up raises pitch.
                let x = min(1, max(0, 0.5 - dy / span))
                let y = min(1, max(0, 0.5 - dp / (span * 0.6)))
                let pt = CGPoint(x: x, y: y)
                self.point = pt
                send(pt)
            }
        }
        return true
    }

    @MainActor
    func stop() {
        guard active else { return }
        active = false
        mm.stopDeviceMotionUpdates()
    }
}

// MARK: - Talk timer

// Shared so it keeps running (and buzzing) while you flip to the trackpad mid talk.
final class PresentTimer: ObservableObject {
    static let shared = PresentTimer()

    @Published private(set) var running = false
    @Published private(set) var over = false
    var every = 0       // minutes between buzzes, 0 = off
    var target = 0      // minutes, 0 = none

    private var base: TimeInterval = 0
    private var since: Date?
    private var buzzed = 0
    private var buzzEvery = 0
    private var ticker: Task<Void, Never>?

    var started: Bool { running || base > 0 }

    func elapsed(at now: Date = Date()) -> TimeInterval {
        base + (since.map { now.timeIntervalSince($0) } ?? 0)
    }

    @MainActor
    func toggle() {
        ticker?.cancel()
        if running {
            base = elapsed()
            since = nil
            running = false
        } else {
            since = Date()
            running = true
            ticker = Task { [weak self] in
                while !Task.isCancelled {
                    try? await Task.sleep(nanoseconds: 500_000_000)
                    if Task.isCancelled { return }
                    self?.check()
                }
            }
        }
    }

    @MainActor
    func reset() {
        ticker?.cancel()
        ticker = nil
        running = false
        base = 0
        since = nil
        buzzed = 0
        over = false
    }

    @MainActor
    private func check() {
        let e = elapsed()
        if every > 0 {
            let n = Int(e) / (every * 60)
            if every != buzzEvery {
                // Interval changed mid talk: resync without buzzing.
                buzzEvery = every
                buzzed = n
            } else if n > buzzed {
                buzzed = n
                Haptics.warn()
            }
        }
        let isOver = target > 0 && e >= Double(target * 60)
        if isOver && !over {
            Task {
                for _ in 0..<3 {
                    Haptics.error()
                    try? await Task.sleep(nanoseconds: 300_000_000)
                }
            }
        }
        if isOver != over { over = isOver }
    }
}
