import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { UserRecordsContent } from './user-records-content';
import type { PublicUserRecordItem, PublicUserRecordsResponse } from './types';

// 개인 탭 자체의 데이터 조회(useV1MyMatchesInfinite)는 personal-match-records-section.test.tsx가
// 전담한다 — 여기서는 탭 노출 조건과 탭 전환만 검증하므로 내용은 자리표시자로 대체한다.
vi.mock('./personal-match-records-section', () => ({
  PersonalMatchRecordsSection: ({ season }: { season?: string }) => (
    <div data-testid="personal-match-records-section" data-season={season ?? ''}>개인매치 기록</div>
  ),
}));

function item(overrides: Partial<PublicUserRecordItem> = {}): PublicUserRecordItem {
  return {
    id: 'record-1',
    gameId: 'game-1',
    teamMatchId: 'team-match-1',
    type: 'tournament',
    matchType: 'tournament',
    tournamentId: 'tournament-1',
    tournamentTitle: '여름 챔피언십',
    leagueId: null,
    leagueTitle: null,
    round: '결승',
    teamId: 'team-home',
    teamName: '서울 유나이티드',
    opponentTeamId: 'team-away',
    opponentTeamName: '부산 FC',
    result: 'WON',
    goals: 1,
    assists: 0,
    cards: { yellow: 0, red: 0 },
    minutesPlayed: 90,
    started: true,
    goalkeeper: false,
    mvp: false,
    isForfeit: false,
    officialAt: '2026-08-10T00:00:00.000Z',
    ...overrides,
  };
}

function data(items: readonly PublicUserRecordItem[]): PublicUserRecordsResponse {
  return {
    userId: 'user-1',
    nickname: '테스트 유저',
    viewerIsOwner: false,
    consentGranted: true,
    summary: {
      appearances: items.length,
      goals: items.reduce((sum, record) => sum + record.goals, 0),
      assists: 0,
      yellowCards: 0,
      redCards: 0,
      mvpCount: 0,
      matchMvpCount: 0,
      tournamentAwardCount: 0,
      byType: {
        league: { appearances: 0, goals: 0, assists: 0, yellowCards: 0, redCards: 0, mvpCount: 0 },
        tournament: { appearances: items.length, goals: 1, assists: 0, yellowCards: 0, redCards: 0, mvpCount: 0 },
        friendly: { appearances: 0, goals: 0, assists: 0, yellowCards: 0, redCards: 0, mvpCount: 0 },
      },
    },
    tournamentAwards: [],
    items,
    nextCursor: null,
  };
}

describe('UserRecordsContent match links', () => {
  it('canonical records link to the category-specific exact match while records without an ID keep the tournament route', () => {
    render(
      <UserRecordsContent
        data={data([
          item(),
          item({
            id: 'record-league',
            gameId: 'game-league',
            teamMatchId: 'team-match-league',
            type: 'league',
            matchType: 'team_match',
            tournamentId: null,
            tournamentTitle: null,
            leagueId: 'league-1',
            leagueTitle: '2026 가을 정규 리그',
          }),
          item({
            id: 'record-friendly',
            gameId: 'game-friendly',
            teamMatchId: 'team-match-friendly',
            type: 'friendly',
            matchType: 'team_match',
            tournamentId: null,
            tournamentTitle: null,
          }),
          item({ id: 'record-legacy', gameId: 'game-legacy', teamMatchId: null }),
        ])}
      />,
    );

    // 돌아올 곳은 들어온 화면 기록이 맡으므로 링크는 꼬리 없는 상세 주소다.
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/tournaments/tournament-1/matches/team-match-1',
      '/league-matches/league-1/fixtures/team-match-league',
      '/team-matches/team-match-friendly/record',
      '/tournaments/tournament-1',
    ]);
  });

  it('대회 수상 링크도 꼬리 없는 대회 상세 주소다', () => {
    render(
      <UserRecordsContent
        data={{
          ...data([]),
          tournamentAwards: [
            { id: 'award-1', tournamentId: 'tournament-9', tournamentTitle: '겨울 리그컵', awardType: 'mvp', awardLabel: 'MVP', iconKey: 'trophy', teamName: null, note: null, awardedAt: '2026-08-10T00:00:00.000Z' },
          ],
        }}
      />,
    );

    expect(screen.getByRole('link', { name: /MVP/ })).toHaveAttribute('href', '/tournaments/tournament-9');
  });

  it('상·하위 결선에서 같은 어워드명은 범위 라벨로 구분하고 legacy 어워드는 전체 표기를 유지한다', () => {
    render(
      <UserRecordsContent
        data={{
          ...data([]),
          tournamentAwards: [
            { id: 'award-upper', tournamentId: 'tournament-9', tournamentTitle: '겨울 리그컵', awardType: 'mvp', awardLabel: 'MVP', bracketTrack: 'upper', iconKey: 'trophy', teamName: null, note: null, awardedAt: '2026-08-10T00:00:00.000Z' },
            { id: 'award-lower', tournamentId: 'tournament-9', tournamentTitle: '겨울 리그컵', awardType: 'mvp', awardLabel: 'MVP', bracketTrack: 'lower', iconKey: 'trophy', teamName: null, note: null, awardedAt: '2026-08-10T00:00:00.000Z' },
            { id: 'award-legacy', tournamentId: 'tournament-9', tournamentTitle: '겨울 리그컵', awardType: 'mvp', awardLabel: 'MVP', iconKey: 'trophy', teamName: null, note: null, awardedAt: '2026-08-10T00:00:00.000Z' },
          ],
        }}
      />,
    );

    expect(screen.getByText('상위 결선 · MVP')).toBeInTheDocument();
    expect(screen.getByText('하위 결선 · MVP')).toBeInTheDocument();
    expect(screen.getByText('MVP', { exact: true })).toBeInTheDocument();
  });

});

describe('UserRecordsContent — 「개인」 구분(본인 전용)', () => {
  it('개인을 고르면 개인매치 기록 패널로 바뀌고 고른 시즌을 넘긴다', () => {
    render(
      <UserRecordsContent
        data={{ ...data([]), viewerIsOwner: true }}
        activeType="personal"
        season="2026"
      />,
    );
    const panel = screen.getByTestId('personal-match-records-section');
    expect(panel).toHaveAttribute('data-season', '2026');
    // 개인 구분에서는 팀 전적용 엔트리/골 KPI를 보여주지 않는다.
    expect(screen.queryByText('엔트리')).not.toBeInTheDocument();
  });

  it('구분 탭은 더 이상 그리지 않는다 — 구분은 필터 한 줄이 고른다', () => {
    render(<UserRecordsContent data={{ ...data([]), viewerIsOwner: true }} activeType="all" />);
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });
});

describe('UserRecordsContent — 필터 줄·팀 선택 (2026-12-21)', () => {
  it('필터 줄을 맨 위 슬롯에 그린다', () => {
    render(<UserRecordsContent data={data([item()])} filterBar={<div>필터 줄 자리</div>} />);
    expect(screen.getByText('필터 줄 자리')).toBeInTheDocument();
  });

  it('남에게 안 보이는 경기에는 「나만 보여요」를 붙이고, 그렇지 않은 경기에는 붙이지 않는다', () => {
    render(
      <UserRecordsContent
        data={{
          ...data([item({ id: 'hidden', gameId: 'game-hidden', hiddenFromOthersByTeam: true }), item({ id: 'open', gameId: 'game-open' })]),
          viewerIsOwner: true,
        }}
      />,
    );
    expect(screen.getAllByText('나만 보여요')).toHaveLength(1);
  });

  it('지금은 소속이 아닌 팀을 고르면 이전 팀 안내를 보이고 팀 기록 링크는 그리지 않는다', () => {
    render(
      <UserRecordsContent
        data={{ ...data([item()]), viewerIsOwner: true }}
        selectedTeam={{ id: 'team-old', name: '강남 유나이티드', currentMember: false }}
      />,
    );
    expect(screen.getByText('지금은 소속이 아닌 팀이에요. 이 팀에서 뛴 기록은 그대로 남아요.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /팀 기록 보기/ })).not.toBeInTheDocument();
  });

  it('다른 사람이 보는 화면의 이전 팀 안내는 선수 기준 문구다', () => {
    render(
      <UserRecordsContent
        data={{ ...data([item()]), viewerIsOwner: false }}
        selectedTeam={{ id: 'team-old', name: '강남 유나이티드', currentMember: false }}
      />,
    );
    expect(screen.getByText('지금은 이 선수가 소속되지 않은 팀이에요.')).toBeInTheDocument();
  });

  it('지금 소속인 팀을 고르면 그 팀의 기록 탭으로 가는 링크를 맨 아래에 둔다', () => {
    render(
      <UserRecordsContent
        data={data([item()])}
        selectedTeam={{ id: 'team-1', name: 'FC 한강', currentMember: true }}
      />,
    );
    expect(screen.getByRole('link', { name: 'FC 한강 팀 기록 보기 ›' })).toHaveAttribute('href', '/teams/team-1?tab=records');
    expect(screen.queryByText(/소속이 아닌 팀/)).not.toBeInTheDocument();
  });

  it('어떤 팀인지 모르는 팀(옛 주소)은 팀 기록 링크를 그리지 않는다', () => {
    render(
      <UserRecordsContent
        data={data([item()])}
        selectedTeam={{ id: 'team-x', name: '선택한 팀', currentMember: true, linkable: false }}
      />,
    );
    expect(screen.queryByRole('link', { name: /팀 기록 보기/ })).not.toBeInTheDocument();
  });

  it('팀을 골랐는데 경기가 없으면 그 팀 이름을 짚는 빈 상태를 보인다', () => {
    render(
      <UserRecordsContent
        data={{ ...data([]), viewerIsOwner: true }}
        selectedTeam={{ id: 'team-1', name: 'FC 한강', currentMember: true }}
      />,
    );
    expect(screen.getByText('FC 한강에서 뛴 공식 경기가 아직 없어요')).toBeInTheDocument();
  });

  it('시즌을 골랐는데 경기가 없으면 조건에 맞는 기록이 없다고 알린다', () => {
    render(<UserRecordsContent data={{ ...data([]), viewerIsOwner: true }} season="2024" />);
    expect(screen.getByText('조건에 맞는 경기 기록이 없어요')).toBeInTheDocument();
  });
});

describe('UserRecordsContent — 도움 표시', () => {
  it('KPI 의 도움은 지금 탭의 합계이고, 각 행은 그 경기의 도움 수를 보인다', () => {
    const base = data([item({ assists: 2 }), item({ id: 'record-2', assists: 0 })]);
    const withAssists = {
      ...base,
      summary: {
        ...base.summary,
        assists: 5,
        byType: { ...base.summary.byType, league: { ...base.summary.byType.league, assists: 3 } },
      },
    };

    const { rerender } = render(<UserRecordsContent data={withAssists} activeType="all" />);

    expect(screen.getByText('도움').nextElementSibling).toHaveTextContent('5회');
    // 행: 도움이 0 인 경기도 "0도움" 으로 정직하게 보인다(칸을 숨기지 않는다).
    expect(screen.getByText(/1골 · 2도움/)).toBeInTheDocument();
    expect(screen.getByText(/1골 · 0도움/)).toBeInTheDocument();

    rerender(<UserRecordsContent data={withAssists} activeType="league" />);
    expect(screen.getByText('도움').nextElementSibling).toHaveTextContent('3회');
  });
});

describe('UserRecordsContent — 몰수 경기 기록 표시', () => {
  const tag = '몰수 경기 기록';
  const renderItems = (items: readonly PublicUserRecordItem[]) =>
    render(<UserRecordsContent data={data(items)} activeType="all" />);

  it('몰수 경기 행의 통계 줄 끝에만 표시가 붙고, 같은 화면의 정상 경기 행에는 없다', () => {
    renderItems([
      item({ id: 'forfeit', gameId: 'g-f', isForfeit: true, goals: 1, result: 'LOST' }),
      item({ id: 'normal', gameId: 'g-n', isForfeit: false, goals: 2 }),
    ]);

    const forfeitStats = screen.getByText(/1골 · 0도움/);
    expect(forfeitStats).toHaveTextContent('1골 · 0도움 · 경고 0 · 퇴장 0 · 몰수 경기 기록');
    expect(screen.getByText(/2골 · 0도움/)).not.toHaveTextContent(tag);
    expect(screen.getAllByText(new RegExp(tag))).toHaveLength(1);
  });

  it('몰수 경기여도 남은 골·도움·카드가 없으면 표시를 붙이지 않는다', () => {
    renderItems([item({ isForfeit: true, goals: 0, assists: 0 })]);

    expect(screen.queryByText(new RegExp(tag))).not.toBeInTheDocument();
  });
});
