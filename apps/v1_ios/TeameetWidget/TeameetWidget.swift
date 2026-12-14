import WidgetKit
import SwiftUI
import AppIntents

struct HomeEntry: TimelineEntry {
    var date: Date
    var snapshot: WidgetSnapshot
}
struct HomeProvider: TimelineProvider {
    func placeholder(in context: Context) -> HomeEntry { HomeEntry(date: Date(), snapshot: WidgetSnapshot(notice: "팀밋 홈 위젯")) }
    func getSnapshot(in context: Context, completion: @escaping (HomeEntry) -> Void) { completion(placeholder(in: context)) }
    func getTimeline(in context: Context, completion: @escaping @Sendable (Timeline<HomeEntry>) -> Void) {
        Task {
            var snapshot: WidgetSnapshot
            do {
                let store = try WidgetStore()
                let api = WidgetAPI()
                snapshot = await WidgetService(store: store, api: api).refresh()
                if let model = snapshot.model, !snapshot.stale {
                    await WidgetLogos.prefetch(model: model, store: store, revision: snapshot.revision,
                                               environment: api.environment, maxCount: WidgetLogoPolicy.extensionLimit)
                    if try store.read().revision != snapshot.revision {
                        snapshot = WidgetSnapshot(notice: WidgetFailure.changedSession.localizedDescription)
                    }
                }
            }
            catch { snapshot = WidgetSnapshot(notice: "위젯 저장소를 열지 못했어요") }
            let now = Date()
            var dates = (0...30).map { now.addingTimeInterval(Double($0 * 60)) }
            if snapshot.updatedAt >= 0 {
                let expiry = WidgetFormat.date(snapshot.updatedAt + WidgetStore.cacheLifetime)
                if expiry > now { dates.append(expiry) }
            }
            let entries = Array(Set(dates)).sorted().map { HomeEntry(date: $0, snapshot: snapshot) }
            completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(1800))))
        }
    }
}

@available(iOS 17.0, *)
struct AttendanceIntent: AppIntent {
    static let title: LocalizedStringResource = "팀 일정 참석 응답"
    @Parameter(title: "일정") var scheduleID: String
    @Parameter(title: "세션") var revision: String
    @Parameter(title: "참석") var going: Bool
    init() {}
    init(id: String, revision: String, going: Bool) { self.scheduleID = id; self.revision = revision; self.going = going }
    func perform() async throws -> some IntentResult {
        defer { WidgetCenter.shared.reloadAllTimelines() }
        try await WidgetService(store: WidgetStore(), api: WidgetAPI()).respond(id: scheduleID, going: going, revision: revision)
        return .result()
    }
}

struct HomeWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: HomeEntry
    var previewFamily: WidgetFamily? = nil
    /// 미리보기 전용: 앱 그룹 대신 임시 저장소의 로고를 읽는다.
    var previewStore: WidgetStore? = nil
    private var small: Bool { (previewFamily ?? family) == .systemSmall }
    private var now: Int64 { Int64(entry.date.timeIntervalSince1970 * 1000) }
    private var expired: Bool { entry.snapshot.updatedAt >= 0 && now - entry.snapshot.updatedAt >= WidgetStore.cacheLifetime }
    var body: some View {
        let content = VStack(alignment: .leading, spacing: 8) {
            if let model = entry.snapshot.model, !expired {
                let plan = currentPlan(model)
                if let notice = entry.snapshot.notice { Text("업데이트 지연 · " + notice).font(.caption2).lineLimit(2) }
                switch plan.kind {
                case .live: if let game = plan.live { live(game) }
                case .pending: if let schedule = plan.schedule { pending(schedule) }
                case .schedule: if let schedule = plan.schedule { agenda(schedule, next: plan.tomorrow) }
                case .empty: empty(plan.lastResult)
                }
            } else {
                Text("팀밋").font(.headline)
                Spacer()
                Text(expired ? "정보가 오래됐어요. 앱에서 새로고침해 주세요" : entry.snapshot.notice ?? "앱에서 로그인해 주세요").font(.subheadline)
                Spacer()
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .foregroundStyle(.white).widgetURL(WidgetEnvironment.current.origin.appendingPathComponent("my/schedule"))
        if #available(iOS 17.0, *) { content.containerBackground(for: .widget) { background } }
        else { content.padding().background(background) }
    }
    private func currentPlan(_ model: WidgetModel) -> WidgetPlan {
        WidgetPresentation.plan(model, updatedAt: entry.snapshot.updatedAt, now: now)
    }
    /// 시안의 유리를 어두운 배경화면 위에서 본 남회색. 아이폰 위젯은 배경화면이 비치지 않아서 불투명하게 두고
    /// 안드로이드와 같은 흰 테두리를 두른다(흰 글자 대비 8:1 이상).
    static let backgroundColor = LinearGradient(colors: [Color(red: 59 / 255, green: 72 / 255, blue: 112 / 255),
                                                         Color(red: 34 / 255, green: 43 / 255, blue: 74 / 255)],
                                                startPoint: .topLeading, endPoint: .bottomTrailing)
    private var background: some View {
        Self.backgroundColor.overlay(ContainerRelativeShape().strokeBorder(.white.opacity(0.28), lineWidth: 1))
    }
    /// 시안의 글씨 크기를 그대로 쓴다(Dynamic Type 은 위젯 칸이 고정이라 따르지 않는다).
    private func font(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size, weight: weight) }
    private func logo(_ name: String, path: String?) -> some View {
        Group {
            if let image = WidgetLogos.image(path, store: previewStore ?? (try? WidgetStore())) { Image(uiImage: image).resizable().scaledToFit() }
            else { Text(String(name.prefix(1))).font(.caption.bold()).frame(maxWidth: .infinity, maxHeight: .infinity).background(.white.opacity(0.15)) }
        }.frame(width: small ? 26 : 34, height: small ? 26 : 34).clipShape(Circle()).accessibilityHidden(true)
    }
    @ViewBuilder private func live(_ g: WidgetModel.Live) -> some View {
        if small { smallLive(g) } else { mediumLive(g) }
    }
    private func statusWord(_ g: WidgetModel.Live) -> String {
        g.state == "ENDED" ? "종료" : g.period?.phase == "HALFTIME" ? "하프타임" : g.state == "PAUSED" ? "일시정지" : "LIVE"
    }
    private func dotColor(_ g: WidgetModel.Live) -> Color {
        g.state == "PAUSED" || g.period?.phase == "HALFTIME" ? Color(red: 1, green: 194 / 255, blue: 102 / 255) : Color(red: 1, green: 107 / 255, blue: 96 / 255)
    }
    /// 중간 위젯: 윗줄 「리그 · 장소」, 점수 위 LIVE, 점수 아래 시간, 팀 아래 파울·카드 칩.
    @ViewBuilder private func mediumLive(_ g: WidgetModel.Live) -> some View {
        let top = WidgetPresentation.competitionLabel(g) + (g.venueName.flatMap { $0.isEmpty ? nil : " · " + $0 } ?? "")
        Text(top).font(font(11, .semibold)).opacity(0.9).lineLimit(1)
        Spacer(minLength: 0)
        HStack {
            VStack(spacing: 4) { logo(g.teamName, path: g.teamLogoUrl); Text(g.teamName).font(font(12, .bold)).lineLimit(1) }.frame(maxWidth: .infinity)
            VStack(spacing: 0) {
                HStack(spacing: 4) { Circle().fill(dotColor(g)).frame(width: 7, height: 7).accessibilityHidden(true); Text(statusWord(g)).font(font(11, .semibold)) }
                fadedColon(g.score).font(font(36, .heavy)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
                belowScore(g).font(font(11, .semibold)).opacity(0.9).lineLimit(1)
            }.fixedSize()
            VStack(spacing: 4) { logo(g.opponentName ?? "상대팀", path: g.opponentLogoUrl); Text(g.opponentName ?? "상대팀").font(font(12, .bold)).lineLimit(1) }.frame(maxWidth: .infinity)
        }
        Spacer(minLength: 0)
        let stats = g.stats ?? .init()
        HStack(spacing: 8) {
            TeamStatLine(fouls: stats.fouls.mine, yellow: stats.yellow.mine, red: stats.red.mine)
            TeamStatLine(fouls: stats.fouls.opponent, yellow: stats.yellow.opponent, red: stats.red.opponent)
        }
    }
    @ViewBuilder private func belowScore(_ g: WidgetModel.Live) -> some View {
        if g.state == "ENDED" { Text(g.penalties.map { "승부차기 " + WidgetFormat.score($0) } ?? "경기 종료") }
        else if let p = g.period, p.phase == "HALFTIME" { Text(WidgetFormat.restFor(p.restStartedAt, now: now)) }
        else if let p = g.period, p.startedAt >= 0 {
            HStack(spacing: 4) {
                Text(WidgetFormat.periodName(p.number))
                if p.pausedAt >= 0 || g.state == "PAUSED" { Text(WidgetFormat.minuteMark(WidgetFormat.elapsedMs(p, now: now))) }
                else { Text(WidgetFormat.date(now - WidgetFormat.elapsedMs(p, now: now)), style: .timer).monospacedDigit().frame(width: 38, alignment: .leading) }
            }
        } else if let note = WidgetPresentation.startNote(g) { Text(note) }
        else { Text(" ") }
    }
    @ViewBuilder private func smallLive(_ g: WidgetModel.Live) -> some View {
        HStack(spacing: 4) {
            // 시안: 점만 색을 쓰고(경기 중·종료 빨강, 하프타임·일시정지 노랑) 글씨는 흰색.
            Circle().fill(g.state == "PAUSED" || g.period?.phase == "HALFTIME" ? Color(red: 1, green: 194 / 255, blue: 102 / 255) : Color(red: 1, green: 107 / 255, blue: 96 / 255))
                .frame(width: 7, height: 7).accessibilityHidden(true)
            Text(g.state == "ENDED" ? "종료" : g.period?.phase == "HALFTIME" ? "하프타임" : g.state == "PAUSED" ? "일시정지" : "LIVE").fixedSize()
            // 자리가 모자라면 글씨를 줄이지 않고 리그 이름만 말줄임한다.
            if !small { Text(WidgetPresentation.competitionLabel(g)).lineLimit(1) }
            // 승부차기는 윗줄에 둔다 — 줄을 하나 더 만들면 위젯 칸을 넘친다.
            if g.state == "ENDED" {
                if let penalties = g.penalties { Text("· " + (small ? "PK " : "승부차기 ") + WidgetFormat.score(penalties)).fixedSize() }
                else if small { Text("· 경기 종료").fixedSize() }
            }
            if let note = WidgetPresentation.startNote(g) { Text("· " + note).fixedSize() }
            if g.state != "ENDED", let p = g.period {
                if p.phase == "HALFTIME" { Text("· " + WidgetFormat.restFor(p.restStartedAt, now: now)).fixedSize() }
                else if p.startedAt >= 0 {
                    Text("· " + WidgetFormat.periodName(p.number)).fixedSize()
                    if p.pausedAt >= 0 || g.state == "PAUSED" { Text(WidgetFormat.minuteMark(WidgetFormat.elapsedMs(p, now: now))).fixedSize() }
                    else { Text(WidgetFormat.date(now - WidgetFormat.elapsedMs(p, now: now)), style: .timer).monospacedDigit().frame(width: 38, alignment: .leading) }
                }
            }
            Spacer(minLength: 0)
        }.font(font(11, .semibold)).lineLimit(1)
        if let venue = g.venueName, !venue.isEmpty { place(venue) }
        Spacer(minLength: 0)
        teamRow(g.teamName, path: g.teamLogoUrl, score: g.score?.mine)
        teamRow(g.opponentName ?? "상대팀", path: g.opponentLogoUrl, score: g.score?.opponent, scoreOpacity: 0.8)
    }
    private func teamRow(_ name: String, path: String?, score: Int?, scoreOpacity: Double = 1) -> some View {
        HStack(spacing: 6) { logo(name, path: path); Text(name).font(font(12.5, .bold)).lineLimit(2).minimumScaleFactor(0.85); Spacer(minLength: 0); Text(score.map(String.init) ?? "—").font(font(32, .heavy)).monospacedDigit().opacity(scoreOpacity) }
    }
    /// 시안처럼 점수 사이의 ':' 만 흐리게(55%).
    private func fadedColon(_ score: WidgetModel.Score?) -> Text {
        guard let score else { return Text(WidgetFormat.score(nil)) }
        return Text("\(score.mine)") + Text(":").foregroundColor(.white.opacity(0.55)) + Text("\(score.opponent)")
    }
    private func place(_ name: String) -> some View {
        HStack(spacing: 4) {
            PinShape().stroke(style: StrokeStyle(lineWidth: 1.2, lineCap: .round, lineJoin: .round)).frame(width: 11, height: 12).accessibilityHidden(true)
            Text(name).lineLimit(1)
        }
            .font(font(11)).opacity(0.9)
    }
    /// 윗줄: 왼쪽 상태·날짜, 중간 위젯은 오른쪽 끝에 장소.
    private func header(_ title: String, place name: String?) -> some View {
        HStack(spacing: 8) {
            Text(title).font(font(11, .bold)).lineLimit(1).layoutPriority(1)
            Spacer(minLength: 0)
            if !small, let name { place(name) }
        }
    }
    private var divider: some View { Rectangle().fill(.white.opacity(0.25)).frame(height: 1) }
    private func pending(_ s: WidgetModel.Schedule) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            header("응답 대기" + (!small && s.rsvpDeadlineAt >= 0 ? " · " + WidgetFormat.remaining(s.rsvpDeadlineAt, now: now) : ""), place: s.placeName)
            Spacer(minLength: 0)
            HStack {
                Text("\(WidgetFormat.clock(s.startAt)) \(s.title)").font(font(small ? 16 : 23, .heavy)).lineLimit(2).minimumScaleFactor(0.8)
                Spacer(minLength: 0)
                if !small && s.capacity > 0 {
                    ZStack { Circle().stroke(.white.opacity(0.3), lineWidth: 5); Circle().trim(from: 0, to: min(1, CGFloat(s.goingCount) / CGFloat(s.capacity))).stroke(.white, lineWidth: 5).rotationEffect(.degrees(-90)); (Text("\(s.goingCount)").font(font(15, .heavy)) + Text("/\(s.capacity)").font(font(10, .bold))) }.frame(width: 46, height: 46).padding(.trailing, 2)
                }
            }
            if small && s.rsvpDeadlineAt >= 0 { Text(WidgetFormat.remaining(s.rsvpDeadlineAt, now: now)).font(font(10.5)).opacity(0.85) }
            Spacer(minLength: 0)
            if #available(iOS 17.0, *), !entry.snapshot.stale {
                HStack {
                    action(s, going: true)
                    action(s, going: false)
                }
            } else { Text("앱에서 참석 여부를 알려주세요").font(.caption) }
        }
    }
    @available(iOS 17.0, *) private func action(_ s: WidgetModel.Schedule, going: Bool) -> some View {
        Button(intent: AttendanceIntent(id: s.scheduleId, revision: entry.snapshot.revision, going: going)) {
            Text(going ? "참석" : "불참").font(font(small ? 12 : 14, .bold)).frame(maxWidth: .infinity, minHeight: small ? 30 : 36)
                .foregroundStyle(going ? Color(red: 0.1, green: 0.15, blue: 0.3) : .white)
                .background(going ? .white : .white.opacity(0.18), in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(.white.opacity(going ? 0 : 0.35), lineWidth: 1))
        }.buttonStyle(.plain)
    }
    private func agenda(_ s: WidgetModel.Schedule, next: WidgetModel.Schedule?) -> some View {
        let title = s.opponentName.map { "vs " + $0 } ?? s.title
        // 경기는 리그·대회 이름, 훈련·모임은 참석 인원(안드로이드와 같다).
        let sub = s.competitionName ?? (s.capacity > 0 ? "\(s.goingCount)/\(s.capacity)명 참석" : nil)
        return VStack(alignment: .leading, spacing: 4) {
            header(WidgetFormat.dayWord(s.startAt, now: now), place: s.placeName)
            Spacer(minLength: 0)
            if small {
                Text(WidgetFormat.clock(s.startAt)).font(font(34, .heavy))
                Text(title).font(font(14, .bold)).lineLimit(2)
            } else {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(WidgetFormat.clock(s.startAt)).font(font(32, .heavy)).fixedSize()
                    Text(title).font(font(16, .bold)).lineLimit(1)
                }
            }
            if s.myResponse == "WAITLISTED" { Text("정원이 차서 대기 중이에요").font(.caption2.bold()).lineLimit(1) }
            if small { Spacer(minLength: 0) }
            if let sub { Text(sub).font(font(10.5)).opacity(0.85).lineLimit(1) }
            if small, let name = s.placeName { place(name) }
            if !small {
                Spacer(minLength: 0)
                if let next {
                    divider
                    (Text(WidgetFormat.dayWord(next.startAt, now: now)).bold() + Text(" \(WidgetFormat.clock(next.startAt)) \(next.opponentName.map { "vs " + $0 } ?? next.title)"))
                        .font(font(10.5)).lineLimit(1).padding(.top, 3)
                }
            }
        }
    }
    private func empty(_ last: WidgetModel.LastResult?) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(last?.teamName ?? "팀밋").font(font(11, .bold)).lineLimit(1)
            Spacer(minLength: 0)
            Text(small ? "예정된 일정이\n없어요" : "예정된 일정이 없어요").font(font(small ? 15 : 19, .bold))
            if !small { Text("응답할 일정도 없어요").font(font(11.5)).opacity(0.85) }
            Spacer(minLength: 0)
            if small {
                if let last { HStack(spacing: 6) { Text("지난 경기 " + WidgetFormat.score(last.score)).font(font(10.5)); badge(last.result) } }
            } else {
                divider
                HStack(spacing: 8) {
                    if let last {
                        Text("지난 경기").font(font(10.5)).opacity(0.85)
                        Text("\(last.teamName) \(WidgetFormat.score(last.score))").font(font(12.5, .bold)).lineLimit(1)
                        badge(last.result)
                    }
                    Spacer(minLength: 0)
                    Link(destination: WidgetEnvironment.current.origin.appendingPathComponent("matches")) {
                        Text("매치 찾기").font(font(12, .bold)).padding(.horizontal, 14).padding(.vertical, 6)
                            .background(.white.opacity(0.18), in: RoundedRectangle(cornerRadius: 14))
                            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(.white.opacity(0.35), lineWidth: 1))
                    }.fixedSize()
                }.padding(.top, 4)
            }
        }
    }
    private func badge(_ result: String) -> some View {
        Text(result == "WIN" ? "승" : result == "LOSE" ? "패" : "무").font(font(10, .heavy)).fixedSize()
            .foregroundStyle(Color(red: 0.09, green: 0.15, blue: 0.35))
            .padding(.horizontal, 7).padding(.vertical, 1).background(.white.opacity(0.9), in: Capsule())
    }
}

/// 안드로이드 `ic_widget_pin` 과 같은 선 핀(24×24 좌표). SF Symbols 에는 같은 모양이 없다.
/// 팀 아래 한 줄 — 「파울 3  ▮1  ▮0」(카드는 색 막대). 상자·테두리 없이 작은 글씨로. 홈 위젯과 펼친 아일랜드가 같이 쓴다.
struct TeamStatLine: View {
    let fouls: Int
    let yellow: Int
    let red: Int
    var body: some View {
        HStack(spacing: 8) {
            Text("파울 \(fouls)")
            HStack(spacing: 3) { RoundedRectangle(cornerRadius: 1.5).fill(Color(red: 245 / 255, green: 197 / 255, blue: 24 / 255)).frame(width: 7, height: 10); Text("\(yellow)") }
            HStack(spacing: 3) { RoundedRectangle(cornerRadius: 1.5).fill(Color(red: 239 / 255, green: 68 / 255, blue: 68 / 255)).frame(width: 7, height: 10); Text("\(red)") }
        }.font(.system(size: 10, weight: .semibold)).lineLimit(1).frame(maxWidth: .infinity, minHeight: 22)
    }
}

private struct PinShape: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: 12, y: 22))
        p.addCurve(to: CGPoint(x: 4, y: 10), control1: CGPoint(x: 12, y: 22), control2: CGPoint(x: 4, y: 16))
        p.addCurve(to: CGPoint(x: 12, y: 2), control1: CGPoint(x: 4, y: 5.6), control2: CGPoint(x: 7.6, y: 2))
        p.addCurve(to: CGPoint(x: 20, y: 10), control1: CGPoint(x: 16.4, y: 2), control2: CGPoint(x: 20, y: 5.6))
        p.addCurve(to: CGPoint(x: 12, y: 22), control1: CGPoint(x: 20, y: 16), control2: CGPoint(x: 12, y: 22))
        p.addEllipse(in: CGRect(x: 9, y: 7, width: 6, height: 6))
        return p.applying(CGAffineTransform(scaleX: rect.width / 24, y: rect.height / 24))
    }
}
