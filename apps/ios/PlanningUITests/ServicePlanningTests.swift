import XCTest

final class ServicePlanningTests: LocalPlanningTest {
    func testPlanMixedServiceAndDeleteTheNextCard() throws {
        app.tabBars.buttons["Services"].tap()
        try XCTSkipUnless(app.staticTexts["No services yet"].exists, "Use a simulator with an empty Services list.")
        app.buttons["New service"].tap()
        let title = app.navigationBars.firstMatch.identifier
        app.buttons["Add"].tap()
        let song = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] 'Amazing Grace'")).firstMatch
        song.tap()
        song.tap()
        XCTAssertTrue(app.buttons["Add again"].waitForExistence(timeout: 2))
        if app.buttons["Cancel"].exists {
            app.buttons["Cancel"].tap()
        } else {
            app.otherElements["dismiss popup"].tap()
        }
        // Out again from the same list, and back with Undo.
        song.tap()
        app.buttons["Remove from service"].tap()
        XCTAssertTrue(app.buttons["Undo"].waitForExistence(timeout: 2))
        // The service under the sheet has its own.
        app.buttons.matching(identifier: "Undo").allElementsBoundByIndex.last(where: \.isHittable)?.tap()
        XCTAssertTrue(app.buttons["Undo"].waitForNonExistence(timeout: 2))
        let search = app.searchFields.firstMatch
        search.tap()
        search.typeText("Welcome team")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'New text slide'")).firstMatch.tap()
        if app.keyboards.firstMatch.exists { app.buttons["Close"].tap() }
        let bible = app.segmentedControls.buttons["Bible"]
        XCTAssertTrue(bible.waitForExistence(timeout: 3))
        bible.tap()
        let passage = app.textFields["John 3:16-17"]
        passage.tap()
        passage.typeText("jo 1:1")
        app.buttons["Add passage"].tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'Which book'")).firstMatch.exists)
        XCTAssertEqual((passage.value as? String)?.lowercased(), "jo 1:1")
        passage.tap()
        passage.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "jo 1:1".count))
        passage.typeText("ps 23")
        app.buttons["Add passage"].tap()
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Added Psalm 23'")).firstMatch.exists)
        app.navigationBars.buttons["Done"].tap()
        XCTAssertTrue(app.staticTexts["Psalm 23"].exists)
        XCTAssertTrue(app.staticTexts["Welcome team"].exists)
        app.buttons["Key not set. Change it"].firstMatch.tap()
        app.buttons["C"].tap()
        XCTAssertTrue(app.buttons["Key C. Change it"].exists)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "Mixed service with a band key"
        shot.lifetime = .keepAlways
        add(shot)
        app.navigationBars.buttons.element(boundBy: 0).tap()
        let next = app.cells.containing(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
        let card = next.exists ? next : app.cells.firstMatch
        card.swipeLeft()
        app.buttons["Delete"].tap()
        app.buttons["Delete"].tap()
        XCTAssertTrue(app.staticTexts["No services yet"].waitForExistence(timeout: 3))
    }
}
