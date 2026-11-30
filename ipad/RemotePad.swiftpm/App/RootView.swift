import SwiftUI
import UIKit

struct RootView: View {
    @EnvironmentObject private var store: Store
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var toasts: Toasts
    @EnvironmentObject private var disco: Discovery
    @EnvironmentObject private var keys: KeyState
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.colorScheme) private var scheme

    @State var section: Section
    @State private var showGrid = false
    @State private var editing: Laptop?
    @State private var forward = true

    private var pal: Palette { scheme == .dark ? .darkP : .lightP }

    var body: some View {
        ZStack {
            AuroraBackground(animated: store.settings.aurora)

            VStack(spacing: 0) {
                topBar
                ConnectionBanner {
                    editing = conn.target
                }
                .padding(.bottom, 6)
                .animation(.spring(response: 0.4, dampingFraction: 0.85), value: conn.lastError)
                .animation(.spring(response: 0.4, dampingFraction: 0.85), value: conn.phase)

                ZStack {
                    screen(section)
                        .onAppear { Trace.log("screen \(section.rawValue)") }
                        .id(section)
                        .transition(.asymmetric(
                            insertion: .offset(x: forward ? 40 : -40).combined(with: .opacity),
                            removal: .opacity))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)

                Dock(section: section, showGrid: $showGrid, select: go)
            }

            VStack {
                ToastView().padding(.top, 58)
                Spacer()
            }
            .allowsHitTesting(toasts.current != nil)

            if showGrid {
                SectionGrid(current: section, close: { withAnimation(.spring(response: 0.4, dampingFraction: 0.85)) { showGrid = false } }, select: go)
                    .transition(.opacity.combined(with: .scale(scale: 1.04)))
                    .zIndex(2)
            }
        }
        .environment(\.pal, pal)
        .tint(pal.accent)
        .preferredColorScheme(colorOverride)
        .sheet(isPresented: pairingBinding) {
            PairSheet()
                .environment(\.pal, pal)
                .environmentObject(conn)
                .presentationDetents([.large])
                .interactiveDismissDisabled(conn.pairBusy)
        }
        .sheet(item: $editing) { l in
            LaptopEditor(laptop: l, isNew: false)
                .environment(\.pal, pal)
                .environmentObject(store)
                .environmentObject(conn)
                .environmentObject(toasts)
        }
        .onAppear {
            Trace.log("root appeared")
            Task {
                try? await Task.sleep(nanoseconds: 1_500_000_000)
                Trace.log("ready")
            }
            Haptics.on = store.settings.haptics
            UIApplication.shared.isIdleTimerDisabled = store.settings.keepScreenOn
            conn.autoConnect()
            if store.data.laptops.isEmpty { section = .devices }
        }
        .onChange(of: scenePhase) { _, ph in
            conn.setForeground(ph == .active)
            if ph != .active { store.saveNow() }
        }
        .onChange(of: section) { _, s in
            if s != .devices && s != .settings { store.data.lastSection = s }
        }
        .onChange(of: store.settings.haptics) { _, v in Haptics.on = v }
        .onChange(of: store.settings.keepScreenOn) { _, v in UIApplication.shared.isIdleTimerDisabled = v }
        .onChange(of: store.settings.clipAutoReceive) { _, _ in conn.sendSub() }
        .onReceive(NotificationCenter.default.publisher(for: .deviceShaken)) { _ in
            guard store.settings.shakeToFind, conn.isConnected else { return }
            conn.findCursor()
            Haptics.success()
        }
        .onChange(of: store.problem) { _, msg in
            if let msg {
                toasts.show(msg, .warn)
                store.problem = nil
            }
        }
    }

    private var colorOverride: ColorScheme? {
        switch store.settings.theme {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }

    private var pairingBinding: Binding<Bool> {
        Binding(get: { conn.phase == .pairing },
                set: { shown in if !shown && conn.phase == .pairing { conn.disconnect() } })
    }

    private func go(_ s: Section) {
        let all = Section.allCases
        forward = (all.firstIndex(of: s) ?? 0) >= (all.firstIndex(of: section) ?? 0)
        withAnimation(.spring(response: 0.42, dampingFraction: 0.86)) {
            section = s
            showGrid = false
        }
        Haptics.tick()
    }

    private var topBar: some View {
        HStack(spacing: 12) {
            Button {
                withAnimation(.spring(response: 0.4, dampingFraction: 0.85)) { showGrid = true }
            } label: {
                Image(systemName: "line.3.horizontal")
                    .font(.system(size: 17, weight: .semibold))
                    .frame(width: 42, height: 42)
            }
            .buttonStyle(.neuCircle(depth: 0.7))
            .accessibilityLabel("All sections")

            Spacer(minLength: 0)
            StatusPill { go(.devices) }
            Spacer(minLength: 0)

            Button { go(.settings) } label: {
                Image(systemName: "gearshape")
                    .font(.system(size: 17, weight: .semibold))
                    .frame(width: 42, height: 42)
            }
            .buttonStyle(.neuCircle(active: section == .settings, depth: 0.7))
            .accessibilityLabel("Settings")
        }
        .padding(.horizontal, 16)
        .padding(.top, 6)
        .padding(.bottom, 10)
    }

    @ViewBuilder
    private func screen(_ s: Section) -> some View {
        switch s {
        case .trackpad: TrackpadScreen(openDevices: { go(.devices) })
        case .deck: DeckScreen()
        case .mixer: MixerScreen()
        case .present: PresentScreen()
        case .gamepad: GamepadScreen()
        case .voice: VoiceScreen()
        case .desk: DeskScreen()
        case .media: MediaScreen()
        case .keyboard: KeyboardScreen()
        case .keys: KeysScreen()
        case .apps: AppsScreen()
        case .windows: WindowsScreen()
        case .web: WebScreen()
        case .clipboard: ClipboardScreen()
        case .files: FilesScreen()
        case .power: PowerScreen()
        case .status: StatusScreen()
        case .playground: PlaygroundScreen()
        case .devices: DevicesScreen()
        case .settings: SettingsScreen()
        }
    }
}

// MARK: - Dock

struct Dock: View {
    @Environment(\.pal) private var p
    let section: Section
    @Binding var showGrid: Bool
    let select: (Section) -> Void
    @Namespace private var ns

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(Section.dock) { s in
                        let on = s == section
                        Button { select(s) } label: {
                            VStack(spacing: 4) {
                                Image(systemName: s.icon)
                                    .font(.system(size: 19, weight: on ? .semibold : .regular))
                                    .foregroundStyle(on ? p.on : p.dim)
                                    .shadow(color: on && p.dark ? p.glow.opacity(0.9) : .clear, radius: 6)
                                    .symbolEffect(.bounce, value: on)
                                    .frame(width: 54, height: 34)
                                    .background {
                                        if on {
                                            Color.clear.raised(Capsule(), pressed: !p.dark, glow: p.dark, depth: 0.55)
                                                .matchedGeometryEffect(id: "dock", in: ns)
                                        }
                                    }
                                Text(s.title)
                                    .font(.system(size: 9.5, weight: .semibold, design: .rounded))
                                    .foregroundStyle(on ? p.on : p.dim)
                            }
                            .frame(width: 62)
                        }
                        .buttonStyle(.plain)
                        .id(s)
                        .accessibilityLabel(s.title)
                        .accessibilityAddTraits(on ? .isSelected : [])
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
            }
            .onAppear { proxy.scrollTo(section, anchor: .center) }
            .onChange(of: section) { _, s in
                withAnimation(.easeInOut(duration: 0.3)) { proxy.scrollTo(s, anchor: .center) }
            }
        }
        .background(
            Rectangle()
                .fill(LinearGradient(colors: [p.hi.opacity(p.dark ? 0.55 : 0.9), p.lo.opacity(0.95)], startPoint: .top, endPoint: .bottom))
                .shadow(color: p.shadow.opacity(0.6), radius: 10, y: -3)
                .overlay(alignment: .top) { Rectangle().fill(p.line).frame(height: 1) }
                .ignoresSafeArea(edges: .bottom)
        )
        .animation(.spring(response: 0.38, dampingFraction: 0.8), value: section)
    }
}

// MARK: - Section grid (the hamburger)

struct SectionGrid: View {
    @Environment(\.pal) private var p
    let current: Section
    let close: () -> Void
    let select: (Section) -> Void
    @State private var shown = false

    var body: some View {
        ZStack {
            Rectangle().fill(.ultraThinMaterial).ignoresSafeArea()
                .overlay(p.bgBottom.opacity(0.55).ignoresSafeArea())
                .onTapGesture(perform: close)
            VStack(spacing: 18) {
                HStack {
                    Text("RemotePad").font(.system(.title2, design: .rounded).weight(.bold)).foregroundStyle(p.text)
                    Spacer()
                    Button(action: close) {
                        Image(systemName: "xmark").font(.system(size: 15, weight: .bold)).frame(width: 40, height: 40)
                    }
                    .buttonStyle(.neuCircle(depth: 0.7))
                    .accessibilityLabel("Close")
                }
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 16)], spacing: 16) {
                        ForEach(Array(Section.allCases.enumerated()), id: \.element) { i, s in
                            Button { select(s) } label: {
                                VStack(alignment: .leading, spacing: 10) {
                                    Image(systemName: s.icon)
                                        .font(.system(size: 24, weight: .light))
                                        .foregroundStyle(s == current ? p.on : p.text)
                                        .shadow(color: s == current && p.dark ? p.glow : .clear, radius: 6)
                                    Text(s.title).font(.system(.headline, design: .rounded))
                                    Text(s.blurb).font(.caption).foregroundStyle(p.dim).lineLimit(2, reservesSpace: true)
                                }
                                .foregroundStyle(p.text)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(16)
                            }
                            .buttonStyle(.neu(20, active: s == current))
                            .scaleEffect(shown ? 1 : 0.8)
                            .opacity(shown ? 1 : 0)
                            .animation(.spring(response: 0.45, dampingFraction: 0.75).delay(Double(i) * 0.025), value: shown)
                        }
                    }
                    .padding(6)
                }
                .scrollIndicators(.hidden)
            }
            .padding(20)
            .frame(maxWidth: 760)
        }
        .onAppear { shown = true }
    }
}

// MARK: - Shake

extension Notification.Name {
    static let deviceShaken = Notification.Name("RemotePadDeviceShaken")
}

// Shake anywhere: the window sees it even when no text field is first responder.
extension UIWindow {
    open override func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        if motion == .motionShake {
            NotificationCenter.default.post(name: .deviceShaken, object: nil)
        }
        super.motionEnded(motion, with: event)
    }
}
