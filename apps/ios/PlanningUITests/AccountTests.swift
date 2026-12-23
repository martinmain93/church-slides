import XCTest

/// Send feedback and Join with an invite, on Account. A test build has no
/// feedback address, so nothing here reaches the real inbox.
final class AccountTests: LocalPlanningTest {
    override func setUpWithError() throws {
        // Whatever this simulator was last pointed at by hand.
        app.launchArguments += ["-feedbackAddress", ""]
        try super.setUpWithError()
    }

    func testFeedbackThatCannotBeSentKeepsTheWordsAndOffersEmail() {
        app.buttons["Send feedback"].tap()
        let send = app.buttons["Send"]
        XCTAssertTrue(send.waitForExistence(timeout: 5))
        XCTAssertFalse(send.isEnabled, "nothing written yet")

        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'About'")).firstMatch.tap()
        app.buttons["An idea"].tap()
        let words = app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Your feedback'")).firstMatch
        words.tap()
        words.typeText("Bigger chords")
        XCTAssertTrue(send.isEnabled)
        send.tap()

        XCTAssertTrue(app.staticTexts["This copy of Church Slides can't send feedback itself."].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Email instead"].exists)
        XCTAssertEqual(words.value as? String, "Bigger chords")
        app.buttons["Cancel"].tap()
        XCTAssertTrue(app.buttons["Send feedback"].waitForExistence(timeout: 5))
    }

    func testAnInviteCanBePastedBeforeSigningIn() {
        app.buttons["Join with an invite"].tap()
        let link = app.alerts.textFields["Paste the invite link"]
        XCTAssertTrue(link.waitForExistence(timeout: 5))
        XCTAssertTrue(app.alerts.buttons["Join"].exists)
        app.alerts.buttons["Cancel"].tap()
        XCTAssertTrue(app.buttons["Sign in"].waitForExistence(timeout: 5))
    }
}
