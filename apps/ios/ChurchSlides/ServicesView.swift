import SwiftUI

struct ServicesView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(NearbyStore.self) private var nearby
    @Environment(AppRouter.self) private var router
    @State private var showNearby = false
    @State private var live = false

    var body: some View {
        @Bindable var router = router
        NavigationStack(path: $router.servicesPath) {
            let groups = store.serviceGroups()
            // Drafts with no day yet go under their own heading, not "Coming up".
            let dated = groups.upcoming.filter { $0.serviceDate != nil }
            let undated = groups.upcoming.filter { $0.serviceDate == nil }
            let next = dated.first
            List {
                // Which library: under the title, where it can't crowd it when the title shrinks.
                if !store.accountState.organizations.isEmpty {
                    Section {} header: { LibraryMenu().textCase(nil) }
                }
                if LiveNowRow.shows(live: live, store: store, nearby: nearby) {
                    Section { LiveNowRow(live: $live) }
                }
                if store.organizationId != nil, store.syncProblem != nil {
                    Section { SyncNote() }
                }
                if let next {
                    Section { NextServiceCard(service: next).modifier(DeleteServiceAction(service: next)) }
                }
                if dated.count > 1 {
                    Section("Coming up") { ForEach(dated.dropFirst(), id: \.id) { ServiceRow(service: $0) } }
                }
                if !undated.isEmpty {
                    Section("Not dated yet") { ForEach(undated, id: \.id) { ServiceRow(service: $0) } }
                }
                if !groups.past.isEmpty {
                    Section("Past") { ForEach(groups.past, id: \.id) { ServiceRow(service: $0) } }
                }
            }
            .overlay {
                if groups.upcoming.isEmpty && groups.past.isEmpty {
                    ContentUnavailableView("No services yet", systemImage: "calendar", description: Text("Services you plan appear here."))
                        .allowsHitTesting(false)
                }
            }
            // Is the organization's service live? Asked while the list is on screen.
            .task(id: store.organizationId) {
                while !Task.isCancelled {
                    if let org = store.organizationId { live = await store.account.liveNow(orgId: org) } else { live = false }
                    try? await Task.sleep(for: .seconds(30))
                }
            }
            .refreshable { await store.sync() }
            .navigationTitle("Services")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showNearby = true } label: {
                        Label("Nearby", systemImage: "antenna.radiowaves.left.and.right")
                            .symbolEffect(.variableColor.iterative, isActive: nearby.bandScreen != nil)
                    }
                }
                if store.permissions.editServices {
                    ToolbarItem(placement: .topBarTrailing) { NewServiceMenu() }
                }
            }
            .sheet(isPresented: $showNearby) { NearbyView() }
            .navigationDestination(for: ServiceRoute.self) { route in
                switch route {
                case let .service(id): ServiceView(id: id)
                case let .song(id, serviceId, itemId): SongView(id: id, serviceId: serviceId, itemId: itemId)
                }
            }
            .onChange(of: router.servicesPath) { _, path in
                // Back, a link, or a cleared stack. A sheet or another tab leaves the path as it is.
                guard let draft = router.freshDraftLeft(path), draft.organizationId == store.organizationId else { return }
                _ = store.change { try $0.deleteUnchangedService(id: draft.id, name: draft.name, date: draft.date) }
            }
        }
    }
}

/// Where the phone is: this device's own library or an organization's. A
/// menu at the top of Services, when there's more than one to choose.
struct LibraryMenu: View {
    @Environment(LibraryStore.self) private var store
    var body: some View {
        let orgs = store.accountState.organizations
        if !orgs.isEmpty {
            Menu {
                Picker("Library", selection: Binding(get: { store.organizationId }, set: { store.open(organization: $0) })) {
                    Text("This device").tag(String?.none)
                    ForEach(orgs, id: \.id) { Text($0.name).tag(Optional($0.id)) }
                }
            } label: {
                HStack(spacing: 3) {
                    Text(store.libraryName).lineLimit(1)
                    Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
                }
                .font(.subheadline.weight(.medium))
            }
            .accessibilityLabel("Library: \(store.libraryName). Change it")
        }
    }
}

/// The next service, first and larger: its day, songs and keys at a glance.
struct NextServiceCard: View {
    @Environment(LibraryStore.self) private var store
    @Environment(AppRouter.self) private var router
    let service: ServiceSummary

    var body: some View {
        let detail = store.service(service.id)
        let items = detail?.items ?? []
        // The whole card opens it (no chevron in the middle of it).
        Button { router.servicesPath.append(.service(service.id)) } label: {
            VStack(alignment: .leading, spacing: 8) {
                Text(service.dateLabel.map { "Next · \($0)" } ?? "Next")
                    .font(.caption.weight(.semibold)).foregroundStyle(.tint).textCase(.uppercase)
                Text(service.name.isEmpty ? "Untitled service" : service.name).font(.title3.weight(.semibold))
                if !items.isEmpty {
                    VStack(alignment: .leading, spacing: 5) {
                        ForEach(items.prefix(6), id: \.id) { item in
                            HStack(spacing: 8) {
                                if item.kind != "song" {
                                    Image(systemName: item.kind == "scripture" ? "book" : "text.alignleft")
                                        .font(.caption).foregroundStyle(.secondary)
                                }
                                Text(item.title).font(.subheadline).lineLimit(1)
                                Spacer(minLength: 4)
                                if let key = item.key ?? item.writtenKey { KeyBadge(key: key) }
                            }
                        }
                        if items.count > 6 {
                            Text("and \(items.count - 6) more").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                } else {
                    Text(service.itemsLine).font(.subheadline).foregroundStyle(.secondary)
                }
            }
            .padding(.vertical, 6)
        }
        .buttonStyle(.plain)
    }
}

/// A line when the organization's library can't keep up: offline, signed
/// out, or a change the server turned down. Nothing when all's well.
struct SyncNote: View {
    @Environment(LibraryStore.self) private var store
    var body: some View {
        if store.organizationId != nil, let problem = store.syncProblem {
            Text(problem == "offline" ? "Offline. Showing what this device has." : problem == "signed_out" ? "Signed out. Sign in again in Account." : store.syncMessage ?? "Couldn't sync.")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
    }
}

enum ServiceRoute: Hashable {
    case service(String)
    /// A song opened from a service, so its key is that service's key.
    case song(id: String, serviceId: String, itemId: String)
}

struct ServiceRow: View {
    let service: ServiceSummary
    var body: some View {
        NavigationLink(value: ServiceRoute.service(service.id)) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(service.name.isEmpty ? "Untitled service" : service.name).lineLimit(1)
                    if let date = service.dateLabel {
                        Text(date).font(.caption).foregroundStyle(.secondary).fixedSize()
                    }
                }
                Text(service.itemsLine)
                    .font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .modifier(DeleteServiceAction(service: service))
    }
}

private struct DeleteServiceAction: ViewModifier {
    @Environment(LibraryStore.self) private var store
    @Environment(AppRouter.self) private var router
    let service: ServiceSummary
    @State private var confirming = false
    @State private var problem: String?

    func body(content: Content) -> some View {
        content
        // A long press: what its screen and swipe already offer.
        .contextMenu {
            Button("Open", systemImage: "calendar") { router.servicesPath.append(.service(service.id)) }
            if let detail = store.service(service.id) {
                ShareLink(item: ServiceView.shareText(detail)) { Label("Share", systemImage: "square.and.arrow.up") }
            }
            if store.permissions.editServices {
                Button("Delete", systemImage: "trash", role: .destructive) {
                    if service.itemNames.isEmpty { delete() } else { confirming = true }
                }
            }
        }
        .swipeActions {
            if store.permissions.editServices {
                Button(role: service.itemNames.isEmpty ? .destructive : nil) {
                    if service.itemNames.isEmpty { delete() } else { confirming = true }
                } label: { Label("Delete", systemImage: "trash") }
                .tint(.red)
            }
        }
        .confirmationDialog("Delete \"\(service.name)\"?", isPresented: $confirming, titleVisibility: .visible) {
            Button("Delete", role: .destructive, action: delete)
        } message: {
            Text(store.organizationId == nil ? "Its songs stay in the library." : "It goes from every device. Its songs stay in the library.")
        }
        .planningError($problem)
    }

    private func delete() {
        guard store.permissions.editServices else { return }
        if case let .failure(e) = store.change({ try $0.deleteService(id: service.id) }) {
            problem = LibraryStore.text(e)
        }
    }
}

extension ServiceView {
    /// "Sunday 6 Dec\n\n1. Abide With Me (D)\n2. …": what a leader pastes to the band.
    static func shareText(_ service: ServiceDetail) -> String {
        var lines = [service.name]
        if let date = service.serviceDate, !service.name.contains(LibraryStore.shortDate(date)),
           !service.name.contains(Self.longDate(date)) {
            lines[0] += " · \(LibraryStore.shortDate(date))"
        }
        lines.append("")
        for (i, item) in service.items.enumerated() {
            let key = (item.key ?? item.writtenKey).map { " (\($0))" } ?? ""
            lines.append("\(i + 1). \(item.title.isEmpty ? "Untitled" : item.title)\(key)")
        }
        return lines.joined(separator: "\n")
    }

    private static func longDate(_ iso: String) -> String {
        guard let day = parse(iso) else { return iso }
        let show = DateFormatter()
        show.locale = Locale(identifier: "en_GB")
        show.dateFormat = "EEEE d MMM"
        return show.string(from: day)
    }
}

struct ItemRow: View {
    let index: Int
    let item: ServiceItem
    /// Off where the key is its own control beside the row.
    var showsKey = true
    var body: some View {
        HStack(spacing: 12) {
            Text("\(index + 1)").font(.subheadline.monospacedDigit()).foregroundStyle(.secondary).frame(minWidth: 18, alignment: .trailing)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(item.title.isEmpty ? "Untitled" : item.title)
                    // Its words or order were changed for this service, as the web marks it.
                    if item.ownVersion { Text("edited").font(.caption).foregroundStyle(.secondary) }
                }
                if item.kind == "song" {
                    if let line = SongRow.subtitle(item.firstLine, title: item.title) { Text(line).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                } else {
                    // An icon tells them from songs. A text slide shows its first line when that isn't the name again.
                    HStack(spacing: 4) {
                        Image(systemName: item.kind == "scripture" ? "book" : "text.alignleft").imageScale(.small)
                        Text(item.kind == "text" ? (SongRow.subtitle(item.firstLine, title: item.title) ?? "Text slide") : "Bible passage")
                    }
                    .font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer()
            if showsKey, let key = item.key ?? item.writtenKey { KeyBadge(key: key) }
        }
    }
}
