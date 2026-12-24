import XCTest

/// Send feedback and Join with an invite, on Account. A test build has no
/// feedback address, so nothing here reaches the real inbox.
final class AccountTests: LocalPlanningTest {
    override func setUpWithError() throws {
        // Whatever this simulator was last pointed at by hand.
        // Nothing answers at this server, as when offline.
        app.launchArguments += ["-feedbackAddress", "", "-server", "http://127.0.0.1:9"]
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
        // Cancel asks before it throws the words away.
        app.buttons["Cancel"].tap()
        app.alerts.buttons["Keep writing"].tap()
        XCTAssertEqual(words.value as? String, "Bigger chords")
        app.buttons["Cancel"].tap()
        app.alerts.buttons["Discard"].tap()
        XCTAssertTrue(app.buttons["Send feedback"].waitForExistence(timeout: 5))
    }

    func testAnInviteCanBePastedBeforeSigningInAndOfflineIsSaidPlainly() {
        app.buttons["Join with an invite"].tap()
        let link = app.alerts.textFields["Paste the invite link"]
        XCTAssertTrue(link.waitForExistence(timeout: 5))
        let join = app.alerts.buttons["Join"]
        XCTAssertFalse(join.isEnabled, "nothing pasted yet")
        link.typeText("csi_x")
        XCTAssertTrue(join.isEnabled)
        join.tap()
        XCTAssertTrue(app.staticTexts["Couldn't reach Church Slides. Are you online?"].waitForExistence(timeout: 30))
        XCTAssertTrue(app.buttons["Sign in"].isEnabled)
    }
}
