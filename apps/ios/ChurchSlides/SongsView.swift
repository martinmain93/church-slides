import SwiftUI

struct SongsView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(AppRouter.self) private var router
    @State private var query = ""
    @State private var creation: SongEditorRequest?
    @State private var searching = false
    @State private var problem: String?

    var body: some View {
        @Bindable var router = router
        NavigationStack(path: $router.songsPath) {
            let songs = store.songs(matching: query)
            List(songs, id: \.id) { song in
                NavigationLink(value: song.id) { SongRow(song: song) }
                    // The same as opening it and pressing its buttons.
                    .contextMenu {
                        Button("Open", systemImage: "music.note") { router.songsPath.append(song.id) }
                        if store.permissions.editSongs {
                            Button("Edit song", systemImage: "pencil") {
                                do {
                                    guard let original = try store.library?.editableSong(id: song.id) else { return }
                                    creation = SongEditorRequest(original: original, start: original, organization: store.organizationId)
                                } catch {
                                    problem = LibraryStore.text(error)
                                }
                            }
                        }
                    }
            }
            .overlay {
                if songs.isEmpty {
                    if query.trimmingCharacters(in: .whitespaces).isEmpty {
                        ContentUnavailableView("No songs yet", systemImage: "music.note", description: Text("Songs in your library appear here."))
                    } else {
                        ContentUnavailableView.search(text: query)
                    }
                }
            }
            .planningError($problem)
            .refreshable { await store.sync() }
            // A song just added on another device.
            .task { await store.sync() }
            .searchable(text: $query, isPresented: $searching, prompt: "Title or words")
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .navigationTitle("Songs")
            .toolbar {
                if store.permissions.editSongs {
                    Button { creation = SongEditorRequest(original: .newSong, organization: store.organizationId) } label: {
                        Label("New song", systemImage: "plus")
                    }
                }
            }
            .sheet(item: $creation) { request in
                SongEditorView(original: request.original, start: request.start, organization: request.organization, openChords: request.openChords) { id in
                    // A new song opens once saved; an edit (from a long press) leaves the list as it was.
                    guard request.start == nil else { return }
                    query = ""
                    router.songsPath.append(id)
                }
            }
            .navigationDestination(for: String.self) { SongView(id: $0) }
            .onChange(of: router.newSongRequested, initial: true) { _, asked in
                guard asked else { return }
                router.newSongRequested = false
                guard store.permissions.editSongs, router.screensOpen == 0 else { return }
                router.songsPath.removeAll()
                creation = SongEditorRequest(original: .newSong, organization: store.organizationId)
            }
            .onChange(of: router.findRequested, initial: true) { _, asked in
                guard asked else { return }
                router.findRequested = false
                guard router.screensOpen == 0 else { return }
                router.songsPath.removeAll()
                searching = true
            }
        }
    }
}

/// A song in a list: its title, and its first line to tell it apart (as on
/// the web and the slides computer).
struct SongRow: View {
    let song: SongSummary
    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                // What tells it from another song of the same title, quieter.
                if let hint = song.copyHint {
                    Text(song.title) + Text(" (\(hint))").foregroundStyle(.secondary)
                } else {
                    Text(song.title)
                }
                // From a search: the line that matched; else its first line, unless that's the title again.
                if let line = song.matchedLine ?? SongRow.subtitle(song.firstLine, title: song.title) ?? song.author, !line.isEmpty {
                    Text(line).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            Spacer(minLength: 6)
            if let key = song.key { KeyBadge(key: key) }
        }
    }

    /// A first line worth showing under a title: not when it only repeats it.
    static func subtitle(_ line: String?, title: String) -> String? {
        guard let line else { return nil }
        let plain = { (s: String) in s.lowercased().filter { $0.isLetter || $0.isNumber } }
        return plain(line).hasPrefix(plain(title)) || plain(title).hasPrefix(plain(line)) ? nil : line
    }
}

/// A song: its chords over the words in the service's key (or another key the
/// person picks), or just the words.
struct SongView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(\.scenePhase) private var phase
    /// The song shown: the one opened, or the one of the service being sung.
    private var id: String { heard?.songId ?? openedId }
    private let openedId: String
    /// Set together when this song was opened from a service. The key badge
    /// then sets that service's key.
    private let serviceId: String?
    private var itemId: String? { heard?.itemId ?? openedItemId }
    private let openedItemId: String?

    init(id: String, serviceId: String? = nil, itemId: String? = nil) {
        openedId = id
        openedItemId = itemId
        self.serviceId = serviceId
    }

    /// Listen moved on to another song of the service.
    @State private var heard: PracticeSong?
    @State private var listener = PracticeListener()
    @State private var frames = LineFrames()
    @State private var sung: [SungLine] = []
    @State private var pickedKey: String? = nil
    @State private var editor: SongEditorRequest?
    @State private var openProblem: String?
    /// Words only, chosen once for this device (as the web keeps it).
    @AppStorage("songShowsWords") private var showWords = false
    @State private var keys: SongKeyInfo?
    @State private var choosingKey = false

    /// "Played in G ×6 · A ×2 · last 7 Dec": nothing until there's history.
    private var playedLine: String? {
        guard let played = keys?.played, !played.isEmpty else { return nil }
        let last = Date(timeIntervalSince1970: Double(played.map(\.lastAt).max() ?? 0) / 1000)
        let day = last.formatted(.dateTime.day().month(.abbreviated))
        return "Played in " + played.map { "\($0.key) ×\($0.count)" }.joined(separator: " · ") + " · last \(day)"
    }

    var body: some View {
        let song = store.song(id)
        let serviceItem = serviceId.flatMap { sid in store.service(sid)?.items.first { $0.id == itemId } }
        let chart = store.chart(id, item: itemId, key: serviceItem?.key ?? pickedKey)
        let partStarts = store.slides(id, item: itemId).enumerated().filter(\.element.startsSection).map(\.offset)
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if chart != nil {
                    // The mode it's in, not the one it would switch to.
                    Picker("Show", selection: $showWords) {
                        Text("Chords").tag(false)
                        Text("Words").tag(true)
                    }
                    .pickerStyle(.segmented)
                }
                if let song {
                    let credits = [song.author, song.copyright, song.ccli.flatMap { $0.isEmpty ? nil : "CCLI \($0)" }]
                        .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
                    if !credits.isEmpty { Text(credits).font(.subheadline).foregroundStyle(.secondary) }
                    if let line = playedLine { Text(line).font(.footnote).foregroundStyle(.secondary) }
                }
                if let chart, !showWords {
                    ChartSectionsView(sections: chart.sections)
                } else {
                    if chart == nil, song != nil {
                        Button {
                            guard store.permissions.editSongs, let library = store.library else { return }
                            guard let original = try? library.editableSong(id: id) else { return }
                            var start = original
                            if chartKey(chartJson: original.chartJson) == nil, !chartClearedItsKey(original.chartJson),
                               let key = store.songs(matching: "").first(where: { $0.id == id })?.key {
                                // A chart this version can't read stays as it is.
                                if let keyed = try? chartWithKey(chartJson: original.chartJson, key: key) { start.chartJson = keyed }
                            }
                            editor = SongEditorRequest(original: original, start: start, organization: store.organizationId, openChords: true)
                        } label: {
                            Text("No chords for this song").font(.footnote)
                        }
                        .buttonStyle(.bordered)
                        .disabled(!store.permissions.editSongs)
                    }
                    WordsView(slides: store.slides(id, item: itemId))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
            .environment(\.lineFrames, frames)
            .background {
                if listener.on {
                    Glide(listener: listener, itemId: itemId ?? id, sung: sung, words: showWords || chart == nil, starts: partStarts, frames: frames)
                }
            }
            .coordinateSpace(.named(LineFrames.space))
        }
        // Another song starts from its top.
        .id(itemId ?? id)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if listens || listener.on, song != nil { ListenBar(listener: listener, start: listen) }
        }
        .task(id: store.organizationId) { await store.checkPractice() }
        .onChange(of: store.revision) {
            guard listener.on else { return }
            readSung()
            listener.replace(songs: store.practiceSongs(id, in: serviceId), itemId: itemId ?? id)
        }
        .onChange(of: phase) { _, now in
            if now == .background { listener.rest(true) } else if now == .active { listener.rest(false) }
        }
        // The chart is read while playing: don't let the screen sleep.
        .onChange(of: listener.on) { _, on in UIApplication.shared.isIdleTimerDisabled = on }
        .onChange(of: store.organizationId) { listener.stop() }
        .onDisappear {
            listener.stop()
            UIApplication.shared.isIdleTimerDisabled = false
        }
        .task(id: id) { keys = try? store.library?.songKeys(songId: id) }
        .navigationTitle(song?.title ?? "Song")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .toolbar {
            if let serviceItem, let serviceId, let itemId {
                ToolbarItem(placement: .topBarTrailing) {
                    KeyMenuButton(songId: id, written: serviceItem.writtenKey, key: serviceItem.key, large: true) { chosen in
                        _ = store.change { try $0.setServiceKey(serviceId: serviceId, itemId: itemId, key: chosen) }
                    }
                }
            } else if let chart, !showWords, chart.shownKey != nil {
                ToolbarItem(placement: .topBarTrailing) {
                    // Over the song, not in place of it: Listen carries on.
                    Button { choosingKey = true } label: {
                        HStack(spacing: 4) {
                            KeyBadge(key: pickedKey ?? chart.shownKey ?? chart.writtenKey ?? "C", large: true)
                            if pickedKey != nil {
                                Text("Preview").font(.caption2).foregroundStyle(.secondary)
                            }
                        }
                    }
                    .accessibilityLabel(pickedKey == nil
                        ? "Chords in \(chart.writtenKey ?? "no key"). Preview in another key"
                        : "Previewing in \(pickedKey ?? ""). Chords written in \(chart.writtenKey ?? "no key")")
                }
            }
            if song != nil, store.permissions.editSongs {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Edit song", systemImage: "pencil") {
                        do {
                            guard let library = store.library else { return }
                            editor = try SongEditorRequest(original: library.editableSong(id: id), organization: store.organizationId, fromService: serviceItem)
                        } catch { openProblem = LibraryStore.text(error) }
                    }
                }
            }
        }
        .sheet(isPresented: $choosingKey) {
            NavigationStack {
                // A preview: it leaves nothing behind.
                KeyPickerView(songId: id, title: "Preview in…", chosen: pickedKey ?? chart?.writtenKey, written: chart?.writtenKey) { key in
                    pickedKey = key
                    choosingKey = false
                }
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { choosingKey = false } } }
            }
            .presentationDetents([.medium, .large])
        }
        .sheet(item: $editor, onDismiss: { pickedKey = nil }) { request in
            SongEditorView(original: request.original, start: request.start, organization: request.organization, openChords: request.openChords, fromService: request.fromService) { _ in
                showWords = false
                pickedKey = nil
            }
        }
        .alert("Couldn’t open the song", isPresented: Binding(get: { openProblem != nil }, set: { if !$0 { openProblem = nil } })) {
            Button("OK") {}
        } message: { Text(openProblem ?? "") }
        .sensoryFeedback(.selection, trigger: pickedKey)
        .overlay {
            if song == nil { ContentUnavailableView("This song isn't in the library", systemImage: "music.note") }
        }
    }

    /// Listen is offered here: an organization's, when its plan has it.
    private var listens: Bool { store.practiceAvailable }

    private func readSung() { sung = store.sungLines(id, item: itemId) }

    private func listen() {
        guard let org = store.organizationId else { return }
        readSung()
        let account = store.account
        let songs = store.practiceSongs(id, in: serviceId)
        Task {
            await listener.start(songs: songs, itemId: itemId ?? id, ticket: { try await account.practiceTicket(orgId: org) }) { song in
                frames.frames = [:]
                pickedKey = nil
                heard = song
                sung = store.sungLines(song.songId, item: song.itemId)
            }
        }
    }
}

/// The words, section by section.
struct WordsView: View {
    let slides: [SongSlide]
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(slides.enumerated()), id: \.offset) { index, slide in
                if slide.startsSection {
                    Text(slide.section.capitalized)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(SectionStyle.color(slide.sectionKind))
                        .padding(.top, 8)
                }
                Text(slide.lyrics).font(.body).glideLine(.slide(index))
            }
        }
    }
}

private func chartClearedItsKey(_ json: String?) -> Bool {
    guard let json, let data = json.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          obj.keys.contains("key") else { return false }
    if obj["key"] is NSNull { return true }
    if let text = obj["key"] as? String { return text.trimmingCharacters(in: .whitespaces).isEmpty }
    return false
}
