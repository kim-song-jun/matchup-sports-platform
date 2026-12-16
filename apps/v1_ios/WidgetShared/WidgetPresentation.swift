import Foundation

enum WidgetPresentation {
    static func plan(_ model: WidgetModel, updatedAt: Int64, now: Int64) -> WidgetPlan {
        var current = model
        let received = model.generatedAt >= 0 ? model.generatedAt : updatedAt
        if now - received >= 900_000 { current.live.removeAll { $0.state == "ENDED" } }
        return WidgetPlan.of(current, now: now)
    }
    static func liveStatus(_ game: WidgetModel.Live) -> String {
        if game.state == "ENDED" { return "종료" }
        if game.period?.phase == "HALFTIME" { return "하프타임" }
        if game.state == "PAUSED" || game.period?.phase == "PAUSED" { return "일시정지" }
        return "● LIVE"
    }
    /// 리그·대회 이름. 팀 매치(리그·대회가 아닌 경기)는 이름이 없어 「팀 매치」로 채운다.
    static func competitionLabel(_ game: WidgetModel.Live) -> String {
        let name = game.competitionName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return name.isEmpty ? "팀 매치" : name
    }
    /// 경기 시계(구간)가 없는 팀 매치는 구간·시간 대신 시작 시각을 보여 준다. 해당하지 않으면 nil.
    static func startNote(_ game: WidgetModel.Live) -> String? {
        guard game.state != "ENDED", game.period == nil, (game.competitionName ?? "").trimmingCharacters(in: .whitespaces).isEmpty,
              let started = game.startedAt, started >= 0 else { return nil }
        return WidgetFormat.clock(started) + " 시작"
    }
    static func inline(_ plan: WidgetPlan, now: Int64) -> String {
        if let game = plan.live {
            let mine = game.teamName.split(separator: " ").first.map(String.init) ?? game.teamName
            let opponent = game.opponentName?.split(separator: " ").first.map(String.init) ?? "상대"
            let penalties = game.penalties.map { " (PK \(WidgetFormat.score($0)))" } ?? ""
            // 시안: 경기 중은 점 하나만 앞에 둔다.
            let status = liveStatus(game) == "● LIVE" ? "●" : liveStatus(game)
            return "\(status) \(mine) \(WidgetFormat.score(game.score))\(penalties) \(opponent)"
        }
        if let schedule = plan.schedule {
            let what = schedule.opponentName.map { "vs " + $0 } ?? schedule.title
            if plan.kind == .pending { return "응답 대기 \(max(plan.pendingCount, 1))건 · \(what)" }
            return "\(WidgetFormat.dayWord(schedule.startAt, now: now)) \(WidgetFormat.clock(schedule.startAt)) \(what)"
        }
        return "예정 없음"
    }
}
