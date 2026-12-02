import XCTest

final class WidgetTeamMatchTests: XCTestCase {
    func testTeamMatchLabelAndStartNote() throws {
        let data = Data(#"{"data":{"live":[{"gameId":"g","teamName":"a","state":"LIVE","startedAt":"2026-12-02T10:12:55.748Z","competitionName":null,"period":null,"scorers":[]}]}}"#.utf8)
        let game = try XCTUnwrap(WidgetModel.parse(data).live.first)
        XCTAssertEqual(WidgetPresentation.competitionLabel(game), "팀 매치")
        XCTAssertEqual(WidgetPresentation.startNote(game), "19:12 시작")
    }
    func testLeagueGameKeepsLeagueNameAndHasNoStartNote() {
        var game = WidgetModel.Live(teamName: "a", competitionName: "서울 리그", period: .init(number: 2, phase: "RUNNING", startedAt: 1))
        game.startedAt = 1_000
        XCTAssertEqual(WidgetPresentation.competitionLabel(game), "서울 리그")
        XCTAssertNil(WidgetPresentation.startNote(game))
    }
    func testNoStartNoteWhenEndedOrUnknownStart() {
        var game = WidgetModel.Live(teamName: "a")
        XCTAssertNil(WidgetPresentation.startNote(game))
        game.startedAt = 1_000
        game.state = "ENDED"
        XCTAssertNil(WidgetPresentation.startNote(game))
    }
}
