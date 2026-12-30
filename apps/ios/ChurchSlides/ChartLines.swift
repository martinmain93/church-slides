import SwiftUI
import UIKit

/// One line of a chart: the words in the system font with each chord pinned
/// over the start of the words it's played on (the core's `segments`). A
/// long line wraps between words, never inside one, so a chord stays with
/// its syllable on any screen and at any text size.
struct ChordLineView: View {
    let line: ChartLineRows

    var body: some View {
        let hasChords = line.segments.contains { $0.chord != nil }
        if !hasChords {
            Text(line.lyrics).font(.body)
        } else {
            WordFlow(spacing: 5) {
                ForEach(Array(Self.words(line.segments).enumerated()), id: \.offset) { _, word in
                    HStack(alignment: .top, spacing: 0) {
                        ForEach(Array(word.enumerated()), id: \.offset) { i, piece in
                            // A dash only where more of the word follows (not before a chord past the words).
                            ChordPiece(piece: piece, joinsNext: i < word.count - 1 && !word[i + 1].text.isEmpty)
                        }
                    }
                    // A word keeps its full width: the flow wraps before it, never squeezes it to "…".
                    .fixedSize()
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Self.spoken(line.segments))
        }
    }

    /// The pieces grouped into words: a word ends where a piece's words end
    /// in a space (so wrapping never splits a word), the space dropped.
    static func words(_ segments: [ChordSegment]) -> [[ChordSegment]] {
        var out: [[ChordSegment]] = []
        var current: [ChordSegment] = []
        for seg in segments {
            // a piece can hold several words: the first joins what came before
            let parts = seg.text.split(separator: " ", omittingEmptySubsequences: false).map(String.init)
            for (i, part) in parts.enumerated() {
                if i > 0 {
                    if !current.isEmpty { out.append(current) }
                    current = []
                }
                if i == 0 {
                    current.append(ChordSegment(chord: seg.chord, text: part))
                } else if !part.isEmpty {
                    current.append(ChordSegment(chord: nil, text: part))
                }
            }
        }
        if !current.isEmpty { out.append(current) }
        return out.filter { word in word.contains { $0.chord != nil || !$0.text.isEmpty } }
    }

    /// Read out as "[G] Abide [D] with me".
    static func spoken(_ segments: [ChordSegment]) -> String {
        segments.map { seg in [seg.chord.map { "\($0)," }, seg.text].compactMap { $0 }.joined(separator: " ") }.joined(separator: " ")
    }
}

/// One chord over the words it's played on. A chord wider than its words
/// takes the room it needs; inside a word that room gets a dash ("a – dore"),
/// as chord sheets write it, so the word still reads as one.
private struct ChordPiece: View {
    let piece: ChordSegment
    /// The word carries on in the next piece.
    let joinsNext: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let text = piece.text.isEmpty ? " " : piece.text
        let chordWidth = piece.chord.map { Self.width($0, .subheadline, bold: true, typeSize) + 6 } ?? 0
        let textWidth = Self.width(text, .body, bold: false, typeSize)
        let width = max(chordWidth, textWidth)
        // Any real gap inside a word gets a dash, so "Je – sus" never reads as two words.
        let dash = joinsNext && width - textWidth > 3
        VStack(alignment: .leading, spacing: 1) {
            Text(piece.chord ?? " ")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(ChordStyle.color)
            HStack(alignment: .firstTextBaseline, spacing: 0) {
                // The syllable keeps its full width; only the room left over takes the dash.
                Text(text).font(.body).fixedSize()
                if dash {
                    Text("–").font(.body).foregroundStyle(.secondary).lineLimit(1).frame(maxWidth: .infinity)
                }
            }
            .frame(width: width, alignment: .leading)
        }
        .id(typeSize)
    }

    /// How wide `text` draws in a text style at a text size.
    static func width(_ text: String, _ style: UIFont.TextStyle, bold: Bool, _ size: DynamicTypeSize) -> CGFloat {
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size))
        var font = UIFont.preferredFont(forTextStyle: style, compatibleWith: traits)
        if bold, let d = font.fontDescriptor.withSymbolicTraits(.traitBold) { font = UIFont(descriptor: d, size: 0) }
        return ceil((text as NSString).size(withAttributes: [.font: font]).width)
    }
}

/// Lays its children out left to right, wrapping onto the next row.
struct WordFlow: Layout {
    var spacing: CGFloat = 5
    var rowSpacing: CGFloat = 4

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(subviews, width: proposal.width ?? .infinity)
        let width = rows.map { $0.width }.max() ?? 0
        let height = rows.reduce(0) { $0 + $1.height } + rowSpacing * CGFloat(max(rows.count - 1, 0))
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(subviews, width: bounds.width) {
            var x = bounds.minX
            for i in row.items {
                let size = subviews[i].sizeThatFits(.unspecified)
                subviews[i].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + rowSpacing
        }
    }

    private struct Row { var items: [Int] = []; var width: CGFloat = 0; var height: CGFloat = 0 }

    private func arrange(_ subviews: Subviews, width: CGFloat) -> [Row] {
        var rows: [Row] = [Row()]
        for (i, view) in subviews.enumerated() {
            let size = view.sizeThatFits(.unspecified)
            let needed = rows[rows.count - 1].items.isEmpty ? size.width : rows[rows.count - 1].width + spacing + size.width
            if needed > width, !rows[rows.count - 1].items.isEmpty {
                rows.append(Row())
            }
            var row = rows[rows.count - 1]
            row.width = row.items.isEmpty ? size.width : row.width + spacing + size.width
            row.height = max(row.height, size.height)
            row.items.append(i)
            rows[rows.count - 1] = row
        }
        return rows
    }
}

/// A chart's sections, one after another; `current` (Follow) is highlighted.
struct ChartSectionsView: View {
    let sections: [ChartSectionRows]
    var current: Int? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ForEach(Array(sections.enumerated()), id: \.offset) { index, section in
                VStack(alignment: .leading, spacing: 8) {
                    if !section.label.isEmpty {
                        // Neutral here, so a section's colour never reads as a chord.
                        Text(section.label)
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.secondary)
                    }
                    ForEach(Array(section.stanzas.enumerated()), id: \.offset) { stanzaIndex, stanza in
                        VStack(alignment: .leading, spacing: 6) {
                            ForEach(Array(stanza.enumerated()), id: \.offset) { lineIndex, line in
                                ChordLineView(line: line)
                                    .glideLine(.chart(index, stanzaIndex, lineIndex))
                            }
                        }
                    }
                }
                .padding(current == nil ? 0 : 10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(current == index ? Color.accentColor.opacity(0.14) : .clear, in: RoundedRectangle(cornerRadius: 10))
                .id(index)
            }
        }
    }
}
