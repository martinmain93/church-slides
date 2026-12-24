import SwiftUI
import UIKit

/// Where each line of the chart (or the words) is, in the scrolled content.
/// A plain object: measuring lines redraws nothing.
@MainActor
final class LineFrames {
    nonisolated static let space = "glide"
    var frames: [LineID: CGRect] = [:]
}

/// A line on the screen: a chart's (section, stanza, line), or a slide's words.
enum LineID: Hashable {
    case chart(Int, Int, Int)
    case slide(Int)
}

extension EnvironmentValues {
    /// Set on a chart that follows the singing: its lines say where they are.
    @Entry var lineFrames: LineFrames? = nil
}

private struct MeasuredLine: ViewModifier {
    @Environment(\.lineFrames) private var lines
    let id: LineID

    func body(content: Content) -> some View {
        content.onGeometryChange(for: CGRect.self) { $0.frame(in: .named(LineFrames.space)) } action: { frame in
            lines?.frames[id] = frame
        }
    }
}

extension View {
    func glideLine(_ id: LineID) -> some View { modifier(MeasuredLine(id: id)) }
}

/// Sung lines in order, each with its place down the content.
enum GlideMap {
    struct Line: Equatable { var from: Double; var to: Double; var top: CGFloat; var height: CGFloat }

    @MainActor
    static func lines(_ sung: [SungLine], _ frames: [LineID: CGRect], words: Bool) -> [Line] {
        sung.compactMap { l in
            if !words {
                guard let p = l.chart, let f = frames[.chart(Int(p.section), Int(p.stanza), Int(p.line))] else { return nil }
                return Line(from: Double(l.from), to: Double(l.to), top: f.minY, height: f.height)
            }
            guard let f = frames[.slide(Int(l.slide))] else { return nil }
            let height = f.height / CGFloat(max(1, l.slideLines))
            return Line(from: Double(l.from), to: Double(l.to), top: f.minY + height * CGFloat(l.line), height: height)
        }
    }

    /// How far down a (fractional) word is.
    static func y(_ lines: [Line], _ word: Double) -> CGFloat? {
        for l in lines {
            if word < l.from { return l.top }
            if word < l.to { return l.top + CGFloat((word - l.from) / (l.to - l.from)) * l.height }
        }
        return lines.last.map { $0.top + $0.height }
    }

    /// The slide being read, for the listener to begin from: 0 while the first is
    /// in sight, since the song is probably about to begin (the web's `slideInView`).
    @MainActor
    static func slide(_ sung: [SungLine], _ frames: [LineID: CGRect], words: Bool, top: CGFloat, eye: CGFloat) -> Int {
        let real = sung.filter { $0.to > $0.from }
        let placed = real.compactMap { l in lines([l], frames, words: words).first.map { (slide: Int(l.slide), line: $0) } }
        guard let first = placed.first?.slide,
              let end = placed.last(where: { $0.slide == first })?.line, end.top + end.height <= top else { return 0 }
        // The chart shows a chorus once however often it's sung: its first time.
        let above = placed.filter { $0.line.top <= eye }
        guard let lowest = above.map(\.line.top).max() else { return 0 }
        return above.first { $0.line.top == lowest }?.slide ?? 0
    }

    /// A part of the song on the screen: all under one heading.
    struct Part { var top: CGFloat; var bottom: CGFloat }

    /// The part being sung. A track waiting at the end of a slide (`limit`) is still on
    /// that slide, not the one it's waiting for.
    @MainActor
    static func part(_ sung: [SungLine], _ frames: [LineID: CGRect], words: Bool, starts: [Int], word: Double, limit: Double) -> Part? {
        let real = sung.filter { $0.to > $0.from }
        let waiting = word >= limit ? real.last { Double($0.to) <= limit } : nil
        guard let line = waiting ?? real.first(where: { word < Double($0.to) }) ?? real.last else { return nil }
        let section = line.chart?.section
        let slide = Int(line.slide)
        let from = starts.last { $0 <= slide } ?? 0
        let to = starts.first { $0 > slide } ?? Int.max
        let boxes = frames.compactMap { id, frame -> CGRect? in
            switch id {
            case let .chart(s, _, _): !words && section.map(Int.init) == s ? frame : nil
            case let .slide(i): words && from <= i && i < to ? frame : nil
            }
        }
        guard let top = boxes.map(\.minY).min(), let bottom = boxes.map(\.maxY).max() else { return nil }
        return Part(top: top, bottom: bottom)
    }
}

/// Glides the scroll view it's inside so the line being sung stays in one
/// place on the screen (the web's `useGlide.ts`). Scrolling by hand always
/// wins: it lets go at once, and takes hold again when the singing reaches
/// what's on the screen.
struct Glide: UIViewRepresentable {
    let listener: PracticeListener
    let itemId: String
    let sung: [SungLine]
    let words: Bool
    /// The slides that begin a part of the song, in the words view.
    let starts: [Int]
    let frames: LineFrames

    func makeUIView(context: Context) -> GlideView { GlideView() }
    func updateUIView(_ view: GlideView, context: Context) { view.glide = self }
    static func dismantleUIView(_ view: GlideView, coordinator: ()) { view.finish() }
}

final class GlideView: UIView {
    var glide: Glide?
    private var link: CADisplayLink?
    private weak var scroller: UIScrollView?
    private var handAt: CFTimeInterval = -.infinity
    /// Before rounding to the screen's pixels, or a slow glide stands still.
    private var position: CGFloat?
    private var onScreen = true
    /// The word it stands at: the last one while words were heard.
    private var stood: (item: String, word: Double)?
    /// The listener has been told where on the chart this began.
    private var begun = false
    /// Beside the part being sung, while words are heard.
    private let bar = UIView()

    /// Where the sung line sits, from the top: the next lines are what's needed.
    private static let anchor: CGFloat = 0.3
    private static let ease = 0.45
    private static let handRest = 1.2
    private static let reached: CGFloat = 24
    /// The singer is this little behind the page, or less: it waits.
    private static let back: CGFloat = 32

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        bar.backgroundColor = .systemGreen.withAlphaComponent(0.5)
        bar.layer.cornerRadius = 1.5
        bar.alpha = 0
        addSubview(bar)
    }

    /// The bar goes where the scroll goes, at once, and fades in and out where it is.
    private func mark(_ part: GlideMap.Part?) {
        if let part { bar.frame = CGRect(x: 7, y: part.top, width: 3, height: part.bottom - part.top) }
        let alpha: CGFloat = part == nil ? 0 : 1
        guard bar.alpha != alpha else { return }
        UIView.animate(withDuration: 0.3, delay: 0, options: .beginFromCurrentState) { self.bar.alpha = alpha }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not used") }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil else { return finish() }
        var up = superview
        while let v = up, !(v is UIScrollView) { up = v.superview }
        scroller = up as? UIScrollView
        guard link == nil else { return }
        // Held weakly: a display link keeps its target.
        let link = CADisplayLink(target: Weak(self), selector: #selector(Weak.step))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    func finish() {
        link?.invalidate()
        link = nil
    }

    private final class Weak: NSObject {
        weak var view: GlideView?
        init(_ view: GlideView) { self.view = view }
        @MainActor @objc func step(_ link: CADisplayLink) {
            if let view { view.step(link) } else { link.invalidate() }
        }
    }

    private func step(_ link: CADisplayLink) {
        guard let glide, let scroller, glide.listener.on else { position = nil; stood = nil; return mark(nil) }
        let listener = glide.listener
        if !begun {
            begun = true
            let top = scroller.contentOffset.y + scroller.adjustedContentInset.top
            let height = scroller.bounds.height - scroller.adjustedContentInset.top - scroller.adjustedContentInset.bottom
            listener.begin(slide: GlideMap.slide(glide.sung, glide.frames.frames, words: glide.words, top: top, eye: top + height * Self.anchor))
        }
        mark(listener.words ? listener.track(for: glide.itemId).flatMap {
            GlideMap.part(glide.sung, glide.frames.frames, words: glide.words, starts: glide.starts, word: $0.word(at: .now), limit: $0.limit)
        } : nil)
        let now = link.timestamp
        if scroller.isTracking || scroller.isDragging || scroller.isDecelerating {
            handAt = now
            position = nil
            // A finger resting on the chart isn't a scroll.
            // Every time: someone still scrolling is still reading.
            // Nor is one on a chart that all fits: there's nowhere to go.
            let inset = scroller.adjustedContentInset
            let room = scroller.bounds.height - inset.top - inset.bottom
            if scroller.isDragging, scroller.contentSize.height > room + 1 { listener.hand() }
            return
        }
        guard let track = listener.track(for: glide.itemId) else { return }
        let lines = GlideMap.lines(glide.sung, glide.frames.frames, words: glide.words)
        // No words heard: the chart stands still, as the bar goes.
        if listener.words || stood?.item != glide.itemId { stood = (glide.itemId, track.word(at: .now)) }
        let word = stood?.word ?? track.word(at: .now)
        let still = UIAccessibility.isReduceMotionEnabled
        guard let y = still ? (lines.first { word < $0.to } ?? lines.last)?.top : GlideMap.y(lines, word) else { return }

        let inset = scroller.adjustedContentInset
        let height = scroller.bounds.height - inset.top - inset.bottom
        let top = scroller.contentOffset.y + inset.top
        let target = max(0, min(scroller.contentSize.height - height, y - height * Self.anchor))
        if !listener.following {
            let seen = y >= top && y <= top + height * 0.9
            let reached = abs(target - top) < Self.reached || (seen && !onScreen)
            onScreen = seen
            position = nil
            if reached, now - handAt >= Self.handRest { listener.follow() }
            return
        }
        let from = position ?? top
        if target < from, from - target <= Self.back { return }
        // Further than a screen (back to the first verse): straight there.
        let far = abs(target - from) > height
        let dt = min(0.1, link.targetTimestamp - link.timestamp)
        let next = still || far ? target : from + (target - from) * CGFloat(1 - exp(-dt / Self.ease))
        position = next
        if abs(next - top) >= 0.1 { scroller.contentOffset.y = next - inset.top }
    }
}

/// The one button: start, stop, or go back to the line being sung. Beside it,
/// why it isn't listening.
struct ListenBar: View {
    let listener: PracticeListener
    let start: () -> Void

    var body: some View {
        let away = listener.on && !listener.following
        HStack(spacing: 12) {
            if let text = listener.state == .reconnecting ? "Not listening. Reconnecting" : listener.problem ?? (listener.recorded ? "Recorded" : nil) {
                Text(text).font(.footnote)
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .background(.regularMaterial, in: Capsule())
            }
            Button {
                if away { listener.follow() } else if listener.on { listener.stop() } else { start() }
            } label: {
                Label(away ? "Follow" : title, systemImage: away ? "location.viewfinder" : listener.on ? "mic.fill" : "mic")
                    .font(.body.weight(.medium))
                    .foregroundStyle(listener.on ? AnyShapeStyle(.green) : AnyShapeStyle(.tint))
                    .padding(.horizontal, 16)
                    .frame(minHeight: 44)
                    .background(.regularMaterial, in: Capsule())
                    .overlay(Capsule().strokeBorder(listener.on ? AnyShapeStyle(.green.opacity(0.6)) : AnyShapeStyle(.separator)))
                    .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityHint(away ? "Back to the line being sung" : listener.on ? "Stops listening" : "Scrolls with your singing")
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.horizontal)
        .padding(.vertical, 8)
    }

    private var title: String {
        switch listener.state {
        case .off, .reconnecting: "Listen"
        case .starting: "Starting…"
        case .listening: "Listening"
        }
    }
}
