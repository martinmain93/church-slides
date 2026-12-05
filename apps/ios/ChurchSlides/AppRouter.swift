import Foundation
import Observation

/// Where the app is, so a link from outside it (the This Sunday widget,
/// Siri, Spotlight, a Live Activity) can take the person straight there:
/// `churchslides://service/<id>`, `churchslides://song/<id>`, `churchslides://follow`.
@MainActor
@Observable
final class AppRouter {
    /// One for the app: Siri's intents reach it too.
    static let shared = AppRouter()

    enum Tab: Hashable { case services, songs, account }

    var tab: Tab = .services
    var servicesPath: [ServiceRoute] = []
    var songsPath: [String] = []
    /// Asked to follow whatever is live (the organization's service, or a band screen nearby).
    var followRequested = false

    static let scheme = "churchslides"

    static func serviceURL(_ id: String) -> URL { URL(string: "\(scheme)://service/\(id)")! }
    static func songURL(_ id: String) -> URL { URL(string: "\(scheme)://song/\(id)")! }
    static let followURL = URL(string: "\(scheme)://follow")!

    func open(_ url: URL) {
        guard url.scheme == Self.scheme else { return }
        let id = url.pathComponents.dropFirst().first
        switch url.host {
        case "service":
            guard let id else { return }
            tab = .services
            servicesPath = [.service(id)]
        case "song":
            guard let id else { return }
            tab = .songs
            songsPath = [id]
        case "follow":
            tab = .services
            servicesPath = []
            followRequested = true
        default:
            break
        }
    }
}
