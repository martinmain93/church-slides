import SwiftUI

struct ServicesView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(NearbyStore.self) private var nearby
    @State private var showNearby = false
    @State private var live = false

    var body: some View {
        NavigationStack {
            let groups = store.serviceGroups()
            let coming = groups.upcoming
            let rest = groups.past
            List {
                if LiveNowRow.shows(live: live, store: store, nearby: nearby) {
                    Section { LiveNowRow(live: $live) }
                }
                if store.organizationId != nil, store.syncProblem != nil {
                    Section { SyncNote() }
                }
                if !coming.isEmpty {
                    Section("Coming up") { ForEach(coming, id: \.id) { ServiceRow(service: $0) } }
                }
                if !rest.isEmpty {
                    Section(coming.isEmpty ? "Services" : "Past") { ForEach(rest, id: \.id) { ServiceRow(service: $0) } }
                }
            }
            .overlay {
                if coming.isEmpty && rest.isEmpty {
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
                    Button { showNearby = true } label: { Label("Nearby", systemImage: "antenna.radiowaves.left.and.right") }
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
            if service != nil {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { sending = true } label: { Label("Send to a computer nearby", systemImage: "square.and.arrow.up") }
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

struct ItemRow: View {
    let index: Int
    let item: ServiceItem
    var body: some View {
        HStack(spacing: 10) {
            Text(String(format: "%02d", index + 1)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            Image(systemName: item.kind == "song" ? "music.note" : item.kind == "scripture" ? "book" : "text.alignleft")
                .foregroundStyle(.secondary).frame(width: 18)
            VStack(alignment: .leading, spacing: 1) {
                Text(item.title.isEmpty ? "Untitled" : item.title)
                if item.kind != "song" {
                    // shown on the slides computer; read on the phone later
                    Text(item.kind == "scripture" ? "Bible passage" : "Text slide").font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer()
            if let key = item.key { KeyBadge(key: key) }
        }
    }
}
