import AVFoundation
import Observation
import UIKit

/// Where the singing is, and how it's moving until the next word of it
/// (`FlowTrack` in `flow.ts`).
struct PracticeTrack: Equatable {
    var item: Int
    var word: Double
    var rate: Double
    var correction: Double
    var settle: Double
    var limit: Double
    var at: ContinuousClock.Instant

    /// The (fractional) word being sung at `now`.
    func word(at now: ContinuousClock.Instant) -> Double {
        let dt = max(0, at.duration(to: now) / .seconds(1))
        let settled = settle > 0 ? min(1, dt / settle) : 1
        return min(limit, word + rate * dt + correction * settled)
    }
}

/// Listen, on the practice chart: the microphone's sound goes up and where
/// the singing has got to comes back (docs/roadmap/PRACTICE_LISTENING.md; the
/// web's is `practice/listener.ts` and `useListen.ts`).
///
/// A dropped connection is opened again by itself, from the same place. It
/// turns itself off only when trying again won't help.
@MainActor
@Observable
final class PracticeListener {
    enum State { case off, starting, listening, reconnecting }

    private(set) var state: State = .off
    /// Why it turned itself off.
    private(set) var problem: String?
    /// The chart is keeping up; false once scrolled away from by hand.
    private(set) var following = true
    /// The server is recording this practice, which it does only for the
    /// accounts of the people who build this: the screen says so.
    private(set) var recorded = false
    /// Not read by a screen's body: it changes every second.
    @ObservationIgnored private(set) var track: PracticeTrack?
    /// Words are being heard; the track stands when they aren't.
    @ObservationIgnored private(set) var words = false

    /// The keys heard and answered, for as long as the chart is open.
    @ObservationIgnored private let keys = HeardKeys()
    /// Changes with them, so the chart asks again.
    private var keysChanged = 0

    /// As the server has them: chords fixed since wait for the next start.
    @ObservationIgnored private var songs: [PracticeSong] = []
    @ObservationIgnored private var ticket: (() async throws -> PracticeTicket)?
    /// Another song of the service is being sung.
    @ObservationIgnored private var onSong: ((PracticeSong) -> Void)?
    /// How far the chords shown for a song are moved; nil when it has none.
    @ObservationIgnored private var shown: ((PracticeSong) -> Int32?)?
    /// The song shown, and the slide the listener last heard.
    @ObservationIgnored private var place = (item: 0, slide: 0)
    /// Moved by hand before the server was listening: it's told once it is.
    @ObservationIgnored private var moved = false
    @ObservationIgnored private var mic: PracticeMic?
    @ObservationIgnored private var link: Link?
    @ObservationIgnored private var loop: Task<Void, Never>?
    @ObservationIgnored private var tries = 0
    /// In the background, or a phone call has the microphone.
    @ObservationIgnored private var paused = false
    @ObservationIgnored private var readAt: ContinuousClock.Instant?
    @ObservationIgnored private var watching: [NSObjectProtocol] = []

    /// Someone scrolling just now is reading: another song waits this long.
    private static let reading: Duration = .seconds(5)
    private static let retries: [Double] = [0.5, 1, 2, 4, 8]
    /// Sound waiting to go up past this much: the connection isn't really there.
    nonisolated private static let stalled = 4 * 16_000 * 2
    /// The server's longest word.
    private static let maxWord = 60

    var on: Bool { state != .off }

    func start(songs: [PracticeSong], itemId: String, ticket: @escaping () async throws -> PracticeTicket, shown: @escaping (PracticeSong) -> Int32?, onSong: @escaping (PracticeSong) -> Void) async {
        guard state == .off, let item = songs.firstIndex(where: { $0.itemId == itemId }) else { return }
        self.songs = songs
        self.ticket = ticket
        self.onSong = onSong
        self.shown = shown
        keys.start()
        keysChanged += 1
        place = (item, 0)
        problem = nil
        following = true
        moved = false
        readAt = nil
        paused = false
        tries = 0
        state = .starting
        guard await PracticeMic.allowed() else {
            return off("Allow the microphone in Settings, then tap Listen again.")
        }
        guard state == .starting else { return }
        guard openMic() else { return }
        watch()
        connect()
    }

    /// Turned on part-way down the chart, it's from there they'll sing.
    func begin(slide: Int) {
        if state == .starting { place.slide = slide }
    }

    func stop() { off(nil) }

    /// Scrolled by hand: the reader's place wins.
    func hand() {
        readAt = .now
        if following { following = false }
    }

    /// The singing got to what's on the screen, or "Follow" was tapped.
    func follow() {
        readAt = nil
        if !following { following = true }
    }

    /// Another song opened by hand: hear it from its start.
    func here(itemId: String) {
        guard on, let item = songs.firstIndex(where: { $0.itemId == itemId }), item != place.item else { return }
        place = (item, 0)
        track = nil
        following = true
        // What's still on its way about the last song doesn't bring it back.
        readAt = .now
        if state == .listening { sayWhere() } else { moved = true }
    }

    private func sayWhere() {
        moved = false
        link?.say(#"{"type":"here","item":\#(place.item),"slide":\#(place.slide)}"#)
    }

    /// The songs' words changed (an edit came in): begin again with them, from
    /// the same place unless it's this song's words that changed. Chords fixed
    /// wait for the next start, as each start costs practice time.
    func replace(songs: [PracticeSong], itemId: String) {
        guard on, songs.map(Self.words) != self.songs.map(Self.words) else { return }
        guard let item = songs.firstIndex(where: { $0.itemId == itemId }) else { return off(nil) }
        let same = self.songs.indices.contains(place.item) && Self.words(self.songs[place.item]) == Self.words(songs[item])
        self.songs = songs
        place = (item, same ? place.slide : 0)
        track = nil
        if !paused { connect() }
    }

    private static func words(_ song: PracticeSong) -> PracticeSong {
        var song = song
        song.chords = nil
        return song
    }

    // --- The key being played ("Sounds like you're in C")

    /// The key to offer for the song shown, or nil.
    func offer(_ itemId: String, _ chart: SongChart) -> KeyOffer? {
        _ = keysChanged
        guard on, let written = chart.writtenKey else { return nil }
        return keys.offer(item: itemId, written: written, shown: chart.shift, chords: chart.chordCounts)
    }

    /// Taken or turned down: that key isn't offered again.
    func answer(_ itemId: String, _ offer: KeyOffer) {
        keys.answer(item: itemId, shift: offer.shift)
        keysChanged += 1
    }

    /// Another key is about to be picked by hand, which answers too while
    /// listening.
    func picking(_ itemId: String, _ chart: SongChart?) {
        guard on, let chart else { return }
        keys.picked(item: itemId, shown: chart.shift, chords: chart.chordCounts)
        keysChanged += 1
    }

    /// Away from the app the phone gives no sound: rest, and come back to it.
    func rest(_ away: Bool) {
        guard on, away != paused else { return }
        paused = away
        if away {
            letGo()
            mic?.stop()
            mic = nil
            track = nil
            if state == .listening { state = .reconnecting }
        } else if openMic() {
            tries = 0
            connect()
        }
    }

    // --- The microphone

    private func openMic() -> Bool {
        let mic = PracticeMic()
        do {
            try mic.start { [weak self] pcm in
                // In order: tasks needn't be.
                DispatchQueue.main.async { MainActor.assumeIsolated { self?.sound(pcm) } }
            }
        } catch {
            off((error as? PracticeMic.Problem) == .busy ? "Another app is using the microphone." : "No microphone found.")
            return false
        }
        self.mic = mic
        return true
    }

    private func sound(_ pcm: Data) {
        guard state == .listening, let link else { return }
        // A phone that lost its signal can hold a connection that still looks open.
        if !link.send(pcm, limit: Self.stalled) { connect(after: true) }
    }

    /// A phone call, or headphones plugged in: the sound stops or changes shape.
    private func watch() {
        let center = NotificationCenter.default
        watching = [
            center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
                let began = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue
                MainActor.assumeIsolated { self?.rest(began) }
            },
            center.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self, self.on, !self.paused else { return }
                    self.mic?.stop()
                    _ = self.openMic()
                }
            },
        ]
    }

    // --- The connection

    private func off(_ why: String?) {
        guard on else { return }
        letGo(end: true)
        mic?.stop()
        mic = nil
        watching.forEach(NotificationCenter.default.removeObserver)
        watching = []
        track = nil
        onSong = nil
        shown = nil
        problem = why
        state = .off
    }

    private func letGo(end: Bool = false) {
        loop?.cancel()
        loop = nil
        link?.close(end: end)
        link = nil
        words = false
        recorded = false
    }

    private func connect(after drop: Bool = false) {
        letGo()
        if drop { dropped() }
        loop = Task { [weak self] in
            if drop { await self?.wait() }
            while !Task.isCancelled {
                guard let self, await self.once() else { return }
                self.dropped()
                await self.wait()
            }
        }
    }

    private func dropped() {
        track = nil
        words = false
        recorded = false
        // Never started: after a couple of tries it's not a blip, so say so.
        if state == .listening || tries > 0 { state = .reconnecting }
        tries += 1
    }

    private func wait() async {
        let base = Self.retries[min(max(tries - 1, 0), Self.retries.count - 1)]
        try? await Task.sleep(for: .seconds(base * .random(in: 0.8 ... 1.2)))
    }

    /// One connection, until it closes. False when it shouldn't be tried again.
    private func once() async -> Bool {
        guard let ticket else { return false }
        let url: URL
        do {
            let t = try await ticket()
            if Task.isCancelled { return false }
            if let why = t.refused { off(why); return false }
            guard let u = t.url.flatMap(URL.init(string:)) else { return true }
            url = u
        } catch { return !Task.isCancelled }
        let link = Link(url)
        self.link = link
        defer { link.close(end: false) }
        do {
            try await link.start(startMessage())
            while !Task.isCancelled {
                let text = try await link.next()
                if Task.isCancelled { return false }
                heard(text)
            }
        } catch {
            if Task.isCancelled { return false }
            if let why = link.closeReason == Self.elsewhere ? "Listening moved to your other device." : Self.final[link.closeCode] { off(why); return false }
        }
        if self.link === link { self.link = nil }
        return !Task.isCancelled
    }

    /// The server's reason when this person's newer connection took the place.
    private static let elsewhere = "practising somewhere else"

    /// Closes that trying again won't change.
    private static let final: [Int: String] = [
        1008: "Can't follow this song.",
        4401: "Listening isn't available now.",
        4402: "Listening isn't available now.",
        4408: "Listening stopped after three hours.",
        4410: "Nothing heard for a while, so listening stopped.",
        4429: "Too many people are practising now. Try again soon.",
    ]

    private func startMessage() throws -> String {
        let body: [String: Any] = [
            "type": "start",
            "at": [place.item, place.slide],
            // Without it the server never records: an older app couldn't say so.
            "shows_recorded": true,
            "songs": songs.map { s -> [String: Any] in
                var song: [String: Any] = ["title": s.title, "slides": s.slides.map { $0.map { String($0.prefix(Self.maxWord)) } }, "sections": s.sections]
                if let chords = s.chords { song["chords"] = chords }
                return song
            },
        ]
        return String(decoding: try JSONSerialization.data(withJSONObject: body), as: UTF8.self)
    }

    private struct Message: Decodable {
        var type: String
        var item: Int?
        var slide: Int?
        var word: Double?
        var rate: Double?
        var correction: Double?
        var settle: Double?
        var limit: Double?
        var on: Bool?
        var shift: Int32?
    }

    private func heard(_ text: String) {
        guard let m = try? JSONDecoder().decode(Message.self, from: Data(text.utf8)) else { return }
        switch m.type {
        case "listening":
            tries = 0
            state = .listening
            if moved { sayWhere() }
        case "recorded":
            recorded = true
        case "at":
            if let item = m.item, let slide = m.slide, item == place.item { place.slide = slide }
        case "words":
            words = m.on ?? false
        case "key":
            guard let item = m.item, songs.indices.contains(item), let shift = m.shift, let shown = shown?(songs[item]) else { return }
            keys.hear(item: songs[item].itemId, shift: shift, shown: shown, chords: songs[item].chords)
            keysChanged += 1
        case "track":
            guard let item = m.item, songs.indices.contains(item), let word = m.word, let rate = m.rate, let limit = m.limit else { return }
            if item != place.item {
                if let readAt, readAt.duration(to: .now) < Self.reading { return }
                place = (item, 0)
                following = true
                onSong?(songs[item])
            }
            track = PracticeTrack(item: item, word: word, rate: rate, correction: m.correction ?? 0, settle: m.settle ?? 2, limit: limit, at: .now)
        default: break
        }
    }

    /// The song on screen, for a chart that asks: a track for another isn't its own.
    func track(for itemId: String) -> PracticeTrack? {
        guard let track, songs.indices.contains(track.item), songs[track.item].itemId == itemId else { return nil }
        return track
    }
}

/// One connection, and how much sound is still waiting to go up it.
@MainActor
private final class Link {
    private let ws: URLSessionWebSocketTask
    private var waiting = 0

    init(_ url: URL) {
        ws = URLSession.shared.webSocketTask(with: url)
        ws.resume()
    }

    var closeCode: Int { ws.closeCode.rawValue }
    var closeReason: String? { ws.closeReason.map { String(decoding: $0, as: UTF8.self) } }

    func say(_ message: String) { ws.send(.string(message)) { _ in } }

    func start(_ message: String) async throws { try await ws.send(.string(message)) }

    func next() async throws -> String {
        while true {
            if case let .string(text) = try await ws.receive() { return text }
        }
    }

    /// False when too much is waiting: nothing is getting through.
    func send(_ pcm: Data, limit: Int) -> Bool {
        guard waiting <= limit else { return false }
        waiting += pcm.count
        ws.send(.data(pcm)) { [weak self] _ in
            Task { @MainActor in self?.waiting -= pcm.count }
        }
        return true
    }

    func close(end: Bool) {
        if end { ws.send(.string(#"{"type":"end"}"#)) { _ in } }
        ws.cancel(with: .normalClosure, reason: nil)
        // Leaving the app closes this too, and iOS would hold the goodbye
        // until the app is back, with the server still waiting for sound.
        let time = UIApplication.shared.beginBackgroundTask()
        Task {
            try? await Task.sleep(for: .seconds(2))
            UIApplication.shared.endBackgroundTask(time)
        }
    }
}
