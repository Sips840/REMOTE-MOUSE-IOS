import Foundation
import Network

// Bonjour browser for agents advertising _remotepad._tcp.
@MainActor
final class Discovery: ObservableObject {
    struct Found: Identifiable, Hashable {
        let name: String
        var id: String { name }
    }

    @Published private(set) var found: [Found] = []
    @Published private(set) var running = false
    @Published private(set) var problem: String?

    private var browser: NWBrowser?

    func start() {
        guard browser == nil else { return }
        problem = nil
        let b = NWBrowser(for: .bonjour(type: Connection.service, domain: nil), using: NWParameters())
        b.stateUpdateHandler = { [weak self] st in
            MainActor.assumeIsolated { self?.onState(st) }
        }
        b.browseResultsChangedHandler = { [weak self] results, _ in
            MainActor.assumeIsolated {
                let names = results.compactMap { r -> Found? in
                    if case let .service(name, _, _, _) = r.endpoint { return Found(name: name) }
                    return nil
                }
                self?.found = names.sorted { $0.name < $1.name }
            }
        }
        b.start(queue: .main)
        browser = b
        running = true
    }

    func stop() {
        browser?.cancel()
        browser = nil
        running = false
    }

    func restart() {
        stop()
        found = []
        start()
    }

    private func onState(_ st: NWBrowser.State) {
        Trace.log("browser \(st)")
        switch st {
        case .failed(let err):
            problem = message(err)
            stop()
        case .waiting(let err):
            problem = message(err)
        case .ready:
            problem = nil
        default:
            break
        }
    }

    private func message(_ err: NWError) -> String {
        if case .dns(let code) = err, code == -65570 {
            return "Local Network access is off. Allow it in Settings > Privacy & Security > Local Network > RemotePad, or add the laptop by IP."
        }
        return "Can't search the network right now (\(err.localizedDescription)). You can still add the laptop by IP."
    }
}
