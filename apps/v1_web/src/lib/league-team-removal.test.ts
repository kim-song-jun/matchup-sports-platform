import { describe, expect, it } from 'vitest';
import type { V1LeagueFixture } from '@/types/league-match';
import { leagueTeamRemovalEffect } from './league-team-removal';

function fixture(teamMatchId: string, overrides: Partial<V1LeagueFixture> = {}): V1LeagueFixture {
  return {
    teamMatchId, title: teamMatchId, homeTeamId: 't1', awayTeamId: 't2', startAt: '2030-01-07T10:00:00.000Z',
    placeName: '구장', status: 'matched', resultStage: 'not_entered', gameState: 'SCHEDULED', ...overrides,
  };
}

describe('leagueTeamRemovalEffect', () => {
  it('시작 전 자리 경기는 자리를 비우고, 자리 없는 경기는 취소로 센다 — 남의 경기와 취소된 경기는 빼고', () => {
    expect(
      leagueTeamRemovalEffect(
        [
          fixture('slot-home', { homeSlotId: 's1', awaySlotId: 's2' }),
          fixture('slot-away', { homeTeamId: 't3', awayTeamId: 't1', homeSlotId: 's3', awaySlotId: 's1' }),
          fixture('legacy-1'),
          fixture('legacy-2', { homeTeamId: 't3', awayTeamId: 't1' }),
          fixture('other', { homeTeamId: 't2', awayTeamId: 't3', homeSlotId: 's2', awaySlotId: 's3' }),
          fixture('gone', { status: 'cancelled' }),
        ],
        't1',
      ),
    ).toEqual({ releasedCount: 2, cancelledCount: 2 });
  });

  it('자리를 쓰는 경기가 하나라도 시작했으면 그 자리의 시작 전 경기까지 취소로 센다', () => {
    expect(
      leagueTeamRemovalEffect(
        [
          fixture('ended', { homeSlotId: 's1', awaySlotId: 's2', gameState: 'ENDED' }),
          fixture('upcoming', { homeSlotId: 's1', awaySlotId: 's3', awayTeamId: 't3' }),
        ],
        't1',
      ),
    ).toEqual({ releasedCount: 0, cancelledCount: 2 });
  });

  it('상대 자리가 시작한 경기를 갖고 있어도 이 팀 자리가 시작 전이면 비우기다', () => {
    expect(
      leagueTeamRemovalEffect(
        [
          fixture('mine', { homeSlotId: 's1', awaySlotId: 's2' }),
          fixture('theirs', { homeTeamId: 't2', awayTeamId: 't3', homeSlotId: 's2', awaySlotId: 's3', gameState: 'ENDED' }),
        ],
        't1',
      ),
    ).toEqual({ releasedCount: 1, cancelledCount: 0 });
  });
});
