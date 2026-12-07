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

/// A service: its songs, passages and text slides in order, each song in the
/// band's key. Someone who plans services adds to it, drags into order,
/// swipes one away and sets a song's key; renames the service or changes its
/// day.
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
                    Button { adding = true } label: { Label("Add", systemImage: "plus") }
                }
            } footer: {
                if canEdit, (service?.items.count ?? 0) > 1 {
                    Text("Touch and hold a row to move it.")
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
        .sheet(isPresented: $adding) { AddToServiceView(serviceId: id) }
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

/// Adding to a service, as on the web: songs and saved readings by search
/// (or a new text slide from what's typed), or a Bible passage by its
/// reference. Each add goes at the end; a tick shows songs already in.
struct AddToServiceView: View {
    enum Kind: Hashable { case songs, bible }
    @Environment(\.dismiss) private var dismiss
    let serviceId: String
    @State var kind: Kind = .songs

    var body: some View {
        NavigationStack {
            Group {
                switch kind {
                case .songs: AddSongsList(serviceId: serviceId)
                case .bible: AddPassageForm(serviceId: serviceId)
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    Picker("Add", selection: $kind) {
                        Text("Songs").tag(Kind.songs)
                        Text("Bible").tag(Kind.bible)
                    }
                    .pickerStyle(.segmented)
                    .fixedSize()
                }
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
    }
}

private struct AddSongsList: View {
    @Environment(LibraryStore.self) private var store
    let serviceId: String
    @State private var query = ""
    @State private var added = 0

    var body: some View {
        let items = store.service(serviceId)?.items ?? []
        let inService = Set(items.compactMap(\.songId))
        let textsIn = Set(items.filter { $0.kind == "text" }.map(\.title))
        let typed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let readings = store.readings(matching: query)
        List {
            // What's typed can be a slide of its own: first, where it's seen.
            if !typed.isEmpty {
                Section {
                    Button {
                        add { try $0.addText(serviceId: serviceId, title: typed) }
                        query = ""
                    } label: {
                        Label("New text slide \u{201C}\(typed)\u{201D}", systemImage: "plus")
                    }
                }
            }
            Section {
                ForEach(store.songs(matching: query), id: \.id) { song in
                    Button {
                        add { try $0.addSongToService(serviceId: serviceId, songId: song.id) }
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
                }
            }
            if !readings.isEmpty {
                Section("Text slides") {
                    ForEach(readings, id: \.id) { reading in
                        Button {
                            add { try $0.addReading(serviceId: serviceId, readingId: reading.id) }
                        } label: {
                            HStack(spacing: 12) {
                                Image(systemName: "text.alignleft").foregroundStyle(.secondary).accessibilityHidden(true)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(reading.title)
                                    if let line = SongRow.subtitle(reading.firstLine, title: reading.title) {
                                        Text(line).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                                    }
                                }
                                Spacer(minLength: 0)
                                if textsIn.contains(reading.title) {
                                    Image(systemName: "checkmark").foregroundStyle(.tint).accessibilityLabel("In this service")
                                }
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Songs, readings or text")
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .sensoryFeedback(.success, trigger: added)
    }

    private func add<T>(_ work: (Library) throws -> T) {
        if case .success = store.change(work) { added += 1 }
    }
}

/// A passage by its reference, tidied and checked here; the slides computer
/// fills in the verses from its Bibles.
private struct AddPassageForm: View {
    @Environment(LibraryStore.self) private var store
    let serviceId: String
    @State private var typed = ""
    @State private var problem: String?
    @State private var added: String?
    @FocusState private var focused: Bool

    var body: some View {
        Form {
            Section {
                TextField("John 3:16-17", text: $typed)
                    .focused($focused)
                    .textInputAutocapitalization(.words)
                    .autocorrectionDisabled()
                    .submitLabel(.done)
                    .onSubmit(add)
                    .onChange(of: typed) { problem = nil }
            } header: {
                Text("Passage")
            } footer: {
                if let problem {
                    Text(problem).foregroundStyle(.red)
                } else if let added {
                    Label("Added \(added)", systemImage: "checkmark").foregroundStyle(.secondary)
                } else {
                    Text("The slides computer fills in the verses from its Bibles.")
                }
            }
            Section {
                Button("Add passage", action: add)
                    .disabled(typed.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .onAppear { focused = true }
        .sensoryFeedback(.success, trigger: added)
    }

    private func add() {
        let check = checkReference(typed: typed)
        guard let reference = check.reference else { problem = check.problem; return }
        if case .success = store.change({ try $0.addPassage(serviceId: serviceId, typed: typed) }) {
            added = reference
            // Cleared a turn later: a focused field doesn't redraw a reset made while it's committing.
            Task { @MainActor in typed = "" }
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
