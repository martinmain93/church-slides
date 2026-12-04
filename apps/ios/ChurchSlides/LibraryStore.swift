import Foundation
import Observation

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
    private(set) var revision = 0
    /// A sync problem worth a line on screen ("offline", "signed_out"…), or nil.
    private(set) var syncProblem: String?
    private(set) var syncMessage: String?
    private(set) var syncing = false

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
        accountState = account.state()
        do {
            let lib = try Library.open(path: dir.appendingPathComponent("library.db").path)
            library = lib
            openError = nil
            let remembered = UserDefaults.standard.string(forKey: Self.openKey)
            if let org = remembered, accountState.organizations.contains(where: { $0.id == org }) {
                try? lib.openOrganization(orgId: org)
                organizationId = org
            }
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
            organizationId = organization
            UserDefaults.standard.set(organization, forKey: Self.openKey)
            syncProblem = nil
            syncMessage = nil
            revision += 1
            Task { await sync() }
        } catch {
            syncMessage = Self.text(error)
        }
    }

    // --- Signing in

    func beginSignIn() async throws -> SignInStart { try await account.beginSignIn(invite: nil) }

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

    func refreshAccount() async {
        accountState = await account.refresh()
        if let org = organizationId, !accountState.organizations.contains(where: { $0.id == org }) {
            open(organization: nil)
        }
    }

    /// Bring the open organization's library up to date (nothing for this
    /// device's own). Quiet unless something needs saying.
    func sync() async {
        guard let library, organizationId != nil, !syncing else { return }
        syncing = true
        let result = await library.sync(account: account)
        syncing = false
        syncProblem = result.problem
        syncMessage = result.message
        if result.changed { revision += 1 }
        if result.problem == "signed_out" { accountState = account.state() }
    }

    /// Something was added here (from a device nearby): screens read again.
    func libraryChanged() {
        revision += 1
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
    func slides(_ id: String) -> [SongSlide] { _ = revision; return (try? library?.songSlides(id: id)) ?? [] }
    func chart(_ id: String, key: String?) -> SongChart? { _ = revision; return try? library?.songChart(id: id, key: key) ?? nil }
    func service(_ id: String) -> ServiceDetail? { _ = revision; return try? library?.service(id: id) ?? nil }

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

    static func text(_ error: Error) -> String {
        if case let CoreError.Failed(message) = error { return message }
        return error.localizedDescription
    }
}
