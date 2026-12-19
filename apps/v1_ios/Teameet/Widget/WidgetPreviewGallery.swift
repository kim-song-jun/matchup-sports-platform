#if DEBUG
import SwiftUI
import WidgetKit

/// Explicit simulator-only sample gallery. Uses the shipping view, never writes tokens,
/// cache, or attendance. This is visual evidence, not proof of a live API transaction.
struct WidgetPreviewGallery: View {
    /// 실기기와 같은 받기 경로(`WidgetLogos.prefetch`)로 알파의 팀 로고를 임시 저장소에 받아 그린다.
    @State private var logoStore: WidgetStore?
    private static let logos = ("/images/team-logos/team-logo-06.jpg", "/images/team-logos/team-logo-09.jpg")
    private func sample() -> HomeEntry {
        let args = ProcessInfo.processInfo.arguments
        let state = args.last ?? "live"
        let now = WidgetFormat.now
        let schedule = WidgetModel.Schedule(scheduleId: "sample", teamName: "한강 로버스", title: "팀 훈련", type: "TRAINING", startAt: now + 7 * 3600000, rsvpDeadlineAt: now + 3 * 3600000, placeName: "한강 구장", goingCount: 8, capacity: 12, canRespond: true)
        var game = WidgetModel.Live(teamName: "한강 로버스", opponentName: "마포 레인저스", competitionName: state == "teammatch" ? nil : "서울 나이트 풋살 리그", venueName: "한강 풋살장", state: state == "ended" || state == "penalties" ? "ENDED" : state == "paused" ? "PAUSED" : "LIVE", score: .init(mine: 2, opponent: 1), period: .init(number: 2, phase: "RUNNING", startedAt: now - 12 * 60000), stats: .init(fouls: .init(mine: 3, opponent: 4), yellow: .init(mine: 1, opponent: 0), red: .init(mine: 0, opponent: 1)))
        game.teamLogoUrl = Self.logos.0
        game.opponentLogoUrl = Self.logos.1
        if state == "halftime" { game.period?.phase = "HALFTIME"; game.period?.restStartedAt = now - 8 * 60000 }
        if state == "paused" { game.period?.pausedAt = now }
        if state == "ended" || state == "penalties" || state == "teammatch" { game.period = nil }
        if state == "penalties" { game.score = .init(mine: 1, opponent: 1); game.penalties = .init(mine: 4, opponent: 3) }
        if state == "teammatch" { game.startedAt = now - 20 * 60000 }
        if state == "nogoal" { game.stats = nil; game.score = .init(mine: 0, opponent: 0) }
        let model: WidgetModel = switch state {
        case "pending": .init(pending: [schedule])
        case "schedule": .init(schedules: [
            .init(scheduleId: "game", teamName: "한강 로버스", title: "리그 4라운드", type: "MATCH", startAt: now + 2 * 3600000, placeName: "한강 풋살장", opponentName: "마포 레인저스", competitionName: "서울 나이트 풋살 리그"),
            .init(scheduleId: "next", teamName: "한강 로버스", title: "팀 훈련", type: "TRAINING", startAt: now + 26 * 3600000, placeName: "한강 구장")])
        case "empty": .init(lastResult: .init(teamName: "한강 로버스", opponentName: "마포", score: .init(mine: 2, opponent: 1), result: "WIN"))
        default: .init(generatedAt: now, live: [game])
        }
        return HomeEntry(date: Date(), snapshot: WidgetSnapshot(model: model, updatedAt: now, stale: false))
    }
    var body: some View {
        let state = ProcessInfo.processInfo.arguments.last ?? "live"
        let entry = sample()
        VStack(alignment: .leading, spacing: 24) {
            Text("샘플 시각 검증 · \(state)").font(.headline).foregroundStyle(.white)
            HomeWidgetView(entry: entry, previewFamily: .systemMedium, previewStore: logoStore).padding(16).frame(width: 360, height: 169).background(HomeWidgetView.backgroundColor).clipShape(RoundedRectangle(cornerRadius: 24))
            HomeWidgetView(entry: entry, previewFamily: .systemSmall, previewStore: logoStore).padding(16).frame(width: 169, height: 169).background(HomeWidgetView.backgroundColor).clipShape(RoundedRectangle(cornerRadius: 24))
            LockWidgetView(entry: entry, previewFamily: .accessoryRectangular)
                .frame(width: 170, height: 76).foregroundStyle(.white)
            LockWidgetView(entry: entry, previewFamily: .accessoryInline)
                .frame(width: 354, height: 24, alignment: .leading).foregroundStyle(.white).lineLimit(1)
            Text("고정 샘플 · API/실제 위젯 갤러리 검증과 별도").font(.caption).foregroundStyle(.white)
        }.padding().frame(maxWidth: .infinity, maxHeight: .infinity).background(Color(red: 0.05, green: 0.08, blue: 0.18))
            .task {
                let store = WidgetStore(group: "preview.teameet", directory: FileManager.default.temporaryDirectory.appendingPathComponent("widget-preview"))
                guard let model = entry.snapshot.model, let revision = try? store.read().revision else { return }
                await WidgetLogos.prefetch(model: model, store: store, revision: revision, environment: .current)
                logoStore = store
            }
    }
}
#endif
