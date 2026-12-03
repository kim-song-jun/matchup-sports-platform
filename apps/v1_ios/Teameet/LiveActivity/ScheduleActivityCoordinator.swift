import ActivityKit
import Foundation

/// 일정 카드는 앱이 앞에 있을 때만 시작한다. 갱신·정리는 `MatchActivityCoordinator.refresh` 가 부를 때 함께 한다.
@available(iOS 16.2, *)
@MainActor
final class ScheduleActivityCoordinator {
    static let shared = ScheduleActivityCoordinator()
    /// 한 번 띄운 카드 — 밀어 닫았거나 시스템이 거둔 카드를 다시 만들지 않는다.
    private let key = "teameet.schedule-cards.v1"

    func sync(model: WidgetModel, revision: String, allowStart: Bool) async {
        let now = WidgetFormat.now
        let blocked = ScheduleCardPolicy.blockedByGame(model, now: now)
        var desired = blocked ? nil : ScheduleCardPolicy.pick(model, now: now)
        var kept = false
        for activity in Activity<ScheduleActivityAttributes>.activities {
            let id = activity.id, state = activity.content.state
            let running = activity.activityState == .active || activity.activityState == .stale
            if !running || activity.attributes.revision != revision || blocked || kept { await ScheduleActivityCommands.end(id: id); continue }
            if ScheduleCardPolicy.holds(state, now: now) { kept = true; desired = nil; continue }
            if let next = desired, next.key == state.key, state.kind != .answered {
                await ScheduleActivityCommands.update(id: id, state: next)
                kept = true
                desired = nil
            } else { await ScheduleActivityCommands.end(id: id) }
        }
        guard !kept, let state = desired, allowStart, ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        var started = UserDefaults.standard.stringArray(forKey: key) ?? []
        let mark = revision + "|" + state.key
        guard !started.contains(mark) else { return }
        // 시작하지 못해도 다음에 다시 시도한다.
        guard (try? Activity.request(attributes: ScheduleActivityAttributes(revision: revision),
                                     content: ScheduleActivityCommands.content(state), pushType: nil)) != nil else { return }
        started.append(mark)
        UserDefaults.standard.set(Array(started.suffix(40)), forKey: key)
    }

    func removeAll(keeping revision: String? = nil) async {
        for activity in Activity<ScheduleActivityAttributes>.activities where activity.attributes.revision != revision {
            await ScheduleActivityCommands.end(id: activity.id)
        }
    }
}
