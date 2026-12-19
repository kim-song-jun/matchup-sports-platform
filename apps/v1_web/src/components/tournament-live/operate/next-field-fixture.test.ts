import { describe, expect, it } from 'vitest';
import type { V1TournamentOperationsBoardItem } from '@/types/api';
import { findNextFieldFixture } from './next-field-fixture';

function item(fixtureId: string, over: Partial<V1TournamentOperationsBoardItem> = {}): V1TournamentOperationsBoardItem {
  return {
    fixtureId,
    tournamentId: 't-1',
    round: 'QUARTER',
    fixtureNumber: 1,
    legNumber: 1,
    groupName: null,
    displayTitle: null,
    gameId: `g-${fixtureId}`,
    gameState: 'SCHEDULED',
    fieldId: 'field-a',
    fieldName: 'A구장',
    homeTeamName: `${fixtureId} 홈`,
    awayTeamName: `${fixtureId} 원정`,
    homeRegistrationId: null,
    awayRegistrationId: null,
    scheduledAt: '2026-12-20T01:00:00Z',
    currentScore: null,
    currentRevisionState: null,
    warnings: [],
    version: 1,
    revisionId: null,
    stableRevision: 'r1',
    ...over,
  };
}

describe('findNextFieldFixture', () => {
  it('같은 구장의 다음 경기를 고르고, 그 사이에 잡힌 다른 구장 경기는 건너뛴다', () => {
    const items = [
      item('f1', { scheduledAt: '2026-12-20T01:00:00Z', gameState: 'ENDED' }),
      // 일정은 더 이르지만 B구장 경기 — A구장 운영자가 넘어갈 곳이 아니다.
      item('f2', { scheduledAt: '2026-12-20T01:20:00Z', fieldId: 'field-b', fieldName: 'B구장' }),
      item('f3', { scheduledAt: '2026-12-20T01:40:00Z' }),
      item('f4', { scheduledAt: '2026-12-20T02:00:00Z', fieldId: 'field-b', fieldName: 'B구장' }),
    ];

    expect(findNextFieldFixture(items, 'f1')).toEqual({ kind: 'next', fixtureId: 'f3', label: 'f3 홈 vs f3 원정', fieldName: 'A구장', teamsDecided: true });
    // 반대 구장에서도 같은 규칙이 지켜진다 — A구장 경기를 B구장의 다음으로 부르지 않는다.
    expect(findNextFieldFixture(items, 'f2')).toMatchObject({ kind: 'next', fixtureId: 'f4', fieldName: 'B구장' });
  });

  it('입력 배열의 순서가 아니라 일정 시각 순으로 다음을 정한다', () => {
    const items = [
      item('late', { scheduledAt: '2026-12-20T03:00:00Z' }),
      item('current', { scheduledAt: '2026-12-20T01:00:00Z', gameState: 'ENDED' }),
      item('early', { scheduledAt: '2026-12-20T02:00:00Z' }),
    ];

    expect(findNextFieldFixture(items, 'current')).toMatchObject({ kind: 'next', fixtureId: 'early' });
  });

  it('같은 시각이면 경기 번호 순이고, 시각이 없는 경기는 맨 뒤다', () => {
    const items = [
      item('current', { scheduledAt: '2026-12-20T01:00:00Z', fixtureNumber: 1, gameState: 'ENDED' }),
      item('unscheduled', { scheduledAt: null, fixtureNumber: 2 }),
      item('second', { scheduledAt: '2026-12-20T02:00:00Z', fixtureNumber: 4 }),
      item('first', { scheduledAt: '2026-12-20T02:00:00Z', fixtureNumber: 3 }),
    ];

    expect(findNextFieldFixture(items, 'current')).toMatchObject({ fixtureId: 'first' });
    expect(findNextFieldFixture([items[0], items[1]], 'current')).toMatchObject({ fixtureId: 'unscheduled' });
  });

  it('이미 끝났거나 취소된 같은 구장 경기는 건너뛴다', () => {
    const items = [
      item('current', { scheduledAt: '2026-12-20T01:00:00Z', gameState: 'ENDED' }),
      item('done', { scheduledAt: '2026-12-20T02:00:00Z', gameState: 'ENDED' }),
      item('cancelled', { scheduledAt: '2026-12-20T03:00:00Z', gameState: 'CANCELLED' }),
      item('playing', { scheduledAt: '2026-12-20T04:00:00Z', gameState: 'LIVE' }),
    ];

    expect(findNextFieldFixture(items, 'current')).toMatchObject({ fixtureId: 'playing' });
  });

  it('같은 구장에 남은 경기가 없으면 다른 구장 경기로 넘기지 않고 마지막이라 답한다', () => {
    const items = [
      item('current', { scheduledAt: '2026-12-20T01:00:00Z', gameState: 'ENDED' }),
      item('other', { scheduledAt: '2026-12-20T02:00:00Z', fieldId: 'field-b', fieldName: 'B구장' }),
    ];

    expect(findNextFieldFixture(items, 'current')).toEqual({ kind: 'last', fieldName: 'A구장' });
  });

  it('현재 경기보다 앞선 미종료 경기는 다음으로 세지 않는다', () => {
    const items = [
      item('skipped', { scheduledAt: '2026-12-20T00:00:00Z' }),
      item('current', { scheduledAt: '2026-12-20T01:00:00Z', gameState: 'ENDED' }),
    ];

    expect(findNextFieldFixture(items, 'current')).toEqual({ kind: 'last', fieldName: 'A구장' });
  });

  it('구장이 배정되지 않은 경기는 구장이 없는 경기끼리 잇고, 배정된 구장 경기와 섞지 않는다', () => {
    const items = [
      item('current', { fieldId: null, fieldName: null, scheduledAt: '2026-12-20T01:00:00Z', gameState: 'ENDED' }),
      item('assigned', { scheduledAt: '2026-12-20T02:00:00Z' }),
      item('unassigned', { fieldId: null, fieldName: null, scheduledAt: '2026-12-20T03:00:00Z' }),
    ];

    expect(findNextFieldFixture(items, 'current')).toEqual({
      kind: 'next',
      fixtureId: 'unassigned',
      label: 'unassigned 홈 vs unassigned 원정',
      fieldName: null,
      teamsDecided: true,
    });
  });

  it('보드에 현재 경기가 없으면 엉뚱한 경기를 다음이라 부르지 않는다', () => {
    expect(findNextFieldFixture([item('f1'), item('f2')], 'ghost')).toEqual({ kind: 'unknown' });
    expect(findNextFieldFixture([], 'f1')).toEqual({ kind: 'unknown' });
  });

  it('팀 이름이 없는 다음 경기는 경기 번호로 부른다', () => {
    const items = [
      item('current', { gameState: 'ENDED' }),
      item('tbd', { scheduledAt: '2026-12-20T02:00:00Z', fixtureNumber: 7, homeTeamName: null, awayTeamName: null }),
    ];

    expect(findNextFieldFixture(items, 'current')).toMatchObject({ kind: 'next', label: '7번 경기' });
  });

  describe('두 팀이 정해졌는가', () => {
    const current = item('current', { gameState: 'ENDED' });
    const decided = (over: Partial<V1TournamentOperationsBoardItem>) =>
      findNextFieldFixture([current, item('next', { scheduledAt: '2026-12-20T02:00:00Z', ...over })], 'current');

    it('양쪽 모두 팀 이름이 있거나 등록이 잡혀 있으면 정해진 경기다', () => {
      expect(decided({})).toMatchObject({ teamsDecided: true });
      // 경기(게임)가 아직 없어 이름은 비어 있어도 등록이 배정돼 있으면 정해진 것이다.
      expect(decided({ homeTeamName: null, awayTeamName: null, homeRegistrationId: 'r-1', awayRegistrationId: 'r-2' })).toMatchObject({ teamsDecided: true });
    });

    it.each([
      ['양쪽 다', { homeTeamName: null, awayTeamName: null }],
      ['원정 쪽만', { awayTeamName: null }],
      ['홈 쪽만', { homeTeamName: null, homeRegistrationId: null, awayRegistrationId: 'r-2' }],
    ] as const)('%s 비어 있으면 아직 정해지지 않았다', (_, over) => {
      expect(decided(over)).toMatchObject({ kind: 'next', teamsDecided: false });
    });
  });
});
