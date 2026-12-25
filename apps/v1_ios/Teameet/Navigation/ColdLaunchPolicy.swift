import Foundation

/// Policy for choosing the route loaded when the iOS shell starts from a cold launch.
///
/// Mirrors Android's `MainActivity` cold-start behavior: a terminated app always reopens
/// at `/home` unless an explicit notification or universal link route arrived during launch.
/// Warm resumes keep the live `WKWebView` untouched in memory.
enum ColdLaunchPolicy {

    static let defaultRoute = "/home"

    /// Key written by builds before session restoration was removed. Cleared on startup so
    /// stale browsing state cannot remain on disk.
    static let legacySessionDefaultsKey = "kr.co.teameet.webshell.session"

    static func initialRoute(pendingRoute: String?) -> String {
        guard let pendingRoute else { return defaultRoute }
        return DeepLinkRoute.safeRoute(pendingRoute)
    }

    static func clearLegacySession(in defaults: UserDefaults) {
        defaults.removeObject(forKey: legacySessionDefaultsKey)
    }
}
