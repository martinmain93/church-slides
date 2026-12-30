import SwiftUI

/// Where a followed service comes from: the organization's live room (over
/// the internet, signed in), or a slides computer's band screen on this
/// network (no account). Both speak the band protocol (`protocol.ts`).
enum LiveSource {
    case organization(Account, orgId: String)
    /// A slides computer's band screen (found nearby, or a band link).
    case bandScreen(BandSocket)
}

/// The connection to a live service. Reconnects after a drop, a little later
/// each time (the organization's room hands out a fresh one-use ticket for
/// each); keeps the socket alive with `ping`.
@MainActor
@Observable
final class LiveConnection {
    private(set) var view: LiveView?
    private(set) var connected = false
    /// Why it isn't connected, after a try failed.
    private(set) var problem: String?
    let source: LiveSource
    private let follow = LiveFollow()
    private var loopTask: Task<Void, Never>?
    private var socket: URLSessionWebSocketTask?
    /// How long to wait before trying again: doubles to 20 s, back to 1 s once in.
    private var retry: Duration = .seconds(1)

    init(source: LiveSource) {
        self.source = source
    }

    func start() {
        guard loopTask == nil else { return }
        loopTask = Task { await loop() }
    }

    func stop() {
        loopTask?.cancel()
        loopTask = nil
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        connected = false
    }

    private func address() async throws -> (URL, [String]) {
        switch source {
        case let .organization(account, orgId):
            guard let url = URL(string: try await account.liveTicket(orgId: orgId)) else { throw URLError(.badURL) }
            return (url, [])
        case let .bandScreen(socket):
            guard let url = URL(string: socket.url) else { throw URLError(.badURL) }
            return (url, socket.protocols)
        }
    }

    private func loop() async {
        while !Task.isCancelled {
            do {
                let (url, protocols) = try await address()
                try await follow(at: url, protocols: protocols)
            } catch {
                if Task.isCancelled { break }
                connected = false
                problem = Self.problemText(source)
            }
            if Task.isCancelled { break }
            try? await Task.sleep(for: retry)
            retry = min(retry * 2, .seconds(20))
        }
    }

    /// Read the service from one socket until it closes.
    private func follow(at url: URL, protocols: [String]) async throws {
        let ws = URLSession.shared.webSocketTask(with: url, protocols: protocols)
        socket = ws
        ws.resume()
        let pinger = Task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(25))
                try? await ws.send(.string("ping"))
            }
        }
        defer {
            pinger.cancel()
            ws.cancel(with: .goingAway, reason: nil)
        }
        while !Task.isCancelled {
            let message = try await ws.receive()
            // The first message proves the connection is open.
            if !connected { connected = true; problem = nil; retry = .seconds(1) }
            if case let .string(text) = message, follow.receive(text: text) {
                view = follow.view()
            }
        }
    }

    private static func problemText(_ source: LiveSource) -> String {
        switch source {
        case .organization: "Can't reach the service. Trying again…"
        case .bandScreen: "Can't reach the slides computer. Check this device is on the same Wi-Fi. Trying again…"
        }
    }
}

/// Following the service as it's presented: the slide up now, big, with
/// what's next; or the chords, at the section being sung.
struct FollowView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppRouter.self) private var router
    @State var connection: LiveConnection
    @AppStorage("followShowsChords") private var showChords = false

    var body: some View {
        content
            // A keyboard New Service or Find mustn't take someone out of a live service.
            .onAppear { router.screensOpen += 1 }
            .onDisappear { router.screensOpen -= 1 }
    }

    private var content: some View {
        NavigationStack {
            Group {
                if let v = connection.view, let title = v.songTitle {
                    VStack(alignment: .leading, spacing: 0) {
                        SongHeader(view: v, title: title)
                        if showChords, !v.chart.isEmpty {
                            LiveChart(view: v)
                        } else {
                            LiveWords(view: v)
                        }
                    }
                } else if connection.view?.idle == true {
                    ContentUnavailableView("No service is live", systemImage: "dot.radiowaves.left.and.right", description: Text("This follows the next one when it starts."))
                } else if let problem = connection.problem {
                    ContentUnavailableView("Not connected", systemImage: "wifi.exclamationmark", description: Text(problem))
                } else {
                    ProgressView(connection.connected ? "Waiting for the service" : "Connecting")
                }
            }
            .navigationTitle(connection.view?.serviceName ?? "Live")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Done") { dismiss() } }
                if connection.view?.chart.isEmpty == false {
                    // The mode it's in, as on a song.
                    ToolbarItem(placement: .topBarTrailing) {
                        Picker("Show", selection: $showChords) {
                            Text("Words").tag(false)
                            Text("Chords").tag(true)
                        }
                        .pickerStyle(.segmented)
                        .fixedSize()
                    }
                }
            }
        }
        // A light tap as the band moves on, so a player looks down only when it's time.
        .sensoryFeedback(.selection, trigger: connection.view?.section)
        .onAppear {
            connection.start()
            // The band reads it through the song: don't let the screen sleep.
            UIApplication.shared.isIdleTimerDisabled = true
        }
        .onDisappear {
            connection.stop()
            UIApplication.shared.isIdleTimerDisabled = false
        }
    }
}

private struct SongHeader: View {
    let view: LiveView
    let title: String
    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.headline)
                if let place = view.songPlace { Text(place).font(.caption).foregroundStyle(.secondary) }
            }
            Spacer()
            if let key = view.key { KeyBadge(key: key) }
        }
        .padding()
        .background(.bar)
    }
}

/// The slide up now, as big as fits, and the next one below.
private struct LiveWords: View {
    let view: LiveView
    /// Large, and larger still with the phone's text size.
    @ScaledMetric(relativeTo: .largeTitle) private var lyricSize: CGFloat = 34
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if view.blank {
                Label("The screen is blank", systemImage: "rectangle.slash").font(.footnote).foregroundStyle(.secondary)
            }
            if view.lyrics.isEmpty {
                // The blank slide before a song's words.
                Text("Before the words").font(.title3).foregroundStyle(.secondary)
            } else {
                if let section = view.section {
                    Text(section.capitalized).font(.subheadline.weight(.semibold)).foregroundStyle(SectionStyle.color(view.sectionKind ?? ""))
                }
                Text(view.lyrics)
                    .font(.system(size: lyricSize, weight: .semibold))
                    .minimumScaleFactor(0.4)
                    .opacity(view.blank ? 0.4 : 1)
            }
            Spacer(minLength: 0)
            if let next = view.nextLyrics, !next.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Next" + (view.nextSection.map { ": \($0)" } ?? "")).font(.caption).foregroundStyle(.secondary)
                    Text(next).font(.body).foregroundStyle(.secondary).lineLimit(4)
                }
            } else if let song = view.nextSong {
                Text("Next song: \(song)").font(.callout).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding()
        .animation(.easeOut(duration: 0.15), value: view.lyrics)
        // VoiceOver reads each new slide as it comes up (nothing without VoiceOver).
        .onChange(of: view.lyrics) { _, words in
            guard !words.isEmpty, !view.blank else { return }
            AccessibilityNotification.Announcement(words).post()
        }
    }
}

/// The chart in the band's key, kept at the section being sung.
private struct LiveChart: View {
    let view: LiveView
    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                ChartSectionsView(sections: view.chart, current: view.chartSection.map(Int.init)).chartText().padding()
            }
            // The size only: the service says which song it is.
            .chartGestures(at: view.chartSection.map(Int.init))
            .onChange(of: view.chartSection) { _, now in
                if let now { withAnimation { reader.scrollTo(Int(now), anchor: .top) } }
            }
            .onAppear {
                if let now = view.chartSection { reader.scrollTo(Int(now), anchor: .top) }
            }
        }
    }
}

/// What there is to follow from the services list: the organization's
/// service while it's live (asked every half minute while the list is on
/// screen), else a slides computer's band screen on this network.
struct LiveNowRow: View {
    @Environment(LibraryStore.self) private var store
    @Environment(NearbyStore.self) private var nearby
    @Binding var live: Bool
    @State private var following: LiveConnection?

    var body: some View {
        Group {
            if live, let org = store.organizationId {
                row("A service is live now") { following = LiveConnection(source: .organization(store.account, orgId: org)) }
            } else if let device = nearby.bandScreen, let socket = device.band {
                // Says "live" only when the computer says so; before the service
                // starts the band can still open it and wait.
                switch device.live {
                case true?: row("Service live on \(device.name)") { following = LiveConnection(source: .bandScreen(socket)) }
                case false?: row("Band screen ready on \(device.name)", live: false, action: "Open") { following = LiveConnection(source: .bandScreen(socket)) }
                case nil: row("Band screen on \(device.name)") { following = LiveConnection(source: .bandScreen(socket)) }
                }
            }
        }
        .fullScreenCover(item: $following) { FollowView(connection: $0) }
    }

    /// Whether there's anything to show.
    static func shows(live: Bool, store: LibraryStore, nearby: NearbyStore) -> Bool {
        (live && store.organizationId != nil) || nearby.bandScreen != nil
    }

    private func row(_ text: String, live: Bool = true, action: String = "Follow", follow: @escaping () -> Void) -> some View {
        Button(action: follow) {
            HStack {
                Image(systemName: "dot.radiowaves.left.and.right")
                    .foregroundStyle(live ? Color.green : Color.secondary)
                    .symbolEffect(.variableColor.iterative, isActive: live)
                Text(text).foregroundStyle(.primary).lineLimit(1)
                Spacer()
                Text(action).fontWeight(.semibold).foregroundStyle(live ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

extension LiveConnection: Identifiable {
    nonisolated var id: ObjectIdentifier { ObjectIdentifier(self) }
}
