import ActivityKit
import SwiftUI
import WidgetKit

@available(iOS 16.2, *)
struct MatchLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: MatchActivityAttributes.self) { context in
            MatchActivityCard(state: context.state, stale: context.isStale)
                .activityBackgroundTint(Color(red: 20 / 255, green: 24 / 255, blue: 40 / 255).opacity(0.75))
                .activitySystemActionForegroundColor(.white)
                .widgetURL(WidgetEnvironment.current.origin.appendingPathComponent("my/schedule"))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.bottom) {
                    MatchActivityIslandBoard(state: context.state, stale: context.isStale)
                }
            } compactLeading: {
                MatchActivityCompactLeading(state: context.state, stale: context.isStale)
            } compactTrailing: {
                // 오른쪽 칸은 좁다 — 마크 둘과 점수만 둔다(넘치면 점수 앞자리가 카메라 자리에 가려진다).
                HStack(spacing: 3) {
                    MatchActivityMark(name: context.state.teamName, logoKey: context.state.teamLogoKey, size: 15)
                    fadedColon(context.state.score, gap: "").font(.system(size: 14, weight: .heavy)).monospacedDigit().fixedSize()
                    MatchActivityMark(name: context.state.opponentName, logoKey: context.state.opponentLogoKey, size: 15)
                }.lineLimit(1)
            } minimal: {
                Text(context.isStale ? "—" : context.state.score.map { "\($0.mine)-\($0.opponent)" } ?? "—")
                    .font(.system(size: 11, weight: .black)).monospacedDigit().minimumScaleFactor(0.7)
            }
            .keylineTint(.white)
            .widgetURL(WidgetEnvironment.current.origin.appendingPathComponent("my/schedule"))
        }
    }
}

/// 시안처럼 점수 사이의 ':' 만 흐리게(40%).
private func fadedColon(_ score: WidgetModel.Score?, gap: String = " ") -> Text {
    guard let score else { return Text(WidgetFormat.score(nil)) }
    return Text("\(score.mine)") + Text("\(gap):\(gap)").foregroundColor(.white.opacity(0.4)) + Text("\(score.opponent)")
}

/// 접힌 아일랜드 왼쪽: 경기 중이면 「후반 12:03」, 그 밖에는 상태 글씨(하프타임·일시정지·종료·갱신 지연).
@available(iOS 16.2, *)
struct MatchActivityCompactLeading: View {
    let state: MatchActivityState
    var stale = false
    var body: some View {
        if !stale, state.status == "LIVE", let period = state.period, period.startedAt >= 0 {
            // 칸이 좁아서(약 50pt) 글씨 10.5pt, 시계 폭 27pt로 맞춘다.
            HStack(spacing: 2) {
                Text(WidgetFormat.periodName(period.number))
                let elapsed = WidgetFormat.elapsedMs(period, now: state.updatedAt)
                if period.pausedAt >= 0 { Text(WidgetFormat.minuteMark(elapsed)) }
                else { Text(WidgetFormat.date(state.updatedAt - elapsed), style: .timer).monospacedDigit().frame(width: 27, alignment: .leading) }
            }.font(.system(size: 10.5, weight: .bold)).foregroundStyle(Color(red: 1, green: 138 / 255, blue: 130 / 255)).lineLimit(1).minimumScaleFactor(0.8)
        } else { MatchActivityStatus(state: state, stale: stale) }
    }
}

/// 윗줄 상태: 경기 중은 분홍 LIVE(점 없음), 하프타임·일시정지·지연은 노란 글씨, 종료는 흰 글씨.
@available(iOS 16.2, *)
struct MatchActivityStatus: View {
    let state: MatchActivityState
    var stale = false
    private var live: Bool { !stale && state.status == "LIVE" }
    private var color: Color {
        if live { return Color(red: 1, green: 138 / 255, blue: 130 / 255) }
        if !stale && state.state == "ENDED" { return .white }
        return Color(red: 1, green: 194 / 255, blue: 102 / 255)
    }
    var body: some View {
        HStack(spacing: 5) {
            Text(stale ? "갱신 지연" : state.status)
        }.font(.system(size: 12, weight: .bold)).foregroundStyle(color).lineLimit(1).fixedSize()
    }
}

/// 잠금화면 실시간 카드(윗줄 / 팀·점수 / 아랫줄).
@available(iOS 16.2, *)
struct MatchActivityBoard: View {
    let state: MatchActivityState
    var stale = false
    var body: some View {
        VStack(spacing: 8) {
            HStack(spacing: 8) {
                MatchActivityStatus(state: state, stale: stale)
                Spacer(minLength: 0)
                Text([state.competitionName.isEmpty ? "팀 매치" : state.competitionName, state.venueName].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.system(size: 11, weight: .bold)).lineLimit(1).foregroundStyle(.white.opacity(0.7))
            }
            HStack(spacing: 10) {
                MatchActivityTeam(name: state.teamName, logoKey: state.teamLogoKey, size: 28, fontSize: 14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                fadedColon(state.score).font(.system(size: 34, weight: .black)).monospacedDigit().fixedSize()
                MatchActivityTeam(name: state.opponentName, logoKey: state.opponentLogoKey, size: 28, fontSize: 14, trailing: true)
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
            // 시안: 끝난 경기의 잠금화면 카드는 가득 찬 흰 막대를 둔다(진행 중 막대는 표시할 데이터가 없다).
            if !stale && state.state == "ENDED" { Capsule().fill(.white.opacity(0.55)).frame(height: 4).accessibilityHidden(true) }
            HStack(spacing: 0) {
                MatchActivityFoot(state: state, stale: stale)
                Spacer(minLength: 0)
            }.foregroundStyle(.white.opacity(0.78))
        }.foregroundStyle(.white)
    }
}

/// 펼친 아일랜드: 로고 위 팀명 / 가운데 상태·점수·시간 / 아래 팀별 파울·카드(투표 시안 6번).
@available(iOS 16.2, *)
struct MatchActivityIslandBoard: View {
    let state: MatchActivityState
    var stale = false
    var body: some View {
        VStack(spacing: 4) {
            HStack(spacing: 8) {
                MatchActivityTeam(name: state.teamName, logoKey: state.teamLogoKey, size: 30, fontSize: 12, stacked: true)
                    .frame(maxWidth: .infinity)
                VStack(spacing: 0) {
                    MatchActivityStatus(state: state, stale: stale)
                    fadedColon(state.score).font(.system(size: 30, weight: .black)).monospacedDigit()
                    // 지연 안내 문장은 가운데 칸에 안 들어가서 상태 글씨(「갱신 지연」)로 충분하다.
                    if !stale { MatchActivityFoot(state: state, stale: false).foregroundStyle(.white.opacity(0.78)) }
                }.fixedSize()
                MatchActivityTeam(name: state.opponentName, logoKey: state.opponentLogoKey, size: 30, fontSize: 12, stacked: true)
                    .frame(maxWidth: .infinity)
            }
            // 점수를 가린 경기나 예전 서버의 카드에는 값이 없다 — 0으로 채우지 않고 줄을 뺀다.
            if !stale, let stats = state.stats {
                HStack(spacing: 8) {
                    TeamStatLine(fouls: stats.fouls.mine, yellow: stats.yellow.mine, red: stats.red.mine)
                    TeamStatLine(fouls: stats.fouls.opponent, yellow: stats.yellow.opponent, red: stats.red.opponent)
                }
            }
        }.foregroundStyle(.white)
    }
}

/// 점수 아래 한 줄: 승부차기 점수 또는 경기 시계.
@available(iOS 16.2, *)
private struct MatchActivityFoot: View {
    let state: MatchActivityState
    let stale: Bool
    var body: some View {
        if let penalties = state.penalties, !stale { Text("승부차기 \(penalties.mine) : \(penalties.opponent)").font(.caption) }
        else { MatchActivityClock(state: state, stale: stale) }
    }
}

@available(iOS 16.2, *)
struct MatchActivityCard: View {
    let state: MatchActivityState
    var stale = false
    var body: some View {
        MatchActivityBoard(state: state, stale: stale).padding(.horizontal, 16).padding(.vertical, 14)
    }
}

/// 미리보기 전용: 앱 그룹 대신 임시 폴더의 로고를 읽는다.
private struct MatchLogoDirectoryKey: EnvironmentKey { static let defaultValue: URL? = nil }
extension EnvironmentValues {
    var matchLogoDirectory: URL? {
        get { self[MatchLogoDirectoryKey.self] }
        set { self[MatchLogoDirectoryKey.self] = newValue }
    }
}

@available(iOS 16.2, *)
struct MatchActivityTeam: View {
    let name: String
    let logoKey: String?
    let size: CGFloat
    var fontSize: CGFloat = 13
    /// 오른쪽(상대) 팀은 이름 다음에 마크를 둔다.
    var trailing = false
    /// 펼친 아일랜드: 마크 아래 팀명.
    var stacked = false
    var body: some View {
        if stacked {
            VStack(spacing: 4) { mark; title.multilineTextAlignment(.center).lineLimit(1) }
        } else {
            HStack(spacing: 8) {
                if !trailing { mark }
                title.multilineTextAlignment(trailing ? .trailing : .leading).lineLimit(2)
                if trailing { mark }
            }
        }
    }
    private var title: some View { Text(name).font(.system(size: fontSize, weight: .bold)).minimumScaleFactor(0.8) }
    private var mark: some View { MatchActivityMark(name: name, logoKey: logoKey, size: size) }
}

/// 팀 마크(동그라미). 마크가 없으면 팀 이름 첫 글자.
@available(iOS 16.2, *)
struct MatchActivityMark: View {
    @Environment(\.matchLogoDirectory) private var previewDirectory
    let name: String
    let logoKey: String?
    let size: CGFloat
    private var image: UIImage? {
        guard let logoKey, logoKey.count == 68, logoKey.hasSuffix(".png"),
              logoKey.dropLast(4).allSatisfy({ $0.isHexDigit }), let directory = previewDirectory ?? (try? WidgetStore())?.directory else { return nil }
        return UIImage(contentsOfFile: directory.appendingPathComponent("logos").appendingPathComponent(logoKey).path)
    }
    var body: some View {
        Group {
            if let image { Image(uiImage: image).resizable().scaledToFit() }
            else { Text(String(name.prefix(1))).font(.system(size: size * 0.5, weight: .bold)).frame(maxWidth: .infinity, maxHeight: .infinity).background(.white.opacity(0.15)) }
        }.frame(width: size, height: size).clipShape(Circle()).accessibilityHidden(true)
    }
}

@available(iOS 16.2, *)
struct MatchActivityClock: View {
    let state: MatchActivityState
    var stale = false
    var compact = false
    var body: some View {
        HStack(spacing: 3) {
            if stale { Text("앱에서 최신 점수를 확인해 주세요") }
            else if state.state == "ENDED" { Text("경기 종료") }
            else if let period = state.period {
                if period.phase == "HALFTIME" {
                    if !compact { Text("휴식") }
                    if period.restStartedAt >= 0 { Text(WidgetFormat.date(period.restStartedAt), style: .timer).monospacedDigit().frame(width: compact ? 34 : 56, alignment: .leading) }
                } else {
                    // 접힌 아일랜드에는 시간만 둔다(구간 글자까지 넣으면 점수가 가려진다).
                    if !compact { Text(WidgetFormat.periodName(period.number)).fixedSize(horizontal: true, vertical: false) }
                    let elapsed = WidgetFormat.elapsedMs(period, now: state.updatedAt)
                    if elapsed >= 0 {
                        if period.pausedAt >= 0 || state.state == "PAUSED" || period.phase == "PAUSED" {
                            Text(WidgetFormat.minuteMark(elapsed))
                        } else { Text(WidgetFormat.date(state.updatedAt - elapsed), style: .timer).monospacedDigit().frame(width: compact ? 34 : 56, alignment: .leading) }
                    }
                }
            } else if !compact { Text("경기 중") }
        }.font(compact ? .caption2 : .caption).lineLimit(1)
    }
}
