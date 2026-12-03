import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TeamChatFab, TeamFeeTab, TeamRecordsTab } from './team-detail-member-tabs';

const recordsQuery = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/components/public-game-records/use-public-game-records', () => ({
  usePublicTeamRecords: () => recordsQuery.current,
}));

function recordItem(i: number) {
  return {
    gameId: `g-${i}`,
    teamMatchId: null,
    tournamentId: null,
    tournamentTitle: null,
    leagueId: null,
    leagueTitle: null,
    type: 'friendly',
    opponentTeamId: `opp-${i}`,
    opponentTeamName: `상대 ${i}`,
    opponentTeamLogoUrl: null,
    result: 'WON',
    goalsFor: 2,
    goalsAgainst: 1,
    penalties: null,
    isForfeit: false,
    events: [],
    playedAt: '2026-11-01T02:00:00.000Z',
  };
}

describe('소속 회원 팀 상세 탭 부품', () => {
  it('팀 채팅 동그란 버튼은 이름으로 읽히고 누르면 채팅을 연다', async () => {
    const onClick = vi.fn();
    render(<TeamChatFab onClick={onClick} />);
    await userEvent.setup().click(screen.getByRole('button', { name: '팀 채팅' }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('채팅방을 여는 중에는 다시 누를 수 없고 그 상태를 읽어 준다', () => {
    render(<TeamChatFab onClick={vi.fn()} pending />);
    const button = screen.getByRole('button', { name: '팀 채팅 여는 중' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
  });

  it.each([
    [30000, '30,000원'],
    [0, '회비가 없어요'],
    [null, '정하지 않았어요'],
  ])('회비 탭은 월 회비 %s 를 %s 로 보인다', (fee, label) => {
    render(<TeamFeeTab fee={fee} />);
    expect(screen.getByText('월 회비')).toBeInTheDocument();
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '회비 금액 바꾸기' })).toBeNull();
  });

  it('운영진에게만 회비 금액을 바꾸러 가는 링크가 붙는다', () => {
    render(<TeamFeeTab fee={30000} editHref="/teams/team-1/edit" />);
    expect(screen.getByRole('link', { name: '회비 금액 바꾸기' })).toHaveAttribute('href', '/teams/team-1/edit');
  });
});

describe('기록 탭', () => {
  it('경기는 5개까지만 보이고, 전체 보기는 고른 종류를 넘겨 팀 전적 화면으로 간다', async () => {
    const empty = { played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0 };
    recordsQuery.current = {
      data: {
        pages: [{
          teamId: 'team-1', teamName: '수용 테스트팀1', teamLogoUrl: null, availableSeasons: ['2026'],
          summary: { ...empty, played: 7, won: 7, byType: { league: empty, tournament: empty, friendly: empty } },
          items: Array.from({ length: 7 }, (_, i) => recordItem(i + 1)),
          nextCursor: null,
        }],
      },
      isPending: false, isError: false, error: null, refetch: vi.fn(), hasNextPage: false,
    };
    render(<TeamRecordsTab teamId="team-1" />);

    expect(screen.getByText('상대 5')).toBeInTheDocument();
    expect(screen.queryByText('상대 6')).toBeNull();
    const viewAll = screen.getByRole('link', { name: '팀 경기 기록 전체 보기' });
    expect(viewAll).toHaveAttribute('href', '/teams/team-1/records');
    expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull();

    await userEvent.setup().click(screen.getByRole('tab', { name: '리그' }));
    expect(screen.getByRole('link', { name: '팀 경기 기록 전체 보기' })).toHaveAttribute('href', '/teams/team-1/records?type=league');
  });
});
