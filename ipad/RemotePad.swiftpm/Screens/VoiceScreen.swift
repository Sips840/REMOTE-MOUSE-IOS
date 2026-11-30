import SwiftUI
import UIKit
import Speech
import AVFoundation

// MARK: - Listening

// Speech and audio callbacks arrive on background queues. Every closure handed to them is built in a
// nonisolated static helper (so it isn't treated as main actor code) and hops back with Task { @MainActor }.
@MainActor
final class VoiceListener: ObservableObject {
    enum Phase: Equatable {
        case idle, needsSetup, asking, listening
        case denied(String)
        case failed(String)
    }

    struct Heard: Equatable {
        let id = UUID()
        let text: String
    }

    enum VoiceError: LocalizedError {
        case noMic
        var errorDescription: String? { "No microphone input was found." }
    }

    @Published private(set) var phase: Phase = .idle
    @Published private(set) var transcript = ""
    @Published private(set) var level: Double = 0
    @Published private(set) var heard: Heard?
    @Published private(set) var note: String?

    private var engine: AVAudioEngine?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var watchdog: Task<Void, Never>?
    private var lastChange = Date()
    private var started = Date()
    private var sessionOn = false
    private var wanted = false

    // Asking for permission without these Info.plist keys crashes the app, so check them first.
    static var configured: Bool {
        Bundle.main.object(forInfoDictionaryKey: "NSSpeechRecognitionUsageDescription") != nil &&
            Bundle.main.object(forInfoDictionaryKey: "NSMicrophoneUsageDescription") != nil
    }

    init() {
        phase = Self.configured ? .idle : .needsSetup
    }

    var listening: Bool { phase == .listening }

    func toggle() {
        if listening { finish() } else { start() }
    }

    func retry() {
        phase = Self.configured ? .idle : .needsSetup
        start()
    }

    func start() {
        guard Self.configured else {
            phase = .needsSetup
            return
        }
        guard phase != .listening && phase != .asking else { return }
        wanted = true
        note = nil
        switch SFSpeechRecognizer.authorizationStatus() {
        case .authorized:
            askMic()
        case .notDetermined:
            phase = .asking
            Self.askSpeech { [weak self] ok in
                Task { @MainActor in
                    guard let self, self.wanted else { return }
                    if ok {
                        self.askMic()
                    } else {
                        self.phase = .denied("Speech Recognition is turned off for RemotePad.")
                    }
                }
            }
        default:
            phase = .denied("Speech Recognition is turned off for RemotePad.")
        }
    }

    private func askMic() {
        switch AVAudioApplication.shared.recordPermission {
        case .granted:
            begin()
        case .undetermined:
            phase = .asking
            Self.askRecord { [weak self] ok in
                Task { @MainActor in
                    guard let self, self.wanted else { return }
                    if ok {
                        self.begin()
                    } else {
                        self.phase = .denied("Microphone access is turned off for RemotePad.")
                    }
                }
            }
        default:
            phase = .denied("Microphone access is turned off for RemotePad.")
        }
    }

    private func begin() {
        guard wanted else { return }
        // Commands are English, so prefer the English recognizer.
        guard let rec = SFSpeechRecognizer(locale: Locale(identifier: "en-US")) ?? SFSpeechRecognizer(), rec.isAvailable else {
            phase = .failed("Speech recognition isn't available right now. It may need an internet connection.")
            return
        }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .measurement, options: .duckOthers)
            try session.setActive(true, options: .notifyOthersOnDeactivation)
            sessionOn = true

            let req = SFSpeechAudioBufferRecognitionRequest()
            req.shouldReportPartialResults = true
            if rec.supportsOnDeviceRecognition { req.requiresOnDeviceRecognition = true }

            let eng = AVAudioEngine()
            let input = eng.inputNode
            let fmt = input.outputFormat(forBus: 0)
            guard fmt.sampleRate > 0 && fmt.channelCount > 0 else { throw VoiceError.noMic }
            input.installTap(onBus: 0, bufferSize: 1024, format: fmt, block: Self.tap(req) { [weak self] v in
                Task { @MainActor in self?.meter(v) }
            })
            eng.prepare()
            try eng.start()
            engine = eng
            request = req
            transcript = ""
            started = Date()
            lastChange = Date()
            phase = .listening
            Haptics.press()
            task = rec.recognitionTask(with: req, resultHandler: Self.results { [weak self] text, final, failed in
                Task { @MainActor in self?.got(text, final: final, failed: failed) }
            })
            watch()
        } catch {
            teardown()
            phase = .failed("Couldn't start the microphone: \(error.localizedDescription)")
        }
    }

    // Done talking: hand over what was heard.
    func finish() {
        guard phase == .listening else { return }
        let t = transcript.trimmingCharacters(in: .whitespacesAndNewlines)
        teardown()
        phase = .idle
        Haptics.tap()
        if t.isEmpty {
            note = "Didn't catch that. Tap the mic and try again."
        } else {
            heard = Heard(text: t)
        }
    }

    // Leaving the screen: drop everything, run nothing.
    func stop() {
        wanted = false
        teardown()
        if phase == .listening || phase == .asking { phase = .idle }
    }

    private func got(_ text: String?, final: Bool, failed: Bool) {
        guard phase == .listening else { return }
        if let text, !text.isEmpty, text != transcript {
            transcript = text
            lastChange = Date()
        }
        if final || failed { finish() }
    }

    private func meter(_ rms: Float) {
        guard phase == .listening else { return }
        let db = 20 * log10(max(Double(rms), 0.000_01))
        let v = min(1, max(0, (db + 50) / 45))
        level = level * 0.6 + v * 0.4
    }

    // Stops by itself after a pause in speech, or when nothing is said at all.
    private func watch() {
        watchdog?.cancel()
        watchdog = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 250_000_000)
                guard let self, self.phase == .listening else { return }
                let since = Date().timeIntervalSince(self.started)
                if !self.transcript.isEmpty && Date().timeIntervalSince(self.lastChange) > 1.6 {
                    self.finish()
                    return
                }
                if (self.transcript.isEmpty && since > 8) || since > 30 {
                    self.finish()
                    return
                }
            }
        }
    }

    private func teardown() {
        watchdog?.cancel()
        watchdog = nil
        if let e = engine {
            e.stop()
            e.inputNode.removeTap(onBus: 0)
        }
        engine = nil
        request?.endAudio()
        request = nil
        task?.cancel()
        task = nil
        if sessionOn {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            sessionOn = false
        }
        level = 0
    }

    nonisolated private static func askSpeech(_ done: @escaping @Sendable (Bool) -> Void) {
        SFSpeechRecognizer.requestAuthorization { st in done(st == .authorized) }
    }

    nonisolated private static func askRecord(_ done: @escaping @Sendable (Bool) -> Void) {
        AVAudioApplication.requestRecordPermission { ok in done(ok) }
    }

    nonisolated private static func tap(_ req: SFSpeechAudioBufferRecognitionRequest, _ level: @escaping @Sendable (Float) -> Void) -> AVAudioNodeTapBlock {
        return { buf, _ in
            req.append(buf)
            guard let ch = buf.floatChannelData?[0] else { return }
            let n = Int(buf.frameLength)
            guard n > 0 else { return }
            var sum: Float = 0
            for i in 0..<n { sum += ch[i] * ch[i] }
            level(sqrt(sum / Float(n)))
        }
    }

    nonisolated private static func results(_ out: @escaping @Sendable (String?, Bool, Bool) -> Void) -> (SFSpeechRecognitionResult?, Error?) -> Void {
        return { result, error in
            out(result?.bestTranscription.formattedString, result?.isFinal ?? false, error != nil)
        }
    }
}

// MARK: - Parsing

struct VoiceParsed {
    var action: Action?
    var understood: String
}

@MainActor
enum VoiceParser {
    static func parse(_ raw: String, apps: [AppItem], macros: [Macro], brightness: Double?) -> VoiceParsed {
        let original = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        var s = clean(original)
        for pre in ["hey laptop ", "hey ", "okay ", "ok ", "please ", "can you ", "could you ", "would you "] where s.hasPrefix(pre) {
            s = String(s.dropFirst(pre.count))
        }
        if s.hasSuffix(" please") { s = String(s.dropLast(7)) }

        func ok(_ a: Action) -> VoiceParsed { VoiceParsed(action: a, understood: a.summary(macros)) }
        func no(_ msg: String) -> VoiceParsed { VoiceParsed(action: nil, understood: msg) }

        guard !s.isEmpty else { return no("Didn't catch anything") }
        let words = s.split(separator: " ").map(String.init)
        let first = words.first ?? ""
        let rest = words.dropFirst().joined(separator: " ")

        // Typing keeps the original capitalisation.
        if first == "type" || first == "write" {
            let t = remainder(original, after: first)
            return t.isEmpty ? no("Type what? Try \"type hello there\"") : ok(.typing(t))
        }
        if first == "press" || first == "hit" || first == "push" {
            guard let a = combo(Array(words.dropFirst())) else { return no("Couldn't tell which key \"\(rest)\" is") }
            return ok(a)
        }

        let media: [String: String] = [
            "play": "play_pause", "pause": "play_pause", "resume": "play_pause", "play pause": "play_pause",
            "play music": "play_pause", "pause music": "play_pause", "play the music": "play_pause", "pause the music": "play_pause",
            "stop": "stop", "stop music": "stop", "stop the music": "stop",
            "next": "next", "next track": "next", "next song": "next", "skip": "next", "skip song": "next", "skip this": "next",
            "previous": "prev", "previous track": "prev", "previous song": "prev", "last song": "prev", "go back a song": "prev"
        ]
        if let m = media[s] { return ok(.mediaKey(m)) }
        if ["mute", "mute it", "mute volume", "mute the volume", "mute sound", "mute the sound", "mute audio", "silence", "be quiet"].contains(s) {
            return ok(.muting(.on))
        }
        if ["unmute", "un mute", "unmute it", "unmute volume", "unmute sound", "unmute the sound", "sound on"].contains(s) {
            return ok(.muting(.off))
        }
        if s.contains("screenshot") || s.contains("screen shot") || s.contains("capture the screen") || s == "capture screen" {
            return ok(.make(.screenshot))
        }
        if (s.contains("find") || s.contains("where")) && (s.contains("cursor") || s.contains("mouse") || s.contains("pointer")) {
            return ok(.make(.findCursor))
        }
        if first == "lock" { return ok(.system("lock")) }
        if s == "sleep" || s.hasPrefix("go to sleep") || s.hasPrefix("sleep ") || s.hasPrefix("put the laptop to sleep") {
            return ok(.system("sleep"))
        }

        if s.contains("volume") || s == "louder" || s == "quieter" || s == "turn it up" || s == "turn it down" {
            if let n = number(words) { return ok(.volume(Double(min(100, n)) / 100)) }
            if ["up", "louder", "raise", "increase", "turn it up"].contains(where: { s.contains($0) }) { return ok(.mediaKey("vol_up")) }
            if ["down", "lower", "quieter", "decrease", "turn it down"].contains(where: { s.contains($0) }) { return ok(.mediaKey("vol_down")) }
            return no("Say a level, like \"volume 40\"")
        }
        if s.contains("brightness") || s.contains("dim the screen") || s.contains("brighter") || s.contains("dimmer") {
            if let n = number(words) { return ok(.bright(Double(min(100, n)) / 100)) }
            let cur = (brightness ?? 50) / 100
            if ["up", "brighter", "raise", "increase"].contains(where: { s.contains($0) }) { return ok(.bright(min(1, cur + 0.2))) }
            if ["down", "dim", "lower", "decrease"].contains(where: { s.contains($0) }) { return ok(.bright(max(0, cur - 0.2))) }
            return no("Say a level, like \"brightness 60\"")
        }

        // Scenes. "run" and "start" fall through to apps when no scene matches.
        for trig in ["run scene", "start scene", "play scene", "launch scene", "activate", "scene", "run", "start"] where s.hasPrefix(trig + " ") {
            let q = String(s.dropFirst(trig.count + 1))
            if let m = ActionRunner.best(q, macros, { $0.name }) { return ok(.scene(m.id)) }
            if trig != "run" && trig != "start" { return no("No scene called \"\(q)\"") }
            break
        }

        for trig in ["search for", "search", "google", "look up"] where s.hasPrefix(trig + " ") {
            let q = String(s.dropFirst(trig.count + 1)).trimmingCharacters(in: .whitespaces)
            let enc = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? q
            return ok(.site("https://www.google.com/search?q=\(enc)"))
        }

        for trig in ["go to", "navigate to", "browse to", "visit", "open website", "open the website"] where s.hasPrefix(trig + " ") {
            let q = String(s.dropFirst(trig.count + 1))
            guard let a = site(q) else { return no("\"\(q)\" doesn't look like a website") }
            return ok(a)
        }

        for trig in ["open", "launch", "start", "run", "switch to"] where s.hasPrefix(trig + " ") {
            var q = String(s.dropFirst(trig.count + 1))
            for junk in ["the ", "app "] where q.hasPrefix(junk) { q = String(q.dropFirst(junk.count)) }
            if q.hasSuffix(" app") { q = String(q.dropLast(4)) }
            if q.contains(".") && !q.contains(" ") || q.contains(" dot "), let a = site(q) { return ok(a) }
            if apps.isEmpty {
                // No app list yet: keep the name, the runner matches it when the list arrives.
                return ok(.app(id: "", name: q.capitalized))
            }
            if let a = ActionRunner.best(q, apps, { $0.name }) { return ok(.app(id: a.id, name: a.name)) }
            if let m = ActionRunner.best(q, macros, { $0.name }) { return ok(.scene(m.id)) }
            return no("No app called \"\(q)\" on the laptop")
        }

        return no("Didn't understand that. Try \"open Spotify\" or \"volume 40\".")
    }

    private static func clean(_ s: String) -> String {
        var t = s.lowercased()
        for ch in [",", "!", "?", "\""] { t = t.replacingOccurrences(of: ch, with: " ") }
        t = t.trimmingCharacters(in: CharacterSet(charactersIn: ".").union(.whitespacesAndNewlines))
        return t.split(separator: " ").joined(separator: " ")
    }

    // Text after the first occurrence of `word ` in the original, case kept.
    private static func remainder(_ original: String, after word: String) -> String {
        guard let r = original.range(of: word + " ", options: .caseInsensitive) else { return "" }
        return String(original[r.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func site(_ raw: String) -> Action? {
        var q = raw.lowercased().replacingOccurrences(of: " dot ", with: ".")
        q = q.trimmingCharacters(in: CharacterSet(charactersIn: ".").union(.whitespaces))
        if !q.contains(".") && !q.contains(" ") { q += ".com" }
        guard let u = WebScreen.normalize(q) else { return nil }
        return .site(u)
    }

    private static let units: [String: Int] = [
        "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
        "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16,
        "seventeen": 17, "eighteen": 18, "nineteen": 19
    ]
    private static let tens: [String: Int] = [
        "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90
    ]

    private static func number(_ words: [String]) -> Int? {
        for (i, w) in words.enumerated() {
            let digits = w.filter { $0.isNumber }
            if !digits.isEmpty, let n = Int(digits) { return n }
            if ["hundred", "max", "maximum", "full"].contains(w) { return 100 }
            if w == "half" { return 50 }
            if w == "off" { return 0 }
            let next = i + 1 < words.count ? words[i + 1] : ""
            if let t = tens[w] {
                if let u = units[next], u < 10 { return t + u }
                return t
            }
            if let u = units[w] { return next == "hundred" ? u * 100 : u }
        }
        return nil
    }

    // "control shift t", "alt f4", "windows d", "page down", "f 5".
    private static func combo(_ tokens: [String]) -> Action? {
        let modMap = ["control": "ctrl", "ctrl": "ctrl", "command": "ctrl", "cmd": "ctrl", "alt": "alt", "option": "alt",
                      "shift": "shift", "windows": "win", "window": "win", "win": "win", "super": "win", "start": "win"]
        let filler: Set<String> = ["and", "plus", "key", "keys", "the", "button", "then"]
        let parts = tokens.flatMap { $0.split(whereSeparator: { $0 == "-" || $0 == "+" }).map(String.init) }
        var mods: [String] = []
        var rest: [String] = []
        for t in parts where !filler.contains(t) {
            if let m = modMap[t], rest.isEmpty {
                if !mods.contains(m) { mods.append(m) }
            } else {
                rest.append(t)
            }
        }
        let name = rest.joined(separator: " ")
        let aliases = [
            "return": "enter", "enter": "enter", "escape": "esc", "esc": "esc", "space": "space", "spacebar": "space",
            "space bar": "space", "tab": "tab", "backspace": "backspace", "back space": "backspace", "delete": "delete",
            "del": "delete", "up": "up", "up arrow": "up", "arrow up": "up", "down": "down", "down arrow": "down",
            "arrow down": "down", "left": "left", "left arrow": "left", "arrow left": "left", "right": "right",
            "right arrow": "right", "arrow right": "right", "home": "home", "end": "end", "page up": "pgup",
            "page down": "pgdn", "print screen": "printscreen", "caps lock": "capslock", "insert": "insert",
            "menu": "menu", "num lock": "numlock"
        ]
        // How the recogniser tends to spell single letters.
        let letters = [
            "ay": "a", "bee": "b", "be": "b", "see": "c", "sea": "c", "dee": "d", "eff": "f", "gee": "g", "jay": "j",
            "kay": "k", "el": "l", "em": "m", "en": "n", "oh": "o", "pee": "p", "pea": "p", "queue": "q", "are": "r",
            "es": "s", "tea": "t", "tee": "t", "you": "u", "vee": "v", "double you": "w", "ex": "x", "why": "y",
            "zed": "z", "zee": "z"
        ]
        var key: String?
        if let a = aliases[name] {
            key = a
        } else if let l = letters[name] {
            key = l
        } else if name.isEmpty && mods.count == 1 {
            key = mods[0]
            mods = []
        } else if name.count == 1, let ch = name.first, ch.isLetter || ch.isNumber {
            key = name
        } else if name.hasPrefix("f"), name.count > 1 {
            let tail = String(name.dropFirst()).trimmingCharacters(in: .whitespaces)
            if let n = Int(tail) ?? number([tail]), (1...24).contains(n) { key = "f\(n)" }
        } else if let n = number(rest), (0...9).contains(n) {
            key = "\(n)"
        }
        guard let key, ActionKeys.all.contains(key) else { return nil }
        return .combo(key, ActionKeys.mods.filter { mods.contains($0) })
    }
}

// MARK: - Screen

struct VoiceEntry: Identifiable {
    enum Status { case running, ok, failed, unknown }
    let id = UUID()
    let heard: String
    let understood: String
    let action: Action?
    var status: Status
    var result: String
}

struct VoiceScreen: View {
    @Environment(\.pal) private var p
    @EnvironmentObject private var conn: Connection
    @EnvironmentObject private var store: Store
    @EnvironmentObject private var toasts: Toasts
    @StateObject private var mic = VoiceListener()
    @ObservedObject private var runner = ActionRunner.shared
    @State private var typed = ""
    @State private var history: [VoiceEntry] = []
    @State private var pulse = false

    private var examples: [String] {
        var e = ["open Spotify", "go to youtube.com", "search weather tomorrow", "volume 40", "mute", "next",
                 "type hello there", "press control c", "screenshot", "find cursor", "brightness 60", "lock"]
        if let m = store.data.macros.first { e.insert("run \(m.name)", at: 3) }
        return e
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                switch mic.phase {
                case .needsSetup:
                    setupCard
                case .denied(let why):
                    deniedCard(why)
                default:
                    micArea
                }
                commandBox
                if let e = history.first {
                    entryRow(e, big: true).card()
                }
                examplesCard
                if history.count > 1 { historyCard }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .scrollIndicators(.hidden)
        .onChange(of: mic.heard) { _, h in if let h { handle(h.text) } }
        .onChange(of: mic.listening) { _, on in startPulse(on) }
        .onAppear { if conn.isConnected && conn.apps.isEmpty { conn.loadApps() } }
        .onDisappear { mic.stop() }
    }

    // MARK: mic

    private var failure: String? {
        if case .failed(let why) = mic.phase { return why }
        return nil
    }

    private var micArea: some View {
        let on = mic.listening
        return VStack(spacing: 14) {
            ZStack {
                ForEach(0..<3, id: \.self) { i in
                    Circle()
                        .stroke(p.on.opacity(0.55 - Double(i) * 0.15), lineWidth: 2)
                        .frame(width: 170, height: 170)
                        .scaleEffect(on ? 1.06 + CGFloat(mic.level) * (0.22 + CGFloat(i) * 0.2) : 0.9)
                        .opacity(on ? 1 : 0)
                        .shadow(color: p.dark ? p.glow.opacity(0.6) : .clear, radius: 6)
                }
                Circle()
                    .stroke(p.on.opacity(0.5), lineWidth: 1.5)
                    .frame(width: 170, height: 170)
                    .scaleEffect(pulse ? 1.75 : 1)
                    .opacity(on ? (pulse ? 0 : 0.8) : 0)
                Button { mic.toggle() } label: {
                    Image(systemName: on ? "waveform" : "mic.fill")
                        .font(.system(size: 54, weight: .light))
                        .foregroundStyle(on ? p.on : p.text)
                        .shadow(color: on && p.dark ? p.glow : .clear, radius: 12)
                        .symbolEffect(.variableColor.iterative, isActive: on)
                        .contentTransition(.symbolEffect(.replace))
                        .frame(width: 150, height: 150)
                }
                .buttonStyle(.neuCircle(active: on, depth: 1.3))
                .accessibilityLabel(on ? "Stop listening" : "Start listening")
                if mic.phase == .asking {
                    Spinner(size: 166).allowsHitTesting(false)
                }
            }
            .frame(height: 250)
            .animation(.easeOut(duration: 0.12), value: mic.level)

            Text(status)
                .font(.system(.headline, design: .rounded))
                .foregroundStyle(p.text)
                .multilineTextAlignment(.center)
            Text(mic.transcript.isEmpty ? (on ? "Go ahead..." : (mic.note ?? "What you say shows up here")) : mic.transcript)
                .font(.system(.title3, design: .rounded))
                .foregroundStyle(mic.transcript.isEmpty ? p.dim : p.text)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity, minHeight: 56)
                .padding(14)
                .well(18)
                .animation(.easeInOut(duration: 0.2), value: mic.transcript)
            if let failure {
                Text(failure).font(.footnote).foregroundStyle(p.bad).multilineTextAlignment(.center)
            }
        }
        .padding(.top, 6)
    }

    private var status: String {
        switch mic.phase {
        case .listening: return "Listening..."
        case .asking: return "Asking for permission..."
        case .failed: return "Couldn't listen"
        default: return conn.isConnected ? "Tap the mic and say a command" : "Tap the mic. Connect a laptop to run commands."
        }
    }

    private func startPulse(_ on: Bool) {
        pulse = false
        guard on else { return }
        withAnimation(.easeOut(duration: 1.4).repeatForever(autoreverses: false)) { pulse = true }
    }

    private var setupCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                Image(systemName: "mic.slash")
                    .font(.system(size: 24, weight: .light))
                    .foregroundStyle(p.accent)
                    .frame(width: 52, height: 52)
                    .raised(Circle(), depth: 0.8)
                Text("Voice needs two capabilities")
                    .font(.system(.headline, design: .rounded))
                    .foregroundStyle(p.text)
            }
            Text("In Swift Playgrounds open App Settings > Capabilities, add Microphone and Speech Recognition, then run again.")
                .font(.subheadline)
                .foregroundStyle(p.text)
                .fixedSize(horizontal: false, vertical: true)
            Text("Until then, type a command below. It runs exactly like a spoken one.")
                .font(.footnote)
                .foregroundStyle(p.dim)
        }
        .card()
    }

    private func deniedCard(_ why: String) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                Image(systemName: "mic.slash")
                    .font(.system(size: 24, weight: .light))
                    .foregroundStyle(p.bad)
                    .frame(width: 52, height: 52)
                    .raised(Circle(), depth: 0.8)
                Text(why)
                    .font(.system(.headline, design: .rounded))
                    .foregroundStyle(p.text)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Text("Turn on Microphone and Speech Recognition for RemotePad in the Settings app, then come back. Typed commands work meanwhile.")
                .font(.subheadline)
                .foregroundStyle(p.dim)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 10) {
                Button {
                    if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
                } label: {
                    Label("Open Settings", systemImage: "gear").font(.label).padding(.horizontal, 16).frame(height: 40)
                }
                .buttonStyle(.neuCapsule(active: true, depth: 0.7))
                Button { mic.retry() } label: {
                    Label("Try again", systemImage: "arrow.clockwise").font(.label).padding(.horizontal, 16).frame(height: 40)
                }
                .buttonStyle(.neuCapsule(depth: 0.7))
            }
        }
        .card()
    }

    // MARK: typed commands

    private var commandBox: some View {
        HStack(spacing: 10) {
            HStack(spacing: 10) {
                Image(systemName: "text.bubble").foregroundStyle(p.dim)
                KeyField(prompt: "Or type a command, like open spotify", text: $typed, onSubmit: { runTyped() })
            }
            .padding(.horizontal, 14)
            .frame(height: 48)
            .well(Capsule())
            Button { runTyped() } label: {
                Image(systemName: "return").font(.system(size: 16, weight: .bold)).frame(width: 48, height: 48)
            }
            .buttonStyle(.neuCircle(active: !typed.isEmpty, depth: 0.8))
            .disabled(typed.trimmingCharacters(in: .whitespaces).isEmpty)
            .accessibilityLabel("Run command")
        }
    }

    private func runTyped() {
        let t = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        typed = ""
        handle(t)
    }

    private var examplesCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            Caption("Try saying")
            FlowLayout(spacing: 8) {
                ForEach(examples, id: \.self) { ex in
                    Button {
                        typed = ex
                        Haptics.tick()
                    } label: {
                        Text(ex).font(.system(.footnote, design: .rounded).weight(.medium)).padding(.horizontal, 12).frame(height: 32)
                    }
                    .buttonStyle(.neuCapsule(depth: 0.5))
                }
            }
        }
        .card()
    }

    private var historyCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Caption("Recent")
                Spacer()
                Button("Clear") {
                    let old = history
                    withAnimation { history = [] }
                    toasts.show("Cleared voice history", .info) { history = old }
                }
                .font(.label)
                .foregroundStyle(p.on)
            }
            ForEach(history.dropFirst()) { e in
                entryRow(e, big: false)
                if e.id != history.last?.id { Divider().opacity(0.4) }
            }
        }
        .card()
    }

    private func entryRow(_ e: VoiceEntry, big: Bool) -> some View {
        HStack(alignment: .top, spacing: 12) {
            statusIcon(e.status)
                .frame(width: 24, height: 24)
            VStack(alignment: .leading, spacing: 3) {
                Text("\"\(e.heard)\"")
                    .font(big ? Font.system(.headline, design: .rounded) : Font.system(.subheadline, design: .rounded).weight(.medium))
                    .foregroundStyle(p.text)
                    .lineLimit(big ? 3 : 1)
                Text(e.action == nil ? e.understood : (e.result.isEmpty ? e.understood : "\(e.understood): \(e.result)"))
                    .font(.caption)
                    .foregroundStyle(e.status == .failed || e.status == .unknown ? p.bad : p.dim)
                    .lineLimit(big ? 3 : 1)
            }
            Spacer(minLength: 6)
            Button { rerun(e) } label: {
                Image(systemName: "arrow.clockwise").font(.system(size: 12, weight: .bold)).frame(width: 34, height: 34)
            }
            .buttonStyle(.neuCircle(depth: 0.5))
            .disabled(e.status == .running)
            .accessibilityLabel("Run again")
        }
    }

    @ViewBuilder
    private func statusIcon(_ s: VoiceEntry.Status) -> some View {
        switch s {
        case .running: Spinner(size: 20)
        case .ok: Image(systemName: "checkmark.circle.fill").foregroundStyle(p.good)
        case .failed: Image(systemName: "xmark.octagon.fill").foregroundStyle(p.bad)
        case .unknown: Image(systemName: "questionmark.circle.fill").foregroundStyle(p.accent)
        }
    }

    // MARK: run

    private func handle(_ text: String) {
        let parsed = VoiceParser.parse(text, apps: conn.apps, macros: store.data.macros, brightness: conn.info?.brightness)
        let e = VoiceEntry(heard: text, understood: parsed.understood, action: parsed.action,
                           status: parsed.action == nil ? .unknown : .running, result: "")
        add(e)
        guard let a = parsed.action else {
            Haptics.warn()
            return
        }
        execute(a, e.id)
    }

    private func rerun(_ e: VoiceEntry) {
        guard let a = e.action else {
            handle(e.heard)
            return
        }
        let n = VoiceEntry(heard: e.heard, understood: e.understood, action: a, status: .running, result: "")
        add(n)
        execute(a.copy(), n.id)
    }

    private func add(_ e: VoiceEntry) {
        withAnimation(.spring(response: 0.4, dampingFraction: 0.85)) {
            history.insert(e, at: 0)
            if history.count > 20 { history.removeLast(history.count - 20) }
        }
    }

    private func execute(_ a: Action, _ id: UUID) {
        runner.run(a, conn) { ok, msg in
            guard let i = history.firstIndex(where: { $0.id == id }) else { return }
            history[i].status = ok ? .ok : .failed
            history[i].result = ok ? "done" : msg
        }
    }
}
