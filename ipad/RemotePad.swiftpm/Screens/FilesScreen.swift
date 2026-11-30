import SwiftUI
import PhotosUI
import QuickLook
import UniformTypeIdentifiers

struct FilesScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    @EnvironmentObject private var toasts: Toasts
    @EnvironmentObject private var transfers: Transfers

    enum Tab: String, CaseIterable { case send = "Send", laptop = "Laptop", history = "History" }
    @AppStorage("filesTab") private var tab: Tab = .send
    @State private var preview: URL?
    @State private var share: ShareItem?

    var body: some View {
        VStack(spacing: 12) {
            NeuSegmented(items: Tab.allCases, selection: $tab, title: { $0.rawValue })
                .padding(.horizontal, 16)
            if !transfers.jobs.isEmpty {
                ActiveTransfers()
                    .padding(.horizontal, 16)
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
            ZStack {
                switch tab {
                case .send: SendFiles()
                case .laptop: LaptopBrowser()
                case .history: TransferHistory(preview: $preview, share: $share)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .animation(.spring(response: 0.4, dampingFraction: 0.85), value: transfers.jobs.count)
        .quickLookPreview($preview)
        .sheet(item: $share) { ShareSheet(url: $0.url) }
    }
}

func fileIcon(_ name: String, dir: Bool = false) -> String {
    if dir { return "folder.fill" }
    switch (name as NSString).pathExtension.lowercased() {
    case "jpg", "jpeg", "png", "heic", "gif", "webp", "bmp", "tif", "tiff": return "photo"
    case "mov", "mp4", "m4v", "avi", "mkv", "webm": return "film"
    case "mp3", "wav", "m4a", "aac", "flac", "ogg": return "music.note"
    case "pdf": return "doc.richtext"
    case "zip", "rar", "7z", "gz", "tar": return "doc.zipper"
    case "doc", "docx", "txt", "rtf", "md": return "doc.text"
    case "xls", "xlsx", "csv": return "tablecells"
    case "ppt", "pptx", "key": return "rectangle.on.rectangle"
    case "exe", "msi", "bat", "cmd", "ps1": return "gearshape.2"
    default: return "doc"
    }
}

// MARK: - In-flight transfers

struct ActiveTransfers: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var transfers: Transfers

    var body: some View {
        VStack(spacing: 10) {
            ForEach(transfers.jobs) { j in
                HStack(spacing: 12) {
                    Image(systemName: j.dir == .up ? "arrow.up.circle.fill" : "arrow.down.circle.fill")
                        .font(.system(size: 22))
                        .foregroundStyle(j.dir == .up ? p.accent : p.good)
                        .symbolEffect(.pulse, isActive: j.running)
                    VStack(alignment: .leading, spacing: 5) {
                        Text(j.name).font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.text).lineLimit(1)
                        if j.running {
                            Bar(value: j.size > 0 ? j.done / j.size : 0)
                            Text("\(Fmt.bytes(j.done)) of \(Fmt.bytes(j.size)) · \(Fmt.rate(j.speed))")
                                .font(.caption2).monospacedDigit().foregroundStyle(p.dim)
                        } else {
                            Text("Waiting · \(Fmt.bytes(j.size))").font(.caption2).foregroundStyle(p.dim)
                        }
                    }
                    Button { transfers.cancel(j.id) } label: {
                        Image(systemName: "xmark").font(.system(size: 12, weight: .bold)).frame(width: 34, height: 34)
                    }
                    .buttonStyle(.neuCircle(depth: 0.5))
                    .accessibilityLabel("Cancel \(j.name)")
                }
            }
        }
        .card(18, padding: 14)
    }
}

// MARK: - Send

struct SendFiles: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    @EnvironmentObject private var toasts: Toasts
    @EnvironmentObject private var transfers: Transfers
    @State private var picks: [PhotosPickerItem] = []
    @State private var importing = false
    @State private var preparing = 0

    private var recent: [TransferRecord] {
        Array(store.data.transfers.filter { $0.dir == .up && $0.state == .done && $0.clip != true }.prefix(6))
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                HStack(spacing: 14) {
                    PhotosPicker(selection: $picks, maxSelectionCount: 30, matching: .any(of: [.images, .videos])) {
                        card("photo.on.rectangle.angled", "Photos and videos", preparing > 0 ? "Preparing \(preparing)..." : "From your library")
                    }
                    .buttonStyle(.neu(24))
                    Button { importing = true } label: {
                        card("folder", "Files", "From the Files app")
                    }
                    .buttonStyle(.neu(24))
                }
                .disabled(!conn.isConnected)
                .opacity(conn.isConnected ? 1 : 0.5)

                Button { conn.screenshot() } label: {
                    HStack(spacing: 14) {
                        ZStack {
                            if conn.shooting {
                                Spinner(size: 26)
                            } else {
                                Image(systemName: "camera.viewfinder")
                                    .font(.system(size: 28, weight: .light))
                                    .foregroundStyle(p.on)
                                    .shadow(color: p.dark ? p.glow.opacity(0.6) : .clear, radius: 8)
                            }
                        }
                        .frame(width: 44, height: 44)
                        VStack(alignment: .leading, spacing: 3) {
                            Text("Laptop screenshot").font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.text)
                            Text("Captures every screen and sends the PNG to this device").font(.caption).foregroundStyle(p.dim)
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(p.dim)
                    }
                    .padding(.horizontal, 18)
                    .padding(.vertical, 16)
                }
                .buttonStyle(.neu(24))
                .disabled(conn.shooting)
                .opacity(conn.isConnected ? 1 : 0.5)

                Text(conn.isConnected
                     ? "Files land in Downloads\\RemotePad on \(conn.displayName). Keep RemotePad open until they finish."
                     : "Connect to a laptop to send files.")
                    .font(.footnote).foregroundStyle(p.dim).multilineTextAlignment(.center)

                if !recent.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Caption("Recently sent")
                        ForEach(recent) { r in
                            HStack(spacing: 12) {
                                Image(systemName: fileIcon(r.name)).foregroundStyle(p.on).frame(width: 28)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(r.name).font(.subheadline).foregroundStyle(p.text).lineLimit(1)
                                    Text("\(Fmt.bytes(r.size)) · \(Fmt.ago(r.date))").font(.caption2).foregroundStyle(p.dim)
                                }
                                Spacer()
                                if r.remotePath != nil {
                                    laptopButton("folder", "Show in folder", "file.reveal", r)
                                    laptopButton("arrow.up.forward.app", "Open on laptop", "file.open", r)
                                }
                            }
                        }
                    }
                    .card()
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .scrollIndicators(.hidden)
        .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            switch result {
            case .success(let urls): transfers.upload(urls)
            case .failure(let e): toasts.show("Couldn't open those files: \(e.localizedDescription)", .error)
            }
        }
        .onChange(of: picks) { _, items in
            guard !items.isEmpty else { return }
            picks = []
            preparing = items.count
            Task {
                var failed = 0
                for item in items {
                    if let f = try? await item.loadTransferable(type: PickedFile.self) {
                        transfers.uploadStaged(f.url)
                    } else {
                        failed += 1
                    }
                    preparing -= 1
                }
                if failed > 0 { toasts.show("\(failed) item\(failed == 1 ? "" : "s") couldn't be read from Photos", .warn) }
            }
        }
    }

    private func card(_ icon: String, _ title: String, _ sub: String) -> some View {
        VStack(spacing: 10) {
            Image(systemName: icon)
                .font(.system(size: 32, weight: .light))
                .foregroundStyle(p.on)
                .shadow(color: p.dark ? p.glow.opacity(0.6) : .clear, radius: 8)
                .frame(height: 40)
            Text(title).font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.text)
            Text(sub).font(.caption).foregroundStyle(p.dim)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 22)
    }

    private func laptopButton(_ icon: String, _ label: String, _ t: String, _ r: TransferRecord) -> some View {
        Button {
            conn.request(t, ["root": r.remoteRoot ?? "received", "path": r.remotePath ?? r.name]) { reply in
                if case .fail(let msg) = reply { toasts.show(msg, .error) } else { Haptics.success() }
            }
        } label: {
            Image(systemName: icon).font(.system(size: 13, weight: .semibold)).frame(width: 34, height: 34)
        }
        .buttonStyle(.neuCircle(depth: 0.5))
        .accessibilityLabel(label)
    }
}

// MARK: - Browse the laptop

struct LaptopBrowser: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var toasts: Toasts
    @EnvironmentObject private var transfers: Transfers

    struct Entry: Identifiable, Hashable {
        let name: String
        let dir: Bool
        let size: Double
        let mod: String?
        var id: String { name }
    }

    struct Root: Hashable {
        let id: String
        let name: String
    }

    @State private var roots: [Root] = []
    @State private var root: String?
    @State private var path: [String] = []
    @State private var items: [Entry] = []
    @State private var more = false
    @State private var loading = false
    @State private var error: String?
    @State private var picked: Entry?

    private static let fallbackRoots = [
        Root(id: "desktop", name: "Desktop"), Root(id: "documents", name: "Documents"), Root(id: "downloads", name: "Downloads"),
        Root(id: "pictures", name: "Pictures"), Root(id: "videos", name: "Videos"), Root(id: "music", name: "Music"),
        Root(id: "received", name: "From RemotePad")
    ]

    var body: some View {
        VStack(spacing: 10) {
            breadcrumb
            ZStack {
                if !conn.isConnected {
                    EmptyState(icon: "laptopcomputer", title: "Not connected", message: "Connect to browse the laptop's folders.")
                } else if let error {
                    EmptyState(icon: "exclamationmark.triangle", title: "Can't open this folder", message: error, action: "Try again") { load() }
                } else if loading && items.isEmpty && root != nil {
                    LoadingOverlay(text: "Reading folder...")
                } else if root == nil {
                    rootGrid
                } else if items.isEmpty {
                    EmptyState(icon: "folder", title: "Empty folder", message: "Nothing here, or only hidden files.")
                } else {
                    list
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .onAppear { if roots.isEmpty { loadRoots() } }
        .onChange(of: conn.phase) { _, ph in if ph == .connected { loadRoots(); if root != nil { load() } } }
        .confirmationDialog(picked?.name ?? "", isPresented: Binding(get: { picked != nil }, set: { if !$0 { picked = nil } }),
                            titleVisibility: .visible, presenting: picked) { e in
            Button("Download to this device") { get(e) }
            Button("Open on laptop") { remote("file.open", e) }
            Button("Show in folder on laptop") { remote("file.reveal", e) }
        } message: { e in
            Text(Fmt.bytes(e.size))
        }
    }

    private var rel: String { path.joined(separator: "/") }

    private var breadcrumb: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                crumb("Laptop", icon: "laptopcomputer", on: root == nil) {
                    root = nil
                    path = []
                    items = []
                    error = nil
                }
                if let root {
                    Image(systemName: "chevron.right").font(.caption2.weight(.bold)).foregroundStyle(p.dim)
                    crumb(roots.first { $0.id == root }?.name ?? root.capitalized, on: path.isEmpty) {
                        path = []
                        load()
                    }
                    ForEach(path.indices, id: \.self) { i in
                        Image(systemName: "chevron.right").font(.caption2.weight(.bold)).foregroundStyle(p.dim)
                        crumb(path[i], on: i == path.count - 1) {
                            path = Array(path.prefix(i + 1))
                            load()
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 4)
        }
    }

    private func crumb(_ title: String, icon: String? = nil, on: Bool, run: @escaping () -> Void) -> some View {
        Button(action: run) {
            HStack(spacing: 6) {
                if let icon { Image(systemName: icon) }
                Text(title).lineLimit(1)
            }
            .font(.label)
            .padding(.horizontal, 12)
            .frame(height: 34)
        }
        .buttonStyle(.neuCapsule(active: on, depth: 0.5))
    }

    private var rootGrid: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: 14)], spacing: 14) {
                ForEach(roots, id: \.self) { r in
                    Button {
                        root = r.id
                        path = []
                        load()
                    } label: {
                        VStack(spacing: 10) {
                            Image(systemName: rootIcon(r.id)).font(.system(size: 28, weight: .light)).foregroundStyle(p.on)
                                .shadow(color: p.dark ? p.glow.opacity(0.5) : .clear, radius: 6)
                            Text(r.name).font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.text)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 22)
                    }
                    .buttonStyle(.neu(20))
                }
            }
            .padding(16)
        }
        .scrollIndicators(.hidden)
    }

    private func rootIcon(_ id: String) -> String {
        switch id {
        case "desktop": return "menubar.dock.rectangle"
        case "documents": return "doc.on.doc"
        case "downloads": return "arrow.down.circle"
        case "pictures": return "photo.on.rectangle"
        case "videos": return "film"
        case "music": return "music.note"
        case "received": return "tray.and.arrow.down"
        default: return "folder"
        }
    }

    private var list: some View {
        ScrollView {
            LazyVStack(spacing: 8) {
                ForEach(items) { e in
                    Button {
                        if e.dir {
                            path.append(e.name)
                            load()
                        } else {
                            picked = e
                        }
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: fileIcon(e.name, dir: e.dir))
                                .font(.system(size: 18))
                                .foregroundStyle(e.dir ? p.accent : p.on)
                                .frame(width: 30)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(e.name).font(.system(.subheadline, design: .rounded)).foregroundStyle(p.text).lineLimit(1)
                                if !e.dir {
                                    Text(Fmt.bytes(e.size)).font(.caption2).foregroundStyle(p.dim)
                                }
                            }
                            Spacer()
                            Image(systemName: e.dir ? "chevron.right" : "arrow.down.circle")
                                .font(.system(size: 14, weight: .semibold)).foregroundStyle(p.dim)
                        }
                        .padding(.horizontal, 14)
                        .frame(height: 54)
                    }
                    .buttonStyle(.neu(14, depth: 0.6))
                }
                if more {
                    Text("Showing the first 2000 items.").font(.caption).foregroundStyle(p.dim).padding(.top, 6)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .refreshable { load() }
    }

    private func loadRoots() {
        guard conn.isConnected else { return }
        conn.request("fs.roots") { r in
            if case .ok(let obj) = r, let list = obj["items"] as? [[String: Any]] {
                let parsed = list.compactMap { d -> Root? in
                    guard let id = d["id"] as? String else { return nil }
                    return Root(id: id, name: d["name"] as? String ?? id.capitalized)
                }
                roots = parsed.isEmpty ? Self.fallbackRoots : parsed
            } else {
                roots = Self.fallbackRoots
            }
        }
        if roots.isEmpty { roots = Self.fallbackRoots }
    }

    private func load() {
        guard let root, conn.isConnected else { return }
        loading = true
        error = nil
        let want = rel
        conn.request("fs.list", ["root": root, "path": want], timeout: 15) { r in
            guard want == rel else { return }
            loading = false
            switch r {
            case .ok(let obj):
                items = (obj["items"] as? [[String: Any]] ?? []).compactMap { d in
                    guard let n = d["name"] as? String else { return nil }
                    return Entry(name: n, dir: d["dir"] as? Bool ?? false, size: (d["size"] as? NSNumber)?.doubleValue ?? 0, mod: d["mod"] as? String)
                }
                more = obj["more"] as? Bool ?? false
            case .fail(let msg):
                items = []
                error = msg
            }
        }
    }

    private func full(_ e: Entry) -> String { (path + [e.name]).joined(separator: "/") }

    private func get(_ e: Entry) {
        guard let root else { return }
        transfers.download(root: root, path: full(e), name: e.name, size: e.size)
    }

    private func remote(_ t: String, _ e: Entry) {
        guard let root else { return }
        conn.request(t, ["root": root, "path": full(e)]) { r in
            if case .fail(let msg) = r { toasts.show(msg, .error) } else { Haptics.success() }
        }
    }
}

// MARK: - History

struct TransferHistory: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    @EnvironmentObject private var toasts: Toasts
    @EnvironmentObject private var transfers: Transfers
    @Binding var preview: URL?
    @Binding var share: ShareItem?

    enum Filter: String, CaseIterable { case all = "All", sent = "Sent", received = "Received", failed = "Failed" }
    @State private var filter: Filter = .all
    @State private var query = ""
    @State private var open: UUID?

    private var items: [TransferRecord] {
        let q = query.trimmingCharacters(in: .whitespaces)
        return store.data.transfers.filter { r in
            let f: Bool
            switch filter {
            case .all: f = true
            case .sent: f = r.dir == .up
            case .received: f = r.dir == .down
            case .failed: f = r.state != .done
            }
            return f && (q.isEmpty || r.name.localizedCaseInsensitiveContains(q))
        }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 12) {
                HStack(spacing: 10) {
                    SearchField(prompt: "Search transfers", text: $query)
                    Button(action: export) {
                        Image(systemName: "square.and.arrow.up").font(.system(size: 14, weight: .bold)).frame(width: 46, height: 46)
                    }
                    .buttonStyle(.neuCircle(depth: 0.6))
                    .disabled(store.data.transfers.isEmpty)
                    .accessibilityLabel("Export history")
                }
                NeuSegmented(items: Filter.allCases, selection: $filter, title: { $0.rawValue })
                if items.isEmpty {
                    EmptyState(icon: "arrow.up.arrow.down.circle", title: store.data.transfers.isEmpty ? "No transfers yet" : "No matches",
                               message: store.data.transfers.isEmpty ? "Files you send or receive are listed here, kept on this device." : "Try another search or filter.")
                } else {
                    LazyVStack(spacing: 10) {
                        ForEach(items) { r in row(r) }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .scrollIndicators(.hidden)
    }

    private func row(_ r: TransferRecord) -> some View {
        let isOpen = open == r.id
        let local = transfers.localURL(r)
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                Image(systemName: r.state != .done ? "exclamationmark.circle" : (r.clip == true ? "photo.on.rectangle" : (r.dir == .up ? "arrow.up.circle" : "arrow.down.circle")))
                    .font(.system(size: 20))
                    .foregroundStyle(r.state != .done ? p.bad : (r.dir == .up ? p.accent : p.good))
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.name).font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.text).lineLimit(isOpen ? 3 : 1)
                    Text("\(Fmt.bytes(r.size)) · \(r.dir == .up ? "to" : "from") \(r.laptop ?? "laptop") · \(Fmt.ago(r.date))")
                        .font(.caption2).foregroundStyle(p.dim)
                    if let e = r.error, r.state == .failed {
                        Text(e).font(.caption2).foregroundStyle(p.bad).lineLimit(isOpen ? 4 : 1)
                    }
                }
                Spacer(minLength: 0)
            }
            if isOpen {
                HStack(spacing: 8) {
                    if let local {
                        small("eye", "Preview") { preview = local }
                        small("square.and.arrow.up", "Save/Share") { share = ShareItem(url: local) }
                    }
                    if r.state != .done {
                        small("arrow.clockwise", "Retry") { transfers.retry(r) }
                    }
                    if r.remoteRoot != nil && r.remotePath != nil && r.state == .done {
                        small("folder", "On laptop") {
                            conn.request("file.reveal", ["root": r.remoteRoot ?? "", "path": r.remotePath ?? ""]) { rep in
                                if case .fail(let m) = rep { toasts.show(m, .error) }
                            }
                        }
                    }
                    small("trash", "Remove") { transfers.delete(r) }
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .raised(18, depth: 0.8)
        .contentShape(Rectangle())
        .onTapGesture {
            withAnimation(.spring(response: 0.35, dampingFraction: 0.82)) { open = isOpen ? nil : r.id }
            Haptics.tick()
        }
    }

    private func small(_ icon: String, _ name: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            VStack(spacing: 3) {
                Image(systemName: icon).font(.system(size: 14))
                Text(name).font(.system(size: 9.5, weight: .semibold, design: .rounded)).lineLimit(1)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 46)
        }
        .buttonStyle(.neu(12, depth: 0.6))
    }

    private func export() {
        let rows = [["time", "direction", "name", "bytes", "laptop", "status", "error"]] + store.data.transfers.map {
            [Fmt.stamp($0.date), $0.dir == .up ? "sent" : "received", $0.name, String(Int64($0.size)), $0.laptop ?? "", $0.state.rawValue, $0.error ?? ""]
        }
        if let url = Exporter.write(Exporter.csv(rows), name: "remotepad-transfers-\(Fmt.day()).csv") {
            share = ShareItem(url: url)
        } else {
            toasts.show("Couldn't create the export file", .error)
        }
    }
}
