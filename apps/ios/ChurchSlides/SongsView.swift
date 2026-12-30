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
                NavigationLink(value: SongRoute(id: song.id)) { SongRow(song: song) }
                    // The same as opening it and pressing its buttons.
                    .contextMenu {
                        Button("Open", systemImage: "music.note") { router.songsPath.append(SongRoute(id: song.id)) }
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
                    router.songsPath.append(SongRoute(id: id))
                }
            }
            .navigationDestination(for: SongRoute.self) { SongView(id: $0.id, key: $0.key) }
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
    /// Under "Fits next": why, in place of its first line.
    var reason: String? = nil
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
                if let line = reason ?? song.matchedLine ?? SongRow.subtitle(song.firstLine, title: song.title) ?? song.author, !line.isEmpty {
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

    init(id: String, key: String? = nil, serviceId: String? = nil, itemId: String? = nil) {
        openedId = id
        _tried = State(initialValue: key.map { [itemId ?? id: $0] } ?? [:])
        openedItemId = itemId
        self.serviceId = serviceId
    }

    /// Listen moved on to another song of the service.
    @State private var heard: PracticeSong?
    @State private var listener = PracticeListener()
    @State private var frames = LineFrames()
    @State private var sung: [SungLine] = []
    /// The way the last swipe went.
    @State private var back = false
    @Environment(\.accessibilityReduceMotion) private var calm
    /// Keys tried while practising, by place in the service (or song): just
    /// for this person, and gone when the song is closed.
    @State private var tried: [String: String]
    @State private var editor: SongEditorRequest?
    @State private var openProblem: String?
    /// Words only, chosen once for this device (as the web keeps it).
    @AppStorage("songShowsWords") private var showWords = false
    @State private var keys: SongKeyInfo?
    /// A key being tried: for the song it was asked about, though Listen may
    /// have moved on to the next one under the sheet.
    @State private var trying: Trying?
    /// The song being edited, by its place, likewise.
    @State private var editedPlace: String?

    private struct Trying: Identifiable {
        let id = UUID()
        let songId: String
        let place: String
        let chart: SongChart
        /// The key it goes back to: the service's, else the chart's.
        let opened: String?
        let chosen: String?
    }

    /// "Played in G ×6 · A ×2 · last 7 Dec": nothing until there's history.
    private var playedLine: String? {
        guard let played = keys?.played, !played.isEmpty else { return nil }
        let last = Date(timeIntervalSince1970: Double(played.map(\.lastAt).max() ?? 0) / 1000)
        let day = last.formatted(.dateTime.day().month(.abbreviated))
        return "Played in " + played.map { "\($0.key) ×\($0.count)" }.joined(separator: " · ") + " · last \(day)"
    }

    /// The place in the service, or the song on its own.
    private var place: String { itemId ?? id }
    private var pickedKey: String? { tried[place] }

    var body: some View {
        let song = store.song(id)
        let serviceItem = serviceId.flatMap { sid in store.service(sid)?.items.first { $0.id == itemId } }
        let chart = store.chart(id, item: itemId, key: pickedKey ?? serviceItem?.key)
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
                    ChartSectionsView(sections: chart.sections).chartText()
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
                            editedPlace = place
                            editor = SongEditorRequest(original: original, start: start, organization: store.organizationId, openChords: true)
                        } label: {
                            Text("No chords for this song").font(.footnote)
                        }
                        .buttonStyle(.bordered)
                        .disabled(!store.permissions.editSongs)
                    }
                    WordsView(slides: store.slides(id, item: itemId)).chartText()
                }
                // In a service the next song is already decided.
                if serviceId == nil, song != nil {
                    FitsNextSection(songId: id, key: chart?.shownKey)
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
        .id(place)
        .transition(calm ? .identity : .push(from: back ? .leading : .trailing))
        .chartGestures(glides: listener.on && listener.following, song: neighbour)
        .accessibilityActions {
            if let next = neighbour(1) { Button("Next song", action: next) }
            if let before = neighbour(-1) { Button("Previous song", action: before) }
        }
        // Over the chart's end, not below it: the line being sung doesn't move.
        .overlay(alignment: .bottom) {
            if let chart, !showWords, let offer = listener.offer(place, chart) {
                KeyChip(key: offer.key) { take in
                    listener.answer(place, offer)
                    if take { tryKey(offer.key, opened: serviceItem?.key ?? chart.writtenKey) }
                }
                .id(offer.key)
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if listens || listener.on, song != nil { ListenBar(listener: listener, start: listen) }
        }
        .task(id: store.organizationId) { await store.checkPractice() }
        .onChange(of: store.revision) {
            guard listener.on else { return }
            readSung()
            listener.replace(songs: store.practiceSongs(id, in: serviceId), itemId: place)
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
            if let serviceItem, let serviceId, let itemId, store.permissions.editServices, pickedKey == nil {
                ToolbarItem(placement: .topBarTrailing) {
                    KeyMenuButton(songId: id, written: serviceItem.writtenKey, key: serviceItem.key, large: true) { chosen in
                        listener.picking(itemId, chart)
                        _ = store.change { try $0.setServiceKey(serviceId: serviceId, itemId: itemId, key: chosen) }
                    }
                }
            } else if let chart, !showWords || serviceItem != nil, chart.shownKey != nil {
                ToolbarItem(placement: .topBarTrailing) {
                    // Over the song, not in place of it: Listen carries on.
                    Button {
                        let opened = serviceItem?.key ?? chart.writtenKey
                        trying = Trying(songId: id, place: place, chart: chart, opened: opened, chosen: pickedKey ?? opened)
                    } label: {
                        HStack(spacing: 4) {
                            KeyBadge(key: pickedKey ?? chart.shownKey ?? chart.writtenKey ?? "C", large: true)
                            if pickedKey != nil {
                                Text("Preview").font(.caption2).foregroundStyle(.secondary)
                            }
                        }
                    }
                    .accessibilityLabel(pickedKey == nil
                        ? "Chords in \(chart.shownKey ?? "no key"). Preview in another key"
                        : "Previewing in \(pickedKey ?? ""). Chords written in \(chart.writtenKey ?? "no key")")
                }
            }
            // No chords to try in another key, and not theirs to set.
            else if let key = serviceItem?.key ?? serviceItem?.writtenKey {
                ToolbarItem(placement: .topBarTrailing) { KeyBadge(key: key, large: true) }
            }
            if song != nil, store.permissions.editSongs {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Edit song", systemImage: "pencil") {
                        do {
                            guard let library = store.library else { return }
                            editedPlace = place
                            editor = try SongEditorRequest(original: library.editableSong(id: id), organization: store.organizationId, fromService: serviceItem)
                        } catch { openProblem = LibraryStore.text(error) }
                    }
                }
            }
        }
        .sheet(item: $trying) { asked in
            NavigationStack {
                // A preview: it leaves nothing behind.
                KeyPickerView(songId: asked.songId, title: "Preview in…", chosen: asked.chosen, written: asked.opened) { key in
                    listener.picking(asked.place, asked.chart)
                    tried[asked.place] = key
                    trying = nil
                }
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { trying = nil } } }
            }
            .presentationDetents([.medium, .large])
        }
        .sheet(item: $editor, onDismiss: endTrying) { request in
            SongEditorView(original: request.original, start: request.start, organization: request.organization, openChords: request.openChords, fromService: request.fromService) { _ in
                showWords = false
                endTrying()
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

    /// Show the chords in another key, just for this person.
    private func tryKey(_ key: String, opened: String?) {
        let back = opened.map { keyFamily(key: $0) == keyFamily(key: key) } ?? false
        tried[place] = back ? nil : key
    }

    /// The song edited goes back to its own key.
    private func endTrying() {
        if let editedPlace { tried[editedPlace] = nil }
    }

    /// How far a song's chords are moved on this screen now.
    private func shownShift(_ song: PracticeSong) -> Int32? {
        let item = serviceId == nil ? nil : song.itemId
        let set = serviceId.flatMap { store.service($0)?.items.first { $0.id == song.itemId }?.key }
        return store.chart(song.songId, item: item, key: tried[song.itemId] ?? set)?.shift
    }

    private func readSung() { sung = store.sungLines(id, item: itemId) }

    private func listen() {
        guard let org = store.organizationId else { return }
        readSung()
        let account = store.account
        let songs = store.practiceSongs(id, in: serviceId)
        Task {
            await listener.start(
                songs: songs, itemId: place,
                ticket: { try await account.practiceTicket(orgId: org) },
                shown: shownShift
            ) { show($0) }
        }
    }

    /// Another song of the service, in place of this one.
    private func show(_ song: PracticeSong) {
        frames.frames = [:]
        heard = song
        sung = store.sungLines(song.songId, item: song.itemId)
    }

    /// Goes to the song after this one in the service (1), or before it (-1).
    private func neighbour(_ by: Int) -> (() -> Void)? {
        guard let serviceId, let songs = store.service(serviceId)?.items.filter({ $0.songId != nil }) else { return nil }
        guard let at = songs.firstIndex(where: { $0.id == place }), songs.indices.contains(at + by) else { return nil }
        let to = songs[at + by].id
        return {
            guard let song = store.practiceSongs(id, in: serviceId).first(where: { $0.itemId == to }) else { return }
            back = by < 0
            withAnimation(calm ? nil : .snappy(duration: 0.25)) { show(song) }
            listener.here(itemId: to)
            AccessibilityNotification.ScreenChanged().post()
        }
    }
}

/// "Sounds like you're in C": the player isn't in the key on the page, so one
/// tap moves the chords there, just for them. It waits to be answered: both
/// hands are on the instrument.
private struct KeyChip: View {
    let key: String
    /// True: change to it. False: keep the key on the page.
    let answer: (Bool) -> Void

    var body: some View {
        HStack(spacing: 4) {
            Text("Sounds like you\u{2019}re in \(key)")
                .fixedSize(horizontal: false, vertical: true)
            Button("Change key") { answer(true) }
                .fontWeight(.medium)
                .foregroundStyle(.tint)
                .padding(.horizontal, 8)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            Button { answer(false) } label: {
                Image(systemName: "xmark").foregroundStyle(.secondary).frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .accessibilityLabel("Keep this key")
        }
        .font(.subheadline)
        .buttonStyle(.plain)
        .padding(.leading, 16)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 22))
        .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(.separator))
        .shadow(color: .black.opacity(0.15), radius: 8, y: 2)
        .padding(.horizontal)
        .padding(.bottom, 4)
        .accessibilityElement(children: .contain)
        .accessibilityAction(.escape) { answer(false) }
        .onAppear { AccessibilityNotification.Announcement("Sounds like you\u{2019}re in \(key)").post() }
    }
}

/// After a song practised on its own: up to three from the library that would
/// follow it well, in the key that suits.
private struct FitsNextSection: View {
    @Environment(LibraryStore.self) private var store
    let songId: String
    /// The key it's shown in; nil without chords.
    let key: String?
    @State private var fits: [SongFit] = []

    private struct Question: Equatable { var key: String?; var revision: Int }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if !fits.isEmpty {
                Divider().padding(.vertical, 12)
                Text("Fits next").font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                    .accessibilityAddTraits(.isHeader)
                ForEach(fits, id: \.song.id) { fit in
                    NavigationLink(value: SongRoute(id: fit.song.id, key: fit.moved ? fit.song.key : nil)) {
                        HStack {
                            SongRow(song: fit.song, reason: fit.reason)
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                        }
                        .frame(minHeight: 52)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .task(id: Question(key: key, revision: store.revision)) {
            let found = await store.fits(afterSong: songId, key: key)
            if !Task.isCancelled { fits = found }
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
