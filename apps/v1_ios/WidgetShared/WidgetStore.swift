import Foundation
import Darwin

/// One encoded value in an App Group file. A cross-process file lock and session revision
/// make read/modify/write atomic across the shell, provider and App Intent processes.
struct WidgetStore: Sendable {
    struct State: Codable, Sendable {
        var revision = UUID().uuidString
        var owner: String?
        var token: String?
        var model: WidgetModel?
        var updatedAt: Int64 = -1
        var notice: String?
        var attemptedAt: Int64 = -1
        var refreshAttemptedAt: Int64 = -1
    }
    private static let legacyKey = "widget.state.v1"
    static let cacheLifetime: Int64 = 3 * 60 * 60 * 1000
    let group: String
    let directory: URL
    init(environment: WidgetEnvironment = .current) throws {
        guard let directory = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: environment.group) else {
            throw WidgetFailure.storage("앱 그룹 폴더")
        }
        self.init(group: environment.group, directory: directory)
    }
    init(group: String, directory: URL) { self.group = group; self.directory = directory }
    private func transaction<T>(write: Bool = true, _ change: (inout State) throws -> T) throws -> T {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let fd = open(directory.appendingPathComponent("widget.lock").path, O_CREAT | O_RDWR, S_IRUSR | S_IWUSR)
        guard fd >= 0 else { throw WidgetFailure.storage("잠금 파일") }
        defer { close(fd) }
        guard flock(fd, LOCK_EX) == 0 else { throw WidgetFailure.storage("잠금") }
        defer { flock(fd, LOCK_UN) }
        // 상태는 앱 그룹 폴더의 파일 하나다. 예전에는 앱 그룹 UserDefaults 에 넣고 `synchronize()` 의 반환값을 확인했는데,
        // 그 값은 신뢰할 수 없어서(실기기에서 폴더·잠금이 모두 열린 뒤에도 false) 위젯이 「저장 확인」에서 막혔다.
        // 파일 쓰기는 실패하면 던지고, 같은 잠금(flock) 안에서 읽고 쓰므로 프로세스 사이에서도 어긋나지 않는다.
        var state = State()
        var fileMissing = false
        var legacyToClean: UserDefaults?
        let file = directory.appendingPathComponent("widget.state.v1.json")
        do { state = try JSONDecoder().decode(State.self, from: Data(contentsOf: file)) }
        catch let error as CocoaError where error.code == .fileReadNoSuchFile || error.code == .fileNoSuchFile {
            fileMissing = true
            // 0.1.9 까지는 앱 그룹 UserDefaults 에 저장했다. 파일이 아직 없을 때만 그 값을 이어받아 토큰·세션을 잃지 않는다.
            if let legacy = UserDefaults(suiteName: group), legacy.object(forKey: Self.legacyKey) != nil {
                if let old = legacy.data(forKey: Self.legacyKey),
                   let migrated = try? JSONDecoder().decode(State.self, from: old) {
                    state = migrated
                }
                legacyToClean = legacy
            }
        }
        let result = try change(&state)
        if write || fileMissing {
            do {
                try JSONEncoder().encode(state).write(
                    to: file,
                    options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
                )
            }
            catch { throw WidgetFailure.storage("저장 확인") }
            legacyToClean?.removeObject(forKey: Self.legacyKey) // 파일 쓰기가 성공한 뒤에만 옛 값을 지운다
        }
        return result
    }
    func read() throws -> State { try transaction(write: false) { $0 } }
    @discardableResult
    func update(revision: String, _ change: (inout State) throws -> Void) throws -> Bool {
        try transaction { state in
            guard state.revision == revision else { return false }
            try change(&state)
            return true
        }
    }
    func transition(owner: String?) throws -> (state: State, oldToken: String?) {
        try transaction { state in
            guard state.owner != owner else { return (state, nil) }
            let token = state.token
            state = State(owner: owner)
            try removeLogos()
            return (state, token)
        }
    }
    func invalidate(revision: String) throws {
        _ = try update(revision: revision) { state in
            // Keep the owner fingerprint: the app can reissue after a 401, but never show
            // another account's cached data while doing so.
            state = State(owner: state.owner)
            try removeLogos()
        }
    }
    private func removeLogos() throws {
        let path = directory.appendingPathComponent("logos")
        if FileManager.default.fileExists(atPath: path.path) { try FileManager.default.removeItem(at: path) }
    }
    static func usable(_ state: State, now: Int64) -> Bool {
        state.token != nil && state.model != nil && state.updatedAt >= 0 && now >= state.updatedAt && now - state.updatedAt < cacheLifetime
    }
}

struct WidgetSnapshot: Sendable {
    var model: WidgetModel?
    var notice: String?
    var updatedAt: Int64 = -1
    var stale = false
    var revision = ""
}
struct WidgetService: Sendable {
    let store: WidgetStore
    let api: WidgetAPI
    func refresh() async -> WidgetSnapshot {
        do {
            let state = try store.read()
            guard let token = state.token else { return WidgetSnapshot(notice: WidgetFailure.signedOut.localizedDescription) }
            do {
                let model = try await api.home(token: token)
                let now = WidgetFormat.now
                guard try store.update(revision: state.revision, { $0.model = model; $0.updatedAt = now; $0.notice = nil }) else {
                    return WidgetSnapshot(notice: WidgetFailure.changedSession.localizedDescription)
                }
                return WidgetSnapshot(model: model, updatedAt: now, revision: state.revision)
            } catch {
                if error as? WidgetFailure == .signedOut {
                    try store.invalidate(revision: state.revision)
                    return WidgetSnapshot(notice: WidgetFailure.signedOut.localizedDescription)
                }
                let message = (error as? WidgetFailure)?.localizedDescription ?? WidgetFailure.invalidResponse.localizedDescription
                guard let current = try? store.read(), current.revision == state.revision else {
                    return WidgetSnapshot(notice: WidgetFailure.changedSession.localizedDescription)
                }
                return WidgetSnapshot(model: WidgetStore.usable(current, now: WidgetFormat.now) ? current.model : nil,
                                      notice: current.notice ?? message, updatedAt: current.updatedAt, stale: true, revision: current.revision)
            }
        } catch { return WidgetSnapshot(notice: ((error as? WidgetFailure) ?? .storage("읽기 \(type(of: error))")).localizedDescription) }
    }
    /// 잠금화면 카드의 응답. 캐시가 낡았거나 일정이 목록에서 빠졌어도(「다시 선택」) 마감·정원 판단은 서버가 한다.
    func respondFromCard(id: String, going: Bool, revision: String) async throws -> String {
        let state = try store.read()
        guard state.revision == revision, let token = state.token else { throw WidgetFailure.changedSession }
        do {
            let saved = try await api.attendance(id: id, going: going, token: token)
            _ = try store.update(revision: revision) { $0.model = $0.model?.answered(id, status: saved); $0.notice = nil }
            _ = await refresh()
            return saved
        } catch {
            if error as? WidgetFailure == .signedOut { try store.invalidate(revision: revision) }
            throw error
        }
    }
    func respond(id: String, going: Bool, revision: String) async throws {
        let state = try store.read()
        guard state.revision == revision, let token = state.token else { throw WidgetFailure.changedSession }
        guard WidgetStore.usable(state, now: WidgetFormat.now),
              (state.model!.pending + state.model!.schedules).contains(where: { $0.scheduleId == id && $0.isRespondable(at: WidgetFormat.now) })
        else { throw WidgetFailure.invalidResponse }
        do {
            let saved = try await api.attendance(id: id, going: going, token: token)
            // Already saved on the server: keep the cache and show the answer now, so a failed refresh below cannot blank the widget.
            guard try store.update(revision: revision, { $0.model = $0.model?.answered(id, status: saved); $0.notice = nil }) else { throw WidgetFailure.changedSession }
            _ = await refresh()
        } catch {
            if error as? WidgetFailure == .signedOut { try store.invalidate(revision: revision) }
            else {
                let message = (error as? WidgetFailure)?.localizedDescription ?? WidgetFailure.transport.localizedDescription
                _ = try store.update(revision: revision) { $0.notice = message }
            }
            throw error
        }
    }
}
