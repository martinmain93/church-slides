import SwiftUI

struct SongsView: View {
    @Environment(LibraryStore.self) private var store
    @State private var query = ""

    var body: some View {
        NavigationStack {
            let songs = store.songs(matching: query)
            List(songs, id: \.id) { song in
                NavigationLink(value: song.id) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(song.title)
                        if let author = song.author, !author.isEmpty {
                            Text(author).font(.caption).foregroundStyle(.secondary).lineLimit(1)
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
            .refreshable { await store.sync() }
            .searchable(text: $query, prompt: "Title or words")
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .navigationTitle("Songs")
            .navigationDestination(for: String.self) { SongView(id: $0) }
        }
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
            VStack(alignment: .leading, spacing: 12) {
                if let song, let credit = [song.author, song.copyright].compactMap({ $0 }).first(where: { !$0.isEmpty }) {
                    Text(credit).font(.subheadline).foregroundStyle(.secondary)
                }
                if let chart, !showWords {
                    ChartView(chart: chart)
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
                    Menu {
                        if let key { Text("This service: \(key)") }
                        Picker("Key", selection: Binding(get: { shown }, set: { pickedKey = $0 })) {
                            ForEach(chart.keyChoices, id: \.key) { choice in
                                Text(choice.key == chart.writtenKey ? "\(choice.key) (written)" : choice.key).tag(choice.key)
                            }
                        }
                    } label: {
                        KeyBadge(key: shown)
                    }
                    .accessibilityLabel("Key \(shown). Change it")
                }
            } else if chart == nil || showWords, let key {
                ToolbarItem(placement: .topBarTrailing) { KeyBadge(key: key) }
            }
            if chart != nil {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(showWords ? "Chords" : "Words") { showWords.toggle() }
                }
            }
        }
        .overlay {
            if song == nil { ContentUnavailableView("This song isn't in the library", systemImage: "music.note") }
        }
    }
}

/// The words, section by section.
struct WordsView: View {
    let slides: [SongSlide]
    var body: some View {
        ForEach(Array(slides.enumerated()), id: \.offset) { _, slide in
            if slide.startsSection {
                Text(slide.section.capitalized)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(SectionStyle.color(slide.sectionKind))
                    .padding(.top, 6)
            }
            Text(slide.lyrics).font(.body)
        }
    }
}

/// Chords over the words, as the band reads them: two rows a line, in a
/// fixed-width font so each chord sits over its syllable. Long lines scroll
/// sideways rather than wrap, which would split a chord from its word.
struct ChartView: View {
    let chart: SongChart
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(chart.sections.enumerated()), id: \.offset) { _, section in
                    if !section.label.isEmpty {
                        Text(section.label)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(SectionStyle.color(section.kind))
                            .padding(.top, 6)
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
                        .padding(.bottom, 4)
                    }
                }
            }
        }
    }
}

/// Section colours, matching the slides computer's (`sectionLabelClass`).
enum SectionStyle {
    static func color(_ kind: String) -> Color {
        switch kind {
        case "chorus": .orange
        case "bridge": .purple
        case "pre-chorus": .teal
        case "tag", "outro": .green
        case "intro", "instrumental": .pink
        default: .secondary
        }
    }
}

/// A song key, in its colour: one hue per major key around the circle of
/// semitones, a minor key in its relative major's (`keyColor.ts`; every app
/// uses the same palette).
struct KeyBadge: View {
    let key: String

    private static let palette: [UInt32] = [
        0xbb3f3d, 0xa95703, 0x8d6a06, 0x6e7805, 0x1a872b, 0x04836d,
        0x067f8a, 0x0779a9, 0x4169cc, 0x7957c2, 0x9d49a2, 0xb33f75,
    ]
    private static let unknown: UInt32 = 0x5b6270

    private var color: Color {
        let hex = keyFamily(key: key).map { Self.palette[Int($0)] } ?? Self.unknown
        return Color(red: Double(hex >> 16 & 0xff) / 255, green: Double(hex >> 8 & 0xff) / 255, blue: Double(hex & 0xff) / 255)
    }

    var body: some View {
        Text(key)
            .font(.caption.weight(.semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .background(color, in: Capsule())
            .accessibilityLabel("Key \(key)")
    }
}
