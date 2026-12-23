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

    enum Tab: Hashable { case services, songs, ask, account }

    var tab: Tab = .services
    var servicesPath: [ServiceRoute] = []
    var songsPath: [SongRoute] = []
    /// Asked to follow whatever is live (the organization's service, or a band screen nearby).
    var followRequested = false
    /// The iPad keyboard (or menu bar) asked for a new song, or the song search.
    var newSongRequested = false
    var findRequested = false
    /// Song editors and live services on screen: the keyboard commands that would replace them wait.
    var screensOpen = 0
    /// What went wrong with something started from the menu bar, to show.
    var menuProblem: String?
    /// Text of a chord sheet shared into the app, waiting in Ask's box.
    var sharedSheet: String?
    /// The service on screen, when one is open.
    var openServiceId: String? {
        for route in servicesPath.reversed() {
            if case .service(let id) = route { return id }
        }
        return nil
    }

    /// A service this phone just made and has not left yet. A second tap
    /// while one is in flight, or while that service is still open, does nothing.
    private(set) var createInFlight = false
    private(set) var heldServiceId: String?
    /// Set only for a brand-new empty service, so leaving it can drop it.
    /// A copy is held too, but it isn't a draft.
    private(set) var freshDraft: FreshDraft?

    /// True when this tap may create. False when one is already underway
    /// or its service is still on screen: the tap is ignored.
    func beginCreate() -> Bool {
        if createInFlight || heldServiceId != nil { return false }
        createInFlight = true
        return true
    }

    func createOpened(id: String, draft: FreshDraft?) {
        createInFlight = false
        heldServiceId = id
        freshDraft = draft
    }

    func createFailed() {
        createInFlight = false
    }

    /// The draft, when its service has actually left the path (back, a link,
    /// a cleared stack). Nil while it's still there, and nil for a copy.
    /// Either way the hold ends once the service is gone.
    func freshDraftLeft(_ path: [ServiceRoute]) -> FreshDraft? {
        guard let held = heldServiceId else { return nil }
        if path.contains(.service(held)) { return nil }
        let draft = freshDraft
        heldServiceId = nil
        createInFlight = false
        freshDraft = nil
        return draft
    }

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
            songsPath = [SongRoute(id: id)]
        case "follow":
            tab = .services
            servicesPath = []
            followRequested = true
        default:
            break
        }
    }
}

/// A song opened from the library, in `key` when it's suggested in another
/// than its own ("Fits next").
struct SongRoute: Hashable {
    var id: String
    var key: String? = nil
}

/// A service just created here, still empty, with the name and day it had.
/// Leaving it deletes it only when the library still has exactly that.
struct FreshDraft: Equatable {
    var id: String
    var name: String
    var date: String
    var organizationId: String?
}
