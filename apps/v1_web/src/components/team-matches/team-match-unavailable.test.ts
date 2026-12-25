import { describe, expect, it } from 'vitest';
import { isTeamMatchInPlayOrOver, teamMatchUnavailableReason } from './team-match-unavailable';
import type { V1TeamMatchApiStatus } from '@/types/api';

type Match = Parameters<typeof teamMatchUnavailableReason>[1];
const match = (overrides: Partial<Match> = {}): Match => ({ apiStatus: 'recruiting', closed: false, live: false, completionPending: false, league: null, ...overrides });

describe('teamMatchUnavailableReason', () => {
  it('has no reason while the match still takes applications', () => {
    expect(teamMatchUnavailableReason('default', match())).toBeNull();
  });

  it.each([
    ['진행 중', match({ live: true, closed: true, apiStatus: 'matched' }), '지금 경기 중이라 신청은 끝났어요'],
    ['종료 확인 중', match({ completionPending: true, closed: true, apiStatus: 'matched' }), '경기가 끝나 결과를 확인하고 있어요'],
    ['끝난 경기', match({ closed: true, apiStatus: 'completed' }), '끝난 경기라 신청할 수 없어요'],
    ['시간이 지난 경기', match({ closed: true, apiStatus: 'expired' }), '경기 시간이 지나 신청할 수 없어요'],
    ['취소된 경기', match({ closed: true, apiStatus: 'cancelled' }), '취소된 팀매치라 신청할 수 없어요'],
    ['상대가 정해진 경기', match({ closed: true, apiStatus: 'matched' }), '상대 팀이 정해져 신청이 끝났어요'],
    ['호스트가 마감한 경기', match({ closed: true, apiStatus: 'closed' }), '신청이 마감된 팀매치예요'],
    ['리그 대진', match({ closed: true, apiStatus: 'matched', league: { leagueId: 'lg-1', title: '가을 리그' } }), '리그 경기라 따로 신청하지 않아요'],
  ] as const)('%s 는 그 상태에 맞는 이유를 말한다', (_name, input, reason) => {
    expect(teamMatchUnavailableReason('default', input)).toBe(reason);
  });

  it('answers a cancelled mode as cancelled whatever the API status says', () => {
    expect(teamMatchUnavailableReason('cancelled', match({ apiStatus: 'matched', closed: true }))).toBe('취소된 팀매치라 신청할 수 없어요');
  });

  it('prefers the live reason over the fixed-opponent one', () => {
    // A live match is also `matched`; the viewer needs "in play", not "opponent fixed".
    expect(teamMatchUnavailableReason('default', match({ live: true, closed: true, apiStatus: 'matched' }))).toContain('경기 중');
  });

  it('gives every closed API status a reason, so no closed match falls through to a bare disabled button', () => {
    const statuses: V1TeamMatchApiStatus[] = ['closed', 'matched', 'cancelled', 'completed', 'expired'];
    statuses.forEach((apiStatus) => {
      expect(teamMatchUnavailableReason('default', match({ apiStatus, closed: true })), apiStatus).not.toBeNull();
    });
  });
});

describe('isTeamMatchInPlayOrOver', () => {
  it.each([
    ['진행 중', match({ live: true })],
    ['종료 확인 중', match({ completionPending: true })],
    ['끝난 경기', match({ apiStatus: 'completed' })],
    ['시간이 지난 경기', match({ apiStatus: 'expired' })],
    ['취소된 경기', match({ apiStatus: 'cancelled' })],
  ])('is true for %s', (_name, input) => {
    expect(isTeamMatchInPlayOrOver('default', input)).toBe(true);
  });

  it('is true for a cancelled mode and false for matches that have not started', () => {
    expect(isTeamMatchInPlayOrOver('cancelled', match())).toBe(true);
    expect(isTeamMatchInPlayOrOver('default', match())).toBe(false);
    expect(isTeamMatchInPlayOrOver('default', match({ closed: true, apiStatus: 'matched' }))).toBe(false);
  });
});
