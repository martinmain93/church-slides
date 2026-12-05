import AppIntents

/// Siri, Shortcuts and Spotlight actions: a few, read-only (the phone
/// doesn't edit from here). "What's in the next service in Church Slides?"

struct NextServiceIntent: AppIntent {
    static let title: LocalizedStringResource = "What's in the next service"
    static let description = IntentDescription("Says the next service's songs and their keys.")

    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let next = NextService.load() else {
            return .result(dialog: "There's no service coming up in Church Slides.")
        }
        let day = next.day.map { " on \($0)" } ?? ""
        let others = next.otherItems > 0 ? " There's also \(next.otherItems == 1 ? "a reading or slide" : "\(next.otherItems) readings or slides")." : ""
        return .result(dialog: "\(next.name)\(day): \(next.spokenSongs).\(others)")
    }
}

struct OpenNextServiceIntent: AppIntent {
    static let title: LocalizedStringResource = "Open the next service"
    static let description = IntentDescription("Opens the next service, with its songs in the band's keys.")
    static let openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult {
        if let next = NextService.load() { AppRouter.shared.open(AppRouter.serviceURL(next.id)) }
        return .result()
    }
}

struct FollowServiceIntent: AppIntent {
    static let title: LocalizedStringResource = "Follow the service"
    static let description = IntentDescription("Follows the service that's live: your organization's, or a slides computer's band screen on this Wi-Fi.")
    static let openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult {
        AppRouter.shared.open(AppRouter.followURL)
        return .result()
    }
}

struct ChurchSlidesShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: NextServiceIntent(),
            phrases: ["What's in the next service in \(.applicationName)", "What are we singing in \(.applicationName)"],
            shortTitle: "Next service",
            systemImageName: "music.note.list"
        )
        AppShortcut(
            intent: OpenNextServiceIntent(),
            phrases: ["Open the next service in \(.applicationName)"],
            shortTitle: "Open next service",
            systemImageName: "calendar"
        )
        AppShortcut(
            intent: FollowServiceIntent(),
            phrases: ["Follow the service in \(.applicationName)"],
            shortTitle: "Follow the service",
            systemImageName: "dot.radiowaves.left.and.right"
        )
    }
}
