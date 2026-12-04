import SwiftUI

/// Church Slides on iPhone and iPad. The library is the core's
/// (crates/mobile), a SQLite file on the device, so everything works offline.
@main
struct ChurchSlidesApp: App {
    @State private var store = LibraryStore.openOwn()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(store)
        }
    }
}

struct RootView: View {
    @Environment(LibraryStore.self) private var store

    var body: some View {
        if let error = store.openError {
            ContentUnavailableView("Can't open the library", systemImage: "exclamationmark.triangle", description: Text(error))
        } else {
            TabView {
                ServicesView()
                    .tabItem { Label("Services", systemImage: "calendar") }
                SongsView()
                    .tabItem { Label("Songs", systemImage: "music.note") }
            }
        }
    }
}
