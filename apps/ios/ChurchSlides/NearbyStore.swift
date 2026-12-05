import Foundation
import Network
import UIKit

/// Church Slides devices on this network, found with Bonjour
/// (`_churchslides._tcp`, which every slides computer announces) or typed
/// in. iOS lets an app look only while it's open, so this runs while the
/// app is in front.
@MainActor
@Observable
final class NearbyStore {
    let nearby: Nearby
    /// Found, by Bonjour service name; then those typed in.
    private(set) var found: [String: NearbyDevice] = [:]
    private(set) var typed: [NearbyDevice] = []
    private var browser: NWBrowser?
    private var lastResults: Set<NWBrowser.Result> = []
    private var recheck: Task<Void, Never>?
    private var resolving: Set<String> = []
    /// What each found device last announced about its band screens, to notice them turning on or off.
    private var announcedBand: [String: String] = [:]

    /// `personName`: the signed-in person's name, for what other devices see.
    init(personName: String?) {
        let dir = (try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true))
            ?? FileManager.default.temporaryDirectory
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        nearby = Nearby(appData: dir.path, name: Self.deviceName(personName: personName), appVersion: version)
    }

    /// Every device, by name.
    var devices: [NearbyDevice] {
        var seen = Set<String>()
        return (Array(found.values) + typed)
            .filter { seen.insert($0.id).inserted }
            .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    /// The first slides computer with its band screens on.
    var bandScreen: NearbyDevice? { devices.first { $0.band != nil } }

    /// What the other device's operator sees: "iPhone", or "Martin's iPhone" signed in.
    static func deviceName(personName: String? = nil) -> String {
        let model = UIDevice.current.model
        guard let first = personName?.split(separator: " ").first, !first.isEmpty else { return model }
        return "\(first)'s \(model)"
    }

    func start() {
        guard browser == nil else { return }
        // Look at each device again: one may have restarted on another port
        // or address while the app was away (what's listed stays meanwhile).
        announcedBand.removeAll()
        let browser = NWBrowser(for: .bonjourWithTXTRecord(type: "_churchslides._tcp", domain: nil), using: NWParameters())
        browser.browseResultsChangedHandler = { [weak self] results, _ in
            MainActor.assumeIsolated { self?.update(results) }
        }
        browser.start(queue: .main)
        self.browser = browser
        // A computer that restarts keeps its name but may come back on another
        // port, and its band screens may come on: check each one again now and then.
        recheck = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(20))
                guard let self, !Task.isCancelled else { return }
                self.announcedBand.removeAll()
                self.update(self.lastResults)
            }
        }
    }

    func stop() {
        browser?.cancel()
        browser = nil
        recheck?.cancel()
        recheck = nil
        resolving.removeAll()
    }

    /// Look again (pull to refresh): forget what was found and browse afresh.
    func refresh() {
        stop()
        found.removeAll()
        start()
    }

    func add(address: String) async throws -> NearbyDevice {
        let device = try await nearby.addByAddress(address: address)
        typed.removeAll { $0.id == device.id }
        typed.append(device)
        return device
    }

    private func update(_ results: Set<NWBrowser.Result>) {
        lastResults = results
        var names = Set<String>()
        for result in results {
            guard case let .service(name, _, _, _) = result.endpoint else { continue }
            names.insert(name)
            var announced = ""
            if case let .bonjour(txt) = result.metadata { announced = txt["band"] ?? "" }
            // Look (again) when it's new or its band screens turned on or off.
            if resolving.contains(name) || (found[name] != nil && announcedBand[name] == announced) { continue }
            announcedBand[name] = announced
            let band = UInt16(announced)
            resolving.insert(name)
            resolve(result.endpoint) { [weak self] host, port in
                guard let self else { return }
                guard let host else { self.resolving.remove(name); return }
                Task {
                    let device = await self.nearby.look(host: host, port: port, bandPort: band)
                    self.resolving.remove(name)
                    // None: it no longer answers there, so it isn't listed.
                    self.found[name] = device
                }
            }
        }
        for name in found.keys where !names.contains(name) {
            found[name] = nil
            announcedBand[name] = nil
        }
    }

    /// The address and port behind a Bonjour service, IPv4 first (the one
    /// on the church's Wi-Fi).
    private func resolve(_ endpoint: NWEndpoint, then: @escaping @MainActor (String?, UInt16) -> Void) {
        let params = NWParameters.tcp
        if let ip = params.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options { ip.version = .v4 }
        let connection = NWConnection(to: endpoint, using: params)
        connection.stateUpdateHandler = { state in
            switch state {
            case .ready:
                guard case let .hostPort(host, port)? = connection.currentPath?.remoteEndpoint else {
                    connection.cancel()
                    MainActor.assumeIsolated { then(nil, 0) }
                    return
                }
                let address: String
                switch host {
                case let .ipv4(a): address = "\(a)"
                case let .ipv6(a): address = "\(a)"
                case let .name(n, _): address = n
                @unknown default: address = "\(host)"
                }
                // a link-local address carries its interface ("%en0"): not part of the address
                let clean = address.split(separator: "%").first.map(String.init) ?? address
                MainActor.assumeIsolated { then(clean, port.rawValue) }
                connection.cancel()
            case .failed, .waiting:
                connection.cancel()
                MainActor.assumeIsolated { then(nil, 0) }
            default:
                break
            }
        }
        connection.start(queue: .main)
    }
}
