import Foundation
import SwiftUI

// Startup breadcrumbs. Printed to the Playgrounds console and appended to a file with a
// synchronous write, so they survive a crash and the next launch can show where the last one stopped.
enum Trace {
    static let url: URL = {
        let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first ?? FileManager.default.temporaryDirectory
        return dir.appendingPathComponent("remotepad-trace.log")
    }()
    static var previous: [String] = []
    static var lastLaunchFailed = false
    private static var handle: FileHandle?
    private static let lock = NSLock()
    private static var mainBeat = Date()

    static func start() {
        let old = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        previous = old.split(separator: "\n").map(String.init)
        lastLaunchFailed = !previous.isEmpty && !previous.contains(where: { $0.hasSuffix("ready") })
        if !previous.isEmpty {
            print("[RemotePad] previous launch:\n" + previous.joined(separator: "\n"))
        }
        _ = FileManager.default.createFile(atPath: url.path, contents: nil)
        handle = try? FileHandle(forWritingTo: url)
        log("launch")
        watchMainThread()
    }

    static func log(_ s: String) {
        let line = "\(String(format: "%.3f", Date().timeIntervalSince1970.truncatingRemainder(dividingBy: 1000))) \(s)"
        print("[RemotePad] " + line)
        lock.lock()
        handle?.write(Data((line + "\n").utf8))
        try? handle?.synchronize()
        lock.unlock()
    }

    // A frozen main thread can't log anything itself, so a background timer notices it.
    private static var reported = false

    private static func watchMainThread() {
        let timer = DispatchSource.makeTimerSource(queue: .global(qos: .utility))
        timer.schedule(deadline: .now() + 1, repeating: 1)
        timer.setEventHandler {
            DispatchQueue.main.async {
                lock.lock()
                mainBeat = Date()
                lock.unlock()
            }
            lock.lock()
            let stale = Date().timeIntervalSince(mainBeat)
            lock.unlock()
            if stale > 3 && !reported {
                reported = true
                log("main thread stuck for \(Int(stale))s")
            } else if stale < 2 {
                reported = false
            }
        }
        timer.resume()
        watchdog = timer
    }

    private static var watchdog: DispatchSourceTimer?
}

// Shown instead of the app when the last launch never got going.
struct SafeModeView: View {
    let lines: [String]
    let start: (_ plain: Bool) -> Void

    var body: some View {
        NavigationStack {
            List {
                SwiftUI.Section {
                    Text("The last launch stopped before the app was ready. Take a screenshot of this screen and send it over, then try one of the options below.")
                        .font(.callout)
                }
                SwiftUI.Section("Last launch, step by step") {
                    ForEach(Array(lines.suffix(40).enumerated()), id: \.offset) { _, l in
                        Text(l).font(.system(.caption, design: .monospaced))
                    }
                }
                SwiftUI.Section {
                    Button("Start without effects (no animated background, no touch glow)") { start(true) }
                    Button("Start normally") { start(false) }
                }
            }
            .navigationTitle("RemotePad safe mode")
        }
    }
}
