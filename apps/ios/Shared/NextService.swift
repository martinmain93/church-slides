import Foundation

/// The next service, as the app last saw it: what the This Sunday widget and
/// Siri show without opening the library. The app writes it after opening
/// the library and after each sync, into the app group both can read.
struct NextService: Codable, Equatable {
    struct Song: Codable, Equatable {
        var title: String
        var key: String?
        /// The key's colour (`KeyBadge`), as 0xRRGGBB, so the widget needs no core.
        var keyColor: UInt32?
    }

    var id: String
    var name: String
    /// "Sun 6 Dec".
    var day: String?
    /// `YYYY-MM-DD`, for "in 2 days".
    var date: String?
    var songs: [Song]
    var otherItems: Int

    static let appGroup = "group.app.churchslides.mobile"

    private static var file: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)?.appendingPathComponent("next-service.json")
    }

    /// None when there's no coming service, or the app hasn't run yet.
    static func load() -> NextService? {
        guard let file, let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(NextService.self, from: data)
    }

    static func save(_ next: NextService?) {
        guard let file else { return }
        if let next, let data = try? JSONEncoder().encode(next) {
            try? data.write(to: file, options: .atomic)
        } else {
            try? FileManager.default.removeItem(at: file)
        }
    }

    /// "Today", "Tomorrow", "In 3 days", or None when it's further off or past.
    func when(from now: Date = .now) -> String? {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        guard let date, let day = f.date(from: date) else { return nil }
        let cal = Calendar.current
        let n = cal.dateComponents([.day], from: cal.startOfDay(for: now), to: cal.startOfDay(for: day)).day ?? -1
        switch n {
        case 0: return "Today"
        case 1: return "Tomorrow"
        case 2...13: return "In \(n) days"
        default: return nil
        }
    }

    /// "Abide With Me (D), Be Thou My Vision (G) and 2 more": what Siri says.
    var spokenSongs: String {
        let named = songs.map { song in song.key.map { "\(song.title) in \($0)" } ?? song.title }
        switch named.count {
        case 0: return "no songs yet"
        case 1: return named[0]
        default: return named.dropLast().joined(separator: ", ") + " and " + named.last!
        }
    }
}
