import SwiftUI

extension Color {
    init(hex: UInt32, alpha: Double = 1) {
        self.init(.sRGB,
                  red: Double((hex >> 16) & 0xFF) / 255,
                  green: Double((hex >> 8) & 0xFF) / 255,
                  blue: Double(hex & 0xFF) / 255,
                  opacity: alpha)
    }
}

// Light = soft grey hardware (raised plastic). Dark = charcoal console where "on" things glow.
struct Palette {
    let dark: Bool
    let bgTop: Color
    let bgBottom: Color
    let hi: Color          // raised surface, lit edge
    let lo: Color          // raised surface, shaded edge
    let well: Color        // grooves and slots
    let shadow: Color
    let light: Color       // highlight shadow (top left)
    let text: Color
    let dim: Color
    let glow: Color
    let accent: Color
    let line: Color
    let good: Color
    let bad: Color

    static let darkP = Palette(
        dark: true,
        bgTop: Color(hex: 0x41454C), bgBottom: Color(hex: 0x26292E),
        hi: Color(hex: 0x50545C), lo: Color(hex: 0x363940),
        well: Color(hex: 0x24262B),
        shadow: Color.black.opacity(0.55), light: Color.white.opacity(0.07),
        text: Color(hex: 0xD9DCE1), dim: Color(hex: 0x8B9099),
        glow: Color(hex: 0xF3F7FF), accent: Color(hex: 0xF0913A),
        line: Color.white.opacity(0.12),
        good: Color(hex: 0x7BD88F), bad: Color(hex: 0xF06A5E))

    static let lightP = Palette(
        dark: false,
        bgTop: Color(hex: 0xEDEEF0), bgBottom: Color(hex: 0xD2D4D8),
        hi: Color(hex: 0xF9FAFB), lo: Color(hex: 0xD6D8DC),
        well: Color(hex: 0xC8CBD0),
        shadow: Color(hex: 0x8E939B, alpha: 0.55), light: Color.white.opacity(0.95),
        text: Color(hex: 0x575C64), dim: Color(hex: 0x9499A1),
        glow: Color(hex: 0xF0913A), accent: Color(hex: 0xE57F2C),
        line: Color.white.opacity(0.8),
        good: Color(hex: 0x3FAE5C), bad: Color(hex: 0xD9483B))

    var raised: LinearGradient {
        LinearGradient(colors: [hi, lo], startPoint: .topLeading, endPoint: .bottomTrailing)
    }

    var bg: LinearGradient {
        LinearGradient(colors: [bgTop, bgBottom], startPoint: .top, endPoint: .bottom)
    }

    // What an "active" icon or label uses: white glow in the dark, orange in the light.
    var on: Color { dark ? glow : accent }
}

private struct PaletteKey: EnvironmentKey {
    static let defaultValue = Palette.darkP
}

extension EnvironmentValues {
    var pal: Palette {
        get { self[PaletteKey.self] }
        set { self[PaletteKey.self] = newValue }
    }
}

// MARK: - Surfaces

struct Raised<S: Shape>: ViewModifier {
    @Environment(\.pal) private var p
    let shape: S
    var pressed = false
    var glow = false
    var depth: CGFloat = 1

    func body(content: Content) -> some View {
        content.background {
            ZStack {
                if pressed {
                    shape.fill(p.lo
                        .shadow(.inner(color: p.shadow, radius: 4 * depth, x: 3 * depth, y: 3 * depth))
                        .shadow(.inner(color: p.light, radius: 3 * depth, x: -2 * depth, y: -2 * depth)))
                } else {
                    shape.fill(p.raised)
                        .shadow(color: p.shadow, radius: 6 * depth, x: 4 * depth, y: 4 * depth)
                        .shadow(color: p.light, radius: 5 * depth, x: -3 * depth, y: -3 * depth)
                    shape.stroke(LinearGradient(colors: [p.line, .clear], startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 1)
                }
                GlowRing(shape: shape, on: glow)
            }
        }
    }
}

struct GlowRing<S: Shape>: View {
    @Environment(\.pal) private var p
    let shape: S
    let on: Bool

    var body: some View {
        shape.stroke(p.glow.opacity(p.dark ? 0.85 : 0.7), lineWidth: p.dark ? 1.5 : 1.2)
            .shadow(color: p.glow.opacity(p.dark ? 0.9 : 0.35), radius: p.dark ? 6 : 4)
            .shadow(color: p.glow.opacity(p.dark ? 0.45 : 0.2), radius: p.dark ? 16 : 8)
            .opacity(on ? 1 : 0)
            .animation(.easeInOut(duration: 0.3), value: on)
            .allowsHitTesting(false)
    }
}

struct Well<S: Shape>: ViewModifier {
    @Environment(\.pal) private var p
    let shape: S
    var depth: CGFloat = 1

    func body(content: Content) -> some View {
        content.background(
            shape.fill(p.well
                .shadow(.inner(color: p.shadow, radius: 4 * depth, x: 2.5 * depth, y: 2.5 * depth))
                .shadow(.inner(color: p.light, radius: 3 * depth, x: -1.5 * depth, y: -1.5 * depth)))
        )
    }
}

extension View {
    func raised<S: Shape>(_ shape: S, pressed: Bool = false, glow: Bool = false, depth: CGFloat = 1) -> some View {
        modifier(Raised(shape: shape, pressed: pressed, glow: glow, depth: depth))
    }

    func raised(_ radius: CGFloat = 18, pressed: Bool = false, glow: Bool = false, depth: CGFloat = 1) -> some View {
        modifier(Raised(shape: RoundedRectangle(cornerRadius: radius, style: .continuous), pressed: pressed, glow: glow, depth: depth))
    }

    func well<S: Shape>(_ shape: S, depth: CGFloat = 1) -> some View {
        modifier(Well(shape: shape, depth: depth))
    }

    func well(_ radius: CGFloat = 14, depth: CGFloat = 1) -> some View {
        modifier(Well(shape: RoundedRectangle(cornerRadius: radius, style: .continuous), depth: depth))
    }

    // Card = raised panel with padding, the base block of most screens.
    func card(_ radius: CGFloat = 22, padding: CGFloat = 16) -> some View {
        self.padding(padding).frame(maxWidth: .infinity, alignment: .leading).raised(radius)
    }
}

// MARK: - Buttons

struct NeuStyle<S: Shape>: ButtonStyle {
    var shape: S
    var active = false
    var depth: CGFloat = 1

    func makeBody(configuration: Configuration) -> some View {
        NeuBody(label: configuration.label, pressed: configuration.isPressed, shape: shape, active: active, depth: depth)
    }
}

private struct NeuBody<S: Shape>: View {
    @Environment(\.pal) private var p
    @Environment(\.isEnabled) private var enabled
    let label: ButtonStyleConfiguration.Label
    let pressed: Bool
    let shape: S
    let active: Bool
    let depth: CGFloat

    var body: some View {
        label
            .foregroundStyle(active ? p.on : p.text)
            .contentShape(shape)
            .scaleEffect(pressed ? 0.95 : 1)
            .raised(shape, pressed: pressed || active && !p.dark, glow: active, depth: depth)
            .opacity(enabled ? 1 : 0.45)
            .animation(.spring(response: 0.22, dampingFraction: 0.6), value: pressed)
            .onChange(of: pressed) { _, down in
                if down { Haptics.press() }
            }
    }
}

extension ButtonStyle where Self == NeuStyle<RoundedRectangle> {
    static func neu(_ radius: CGFloat = 14, active: Bool = false, depth: CGFloat = 1) -> NeuStyle<RoundedRectangle> {
        NeuStyle(shape: RoundedRectangle(cornerRadius: radius, style: .continuous), active: active, depth: depth)
    }
}

extension ButtonStyle where Self == NeuStyle<Circle> {
    static func neuCircle(active: Bool = false, depth: CGFloat = 1) -> NeuStyle<Circle> {
        NeuStyle(shape: Circle(), active: active, depth: depth)
    }
}

extension ButtonStyle where Self == NeuStyle<Capsule> {
    static func neuCapsule(active: Bool = false, depth: CGFloat = 1) -> NeuStyle<Capsule> {
        NeuStyle(shape: Capsule(), active: active, depth: depth)
    }
}

// MARK: - Text styles

extension Font {
    static let label = Font.system(.footnote, design: .rounded).weight(.semibold)
    static let caps = Font.system(size: 11, weight: .bold, design: .rounded)
    static func big(_ size: CGFloat) -> Font { .system(size: size, weight: .thin, design: .rounded) }
}

struct Caption: View {
    @Environment(\.pal) private var p
    let text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text.uppercased())
            .font(.caps)
            .tracking(1.4)
            .foregroundStyle(p.dim)
    }
}
