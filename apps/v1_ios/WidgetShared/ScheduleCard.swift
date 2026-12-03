import ActivityKit
import Foundation

/// 경기가 없을 때 잠금화면에 띄우는 응답 대기·응답 완료·다음 일정 카드의 내용.
struct ScheduleCardState: Codable, Hashable, Sendable {
    enum Kind: String, Codable, Sendable { case pending, answered, next }
    var kind: Kind
    var scheduleID: String
    var title: String
    var placeName: String
    var competitionName: String
    var startAt: Int64
    /// 응답 마감(없으면 시작 시각).
    var deadline: Int64
    var goingCount = 0
    var capacity = 0
    /// 서버가 저장한 내 응답.
    var saved: String? = nil
    var answeredAt: Int64 = -1
    /// 「다시 선택」을 눌러 되돌아온 응답 대기 — 목록에서 빠졌어도 마감까지 둔다.
    var reopened = false
    var failed = false

    init(kind: Kind, schedule s: WidgetModel.Schedule) {
        self.kind = kind
        scheduleID = s.scheduleId
        let opponent = kind == .next ? s.opponentName.map { "vs " + $0 } : nil
        title = String((opponent ?? s.title).prefix(80))
        placeName = String((s.placeName ?? "").prefix(80))
        competitionName = String((s.competitionName ?? "").prefix(80))
        startAt = s.startAt
        deadline = ScheduleCardPolicy.deadline(s)
        goingCount = s.goingCount
        capacity = s.capacity
    }
    /// 밀어 닫은 카드를 다시 띄우지 않기 위한 이름.
    var key: String { (kind == .next ? "next:" : "rsvp:") + scheduleID }
    /// 이 시각이 지나면 낡은 카드다.
    var until: Int64 {
        switch kind {
        case .pending: return deadline
        case .answered: return min(deadline, answeredAt + ScheduleCardPolicy.answeredKeepMs)
        case .next: return startAt
        }
    }
    var savedMessage: String {
        switch saved {
        case "GOING": return "참석으로 저장했어요"
        case "NOT_GOING": return "불참으로 저장했어요"
        case "WAITLISTED": return "정원이 차서 대기로 등록했어요"
        default: return "저장했어요"
        }
    }
}

/// Android `ScheduleCardPolicy` 와 같은 규칙: 응답 대기는 마감 8시간 전부터, 다음 일정은 시작 3시간 전부터.
enum ScheduleCardPolicy {
    static let rsvpWindowMs: Int64 = 8 * 60 * 60 * 1000
    static let nextWindowMs: Int64 = 3 * 60 * 60 * 1000
    static let answeredKeepMs: Int64 = 15 * 60 * 1000

    static func deadline(_ s: WidgetModel.Schedule) -> Int64 { s.rsvpDeadlineAt > 0 ? s.rsvpDeadlineAt : s.startAt }

    /// 경기 중(또는 끝난 지 15분 안) 카드가 있으면 일정 카드는 띄우지 않는다.
    static func blockedByGame(_ model: WidgetModel, now: Int64) -> Bool {
        model.live.contains { $0.state != "ENDED" || now - ($0.endedAt ?? now) < MatchActivityLedger.finalDisplayMs }
    }

    static func pick(_ model: WidgetModel, now: Int64) -> ScheduleCardState? {
        if blockedByGame(model, now: now) { return nil }
        if let s = model.pending.first(where: { s in
            let left = deadline(s) - now
            return s.isRespondable(at: now) && left > 0 && left <= rsvpWindowMs
        }) { return ScheduleCardState(kind: .pending, schedule: s) }
        if let s = model.schedules.first(where: { s in
            let left = s.startAt - now
            return left > 0 && left <= nextWindowMs && s.myResponse != "NOT_GOING"
        }) { return ScheduleCardState(kind: .next, schedule: s) }
        return nil
    }

    /// 방금 한 응답과 「다시 선택」 화면은 목록이 바뀌어도 잠시 지킨다.
    static func holds(_ state: ScheduleCardState, now: Int64) -> Bool {
        (state.kind == .answered || state.reopened) && state.until > now
    }
}

@available(iOS 16.2, *)
struct ScheduleActivityAttributes: ActivityAttributes, Sendable {
    typealias ContentState = ScheduleCardState
    /// Non-secret revision, used only to remove a previous session's card.
    let revision: String
}

/// Only Sendable IDs/content cross the actor boundary, as in `MatchActivityCommands`.
@available(iOS 16.2, *)
enum ScheduleActivityCommands {
    static func content(_ state: ScheduleCardState) -> ActivityContent<ScheduleCardState> {
        ActivityContent(state: state, staleDate: WidgetFormat.date(state.until))
    }
    static func state(scheduleID: String) -> (id: String, state: ScheduleCardState)? {
        Activity<ScheduleActivityAttributes>.activities.first { $0.content.state.scheduleID == scheduleID }
            .map { ($0.id, $0.content.state) }
    }
    static func update(id: String, state: ScheduleCardState) async {
        guard let activity = Activity<ScheduleActivityAttributes>.activities.first(where: { $0.id == id }) else { return }
        await activity.update(content(state))
    }
    static func end(id: String) async {
        guard let activity = Activity<ScheduleActivityAttributes>.activities.first(where: { $0.id == id }) else { return }
        await activity.end(nil, dismissalPolicy: .immediate)
    }
}
