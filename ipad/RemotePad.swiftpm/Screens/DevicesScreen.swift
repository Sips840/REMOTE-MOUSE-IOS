import SwiftUI
import UIKit

struct DevicesScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    @EnvironmentObject private var disco: Discovery
    @EnvironmentObject private var toasts: Toasts
    @State private var adding: Laptop?
    @State private var editing: Laptop?

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                current
                nearby
                saved
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .scrollIndicators(.hidden)
        .onAppear { disco.start() }
        .onDisappear { disco.stop() }
        .sheet(item: $adding) { l in editor(l, isNew: true) }
        .sheet(item: $editing) { l in editor(l, isNew: false) }
    }

    private func editor(_ l: Laptop, isNew: Bool) -> some View {
        LaptopEditor(laptop: l, isNew: isNew)
            .environment(\.pal, p)
            .environmentObject(store)
            .environmentObject(conn)
            .environmentObject(toasts)
    }

    // MARK: current

    private var current: some View {
        VStack(alignment: .leading, spacing: 14) {
            Caption("This session")
            HStack(spacing: 14) {
                Image(systemName: "laptopcomputer")
                    .font(.system(size: 26, weight: .light))
                    .foregroundStyle(conn.isConnected ? p.on : p.dim)
                    .frame(width: 60, height: 60)
                    .raised(Circle(), glow: conn.isConnected)
                VStack(alignment: .leading, spacing: 3) {
                    Text(conn.target?.name ?? "No laptop").font(.system(.headline, design: .rounded)).foregroundStyle(p.text)
                    Text(statusLine).font(.caption).foregroundStyle(p.dim).lineLimit(2)
                }
                Spacer()
            }
            if conn.target != nil {
                HStack(spacing: 10) {
                    if conn.isConnected {
                        Button("Disconnect") {
                            conn.disconnect()
                            toasts.show("Disconnected", .info)
                        }
                        .buttonStyle(.neuCapsule(depth: 0.7))
                    } else {
                        Button("Connect") { conn.retryNow() }
                            .buttonStyle(.neuCapsule(active: true, depth: 0.7))
                    }
                    if let t = conn.target, store.data.laptops.contains(where: { $0.id == t.id }) {
                        Button("Edit") { editing = store.data.laptops.first { $0.id == t.id } }
                            .buttonStyle(.neuCapsule(depth: 0.7))
                    }
                }
                .font(.label)
                .controlSize(.large)
            }
        }
        .card()
    }

    private var statusLine: String {
        switch conn.phase {
        case .idle: return "Not connected"
        case .connecting: return "Connecting to \(conn.target?.address ?? "")..."
        case .pairing: return "Waiting for the PIN"
        case .connected: return [conn.os, conn.target?.address].compactMap { $0 }.joined(separator: " · ")
        case .reconnecting(let n): return "Reconnecting, attempt \(n)"
        case .offline(let why): return why
        }
    }

    // MARK: nearby

    private var nearby: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Caption("On this network")
                Spacer()
                Button { disco.restart(); Haptics.tap() } label: {
                    Image(systemName: "arrow.clockwise").font(.system(size: 13, weight: .bold)).frame(width: 34, height: 34)
                }
                .buttonStyle(.neuCircle(depth: 0.5))
                .accessibilityLabel("Search again")
            }
            HStack(alignment: .top, spacing: 16) {
                Radar(active: disco.running && disco.problem == nil, blips: disco.found.count)
                    .frame(width: 96, height: 96)
                VStack(alignment: .leading, spacing: 10) {
                    if let problem = disco.problem {
                        Text(problem).font(.caption).foregroundStyle(p.bad).fixedSize(horizontal: false, vertical: true)
                    } else if disco.found.isEmpty {
                        Text("Looking for laptops running the RemotePad agent...").font(.subheadline).foregroundStyle(p.dim)
                    }
                    ForEach(disco.found) { f in
                        let isCurrent = conn.target?.service == f.name && conn.isConnected
                        Button {
                            conn.connect(service: f.name)
                        } label: {
                            HStack {
                                Image(systemName: "dot.radiowaves.left.and.right").foregroundStyle(p.on)
                                Text(f.name).font(.system(.subheadline, design: .rounded).weight(.semibold))
                                Spacer()
                                Text(isCurrent ? "Connected" : "Connect").font(.caption.weight(.bold)).foregroundStyle(isCurrent ? p.good : p.on)
                            }
                            .padding(.horizontal, 14)
                            .frame(height: 46)
                        }
                        .buttonStyle(.neu(14, active: isCurrent, depth: 0.7))
                        .disabled(isCurrent)
                        .transition(.scale.combined(with: .opacity))
                    }
                    Button {
                        adding = Laptop(name: "", host: "")
                    } label: {
                        Label("Add by IP address", systemImage: "plus").font(.label)
                    }
                    .foregroundStyle(p.on)
                }
                .animation(.spring(response: 0.4, dampingFraction: 0.8), value: disco.found)
            }
        }
        .card()
    }

    // MARK: saved

    private var saved: some View {
        VStack(alignment: .leading, spacing: 12) {
            Caption("Saved laptops · \(store.data.laptops.count)")
            if store.data.laptops.isEmpty {
                Text("Laptops you connect to are saved here, so the app reconnects by itself next time.")
                    .font(.subheadline).foregroundStyle(p.dim)
            }
            ForEach(store.data.laptops.sorted { ($0.lastConnected ?? $0.addedAt) > ($1.lastConnected ?? $1.addedAt) }) { l in
                let isCurrent = conn.target?.id == l.id
                HStack(spacing: 12) {
                    StatusDot(color: isCurrent && conn.isConnected ? p.good : p.dim.opacity(0.6), pulse: isCurrent && !conn.isConnected && conn.phase != .idle)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(l.name).font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.text)
                        Text("\(l.address) · last used \(Fmt.ago(l.lastConnected))").font(.caption2).foregroundStyle(p.dim)
                    }
                    Spacer()
                    Menu {
                        Button { conn.connect(l) } label: { Label("Connect", systemImage: "bolt.horizontal") }
                        Button { editing = l } label: { Label("Edit", systemImage: "pencil") }
                        Button {
                            conn.forgetToken(l.id)
                            if isCurrent { conn.disconnect() }
                            toasts.show("Pairing for \(l.name) removed; you'll need the PIN again", .info)
                        } label: { Label("Forget pairing", systemImage: "key.slash") }
                        Button(role: .destructive) { remove(l) } label: { Label("Remove", systemImage: "trash") }
                    } label: {
                        Image(systemName: "ellipsis").font(.system(size: 15, weight: .bold)).frame(width: 36, height: 36)
                            .raised(Circle(), depth: 0.5)
                    }
                    .foregroundStyle(p.text)
                }
                .padding(12)
                .raised(16, glow: isCurrent && conn.isConnected, depth: 0.7)
                .contentShape(Rectangle())
                .onTapGesture { if !(isCurrent && conn.isConnected) { conn.connect(l) } }
            }
        }
        .card()
    }

    private func remove(_ l: Laptop) {
        guard let i = store.data.laptops.firstIndex(where: { $0.id == l.id }) else { return }
        if conn.target?.id == l.id { conn.disconnect() }
        store.data.laptops.remove(at: i)
        let wasLast = store.data.lastLaptopId == l.id
        if wasLast { store.data.lastLaptopId = nil }
        toasts.show("Removed \(l.name)", .info) {
            store.data.laptops.insert(l, at: min(i, store.data.laptops.count))
            if wasLast { store.data.lastLaptopId = l.id }
        }
        // The token is kept until the undo window passes, so undo doesn't force re-pairing.
        Task {
            try? await Task.sleep(nanoseconds: 6_000_000_000)
            if !store.data.laptops.contains(where: { $0.id == l.id }) { conn.forgetToken(l.id) }
        }
    }
}

struct Radar: View {
    @Environment(\.pal) private var p
    let active: Bool
    let blips: Int

    var body: some View {
        TimelineView(.animation(paused: !active)) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            let sweep = (t * 120).truncatingRemainder(dividingBy: 360)
            ZStack {
                Color.clear.well(Circle())
                ForEach([0.33, 0.66], id: \.self) { f in
                    Circle().stroke(p.dim.opacity(0.3), lineWidth: 1).scaleEffect(f)
                }
                if active {
                    Circle()
                        .fill(AngularGradient(colors: [p.on.opacity(0), p.on.opacity(0.5)], center: .center,
                                              startAngle: .degrees(sweep - 70), endAngle: .degrees(sweep)))
                        .padding(4)
                }
                ForEach(0..<min(blips, 6), id: \.self) { i in
                    Circle().fill(p.good)
                        .frame(width: 7, height: 7)
                        .shadow(color: p.good, radius: 4)
                        .offset(x: 26 * cos(Double(i) * 2.1 + 0.6), y: 26 * sin(Double(i) * 2.1 + 0.6))
                }
                Image(systemName: "iphone").font(.system(size: 14)).foregroundStyle(p.text)
            }
        }
    }
}

// MARK: - Add / edit a laptop

struct LaptopEditor: View {
    @Environment(\.pal) private var p
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: Store
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var toasts: Toasts
    @State var laptop: Laptop
    let isNew: Bool
    @State private var port = ""

    private var hostOK: Bool {
        let h = laptop.host.trimmingCharacters(in: .whitespaces)
        return !h.isEmpty && !h.contains(" ") && (h.contains(".") || h.contains(":") || h.count > 1)
    }

    private var portOK: Bool { Int(port).map { (1...65535).contains($0) } ?? false }

    var body: some View {
        VStack(spacing: 16) {
            Text(isNew ? "Add a laptop" : "Edit \(laptop.name)").font(.system(.title3, design: .rounded).weight(.semibold)).foregroundStyle(p.text)
            field("Name (optional)", $laptop.name, kb: .default)
            field("IP address, e.g. 192.168.1.20", $laptop.host, kb: .numbersAndPunctuation)
            field("Port", $port, kb: .numberPad)
            if !laptop.host.isEmpty && !hostOK { hint("That address doesn't look right") }
            if !portOK { hint("Port must be 1 to 65535 (default 50505)") }
            Text("The agent prints its IP and port when it starts.").font(.caption).foregroundStyle(p.dim)
            HStack(spacing: 12) {
                Button("Cancel") { dismiss() }
                    .frame(maxWidth: .infinity).frame(height: 48)
                    .buttonStyle(.neuCapsule(depth: 0.7))
                Button(isNew ? "Save and connect" : "Save") { save() }
                    .frame(maxWidth: .infinity).frame(height: 48)
                    .buttonStyle(.neuCapsule(active: hostOK && portOK, depth: 0.7))
                    .disabled(!(hostOK && portOK))
            }
            .font(.label)
            Spacer()
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(p.bg.ignoresSafeArea())
        .onAppear { port = String(laptop.port) }
        .presentationDetents([.medium, .large])
    }

    private func field(_ prompt: String, _ text: Binding<String>, kb: UIKeyboardType) -> some View {
        TextField(prompt, text: text)
            .keyboardType(kb)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .foregroundStyle(p.text)
            .padding(.horizontal, 16)
            .frame(height: 48)
            .well(Capsule())
    }

    private func hint(_ s: String) -> some View {
        Text(s).font(.caption).foregroundStyle(p.bad).frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 12)
    }

    private func save() {
        var l = laptop
        l.host = l.host.trimmingCharacters(in: .whitespaces)
        l.port = Int(port) ?? 50505
        if l.name.trimmingCharacters(in: .whitespaces).isEmpty { l.name = l.host }
        if let i = store.data.laptops.firstIndex(where: { $0.id == l.id }) {
            store.data.laptops[i] = l
        } else {
            store.data.laptops.append(l)
        }
        dismiss()
        if isNew || conn.target?.id == l.id {
            conn.connect(l)
        } else {
            toasts.show("Saved \(l.name)", .success)
        }
    }
}

// MARK: - PIN pairing

struct PairSheet: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @State private var pin = ""
    @State private var shake = 0.0
    @FocusState private var focus: Bool

    var body: some View {
        VStack(spacing: 20) {
            Image(systemName: "lock.laptopcomputer")
                .font(.system(size: 40, weight: .light))
                .foregroundStyle(p.on)
                .shadow(color: p.dark ? p.glow.opacity(0.7) : .clear, radius: 8)
                .frame(width: 84, height: 84)
                .raised(Circle(), glow: true)
            Text("Pair with \(conn.displayName)").font(.system(.title3, design: .rounded).weight(.semibold)).foregroundStyle(p.text)
            Text("Type the 6 digit PIN shown in the RemotePad agent window on the laptop.")
                .font(.subheadline).foregroundStyle(p.dim).multilineTextAlignment(.center)

            ZStack {
                HStack(spacing: 10) {
                    ForEach(0..<6, id: \.self) { i in
                        let ch = i < pin.count ? String(Array(pin)[i]) : ""
                        Text(ch)
                            .font(.system(size: 26, weight: .medium, design: .rounded))
                            .foregroundStyle(p.text)
                            .frame(width: 44, height: 54)
                            .well(12)
                            .overlay(GlowRing(shape: RoundedRectangle(cornerRadius: 12, style: .continuous), on: focus && i == min(pin.count, 5)))
                            .scaleEffect(ch.isEmpty ? 1 : 1.04)
                            .animation(.spring(response: 0.25, dampingFraction: 0.5), value: ch)
                    }
                }
                .modifier(Shake(amount: shake))
                TextField("", text: $pin)
                    .keyboardType(.numberPad)
                    .textContentType(.oneTimeCode)
                    .focused($focus)
                    .foregroundStyle(.clear)
                    .tint(.clear)
                    .frame(width: 320, height: 54)
                    .opacity(0.02)
                    .onChange(of: pin) { _, v in
                        let digits = String(v.filter(\.isNumber).prefix(6))
                        if digits != v { pin = digits }
                        if digits.count == 6 && !conn.pairBusy { conn.pair(pin: digits) }
                    }
            }
            .onTapGesture { focus = true }

            ZStack {
                if conn.pairBusy {
                    HStack(spacing: 10) { Spinner(size: 20); Text("Checking...").font(.subheadline).foregroundStyle(p.dim) }
                } else if let msg = conn.pairMsg {
                    Text("\(msg) · \(conn.pinLeft) tr\(conn.pinLeft == 1 ? "y" : "ies") left").font(.subheadline).foregroundStyle(p.bad)
                }
            }
            .frame(height: 24)

            Button("Cancel") { conn.disconnect() }
                .font(.label)
                .padding(.horizontal, 28)
                .frame(height: 44)
                .buttonStyle(.neuCapsule(depth: 0.7))
            Spacer()
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(p.bg.ignoresSafeArea())
        .onAppear { focus = true }
        .onChange(of: conn.pairMsg) { _, m in
            guard m != nil else { return }
            pin = ""
            withAnimation(.linear(duration: 0.4)) { shake += 1 }
        }
    }
}

struct Shake: GeometryEffect {
    var amount: Double
    var animatableData: Double {
        get { amount }
        set { amount = newValue }
    }

    func effectValue(size: CGSize) -> ProjectionTransform {
        ProjectionTransform(CGAffineTransform(translationX: 10 * sin(amount * .pi * 6), y: 0))
    }
}
