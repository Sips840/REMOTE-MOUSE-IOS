import SwiftUI
import UIKit

// MARK: - Hidden text field that turns every keystroke into a message

final class KeyCatcherField: UITextField, UITextFieldDelegate {
    var onText: (String) -> Void = { _ in }
    var onBackspace: () -> Void = {}
    var onReturn: () -> Void = {}

    override init(frame: CGRect) {
        super.init(frame: frame)
        delegate = self
        autocorrectionType = .no
        autocapitalizationType = .none
        spellCheckingType = .no
        smartQuotesType = .no
        smartDashesType = .no
        smartInsertDeleteType = .no
        textColor = .clear
        tintColor = .clear
        backgroundColor = .clear
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    // Field always stays empty, so backspace has to be caught here rather than through text changes.
    override func deleteBackward() { onBackspace() }

    func textField(_ textField: UITextField, shouldChangeCharactersIn range: NSRange, replacementString string: String) -> Bool {
        if !string.isEmpty { onText(string) }
        return false
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        onReturn()
        return false
    }
}

struct KeyCatcher: UIViewRepresentable {
    @Binding var focused: Bool
    let dark: Bool
    let onText: (String) -> Void
    let onBackspace: () -> Void
    let onReturn: () -> Void

    func makeUIView(context: Context) -> KeyCatcherField { KeyCatcherField() }

    func updateUIView(_ v: KeyCatcherField, context: Context) {
        v.onText = onText
        v.onBackspace = onBackspace
        v.onReturn = onReturn
        v.keyboardAppearance = dark ? .dark : .light
        if focused && !v.isFirstResponder {
            Task { @MainActor in v.becomeFirstResponder() }
        } else if !focused && v.isFirstResponder {
            Task { @MainActor in v.resignFirstResponder() }
        }
    }
}

// MARK: - Screen

struct KeyboardScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    @EnvironmentObject private var keys: KeyState
    @EnvironmentObject private var toasts: Toasts

    enum Mode: String, CaseIterable { case live = "Live typing", compose = "Compose", snippets = "Snippets" }
    @State private var mode: Mode = .live
    @State private var focused = false
    @State private var typed: [Typed] = []
    @State private var count = 0
    @State private var altHeld = false
    @State private var altTask: Task<Void, Never>?
    @FocusState private var editorFocus: Bool
    @AppStorage("systemKeyboard") private var system = false
    @AppStorage("snippetSort") private var byUse = false
    @AppStorage("snippetsSeeded") private var snipSeeded = false
    @State private var snipQuery = ""
    @State private var editingSnippet: Snippet?

    private var typing: Bool { system ? focused : conn.isConnected }

    struct Typed: Identifiable {
        let id = UUID()
        let text: String
        let x: CGFloat
    }

    var body: some View {
        VStack(spacing: 14) {
            NeuSegmented(items: Mode.allCases, selection: $mode, title: { $0.rawValue })
                .padding(.horizontal, 16)
                .onChange(of: mode) { _, m in
                    focused = system && m == .live
                    editorFocus = system && m == .compose
                }

            switch mode {
            case .live: live
            case .compose: compose
            case .snippets: snippets
            }

            if mode != .snippets { specialKeys }

            if mode == .live && !system {
                NeuKeyboard { k in
                    guard conn.isConnected else { conn.notConnected(); return }
                    switch k {
                    case .text(let s): typedText(s)
                    case .backspace: send("backspace")
                    case .enter: send("enter")
                    }
                }
                .padding(.horizontal, 10)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .padding(.bottom, 8)
        .animation(.spring(response: 0.4, dampingFraction: 0.85), value: mode)
        .onAppear {
            if !snipSeeded {
                if store.data.snippets.isEmpty { store.data.snippets = Snippet.seeds() }
                snipSeeded = true
            }
        }
        .sheet(item: $editingSnippet) { s in
            SnippetEditor(snippet: s, isNew: !store.data.snippets.contains { $0.id == s.id }) { saveSnippet($0) }
                .environment(\.pal, p)
                .presentationDetents([.large])
        }
        .onDisappear {
            focused = false
            releaseAlt()
        }
    }

    // MARK: live

    private var live: some View {
        ZStack {
            Color.clear.well(26, depth: 1.1)
            VStack(spacing: 12) {
                Image(systemName: typing ? "keyboard.fill" : "keyboard")
                    .font(.system(size: system ? 44 : 34, weight: .ultraLight))
                    .foregroundStyle(typing ? p.on : p.dim)
                    .shadow(color: typing && p.dark ? p.glow : .clear, radius: 10)
                    .symbolEffect(.bounce, value: count)
                Text(typing ? "Typing to \(conn.displayName)" : (system ? "Tap to start typing" : "Connect a laptop to type"))
                    .font(.system(.headline, design: .rounded))
                    .foregroundStyle(p.text)
                Text(typing ? "Every key goes straight to the laptop. \(count) sent." : (system ? "Uses the iPad keyboard, including dictation." : "Keys below go straight to the laptop."))
                    .font(.footnote)
                    .foregroundStyle(p.dim)
                    .contentTransition(.numericText())
                if !keys.active.isEmpty {
                    Text("Next key with " + keys.active.map { $0.capitalized }.joined(separator: " + "))
                        .font(.label)
                        .foregroundStyle(p.accent)
                }
            }
            ForEach(typed) { t in
                FloatingKey(text: t.text).offset(x: t.x)
            }
            if system {
                KeyCatcher(focused: $focused, dark: p.dark, onText: typedText, onBackspace: { send("backspace") }, onReturn: { send("enter") })
                    .frame(width: 1, height: 1)
                    .opacity(0.01)
            }
        }
        .contentShape(Rectangle())
        .onTapGesture {
            guard system else { return }
            if conn.isConnected { focused.toggle() } else { conn.notConnected() }
        }
        .padding(.horizontal, 16)
        .animation(.spring(response: 0.35, dampingFraction: 0.75), value: focused)
    }

    private func typedText(_ s: String) {
        let mods = keys.consume()
        let single = s.count == 1 ? s.lowercased() : ""
        if !mods.isEmpty, single.count == 1, let ch = single.first, ch.isLetter || ch.isNumber, ch.isASCII {
            conn.key(single, mods)
        } else {
            conn.text(s)
        }
        bump(s)
    }

    private func send(_ k: String) {
        conn.key(k, keys.consume())
        bump(k == "backspace" ? "⌫" : (k == "enter" ? "⏎" : k))
    }

    private func bump(_ s: String) {
        count += 1
        Haptics.tick()
        let t = Typed(text: String(s.prefix(12)), x: CGFloat.random(in: -90...90))
        typed.append(t)
        if typed.count > 12 { typed.removeFirst() }
        Task {
            try? await Task.sleep(nanoseconds: 900_000_000)
            typed.removeAll { $0.id == t.id }
        }
    }

    // MARK: compose

    private var compose: some View {
        VStack(spacing: 12) {
            ZStack(alignment: .topLeading) {
                if system {
                    TextEditor(text: $store.data.draft)
                        .focused($editorFocus)
                        .scrollContentBackground(.hidden)
                        .font(.system(.body, design: .rounded))
                        .foregroundStyle(p.text)
                        .padding(10)
                } else {
                    KeyField(prompt: "Tap to write. It's sent in one go, and the draft saves itself.", text: $store.data.draft, multiline: true)
                        .font(.system(.body, design: .rounded))
                        .padding(16)
                }
                if system && store.data.draft.isEmpty {
                    Text("Write here, then send it in one go. Drafts are saved automatically.")
                        .font(.body)
                        .foregroundStyle(p.dim)
                        .padding(16)
                        .allowsHitTesting(false)
                }
            }
            .well(22)

            HStack(spacing: 10) {
                Text("\(store.data.draft.count) chars").font(.caption).monospacedDigit().foregroundStyle(p.dim)
                Spacer()
                Button {
                    let old = store.data.draft
                    guard !old.isEmpty else { return }
                    store.data.draft = ""
                    toasts.show("Draft cleared", .info) { store.data.draft = old }
                } label: { Image(systemName: "trash").frame(width: 44, height: 44) }
                    .buttonStyle(.neuCircle(depth: 0.7))
                    .accessibilityLabel("Clear draft")
                Button { sendDraft(enter: false) } label: {
                    Label("Send", systemImage: "paperplane").font(.label).padding(.horizontal, 16).frame(height: 44)
                }
                .buttonStyle(.neuCapsule(depth: 0.8))
                Button { sendDraft(enter: true) } label: {
                    Label("Send + Enter", systemImage: "return").font(.label).padding(.horizontal, 16).frame(height: 44)
                }
                .buttonStyle(.neuCapsule(active: true, depth: 0.8))
            }
        }
        .padding(.horizontal, 16)
        .disabled(false)
    }

    private func sendDraft(enter: Bool) {
        let s = store.data.draft
        guard !s.isEmpty else {
            toasts.show("Nothing to send yet", .info)
            return
        }
        guard conn.isConnected else { conn.notConnected(); return }
        conn.text(s)
        if enter { conn.key("enter") }
        conn.addClip(s, .toLaptop)
        toasts.show("Sent \(s.count) characters", .success) { store.data.draft = s }
        store.data.draft = ""
    }

    // MARK: snippets

    private var shownSnippets: [Snippet] {
        let q = snipQuery.trimmingCharacters(in: .whitespaces)
        let list = q.isEmpty ? store.data.snippets : store.data.snippets.filter {
            $0.title.localizedCaseInsensitiveContains(q) || $0.text.localizedCaseInsensitiveContains(q)
        }
        guard byUse else { return list }
        return list.sorted { a, b in
            a.uses != b.uses ? a.uses > b.uses : (a.lastUsed ?? .distantPast) > (b.lastUsed ?? .distantPast)
        }
    }

    private var snippets: some View {
        VStack(spacing: 12) {
            HStack(spacing: 10) {
                SearchField(prompt: "Search \(store.data.snippets.count) snippets", text: $snipQuery)
                Button {
                    byUse.toggle()
                    Haptics.tick()
                } label: {
                    Image(systemName: byUse ? "flame.fill" : "list.bullet").font(.system(size: 15, weight: .semibold)).frame(width: 46, height: 46)
                }
                .buttonStyle(.neuCircle(active: byUse, depth: 0.7))
                .accessibilityLabel(byUse ? "Sorted by most used" : "Sorted by your order")
                Button { editingSnippet = Snippet() } label: {
                    Image(systemName: "plus").font(.system(size: 15, weight: .bold)).frame(width: 46, height: 46)
                }
                .buttonStyle(.neuCircle(active: true, depth: 0.7))
                .accessibilityLabel("New snippet")
            }
            .padding(.horizontal, 16)

            if store.data.snippets.isEmpty {
                EmptyState(icon: "text.badge.plus", title: "No snippets",
                           message: "Save text you type often. Tap one to type it on the laptop.",
                           action: "New snippet") { editingSnippet = Snippet() }
                    .frame(maxHeight: .infinity)
            } else {
                ScrollView {
                    LazyVStack(spacing: 10) {
                        if shownSnippets.isEmpty {
                            Text("No snippet matches \"\(snipQuery)\".").font(.subheadline).foregroundStyle(p.dim).padding(.top, 20)
                        }
                        ForEach(shownSnippets) { s in snippetRow(s) }
                        Text("Tap to type. Hold for more. {date}, {time} and {clipboard} get filled in.")
                            .font(.caption)
                            .foregroundStyle(p.dim)
                            .multilineTextAlignment(.center)
                            .padding(.top, 6)
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 16)
                }
                .scrollIndicators(.hidden)
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private func snippetRow(_ s: Snippet) -> some View {
        Button { typeSnippet(s, enter: false) } label: {
            HStack(spacing: 12) {
                Image(systemName: "text.quote")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(p.on)
                    .frame(width: 28)
                VStack(alignment: .leading, spacing: 4) {
                    Text(s.title.isEmpty ? "Untitled" : s.title)
                        .font(.system(.headline, design: .rounded))
                        .foregroundStyle(p.text)
                        .lineLimit(1)
                    Text(s.text.replacingOccurrences(of: "\n", with: " "))
                        .font(.footnote)
                        .foregroundStyle(p.dim)
                        .lineLimit(2)
                }
                Spacer(minLength: 6)
                if s.uses > 0 {
                    Text("\(s.uses)x").font(.caption.weight(.semibold)).monospacedDigit().foregroundStyle(p.dim)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(.neu(18, depth: 0.7))
        .contextMenu {
            Button { typeSnippet(s, enter: false) } label: { Label("Type", systemImage: "keyboard") }
            Button { typeSnippet(s, enter: true) } label: { Label("Type and press Enter", systemImage: "return") }
            Button { editingSnippet = s } label: { Label("Edit", systemImage: "pencil") }
            Button { duplicateSnippet(s) } label: { Label("Duplicate", systemImage: "plus.square.on.square") }
            Button(role: .destructive) { deleteSnippet(s) } label: { Label("Delete", systemImage: "trash") }
        }
    }

    private func typeSnippet(_ s: Snippet, enter: Bool) {
        guard conn.isConnected else { conn.notConnected(); return }
        let t = ActionRunner.fill(s.text)
        guard !t.isEmpty else {
            toasts.show(s.text.contains("{clipboard}") ? "This device's clipboard is empty" : "That snippet is empty", .warn)
            return
        }
        conn.text(t)
        if enter { conn.key("enter") }
        Haptics.tap()
        if let i = store.data.snippets.firstIndex(where: { $0.id == s.id }) {
            store.data.snippets[i].uses += 1
            store.data.snippets[i].lastUsed = Date()
        }
        toasts.show("Typed \(s.title.isEmpty ? "snippet" : s.title)", .success)
    }

    private func saveSnippet(_ s: Snippet) {
        var s = s
        if s.title.trimmingCharacters(in: .whitespaces).isEmpty {
            s.title = String(s.text.replacingOccurrences(of: "\n", with: " ").prefix(30))
        }
        if let i = store.data.snippets.firstIndex(where: { $0.id == s.id }) {
            store.data.snippets[i] = s
            toasts.show("Saved \(s.title)", .success)
        } else {
            store.data.snippets.append(s)
            toasts.show("Added \(s.title)", .success)
        }
    }

    private func duplicateSnippet(_ s: Snippet) {
        var c = s
        c.id = UUID()
        c.title = s.title + " copy"
        c.uses = 0
        c.lastUsed = nil
        let i = store.data.snippets.firstIndex { $0.id == s.id } ?? (store.data.snippets.count - 1)
        store.data.snippets.insert(c, at: min(i + 1, store.data.snippets.count))
        toasts.show("Made a copy of \(s.title)", .success)
    }

    private func deleteSnippet(_ s: Snippet) {
        guard let i = store.data.snippets.firstIndex(where: { $0.id == s.id }) else { return }
        store.data.snippets.remove(at: i)
        toasts.show("Deleted \(s.title.isEmpty ? "snippet" : s.title)", .info) {
            guard !store.data.snippets.contains(where: { $0.id == s.id }) else { return }
            store.data.snippets.insert(s, at: min(i, store.data.snippets.count))
        }
    }

    // MARK: special keys

    private var specialKeys: some View {
        VStack(spacing: 10) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(KeyState.order, id: \.self) { m in ModChip(mod: m) }
                    Divider().frame(height: 30)
                    keyChip("esc", "Esc")
                    keyChip("tab", "Tab")
                    altTab
                    keyChip("delete", "Del")
                    keyChip("home", "Home")
                    keyChip("end", "End")
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 6)
            }
            HStack(spacing: 8) {
                iconKey("arrow.left", "left")
                iconKey("arrow.up", "up")
                iconKey("arrow.down", "down")
                iconKey("arrow.right", "right")
                iconKey("delete.left", "backspace")
                iconKey("return", "enter", active: true)
            }
            .padding(.horizontal, 16)
        }
    }

    private func keyChip(_ k: String, _ label: String) -> some View {
        Button { send(k) } label: {
            Text(label).font(.label).padding(.horizontal, 14).frame(height: 40)
        }
        .buttonStyle(.neu(12, depth: 0.7))
    }

    private func iconKey(_ icon: String, _ k: String, active: Bool = false) -> some View {
        Button { send(k) } label: {
            Image(systemName: icon).font(.system(size: 16, weight: .semibold)).frame(maxWidth: .infinity).frame(height: 46)
        }
        .buttonStyle(.neu(12, active: active, depth: 0.7))
        .accessibilityLabel(k)
    }

    // Alt stays held between taps so you can step through the switcher, released after a pause.
    private var altTab: some View {
        Button {
            guard conn.isConnected else { conn.notConnected(); return }
            if !altHeld {
                conn.keyState("alt", down: true)
                altHeld = true
            }
            conn.key("tab")
            Haptics.tick()
            altTask?.cancel()
            altTask = Task {
                try? await Task.sleep(nanoseconds: 1_300_000_000)
                if !Task.isCancelled { releaseAlt() }
            }
        } label: {
            Text(altHeld ? "Alt+Tab…" : "Alt+Tab").font(.label).padding(.horizontal, 14).frame(height: 40)
        }
        .buttonStyle(.neu(12, active: altHeld, depth: 0.7))
    }

    private func releaseAlt() {
        altTask?.cancel()
        if altHeld {
            conn.keyState("alt", down: false)
            altHeld = false
        }
    }
}

struct FloatingKey: View {
    @Environment(\.pal) private var p
    let text: String
    @State private var go = false

    var body: some View {
        Text(text)
            .font(.system(size: 22, weight: .semibold, design: .rounded))
            .foregroundStyle(p.on)
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
            .raised(10, glow: true, depth: 0.5)
            .scaleEffect(go ? 0.7 : 1.1)
            .offset(y: go ? -150 : 40)
            .opacity(go ? 0 : 1)
            .onAppear { withAnimation(.easeOut(duration: 0.9)) { go = true } }
            .allowsHitTesting(false)
    }
}

struct ModChip: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var keys: KeyState
    let mod: String

    var body: some View {
        let l = keys.latch(mod)
        Button { keys.tap(mod) } label: {
            HStack(spacing: 6) {
                if mod == "win" {
                    Image(systemName: "squareshape.split.2x2")
                } else {
                    Text(mod == "ctrl" ? "Ctrl" : mod.capitalized)
                }
                if l == .locked {
                    Image(systemName: "lock.fill").font(.system(size: 9))
                }
            }
            .font(.label)
            .padding(.horizontal, 14)
            .frame(height: 40)
        }
        .buttonStyle(.neu(12, active: l != .off, depth: 0.7))
        .accessibilityLabel(mod)
        .accessibilityValue(l == .off ? "off" : (l == .once ? "next key" : "locked"))
    }
}

@MainActor
struct SnippetEditor: View {
    @Environment(\.pal) private var p
    @Environment(\.dismiss) private var dismiss
    @State var snippet: Snippet
    let isNew: Bool
    let save: (Snippet) -> Void

    private var valid: Bool { !snippet.text.isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Button("Cancel") { dismiss() }.font(.label).foregroundStyle(p.dim)
                Spacer()
                Text(isNew ? "New snippet" : "Edit snippet").font(.system(.headline, design: .rounded)).foregroundStyle(p.text)
                Spacer()
                Button("Save") {
                    save(snippet)
                    dismiss()
                }
                .font(.label)
                .padding(.horizontal, 16)
                .frame(height: 36)
                .buttonStyle(.neuCapsule(active: valid, depth: 0.6))
                .disabled(!valid)
            }
            Caption("Title")
            KeyField(prompt: "Leave empty to use the start of the text", text: $snippet.title)
                .padding(.horizontal, 16)
                .frame(height: 46)
                .well(Capsule())
            Caption("Text")
            KeyField(prompt: "What gets typed on the laptop", text: $snippet.text, multiline: true)
                .font(.system(.body, design: .rounded))
                .frame(minHeight: 140)
                .padding(16)
                .well(18)
            HStack(spacing: 8) {
                ForEach(["{date}", "{time}", "{clipboard}"], id: \.self) { t in
                    Button(t) {
                        snippet.text += t
                        Haptics.tick()
                    }
                    .font(.caption.weight(.semibold))
                    .padding(.horizontal, 10)
                    .frame(height: 30)
                    .buttonStyle(.neuCapsule(depth: 0.5))
                }
            }
            Text("{date} and {time} are filled in when you tap it, {clipboard} is this device's clipboard.")
                .font(.footnote)
                .foregroundStyle(p.dim)
            if snippet.text.contains("{") {
                Caption("Preview")
                Text(ActionRunner.fill(snippet.text))
                    .font(.subheadline)
                    .foregroundStyle(p.text)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
                    .well(14)
            }
            Spacer()
        }
        .padding(20)
        .frame(maxWidth: 720)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(p.bg.ignoresSafeArea())
    }
}
