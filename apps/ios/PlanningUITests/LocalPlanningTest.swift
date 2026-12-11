import XCTest

/// Keep these workflows in the simulator's own library. An organization
/// test uses the local test server separately.
class LocalPlanningTest: XCTestCase {
    let app = XCUIApplication()

    override func setUpWithError() throws {
        continueAfterFailure = false
        addUIInterruptionMonitor(withDescription: "Nearby permission") { alert in
            let deny = alert.buttons.matching(NSPredicate(format: "label IN %@", ["Don’t Allow", "Don't Allow"])).firstMatch
            guard deny.exists else { return false }
            deny.tap()
            return true
        }
        app.launch()
        tab("Account").tap()
        try XCTSkipUnless(app.buttons["Sign in"].exists, "Use a signed-out test simulator.")
    }

    /// A tab: in the tab bar on iPhone, in the row of tabs at the top on iPad.
    func tab(_ name: String) -> XCUIElement {
        let bar = app.tabBars.buttons[name]
        return bar.exists ? bar : app.buttons.matching(identifier: name).firstMatch
    }
}
