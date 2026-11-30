import SwiftUI

struct StatusScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @State private var share: ShareItem?

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                header
                if let s = conn.stats {
                    gauges(s)
                    trends
                    details(s)
                } else if conn.isConnected {
                    waiting
                } else {
                    EmptyState(icon: "cpu", title: "No live stats",
                               message: "Connect to a laptop to see CPU, memory, temperature and more.")
                }
                alertsCard
            }
            .animation(.spring(response: 0.4, dampingFraction: 0.85), value: conn.alerts.count)
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
            .frame(maxWidth: 1000)
            .frame(maxWidth: .infinity)
        }
        .scrollIndicators(.hidden)
        .onAppear { conn.subscribe("stats", true) }
        .onDisappear { conn.subscribe("stats", false) }
        .sheet(item: $share) { ShareSheet(url: $0.url) }
    }

    private var header: some View {
        HStack(spacing: 12) {
            Caption(conn.isConnected ? conn.displayName : "Status")
            Spacer()
            Button { conn.screenshot() } label: {
                HStack(spacing: 8) {
                    if conn.shooting {
                        Spinner(size: 16)
                    } else {
                        Image(systemName: "camera.viewfinder")
                    }
                    Text("Screenshot")
                }
                .font(.label)
                .padding(.horizontal, 16)
                .frame(height: 40)
            }
            .buttonStyle(.neuCapsule(depth: 0.6))
            .disabled(conn.shooting)
            .accessibilityLabel("Take a laptop screenshot")
        }
        .padding(.horizontal, 4)
    }

    private var alertsCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Caption("Recent alerts")
                Spacer()
                if !conn.alerts.isEmpty {
                    Button("Clear") {
                        let old = conn.alerts
                        withAnimation { conn.alerts = [] }
                        conn.toasts.show("Alerts cleared", .info) { conn.alerts = old }
                    }
                    .font(.label)
                    .foregroundStyle(p.on)
                }
            }
            if conn.alerts.isEmpty {
                Text("Low battery, overheating and finished downloads on the laptop show up here while RemotePad is connected.")
                    .font(.footnote)
                    .foregroundStyle(p.dim)
            } else {
                ForEach(conn.alerts) { a in
                    HStack(alignment: .top, spacing: 12) {
                        Image(systemName: a.icon)
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(a.kind == "download" ? p.good : (a.kind == "hot" ? p.bad : p.accent))
                            .frame(width: 32, height: 32)
                            .raised(Circle(), depth: 0.5)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(a.msg)
                                .font(.system(.subheadline, design: .rounded))
                                .foregroundStyle(p.text)
                                .fixedSize(horizontal: false, vertical: true)
                            Text("\(Fmt.time(a.date)) · \(Fmt.ago(a.date))")
                                .font(.caption2)
                                .foregroundStyle(p.dim)
                        }
                        Spacer(minLength: 0)
                    }
                    .transition(.opacity.combined(with: .move(edge: .top)))
                }
            }
        }
        .card()
    }

    private var waiting: some View {
        VStack(spacing: 16) {
            HStack(spacing: 16) {
                ForEach(0..<3, id: \.self) { _ in
                    Circle().fill(p.lo).frame(width: 100, height: 100).raised(Circle()).shimmer()
                }
            }
            HStack(spacing: 10) { Spinner(size: 20); Text("Waiting for the first reading...").font(.subheadline).foregroundStyle(p.dim) }
        }
        .padding(.top, 30)
    }

    private func gauges(_ s: Stats) -> some View {
        let temp = s.temp
        return LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 16)], spacing: 16) {
            RingGauge(value: s.cpu / 100, text: "\(Int(s.cpu.rounded()))%", label: "CPU",
                      tint: s.cpu > 85 ? p.bad : p.accent, size: 150)
            RingGauge(value: s.ramFrac, text: "\(Int((s.ramFrac * 100).rounded()))%", label: "RAM",
                      tint: s.ramFrac > 0.9 ? p.bad : p.accent, size: 150)
            RingGauge(value: (temp ?? 0) / 100, text: temp.map { "\(Int($0.rounded()))°" } ?? "n/a", label: "Temp",
                      tint: (temp ?? 0) > 85 ? p.bad : ((temp ?? 0) > 70 ? p.accent : p.good), size: 150)
            if let b = s.battery {
                BatteryTile(battery: b).frame(width: 150, height: 150)
            }
        }
    }

    private var trends: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Caption("Last \(conn.history.count * 3 / 2)s")
                Spacer()
                Menu {
                    Button("CSV") { export(csv: true) }
                    Button("PDF report") { export(csv: false) }
                } label: {
                    Label("Export", systemImage: "square.and.arrow.up").font(.label)
                }
                .foregroundStyle(p.on)
                .disabled(conn.history.isEmpty)
            }
            trend("CPU", conn.history.map(\.cpu), 100, "%")
            trend("RAM", conn.history.map { $0.ram * 100 }, 100, "%")
            if conn.history.contains(where: { $0.temp != nil }) {
                trend("Temp", conn.history.map { $0.temp ?? 0 }, 110, "°")
            }
            HStack(spacing: 14) {
                netTile("arrow.down", "Down", conn.history.map(\.down), conn.stats?.down ?? 0)
                netTile("arrow.up", "Up", conn.history.map(\.up), conn.stats?.up ?? 0)
            }
        }
        .card()
    }

    private func trend(_ name: String, _ vals: [Double], _ mx: Double, _ unit: String) -> some View {
        HStack(spacing: 12) {
            Text(name).font(.label).foregroundStyle(p.dim).frame(width: 42, alignment: .leading)
            Sparkline(values: vals, maxValue: mx, color: p.on).frame(height: 34)
            Text("\(Int((vals.last ?? 0).rounded()))\(unit)").font(.label).monospacedDigit().foregroundStyle(p.text).frame(width: 44, alignment: .trailing)
        }
    }

    private func netTile(_ icon: String, _ name: String, _ vals: [Double], _ now: Double) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(name, systemImage: icon).font(.label).foregroundStyle(p.dim)
            Text(Fmt.rate(now)).font(.system(.headline, design: .rounded)).monospacedDigit().foregroundStyle(p.text)
            Sparkline(values: vals, maxValue: nil, color: p.accent).frame(height: 28)
        }
        .padding(12)
        .well(16)
    }

    private func details(_ s: Stats) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                stat("Uptime", s.uptime.map(Fmt.uptime) ?? "n/a")
                stat("Processes", s.procs.map { "\($0)" } ?? "n/a")
                stat("Memory", "\(Fmt.bytes(s.ramUsed)) / \(Fmt.bytes(s.ramTotal))")
            }
            if let disks = s.disks, !disks.isEmpty {
                Caption("Disks")
                ForEach(disks, id: \.self) { d in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(d.name).font(.label).foregroundStyle(p.text)
                            Spacer()
                            Text("\(Fmt.bytes(d.total - d.used)) free of \(Fmt.bytes(d.total))").font(.caption).foregroundStyle(p.dim)
                        }
                        Bar(value: d.total > 0 ? d.used / d.total : 0)
                    }
                }
            }
            if let top = s.top, !top.isEmpty {
                Caption("Top memory")
                let mx = top.map(\.mem).max() ?? 1
                ForEach(top, id: \.self) { pr in
                    HStack(spacing: 10) {
                        Text(pr.name).font(.subheadline).foregroundStyle(p.text).frame(width: 110, alignment: .leading).lineLimit(1)
                        Bar(value: pr.mem / mx)
                        Text(Fmt.bytes(pr.mem)).font(.caption).monospacedDigit().foregroundStyle(p.dim).frame(width: 70, alignment: .trailing)
                    }
                }
            }
            if s.temp == nil {
                Text("Temperature isn't exposed by this laptop's firmware without admin rights. Running the agent as administrator sometimes helps.")
                    .font(.caption).foregroundStyle(p.dim)
            }
        }
        .card()
    }

    private func stat(_ name: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Caption(name)
            Text(value).font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.text)
                .minimumScaleFactor(0.7).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func export(csv: Bool) {
        let name = "remotepad-stats-\(conn.displayName)-\(Fmt.day())"
        let rows = conn.history.map { h in
            [Fmt.stamp(h.date), String(format: "%.1f", h.cpu), String(format: "%.1f", h.ram * 100),
             h.temp.map { String(format: "%.1f", $0) } ?? "", String(Int(h.down)), String(Int(h.up))]
        }
        let url: URL?
        if csv {
            url = Exporter.write(Exporter.csv([["time", "cpu_pct", "ram_pct", "temp_c", "down_bps", "up_bps"]] + rows), name: name + ".csv")
        } else {
            var blocks: [String] = []
            if let i = conn.info {
                blocks.append("\(i.host)\n\(i.os ?? "")\n\(i.cpu ?? "")")
            }
            if let s = conn.stats {
                blocks.append("CPU \(Int(s.cpu))%   RAM \(Fmt.bytes(s.ramUsed)) of \(Fmt.bytes(s.ramTotal))   Temp \(s.temp.map { "\(Int($0)) C" } ?? "n/a")   Uptime \(s.uptime.map(Fmt.uptime) ?? "n/a")")
            }
            blocks.append(rows.map { $0.joined(separator: "   ") }.joined(separator: "\n"))
            url = Exporter.write(Exporter.pdf(title: "RemotePad stats, \(Fmt.stamp(Date()))", blocks: blocks), name: name + ".pdf")
        }
        if let url { share = ShareItem(url: url) } else { conn.toasts.show("Couldn't create the export file", .error) }
    }
}

struct Bar: View {
    @Environment(\.pal) private var p
    let value: Double

    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Color.clear.well(Capsule(), depth: 0.6)
                Capsule()
                    .fill(LinearGradient(colors: [p.accent.opacity(0.7), value > 0.9 ? p.bad : p.accent], startPoint: .leading, endPoint: .trailing))
                    .frame(width: max(6, g.size.width * CGFloat(min(1, max(0, value)))))
                    .shadow(color: p.dark ? p.accent.opacity(0.6) : .clear, radius: 4)
            }
        }
        .frame(height: 8)
        .animation(.spring(response: 0.6, dampingFraction: 0.85), value: value)
    }
}

struct BatteryTile: View {
    @Environment(\.pal) private var p
    let battery: Battery
    @State private var bolt = false

    var body: some View {
        let f = battery.pct / 100
        VStack(spacing: 10) {
            ZStack(alignment: .leading) {
                RoundedRectangle(cornerRadius: 8).stroke(p.dim, lineWidth: 2).frame(width: 78, height: 38)
                RoundedRectangle(cornerRadius: 5)
                    .fill(f < 0.2 ? p.bad : (battery.charging == true ? p.good : p.accent))
                    .frame(width: max(4, 70 * f), height: 30)
                    .padding(.leading, 4)
                    .shadow(color: p.dark ? p.good.opacity(0.5) : .clear, radius: 5)
                if battery.charging == true {
                    Image(systemName: "bolt.fill").foregroundStyle(.white).frame(width: 78)
                        .scaleEffect(bolt ? 1.15 : 0.9).opacity(bolt ? 1 : 0.6)
                }
            }
            .overlay(alignment: .trailing) {
                RoundedRectangle(cornerRadius: 2).fill(p.dim).frame(width: 4, height: 14).offset(x: 6)
            }
            Text("\(Int(battery.pct))%").font(.big(30)).monospacedDigit().foregroundStyle(p.text)
            Caption(battery.charging == true ? "Plugged in" : battery.mins.map { "\(Int($0)) min left" } ?? "Battery")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .raised(28, depth: 1.1)
        .onAppear {
            withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { bolt = true }
        }
    }
}
