import SwiftUI
import UIKit
import WidgetKit

/// "This Sunday" on the home screen: the next service, its songs and their
/// keys, as the app last saw them. A tap opens the service.
@main
struct ChurchSlidesWidgets: WidgetBundle {
    var body: some Widget { ThisSundayWidget() }
}

struct ThisSundayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "ThisSunday", provider: Provider()) { entry in
            ThisSundayView(next: entry.next)
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Next service")
        .description("The next service's songs and keys.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

struct Entry: TimelineEntry {
    let date: Date
    let next: NextService?
}

struct Provider: TimelineProvider {
    static let sample = NextService(
        id: "", name: "Sunday 6 Dec", day: "Sun 6 Dec", date: nil,
        songs: [.init(title: "Abide With Me", key: "D", keyColor: 0x8d6a06), .init(title: "Be Thou My Vision", key: "Eb", keyColor: 0xa95703)],
        otherItems: 1
    )

    func placeholder(in context: Context) -> Entry { Entry(date: .now, next: Self.sample) }
    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        completion(Entry(date: .now, next: context.isPreview ? Self.sample : NextService.load()))
    }
    // The app reloads the widget when the service changes; nothing to poll.
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        completion(Timeline(entries: [Entry(date: .now, next: NextService.load())], policy: .never))
    }
}

struct ThisSundayView: View {
    /// The brand's gold, deeper on light (the app's AccentColor).
    static let gold = Color(UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 0.965, green: 0.769, blue: 0.325, alpha: 1)
        : UIColor(red: 0.722, green: 0.510, blue: 0.071, alpha: 1) })

    @Environment(\.widgetFamily) private var family
    let next: NextService?

    var body: some View {
        if let next {
            VStack(alignment: .leading, spacing: 6) {
                VStack(alignment: .leading, spacing: 1) {
                    // The day, unless the name already says it ("Sunday 6 Dec").
                    if let day = next.day, !next.name.contains(day.split(separator: " ").dropFirst().joined(separator: " ")) {
                        Text(day).font(.caption.weight(.semibold)).foregroundStyle(Self.gold).textCase(.uppercase)
                    } else {
                        Text("Next service").font(.caption.weight(.semibold)).foregroundStyle(Self.gold).textCase(.uppercase)
                    }
                    Text(next.name).font(.headline).lineLimit(1)
                }
                if family == .systemSmall {
                    if let when = next.when() {
                        Text(when).font(.subheadline.weight(.medium))
                    }
                    Spacer(minLength: 0)
                    Text(next.songs.count == 1 ? "1 song" : "\(next.songs.count) songs").font(.subheadline).foregroundStyle(.secondary)
                    HStack(spacing: 3) {
                        ForEach(Array(next.songs.prefix(4).enumerated()), id: \.offset) { _, song in
                            if let key = song.key { badge(key, song.keyColor) }
                        }
                    }
                } else {
                    let shown = family == .systemLarge ? 9 : 3
                    ForEach(Array(next.songs.prefix(shown).enumerated()), id: \.offset) { _, song in
                        HStack(spacing: 6) {
                            Text(song.title).font(.subheadline).lineLimit(1)
                            Spacer(minLength: 4)
                            if let key = song.key { badge(key, song.keyColor) }
                        }
                    }
                    if next.songs.count > shown {
                        Text("and \(next.songs.count - shown) more").font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .widgetURL(URL(string: "churchslides://service/\(next.id)"))
        } else {
            VStack(alignment: .leading, spacing: 4) {
                Image(systemName: "calendar").foregroundStyle(Self.gold)
                Text("No service coming up").font(.subheadline.weight(.medium))
                Text("Plan one with a date and it shows here.").font(.caption).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }

    private func badge(_ key: String, _ hex: UInt32?) -> some View {
        let h = hex ?? 0x5b6270
        return Text(key)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(.white)
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .padding(.horizontal, 2)
            .frame(width: 18, height: 18)
            .background(Color(red: Double(h >> 16 & 0xff) / 255, green: Double(h >> 8 & 0xff) / 255, blue: Double(h & 0xff) / 255), in: Circle())
    }
}
