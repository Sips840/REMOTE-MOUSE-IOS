import SwiftUI

struct PlaygroundScreen: View {
    enum Toy: String, CaseIterable { case knob = "Spin", lights = "Lights", particles = "Swarm", bubbles = "Bubbles" }
    @State private var toy: Toy = .knob

    var body: some View {
        VStack(spacing: 14) {
            NeuSegmented(items: Toy.allCases, selection: $toy, title: { $0.rawValue })
                .padding(.horizontal, 16)
            ZStack {
                switch toy {
                case .knob: FidgetKnob()
                case .lights: LightsOut()
                case .particles: Swarm()
                case .bubbles: BubbleWrap()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .transition(.opacity)
            .id(toy)
        }
        .padding(.bottom, 10)
        .animation(.easeInOut(duration: 0.25), value: toy)
    }
}

// MARK: - Fidget knob with momentum

struct FidgetKnob: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var store: Store
    @State private var angle = 0.0
    @State private var velocity = 0.0       // degrees per second
    @State private var spinning = false
    @State private var lastAngle: Double?
    @State private var lastTime = Date()
    @State private var frameTime = Date()
    @State private var travelled = 0.0
    @State private var peak = 0.0

    var body: some View {
        GeometryReader { g in
            let size = min(g.size.width - 60, g.size.height - 200, 340)
            VStack(spacing: 22) {
                Spacer(minLength: 0)
                TimelineView(.animation(paused: !spinning)) { tl in
                    let glow = min(1, abs(velocity) / 1400)
                    KnobFace(angle: angle,
                             lit: { i in
                                 let f = Double(i) / 31
                                 let pos = (angle.truncatingRemainder(dividingBy: 360) + 360).truncatingRemainder(dividingBy: 360) / 360
                                 return abs(f - pos) < 0.05 + glow * 0.4
                             },
                             ticks: 32, size: size, glow: 0.25 + 0.75 * glow)
                        .rotation3DEffect(.degrees(glow * 8), axis: (x: 1, y: 0, z: 0))
                        .onChange(of: tl.date) { _, now in step(now) }
                }
                .contentShape(Circle())
                .gesture(drag(size))

                HStack(spacing: 14) {
                    stat("\(Int(abs(velocity) / 6))", "RPM")
                    stat("\(Int(store.data.toys.spins + travelled / 360))", "Spins")
                    stat("\(Int(max(store.data.toys.bestRPM, peak)))", "Best RPM")
                }
                Text("Flick it. It keeps going.").font(.footnote).foregroundStyle(p.dim)
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity)
        }
        .onDisappear(perform: save)
    }

    private func stat(_ v: String, _ label: String) -> some View {
        VStack(spacing: 2) {
            Text(v).font(.big(28)).monospacedDigit().foregroundStyle(p.text).contentTransition(.numericText())
            Caption(label)
        }
        .frame(width: 96, height: 72)
        .raised(18, depth: 0.8)
    }

    private func drag(_ size: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { g in
                spinning = false
                let a = atan2(Double(g.location.x - size / 2), Double(size / 2 - g.location.y)) * 180 / .pi
                let now = Date()
                if let last = lastAngle {
                    var d = a - last
                    if d > 180 { d -= 360 } else if d < -180 { d += 360 }
                    rotate(by: d)
                    let dt = max(now.timeIntervalSince(lastTime), 0.001)
                    velocity = velocity * 0.6 + (d / dt) * 0.4
                }
                lastAngle = a
                lastTime = now
            }
            .onEnded { _ in
                lastAngle = nil
                if Date().timeIntervalSince(lastTime) > 0.08 { velocity = 0 }
                velocity = max(-5000, min(5000, velocity))
                frameTime = Date()
                spinning = abs(velocity) > 20
                if !spinning { save() }
            }
    }

    private func rotate(by d: Double) {
        let before = Int(floor(angle / 15))
        angle += d
        travelled += abs(d)
        if Int(floor(angle / 15)) != before { Haptics.tick() }
        peak = max(peak, abs(velocity) / 6)
    }

    private func step(_ now: Date) {
        guard spinning else { return }
        let dt = min(now.timeIntervalSince(frameTime), 0.05)
        frameTime = now
        rotate(by: velocity * dt)
        velocity *= pow(0.55, dt)
        if abs(velocity) < 12 {
            velocity = 0
            spinning = false
            save()
        }
    }

    private func save() {
        guard travelled > 0 || peak > store.data.toys.bestRPM else { return }
        store.data.toys.spins += travelled / 360
        store.data.toys.bestRPM = max(store.data.toys.bestRPM, peak)
        travelled = 0
    }
}

// MARK: - Lights out (tap flips a light and its neighbours; switch them all off)

struct LightsOut: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var store: Store
    @State private var grid = Array(repeating: false, count: 25)
    @State private var moves = 0
    @State private var won = false
    @State private var wave = false

    var body: some View {
        VStack(spacing: 18) {
            HStack(spacing: 14) {
                score("\(moves)", "Moves")
                score(store.data.toys.lightsBest.map { "\($0)" } ?? "-", "Best")
                score("\(store.data.toys.lightsWins)", "Wins")
            }
            GeometryReader { g in
                let side = min(g.size.width, g.size.height)
                let cell = (side - 4 * 10) / 5
                VStack(spacing: 10) {
                    ForEach(0..<5, id: \.self) { r in
                        HStack(spacing: 10) {
                            ForEach(0..<5, id: \.self) { c in
                                let i = r * 5 + c
                                let on = grid[i] || (wave && won)
                                Button { press(i) } label: {
                                    Circle()
                                        .fill(on ? p.on : p.dim.opacity(0.3))
                                        .frame(width: cell * 0.18, height: cell * 0.18)
                                        .shadow(color: on ? p.on : .clear, radius: on ? 6 : 0)
                                        .frame(width: cell, height: cell)
                                }
                                .buttonStyle(.neu(cell * 0.22, active: on, depth: 0.8))
                                .animation(.easeInOut(duration: 0.25).delay(won ? Double(r + c) * 0.05 : 0), value: on)
                                .disabled(won)
                            }
                        }
                    }
                }
                .frame(width: side, height: side)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .padding(.horizontal, 20)
            Text(won ? "All dark. Nice." : "Turn every light off. Each tap flips its neighbours too.")
                .font(.footnote).foregroundStyle(won ? p.good : p.dim)
            Button { newGame() } label: {
                Label(won ? "Play again" : "New puzzle", systemImage: "shuffle").font(.label).padding(.horizontal, 20).frame(height: 44)
            }
            .buttonStyle(.neuCapsule(active: won, depth: 0.8))
        }
        .onAppear { if !grid.contains(true) { newGame() } }
    }

    private func score(_ v: String, _ label: String) -> some View {
        VStack(spacing: 2) {
            Text(v).font(.big(24)).monospacedDigit().foregroundStyle(p.text).contentTransition(.numericText())
            Caption(label)
        }
        .frame(width: 88, height: 62)
        .raised(16, depth: 0.7)
    }

    private func flip(_ i: Int, in g: inout [Bool]) {
        let r = i / 5, c = i % 5
        g[i].toggle()
        if r > 0 { g[i - 5].toggle() }
        if r < 4 { g[i + 5].toggle() }
        if c > 0 { g[i - 1].toggle() }
        if c < 4 { g[i + 1].toggle() }
    }

    private func press(_ i: Int) {
        var g = grid
        flip(i, in: &g)
        grid = g
        moves += 1
        Haptics.click()
        if !g.contains(true) {
            won = true
            store.data.toys.lightsWins += 1
            if store.data.toys.lightsBest.map({ moves < $0 }) ?? true { store.data.toys.lightsBest = moves }
            Haptics.success()
            Task {
                for _ in 0..<3 {
                    wave = true
                    try? await Task.sleep(nanoseconds: 450_000_000)
                    wave = false
                    try? await Task.sleep(nanoseconds: 350_000_000)
                }
            }
        }
    }

    // Built backwards from the solved board so it's always solvable.
    private func newGame() {
        var g = Array(repeating: false, count: 25)
        for _ in 0..<Int.random(in: 8...14) { flip(Int.random(in: 0..<25), in: &g) }
        if !g.contains(true) { flip(12, in: &g) }
        withAnimation(.easeInOut(duration: 0.3)) { grid = g }
        moves = 0
        won = false
        wave = false
        Haptics.tap()
    }
}

// MARK: - Particle swarm that follows your finger

final class SwarmModel {
    struct Dot {
        var x: CGFloat
        var y: CGFloat
        var vx: CGFloat
        var vy: CGFloat
        var hue: Double
    }
    var dots: [Dot] = []
    var target: CGPoint?
    var last = Date()

    func ensure(_ n: Int, in size: CGSize) {
        while dots.count < n {
            dots.append(Dot(x: .random(in: 0...max(size.width, 1)), y: .random(in: 0...max(size.height, 1)),
                            vx: .random(in: -1...1), vy: .random(in: -1...1), hue: .random(in: 0...1)))
        }
        if dots.count > n { dots.removeLast(dots.count - n) }
    }

    func step(_ now: Date, size: CGSize, speed: Double) {
        let dt = CGFloat(min(now.timeIntervalSince(last), 0.05)) * 60
        last = now
        let s = CGFloat(speed)
        for i in dots.indices {
            var d = dots[i]
            if let t = target {
                let dx = t.x - d.x, dy = t.y - d.y
                let dist = max(hypot(dx, dy), 20)
                d.vx += dx / dist * 0.35 * s * dt
                d.vy += dy / dist * 0.35 * s * dt
                // Sideways nudge makes them orbit instead of piling up.
                d.vx += -dy / dist * 0.12 * s * dt
                d.vy += dx / dist * 0.12 * s * dt
            } else {
                d.vx += CGFloat.random(in: -0.05...0.05) * s
                d.vy += CGFloat.random(in: -0.05...0.05) * s
            }
            d.vx *= 0.97
            d.vy *= 0.97
            d.x += d.vx * dt
            d.y += d.vy * dt
            if d.x < 0 || d.x > size.width { d.vx *= -1; d.x = min(max(d.x, 0), size.width) }
            if d.y < 0 || d.y > size.height { d.vy *= -1; d.y = min(max(d.y, 0), size.height) }
            dots[i] = d
        }
    }
}

struct Swarm: View {
    @Environment(\.pal) private var p
    @State private var model = SwarmModel()
    @State private var hue = 0.08
    @State private var speed = 0.5
    @State private var count = 0.4

    var body: some View {
        VStack(spacing: 14) {
            TimelineView(.animation) { tl in
                Canvas { ctx, size in
                    model.ensure(Int(40 + count * 260), in: size)
                    model.step(tl.date, size: size, speed: 0.3 + speed * 2)
                    ctx.addFilter(.blur(radius: 0.6))
                    for d in model.dots {
                        let sp = min(hypot(d.vx, d.vy) / 6, 1)
                        let r = 1.6 + 2.6 * sp
                        let h = (hue + d.hue * 0.15).truncatingRemainder(dividingBy: 1)
                        ctx.fill(Path(ellipseIn: CGRect(x: d.x - r, y: d.y - r, width: r * 2, height: r * 2)),
                                 with: .color(Color(hue: h, saturation: p.dark ? 0.55 : 0.7, brightness: p.dark ? 1 : 0.8).opacity(0.5 + 0.5 * Double(sp))))
                    }
                }
            }
            .well(26, depth: 1.1)
            .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { g in model.target = g.location }
                    .onEnded { _ in model.target = nil }
            )
            .padding(.horizontal, 16)

            HStack(spacing: 22) {
                Fader(value: $hue, height: 120, title: "Hue")
                Fader(value: $speed, height: 120, title: "Speed")
                Fader(value: $count, height: 120, title: "Count")
            }
        }
    }
}

// MARK: - Bubble wrap

struct BubbleWrap: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var store: Store
    @State private var popped = Set<Int>()
    @State private var session = 0
    private let cols = 6, rows = 8

    var body: some View {
        VStack(spacing: 14) {
            HStack {
                Caption("Popped \(store.data.toys.popped + session)")
                Spacer()
                Button("Fresh sheet") { refill() }.font(.label).foregroundStyle(p.on)
            }
            .padding(.horizontal, 20)
            GeometryReader { g in
                let cell = min(g.size.width / CGFloat(cols), g.size.height / CGFloat(rows))
                VStack(spacing: 0) {
                    ForEach(0..<rows, id: \.self) { r in
                        HStack(spacing: 0) {
                            ForEach(0..<cols, id: \.self) { c in
                                let i = r * cols + c
                                let gone = popped.contains(i)
                                Circle()
                                    .fill(gone ? AnyShapeStyle(p.well) : AnyShapeStyle(RadialGradient(colors: [p.hi, p.lo], center: .init(x: 0.35, y: 0.3), startRadius: 0, endRadius: cell * 0.5)))
                                    .overlay(Circle().fill(Color.white.opacity(gone ? 0 : (p.dark ? 0.12 : 0.6))).frame(width: cell * 0.18).offset(x: -cell * 0.13, y: -cell * 0.13))
                                    .shadow(color: gone ? .clear : p.shadow, radius: 3, x: 2, y: 2)
                                    .scaleEffect(gone ? 0.7 : 1)
                                    .padding(cell * 0.09)
                                    .frame(width: cell, height: cell)
                                    .contentShape(Circle())
                                    .onTapGesture { pop(i) }
                                    .animation(.spring(response: 0.25, dampingFraction: 0.4), value: gone)
                            }
                        }
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .padding(.horizontal, 12)
        }
        .onDisappear {
            store.data.toys.popped += session
            session = 0
        }
    }

    private func pop(_ i: Int) {
        guard !popped.contains(i) else { return }
        popped.insert(i)
        session += 1
        Haptics.click()
        if popped.count == cols * rows {
            Haptics.success()
            Task {
                try? await Task.sleep(nanoseconds: 900_000_000)
                refill()
            }
        }
    }

    private func refill() {
        withAnimation(.spring(response: 0.5, dampingFraction: 0.6)) { popped = [] }
    }
}
