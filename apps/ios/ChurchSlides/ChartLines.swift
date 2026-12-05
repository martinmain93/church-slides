import SwiftUI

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
                        ForEach(Array(word.enumerated()), id: \.offset) { _, piece in
                            VStack(alignment: .leading, spacing: 1) {
                                Text(piece.chord ?? " ")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(.tint)
                                    // a chord wider than its words keeps clear of the next one
                                    .padding(.trailing, piece.chord == nil ? 0 : 6)
                                Text(piece.text.isEmpty ? " " : piece.text).font(.body)
                            }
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
                        Text(section.label)
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(SectionStyle.color(section.kind))
                    }
                    ForEach(Array(section.stanzas.enumerated()), id: \.offset) { _, stanza in
                        VStack(alignment: .leading, spacing: 6) {
                            ForEach(Array(stanza.enumerated()), id: \.offset) { _, line in
                                ChordLineView(line: line)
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
