import SwiftUI

enum PadSlot: String, CaseIterable, Identifiable {
    case y, x, b, a, l, r

    var id: String { rawValue }
    var title: String { rawValue.uppercased() }

    var path: WritableKeyPath<GamepadConfig, String> {
        switch self {
        case .a: return \.a
        case .b: return \.b
        case .x: return \.x
        case .y: return \.y
        case .l: return \.l
        case .r: return \.r
        }
    }

    var color: Color {
        switch self {
        case .a: return Color(hex: 0x6CCB7E)
        case .b: return Color(hex: 0xF06A5E)
        case .x: return Color(hex: 0x4FA3F7)
        case .y: return Color(hex: 0xF2C14E)
        case .l, .r: return Color(hex: 0xA77BF3)
        }
    }
}

// Keys are held while touched: keystate down on press, up on release. Everything that's held
// is tracked in one set so two controls mapped to the same key don't release each other.
struct GamepadScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store

    @State private var stick: Set<String> = []     // up / down / left / right
    @State private var pads: Set<PadSlot> = []
    @State private var sent: Set<String> = []
    @State private var mapping = false

    private var cfg: GamepadConfig { store.data.gamepad }

    var body: some View {
        GeometryReader { g in
            let wide = g.size.width > g.size.height
            let stickSize = wide ? min(g.size.height - 110, g.size.width * 0.38, 280) : min(g.size.width * 0.62, (g.size.height - 140) * 0.5, 260)
            let face = wide ? min(g.size.height - 150, g.size.width * 0.34, 250) : min(g.size.width * 0.6, (g.size.height - 140) * 0.45, 240)
            VStack(spacing: 12) {
                header
                if wide {
                    HStack(alignment: .center) {
                        stickArea(max(stickSize, 140))
                        Spacer(minLength: 20)
                        buttonsArea(max(face, 150))
                    }
                    .padding(.horizontal, 28)
                    .frame(maxHeight: .infinity)
                } else {
                    VStack(spacing: 18) {
                        buttonsArea(max(face, 150))
                            .frame(maxWidth: .infinity, alignment: .trailing)
                        stickArea(max(stickSize, 140))
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .padding(.horizontal, 24)
                    .frame(maxHeight: .infinity)
                }
            }
            .frame(width: g.size.width, height: g.size.height)
        }
        .padding(.bottom, 8)
        .onDisappear { releaseAll() }
        .onChange(of: conn.isConnected) { _, on in if !on { releaseAll() } }
        .onChange(of: store.data.gamepad) { _, _ in releaseAll() }
        .sheet(isPresented: $mapping) {
            PadMappingEditor(config: $store.data.gamepad)
                .environment(\.pal, p)
                .presentationDetents([.large])
        }
    }

    private var header: some View {
        HStack(spacing: 10) {
            NeuSegmented(items: StickKeys.allCases, selection: $store.data.gamepad.stick, title: { $0.title })
                .frame(maxWidth: 220)
            Spacer(minLength: 6)
            Text(sent.isEmpty ? (conn.isConnected ? "Ready" : "Not connected") : sent.sorted().map { ActionKeys.label($0) }.joined(separator: " + "))
                .font(.label)
                .foregroundStyle(sent.isEmpty ? p.dim : p.on)
                .lineLimit(1)
                .contentTransition(.opacity)
            Spacer(minLength: 6)
            Button { mapping = true } label: {
                Image(systemName: "slider.horizontal.3").font(.system(size: 15, weight: .semibold)).frame(width: 42, height: 42)
            }
            .buttonStyle(.neuCircle(depth: 0.7))
            .accessibilityLabel("Button mapping")
        }
        .padding(.horizontal, 16)
    }

    private func stickArea(_ size: CGFloat) -> some View {
        VStack(spacing: 10) {
            PadStick(size: size, deadzone: cfg.deadzone, onStart: {
                if !conn.isConnected { conn.notConnected() }
            }, onChange: { dirs in
                stick = dirs
                sync()
            })
            Caption(cfg.stick == .wasd ? "Stick: W A S D" : "Stick: arrow keys")
        }
    }

    private func buttonsArea(_ size: CGFloat) -> some View {
        let b = size * 0.32
        return VStack(spacing: size * 0.1) {
            HStack(spacing: 14) {
                padButton(.l, width: size * 0.46, height: 46)
                padButton(.r, width: size * 0.46, height: 46)
            }
            ZStack {
                padButton(.y, width: b, height: b).offset(y: -size * 0.33)
                padButton(.x, width: b, height: b).offset(x: -size * 0.33)
                padButton(.b, width: b, height: b).offset(x: size * 0.33)
                padButton(.a, width: b, height: b).offset(y: size * 0.33)
            }
            .frame(width: size, height: size)
        }
    }

    private func padButton(_ s: PadSlot, width: CGFloat, height: CGFloat) -> some View {
        PadButton(label: s.title, key: cfg[keyPath: s.path], color: s.color, width: width, height: height, down: pads.contains(s)) { on in
            if on {
                pads.insert(s)
                Haptics.click()
                if !conn.isConnected { conn.notConnected() }
            } else {
                pads.remove(s)
            }
            sync()
        }
    }

    private func keys(for dirs: Set<String>) -> Set<String> {
        guard cfg.stick == .wasd else { return dirs }
        let map = ["up": "w", "left": "a", "down": "s", "right": "d"]
        return Set(dirs.compactMap { map[$0] })
    }

    // Press only what's new, release only what's gone.
    private func sync() {
        var want = keys(for: stick)
        for s in pads {
            let k = cfg[keyPath: s.path]
            if !k.isEmpty { want.insert(k) }
        }
        guard conn.isConnected else {
            sent = []
            return
        }
        for k in sent.subtracting(want) { conn.keyState(k, down: false) }
        for k in want.subtracting(sent) { conn.keyState(k, down: true) }
        sent = want
    }

    private func releaseAll() {
        stick = []
        pads = []
        if conn.isConnected {
            for k in sent { conn.keyState(k, down: false) }
        }
        sent = []
    }
}

// MARK: - Stick

@MainActor
struct PadStick: View {
    @Environment(\.pal) private var p
    var size: CGFloat
    var deadzone: Double
    let onStart: () -> Void
    let onChange: (Set<String>) -> Void

    @State private var offset: CGSize = .zero
    @State private var sector: Int?
    @State private var active = false

    // Sector 0 = right, going clockwise in 45 degree steps (screen y points down).
    private static let sectors: [Set<String>] = [
        ["right"], ["down", "right"], ["down"], ["down", "left"],
        ["left"], ["up", "left"], ["up"], ["up", "right"]
    ]

    var body: some View {
        let travel = size * 0.3
        ZStack {
            Color.clear.raised(Circle(), depth: 1.3)
            Color.clear.well(Circle(), depth: 1.2).padding(size * 0.09)
            ForEach(0..<8, id: \.self) { i in
                let on = sector == i
                Image(systemName: "arrowtriangle.right.fill")
                    .font(.system(size: size * (i.isMultiple(of: 2) ? 0.06 : 0.04)))
                    .foregroundStyle(on ? p.on : p.dim.opacity(0.6))
                    .shadow(color: on && p.dark ? p.glow : .clear, radius: 5)
                    .offset(x: size * 0.41)
                    .rotationEffect(.degrees(Double(i) * 45))
            }
            Circle()
                .fill(LinearGradient(colors: [p.hi, p.lo], startPoint: .topLeading, endPoint: .bottomTrailing))
                .overlay(Circle().stroke(LinearGradient(colors: [p.line, .clear], startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 1.2))
                .overlay(
                    Circle()
                        .fill(active ? p.on : p.dim.opacity(0.5))
                        .frame(width: size * 0.09, height: size * 0.09)
                        .shadow(color: active ? p.on : .clear, radius: 6)
                )
                .overlay(GlowRing(shape: Circle(), on: active))
                .frame(width: size * 0.4, height: size * 0.4)
                .shadow(color: p.shadow, radius: size * 0.04, x: size * 0.02, y: size * 0.035)
                .scaleEffect(active ? 0.96 : 1)
                .offset(offset)
        }
        .frame(width: size, height: size)
        .contentShape(Circle())
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { g in
                    if !active {
                        active = true
                        Haptics.press()
                        onStart()
                    }
                    let dx = g.location.x - size / 2, dy = g.location.y - size / 2
                    let d = max(hypot(dx, dy), 0.001)
                    let k = min(1, travel / d)
                    offset = CGSize(width: dx * k, height: dy * k)
                    update(dx, dy, Double(d / travel))
                }
                .onEnded { _ in
                    active = false
                    withAnimation(.spring(response: 0.28, dampingFraction: 0.55)) { offset = .zero }
                    set(nil)
                }
        )
        .onDisappear {
            active = false
            offset = .zero
            sector = nil
        }
        .accessibilityElement()
        .accessibilityLabel("Joystick")
    }

    private func update(_ dx: CGFloat, _ dy: CGFloat, _ amount: Double) {
        guard amount > deadzone else {
            set(nil)
            return
        }
        var deg = atan2(Double(dy), Double(dx)) * 180 / .pi
        if deg < 0 { deg += 360 }
        set(Int(((deg + 22.5) / 45).rounded(.down)) % 8)
    }

    private func set(_ s: Int?) {
        guard s != sector else { return }
        sector = s
        if s != nil { Haptics.tick() }
        onChange(s.map { Self.sectors[$0] } ?? [])
    }
}

// MARK: - Buttons

struct PadButton: View {
    @Environment(\.pal) private var p
    let label: String
    let key: String
    let color: Color
    let width: CGFloat
    let height: CGFloat
    let down: Bool
    let press: (Bool) -> Void

    @State private var touching = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: min(width, height) / 2, style: .circular)
        VStack(spacing: 2) {
            Text(label)
                .font(.system(size: min(width, height) * 0.36, weight: .bold, design: .rounded))
                .foregroundStyle(down ? color : color.opacity(0.75))
                .shadow(color: down ? color.opacity(0.9) : .clear, radius: 8)
            Text(key.isEmpty ? "none" : ActionKeys.label(key))
                .font(.system(size: max(9, min(width, height) * 0.13), weight: .semibold, design: .rounded))
                .foregroundStyle(p.dim)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
        }
        .frame(width: width, height: height)
        .raised(shape, pressed: down, depth: 0.9)
        .overlay(
            shape
                .stroke(color.opacity(down ? 0.9 : 0), lineWidth: 2)
                .shadow(color: color.opacity(down ? 0.8 : 0), radius: 10)
                .allowsHitTesting(false)
        )
        .scaleEffect(down ? 0.94 : 1)
        .contentShape(shape)
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { _ in
                    guard !touching else { return }
                    touching = true
                    press(true)
                }
                .onEnded { _ in
                    touching = false
                    press(false)
                }
        )
        .animation(.spring(response: 0.18, dampingFraction: 0.6), value: down)
        .accessibilityElement()
        .accessibilityLabel("\(label) button, \(ActionKeys.label(key))")
        .accessibilityAddTraits(.isButton)
    }
}

// MARK: - Mapping editor

@MainActor
struct PadMappingEditor: View {
    @Environment(\.pal) private var p
    @Environment(\.dismiss) private var dismiss
    @Binding var config: GamepadConfig
    @State private var slot: PadSlot = .a

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Button("Reset") {
                    let stick = config.stick
                    config = GamepadConfig()
                    config.stick = stick
                    Haptics.warn()
                }
                .font(.label)
                .foregroundStyle(p.dim)
                Spacer()
                Text("Gamepad mapping").font(.system(.headline, design: .rounded)).foregroundStyle(p.text)
                Spacer()
                Button("Done") { dismiss() }
                    .font(.label)
                    .padding(.horizontal, 16)
                    .frame(height: 36)
                    .buttonStyle(.neuCapsule(active: true, depth: 0.6))
            }
            .padding(.horizontal, 20)
            .padding(.top, 18)
            .padding(.bottom, 10)

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Caption("Stick preset")
                    NeuSegmented(items: StickKeys.allCases, selection: $config.stick, title: { $0.title })
                    HStack {
                        Caption("Dead zone")
                        Spacer()
                        Text(Action.pct(config.deadzone)).font(.label).monospacedDigit().foregroundStyle(p.text)
                    }
                    NeuSlider(value: $config.deadzone, range: 0.1...0.7, step: 0.05)

                    Caption("Buttons")
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 96), spacing: 10)], spacing: 10) {
                        ForEach(PadSlot.allCases) { s in
                            Button {
                                slot = s
                                Haptics.tick()
                            } label: {
                                VStack(spacing: 4) {
                                    Text(s.title).font(.system(size: 20, weight: .bold, design: .rounded)).foregroundStyle(s.color)
                                    Text(ActionKeys.label(config[keyPath: s.path])).font(.label).foregroundStyle(p.text).lineLimit(1)
                                }
                                .frame(maxWidth: .infinity)
                                .frame(height: 64)
                            }
                            .buttonStyle(.neu(16, active: slot == s, depth: 0.7))
                        }
                    }
                    Caption("Key for \(slot.title)")
                    DeckComboEditor(key: $config[dynamicMember: slot.path], mods: .constant([]), showMods: false)
                        .id(slot)
                }
                .padding(20)
                .frame(maxWidth: 720)
                .frame(maxWidth: .infinity)
            }
            .scrollIndicators(.hidden)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(p.bg.ignoresSafeArea())
    }
}
