import SwiftUI
import UIKit

/// The few brand touches on top of the system's look (docs/roadmap/NATIVE_MOBILE.md):
/// the gold accent (Assets: AccentColor), the key colours and the section
/// colours, the same on every Church Slides app.

extension Color {
    init(hex: UInt32) {
        self.init(red: Double(hex >> 16 & 0xff) / 255, green: Double(hex >> 8 & 0xff) / 255, blue: Double(hex & 0xff) / 255)
    }

    /// A colour for light mode and one for dark, from hex.
    init(light: UInt32, dark: UInt32) {
        func ui(_ hex: UInt32) -> UIColor {
            UIColor(red: CGFloat(hex >> 16 & 0xff) / 255, green: CGFloat(hex >> 8 & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: 1)
        }
        self.init(uiColor: UIColor { $0.userInterfaceStyle == .dark ? ui(dark) : ui(light) })
    }
}

/// Chords, as every app draws them (the band screens' sky: `SongChart`):
/// gold stays for what you can tap.
enum ChordStyle {
    static let color = Color(light: 0x0369a1, dark: 0x38bdf8)
}

/// Section colours, the slides computer's exactly (`sectionLabelClass`:
/// Tailwind's 700 shades on light, 400 on dark).
enum SectionStyle {
    static func color(_ kind: String) -> Color {
        switch kind {
        case "chorus": Color(light: 0xb45309, dark: 0xfbbf24) // amber
        case "bridge": Color(light: 0x6d28d9, dark: 0xa78bfa) // violet
        case "pre-chorus": Color(light: 0x0369a1, dark: 0x38bdf8) // sky
        case "tag", "outro": Color(light: 0x047857, dark: 0x34d399) // emerald
        case "intro", "instrumental": Color(light: 0xbe123c, dark: 0xfb7185) // rose
        default: .secondary
        }
    }
}

/// A song key, in its colour: one hue per major key around the circle of
/// semitones, a minor key in its relative major's (`keyColor.ts`; every app
/// uses the same palette and the same circle).
struct KeyBadge: View {
    let key: String
    var large = false
    // They grow with the text size.
    @ScaledMetric(relativeTo: .caption) private var small: CGFloat = 26
    @ScaledMetric(relativeTo: .subheadline) private var big: CGFloat = 32

    private static let palette: [UInt32] = [
        0xbb3f3d, 0xa95703, 0x8d6a06, 0x6e7805, 0x1a872b, 0x04836d,
        0x067f8a, 0x0779a9, 0x4169cc, 0x7957c2, 0x9d49a2, 0xb33f75,
    ]
    private static let unknown: UInt32 = 0x5b6270

    static func hex(_ key: String) -> UInt32 {
        keyFamily(key: key).map { palette[Int($0)] } ?? unknown
    }

    static func color(_ key: String) -> Color { Color(hex: hex(key)) }

    var body: some View {
        Text(key)
            .font((large ? Font.subheadline : .caption).weight(.semibold))
            .foregroundStyle(.white)
            // Always a circle: "F#m" gets smaller letters, not a wider badge.
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .padding(.horizontal, 3)
            .frame(width: large ? big : small, height: large ? big : small)
            .background(Self.color(key), in: Circle())
            .accessibilityLabel("Key \(key)")
    }
}
