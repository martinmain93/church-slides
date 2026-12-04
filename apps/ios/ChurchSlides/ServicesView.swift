import SwiftUI

struct ServicesView: View {
    @Environment(LibraryStore.self) private var store

    var body: some View {
        NavigationStack {
            let all = store.services()
            let today = Self.isoDay(Date())
            let coming = all.filter { ($0.serviceDate ?? "") >= today }.sorted { ($0.serviceDate ?? "") < ($1.serviceDate ?? "") }
            // newest first; a service with no date keeps the library's order, last
            let rest = all.filter { !(($0.serviceDate ?? "") >= today) }
                .enumerated()
                .sorted { a, b in
                    switch (a.element.serviceDate, b.element.serviceDate) {
                    case let (x?, y?) where x != y: x > y
                    case (_?, nil): true
                    case (nil, _?): false
                    default: a.offset < b.offset
                    }
                }
                .map(\.element)
            List {
                if !coming.isEmpty {
                    Section("Coming up") { ForEach(coming, id: \.id) { ServiceRow(service: $0) } }
                }
                if !rest.isEmpty {
                    Section(coming.isEmpty ? "Services" : "Past") { ForEach(rest, id: \.id) { ServiceRow(service: $0) } }
                }
            }
            .overlay {
                if all.isEmpty {
                    ContentUnavailableView("No services yet", systemImage: "calendar", description: Text("Services you plan appear here."))
                }
            }
            .navigationTitle("Services")
            .navigationDestination(for: ServiceRoute.self) { route in
                switch route {
                case let .service(id): ServiceView(id: id)
                case let .song(id, key): SongView(id: id, key: key)
                }
            }
        }
    }

    /// `YYYY-MM-DD`, local: how service dates are stored.
    static func isoDay(_ date: Date) -> String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: date)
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
                Text(service.name)
                Text(service.itemNames.joined(separator: " · "))
                    .font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        }
    }
}

struct ServiceView: View {
    @Environment(LibraryStore.self) private var store
    let id: String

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
            Text(item.title.isEmpty ? "Untitled" : item.title)
            Spacer()
            if let key = item.key { KeyBadge(key: key) }
        }
    }
}
