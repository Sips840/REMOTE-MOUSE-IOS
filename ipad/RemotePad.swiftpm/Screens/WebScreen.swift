import SwiftUI

struct WebScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    @EnvironmentObject private var toasts: Toasts
    @State private var address = ""
    @State private var editMode = false
    @State private var editing: Bookmark?
    @State private var opening = false
    @FocusState private var addressFocus: Bool

    private struct Act {
        let icon: String
        let name: String
        let run: @MainActor (Connection) -> Void
    }

    private let actions: [Act] = [
        Act(icon: "arrow.left", name: "Back") { $0.key("left", ["alt"]) },
        Act(icon: "arrow.right", name: "Forward") { $0.key("right", ["alt"]) },
        Act(icon: "plus.square.on.square", name: "New tab") { $0.key("t", ["ctrl"]) },
        Act(icon: "arrow.up.left.and.arrow.down.right", name: "Full screen") { $0.key("f11") },
        Act(icon: "xmark.square", name: "Close tab") { $0.key("w", ["ctrl"]) },
        Act(icon: "minus.magnifyingglass", name: "Zoom out") { c in c.zoom(-1) },
        Act(icon: "plus.magnifyingglass", name: "Zoom in") { c in c.zoom(1) },
        Act(icon: "arrow.clockwise", name: "Reload") { $0.key("f5") },
        Act(icon: "house", name: "Home") { $0.key("home", ["alt"]) },
        Act(icon: "macwindow.badge.plus", name: "Window") { $0.key("n", ["ctrl"]) },
        Act(icon: "arrow.uturn.backward.square", name: "Reopen") { $0.key("t", ["ctrl", "shift"]) },
        Act(icon: "chevron.left.square", name: "Prev tab") { $0.key("tab", ["ctrl", "shift"]) },
        Act(icon: "chevron.right.square", name: "Next tab") { $0.key("tab", ["ctrl"]) },
        Act(icon: "character.cursor.ibeam", name: "Address") { $0.key("l", ["ctrl"]) },
        Act(icon: "1.magnifyingglass", name: "Reset zoom") { $0.key("0", ["ctrl"]) }
    ]

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                addressBar
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: 5), spacing: 12) {
                    ForEach(actions.indices, id: \.self) { i in
                        let a = actions[i]
                        Button {
                            guard conn.isConnected else { conn.notConnected(); return }
                            a.run(conn)
                        } label: {
                            VStack(spacing: 5) {
                                Image(systemName: a.icon).font(.system(size: 19, weight: .medium))
                                Text(a.name).font(.system(size: 9.5, weight: .semibold, design: .rounded)).lineLimit(1).minimumScaleFactor(0.7)
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 62)
                        }
                        .buttonStyle(.neu(16, depth: 0.75))
                        .accessibilityLabel(a.name)
                    }
                }
                bookmarks
                if !store.data.urlHistory.isEmpty { recent }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .sheet(item: $editing) { b in
            BookmarkEditor(bookmark: b) { saved in
                if let i = store.data.bookmarks.firstIndex(where: { $0.id == saved.id }) {
                    store.data.bookmarks[i] = saved
                } else {
                    store.data.bookmarks.append(saved)
                }
                toasts.show("Saved \(saved.name)", .success)
            }
            .environment(\.pal, p)
            .presentationDetents([.medium])
        }
    }

    private var addressBar: some View {
        HStack(spacing: 10) {
            HStack(spacing: 10) {
                Image(systemName: "globe").foregroundStyle(addressFocus ? p.on : p.dim)
                TextField("Search or type a URL", text: $address)
                    .focused($addressFocus)
                    .keyboardType(.webSearch)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.go)
                    .onSubmit { go(address) }
                    .foregroundStyle(p.text)
            }
            .padding(.horizontal, 14)
            .frame(height: 48)
            .well(Capsule())
            .overlay(GlowRing(shape: Capsule(), on: addressFocus))

            Button { go(address) } label: {
                ZStack {
                    if opening { Spinner(size: 20) } else { Image(systemName: "arrow.up.right").font(.system(size: 16, weight: .bold)) }
                }
                .frame(width: 48, height: 48)
            }
            .buttonStyle(.neuCircle(active: !address.isEmpty, depth: 0.8))
            .disabled(address.trimmingCharacters(in: .whitespaces).isEmpty || opening)
            .accessibilityLabel("Open on laptop")
        }
    }

    private var bookmarks: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Caption("Bookmarks")
                Spacer()
                Button {
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.75)) { editMode.toggle() }
                } label: {
                    Image(systemName: editMode ? "checkmark" : "pencil").font(.system(size: 13, weight: .bold)).frame(width: 36, height: 36)
                }
                .buttonStyle(.neuCircle(active: editMode, depth: 0.6))
                .accessibilityLabel(editMode ? "Done editing" : "Edit bookmarks")
            }
            FlowLayout(spacing: 10) {
                ForEach(store.data.bookmarks) { b in
                    Button {
                        if editMode { editing = b } else { go(b.url) }
                    } label: {
                        HStack(spacing: 8) {
                            Image(systemName: editMode ? "square.and.pencil" : "bookmark.fill").font(.system(size: 12))
                                .foregroundStyle(editMode ? p.accent : p.dim)
                            Text(b.name).font(.system(.subheadline, design: .rounded).weight(.medium))
                        }
                        .padding(.horizontal, 16)
                        .frame(height: 42)
                    }
                    .buttonStyle(.neuCapsule(depth: 0.7))
                    .overlay(alignment: .topTrailing) {
                        if editMode {
                            Button { delete(b) } label: {
                                Image(systemName: "xmark.circle.fill").font(.system(size: 18)).foregroundStyle(p.bad)
                                    .background(Circle().fill(p.bgBottom))
                            }
                            .offset(x: 6, y: -6)
                            .transition(.scale)
                            .accessibilityLabel("Delete \(b.name)")
                        }
                    }
                    .rotationEffect(.degrees(editMode ? 1.5 : 0))
                    .animation(editMode ? .easeInOut(duration: 0.14).repeatForever(autoreverses: true) : .default, value: editMode)
                }
                Button { editing = Bookmark(name: "", url: "https://") } label: {
                    Label("Add", systemImage: "plus").font(.label).padding(.horizontal, 16).frame(height: 42)
                }
                .buttonStyle(.neuCapsule(active: true, depth: 0.7))
            }
        }
    }

    private var recent: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Caption("Recent")
                Spacer()
                Button("Clear") {
                    let old = store.data.urlHistory
                    store.data.urlHistory = []
                    toasts.show("Cleared recent links", .info) { store.data.urlHistory = old }
                }
                .font(.label).foregroundStyle(p.on)
            }
            ForEach(store.data.urlHistory.prefix(12), id: \.self) { u in
                HStack(spacing: 10) {
                    Image(systemName: "clock.arrow.circlepath").foregroundStyle(p.dim)
                    Text(u).font(.subheadline).foregroundStyle(p.text).lineLimit(1).truncationMode(.middle)
                    Spacer()
                    Button { store.data.urlHistory.removeAll { $0 == u } } label: {
                        Image(systemName: "xmark").font(.caption.weight(.bold)).foregroundStyle(p.dim).frame(width: 30, height: 30)
                    }
                    .accessibilityLabel("Remove")
                }
                .contentShape(Rectangle())
                .onTapGesture { go(u) }
            }
        }
        .card()
    }

    private func delete(_ b: Bookmark) {
        guard let i = store.data.bookmarks.firstIndex(of: b) else { return }
        store.data.bookmarks.remove(at: i)
        toasts.show("Deleted \(b.name)", .info) {
            store.data.bookmarks.insert(b, at: min(i, store.data.bookmarks.count))
        }
    }

    static func normalize(_ raw: String) -> String? {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return nil }
        if s.contains(" ") || !s.contains(".") {
            let q = s.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? s
            return "https://www.google.com/search?q=\(q)"
        }
        let full = s.lowercased().hasPrefix("http://") || s.lowercased().hasPrefix("https://") ? s : "https://" + s
        guard let u = URL(string: full), u.host != nil else { return nil }
        return full
    }

    private func go(_ raw: String) {
        guard let u = Self.normalize(raw) else {
            toasts.show("That doesn't look like a web address", .warn)
            return
        }
        guard conn.isConnected else { conn.notConnected(); return }
        opening = true
        conn.openURL(u) { ok in
            opening = false
            guard ok else { return }
            toasts.show("Opened on \(conn.displayName)", .success)
            var h = store.data.urlHistory.filter { $0 != u }
            h.insert(u, at: 0)
            store.data.urlHistory = Array(h.prefix(30))
            if raw == address {
                address = ""
                addressFocus = false
            }
        }
    }
}

struct BookmarkEditor: View {
    @Environment(\.pal) private var p
    @Environment(\.dismiss) private var dismiss
    @State var bookmark: Bookmark
    let save: (Bookmark) -> Void

    private var valid: Bool {
        !bookmark.name.trimmingCharacters(in: .whitespaces).isEmpty && WebScreen.normalize(bookmark.url) != nil && bookmark.url.contains(".")
    }

    var body: some View {
        VStack(spacing: 16) {
            Text(bookmark.name.isEmpty ? "New bookmark" : "Edit bookmark")
                .font(.system(.title3, design: .rounded).weight(.semibold)).foregroundStyle(p.text)
            field("Name", text: $bookmark.name)
            field("https://example.com", text: $bookmark.url)
                .keyboardType(.URL)
            if !bookmark.url.isEmpty && !valid {
                Text("Needs a name and a web address like youtube.com").font(.caption).foregroundStyle(p.bad)
            }
            HStack(spacing: 12) {
                Button("Cancel") { dismiss() }
                    .frame(maxWidth: .infinity).frame(height: 46)
                    .buttonStyle(.neuCapsule(depth: 0.7))
                Button("Save") {
                    var b = bookmark
                    b.name = b.name.trimmingCharacters(in: .whitespaces)
                    b.url = WebScreen.normalize(b.url) ?? b.url
                    save(b)
                    dismiss()
                }
                .frame(maxWidth: .infinity).frame(height: 46)
                .buttonStyle(.neuCapsule(active: valid, depth: 0.7))
                .disabled(!valid)
            }
            .font(.label)
            Spacer()
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(p.bg.ignoresSafeArea())
    }

    private func field(_ prompt: String, text: Binding<String>) -> some View {
        TextField(prompt, text: text)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .foregroundStyle(p.text)
            .padding(.horizontal, 16)
            .frame(height: 48)
            .well(Capsule())
    }
}

// Wrapping row of chips.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 360
        var x: CGFloat = 0, y: CGFloat = 0, rowH: CGFloat = 0, maxX: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > 0 && x + s.width > width {
                x = 0
                y += rowH + spacing
                rowH = 0
            }
            x += s.width + spacing
            maxX = max(maxX, x - spacing)
            rowH = max(rowH, s.height)
        }
        return CGSize(width: min(maxX, width), height: y + rowH)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, rowH: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > bounds.minX && x + s.width > bounds.maxX {
                x = bounds.minX
                y += rowH + spacing
                rowH = 0
            }
            v.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(s))
            x += s.width + spacing
            rowH = max(rowH, s.height)
        }
    }
}
