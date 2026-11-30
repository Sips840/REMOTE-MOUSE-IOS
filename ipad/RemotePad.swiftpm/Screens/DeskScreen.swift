import SwiftUI
import UIKit

// Always-on desk display: clock, now playing, laptop vitals, latest alert.
struct DeskScreen: View {
    @Environment(\.pal) private var p
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    @State private var drift = false

    private var tint: Color { conn.art?.tint.map { Color(uiColor: $0) } ?? p.accent }
    private var playing: Bool { conn.media?.playing ?? false }

    var body: some View {
        GeometryReader { g in
            let clock = min(g.size.width * 0.24, g.size.height * 0.26, 190)
            let gauge = min(max(g.size.width / 6, 84), 118)
            ZStack {
                ambient(g.size)
                VStack(spacing: g.size.height > 640 ? 26 : 16) {
                    Spacer(minLength: 0)
                    clockView(clock)
                    nowPlaying.frame(maxWidth: 580)
                    vitals(gauge)
                    alertLine.frame(maxWidth: 580)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 20)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .onAppear {
            conn.subscribe("stats", true)
            conn.subscribe("media", true)
            if conn.info == nil { conn.refreshInfo() }
            UIApplication.shared.isIdleTimerDisabled = true
            guard !reduceMotion else { return }
            withAnimation(.easeInOut(duration: 20).repeatForever(autoreverses: true)) { drift = true }
        }
        .onDisappear {
            conn.subscribe("stats", false)
            conn.subscribe("media", false)
            UIApplication.shared.isIdleTimerDisabled = store.settings.keepScreenOn
        }
    }

    // Two slow blurred blobs, the big one in the album art's colour.
    private func ambient(_ size: CGSize) -> some View {
        ZStack {
            Circle()
                .fill(tint.opacity(p.dark ? 0.3 : 0.2))
                .frame(width: size.width * 0.75)
                .offset(x: drift ? size.width * 0.18 : -size.width * 0.16, y: drift ? -size.height * 0.12 : size.height * 0.06)
                .scaleEffect(drift ? 1.08 : 0.94)
            Circle()
                .fill(p.accent.opacity(p.dark ? 0.14 : 0.1))
                .frame(width: size.width * 0.5)
                .offset(x: drift ? -size.width * 0.22 : size.width * 0.14, y: drift ? size.height * 0.22 : size.height * 0.04)
        }
        .frame(width: size.width, height: size.height)
        .blur(radius: 80)
        .animation(.easeInOut(duration: 1.6), value: conn.art?.id)
        .allowsHitTesting(false)
    }

    private func clockView(_ size: CGFloat) -> some View {
        TimelineView(.periodic(from: Date(), by: 1)) { tl in
            VStack(spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(tl.date.formatted(.dateTime.hour().minute()))
                        .font(.big(size))
                        .monospacedDigit()
                        .foregroundStyle(p.text)
                        .shadow(color: p.dark ? p.glow.opacity(0.35) : .clear, radius: 18)
                        .contentTransition(.numericText())
                        .animation(.snappy, value: tl.date.formatted(.dateTime.hour().minute()))
                    Text(tl.date.formatted(.dateTime.second(.twoDigits)))
                        .font(.big(size * 0.24))
                        .monospacedDigit()
                        .foregroundStyle(p.dim)
                }
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                Text(tl.date.formatted(.dateTime.weekday(.wide).day().month(.wide)))
                    .font(.system(.title3, design: .rounded).weight(.light))
                    .foregroundStyle(p.dim)
            }
        }
        .accessibilityElement(children: .combine)
    }

    // MARK: now playing

    private var nowPlaying: some View {
        HStack(spacing: 16) {
            ZStack {
                if let a = conn.art {
                    Image(uiImage: a.image)
                        .resizable()
                        .scaledToFill()
                        .frame(width: 72, height: 72)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .shadow(color: tint.opacity(p.dark ? 0.6 : 0.35), radius: 14)
                        .id(a.id)
                        .transition(.opacity)
                } else {
                    Equalizer(playing: playing)
                        .frame(width: 72, height: 72)
                        .raised(14, depth: 0.7)
                }
            }
            .frame(width: 72, height: 72)
            .animation(.easeInOut(duration: 0.5), value: conn.art?.id)

            VStack(alignment: .leading, spacing: 4) {
                Text(conn.media?.title ?? (conn.isConnected ? "Nothing playing" : "Not connected"))
                    .font(.system(.headline, design: .rounded))
                    .foregroundStyle(p.text)
                    .lineLimit(1)
                Text([conn.media?.artist, conn.media?.app].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ").ifEmpty(" "))
                    .font(.subheadline)
                    .foregroundStyle(p.dim)
                    .lineLimit(1)
                if let m = conn.media, let dur = m.dur, dur > 0, m.pos != nil {
                    TimelineView(.periodic(from: Date(), by: 1)) { tl in
                        Bar(value: (m.position(at: tl.date) ?? 0) / dur)
                    }
                    .padding(.top, 4)
                }
            }
            .animation(.easeInOut, value: conn.media?.title)
            Spacer(minLength: 0)

            HStack(spacing: 10) {
                transport("backward.fill", "prev", size: 42)
                transport(playing ? "pause.fill" : "play.fill", "play_pause", size: 52, active: playing)
                transport("forward.fill", "next", size: 42)
            }
        }
        .card(26, padding: 16)
    }

    private func transport(_ icon: String, _ action: String, size: CGFloat, active: Bool = false) -> some View {
        Button { conn.mediaKey(action) } label: {
            Image(systemName: icon)
                .font(.system(size: size * 0.34, weight: .semibold))
                .frame(width: size, height: size)
                .contentTransition(.symbolEffect(.replace))
        }
        .buttonStyle(.neuCircle(active: active, depth: 0.7))
        .accessibilityLabel(action.replacingOccurrences(of: "_", with: " "))
    }

    // MARK: vitals

    @ViewBuilder
    private func vitals(_ size: CGFloat) -> some View {
        if let s = conn.stats {
            HStack(spacing: 16) {
                RingGauge(value: s.cpu / 100, text: "\(Int(s.cpu.rounded()))%", label: "CPU",
                          tint: s.cpu > 85 ? p.bad : p.accent, size: size)
                RingGauge(value: s.ramFrac, text: "\(Int((s.ramFrac * 100).rounded()))%", label: "RAM",
                          tint: s.ramFrac > 0.9 ? p.bad : p.accent, size: size)
                if let t = s.temp {
                    RingGauge(value: t / 100, text: "\(Int(t.rounded()))°", label: "Temp",
                              tint: t > 85 ? p.bad : (t > 70 ? p.accent : p.good), size: size)
                }
                if let b = s.battery {
                    RingGauge(value: b.pct / 100, text: "\(Int(b.pct))%", label: b.charging == true ? "Charging" : "Battery",
                              tint: b.pct < 20 && b.charging != true ? p.bad : p.good, size: size)
                }
            }
            .transition(.opacity)
        } else if conn.isConnected {
            HStack(spacing: 16) {
                ForEach(0..<3, id: \.self) { _ in
                    Circle().fill(p.lo).frame(width: size, height: size).raised(Circle()).shimmer()
                }
            }
        } else {
            Text("Connect to a laptop to see its vitals here.")
                .font(.subheadline)
                .foregroundStyle(p.dim)
        }
    }

    // MARK: alerts

    @ViewBuilder
    private var alertLine: some View {
        if let a = conn.alerts.first {
            HStack(spacing: 10) {
                Image(systemName: a.icon)
                    .foregroundStyle(a.kind == "download" ? p.good : p.accent)
                    .shadow(color: p.dark ? p.accent.opacity(0.6) : .clear, radius: 4)
                Text(a.msg)
                    .foregroundStyle(p.text)
                    .lineLimit(1)
                Spacer(minLength: 6)
                Text(Fmt.ago(a.date))
                    .foregroundStyle(p.dim)
            }
            .font(.subheadline)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .raised(Capsule(), depth: 0.6)
            .id(a.id)
            .transition(.move(edge: .bottom).combined(with: .opacity))
        } else {
            Label(conn.isConnected ? "No alerts" : "Alerts show up here", systemImage: "bell")
                .font(.caption)
                .foregroundStyle(p.dim)
        }
    }
}
