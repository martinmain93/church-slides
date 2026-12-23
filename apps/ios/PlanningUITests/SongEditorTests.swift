import XCTest

/// Run on a disposable simulator. This exercises the actual app, its SQLite
/// library and the generated Swift bindings, not a mock store.
final class SongEditorTests: LocalPlanningTest {
    override func setUpWithError() throws {
        try super.setUpWithError()
        tab("Songs").tap()
    }

    func testCreateEditChordsAndReopen() throws {
        let name = "Lantern \(UUID().uuidString.prefix(6))"
        app.buttons["New song"].tap()
        let save = app.buttons["Save"]
        XCTAssertFalse(save.isEnabled)
        fill("Song title", name)
        fill("Song words", "[Verse 1]\nCarry the lantern\n[Chorus]\nLight the road")
        app.buttons["Slide order"].tap()
        fill("Slide order", "C, V1, C")
        app.buttons["Credits"].tap()
        fill("Author", "River Team")
        capture("Song editor")
        app.collectionViews.buttons["Chords"].tap()
        app.buttons["chordWord-0-2"].tap()
        fill("Type a chord", "D/F#")
        app.keyboards.buttons["Done"].tap()
        XCTAssertEqual(app.buttons["chordWord-0-2"].value as? String, "D/F#")
        capture("Chord on a word")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        save.tap()
        XCTAssertTrue(app.navigationBars[name].waitForExistence(timeout: 5))

        app.terminate()
        app.launch()
        app.tabBars.buttons["Songs"].tap()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch.tap()
        app.buttons["Words"].tap()
        XCTAssertEqual(app.staticTexts.matching(NSPredicate(format: "label == %@", "Light the road")).count, 2)
        XCTAssertTrue(app.staticTexts["River Team"].exists)
        app.buttons["Edit song"].tap()
        app.collectionViews.buttons["Chords"].tap()
        app.buttons["chordWord-0-2"].tap()
        app.buttons["Remove"].tap()
        let cleared = app.buttons["chordWord-0-2"]
        let gone = NSPredicate(format: "value == %@", "No chord")
        let clearedChord = expectation(for: gone, evaluatedWith: cleared)
        wait(for: [clearedChord], timeout: 3)
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.buttons["Save"].tap()
        XCTAssertTrue(app.staticTexts["No chords for this song"].waitForExistence(timeout: 5))
    }

    func testNumberPaletteAdvancesAndSkipsARepeat() throws {
        let name = "Numbers \(UUID().uuidString.prefix(6))"
        app.buttons["New song"].tap()
        fill("Song title", name)
        fill("Song words", "[Verse 1]\nCarry the lantern\n[Chorus]\nLight the road")
        app.collectionViews.buttons["Chords"].tap()
        app.buttons["chordWord-0-0"].tap()
        XCTAssertTrue(app.buttons["Pick a key"].waitForExistence(timeout: 2))
        for _ in 0..<4 { app.buttons["chord-1"].tap() }
        XCTAssertEqual(app.buttons["chordWord-0-0"].value as? String, "1")
        XCTAssertEqual(app.buttons["chordWord-0-1"].value as? String, "No chord")
        XCTAssertEqual(app.buttons["chordWord-0-2"].value as? String, "No chord")
        XCTAssertEqual(app.buttons["chordWord-1-0"].value as? String, "1")
        app.buttons["Pick a key"].tap()
        app.buttons["C"].tap()
        XCTAssertEqual(app.buttons["chordWord-0-0"].value as? String, "C")
        XCTAssertEqual(app.buttons["chordWord-1-0"].value as? String, "C")
        XCTAssertTrue(app.buttons["chord-C"].waitForExistence(timeout: 2))
    }

    func testPastingLyricsIntoAnEmptySongSplitsSlides() throws {
        let name = "Harbour \(UUID().uuidString.prefix(6))"
        let lyrics = """
        Morning light across the water
        Calls the boats in from the bay
        Every lantern on the harbour
        Burns until the break of day

        We will sing until the morning
        We will sing the whole night through

        Evening wind along the headland
        Turns the grasses toward the sea
        Every window on the hillside
        Keeps a little light for me

        We will sing until the morning
        We will sing the whole night through

        Hold the light and do not fear
        Dawn is nearer than it seems

        We will sing until the morning
        We will sing the whole night through
        """
        app.buttons["New song"].tap()
        fill("Song title", name)
        paste("Song words", lyrics)
        let words = textField("Song words")
        // The field's accessibility value is only the start of a long paste.
        let split = NSPredicate(format: "value CONTAINS %@", "[Verse 1]")
        let showed = expectation(for: split, evaluatedWith: words)
        let outcome = XCTWaiter.wait(for: [showed], timeout: 4)
        let value = (words.value as? String) ?? ""
        XCTAssertEqual(outcome, .completed, "Field was: \(value.prefix(240))")
        app.buttons["Save"].tap()
        XCTAssertTrue(app.navigationBars[name].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Chorus"].waitForExistence(timeout: 3))
        XCTAssertTrue(app.staticTexts["Bridge"].exists)
        XCTAssertTrue(app.staticTexts["Verse 1"].exists)
        XCTAssertTrue(app.staticTexts["Verse 2"].exists)
        XCTAssertGreaterThanOrEqual(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "We will sing until the morning")).count, 3)
        capture("Pasted song")
    }

    /// Two songs in keys a step apart: the first suggests the second in its
    /// own key, and a tap opens it there without changing the song.
    func testASongSuggestsWhatFitsNext() {
        let run = UUID().uuidString.prefix(6)
        let first = "Harvest \(run)", second = "Orchard \(run)"
        song(second, in: "D")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        song(first, in: "C")
        XCTAssertTrue(app.staticTexts["Fits next"].waitForExistence(timeout: 5))
        let fit = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", second)).firstMatch
        XCTAssertTrue(fit.label.contains("Play in C (-2)"), fit.label)
        capture("Fits next under a song")
        fit.tap()
        XCTAssertTrue(app.navigationBars[second].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Previewing in C. Chords written in D"].exists)
        capture("Opened in the suggested key")
    }

    func testCancellingNeverCreatesTheDraft() {
        let name = "Unkept \(UUID().uuidString.prefix(6))"
        app.buttons["New song"].tap()
        fill("Song title", name)
        app.navigationBars.buttons["Cancel"].tap()
        app.buttons["Discard changes"].tap()
        XCTAssertTrue(app.navigationBars["Songs"].waitForExistence(timeout: 3))
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch.exists)
    }

    /// Makes a song with one chord in `key`, and leaves it open.
    private func song(_ name: String, in key: String) {
        app.buttons["New song"].tap()
        fill("Song title", name)
        fill("Song words", "[Verse 1]\nCarry the lantern")
        app.collectionViews.buttons["Chords"].tap()
        app.buttons["chordWord-0-0"].tap()
        app.buttons["Pick a key"].tap()
        app.buttons[key].tap()
        app.buttons["chord-\(key)"].tap()
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.buttons["Save"].tap()
        XCTAssertTrue(app.navigationBars[name].waitForExistence(timeout: 5))
    }

    private func textField(_ label: String, required: Bool = true) -> XCUIElement {
        let field = app.descendants(matching: .any).matching(NSPredicate(
            format: "(elementType == %d OR elementType == %d) AND (label == %@ OR placeholderValue == %@)",
            XCUIElement.ElementType.textField.rawValue, XCUIElement.ElementType.textView.rawValue, label, label
        )).firstMatch
        if required { XCTAssertTrue(field.waitForExistence(timeout: 3), "Missing field: \(label)") }
        return field
    }

    private func fill(_ label: String, _ text: String) {
        let field = textField(label)
        field.tap()
        field.typeText(text)
    }

    private func paste(_ label: String, _ text: String) {
        UIPasteboard.general.string = text
        let field = textField(label)
        field.tap()
        field.press(forDuration: 1.2)
        let menu = app.menuItems["Paste"]
        let button = app.buttons["Paste"]
        if menu.waitForExistence(timeout: 3) {
            menu.tap()
        } else {
            XCTAssertTrue(button.waitForExistence(timeout: 2), "No Paste control")
            button.tap()
        }
    }

    private func capture(_ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
