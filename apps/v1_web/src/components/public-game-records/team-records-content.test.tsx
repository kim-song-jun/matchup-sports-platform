import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TeamRecordsContent } from './team-records-content';
import type { PublicTeamRecordItem, PublicTeamRecordsResponse } from './types';

/**
 * F6 후속 -- 팀 전적 행 캡션이 **어느 대회·리그의 경기인지**를 말해주는지 못박는다.
 *
 * 배경: 개인 전적 화면은 리그 대진에 리그명을 붙이기 시작했는데 팀 전적 화면은 대회명만
 * 붙이고 있었다. 그래서 '전체' 탭에서는 정규 리그 경기와 친선 팀매치가 둘 다 날짜 한 줄로
 * 끝나 서로 구분되지 않았다 -- 같은 경기를 두 화면이 다르게 부르면 안 된다.
 */

function makeItem(overrides: Partial<PublicTeamRecordItem> = {}): PublicTeamRecordItem {
  return {
    gameId: 'game-1',
    teamMatchId: null,
    tournamentId: 'tournament-1',
    tournamentTitle: '여름 챔피언십',
    leagueId: null,
    leagueTitle: null,
    type: 'tournament',
    opponentTeamId: 'team-away',
    opponentTeamName: '부산 FC',
    opponentTeamLogoUrl: null,
    result: 'WON',
    goalsFor: 2,
    goalsAgainst: 1,
    penalties: null,
    isForfeit: false,
    events: [],
    playedAt: '2026-08-10T02:00:00.000Z',
    ...overrides,
  };
}

function makeTeamRecords(items: readonly PublicTeamRecordItem[]): PublicTeamRecordsResponse {
  const empty = { played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0 };
  return {
    teamId: 'team-1',
    teamName: '서울 유나이티드',
    teamLogoUrl: null,
    availableSeasons: ['2026'], seasonCounts: [{ season: '2026', played: 0, byType: { tournament: 0, league: 0, friendly: 0 } }],
    summary: {
      played: items.length,
      won: items.length,
      drawn: 0,
      lost: 0,
      goalsFor: 2 * items.length,
      goalsAgainst: items.length,
      byType: { league: empty, tournament: empty, friendly: empty },
    },
    items,
    nextCursor: null,
  };
}

describe('TeamRecordsContent — 펼친 경기 기록의 득점자 이름', () => {
  it('공개 프로필이 있는 선수는 chevron 이 붙은 링크이고, 열 수 없는 선수는 글자만 보인다', () => {
    const event = {
      type: 'GOAL',
      side: 'own',
      jerseyNumber: 7,
      period: 1,
      clockMs: 600_000,
      cardColor: null,
    } as const;
    render(
      <TeamRecordsContent
        data={makeTeamRecords([
          makeItem({
            events: [
              { ...event, id: 'e-1', participantName: '김도윤', profileHref: '/users/u-1' },
              { ...event, id: 'e-2', participantName: '박서준', profileHref: null },
            ],
          }),
        ])}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /경기 기록 펼치기/ }));

    const link = screen.getByRole('link', { name: '김도윤' });
    expect(link).toHaveAttribute('href', '/users/u-1');
    expect(link.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(screen.getByText('박서준')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '박서준' })).toBeNull();
  });
});

describe('TeamRecordsContent — 행 캡션의 대회·리그 이름', () => {
  it('정규 리그 대진 행은 대회 경기와 같은 자리에 리그명을 보여준다', () => {
    render(
      <TeamRecordsContent
        data={makeTeamRecords([
          makeItem({
            gameId: 'game-league',
            teamMatchId: 'match-league',
            tournamentId: null,
            tournamentTitle: null,
            leagueId: 'league-1',
            leagueTitle: '2026 가을 정규 리그',
            type: 'league',
          }),
        ])}
      />,
    );

    expect(screen.getByText(/· 2026 가을 정규 리그/)).toBeInTheDocument();
  });

  it("'전체' 탭에서 같은 날 치른 리그 경기와 친선 경기를 캡션만으로 구분할 수 있다", () => {
    render(
      <TeamRecordsContent
        data={makeTeamRecords([
          makeItem({
            gameId: 'game-league',
            teamMatchId: 'match-league',
            tournamentId: null,
            tournamentTitle: null,
            leagueId: 'league-1',
            leagueTitle: '2026 가을 정규 리그',
            type: 'league',
            opponentTeamName: '망원 FC',
          }),
          makeItem({
            gameId: 'game-friendly',
            teamMatchId: 'match-friendly',
            tournamentId: null,
            tournamentTitle: null,
            leagueId: null,
            leagueTitle: null,
            type: 'friendly',
            opponentTeamName: '연남 FC',
          }),
        ])}
        activeType="all"
      />,
    );

    // 리그 행에는 이름이 붙고, 친선 행은 날짜 하나로만 끝난다(` · 이름` 꼬리 없음).
    expect(screen.getByText(/· 2026 가을 정규 리그/)).toBeInTheDocument();
    expect(screen.getByText(/^\d{1,2}\/\d{1,2} \(.\)$/)).toBeInTheDocument();
  });

  it('대회 경기 행은 예전 그대로 대회명을 보여준다(회귀 금지)', () => {
    render(<TeamRecordsContent data={makeTeamRecords([makeItem()])} />);

    expect(screen.getByText(/· 여름 챔피언십/)).toBeInTheDocument();
  });

  it('canonical tournament 경기는 경기 상세로, legacy tournament fixture는 대회 상세로 이동한다', () => {
    render(
      <TeamRecordsContent
        data={makeTeamRecords([
          makeItem({ gameId: 'game-canonical', teamMatchId: 'team-match-1' }),
          makeItem({
            gameId: 'game-legacy',
            teamMatchId: null,
            opponentTeamName: '인천 FC',
          }),
        ])}
      />,
    );

    // 돌아올 곳은 들어온 화면 기록이 맡으므로 링크는 꼬리 없는 상세 주소다.
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/tournaments/tournament-1/matches/team-match-1',
      '/tournaments/tournament-1',
    ]);
  });

  it('친선 팀매치 행은 꼬리 없는 경기 기록 주소로 간다', () => {
    render(
      <TeamRecordsContent
        data={makeTeamRecords([
          makeItem({ gameId: 'game-friendly', tournamentId: null, teamMatchId: 'team-match-9' }),
        ])}
      />,
    );

    expect(screen.getByRole('link')).toHaveAttribute('href', '/team-matches/team-match-9/record');
  });

  // MD-QA #118: 몰수 확정 점수(보통 3:0)는 표시가 없으면 실제 3:0 승패와 같아 보인다.
  describe('몰수 경기 표시', () => {
    it('몰수승·몰수패 행은 결과 칩에 몰수를 붙이고 몰수 확정 점수임을 밝히며, 정상 경기·무승부는 그대로 둔다', () => {
      render(
        <TeamRecordsContent
          data={makeTeamRecords([
            makeItem({ gameId: 'g-win', opponentTeamName: '마포 FC', result: 'WON', isForfeit: true, goalsFor: 3, goalsAgainst: 0 }),
            makeItem({ gameId: 'g-loss', opponentTeamName: '송파 FC', result: 'LOST', isForfeit: true, goalsFor: 0, goalsAgainst: 3 }),
            makeItem({ gameId: 'g-normal', opponentTeamName: '강남 FC', result: 'WON', isForfeit: false }),
            makeItem({ gameId: 'g-draw', opponentTeamName: '용산 FC', result: 'DRAWN', isForfeit: false, goalsFor: 1, goalsAgainst: 1 }),
          ])}
        />,
      );

      expect(screen.getByText('몰수승')).toBeInTheDocument();
      expect(screen.getByText('몰수패')).toBeInTheDocument();
      // 정상 경기의 칩은 여전히 '승'/'무' 이고 몰수 표기가 번지지 않는다.
      expect(screen.getByText('승')).toBeInTheDocument();
      expect(screen.getByText('무')).toBeInTheDocument();
      expect(screen.getAllByText('몰수 확정 점수')).toHaveLength(2);
    });

    // 2026-12-02: 몰수 점수만 얇게(400) 쓰자 목록에서 굵기가 들쭉날쭉해 깨진 표시처럼 보였다.
    it('몰수 점수도 다른 경기와 같은 굵기로 쓰고, 몰수 확정 점수는 회색 알약으로 밝힌다', () => {
      render(
        <TeamRecordsContent
          data={makeTeamRecords([
            makeItem({ gameId: 'g-forfeit', result: 'WON', isForfeit: true, goalsFor: 3, goalsAgainst: 0 }),
            makeItem({ gameId: 'g-normal', result: 'WON', isForfeit: false, goalsFor: 2, goalsAgainst: 1 }),
          ])}
        />,
      );

      expect(screen.getByText('3 : 0').style.fontWeight).toBe('800');
      expect(screen.getByText('2 : 1').style.fontWeight).toBe('800');
      const note = screen.getByText('몰수 확정 점수');
      expect(note.style.background).toBe('var(--surface-soft)');
      expect(note.style.borderRadius).toBe('var(--radius-pill)');
    });

    it('결과를 가린 행은 몰수 표시 없이 결과 비공개로 남는다', () => {
      render(
        <TeamRecordsContent
          data={makeTeamRecords([makeItem({ result: null, goalsFor: null, goalsAgainst: null, isForfeit: false })])}
        />,
      );

      expect(screen.getByText('결과 비공개')).toBeInTheDocument();
      expect(screen.queryByText('몰수 확정 점수')).not.toBeInTheDocument();
    });
  });
});

describe('TeamRecordsContent — 몰수 경기의 펼침 패널 설명', () => {
  const goal = {
    id: 'e-1',
    type: 'GOAL',
    side: 'own',
    jerseyNumber: 7,
    period: 1,
    clockMs: 600_000,
    cardColor: null,
    participantName: '김도윤',
    profileHref: null,
  } as const;
  const open = (item: PublicTeamRecordItem) => {
    render(<TeamRecordsContent data={makeTeamRecords([item])} activeType="all" onChangeType={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: /경기 기록 펼치기/ }));
  };

  it('몰수 경기를 펼치면 패널 머리에 설명이 붙는다', () => {
    open(makeItem({ isForfeit: true, goalsFor: 3, goalsAgainst: 0, events: [goal] }));

    expect(screen.getByText('몰수 전 기록이에요')).toBeInTheDocument();
  });

  it('정상 경기를 펼치면 설명이 없다', () => {
    open(makeItem({ isForfeit: false, events: [goal] }));

    expect(screen.getByText('김도윤')).toBeInTheDocument();
    expect(screen.queryByText('몰수 전 기록이에요')).not.toBeInTheDocument();
  });
});

// 경고 누적 퇴장 — 경기 상세·일정 카드와 같은 규칙으로, 같은 선수의 두 번째 옐로와 같은 시각의 레드를 한 줄로 합친다.
describe('TeamRecordsContent — 경고 누적 퇴장은 한 줄로 합쳐 보인다', () => {
  const card = (id: string, cardColor: 'YELLOW' | 'RED', period: number, clockMs: number) =>
    ({ id, type: 'CARD', side: 'own', jerseyNumber: 7, period, clockMs, cardColor, participantName: '홍길동', profileHref: null }) as const;
  const open = (item: PublicTeamRecordItem) => {
    render(<TeamRecordsContent data={makeTeamRecords([item])} activeType="all" onChangeType={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: /경기 기록 펼치기/ }));
  };

  it('두 번째 옐로와 레드를 한 줄로 합치고 첫 옐로는 그대로 둔다', () => {
    open(makeItem({ events: [card('e-1', 'YELLOW', 1, 600_000), card('e-2', 'YELLOW', 2, 1_860_000), card('e-3', 'RED', 2, 1_860_000)] }));

    expect(screen.getByText('경고 누적 퇴장 (옐로카드 2장, 레드카드)')).toBeInTheDocument();
    expect(screen.getAllByText('옐로카드')).toHaveLength(1);
    expect(screen.queryByText('레드카드')).not.toBeInTheDocument();
  });

  it('옐로 한 장과 같은 시각의 레드는 합치지 않는다', () => {
    open(makeItem({ events: [card('e-1', 'YELLOW', 2, 1_860_000), card('e-2', 'RED', 2, 1_860_000)] }));

    expect(screen.queryByText('경고 누적 퇴장 (옐로카드 2장, 레드카드)')).not.toBeInTheDocument();
    expect(screen.getByText('옐로카드')).toBeInTheDocument();
    expect(screen.getByText('레드카드')).toBeInTheDocument();
  });
});

describe('TeamRecordsContent — 미리보기(팀 상세 기록 탭)', () => {
  const items = Array.from({ length: 7 }, (_, i) =>
    makeItem({ gameId: `g-${i}`, opponentTeamName: `상대 ${i + 1}`, tournamentId: null, tournamentTitle: null }),
  );

  it('previewLimit 만큼만 그리고 나머지는 전체 보기 버튼으로 넘긴다(더 보기 없음)', () => {
    render(
      <TeamRecordsContent data={makeTeamRecords(items)} hasNextPage previewLimit={5} viewAllHref="/teams/team-1/records?type=league" />,
    );

    expect(screen.getByText('상대 5')).toBeInTheDocument();
    expect(screen.queryByText('상대 6')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '팀 경기 기록 전체 보기' })).toHaveAttribute('href', '/teams/team-1/records?type=league');
    expect(screen.queryByRole('button', { name: '더 보기' })).not.toBeInTheDocument();
  });

  it('경기가 5개 이하이고 다음 쪽도 없으면 전체 보기 버튼을 두지 않는다', () => {
    render(<TeamRecordsContent data={makeTeamRecords(items.slice(0, 5))} previewLimit={5} viewAllHref="/teams/team-1/records" />);

    expect(screen.getByText('상대 5')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '팀 경기 기록 전체 보기' })).not.toBeInTheDocument();
  });

  it('5개뿐이어도 서버에 다음 쪽이 있으면 전체 보기 버튼을 둔다', () => {
    render(<TeamRecordsContent data={makeTeamRecords(items.slice(0, 5))} hasNextPage previewLimit={5} viewAllHref="/teams/team-1/records" />);

    expect(screen.getByRole('link', { name: '팀 경기 기록 전체 보기' })).toBeInTheDocument();
  });

  it('미리보기가 아니면(팀 전적 화면) 전부 그리고 더 보기를 그대로 둔다', () => {
    render(<TeamRecordsContent data={makeTeamRecords(items)} hasNextPage onLoadMore={() => {}} />);

    expect(screen.getByText('상대 7')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '더 보기' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '팀 경기 기록 전체 보기' })).not.toBeInTheDocument();
  });
});
