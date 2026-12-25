import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LeagueOverviewClient } from './league-overview-client';

const mocks = vi.hoisted(() => ({
  league: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  teams: [] as Array<{ teamId: string; name: string }>,
  refetchLeague: vi.fn(),
  refetchSettings: vi.fn(),
}));

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-leagues', () => ({
  useV1AdminLeagueMatch: () => mocks.league,
  useV1AdminLeagueTeams: () => ({ data: { leagueId: 'league-1', teams: mocks.teams } }),
}));
vi.mock('@/hooks/use-league-settings', () => ({
  useLeagueSettings: () => mocks.settings,
}));

function setupLoaded() {
  mocks.teams = [
    { teamId: 't1', name: '독수리FC' },
    { teamId: 't2', name: '호랑이FC' },
  ];
  mocks.league = {
    isPending: false,
    isError: false,
    error: null,
    refetch: mocks.refetchLeague,
    data: {
      leagueId: 'league-1',
      seriesId: null,
      title: '봄 풋살 리그',
      state: 'active',
      lifecycleStatus: 'in_progress',
      isPublic: true,
      teamIds: ['t1', 't2'],
      startsOn: '2026-04-01T00:00:00.000Z',
      maxTeams: 8,
      minPlayers: 5,
      maxPlayers: 12,
      registrationDeadlineAt: null,
      registrationOpen: false,
      entryFee: 30000,
      entryFeeConfiguredAt: '2026-03-01T00:00:00.000Z',
      activeRegistrationCount: 2,
      confirmedRegistrationCount: 2,
      fixtures: [
        {
          teamMatchId: 'fx-1',
          title: '1주차',
          homeTeamId: 't1',
          awayTeamId: 't2',
          startAt: '2026-04-04T01:00:00.000Z',
          placeName: '상암구장',
          status: 'matched',
          resultStage: 'awaiting_approval',
          gameState: 'ENDED',
        },
      ],
    },
  };
  mocks.settings = {
    isPending: false,
    isError: false,
    error: null,
    refetch: mocks.refetchSettings,
    data: {
      leagueId: 'league-1',
      endsOn: '2026-05-31T14:59:59.999Z',
      regionId: 'region-1',
      minPlayers: 5,
      maxPlayers: 12,
    },
  };
}

describe('LeagueOverviewClient', () => {
  beforeEach(() => setupLoaded());
  afterEach(() => cleanup());

  it('지금 할 일 카드, 운영 요약, KPI 링크, 준비 항목 체크리스트를 함께 보여 준다', () => {
    render(<LeagueOverviewClient leagueId="league-1" />);

    expect(screen.getByRole('region', { name: '지금 할 일' })).toHaveTextContent('독수리FC vs 호랑이FC');
    expect(screen.getByRole('region', { name: '리그 운영 요약' })).toHaveTextContent('정원 8팀 · 5~12명');
    expect(screen.getByRole('region', { name: '리그 운영 요약' })).toHaveTextContent('마감 없음');
    expect(screen.getByRole('link', { name: '참가 팀 2팀, 일정으로 이동' })).toHaveAttribute(
      'href',
      '/admin/league-matches/league-1/schedule',
    );
    expect(screen.getByRole('link', { name: '경기 1개, 일정으로 이동' })).toHaveAttribute(
      'href',
      '/admin/league-matches/league-1/schedule',
    );
    expect(screen.getByRole('region', { name: '준비 항목' })).toHaveTextContent('30,000원');
  });

  it('명단 상한이 null이면 제한 없음으로 표시한다', () => {
    mocks.settings = {
      isPending: false,
      isError: false,
      error: null,
      refetch: mocks.refetchSettings,
      data: {
        leagueId: 'league-1',
        endsOn: '2026-05-31T14:59:59.999Z',
        regionId: 'region-1',
        minPlayers: 1,
        maxPlayers: null,
      },
    };
    render(<LeagueOverviewClient leagueId="league-1" />);
    expect(screen.getByRole('region', { name: '리그 운영 요약' })).toHaveTextContent('정원 8팀 · 제한 없음');
  });

  it('리그 설정 조회가 실패하면 오류 상태와 다시 시도 버튼을 보여 준다', () => {
    mocks.settings = {
      isPending: false,
      isError: true,
      error: new Error('설정을 불러오지 못했어요.'),
      refetch: mocks.refetchSettings,
      data: undefined,
    };
    render(<LeagueOverviewClient leagueId="league-1" />);
    expect(screen.getByText('설정을 불러오지 못했어요.')).toBeInTheDocument();
    screen.getByRole('button', { name: '다시 시도하기' }).click();
    expect(mocks.refetchSettings).toHaveBeenCalledTimes(1);
    expect(mocks.refetchLeague).not.toHaveBeenCalled();
  });

  it('리그 체계에 속한 리그는 리그 체계 · 승강 관리 바로가기를 보여 주고 종료 시 강조한다', () => {
    (mocks.league as { data: Record<string, unknown> }).data.seriesId = 'series-1';
    (mocks.league as { data: Record<string, unknown> }).data.state = 'completed';
    render(<LeagueOverviewClient leagueId="league-1" />);

    const link = screen.getByRole('link', { name: '리그 체계 · 승강 관리' });
    expect(link).toHaveAttribute('href', '/admin/league-series/series-1');
    expect(link.className).toContain('bg-[var(--blue500)]');
  });
});
