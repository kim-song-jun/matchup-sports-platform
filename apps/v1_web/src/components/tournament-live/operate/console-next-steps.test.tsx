import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PublicDetailAccessContext } from '../result-public-view';
import { ConsoleNextSteps } from './console-next-steps';

const mocks = vi.hoisted(() => ({
  useV1Tournament: vi.fn(),
  usePathname: vi.fn(),
  useTournamentOpsRole: vi.fn(),
}));

vi.mock('@/hooks/use-v1-api', () => ({
  useV1Tournament: (...args: unknown[]) => mocks.useV1Tournament(...args),
}));
vi.mock('@/components/tournament-ops/role-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/tournament-ops/role-context')>()),
  useTournamentOpsRole: () => mocks.useTournamentOpsRole(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => mocks.usePathname(),
}));

const LEAGUE_DETAIL = {
  kind: 'regular_league',
  fixtures: [],
  leagueFixtures: [
    { teamMatchId: 'm1', title: '1주차 1경기', startAt: '2026-09-30T01:10:00Z', status: 'completed', homeTeamId: 't1', awayTeamId: 't2' },
    { teamMatchId: 'm2', title: '2주차 1경기', startAt: '2026-10-07T01:10:00Z', status: 'matched', homeTeamId: 't2', awayTeamId: 't3' },
  ],
  participantTeams: [
    { teamId: 't1', teamName: '마포 레인저스' },
    { teamId: 't2', teamName: '한강 로버스' },
    { teamId: 't3', teamName: '송파 유나이티드' },
  ],
};

describe('ConsoleNextSteps', () => {
  beforeEach(() => {
    mocks.usePathname.mockReturnValue('/admin/live/league-1/fixtures/m1/operate');
    mocks.useTournamentOpsRole.mockReturnValue('TOURNAMENT_DIRECTOR');
  });

  it('리그: 리그 순위표와 어드민 콘솔 경로의 다음 경기로 이어진다', () => {
    mocks.useV1Tournament.mockReturnValue({ data: LEAGUE_DETAIL, isSuccess: true });
    render(<ConsoleNextSteps tournamentId="league-1" fixtureId="m1" />);

    expect(screen.getByRole('link', { name: '순위표 보기' })).toHaveAttribute('href', '/league-matches/league-1');
    // 리그명·주차만으로는 어느 팀 경기인지 몰라 홈·원정 팀 이름으로 부른다(MD-QA #151).
    expect(screen.getByRole('link', { name: '다음 경기 · 한강 로버스 vs 송파 유나이티드' })).toHaveAttribute(
      'href',
      '/admin/live/league-1/fixtures/m2/operate',
    );
  });

  it('스태프 표면에서 열었으면 스태프 콘솔 경로로 이어진다', () => {
    mocks.usePathname.mockReturnValue('/tournament-ops/tournaments/league-1/fixtures/m1/operate');
    mocks.useV1Tournament.mockReturnValue({ data: LEAGUE_DETAIL, isSuccess: true });
    render(<ConsoleNextSteps tournamentId="league-1" fixtureId="m1" />);

    expect(screen.getByRole('link', { name: /다음 경기/ })).toHaveAttribute(
      'href',
      '/tournament-ops/tournaments/league-1/fixtures/m2/operate',
    );
  });

  it('대회: 대회 결과 화면으로 이어지고, 남은 경기가 없으면 다음 경기 링크가 없다', () => {
    mocks.usePathname.mockReturnValue('/tournament-ops/tournaments/t-1/fixtures/f1/operate');
    mocks.useV1Tournament.mockReturnValue({
      isSuccess: true,
      data: {
        kind: 'regular_tournament',
        leagueFixtures: [],
        participantTeams: [],
        fixtures: [{ id: 'f1', scheduledAt: '2026-09-30T01:00:00Z', liveStatus: 'ended', homeTeamName: 'A', awayTeamName: 'B' }],
      },
    });
    render(<ConsoleNextSteps tournamentId="t-1" fixtureId="f1" />);

    expect(screen.getByRole('link', { name: '대회 결과 보기' })).toHaveAttribute('href', '/tournaments/t-1/results');
    expect(screen.queryByRole('link', { name: /다음 경기/ })).toBeNull();
  });

  it('대회 상세를 아직 못 받았으면 다음 경기도 공개 화면 링크도 지어내지 않는다', () => {
    mocks.useV1Tournament.mockReturnValue({ data: undefined, isSuccess: false, isError: false });
    render(<ConsoleNextSteps tournamentId="league-1" fixtureId="m1" />);

    expect(screen.queryByRole('link', { name: /다음 경기/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /대회 결과 보기|순위표 보기/ })).toBeNull();
    expect(screen.queryByText('대회를 공개하면 참가자 화면에서 볼 수 있어요.')).toBeNull();
  });

  it('공개 상세가 닫힌 대회(배정 응답이 알려 줌): 공개 상세를 묻지 않고 이유 한 줄을 둔다', () => {
    mocks.usePathname.mockReturnValue('/tournament-ops/tournaments/t-1/fixtures/f1/operate');
    mocks.useV1Tournament.mockReturnValue({ data: undefined, isSuccess: false, isError: false, isPending: true });
    render(
      <PublicDetailAccessContext.Provider value="closed">
        <ConsoleNextSteps tournamentId="t-1" fixtureId="f1" />
      </PublicDetailAccessContext.Provider>,
    );

    expect(screen.getByText('대회를 공개하면 참가자 화면에서 볼 수 있어요.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /대회 결과 보기|순위표 보기/ })).toBeNull();
    expect(mocks.useV1Tournament).toHaveBeenCalledWith('t-1', expect.objectContaining({ enabled: false }));
  });

  it('결과 고치기: 이 경기를 고른 채 고치는 화면으로 간다 — 어드민 표면', () => {
    mocks.useV1Tournament.mockReturnValue({ data: LEAGUE_DETAIL, isSuccess: true });
    render(<ConsoleNextSteps tournamentId="league-1" fixtureId="m1" />);

    expect(screen.getByRole('link', { name: '결과 고치기' })).toHaveAttribute(
      'href',
      '/admin/live/league-1/results?fixtureId=m1',
    );
  });

  it('결과 고치기: 스태프 표면에서는 스태프 경로로, 플랫폼 운영자에게도 열린다', () => {
    mocks.usePathname.mockReturnValue('/tournament-ops/tournaments/t-1/fixtures/f1/operate');
    mocks.useTournamentOpsRole.mockReturnValue('PLATFORM_OPS');
    mocks.useV1Tournament.mockReturnValue({ isSuccess: true, data: { kind: 'regular_tournament', leagueFixtures: [], fixtures: [], participantTeams: [] } });
    render(<ConsoleNextSteps tournamentId="t-1" fixtureId="f1" />);

    expect(screen.getByRole('link', { name: '결과 고치기' })).toHaveAttribute(
      'href',
      '/tournament-ops/tournaments/t-1/results?fixtureId=f1',
    );
  });

  it.each(['FIELD_OPERATOR', 'SUPPORT_READONLY'] as const)(
    '결과 고치기: %s 는 고칠 권한이 없어 링크를 보이지 않는다 (순위표는 그대로)',
    (role) => {
      mocks.useTournamentOpsRole.mockReturnValue(role);
      mocks.useV1Tournament.mockReturnValue({ data: LEAGUE_DETAIL, isSuccess: true });
      render(<ConsoleNextSteps tournamentId="league-1" fixtureId="m1" />);

      expect(screen.queryByRole('link', { name: '결과 고치기' })).toBeNull();
      expect(screen.getByRole('link', { name: '순위표 보기' })).toBeInTheDocument();
    },
  );

  it('비공개 대회: 404 가 될 「대회 결과 보기」 대신 이유 한 줄을 두고, 그 404 는 오류 로그로 보내지 않게 묻는다', () => {
    mocks.usePathname.mockReturnValue('/tournament-ops/tournaments/t-1/fixtures/f1/operate');
    mocks.useV1Tournament.mockReturnValue({ data: undefined, isError: true, error: { code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' } });
    render(<ConsoleNextSteps tournamentId="t-1" fixtureId="f1" />);

    expect(screen.getByText('대회를 공개하면 참가자 화면에서 볼 수 있어요.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /대회 결과 보기|순위표 보기/ })).toBeNull();
    expect(screen.getByRole('link', { name: '결과 고치기' })).toBeInTheDocument();
    expect(mocks.useV1Tournament).toHaveBeenCalledWith('t-1', expect.objectContaining({ expectedErrorCodes: ['TOURNAMENT_NOT_FOUND'] }));
  });
});

