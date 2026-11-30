import SwiftUI

struct MediaScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @State private var vol = 0.5
    @State private var bright = 0.7
    @State private var editingVol = false
    @State private var editingBright = false
    @State private var lastEdit = Date.distantPast
    @State private var showDetails = false

    private var muted: Bool { conn.media?.muted ?? false }
    private var playing: Bool { conn.media?.playing ?? false }

    var body: some View {
        GeometryReader { g in
            let wide = g.size.width > 700
            let knob = min(wide ? 300 : g.size.width - 130, 300)
            ScrollView {
                VStack(spacing: 18) {
                    nowPlaying
                    if wide {
                        HStack(alignment: .top, spacing: 18) {
                            controls(knob: knob)
                            deviceCard.frame(maxWidth: 380)
                        }
                    } else {
                        controls(knob: knob)
                        deviceCard
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 24)
                .frame(maxWidth: 1000)
                .frame(maxWidth: .infinity)
            }
            .scrollIndicators(.hidden)
            .refreshable { conn.refreshInfo() }
        }
        .onAppear {
            conn.subscribe("media", true)
            conn.refreshInfo()
            syncFromLaptop()
        }
        .onDisappear { conn.subscribe("media", false) }
        .onChange(of: conn.media) { _, _ in syncFromLaptop() }
        .onChange(of: conn.info?.brightness) { _, _ in syncFromLaptop() }
    }

    private func syncFromLaptop() {
        guard Date().timeIntervalSince(lastEdit) > 0.8 else { return }
        if !editingVol, let v = conn.media?.volume { vol = v }
        if !editingBright, let b = conn.info?.brightness { bright = b / 100 }
    }

    // MARK: now playing

    private var nowPlaying: some View {
        HStack(spacing: 14) {
            Equalizer(playing: playing && !muted)
                .frame(width: 54, height: 54)
                .raised(16, depth: 0.8)
            VStack(alignment: .leading, spacing: 4) {
                Text(conn.media?.title ?? (conn.isConnected ? "Nothing playing" : "Not connected"))
                    .font(.system(.headline, design: .rounded))
                    .foregroundStyle(p.text)
                    .lineLimit(1)
                Text([conn.media?.artist, conn.media?.app].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ").ifEmpty("Play something on the laptop"))
                    .font(.subheadline)
                    .foregroundStyle(p.dim)
                    .lineLimit(1)
            }
            .animation(.easeInOut, value: conn.media?.title)
            Spacer(minLength: 0)
            Image(systemName: muted ? "speaker.slash.fill" : "speaker.wave.2.fill")
                .foregroundStyle(muted ? p.bad : p.on)
                .contentTransition(.symbolEffect(.replace))
        }
        .card()
    }

    // MARK: knob, brightness, transport

    private func controls(knob: CGFloat) -> some View {
        VStack(spacing: 18) {
            HStack(alignment: .center, spacing: 18) {
                VStack(spacing: 14) {
                    Knob(value: Binding(get: { vol }, set: { v in
                        vol = v
                        lastEdit = Date()
                        conn.setVolume(v)
                    }), ticks: 24, size: knob, onEditing: { e in
                        editingVol = e
                        if !e { conn.setVolume(vol) }
                    })
                    .opacity(muted ? 0.55 : 1)
                    .saturation(muted ? 0 : 1)

                    HStack {
                        stepButton("minus") { nudge(-0.05) }
                        Spacer()
                        VStack(spacing: 0) {
                            Text("\(Int((vol * 100).rounded()))")
                                .font(.big(40))
                                .monospacedDigit()
                                .foregroundStyle(p.text)
                                .contentTransition(.numericText())
                                .animation(.snappy, value: Int(vol * 100))
                            Caption(muted ? "Muted" : "Volume")
                        }
                        Spacer()
                        stepButton("plus") { nudge(0.05) }
                    }
                    .frame(width: knob)
                }
                VStack(spacing: 10) {
                    Image(systemName: "sun.max")
                        .foregroundStyle(conn.info?.brightness == nil ? p.dim : p.accent)
                    DotSlider(value: $bright, dots: 22, height: knob * 0.95, onEditing: { e in
                        editingBright = e
                        if !e {
                            lastEdit = Date()
                            conn.setBrightness(Int((bright * 100).rounded()))
                        }
                    })
                    .disabled(conn.info?.brightness == nil)
                    .opacity(conn.info?.brightness == nil ? 0.4 : 1)
                    Caption(conn.info?.brightness == nil ? "n/a" : "Screen")
                }
            }

            HStack {
                Text("Sound").font(.system(.body, design: .rounded).weight(.medium)).foregroundStyle(p.text)
                Spacer()
                GlowToggle(isOn: Binding(get: { !muted }, set: { _ in }), onChange: { _ in conn.setMute(!muted) })
            }
            .card(18, padding: 14)

            transport
        }
    }

    private func stepButton(_ icon: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Image(systemName: icon).font(.system(size: 16, weight: .bold)).frame(width: 46, height: 46)
        }
        .buttonStyle(.neuCircle(depth: 0.8))
    }

    private func nudge(_ d: Double) {
        vol = min(1, max(0, vol + d))
        lastEdit = Date()
        conn.setVolume(vol)
    }

    private var transport: some View {
        HStack(spacing: 0) {
            seg("backward.end.fill", "prev")
            seg(playing ? "pause.fill" : "play.fill", "play_pause", active: playing)
            seg("forward.end.fill", "next")
            seg("stop.fill", "stop")
            seg(muted ? "speaker.slash.fill" : "speaker.fill", "mute", active: muted)
        }
        .padding(6)
        .well(18)
    }

    private func seg(_ icon: String, _ action: String, active: Bool = false) -> some View {
        Button {
            conn.mediaKey(action)
        } label: {
            Image(systemName: icon)
                .font(.system(size: 17, weight: .semibold))
                .frame(maxWidth: .infinity)
                .frame(height: 52)
                .contentTransition(.symbolEffect(.replace))
        }
        .buttonStyle(.neu(12, active: active, depth: 0.7))
        .padding(3)
        .accessibilityLabel(action.replacingOccurrences(of: "_", with: " "))
    }

    // MARK: device details

    private var deviceCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Caption("Connected to")
                Spacer()
                Button { conn.refreshInfo(); Haptics.tap() } label: {
                    Image(systemName: "arrow.clockwise").font(.system(size: 13, weight: .bold)).frame(width: 32, height: 32)
                }
                .buttonStyle(.neuCircle(depth: 0.5))
                .accessibilityLabel("Refresh")
            }
            if let i = conn.info {
                infoRow("laptopcomputer", i.host, [i.os, i.user.map { "signed in as \($0)" }].compactMap { $0 }.joined(separator: " · "))
                infoRow("hifispeaker", conn.media?.device ?? i.audio?.device ?? "No audio device", "Audio output")
                if let outs = i.audio?.outputs, outs.count > 1 {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(outs, id: \.self) { o in
                            HStack(spacing: 8) {
                                Circle().fill(o == (conn.media?.device ?? i.audio?.device) ? p.good : p.dim.opacity(0.5)).frame(width: 6, height: 6)
                                Text(o).font(.caption).foregroundStyle(p.dim).lineLimit(1)
                            }
                        }
                    }
                    .padding(.leading, 40)
                }
                ForEach(Array((i.monitors ?? []).enumerated()), id: \.offset) { n, m in
                    infoRow("display", m.name ?? "Display \(n + 1)",
                            "\(m.w) × \(m.h)" + (m.hz.map { " @ \($0) Hz" } ?? "") + ((m.primary ?? false) ? " · primary" : ""))
                }
                if showDetails {
                    if let cpu = i.cpu { infoRow("cpu", cpu, i.cores.map { "\($0) logical cores" } ?? "Processor") }
                    if let ram = i.ram { infoRow("memorychip", Fmt.bytes(ram), "Installed memory") }
                }
                Button(showDetails ? "Less" : "More details") {
                    withAnimation(.spring(response: 0.4, dampingFraction: 0.85)) { showDetails.toggle() }
                }
                .font(.label)
                .foregroundStyle(p.on)
            } else if conn.isConnected {
                HStack(spacing: 12) { Spinner(size: 22); Text("Reading laptop info...").font(.subheadline).foregroundStyle(p.dim) }
            } else {
                Text("Connect to see the laptop, its audio output and monitors.").font(.subheadline).foregroundStyle(p.dim)
            }
        }
        .card()
    }

    private func infoRow(_ icon: String, _ title: String, _ sub: String) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(p.on)
                .frame(width: 36, height: 36)
                .raised(Circle(), depth: 0.5)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.text).lineLimit(1)
                if !sub.isEmpty { Text(sub).font(.caption).foregroundStyle(p.dim).lineLimit(2) }
            }
        }
    }
}

struct Equalizer: View {
    @Environment(\.pal) private var p
    let playing: Bool

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: !playing)) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            HStack(alignment: .bottom, spacing: 3) {
                ForEach(0..<5, id: \.self) { i in
                    let h = playing ? 0.25 + 0.75 * abs(sin(t * (2.2 + Double(i) * 0.7) + Double(i))) : 0.18
                    Capsule()
                        .fill(p.on)
                        .frame(width: 4, height: 26 * h)
                        .shadow(color: p.dark ? p.glow.opacity(0.7) : .clear, radius: 3)
                }
            }
            .frame(height: 26, alignment: .bottom)
        }
    }
}

extension String {
    func ifEmpty(_ fallback: String) -> String { isEmpty ? fallback : self }
}
