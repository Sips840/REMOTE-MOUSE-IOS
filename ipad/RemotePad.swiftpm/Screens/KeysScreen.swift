import SwiftUI

struct KeyCap: View {
    @Environment(\.pal) private var p
    let label: String
    var sub: String?
    var icon: String?
    var active = false
    var height: CGFloat = 52
    let run: () -> Void

    var body: some View {
        Button(action: run) {
            ZStack {
                if let icon {
                    Image(systemName: icon).font(.system(size: 17, weight: .semibold))
                } else {
                    Text(label).font(.system(size: label.count > 3 ? 14 : 18, weight: .medium, design: .rounded))
                        .minimumScaleFactor(0.6).lineLimit(1)
                }
                if let sub {
                    Text(sub)
                        .font(.system(size: 10, weight: .semibold, design: .rounded))
                        .foregroundStyle(p.dim)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                        .padding(6)
                }
            }
            .frame(maxWidth: .infinity)
            .frame(height: height)
        }
        .buttonStyle(.neu(12, active: active, depth: 0.7))
        .accessibilityLabel(label)
    }
}

struct KeysScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var keys: KeyState
    @State private var fnMode = true

    private let shortcuts: [(String, String, String, [String])] = [
        ("Copy", "doc.on.doc", "c", ["ctrl"]),
        ("Paste", "doc.on.clipboard", "v", ["ctrl"]),
        ("Cut", "scissors", "x", ["ctrl"]),
        ("Undo", "arrow.uturn.backward", "z", ["ctrl"]),
        ("Redo", "arrow.uturn.forward", "y", ["ctrl"]),
        ("All", "selection.pin.in.out", "a", ["ctrl"]),
        ("Save", "square.and.arrow.down", "s", ["ctrl"]),
        ("Find", "magnifyingglass", "f", ["ctrl"]),
        ("Snip", "camera.viewfinder", "s", ["win", "shift"]),
        ("Close", "xmark.square", "f4", ["alt"])
    ]

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                modifiers
                shortcutStrip
                navCluster
                numBlock
                HStack(alignment: .center, spacing: 16) {
                    VStack(spacing: 10) {
                        KeyCap(label: "Start", icon: "squareshape.split.2x2") { tap("win", plain: true) }
                        KeyCap(label: "Menu", icon: "contextualmenu.and.cursorarrow") { tap("menu") }
                        KeyCap(label: "PrtSc") { tap("printscreen") }
                    }
                    .frame(width: 72)
                    DPad(size: 190, center: "Enter") { d in
                        switch d {
                        case .up: tap("up")
                        case .down: tap("down")
                        case .left: tap("left")
                        case .right: tap("right")
                        case .center: tap("enter")
                        }
                    }
                    VStack(spacing: 10) {
                        KeyCap(label: "Space", icon: "space") { tap("space") }
                        KeyCap(label: "Bksp", icon: "delete.left") { tap("backspace") }
                        KeyCap(label: "Caps") { tap("capslock", plain: true) }
                    }
                    .frame(width: 72)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .scrollIndicators(.hidden)
    }

    private func tap(_ k: String, plain: Bool = false) {
        conn.key(k, plain ? [] : keys.consume())
    }

    private var modifiers: some View {
        VStack(spacing: 10) {
            HStack(spacing: 8) {
                ForEach(["shift", "ctrl", "win", "alt"], id: \.self) { m in
                    ModChip(mod: m).frame(maxWidth: .infinity)
                }
            }
            HStack(spacing: 8) {
                KeyCap(label: "Task View", icon: "rectangle.3.group", height: 44) { conn.key("tab", ["win"]) }
                KeyCap(label: "Desktop", icon: "menubar.dock.rectangle", height: 44) { conn.key("d", ["win"]) }
                KeyCap(label: "Explorer", icon: "folder", height: 44) { conn.key("e", ["win"]) }
                KeyCap(label: "Settings", icon: "gearshape", height: 44) { conn.key("i", ["win"]) }
            }
        }
    }

    private var shortcutStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(shortcuts.indices, id: \.self) { i in
                    let s = shortcuts[i]
                    Button { conn.key(s.2, s.3) } label: {
                        VStack(spacing: 4) {
                            Image(systemName: s.1).font(.system(size: 16))
                            Text(s.0).font(.system(size: 10, weight: .semibold, design: .rounded))
                        }
                        .frame(width: 58, height: 54)
                    }
                    .buttonStyle(.neu(14, depth: 0.7))
                }
            }
            .padding(.vertical, 8)
            .padding(.horizontal, 2)
        }
    }

    private var navCluster: some View {
        Grid(horizontalSpacing: 10, verticalSpacing: 10) {
            GridRow {
                KeyCap(label: "Esc") { tap("esc") }
                KeyCap(label: "Tab") { tap("tab") }
                VStack(spacing: 4) {
                    GlowToggle(isOn: $fnMode)
                    Text(fnMode ? "F keys" : "Numpad").font(.caps).foregroundStyle(fnMode ? p.on : p.accent)
                }
                .frame(maxWidth: .infinity)
            }
            GridRow {
                KeyCap(label: "Insert") { tap("insert") }
                KeyCap(label: "Home") { tap("home") }
                KeyCap(label: "PgUp") { tap("pgup") }
            }
            GridRow {
                KeyCap(label: "Delete") { tap("delete") }
                KeyCap(label: "End") { tap("end") }
                KeyCap(label: "PgDn") { tap("pgdn") }
            }
        }
    }

    // One 3x4 block: F1..F12 in Fn mode, the numpad otherwise. The other legend sits small in the corner.
    private var numBlock: some View {
        let rows: [[(String, String, String)]] = [
            [("f1", "num_div", "/"), ("f2", "num_mul", "*"), ("f3", "num_sub", "-")],
            [("f4", "num7", "7"), ("f5", "num8", "8"), ("f6", "num9", "9")],
            [("f7", "num4", "4"), ("f8", "num5", "5"), ("f9", "num6", "6")],
            [("f10", "num1", "1"), ("f11", "num2", "2"), ("f12", "num3", "3")]
        ]
        return HStack(alignment: .top, spacing: 10) {
            Grid(horizontalSpacing: 10, verticalSpacing: 10) {
                ForEach(rows.indices, id: \.self) { r in
                    GridRow {
                        ForEach(rows[r].indices, id: \.self) { c in
                            let k = rows[r][c]
                            KeyCap(label: fnMode ? k.0.uppercased() : k.2,
                                   sub: fnMode ? k.2 : k.0.uppercased(),
                                   active: false) { tap(fnMode ? k.0 : k.1) }
                        }
                    }
                }
                GridRow {
                    KeyCap(label: "0", sub: fnMode ? nil : "Num") { tap(fnMode ? "0" : "num0") }
                        .gridCellColumns(2)
                    KeyCap(label: ".") { fnMode ? conn.text(".") : tap("num_dec") }
                }
            }
            VStack(spacing: 10) {
                KeyCap(label: "+") { fnMode ? conn.text("+") : tap("num_add") }
                KeyCap(label: "=") { conn.text("=") }
                KeyCap(label: "Enter", icon: "return", active: true, height: 52 * 3 + 20) { tap("enter") }
            }
            .frame(width: 72)
        }
        .animation(.spring(response: 0.35, dampingFraction: 0.8), value: fnMode)
    }
}
