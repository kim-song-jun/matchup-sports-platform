import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { useMyMatchRosterTeam } from '@/components/game-roster/use-my-match-roster-team';
import { MatchPageClient } from './match-page-client';

const match = vi.hoisted(() => ({ unassigned: false }));
vi.mock('@/components/public-game-records/use-public-game-records', () => ({
  usePublicMatch: () => ({
    data: {
      gameId: 'g1',
      tournamentTitle: '대회',
      scheduledAt: '2026-09-08T10:00:00.000Z',
      home: match.unassigned ? null : { registrationId: 'r1', teamId: 'team-h', teamName: '홈' },
      away: match.unassigned ? null : { registrationId: 'r2', teamId: 'team-a', teamName: '원정' },
    },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
}));
vi.mock('@/components/public-game-records/match-detail-content', () => ({
  MatchDetailContent: ({ afterHeader }: { afterHeader?: ReactNode }) => (
    <div data-testid="detail-after-header">{afterHeader}</div>
  ),
}));
vi.mock('@/components/public-game-records/attest-requests', () => ({ AttestRequestsSection: () => null }));
vi.mock('@/components/public-game-records/claim-my-record', () => ({ ClaimMyRecordSection: () => null }));
vi.mock('@/components/tournaments/tournament-inquiry-section', () => ({ TournamentInquirySection: () => null }));
// 우리 팀 판별·카드 내부는 match-team-roster-card.test.tsx 가 실제 훅으로 검증한다.
vi.mock('@/components/game-roster/use-my-match-roster-team', () => ({
  useMyMatchRosterTeam: vi.fn(() => ({ status: 'resolved', teamId: 'team-a', gameId: 'g1', viewerUserId: 'user-me' })),
}));
vi.mock('@/components/game-roster/match-team-roster-card', () => ({
  MatchTeamRosterCard: ({ team }: { team: { status: string } }) => <div data-testid="roster-card">{team.status}</div>,
}));

describe('MatchPageClient', () => {
  it('두 팀 id·gameId 로 우리 팀을 찾고, 우리 팀 출전 카드를 기록 헤더 바로 아래에 둔다', () => {
    render(<MatchPageClient tournamentId="t1" fixtureId="fx-1" />);
    expect(vi.mocked(useMyMatchRosterTeam)).toHaveBeenLastCalledWith({ teamIds: ['team-h', 'team-a'], gameId: 'g1', sidesUnassigned: false });
    expect(screen.getByTestId('detail-after-header')).toContainElement(screen.getByTestId('roster-card'));
  });

  // 4강·결승처럼 두 자리 모두 팀이 아직 없는 경기는 명단이 없다 — 내 팀마다 명단을 부르면 404 만 쌓인다.
  it('두 자리가 모두 비어 있으면 명단 조회를 건너뛰도록 알린다', () => {
    match.unassigned = true;
    render(<MatchPageClient tournamentId="t1" fixtureId="fx-1" />);
    expect(vi.mocked(useMyMatchRosterTeam)).toHaveBeenLastCalledWith({ teamIds: [null, null], gameId: 'g1', sidesUnassigned: true });
    match.unassigned = false;
  });
});
