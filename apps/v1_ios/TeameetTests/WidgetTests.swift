import XCTest

final class WidgetTests: XCTestCase {
    let now = WidgetFormat.parseDate("2026-11-27T03:00:00Z")
    func testRemainingAndroidValues() {
        XCTAssertEqual(WidgetFormat.remaining(now + 40 * 60000, now: now), "40분 남았어요")
        XCTAssertEqual(WidgetFormat.remaining(now + 10000, now: now), "1분 남았어요")
        XCTAssertEqual(WidgetFormat.remaining(now + 3 * 3600000 + 59 * 60000, now: now), "3시간 남았어요")
        XCTAssertEqual(WidgetFormat.remaining(now + 49 * 3600000, now: now), "2일 남았어요")
        XCTAssertEqual(WidgetFormat.remaining(now - 1, now: now), "마감됐어요")
    }
    func testSeoulDatesAndroidValues() {
        XCTAssertEqual(WidgetFormat.dayWord(WidgetFormat.parseDate("2026-11-27T14:30:00Z"), now: now), "오늘")
        XCTAssertEqual(WidgetFormat.dayWord(WidgetFormat.parseDate("2026-11-27T15:10:00Z"), now: now), "내일")
        XCTAssertEqual(WidgetFormat.dayWord(WidgetFormat.parseDate("2026-12-01T10:00:00Z"), now: now), "12/1(화)")
        XCTAssertEqual(WidgetFormat.clock(WidgetFormat.parseDate("2026-11-27T10:05:00Z")), "19:05")
        XCTAssertEqual([1,2,3].map(WidgetFormat.periodName), ["전반", "후반", "3구간"])
    }
    func testElapsedAndroidValues() {
        var p = WidgetModel.Period(startedAt: now - 20 * 60000)
        XCTAssertEqual(WidgetFormat.elapsedMs(p, now: now), 20 * 60000)
        p.pausedMs = 60000
        XCTAssertEqual(WidgetFormat.elapsedMs(p, now: now), 19 * 60000)
        p.pausedMs = 0; p.pausedAt = now - 5 * 60000
        XCTAssertEqual(WidgetFormat.elapsedMs(p, now: now), 15 * 60000)
        XCTAssertEqual(WidgetFormat.elapsedMs(nil, now: now), -1)
        XCTAssertEqual(WidgetFormat.minuteMark(12 * 60000 + 59000), "12'")
        XCTAssertEqual(WidgetFormat.restFor(now - 8 * 60000 - 5000, now: now), "8분째 휴식")
    }
    func testPriorityAndroidValues() {
        let p = WidgetModel.Schedule(scheduleId: "p", startAt: now + 3 * 3600000, canRespond: true)
        let s = WidgetModel.Schedule(scheduleId: "s", startAt: now + 4 * 3600000)
        var m = WidgetModel(live: [.init(state: "LIVE")], pending: [p], schedules: [s])
        XCTAssertEqual(WidgetPlan.of(m, now: now).kind, .live)
        m.live[0].state = "ENDED"
        XCTAssertEqual(WidgetPlan.of(m, now: now).kind, .live)
        m.live = []
        XCTAssertEqual(WidgetPlan.of(m, now: now).kind, .pending)
        m.pending[0].canRespond = false
        XCTAssertEqual(WidgetPlan.of(m, now: now).kind, .schedule)
        m.schedules = []
        XCTAssertEqual(WidgetPlan.of(m, now: now).kind, .empty)
    }
    func testNextDaySkipsSameDay() {
        let schedules = [8, 10, 31].map { WidgetModel.Schedule(scheduleId: String($0), startAt: now + Int64($0) * 3600000) }
        XCTAssertEqual(WidgetPlan.of(.init(schedules: schedules), now: now).tomorrow?.scheduleId, "31")
        XCTAssertNil(WidgetPlan.of(.init(schedules: [schedules[0]]), now: now).tomorrow)
    }
    func testNullPrivacyAndSparseAndroidValues() throws {
        let m = try WidgetModel.parse(Data(#"{"data":{"live":[{"gameId":"g","teamName":"a","state":"LIVE","score":null}],"pending":[{}],"schedules":null}}"#.utf8))
        XCTAssertNil(m.live[0].score)
        XCTAssertEqual(m.pending[0].startAt, -1)
        XCTAssertFalse(m.pending[0].canRespond)
        XCTAssertThrowsError(try WidgetModel.parse(Data("<html>502</html>".utf8)))
    }
    func testCacheBoundaryAndLogoutRace() throws {
        let group = "WidgetTests." + UUID().uuidString
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(group)
        let store = WidgetStore(group: group, directory: dir)
        defer { UserDefaults(suiteName: group)?.removePersistentDomain(forName: group); try? FileManager.default.removeItem(at: dir) }
        let a = try store.transition(owner: "account-a").state
        XCTAssertTrue(try store.update(revision: a.revision) { $0.token = "test-only-placeholder"; $0.model = .init(); $0.updatedAt = now })
        let cached = try store.read()
        XCTAssertTrue(WidgetStore.usable(cached, now: now + WidgetStore.cacheLifetime - 1))
        XCTAssertFalse(WidgetStore.usable(cached, now: now + WidgetStore.cacheLifetime))
        _ = try store.transition(owner: nil)
        XCTAssertFalse(try store.update(revision: a.revision) { $0.model = .init() })
        XCTAssertNil(try store.read().token)
        XCTAssertNil(try store.read().model)
    }
    /// 같은 앱 그룹 폴더를 가리키는 두 저장소(앱·위젯 프로세스)는 서로의 쓰기를 보고, 처음 읽을 때는 빈 상태에서 같은 세션 번호를 유지한다.
    func testStoreSharesStateAcrossInstancesAndStartsEmpty() throws {
        let group = "WidgetTests." + UUID().uuidString
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(group)
        defer { try? FileManager.default.removeItem(at: dir) }
        let app = WidgetStore(group: group, directory: dir)
        let widget = WidgetStore(group: group, directory: dir)
        let first = try app.read()
        XCTAssertNil(first.token)
        XCTAssertEqual(try widget.read().revision, first.revision)
        XCTAssertTrue(try app.update(revision: first.revision) { $0.token = "test-only-placeholder"; $0.model = .init(); $0.updatedAt = now })
        XCTAssertEqual(try widget.read().token, "test-only-placeholder")
        XCTAssertTrue(try widget.update(revision: first.revision) { $0.notice = "확인" })
        XCTAssertEqual(try app.read().notice, "확인")
    }
    /// 0.1.9 가 UserDefaults 에 저장한 상태는 첫 읽기에서 파일로 옮겨지고, 옛 값은 지워진다.
    func testStoreMigratesLegacyDefaultsOnce() throws {
        let group = "WidgetTests." + UUID().uuidString
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(group)
        let defaults = try XCTUnwrap(UserDefaults(suiteName: group))
        defer { defaults.removePersistentDomain(forName: group); try? FileManager.default.removeItem(at: dir) }
        var old = WidgetStore.State(); old.owner = "account-a"; old.token = "test-only-placeholder"
        defaults.set(try JSONEncoder().encode(old), forKey: "widget.state.v1")
        let store = WidgetStore(group: group, directory: dir)
        let migrated = try store.read()
        XCTAssertEqual(migrated.token, "test-only-placeholder")
        XCTAssertEqual(migrated.revision, old.revision)
        XCTAssertNil(defaults.data(forKey: "widget.state.v1"))
        XCTAssertEqual(try WidgetStore(group: group, directory: dir).read().token, "test-only-placeholder")
    }
    /// 파일이 이미 있으면 정상 상태의 read() 는 파일을 다시 쓰지 않고 UserDefaults 도 건드리지 않는다.
    func testStoreReadDoesNotRewriteExistingFileOrTouchLegacyDefaults() throws {
        let group = "WidgetTests." + UUID().uuidString
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(group)
        let defaults = try XCTUnwrap(UserDefaults(suiteName: group))
        defer { defaults.removePersistentDomain(forName: group); try? FileManager.default.removeItem(at: dir) }
        let store = WidgetStore(group: group, directory: dir)
        let first = try store.read()
        let file = dir.appendingPathComponent("widget.state.v1.json")
        let inodeBefore = try XCTUnwrap(FileManager.default.attributesOfItem(atPath: file.path)[.systemFileNumber] as? NSNumber)
        let sentinel = Data("sentinel".utf8)
        defaults.set(sentinel, forKey: "widget.state.v1")
        let second = try store.read()
        let inodeAfter = try XCTUnwrap(FileManager.default.attributesOfItem(atPath: file.path)[.systemFileNumber] as? NSNumber)
        XCTAssertEqual(second.revision, first.revision)
        XCTAssertEqual(inodeAfter, inodeBefore)
        XCTAssertEqual(defaults.data(forKey: "widget.state.v1"), sentinel)
    }
    /// 손상된 0.1.9 UserDefaults 값이 남아 있어도 크래시 없이 빈 상태로 초기화하고 옛 키를 정리한다.
    func testStoreMigrationHandlesCorruptLegacyDefaultsAndCleansUp() throws {
        let group = "WidgetTests." + UUID().uuidString
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(group)
        let defaults = try XCTUnwrap(UserDefaults(suiteName: group))
        defer { defaults.removePersistentDomain(forName: group); try? FileManager.default.removeItem(at: dir) }
        defaults.set(Data("not-json".utf8), forKey: "widget.state.v1")
        let store = WidgetStore(group: group, directory: dir)
        let state = try store.read()
        XCTAssertNil(state.token)
        XCTAssertTrue(FileManager.default.fileExists(atPath: dir.appendingPathComponent("widget.state.v1.json").path))
        XCTAssertNil(defaults.object(forKey: "widget.state.v1"))
    }
    /// 0.1.9 -> 0.1.10 직후 첫 호출이 transition(owner:) 이어도 옛 토큰을 oldToken 으로 돌려줘 서버 폐기를 누락하지 않는다.
    func testStoreTransitionMigratesAndReturnsLegacyTokenForRevocation() throws {
        let group = "WidgetTests." + UUID().uuidString
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(group)
        let defaults = try XCTUnwrap(UserDefaults(suiteName: group))
        defer { defaults.removePersistentDomain(forName: group); try? FileManager.default.removeItem(at: dir) }
        var old = WidgetStore.State(); old.owner = "account-a"; old.token = "legacy-token-placeholder"
        defaults.set(try JSONEncoder().encode(old), forKey: "widget.state.v1")
        let store = WidgetStore(group: group, directory: dir)
        let result = try store.transition(owner: "account-b")
        XCTAssertEqual(result.oldToken, "legacy-token-placeholder")
        XCTAssertEqual(result.state.owner, "account-b")
        XCTAssertNil(result.state.token)
        XCTAssertNil(defaults.object(forKey: "widget.state.v1"))
    }
    func testAnsweredMovesScheduleOutOfPendingAndKeepsSavedStatus() {
        let p = WidgetModel.Schedule(scheduleId: "p", canRespond: true)
        let other = WidgetModel.Schedule(scheduleId: "o", canRespond: true)
        let m = WidgetModel(pendingCount: 2, pending: [p, other], schedules: [p])
        let next = m.answered("p", status: "WAITLISTED")
        XCTAssertEqual(next.pending.map(\.scheduleId), ["o"])
        XCTAssertEqual(next.pendingCount, 1)
        XCTAssertEqual(next.schedules[0].myResponse, "WAITLISTED")
        XCTAssertFalse(next.schedules[0].canRespond)
        XCTAssertEqual(m.answered("missing", status: "GOING"), m)
    }
    func testSavedStatusReadsServerResponseOrFallsBack() {
        XCTAssertEqual(WidgetAPI.savedStatus(Data(#"{"data":{"status":"WAITLISTED"}}"#.utf8), requested: "GOING"), "WAITLISTED")
        XCTAssertEqual(WidgetAPI.savedStatus(Data(#"{"status":"NOT_GOING"}"#.utf8), requested: "NOT_GOING"), "NOT_GOING")
        XCTAssertEqual(WidgetAPI.savedStatus(Data("nope".utf8), requested: "GOING"), "GOING")
        XCTAssertEqual(WidgetAPI.savedStatus(Data(#"{"data":{}}"#.utf8), requested: "GOING"), "GOING")
    }
}

final class WidgetFollowupTests: XCTestCase {
    func testLogoPriorityDeduplicationAndCacheLimit() {
        let model = WidgetModel(live: [.init(teamLogoUrl: "/mine", opponentLogoUrl: "/new-opponent")],
                                pending: [.init(teamLogoUrl: "/mine", opponentLogoUrl: "/pending")],
                                schedules: (0..<20).map { .init(teamLogoUrl: "/\($0)") })
        XCTAssertEqual(WidgetLogoPolicy.paths(model: model, limit: 4) { $0 == "/mine" }, ["/new-opponent", "/pending", "/0", "/1"])
        XCTAssertEqual(WidgetLogoPolicy.paths(model: model, limit: 0) { _ in false }, [])
        XCTAssertEqual(WidgetLogoPolicy.paths(model: model, limit: 100) { _ in false }.count, 20)
    }
    func testBudgetCancelsSlowBatch() async {
        let cancelled = expectation(description: "Timed-out batch cancels its network session")
        cancelled.assertForOverFulfill = false
        let clock = ContinuousClock()
        let start = clock.now
        await WidgetFetchBudget.run(timeout: .milliseconds(20), cancel: { cancelled.fulfill() }) {
            do { try await Task.sleep(for: .seconds(10)) } catch { return }
            XCTFail("Slow operation must be cancelled")
        }
        await fulfillment(of: [cancelled], timeout: 1)
        XCTAssertLessThan(start.duration(to: clock.now), .seconds(1))
    }
    func testLockScreenPriorityAndPrivacy() {
        let now: Int64 = 2_000_000
        let game = WidgetModel.Live(teamName: "한강 로버스", opponentName: "마포 레인저스", score: nil)
        let model = WidgetModel(generatedAt: now, live: [game], pending: [.init(title: "팀 훈련", canRespond: true)])
        let plan = WidgetPresentation.plan(model, updatedAt: now, now: now)
        XCTAssertEqual(plan.kind, .live)
        XCTAssertEqual(WidgetPresentation.inline(plan, now: now), "● 한강 —:— 마포")
        var waiting = model
        waiting.live = []
        XCTAssertEqual(WidgetPresentation.inline(WidgetPresentation.plan(waiting, updatedAt: now, now: now), now: now), "응답 대기 1건 · 팀 훈련")
        var ended = model
        ended.live[0].state = "ENDED"
        XCTAssertEqual(WidgetPresentation.liveStatus(ended.live[0]), "종료")
        XCTAssertEqual(WidgetPresentation.plan(ended, updatedAt: now, now: now + 900_000).kind, .pending)
        ended.live[0].period = .init(phase: "HALFTIME")
        ended.live[0].state = "LIVE"
        XCTAssertEqual(WidgetPresentation.liveStatus(ended.live[0]), "하프타임")
    }
    func testStorageFailureIsDistinguishedFromBadResponse() {
        XCTAssertNotEqual(WidgetFailure.storage("앱 그룹 폴더").localizedDescription, WidgetFailure.invalidResponse.localizedDescription)
        XCTAssertTrue(WidgetFailure.storage("저장 확인").localizedDescription.contains("저장 확인"))
    }
}

final class WidgetStatsTests: XCTestCase {
    func testStatsParseAndDefaultToNilWhenAbsent() throws {
        let m = try WidgetModel.parse(Data(#"{"data":{"live":[{"gameId":"g","teamName":"a","state":"LIVE","stats":{"fouls":{"mine":3,"opponent":4},"yellow":{"mine":1,"opponent":0},"red":{"mine":0,"opponent":2}}},{"gameId":"h","teamName":"b"}]}}"#.utf8))
        XCTAssertEqual(m.live[0].stats?.fouls, .init(mine: 3, opponent: 4))
        XCTAssertEqual(m.live[0].stats?.red.opponent, 2)
        XCTAssertNil(m.live[1].stats)
    }
}
