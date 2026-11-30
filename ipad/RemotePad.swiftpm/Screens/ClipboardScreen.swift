import SwiftUI
import UIKit

struct ClipboardScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    @EnvironmentObject private var toasts: Toasts
    @EnvironmentObject private var transfers: Transfers

    enum Filter: String, CaseIterable { case all = "All", sent = "Sent", received = "Received", pinned = "Pinned" }
    @State private var filter: Filter = .all
    @State private var query = ""
    @State private var draft = ""
    @State private var expanded: UUID?
    @State private var fetching = false
    @State private var sending = false
    @State private var pulled = 0
    @State private var pushed = 0
    @State private var share: ShareItem?
    @State private var confirmClear = false

    private var items: [ClipItem] {
        let q = query.trimmingCharacters(in: .whitespaces)
        return store.data.clips.filter { c in
            let f: Bool
            switch filter {
            case .all: f = true
            case .sent: f = c.dir == .toLaptop
            case .received: f = c.dir == .fromLaptop
            case .pinned: f = c.pinned
            }
            return f && (q.isEmpty || c.text.localizedCaseInsensitiveContains(q))
        }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                HStack(spacing: 14) {
                    toLaptopCard
                    fromLaptopCard
                }
                composer
                imageCard
                ToggleRow(title: "Receive laptop copies", detail: "Anything you copy on the laptop lands in this history",
                          icon: "arrow.down.doc", isOn: $store.data.settings.clipAutoReceive)
                    .card(18, padding: 14)
                if store.settings.clipAutoReceive {
                    ToggleRow(title: "Also copy to this phone", detail: "Put received text straight on the phone clipboard",
                              icon: "iphone", isOn: $store.data.settings.clipAutoCopy)
                        .card(18, padding: 14)
                        .transition(.opacity.combined(with: .move(edge: .top)))
                }
                history
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
            .animation(.spring(response: 0.4, dampingFraction: 0.85), value: store.settings.clipAutoReceive)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .sheet(item: $share) { ShareSheet(url: $0.url) }
        .confirmationDialog("Clear clipboard history?", isPresented: $confirmClear, titleVisibility: .visible) {
            Button("Clear unpinned items", role: .destructive) { clearAll() }
        } message: {
            Text("Pinned items are kept. You can undo for a few seconds.")
        }
    }

    // MARK: cards

    private var toLaptopCard: some View {
        VStack(spacing: 12) {
            Image(systemName: "iphone.and.arrow.forward")
                .font(.system(size: 34, weight: .light))
                .foregroundStyle(p.on)
                .shadow(color: p.dark ? p.glow.opacity(0.6) : .clear, radius: 8)
                .symbolEffect(.bounce.up, value: pushed)
                .frame(height: 44)
            Text("Copy to laptop").font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.text)
            if sending {
                Spinner(size: 26).frame(height: 34)
            } else {
                // PasteButton reads the phone clipboard without the iOS "Allow Paste" prompt.
                PasteButton(payloadType: String.self) { strings in
                    let s = strings.first ?? ""
                    Task { @MainActor in push(s) }
                }
                .buttonBorderShape(.capsule)
                .labelStyle(.titleAndIcon)
                .tint(p.accent)
                .frame(height: 34)
            }
            HStack(spacing: 6) {
                Text("then paste").font(.caption).foregroundStyle(p.dim)
                GlowToggle(isOn: $store.data.settings.pasteAfterSend).scaleEffect(0.8)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity)
        .raised(24)
    }

    private var fromLaptopCard: some View {
        Button(action: pull) {
            VStack(spacing: 12) {
                Image(systemName: "desktopcomputer.and.arrow.down")
                    .font(.system(size: 34, weight: .light))
                    .foregroundStyle(p.on)
                    .shadow(color: p.dark ? p.glow.opacity(0.6) : .clear, radius: 8)
                    .symbolEffect(.bounce.down, value: pulled)
                    .frame(height: 44)
                Text("Copy from laptop").font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.text)
                ZStack {
                    if fetching { Spinner(size: 26) } else {
                        Text("Get").font(.label).foregroundStyle(p.on).padding(.horizontal, 18).padding(.vertical, 7).raised(Capsule(), glow: true, depth: 0.5)
                    }
                }
                .frame(height: 34)
                Text("to this phone").font(.caption).foregroundStyle(p.dim).frame(height: 32)
            }
            .padding(14)
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.neu(24))
        .disabled(fetching)
    }

    // Images go over the file channel; iOS asks before RemotePad reads the phone clipboard.
    private var imageCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Caption("Images")
            HStack(spacing: 12) {
                imageButton("photo.on.rectangle.angled", "Send image", "Phone clipboard to laptop", busy: clipBusy(.up)) { sendImage() }
                imageButton("photo", "Get image", "Laptop clipboard to phone", busy: clipBusy(.down)) { getImage() }
            }
        }
        .card(22, padding: 14)
    }

    private func imageButton(_ icon: String, _ title: String, _ sub: String, busy: Bool, run: @escaping () -> Void) -> some View {
        Button(action: run) {
            HStack(spacing: 12) {
                ZStack {
                    if busy {
                        Spinner(size: 22)
                    } else {
                        Image(systemName: icon)
                            .font(.system(size: 22, weight: .light))
                            .foregroundStyle(p.on)
                            .shadow(color: p.dark ? p.glow.opacity(0.6) : .clear, radius: 6)
                    }
                }
                .frame(width: 34, height: 34)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.text)
                    Text(sub).font(.caption2).foregroundStyle(p.dim).lineLimit(2)
                }
                Spacer(minLength: 0)
            }
            .padding(12)
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.neu(18, depth: 0.8))
        .disabled(busy)
    }

    private func clipBusy(_ d: TransferRecord.Dir) -> Bool {
        transfers.jobs.contains { $0.isClip && $0.dir == d }
    }

    private func sendImage() {
        guard conn.isConnected else { conn.notConnected(); return }
        guard UIPasteboard.general.hasImages, let img = UIPasteboard.general.image else {
            toasts.show("The phone clipboard has no image. Copy a photo or screenshot first.", .warn)
            return
        }
        transfers.clipImageUp(img)
        toasts.show("Sending the image to \(conn.displayName)", .info)
        Haptics.tap()
    }

    private func getImage() {
        guard conn.isConnected else { conn.notConnected(); return }
        transfers.clipImageDown()
        Haptics.tap()
    }

    private var composer: some View {
        HStack(spacing: 10) {
            KeyField(prompt: "Type text to send to the laptop", text: $draft, multiline: true)
                .lineLimit(1...4)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 16)
                .padding(.vertical, 13)
                .well(22)
            Button { push(draft, clearDraft: true) } label: {
                Image(systemName: "paperplane.fill").font(.system(size: 16, weight: .semibold)).frame(width: 48, height: 48)
            }
            .buttonStyle(.neuCircle(active: !draft.isEmpty, depth: 0.8))
            .disabled(draft.isEmpty || sending)
            .accessibilityLabel("Send to laptop clipboard")
        }
    }

    // MARK: history

    private var history: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Caption("History · \(store.data.clips.count)")
                Spacer()
                Menu {
                    Button("CSV spreadsheet") { export("csv") }
                    Button("Plain text") { export("txt") }
                    Button("PDF") { export("pdf") }
                } label: {
                    Image(systemName: "square.and.arrow.up").font(.system(size: 14, weight: .bold)).frame(width: 38, height: 38)
                        .raised(Circle(), depth: 0.6)
                }
                .disabled(store.data.clips.isEmpty)
                .accessibilityLabel("Export history")
                Button { confirmClear = true } label: {
                    Image(systemName: "trash").font(.system(size: 14, weight: .bold)).frame(width: 38, height: 38)
                }
                .buttonStyle(.neuCircle(depth: 0.6))
                .disabled(store.data.clips.isEmpty)
                .accessibilityLabel("Clear history")
            }
            .foregroundStyle(p.text)
            SearchField(prompt: "Search clipboard history", text: $query)
            NeuSegmented(items: Filter.allCases, selection: $filter, title: { $0.rawValue })

            if items.isEmpty {
                EmptyState(icon: "doc.on.clipboard", title: store.data.clips.isEmpty ? "Nothing yet" : "No matches",
                           message: store.data.clips.isEmpty ? "Text you send or receive shows up here, saved on this phone." : "Try another search or filter.")
                    .frame(maxWidth: .infinity)
            } else {
                LazyVStack(spacing: 12) {
                    ForEach(items) { c in row(c) }
                }
            }
        }
    }

    private func row(_ c: ClipItem) -> some View {
        let open = expanded == c.id
        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: c.dir == .toLaptop ? "arrow.up.right" : "arrow.down.left")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(c.dir == .toLaptop ? p.accent : p.good)
                    .frame(width: 30, height: 30)
                    .raised(Circle(), depth: 0.5)
                VStack(alignment: .leading, spacing: 4) {
                    Text(c.text).font(.system(.subheadline, design: .rounded)).foregroundStyle(p.text).lineLimit(open ? 12 : 3)
                    Text("\(c.dir == .toLaptop ? "Sent to" : "From") \(c.laptop ?? "laptop") · \(Fmt.ago(c.date))")
                        .font(.caption2).foregroundStyle(p.dim)
                }
                Spacer(minLength: 0)
                if c.pinned { Image(systemName: "pin.fill").font(.caption).foregroundStyle(p.accent) }
            }
            if open {
                HStack(spacing: 8) {
                    small("doc.on.doc", "Copy") {
                        UIPasteboard.general.string = c.text
                        toasts.show("Copied to phone", .success)
                    }
                    small("paperplane", "Send") { push(c.text) }
                    small(c.pinned ? "pin.slash" : "pin", c.pinned ? "Unpin" : "Pin") { togglePin(c) }
                    small("square.and.arrow.up", "Share") { shareOne(c) }
                    small("trash", "Delete") { remove(c) }
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .raised(18, depth: 0.8)
        .contentShape(Rectangle())
        .onTapGesture {
            withAnimation(.spring(response: 0.35, dampingFraction: 0.82)) { expanded = open ? nil : c.id }
            Haptics.tick()
        }
    }

    private func small(_ icon: String, _ name: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            VStack(spacing: 3) {
                Image(systemName: icon).font(.system(size: 14))
                Text(name).font(.system(size: 9.5, weight: .semibold, design: .rounded))
            }
            .frame(maxWidth: .infinity)
            .frame(height: 46)
        }
        .buttonStyle(.neu(12, depth: 0.6))
    }

    // MARK: actions

    private func push(_ s: String, clearDraft: Bool = false) {
        guard !s.isEmpty else {
            toasts.show("The phone clipboard has no text", .warn)
            return
        }
        guard conn.isConnected else { conn.notConnected(); return }
        sending = true
        conn.clipSend(s, paste: store.settings.pasteAfterSend) { ok in
            sending = false
            if ok {
                pushed += 1
                if clearDraft { draft = "" }
            }
        }
    }

    private func pull() {
        guard conn.isConnected else { conn.notConnected(); return }
        fetching = true
        conn.clipFetch { s in
            fetching = false
            guard let s else { return }
            if s.isEmpty {
                toasts.show("The laptop clipboard has no text", .info)
            } else {
                UIPasteboard.general.string = s
                pulled += 1
                toasts.show("Copied \(s.count) characters to this phone", .success)
            }
        }
    }

    private func togglePin(_ c: ClipItem) {
        guard let i = store.data.clips.firstIndex(where: { $0.id == c.id }) else { return }
        store.data.clips[i].pinned.toggle()
    }

    private func remove(_ c: ClipItem) {
        guard let i = store.data.clips.firstIndex(where: { $0.id == c.id }) else { return }
        withAnimation { _ = store.data.clips.remove(at: i) }
        toasts.show("Deleted from history", .info) {
            store.data.clips.insert(c, at: min(i, store.data.clips.count))
        }
    }

    private func clearAll() {
        let old = store.data.clips
        withAnimation { store.data.clips = old.filter(\.pinned) }
        toasts.show("Cleared \(old.count - store.data.clips.count) items", .info) { store.data.clips = old }
    }

    private func shareOne(_ c: ClipItem) {
        if let url = Exporter.write(Data(c.text.utf8), name: "remotepad-clip-\(Fmt.day(c.date)).txt") {
            share = ShareItem(url: url)
        }
    }

    private func export(_ kind: String) {
        let list = items.isEmpty ? store.data.clips : items
        let name = "remotepad-clipboard-\(Fmt.day())"
        let url: URL?
        switch kind {
        case "csv":
            let rows = [["time", "direction", "laptop", "pinned", "text"]] + list.map {
                [Fmt.stamp($0.date), $0.dir == .toLaptop ? "sent" : "received", $0.laptop ?? "", $0.pinned ? "yes" : "no", $0.text]
            }
            url = Exporter.write(Exporter.csv(rows), name: name + ".csv")
        case "pdf":
            let blocks = list.map { "\(Fmt.stamp($0.date))  \($0.dir == .toLaptop ? "sent to" : "from") \($0.laptop ?? "laptop")\n\($0.text)" }
            url = Exporter.write(Exporter.pdf(title: "RemotePad clipboard history", blocks: blocks), name: name + ".pdf")
        default:
            let text = list.map { "[\(Fmt.stamp($0.date))] \($0.dir == .toLaptop ? "sent" : "received")\n\($0.text)" }.joined(separator: "\n\n")
            url = Exporter.write(Data(text.utf8), name: name + ".txt")
        }
        if let url {
            share = ShareItem(url: url)
        } else {
            toasts.show("Couldn't create the export file", .error)
        }
    }
}
