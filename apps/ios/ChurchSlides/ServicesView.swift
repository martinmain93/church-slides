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
                    Section { NextServiceCard(service: next) }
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
            }
            .sheet(isPresented: $showNearby) { NearbyView() }
            .navigationDestination(for: ServiceRoute.self) { route in
                switch route {
                case let .service(id): ServiceView(id: id)
                case let .song(id, key): SongView(id: id, key: key)
                }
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
        let songs = (detail?.items ?? []).filter { $0.kind == "song" }
        // The whole card opens it (no chevron in the middle of it).
        Button { router.servicesPath.append(.service(service.id)) } label: {
            VStack(alignment: .leading, spacing: 8) {
                Text(service.dateLabel.map { "Next · \($0)" } ?? "Next")
                    .font(.caption.weight(.semibold)).foregroundStyle(.tint).textCase(.uppercase)
                Text(service.name.isEmpty ? "Untitled service" : service.name).font(.title3.weight(.semibold))
                if !songs.isEmpty {
                    VStack(alignment: .leading, spacing: 5) {
                        ForEach(songs.prefix(6), id: \.id) { item in
                            HStack(spacing: 8) {
                                Text(item.title).font(.subheadline).lineLimit(1)
                                Spacer(minLength: 4)
                                if let key = item.key { KeyBadge(key: key) }
                            }
                        }
                        if songs.count > 6 {
                            Text("and \(songs.count - 6) more").font(.caption).foregroundStyle(.secondary)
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
    case song(String, key: String?)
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
    }
}

struct ServiceView: View {
    @Environment(LibraryStore.self) private var store
    let id: String
    @State private var sending = false

    var body: some View {
        let service = store.service(id)
        List {
            ForEach(Array((service?.items ?? []).enumerated()), id: \.element.id) { index, item in
                if let songId = item.songId {
                    NavigationLink(value: ServiceRoute.song(songId, key: item.key)) { ItemRow(index: index, item: item) }
                } else {
                    ItemRow(index: index, item: item)
                }
            }
        }
        .navigationTitle(service?.name ?? "Service")
        .toolbar {
            if let service {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        // The set as text, for the band's group chat.
                        ShareLink(item: Self.shareText(service)) { Label("Share the songs", systemImage: "text.alignleft") }
                        Button { sending = true } label: { Label("Send to a computer nearby", systemImage: "laptopcomputer") }
                    } label: {
                        Label("Share", systemImage: "square.and.arrow.up")
                    }
                }
            }
        }
        .sheet(isPresented: $sending) { SendServiceView(serviceId: id) }
        .overlay {
            if service == nil {
                ContentUnavailableView("This service was deleted", systemImage: "calendar")
            } else if service?.items.isEmpty == true {
                ContentUnavailableView("Nothing in this service yet", systemImage: "calendar")
            }
        }
    }
}

extension ServiceView {
    /// "Sunday 6 Dec\n\n1. Abide With Me (D)\n2. …": what a leader pastes to the band.
    static func shareText(_ service: ServiceDetail) -> String {
        var lines = [service.name]
        if let date = service.serviceDate, !service.name.contains(LibraryStore.shortDate(date)) {
            lines[0] += " · \(LibraryStore.shortDate(date))"
        }
        lines.append("")
        for (i, item) in service.items.enumerated() {
            let key = item.key.map { " (\($0))" } ?? ""
            lines.append("\(i + 1). \(item.title.isEmpty ? "Untitled" : item.title)\(key)")
        }
        return lines.joined(separator: "\n")
    }
}

struct ItemRow: View {
    let index: Int
    let item: ServiceItem
    var body: some View {
        HStack(spacing: 12) {
            Text("\(index + 1)").font(.subheadline.monospacedDigit()).foregroundStyle(.secondary).frame(minWidth: 18, alignment: .trailing)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.title.isEmpty ? "Untitled" : item.title)
                if item.kind == "song" {
                    if let line = SongRow.subtitle(item.firstLine, title: item.title) { Text(line).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                } else {
                    // Shown on the slides computer; an icon tells them from songs.
                    Label(item.kind == "scripture" ? "Bible passage" : "Text slide", systemImage: item.kind == "scripture" ? "book" : "text.alignleft")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer()
            if let key = item.key { KeyBadge(key: key) }
        }
    }
}
