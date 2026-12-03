import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

// 앱 프로세스에서 돌아야 카드를 바꿀 수 있어 `LiveActivityIntent` 를 쓴다(앱과 위젯 확장에 함께 컴파일).
@available(iOS 17.0, *)
struct ScheduleRespondIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "잠금화면에서 참석 응답"
    static let isDiscoverable = false
    @Parameter(title: "일정") var scheduleID: String
    @Parameter(title: "세션") var revision: String
    @Parameter(title: "참석") var going: Bool
    init() {}
    init(id: String, revision: String, going: Bool) { self.scheduleID = id; self.revision = revision; self.going = going }
    func perform() async throws -> some IntentResult {
        guard let card = ScheduleActivityCommands.state(scheduleID: scheduleID) else { return .result() }
        var state = card.state
        do {
            state.saved = try await WidgetService(store: WidgetStore(), api: WidgetAPI()).respondFromCard(id: scheduleID, going: going, revision: revision)
            state.kind = .answered
            state.answeredAt = WidgetFormat.now
            state.reopened = false
            state.failed = false
        } catch { state.failed = true }
        await ScheduleActivityCommands.update(id: card.id, state: state)
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}

@available(iOS 17.0, *)
struct ScheduleReopenIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "참석 응답 다시 선택"
    static let isDiscoverable = false
    @Parameter(title: "일정") var scheduleID: String
    init() {}
    init(id: String) { self.scheduleID = id }
    func perform() async throws -> some IntentResult {
        guard let card = ScheduleActivityCommands.state(scheduleID: scheduleID) else { return .result() }
        var state = card.state
        state.kind = .pending
        state.reopened = true
        state.saved = nil
        await ScheduleActivityCommands.update(id: card.id, state: state)
        return .result()
    }
}

private let amber = Color(red: 1, green: 194 / 255, blue: 102 / 255)
private let mint = Color(red: 111 / 255, green: 224 / 255, blue: 168 / 255)
private let sky = Color(red: 156 / 255, green: 196 / 255, blue: 1)

@available(iOS 16.2, *)
struct ScheduleActivityBoard: View {
    let state: ScheduleCardState
    var revision = ""
    var stale = false
    var island = false
    private var head: (String, Color) {
        switch state.kind {
        case .pending: return ("응답 대기", amber)
        case .answered: return ("응답 완료", mint)
        case .next: return ("다음 일정", sky)
        }
    }
    private var when: String {
        let day = WidgetFormat.dayWord(state.startAt, now: WidgetFormat.now)
        return (day == "오늘" ? "" : day + " ") + WidgetFormat.clock(state.startAt) + " " + state.title
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(head.0).font(.system(size: 12, weight: .bold)).foregroundStyle(head.1).fixedSize()
                Spacer(minLength: 0)
                if state.kind == .pending { remaining }
            }
            switch state.kind {
            case .pending: pending
            case .answered: answered
            case .next: next
            }
        }.foregroundStyle(.white)
            // 상대 시각(남은 시간)이 영어로 나오지 않게 한다 — 앱에 한국어 로캘 리소스가 없다.
            .environment(\.locale, Locale(identifier: "ko_KR"))
    }
    @ViewBuilder private var remaining: some View {
        Group {
            if stale { Text("마감됐어요") }
            // 앱을 열지 않아도 남은 시간이 흐르도록 시스템 상대 시각을 쓴다.
            else { Text(WidgetFormat.date(state.deadline), style: .relative) + Text(" 남았어요") }
        }.font(.system(size: 11, weight: .bold)).foregroundStyle(.white.opacity(0.7)).multilineTextAlignment(.trailing).lineLimit(1)
    }
    @ViewBuilder private var pending: some View {
        HStack(spacing: 8) {
            Text([when, state.placeName].filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.system(size: 16, weight: .heavy)).lineLimit(2).minimumScaleFactor(0.8)
            Spacer(minLength: 0)
            if state.capacity > 0 {
                ZStack {
                    Circle().stroke(.white.opacity(0.3), lineWidth: 4)
                    Circle().trim(from: 0, to: min(1, CGFloat(state.goingCount) / CGFloat(state.capacity))).stroke(.white, lineWidth: 4).rotationEffect(.degrees(-90))
                    (Text("\(state.goingCount)").font(.system(size: 12, weight: .heavy)) + Text("/\(state.capacity)").font(.system(size: 8, weight: .bold)))
                }.frame(width: 34, height: 34).padding(.trailing, 2)
            }
        }
        if state.failed { Text("저장하지 못했어요. 앱에서 응답해 주세요").font(.system(size: 11, weight: .bold)).foregroundStyle(amber) }
        if !stale {
            if #available(iOS 17.0, *) {
                HStack(spacing: 8) { answer(going: true); answer(going: false) }
            } else { Text("앱에서 참석 여부를 알려주세요").font(.caption) }
        }
    }
    @available(iOS 17.0, *) private func answer(going: Bool) -> some View {
        Button(intent: ScheduleRespondIntent(id: state.scheduleID, revision: revision, going: going)) {
            Text(going ? "참석" : "불참").font(.system(size: 16, weight: .bold)).frame(maxWidth: .infinity, minHeight: island ? 34 : 42)
                .background(going ? Color(red: 49 / 255, green: 130 / 255, blue: 246 / 255) : .white.opacity(0.18), in: RoundedRectangle(cornerRadius: 14))
        }.buttonStyle(.plain)
    }
    @ViewBuilder private var answered: some View {
        Text("✓ " + state.savedMessage).font(.system(size: 16, weight: .heavy)).foregroundStyle(mint).lineLimit(2)
        if !stale, #available(iOS 17.0, *) {
            Button(intent: ScheduleReopenIntent(id: state.scheduleID)) {
                Text("다시 선택").font(.system(size: 12, weight: .bold)).padding(.horizontal, 14).frame(minHeight: 30)
                    .background(.white.opacity(0.18), in: RoundedRectangle(cornerRadius: 12))
            }.buttonStyle(.plain)
        }
    }
    @ViewBuilder private var next: some View {
        HStack(spacing: 8) {
            Text(WidgetFormat.clock(state.startAt) + " " + state.title).font(.system(size: 16, weight: .heavy)).lineLimit(2).minimumScaleFactor(0.8)
            Spacer(minLength: 0)
            Text(WidgetFormat.dDay(state.startAt, now: WidgetFormat.now)).font(.system(size: island ? 24 : 30, weight: .black)).fixedSize()
        }
        let foot = [state.competitionName, state.placeName].filter { !$0.isEmpty }.joined(separator: " · ")
        if stale { Text("시작 시간이 지났어요").font(.caption).opacity(0.78) }
        else if !foot.isEmpty { Text(foot).font(.caption).opacity(0.78).lineLimit(1) }
    }
}

@available(iOS 16.2, *)
struct ScheduleLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: ScheduleActivityAttributes.self) { context in
            ScheduleActivityBoard(state: context.state, revision: context.attributes.revision, stale: context.isStale)
                .padding(.horizontal, 16).padding(.vertical, 14)
                .activityBackgroundTint(Color(red: 20 / 255, green: 24 / 255, blue: 40 / 255).opacity(0.75))
                .activitySystemActionForegroundColor(.white)
                .widgetURL(WidgetEnvironment.current.origin.appendingPathComponent("my/schedule"))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.bottom) {
                    ScheduleActivityBoard(state: context.state, revision: context.attributes.revision, stale: context.isStale, island: true)
                }
            } compactLeading: {
                Text(context.state.kind == .next ? "일정" : context.state.kind == .answered ? "완료" : "응답")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(context.state.kind == .next ? sky : context.state.kind == .answered ? mint : amber)
            } compactTrailing: {
                Text(WidgetFormat.clock(context.state.startAt)).font(.system(size: 14, weight: .heavy)).monospacedDigit()
            } minimal: {
                Image(systemName: context.state.kind == .answered ? "checkmark" : "calendar").foregroundStyle(.white)
            }
            .keylineTint(.white)
            .widgetURL(WidgetEnvironment.current.origin.appendingPathComponent("my/schedule"))
        }
    }
}
