import Foundation
import Observation
import WidgetKit

/// The open library and the account, for the screens. Reads go straight to
/// the core (a local SQLite file, fast enough to call from the screens);
/// `revision` changes when a sync brought changes, so screens read again.
@MainActor
@Observable
final class LibraryStore {
    let library: Library?
    let account: Account
    let openError: String?
    private(set) var accountState: AccountState
    /// The organization whose library is open, or nil for this device's own.
    private(set) var organizationId: String?
    /// Ask is on for this organization. False until we know, and false when the plan doesn't include it.
    private(set) var askAvailable = false
    /// The organization whose members have Listen, once its server has said so.
    private var practiceOrg: String?
    /// The organization whose plan was last checked for Ask.
    private var askChecked: String?
    private(set) var revision = 0
    /// A sync problem worth a line on screen ("offline", "signed_out"…), or nil.
    private(set) var syncProblem: String?
    private(set) var syncMessage: String?
    private(set) var syncing = false
    @ObservationIgnored private var syncAgain = false

    private static let openKey = "openOrganization"

    init() {
        let dir = (try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true))
            ?? FileManager.default.temporaryDirectory
        // A test build may point at another server (`defaults write
        // app.churchslides.mobile server http://localhost:8787`).
        #if DEBUG
        let server = UserDefaults.standard.string(forKey: "server")
        #else
        let server: String? = nil
        #endif
        account = Account(appData: dir.path, store: KeychainStore(), server: server)
        let state = account.state()
        accountState = state
        do {
            let lib = try Library.open(path: dir.appendingPathComponent("library.db").path)
            let remembered = UserDefaults.standard.string(forKey: Self.openKey)
            if let org = remembered, state.organizations.contains(where: { $0.id == org }) {
                try lib.openOrganization(orgId: org)
                organizationId = org
            }
            library = lib
            openError = nil
        } catch {
            library = nil
            openError = Self.text(error)
        }
    }

    /// The name of the open library: an organization's, or this device's.
    var libraryName: String {
        accountState.organizations.first(where: { $0.id == organizationId })?.name ?? "This device"
    }

    func open(organization: String?) {
        guard let library else { return }
        do {
            try library.openOrganization(orgId: organization)
            if organizationId != organization { askAvailable = false }
            organizationId = organization
            UserDefaults.standard.set(organization, forKey: Self.openKey)
            syncProblem = nil
            syncMessage = nil
            revision += 1
            shareOutside()
            Task { await sync() }
        } catch {
            syncMessage = Self.text(error)
        }
    }

    /// What's seen outside the app follows the open library: the next
    /// service for the widget and Siri, the songs for Spotlight.
    func shareOutside(songsChanged: Bool = true) {
        let groups = serviceGroups()
        let next = groups.upcoming.first { $0.serviceDate != nil }.flatMap { service($0.id) }.map { detail in
            NextService(
                id: detail.id,
                name: detail.name,
                day: detail.serviceDate.map(Self.shortDate),
                date: detail.serviceDate,
                songs: detail.items.filter { $0.kind == "song" }.map {
                    let key = $0.key ?? $0.writtenKey
                    return NextService.Song(title: $0.title, key: key, keyColor: key.map(KeyBadge.hex))
                },
                otherItems: detail.items.filter { $0.kind != "song" }.count
            )
        }
        if next != NextService.load() {
            NextService.save(next)
            WidgetCenter.shared.reloadAllTimelines()
        }
        if songsChanged, let library { Spotlight.schedule(library) }
    }

    // --- Signing in

    /// With an `invite` (a link or its code), signing in also joins its organization.
    func beginSignIn(invite: String? = nil) async throws -> SignInStart { try await account.beginSignIn(invite: invite) }

    func finishSignIn(reply: URL) async throws {
        accountState = try await account.finishSignIn(reply: reply.absoluteString)
        // One organization: open it straight away.
        if accountState.organizations.count == 1, let only = accountState.organizations.first {
            open(organization: only.id)
        }
    }

    func signOut() async {
        accountState = await account.signOut()
        open(organization: nil)
    }

    /// Whether this organization includes Ask. A network problem keeps the last answer.
    func refreshAsk() async {
        guard let org = organizationId, permissions.editServices else {
            askAvailable = false
            return
        }
        do {
            let key = try await account.assistantKey(orgId: org)
            guard organizationId == org else { return }
            askAvailable = key != nil
            askChecked = org
        } catch {
            // Offline: keep the last answer. A newly opened organization stays
            // without Ask until its plan can be checked.
        }
    }

    /// Listen can follow a practice in the library that's open.
    var practiceAvailable: Bool { organizationId != nil && practiceOrg == organizationId }

    /// Ask whether this organization has Listen. A network problem keeps the last answer.
    func checkPractice() async {
        guard let org = organizationId, let on = await account.practiceOn(orgId: org) else { return }
        practiceOrg = on ? org : (practiceOrg == org ? nil : practiceOrg)
    }

    /// What Listen may hear: the service's songs, or the one song.
    func practiceSongs(_ songId: String, in serviceId: String?) -> [PracticeSong] {
        (try? library?.practiceSongs(songId: songId, serviceId: serviceId)) ?? []
    }

    func sungLines(_ songId: String, item: String?) -> [SungLine] { (try? library?.sungLines(songId: songId, itemId: item)) ?? [] }

    func refreshAccount() async {
        accountState = await account.refresh()
        if let org = organizationId, !accountState.organizations.contains(where: { $0.id == org }) {
            open(organization: nil)
        }
    }

    /// Signed in and waiting to be added to an organization.
    var waitingToJoin: Bool { accountState.signedIn && accountState.organizations.isEmpty }

    /// Added to an organization whose library couldn't be shown yet.
    @ObservationIgnored private var joinedWhileBusy = false

    /// Look again whether someone has added this person; if so, show what
    /// they were added to. Not under something being edited (`busy`).
    func checkIfAdded(busy: () -> Bool) async {
        guard waitingToJoin || joinedWhileBusy, !busy() else { return }
        if waitingToJoin { await refreshAccount() }
        joinedWhileBusy = false
        guard organizationId == nil, accountState.organizations.count == 1,
              let only = accountState.organizations.first else { return }
        // Something was opened to edit meanwhile: the next look shows it.
        guard !busy() else { joinedWhileBusy = true; return }
        open(organization: only.id)
    }

    /// Join an organization that added this person and show its library, or
    /// say no to it.
    func answer(_ invitation: Invitation, join: Bool) async throws {
        do {
            accountState = try await account.answerInvitation(id: invitation.id, join: join)
        } catch {
            // Withdrawn meanwhile: it goes from the screen.
            await refreshAccount()
            throw error
        }
        if join { open(organization: invitation.organizationId) }
    }

    /// Join an organization with an invite, signed in, and show its library.
    func join(invite: String) async throws -> JoinedOrganization {
        let result = try await account.acceptInvite(invite: invite)
        accountState = result.account
        guard result.account.signedIn else {
            throw CoreError.Failed(message: "You joined \(result.organization.name), but this device was signed out. Sign in again.")
        }
        if organizationId != result.organization.id { open(organization: result.organization.id) }
        return result
    }

    /// Bring the open organization's library up to date (nothing for this
    /// device's own). Quiet unless something needs saying.
    func sync() async {
        guard let library, organizationId != nil else { return }
        if syncing { syncAgain = true; return }
        syncing = true
        defer { syncing = false }
        repeat {
            syncAgain = false
            guard let org = organizationId else { return }
            let result = await library.sync(account: account)
            guard org == organizationId else { continue }
            syncProblem = result.problem
            syncMessage = result.message
            if result.changed {
                revision += 1
                shareOutside()
            }
            if result.problem == "signed_out" { accountState = account.state() }
            if result.problem == "refused" { await refreshAccount() }
            // Opened offline: check the plan for Ask once the server answers.
            if result.problem == nil, askChecked != organizationId { await refreshAsk() }
        } while syncAgain
    }

    // --- Planning (step 2): changes to the open library

    /// What the person may change here: everything in this device's own
    /// library; in an organization's, what their role allows.
    var permissions: Permissions {
        let role = organizationId.flatMap { id in accountState.organizations.first { $0.id == id }?.role }
        return permissionsFor(role: organizationId == nil ? nil : (role ?? "member"))
    }

    /// Run a change; on success the screens read again and it syncs, on
    /// failure the message is returned for the screen to show.
    @discardableResult
    func change<T>(_ work: (Library) throws -> T, songEdit: Bool = false) -> Result<T, Error> {
        guard songEdit ? permissions.editSongs : permissions.editServices else {
            return .failure(CoreError.Failed(message: "Your role can’t make that change."))
        }
        guard let library else { return .failure(CoreError.Failed(message: "The library isn't open.")) }
        do {
            let value = try work(library)
            libraryChanged(songsChanged: songEdit)
            return .success(value)
        } catch {
            return .failure(error)
        }
    }

    /// Today here, and the offset from UTC: what the naming rules need.
    var today: (String, Int32) {
        let now = Date()
        return (Self.isoDay(now), Int32(TimeZone.current.secondsFromGMT(for: now) / 60))
    }

    func lastServiceName(today: String, offset: Int32) -> String? {
        _ = revision
        return try? library?.lastServiceName(today: today, utcOffsetMinutes: offset)
    }

    /// Something was added here (from a device nearby): screens read again.
    func libraryChanged(songsChanged: Bool = true) {
        revision += 1
        shareOutside(songsChanged: songsChanged)
        Task { await sync() }
    }

    // --- Reading (the screens read `revision` first, so they read again after a sync)

    func songs(matching query: String) -> [SongSummary] {
        _ = revision
        guard let library else { return [] }
        let q = query.trimmingCharacters(in: .whitespaces)
        let found = (try? (q.isEmpty ? library.songs() : library.searchSongs(query: q))) ?? []
        return q.isEmpty ? found.sorted { $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending } : found
    }

    func song(_ id: String) -> Song? { _ = revision; return try? library?.song(id: id) ?? nil }
    func slides(_ id: String, item: String?) -> [SongSlide] { _ = revision; return (try? library?.songSlides(id: id, itemId: item)) ?? [] }
    func chart(_ id: String, item: String?, key: String?) -> SongChart? { _ = revision; return try? library?.songChart(id: id, itemId: item, key: key) ?? nil }
    func service(_ id: String) -> ServiceDetail? { _ = revision; return try? library?.service(id: id) ?? nil }

    /// Songs that would follow this one well, or a service's last one. Looks
    /// through the whole library, so not on the screen's own time.
    func fits(afterSong id: String, key: String?) async -> [SongFit] {
        guard let library else { return [] }
        return await Task.detached { (try? library.fitsAfterSong(songId: id, key: key)) ?? [] }.value
    }

    func fits(afterService id: String) async -> [SongFit] {
        guard let library else { return [] }
        return await Task.detached { (try? library.fitsAfterService(serviceId: id)) ?? [] }.value
    }

    /// Readings saved to the library whose title or words hold `query`.
    func readings(matching query: String, in serviceId: String) -> [Reading] {
        _ = revision
        return (try? library?.readings(serviceId: serviceId, query: query)) ?? []
    }

    /// Coming and past services, grouped by the core's rule (as on the web
    /// and the slides computer).
    func serviceGroups(now: Date = Date()) -> ServiceGroups {
        _ = revision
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

    /// "Sun 6 Dec" for a `YYYY-MM-DD` day (as every app says it).
    static func shortDate(_ iso: String) -> String {
        let parse = DateFormatter()
        parse.locale = Locale(identifier: "en_US_POSIX")
        parse.dateFormat = "yyyy-MM-dd"
        guard let day = parse.date(from: iso) else { return iso }
        let show = DateFormatter()
        show.locale = Locale(identifier: "en_GB")
        show.dateFormat = "EEE d MMM"
        return show.string(from: day)
    }

    static func text(_ error: Error) -> String {
        if case let CoreError.Failed(message) = error { return message }
        return error.localizedDescription
    }
}
