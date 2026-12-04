import SwiftUI

/// The connection to the organization's live room. Reconnects with a fresh
/// ticket (they work once) after a drop, a little later each time; keeps the
/// socket alive with `ping`.
@MainActor
@Observable
final class LiveConnection {
    private(set) var view: LiveView?
    private(set) var connected = false
    private let follow = LiveFollow()
    private let account: Account
    private let orgId: String
    private var task: URLSessionWebSocketTask?
    private var running = false

    init(account: Account, orgId: String) {
        self.account = account
        self.orgId = orgId
    }

    func start() {
        guard !running else { return }
        running = true
        Task { await loop() }
    }

    func stop() {
        running = false
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
    }

    private func loop() async {
        var wait: Duration = .seconds(1)
        while running {
            do {
                let url = try await account.liveTicket(orgId: orgId)
                guard let u = URL(string: url) else { throw URLError(.badURL) }
                let socket = URLSession.shared.webSocketTask(with: u)
                task = socket
                socket.resume()
                connected = true
                wait = .seconds(1)
                let pinger = Task {
                    while !Task.isCancelled {
                        try? await Task.sleep(for: .seconds(25))
                        try? await socket.send(.string("ping"))
                    }
                }
                defer { pinger.cancel() }
                while running {
                    let message = try await socket.receive()
                    if case let .string(text) = message, follow.receive(text: text) {
                        view = follow.view()
                    }
                }
            } catch {
                connected = false
            }
            if running {
                try? await Task.sleep(for: wait)
                wait = min(wait * 2, .seconds(20))
            }
        }
    }
}

/// Following the service as it's presented: the slide up now, big, with
/// what's next; or the chords, at the section being sung.
struct FollowView: View {
    @Environment(\.dismiss) private var dismiss
    @State var connection: LiveConnection
    @AppStorage("followShowsChords") private var showChords = false

    var body: some View {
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
                } else {
                    ProgressView(connection.connected ? "Waiting for the service" : "Connecting")
                }
            }
            .navigationTitle(connection.view?.serviceName ?? "Live")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Done") { dismiss() } }
                if connection.view?.chart.isEmpty == false {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(showChords ? "Words" : "Chords") { showChords.toggle() }
                    }
                }
            }
        }
        .onAppear { connection.start() }
        .onDisappear { connection.stop() }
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
                    .font(.system(size: 34, weight: .semibold))
                    .minimumScaleFactor(0.4)
                    .opacity(view.blank ? 0.4 : 1)
            }
            Spacer(minLength: 0)
            if let next = view.nextLyrics, !next.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Next" + (view.nextSection.map { ": \($0)" } ?? "")).font(.caption).foregroundStyle(.secondary)
                    Text(next).font(.body).foregroundStyle(.secondary).lineLimit(4)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding()
        .animation(.easeOut(duration: 0.15), value: view.lyrics)
    }
}

/// The chart in the band's key, kept at the section being sung.
private struct LiveChart: View {
    let view: LiveView
    var body: some View {
        ScrollViewReader { reader in
            ScrollView([.vertical, .horizontal]) {
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(Array(view.chart.enumerated()), id: \.offset) { index, section in
                        let current = view.chartSection.map { Int($0) == index } ?? false
                        VStack(alignment: .leading, spacing: 6) {
                            if !section.label.isEmpty {
                                Text(section.label).font(.caption.weight(.semibold)).foregroundStyle(SectionStyle.color(section.kind))
                            }
                            ForEach(Array(section.stanzas.enumerated()), id: \.offset) { _, stanza in
                                VStack(alignment: .leading, spacing: 0) {
                                    ForEach(Array(stanza.enumerated()), id: \.offset) { _, line in
                                        if !line.chords.isEmpty {
                                            Text(line.chords).font(.system(.subheadline, design: .monospaced).weight(.bold)).foregroundStyle(.tint)
                                        }
                                        if !line.lyrics.isEmpty {
                                            Text(line.lyrics).font(.system(.subheadline, design: .monospaced))
                                        }
                                    }
                                }
                                .fixedSize()
                            }
                        }
                        .padding(8)
                        .background(current ? Color.accentColor.opacity(0.12) : .clear, in: RoundedRectangle(cornerRadius: 8))
                        .id(index)
                    }
                }
                .padding()
            }
            .onChange(of: view.chartSection) { _, now in
                if let now { withAnimation { reader.scrollTo(Int(now), anchor: .top) } }
            }
            .onAppear {
                if let now = view.chartSection { reader.scrollTo(Int(now), anchor: .top) }
            }
        }
    }
}

/// Over the services while the organization's service is live: one tap to
/// follow it. Asks every half minute while it's on screen.
struct LiveNowBar: View {
    @Environment(LibraryStore.self) private var store
    @State private var live = false
    @State private var following: LiveConnection?

    var body: some View {
        // Always something on screen, so the check below runs while nothing is live.
        VStack(spacing: 0) {
            Color.clear.frame(height: 0)
            if live, let org = store.organizationId {
                Button {
                    following = LiveConnection(account: store.account, orgId: org)
                } label: {
                    HStack {
                        Image(systemName: "dot.radiowaves.left.and.right").foregroundStyle(.green)
                        Text("A service is live now").foregroundStyle(.primary)
                        Spacer()
                        Text("Follow").fontWeight(.semibold)
                    }
                    .font(.subheadline)
                    .padding(.horizontal)
                    .padding(.vertical, 10)
                    .background(.green.opacity(0.12))
                }
                .buttonStyle(.plain)
            }
        }
        .task(id: store.organizationId) {
            while !Task.isCancelled {
                if let org = store.organizationId { live = await store.account.liveNow(orgId: org) } else { live = false }
                try? await Task.sleep(for: .seconds(30))
            }
        }
        .fullScreenCover(item: $following) { FollowView(connection: $0) }
    }
}

extension LiveConnection: Identifiable {
    nonisolated var id: ObjectIdentifier { ObjectIdentifier(self) }
}
