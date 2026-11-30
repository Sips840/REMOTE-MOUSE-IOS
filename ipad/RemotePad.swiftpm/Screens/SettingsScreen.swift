import SwiftUI
import UniformTypeIdentifiers

struct SettingsScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var store: Store
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var toasts: Toasts
    @State private var share: ShareItem?
    @State private var importing = false
    @AppStorage("systemKeyboard") private var systemKeyboard = false

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                trackpad
                group("Gestures") {
                    ToggleRow(title: "Natural scrolling", detail: "Content follows your fingers", icon: "arrow.up.and.down", isOn: $store.data.settings.naturalScroll)
                    ToggleRow(title: "Tap to click", icon: "hand.tap", isOn: $store.data.settings.tapToClick)
                    ToggleRow(title: "Hold for right click", detail: "Keep one finger still for half a second", icon: "hand.point.up.left", isOn: $store.data.settings.longPressRightClick)
                    ToggleRow(title: "Three finger gestures", detail: "Task View, desktop, switch desktops", icon: "hand.raised.fingers.spread", isOn: $store.data.settings.threeFinger)
                    ToggleRow(title: "Touch effects", detail: "Glowing dots, trails and ripples", icon: "sparkles", isOn: $store.data.settings.touchEffects)
                }
                group("Feel") {
                    ToggleRow(title: "Haptics", icon: "waveform", isOn: $store.data.settings.haptics)
                    ToggleRow(title: "Use iPad keyboard", detail: "Off uses RemotePad's own keyboard, which always shows up. Turn on to use the system keyboard or a hardware keyboard", icon: "keyboard", isOn: $systemKeyboard)
                    ToggleRow(title: "Keep screen on", detail: "Stops the phone sleeping while you use it as a remote", icon: "sun.max", isOn: $store.data.settings.keepScreenOn)
                    ToggleRow(title: "Shake to find cursor", detail: "Shake this device to flash rings around the laptop's mouse pointer", icon: "scope", isOn: $store.data.settings.shakeToFind)
                }
                group("Appearance") {
                    NeuSegmented(items: ThemeMode.allCases, selection: $store.data.settings.theme, title: { $0.title })
                        .padding(.vertical, 4)
                    ToggleRow(title: "Moving background", icon: "aqi.medium", isOn: $store.data.settings.aurora)
                }
                data
                about
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .scrollIndicators(.hidden)
        .sheet(item: $share) { ShareSheet(url: $0.url) }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.json]) { result in
            switch result {
            case .success(let url):
                do {
                    toasts.show(try store.importSettings(from: url), .success)
                } catch {
                    toasts.show(error.localizedDescription, .error)
                }
            case .failure(let err):
                toasts.show("Couldn't open the file: \(err.localizedDescription)", .error)
            }
        }
    }

    private func group<C: View>(_ title: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Caption(title)
            content()
        }
        .card()
    }

    private var trackpad: some View {
        let s = store.data.settings
        return VStack(alignment: .leading, spacing: 14) {
            Caption("Trackpad")
            HStack(alignment: .bottom) {
                Spacer()
                Fader(value: $store.data.settings.sensitivity, range: 0.5...4, height: 170, title: "Speed",
                      display: String(format: "%.1fx", s.sensitivity))
                Spacer()
                Fader(value: $store.data.settings.acceleration, range: 0...2, height: 170, title: "Accel",
                      display: String(format: "%.1f", s.acceleration))
                Spacer()
                Fader(value: $store.data.settings.scrollSpeed, range: 0.3...3, height: 170, title: "Scroll",
                      display: String(format: "%.1fx", s.scrollSpeed))
                Spacer()
            }
            Button("Reset to defaults") {
                let old = store.data.settings
                let d = Settings()
                store.data.settings.sensitivity = d.sensitivity
                store.data.settings.acceleration = d.acceleration
                store.data.settings.scrollSpeed = d.scrollSpeed
                toasts.show("Trackpad tuning reset", .info) { store.data.settings = old }
            }
            .font(.label)
            .foregroundStyle(p.on)
            .frame(maxWidth: .infinity)
        }
        .card()
    }

    private var data: some View {
        group("Backup and data") {
            row("square.and.arrow.up", "Export settings", "Laptops, bookmarks, pins and tuning as JSON (no pairing keys)") {
                if let url = store.exportSettings() {
                    share = ShareItem(url: url)
                } else {
                    toasts.show("Couldn't create the export file", .error)
                }
            }
            row("square.and.arrow.down", "Import settings", "Merge a RemotePad settings file from Files") { importing = true }
            row("arrow.counterclockwise", "Reset toy scores", "Spins, best RPM, lights and bubbles") {
                let old = store.data.toys
                store.data.toys = ToyScores()
                toasts.show("Toy scores reset", .info) { store.data.toys = old }
            }
            row("internaldrive", "Clear cached app lists", "\(store.data.appCache.count) laptop\(store.data.appCache.count == 1 ? "" : "s") cached") {
                let old = store.data.appCache
                store.data.appCache = [:]
                toasts.show("App cache cleared", .info) { store.data.appCache = old }
            }
        }
    }

    private func row(_ icon: String, _ title: String, _ detail: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            HStack(spacing: 14) {
                Image(systemName: icon).font(.system(size: 15, weight: .semibold)).foregroundStyle(p.on).frame(width: 26)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.system(.body, design: .rounded).weight(.medium)).foregroundStyle(p.text)
                    Text(detail).font(.footnote).foregroundStyle(p.dim)
                }
                Spacer()
                Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(p.dim)
            }
            .padding(.vertical, 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private var about: some View {
        group("About") {
            HStack {
                Text("RemotePad").font(.system(.headline, design: .rounded)).foregroundStyle(p.text)
                Spacer()
                Text("v\(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.1") · protocol 2")
                    .font(.caption).foregroundStyle(p.dim)
            }
            Text("Needs the RemotePad agent running on the Windows laptop, on the same Wi-Fi. Pairing keys stay in this phone's Keychain.")
                .font(.footnote).foregroundStyle(p.dim)
            if let os = conn.os, conn.isConnected {
                Text("Connected: \(conn.displayName), \(os)").font(.footnote).foregroundStyle(p.dim)
            }
        }
    }
}
