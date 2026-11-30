import SwiftUI
import UIKit

// MARK: - Touch effects state

@MainActor
final class TouchFX: ObservableObject {
    struct Ripple: Identifiable {
        let id = UUID()
        let at: CGPoint
        let kind: String     // left, right, middle, double
    }

    @Published var ripples: [Ripple] = []
    @Published var flash: String?
    @Published var live = false          // keeps the canvas animating
    @Published var holdAt: CGPoint?

    // Read by the canvas every frame, deliberately not @Published.
    var points: [CGPoint] = []
    var trail: [(CGPoint, Date)] = []
    var holdStart = Date()
    private var idleTask: Task<Void, Never>?
    private var lastTrail = Date.distantPast

    func touches(_ pts: [CGPoint]) {
        points = pts
        let now = Date()
        if let f = pts.first, now.timeIntervalSince(lastTrail) > 0.025 {
            trail.append((f, now))
            lastTrail = now
            if trail.count > 14 { trail.removeFirst(trail.count - 14) }
        }
        if pts.isEmpty {
            idleTask?.cancel()
            idleTask = Task { [weak self] in
                try? await Task.sleep(nanoseconds: 700_000_000)
                guard !Task.isCancelled, let self else { return }
                self.trail = []
                self.live = false
            }
        } else if !live {
            idleTask?.cancel()
            live = true
        }
    }

    func ripple(_ at: CGPoint, _ kind: String) {
        let r = Ripple(at: at, kind: kind)
        ripples.append(r)
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 750_000_000)
            self?.ripples.removeAll { $0.id == r.id }
        }
    }

    func flashButton(_ b: String) {
        flash = b
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 200_000_000)
            if self?.flash == b { self?.flash = nil }
        }
    }

    func hold(_ at: CGPoint?) {
        holdStart = Date()
        holdAt = at
    }
}

// MARK: - Multi touch surface (SwiftUI gestures can't count fingers)

enum Swipe3 { case up, down, left, right }

final class TouchSurface: UIView {
    var onMove: (CGFloat, CGFloat) -> Void = { _, _ in }
    var onScroll: (CGFloat, CGFloat) -> Void = { _, _ in }
    var onZoom: (CGFloat) -> Void = { _ in }
    var onTap: (Int, CGPoint) -> Void = { _, _ in }
    var onDoubleTap: (CGPoint) -> Void = { _ in }
    var onDrag: (Bool) -> Void = { _ in }
    var onSwipe: (Swipe3) -> Void = { _ in }
    var onLongPress: (CGPoint) -> Void = { _ in }
    var onHold: (CGPoint?) -> Void = { _ in }
    var onTouches: ([CGPoint]) -> Void = { _ in }
    var tapToClick = true
    var longPressRight = true
    var threeFinger = true

    private var active = Set<UITouch>()
    private var start = Date()
    private var maxFingers = 0
    private var travel: CGFloat = 0
    private var swipe = CGPoint.zero
    private var mode = 0                 // 0 undecided, 1 scroll, 2 zoom
    private var pinchAcc: CGFloat = 0
    private var panAcc: CGFloat = 0
    private var lastTapEnd = Date.distantPast
    private var lastTapPoint = CGPoint.zero
    private var pendingClick: Task<Void, Never>?
    private var longTask: Task<Void, Never>?
    private var dragTask: Task<Void, Never>?
    private var maybeDouble = false
    private var dragging = false
    private var consumed = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        isMultipleTouchEnabled = true
        backgroundColor = .clear
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    private func pts() -> [CGPoint] { active.map { $0.location(in: self) } }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        let fresh = active.isEmpty
        active.formUnion(touches)
        let p0 = touches.first?.location(in: self) ?? .zero
        if fresh {
            start = Date()
            maxFingers = 0
            travel = 0
            swipe = .zero
            mode = 0
            pinchAcc = 0
            panAcc = 0
            consumed = false
            // Second touch soon after a tap: could be a double click or the start of a drag.
            if pendingClick != nil, Date().timeIntervalSince(lastTapEnd) < 0.25, hypot(p0.x - lastTapPoint.x, p0.y - lastTapPoint.y) < 70 {
                pendingClick?.cancel()
                pendingClick = nil
                maybeDouble = true
                dragTask = Task { [weak self] in
                    try? await Task.sleep(nanoseconds: 180_000_000)
                    guard !Task.isCancelled, let self, self.maybeDouble, self.active.count == 1 else { return }
                    self.beginDrag()
                }
            } else if longPressRight {
                onHold(p0)
                longTask = Task { [weak self] in
                    try? await Task.sleep(nanoseconds: 550_000_000)
                    guard !Task.isCancelled, let self, self.active.count == 1, self.maxFingers == 1, self.travel < 10, !self.maybeDouble else { return }
                    self.consumed = true
                    self.onHold(nil)
                    self.onLongPress(p0)
                }
            }
        }
        maxFingers = max(maxFingers, active.count)
        if active.count >= 2 {
            longTask?.cancel()
            onHold(nil)
            if maybeDouble && !dragging {
                maybeDouble = false
                dragTask?.cancel()
            }
        }
        onTouches(pts())
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        let all = Array(active)
        if all.count == 1, let t = all.first {
            let a = t.location(in: self), b = t.previousLocation(in: self)
            let dx = a.x - b.x, dy = a.y - b.y
            travel += hypot(dx, dy)
            if travel > 10 {
                longTask?.cancel()
                onHold(nil)
            }
            if maybeDouble && !dragging && travel > 6 { beginDrag() }
            // After a multi finger gesture, a leftover finger shouldn't jerk the cursor.
            if maxFingers == 1 { onMove(dx, dy) }
        } else if all.count == 2 {
            let a0 = all[0].location(in: self), a1 = all[1].location(in: self)
            let b0 = all[0].previousLocation(in: self), b1 = all[1].previousLocation(in: self)
            let cdx = ((a0.x + a1.x) - (b0.x + b1.x)) / 2
            let cdy = ((a0.y + a1.y) - (b0.y + b1.y)) / 2
            let spread = hypot(a0.x - a1.x, a0.y - a1.y) - hypot(b0.x - b1.x, b0.y - b1.y)
            travel += hypot(cdx, cdy) + abs(spread)
            if mode == 0 {
                pinchAcc += abs(spread)
                panAcc += hypot(cdx, cdy)
                if pinchAcc > 24 && pinchAcc > panAcc * 1.5 { mode = 2 } else if panAcc > 8 { mode = 1 }
            }
            if mode == 1 { onScroll(cdx, cdy) }
            if mode == 2 { onZoom(spread / 40) }
        } else if all.count >= 3 {
            var cx: CGFloat = 0, cy: CGFloat = 0
            for t in all {
                cx += t.location(in: self).x - t.previousLocation(in: self).x
                cy += t.location(in: self).y - t.previousLocation(in: self).y
            }
            swipe.x += cx / CGFloat(all.count)
            swipe.y += cy / CGFloat(all.count)
            travel += hypot(cx, cy) / CGFloat(all.count)
        }
        onTouches(pts())
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) { finish(touches) }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) { finish(touches) }

    private func finish(_ touches: Set<UITouch>) {
        let p0 = touches.first?.location(in: self) ?? .zero
        active.subtract(touches)
        onTouches(pts())
        guard active.isEmpty else { return }

        let dur = Date().timeIntervalSince(start)
        longTask?.cancel()
        dragTask?.cancel()
        onHold(nil)

        if dragging {
            dragging = false
            maybeDouble = false
            onDrag(false)
            return
        }
        if maybeDouble {
            maybeDouble = false
            if travel < 12 && dur < 0.3 { onDoubleTap(p0) }
            return
        }
        if consumed { return }

        if maxFingers >= 3 && threeFinger {
            if max(abs(swipe.x), abs(swipe.y)) > 50 {
                if abs(swipe.x) > abs(swipe.y) {
                    onSwipe(swipe.x > 0 ? .right : .left)
                } else {
                    onSwipe(swipe.y > 0 ? .down : .up)
                }
            } else if dur < 0.35 && travel < 20 {
                onTap(3, p0)
            }
            return
        }

        guard tapToClick, dur < 0.28, travel < 12 else { return }
        if maxFingers == 2 {
            onTap(2, p0)
        } else if maxFingers == 1 {
            // Wait a moment: a second tap turns this into a double click or a drag.
            lastTapEnd = Date()
            lastTapPoint = p0
            onTouches([])
            pendingClick = Task { [weak self] in
                try? await Task.sleep(nanoseconds: 220_000_000)
                guard !Task.isCancelled, let self else { return }
                self.pendingClick = nil
                self.onTap(1, p0)
            }
        }
    }

    private func beginDrag() {
        guard !dragging else { return }
        dragging = true
        dragTask?.cancel()
        onDrag(true)
    }
}

struct TouchPad: UIViewRepresentable {
    let fx: TouchFX
    let conn: Connection
    let settings: Settings

    func makeUIView(context: Context) -> TouchSurface { TouchSurface() }

    func updateUIView(_ v: TouchSurface, context: Context) {
        v.tapToClick = settings.tapToClick
        v.longPressRight = settings.longPressRightClick
        v.threeFinger = settings.threeFinger
        let fx = fx, conn = conn, effects = settings.touchEffects
        v.onMove = { dx, dy in conn.move(dx, dy) }
        v.onScroll = { dx, dy in conn.scroll(dx, dy) }
        v.onZoom = { d in conn.zoom(d) }
        v.onTouches = { pts in if effects { fx.touches(pts) } }
        v.onHold = { at in if effects { fx.hold(at) } }
        v.onTap = { n, at in
            let b = n == 1 ? "left" : (n == 2 ? "right" : "middle")
            conn.click(b)
            Haptics.click()
            fx.flashButton(b)
            if effects { fx.ripple(at, b) }
        }
        v.onDoubleTap = { at in
            conn.click("left", n: 2)
            Haptics.click()
            fx.flashButton("left")
            if effects { fx.ripple(at, "double") }
        }
        v.onLongPress = { at in
            conn.click("right")
            Haptics.press()
            fx.flashButton("right")
            if effects { fx.ripple(at, "right") }
        }
        v.onDrag = { on in
            conn.button("left", down: on)
            if on { Haptics.press() } else { Haptics.tap() }
        }
        v.onSwipe = { dir in
            switch dir {
            case .up: conn.key("tab", ["win"])
            case .down: conn.key("d", ["win"])
            case .left: conn.key("right", ["ctrl", "win"])
            case .right: conn.key("left", ["ctrl", "win"])
            }
            Haptics.success()
        }
    }
}

// MARK: - Visuals

// Dot matrix that lights up around fingers and along the recent path.
struct DotField: View {
    @Environment(\.pal) private var p
    @ObservedObject var fx: TouchFX

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 60, paused: !fx.live && fx.holdAt == nil)) { tl in
            Canvas { ctx, size in
                let now = tl.date
                let gap: CGFloat = 24
                var lights: [(CGPoint, CGFloat)] = fx.points.map { ($0, 1) }
                for (pt, t) in fx.trail {
                    let age = now.timeIntervalSince(t)
                    if age < 0.6 { lights.append((pt, CGFloat(0.7 * (1 - age / 0.6)))) }
                }
                let cols = Int(size.width / gap), rows = Int(size.height / gap)
                let ox = (size.width - CGFloat(cols - 1) * gap) / 2, oy = (size.height - CGFloat(rows - 1) * gap) / 2
                for r in 0..<max(rows, 0) {
                    for c in 0..<max(cols, 0) {
                        let x = ox + CGFloat(c) * gap, y = oy + CGFloat(r) * gap
                        var lit: CGFloat = 0
                        for (pt, w) in lights {
                            let d2 = (pt.x - x) * (pt.x - x) + (pt.y - y) * (pt.y - y)
                            if d2 < 14400 { lit = max(lit, w * CGFloat(exp(-Double(d2) / 3200))) }
                        }
                        let rad = 1.1 + 2.4 * lit
                        let col = lit > 0.02 ? p.on.opacity(0.25 + 0.75 * lit) : p.dim.opacity(p.dark ? 0.25 : 0.35)
                        ctx.fill(Path(ellipseIn: CGRect(x: x - rad, y: y - rad, width: rad * 2, height: rad * 2)), with: .color(col))
                    }
                }
                for pt in fx.points {
                    let r: CGFloat = 46
                    ctx.fill(Path(ellipseIn: CGRect(x: pt.x - r, y: pt.y - r, width: r * 2, height: r * 2)),
                             with: .radialGradient(Gradient(colors: [p.on.opacity(p.dark ? 0.35 : 0.25), .clear]),
                                                   center: pt, startRadius: 0, endRadius: r))
                }
                if let h = fx.holdAt {
                    let prog = min(1, now.timeIntervalSince(fx.holdStart) / 0.55)
                    var arc = Path()
                    arc.addArc(center: h, radius: 34, startAngle: .degrees(-90), endAngle: .degrees(-90 + 360 * prog), clockwise: false)
                    ctx.stroke(arc, with: .color(p.accent.opacity(0.9)), style: StrokeStyle(lineWidth: 3, lineCap: .round))
                }
            }
        }
        .allowsHitTesting(false)
    }
}

struct RippleView: View {
    @Environment(\.pal) private var p
    let kind: String
    @State private var go = false

    var body: some View {
        let color = kind == "right" ? p.accent : p.on
        ZStack {
            Circle().stroke(color, lineWidth: 2.5)
                .scaleEffect(go ? 1.7 : 0.25)
                .opacity(go ? 0 : 1)
            if kind == "double" || kind == "right" {
                Circle().stroke(color.opacity(0.7), lineWidth: 1.5)
                    .scaleEffect(go ? 1.2 : 0.1)
                    .opacity(go ? 0 : 1)
            }
            Text(kind == "left" ? "L" : kind == "right" ? "R" : kind == "middle" ? "M" : "2×")
                .font(.system(size: 13, weight: .heavy, design: .rounded))
                .foregroundStyle(color)
                .opacity(go ? 0 : 1)
                .offset(y: go ? -26 : 0)
        }
        .frame(width: 70, height: 70)
        .shadow(color: p.dark ? color.opacity(0.8) : .clear, radius: 6)
        .onAppear { withAnimation(.easeOut(duration: 0.65)) { go = true } }
        .allowsHitTesting(false)
    }
}

// MARK: - Screen

struct TrackpadScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    @StateObject private var fx = TouchFX()
    @State private var showHelp = false
    let openDevices: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            HStack(spacing: 12) {
                pad
                ScrollStrip()
            }
            MouseButtons(fx: fx)
                .frame(height: 84)
        }
        .padding(.horizontal, 14)
        .padding(.bottom, 12)
        .defersSystemGestures(on: .all)
        .overlay {
            if conn.target == nil && conn.phase == .idle {
                EmptyState(icon: "laptopcomputer", title: "No laptop yet",
                           message: "Run the RemotePad agent on your Windows laptop, then pick it from Devices.",
                           action: "Find my laptop", run: openDevices)
                    .raised(28)
                    .padding(24)
            }
        }
    }

    private var pad: some View {
        ZStack {
            Color.clear.well(28, depth: 1.2)
            DotField(fx: fx)
                .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
            ForEach(fx.ripples) { r in
                RippleView(kind: r.kind).position(r.at)
            }
            TouchPad(fx: fx, conn: conn, settings: store.settings)
            VStack {
                HStack {
                    if conn.dragging {
                        Label("Dragging", systemImage: "hand.draw.fill")
                            .font(.label)
                            .foregroundStyle(p.on)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .raised(Capsule(), glow: true, depth: 0.6)
                            .transition(.scale.combined(with: .opacity))
                    }
                    Spacer()
                    Button { withAnimation(.spring(response: 0.4, dampingFraction: 0.8)) { showHelp.toggle() } } label: {
                        Image(systemName: showHelp ? "xmark" : "questionmark")
                            .font(.system(size: 13, weight: .bold))
                            .frame(width: 32, height: 32)
                    }
                    .buttonStyle(.neuCircle(active: showHelp, depth: 0.5))
                    .accessibilityLabel("Gesture help")
                }
                Spacer()
                if showHelp {
                    GestureHelp().transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .padding(12)
            .allowsHitTesting(true)
        }
        .animation(.spring(response: 0.35, dampingFraction: 0.75), value: conn.dragging)
        .accessibilityLabel("Trackpad")
    }
}

struct GestureHelp: View {
    @Environment(\.pal) private var p
    private let rows: [(String, String)] = [
        ("hand.point.up.left", "1 finger: move, tap to click"),
        ("hand.tap", "Double tap: double click"),
        ("hand.draw", "Double tap and hold: drag and drop"),
        ("hand.point.up.left.and.text", "Hold still: right click"),
        ("hand.raised.fingers.spread", "2 fingers: scroll, pinch to zoom, tap for right click"),
        ("hand.wave", "3 fingers: up Task View, down desktop, sideways switch desktops, tap middle click")
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(rows.indices, id: \.self) { i in
                let r = rows[i]
                HStack(spacing: 10) {
                    Image(systemName: r.0).frame(width: 22).foregroundStyle(p.on)
                    Text(r.1).font(.footnote).foregroundStyle(p.text)
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .raised(18, depth: 0.8)
    }
}

// Ridged wheel on the right edge; the ridges roll with your finger.
struct ScrollStrip: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @State private var offset: CGFloat = 0
    @State private var last: CGFloat = 0
    @State private var active = false

    var body: some View {
        VStack(spacing: 0) {
            Button { conn.scrollNotches(3); roll(-14) } label: {
                Image(systemName: "chevron.up").font(.system(size: 15, weight: .bold)).frame(maxWidth: .infinity).frame(height: 44)
            }
            .buttonStyle(.plain)
            .foregroundStyle(p.dim)
            .accessibilityLabel("Scroll up")

            GeometryReader { g in
                let gap: CGFloat = 14
                // Height is 0 on the first layout pass; dividing by it gives NaN positions.
                let h = max(g.size.height, 28)
                ZStack {
                    ForEach(0..<Int(h / gap) + 2, id: \.self) { i in
                        let y = (CGFloat(i) * gap + offset.truncatingRemainder(dividingBy: gap) + gap)
                            .truncatingRemainder(dividingBy: h + gap) - gap / 2
                        let mid = max(0, 1 - abs(y - h / 2) / (h / 2))
                        Capsule()
                            .fill(active ? p.on.opacity(0.35 + 0.6 * mid) : p.dim.opacity(0.2 + 0.4 * mid))
                            .frame(width: 22 * (0.6 + 0.4 * mid), height: 2)
                            .position(x: g.size.width / 2, y: y)
                    }
                }
                .clipped()
            }
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { g in
                        if !active { active = true; Haptics.press() }
                        let d = g.translation.height - last
                        last = g.translation.height
                        offset += d
                        conn.scroll(0, d)
                        if Int(offset / 14) != Int((offset - d) / 14) { Haptics.tick() }
                    }
                    .onEnded { _ in
                        last = 0
                        active = false
                    }
            )

            Button { conn.scrollNotches(-3); roll(14) } label: {
                Image(systemName: "chevron.down").font(.system(size: 15, weight: .bold)).frame(maxWidth: .infinity).frame(height: 44)
            }
            .buttonStyle(.plain)
            .foregroundStyle(p.dim)
            .accessibilityLabel("Scroll down")
        }
        .frame(width: 52)
        .well(26, depth: 1.1)
        .overlay(GlowRing(shape: RoundedRectangle(cornerRadius: 26, style: .continuous), on: active))
        .animation(.easeOut(duration: 0.2), value: active)
    }

    private func roll(_ d: CGFloat) {
        Haptics.tick()
        withAnimation(.spring(response: 0.35, dampingFraction: 0.7)) { offset += d }
    }
}

// Real press and hold buttons: down on touch, up on release, so you can hold one and drag on the pad.
struct MouseButtons: View {
    @ObservedObject var fx: TouchFX

    var body: some View {
        HStack(spacing: 10) {
            MouseButton(name: "left", label: "L", fx: fx)
            MouseButton(name: "middle", label: "M", fx: fx)
                .frame(width: 64)
            MouseButton(name: "right", label: "R", fx: fx)
        }
    }
}

struct MouseButton: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    let name: String
    let label: String
    @ObservedObject var fx: TouchFX
    @State private var down = false

    var body: some View {
        let lit = down || fx.flash == name || (name == "left" && conn.dragging)
        RoundedRectangle(cornerRadius: 20, style: .continuous)
            .fill(Color.clear)
            .overlay(
                VStack(spacing: 6) {
                    Capsule().fill(lit ? p.on : p.dim.opacity(0.4)).frame(width: 18, height: 3)
                        .shadow(color: lit && p.dark ? p.glow : .clear, radius: 5)
                    Text(label).font(.caps).foregroundStyle(lit ? p.on : p.dim)
                }
            )
            .raised(RoundedRectangle(cornerRadius: 20, style: .continuous), pressed: lit, glow: lit, depth: 1)
            .scaleEffect(down ? 0.97 : 1)
            .contentShape(RoundedRectangle(cornerRadius: 20))
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { _ in
                        guard !down else { return }
                        down = true
                        Haptics.click()
                        if conn.isConnected { conn.button(name, down: true) } else { conn.notConnected() }
                    }
                    .onEnded { _ in
                        down = false
                        conn.button(name, down: false)
                    }
            )
            .animation(.spring(response: 0.2, dampingFraction: 0.6), value: lit)
            .accessibilityElement()
            .accessibilityLabel("\(name.capitalized) click")
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { conn.click(name) }
    }
}
