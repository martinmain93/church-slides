import CoreSpotlight
import SwiftUI

/// Church Slides on iPhone and iPad. The library is the core's
/// (crates/mobile), a SQLite file on the device, so everything works offline.
@main
struct ChurchSlidesApp: App {
    @State private var store: LibraryStore
    @State private var nearby: NearbyStore
    @State private var router = AppRouter.shared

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
                .environment(router)
        }
    }
}

struct RootView: View {
    @Environment(LibraryStore.self) private var store
    @Environment(NearbyStore.self) private var nearby
    @Environment(AppRouter.self) private var router
    @Environment(\.scenePhase) private var phase
    @State private var following: LiveConnection?

    var body: some View {
        @Bindable var router = router
        if let error = store.openError {
            ContentUnavailableView("Can't open the library", systemImage: "exclamationmark.triangle", description: Text(error))
        } else {
            TabView(selection: $router.tab) {
                Tab("Services", systemImage: "calendar", value: AppRouter.Tab.services) { ServicesView() }
                Tab("Songs", systemImage: "music.note.list", value: AppRouter.Tab.songs) { SongsView() }
                Tab("Account", systemImage: "person.crop.circle", value: AppRouter.Tab.account) { AccountView() }
            }
            // A sidebar on iPad, tabs on iPhone.
            .tabViewStyle(.sidebarAdaptable)
            // An organization's library keeps up with everyone else's devices:
            // on opening, on coming back to the app, and every minute meanwhile.
            .task {
                store.shareOutside()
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
            .onOpenURL { router.open($0) }
            .onContinueUserActivity(CSSearchableItemActionType) { activity in
                if let id = Spotlight.songId(activity) { router.open(AppRouter.songURL(id)) }
            }
            // "Follow the service" (Siri, the widget): the organization's, else a band screen nearby.
            .onChange(of: router.followRequested) { _, asked in
                guard asked else { return }
                router.followRequested = false
                Task { await followWhatsLive() }
            }
            .fullScreenCover(item: $following) { FollowView(connection: $0) }
        }
    }

    private func followWhatsLive() async {
        if let org = store.organizationId, await store.account.liveNow(orgId: org) {
            following = LiveConnection(source: .organization(store.account, orgId: org))
        } else if let socket = nearby.bandScreen?.band {
            following = LiveConnection(source: .bandScreen(socket))
        } else if let org = store.organizationId {
            // Nothing live yet: Follow waits for it to start.
            following = LiveConnection(source: .organization(store.account, orgId: org))
        }
    }
}
