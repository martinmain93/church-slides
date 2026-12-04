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

/// A song's words, section by section.
struct SongView: View {
    @Environment(LibraryStore.self) private var store
    let id: String
    var key: String? = nil

    var body: some View {
        let song = store.song(id)
        let slides = store.slides(id)
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if let song {
                    if let credit = [song.author, song.copyright].compactMap({ $0 }).filter({ !$0.isEmpty }).first {
                        Text(credit).font(.subheadline).foregroundStyle(.secondary)
                    }
                    if let key { KeyBadge(key: key) }
                }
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
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
        }
        .navigationTitle(song?.title ?? "Song")
        .navigationBarTitleDisplayMode(.inline)
        .overlay {
            if song == nil { ContentUnavailableView("This song isn't in the library", systemImage: "music.note") }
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
