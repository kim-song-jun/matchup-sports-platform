#if DEBUG
import ActivityKit
import SwiftUI

/// `--schedule-activity-preview [--activity-autostart] pending|answered|next` — 고정 샘플. 서버를 부르지 않는다.
@available(iOS 16.2, *)
struct ScheduleActivityPreview: View {
    private var state: ScheduleCardState {
        let kind = ScheduleCardState.Kind(rawValue: ProcessInfo.processInfo.arguments.last ?? "") ?? .pending
        let now = WidgetFormat.now
        let next = kind == .next
        let schedule = WidgetModel.Schedule(scheduleId: "debug-schedule", title: "팀 훈련", startAt: now + 7_200_000, endAt: now + 14_400_000,
            rsvpDeadlineAt: now + 10_900_000, placeName: next ? "한강 풋살장" : "한강 구장", opponentName: next ? "마포 레인저스" : nil,
            competitionName: next ? "서울 나이트 풋살 리그" : nil, goingCount: 8, capacity: 12, canRespond: true)
        var state = ScheduleCardState(kind: kind, schedule: schedule)
        if kind == .answered { state.saved = "GOING"; state.answeredAt = now }
        return state
    }
    var body: some View {
        VStack(spacing: 20) {
            Text("일정 카드 샘플").font(.headline)
            ScheduleActivityBoard(state: state).padding(.horizontal, 16).padding(.vertical, 14)
                .background(Color(red: 20 / 255, green: 24 / 255, blue: 40 / 255), in: RoundedRectangle(cornerRadius: 26))
        }.foregroundStyle(.white).padding()
            .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color(red: 0.05, green: 0.08, blue: 0.18))
            .task {
                for old in Activity<ScheduleActivityAttributes>.activities { await ScheduleActivityCommands.end(id: old.id) }
                if ProcessInfo.processInfo.arguments.contains("--activity-autostart") {
                    _ = try? Activity.request(attributes: ScheduleActivityAttributes(revision: "debug-sample"),
                        content: ScheduleActivityCommands.content(state), pushType: nil)
                }
            }
    }
}
#endif
