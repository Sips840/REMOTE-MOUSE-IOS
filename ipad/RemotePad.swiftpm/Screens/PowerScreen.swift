import SwiftUI

struct PowerScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    @EnvironmentObject private var toasts: Toasts
    @State private var pending: (name: String, until: Date)?
    @State private var aborting = false

    private struct Action {
        let id: String
        let name: String
        let icon: String
        let delayed: Bool
        let danger: Bool
    }

    private let actions = [
        Action(id: "shutdown", name: "Shut down", icon: "power", delayed: true, danger: true),
        Action(id: "restart", name: "Restart", icon: "arrow.triangle.2.circlepath", delayed: true, danger: true),
        Action(id: "sleep", name: "Sleep", icon: "moon", delayed: false, danger: false),
        Action(id: "hibernate", name: "Hibernate", icon: "moon.zzz", delayed: false, danger: false),
        Action(id: "logoff", name: "Sign out", icon: "rectangle.portrait.and.arrow.right", delayed: false, danger: true),
        Action(id: "lock", name: "Lock", icon: "lock", delayed: false, danger: false)
    ]

    var body: some View {
        ScrollView {
            VStack(spacing: 22) {
                if let pend = pending { countdown(pend) }

                VStack(alignment: .leading, spacing: 10) {
                    Caption("Delay for shut down and restart")
                    NeuSegmented(items: [0, 10, 30, 60], selection: $store.data.settings.powerDelay,
                                 title: { $0 == 0 ? "Now" : "\($0)s" })
                }
                .card()

                LazyVGrid(columns: [GridItem(.adaptive(minimum: 130), spacing: 18)], spacing: 26) {
                    ForEach(actions, id: \.id) { a in
                        HoldButton(title: a.name, icon: a.icon, tint: a.danger ? p.bad : nil) { run(a) }
                    }
                }
                .padding(.vertical, 8)
                .disabled(!conn.isConnected)
                .opacity(conn.isConnected ? 1 : 0.5)

                Text(conn.isConnected
                     ? "Press and hold to confirm. Shut down and restart can be aborted until the timer runs out."
                     : "Connect to a laptop to use power controls.")
                    .font(.footnote)
                    .foregroundStyle(p.dim)
                    .multilineTextAlignment(.center)
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
            .frame(maxWidth: 640)
            .frame(maxWidth: .infinity)
            .animation(.spring(response: 0.45, dampingFraction: 0.85), value: pending?.until)
        }
        .scrollIndicators(.hidden)
    }

    private func run(_ a: Action) {
        let delay = a.delayed ? store.settings.powerDelay : 0
        conn.power(a.id, delay: delay) { ok in
            guard ok else { return }
            if a.delayed && delay > 0 {
                pending = (a.name, Date().addingTimeInterval(Double(delay)))
                toasts.show("\(a.name) in \(delay)s", .warn)
            } else {
                toasts.show("\(a.name): sent to \(conn.displayName)", .success)
            }
        }
    }

    private func countdown(_ pend: (name: String, until: Date)) -> some View {
        TimelineView(.periodic(from: .now, by: 0.25)) { tl in
            let left = max(0, pend.until.timeIntervalSince(tl.date))
            HStack(spacing: 16) {
                ZStack {
                    Circle().stroke(p.well, lineWidth: 5)
                    Circle()
                        .trim(from: 0, to: CGFloat(left / Double(max(store.settings.powerDelay, 1))))
                        .stroke(p.bad, style: StrokeStyle(lineWidth: 5, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                        .shadow(color: p.dark ? p.bad : .clear, radius: 6)
                    Text("\(Int(left.rounded(.up)))").font(.big(26)).monospacedDigit().foregroundStyle(p.text)
                }
                .frame(width: 64, height: 64)
                VStack(alignment: .leading, spacing: 4) {
                    Text("\(pend.name) scheduled").font(.system(.headline, design: .rounded)).foregroundStyle(p.text)
                    Text(left > 0 ? "Abort before the timer runs out" : "Laptop is going down").font(.caption).foregroundStyle(p.dim)
                }
                Spacer()
                Button {
                    aborting = true
                    conn.power("abort") { ok in
                        aborting = false
                        if ok {
                            pending = nil
                            toasts.show("Aborted", .success)
                        }
                    }
                } label: {
                    Text(aborting ? "..." : "Abort").font(.label).padding(.horizontal, 18).frame(height: 44)
                }
                .buttonStyle(.neuCapsule(active: true, depth: 0.8))
                .disabled(left <= 0 || aborting)
            }
            .onChange(of: left <= 0) { _, done in
                if done {
                    Task {
                        try? await Task.sleep(nanoseconds: 3_000_000_000)
                        pending = nil
                    }
                }
            }
        }
        .card()
        .overlay(GlowRing(shape: RoundedRectangle(cornerRadius: 22, style: .continuous), on: true).opacity(0.6))
        .transition(.move(edge: .top).combined(with: .opacity))
    }
}
