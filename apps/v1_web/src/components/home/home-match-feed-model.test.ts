import { describe, expect, it } from 'vitest';
import type { V1Match, V1TeamMatch } from '@/types/api';
import { buildHomeFeed } from './home-match-feed-model';

const match = { matchId: 'm1', title: '용병', startsAt: '2026-12-29T12:00:00.000Z', placeName: 'A구장', capacity: 6, participantCount: 2 } as V1Match;
const teamMatch = { teamMatchId: 't1', title: '팀', startsAt: '2026-12-29T09:00:00.000Z', placeName: 'B구장' } as V1TeamMatch;

describe('buildHomeFeed', () => {
  it('두 목록을 시작 시각순으로 섞는다', () => {
    expect(buildHomeFeed([match], [teamMatch], null).map((row) => row.href)).toEqual(['/team-matches/t1', '/matches/m1']);
  });

  it('시간 조건은 KST 시각으로 거른다', () => {
    // 09:00Z = 18시, 12:00Z = 21시
    expect(buildHomeFeed([match], [teamMatch], 20).map((row) => row.href)).toEqual(['/matches/m1']);
  });
});
