import XCTest

/// Pins the cold-launch policy so a terminated app reopens at `/home` unless an explicit
/// deep link arrived during launch, and clears the legacy persisted session key cleanly.
final class ColdLaunchPolicyTests: XCTestCase {

    func testDefaultsToHomeWhenNoPendingRouteExists() {
        XCTAssertEqual(ColdLaunchPolicy.initialRoute(pendingRoute: nil), "/home")
    }

    func testUsesPendingRouteForColdLaunchDeepLink() {
        XCTAssertEqual(
            ColdLaunchPolicy.initialRoute(pendingRoute: "/my/inquiries/42"),
            "/my/inquiries/42")
    }

    func testSanitizesUnsafePendingRouteToFallback() {
        for candidate in ["https://attacker.example/x", "//evil.example/x", ""] {
            XCTAssertEqual(
                ColdLaunchPolicy.initialRoute(pendingRoute: candidate),
                DeepLinkRoute.fallback,
                "expected \(candidate) to fall back")
        }
    }

    func testClearLegacySessionRemovesOldKeyOnly() throws {
        let suiteName = "kr.co.teameet.tests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
        defer { defaults.removePersistentDomain(forName: suiteName) }

        defaults.set(Data("legacy".utf8), forKey: ColdLaunchPolicy.legacySessionDefaultsKey)
        defaults.set("value", forKey: "keep.me")

        ColdLaunchPolicy.clearLegacySession(in: defaults)

        XCTAssertNil(defaults.object(forKey: ColdLaunchPolicy.legacySessionDefaultsKey))
        XCTAssertEqual(defaults.string(forKey: "keep.me"), "value")
    }
}
