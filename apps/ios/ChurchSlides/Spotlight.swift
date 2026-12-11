import CoreSpotlight
import Foundation

/// The library's songs in Spotlight: type a title or a first line on the
/// home screen and land on the chart. Rebuilt after the library changes.
enum Spotlight {
    static let songPrefix = "song:"

    @MainActor private static var pending: Task<Void, Never>?

    @MainActor static func schedule(_ library: Library) {
        let previous = pending
        previous?.cancel()
        pending = Task.detached(priority: .utility) {
            // A library switch must finish *after* the outgoing index operation,
            // or results from the old organization could reappear in Spotlight.
            await previous?.value
            guard !Task.isCancelled, let songs = try? library.songs() else { return }
            await index(songs)
        }
    }

    private static func index(_ songs: [SongSummary]) async {
        let items = songs.map { song in
            let attrs = CSSearchableItemAttributeSet(contentType: .text)
            attrs.title = song.title
            attrs.contentDescription = song.firstLine ?? song.author
            attrs.keywords = [song.author, song.firstLine].compactMap { $0 }
            return CSSearchableItem(uniqueIdentifier: songPrefix + song.id, domainIdentifier: "songs", attributeSet: attrs)
        }
        let index = CSSearchableIndex.default()
        guard !Task.isCancelled else { return }
        do {
            try await index.deleteSearchableItems(withDomainIdentifiers: ["songs"])
            if !Task.isCancelled { try await index.indexSearchableItems(items) }
        } catch { /* Spotlight is optional. The library itself is unchanged. */ }
    }

    /// The song a Spotlight result stands for.
    static func songId(_ activity: NSUserActivity) -> String? {
        guard let id = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String, id.hasPrefix(songPrefix) else { return nil }
        return String(id.dropFirst(songPrefix.count))
    }
}
