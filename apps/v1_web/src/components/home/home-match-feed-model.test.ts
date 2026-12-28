import { describe, expect, it } from 'vitest';
import type { V1Match, V1TeamMatch } from '@/types/api';
import { buildHomeFeed } from './home-match-feed-model';

const match = { matchId: 'm1', title: '용병', startsAt: '2026-12-29T12:00:00.000Z', placeName: 'A구장', capacity: 6, participantCount: 2 } as V1Match;
const teamMatch = { teamMatchId: 't1', title: '팀', startsAt: '2026-12-29T09:00:00.000Z', placeName: 'B구장' } as V1TeamMatch;

describe('buildHomeFeed', () => {
  it('두 목록을 시작 시각순으로 섞는다', () => {
    expect(buildHomeFeed([match], [teamMatch], false).map((row) => row.href)).toEqual(['/team-matches/t1', '/matches/m1']);
  });

  it('구장 확정 조건은 장소가 미정인 경기를 뺀다', () => {
    const undecided = { ...teamMatch, teamMatchId: 't2', placeName: '장소 미정' };
    expect(buildHomeFeed([match], [undecided], true).map((row) => row.href)).toEqual(['/matches/m1']);
  });
});
