import SwiftUI
import UIKit

// Letter tile used when there's no real icon; colour is stable per name.
struct Glyph: View {
    let name: String
    var size: CGFloat = 52

    var body: some View {
        let hue = Double(abs(name.hashValueStable) % 360) / 360
        RoundedRectangle(cornerRadius: size * 0.26, style: .continuous)
            .fill(LinearGradient(colors: [Color(hue: hue, saturation: 0.45, brightness: 0.85),
                                          Color(hue: hue, saturation: 0.6, brightness: 0.6)],
                                 startPoint: .topLeading, endPoint: .bottomTrailing))
            .overlay(Text(String(name.trimmingCharacters(in: .whitespaces).prefix(1)).uppercased())
                .font(.system(size: size * 0.42, weight: .bold, design: .rounded))
                .foregroundStyle(.white))
            .frame(width: size, height: size)
            .shadow(color: .black.opacity(0.25), radius: 3, x: 1, y: 2)
    }
}

extension String {
    // hashValue changes per launch; this doesn't, so colours stay put.
    var hashValueStable: Int {
        var h = 5381
        for u in unicodeScalars { h = (h &* 33) &+ Int(u.value) }
        return h
    }
}

struct SearchField: View {
    @Environment(\.pal) private var p
    let prompt: String
    @Binding var text: String

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").foregroundStyle(p.dim)
            TextField(prompt, text: $text)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .foregroundStyle(p.text)
            if !text.isEmpty {
                Button { text = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(p.dim) }
                    .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 14)
        .frame(height: 46)
        .well(Capsule())
    }
}

// MARK: - Apps

struct AppsScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    @EnvironmentObject private var toasts: Toasts
    @State private var query = ""
    @State private var launching: String?
    @State private var showHidden = false

    private var visible: [AppItem] {
        let hidden = Set(store.data.hiddenApps)
        let q = query.trimmingCharacters(in: .whitespaces)
        return conn.apps.filter { !hidden.contains($0.id) && (q.isEmpty || $0.name.localizedCaseInsensitiveContains(q)) }
    }

    private var pinned: [AppItem] {
        store.data.pins.compactMap { id in conn.apps.first { $0.id == id } }
    }

    var body: some View {
        VStack(spacing: 12) {
            HStack(spacing: 10) {
                SearchField(prompt: "Search \(conn.apps.count) apps", text: $query)
                Button { conn.loadApps(force: true) } label: {
                    Image(systemName: "arrow.clockwise").font(.system(size: 15, weight: .bold)).frame(width: 46, height: 46)
                        .rotationEffect(.degrees(conn.appsLoading ? 360 : 0))
                        .animation(conn.appsLoading ? .linear(duration: 1).repeatForever(autoreverses: false) : .default, value: conn.appsLoading)
                }
                .buttonStyle(.neuCircle(depth: 0.7))
                .disabled(!conn.isConnected)
                .accessibilityLabel("Refresh app list")
            }
            .padding(.horizontal, 16)

            ZStack {
                if conn.apps.isEmpty {
                    if conn.appsLoading {
                        LoadingOverlay(text: "Loading apps from \(conn.displayName)...")
                    } else if conn.isConnected {
                        EmptyState(icon: "square.grid.2x2", title: "No apps yet", message: "The laptop hasn't sent its app list.",
                                   action: "Try again") { conn.loadApps(force: true) }
                    } else {
                        EmptyState(icon: "square.grid.2x2", title: "Apps show up here",
                                   message: "Connect to a laptop to see and launch its installed apps.")
                    }
                } else {
                    list
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .onAppear { if conn.isConnected { conn.loadApps() } }
        .onChange(of: conn.phase) { _, ph in if ph == .connected { conn.loadApps() } }
    }

    private var list: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text("Updated \(Fmt.ago(conn.appsUpdated))" + (conn.isConnected ? "" : " · offline copy"))
                    .font(.caption).foregroundStyle(p.dim).padding(.horizontal, 4)

                if !pinned.isEmpty && query.isEmpty {
                    SectionTitle(title: "Pinned")
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 14) {
                            ForEach(pinned) { a in tile(a, big: true) }
                        }
                        .padding(.vertical, 8)
                        .padding(.horizontal, 4)
                    }
                }

                SectionTitle(title: query.isEmpty ? "All apps" : "Results", trailing: "\(visible.count)")
                if visible.isEmpty {
                    Text("No app matches \"\(query)\".").font(.subheadline).foregroundStyle(p.dim).padding(.horizontal, 4)
                }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 96), spacing: 14)], spacing: 14) {
                    ForEach(visible) { a in tile(a, big: false) }
                }

                if !store.data.hiddenApps.isEmpty {
                    Button {
                        withAnimation(.spring(response: 0.4, dampingFraction: 0.85)) { showHidden.toggle() }
                    } label: {
                        Label("\(showHidden ? "Hide" : "Show") hidden apps (\(store.data.hiddenApps.count))", systemImage: showHidden ? "eye.slash" : "eye")
                            .font(.label)
                    }
                    .foregroundStyle(p.on)
                    .padding(.top, 8)
                    if showHidden {
                        ForEach(store.data.hiddenApps, id: \.self) { id in
                            HStack {
                                Text(conn.apps.first { $0.id == id }?.name ?? id).font(.subheadline).foregroundStyle(p.text).lineLimit(1)
                                Spacer()
                                Button("Unhide") { store.data.hiddenApps.removeAll { $0 == id } }
                                    .font(.label).foregroundStyle(p.on)
                            }
                            .padding(.vertical, 4)
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.immediately)
        .refreshable { conn.loadApps(force: true) }
    }

    private func tile(_ a: AppItem, big: Bool) -> some View {
        let isPinned = store.data.pins.contains(a.id)
        return Button {
            guard conn.isConnected else { conn.notConnected(); return }
            launching = a.id
            conn.launch(a) { _ in if launching == a.id { launching = nil } }
        } label: {
            VStack(spacing: 8) {
                ZStack {
                    Glyph(name: a.name, size: big ? 58 : 48)
                    if launching == a.id {
                        RoundedRectangle(cornerRadius: 14).fill(.black.opacity(0.35)).frame(width: 48, height: 48)
                        Spinner(size: 24)
                    }
                }
                .overlay(alignment: .topTrailing) {
                    if isPinned && !big {
                        Image(systemName: "pin.fill").font(.system(size: 10)).foregroundStyle(p.accent).offset(x: 6, y: -6)
                    }
                }
                Text(a.name)
                    .font(.system(size: 11, weight: .medium, design: .rounded))
                    .foregroundStyle(p.text)
                    .lineLimit(2, reservesSpace: true)
                    .multilineTextAlignment(.center)
            }
            .padding(10)
            .frame(width: big ? 104 : nil)
            .frame(maxWidth: big ? nil : .infinity)
        }
        .buttonStyle(.neu(18, depth: 0.8))
        .contextMenu {
            Button {
                togglePin(a)
            } label: {
                Label(isPinned ? "Unpin" : "Pin to top", systemImage: isPinned ? "pin.slash" : "pin")
            }
            Button(role: .destructive) {
                store.data.hiddenApps.append(a.id)
                store.data.pins.removeAll { $0 == a.id }
                toasts.show("Hid \(a.name)", .info) { store.data.hiddenApps.removeAll { $0 == a.id } }
            } label: {
                Label("Hide", systemImage: "eye.slash")
            }
        }
    }

    private func togglePin(_ a: AppItem) {
        if let i = store.data.pins.firstIndex(of: a.id) {
            store.data.pins.remove(at: i)
            toasts.show("Unpinned \(a.name)", .info) {
                if !store.data.pins.contains(a.id) { store.data.pins.insert(a.id, at: min(i, store.data.pins.count)) }
            }
        } else {
            store.data.pins.append(a.id)
            toasts.show("Pinned \(a.name)", .success)
        }
    }
}

// MARK: - Windows switcher

struct WindowsScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @State private var closing: WinItem?

    var body: some View {
        VStack(spacing: 12) {
            HStack {
                Caption("\(conn.windows.count) open windows")
                Spacer()
                Button { conn.loadWindows() } label: {
                    Image(systemName: "arrow.clockwise").font(.system(size: 14, weight: .bold)).frame(width: 40, height: 40)
                }
                .buttonStyle(.neuCircle(depth: 0.6))
                .disabled(!conn.isConnected)
                .accessibilityLabel("Refresh windows")
            }
            .padding(.horizontal, 20)

            ZStack {
                if conn.windows.isEmpty {
                    if conn.windowsLoading {
                        LoadingOverlay(text: "Looking at open windows...")
                    } else {
                        EmptyState(icon: "macwindow.on.rectangle", title: conn.isConnected ? "No windows" : "Not connected",
                                   message: conn.isConnected ? "Nothing is open on the laptop's desktop." : "Connect to switch between the laptop's windows.")
                    }
                } else {
                    ScrollView {
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 84), spacing: 10)], spacing: 22) {
                            ForEach(conn.windows) { w in tile(w) }
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                    }
                    .scrollIndicators(.hidden)
                    .refreshable { conn.loadWindows() }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .task {
            // Light polling while visible so the shelf matches the laptop.
            conn.loadWindows()
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 4_000_000_000)
                if Task.isCancelled { break }
                conn.loadWindows(quiet: true)
            }
        }
        .confirmationDialog("Close this window?", isPresented: Binding(get: { closing != nil }, set: { if !$0 { closing = nil } }),
                            titleVisibility: .visible, presenting: closing) { w in
            Button("Close \(w.app.isEmpty ? "window" : w.app)", role: .destructive) { conn.closeWindow(w) }
        } message: { w in
            Text(w.title)
        }
    }

    private func tile(_ w: WinItem) -> some View {
        Button {
            conn.focus(w)
            Haptics.tap()
        } label: {
            VStack(spacing: 4) {
                ZStack {
                    if let img = w.icon {
                        Image(uiImage: img).resizable().interpolation(.high).scaledToFit().frame(width: 46, height: 46)
                    } else {
                        Glyph(name: w.app.isEmpty ? w.title : w.app, size: 46)
                    }
                }
                .shadow(color: .black.opacity(0.3), radius: 4, y: 4)
                .frame(height: 54)
                // The little shelf each icon sits on.
                Capsule()
                    .fill(LinearGradient(colors: [p.hi, p.lo], startPoint: .top, endPoint: .bottom))
                    .frame(height: 10)
                    .shadow(color: p.shadow, radius: 3, y: 3)
                    .rotation3DEffect(.degrees(55), axis: (x: 1, y: 0, z: 0))
                Text(w.title)
                    .font(.system(size: 10.5, weight: .medium, design: .rounded))
                    .foregroundStyle(p.text)
                    .lineLimit(2, reservesSpace: true)
                    .multilineTextAlignment(.center)
            }
            .padding(.horizontal, 4)
        }
        .buttonStyle(ShelfStyle())
        .contextMenu {
            Button { conn.focus(w) } label: { Label("Switch to", systemImage: "arrow.up.forward.app") }
            Button(role: .destructive) { closing = w } label: { Label("Close window", systemImage: "xmark") }
        }
        .accessibilityLabel(w.title)
    }
}

struct ShelfStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.9 : 1)
            .offset(y: configuration.isPressed ? 3 : 0)
            .animation(.spring(response: 0.25, dampingFraction: 0.55), value: configuration.isPressed)
    }
}
