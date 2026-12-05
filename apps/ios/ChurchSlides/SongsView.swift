import SwiftUI

struct SongsView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(AppRouter.self) private var router
    @State private var query = ""

    var body: some View {
        @Bindable var router = router
        NavigationStack(path: $router.songsPath) {
            let songs = store.songs(matching: query)
            List(songs, id: \.id) { song in
                NavigationLink(value: song.id) { SongRow(song: song) }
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
            .refreshable { await store.sync() }
            .searchable(text: $query, prompt: "Title or words")
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .navigationTitle("Songs")
            .navigationDestination(for: String.self) { SongView(id: $0) }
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
                Text(song.title)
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
    let id: String
    /// The service's key for this song, if it's opened from a service.
    var key: String? = nil
    @State private var pickedKey: String? = nil
    /// Words only, chosen once for this device (as the web keeps it).
    @AppStorage("songShowsWords") private var showWords = false

    var body: some View {
        let song = store.song(id)
        let chart = store.chart(id, key: pickedKey ?? key)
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
                if let song, let credit = [song.author, song.copyright].compactMap({ $0 }).first(where: { !$0.isEmpty }) {
                    Text(credit).font(.subheadline).foregroundStyle(.secondary)
                }
                if let chart, !showWords {
                    ChartSectionsView(sections: chart.sections)
                } else {
                    if chart == nil, song != nil {
                        Text("No chords for this song").font(.footnote).foregroundStyle(.secondary)
                    }
                    WordsView(slides: store.slides(id))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
        }
        .navigationTitle(song?.title ?? "Song")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .toolbar {
            if let chart, !showWords, let shown = chart.shownKey, !chart.keyChoices.isEmpty {
                ToolbarItem(placement: .topBarTrailing) {
                    KeyMenu(chart: chart, shown: shown, serviceKey: key) { pickedKey = $0 }
                }
            } else if let key {
                ToolbarItem(placement: .topBarTrailing) { KeyBadge(key: key) }
            }
        }
        .sensoryFeedback(.selection, trigger: pickedKey)
        .overlay {
            if song == nil { ContentUnavailableView("This song isn't in the library", systemImage: "music.note") }
        }
    }
}

/// The key the chords are in, as a badge; tapping it lists the other keys,
/// marking the one it's written in and the service's.
private struct KeyMenu: View {
    let chart: SongChart
    let shown: String
    let serviceKey: String?
    let pick: (String) -> Void

    var body: some View {
        Menu {
            Picker("Key", selection: Binding(get: { shown }, set: pick)) {
                ForEach(chart.keyChoices, id: \.key) { choice in
                    Text(label(choice.key)).tag(choice.key)
                }
            }
        } label: {
            KeyBadge(key: shown, large: true)
        }
        .accessibilityLabel("Key \(shown). Change it")
    }

    private func label(_ key: String) -> String {
        let marks = [key == chart.writtenKey ? "written" : nil, key == serviceKey ? "this service" : nil].compactMap { $0 }
        return marks.isEmpty ? key : "\(key) · \(marks.joined(separator: ", "))"
    }
}

/// The words, section by section.
struct WordsView: View {
    let slides: [SongSlide]
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(slides.enumerated()), id: \.offset) { _, slide in
                if slide.startsSection {
                    Text(slide.section.capitalized)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(SectionStyle.color(slide.sectionKind))
                        .padding(.top, 8)
                }
                Text(slide.lyrics).font(.body)
            }
        }
    }
}
