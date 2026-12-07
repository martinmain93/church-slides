import SwiftUI

/// "+" on Services: a new service for the coming Sunday, or a copy of the
/// last one (named and dated by the core's rules, as on every app).
struct NewServiceMenu: View {
    @Environment(LibraryStore.self) private var store
    @Environment(AppRouter.self) private var router

    var body: some View {
        let (today, offset) = store.today
        let last = (try? store.library?.lastServiceName(today: today, utcOffsetMinutes: offset)) ?? nil
        Menu {
            Button { open(store.change { try $0.newService(today: today, utcOffsetMinutes: offset) }) } label: {
                Label("New service", systemImage: "plus")
            }
            if let last {
                Button { open(store.change { try $0.copyLastService(today: today, utcOffsetMinutes: offset) }) } label: {
                    Label("Copy \(last)", systemImage: "doc.on.doc")
                }
            }
        } label: {
            Label("New service", systemImage: "plus")
        } primaryAction: {
            open(store.change { try $0.newService(today: today, utcOffsetMinutes: offset) })
        }
    }

    private func open(_ made: Result<String, Error>) {
        if case let .success(id) = made { router.servicesPath.append(.service(id)) }
    }

    private func open(_ made: Result<String?, Error>) {
        if case let .success(id?) = made { router.servicesPath.append(.service(id)) }
    }
}

/// A service: its songs in order, each in the band's key. Someone who plans
/// services adds songs, drags them into order, swipes one away and sets its
/// key; renames the service or changes its day.
struct ServiceView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(AppRouter.self) private var router
    let id: String
    @State private var sending = false
    @State private var adding = false
    @State private var renaming = false
    @State private var newName = ""
    @State private var error: String?

    var body: some View {
        let service = store.service(id)
        let canEdit = store.permissions.editServices
        List {
            if let service, canEdit {
                Section {
                    DatePicker("Day", selection: dayBinding(service), displayedComponents: .date)
                }
            }
            Section {
                ForEach(Array((service?.items ?? []).enumerated()), id: \.element.id) { index, item in
                    row(index: index, item: item, canEdit: canEdit)
                }
                .onMove(perform: canEdit ? { move($0, $1, service) } : nil)
                .onDelete(perform: canEdit ? { remove($0, service) } : nil)
                if canEdit {
                    Button { adding = true } label: { Label("Add songs", systemImage: "plus") }
                }
            } footer: {
                if canEdit, (service?.items.count ?? 0) > 1 {
                    Text("Touch and hold a song to move it.")
                }
            }
            if let error {
                Section { Text(error).foregroundStyle(.red) }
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
                        if canEdit {
                            Button { newName = service.name; renaming = true } label: { Label("Rename", systemImage: "pencil") }
                        }
                    } label: {
                        Label("More", systemImage: "ellipsis")
                    }
                }
            }
        }
        .sheet(isPresented: $sending) { SendServiceView(serviceId: id) }
        .sheet(isPresented: $adding) { AddSongsView(serviceId: id) }
        .alert("Rename the service", isPresented: $renaming) {
            TextField("Name", text: $newName)
            Button("Rename") { report(store.change { try $0.renameService(id: id, name: newName) }) }
            Button("Cancel", role: .cancel) {}
        }
        .overlay {
            if service == nil {
                ContentUnavailableView("This service was deleted", systemImage: "calendar")
            } else if service?.items.isEmpty == true, !canEdit {
                ContentUnavailableView("Nothing in this service yet", systemImage: "calendar")
            }
        }
    }

    /// A song opens on a tap; held, it moves (so holding isn't a menu). Its
    /// key is a menu on the badge at the end.
    @ViewBuilder
    private func row(index: Int, item: ServiceItem, canEdit: Bool) -> some View {
        if let songId = item.songId, canEdit {
            HStack(spacing: 8) {
                Button { router.servicesPath.append(.song(songId, key: item.key)) } label: {
                    ItemRow(index: index, item: item, showsKey: false).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                KeyMenuButton(songId: songId, key: item.key) { setKey(item, $0) }
            }
        } else if let songId = item.songId {
            NavigationLink(value: ServiceRoute.song(songId, key: item.key)) { ItemRow(index: index, item: item) }
        } else {
            ItemRow(index: index, item: item)
        }
    }

    private func dayBinding(_ service: ServiceDetail) -> Binding<Date> {
        Binding(
            get: { service.serviceDate.flatMap(Self.parse) ?? Date() },
            set: { day in report(store.change { try $0.setServiceDate(id: id, date: LibraryStore.isoDay(day)) }) }
        )
    }

    private func move(_ from: IndexSet, _ to: Int, _ service: ServiceDetail?) {
        guard var ids = service?.items.map(\.id) else { return }
        ids.move(fromOffsets: from, toOffset: to)
        report(store.change { try $0.reorderService(serviceId: id, itemIds: ids) })
    }

    private func remove(_ offsets: IndexSet, _ service: ServiceDetail?) {
        guard let items = service?.items else { return }
        for i in offsets { report(store.change { try $0.removeFromService(serviceId: id, itemId: items[i].id) }) }
    }

    private func setKey(_ item: ServiceItem, _ key: String?) {
        report(store.change { try $0.setServiceKey(serviceId: id, itemId: item.id, key: key) })
    }

    private func report<T>(_ result: Result<T, Error>) {
        if case let .failure(e) = result { error = LibraryStore.text(e) } else { error = nil }
    }

    static func parse(_ iso: String) -> Date? {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f.date(from: iso)
    }
}

/// Adding songs to a service: the library with the same search as Songs.
/// Each tap adds one at the end; a tick shows what's in the service.
struct AddSongsView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let serviceId: String
    @State private var query = ""

    var body: some View {
        NavigationStack {
            let inService = Set((store.service(serviceId)?.items ?? []).compactMap(\.songId))
            List(store.songs(matching: query), id: \.id) { song in
                Button {
                    store.change { try $0.addSongToService(serviceId: serviceId, songId: song.id) }
                } label: {
                    HStack {
                        SongRow(song: song)
                        if inService.contains(song.id) {
                            Image(systemName: "checkmark").foregroundStyle(.tint).accessibilityLabel("In this service")
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .sensoryFeedback(.success, trigger: inService.contains(song.id))
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Title or words")
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .navigationTitle("Add songs")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }
}

/// A song's key for this service, as its badge; tapping it lists the keys
/// the chart can move to (none when it has no chart with a written key).
private struct KeyMenuButton: View {
    @Environment(LibraryStore.self) private var store
    let songId: String
    let key: String?
    let pick: (String?) -> Void

    var body: some View {
        let chart = store.chart(songId, key: nil)
        if let chart, !chart.keyChoices.isEmpty {
            Menu {
                Picker("Key", selection: Binding(get: { key ?? "" }, set: { pick($0.isEmpty ? nil : $0) })) {
                    Text(chart.writtenKey.map { "Written key (\($0))" } ?? "Written key").tag("")
                    // the written key is the first choice already
                    ForEach(chart.keyChoices.filter { $0.key != chart.writtenKey }, id: \.key) { Text($0.key).tag($0.key) }
                }
            } label: {
                if let key {
                    KeyBadge(key: key)
                } else {
                    // Not set: the written key, quietly, to tap and change.
                    Text(chart.writtenKey ?? "Key")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .overlay(Capsule().strokeBorder(.secondary.opacity(0.5)))
                }
            }
            .buttonStyle(.borderless)
            .tint(.secondary)
            .accessibilityLabel("Key \(key ?? chart.writtenKey ?? "not set"). Change it")
        } else if let key {
            KeyBadge(key: key)
        }
    }
}
