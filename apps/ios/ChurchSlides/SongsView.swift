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
                    ContentUnavailableView.search(text: query)
                }
            }
            .searchable(text: $query, prompt: "Title or words")
            .navigationTitle("Songs")
            .navigationDestination(for: String.self) { SongView(id: $0) }
        }
    }
}

/// A song: its chords over the words in the service's key (or any key the
/// person picks), or just the words.
struct SongView: View {
    @Environment(LibraryStore.self) private var store
    let id: String
    /// The service's key for this song, if it's opened from a service.
    var key: String? = nil
    @State private var pickedKey: String? = nil
    @State private var showWords = false

    /// Keys a band picks from (as the slides computer lists them).
    private static let keys = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]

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
                    WordsView(slides: store.slides(id))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
        }
        .navigationTitle(song?.title ?? "Song")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let chart {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Picker("Key", selection: Binding(get: { pickedKey ?? key ?? chart.writtenKey ?? "" }, set: { pickedKey = $0 })) {
                            ForEach(Self.keys, id: \.self) { Text($0).tag($0) }
                        }
                        if let written = chart.writtenKey { Text("Written in \(written)") }
                    } label: {
                        KeyBadge(key: chart.shownKey ?? "Key")
                    }
                    .accessibilityLabel("Key \(chart.shownKey ?? "unknown"). Change it")
                    .disabled(showWords)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button(showWords ? "Chords" : "Words") { showWords.toggle() }
                }
            } else if let key {
                ToolbarItem(placement: .topBarTrailing) { KeyBadge(key: key) }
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
                                    Text(line.chords).font(.system(.footnote, design: .monospaced).weight(.bold)).foregroundStyle(.tint)
                                }
                                if !line.lyrics.isEmpty {
                                    Text(line.lyrics).font(.system(.footnote, design: .monospaced))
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

struct KeyBadge: View {
    let key: String
    var body: some View {
        Text(key)
            .font(.caption.weight(.semibold).monospaced())
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(.tint.opacity(0.15), in: Capsule())
            .accessibilityLabel("Key \(key)")
    }
}
