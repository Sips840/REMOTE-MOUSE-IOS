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

    enum Mode: String, CaseIterable { case live = "Live typing", compose = "Compose" }
    @State private var mode: Mode = .live
    @State private var focused = false
    @State private var typed: [Typed] = []
    @State private var count = 0
    @State private var altHeld = false
    @State private var altTask: Task<Void, Never>?
    @FocusState private var editorFocus: Bool
    @AppStorage("systemKeyboard") private var system = false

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

            if mode == .live { live } else { compose }

            specialKeys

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
