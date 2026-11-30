import SwiftUI
import UIKit

// The app draws its own keyboards: the iPad's software keyboard sometimes never appears for apps run
// from Swift Playgrounds, and these also match the hardware look. "Use iPad keyboard" in Settings
// switches every field back to the system keyboard.

enum KBKey {
    case text(String)
    case backspace
    case enter
}

enum KeyMode {
    case text, digits, ip
}

// MARK: - One key

struct KBButton: View {
    @Environment(\.pal) private var p
    let label: String
    var icon: String?
    var active = false
    var popup = false
    var repeats = false
    var height: CGFloat = 46
    let fire: () -> Void

    @State private var down = false
    @State private var repeatTask: Task<Void, Never>?

    var body: some View {
        ZStack {
            if let icon {
                Image(systemName: icon).font(.system(size: 17, weight: .semibold))
            } else {
                Text(label).font(.system(size: label.count > 1 ? 15 : 21, weight: .regular, design: .rounded))
                    .minimumScaleFactor(0.6).lineLimit(1)
            }
        }
        .foregroundStyle(active ? p.on : p.text)
        .frame(maxWidth: .infinity)
        .frame(height: height)
        .raised(RoundedRectangle(cornerRadius: 9, style: .continuous), pressed: down, glow: active, depth: 0.55)
        .overlay(alignment: .top) {
            // Key preview bubble, like the iOS keyboard.
            if popup && down {
                Text(label)
                    .font(.system(size: 30, weight: .regular, design: .rounded))
                    .foregroundStyle(p.on)
                    .frame(width: 54, height: 58)
                    .raised(12, glow: true, depth: 0.7)
                    .offset(y: -64)
                    .transition(.scale(scale: 0.5, anchor: .bottom).combined(with: .opacity))
                    .allowsHitTesting(false)
            }
        }
        .zIndex(down ? 1 : 0)
        .contentShape(Rectangle())
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { _ in
                    guard !down else { return }
                    down = true
                    Haptics.tick()
                    if repeats {
                        fire()
                        repeatTask = Task {
                            try? await Task.sleep(nanoseconds: 450_000_000)
                            while !Task.isCancelled && down {
                                fire()
                                try? await Task.sleep(nanoseconds: 80_000_000)
                            }
                        }
                    }
                }
                .onEnded { _ in
                    repeatTask?.cancel()
                    if !repeats { fire() }
                    down = false
                }
        )
        .animation(.spring(response: 0.18, dampingFraction: 0.6), value: down)
        .accessibilityElement()
        .accessibilityLabel(label)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { fire() }
    }
}

// MARK: - Full keyboard

struct NeuKeyboard: View {
    @Environment(\.pal) private var p
    var returnLabel = "return"
    let onKey: (KBKey) -> Void

    @State private var layer = 0          // 0 letters, 1 numbers, 2 symbols
    @State private var shift = 0          // 0 off, 1 next letter, 2 caps lock

    private let letters = ["qwertyuiop", "asdfghjkl", "zxcvbnm"]
    private let numbers = ["1234567890", "-/:;()$&@\"", ".,?!'"]
    private let symbols = ["[]{}#%^*+=", "_\\|~<>€£¥•", ".,?!'"]

    private var rows: [String] { layer == 0 ? letters : (layer == 1 ? numbers : symbols) }

    var body: some View {
        VStack(spacing: 9) {
            keyRow(rows[0])
            keyRow(rows[1]).padding(.horizontal, layer == 0 ? 18 : 0)
            HStack(spacing: 6) {
                if layer == 0 {
                    KBButton(label: "shift", icon: shift == 2 ? "capslock.fill" : (shift == 1 ? "shift.fill" : "shift"), active: shift > 0) {
                        shift = (shift + 1) % 3
                    }
                    .frame(width: 52)
                } else {
                    KBButton(label: layer == 1 ? "#+=" : "123") { layer = layer == 1 ? 2 : 1 }
                        .frame(width: 52)
                }
                keyRow(rows[2])
                KBButton(label: "delete", icon: "delete.left", repeats: true) { onKey(.backspace) }
                    .frame(width: 52)
            }
            HStack(spacing: 6) {
                KBButton(label: layer == 0 ? "123" : "ABC") { layer = layer == 0 ? 1 : 0 }
                    .frame(width: 70)
                KBButton(label: "space") { onKey(.text(" ")) }
                KBButton(label: returnLabel, active: true) { onKey(.enter) }
                    .frame(width: 96)
            }
        }
        .padding(10)
        .well(18)
        .animation(.spring(response: 0.25, dampingFraction: 0.8), value: layer)
    }

    private func keyRow(_ chars: String) -> some View {
        HStack(spacing: 6) {
            ForEach(Array(chars).map(String.init), id: \.self) { ch in
                let shown = layer == 0 && shift > 0 ? ch.uppercased() : ch
                KBButton(label: shown, popup: true) {
                    onKey(.text(shown))
                    if shift == 1 { shift = 0 }
                }
            }
        }
    }
}

// MARK: - Number pad (PINs, IPs, ports)

struct NeuKeypad: View {
    var dot = false
    var height: CGFloat = 56
    let onKey: (KBKey) -> Void

    var body: some View {
        let rows = [["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"]]
        VStack(spacing: 10) {
            ForEach(rows, id: \.self) { r in
                HStack(spacing: 10) {
                    ForEach(r, id: \.self) { d in
                        KBButton(label: d, height: height) { onKey(.text(d)) }
                    }
                }
            }
            HStack(spacing: 10) {
                if dot {
                    KBButton(label: ".", height: height) { onKey(.text(".")) }
                } else {
                    Color.clear.frame(maxWidth: .infinity).frame(height: height)
                }
                KBButton(label: "0", height: height) { onKey(.text("0")) }
                KBButton(label: "delete", icon: "delete.left", repeats: true, height: height) { onKey(.backspace) }
            }
        }
    }
}

// MARK: - Text field that types with the app keyboard

struct KeyField: View {
    @Environment(\.pal) private var p
    @AppStorage("systemKeyboard") private var system = false
    let prompt: String
    @Binding var text: String
    var mode: KeyMode = .text
    var multiline = false
    var onSubmit: () -> Void = {}

    @State private var editing = false

    var body: some View {
        if system {
            TextField(prompt, text: $text, axis: multiline ? .vertical : .horizontal)
                .keyboardType(mode == .text ? .default : (mode == .ip ? .numbersAndPunctuation : .numberPad))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .foregroundStyle(p.text)
                .onSubmit(onSubmit)
        } else {
            Button { editing = true } label: {
                Text(text.isEmpty ? prompt : text)
                    .foregroundStyle(text.isEmpty ? p.dim : p.text)
                    .lineLimit(multiline ? nil : 1)
                    .truncationMode(.head)
                    .frame(maxWidth: .infinity, maxHeight: multiline ? .infinity : nil, alignment: multiline ? .topLeading : .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .sheet(isPresented: $editing) {
                KeyEntrySheet(prompt: prompt, text: $text, mode: mode, multiline: multiline) {
                    editing = false
                    onSubmit()
                }
                .environment(\.pal, p)
                .presentationDetents([.height(mode == .text ? (multiline ? 470 : 400) : 430)])
                .presentationDragIndicator(.visible)
            }
        }
    }
}

struct KeyEntrySheet: View {
    @Environment(\.pal) private var p
    let prompt: String
    @Binding var text: String
    let mode: KeyMode
    let multiline: Bool
    let done: () -> Void
    @State private var blink = false

    var body: some View {
        VStack(spacing: 14) {
            HStack {
                Caption(prompt)
                Spacer()
                if !text.isEmpty {
                    Button("Clear") { text = ""; Haptics.tap() }.font(.label).foregroundStyle(p.dim)
                }
                Button("Done", action: done)
                    .font(.label)
                    .padding(.horizontal, 16)
                    .frame(height: 34)
                    .buttonStyle(.neuCapsule(active: true, depth: 0.6))
            }
            ScrollViewReader { proxy in
                ScrollView {
                    HStack(alignment: .top, spacing: 1) {
                        Text(text.isEmpty ? " " : text)
                            .font(.system(.title3, design: .rounded))
                            .foregroundStyle(p.text)
                        Rectangle().fill(p.accent).frame(width: 2, height: 24).opacity(blink ? 1 : 0.1)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .id("end")
                }
                .onChange(of: text) { _, _ in proxy.scrollTo("end", anchor: .bottom) }
            }
            .frame(height: multiline ? 110 : 50)
            .well(14)

            if mode == .text {
                NeuKeyboard(returnLabel: multiline ? "return" : "done") { k in apply(k) }
            } else {
                NeuKeypad(dot: mode == .ip, height: 52) { k in apply(k) }
            }
        }
        .padding(16)
        .frame(maxWidth: 760)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(p.bg.ignoresSafeArea())
        .onAppear {
            withAnimation(.easeInOut(duration: 0.55).repeatForever(autoreverses: true)) { blink = true }
        }
    }

    private func apply(_ k: KBKey) {
        switch k {
        case .text(let s):
            if mode == .digits && !s.allSatisfy(\.isNumber) { return }
            text += s
        case .backspace:
            if !text.isEmpty { text.removeLast() }
        case .enter:
            if multiline { text += "\n" } else { done() }
        }
    }
}
