import SwiftUI

// MARK: - Knob

// The skeuomorphic face: bezel, glowing ring, tick arc, raised cap with a dimple.
// The light source stays fixed; only the dimple and lit ticks follow the angle.
struct KnobFace: View {
    @Environment(\.pal) private var p
    var angle: Double            // degrees, 0 = up, clockwise
    var lit: (Int) -> Bool
    var ticks = 24
    var size: CGFloat = 240
    var glow: Double = 0.7       // ring brightness 0...1 (dark theme)
    var pressed = false

    var body: some View {
        ZStack {
            Color.clear.raised(Circle(), depth: 1.5)

            Circle()
                .fill(p.well.shadow(.inner(color: p.shadow, radius: 6, x: 3, y: 4)))
                .frame(width: size * 0.9, height: size * 0.9)

            // ring
            Circle()
                .stroke(p.dark ? p.glow.opacity(0.35 + 0.6 * glow) : p.lo, lineWidth: p.dark ? 2.2 : 3)
                .frame(width: size * 0.9, height: size * 0.9)
                .shadow(color: p.dark ? p.glow.opacity(0.75 * glow) : .clear, radius: 7)
                .shadow(color: p.dark ? p.glow.opacity(0.4 * glow) : .clear, radius: 18)

            ForEach(0..<ticks, id: \.self) { i in
                let f = Double(i) / Double(max(ticks - 1, 1))
                let on = lit(i)
                Capsule()
                    .fill(on ? p.on : p.dim.opacity(0.55))
                    .frame(width: on ? 3 : 2, height: size * 0.05)
                    .shadow(color: on && p.dark ? p.glow.opacity(0.9) : .clear, radius: 3)
                    .offset(y: -size * 0.37)
                    .rotationEffect(.degrees(-135 + 270 * f))
            }

            // cap
            Circle()
                .fill(LinearGradient(colors: [p.hi, p.lo], startPoint: .topLeading, endPoint: .bottomTrailing))
                .overlay(Circle().stroke(LinearGradient(colors: [p.line, .clear], startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 1.2))
                .frame(width: size * 0.58, height: size * 0.58)
                .shadow(color: p.shadow, radius: size * 0.05, x: size * 0.03, y: size * 0.045)
                .scaleEffect(pressed ? 0.985 : 1)

            Circle()
                .fill(p.lo
                    .shadow(.inner(color: p.shadow, radius: 3, x: 2, y: 2))
                    .shadow(.inner(color: p.light, radius: 2, x: -1, y: -1)))
                .frame(width: size * 0.085, height: size * 0.085)
                .offset(y: -size * 0.19)
                .rotationEffect(.degrees(angle))
        }
        .frame(width: size, height: size)
    }
}

// A 0...1 knob turned by circling a finger around it, haptic detents per tick.
struct Knob: View {
    @Binding var value: Double
    var ticks = 24
    var size: CGFloat = 240
    var onEditing: (Bool) -> Void = { _ in }

    @State private var lastAngle: Double?
    @State private var lastStep = -1
    @State private var dragging = false

    var body: some View {
        KnobFace(angle: -135 + 270 * value,
                 lit: { i in Double(i) / Double(max(ticks - 1, 1)) <= value + 0.0001 },
                 ticks: ticks, size: size, glow: 0.35 + 0.65 * value, pressed: dragging)
            .contentShape(Circle())
            .gesture(drag)
            .animation(dragging ? nil : .spring(response: 0.45, dampingFraction: 0.78), value: value)
            .accessibilityElement()
            .accessibilityLabel("Knob")
            .accessibilityValue("\(Int(value * 100)) percent")
            .accessibilityAdjustableAction { dir in
                switch dir {
                case .increment: value = min(1, value + 0.05)
                case .decrement: value = max(0, value - 0.05)
                @unknown default: break
                }
                onEditing(false)
            }
    }

    private var drag: some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { g in
                let dx = g.location.x - size / 2, dy = g.location.y - size / 2
                guard hypot(dx, dy) > size * 0.08 else { return }
                let a = atan2(Double(dx), Double(-dy)) * 180 / .pi
                if !dragging {
                    dragging = true
                    onEditing(true)
                }
                if let last = lastAngle {
                    var d = a - last
                    if d > 180 { d -= 360 } else if d < -180 { d += 360 }
                    value = min(1, max(0, value + d / 270))
                    let step = Int((value * Double(ticks - 1)).rounded())
                    if step != lastStep {
                        lastStep = step
                        Haptics.tick()
                    }
                }
                lastAngle = a
            }
            .onEnded { _ in
                lastAngle = nil
                dragging = false
                onEditing(false)
            }
    }
}

// MARK: - Ecobee style dot slider

struct DotSlider: View {
    @Environment(\.pal) private var p
    @Binding var value: Double
    var dots = 25
    var height: CGFloat = 260
    var label: (Double) -> String = { "\(Int(($0 * 100).rounded()))" }
    var onEditing: (Bool) -> Void = { _ in }

    @State private var dragging = false
    @State private var lastStep = -1

    var body: some View {
        let row = height / CGFloat(dots)
        let thumbY = height - (row / 2 + CGFloat(value) * (height - row))
        ZStack {
            ForEach(0..<dots, id: \.self) { i in
                let f = Double(i) / Double(max(dots - 1, 1))
                let on = f <= value + 0.0001
                Circle()
                    .fill(on ? p.accent : p.dim.opacity(p.dark ? 0.7 : 0.6))
                    .frame(width: on ? 6 : 3.5, height: on ? 6 : 3.5)
                    .shadow(color: on && p.dark ? p.accent.opacity(0.8) : .clear, radius: 3)
                    .position(x: 22, y: height - (row / 2 + CGFloat(f) * (height - row)))
            }
            Circle()
                .fill(p.dark ? Color.black.opacity(0.85) : p.hi)
                .overlay(Circle().stroke(p.accent, lineWidth: 1.6))
                .overlay(Text(label(value))
                    .font(.system(size: 13, weight: .medium, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(p.accent))
                .frame(width: 40, height: 40)
                .scaleEffect(dragging ? 1.15 : 1)
                .shadow(color: p.accent.opacity(dragging ? 0.6 : 0.25), radius: dragging ? 10 : 4)
                .position(x: 22, y: thumbY)
        }
        .frame(width: 44, height: height)
        .contentShape(Rectangle())
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { g in
                    if !dragging {
                        dragging = true
                        onEditing(true)
                    }
                    let v = 1 - Double((g.location.y - row / 2) / (height - row))
                    value = min(1, max(0, v))
                    let step = Int((value * Double(dots - 1)).rounded())
                    if step != lastStep {
                        lastStep = step
                        Haptics.tick()
                    }
                }
                .onEnded { _ in
                    dragging = false
                    onEditing(false)
                }
        )
        .animation(.spring(response: 0.3, dampingFraction: 0.8), value: dragging)
        .animation(dragging ? nil : .spring(response: 0.45, dampingFraction: 0.8), value: value)
    }
}

// MARK: - MX style horizontal slider

struct NeuSlider: View {
    @Environment(\.pal) private var p
    @Binding var value: Double
    var range: ClosedRange<Double> = 0...1
    var step: Double?
    var onEditing: (Bool) -> Void = { _ in }

    @State private var dragging = false

    var body: some View {
        GeometryReader { g in
            let w = g.size.width
            let f = CGFloat((value - range.lowerBound) / (range.upperBound - range.lowerBound))
            let x = 14 + (w - 28) * min(1, max(0, f))
            ZStack(alignment: .leading) {
                Color.clear.frame(height: 10).well(Capsule())
                Capsule()
                    .fill(LinearGradient(colors: p.dark ? [p.glow.opacity(0.95), p.glow.opacity(0.7)] : [p.accent.opacity(0.75), p.accent],
                                         startPoint: .leading, endPoint: .trailing))
                    .frame(width: max(10, x), height: 6)
                    .padding(.leading, 2)
                    .shadow(color: p.dark ? p.glow.opacity(0.6) : .clear, radius: 5)
                Circle()
                    .fill(p.raised)
                    .overlay(Circle().fill(p.dark ? p.glow : p.accent).frame(width: 8, height: 8)
                        .shadow(color: p.dark ? p.glow : .clear, radius: dragging ? 6 : 2))
                    .frame(width: 28, height: 28)
                    .shadow(color: p.shadow, radius: 4, x: 2, y: 3)
                    .scaleEffect(dragging ? 1.12 : 1)
                    .offset(x: x - 14)
            }
            .frame(height: 32)
            .frame(maxHeight: .infinity)
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { d in
                        if !dragging {
                            dragging = true
                            onEditing(true)
                        }
                        let ff = Double(min(1, max(0, (d.location.x - 14) / (w - 28))))
                        var v = range.lowerBound + ff * (range.upperBound - range.lowerBound)
                        if let step { v = (v / step).rounded() * step }
                        if v != value { value = v; if step != nil { Haptics.tick() } }
                    }
                    .onEnded { _ in
                        dragging = false
                        onEditing(false)
                    }
            )
        }
        .frame(height: 36)
        .animation(.spring(response: 0.25, dampingFraction: 0.7), value: dragging)
    }
}

// MARK: - MX style vertical fader

struct Fader: View {
    @Environment(\.pal) private var p
    @Binding var value: Double
    var range: ClosedRange<Double> = 0...1
    var height: CGFloat = 200
    var title: String?
    var display: String?

    @State private var dragging = false
    @State private var lastStep = -1

    var body: some View {
        VStack(spacing: 10) {
            let f = CGFloat((value - range.lowerBound) / (range.upperBound - range.lowerBound))
            let travel = height - 40
            ZStack {
                Color.clear.frame(width: 12, height: height - 24).well(Capsule())
                Capsule()
                    .fill(p.dark ? p.glow.opacity(0.85) : p.accent)
                    .frame(width: 4, height: max(0, travel * f))
                    .shadow(color: p.dark ? p.glow.opacity(0.7) : .clear, radius: 4)
                    .frame(height: height - 24, alignment: .bottom)
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(LinearGradient(colors: [p.hi, p.lo], startPoint: .top, endPoint: .bottom))
                    .overlay(Rectangle().fill(p.dark ? p.glow.opacity(dragging ? 1 : 0.6) : p.dim).frame(height: 2))
                    .frame(width: 36, height: 26)
                    .shadow(color: p.shadow, radius: 4, x: 2, y: 3)
                    .scaleEffect(dragging ? 1.08 : 1)
                    .offset(y: travel / 2 - travel * f)
            }
            .frame(width: 56, height: height)
            .raised(16, depth: 0.8)
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { g in
                        dragging = true
                        let ff = Double(min(1, max(0, 1 - (g.location.y - 20) / travel)))
                        value = range.lowerBound + ff * (range.upperBound - range.lowerBound)
                        let step = Int(ff * 20)
                        if step != lastStep {
                            lastStep = step
                            Haptics.tick()
                        }
                    }
                    .onEnded { _ in dragging = false }
            )
            .animation(.spring(response: 0.25, dampingFraction: 0.7), value: dragging)
            if let display {
                Text(display).font(.label).monospacedDigit().foregroundStyle(p.text)
            }
            if let title {
                Caption(title)
            }
        }
    }
}

// MARK: - Toggles

// Off: plain plastic. On: LED lit, and in the dark theme the whole switch glows like the knob ring.
struct GlowToggle: View {
    @Environment(\.pal) private var p
    @Binding var isOn: Bool
    var onChange: (Bool) -> Void = { _ in }

    var body: some View {
        Button {
            withAnimation(.spring(response: 0.35, dampingFraction: 0.68)) { isOn.toggle() }
            Haptics.click()
            onChange(isOn)
        } label: {
            ZStack(alignment: isOn ? .trailing : .leading) {
                Color.clear.frame(width: 60, height: 32).well(Capsule())
                Capsule()
                    .fill(p.accent.opacity(p.dark ? 0.0 : 0.85))
                    .frame(width: 54, height: 26)
                    .padding(.horizontal, 3)
                    .opacity(isOn ? 1 : 0)
                Circle()
                    .fill(p.raised)
                    .overlay(Circle()
                        .fill(isOn ? (p.dark ? p.glow : Color.white) : p.dim.opacity(0.5))
                        .frame(width: 7, height: 7)
                        .shadow(color: isOn && p.dark ? p.glow : .clear, radius: 4))
                    .frame(width: 26, height: 26)
                    .shadow(color: p.shadow, radius: 3, x: 1.5, y: 2)
                    .padding(3)
            }
            .frame(width: 60, height: 32)
            .background(GlowRing(shape: Capsule(), on: isOn && p.dark))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(isOn ? "On" : "Off")
    }
}

struct ToggleRow: View {
    @Environment(\.pal) private var p
    let title: String
    var detail: String?
    var icon: String?
    @Binding var isOn: Bool

    var body: some View {
        HStack(spacing: 14) {
            if let icon {
                Image(systemName: icon)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(isOn ? p.on : p.dim)
                    .frame(width: 26)
                    .shadow(color: isOn && p.dark ? p.glow.opacity(0.7) : .clear, radius: 5)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(.body, design: .rounded).weight(.medium)).foregroundStyle(p.text)
                if let detail {
                    Text(detail).font(.footnote).foregroundStyle(p.dim)
                }
            }
            Spacer(minLength: 8)
            GlowToggle(isOn: $isOn)
        }
        .padding(.vertical, 6)
    }
}

// Segmented control in the same plastic.
struct NeuSegmented<T: Hashable>: View {
    @Environment(\.pal) private var p
    let items: [T]
    @Binding var selection: T
    let title: (T) -> String
    @Namespace private var ns

    var body: some View {
        HStack(spacing: 4) {
            ForEach(items, id: \.self) { it in
                let on = it == selection
                Button {
                    withAnimation(.spring(response: 0.3, dampingFraction: 0.75)) { selection = it }
                    Haptics.tick()
                } label: {
                    Text(title(it))
                        .font(.label)
                        .foregroundStyle(on ? p.on : p.dim)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 9)
                        .background {
                            if on {
                                Color.clear.raised(Capsule(), glow: p.dark, depth: 0.6)
                                    .matchedGeometryEffect(id: "seg", in: ns)
                            }
                        }
                }
                .buttonStyle(.plain)
            }
        }
        .padding(4)
        .well(Capsule())
    }
}

// MARK: - D-pad

enum PadDir: Hashable { case up, down, left, right, center }

struct Sector: Shape {
    var start: Double
    var end: Double
    var inner: CGFloat

    func path(in r: CGRect) -> Path {
        var path = Path()
        let c = CGPoint(x: r.midX, y: r.midY)
        let rad = min(r.width, r.height) / 2
        path.addArc(center: c, radius: rad, startAngle: .degrees(start), endAngle: .degrees(end), clockwise: false)
        path.addArc(center: c, radius: rad * inner, startAngle: .degrees(end), endAngle: .degrees(start), clockwise: true)
        path.closeSubpath()
        return path
    }
}

// Round OK pad. Holding an arrow auto repeats.
struct DPad: View {
    @Environment(\.pal) private var p
    var size: CGFloat = 220
    var center = "OK"
    var repeats = true
    let onPress: (PadDir) -> Void

    @State private var active: PadDir?
    @State private var repeatTask: Task<Void, Never>?

    private struct Arrow: Hashable {
        let dir: PadDir
        let rot: Double
        let from: Double
        let to: Double
    }

    private let arrows = [
        Arrow(dir: .up, rot: 0, from: -135, to: -45), Arrow(dir: .right, rot: 90, from: -45, to: 45),
        Arrow(dir: .down, rot: 180, from: 45, to: 135), Arrow(dir: .left, rot: 270, from: 135, to: 225)
    ]

    var body: some View {
        ZStack {
            Color.clear.raised(Circle(), depth: 1.3)
            ForEach(arrows, id: \.self) { a in
                Sector(start: a.from, end: a.to, inner: 0.46)
                    .fill(p.lo
                        .shadow(.inner(color: p.shadow, radius: 5, x: 2, y: 3))
                        .shadow(.inner(color: p.light, radius: 3, x: -1, y: -1)))
                    .opacity(active == a.dir ? 1 : 0)
                    .padding(6)
                Image(systemName: "arrowtriangle.up.fill")
                    .font(.system(size: size * 0.07))
                    .foregroundStyle(active == a.dir ? p.on : p.dim)
                    .shadow(color: active == a.dir && p.dark ? p.glow : .clear, radius: 5)
                    .offset(y: -size * 0.37)
                    .rotationEffect(.degrees(a.rot))
            }
            ForEach([45.0, 135, 225, 315], id: \.self) { deg in
                Capsule()
                    .fill(p.shadow.opacity(0.35))
                    .frame(width: 1.5, height: size * 0.22)
                    .offset(y: -size * 0.37)
                    .rotationEffect(.degrees(deg))
            }
            Text(center)
                .font(.system(size: size * 0.09, weight: .bold, design: .rounded))
                .foregroundStyle(active == .center ? p.on : p.dim)
                .frame(width: size * 0.42, height: size * 0.42)
                .raised(Circle(), pressed: active == .center, glow: active == .center)
        }
        .frame(width: size, height: size)
        .contentShape(Circle())
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { g in
                    let d = dir(at: g.location)
                    if d != active {
                        active = d
                        fire(d)
                    }
                }
                .onEnded { _ in
                    repeatTask?.cancel()
                    withAnimation(.easeOut(duration: 0.15)) { active = nil }
                }
        )
        .animation(.easeOut(duration: 0.12), value: active)
    }

    private func dir(at pt: CGPoint) -> PadDir {
        let dx = pt.x - size / 2, dy = pt.y - size / 2
        if hypot(dx, dy) < size * 0.21 { return .center }
        let a = atan2(dy, dx) * 180 / .pi
        if a >= -45 && a < 45 { return .right }
        if a >= 45 && a < 135 { return .down }
        if a >= -135 && a < -45 { return .up }
        return .left
    }

    private func fire(_ d: PadDir) {
        Haptics.click()
        onPress(d)
        repeatTask?.cancel()
        guard repeats, d != .center else { return }
        repeatTask = Task {
            try? await Task.sleep(nanoseconds: 420_000_000)
            while !Task.isCancelled && active == d {
                onPress(d)
                Haptics.tick()
                try? await Task.sleep(nanoseconds: 80_000_000)
            }
        }
    }
}

// MARK: - Hold to confirm

struct HoldButton: View {
    @Environment(\.pal) private var p
    let title: String
    let icon: String
    var tint: Color?
    var size: CGFloat = 88
    var duration = 1.1
    let action: () -> Void

    @State private var progress: CGFloat = 0
    @State private var holding = false
    @State private var task: Task<Void, Never>?
    @State private var fired = 0

    var body: some View {
        let color = tint ?? p.on
        VStack(spacing: 10) {
            ZStack {
                Color.clear.raised(Circle(), pressed: holding, glow: holding, depth: 1.2)
                Circle()
                    .trim(from: 0, to: progress)
                    .stroke(color, style: StrokeStyle(lineWidth: 4, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                    .padding(-7)
                    .shadow(color: p.dark ? color.opacity(0.8) : .clear, radius: 6)
                Image(systemName: icon)
                    .font(.system(size: size * 0.34, weight: .light))
                    .foregroundStyle(holding ? color : p.text)
                    .symbolEffect(.bounce, value: fired)
            }
            .frame(width: size, height: size)
            .scaleEffect(holding ? 0.96 : 1)
            .contentShape(Circle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { _ in if !holding && task == nil { start() } }
                    .onEnded { _ in release() }
            )
            Text(title).font(.system(.callout, design: .rounded).weight(.medium)).foregroundStyle(p.text)
            Text(holding ? "Keep holding" : "Hold").font(.caps).foregroundStyle(holding ? color : p.dim)
        }
        .animation(.spring(response: 0.3, dampingFraction: 0.7), value: holding)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { action() }
    }

    private func start() {
        holding = true
        Haptics.press()
        withAnimation(.linear(duration: duration)) { progress = 1 }
        task = Task {
            for _ in 0..<8 {
                try? await Task.sleep(nanoseconds: UInt64(duration / 8 * 1_000_000_000))
                if Task.isCancelled { return }
                Haptics.tick()
            }
            if Task.isCancelled { return }
            fired += 1
            holding = false
            action()
        }
    }

    private func release() {
        task?.cancel()
        task = nil
        holding = false
        withAnimation(.spring(response: 0.4, dampingFraction: 0.7)) { progress = 0 }
    }
}
