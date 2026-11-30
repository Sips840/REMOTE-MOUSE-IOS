import SwiftUI

// Per app volume, one MX style channel strip per audio session. Master first.
struct MixerScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection

    private var apps: Int { conn.mix.filter { $0.id != "master" }.count }

    var body: some View {
        GeometryReader { g in
            let fader = min(max(g.size.height - 330, 150), 380)
            VStack(spacing: 10) {
                header
                ZStack {
                    if !conn.isConnected {
                        EmptyState(icon: "slider.vertical.3", title: "Not connected",
                                   message: "Connect to a laptop to set the volume of each app.")
                    } else if conn.mix.isEmpty && conn.mixLoading {
                        LoadingOverlay(text: "Reading audio sessions...")
                    } else if conn.mix.isEmpty {
                        EmptyState(icon: "speaker.slash", title: "Nothing to mix",
                                   message: "Apps show up here while they have sound open on the laptop.",
                                   action: "Refresh") { conn.loadMix() }
                    } else {
                        ScrollView(.horizontal) {
                            HStack(alignment: .top, spacing: 16) {
                                ForEach(conn.mix) { m in
                                    ChannelStrip(item: m, faderHeight: fader)
                                        .transition(.scale(scale: 0.85).combined(with: .opacity))
                                    if m.id == "master" && conn.mix.count > 1 {
                                        Capsule()
                                            .fill(p.line)
                                            .frame(width: 2)
                                            .padding(.vertical, 30)
                                    }
                                }
                            }
                            .padding(.horizontal, 16)
                            .padding(.vertical, 14)
                            .frame(minWidth: g.size.width)
                        }
                        .scrollIndicators(.hidden)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .animation(.spring(response: 0.45, dampingFraction: 0.82), value: conn.mix.map(\.id))
        .animation(.easeInOut(duration: 0.3), value: conn.mixLoading)
        .onAppear {
            conn.subscribe("mix", true)
            conn.loadMix()
        }
        .onDisappear { conn.subscribe("mix", false) }
        .onChange(of: conn.phase) { _, ph in
            if ph == .connected { conn.loadMix() }
        }
    }

    private var header: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Caption("Mixer")
                Text(conn.mix.isEmpty ? "No audio sessions" : "\(apps) app\(apps == 1 ? "" : "s") playing sound")
                    .font(.system(.subheadline, design: .rounded).weight(.medium))
                    .foregroundStyle(p.text)
                    .contentTransition(.numericText())
            }
            Spacer()
            Button {
                conn.loadMix()
                Haptics.tap()
            } label: {
                ZStack {
                    if conn.mixLoading {
                        Spinner(size: 18)
                    } else {
                        Image(systemName: "arrow.clockwise").font(.system(size: 14, weight: .bold))
                    }
                }
                .frame(width: 42, height: 42)
            }
            .buttonStyle(.neuCircle(depth: 0.6))
            .disabled(!conn.isConnected)
            .accessibilityLabel("Refresh")
        }
        .padding(.horizontal, 20)
    }
}

struct ChannelStrip: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    let item: MixItem
    let faderHeight: CGFloat

    private var master: Bool { item.id == "master" }

    var body: some View {
        VStack(spacing: 12) {
            icon
            VStack(spacing: 3) {
                Text(master ? "Master" : item.name)
                    .font(.system(.subheadline, design: .rounded).weight(.semibold))
                    .foregroundStyle(master ? p.on : p.text)
                    .lineLimit(1)
                Text(master ? item.name : (item.app ?? " "))
                    .font(.caption2)
                    .foregroundStyle(p.dim)
                    .lineLimit(1)
            }
            .frame(width: 108)

            HStack(alignment: .top, spacing: 8) {
                Fader(value: Binding(get: { item.vol }, set: { conn.mixSet(item.id, $0) }), height: faderHeight)
                    .opacity(item.muted ? 0.5 : 1)
                    .saturation(item.muted ? 0 : 1)
                PeakMeter(level: item.muted ? 0 : item.peak, height: faderHeight - 8)
            }

            Text("\(Int((item.vol * 100).rounded()))%")
                .font(.big(26))
                .monospacedDigit()
                .foregroundStyle(item.muted ? p.dim : p.text)
                .contentTransition(.numericText())
                .animation(.snappy, value: Int(item.vol * 100))

            GlowToggle(isOn: Binding(get: { !item.muted }, set: { _ in }), onChange: { _ in
                conn.mixMute(item.id, !item.muted)
            })
            Caption(item.muted ? "Muted" : "Sound")
        }
        .padding(.vertical, 18)
        .padding(.horizontal, 14)
        .background {
            if master {
                RoundedRectangle(cornerRadius: 26, style: .continuous)
                    .fill(p.accent.opacity(p.dark ? 0.10 : 0.08))
            }
        }
        .raised(26, glow: master && !item.muted)
        .animation(.easeInOut(duration: 0.25), value: item.muted)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(master ? "Master volume" : item.name)
    }

    @ViewBuilder
    private var icon: some View {
        if master {
            Image(systemName: item.muted ? "speaker.slash.fill" : "hifispeaker.fill")
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(item.muted ? p.dim : p.on)
                .shadow(color: p.dark && !item.muted ? p.glow.opacity(0.8) : .clear, radius: 6)
                .contentTransition(.symbolEffect(.replace))
                .frame(width: 46, height: 46)
                .raised(Circle(), depth: 0.7)
        } else if let img = item.icon {
            Image(uiImage: img)
                .resizable()
                .interpolation(.high)
                .scaledToFit()
                .frame(width: 30, height: 30)
                .frame(width: 46, height: 46)
                .raised(13, depth: 0.6)
        } else {
            Glyph(name: item.name, size: 46)
        }
    }
}

// Segmented LED bar with a short peak hold. Drawn in one Canvas because it redraws 10 times a second.
struct PeakMeter: View {
    @Environment(\.pal) private var p
    let level: Double
    var height: CGFloat = 200
    var segments = 22

    @State private var hold = 0.0
    @State private var holdAt = Date.distantPast

    var body: some View {
        let lit = Int((min(1, max(0, level)) * Double(segments)).rounded())
        let holdSeg = hold > 0.03 ? min(segments - 1, Int(hold * Double(segments))) : -1
        Canvas { ctx, size in
            let gap: CGFloat = 2
            let h = (size.height - gap * CGFloat(segments - 1)) / CGFloat(segments)
            for i in 0..<segments {
                let y = size.height - CGFloat(i + 1) * h - CGFloat(i) * gap
                let path = Path(roundedRect: CGRect(x: 0, y: y, width: size.width, height: h), cornerRadius: 1.5)
                if i < lit || i == holdSeg {
                    let c = color(i)
                    var g = ctx
                    if p.dark { g.addFilter(.shadow(color: c.opacity(0.9), radius: 3)) }
                    g.fill(path, with: .color(c))
                } else {
                    ctx.fill(path, with: .color(p.dim.opacity(p.dark ? 0.18 : 0.25)))
                }
            }
        }
        .frame(width: 9, height: max(40, height))
        .padding(4)
        .well(7, depth: 0.6)
        .onChange(of: level) { _, v in
            let now = Date()
            if v >= hold {
                hold = v
                holdAt = now
            } else if v < 0.01 {
                hold = 0
            } else if now.timeIntervalSince(holdAt) > 0.8 {
                hold = max(v, hold - 0.05)
            }
        }
        .accessibilityHidden(true)
    }

    private func color(_ i: Int) -> Color {
        let f = Double(i + 1) / Double(segments)
        if f > 0.88 { return p.bad }
        if f > 0.7 { return Color(hex: 0xF0683A) }
        return p.accent
    }
}
