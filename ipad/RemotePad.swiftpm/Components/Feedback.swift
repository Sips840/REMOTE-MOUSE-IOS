import SwiftUI

// MARK: - Status pill

struct StatusDot: View {
    @Environment(\.pal) private var p
    let color: Color
    var pulse = false
    @State private var anim = false

    var body: some View {
        ZStack {
            if pulse {
                Circle()
                    .stroke(color, lineWidth: 2)
                    .scaleEffect(anim ? 2.4 : 1)
                    .opacity(anim ? 0 : 0.8)
            }
            Circle().fill(color).shadow(color: color.opacity(0.9), radius: 4)
        }
        .frame(width: 9, height: 9)
        .onAppear { startPulse() }
        .onChange(of: pulse) { _, _ in startPulse() }
    }

    private func startPulse() {
        anim = false
        guard pulse else { return }
        withAnimation(.easeOut(duration: 1.3).repeatForever(autoreverses: false)) { anim = true }
    }
}

struct StatusPill: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: conn.isConnected ? "laptopcomputer" : "laptopcomputer.slash")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(conn.isConnected ? p.on : p.dim)
                    .shadow(color: conn.isConnected && p.dark ? p.glow.opacity(0.8) : .clear, radius: 5)
                    .contentTransition(.symbolEffect(.replace))
                Text(title)
                    .font(.system(.subheadline, design: .rounded).weight(.semibold))
                    .foregroundStyle(p.text)
                    .lineLimit(1)
                    .contentTransition(.opacity)
                StatusDot(color: dotColor, pulse: pulsing)
                Image(systemName: "chevron.right")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(p.dim)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .raised(Capsule(), depth: 0.7)
        }
        .buttonStyle(.plain)
        .animation(.spring(response: 0.4, dampingFraction: 0.8), value: conn.phase)
        .accessibilityLabel("Connection: \(title)")
    }

    private var title: String {
        switch conn.phase {
        case .idle: return conn.target == nil ? "Connect a laptop" : "Not connected"
        case .connecting: return "Connecting to \(conn.displayName)"
        case .pairing: return "Pair with \(conn.displayName)"
        case .connected: return conn.displayName
        case .reconnecting(let n): return n == 0 ? "Reconnecting" : "Reconnecting (\(n))"
        case .offline: return "Offline"
        }
    }

    private var dotColor: Color {
        switch conn.phase {
        case .connected: return p.good
        case .offline: return p.bad
        case .idle: return p.dim
        default: return p.accent
        }
    }

    private var pulsing: Bool {
        switch conn.phase {
        case .connecting, .pairing, .reconnecting: return true
        default: return false
        }
    }
}

// Shown under the top bar while a connection is failing: the reason plus what to do about it.
struct ConnectionBanner: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    let editIP: () -> Void

    var body: some View {
        if let err = conn.lastError, showing {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "wifi.exclamationmark")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(p.bad)
                    .symbolEffect(.pulse)
                VStack(alignment: .leading, spacing: 8) {
                    Text(err).font(.footnote).foregroundStyle(p.text).fixedSize(horizontal: false, vertical: true)
                    HStack(spacing: 10) {
                        Button("Retry now") { conn.retryNow() }
                            .buttonStyle(.neuCapsule(depth: 0.6))
                            .font(.label)
                            .padding(.horizontal, 2)
                        Button("Edit IP", action: editIP)
                            .buttonStyle(.neuCapsule(depth: 0.6))
                            .font(.label)
                        Spacer()
                        Button {
                            conn.disconnect()
                        } label: {
                            Image(systemName: "xmark").font(.caption.weight(.bold))
                        }
                        .foregroundStyle(p.dim)
                        .accessibilityLabel("Stop trying")
                    }
                    .controlSize(.small)
                }
            }
            .padding(14)
            .raised(18, depth: 0.8)
            .padding(.horizontal, 16)
            .transition(.move(edge: .top).combined(with: .opacity))
        }
    }

    private var showing: Bool {
        switch conn.phase {
        case .reconnecting, .offline: return true
        default: return false
        }
    }
}

// MARK: - Toasts

struct ToastView: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var toasts: Toasts

    var body: some View {
        ZStack {
            if let t = toasts.current {
                HStack(spacing: 10) {
                    Image(systemName: t.kind.icon)
                        .foregroundStyle(color(t.kind))
                        .shadow(color: p.dark ? color(t.kind).opacity(0.8) : .clear, radius: 5)
                    Text(t.text)
                        .font(.system(.subheadline, design: .rounded).weight(.medium))
                        .foregroundStyle(p.text)
                        .lineLimit(3)
                        .fixedSize(horizontal: false, vertical: true)
                    if t.undo != nil {
                        Button("Undo") { toasts.runUndo() }
                            .font(.label)
                            .foregroundStyle(p.on)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            .raised(Capsule(), glow: true, depth: 0.5)
                            .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .raised(Capsule(), depth: 0.9)
                .padding(.horizontal, 20)
                .id(t.id)
                .transition(.move(edge: .top).combined(with: .opacity).combined(with: .scale(scale: 0.9)))
                .onTapGesture { toasts.dismiss() }
                .gesture(DragGesture(minimumDistance: 10).onEnded { g in
                    if g.translation.height < -10 { toasts.dismiss() }
                })
            }
        }
        .animation(.spring(response: 0.42, dampingFraction: 0.78), value: toasts.current?.id)
    }

    private func color(_ k: Toasts.Kind) -> Color {
        switch k {
        case .info: return p.on
        case .success: return p.good
        case .warn: return p.accent
        case .error: return p.bad
        }
    }
}

// MARK: - Loading

struct Spinner: View {
    @Environment(\.pal) private var p
    var size: CGFloat = 34
    @State private var spin = false

    var body: some View {
        ZStack {
            Circle().stroke(p.well, lineWidth: 3.5)
            Circle()
                .trim(from: 0, to: 0.68)
                .stroke(AngularGradient(colors: [p.on.opacity(0), p.on], center: .center),
                        style: StrokeStyle(lineWidth: 3.5, lineCap: .round))
                .rotationEffect(.degrees(spin ? 360 : 0))
                .shadow(color: p.dark ? p.glow.opacity(0.7) : .clear, radius: 4)
        }
        .frame(width: size, height: size)
        .onAppear {
            withAnimation(.linear(duration: 0.9).repeatForever(autoreverses: false)) { spin = true }
        }
    }
}

struct LoadingOverlay: View {
    @Environment(\.pal) private var p
    let text: String

    var body: some View {
        VStack(spacing: 14) {
            Spinner()
            Text(text).font(.label).foregroundStyle(p.text).multilineTextAlignment(.center)
        }
        .padding(.horizontal, 28)
        .padding(.vertical, 22)
        .raised(24)
        .transition(.scale(scale: 0.9).combined(with: .opacity))
    }
}

struct Shimmer: ViewModifier {
    @Environment(\.pal) private var p
    @State private var x: CGFloat = -1

    func body(content: Content) -> some View {
        content
            .overlay {
                GeometryReader { g in
                    LinearGradient(colors: [.clear, p.light.opacity(p.dark ? 1.5 : 0.9), .clear], startPoint: .leading, endPoint: .trailing)
                        .frame(width: g.size.width * 0.6)
                        .offset(x: x * g.size.width * 1.6)
                }
                .mask(content)
                .allowsHitTesting(false)
            }
            .onAppear {
                withAnimation(.linear(duration: 1.4).repeatForever(autoreverses: false)) { x = 1 }
            }
    }
}

extension View {
    func shimmer() -> some View { modifier(Shimmer()) }
}

struct EmptyState: View {
    @Environment(\.pal) private var p
    let icon: String
    let title: String
    let message: String
    var action: String?
    var run: () -> Void = {}
    @State private var bob = false

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: icon)
                .font(.system(size: 40, weight: .light))
                .foregroundStyle(p.on)
                .shadow(color: p.dark ? p.glow.opacity(0.6) : .clear, radius: 8)
                .frame(width: 92, height: 92)
                .raised(Circle(), depth: 1.1)
                .offset(y: bob ? -4 : 4)
            Text(title).font(.system(.title3, design: .rounded).weight(.semibold)).foregroundStyle(p.text)
            Text(message).font(.subheadline).foregroundStyle(p.dim).multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            if let action {
                Button(action, action: run)
                    .font(.label)
                    .padding(.horizontal, 20)
                    .padding(.vertical, 12)
                    .buttonStyle(.neuCapsule(active: true))
                    .padding(.top, 6)
            }
        }
        .padding(30)
        .frame(maxWidth: 420)
        .onAppear {
            withAnimation(.easeInOut(duration: 2.2).repeatForever(autoreverses: true)) { bob = true }
        }
    }
}

// MARK: - Gauges

struct RingGauge: View {
    @Environment(\.pal) private var p
    var value: Double
    let text: String
    let label: String
    var tint: Color?
    var size: CGFloat = 140

    var body: some View {
        let v = min(1, max(0, value))
        let color = tint ?? p.accent
        ZStack {
            Color.clear.raised(Circle(), depth: 1.1)
            Circle()
                .inset(by: size * 0.11)
                .trim(from: 0, to: 0.75)
                .stroke(p.well, style: StrokeStyle(lineWidth: size * 0.07, lineCap: .round))
                .rotationEffect(.degrees(135))
            Circle()
                .inset(by: size * 0.11)
                .trim(from: 0, to: 0.75 * v)
                .stroke(LinearGradient(colors: [color.opacity(0.7), color], startPoint: .leading, endPoint: .trailing),
                        style: StrokeStyle(lineWidth: size * 0.05, lineCap: .round))
                .rotationEffect(.degrees(135))
                .shadow(color: p.dark ? color.opacity(0.8) : .clear, radius: 6)
            ForEach(0..<16, id: \.self) { i in
                let f = Double(i) / 15
                Capsule()
                    .fill(f <= v ? color.opacity(0.9) : p.dim.opacity(0.35))
                    .frame(width: 1.5, height: size * 0.035)
                    .offset(y: -size * 0.46)
                    .rotationEffect(.degrees(-135 + 270 * f))
            }
            VStack(spacing: 0) {
                Text(text)
                    .font(.big(size * 0.2))
                    .monospacedDigit()
                    .foregroundStyle(p.text)
                    .contentTransition(.numericText())
                    .minimumScaleFactor(0.6)
                    .lineLimit(1)
                Caption(label)
            }
            .padding(.horizontal, size * 0.2)
        }
        .frame(width: size, height: size)
        .animation(.spring(response: 0.6, dampingFraction: 0.85), value: v)
    }
}

struct Sparkline: View {
    var values: [Double]
    var maxValue: Double?
    var color: Color

    var body: some View {
        GeometryReader { g in
            let mx = maxValue ?? max(values.max() ?? 1, 0.0001)
            let pts = values.enumerated().map { i, v in
                CGPoint(x: g.size.width * CGFloat(i) / CGFloat(max(values.count - 1, 1)),
                        y: g.size.height * (1 - CGFloat(min(v / mx, 1))))
            }
            ZStack {
                Path { path in
                    guard let first = pts.first else { return }
                    path.move(to: CGPoint(x: first.x, y: g.size.height))
                    for pt in pts { path.addLine(to: pt) }
                    path.addLine(to: CGPoint(x: pts.last?.x ?? 0, y: g.size.height))
                    path.closeSubpath()
                }
                .fill(LinearGradient(colors: [color.opacity(0.35), color.opacity(0)], startPoint: .top, endPoint: .bottom))
                Path { path in
                    guard let first = pts.first else { return }
                    path.move(to: first)
                    for pt in pts.dropFirst() { path.addLine(to: pt) }
                }
                .stroke(color, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
            }
        }
        .animation(.easeOut(duration: 0.4), value: values.count)
    }
}

// MARK: - Background

// Slow drifting colour blobs behind everything (the Remote Mouse aurora, calmer).
struct AuroraBackground: View {
    @Environment(\.pal) private var p
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var animated = true
    @State private var drift = false

    var body: some View {
        ZStack {
            p.bg
            GeometryReader { g in
                let w = g.size.width, h = g.size.height
                ZStack {
                    Circle()
                        .fill(Color(hex: 0x2E8C86).opacity(p.dark ? 0.55 : 0.18))
                        .frame(width: w * 0.9)
                        .offset(x: drift ? -w * 0.25 : -w * 0.05, y: drift ? -h * 0.18 : -h * 0.05)
                    Circle()
                        .fill(Color(hex: 0x5B3A9E).opacity(p.dark ? 0.5 : 0.14))
                        .frame(width: w * 0.8)
                        .offset(x: drift ? w * 0.05 : -w * 0.2, y: drift ? h * 0.2 : h * 0.05)
                    Circle()
                        .fill(Color(hex: 0xB86B1F).opacity(p.dark ? 0.35 : 0.12))
                        .frame(width: w * 0.6)
                        .offset(x: drift ? -w * 0.35 : -w * 0.15, y: drift ? -h * 0.35 : -h * 0.28)
                }
                .frame(width: w, height: h)
                .blur(radius: 70)
                .drawingGroup()
            }
            .opacity(p.dark ? 0.9 : 1)
        }
        .ignoresSafeArea()
        .onAppear { animate() }
        .onChange(of: animated) { _, _ in animate() }
    }

    private func animate() {
        guard animated, !reduceMotion else { return }
        withAnimation(.easeInOut(duration: 14).repeatForever(autoreverses: true)) { drift.toggle() }
    }
}

struct SectionTitle: View {
    @Environment(\.pal) private var p
    let title: String
    var trailing: String?

    var body: some View {
        HStack {
            Caption(title)
            Spacer()
            if let trailing {
                Text(trailing).font(.caption).foregroundStyle(p.dim)
            }
        }
        .padding(.horizontal, 4)
    }
}
