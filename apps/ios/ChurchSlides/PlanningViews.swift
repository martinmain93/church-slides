import SwiftUI

extension View {
    func planningError(_ problem: Binding<String?>) -> some View {
        alert("Couldn’t save the change", isPresented: Binding(
            get: { problem.wrappedValue != nil },
            set: { if !$0 { problem.wrappedValue = nil } }
        )) { Button("OK") {} } message: { Text(problem.wrappedValue ?? "") }
    }
}

/// "+" on Services: a new service for the coming Sunday, or a copy of the
/// last one (named and dated by the core's rules, as on every app).
struct NewServiceMenu: View {
    @Environment(LibraryStore.self) private var store
    @Environment(AppRouter.self) private var router
    @State private var problem: String?

    var body: some View {
        let (today, offset) = store.today
        let last = store.lastServiceName(today: today, offset: offset)
        Group {
            if let last {
                Menu {
                    Button { makeNew() } label: { Label("New service", systemImage: "plus") }
                    Button { copyLast() } label: { Label("Copy \(last)", systemImage: "doc.on.doc") }
                } label: { Label("New service", systemImage: "plus") }
            } else {
                Button { makeNew() } label: { Label("New service", systemImage: "plus") }
            }
        }
        .planningError($problem)
    }

    /// One new service per tap. A second tap while this one is opening, or
    /// while it is still on screen, does nothing.
    private func makeNew() {
        if let error = Self.makeNew(store: store, router: router) { problem = error }
    }

    /// A new service, opened. The error to show, if it couldn't be made; nil
    /// also when one is already on its way (a second tap or key press).
    @discardableResult
    static func makeNew(store: LibraryStore, router: AppRouter) -> String? {
        guard store.permissions.editServices, router.beginCreate() else { return nil }
        let (today, offset) = store.today
        switch store.change({ try $0.newService(today: today, utcOffsetMinutes: offset) }) {
        case let .success(id):
            let made = store.service(id)
            let draft: FreshDraft? = if let made, made.items.isEmpty, let date = made.serviceDate {
                FreshDraft(id: id, name: made.name, date: date, organizationId: store.organizationId)
            } else {
                nil
            }
            router.createOpened(id: id, draft: draft)
            router.servicesPath.append(.service(id))
            return nil
        case let .failure(e):
            router.createFailed()
            return LibraryStore.text(e)
        }
    }

    private func copyLast() {
        guard router.beginCreate() else { return }
        let (today, offset) = store.today
        switch store.change({ try $0.copyLastService(today: today, utcOffsetMinutes: offset) }) {
        case let .success(id?):
            router.createOpened(id: id, draft: nil)
            router.servicesPath.append(.service(id))
        case .success(nil):
            router.createFailed()
            problem = "There’s no service to copy."
        case let .failure(e):
            router.createFailed()
            problem = LibraryStore.text(e)
        }
    }
}

/// A service: its songs, passages and text slides in order, each song in the
/// band's key. Someone who plans services adds to it, drags into order,
/// swipes one away and sets a song's key; renames the service or changes its
/// day.
struct ServiceView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(LibraryStore.self) private var store
    @Environment(AppRouter.self) private var router
    let id: String
    @State private var sending = false
    @State private var adding = false
    @State private var renaming = false
    @State private var deleting = false
    @State private var newName = ""
    @State private var error: String?
    @State private var choosingDay = false
    @State private var newDay = Date()
    @State private var undo: ItemUndo?
    @State private var editing: ServiceItem?

    var body: some View {
        let service = store.service(id)
        let canEdit = store.permissions.editServices
        List {
            if let service {
                Section {
                    if canEdit {
                        if service.serviceDate != nil {
                            DatePicker("Day", selection: dayBinding(service), displayedComponents: .date)
                        } else {
                            Button { newDay = Date(); choosingDay = true } label: {
                                LabeledContent("Day", value: "Not dated yet")
                            }
                        }
                    } else {
                        LabeledContent("Day", value: service.serviceDate.map(LibraryStore.shortDate) ?? "Not dated yet")
                    }
                }
            }
            Section {
                ForEach(Array((service?.items ?? []).enumerated()), id: \.element.id) { index, item in
                    row(index: index, item: item, canEdit: canEdit)
                        // Takes it out of this service; the song stays in the library.
                        .swipeActions(edge: .trailing) {
                            if canEdit {
                                Button("Remove", role: .destructive) { remove(IndexSet(integer: index), service) }
                            }
                        }
                }
                .onMove(perform: canEdit ? { move($0, $1, service) } : nil)
                .onDelete(perform: canEdit ? { remove($0, service) } : nil)
                if canEdit, service != nil {
                    Button { adding = true } label: { Label("Add", systemImage: "plus") }
                } else if service?.items.isEmpty == true {
                    Text("Nothing in this service yet").foregroundStyle(.secondary)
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
                            Button(role: .destructive) { deleting = true } label: { Label("Delete service…", systemImage: "trash") }
                        }
                    } label: {
                        Label("More", systemImage: "ellipsis")
                    }
                }
            }
        }
        .sheet(isPresented: $sending) { SendServiceView(serviceId: id) }
        .sheet(isPresented: $adding) {
            AddToServiceView(serviceId: id, undo: undo, restore: restore) { songId in
                // In twice: the later one goes.
                let now = store.service(id)
                if let index = now?.items.lastIndex(where: { $0.songId == songId }) { remove(IndexSet(integer: index), now) }
            }
        }
        .sheet(item: $editing) { item in
            ServiceItemEditor(serviceId: id, item: item)
        }
        .onChange(of: canEdit && service != nil) { _, allowed in
            if !allowed { adding = false; choosingDay = false; renaming = false }
        }
        .onChange(of: service?.id) { _, current in
            if current == nil { undo = nil }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if canEdit { UndoBar(undo: undo, restore: restore) }
        }
        .task(id: undo?.token) {
            guard let token = undo?.token else { return }
            try? await Task.sleep(for: .seconds(10))
            if !Task.isCancelled, undo?.token == token { undo = nil }
        }
        .sheet(isPresented: $choosingDay) {
            NavigationStack {
                DatePicker("Day", selection: $newDay, displayedComponents: .date)
                    .datePickerStyle(.graphical).padding()
                    .navigationTitle("Service day").navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { choosingDay = false } }
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Set day") {
                                report(store.change { try $0.setServiceDate(id: id, date: LibraryStore.isoDay(newDay)) })
                                choosingDay = false
                            }
                        }
                    }
            }.presentationDetents([.medium, .large])
        }
        .confirmationDialog("Delete \"\(service?.name ?? "")\"?", isPresented: $deleting, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                switch store.change({ try $0.deleteService(id: id) }) {
                case .success: dismiss()
                case let .failure(e): error = LibraryStore.text(e)
                }
            }
        } message: {
            Text(store.organizationId == nil ? "Its songs stay in the library." : "It goes from every device. Its songs stay in the library.")
        }
        .alert("Rename the service", isPresented: $renaming) {
            TextField("Name", text: $newName)
            Button("Rename") { report(store.change { try $0.renameService(id: id, name: newName) }) }
            Button("Cancel", role: .cancel) {}
        }
        .overlay {
            if service == nil {
                ContentUnavailableView("This service was deleted", systemImage: "calendar")
            }
        }
    }

    /// A song opens on a tap; held, it moves (so holding isn't a menu). Its
    /// key is a menu on the badge at the end.
    @ViewBuilder
    private func row(index: Int, item: ServiceItem, canEdit: Bool) -> some View {
        if let songId = item.songId, canEdit {
            HStack(spacing: 8) {
                Button { router.servicesPath.append(.song(id: songId, serviceId: id, itemId: item.id)) } label: {
                    ItemRow(index: index, item: item, showsKey: false).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                KeyMenuButton(songId: songId, written: item.writtenKey, key: item.key) { setKey(item, $0) }
            }
        } else if let songId = item.songId {
            NavigationLink(value: ServiceRoute.song(id: songId, serviceId: id, itemId: item.id)) { ItemRow(index: index, item: item) }
        } else if canEdit {
            Button { editing = item } label: { ItemRow(index: index, item: item).contentShape(Rectangle()) }
                .buttonStyle(.plain)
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
        let ids = offsets.sorted().filter { items.indices.contains($0) }.map { items[$0].id }
        guard !ids.isEmpty else { return }
        switch store.change({ try $0.takeServiceItems(serviceId: id, itemIds: ids) }) {
        case let .success(taken):
            guard !taken.isEmpty else { return }
            if var pending = undo {
                pending.items.append(contentsOf: taken)
                pending.token += 1
                undo = pending
            } else {
                undo = ItemUndo(before: items.map(\.id), items: taken, title: items.first { $0.id == ids[0] }?.title ?? "", token: 0)
            }
            error = nil
        case let .failure(e):
            error = LibraryStore.text(e)
        }
    }

    private func restore() {
        guard let pending = undo else { return }
        switch store.change({ try $0.restoreServiceItems(serviceId: id, items: pending.items, before: pending.before) }) {
        case .success: undo = nil; error = nil
        case let .failure(e): error = LibraryStore.text(e)
        }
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

/// What a swipe removed, for a few seconds. `before` is the id order at the
/// first swipe, so a second swipe still puts each item back where it was.
private struct ItemUndo {
    var before: [String]
    var items: [HeldServiceItem]
    /// The first one's name.
    var title: String
    var token: Int
}

/// What was removed, with Undo, along the bottom of the service and its Add list.
private struct UndoBar: View {
    let undo: ItemUndo?
    let restore: () -> Void

    var body: some View {
        if let undo, !undo.items.isEmpty {
            HStack {
                Text(undo.items.count == 1 ? "Removed \(undo.title.isEmpty ? "it" : undo.title)" : "Removed \(undo.items.count)")
                Spacer()
                Button("Undo", action: restore)
            }
            .padding(.horizontal)
            .padding(.vertical, 10)
            .background(.bar)
        }
    }
}

/// Adding to a service, as on the web: songs and saved readings by search
/// (or a new text slide from what's typed), or a Bible passage by its
/// reference. Each add goes at the end; a tick shows songs already in, which
/// can be added again or taken out.
private struct AddToServiceView: View {
    enum Kind: Hashable { case songs, bible }
    @Environment(\.dismiss) private var dismiss
    let serviceId: String
    let undo: ItemUndo?
    let restore: () -> Void
    let removeSong: (String) -> Void
    @State private var kind: Kind = .songs
    @State private var passage = ""

    var body: some View {
        NavigationStack {
            Group {
                switch kind {
                case .songs: AddSongsList(serviceId: serviceId, removeSong: removeSong)
                case .bible: AddPassageForm(serviceId: serviceId, typed: $passage)
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { UndoBar(undo: undo, restore: restore) }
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
                if kind == .songs {
                    ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                }
            }
        }
    }
}

private struct AddSongsList: View {
    @Environment(LibraryStore.self) private var store
    let serviceId: String
    let removeSong: (String) -> Void
    @State private var query = ""
    @State private var added = 0
    @State private var problem: String?
    @State private var repeatItem: RepeatItem?
    @State private var creating: SongEditorRequest?
    /// What would follow the service's last song well.
    @State private var fits: [SongFit] = []
    @State private var lastAdd: (id: String, at: ContinuousClock.Instant)?

    private enum RepeatItem: Identifiable {
        case song(SongSummary), reading(Reading), text(String)
        var id: String {
            switch self {
            case let .song(s): s.id
            case let .reading(r): r.id
            case let .text(t): "text:\(t)"
            }
        }
        var title: String {
            switch self {
            case let .song(s): s.title
            case let .reading(r): r.title
            case let .text(t): t
            }
        }
    }

    var body: some View {
        let items = store.service(serviceId)?.items ?? []
        let inService = Set(items.compactMap(\.songId))
        let typed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let readings = store.readings(matching: query, in: serviceId)
        // Songs whose titles hold what's typed come first, then the ways to
        // make something new, then the looser matches (words, meaning), so a
        // new song or slide is never buried under a long list.
        let found = store.songs(matching: query)
        let needle = typed.lowercased()
        let byTitle = needle.isEmpty ? found : found.filter { $0.title.lowercased().contains(needle) }
        let looser = needle.isEmpty ? [] : found.filter { !$0.title.lowercased().contains(needle) }
        List {
            if typed.isEmpty, !fits.isEmpty {
                Section("Fits next") {
                    ForEach(fits, id: \.song.id) { fit in fitButton(fit, inService: inService) }
                }
            }
            Section {
                ForEach(byTitle, id: \.id) { song in songButton(song, inService: inService) }
            } header: {
                if typed.isEmpty, !fits.isEmpty { Text("All songs") }
            }
            readingsSection(readings)
            newSection(typed: typed, items: items)
            if !looser.isEmpty {
                Section("Also matching") {
                    ForEach(looser, id: \.id) { song in songButton(song, inService: inService) }
                }
            }
        }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Songs, readings or text")
        .textInputAutocapitalization(.sentences)
        .autocorrectionDisabled()
        .sensoryFeedback(.success, trigger: added)
        // A song just added on another device.
        .task { await store.sync() }
        .task(id: store.revision) {
            let found = await store.fits(afterService: serviceId)
            if !Task.isCancelled { fits = found }
        }
        .planningError($problem)
        .sheet(item: $creating) { request in
            SongEditorView(original: request.original, start: request.start, organization: request.organization) { id in
                if add({ try $0.addSongToService(serviceId: serviceId, songId: id) }) { query = "" }
            }
        }
        .confirmationDialog("“\(repeatItem?.title ?? "")” is already in this service", isPresented: Binding(
            get: { repeatItem != nil }, set: { if !$0 { repeatItem = nil } }
        ), titleVisibility: .visible, presenting: repeatItem) { item in
            Button("Add again") { insert(item) }
            // In more than once, which one goes is chosen in the service.
            if case let .song(song) = item, store.service(serviceId)?.items.filter({ $0.songId == song.id }).count == 1 {
                Button("Remove from service", role: .destructive) { removeSong(song.id) }
            }
            Button("Cancel", role: .cancel) {}
        }
    }

    /// Adding a song changes "Fits next", which moves the list: the second
    /// tap of a double tap can land on another song.
    private func slipped(onto id: String) -> Bool {
        guard let last = lastAdd, last.id != id else { return false }
        return last.at.duration(to: .now) < .milliseconds(500)
    }

    /// Added in the key it's suggested in, not the song's usual one.
    private func fitButton(_ fit: SongFit, inService: Set<String>) -> some View {
        Button {
            guard !slipped(onto: fit.song.id), !inService.contains(fit.song.id) else { return }
            lastAdd = (fit.song.id, .now)
            add {
                let item = try $0.addSongToService(serviceId: serviceId, songId: fit.song.id)
                // A key a service can't hold (an old import's): it's in all the same.
                if let key = fit.song.key { try? $0.setServiceKey(serviceId: serviceId, itemId: item, key: key) }
            }
        } label: {
            SongRow(song: fit.song, reason: fit.reason).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func songButton(_ song: SongSummary, inService: Set<String>) -> some View {
                    Button {
                        if slipped(onto: song.id) { return }
                        if inService.contains(song.id) { repeatItem = .song(song) }
                        else {
                            lastAdd = (song.id, .now)
                            insert(.song(song))
                        }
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

    @ViewBuilder
    private func readingsSection(_ readings: [Reading]) -> some View {
            if !readings.isEmpty {
                Section("Text slides") {
                    ForEach(readings, id: \.id) { reading in
                        Button {
                            if reading.inService { repeatItem = .reading(reading) }
                            else { insert(.reading(reading)) }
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
                                if reading.inService {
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

    /// What's typed can be a new song or a slide of its own, after the songs
    /// and text slides it might have meant.
    @ViewBuilder
    private func newSection(typed: String, items: [ServiceItem]) -> some View {
            if !typed.isEmpty {
                let already = items.contains {
                    $0.kind == "text" && $0.title.localizedCaseInsensitiveCompare(typed) == .orderedSame
                }
                Section {
                    // A song not in the library yet: written now, then added here.
                    if store.permissions.editSongs {
                        Button {
                            var start = EditableSong.newSong
                            start.title = typed
                            creating = SongEditorRequest(original: .newSong, start: start, organization: store.organizationId)
                        } label: {
                            Label("New song \u{201C}\(typed)\u{201D}", systemImage: "music.note")
                        }
                    }
                    Button {
                        if already { repeatItem = .text(typed) }
                        else if add({ try $0.addText(serviceId: serviceId, title: typed) }) { query = "" }
                    } label: {
                        HStack {
                            Label("New text slide \u{201C}\(typed)\u{201D}", systemImage: "plus")
                            if already {
                                Spacer(minLength: 8)
                                Image(systemName: "checkmark").foregroundStyle(.tint).accessibilityLabel("In this service")
                            }
                        }
                    }
                }
            }
    }

    private func insert(_ item: RepeatItem) {
        switch item {
        case let .song(song): add { try $0.addSongToService(serviceId: serviceId, songId: song.id) }
        case let .reading(reading): add { try $0.addReading(serviceId: serviceId, readingId: reading.id) }
        case let .text(title): if add({ try $0.addText(serviceId: serviceId, title: title) }) { query = "" }
        }
    }

    @discardableResult
    private func add<T>(_ work: (Library) throws -> T) -> Bool {
        switch store.change(work) {
        case .success: added += 1; return true
        case let .failure(e): problem = LibraryStore.text(e); return false
        }
    }
}

/// A passage by its reference, tidied and checked here; the slides computer
/// fills in the verses from its Bibles.
private struct AddPassageForm: View {
    @Environment(LibraryStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let serviceId: String
    @Binding var typed: String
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
                    .onSubmit { add() }
                    .onChange(of: typed) { problem = nil; if !typed.isEmpty { added = nil } }
                if !typed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Button("Add passage") { add() }
                }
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
        }
        .toolbar {
            // Where Done is on the Songs tab. A passage still typed is added,
            // not dropped; one that can't be read stays to be fixed.
            ToolbarItem(placement: .confirmationAction) {
                Button("Done") {
                    if typed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || add() { dismiss() }
                }
            }
        }
        .onAppear { focused = true }
        .sensoryFeedback(.success, trigger: added)
    }

    @discardableResult
    private func add() -> Bool {
        let check = checkReference(typed: typed)
        guard let reference = check.reference else { problem = check.problem; return false }
        switch store.change({ try $0.addPassage(serviceId: serviceId, typed: typed) }) {
        case .success:
            problem = nil
            added = reference
            typed = ""
            focused = false
            return true
        case let .failure(e):
            problem = LibraryStore.text(e)
            return false
        }
    }
}

extension ServiceItem: Identifiable {}

/// A passage or a text slide, opened again to correct it.
private struct ServiceItemEditor: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(LibraryStore.self) private var store
    let serviceId: String
    let item: ServiceItem
    @State private var title: String
    @State private var words = ""
    @State private var loaded = false
    @State private var problem: String?
    @FocusState private var focused: Bool

    init(serviceId: String, item: ServiceItem) {
        self.serviceId = serviceId
        self.item = item
        _title = State(initialValue: item.title)
    }

    var body: some View {
        NavigationStack {
            Form {
                if item.kind == "scripture" {
                    Section {
                        TextField("John 3:16-17", text: $title)
                            .focused($focused)
                            .textInputAutocapitalization(.words)
                            .autocorrectionDisabled()
                            .submitLabel(.done)
                            .onSubmit(save)
                    } header: { Text("Passage") } footer: {
                        if let problem { Text(problem).foregroundStyle(.red) }
                        else { Text("The slides computer fills in the verses from its Bibles.") }
                    }
                } else {
                    Section { TextField("Name", text: $title).textInputAutocapitalization(.sentences) }
                    Section {
                        TextField("Words", text: $words, axis: .vertical).lineLimit(3...)
                    } footer: {
                        if let problem { Text(problem).foregroundStyle(.red) }
                        else { Text("A blank line starts a new slide. With no words, the name is the slide.") }
                    }
                }
            }
            .navigationTitle(item.kind == "scripture" ? "Passage" : "Text slide")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save", action: save) }
            }
            .onAppear {
                focused = item.kind == "scripture"
                guard !loaded else { return }
                loaded = true
                if item.kind == "text", let library = store.library, let stored = try? library.textWords(serviceId: serviceId, itemId: item.id) {
                    words = stored
                }
            }
        }
    }

    private func save() {
        let result: Result<(), Error> = if item.kind == "scripture" {
            store.change { try $0.updatePassage(serviceId: serviceId, itemId: item.id, typed: title) }
        } else {
            store.change { try $0.updateTextItem(serviceId: serviceId, itemId: item.id, title: title, words: words) }
        }
        switch result {
        case .success: dismiss()
        case let .failure(e): problem = LibraryStore.text(e)
        }
    }
}

/// The service's key belongs to the item, even if nobody's charted the song.
/// The badge opens the key picker on its own sheet, so a tap can't land on
/// the row behind a menu.
struct KeyMenuButton: View {
    var songId: String? = nil
    let written: String?
    let key: String?
    var large = false
    let pick: (String?) -> Void
    /// The badge as it was when tapped: with Listen on, the screen under the
    /// sheet can move to the next song, and the key is still for this one.
    @State private var asked: Asked?

    private struct Asked: Identifiable {
        let id = UUID()
        let songId: String?
        let written: String?
        let key: String?
        let pick: (String?) -> Void
    }

    var body: some View {
        Button { asked = Asked(songId: songId, written: written, key: key, pick: pick) } label: {
            Group {
                if let shown = key ?? written { KeyBadge(key: shown, large: large) }
                else { Text("Key").font(.caption).foregroundStyle(.secondary) }
            }
            .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityLabel("Key \(key ?? written ?? "not set"). Change it")
        .sheet(item: $asked) { asked in
            NavigationStack {
                KeyPickerView(songId: asked.songId, title: "Key for this service", chosen: asked.key ?? asked.written, written: asked.written) { picked in
                    asked.pick(picked)
                    self.asked = nil
                }
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { self.asked = nil } } }
            }
            .presentationDetents([.medium, .large])
        }
    }
}

/// The one key picker (docs/done/SONG_KEYS.md): the song's usual key, the
/// keys it's been played in, then all twelve, with its keys that work marked.
/// `pick` gets nil for the chart's own key.
struct KeyPickerView: View {
    @Environment(LibraryStore.self) private var store
    let songId: String?
    let title: String
    let chosen: String?
    let written: String?
    let pick: (String?) -> Void
    @State private var info: SongKeyInfo?

    var body: some View {
        let usual = info?.usualKey ?? written
        let range = info?.keyRange
        List {
            if let usual {
                Section { row(usual, label: "Usual · \(usual)") }
            }
            if let played = info?.played, played.count > 1 {
                Section("Played") {
                    ForEach(played, id: \.key) { p in row(p.key, label: "\(p.key)", detail: p.count == 1 ? "once" : "\(p.count) times") }
                }
            }
            Section {
                ForEach(serviceKeyChoices(writtenKey: chosen ?? usual), id: \.self) { key in
                    let works = range.map { keyInRange(range: $0, key: key) }
                    row(key, label: key, detail: works == true ? "Works" : nil, dimmed: works == false)
                }
            } header: {
                Text(range.map { "Keys · \($0.replacingOccurrences(of: "-", with: "–")) work" } ?? "Keys")
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: songId) {
            guard let songId else { return }
            info = try? store.library?.songKeys(songId: songId)
        }
    }

    private func row(_ key: String, label: String, detail: String? = nil, dimmed: Bool = false) -> some View {
        Button {
            pick(key == written ? nil : key)
        } label: {
            HStack {
                Text(label).foregroundStyle(KeyBadge.color(key))
                if let detail { Text(detail).font(.footnote).foregroundStyle(.secondary) }
                Spacer()
                if key == chosen { Image(systemName: "checkmark") }
            }
            .opacity(dimmed ? 0.45 : 1)
        }
        .accessibilityValue(dimmed ? "Outside the keys that work" : "")
    }
}

/// A song's keys that work, low to high: two pickers, saved as they change.
struct KeyRangeView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let songId: String
    let modeKey: String?
    @State private var low = ""
    @State private var high = ""
    @State private var problem: String?

    var body: some View {
        let keys = serviceKeyChoices(writtenKey: modeKey)
        Form {
            Section {
                Picker("Lowest", selection: $low) {
                    Text("Not set").tag("")
                    ForEach(keys, id: \.self) { Text($0).tag($0) }
                }
                Picker("Highest", selection: $high) {
                    Text("Same").tag("")
                    ForEach(keys, id: \.self) { Text($0).tag($0) }
                }
            } footer: {
                Text("The keys this song works in for the people who lead it. Other keys stay pickable.")
            }
            if !low.isEmpty {
                Section { Button("Remove", role: .destructive) { low = ""; high = "" } }
            }
        }
        .navigationTitle("Keys that work")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            guard let range = (try? store.library?.songKeys(songId: songId))??.keyRange else { return }
            let parts = range.split(separator: "-").map(String.init)
            low = parts.first ?? ""
            high = parts.count > 1 ? parts[1] : ""
        }
        .onChange(of: low) { save() }
        .onChange(of: high) { save() }
        .planningError($problem)
    }

    private func save() {
        let range = low.isEmpty ? nil : storedKeyRange(low: low, high: high.isEmpty ? low : high)
        let current = (try? store.library?.songKeys(songId: songId))??.keyRange
        guard range != current else { return }
        if case let .failure(e) = store.change({ try $0.setKeyRange(songId: songId, range: range) }, songEdit: true) {
            problem = LibraryStore.text(e)
        }
    }
}
