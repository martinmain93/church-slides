import SwiftUI
import UIKit

/// Touch on a chart, as on the web (`chartGestures.ts`): one finger across
/// goes to the next song or the one before, two fingers apart or together
/// change the text size, kept on this device.
extension View {
    /// `song`: goes to the next (1) or the one before (-1), and nil when
    /// there's nothing that way, or the chart follows a live service.
    /// `glides`: the singing decides where the page is. `at`: the part a live
    /// service is on, which the page goes to.
    func chartGestures(glides: Bool = false, at: Int? = nil, song: @escaping (Int) -> (() -> Void)? = { _ in nil }) -> some View {
        modifier(ChartGestures(glides: glides, at: at, song: song))
    }

    /// The chart's own text size: the phone's, made larger or smaller by a pinch.
    func chartText() -> some View { modifier(ChartText()) }
}

enum ChartScale {
    static let key = "chartTextScale"
    static let range = 0.7 ... 2.0

    /// The text size whose words are nearest to the phone's own times `scale`.
    static func size(_ base: DynamicTypeSize, _ scale: Double) -> DynamicTypeSize {
        guard scale != 1 else { return base }
        let wanted = points(base) * scale
        return DynamicTypeSize.allCases.min { abs(points($0) - wanted) < abs(points($1) - wanted) } ?? base
    }

    /// How far a pinch can go: no further than there are sizes for, or the
    /// next pinch would begin with nothing to show.
    static func range(_ base: DynamicTypeSize) -> ClosedRange<Double> {
        let all = DynamicTypeSize.allCases.map(points)
        let own = points(base)
        return max(range.lowerBound, (all.min() ?? own) / own) ... min(range.upperBound, (all.max() ?? own) / own)
    }

    private static func points(_ size: DynamicTypeSize) -> Double {
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size))
        return UIFont.preferredFont(forTextStyle: .body, compatibleWith: traits).pointSize
    }
}

private struct ChartText: ViewModifier {
    @Environment(\.dynamicTypeSize) private var base
    @AppStorage(ChartScale.key) private var scale = 1.0
    func body(content: Content) -> some View { content.dynamicTypeSize(ChartScale.size(base, scale)) }
}

/// Fingers on the chart now: a swipe that became a pinch isn't a swipe.
@MainActor
private final class Fingers { var pinched = false }

private struct ChartGestures: ViewModifier {
    let glides: Bool
    let at: Int?
    let song: (Int) -> (() -> Void)?
    @AppStorage(ChartScale.key) private var scale = 1.0
    @Environment(\.dynamicTypeSize) private var base
    @State private var fingers = Fingers()

    func body(content: Content) -> some View {
        content
            .gesture(SongSwipe(song: song, fingers: fingers))
            .gesture(TextPinch(scale: $scale, range: ChartScale.range(base), glides: glides, at: at, fingers: fingers))
    }
}

/// The scroll view under a gesture.
@MainActor
private func scroller(under gesture: UIGestureRecognizer) -> UIScrollView? {
    guard let view = gesture.view else { return nil }
    var hit = view.hitTest(gesture.location(in: view), with: nil)
    while let v = hit, !(v is UIScrollView) { hit = v.superview }
    return hit as? UIScrollView
}

private struct SongSwipe: UIGestureRecognizerRepresentable {
    let song: (Int) -> (() -> Void)?
    let fingers: Fingers

    /// It goes at least this far, or is on its way there when let go.
    private static let far: CGFloat = 60

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.maximumNumberOfTouches = 1
        pan.delegate = context.coordinator
        context.coordinator.song = song
        return pan
    }

    func updateUIGestureRecognizer(_ pan: UIPanGestureRecognizer, context: Context) { context.coordinator.song = song }

    func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
        if pan.state == .began { fingers.pinched = false }
        guard pan.state == .ended, !fingers.pinched else { return }
        let went = pan.translation(in: pan.view).x
        let going = went + pan.velocity(in: pan.view).x * 0.15
        // Turned back before letting go: they changed their mind.
        guard abs(going) >= Self.far, went * going > 0 else { return }
        song(went < 0 ? 1 : -1)?()
    }

    @MainActor
    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var song: ((Int) -> (() -> Void)?)?
        /// From the screen's edge it's the way back.
        private static let edge: CGFloat = 24

        /// Only sideways, and only where there's a song: else it's a scroll, or the way back.
        func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
            guard let pan = gesture as? UIPanGestureRecognizer, let view = pan.view else { return false }
            let v = pan.velocity(in: view)
            guard abs(v.x) > abs(v.y) * 2 else { return false }
            let start = pan.location(in: view).x - pan.translation(in: view).x
            guard start > Self.edge, start < view.bounds.width - Self.edge else { return false }
            return song?(v.x < 0 ? 1 : -1) != nil
        }

        /// Chords and Words slide under a finger too.
        func gestureRecognizer(_: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            var view = touch.view
            while let v = view, !(v is UIControl) { view = v.superview }
            return view == nil
        }

        /// iOS 26 goes back on a swipe from anywhere: the song before comes first.
        func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
            other is UIPanGestureRecognizer && !(other is UIScreenEdgePanGestureRecognizer) && !(other.view is UIScrollView)
        }
    }
}

private struct TextPinch: UIGestureRecognizerRepresentable {
    @Binding var scale: Double
    let range: ClosedRange<Double>
    let glides: Bool
    let at: Int?
    let fingers: Fingers

    @MainActor
    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var from = 1.0
        var at: Int?
        /// What was between the fingers: how far down the chart, and where on the screen.
        var held: (scroller: UIScrollView, part: CGFloat, y: CGFloat)?

        func gestureRecognizer(_: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer) -> Bool { true }

        /// Once the words are laid out at their new size, back between the fingers.
        func hold() {
            DispatchQueue.main.async { [self] in
                guard let held else { return }
                let s = held.scroller
                s.layoutIfNeeded()
                let top = -s.adjustedContentInset.top
                let bottom = max(top, s.contentSize.height + s.adjustedContentInset.bottom - s.bounds.height)
                s.contentOffset.y = min(bottom, max(top, held.part * s.contentSize.height - held.y))
            }
        }
    }

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    func makeUIGestureRecognizer(context: Context) -> UIPinchGestureRecognizer {
        let pinch = UIPinchGestureRecognizer()
        pinch.delegate = context.coordinator
        context.coordinator.at = at
        return pinch
    }

    func updateUIGestureRecognizer(_: UIPinchGestureRecognizer, context: Context) {
        // The service moved on: the page goes there, not back between the fingers.
        if context.coordinator.at != at { context.coordinator.held = nil }
        context.coordinator.at = at
    }

    func handleUIGestureRecognizerAction(_ pinch: UIPinchGestureRecognizer, context: Context) {
        let c = context.coordinator
        switch pinch.state {
        case .began:
            fingers.pinched = true
            c.from = min(range.upperBound, max(range.lowerBound, scale))
            guard let s = scroller(under: pinch) else { return }
            // Two fingers size the words; they don't scroll them too.
            s.panGestureRecognizer.isEnabled = false
            s.panGestureRecognizer.isEnabled = true
            let y = pinch.location(in: s).y
            c.held = glides || s.contentSize.height <= 0 ? nil : (s, y / s.contentSize.height, y - s.contentOffset.y)
        case .changed:
            let wanted = min(range.upperBound, max(range.lowerBound, c.from * pinch.scale))
            let stepped = (wanted * 20).rounded() / 20
            guard stepped != scale else { return }
            scale = stepped
            c.hold()
        default:
            c.held = nil
        }
    }
}
