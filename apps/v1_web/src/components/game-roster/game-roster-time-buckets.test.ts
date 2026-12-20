import { describe, expect, it } from 'vitest';
import { bucketGameIndexes, gameTimeBucket } from './game-roster-time-buckets';

// 2026-12-21 09:30 KST (= 00:30 UTC).
const NOW = new Date('2026-12-21T00:30:00.000Z');

describe('gameTimeBucket — 한국 달력 날짜 기준', () => {
  it.each([
    ['오늘 한국 자정 직후 경기(UTC 날짜로는 어제)', '2026-12-20T15:10:00.000Z', 'upcoming'],
    ['오늘 밤 경기', '2026-12-21T14:00:00.000Z', 'upcoming'],
    ['어제 한국 밤 11시 30분', '2026-12-20T14:30:00.000Z', 'overdue'],
    ['14일 뒤(그날 포함)', '2027-01-04T10:00:00.000Z', 'upcoming'],
    ['15일 뒤', '2027-01-05T00:00:00.000Z', 'later'],
    ['15일 뒤 한국 자정 직후(UTC 날짜로는 14일 뒤)', '2027-01-04T15:00:00.000Z', 'later'],
    ['한 달 전', '2026-11-20T01:00:00.000Z', 'overdue'],
  ])('%s', (_label, scheduledAt, expected) => {
    expect(gameTimeBucket(scheduledAt, NOW)).toBe(expected);
  });

  it('날짜가 없거나 읽을 수 없으면 날짜 미정이다', () => {
    expect(gameTimeBucket(null, NOW)).toBe('undated');
    expect(gameTimeBucket('날짜 아님', NOW)).toBe('undated');
  });
});

describe('bucketGameIndexes', () => {
  it('모든 경기가 정확히 한 묶음에 들어가고 묶음 안 순서는 입력 순서를 지킨다', () => {
    const games = [
      { scheduledAt: '2026-11-07T11:00:00.000Z' },
      { scheduledAt: null },
      { scheduledAt: '2026-12-27T01:00:00.000Z' },
      { scheduledAt: '2026-12-22T01:00:00.000Z' },
      { scheduledAt: '2027-02-01T01:00:00.000Z' },
      { scheduledAt: null },
      { scheduledAt: '2026-10-10T01:00:00.000Z' },
    ];
    const buckets = bucketGameIndexes(games, NOW);
    expect(buckets).toEqual({ upcoming: [2, 3], later: [4], overdue: [0, 6], undated: [1, 5] });
    expect(Object.values(buckets).flat().sort()).toEqual(games.map((_, index) => index));
  });
});
