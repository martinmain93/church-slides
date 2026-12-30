import XCTest

/// Swipes and pinches on a song's page.
final class ChartGestureTests: LocalPlanningTest {
    private func title(_ name: String) -> XCUIElement { app.navigationBars[name] }

    private func shot(_ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func drag(_ from: CGVector, _ to: CGVector) {
        app.coordinate(withNormalizedOffset: from)
            .press(forDuration: 0.02, thenDragTo: app.coordinate(withNormalizedOffset: to), withVelocity: .fast, thenHoldForDuration: 0)
    }
    /// Across the chart, clear of the edges.
    private func next() { drag(CGVector(dx: 0.8, dy: 0.6), CGVector(dx: 0.25, dy: 0.6)) }
    private func before() { drag(CGVector(dx: 0.25, dy: 0.6), CGVector(dx: 0.8, dy: 0.6)) }

    func testSwipeBetweenSongsAndPinchTheText() throws {
        tab("Services").tap()
        app.buttons["New service"].firstMatch.tap()
        let service = app.navigationBars.firstMatch.identifier
        app.buttons["Add"].tap()
        let songs = ["Amazing Grace", "Holy, Holy, Holy"]
        for song in songs {
            // In the sheet, not a service behind it that has the song.
            let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH[c] %@", song))
            XCTAssertTrue(row.firstMatch.waitForExistence(timeout: 3))
            row.allElementsBoundByIndex.last(where: \.isHittable)?.tap()
        }
        app.navigationBars.buttons["Done"].tap()
        app.staticTexts[songs[0]].firstMatch.tap()
        XCTAssertTrue(title(songs[0]).waitForExistence(timeout: 3))

        next()
        XCTAssertTrue(title(songs[1]).waitForExistence(timeout: 3), "a swipe left opens the next song")
        next()
        XCTAssertFalse(title(songs[0]).waitForExistence(timeout: 1), "the last song stays")
        XCTAssertTrue(title(songs[1]).exists)

        // Up and down is still a scroll.
        drag(CGVector(dx: 0.5, dy: 0.8), CGVector(dx: 0.55, dy: 0.5))
        XCTAssertTrue(title(songs[1]).exists)
        drag(CGVector(dx: 0.5, dy: 0.4), CGVector(dx: 0.5, dy: 0.9))

        let words = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH[c] 'Holy, holy, holy! Lord'")).firstMatch
        // The size is remembered: begin from a small one. Over a verse, as the
        // whole chart's top is under the bar on an iPad.
        let was = words.frame.height
        words.pinch(withScale: 2, velocity: 2)
        let large = words.frame.height
        XCTAssertGreaterThanOrEqual(large, was)
        // To the top, or a finger lands on Back.
        drag(CGVector(dx: 0.5, dy: 0.4), CGVector(dx: 0.5, dy: 0.9))
        drag(CGVector(dx: 0.5, dy: 0.4), CGVector(dx: 0.5, dy: 0.9))
        words.pinch(withScale: 0.4, velocity: -1)
        let small = words.frame.height
        XCTAssertLessThan(small, large, "fingers together make them smaller")
        shot("Before the pinch")
        words.pinch(withScale: 1.8, velocity: 2)
        XCTAssertGreaterThan(words.frame.height, small, "fingers apart make the words larger")
        shot("After the pinch")

        before()
        XCTAssertTrue(title(songs[0]).waitForExistence(timeout: 3), "a swipe right goes to the song before")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(title(service).waitForExistence(timeout: 3))
        app.navigationBars.buttons.element(boundBy: 0).tap()
        let card = app.cells.containing(NSPredicate(format: "label CONTAINS %@", service)).firstMatch
        (card.exists ? card : app.cells.firstMatch).swipeLeft()
        app.buttons["Delete"].tap()
        app.buttons["Delete"].tap()
    }
}
