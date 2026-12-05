import SwiftUI

/// Church Slides computers on this network: follow one's band screen, get a
/// service (or its whole library) from it, or send this library to it. The
/// other computer's operator agrees to each, as between two computers.
struct NearbyView: View {
    @Environment(NearbyStore.self) private var nearby
    @Environment(\.dismiss) private var dismiss
    @State private var address = ""
    @State private var adding = false
    @State private var addError: String?

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(nearby.devices, id: \.id) { device in
                        NavigationLink(value: device.id) {
                            Label {
                              VStack(alignment: .leading, spacing: 2) {
                                Text(device.name)
                                // Two with one name: their addresses tell them apart.
                                if let place = place(of: device) {
                                    Text(place).font(.caption).foregroundStyle(.secondary)
                                }
                                if device.band != nil {
                                    Text(device.live == true ? "Service live" : device.live == false ? "Band screen ready" : "Band screen on")
                                        .font(.caption).foregroundStyle(device.live == false ? Color.secondary : Color.green)
                                }
                              }
                            } icon: {
                                Image(systemName: "laptopcomputer").foregroundStyle(.secondary)
                            }
                        }
                    }
                    if nearby.devices.isEmpty {
                        HStack(spacing: 10) {
                            ProgressView()
                            Text("Looking on this Wi-Fi…").foregroundStyle(.secondary)
                        }
                    }
                } header: {
                    Text("On this network")
                }
                Section {
                    DisclosureGroup {
                        HStack {
                            TextField("Its address, like 192.168.1.20", text: $address)
                                .keyboardType(.numbersAndPunctuation)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .onSubmit { Task { await add() } }
                            if adding { ProgressView() } else {
                                Button("Add") { Task { await add() } }.disabled(address.trimmingCharacters(in: .whitespaces).isEmpty)
                            }
                        }
                        if let addError { Text(addError).font(.footnote).foregroundStyle(.red) }
                        Text("The slides computer shows its address under Nearby.").font(.footnote).foregroundStyle(.secondary)
                    } label: {
                        Text("Not showing up?")
                    }
                    .tint(.secondary)
                }
            }
            .refreshable { nearby.refresh() }
            .navigationTitle("Nearby")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
            .navigationDestination(for: String.self) { id in
                if let device = nearby.devices.first(where: { $0.id == id }) {
                    DeviceView(device: device)
                } else {
                    ContentUnavailableView("It's not on the network any more", systemImage: "wifi.slash")
                }
            }
        }
    }

    /// Only when two share a name: "at 192.168.1.20" tells them apart (the
    /// port too, when they're on one computer).
    private func place(of device: NearbyDevice) -> String? {
        let twins = nearby.devices.filter { $0.name == device.name }
        guard twins.count > 1 else { return nil }
        let address = device.baseUrl.replacingOccurrences(of: "http://", with: "")
        let host = address.split(separator: ":").dropLast().joined(separator: ":")
        let sameHost = twins.filter { $0.baseUrl.contains("//\(host):") }.count > 1
        return "at " + (sameHost ? address : host)
    }

    private func add() async {
        adding = true
        addError = nil
        defer { adding = false }
        do {
            _ = try await nearby.add(address: address)
            address = ""
        } catch {
            addError = LibraryStore.text(error)
        }
    }
}

/// One computer: its band screen, its services, and sending to it.
private struct DeviceView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(NearbyStore.self) private var nearby
    let device: NearbyDevice
    @State private var following: LiveConnection?
    @State private var access: Ask = .no
    @State private var services: [RemoteService] = []
    @State private var error: String?
    @State private var sending: Ask = .no

    var body: some View {
        List {
            if let band = device.band {
                Section {
                    Button { following = LiveConnection(source: .bandScreen(band)) } label: {
                        Label("Follow the band screen", systemImage: "dot.radiowaves.left.and.right")
                    }
                }
            }
            Section {
                switch access {
                case .no, .refused:
                    Button("Ask to copy its services") { Task { await askForAccess() } }
                    if access == .refused { Text("Not allowed this time.").font(.footnote).foregroundStyle(.secondary) }
                case .waiting:
                    HStack(spacing: 10) {
                        ProgressView()
                        Text("Allow it on \(device.name).").foregroundStyle(.secondary)
                    }
                case .done:
                    NavigationLink("Their whole library") { IncomingView(device: device, serviceId: nil) }
                    ForEach(services, id: \.id) { service in
                        NavigationLink {
                            IncomingView(device: device, serviceId: service.id)
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(service.name.isEmpty ? "Untitled service" : service.name)
                                Text([service.serviceDate.map(LibraryStore.shortDate), service.itemCount == 1 ? "1 item" : "\(service.itemCount) items"].compactMap { $0 }.joined(separator: " · "))
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            } header: {
                Text("Copy from this computer")
            }
            Section {
                switch sending {
                case .no, .refused:
                    Button("Send my whole library") { Task { await sendLibrary() } }
                    if sending == .refused { Text("Not accepted this time.").font(.footnote).foregroundStyle(.secondary) }
                case .waiting:
                    HStack(spacing: 10) {
                        ProgressView()
                        Text("Waiting for \(device.name) to accept.").foregroundStyle(.secondary)
                    }
                case .done:
                    Label("Sent", systemImage: "checkmark.circle").foregroundStyle(.green)
                }
            } header: {
                Text("Send to this computer")
            } footer: {
                Text(copyrightNote)
            }
            if let error {
                Section { Text(error).foregroundStyle(.red) }
            }
        }
        .navigationTitle(device.name)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            if nearby.nearby.hasAccess(baseUrl: device.baseUrl) { await loadServices() }
        }
        .fullScreenCover(item: $following) { FollowView(connection: $0) }
    }

    private func askForAccess() async {
        error = nil
        do {
            let request = try await nearby.nearby.requestAccess(baseUrl: device.baseUrl)
            access = .waiting
            let answer = try await waitForAnswer { try await nearby.nearby.accessStatus(baseUrl: device.baseUrl, requestId: request) }
            if answer == "accepted" { await loadServices() } else { access = .refused }
        } catch {
            access = .no
            self.error = LibraryStore.text(error)
        }
    }

    private func loadServices() async {
        do {
            services = try await nearby.nearby.services(baseUrl: device.baseUrl)
            access = .done
        } catch {
            access = .no
            self.error = LibraryStore.text(error)
        }
    }

    private func sendLibrary() async {
        guard let library = store.library else { return }
        error = nil
        do {
            let offer = try await nearby.nearby.sendLibrary(library: library, baseUrl: device.baseUrl)
            sending = .waiting
            let answer = try await waitForAnswer { try await nearby.nearby.offerStatus(baseUrl: device.baseUrl, offerId: offer) }
            sending = answer == "accepted" ? .done : .refused
        } catch {
            sending = .no
            self.error = LibraryStore.text(error)
        }
    }
}

/// Asking the other computer's operator, and their answer.
enum Ask { case no, waiting, refused, done }

/// One line for anyone copying songs between devices (as on the slides computer).
let copyrightNote = "Song words are covered by your church's CCLI licence. Only copy them to your church's own devices."

/// Ask every two seconds until the other computer's operator answers
/// ("accepted", "declined" or "expired"; they have 15 minutes).
func waitForAnswer(_ ask: () async throws -> String) async throws -> String {
    while true {
        let answer = try await ask()
        if answer != "pending" { return answer }
        try await Task.sleep(for: .seconds(2))
    }
}

/// A service (or the whole library) from another computer, looked over
/// before it's added: new songs are added, songs already here are used as
/// they are, and where this library's words differ the person picks.
private struct IncomingView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(NearbyStore.self) private var nearby
    @Environment(\.dismiss) private var dismiss
    let device: NearbyDevice
    /// None for the whole library.
    let serviceId: String?
    @State private var incoming: Incoming?
    @State private var plan: IncomingPlan?
    @State private var choices: [String: String] = [:]
    @State private var error: String?
    @State private var added: Added?
    @State private var adding = false

    var body: some View {
        List {
            if let plan {
                let differing = plan.songs.filter { $0.kind == "differs" }
                Section {
                    Text(summary(plan)).foregroundStyle(.secondary)
                } header: {
                    Text(plan.isLibrary ? "From \(device.name)" : plan.name)
                }
                // A service is short: every song. A whole library: only the songs to choose for.
                let shown = plan.isLibrary ? differing : plan.songs
                if !shown.isEmpty {
                    Section {
                        if differing.count > 3 {
                            Menu("Choose for all \(differing.count)") {
                                ForEach(Self.answers.dropFirst(), id: \.tag) { answer in
                                    Button(answer.label) { for song in differing { choices[song.refId] = answer.tag } }
                                }
                            }
                        }
                        ForEach(shown, id: \.refId) { song in
                            HStack {
                                Text(song.title)
                                Spacer()
                                switch song.kind {
                                case "new": Text("New").font(.caption).foregroundStyle(.green)
                                case "same": Text("Already here").font(.caption).foregroundStyle(.secondary)
                                default:
                                    Picker("", selection: Binding(get: { choices[song.refId] ?? "" }, set: { choices[song.refId] = $0 })) {
                                        ForEach(Self.answers, id: \.tag) { Text($0.label).tag($0.tag) }
                                    }
                                    .labelsHidden()
                                    .pickerStyle(.menu)
                                }
                            }
                        }
                    } footer: {
                        if !differing.isEmpty {
                            Text("Your library has these with different words. Choose which to keep.")
                        }
                    }
                }
            } else if error == nil {
                HStack(spacing: 10) { ProgressView(); Text("Getting it…").foregroundStyle(.secondary) }
            }
            if let error {
                Section { Text(error).foregroundStyle(.red) }
            }
        }
        // Always in reach, however long the list.
        .safeAreaInset(edge: .bottom) {
            if let plan {
                Group {
                    if let added {
                        Label(addedText(added), systemImage: "checkmark.circle").foregroundStyle(.green)
                            .frame(maxWidth: .infinity)
                    } else {
                        Button { Task { await add() } } label: {
                            Text(plan.isLibrary ? "Add the songs to \(store.libraryName)" : "Add to \(store.libraryName)").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.large)
                        .disabled(adding || plan.songs.contains { $0.kind == "differs" && (choices[$0.refId] ?? "").isEmpty })
                    }
                }
                .padding()
                .background(.bar)
            }
        }
        .navigationTitle(serviceId == nil ? "Their library" : "Their service")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private static let answers: [(tag: String, label: String)] = [("", "Choose"), ("mine", "Keep mine"), ("theirs", "Use theirs"), ("both", "Keep both")]

    /// "12 new · 40 already here · 3 to choose".
    private func summary(_ plan: IncomingPlan) -> String {
        let count = { (kind: String) in plan.songs.filter { $0.kind == kind }.count }
        var parts: [String] = []
        if !plan.isLibrary { parts.append(plan.itemCount == 1 ? "1 item" : "\(plan.itemCount) items") }
        let new = count("new"), same = count("same"), differs = count("differs")
        if new > 0 { parts.append(new == 1 ? "1 new song" : "\(new) new songs") }
        if same > 0 { parts.append("\(same) already here") }
        if differs > 0 { parts.append("\(differs) to choose") }
        return parts.isEmpty ? "No songs" : parts.joined(separator: " · ")
    }

    private func load() async {
        guard let library = store.library else { return }
        do {
            let got = serviceId.map { id in { try await nearby.nearby.getService(baseUrl: device.baseUrl, serviceId: id, fromName: device.name) } }
                ?? { try await nearby.nearby.getLibrary(baseUrl: device.baseUrl, fromName: device.name) }
            let incoming = try await got()
            self.incoming = incoming
            plan = try incoming.plan(library: library)
        } catch {
            self.error = LibraryStore.text(error)
        }
    }

    private func add() async {
        guard let library = store.library, let incoming, !adding else { return }
        adding = true
        defer { adding = false }
        let choices = choices
        do {
            // A whole library can be hundreds of songs: not on the main thread.
            added = try await Task.detached { try incoming.add(library: library, choices: choices) }.value
            store.libraryChanged()
        } catch {
            self.error = LibraryStore.text(error)
        }
    }

    private func addedText(_ a: Added) -> String {
        let songs = a.songsAdded == 1 ? "1 new song" : "\(a.songsAdded) new songs"
        if let name = a.serviceName { return "Added \(name), with \(songs)." }
        return "Added \(songs)."
    }
}

/// Sending one service to a computer nearby, from the service's screen.
struct SendServiceView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(NearbyStore.self) private var nearby
    @Environment(\.dismiss) private var dismiss
    let serviceId: String
    @State private var sentTo: NearbyDevice?
    @State private var state: Ask = .no
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                if let sentTo, state != .no {
                    Section {
                        switch state {
                        case .waiting:
                            HStack(spacing: 10) { ProgressView(); Text("Waiting for \(sentTo.name) to accept.").foregroundStyle(.secondary) }
                        case .done:
                            Label("Sent to \(sentTo.name)", systemImage: "checkmark.circle").foregroundStyle(.green)
                        default:
                            Text("\(sentTo.name) didn't accept it this time.").foregroundStyle(.secondary)
                        }
                    }
                }
                Section {
                    ForEach(nearby.devices, id: \.id) { device in
                        Button(device.name) { Task { await send(to: device) } }.disabled(state == .waiting)
                    }
                    if nearby.devices.isEmpty {
                        HStack(spacing: 10) { ProgressView(); Text("Looking on this Wi-Fi…").foregroundStyle(.secondary) }
                    }
                } header: {
                    Text("Send to")
                } footer: {
                    Text(copyrightNote)
                }
                if let error { Section { Text(error).foregroundStyle(.red) } }
            }
            .navigationTitle("Send this service")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
        }
    }

    private func send(to device: NearbyDevice) async {
        guard let library = store.library else { return }
        error = nil
        sentTo = device
        do {
            let offer = try await nearby.nearby.sendService(library: library, baseUrl: device.baseUrl, serviceId: serviceId)
            state = .waiting
            let answer = try await waitForAnswer { try await nearby.nearby.offerStatus(baseUrl: device.baseUrl, offerId: offer) }
            state = answer == "accepted" ? .done : .refused
        } catch {
            state = .no
            self.error = LibraryStore.text(error)
        }
    }
}
