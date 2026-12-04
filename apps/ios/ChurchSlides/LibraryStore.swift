import Foundation
import Observation

/// The open library, for the screens. Reads go straight to the core (a local
/// SQLite file, fast enough to call from the screens); failures become words.
@Observable
final class LibraryStore {
    let library: Library?
    let openError: String?

    private init(library: Library?, openError: String?) {
        self.library = library
        self.openError = openError
    }

    /// This device's own library, in the app's Application Support folder.
    static func openOwn() -> LibraryStore {
        do {
            let dir = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            let lib = try Library.open(path: dir.appendingPathComponent("library.db").path)
            return LibraryStore(library: lib, openError: nil)
        } catch {
            return LibraryStore(library: nil, openError: Self.text(error))
        }
    }

    func songs(matching query: String) -> [SongSummary] {
        guard let library else { return [] }
        let q = query.trimmingCharacters(in: .whitespaces)
        let found = (try? (q.isEmpty ? library.songs() : library.searchSongs(query: q))) ?? []
        return q.isEmpty ? found.sorted { $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending } : found
    }

    func song(_ id: String) -> Song? { try? library?.song(id: id) ?? nil }
    func slides(_ id: String) -> [SongSlide] { (try? library?.songSlides(id: id)) ?? [] }
    func chart(_ id: String, key: String?) -> SongChart? { try? library?.songChart(id: id, key: key) ?? nil }
    /// Coming and past services, grouped by the core's rule (as on the web
    /// and the slides computer).
    func serviceGroups(now: Date = Date()) -> ServiceGroups {
        let empty = ServiceGroups(upcoming: [], past: [])
        guard let library else { return empty }
        let offset = TimeZone.current.secondsFromGMT(for: now) / 60
        return (try? library.servicesGrouped(today: Self.isoDay(now), utcOffsetMinutes: Int32(offset))) ?? empty
    }

    /// `YYYY-MM-DD` on this device: how service dates are stored.
    static func isoDay(_ date: Date) -> String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: date)
    }
    func service(_ id: String) -> ServiceDetail? { try? library?.service(id: id) ?? nil }

    static func text(_ error: Error) -> String {
        if case let CoreError.Failed(message) = error { return message }
        return error.localizedDescription
    }
}
