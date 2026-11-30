import SwiftUI
import UniformTypeIdentifiers

enum DeckPalette {
    static let names = ["orange", "red", "pink", "purple", "indigo", "blue", "teal", "green", "yellow", "gray"]

    static func color(_ n: String) -> Color {
        switch n {
        case "red": return Color(hex: 0xF06A5E)
        case "pink": return Color(hex: 0xF27BB5)
        case "purple": return Color(hex: 0xA77BF3)
        case "indigo": return Color(hex: 0x7A86F0)
        case "blue": return Color(hex: 0x4FA3F7)
        case "teal": return Color(hex: 0x3CC4B4)
        case "green": return Color(hex: 0x6CCB7E)
        case "yellow": return Color(hex: 0xF2C14E)
        case "gray": return Color(hex: 0x9AA0A8)
        default: return Color(hex: 0xF0913A)
        }
    }

    static let symbols = [
        "playpause.fill", "play.fill", "pause.fill", "forward.fill", "backward.fill", "stop.fill",
        "speaker.wave.2.fill", "speaker.slash.fill", "music.note", "headphones", "mic.fill", "mic.slash.fill",
        "video.fill", "film", "tv", "gamecontroller.fill", "camera.viewfinder", "camera.fill",
        "photo", "sun.max.fill", "moon.fill", "lightbulb.fill", "lock.fill", "lock.open.fill",
        "power", "bolt.fill", "scope", "cursorarrow.rays", "keyboard", "command",
        "return", "delete.left", "doc.on.doc", "doc.on.clipboard", "scissors", "arrow.uturn.backward",
        "magnifyingglass", "globe", "safari", "envelope.fill", "message.fill", "phone.fill",
        "calendar", "clock.fill", "timer", "folder.fill", "doc.text.fill", "terminal.fill",
        "rectangle.3.group", "menubar.dock.rectangle", "macwindow", "square.grid.2x2", "star.fill", "heart.fill",
        "flame.fill", "sparkles", "wand.and.stars", "bell.fill", "house.fill", "cup.and.saucer.fill",
        "briefcase.fill", "brain.head.profile", "chart.bar.fill", "paintbrush.fill", "printer.fill", "wifi"
    ]
}

// MARK: - Screen

struct DeckScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    @EnvironmentObject private var toasts: Toasts
    @ObservedObject private var runner = ActionRunner.shared

    enum Page: String, CaseIterable { case deck = "Deck", scenes = "Scenes" }
    @AppStorage("deckTab") private var tab: Page = .deck
    @AppStorage("deckCurrent") private var currentId = ""
    @AppStorage("deckSeeded") private var seeded = false
    @State private var editing = false
    @State private var editButton: DeckButton?
    @State private var editMacro: Macro?
    @State private var share: ShareItem?
    @State private var importing = false

    private var deckIndex: Int? {
        let decks = store.data.decks
        return decks.firstIndex { $0.id.uuidString == currentId } ?? (decks.isEmpty ? nil : 0)
    }

    private var deck: Deck? { deckIndex.map { store.data.decks[$0] } }

    var body: some View {
        VStack(spacing: 12) {
            NeuSegmented(items: Page.allCases, selection: $tab, title: { $0.rawValue })
                .frame(maxWidth: 360)
                .padding(.horizontal, 16)
            if tab == .deck { deckTab } else { scenesTab }
        }
        .padding(.bottom, 8)
        .animation(.spring(response: 0.4, dampingFraction: 0.85), value: tab)
        .onAppear(perform: setup)
        .onChange(of: conn.phase) { _, ph in if ph == .connected { loadMixIfNeeded() } }
        .sheet(item: $editButton) { b in
            DeckButtonEditor(button: b, isNew: !(deck?.buttons.contains { $0.id == b.id } ?? false),
                             save: { saveButton($0) }, remove: { deleteButton(b) })
                .environment(\.pal, p)
                .environmentObject(conn)
                .environmentObject(store)
                .environmentObject(toasts)
        }
        .sheet(item: $editMacro) { m in
            DeckMacroEditor(macro: m, isNew: !store.data.macros.contains { $0.id == m.id }, save: { saveMacro($0) })
                .environment(\.pal, p)
                .environmentObject(conn)
                .environmentObject(store)
                .environmentObject(toasts)
        }
        .sheet(item: $share) { s in ShareSheet(url: s.url) }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.json]) { r in importDeck(r) }
    }

    private func setup() {
        if !seeded {
            DeckSeed.fill(&store.data)
            seeded = true
        }
        loadMixIfNeeded()
    }

    private func loadMixIfNeeded() {
        guard conn.isConnected, conn.mix.isEmpty, let d = deck else { return }
        if d.buttons.contains(where: { $0.style == .knob && $0.knob == .mixer }) { conn.loadMix() }
    }

    // MARK: deck tab

    private var deckTab: some View {
        VStack(spacing: 12) {
            deckBar
            if let d = deck {
                if editing {
                    deckSettings(d).transition(.move(edge: .top).combined(with: .opacity))
                }
                grid(d)
            } else {
                EmptyState(icon: "square.grid.3x3.square", title: "No decks",
                           message: "A deck is a board of your own buttons: shortcuts, apps, scenes and knobs.",
                           action: "New deck") { addDeck() }
                    .frame(maxHeight: .infinity)
            }
        }
        .animation(.spring(response: 0.38, dampingFraction: 0.85), value: editing)
    }

    private var deckBar: some View {
        HStack(spacing: 10) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(store.data.decks) { d in
                        Button { select(d) } label: {
                            Text(d.name.isEmpty ? "Untitled" : d.name)
                                .font(.label)
                                .lineLimit(1)
                                .padding(.horizontal, 16)
                                .frame(height: 38)
                        }
                        .buttonStyle(.neuCapsule(active: d.id == deck?.id, depth: 0.6))
                        .contextMenu {
                            Button { select(d); editing = true } label: { Label("Rename and edit", systemImage: "pencil") }
                            Button { duplicateDeck(d) } label: { Label("Duplicate", systemImage: "plus.square.on.square") }
                            Button { exportDeck(d) } label: { Label("Export", systemImage: "square.and.arrow.up") }
                            Button(role: .destructive) { deleteDeck(d) } label: { Label("Delete", systemImage: "trash") }
                        }
                    }
                    Button { addDeck() } label: {
                        Image(systemName: "plus").font(.system(size: 14, weight: .bold)).frame(width: 38, height: 38)
                    }
                    .buttonStyle(.neuCircle(depth: 0.6))
                    .accessibilityLabel("New deck")
                }
                .padding(.vertical, 8)
                .padding(.horizontal, 4)
            }
            Button { importing = true } label: {
                Image(systemName: "square.and.arrow.down").font(.system(size: 14, weight: .bold)).frame(width: 40, height: 40)
            }
            .buttonStyle(.neuCircle(depth: 0.6))
            .accessibilityLabel("Import a deck")
            Button {
                editing.toggle()
                Haptics.tick()
            } label: {
                Image(systemName: editing ? "checkmark" : "pencil").font(.system(size: 14, weight: .bold)).frame(width: 40, height: 40)
            }
            .buttonStyle(.neuCircle(active: editing, depth: 0.6))
            .accessibilityLabel(editing ? "Done editing" : "Edit deck")
        }
        .padding(.horizontal, 16)
    }

    private func deckSettings(_ d: Deck) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Image(systemName: "character.cursor.ibeam").foregroundStyle(p.dim)
                KeyField(prompt: "Deck name", text: Binding(get: { deck?.name ?? "" }, set: { v in updateDeck { $0.name = v } }))
            }
            .padding(.horizontal, 14)
            .frame(height: 44)
            .well(Capsule())
            Caption("Columns")
            HStack(spacing: 8) {
                ForEach([0, 2, 3, 4, 5, 6], id: \.self) { n in
                    Button {
                        updateDeck { $0.columns = n }
                        Haptics.tick()
                    } label: {
                        Text(n == 0 ? "Auto" : "\(n)")
                            .font(.label)
                            .padding(.horizontal, n == 0 ? 12 : 0)
                            .frame(minWidth: 34)
                            .frame(height: 32)
                    }
                    .buttonStyle(.neuCapsule(active: d.columns == n, depth: 0.5))
                }
            }
            HStack(spacing: 10) {
                Button { exportDeck(d) } label: {
                    Label("Export", systemImage: "square.and.arrow.up").font(.label).padding(.horizontal, 14).frame(height: 38)
                }
                .buttonStyle(.neuCapsule(depth: 0.6))
                Button { duplicateDeck(d) } label: {
                    Label("Copy", systemImage: "plus.square.on.square").font(.label).padding(.horizontal, 14).frame(height: 38)
                }
                .buttonStyle(.neuCapsule(depth: 0.6))
                Spacer(minLength: 0)
                Button { deleteDeck(d) } label: {
                    Label("Delete", systemImage: "trash").font(.label).foregroundStyle(p.bad).padding(.horizontal, 14).frame(height: 38)
                }
                .buttonStyle(.neuCapsule(depth: 0.6))
            }
        }
        .card(20, padding: 14)
        .padding(.horizontal, 16)
    }

    private func grid(_ d: Deck) -> some View {
        GeometryReader { g in
            let w = max(g.size.width - 32, 100)
            let cols = columnCount(d, w)
            let cellW = (w - CGFloat(cols - 1) * 14) / CGFloat(cols)
            let h = min(max(cellW, 96), 140)
            ScrollView {
                if d.buttons.isEmpty && !editing {
                    EmptyState(icon: "square.grid.3x3.square", title: "Empty deck",
                               message: "Add buttons for shortcuts, apps, websites, volume knobs or whole scenes.",
                               action: "Add a button") {
                        editing = true
                        editButton = DeckButton()
                    }
                    .frame(maxWidth: .infinity)
                } else {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 14), count: cols), spacing: 14) {
                        ForEach(Array(d.buttons.enumerated()), id: \.element.id) { i, b in
                            cell(b, index: i, count: d.buttons.count, height: h)
                        }
                        if editing {
                            DeckAddTile(height: h) { editButton = DeckButton() }
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                }
            }
            .scrollIndicators(.hidden)
        }
    }

    private func columnCount(_ d: Deck, _ w: CGFloat) -> Int {
        let fit = max(2, Int(w / 88))
        if d.columns > 0 { return min(d.columns, fit) }
        return min(8, max(2, Int(w / 124)))
    }

    private func cell(_ b: DeckButton, index i: Int, count: Int, height: CGFloat) -> some View {
        ZStack {
            if b.style == .knob {
                DeckKnobCell(button: b, height: height, editing: editing, edit: { editButton = b },
                             commit: { v in updateButton(b.id) { $0.level = v } })
            } else {
                DeckCell(button: b, height: height, editing: editing, macros: store.data.macros) { tap(b) }
            }
        }
        .rotationEffect(.degrees(editing ? (i.isMultiple(of: 2) ? 1.3 : -1.3) : 0))
        .animation(editing ? .easeInOut(duration: 0.14).repeatForever(autoreverses: true) : .spring(response: 0.3, dampingFraction: 0.7), value: editing)
        .overlay(alignment: .topLeading) {
            if editing {
                Button { deleteButton(b) } label: {
                    Image(systemName: "minus.circle.fill").font(.system(size: 22)).foregroundStyle(p.bad)
                        .background(Circle().fill(p.bgBottom))
                }
                .offset(x: -7, y: -7)
                .transition(.scale)
                .accessibilityLabel("Delete \(b.title)")
            }
        }
        .overlay(alignment: .bottom) {
            if editing && count > 1 {
                HStack(spacing: 6) {
                    moveButton("chevron.left", disabled: i == 0) { move(b, -1) }
                    Spacer(minLength: 0)
                    moveButton("chevron.right", disabled: i == count - 1) { move(b, 1) }
                }
                .padding(.horizontal, 6)
                .offset(y: 10)
                .transition(.opacity)
            }
        }
    }

    private func moveButton(_ icon: String, disabled: Bool, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Image(systemName: icon).font(.system(size: 11, weight: .bold)).frame(width: 28, height: 28)
        }
        .buttonStyle(.neuCircle(depth: 0.5))
        .disabled(disabled)
        .opacity(disabled ? 0 : 1)
        .accessibilityLabel(icon == "chevron.left" ? "Move earlier" : "Move later")
    }

    // MARK: button actions

    private func tap(_ b: DeckButton) {
        if editing {
            editButton = b
            return
        }
        switch b.style {
        case .button:
            if b.action.kind == .macro && runner.isRunning(b.action.macro) {
                runner.cancel()
                toasts.show("Stopped \(b.title)", .info)
                return
            }
            runner.run(b.action, conn)
        case .toggle:
            guard conn.isConnected else { conn.notConnected(); return }
            let on = !b.isOn
            updateButton(b.id) { $0.isOn = on }
            Haptics.click()
            let a = on ? b.action : b.offAction
            guard a.kind != .nothing else { return }
            runner.run(a, conn) { ok, _ in
                if !ok { updateButton(b.id) { $0.isOn = !on } }
            }
        case .knob:
            break
        }
    }

    private func updateDeck(_ f: (inout Deck) -> Void) {
        guard let i = deckIndex else { return }
        f(&store.data.decks[i])
    }

    private func updateButton(_ id: UUID, _ f: (inout DeckButton) -> Void) {
        updateDeck { d in
            if let j = d.buttons.firstIndex(where: { $0.id == id }) { f(&d.buttons[j]) }
        }
    }

    private func saveButton(_ b: DeckButton) {
        var b = b
        if b.title.trimmingCharacters(in: .whitespaces).isEmpty {
            b.title = b.style == .knob ? b.knob.title : b.action.summary(store.data.macros)
        }
        if deckIndex == nil {
            var d = Deck()
            d.name = "Main"
            store.data.decks.append(d)
            currentId = d.id.uuidString
        }
        var added = false
        updateDeck { d in
            if let j = d.buttons.firstIndex(where: { $0.id == b.id }) {
                d.buttons[j] = b
            } else {
                d.buttons.append(b)
                added = true
            }
        }
        toasts.show(added ? "Added \(b.title)" : "Saved \(b.title)", .success)
    }

    private func deleteButton(_ b: DeckButton) {
        guard let i = deckIndex, let j = store.data.decks[i].buttons.firstIndex(where: { $0.id == b.id }) else { return }
        let deckId = store.data.decks[i].id
        _ = withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) {
            store.data.decks[i].buttons.remove(at: j)
        }
        toasts.show("Deleted \(b.title.isEmpty ? "button" : b.title)", .info) {
            guard let k = store.data.decks.firstIndex(where: { $0.id == deckId }) else { return }
            store.data.decks[k].buttons.insert(b, at: min(j, store.data.decks[k].buttons.count))
        }
    }

    private func move(_ b: DeckButton, _ by: Int) {
        withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) {
            updateDeck { d in
                guard let j = d.buttons.firstIndex(where: { $0.id == b.id }), d.buttons.indices.contains(j + by) else { return }
                d.buttons.swapAt(j, j + by)
            }
        }
        Haptics.tick()
    }

    // MARK: decks

    private func select(_ d: Deck) {
        withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { currentId = d.id.uuidString }
        Haptics.tick()
    }

    private func addDeck() {
        var d = Deck()
        d.name = "Deck \(store.data.decks.count + 1)"
        store.data.decks.append(d)
        currentId = d.id.uuidString
        editing = true
        toasts.show("Added \(d.name). Name it and add some buttons.", .success)
    }

    private func duplicateDeck(_ d: Deck) {
        var c = d
        c.id = UUID()
        c.name = d.name + " copy"
        c.buttons = d.buttons.map { (old: DeckButton) -> DeckButton in
            var b = old
            b.id = UUID()
            b.action = old.action.copy()
            b.offAction = old.offAction.copy()
            return b
        }
        let i = store.data.decks.firstIndex { $0.id == d.id } ?? (store.data.decks.count - 1)
        store.data.decks.insert(c, at: min(i + 1, store.data.decks.count))
        currentId = c.id.uuidString
        toasts.show("Made a copy of \(d.name)", .success)
    }

    private func deleteDeck(_ d: Deck) {
        guard let i = store.data.decks.firstIndex(where: { $0.id == d.id }) else { return }
        let wasCurrent = deck?.id == d.id
        store.data.decks.remove(at: i)
        if wasCurrent {
            currentId = store.data.decks.first?.id.uuidString ?? ""
            editing = false
        }
        toasts.show("Deleted \(d.name)", .info) {
            guard !store.data.decks.contains(where: { $0.id == d.id }) else { return }
            store.data.decks.insert(d, at: min(i, store.data.decks.count))
            currentId = d.id.uuidString
        }
    }

    private func exportDeck(_ d: Deck) {
        // Bring along the scenes its buttons run (and the scenes those run).
        var ids = Set<UUID>()
        var queue = d.buttons.flatMap { [$0.action, $0.offAction] }.compactMap { $0.kind == .macro ? $0.macro : nil }
        while let id = queue.popLast() {
            guard !ids.contains(id) else { continue }
            ids.insert(id)
            if let m = store.data.macros.first(where: { $0.id == id }) {
                queue += m.steps.compactMap { $0.kind == .macro ? $0.macro : nil }
            }
        }
        let e = DeckExport(deck: d, macros: store.data.macros.filter { ids.contains($0.id) })
        let safe = d.name.lowercased().map { $0.isLetter || $0.isNumber ? String($0) : "-" }.joined()
        guard let data = try? Store.encoder.encode(e),
              let url = Exporter.write(data, name: "deck-\(safe.isEmpty ? "untitled" : safe).json") else {
            toasts.show("Couldn't export \(d.name)", .error)
            return
        }
        Haptics.tap()
        share = ShareItem(url: url)
    }

    private func importDeck(_ r: Result<URL, Error>) {
        switch r {
        case .failure(let err):
            toasts.show("Couldn't open the file: \(err.localizedDescription)", .error)
        case .success(let url):
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url),
                  let e = try? Store.decoder.decode(DeckExport.self, from: data),
                  e.app == "RemotePad", e.kind == "deck" else {
                toasts.show("That file isn't a RemotePad deck", .error)
                return
            }
            guard e.deck.buttons.count <= 300 else {
                toasts.show("That deck has too many buttons to import", .error)
                return
            }
            var d = e.deck
            if store.data.decks.contains(where: { $0.id == d.id }) {
                d.id = UUID()
                d.name += " (imported)"
            }
            // Scenes keep their ids so the buttons still point at them; ones we already have are left alone.
            var added = 0
            for m in e.macros where !store.data.macros.contains(where: { $0.id == m.id }) {
                store.data.macros.append(m)
                added += 1
            }
            store.data.decks.append(d)
            currentId = d.id.uuidString
            tab = .deck
            let scenes = added == 0 ? "" : (added == 1 ? " and 1 scene" : " and \(added) scenes")
            toasts.show("Imported \(d.name): \(d.buttons.count) buttons\(scenes)", .success)
        }
    }

    // MARK: scenes tab

    private var scenesTab: some View {
        ZStack {
            if store.data.macros.isEmpty {
                EmptyState(icon: "sparkles", title: "No scenes yet",
                           message: "A scene runs several steps in a row, like opening Netflix, going full screen and dimming the screen.",
                           action: "New scene") { newMacro() }
            } else {
                ScrollView {
                    VStack(spacing: 12) {
                        HStack {
                            Caption("\(store.data.macros.count) scenes")
                            Spacer()
                            Button { newMacro() } label: {
                                Label("New scene", systemImage: "plus").font(.label).padding(.horizontal, 14).frame(height: 36)
                            }
                            .buttonStyle(.neuCapsule(active: true, depth: 0.6))
                        }
                        .padding(.horizontal, 4)
                        ForEach(store.data.macros) { m in macroRow(m) }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 4)
                    .padding(.bottom, 24)
                    .frame(maxWidth: 760)
                    .frame(maxWidth: .infinity)
                }
                .scrollIndicators(.hidden)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func macroRow(_ m: Macro) -> some View {
        let running = runner.isRunning(m.id)
        let accent = DeckPalette.color(m.color)
        let preview = m.steps.prefix(3).map { $0.summary(store.data.macros) }.joined(separator: ", ") + (m.steps.count > 3 ? "..." : "")
        return HStack(spacing: 14) {
            Image(systemName: m.icon)
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(accent)
                .shadow(color: p.dark ? accent.opacity(0.7) : .clear, radius: 6)
                .frame(width: 48, height: 48)
                .raised(14, glow: running, depth: 0.6)
            VStack(alignment: .leading, spacing: 4) {
                Text(m.name.isEmpty ? "Untitled scene" : m.name)
                    .font(.system(.headline, design: .rounded))
                    .foregroundStyle(p.text)
                    .lineLimit(1)
                if running {
                    let i = min(runner.step, max(m.steps.count - 1, 0))
                    Text("Step \(i + 1) of \(m.steps.count): \(m.steps.isEmpty ? "" : m.steps[i].summary(store.data.macros))")
                        .font(.caption)
                        .foregroundStyle(p.on)
                        .lineLimit(1)
                } else {
                    Text(m.steps.isEmpty ? "No steps yet" : "\(m.steps.count) steps: \(preview)")
                        .font(.caption)
                        .foregroundStyle(p.dim)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: 8)
            Button {
                if running {
                    runner.cancel()
                    toasts.show("Stopped \(m.name)", .info)
                } else {
                    runner.run(m, conn)
                }
            } label: {
                ZStack {
                    if running {
                        DeckProgressRing(value: runner.progress, color: accent).padding(4)
                    }
                    Image(systemName: running ? "stop.fill" : "play.fill").font(.system(size: 16, weight: .bold))
                }
                .frame(width: 50, height: 50)
            }
            .buttonStyle(.neuCircle(active: running, depth: 0.8))
            .accessibilityLabel(running ? "Stop \(m.name)" : "Run \(m.name)")
        }
        .card(20, padding: 14)
        .contentShape(Rectangle())
        .onTapGesture { editMacro = m }
        .contextMenu {
            Button { runner.run(m, conn) } label: { Label("Run", systemImage: "play.fill") }
            Button { editMacro = m } label: { Label("Edit", systemImage: "pencil") }
            Button { duplicateMacro(m) } label: { Label("Duplicate", systemImage: "plus.square.on.square") }
            Button(role: .destructive) { deleteMacro(m) } label: { Label("Delete", systemImage: "trash") }
        }
        .animation(.spring(response: 0.35, dampingFraction: 0.8), value: running)
    }

    private func newMacro() {
        var m = Macro()
        m.name = "Scene \(store.data.macros.count + 1)"
        editMacro = m
    }

    private func saveMacro(_ m: Macro) {
        var m = m
        if m.name.trimmingCharacters(in: .whitespaces).isEmpty { m.name = "Untitled scene" }
        if let i = store.data.macros.firstIndex(where: { $0.id == m.id }) {
            store.data.macros[i] = m
            toasts.show("Saved \(m.name)", .success)
        } else {
            store.data.macros.append(m)
            toasts.show("Added \(m.name)", .success)
        }
    }

    private func duplicateMacro(_ m: Macro) {
        var c = m
        c.id = UUID()
        c.name = m.name + " copy"
        c.steps = m.steps.map { $0.copy() }
        let i = store.data.macros.firstIndex { $0.id == m.id } ?? (store.data.macros.count - 1)
        store.data.macros.insert(c, at: min(i + 1, store.data.macros.count))
        toasts.show("Made a copy of \(m.name)", .success)
    }

    private func deleteMacro(_ m: Macro) {
        guard let i = store.data.macros.firstIndex(where: { $0.id == m.id }) else { return }
        if runner.isRunning(m.id) { runner.cancel() }
        store.data.macros.remove(at: i)
        toasts.show("Deleted \(m.name)", .info) {
            guard !store.data.macros.contains(where: { $0.id == m.id }) else { return }
            store.data.macros.insert(m, at: min(i, store.data.macros.count))
        }
    }
}

// MARK: - Cells

struct DeckCell: View {
    @Environment(\.pal) private var p
    @ObservedObject private var runner = ActionRunner.shared
    let button: DeckButton
    let height: CGFloat
    let editing: Bool
    let macros: [Macro]
    let tap: () -> Void

    @State private var ripples: [UUID] = []
    @State private var bump = 0

    private var running: Bool { button.action.kind == .macro && runner.isRunning(button.action.macro) }
    private var busy: Bool { runner.busy.contains(button.action.id) || runner.busy.contains(button.offAction.id) }

    var body: some View {
        let accent = DeckPalette.color(button.color)
        let on = button.style == .toggle && button.isOn
        let side = min(50, height * 0.42)
        Button {
            if !editing {
                let r = UUID()
                ripples.append(r)
                bump += 1
                Task {
                    try? await Task.sleep(nanoseconds: 700_000_000)
                    ripples.removeAll { $0 == r }
                }
            }
            tap()
        } label: {
            VStack(spacing: 8) {
                ZStack {
                    if running {
                        DeckProgressRing(value: runner.progress, color: accent)
                    } else if busy {
                        Spinner(size: side)
                    }
                    Image(systemName: button.icon)
                        .font(.system(size: side * 0.55, weight: .semibold))
                        .foregroundStyle(accent)
                        .shadow(color: on || p.dark ? accent.opacity(on ? 0.95 : 0.4) : .clear, radius: on ? 9 : 4)
                        .symbolEffect(.bounce, value: bump)
                }
                .frame(width: side, height: side)
                Text(button.title.isEmpty ? button.action.summary(macros) : button.title)
                    .font(.system(size: 12, weight: .semibold, design: .rounded))
                    .foregroundStyle(p.text)
                    .lineLimit(2)
                    .multilineTextAlignment(.center)
                    .minimumScaleFactor(0.8)
                    .padding(.horizontal, 6)
            }
            .frame(maxWidth: .infinity)
            .frame(height: height)
            .overlay(alignment: .topTrailing) {
                if button.style == .toggle {
                    Circle()
                        .fill(on ? accent : p.dim.opacity(0.4))
                        .frame(width: 8, height: 8)
                        .shadow(color: on ? accent : .clear, radius: 5)
                        .padding(10)
                }
            }
            .overlay(alignment: .bottom) {
                Capsule()
                    .fill(accent.opacity(on ? 1 : 0.5))
                    .frame(width: 20, height: 3)
                    .padding(.bottom, 7)
            }
            .overlay {
                ZStack {
                    ForEach(ripples, id: \.self) { _ in DeckRipple(color: accent) }
                }
                .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                .allowsHitTesting(false)
            }
        }
        .buttonStyle(.neu(20, active: on, depth: 0.85))
        .accessibilityLabel(button.title.isEmpty ? button.action.summary(macros) : button.title)
        .accessibilityValue(button.style == .toggle ? (on ? "On" : "Off") : "")
    }
}

struct DeckRipple: View {
    let color: Color
    @State private var go = false

    var body: some View {
        Circle()
            .fill(color.opacity(0.35))
            .scaleEffect(go ? 2.4 : 0.1)
            .opacity(go ? 0 : 1)
            .onAppear { withAnimation(.easeOut(duration: 0.6)) { go = true } }
    }
}

struct DeckProgressRing: View {
    @Environment(\.pal) private var p
    var value: Double
    var color: Color
    var width: CGFloat = 3

    var body: some View {
        ZStack {
            Circle().stroke(p.well, lineWidth: width)
            Circle()
                .trim(from: 0, to: min(1, max(0, value)))
                .stroke(color, style: StrokeStyle(lineWidth: width, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .shadow(color: p.dark ? color.opacity(0.8) : .clear, radius: 4)
        }
        .animation(.easeInOut(duration: 0.3), value: value)
    }
}

struct DeckKnobCell: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    let button: DeckButton
    let height: CGFloat
    let editing: Bool
    let edit: () -> Void
    let commit: (Double) -> Void

    @State private var value = 0.5
    @State private var dragging = false
    @State private var sentAt = Date.distantPast

    var body: some View {
        let accent = DeckPalette.color(button.color)
        let size = max(52, min(height - 40, 100))
        VStack(spacing: 4) {
            Knob(value: $value, ticks: 15, size: size) { e in changed(e) }
                .allowsHitTesting(!editing)
            HStack(spacing: 5) {
                Image(systemName: button.icon).font(.system(size: 10, weight: .bold)).foregroundStyle(accent)
                Text(button.title.isEmpty ? button.knob.title : button.title)
                    .font(.system(size: 11, weight: .semibold, design: .rounded))
                    .foregroundStyle(p.text)
                    .lineLimit(1)
                Text(Action.pct(value))
                    .font(.system(size: 11, weight: .medium, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(p.dim)
            }
            .padding(.horizontal, 6)
        }
        .frame(maxWidth: .infinity)
        .frame(height: height)
        .raised(20, glow: dragging, depth: 0.85)
        .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .onTapGesture { if editing { edit() } }
        .onChange(of: value) { _, v in if dragging { send(v, final: false) } }
        .onAppear {
            value = button.level
            sync()
        }
        .onChange(of: conn.media?.volume) { _, _ in sync() }
        .onChange(of: conn.info?.brightness) { _, _ in sync() }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(button.title)
    }

    private func changed(_ e: Bool) {
        if e {
            dragging = true
            if !conn.isConnected { conn.notConnected() }
            if button.knob == .mixer && conn.mix.isEmpty { conn.loadMix() }
        } else {
            dragging = false
            send(value, final: true)
            commit(value)
        }
    }

    private func send(_ v: Double, final: Bool) {
        guard conn.isConnected else { return }
        switch button.knob {
        case .volume:
            conn.setVolume(v)
        case .brightness:
            guard final || Date().timeIntervalSince(sentAt) > 0.15 else { return }
            sentAt = Date()
            conn.setBrightness(Int((v * 100).rounded()))
        case .mixer:
            if let m = ActionRunner.mixMatch(button.app, conn.mix) {
                conn.mixSet(m.id, v)
            } else if final {
                conn.toasts.show(button.app.isEmpty ? "Pick an app for this knob in edit mode" : "\(button.app) isn't playing sound right now", .warn)
            }
        }
    }

    private func sync() {
        guard !dragging else { return }
        switch button.knob {
        case .volume: if let v = conn.media?.volume { value = v }
        case .brightness: if let b = conn.info?.brightness { value = b / 100 }
        case .mixer: if let m = ActionRunner.mixMatch(button.app, conn.mix) { value = m.vol }
        }
    }
}

struct DeckAddTile: View {
    @Environment(\.pal) private var p
    let height: CGFloat
    let add: () -> Void

    var body: some View {
        Button(action: add) {
            VStack(spacing: 8) {
                Image(systemName: "plus").font(.system(size: 22, weight: .semibold))
                Text("Add").font(.system(size: 12, weight: .semibold, design: .rounded))
            }
            .foregroundStyle(p.on)
            .frame(maxWidth: .infinity)
            .frame(height: height)
            .background(
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .strokeBorder(p.dim.opacity(0.6), style: StrokeStyle(lineWidth: 1.5, dash: [6, 5]))
            )
            .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Add a button")
    }
}

// MARK: - Shared editor bits

struct DeckSheetHeader: View {
    @Environment(\.pal) private var p
    let title: String
    var saveTitle = "Save"
    var canSave = true
    let cancel: () -> Void
    let save: () -> Void

    var body: some View {
        HStack {
            Button("Cancel", action: cancel)
                .font(.label)
                .foregroundStyle(p.dim)
            Spacer()
            Text(title).font(.system(.headline, design: .rounded)).foregroundStyle(p.text)
            Spacer()
            Button(saveTitle, action: save)
                .font(.label)
                .padding(.horizontal, 16)
                .frame(height: 36)
                .buttonStyle(.neuCapsule(active: canSave, depth: 0.6))
                .disabled(!canSave)
        }
        .padding(.horizontal, 20)
        .padding(.top, 18)
        .padding(.bottom, 10)
    }
}

struct DeckColorRow: View {
    @Environment(\.pal) private var p
    @Binding var selection: String

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(DeckPalette.names, id: \.self) { n in
                    let c = DeckPalette.color(n)
                    let on = selection == n
                    Button {
                        selection = n
                        Haptics.tick()
                    } label: {
                        Circle()
                            .fill(c)
                            .frame(width: 28, height: 28)
                            .padding(4)
                            .overlay(Circle().stroke(on ? p.text : .clear, lineWidth: 2))
                            .shadow(color: c.opacity(on ? 0.8 : 0.25), radius: on ? 8 : 3)
                            .scaleEffect(on ? 1.08 : 1)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(n)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .padding(.vertical, 6)
            .padding(.horizontal, 4)
        }
        .animation(.spring(response: 0.3, dampingFraction: 0.7), value: selection)
    }
}

struct DeckSymbolPicker: View {
    @Environment(\.pal) private var p
    @Binding var selection: String
    var tint: Color

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 46), spacing: 10)], spacing: 10) {
            ForEach(DeckPalette.symbols, id: \.self) { s in
                Button {
                    selection = s
                    Haptics.tick()
                } label: {
                    Image(systemName: s)
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(selection == s ? tint : p.text)
                        .frame(width: 46, height: 46)
                }
                .buttonStyle(.neu(12, active: selection == s, depth: 0.5))
                .accessibilityLabel(s)
            }
        }
    }
}

struct DeckLevelRow: View {
    @Environment(\.pal) private var p
    @Binding var value: Double

    var body: some View {
        HStack(spacing: 12) {
            NeuSlider(value: $value, range: 0...1, step: 0.05)
            Text(Action.pct(value))
                .font(.label)
                .monospacedDigit()
                .foregroundStyle(p.text)
                .frame(width: 46, alignment: .trailing)
        }
    }
}

struct DeckNote: View {
    @Environment(\.pal) private var p
    let text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text).font(.footnote).foregroundStyle(p.dim).fixedSize(horizontal: false, vertical: true)
    }
}

// MARK: - Button editor

struct DeckButtonEditor: View {
    @Environment(\.pal) private var p
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    @State var button: DeckButton
    let isNew: Bool
    let save: (DeckButton) -> Void
    let remove: () -> Void

    var body: some View {
        let accent = DeckPalette.color(button.color)
        VStack(spacing: 0) {
            DeckSheetHeader(title: isNew ? "New button" : "Edit button", cancel: { dismiss() }, save: {
                save(button)
                dismiss()
            })
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    HStack {
                        Spacer()
                        VStack(spacing: 8) {
                            Image(systemName: button.icon)
                                .font(.system(size: 30, weight: .semibold))
                                .foregroundStyle(accent)
                                .shadow(color: accent.opacity(p.dark ? 0.8 : 0.3), radius: 8)
                            Text(button.title.isEmpty ? (button.style == .knob ? button.knob.title : button.action.summary(store.data.macros)) : button.title)
                                .font(.system(size: 13, weight: .semibold, design: .rounded))
                                .foregroundStyle(p.text)
                                .lineLimit(2)
                                .multilineTextAlignment(.center)
                        }
                        .padding(12)
                        .frame(width: 130, height: 120)
                        .raised(20, glow: button.style == .toggle && button.isOn, depth: 0.9)
                        Spacer()
                    }
                    .padding(.vertical, 6)

                    Caption("Title")
                    KeyField(prompt: "Leave empty to use the action's name", text: $button.title)
                        .padding(.horizontal, 16)
                        .frame(height: 46)
                        .well(Capsule())

                    Caption("Style")
                    NeuSegmented(items: DeckStyle.allCases, selection: $button.style, title: { $0.title })

                    Caption("Colour")
                    DeckColorRow(selection: $button.color)

                    Caption("Icon")
                    DeckSymbolPicker(selection: $button.icon, tint: accent)

                    switch button.style {
                    case .button:
                        Caption("Action")
                        DeckActionEditor(action: $button.action)
                    case .toggle:
                        Caption("When switched on")
                        DeckActionEditor(action: $button.action)
                        Caption("When switched off")
                        DeckActionEditor(action: $button.offAction)
                        DeckNote("The toggle remembers if it's on. If the action fails it flips back.")
                    case .knob:
                        Caption("The knob controls")
                        NeuSegmented(items: KnobTarget.allCases, selection: $button.knob, title: { $0.title })
                        if button.knob == .mixer {
                            DeckMixPicker(app: $button.app)
                        }
                    }

                    if !isNew {
                        Button {
                            dismiss()
                            remove()
                        } label: {
                            Label("Delete button", systemImage: "trash")
                                .font(.label)
                                .foregroundStyle(p.bad)
                                .frame(maxWidth: .infinity)
                                .frame(height: 46)
                        }
                        .buttonStyle(.neuCapsule(depth: 0.7))
                        .padding(.top, 10)
                    }
                }
                .padding(20)
                .frame(maxWidth: 720)
                .frame(maxWidth: .infinity)
            }
            .scrollIndicators(.hidden)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(p.bg.ignoresSafeArea())
        .animation(.spring(response: 0.35, dampingFraction: 0.85), value: button.style)
    }
}

// MARK: - Action editor

struct DeckActionEditor: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    @Binding var action: Action
    var exclude: UUID?
    @State private var picking = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Button { picking = true } label: {
                HStack(spacing: 12) {
                    Image(systemName: action.icon)
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(p.on)
                        .frame(width: 30)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(action.kind.title).font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.text)
                        Text(action.summary(store.data.macros)).font(.caption).foregroundStyle(p.dim).lineLimit(1)
                    }
                    Spacer(minLength: 6)
                    Text(action.kind == .nothing ? "Choose" : "Change").font(.label).foregroundStyle(p.on)
                    Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(p.dim)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
            }
            .buttonStyle(.neu(16, depth: 0.6))
            params
        }
        .sheet(isPresented: $picking) {
            DeckKindPicker { k in
                action.kind = k
                if k == .wait && action.seconds <= 0 { action.seconds = 1 }
                picking = false
            }
            .environment(\.pal, p)
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        }
    }

    @ViewBuilder
    private var params: some View {
        switch action.kind {
        case .nothing:
            DeckNote("Pick what this does: a shortcut, an app, a website, a volume level, a whole scene...")
        case .key:
            DeckComboEditor(key: $action.key, mods: $action.mods)
        case .text:
            KeyField(prompt: "Text to type", text: $action.text, multiline: true)
                .font(.system(.body, design: .rounded))
                .frame(minHeight: 70)
                .padding(14)
                .well(14)
            HStack(spacing: 8) {
                ForEach(["{date}", "{time}", "{clipboard}"], id: \.self) { t in
                    Button(t) {
                        action.text += t
                        Haptics.tick()
                    }
                    .font(.caption.weight(.semibold))
                    .padding(.horizontal, 10)
                    .frame(height: 30)
                    .buttonStyle(.neuCapsule(depth: 0.5))
                }
                if !store.data.snippets.isEmpty {
                    Menu {
                        ForEach(store.data.snippets) { s in
                            Button(s.title.isEmpty ? s.text : s.title) { action.text = s.text }
                        }
                    } label: {
                        Label("Snippet", systemImage: "text.badge.plus").font(.caption.weight(.semibold))
                    }
                    .foregroundStyle(p.on)
                }
            }
            DeckNote("{date}, {time} and {clipboard} (this device's clipboard) are filled in when it runs.")
        case .launch:
            DeckAppPicker(id: $action.appId, name: $action.app)
        case .url:
            KeyField(prompt: "netflix.com", text: $action.url)
                .padding(.horizontal, 16)
                .frame(height: 46)
                .well(Capsule())
            if !action.url.isEmpty && WebScreen.normalize(action.url) == nil {
                Text("That doesn't look like a web address").font(.caption).foregroundStyle(p.bad)
            }
        case .media:
            FlowLayout(spacing: 8) {
                ForEach(ActionKeys.media, id: \.self) { m in
                    Button {
                        action.media = m.id
                        Haptics.tick()
                    } label: {
                        Label(m.name, systemImage: m.icon).font(.label).padding(.horizontal, 12).frame(height: 36)
                    }
                    .buttonStyle(.neuCapsule(active: action.media == m.id, depth: 0.5))
                }
            }
        case .volume, .brightness:
            DeckLevelRow(value: $action.level)
        case .mute:
            NeuSegmented(items: MuteMode.allCases, selection: $action.mute, title: { $0.title })
        case .mixer:
            DeckMixPicker(app: $action.app)
            DeckLevelRow(value: $action.level)
        case .screenshot:
            DeckNote("The laptop takes a screenshot and sends the picture to this device.")
        case .findCursor:
            DeckNote("Rings flash around the mouse pointer on the laptop.")
        case .power:
            NeuSegmented(items: ["lock", "sleep"], selection: $action.power, title: { $0.capitalized })
        case .macro:
            macroPicker
        case .wait:
            HStack {
                Caption("Seconds")
                Spacer()
                Text(Action.secs(action.seconds)).font(.label).monospacedDigit().foregroundStyle(p.text)
            }
            NeuSlider(value: $action.seconds, range: 0.5...30, step: 0.5)
        }
    }

    @ViewBuilder
    private var macroPicker: some View {
        let list = store.data.macros.filter { $0.id != exclude }
        if list.isEmpty {
            DeckNote("Make a scene in the Scenes tab first.")
        } else {
            FlowLayout(spacing: 8) {
                ForEach(list) { m in
                    Button {
                        action.macro = m.id
                        Haptics.tick()
                    } label: {
                        Label(m.name, systemImage: m.icon).font(.label).padding(.horizontal, 12).frame(height: 36)
                    }
                    .buttonStyle(.neuCapsule(active: action.macro == m.id, depth: 0.5))
                }
            }
        }
    }
}

struct DeckKindPicker: View {
    @Environment(\.pal) private var p
    let pick: (ActionKind) -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("Choose an action")
                    .font(.system(.title3, design: .rounded).weight(.semibold))
                    .foregroundStyle(p.text)
                ForEach(ActionKind.groups, id: \.self) { g in
                    Caption(g)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: 10)], spacing: 10) {
                        ForEach(ActionKind.allCases.filter { $0.group == g && $0 != .nothing }) { k in
                            Button {
                                Haptics.tick()
                                pick(k)
                            } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: k.icon).font(.system(size: 15, weight: .semibold)).frame(width: 22)
                                    Text(k.title).font(.label).lineLimit(1)
                                    Spacer(minLength: 0)
                                }
                                .padding(.horizontal, 14)
                                .frame(height: 46)
                            }
                            .buttonStyle(.neu(14, depth: 0.6))
                        }
                    }
                }
            }
            .padding(20)
        }
        .scrollIndicators(.hidden)
        .background(p.bg.ignoresSafeArea())
    }
}

// Mini keyboard of key names plus modifier toggles. Gamepad mapping uses it without the mods.
@MainActor
struct DeckComboEditor: View {
    @Environment(\.pal) private var p
    @Binding var key: String
    @Binding var mods: [String]
    var showMods = true
    @State private var group = "Letters"

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(display)
                .font(.system(.title3, design: .rounded).weight(.semibold))
                .foregroundStyle(key.isEmpty ? p.dim : p.on)
                .frame(maxWidth: .infinity)
                .frame(height: 50)
                .well(14)
            if showMods {
                HStack(spacing: 8) {
                    ForEach(ActionKeys.mods, id: \.self) { m in
                        Button { toggle(m) } label: {
                            Text(ActionKeys.label(m)).font(.label).frame(maxWidth: .infinity).frame(height: 38)
                        }
                        .buttonStyle(.neu(12, active: mods.contains(m), depth: 0.6))
                    }
                }
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(ActionKeys.groups, id: \.self) { g in
                        Button(g.name) {
                            group = g.name
                            Haptics.tick()
                        }
                        .font(.caption.weight(.semibold))
                        .padding(.horizontal, 12)
                        .frame(height: 30)
                        .buttonStyle(.neuCapsule(active: group == g.name, depth: 0.5))
                    }
                }
                .padding(.vertical, 6)
                .padding(.horizontal, 2)
            }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 50), spacing: 8)], spacing: 8) {
                ForEach(keysInGroup, id: \.self) { k in
                    Button {
                        key = k
                        Haptics.tick()
                    } label: {
                        Text(ActionKeys.label(k))
                            .font(.system(size: 13, weight: .semibold, design: .rounded))
                            .lineLimit(1)
                            .minimumScaleFactor(0.6)
                            .frame(maxWidth: .infinity)
                            .frame(height: 40)
                    }
                    .buttonStyle(.neu(10, active: key == k, depth: 0.5))
                }
            }
        }
        .onAppear {
            if let g = ActionKeys.groups.first(where: { $0.keys.contains(key) }) { group = g.name }
        }
    }

    private var display: String {
        if !key.isEmpty { return ActionKeys.combo(key, showMods ? mods : []) }
        let held = ActionKeys.mods.filter { mods.contains($0) }.map { ActionKeys.label($0) }
        return held.isEmpty || !showMods ? "Pick a key" : held.joined(separator: " + ") + " + ?"
    }

    private var keysInGroup: [String] { ActionKeys.groups.first { $0.name == group }?.keys ?? [] }

    private func toggle(_ m: String) {
        var s = Set(mods)
        if s.contains(m) { s.remove(m) } else { s.insert(m) }
        mods = ActionKeys.mods.filter { s.contains($0) }
        Haptics.click()
    }
}

struct DeckAppPicker: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @Binding var id: String
    @Binding var name: String
    @State private var query = ""

    private var matches: [AppItem] {
        let q = query.trimmingCharacters(in: .whitespaces)
        return q.isEmpty ? conn.apps : conn.apps.filter { $0.name.localizedCaseInsensitiveContains(q) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !name.isEmpty || !id.isEmpty {
                HStack(spacing: 12) {
                    Glyph(name: name.isEmpty ? id : name, size: 36)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(name.isEmpty ? id : name).font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.text)
                        Text(id.isEmpty ? "Matched by name when it runs" : "Chosen").font(.caption).foregroundStyle(p.dim)
                    }
                    Spacer()
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(p.good)
                }
                .padding(12)
                .well(14)
            }
            if conn.apps.isEmpty {
                if conn.appsLoading {
                    HStack(spacing: 10) {
                        Spinner(size: 22)
                        Text("Loading apps from \(conn.displayName)...").font(.footnote).foregroundStyle(p.dim)
                    }
                } else {
                    DeckNote(conn.isConnected ? "No app list yet. Type a name, it's matched when the action runs."
                                              : "Connect to pick from the laptop's apps, or type a name and it's matched when the action runs.")
                    KeyField(prompt: "App name, like Spotify", text: Binding(get: { name }, set: { v in
                        name = v
                        id = ""
                    }))
                    .padding(.horizontal, 16)
                    .frame(height: 46)
                    .well(Capsule())
                    if conn.isConnected {
                        Button("Load apps") { conn.loadApps(force: true) }
                            .font(.label)
                            .padding(.horizontal, 16)
                            .frame(height: 38)
                            .buttonStyle(.neuCapsule(depth: 0.6))
                    }
                }
            } else {
                SearchField(prompt: "Search \(conn.apps.count) apps", text: $query)
                let list = matches
                LazyVStack(spacing: 4) {
                    ForEach(list.prefix(30)) { a in
                        Button {
                            id = a.id
                            name = a.name
                            Haptics.tick()
                        } label: {
                            HStack(spacing: 12) {
                                Glyph(name: a.name, size: 30)
                                Text(a.name).font(.subheadline).foregroundStyle(p.text).lineLimit(1)
                                Spacer()
                                if a.id == id {
                                    Image(systemName: "checkmark").font(.caption.weight(.bold)).foregroundStyle(p.on)
                                }
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                    if list.isEmpty {
                        DeckNote("No app matches \"\(query)\".")
                    } else if list.count > 30 {
                        DeckNote("\(list.count - 30) more, keep typing to narrow it down.")
                    }
                }
                .padding(8)
                .well(14)
            }
        }
        .onAppear { if conn.apps.isEmpty && conn.isConnected { conn.loadApps() } }
    }
}

struct DeckMixPicker: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @Binding var app: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            KeyField(prompt: "App name, like Spotify or Chrome", text: $app)
                .padding(.horizontal, 16)
                .frame(height: 46)
                .well(Capsule())
            if conn.mix.isEmpty {
                DeckNote(conn.isConnected ? "Nothing is playing sound right now. Type a name, it's matched when it runs."
                                          : "Connect to pick from the apps playing sound.")
            } else {
                FlowLayout(spacing: 8) {
                    ForEach(conn.mix) { m in
                        Button {
                            app = m.name
                            Haptics.tick()
                        } label: {
                            Text(m.name).font(.label).lineLimit(1).padding(.horizontal, 12).frame(height: 34)
                        }
                        .buttonStyle(.neuCapsule(active: app.lowercased() == m.name.lowercased(), depth: 0.5))
                    }
                }
            }
        }
        .onAppear { if conn.mix.isEmpty && conn.isConnected { conn.loadMix() } }
    }
}

// MARK: - Scene editor

struct DeckMacroEditor: View {
    @Environment(\.pal) private var p
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    @ObservedObject private var runner = ActionRunner.shared
    @State var macro: Macro
    let isNew: Bool
    let save: (Macro) -> Void

    // Toasts sit behind the sheet, so the editor shows its own undo and run results.
    private struct Removed {
        let action: Action
        let index: Int
    }

    @State private var open: UUID?
    @State private var adding = false
    @State private var showIcons = false
    @State private var removed: Removed?
    @State private var result: String?

    var body: some View {
        let accent = DeckPalette.color(macro.color)
        VStack(spacing: 0) {
            DeckSheetHeader(title: isNew ? "New scene" : "Edit scene", cancel: { dismiss() }, save: {
                save(macro)
                dismiss()
            })
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    HStack(spacing: 12) {
                        Button {
                            withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { showIcons.toggle() }
                        } label: {
                            Image(systemName: macro.icon)
                                .font(.system(size: 22, weight: .semibold))
                                .foregroundStyle(accent)
                                .frame(width: 52, height: 52)
                        }
                        .buttonStyle(.neu(16, active: showIcons, depth: 0.7))
                        .accessibilityLabel("Change icon")
                        KeyField(prompt: "Scene name", text: $macro.name)
                            .padding(.horizontal, 16)
                            .frame(height: 50)
                            .well(Capsule())
                    }
                    if showIcons {
                        DeckSymbolPicker(selection: $macro.icon, tint: accent)
                    }
                    DeckColorRow(selection: $macro.color)

                    HStack {
                        Caption("Steps")
                        Spacer()
                        Text("\(macro.steps.count)").font(.label).foregroundStyle(p.dim)
                    }
                    if macro.steps.isEmpty {
                        DeckNote("Steps run top to bottom. Put a Wait after things that take time, like a website loading.")
                    }
                    ForEach(Array(macro.steps.enumerated()), id: \.element.id) { i, s in
                        stepRow(i, s)
                    }
                    if let r = removed {
                        HStack {
                            Text("Removed \(r.action.summary(store.data.macros))").font(.footnote).foregroundStyle(p.text).lineLimit(1)
                            Spacer()
                            Button("Undo") {
                                withAnimation {
                                    macro.steps.insert(r.action, at: min(r.index, macro.steps.count))
                                    removed = nil
                                }
                                Haptics.tap()
                            }
                            .font(.label)
                            .foregroundStyle(p.on)
                        }
                        .padding(.horizontal, 14)
                        .frame(height: 42)
                        .well(Capsule())
                        .transition(.opacity)
                    }
                    Button { adding = true } label: {
                        Label("Add step", systemImage: "plus").font(.label).frame(maxWidth: .infinity).frame(height: 46)
                    }
                    .buttonStyle(.neuCapsule(active: true, depth: 0.7))

                    runBar
                }
                .padding(20)
                .frame(maxWidth: 720)
                .frame(maxWidth: .infinity)
            }
            .scrollIndicators(.hidden)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(p.bg.ignoresSafeArea())
        .sheet(isPresented: $adding) {
            DeckKindPicker { k in
                let a = Action.make(k)
                withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) {
                    macro.steps.append(a)
                    open = a.id
                }
                adding = false
            }
            .environment(\.pal, p)
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        }
    }

    private func stepRow(_ i: Int, _ s: Action) -> some View {
        let live = runner.isRunning(macro.id) && runner.step == i
        let expanded = open == s.id
        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Text("\(i + 1)")
                    .font(.label)
                    .monospacedDigit()
                    .foregroundStyle(live ? p.on : p.dim)
                    .frame(width: 22)
                Image(systemName: s.icon)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(live ? p.on : p.text)
                    .frame(width: 24)
                    .symbolEffect(.pulse, isActive: live)
                Text(s.summary(store.data.macros))
                    .font(.system(.subheadline, design: .rounded).weight(.medium))
                    .foregroundStyle(p.text)
                    .lineLimit(1)
                Spacer(minLength: 4)
                smallButton("chevron.up", "Move up") { move(i, -1) }
                    .disabled(i == 0)
                smallButton("chevron.down", "Move down") { move(i, 1) }
                    .disabled(i == macro.steps.count - 1)
                smallButton("trash", "Delete step") { remove(s) }
            }
            .contentShape(Rectangle())
            .onTapGesture {
                withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { open = expanded ? nil : s.id }
            }
            if expanded {
                DeckActionEditor(action: stepBinding(s.id), exclude: macro.id)
            }
        }
        .padding(14)
        .raised(16, glow: live, depth: 0.6)
        .scaleEffect(live ? 1.02 : 1)
        .animation(.spring(response: 0.3, dampingFraction: 0.7), value: live)
    }

    private func smallButton(_ icon: String, _ label: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Image(systemName: icon).font(.system(size: 11, weight: .bold)).frame(width: 30, height: 30)
        }
        .buttonStyle(.neuCircle(depth: 0.5))
        .accessibilityLabel(label)
    }

    private var runBar: some View {
        let running = runner.isRunning(macro.id)
        return VStack(spacing: 8) {
            Button {
                if running {
                    runner.cancel()
                    result = "Stopped"
                } else {
                    result = nil
                    runner.run(macro, conn) { _, msg in result = msg }
                }
            } label: {
                Label(running ? "Stop" : "Test run", systemImage: running ? "stop.fill" : "play.fill")
                    .font(.label)
                    .frame(maxWidth: .infinity)
                    .frame(height: 46)
            }
            .buttonStyle(.neuCapsule(active: running, depth: 0.7))
            .disabled(macro.steps.isEmpty)
            if running {
                Text("Running step \(min(runner.step + 1, macro.steps.count)) of \(macro.steps.count)")
                    .font(.footnote)
                    .foregroundStyle(p.on)
            } else if let result {
                Text(result).font(.footnote).foregroundStyle(p.dim).multilineTextAlignment(.center)
            }
        }
        .padding(.top, 6)
    }

    private func stepBinding(_ id: UUID) -> Binding<Action> {
        Binding(get: { macro.steps.first { $0.id == id } ?? Action() },
                set: { v in
                    if let i = macro.steps.firstIndex(where: { $0.id == id }) { macro.steps[i] = v }
                })
    }

    private func move(_ i: Int, _ by: Int) {
        guard macro.steps.indices.contains(i), macro.steps.indices.contains(i + by) else { return }
        withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { macro.steps.swapAt(i, i + by) }
        Haptics.tick()
    }

    private func remove(_ s: Action) {
        guard let i = macro.steps.firstIndex(where: { $0.id == s.id }) else { return }
        withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) {
            macro.steps.remove(at: i)
            removed = Removed(action: s, index: i)
            if open == s.id { open = nil }
        }
        Haptics.tap()
    }
}
