import XCTest

final class ScheduleCardPolicyTests: XCTestCase {
    private let now: Int64 = 1_800_000_000_000
    private let hour: Int64 = 3_600_000
    private func schedule(_ id: String, start: Int64, deadline: Int64) -> WidgetModel.Schedule {
        .init(scheduleId: id, title: "팀 훈련", startAt: now + start, endAt: now + start + hour, rsvpDeadlineAt: now + deadline, canRespond: true)
    }
    func testWaitingCardOnlyWithinEightHoursOfDeadline() {
        XCTAssertNil(ScheduleCardPolicy.pick(.init(pending: [schedule("p", start: 20 * hour, deadline: 9 * hour)]), now: now))
        XCTAssertEqual(ScheduleCardPolicy.pick(.init(pending: [schedule("p", start: 20 * hour, deadline: 7 * hour)]), now: now)?.key, "rsvp:p")
    }
    func testNextCardOnlyWithinThreeHoursAndNotWhenDeclined() {
        XCTAssertNil(ScheduleCardPolicy.pick(.init(schedules: [schedule("s", start: 4 * hour, deadline: 0)]), now: now))
        var soon = schedule("s", start: 2 * hour, deadline: 0)
        XCTAssertEqual(ScheduleCardPolicy.pick(.init(schedules: [soon]), now: now)?.kind, .next)
        soon.myResponse = "NOT_GOING"
        XCTAssertNil(ScheduleCardPolicy.pick(.init(schedules: [soon]), now: now))
    }
    func testGameComesFirst() {
        let model = WidgetModel(live: [.init(gameId: "g")], pending: [schedule("p", start: 5 * hour, deadline: 2 * hour)])
        XCTAssertNil(ScheduleCardPolicy.pick(model, now: now))
    }
    func testAnswerIsHeldForFifteenMinutesAndReopenedUntilDeadline() {
        var state = ScheduleCardState(kind: .answered, schedule: schedule("p", start: 20 * hour, deadline: 7 * hour))
        state.answeredAt = now
        XCTAssertTrue(ScheduleCardPolicy.holds(state, now: now))
        XCTAssertFalse(ScheduleCardPolicy.holds(state, now: now + ScheduleCardPolicy.answeredKeepMs))
        state.kind = .pending
        state.reopened = true
        XCTAssertTrue(ScheduleCardPolicy.holds(state, now: now + hour))
        XCTAssertFalse(ScheduleCardPolicy.holds(state, now: now + 8 * hour))
    }
}
