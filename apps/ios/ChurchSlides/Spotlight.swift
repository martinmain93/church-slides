import CoreSpotlight
import Foundation

/// The library's songs in Spotlight: type a title or a first line on the
/// home screen and land on the chart. Rebuilt after the library changes.
enum Spotlight {
    static let songPrefix = "song:"

    static func index(_ songs: [SongSummary]) {
        let items = songs.map { song in
            let attrs = CSSearchableItemAttributeSet(contentType: .text)
            attrs.title = song.title
            attrs.contentDescription = song.firstLine ?? song.author
            attrs.keywords = [song.author, song.firstLine].compactMap { $0 }
            return CSSearchableItem(uniqueIdentifier: songPrefix + song.id, domainIdentifier: "songs", attributeSet: attrs)
        }
        let index = CSSearchableIndex.default()
        index.deleteSearchableItems(withDomainIdentifiers: ["songs"]) { _ in
            index.indexSearchableItems(items) { _ in }
        }
    }

    /// The song a Spotlight result stands for.
    static func songId(_ activity: NSUserActivity) -> String? {
        guard let id = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String, id.hasPrefix(songPrefix) else { return nil }
        return String(id.dropFirst(songPrefix.count))
    }
}
