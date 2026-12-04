import SwiftUI

/// Church Slides on iPhone and iPad. The library is the core's
/// (crates/mobile), a SQLite file on the device, so everything works offline.
@main
struct ChurchSlidesApp: App {
    @State private var store: LibraryStore
    @State private var nearby: NearbyStore

    init() {
        let store = LibraryStore()
        _store = State(initialValue: store)
        _nearby = State(initialValue: NearbyStore(personName: store.accountState.name))
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(store)
                .environment(nearby)
        }
    }
}

struct RootView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(NearbyStore.self) private var nearby
    @Environment(\.scenePhase) private var phase

    var body: some View {
        if let error = store.openError {
            ContentUnavailableView("Can't open the library", systemImage: "exclamationmark.triangle", description: Text(error))
        } else {
            TabView {
                ServicesView()
                    .tabItem { Label("Services", systemImage: "calendar") }
                SongsView()
                    .tabItem { Label("Songs", systemImage: "music.note") }
                AccountView()
                    .tabItem { Label("Account", systemImage: "person.crop.circle") }
            }
            // An organization's library keeps up with everyone else's devices:
            // on opening, on coming back to the app, and every minute meanwhile.
            .task {
                while !Task.isCancelled {
                    await store.sync()
                    try? await Task.sleep(for: .seconds(60))
                }
            }
            .onChange(of: phase) { _, now in
                if now == .active { Task { await store.sync() } }
                // Devices nearby: looked for only while the app is open (as iOS allows).
                if now == .active { nearby.start() } else if now == .background { nearby.stop() }
            }
            .onAppear { nearby.start() }
        }
    }
}
